"""Local psychophysics engine for light & color-shift sensitivity testing.

Runs entirely in-memory with zero network/database calls during trials.
Supports:
- Unexpected transition start (randomized wait period)
- False-start protection (premature keypresses before color shift begins)
- Fast/medium reaction mode ("reaction") and slow-drift sensitivity mode ("threshold")
- CIE76 perceptual color distance (Delta E) + Euclidean RGB distance
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Literal

TestMode = Literal["reaction", "threshold"]
RoundPhase = Literal["idle", "waiting", "shifting", "finished"]
TrialStatus = Literal["hit", "false_start", "missed"]
FalseStartPolicy = Literal["fail_round", "reset_wait"]


def _srgb_channel_to_linear(channel_255: int) -> float:
    c = max(0.0, min(1.0, channel_255 / 255.0))
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _rgb_to_lab(rgb: RGBColor) -> tuple[float, float, float]:
    """Convert sRGB (0..255) to CIE L*a*b* (D65 illuminant)."""
    r = _srgb_channel_to_linear(rgb.r)
    g = _srgb_channel_to_linear(rgb.g)
    b = _srgb_channel_to_linear(rgb.b)

    # sRGB -> XYZ (D65)
    x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047
    y = (r * 0.2126729 + g * 0.7151522 + b * 0.0721750) / 1.00000
    z = (r * 0.0193339 + g * 0.1191920 + b * 0.9503041) / 1.08883

    def f(t: float) -> float:
        return t ** (1.0 / 3.0) if t > 0.008856 else (7.787 * t) + (16.0 / 116.0)

    fx, fy, fz = f(x), f(y), f(z)
    l_star = 116.0 * fy - 16.0
    a_star = 500.0 * (fx - fy)
    b_star = 200.0 * (fy - fz)
    return (l_star, a_star, b_star)


@dataclass(frozen=True, slots=True)
class RGBColor:
    """8-bit RGB color with smooth interpolation and perceptual distance."""

    r: int
    g: int
    b: int

    def interpolate(self, target: RGBColor, t: float) -> RGBColor:
        clamped = max(0.0, min(1.0, t))
        return RGBColor(
            r=round(self.r + (target.r - self.r) * clamped),
            g=round(self.g + (target.g - self.g) * clamped),
            b=round(self.b + (target.b - self.b) * clamped),
        )

    def delta_rgb(self, other: RGBColor) -> float:
        return math.sqrt(
            (self.r - other.r) ** 2 + (self.g - other.g) ** 2 + (self.b - other.b) ** 2
        )

    def delta_e76(self, other: RGBColor) -> float:
        l1, a1, b1 = _rgb_to_lab(self)
        l2, a2, b2 = _rgb_to_lab(other)
        return math.sqrt((l1 - l2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2)

    def to_hex(self) -> str:
        return f"#{self.r:02x}{self.g:02x}{self.b:02x}"

    def to_tuple(self) -> tuple[int, int, int]:
        return (self.r, self.g, self.b)


@dataclass(frozen=True, slots=True)
class TrialConfig:
    """Configuration for a single stimulus trial."""

    mode: TestMode
    start_color: RGBColor
    target_color: RGBColor
    wait_ms: float
    shift_duration_ms: float
    max_response_ms: float = 30000.0
    false_start_policy: FalseStartPolicy = "fail_round"
    wait_penalty_ms: float = 1500.0


@dataclass(frozen=True, slots=True)
class PressOutcome:
    """Immediate outcome of a user keypress during a trial."""

    kind: Literal["hit", "false_start", "ignored"]
    reaction_time_ms: float | None = None
    detected_delta_e: float | None = None
    detected_rgb_diff: float | None = None
    false_start_offset_ms: float | None = None
    trial_completed: bool = False


@dataclass(frozen=True, slots=True)
class TrialResult:
    """Completed trial telemetry ready for batch buffering."""

    trial_index: int
    mode: TestMode
    status: TrialStatus
    start_color: tuple[int, int, int]
    target_color: tuple[int, int, int]
    wait_ms: float
    shift_duration_ms: float
    shift_speed_delta_e_per_sec: float
    reaction_time_ms: float | None
    detected_delta_e: float | None
    detected_rgb_diff: float | None
    false_start_count: int
    false_start_offsets_ms: tuple[float, ...] = field(default_factory=tuple)

    def to_dict(self) -> dict[str, Any]:
        return {
            "trial_index": self.trial_index,
            "mode": self.mode,
            "status": self.status,
            "start_color": list(self.start_color),
            "target_color": list(self.target_color),
            "wait_ms": self.wait_ms,
            "shift_duration_ms": self.shift_duration_ms,
            "shift_speed_delta_e_per_sec": round(self.shift_speed_delta_e_per_sec, 4),
            "reaction_time_ms": (
                round(self.reaction_time_ms, 2) if self.reaction_time_ms is not None else None
            ),
            "detected_delta_e": (
                round(self.detected_delta_e, 4) if self.detected_delta_e is not None else None
            ),
            "detected_rgb_diff": (
                round(self.detected_rgb_diff, 4) if self.detected_rgb_diff is not None else None
            ),
            "false_start_count": self.false_start_count,
            "false_start_offsets_ms": [round(x, 2) for x in self.false_start_offsets_ms],
        }


class LightSensitivityEngine:
    """Stateful local engine managing trials and false-start protection."""

    def __init__(self) -> None:
        self._active_config: TrialConfig | None = None
        self._trial_start_ms: float = 0.0
        self._shift_start_ms: float = 0.0
        self._phase: RoundPhase = "idle"
        self._false_starts: list[float] = []
        self._results: list[TrialResult] = []

    @property
    def phase(self) -> RoundPhase:
        return self._phase

    @property
    def results(self) -> list[TrialResult]:
        return list(self._results)

    def start_trial(self, config: TrialConfig, now_ms: float) -> None:
        if config.wait_ms < 0 or config.shift_duration_ms <= 0:
            raise ValueError("wait_ms must be >= 0 and shift_duration_ms must be > 0")
        self._active_config = config
        self._trial_start_ms = now_ms
        self._shift_start_ms = now_ms + config.wait_ms
        self._false_starts = []
        self._phase = "waiting"

    def current_phase(self, now_ms: float) -> RoundPhase:
        if self._active_config is None or self._phase in ("idle", "finished"):
            return self._phase
        if now_ms < self._shift_start_ms:
            self._phase = "waiting"
        else:
            self._phase = "shifting"
        return self._phase

    def sample_color(self, now_ms: float) -> RGBColor:
        if self._active_config is None:
            raise RuntimeError("No active trial")
        cfg = self._active_config
        if now_ms <= self._shift_start_ms:
            return cfg.start_color
        progress = min(1.0, (now_ms - self._shift_start_ms) / cfg.shift_duration_ms)
        return cfg.start_color.interpolate(cfg.target_color, progress)

    def handle_keypress(self, now_ms: float) -> PressOutcome:
        if self._active_config is None or self._phase in ("idle", "finished"):
            return PressOutcome(kind="ignored")

        cfg = self._active_config
        total_delta_e = cfg.start_color.delta_e76(cfg.target_color)
        speed_de_s = total_delta_e / (cfg.shift_duration_ms / 1000.0)

        if now_ms < self._shift_start_ms:
            offset_before_shift = now_ms - self._shift_start_ms  # negative ms
            self._false_starts.append(offset_before_shift)

            if cfg.false_start_policy == "reset_wait":
                self._shift_start_ms = now_ms + cfg.wait_ms + cfg.wait_penalty_ms
                self._phase = "waiting"
                return PressOutcome(
                    kind="false_start",
                    false_start_offset_ms=offset_before_shift,
                    trial_completed=False,
                )

            self._phase = "finished"
            self._results.append(
                TrialResult(
                    trial_index=len(self._results),
                    mode=cfg.mode,
                    status="false_start",
                    start_color=cfg.start_color.to_tuple(),
                    target_color=cfg.target_color.to_tuple(),
                    wait_ms=cfg.wait_ms,
                    shift_duration_ms=cfg.shift_duration_ms,
                    shift_speed_delta_e_per_sec=speed_de_s,
                    reaction_time_ms=None,
                    detected_delta_e=None,
                    detected_rgb_diff=None,
                    false_start_count=len(self._false_starts),
                    false_start_offsets_ms=tuple(self._false_starts),
                )
            )
            return PressOutcome(
                kind="false_start",
                false_start_offset_ms=offset_before_shift,
                trial_completed=True,
            )

        reaction_ms = now_ms - self._shift_start_ms
        current_color = self.sample_color(now_ms)
        detected_de = cfg.start_color.delta_e76(current_color)
        detected_rgb = cfg.start_color.delta_rgb(current_color)

        self._phase = "finished"
        self._results.append(
            TrialResult(
                trial_index=len(self._results),
                mode=cfg.mode,
                status="hit",
                start_color=cfg.start_color.to_tuple(),
                target_color=cfg.target_color.to_tuple(),
                wait_ms=cfg.wait_ms,
                shift_duration_ms=cfg.shift_duration_ms,
                shift_speed_delta_e_per_sec=speed_de_s,
                reaction_time_ms=reaction_ms,
                detected_delta_e=detected_de,
                detected_rgb_diff=detected_rgb,
                false_start_count=len(self._false_starts),
                false_start_offsets_ms=tuple(self._false_starts),
            )
        )
        return PressOutcome(
            kind="hit",
            reaction_time_ms=reaction_ms,
            detected_delta_e=detected_de,
            detected_rgb_diff=detected_rgb,
            trial_completed=True,
        )

    def check_timeout(self, now_ms: float) -> TrialResult | None:
        if self._active_config is None or self._phase in ("idle", "finished"):
            return None
        cfg = self._active_config
        if now_ms < self._shift_start_ms + cfg.max_response_ms:
            return None

        total_delta_e = cfg.start_color.delta_e76(cfg.target_color)
        speed_de_s = total_delta_e / (cfg.shift_duration_ms / 1000.0)
        self._phase = "finished"
        result = TrialResult(
            trial_index=len(self._results),
            mode=cfg.mode,
            status="missed",
            start_color=cfg.start_color.to_tuple(),
            target_color=cfg.target_color.to_tuple(),
            wait_ms=cfg.wait_ms,
            shift_duration_ms=cfg.shift_duration_ms,
            shift_speed_delta_e_per_sec=speed_de_s,
            reaction_time_ms=None,
            detected_delta_e=None,
            detected_rgb_diff=None,
            false_start_count=len(self._false_starts),
            false_start_offsets_ms=tuple(self._false_starts),
        )
        self._results.append(result)
        return result

    def summarize_session(self) -> dict[str, Any]:
        """Compute aggregate metrics for the whole local session."""
        total = len(self._results)
        hits = [r for r in self._results if r.status == "hit"]
        reaction_hits = [r for r in hits if r.mode == "reaction" and r.reaction_time_ms is not None]
        threshold_hits = [r for r in hits if r.mode == "threshold" and r.detected_delta_e is not None]

        all_delta_e = [r.detected_delta_e for r in hits if r.detected_delta_e is not None]
        false_start_rounds = sum(1 for r in self._results if r.status == "false_start")
        false_start_events = sum(r.false_start_count for r in self._results)

        return {
            "total_trials": total,
            "hit_count": len(hits),
            "false_start_rounds": false_start_rounds,
            "false_start_events": false_start_events,
            "missed_count": sum(1 for r in self._results if r.status == "missed"),
            "avg_reaction_time_ms": (
                round(sum(r.reaction_time_ms for r in reaction_hits if r.reaction_time_ms is not None) / len(reaction_hits), 2)
                if reaction_hits
                else None
            ),
            "avg_threshold_delta_e": (
                round(sum(r.detected_delta_e for r in threshold_hits if r.detected_delta_e is not None) / len(threshold_hits), 4)
                if threshold_hits
                else None
            ),
            "overall_avg_delta_e": (
                round(sum(all_delta_e) / len(all_delta_e), 4) if all_delta_e else None
            ),
        }

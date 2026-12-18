"""Optional view for light_sensitivity: renders stats + zero-roundtrip HTML app."""

from __future__ import annotations

import json
from typing import Any

from backend.contracts import BundleResponse


class LightSensitivityView:
    """Renders user metrics & standalone interactive app from 1 BundleResponse."""

    module_id = "light_sensitivity"

    def render(self, bundle: BundleResponse) -> dict[str, Any]:
        records = bundle.data.get(self.module_id, [])
        reaction_times: list[float] = []
        threshold_deltas: list[float] = []
        false_starts_total = 0
        sessions_count = 0

        for rec in records:
            payload = rec.payload
            if rec.key.startswith("session:"):
                sessions_count += 1
                summary = payload.get("summary", {})
                false_starts_total += int(summary.get("false_start_events", 0))
                for trial in payload.get("trials", []):
                    if trial.get("status") == "hit":
                        if trial.get("mode") == "reaction" and trial.get("reaction_time_ms") is not None:
                            reaction_times.append(float(trial["reaction_time_ms"]))
                        if trial.get("mode") == "threshold" and trial.get("detected_delta_e") is not None:
                            threshold_deltas.append(float(trial["detected_delta_e"]))
            elif rec.key.startswith("trial:"):
                false_starts_total += int(payload.get("false_start_count", 0))
                if payload.get("status") == "hit":
                    if payload.get("mode") == "reaction" and payload.get("reaction_time_ms") is not None:
                        reaction_times.append(float(payload["reaction_time_ms"]))
                    if payload.get("mode") == "threshold" and payload.get("detected_delta_e") is not None:
                        threshold_deltas.append(float(payload["detected_delta_e"]))

        meta = bundle.app_metadata.get(self.module_id)
        return {
            "module_id": self.module_id,
            "user_id": bundle.user.user_id if bundle.user else None,
            "app_version": meta.version if meta else None,
            "sessions_count": sessions_count,
            "records_count": len(records),
            "avg_reaction_time_ms": (
                round(sum(reaction_times) / len(reaction_times), 2) if reaction_times else None
            ),
            "best_reaction_time_ms": (
                round(min(reaction_times), 2) if reaction_times else None
            ),
            "avg_threshold_delta_e": (
                round(sum(threshold_deltas) / len(threshold_deltas), 4) if threshold_deltas else None
            ),
            "best_threshold_delta_e": (
                round(min(threshold_deltas), 4) if threshold_deltas else None
            ),
            "false_starts_total": false_starts_total,
        }

    def render_interactive_html(
        self,
        bundle: BundleResponse,
        ingest_endpoint: str = "/api/v1/ingest",
    ) -> str:
        """Return self-contained HTML/JS client:
        - Pre-seeded from 1 BundleResponse (0 extra requests on load).
        - Runs all trials locally in browser (0 requests per frame/keypress/round).
        - Sends 1 single batch POST at session completion.
        """
        stats = self.render(bundle)
        user_id = stats["user_id"] or "anonymous"
        initial_json = json.dumps(stats, ensure_ascii=False)
        return f"""<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Misli — Light Sensitivity</title>
<style>
  body {{ font-family: system-ui, sans-serif; margin: 0; padding: 24px; background: #111; color: #eee; }}
  .wrap {{ max-width: 720px; margin: 0 auto; }}
  .stimulus {{ height: 320px; border-radius: 12px; display: flex; align-items: center; justify-content: center;
               font-size: 18px; font-weight: 600; user-select: none; cursor: pointer; transition: none; }}
  .controls {{ display: flex; gap: 12px; margin: 16px 0; flex-wrap: wrap; align-items: center; }}
  button, select {{ padding: 10px 16px; border-radius: 8px; border: 1px solid #333; background: #222; color: #eee; }}
  .stats {{ background: #1a1a1a; padding: 16px; border-radius: 10px; font-size: 14px; }}
</style>
</head>
<body>
<div class="wrap">
  <h2>Проверка чувствительности к изменению света</h2>
  <p>Нажмите <b>Пробел</b> (или кликните по области), как только заметите плавное изменение цвета. Преждевременное нажатие фиксируется как <b>False Start</b>.</p>
  <div class="controls">
    <select id="mode">
      <option value="reaction">Режим: Скорость реакции (1.5с переход)</option>
      <option value="threshold">Режим: Медленный порог (18с переход, фокус на ΔE)</option>
    </select>
    <button id="startBtn">Начать серию (5 раундов)</button>
    <span id="roundLabel">Готов</span>
  </div>
  <div id="box" class="stimulus" style="background: rgb(90, 120, 160);">Нажмите «Начать серию»</div>
  <pre id="status" class="stats"></pre>
</div>
<script>
const INITIAL_STATS = {initial_json};
const USER_ID = {json.dumps(user_id)};
const INGEST_ENDPOINT = {json.dumps(ingest_endpoint)};

const box = document.getElementById("box");
const statusEl = document.getElementById("status");
const startBtn = document.getElementById("startBtn");
const modeSelect = document.getElementById("mode");
const roundLabel = document.getElementById("roundLabel");
statusEl.textContent = "История пользователя: " + JSON.stringify(INITIAL_STATS, null, 2);

function deltaE76(c1, c2) {{
  const lin = v => {{ v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }};
  const lab = ([r, g, b]) => {{
    const rl = lin(r), gl = lin(g), bl = lin(b);
    let x = (rl*0.4124564 + gl*0.3575761 + bl*0.1804375)/0.95047;
    let y = (rl*0.2126729 + gl*0.7151522 + bl*0.0721750);
    let z = (rl*0.0193339 + gl*0.1191920 + bl*0.9503041)/1.08883;
    const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787*t + 16/116;
    const fx = f(x), fy = f(y), fz = f(z);
    return [116*fy - 16, 500*(fx - fy), 200*(fy - fz)];
  }};
  const [l1,a1,b1] = lab(c1), [l2,a2,b2] = lab(c2);
  return Math.hypot(l1-l2, a1-a2, b1-b2);
}}

let session = null;
let rafId = null;

function nextRound() {{
  if (session.trials.length >= session.totalRounds) {{
    finishSession();
    return;
  }}
  const mode = modeSelect.value;
  const base = [60 + Math.floor(Math.random()*110), 70 + Math.floor(Math.random()*110), 80 + Math.floor(Math.random()*110)];
  const shift = [35 + Math.floor(Math.random()*40), -30 + Math.floor(Math.random()*60), 30 + Math.floor(Math.random()*40)];
  const target = base.map((v, i) => Math.max(0, Math.min(255, v + shift[i])));
  const waitMs = 2000 + Math.random() * 4500;
  const shiftDurationMs = mode === "threshold" ? 18000 : 1500;

  session.active = {{
    trial_index: session.trials.length,
    mode,
    start_color: base,
    target_color: target,
    wait_ms: Math.round(waitMs),
    shift_duration_ms: shiftDurationMs,
    startPerf: performance.now(),
    false_starts: [],
  }};
  roundLabel.textContent = `Раунд ${{session.trials.length + 1}} / ${{session.totalRounds}}`;
  box.textContent = "Смотрите на цвет... Нажмите ПРОБЕЛ при изменении";
  loop();
}}

function loop() {{
  if (!session || !session.active) return;
  const a = session.active;
  const elapsed = performance.now() - a.startPerf;
  let cur = a.start_color;
  if (elapsed >= a.wait_ms) {{
    const t = Math.min(1, (elapsed - a.wait_ms) / a.shift_duration_ms);
    cur = a.start_color.map((c, i) => Math.round(c + (a.target_color[i] - c) * t));
  }}
  a.currentColor = cur;
  box.style.background = `rgb(${{cur[0]}}, ${{cur[1]}}, ${{cur[2]}})`;
  if (elapsed - a.wait_ms > a.shift_duration_ms + 5000) {{
    session.trials.push({{ ...a, status: "missed", reaction_time_ms: null, detected_delta_e: null, false_start_count: a.false_starts.length }});
    session.active = null;
    setTimeout(nextRound, 600);
    return;
  }}
  rafId = requestAnimationFrame(loop);
}}

function handleTrigger() {{
  if (!session || !session.active) return;
  const a = session.active;
  const now = performance.now();
  const shiftAt = a.startPerf + a.wait_ms;
  if (now < shiftAt) {{
    a.false_starts.push(Math.round(now - shiftAt));
    cancelAnimationFrame(rafId);
    session.trials.push({{
      trial_index: a.trial_index, mode: a.mode, status: "false_start",
      start_color: a.start_color, target_color: a.target_color,
      wait_ms: a.wait_ms, shift_duration_ms: a.shift_duration_ms,
      reaction_time_ms: null, detected_delta_e: null,
      false_start_count: a.false_starts.length, false_start_offsets_ms: a.false_starts,
    }});
    session.active = null;
    box.textContent = "FALSE START! Слишком рано.";
    setTimeout(nextRound, 900);
    return;
  }}
  cancelAnimationFrame(rafId);
  const rt = Math.round((now - shiftAt) * 100) / 100;
  const de = Math.round(deltaE76(a.start_color, a.currentColor) * 1000) / 1000;
  session.trials.push({{
    trial_index: a.trial_index, mode: a.mode, status: "hit",
    start_color: a.start_color, target_color: a.target_color,
    wait_ms: a.wait_ms, shift_duration_ms: a.shift_duration_ms,
    reaction_time_ms: rt, detected_delta_e: de,
    false_start_count: a.false_starts.length, false_start_offsets_ms: a.false_starts,
  }});
  session.active = null;
  box.textContent = `Зафиксировано! Реакция: ${{rt}} мс, ΔE: ${{de}}`;
  setTimeout(nextRound, 900);
}}

async function finishSession() {{
  roundLabel.textContent = "Серия завершена (отправка 1 батчем)";
  const payload = {{
    module_id: "light_sensitivity",
    user_id: USER_ID,
    records: [{{
      module_id: "light_sensitivity",
      user_id: USER_ID,
      key: "session:" + session.id,
      timestamp: Date.now() / 1000,
      payload: {{ session_id: session.id, trials: session.trials }},
    }}]
  }};
  statusEl.textContent = "Локальная серия (1 запрос на сервер):\\n" + JSON.stringify(payload, null, 2);
  try {{
    await fetch(INGEST_ENDPOINT, {{
      method: "POST",
      headers: {{ "Content-Type": "application/json" }},
      body: JSON.stringify(payload),
    }});
  }} catch (_) {{ /* Offline/standalone preview mode */ }}
}}

startBtn.addEventListener("click", () => {{
  session = {{ id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()), totalRounds: 5, trials: [], active: null }};
  nextRound();
}});
window.addEventListener("keydown", e => {{ if (e.code === "Space") {{ e.preventDefault(); handleTrigger(); }} }});
box.addEventListener("click", handleTrigger);
</script>
</body>
</html>"""

import React, { useEffect, useState, useCallback } from 'react';
import { apiGet, hasLiveFullToken } from '../api';
import { Trophy, KeyRound, ShieldAlert } from 'lucide-react';

interface StatsViewProps {
  onOpenAuth: (mode: 'login' | 'register' | 'elevate') => void;
}

export const StatsView: React.FC<StatsViewProps> = ({ onOpenAuth }) => {
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiGet('/user/stats', 'stats');
      setStats(data);
    } catch (err: any) {
      if (err?.code === 'full_required' || err?.status === 403) {
        setError('Для просмотра подробной статистики и истории необходим полный доступ к аккаунту.');
      } else {
        setError(err?.message || 'Не удалось загрузить статистику');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  if (loading) {
    return <div className="text-center py-20 text-slate-400">Загрузка статистики...</div>;
  }

  if (error) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-20 text-center">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 flex flex-col items-center">
          <div className="p-4 bg-indigo-600/20 text-indigo-400 rounded-2xl mb-4">
            <KeyRound className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-bold text-white mb-2">Требуется подтверждение</h2>
          <p className="text-slate-400 max-w-md mb-6">{error}</p>
          <button
            onClick={() => onOpenAuth(hasLiveFullToken() ? 'login' : 'elevate')}
            className="px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl transition"
          >
            {hasLiveFullToken() ? 'Войти в аккаунт' : 'Подтвердить пароль'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-8">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-white mb-2">Ваша статистика и сессии</h1>
        <p className="text-slate-400">История прохождений когнитивных тестов и суммарные показатели.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
          <div className="flex items-center justify-between mb-4">
            <span className="text-sm text-slate-400 font-medium">Завершено сессий</span>
            <Trophy className="w-5 h-5 text-indigo-400" />
          </div>
          <div className="text-3xl font-bold text-white">{stats?.completed_sessions_count || 0}</div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
          <div className="flex items-center justify-between mb-4">
            <span className="text-sm text-slate-400 font-medium">Пользователь</span>
            <span className="text-xs bg-indigo-500/20 text-indigo-300 px-2 py-1 rounded">ID: {stats?.user?.username}</span>
          </div>
          <div className="text-xl font-semibold text-white truncate">{stats?.user?.display_name}</div>
        </div>
      </div>

      <h2 className="text-xl font-semibold text-white mb-4">Последние сессии</h2>
      {!stats?.sessions || stats.sessions.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 text-center text-slate-400">
          У вас пока нет завершенных сессий. Перейдите в каталог и запустите любую задачу!
        </div>
      ) : (
        <div className="space-y-4">
          {stats.sessions.map((s: any) => (
            <div key={s.session_id} className="bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center space-x-3 mb-2">
                  <span className="px-3 py-1 bg-indigo-600/20 text-indigo-400 rounded-full text-xs font-semibold uppercase">{s.app_id}</span>
                  <span className="text-xs text-slate-400">Режим: {s.mode_id}</span>
                  <span className="text-xs text-slate-500">{new Date(s.finished_at).toLocaleString()}</span>
                </div>
                <div className="text-sm text-slate-300">
                  Пресет: <span className="text-white font-medium">{s.config?.preset_name || 'custom'}</span> | Целей: <span className="text-white font-medium">{s.config?.trial_count}</span>
                </div>
              </div>

              <div className="flex items-center space-x-6 bg-slate-950 px-4 py-3 rounded-xl border border-slate-800">
                <div>
                  <div className="text-xs text-slate-400">Точность</div>
                  <div className="text-lg font-bold text-emerald-400">
                    {s.summary?.hitRate !== undefined ? `${(s.summary.hitRate * 100).toFixed(0)}%` : '-'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">Ср. время</div>
                  <div className="text-lg font-bold text-indigo-400">
                    {s.summary?.meanTrialTimeMs ? `${s.summary.meanTrialTimeMs} мс` : '-'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">Ошибки</div>
                  <div className="text-lg font-bold text-amber-400">
                    {s.summary?.totalErrors ?? '-'}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

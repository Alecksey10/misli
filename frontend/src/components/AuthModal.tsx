import React, { useState } from 'react';
import { X, Lock, User, KeyRound, ShieldAlert } from 'lucide-react';
import { loginAccount, registerAccount, elevateSession } from '../api';
import type { AuthUser } from '../apps/contract';

interface AuthModalProps {
  mode: 'login' | 'register' | 'elevate';
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (user: AuthUser) => void;
  isGuestUser?: boolean;
}

export const AuthModal: React.FC<AuthModalProps> = ({ mode: initialMode, isOpen, onClose, onSuccess, isGuestUser }) => {
  const [mode, setMode] = useState<'login' | 'register' | 'elevate'>(initialMode);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [renewTest, setRenewTest] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (mode === 'login') {
        const res = await loginAccount(username, password);
        onSuccess(res.user);
        onClose();
      } else if (mode === 'register') {
        const res = await registerAccount(username, password, displayName || undefined);
        onSuccess(res.user);
        onClose();
      } else if (mode === 'elevate') {
        const res = await elevateSession(password, renewTest);
        onSuccess(res.user);
        onClose();
      }
    } catch (err: any) {
      setError(err?.message || 'Произошла ошибка аутентификации');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md p-6 relative shadow-2xl">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-slate-400 hover:text-white transition"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center space-x-3 mb-6">
          <div className="p-3 bg-indigo-600/20 text-indigo-400 rounded-xl">
            {mode === 'elevate' ? <KeyRound className="w-6 h-6" /> : <Lock className="w-6 h-6" />}
          </div>
          <div>
            <h2 className="text-xl font-bold text-white">
              {mode === 'login' && 'Вход в аккаунт'}
              {mode === 'register' && (isGuestUser ? 'Регистрация аккаунта' : 'Создать новый аккаунт')}
              {mode === 'elevate' && 'Подтверждение пароля'}
            </h2>
            <p className="text-xs text-slate-400">
              {mode === 'login' && 'Введите учетные данные для доступа к вашему профилю'}
              {mode === 'register' && (isGuestUser ? 'Ваши текущие тесты и результаты сохранятся' : 'Зарегистрируйте аккаунт для синхронизации')}
              {mode === 'elevate' && 'Требуется подтверждение пароля для полного доступа'}
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-400 text-sm flex items-center space-x-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode !== 'elevate' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">Имя пользователя (логин)</label>
                <div className="relative">
                  <User className="absolute left-3 top-3 w-4 h-4 text-slate-500" />
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={e => setUsername(e.target.value)}
                    placeholder="например, alex123"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2 text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 transition"
                  />
                </div>
              </div>

              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">Отображаемое имя</label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={e => setDisplayName(e.target.value)}
                    placeholder="Алексей"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2 text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 transition"
                  />
                </div>
              )}
            </>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">Пароль</label>
            <div className="relative">
              <Lock className="absolute left-3 top-3 w-4 h-4 text-slate-500" />
              <input
                type="password"
                required
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-10 pr-4 py-2 text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500 transition"
              />
            </div>
          </div>

          {mode === 'elevate' && (
            <div className="flex items-center space-x-2 pt-1">
              <input
                type="checkbox"
                id="renewTest"
                checked={renewTest}
                onChange={e => setRenewTest(e.target.checked)}
                className="rounded bg-slate-950 border-slate-800 text-indigo-600 focus:ring-indigo-500"
              />
              <label htmlFor="renewTest" className="text-xs text-slate-300">
                Продлить сессию тестов еще на 3 дня
              </label>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl transition disabled:opacity-50 mt-2"
          >
            {loading ? 'Обработка...' : mode === 'login' ? 'Войти' : mode === 'register' ? 'Зарегистрироваться' : 'Подтвердить'}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
          {mode === 'login' && (
            <>
              <span>Нет аккаунта?</span>
              <button onClick={() => setMode('register')} className="text-indigo-400 hover:underline font-medium">
                Зарегистрироваться
              </button>
            </>
          )}
          {mode === 'register' && (
            <>
              <span>Уже есть аккаунт?</span>
              <button onClick={() => setMode('login')} className="text-indigo-400 hover:underline font-medium">
                Войти
              </button>
            </>
          )}
          {mode === 'elevate' && (
            <>
              <span>Сменить пользователя?</span>
              <button onClick={() => setMode('login')} className="text-indigo-400 hover:underline font-medium">
                Войти в другой аккаунт
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

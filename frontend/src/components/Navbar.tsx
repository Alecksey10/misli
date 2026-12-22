import React from 'react';
import { Brain, User, BarChart2, Home, LogIn, LogOut, Shield } from 'lucide-react';
import { getStoredAuthKind, hasLiveFullToken } from '../api';

interface NavbarProps {
  currentView: 'hub' | 'stats' | 'playing';
  setCurrentView: (view: 'hub' | 'stats' | 'playing') => void;
  user: { display_name?: string; is_boolean?: boolean; is_guest?: boolean } | null;
  onOpenAuth: (mode: 'login' | 'register' | 'elevate') => void;
  onLogout: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({ currentView, setCurrentView, user, onOpenAuth, onLogout }) => {
  const authKind = getStoredAuthKind();
  const isGuest = user?.is_guest ?? (authKind === 'guest' || authKind === 'none');
  const hasFull = hasLiveFullToken();

  return (
    <header className="border-b border-slate-800 bg-slate-950/80 backdrop-blur sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
        <div className="flex items-center space-x-3 cursor-pointer" onClick={() => setCurrentView('hub')}>
          <div className="p-2 bg-indigo-600 rounded-xl text-white">
            <Brain className="w-6 h-6" />
          </div>
          <div>
            <span className="font-bold text-lg tracking-wide text-white">CognitiveMetrics</span>
            <span className="block text-xs text-slate-400">Платформа оценки способностей</span>
          </div>
        </div>

        <nav className="flex items-center space-x-4">
          <button
            onClick={() => setCurrentView('hub')}
            className={`flex items-center space-x-2 px-3 py-2 rounded-lg text-sm font-medium transition ${
              currentView === 'hub' ? 'bg-indigo-600/20 text-indigo-400' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Home className="w-4 h-4" />
            <span>Каталог задач</span>
          </button>
          
          <button
            onClick={() => setCurrentView('stats')}
            className={`flex items-center space-x-2 px-3 py-2 rounded-lg text-sm font-medium transition ${
              currentView === 'stats' ? 'bg-indigo-600/20 text-indigo-400' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <BarChart2 className="w-4 h-4" />
            <span>Моя статистика</span>
          </button>

          <div className="flex items-center space-x-3 pl-4 border-l border-slate-800 text-sm">
            <div className="flex items-center space-x-2 text-slate-400">
              <User className="w-4 h-4 text-slate-400" />
              <span className="font-medium text-slate-200">{user ? user.display_name : 'Загрузка...'}</span>
              {isGuest ? (
                <span className="text-[10px] bg-amber-500/20 text-amber-300 px-1.5 py-0.5 rounded">Гость</span>
              ) : hasFull ? (
                <span className="text-[10px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded flex items-center gap-1">
                  <Shield className="w-3 h-3" /> Полный
                </span>
              ) : (
                <span className="text-[10px] bg-indigo-500/20 text-indigo-300 px-1.5 py-0.5 rounded">Тесты</span>
              )}
            </div>

            {isGuest ? (
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => onOpenAuth('login')}
                  className="flex items-center space-x-1 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-medium transition"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Войти</span>
                </button>
                <button
                  onClick={() => onOpenAuth('register')}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium transition"
                >
                  Регистрация
                </button>
              </div>
            ) : (
              <div className="flex items-center space-x-2">
                {!hasFull && (
                  <button
                    onClick={() => onOpenAuth('elevate')}
                    className="px-3 py-1.5 bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 rounded-lg text-xs font-medium transition"
                  >
                    Подтвердить
                  </button>
                )}
                <button
                  onClick={onLogout}
                  title="Выйти"
                  className="p-2 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </nav>
      </div>
    </header>
  );
};

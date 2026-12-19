import React from 'react';
import { Brain, User, BarChart2, Home } from 'lucide-react';

interface NavbarProps {
  currentView: 'hub' | 'stats' | 'playing';
  setCurrentView: (view: 'hub' | 'stats' | 'playing') => void;
  user: { display_name?: string } | null;
}

export const Navbar: React.FC<NavbarProps> = ({ currentView, setCurrentView, user }) => {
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

          <div className="flex items-center space-x-2 pl-4 border-l border-slate-800 text-sm text-slate-400">
            <User className="w-4 h-4 text-slate-400" />
            <span className="font-medium text-slate-200">{user ? user.display_name : 'Загрузка...'}</span>
          </div>
        </nav>
      </div>
    </header>
  );
};

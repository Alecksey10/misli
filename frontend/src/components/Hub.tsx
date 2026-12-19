import React, { useState, useEffect } from 'react';
import { apiGet } from '../api';
import type { AppManifest } from '../apps/contract';
import { Play, Sparkles, Compass, BookOpen, Eye, Brain, Zap, Palette, Layers, Search } from 'lucide-react';

interface HubProps {
  onSelectApp: (appManifest: AppManifest) => void;
  initialApps?: AppManifest[];
}

const CATEGORY_ICONS: Record<string, any> = {
  'spatial-nav': Compass,
  'language': BookOpen,
  'visual-scene': Eye,
  'memory': Brain,
  'reaction': Zap,
  'color-vision': Palette,
  'logic': Layers
};

export const Hub: React.FC<HubProps> = ({ onSelectApp, initialApps }) => {
  const [apps, setApps] = useState<AppManifest[]>(initialApps ?? []);
  const [loading, setLoading] = useState(initialApps === undefined);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');

  useEffect(() => {
    if (initialApps !== undefined) {
      setApps(initialApps);
      setLoading(false);
      return;
    }
    apiGet('/apps')
      .then(data => setApps(data.apps || []))
      .catch(err => console.error("Failed to load apps", err))
      .finally(() => setLoading(false));
  }, [initialApps]);

  const categories = [
    { id: 'all', title: 'Все категории' },
    { id: 'spatial-nav', title: '1. Навигация' },
    { id: 'language', title: '2. Язык' },
    { id: 'visual-scene', title: '3. Экран' },
    { id: 'memory', title: '4. Память' },
    { id: 'reaction', title: '5. Реакция' },
    { id: 'color-vision', title: '6. Цвета' },
    { id: 'logic', title: '7. Логика' },
  ];

  const filteredApps = apps.filter(app => {
    const matchesCat = selectedCategory === 'all' || app.category === selectedCategory;
    const matchesSearch = app.title.toLowerCase().includes(searchQuery.toLowerCase()) || app.description.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCat && matchesSearch;
  });

  if (loading) {
    return <div className="text-center py-20 text-slate-400">Загрузка каталога приложений...</div>;
  }

  return (
    <div className="max-w-7xl mx-auto px-4 py-8">
      {/* Hero Banner */}
      <div className="bg-gradient-to-r from-indigo-900/40 via-purple-900/20 to-slate-900 border border-slate-800 rounded-3xl p-8 md:p-12 mb-10 relative overflow-hidden shadow-2xl">
        <div className="absolute top-0 right-0 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none"></div>
        <div className="max-w-2xl relative z-10">
          <div className="inline-flex items-center space-x-2 px-3 py-1 bg-indigo-500/20 text-indigo-300 rounded-full text-xs font-semibold mb-4">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Интерактивные когнитивные тесты</span>
          </div>
          <h1 className="text-3xl md:text-5xl font-extrabold text-white tracking-tight mb-4">
            Система оценки и динамики человеческих способностей
          </h1>
          <p className="text-slate-300 text-lg mb-6 leading-relaxed">
            Набор специализированных приложений для тестирования навигации, памяти, внимания, реакции и логики с детальным сбором телеметрии и аналитикой.
          </p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col md:flex-row items-center justify-between gap-4 mb-8">
        <div className="flex items-center space-x-2 overflow-x-auto w-full md:w-auto pb-2 md:pb-0 scrollbar-none">
          {categories.map(cat => (
            <button
              key={cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              className={`px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition ${
                selectedCategory === cat.id
                  ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20'
                  : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-white hover:bg-slate-800'
              }`}
            >
              {cat.title}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-80">
          <Search className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder="Поиск по задачам..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-10 pr-4 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition"
          />
        </div>
      </div>

      {/* Apps Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {filteredApps.map(app => {
          const IconComponent = CATEGORY_ICONS[app.category] || Compass;
          return (
            <div
              key={app.app_id}
              className="bg-slate-900 border border-slate-800 rounded-3xl p-6 flex flex-col justify-between hover:border-indigo-500/50 transition group shadow-xl"
            >
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="p-3 bg-indigo-600/20 text-indigo-400 rounded-2xl group-hover:scale-110 transition duration-300">
                    <IconComponent className="w-6 h-6" />
                  </div>
                  <span className="text-xs bg-slate-800 text-slate-400 px-2.5 py-1 rounded-full font-medium">
                    v{app.version}
                  </span>
                </div>

                <div className="text-xs font-semibold text-indigo-400 uppercase tracking-wider mb-1">
                  {app.category_title}
                </div>
                <h3 className="text-xl font-bold text-white mb-3 group-hover:text-indigo-300 transition">
                  {app.title}
                </h3>
                <p className="text-slate-400 text-sm leading-relaxed mb-6 line-clamp-3">
                  {app.description}
                </p>
              </div>

              <button
                onClick={() => onSelectApp(app)}
                className="w-full py-3 bg-slate-800 hover:bg-indigo-600 text-slate-200 hover:text-white font-semibold rounded-xl transition flex items-center justify-center space-x-2 shadow-md group-hover:bg-indigo-600 group-hover:text-white"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Запустить задачу</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};

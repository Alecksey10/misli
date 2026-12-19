import React from 'react';
import { ArrowLeft, Play, Sparkles } from 'lucide-react';

interface PlaceholderAppProps {
  appManifest: any;
  onBack: () => void;
}

export const PlaceholderApp: React.FC<PlaceholderAppProps> = ({ appManifest, onBack }) => {
  const [playing, setPlaying] = React.useState(false);

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <button
        onClick={onBack}
        className="flex items-center space-x-2 text-slate-400 hover:text-white mb-6 transition"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Назад к каталогу</span>
      </button>

      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-indigo-600/10 rounded-full blur-3xl pointer-events-none"></div>

        <div className="flex items-center space-x-3 mb-4">
          <span className="px-3 py-1 bg-indigo-500/20 text-indigo-400 rounded-full text-xs font-semibold">
            {appManifest.category_title}
          </span>
          <span className="text-xs text-slate-400">Версия {appManifest.version}</span>
        </div>

        <h1 className="text-3xl font-extrabold text-white mb-4">{appManifest.title}</h1>
        <p className="text-slate-300 text-lg mb-8 leading-relaxed">{appManifest.description}</p>

        {!playing ? (
          <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-8 text-center">
            <Sparkles className="w-12 h-12 text-indigo-400 mx-auto mb-4" />
            <h3 className="text-xl font-bold text-white mb-2">Модуль готов к разработке интерфейса</h3>
            <p className="text-slate-400 mb-6 max-w-md mx-auto">
              Архитектура платформы поддерживает подключение этого модуля аналогично навигационному приложению. Вы можете запустить демо-симуляцию сессии.
            </p>
            <button
              onClick={() => setPlaying(true)}
              className="px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl shadow-lg transition flex items-center space-x-2 mx-auto"
            >
              <Play className="w-5 h-5" />
              <span>Запустить демо-тест</span>
            </button>
          </div>
        ) : (
          <div className="bg-slate-950 border border-indigo-500/30 rounded-2xl p-8 text-center animate-pulse">
            <h3 className="text-2xl font-bold text-white mb-2">Симуляция теста: {appManifest.title}</h3>
            <p className="text-indigo-400 mb-6">Сбор метрик и отправка телеметрии на сервер...</p>
            <div className="w-16 h-16 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto mb-6"></div>
            <button
              onClick={() => setPlaying(false)}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-sm transition"
            >
              Завершить демо
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

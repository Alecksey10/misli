import React, { useState, useEffect } from 'react';
import { bootstrap, logoutAccount } from './api';
import type { AppManifest, AuthUser } from './apps/contract';
import { APP_RUNNERS } from './apps/registry';
import { Navbar } from './components/Navbar';
import { Hub } from './components/Hub';
import { StatsView } from './components/StatsView';
import { PlaceholderApp } from './apps/PlaceholderApp';
import { AuthModal } from './components/AuthModal';

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [apps, setApps] = useState<AppManifest[]>([]);
  const [currentView, setCurrentView] = useState<'hub' | 'stats' | 'playing'>('hub');
  const [activeApp, setActiveApp] = useState<AppManifest | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | 'elevate' | null>(null);

  useEffect(() => {
    bootstrap()
      .then(data => {
        setUser(data.user);
        setApps(data.apps || []);
      })
      .catch(err => console.error('Bootstrap error', err))
      .finally(() => setLoadingUser(false));
  }, []);

  const handleSelectApp = (appManifest: AppManifest) => {
    setActiveApp(appManifest);
    setCurrentView('playing');
  };

  const handleBackToHub = () => {
    setActiveApp(null);
    setCurrentView('hub');
  };

  const handleLogout = async () => {
    await logoutAccount('pair');
    const data = await bootstrap(true);
    setUser(data.user);
  };

  if (loadingUser) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-400">
        Инициализация сессии и каталога...
      </div>
    );
  }

  const ActiveRunner = activeApp ? APP_RUNNERS[activeApp.app_id] : null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <Navbar
        currentView={currentView}
        setCurrentView={setCurrentView}
        user={user}
        onOpenAuth={mode => setAuthModalMode(mode)}
        onLogout={handleLogout}
      />

      <main className="flex-1">
        {currentView === 'hub' && <Hub initialApps={apps} onSelectApp={handleSelectApp} />}
        {currentView === 'stats' && <StatsView onOpenAuth={mode => setAuthModalMode(mode)} />}
        {currentView === 'playing' && activeApp && (
          ActiveRunner ? (
            <ActiveRunner appManifest={activeApp} onBack={handleBackToHub} />
          ) : (
            <PlaceholderApp appManifest={activeApp} onBack={handleBackToHub} />
          )
        )}
      </main>

      <AuthModal
        isOpen={authModalMode !== null}
        mode={authModalMode || 'login'}
        onClose={() => setAuthModalMode(null)}
        onSuccess={newUser => setUser(newUser)}
        isGuestUser={user?.is_guest}
      />
    </div>
  );
}

export default App;

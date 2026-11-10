import { Outlet } from 'react-router-dom';
import { SITE_THUMBNAILS } from '@/components/games/GameArt';
import { PreferenceSync } from '@/components/settings/PreferenceSync';
import { AppFooter } from './AppFooter';
import { AppHeader } from './AppHeader';

export function AppLayout() {
  return (
    <>
      {/* Outside the content stacking context so it stays behind everything. */}
      <div className="site-backdrop" aria-hidden="true">
        <picture>
          <source media="(min-width: 768px)" srcSet={SITE_THUMBNAILS.backgroundPc} />
          <img
            src={SITE_THUMBNAILS.backgroundMobile}
            alt=""
            className="site-backdrop-image"
            decoding="async"
            fetchPriority="low"
          />
        </picture>
        <div className="site-backdrop-overlay" />
      </div>

      <div className="site-shell flex min-h-dvh flex-col">
        <PreferenceSync />
        <AppHeader />
        <main className="relative z-10 mx-auto w-full max-w-6xl flex-1 px-4 py-8">
          <Outlet />
        </main>
        <AppFooter />
      </div>
    </>
  );
}

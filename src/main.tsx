import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
// Loads this device's saved theme (its own files, only if not Classic) before the first render.
import { themeReady } from '@/themes/theme';
import SavedTheme from '@/themes/SavedTheme';
// Catalog reads carry the server's answer version (cached for a year at that address).
import '@/api/answerVersions';
import App from '@/App';
import { firstScreenReady } from '@/screens';
import { SocketProvider } from '@/context/SocketContext.tsx';
import { AuthProvider } from '@/context/AuthContext.tsx';
import { HashRouter } from 'react-router-dom';
import ErrorBoundary from '@/components/organisms/layout/ErrorBoundary';
import { webPlatformAdapter } from '@/api/platform';
import { setPlatformAdapter } from '@/api/config';
import { installStaleBuildHandler, installServiceWorkerUpdates } from '@/utils/staleBuild';
import { setClientPlatformAdapter } from '@/api/client';
import { isTvApp } from '@/utils/helpers';

// After a deploy, reload into the new build instead of failing on the old one's files.
installStaleBuildHandler();
// A new build replaces the cached one at once (not on the next visit).
installServiceWorkerUpdates();

// Wire the web platform adapter (localStorage-backed token storage,
// clientType resolved via isTizenDevice()) into the networking layer. A
// native client port would call these with its own adapter instead.
setPlatformAdapter(webPlatformAdapter);
setClientPlatformAdapter(webPlatformAdapter);

// The TV apps (Samsung, LG) draw at 1280x720 and scale up, as the Android TV app does (1.5x on a
// 1080p TV): the LG app asks webOS for it (platforms/webos/appinfo.json); where the page is wider
// anyway, it is zoomed. tv/tv.css styles under html.tv.
if (isTvApp()) {
  document.documentElement.classList.add('tv');
  if (window.innerWidth > 1400) {
    const z = window.innerWidth / 1280;
    (document.documentElement.style as CSSStyleDeclaration & { zoom: string }).zoom = String(z);
    document.documentElement.classList.add('tv-zoom');
    document.documentElement.style.setProperty('--tv-h', `${window.innerHeight / z}px`);
  }
}

/** Tells the intro (index.html) the app's first screen is drawn: its logo fades out then. */
function IntroDone() {
  useEffect(() => { (window as unknown as { __pcIntroDone?: () => void }).__pcIntroDone?.(); }, []);
  return null;
}

// The intro (index.html) holds the first render until its logo has stopped moving: drawing the
// app on the main thread made the slide jump. No intro (reduced motion, Cast): at once.
const introGate: Promise<void> = (window as unknown as { __pcIntroGate?: Promise<void> }).__pcIntroGate ?? Promise.resolve();
// The saved theme's files and the first screen's, so the first frame is already it; never more than
// 3 s (a slow network draws Classic and a spinner first and switches when they arrive).
const filesGate = Promise.race([Promise.all([themeReady, firstScreenReady]), new Promise<void>((r) => setTimeout(r, 3000))]);
Promise.all([introGate, filesGate]).then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <IntroDone />
    <ErrorBoundary>
      <AuthProvider>
        <SocketProvider>
          <HashRouter>
            <SavedTheme />
            <App />
          </HashRouter>
        </SocketProvider>
      </AuthProvider>
    </ErrorBoundary>
  </StrictMode>
));

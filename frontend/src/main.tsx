import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app/App';
import { bindGameSoundUnlock } from '@/games/gameSounds';
import { initTheme } from '@/store/themeStore';
import '@/styles/index.css';

initTheme();
bindGameSoundUnlock();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

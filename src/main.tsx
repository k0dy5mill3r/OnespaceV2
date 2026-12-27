import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { followKeyboard } from './app/keyboard';
import { PlatformContext } from './app/PlatformContext';
import { loadPlatform } from './platform';
import './styles.css';

const platform = await loadPlatform();
if (platform.os === 'ios') followKeyboard();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PlatformContext value={platform}>
      <App />
    </PlatformContext>
  </StrictMode>,
);

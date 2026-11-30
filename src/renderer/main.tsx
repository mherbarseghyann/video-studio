import { createRoot } from 'react-dom/client';
import { App } from './App';
import { studio, ui } from './store';
import { setCspHandler, main } from './preview';
import './styles.css';

setCspHandler((m) => window.studio.metric({ name: 'csp-violation', ...m }));
main.onReady = (m) => { window.studio.previewReady({ durationFrames: m.durationFrames, fonts: m.fonts, url: main.url }); main.audio(true, ui.get().muted); };
window.studio.onState((s) => studio.set(s));
void window.studio.getState().then((s) => studio.set(s));
createRoot(document.getElementById('root')!).render(<App />);

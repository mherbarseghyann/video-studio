import { useEffect, useRef, useState } from 'react';
import { useStudio, useUi, setUi, ui, studio, toast, handle, api, remember, stagesFor, type Mode } from './store';
import { clock, cx } from './util';
import { Storyboard } from './modes/Storyboard';
import { Editor, splitSelected, deleteSelected } from './modes/Editor';
import { Review, reviewItems } from './modes/Review';
import { Brainstorm } from './modes/Brainstorm';
import { FinalReview } from './modes/FinalReview';
import { Home } from './Home';
import { BriefSheet } from './components/BriefSheet';
import { ExportSheet } from './components/ExportSheet';
import { Shortcuts } from './components/Shortcuts';
import { pause, toggle, seek, playback } from './playback';
import { main } from './preview';

export function setMode(m: Mode) {
  if (m !== 'editor' && playback.get().playing) void pause();
  remember('mode', m); setUi({ mode: m });
}

export function select(id: string, { seekTo = false } = {}) {
  const S = studio.get();
  setUi({ sel: id, multi: [], item: null });
  if (S?.agentChanges[id]?.every((c) => c.kind === 'disk')) void api().sceneSeen(id);
  const s = S?.scenes.find((x) => x.id === id);
  if (seekTo && s) void seek(s.start);
}

export async function undo() { handle(await api().undo()); }
export async function redo() { handle(await api().redo()); }

function Header() {
  const S = useStudio()!; const u = useUi();
  const needs = reviewItems(S).needs.length;
  const last = S.external[0];
  const [, tick] = useState(0);
  const fresh = Boolean(last) && Date.now() - new Date(last.at).getTime() < 8000;
  useEffect(() => { if (!fresh) return; const t = setTimeout(() => tick((n) => n + 1), 8200); return () => clearTimeout(t); }, [fresh, last?.at]);
  return (
    <header className="bar">
      <div className="bar-title">
        <button className="icon ghost home-btn" id="home-open" type="button" title="All projects" onClick={async () => { if (playback.get().playing) await pause(); handle(await api().closeProject()); }}>‹</button>
        <ProjectMenu /><span id="brand" className="muted">· {S.project.brandKit}</span></div>
      <nav className="modes" role="tablist" aria-label="Stage">
        {stagesFor(S.planningStages).map(([m, label, key]) => (
          <button key={m} role="tab" data-mode={m} aria-selected={u.mode === m} title={`${label} (${key})`} onClick={() => setMode(m)}>{label}</button>))}
        <span className="modes-sep" />
        <button role="tab" data-mode="review" aria-selected={u.mode === 'review'} title="Activity: Claude Code results, proposals and exports (A)" onClick={() => setMode('review')}>
          Activity{needs > 0 && <span className="badge" id="review-badge">{needs}</span>}
        </button>
      </nav>
      <div className="bar-right">
        <div className="history">
          <button className="icon ghost" id="undo" type="button" disabled={!S.history.undo} title={S.history.undo ? `Undo ${S.history.undo} (⌘Z)` : 'Nothing to undo'} onClick={undo}>↶</button>
          <button className="icon ghost" id="redo" type="button" disabled={!S.history.redo} title={S.history.redo ? `Redo ${S.history.redo} (⇧⌘Z)` : 'Nothing to redo'} onClick={redo}>↷</button>
        </div>
        <div className="seg" id="profiles" aria-label="Output format">
          {S.project.profiles.map((p) => <button key={p.id} type="button" title={p.label} className={p.id === S.profile.id ? 'on' : ''} onClick={() => api().setProfile(p.id)}><span className="prof-long">{p.label}</span><span className="prof-short">{/(\d+:\d+)/.exec(p.label)?.[1] ?? p.label}</span></button>)}
        </div>
        <button className="btn" id="brief-open" type="button" onClick={() => openBrief(undefined, u.mode === 'brainstorm' ? 'brainstorm' : 'revise-scenes')}>Brief Claude Code</button>
        <ExportButton />
        <span id="sync" className={cx('sync', S.errors.length ? 'error' : fresh && 'updated')} title={last ? `Last change on disk ${clock(last.at)}:\n${last.files.join('\n')}` : 'Watching the project folder for changes'}>
          <i /><span id="sync-text">{S.errors.length ? 'File problem' : fresh ? `Updated ${clock(last.at)}` : 'Synced'}</span>
        </span>
      </div>
    </header>
  );
}

/** Project name: a menu with the things you do to the project folder. */
function ProjectMenu() {
  const S = useStudio()!;
  const [open, setOpen] = useState(false); const [renaming, setRenaming] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) { setOpen(false); setRenaming(false); } }; addEventListener('mousedown', off); return () => removeEventListener('mousedown', off); }, [open]);
  const close = () => { setOpen(false); setRenaming(false); };
  return <div className="pmenu" ref={ref}>
    <button type="button" className="pmenu-btn" title="Project menu" onClick={() => setOpen(!open)}><span className="dot" /><strong id="project-name">{S.project.name}</strong><span className="caret-down">▾</span></button>
    {open && <div className="pmenu-pop" role="menu">
      {renaming ? <form onSubmit={async (e) => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('n') as HTMLInputElement).value; if (handle(await api().renameProject(v), 'Project renamed')?.ok) close(); }}>
        <input name="n" type="text" defaultValue={S.project.name} autoFocus onKeyDown={(e) => { if (e.key === 'Escape') close(); }} />
        <div className="row-gap" style={{ justifyContent: 'flex-end', marginTop: 8 }}><button type="button" className="btn sm" onClick={close}>Cancel</button><button className="btn sm primary">Rename</button></div></form>
        : <>
          <button type="button" role="menuitem" onClick={() => setRenaming(true)}>Rename…</button>
          <button type="button" role="menuitem" onClick={() => { void api().openTerminal(); close(); toast('Terminal opened in the project folder. Start claude there.'); }}>Open in Terminal <span className="muted small">for Claude Code</span></button>
          <button type="button" role="menuitem" onClick={() => { void api().revealProject(); close(); }}>Show in Finder</button>
          <div className="pmenu-sep" />
          <button type="button" role="menuitem" onClick={() => { close(); setUi({ helpOpen: true }); }}>Keyboard shortcuts <span className="muted small">?</span></button>
          <div className="pmenu-path muted small" title={S.root}>{S.root.replace(/^\/Users\/[^/]+/, '~')}</div>
        </>}
    </div>}
  </div>;
}

export function openBrief(ids?: string[], type = 'revise-scenes') {
  const u = ui.get();
  setUi({ briefOpen: true, briefType: type, briefScope: type === 'brainstorm' ? [] : ids?.length ? ids : u.multi.length ? u.multi : u.sel ? [u.sel] : [] });
}

function ExportButton() {
  const S = useStudio()!;
  const live = S.renders.find((r) => r.status === 'rendering' || r.status === 'validating');
  return <button className={cx('btn', live && 'exporting')} id="export-open" type="button" onClick={() => setUi({ exportOpen: true })} title="Export MP4 on this Mac">
    {live ? <><span className="mini-bar"><i style={{ width: `${live.status === 'validating' ? 100 : live.live?.percent ?? 0}%` }} /></span>{live.status === 'validating' ? 'Checking…' : `Exporting ${live.live?.percent ?? 0}%`}</> : 'Export'}
  </button>;
}

function Banner() {
  const S = useStudio()!;
  if (!S.errors.length) return null;
  return <div id="banner" className="banner"><strong>{S.errors.length} problem{S.errors.length > 1 ? 's' : ''} in project files. </strong>{S.errors[0].file}: {S.errors[0].message}. <span className="muted">Showing the last valid version. Nothing was overwritten.</span></div>;
}

function Toast() {
  const { toast: t } = useUi();
  return t ? <div id="toast" className={cx('toast', t.bad && 'bad')} key={t.id}>{t.text}</div> : null;
}

export function App() {
  const S = useStudio(); const u = useUi();
  const bodyRef = useRef(document.body);
  useEffect(() => { bodyRef.current.dataset.mode = u.mode; }, [u.mode]);
  useEffect(() => { document.body.classList.toggle('has-banner', Boolean(S?.errors?.length)); }, [S?.errors?.length]);
  // A different project: drop selections that belong to the last one.
  useEffect(() => { setUi({ boardSel: null, item: null, multi: [] }); }, [S?.root]);
  // Without planning stages, a project never opens on Brainstorm or Storyboard.
  useEffect(() => { if (S?.ready && !S.planningStages && (u.mode === 'brainstorm' || u.mode === 'storyboard')) setMode('editor'); }, [S?.ready, S?.planningStages, u.mode]);
  // Keep a valid selection.
  useEffect(() => { if (S?.ready && (!u.sel || !S.scenes.some((s) => s.id === u.sel))) setUi({ sel: S.scenes[0]?.id ?? null }); }, [S, u.sel]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement as HTMLElement)?.tagName ?? '');
      if (e.metaKey && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); void (e.shiftKey ? redo() : undo()); return; }
      if (e.metaKey && e.key.toLowerCase() === 'b' && !typing && ui.get().mode === 'editor') { e.preventDefault(); void splitSelected(); return; }
      if (!typing && ui.get().mode === 'editor' && ui.get().item) {
        if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); void deleteSelected(); return; }
        if (e.key === 'Escape') { setUi({ item: null }); return; }
      }
      if (!typing && e.key === '?') { setUi({ helpOpen: !ui.get().helpOpen }); return; }
      if (typing || ui.get().briefOpen || ui.get().exportOpen || ui.get().helpOpen || e.metaKey || e.ctrlKey) return;
      const S = studio.get(); const st = ui.get(); if (!S) return;
      const k = e.key;
      const stage = stagesFor(S.planningStages).find((x) => x[2] === k); if (stage) { setMode(stage[0]); return; }
      if (k === 'a' || k === 'A') { setMode(ui.get().mode === 'review' ? (S.planningStages ? 'storyboard' : 'editor') : 'review'); return; }
      if ((k === 'g' || k === 'G') && st.mode === 'storyboard') { const v = st.sbView === 'canvas' ? 'grid' : 'canvas'; remember('sbView', v); setUi({ sbView: v }); return; }
      if ((k === 'l' || k === 'L') && st.mode === 'editor') { setUi({ addOpen: !st.addOpen }); return; }
      if (st.mode === 'editor') {
        const f = playback.get().frame;
        if (k === ' ') { e.preventDefault(); void toggle(); }
        else if (k === 'ArrowLeft') void seek(f - (e.shiftKey ? S.fps : 1));
        else if (k === 'ArrowRight') void seek(f + (e.shiftKey ? S.fps : 1));
        else if (k === '[' || k === ']') { const i = S.scenes.findIndex((s) => s.id === playback.get().sceneId); const s = S.scenes[Math.max(0, Math.min(S.scenes.length - 1, i + (k === '[' ? -1 : 1)))]; select(s.id, { seekTo: true }); }
        else if (k === 's' || k === 'S') setUi({ safe: !st.safe });
      } else if (st.mode === 'storyboard' && st.sbView === 'grid') {
        const i = S.scenes.findIndex((s) => s.id === st.sel);
        if ((k === 'ArrowLeft' || k === 'ArrowRight') && e.altKey && st.sel) {
          e.preventDefault();
          const to = Math.max(0, Math.min(S.scenes.length - 1, i + (k === 'ArrowLeft' ? -1 : 1)));
          if (to !== i) void api().moveScene(st.sel, to, S.revisions['storyboard/scenes.json']).then((r) => handle(r, 'Scene moved'));
        } else if (k === 'ArrowLeft' || k === 'ArrowRight') {
          const s = S.scenes[Math.max(0, Math.min(S.scenes.length - 1, (i < 0 ? 0 : i) + (k === 'ArrowLeft' ? -1 : 1)))]; select(s.id);
        } else if (k === 'Enter' && st.sel) { select(st.sel, { seekTo: true }); setMode('editor'); }
      }
    };
    addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey);
  }, []);

  if (S?.home) return <><Home /><Toast /></>;
  if (!S?.ready) return <div className="empty" style={{ marginTop: 120 }}>Opening project…</div>;
  return (
    <>
      <Header />
      <Banner />
      <main className="view">
        {S.planningStages && <Brainstorm />}
        {S.planningStages && <Storyboard />}
        <Editor />
        <FinalReview />
        <Review />
      </main>
      <BriefSheet />
      <ExportSheet />
      <Shortcuts />
      <Toast />
    </>
  );
}

// Measurement and inspection hooks for the UI test harness only.
window.__ui = {
  mode: (m: Mode) => setMode(m),
  sbView: (v: 'canvas' | 'grid') => { remember('sbView', v); setUi({ sbView: v }); },
  panels: (p: { layers: boolean; strip: boolean }) => { remember('panels', p); setUi({ panels: p }); },
  frameReady: () => main.ready,
  state: () => { const u = ui.get(); const p = playback.get(); return { mode: u.mode, sel: u.sel, multi: u.multi, playing: p.playing, frame: p.frame, playingScene: p.sceneId, review: u.review, tab: u.tab, safe: u.safe }; },
  rect: (sel: string) => { const n = document.querySelector(sel); if (!n) return null; n.scrollIntoView({ block: 'nearest' }); const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, left: r.left, right: r.right, top: r.top }; },
  async seekBench(n = 30) { const S = studio.get()!; const ms: number[] = []; for (let i = 0; i < n; i++) { const t0 = performance.now(); await seek((i * 97) % S.totalFrames); ms.push(performance.now() - t0); } ms.sort((a, b) => a - b); return { n, medianMs: ms[n >> 1], p90Ms: ms[Math.floor(n * 0.9)], maxMs: ms.at(-1) }; },
  async playBench(seconds = 2, from = 150) { await seek(from); toggle(); await new Promise((r) => setTimeout(r, seconds * 1000)); const r = await main.stop(); await pause(); return r ? { fps: r.frames / r.seconds, ...r } : null; },
  probe: () => ({ require: typeof (window as unknown as { require?: unknown }).require, process: typeof (window as unknown as { process?: unknown }).process, studioKeys: Object.keys(window.studio) }),
  toast,
  seek: (f: number) => seek(f),
  item: () => ui.get().item,
  audio: () => main.lastAudio,
  ui: () => ui.get(),
};

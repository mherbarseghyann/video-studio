// Storyboard canvas: scenes as frames on an infinite board, sticky notes, and the sequence strip.
// Layout lives in storyboard/board.json (app-only). Order lives only in scenes.json: the strip and ⌥←/→ change it, positions never do.
// Figma-like: floating tools at the bottom, a collapsible scene list on the left, and a right panel only while something is selected.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from 'react';
import { useStudio, useUi, setUi, ui, api, rev, handle, runEdit, remember, newId } from '../store';
import { clock, cx, secs } from '../util';
import { select, setMode, openBrief } from '../App';
import { seek } from '../playback';
import { Field, CommentsTab } from './Storyboard';
import type { Scene, StudioState } from '../types';

type View = { x: number; y: number; zoom: number };
type Tool = 'move' | 'hand' | 'note';
const GAP = 64;
const NOTE = { w: 168, h: 128 };
const SCENES = 'storyboard/scenes.json'; const BOARD = 'storyboard/board.json';

/** Frame size on the board for the active format. */
export const frameSize = (S: StudioState) => { const vertical = S.profile.height > S.profile.width; const w = vertical ? 180 : 320; return { w, h: Math.round(w * S.profile.height / S.profile.width) }; };

/** Scene positions: the saved node, else a default slot in a row by order. */
function positions(S: StudioState) {
  const { w } = frameSize(S);
  const saved = new Map(S.board.nodes.filter((n) => n.kind === 'scene').map((n) => [(n as { sceneId: string }).sceneId, n]));
  return new Map(S.scenes.map((s, i) => { const n = saved.get(s.id); return [s.id, n ? { x: n.x, y: n.y, nodeId: n.id } : { x: i * (w + GAP), y: 0, nodeId: `n-${s.id}` }]; }));
}

export const sceneState = (s: Scene) => (s.status === 'approved' ? 'shot' : s.storyApproval ? 'story' : 'draft');
const STATE_LABEL = { draft: 'Story in progress', story: 'Story approved', shot: 'Shot approved' } as const;

/** Open the scene in the Editor, a little inside it (the first frame of an animated scene is often still empty). */
export function sendToEditor(s: Scene) { select(s.id); void seek(s.start + Math.min(s.durationFrames - 1, 24)); setUi({ addOpen: s.status !== 'approved' }); setMode('editor'); }
export async function approveStory(s: Scene) {
  return runEdit(`Approve story of ${s.title}`, [{ op: 'setStoryApproval', sceneId: s.id, approval: { at: new Date().toISOString() } }], [SCENES], `Story of ${s.title} approved. Send it to the Editor to add motion and sound.`);
}

export function Canvas() {
  const S = useStudio()!; const u = useUi();
  const vpKey = `vp:${S.root}`;
  const [view, setView] = useState<View>(() => { try { return JSON.parse(localStorage.getItem(vpKey) ?? 'null') ?? { x: 80, y: 120, zoom: 1 }; } catch { return { x: 80, y: 120, zoom: 1 }; } });
  const [tool, setTool] = useState<Tool>('move');
  const [space, setSpace] = useState(false);
  const [drag, setDrag] = useState<{ kind: 'pan' | 'node'; id?: string; nodeKind?: 'scene' | 'note'; sx: number; sy: number; ox: number; oy: number; moved: boolean; dx: number; dy: number } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const pos = useMemo(() => positions(S), [S]);
  const notes = useMemo(() => S.board.nodes.filter((n) => n.kind === 'note') as { id: string; text: string; color: string; x: number; y: number }[], [S.board.nodes]);
  const { w: fw, h: fh } = frameSize(S);

  useEffect(() => { const t = setTimeout(() => { try { localStorage.setItem(vpKey, JSON.stringify(view)); } catch { /* optional */ } }, 300); return () => clearTimeout(t); }, [view, vpKey]);

  const toWorld = (cx0: number, cy0: number) => { const r = ref.current!.getBoundingClientRect(); return { x: (cx0 - r.left - view.x) / view.zoom, y: (cy0 - r.top - view.y) / view.zoom }; };
  const fit = (ids?: string[]) => {
    const r = ref.current?.getBoundingClientRect(); if (!r) return;
    const boxes = [...S.scenes.filter((s) => !ids || ids.includes(s.id)).map((s) => { const p = pos.get(s.id)!; return { x: p.x, y: p.y - 28, w: fw, h: fh + 28 }; }),
      ...(ids ? [] : notes.map((n) => ({ x: n.x, y: n.y, w: NOTE.w, h: NOTE.h })))];
    if (!boxes.length) return;
    const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y)), x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
    const zoom = Math.max(0.15, Math.min(ids ? 1.5 : 1.2, (r.width - 160) / (x1 - x0), (r.height - 200) / (y1 - y0)));
    setView({ zoom, x: (r.width - (x1 - x0) * zoom) / 2 - x0 * zoom, y: (r.height - 60 - (y1 - y0) * zoom) / 2 - y0 * zoom });
  };
  useLayoutEffect(() => { if (!localStorage.getItem(vpKey)) fit(); }, []); // first visit: show everything
  // New scenes (a promoted idea, a duplicate, a Library item) can land outside the view: show everything again.
  const count = useRef(S.scenes.length);
  useEffect(() => { if (S.scenes.length > count.current) setTimeout(() => fit(), 50); count.current = S.scenes.length; }, [S.scenes.length]);
  useEffect(() => { (window.__ui as Record<string, unknown>).canvasFit = () => fit(); (window.__ui as Record<string, unknown>).canvasView = () => view; });

  const selScene = u.boardSel?.startsWith('scene:') ? u.boardSel.slice(6) : null;
  const selNote = u.boardSel?.startsWith('note:') ? u.boardSel.slice(5) : null;
  const pick = (kind: 'scene' | 'note', id: string) => { if (kind === 'scene') select(id); setUi({ boardSel: `${kind}:${id}` }); };

  // ---------- pointer: pan, move frames and notes, place notes ----------
  const onDown = (e: RPointerEvent, target?: { kind: 'scene' | 'note'; id: string }) => {
    if (editing) setEditing(null); // leaving the note saves it (the editor flushes on unmount)
    const panning = e.button === 1 || tool === 'hand' || space;
    if (!target || panning) {
      if (!panning && tool === 'note') { void addNote(e.clientX, e.clientY); return; }
      if (!panning) setUi({ boardSel: null });
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setDrag({ kind: 'pan', sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false, dx: 0, dy: 0 });
      e.stopPropagation(); return;
    }
    e.stopPropagation();
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = target.kind === 'scene' ? pos.get(target.id)! : notes.find((n) => n.id === target.id)!;
    setDrag({ kind: 'node', id: target.id, nodeKind: target.kind, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y, moved: false, dx: 0, dy: 0 });
  };
  const onMove = (e: RPointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    const moved = drag.moved || Math.hypot(dx, dy) > 4;
    if (drag.kind === 'pan') { if (moved) setView((v) => ({ ...v, x: drag.ox + dx, y: drag.oy + dy })); setDrag({ ...drag, moved }); }
    else setDrag({ ...drag, moved, dx: dx / view.zoom, dy: dy / view.zoom });
  };
  const onUp = async () => {
    const d = drag; setDrag(null); if (!d) return;
    if (d.kind === 'pan') return;
    if (!d.moved) { pick(d.nodeKind!, d.id!); return; }
    const x = Math.round(d.ox + d.dx), y = Math.round(d.oy + d.dy);
    if (d.nodeKind === 'scene') {
      const nodeId = pos.get(d.id!)!.nodeId;
      pick('scene', d.id!);
      await runEdit('Move frame', [{ op: 'placeNodes', nodes: [{ id: nodeId, kind: 'scene', sceneId: d.id, x, y }] }], [BOARD]);
    } else { pick('note', d.id!); await runEdit('Move note', [{ op: 'placeNodes', nodes: [{ id: d.id, kind: 'note', x, y }] }], [BOARD]); }
  };
  const onWheel = (e: RWheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      const r = ref.current!.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
      setView((v) => { const zoom = Math.max(0.15, Math.min(3, v.zoom * Math.exp(-e.deltaY * 0.01))); return { zoom, x: mx - (mx - v.x) * zoom / v.zoom, y: my - (my - v.y) * zoom / v.zoom }; });
    } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
  };
  const zoomBy = (k: number) => { const r = ref.current!.getBoundingClientRect(); const mx = r.width / 2, my = r.height / 2; setView((v) => { const zoom = Math.max(0.15, Math.min(3, v.zoom * k)); return { zoom, x: mx - (mx - v.x) * zoom / v.zoom, y: my - (my - v.y) * zoom / v.zoom }; }); };

  async function addNote(clientX?: number, clientY?: number) {
    const r = ref.current!.getBoundingClientRect();
    const p = clientX !== undefined ? toWorld(clientX, clientY!) : toWorld(r.left + r.width / 2, r.top + r.height / 2);
    const id = newId('note');
    const res = await runEdit('Add note', [{ op: 'addNote', node: { id, text: '', color: 'yellow', x: Math.round(p.x - NOTE.w / 2), y: Math.round(p.y - NOTE.h / 2) } }], [BOARD]);
    if (res?.ok) { setTool('move'); setUi({ boardSel: `note:${id}` }); setEditing(id); }
  }
  async function addScene() {
    const id = newId('s');
    const r = await runEdit('Add scene', [{ op: 'addScene', scene: { id, title: `Scene ${S.scenes.length + 1}`, onScreenCopy: '' } }], [SCENES], 'Scene added at the end of the sequence');
    if (r?.ok) setUi({ boardSel: `scene:${id}`, sel: id });
  }

  // ---------- keys (only on the canvas, never while typing) ----------
  useEffect(() => {
    const typing = () => /INPUT|TEXTAREA|SELECT/.test((document.activeElement as HTMLElement)?.tagName ?? '');
    const down = (e: KeyboardEvent) => {
      const st = ui.get(); if (st.mode !== 'storyboard' || st.sbView !== 'canvas' || typing() || st.briefOpen || st.exportOpen || e.metaKey || e.ctrlKey) return;
      const k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); setSpace(true); }
      else if (k === 'v') setTool('move'); else if (k === 'h') setTool('hand'); else if (k === 'n') setTool('note');
      else if (e.key === '!' || (e.shiftKey && k === '1')) fit();
      else if (e.shiftKey && (k === '0' || e.key === ')')) setView((v) => ({ ...v, zoom: 1 }));
      else if (k === 'escape') { setUi({ boardSel: null }); setTool('move'); }
      else if ((k === 'backspace' || k === 'delete') && st.boardSel?.startsWith('note:')) { void runEdit('Delete note', [{ op: 'removeNodes', ids: [st.boardSel.slice(5)] }], [BOARD], 'Note deleted. ⌘Z brings it back.'); setUi({ boardSel: null }); }
      else if (k === 'enter' && st.boardSel?.startsWith('scene:')) { const s = S.scenes.find((x) => x.id === st.boardSel!.slice(6)); if (s && sceneState(s) !== 'draft') sendToEditor(s); }
    };
    const up = (e: KeyboardEvent) => { if (e.key === ' ') setSpace(false); };
    addEventListener('keydown', down); addEventListener('keyup', up);
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up); };
  }, [S, pos]);

  const at = (id: string, kind: 'scene' | 'note') => {
    const base = kind === 'scene' ? pos.get(id)! : notes.find((n) => n.id === id)!;
    return drag?.kind === 'node' && drag.id === id && drag.moved ? { x: drag.ox + drag.dx, y: drag.oy + drag.dy } : base;
  };
  const grid = 24 * view.zoom;

  return (
    <div className={cx('cv-wrap', u.panels.layers && 'with-layers', u.boardSel && 'with-panel')}>
      {u.panels.layers && <Layers notes={notes} onFocus={(id) => fit([id])} />}
      <div className={cx('cv', (tool === 'hand' || space) && 'is-hand', drag?.kind === 'pan' && drag.moved && 'is-panning', tool === 'note' && 'is-note')} ref={ref} id="canvas"
        style={{ backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        onPointerDown={(e) => onDown(e)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)} onWheel={onWheel}>
        <div className="cv-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          <svg className="cv-links" style={{ overflow: 'visible' }} width="1" height="1">
            <defs><marker id="cv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="currentColor" /></marker></defs>
            {S.scenes.slice(1).map((s, i) => { const a = at(S.scenes[i].id, 'scene'), b = at(s.id, 'scene');
              return <line key={s.id} x1={a.x + fw} y1={a.y + fh / 2} x2={b.x - 6} y2={b.y + fh / 2} markerEnd="url(#cv-arrow)" />; })}
          </svg>
          {S.scenes.map((s, i) => { const p = at(s.id, 'scene'); const st = sceneState(s); const agent = S.agentChanges[s.id];
            return <div key={s.id} className={cx('frame', selScene === s.id && 'is-selected', drag?.id === s.id && drag.moved && 'is-lifted')} data-frame={s.id} style={{ left: p.x, top: p.y, width: fw }}
              onPointerDown={(e) => onDown(e, { kind: 'scene', id: s.id })} onDoubleClick={() => { if (st !== 'draft') sendToEditor(s); }}>
              <div className="frame-label"><span className="num">{i + 1}</span><b>{s.title}</b><span className={cx('state-dot', st)} title={STATE_LABEL[st]} />{agent && <span className="agent-tag mini">Claude</span>}</div>
              <div className="frame-thumb" style={{ height: fh }}>{s.thumb ? <img src={s.thumb} alt="" draggable={false} /> : <span className="ph">Rendering…</span>}
                {s.openComments > 0 && <span className="frame-comments" title="Open comments">{s.openComments}</span>}</div>
            </div>; })}
          {notes.map((n) => { const p = at(n.id, 'note');
            return <div key={n.id} className={cx('note', n.color, selNote === n.id && 'is-selected')} data-note={n.id} style={{ left: p.x, top: p.y, width: NOTE.w, minHeight: NOTE.h }}
              onPointerDown={(e) => onDown(e, { kind: 'note', id: n.id })} onDoubleClick={() => setEditing(n.id)}>
              {editing === n.id ? <NoteEditor id={n.id} text={n.text} onDone={() => setEditing(null)} />
                : <p>{n.text || <span className="muted">Double-click to write</span>}</p>}
            </div>; })}
        </div>
        <Toolbar tool={tool} setTool={setTool} zoom={view.zoom} onZoom={zoomBy} onFit={() => fit()} onAddScene={addScene} />
        {!u.panels.layers && <button className="cv-float-btn left" type="button" title="Show scene list" onClick={() => { const p = { ...u.panels, layers: true }; remember('panels', p); setUi({ panels: p }); }}>☰ Scenes</button>}
      </div>
      {u.boardSel && <aside className="cv-panel" id="cv-panel">{selScene ? <ScenePanel key={selScene} id={selScene} /> : selNote ? <NotePanel id={selNote} /> : null}</aside>}
      <Strip />
    </div>
  );
}

/**
 * Inline note editor. Saves 0.8 s after typing stops and when it closes; blur alone is not enough
 * (Chromium skips blur while the window has no system focus). Typing in one note is one undo step.
 */
function NoteEditor({ id, text, onDone }: { id: string; text: string; onDone: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null); const saved = useRef(text); const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = () => { clearTimeout(timer.current); const v = ref.current?.value ?? saved.current; if (v === saved.current) return; saved.current = v;
    void runEdit('Edit note', [{ op: 'setNoteText', id, text: v }], [BOARD], undefined, `note:${id}`); };
  useEffect(() => { ref.current?.focus(); return () => flush(); }, []);
  return <textarea ref={ref} defaultValue={text} placeholder="Write a note…" data-role="note-text" onPointerDown={(e) => e.stopPropagation()}
    onInput={() => { clearTimeout(timer.current); timer.current = setTimeout(flush, 800); }} onBlur={() => { flush(); onDone(); }}
    onKeyDown={(e) => { if (e.key === 'Escape') { flush(); onDone(); } }} />;
}

function Toolbar({ tool, setTool, zoom, onZoom, onFit, onAddScene }: { tool: Tool; setTool: (t: Tool) => void; zoom: number; onZoom: (k: number) => void; onFit: () => void; onAddScene: () => void }) {
  const T = ({ t, label, keyName, icon }: { t: Tool; label: string; keyName: string; icon: string }) =>
    <button type="button" className={cx('tb', tool === t && 'on')} data-tool={t} title={`${label} (${keyName})`} onPointerDown={(e) => e.stopPropagation()} onClick={() => setTool(t)}>{icon}</button>;
  return <div className="cv-toolbar" onPointerDown={(e) => e.stopPropagation()}>
    <T t="move" label="Move" keyName="V" icon="➤" /><T t="hand" label="Hand" keyName="H or hold Space" icon="✋" /><T t="note" label="Sticky note" keyName="N" icon="▭" />
    <span className="tb-sep" />
    <button type="button" className="tb wide" data-action="add-scene" title="Add a scene at the end of the sequence" onClick={onAddScene}>＋ Scene</button>
    <span className="tb-sep" />
    <button type="button" className="tb" title="Zoom out" onClick={() => onZoom(1 / 1.25)}>−</button>
    <button type="button" className="tb wide zoom" title="Zoom to fit (⇧1)" onClick={onFit}>{Math.round(zoom * 100)}%</button>
    <button type="button" className="tb" title="Zoom in" onClick={() => onZoom(1.25)}>+</button>
  </div>;
}

function Layers({ notes, onFocus }: { notes: { id: string; text: string }[]; onFocus: (id: string) => void }) {
  const S = useStudio()!; const u = useUi();
  const close = () => { const p = { ...u.panels, layers: false }; remember('panels', p); setUi({ panels: p }); };
  return <aside className="cv-layers" id="cv-layers">
    <div className="panel-head"><h3>Scenes</h3><span className="muted small">{S.scenes.length}</span><button className="icon ghost sm" type="button" title="Hide (collapse) the scene list" onClick={close}>‹</button></div>
    <ol className="layer-list">{S.scenes.map((s, i) => <li key={s.id} className={cx(u.boardSel === `scene:${s.id}` && 'on')} onClick={() => { select(s.id); setUi({ boardSel: `scene:${s.id}` }); onFocus(s.id); }}>
      <span className="num">{i + 1}</span><span className="layer-name">{s.title}</span><span className={cx('state-dot', sceneState(s))} title={STATE_LABEL[sceneState(s)]} /></li>)}</ol>
    {notes.length > 0 && <><div className="panel-head sub"><h3>Notes</h3><span className="muted small">{notes.length}</span></div>
      <ol className="layer-list">{notes.map((n) => <li key={n.id} className={cx(u.boardSel === `note:${n.id}` && 'on')} onClick={() => setUi({ boardSel: `note:${n.id}` })}><span className="num">▭</span><span className="layer-name">{n.text || 'Empty note'}</span></li>)}</ol></>}
    <p className="layer-help muted small">Order comes from the sequence below. Move frames anywhere you like.</p>
  </aside>;
}

/** The ordered sequence: the only place (with ⌥←/→) that changes scene order. Collapsible. */
function Strip() {
  const S = useStudio()!; const u = useUi();
  const [drag, setDrag] = useState<{ id: string; x: number; to: number; moved: boolean } | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const toggle = () => { const p = { ...u.panels, strip: !u.panels.strip }; remember('panels', p); setUi({ panels: p }); };
  const total = S.scenes.reduce((n, s) => n + s.durationFrames, 0);
  const drafts = S.scenes.filter((s) => sceneState(s) === 'draft');
  const indexAt = (x: number) => { let best = 0; [...(listRef.current?.children ?? [])].forEach((c, i) => { const r = (c as HTMLElement).getBoundingClientRect(); if (x > r.left + r.width / 2) best = i + 1; }); return best; };
  return <div className={cx('strip', !u.panels.strip && 'collapsed')} id="sequence-strip">
    <button className="strip-head" type="button" onClick={toggle} title={u.panels.strip ? 'Collapse the sequence' : 'Show the sequence'}>
      <span>{u.panels.strip ? '▾' : '▸'}</span><b>Sequence</b><span className="muted small">{S.scenes.length} scenes · {secs(total, S.fps)}</span>
      <span className="muted small strip-legend"><i className="state-dot draft" /> story in progress <i className="state-dot story" /> story approved <i className="state-dot shot" /> shot approved</span>
    </button>
    {drafts.length > 1 && <button type="button" className="btn sm strip-bulk" data-action="approve-all-stories" title="Approve the story of every scene that is still in progress (one undo step)"
      onClick={() => runEdit(`Approve ${drafts.length} stories`, drafts.map((s) => ({ op: 'setStoryApproval', sceneId: s.id, approval: { at: new Date().toISOString() } })), [SCENES], `${drafts.length} stories approved. Send scenes to the Editor to add motion and sound.`)}>Approve all stories ({drafts.length})</button>}
    {u.panels.strip && <ol className="strip-list" ref={listRef}
      onPointerMove={(e) => { if (!drag) return; const moved = drag.moved || Math.abs(e.clientX - drag.x) > 6; if (moved) setDrag({ ...drag, moved, to: indexAt(e.clientX) }); }}
      onPointerUp={async () => { const d = drag; setDrag(null); if (!d) return; if (!d.moved) { select(d.id); setUi({ boardSel: `scene:${d.id}` }); return; }
        const from = S.scenes.findIndex((s) => s.id === d.id); const to = d.to > from ? d.to - 1 : d.to;
        if (to !== from) handle(await api().moveScene(d.id, to, rev()), 'Scene moved in the sequence'); }}
      onPointerCancel={() => setDrag(null)}>
      {S.scenes.map((s, i) => <li key={s.id} data-strip={s.id} className={cx(u.boardSel === `scene:${s.id}` && 'on', drag?.moved && drag.id === s.id && 'is-lifted', drag?.moved && drag.to === i && 'drop-before', drag?.moved && drag.to === S.scenes.length && i === S.scenes.length - 1 && 'drop-after')}
        style={{ flexGrow: s.durationFrames }} onPointerDown={(e) => { if (e.button !== 0) return; (e.currentTarget.parentElement as HTMLElement).setPointerCapture(e.pointerId); setDrag({ id: s.id, x: e.clientX, to: -1, moved: false }); }}>
        <div className="strip-thumb">{s.thumb ? <img src={s.thumb} alt="" draggable={false} /> : null}<span className="num">{i + 1}</span></div>
        <div className="strip-meta"><span className={cx('state-dot', sceneState(s))} /><b>{s.title}</b><span className="muted">{secs(s.durationFrames, S.fps)}</span></div>
      </li>)}
    </ol>}
  </div>;
}

/** Right panel for one scene: only what the next step needs, the rest folded away. */
function ScenePanel({ id }: { id: string }) {
  const S = useStudio()!;
  const s = S.scenes.find((x) => x.id === id);
  if (!s) return null;
  const i = S.scenes.indexOf(s); const st = sceneState(s); const locked = st !== 'draft';
  const comments = S.comments.filter((c) => c.anchor.sceneId === s.id); const open = comments.filter((c) => c.status === 'open');
  const agent = S.agentChanges[s.id];
  const nudge = async (d: number) => handle(await api().setDuration(s.id, Math.max(6, s.durationFrames + d), rev()), `${s.title} is now ${secs(Math.max(6, s.durationFrames + d), S.fps)}`);
  return <>
    <div className="cvp-head">
      <span className="num">{i + 1}</span>
      <Field scene={s} field="title" locked={locked} as="input" aria-label="Scene title" />
      <button className="icon ghost sm" type="button" title="Close (Esc)" onClick={() => setUi({ boardSel: null })}>✕</button>
    </div>
    <div className="cvp-state"><span className={cx('state-dot', st)} />{STATE_LABEL[st]}<span className="muted"> · {secs(s.durationFrames, S.fps)}</span>
      {s.origin && <span className="muted"> · from {s.origin.kind === 'library' ? 'Library' : s.origin.kind === 'idea' ? 'idea' : s.origin.kind} “{s.origin.title}”</span>}</div>
    <div className="cvp-primary">
      {st === 'draft' && <button className="btn approve wide" type="button" data-action="approve-story" onClick={() => approveStory(s)}>Approve story</button>}
      {st === 'story' && <><button className="btn primary wide" type="button" data-action="send-to-editor" onClick={() => sendToEditor(s)}>Send to Editor →</button>
        <p className="muted small">Add motion, sounds and transitions there. Approve the shot when it is done.</p>
        <button className="link small" type="button" data-action="reopen-story" onClick={() => runEdit(`Reopen story of ${s.title}`, [{ op: 'setStoryApproval', sceneId: s.id, approval: null }], [SCENES], 'Story reopened: text and length can change again')}>Reopen story</button></>}
      {st === 'shot' && <><button className="btn wide" type="button" onClick={() => sendToEditor(s)}>Open in Editor</button>
        <p className="muted small">Shot approved {s.approval?.at ? `at ${clock(s.approval.at)}` : ''}. Request changes in the Editor to change it.</p></>}
    </div>
    {agent && <div className="notice agent"><span className="agent-tag">{agent.some((a) => a.kind === 'proposal') ? 'Claude Code proposes a change' : 'Claude Code changed this scene'}</span>
      <button className="btn pill" type="button" onClick={() => setMode('review')}>Review</button></div>}
    <details className="cvp-sec" open><summary>Story</summary>
      <label className="field-label">On-screen copy</label><Field scene={s} field="onScreenCopy" locked={locked} rows={3} placeholder="Text shown in the video." />
      <label className="field-label">Spoken copy</label><Field scene={s} field="spokenCopy" locked={locked} rows={2} placeholder="Voiceover or spoken line." />
      <label className="field-label">Objective</label><Field scene={s} field="objective" locked={locked} rows={2} placeholder="One sentence: what this scene must do." />
      <div className="len-row"><span className="field-label" style={{ margin: 0 }}>Length</span><b>{secs(s.durationFrames, S.fps)}</b>
        {!locked && <><button className="btn sm" type="button" onClick={() => nudge(-S.fps / 2)}>−0.5 s</button><button className="btn sm" type="button" onClick={() => nudge(S.fps / 2)}>+0.5 s</button></>}</div>
    </details>
    <details className="cvp-sec"><summary>Direction</summary><Field scene={s} field="direction" locked={locked} rows={4} placeholder="Look, motion and pacing." /></details>
    <details className="cvp-sec" open={open.length > 0}><summary>Comments{open.length ? ` (${open.length})` : ''}</summary><CommentsTab scene={s} comments={comments} /></details>
    <details className="cvp-sec"><summary>More</summary>
      <div className="cvp-more">
        <button className="btn" type="button" onClick={() => openBrief([s.id])}>Brief Claude Code</button>
        <button className="btn" type="button" data-action="duplicate-scene" onClick={async () => { const nid = newId('s'); const r = await runEdit(`Duplicate ${s.title}`, [{ op: 'duplicateScene', sceneId: s.id, newSceneId: nid }], [SCENES, 'edit/timeline.json', 'edit/captions.json'], `${s.title} duplicated`); if (r?.ok) setUi({ boardSel: `scene:${nid}`, sel: nid }); }}>Duplicate</button>
        <button className="btn" type="button" data-action="park-scene" disabled={st === 'shot' || S.scenes.length === 1} title="Take it out of the sequence and keep it as an idea in Brainstorm"
          onClick={async () => { const r = await runEdit(`Park ${s.title}`, [{ op: 'parkScene', sceneId: s.id, ideaId: newId('i') }], [SCENES, 'edit/timeline.json', 'edit/captions.json', 'brainstorm/ideas.json', BOARD], `${s.title} moved to Brainstorm. ⌘Z brings it back.`); if (r?.ok) setUi({ boardSel: null }); }}>Park in Brainstorm</button>
      </div>
    </details>
  </>;
}

function NotePanel({ id }: { id: string }) {
  const S = useStudio()!;
  const n = S.board.nodes.find((x) => x.id === id && x.kind === 'note') as { id: string; text: string } | undefined;
  if (!n) return null;
  return <>
    <div className="cvp-head"><span className="num">▭</span><b style={{ flex: 1 }}>Sticky note</b><button className="icon ghost sm" type="button" title="Close (Esc)" onClick={() => setUi({ boardSel: null })}>✕</button></div>
    <p className="muted small" style={{ padding: '0 16px' }}>Double-click the note on the canvas to edit it. Notes are for you and your team. They stay on the canvas and are not part of the video.</p>
    <div className="cvp-primary"><button className="btn wide" type="button" onClick={async () => { await runEdit('Delete note', [{ op: 'removeNodes', ids: [n.id] }], [BOARD], 'Note deleted. ⌘Z brings it back.'); setUi({ boardSel: null }); }}>Delete note</button></div>
  </>;
}

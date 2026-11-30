import { AddPanel } from '../components/AddPanel';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactElement } from 'react';
import { useStudio, useUi, setUi, ui, studio, api, rev, handle, runEdit, newId, remember } from '../store';
import { usePlayback, playback, seek, toggle, play, refreshScene, auditionClip, stopAudition, useAudition } from '../playback';
import { main, fitSize } from '../preview';
import { Chip, cx, fmt, secs, sceneAt } from '../util';
import { select, setMode } from '../App';
import { sceneWindows, cueWindow, clipWindow } from '../../shared/timing.mjs';
import { beatGrid } from '../../shared/rhythm.mjs';
import type { Scene, StudioState, Clip, Cue } from '../types';

const ROW = 26; // px per row inside a lane
const SCENES = 'storyboard/scenes.json'; const TIMELINE = 'edit/timeline.json'; const CAPTIONS = 'edit/captions.json'; const RHYTHM = 'edit/rhythm.json';
type Win = { scene: Scene; start: number; end: number };
const wins = (S: StudioState) => sceneWindows(S.scenes) as Win[];
const clipName = (S: StudioState, c: Clip) => (c.source.kind === 'media' ? c.source.path.split('/').pop()! : (c.source.text ?? S.scenes.find((s) => s.id === c.sceneId)?.onScreenCopy ?? 'Text'));

export function Editor() {
  const S = useStudio()!; const u = useUi(); const pb = usePlayback();
  const stageRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ k: 0.3, width: 320, height: 568 });
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => { main.attach(iframeRef.current); main.load(S.previewUrl); }, [S.previewUrl]);
  useEffect(() => { refreshScene(); }, [S.scenes]);
  useLayoutEffect(() => {
    const fit = () => { const r = stageRef.current?.getBoundingClientRect(); if (r && r.width > 0) setBox(fitSize(S.profile.width, S.profile.height, r.width - 32, r.height - 32)); };
    fit(); const ro = new ResizeObserver(fit); if (stageRef.current) ro.observe(stageRef.current); return () => ro.disconnect();
  }, [S.profile.width, S.profile.height, u.mode]);

  const cur = sceneAt(S, pb.frame); const sel = S.scenes.find((s) => s.id === u.sel);
  const z = S.profile.safeZones[0];
  const jump = (d: number) => { const i = S.scenes.findIndex((s) => s.id === cur?.id); const s = S.scenes[Math.max(0, Math.min(S.scenes.length - 1, i + d))]; select(s.id, { seekTo: true }); };

  return (
    <section className={cx('mode mode-editor', u.addOpen && 'with-add')} data-view="editor">
      {u.addOpen && <AddPanel />}
      <div className="editor-col">
        <div className="stage" ref={stageRef} onClick={(e) => { if (e.target === e.currentTarget) setUi({ item: null }); }}>
          <div className="preview" id="preview" style={{ width: box.width, height: box.height }}>
            <iframe id="frame" ref={iframeRef} title="Composition preview" sandbox="allow-scripts" style={{ width: S.profile.width, height: S.profile.height, transform: `scale(${box.k})` }} />
            <div className="safe" id="safe" hidden={!u.safe} data-label={z.label} style={{ left: `${z.x}%`, top: `${z.y}%`, width: `${z.w}%`, height: `${z.h}%` }} />
          </div>
        </div>
        <div className="transport">
          <div className="transport-left">
            <button className="icon" id="prev-scene" title="Previous scene ( [ )" onClick={() => jump(-1)}>⏮</button>
            <button className="icon" id="step-back" title="Back one frame (←)" onClick={() => seek(pb.frame - 1)}>◀︎</button>
            <button className={cx('icon play', pb.playing && 'on')} id="play" title="Play / pause (Space)" onClick={() => toggle()}>{pb.playing ? '❚❚' : '▶'}</button>
            <button className="icon" id="step-fwd" title="Forward one frame (→)" onClick={() => seek(pb.frame + 1)}>▶︎</button>
            <button className="icon" id="next-scene" title="Next scene ( ] )" onClick={() => jump(1)}>⏭</button>
            <span className="tc"><b id="tc">{fmt(pb.frame, S.fps)}</b><span className="tc-rest"> / <span id="tc-total">{fmt(S.totalFrames, S.fps)}</span></span></span>
          </div>
          <div className="now" id="now-playing">
            {cur && <span className={cx('playing', !pb.playing && 'paused')}>{pb.playing ? 'Playing' : 'Paused'}: {cur.title}</span>}
            {sel && sel.id !== cur?.id && <span className="sel">· Selected: {sel.title}</span>}
          </div>
          <div className="transport-right">
            <button className={cx('toggle-btn', u.muted && 'muted')} type="button" data-action="mute" aria-pressed={u.muted} title={u.muted ? 'Sound off' : 'Sound on: the preview plays music with the export volume and fades'}
              onClick={() => { const m = !u.muted; remember('muted', m); setUi({ muted: m }); main.audio(true, m); }}>{u.muted ? '🔇' : '🔈'}</button>
            <button className={cx('btn', u.addOpen && 'on')} type="button" data-action="open-add" title="Add sounds, motion and transitions from the Library (L)" onClick={() => setUi({ addOpen: !u.addOpen })}>＋ Add</button>
            <button className="btn" type="button" data-action="split" disabled={!u.item} title="Split the selected clip or caption at the playhead (⌘B)" onClick={() => splitSelected()}>Split</button>
            <button className="toggle-btn" id="safe-toggle" type="button" aria-pressed={u.safe} title="Safe zones (S)" onClick={() => setUi({ safe: !u.safe })}>Safe zones</button>
          </div>
        </div>
        <Timeline />
      </div>
      <aside className="inspector" id="ed-inspector">{u.item ? <ItemInspector key={`${u.item.kind}-${u.item.id}`} /> : <EditorInspector />}</aside>
    </section>
  );
}

// ---------------------------------------------------------------- item commands (also used by keyboard shortcuts)
export async function splitSelected() {
  const S = studio.get()!; const it = ui.get().item; if (!it) return;
  const f = playback.get().frame; const W = wins(S);
  if (it.kind === 'clip') {
    const c = S.timeline.clips.find((x) => x.id === it.id); const w = c && clipWindow(c, W, S.totalFrames);
    if (!c || !w || f <= w.start || f >= w.end) { handle({ refused: 'Move the playhead inside the selected clip to split it.' }); return; }
    await runEdit(`Split ${clipName(S, c)}`, [{ op: 'splitClip', clipId: c.id, atFrame: f - w.start, newClipId: newId(c.id.replace(/-[a-z0-9]{8,}$/, '')) }], [SCENES, TIMELINE], 'Clip split at the playhead');
  } else {
    const c = S.captions.find((x) => x.id === it.id); const w = c && cueWindow(c, W);
    if (!c || !w || f <= w.start || f >= w.end) { handle({ refused: 'Move the playhead inside the selected caption to split it.' }); return; }
    await runEdit('Split caption', [{ op: 'splitCaption', cueId: c.id, atFrame: f - w.start, newCueId: newId('cue') }], [SCENES, CAPTIONS], 'Caption split. Edit the second half in the inspector.');
  }
}

export async function deleteSelected() {
  const S = studio.get()!; const it = ui.get().item; if (!it) return;
  const r = it.kind === 'clip'
    ? await runEdit(`Delete ${clipName(S, S.timeline.clips.find((x) => x.id === it.id)!)}`, [{ op: 'removeClip', clipId: it.id }], [SCENES, TIMELINE], 'Clip deleted. ⌘Z brings it back.')
    : await runEdit('Delete caption', [{ op: 'removeCaption', cueId: it.id }], [SCENES, CAPTIONS], 'Caption deleted. ⌘Z brings it back.');
  if (r?.ok) setUi({ item: null });
}

async function addCaptionAtPlayhead(S: StudioState) {
  const f = playback.get().frame; const w = wins(S).find((x) => f >= x.start && f < x.end) ?? wins(S)[0];
  const start = f - w.start; const end = Math.min(w.scene.durationFrames, start + Math.round(S.fps * 1.5));
  if (end - start < 3) { handle({ refused: 'Too close to the end of the scene. Move the playhead back.' }); return; }
  const id = newId('cue');
  const r = await runEdit('Add caption', [{ op: 'addCaption', cue: { id, sceneId: w.scene.id, startFrame: start, endFrame: end, text: 'New caption' } }], [SCENES, CAPTIONS], `Caption added to ${w.scene.title}`);
  if (r?.ok) setUi({ item: { kind: 'cue', id }, focusCaption: id });
}

// ---------------------------------------------------------------- timeline with direct manipulation
type Drag = { kind: 'scene' | 'clip' | 'cue'; id: string; mode: 'move' | 'start' | 'end'; x0: number; a0: number; b0: number; a: number; b: number; lo: number; hi: number; in0: number; moved: boolean };

function Timeline() {
  const S = useStudio()!; const u = useUi(); const pb = usePlayback();
  const total = S.totalFrames; const W = wins(S);
  const rulerRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const byScene = Object.fromEntries(W.map((w) => [w.scene.id, w]));
  const fpp = () => total / (rulerRef.current?.getBoundingClientRect().width || 1);

  // While a scene is trimmed, scene-scoped items follow the new layout before it is saved.
  let offset = 0;
  const shown = W.map((w) => { const len = drag?.kind === 'scene' && drag.id === w.scene.id ? Math.max(6, drag.b - drag.a) : w.scene.durationFrames; const x = { scene: w.scene, start: offset, end: offset + len }; offset += len; return x; });
  const shownTotal = Math.max(total, offset);
  const pct = (f: number) => `${(f / shownTotal) * 100}%`;

  // Beat grid (edit/rhythm.json). Beats snap while beat snapping is on; marks always snap.
  const grid = beatGrid(S.rhythm, S.fps, shownTotal) as { frame: number; beat: number; bar: boolean }[];
  // Ruler width, measured: every beat line shows only when beats are at least 6 px apart; otherwise only bars.
  const [rulerW, setRulerW] = useState(0);
  useLayoutEffect(() => { const el = rulerRef.current; if (!el) return; const f = () => setRulerW(el.getBoundingClientRect().width); f(); const ro = new ResizeObserver(f); ro.observe(el); return () => ro.disconnect(); }, []);
  const denseBeats = rulerW * (60 / (S.rhythm.tempo?.bpm ?? 120)) * S.fps / shownTotal >= 6;
  const markFrames = S.rhythm.marks.filter((m) => m.frame !== null).map((m) => m.frame as number);
  const snapPoints = (exclude: string) => {
    const pts = [0, total, pb.frame, ...W.flatMap((w) => [w.start, w.end]), ...markFrames, ...(u.beatSnap ? grid.map((g) => g.frame) : [])];
    for (const c of S.captions) if (c.id !== exclude) { const w = cueWindow(c, W); if (w) pts.push(w.start, w.end); }
    for (const c of S.timeline.clips) if (c.id !== exclude) { const w = clipWindow(c, W, total); if (w) pts.push(w.start, w.end); }
    return pts;
  };
  const snap = (f: number, pts: number[]) => { const tol = 6 * fpp(); let best = f; let bd = tol; for (const p of pts) { const d = Math.abs(p - f); if (d < bd) { bd = d; best = p; } } return best; };

  const begin = (e: RPointerEvent, d: Omit<Drag, 'x0' | 'a' | 'b' | 'moved'>) => {
    e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ ...d, x0: e.clientX, a: d.a0, b: d.b0, moved: false });
  };
  const onMove = (e: RPointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x0; if (!drag.moved && Math.abs(dx) < 3) return;
    const df = Math.round(dx * fpp()); const pts = snapPoints(drag.id);
    let { a, b } = drag;
    if (drag.mode === 'move') {
      let na = drag.a0 + df; const sa = snap(na, pts); const sb = snap(na + (drag.b0 - drag.a0), pts);
      na = Math.abs(sa - na) <= Math.abs(sb - (na + drag.b0 - drag.a0)) ? sa : sb - (drag.b0 - drag.a0);
      const len = drag.b0 - drag.a0; a = Math.max(drag.lo, Math.min(drag.hi - len, na)); b = a + len;
    } else if (drag.mode === 'start') {
      a = Math.max(drag.lo, drag.a0 - drag.in0, Math.min(drag.b0 - 1, snap(drag.a0 + df, pts)));
    } else {
      b = drag.kind === 'scene' ? Math.max(drag.a0 + 6, drag.b0 + df) : Math.max(drag.a0 + 1, Math.min(drag.hi, snap(drag.b0 + df, pts)));
    }
    setDrag({ ...drag, a, b, moved: true });
  };
  const onUp = async () => {
    const d = drag; setDrag(null); if (!d) return;
    if (!d.moved) { // a click: select
      if (d.kind === 'scene') select(d.id, { seekTo: true });
      else {
        const clip = d.kind === 'clip' ? S.timeline.clips.find((c) => c.id === d.id) : undefined;
        setUi({ item: { kind: d.kind, id: d.id }, ...(clip ? { sel: clip.sceneId ?? ui.get().sel } : {}) });
        void seek(d.a0).then(() => { // a short sound (under 3 s) plays on its own when clicked
          if (clip && S.timeline.tracks.find((t) => t.id === clip.trackId)?.kind === 'audio' && clip.durationFrames <= 3 * S.fps) void auditionClip(clip);
        });
      }
      return;
    }
    if (d.a === d.a0 && d.b === d.b0) return;
    if (d.kind === 'scene') {
      handle(await api().setDuration(d.id, d.b - d.a, rev()), `${byScene[d.id].scene.title} is now ${secs(d.b - d.a, S.fps)}`);
    } else if (d.kind === 'cue') {
      const c = S.captions.find((x) => x.id === d.id)!; const base = c.sceneId ? byScene[c.sceneId].start : 0;
      await runEdit(d.mode === 'move' ? 'Move caption' : 'Trim caption', [{ op: 'setCaption', cueId: c.id, startFrame: d.a - base, endFrame: d.b - base }], [SCENES, CAPTIONS], `Caption ${d.mode === 'move' ? 'moved' : 'trimmed'}`);
      setUi({ item: { kind: 'cue', id: c.id } });
    } else {
      const c = S.timeline.clips.find((x) => x.id === d.id)!; const base = c.sceneId ? byScene[c.sceneId].start : 0;
      const op: Record<string, unknown> = { op: 'setClipTiming', clipId: c.id };
      if (d.mode === 'move') op.startFrame = d.a - base;
      if (d.mode === 'start') { op.startFrame = d.a - base; op.durationFrames = c.durationFrames - (d.a - d.a0); if (c.source.kind === 'media') op.inFrame = (c.inFrame ?? 0) + (d.a - d.a0); }
      if (d.mode === 'end') op.durationFrames = Math.max(1, c.durationFrames + (d.b - d.b0));
      await runEdit(`${d.mode === 'move' ? 'Move' : 'Trim'} ${clipName(S, c)}`, [op], [SCENES, TIMELINE], `${clipName(S, c)} ${d.mode === 'move' ? 'moved' : 'trimmed'}`);
      setUi({ item: { kind: 'clip', id: c.id } });
    }
  };

  const seekAt = (e: { clientX: number }, el: HTMLElement) => { const r = el.getBoundingClientRect(); setUi({ item: null }); void seek(((e.clientX - r.left) / r.width) * total); };
  const lockedScene = (sceneId?: string) => Boolean(sceneId && byScene[sceneId]?.scene.status === 'approved');

  /** A selectable, movable, trimmable block for a clip or caption. */
  const itemBlock = (kind: 'clip' | 'cue', id: string, cls: string, win: { start: number; end: number }, bounds: { lo: number; hi: number }, label: string, opts: { in0?: number; sceneId?: string; anchored?: boolean; clipped?: boolean; row?: number }) => {
    const isDrag = drag?.kind === kind && drag.id === id && drag.moved;
    const a = isDrag ? drag!.a : win.start; const b = isDrag ? drag!.b : win.end;
    const locked = lockedScene(opts.sceneId);
    const sel = u.item?.kind === kind && u.item.id === id;
    const start = (mode: Drag['mode']) => (e: RPointerEvent) => { if (e.button !== 0) return; if (locked && mode !== 'move') return; begin(e, { kind, id, mode: locked ? 'move' : mode, a0: win.start, b0: win.end, lo: bounds.lo, hi: bounds.hi, in0: mode === 'start' ? opts.in0 ?? Infinity : 0 }); };
    return (
      <div key={id} className={cx('blk', cls, sel && 'is-item', isDrag && 'is-dragging', locked && 'is-locked', opts.clipped && 'is-clipped')} data-clip={kind === 'clip' ? id : undefined} data-cue={kind === 'cue' ? id : undefined}
        style={{ left: pct(a), width: `calc(${pct(b - a)} - 2px)`, top: 4 + (opts.row ?? 0) * ROW, height: ROW - 4, bottom: 'auto' }} title={`${label}${opts.anchored ? ' · moves with its scene' : ''}${locked ? ' · locked (approved scene)' : ''}`}
        onPointerDown={locked ? (e) => { if (e.button === 0) begin(e, { kind, id, mode: 'move', a0: win.start, b0: win.start, lo: win.start, hi: win.start, in0: 0 }); } : start('move')}>
        {!locked && <span className="edge l" data-edge="start" onPointerDown={start('start')} />}
        {opts.anchored && <i className="anchor" aria-label="Moves with its scene">⛓</i>}<span className="blk-name">{label}</span>
        {!locked && <span className="edge r" data-edge="end" onPointerDown={start('end')} />}
      </div>);
  };

  type Lane = { key: string; label: ReactElement | string; rank: number; blocks: ReactElement[]; rows: number };
  /** Overlapping items in one lane go to separate rows, so none hides another. */
  const pack = <T extends { start: number; end: number }>(items: T[]) => {
    const ends: number[] = []; const rows = new Map<T, number>();
    for (const it of [...items].sort((x, y) => x.start - y.start)) { let r = ends.findIndex((e) => e <= it.start); if (r < 0) { r = ends.length; ends.push(0); } ends[r] = it.end; rows.set(it, r); }
    return { rows, count: Math.max(1, ends.length) };
  };
  const shownBy = Object.fromEntries(shown.map((w) => [w.scene.id, w]));
  const lanes: Lane[] = S.timeline.tracks.map((t) => {
    const kind = t.kind === 'audio' ? 'audio' : t.kind === 'text' ? 'text' : 'visual';
    const items = S.timeline.clips.filter((c) => c.trackId === t.id).map((c) => { const w = clipWindow(c, shown, shownTotal); return w ? { c, ...w } : null; }).filter(Boolean) as { c: Clip; start: number; end: number }[];
    const { rows, count } = pack(items);
    const blocks = items.map((it) => {
      const c = it.c; const sw = c.sceneId ? shownBy[c.sceneId] : null;
      const bounds = sw ? { lo: sw.start - (sw.scene.transitionIn?.frames ?? 0), hi: sw.end } : { lo: 0, hi: total };
      return itemBlock('clip', c.id, kind, it, bounds, clipName(S, c), { in0: c.source.kind === 'media' ? c.inFrame ?? 0 : Infinity, sceneId: c.sceneId, row: rows.get(it) });
    });
    return { key: t.id, label: t.name, rank: ['visual', 'text', 'caption', 'audio'].indexOf(t.kind), blocks, rows: count };
  });
  lanes.push({ key: 'captions', rank: 2,
    label: <span className="lane-label-row">Captions<button className="lane-add" type="button" data-action="add-caption" title="Add a caption at the playhead" onClick={() => addCaptionAtPlayhead(S)}>+</button></span>,
    ...(() => {
      const items = S.captions.map((c) => { const w = cueWindow(c, shown); return w ? { c, ...w } : null; }).filter(Boolean) as { c: Cue; start: number; end: number; clipped?: boolean }[];
      const { rows, count } = pack(items);
      return { rows: count, blocks: items.map((it) => { const c = it.c; const sw = c.sceneId ? shownBy[c.sceneId] : null;
        return itemBlock('cue', c.id, 'caption', it, sw ? { lo: sw.start, hi: sw.end } : { lo: 0, hi: total }, c.text, { sceneId: c.sceneId, anchored: Boolean(c.sceneId), clipped: it.clipped, row: rows.get(it) }); }) };
    })() });
  lanes.sort((a, b) => a.rank - b.rank);

  const ticks = []; for (let s = 0; s * S.fps <= shownTotal; s++) ticks.push(<span key={s} style={{ left: pct(s * S.fps) }}>{s}s</span>);
  const lane = (key: string, label: ReactElement | string, cls: string, blocks: ReactElement[], rows = 1) => (
    <div className={`lane ${cls}`} key={key} style={rows > 1 ? { height: rows * ROW + 4 } : undefined}><div className="lane-label">{label}</div>
      <div className="lane-track" onClick={(e) => { if (e.target === e.currentTarget) seekAt(e, e.currentTarget); }}>{blocks}</div></div>);

  return (
    <div className="timeline" id="timeline">
      <div className="ruler" id="ruler" ref={rulerRef} onClick={(e) => seekAt(e, e.currentTarget)}>{ticks}
        {S.rhythm.marks.filter((m) => m.frame !== null).map((m) => <i key={m.id} className="mark" data-mark={m.id} style={{ left: pct(m.frame as number) }} title={`${m.label ?? m.id} · ${m.at}`}>{m.label ?? m.id}</i>)}
      </div>
      <div className="lanes" id="lanes" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)}>
        {grid.length > 0 && <div className="beat-grid" id="beat-grid" aria-hidden="true">
          {grid.filter((g) => g.bar || denseBeats).map((g) => <i key={g.beat} className={g.bar ? 'bar' : undefined} data-beat={g.beat} style={{ left: pct(g.frame) }} />)}
          {S.rhythm.marks.filter((m) => m.frame !== null).map((m) => <i key={`m-${m.id}`} className="mark-line" style={{ left: pct(m.frame as number) }} />)}
        </div>}
        {lane('scenes', 'Scenes', 'scenes-lane', shown.map((w) => {
          const s = w.scene; const canTrim = s.status !== 'approved' && !s.durationLocked;
          return (
            <div key={s.id} data-scene={s.id} title={`${s.title} · ${secs(w.end - w.start, S.fps)}`}
              className={cx('blk scene', s.id === u.sel && !u.item && 'is-selected', s.id === u.sel && u.item && 'is-selected-soft', pb.sceneId === s.id && 'is-playing', drag?.kind === 'scene' && drag.id === s.id && 'is-trimming')}
              style={{ left: pct(w.start), width: `calc(${pct(w.end - w.start)} - 2px)` }}
              onPointerDown={(e) => { if (e.button === 0) begin(e, { kind: 'scene', id: s.id, mode: 'move', a0: w.start, b0: w.start, lo: w.start, hi: w.start, in0: 0 }); }}>
              <b>{s.title}</b><span>{s.role} · {secs(w.end - w.start, S.fps)}</span>
              {S.agentChanges[s.id] && <i className="agent-dot" title="Changed by Claude Code" />}
              {canTrim ? <span className="trim-handle" data-trim={s.id} title="Drag to change length" onPointerDown={(e) => { e.stopPropagation(); begin(e, { kind: 'scene', id: s.id, mode: 'end', a0: w.start, b0: w.end, lo: w.start, hi: Infinity, in0: 0 }); }} />
                : <span className="trim-lock" title={s.status === 'approved' ? 'Approved: request changes to change length' : 'Length is locked'}>🔒</span>}
            </div>);
        }))}
        {lanes.map((l) => lane(l.key, l.label, '', l.blocks, l.rows))}
      </div>
      <div className="playhead" id="playhead" style={{ left: `calc(92px + 16px + (100% - 92px - 32px) * ${pb.frame / shownTotal})` }} />
    </div>
  );
}

// ---------------------------------------------------------------- inspectors
function EditorInspector() {
  const S = useStudio()!; const u = useUi(); const pb = usePlayback();
  const s = S.scenes.find((x) => x.id === u.sel);
  if (!s) return <div className="empty">Click a scene in the timeline to select it.</div>;
  const W = wins(S); const w = W.find((x) => x.scene.id === s.id)!;
  const cues = S.captions.filter((c) => { const cw = cueWindow(c, W); return cw && cw.start < w.end && cw.end > w.start; });
  const loose = S.captions.filter((c) => !c.sceneId && c.startFrame >= w.start && c.endFrame <= w.end);
  const canTrim = s.status !== 'approved' && !s.durationLocked;
  const nudge = async (d: number) => handle(await api().setDuration(s.id, Math.max(6, s.durationFrames + d), rev()), `${s.title} is now ${secs(Math.max(6, s.durationFrames + d), S.fps)}`);
  return (
    <>
      <div className="ed-section"><h3>Selected scene</h3>
        <div className="insp-title"><b style={{ fontSize: 15 }}>{s.title}</b><Chip status={s.status !== 'approved' && s.storyApproval ? 'story' : s.status} label={s.status === 'approved' ? 'Shot approved' : s.storyApproval ? 'Story approved' : undefined} /></div>
        {S.agentChanges[s.id] && <div style={{ marginTop: 6 }}><span className="agent-tag">Changed by Claude Code</span></div>}
        <div className="muted small" style={{ marginTop: 6 }}>{s.status === 'approved' ? 'Shot approved: picture and sound are locked.' : !S.planningStages ? 'Not approved yet: everything in this scene can still change.' : s.storyApproval ? 'Story approved. Add motion, sound and a transition, then approve the shot.' : 'Story not approved yet: text and length may still change.'}</div>
        {s.status !== 'approved' && <div className="insp-actions">
          <button className="btn approve" type="button" data-action="approve-shot" onClick={async () => handle(await api().decideScene(s.id, 'approved', null, rev()), `Shot of ${s.title} approved`)}>Approve shot</button>
          {!u.addOpen && <button className="btn pill" type="button" onClick={() => setUi({ addOpen: true })}>＋ Add sound or motion</button>}
        </div>}
        <div className="insp-actions">
          <button className="btn" type="button" onClick={() => seek(s.start)}>Go to start</button>
          <button className="btn" type="button" data-action="play-scene" onClick={async () => { await seek(s.start); play(); }}>Play scene</button>
          <button className="link" type="button" onClick={() => setMode('storyboard')}>Edit in Storyboard</button>
        </div>
      </div>
      <div className="ed-section"><h3>Timing</h3>
        <dl className="kv"><dt>Starts</dt><dd>{fmt(s.start, S.fps)}</dd><dt>Length</dt><dd>{secs(s.durationFrames, S.fps)} · {s.durationFrames} frames</dd>
          <dt>Transition in</dt><dd>{s.transitionIn?.kind === 'crossfade' ? `Crossfade ${secs(s.transitionIn.frames, S.fps)}` : 'Cut'}</dd></dl>
        {canTrim ? <div className="insp-actions"><button className="btn" type="button" data-action="shorter" onClick={() => nudge(-S.fps / 2)}>−0.5 s</button><button className="btn" type="button" data-action="longer" onClick={() => nudge(S.fps / 2)}>+0.5 s</button>
          <span className="muted small">or drag the scene's right edge</span></div>
          : <p className="muted small">{s.status === 'approved' ? 'Approved: request changes to change its length, clips or captions.' : 'Length is locked.'}</p>}
      </div>
      <RhythmSection />
      <div className="ed-section"><h3>On-screen copy</h3><div className="copy-block">{s.onScreenCopy || '—'}</div></div>
      <div className="ed-section"><h3>Captions in this scene ({cues.length})</h3>
        {cues.length ? cues.map((c) => { const cw = cueWindow(c, W)!; return <div key={c.id} className={cx('cue', pb.frame >= cw.start && pb.frame < cw.end && 'on')} onClick={() => { setUi({ item: { kind: 'cue', id: c.id } }); void seek(cw.start); }}><time>{fmt(cw.start, S.fps)}</time><span>{c.sceneId && '⛓ '}{c.text}</span></div>; }) : <p className="muted">None</p>}
        {loose.length > 0 && s.status !== 'approved' && <div className="notice lock" style={{ marginTop: 10 }}>
          <span>{loose.length} caption{loose.length > 1 ? 's keep' : ' keeps'} a fixed time. Attach {loose.length > 1 ? 'them' : 'it'} so {loose.length > 1 ? 'they move' : 'it moves'} with this scene.</span>
          <button className="btn pill" type="button" data-action="anchor-scene" onClick={() => runEdit(`Attach captions to ${s.title}`, loose.map((c) => ({ op: 'anchorCaption', cueId: c.id, sceneId: s.id })), [SCENES, CAPTIONS], `Captions now move with ${s.title}`)}>Attach</button></div>}
      </div>
    </>
  );
}

/** Beat grid and marks (edit/rhythm.json): scenes and sounds can be timed in beats; drags snap to beats and marks. */
function RhythmSection() {
  const S = useStudio()!; const u = useUi(); const pb = usePlayback();
  const t = S.rhythm.tempo; const locked = Boolean(S.final.pictureLock);
  const setTempo = (next: { bpm: number; offsetSeconds: number; beatsPerBar: number }) => {
    if (!(next.bpm >= 30 && next.bpm <= 300) || !Number.isFinite(next.offsetSeconds) || !(next.beatsPerBar >= 1 && next.beatsPerBar <= 16)) return;
    void runEdit(`Tempo ${next.bpm} BPM`, [{ op: 'setTempo', tempo: next }], [RHYTHM], `Beat grid: ${next.bpm} BPM`, 'tempo');
  };
  const addMark = () => {
    // Store the mark on the nearest beat when the playhead is on one; else on its frame.
    const g = (beatGrid(S.rhythm, S.fps, S.totalFrames) as { frame: number; beat: number }[]).find((x) => Math.abs(x.frame - pb.frame) <= 1);
    const n = S.rhythm.marks.length + 1;
    void runEdit(`Add mark ${n}`, [{ op: 'setMark', mark: { id: newId('mark'), label: `Mark ${n}`, at: g ? `beat:${g.beat}` : `${pb.frame}f` } }], [RHYTHM], `Mark ${n} at ${fmt(pb.frame, S.fps)}`);
  };
  return (
    <div className="ed-section rhythm" id="rhythm"><h3>Rhythm</h3>
      {!t ? <>
        <p className="muted small">No beat grid. Set the music's tempo to time motion and sounds in beats, and to snap edits to the beat.</p>
        <div className="insp-actions"><button className="btn" type="button" data-action="set-tempo" disabled={locked} onClick={() => setTempo({ bpm: 120, offsetSeconds: 0, beatsPerBar: 4 })}>Add a beat grid (120 BPM)</button></div>
      </> : <>
        <div className="rhythm-fields">
          <label className="num-field"><span>Tempo</span><input type="number" step={0.1} min={30} max={300} key={`b${t.bpm}`} defaultValue={t.bpm} disabled={locked} data-num="bpm" onChange={(e) => setTempo({ ...t, bpm: parseFloat(e.target.value) })} /><em>BPM</em></label>
          <label className="num-field"><span>First beat at</span><input type="number" step={0.01} key={`o${t.offsetSeconds}`} defaultValue={t.offsetSeconds} disabled={locked} data-num="beat-offset" onChange={(e) => setTempo({ ...t, offsetSeconds: parseFloat(e.target.value) })} /><em>s</em></label>
          <label className="num-field"><span>Beats per bar</span><input type="number" step={1} min={1} max={16} key={`p${t.beatsPerBar}`} defaultValue={t.beatsPerBar} disabled={locked} data-num="beats-per-bar" onChange={(e) => setTempo({ ...t, beatsPerBar: parseInt(e.target.value, 10) })} /></label>
        </div>
        <label className="rhythm-snap small"><input type="checkbox" checked={u.beatSnap} data-action="beat-snap" onChange={(e) => { remember('beatSnap', e.target.checked); setUi({ beatSnap: e.target.checked }); }} /> Snap edits to beats</label>
        <div className="marks">
          {S.rhythm.marks.map((m) => <div key={m.id} className={cx('mark-row', m.error && 'bad')} data-mark-row={m.id}>
            <button className="link" type="button" disabled={m.frame === null} onClick={() => m.frame !== null && seek(m.frame)}>{m.label ?? m.id}</button>
            <code>{m.at}</code><span className="muted small">{m.frame !== null ? fmt(m.frame, S.fps) : m.error}</span>
            <button className="icon" type="button" aria-label={`Remove ${m.label ?? m.id}`} disabled={locked} onClick={() => runEdit(`Remove ${m.label ?? m.id}`, [{ op: 'removeMark', markId: m.id }], [RHYTHM], 'Mark removed')}>×</button>
          </div>)}
        </div>
        <div className="insp-actions"><button className="btn" type="button" data-action="add-mark" disabled={locked} onClick={addMark}>+ Mark at playhead</button></div>
        {S.rhythm.regions.length > 0 && <p className="muted small">Music: {S.rhythm.regions.map((r) => r.kind === 'silence' ? `silence ${r.from} → ${r.to}` : `duck ${r.db} dB ${r.from} → ${r.to}`).join(' · ')}</p>}
        {locked && <p className="muted small">The picture is locked: unlock it in Final review to change the grid.</p>}
      </>}
    </div>);
}

function ItemInspector() {
  const S = useStudio()!; const u = useUi(); const W = wins(S);
  const it = u.item!;
  if (it.kind === 'cue') { const c = S.captions.find((x) => x.id === it.id); return c ? <CaptionPanel S={S} c={c} W={W} /> : <Gone />; }
  const c = S.timeline.clips.find((x) => x.id === it.id); return c ? <ClipPanel S={S} c={c} W={W} /> : <Gone />;
}
function Gone() { useEffect(() => { setUi({ item: null }); }, []); return null; }

/** Seconds input that commits on change; shown with one decimal, stored as frames. */
function SecondsField({ label, frames, fps, onCommit, min = 0, disabled, field }: { label: string; frames: number; fps: number; onCommit: (f: number) => void; min?: number; disabled?: boolean; field: string }) {
  return <label className="num-field"><span>{label}</span>
    <input type="number" step={0.1} min={min / fps} key={frames} defaultValue={(frames / fps).toFixed(2)} disabled={disabled} data-num={field}
      onChange={(e) => { const v = Math.round(parseFloat(e.target.value) * fps); if (Number.isFinite(v) && v !== frames) onCommit(v); }} /><em>s</em></label>;
}

function CaptionPanel({ S, c, W }: { S: StudioState; c: Cue; W: Win[] }) {
  const cw = cueWindow(c, W); const scene = c.sceneId ? W.find((w) => w.scene.id === c.sceneId) : null;
  const locked = scene?.scene.status === 'approved';
  const home = !c.sceneId && cw ? W.find((w) => cw.start >= w.start && cw.end <= w.end) : null;
  const base = scene ? scene.start : 0;
  const ref = useRef<HTMLTextAreaElement>(null); const timer = useRef<ReturnType<typeof setTimeout>>(undefined); const saved = useRef(c.text);
  const u = useUi();
  useEffect(() => { saved.current = c.text; if (ref.current && document.activeElement !== ref.current) ref.current.value = c.text; }, [c.text]);
  useEffect(() => { if (u.focusCaption === c.id) { ref.current?.focus(); ref.current?.select(); setUi({ focusCaption: null }); } }, [u.focusCaption]);
  const flush = () => { clearTimeout(timer.current); const v = ref.current?.value.trim(); if (!v || v === saved.current) return; saved.current = v; void runEdit('Edit caption text', [{ op: 'setCaption', cueId: c.id, text: v }], [SCENES, CAPTIONS], 'Caption saved', `cue-text:${c.id}`); };
  const setTime = (startAbs: number, endAbs: number) => runEdit('Change caption timing', [{ op: 'setCaption', cueId: c.id, startFrame: startAbs - base, endFrame: endAbs - base }], [SCENES, CAPTIONS], 'Caption timing saved');
  if (!cw) return <div className="empty">This caption is outside its scene after a trim.</div>;
  return <>
    <div className="ed-section"><h3>Caption</h3>
      <textarea ref={ref} rows={3} defaultValue={c.text} disabled={locked} data-role="caption-text" onBlur={flush} onInput={() => { clearTimeout(timer.current); timer.current = setTimeout(flush, 800); }} />
      {locked && <p className="muted small">{scene!.scene.title} is approved; its captions are locked.</p>}
    </div>
    <div className="ed-section"><h3>Timing</h3>
      <div className="num-row">
        <SecondsField label="Start" field="cue-start" frames={cw.start} fps={S.fps} disabled={locked} onCommit={(f) => setTime(Math.max(scene?.start ?? 0, Math.min(f, cw.end - 1)), cw.end)} />
        <SecondsField label="End" field="cue-end" frames={cw.end} fps={S.fps} disabled={locked} onCommit={(f) => setTime(cw.start, Math.min(scene?.end ?? S.totalFrames, Math.max(f, cw.start + 1)))} />
      </div>
      {cw.clipped && <p className="muted small">The end runs past the scene and is cut at {fmt(scene!.end, S.fps)}.</p>}
      <p className="muted small">Or drag the caption, or its edges, in the timeline. Edges snap to scenes, the playhead and other items.</p>
    </div>
    <div className="ed-section"><h3>Scene</h3>
      {scene ? <><p className="small" style={{ margin: '0 0 8px' }}>⛓ Moves with <b>{scene.scene.title}</b> when you reorder or trim scenes.</p>
        {!locked && <button className="btn" type="button" data-action="unanchor" onClick={() => runEdit('Keep caption at a fixed time', [{ op: 'anchorCaption', cueId: c.id, sceneId: null }], [SCENES, CAPTIONS], 'Caption keeps its time now')}>Keep a fixed time instead</button>}</>
        : <><p className="small" style={{ margin: '0 0 8px' }}>Keeps a fixed time. It does not move with scenes.</p>
          {home ? <button className="btn" type="button" data-action="anchor" disabled={home.scene.status === 'approved'} onClick={() => runEdit(`Attach caption to ${home.scene.title}`, [{ op: 'anchorCaption', cueId: c.id, sceneId: home.scene.id }], [SCENES, CAPTIONS], `Caption now moves with ${home.scene.title}`)}>Attach to {home.scene.title}</button>
            : <p className="muted small">It crosses a scene boundary, so it cannot attach to one scene.</p>}</>}
    </div>
    <div className="ed-section insp-actions" style={{ marginTop: 0 }}>
      <button className="btn" type="button" disabled={locked} onClick={() => splitSelected()}>Split at playhead</button>
      <button className="btn danger" type="button" disabled={locked} data-action="delete-item" onClick={() => deleteSelected()}>Delete</button>
      <button className="link" type="button" onClick={() => setUi({ item: null })}>Done</button>
    </div>
  </>;
}

function ClipPanel({ S, c, W }: { S: StudioState; c: Clip; W: Win[] }) {
  const cw = clipWindow(c, W, S.totalFrames); const scene = c.sceneId ? W.find((w) => w.scene.id === c.sceneId) : null;
  const locked = scene?.scene.status === 'approved'; const base = scene ? scene.start : 0;
  const track = S.timeline.tracks.find((t) => t.id === c.trackId);
  const audio = track?.kind === 'audio'; const media = c.source.kind === 'media';
  const props = (p: Record<string, unknown>, what: string) => runEdit(`Change ${what}`, [{ op: 'setClipProps', clipId: c.id, props: p }], [SCENES, TIMELINE], `${what[0].toUpperCase() + what.slice(1)} saved`);
  const heard = useAudition();
  if (!cw) return <div className="empty">This clip is outside its scene.</div>;
  const Slider = ({ label, value, min, max, step, onCommit, field }: { label: string; value: number; min: number; max: number; step: number; onCommit: (v: number) => void; field: string }) => {
    const [v, setV] = useState(value); useEffect(() => setV(value), [value]);
    return <label className="slider"><span>{label}</span><input type="range" min={min} max={max} step={step} value={v} disabled={locked} data-slider={field} onChange={(e) => setV(+e.target.value)} onPointerUp={() => v !== value && onCommit(v)} onKeyUp={() => v !== value && onCommit(v)} /><em>{label === 'Volume' ? `${Math.round(v * 100)}%` : label === 'Opacity' ? `${Math.round(v * 100)}%` : `${(v / S.fps).toFixed(1)} s`}</em></label>;
  };
  return <>
    <div className="ed-section"><h3>{track?.name ?? 'Clip'}</h3>
      <div className="insp-title"><b style={{ fontSize: 14, wordBreak: 'break-all' }}>{clipName(S, c)}</b></div>
      <p className="muted small" style={{ margin: '6px 0 0' }}>{scene ? `In ${scene.scene.title}; it never plays past the scene.` : 'Runs over the whole video, independent of scenes.'}</p>
      {locked && <p className="muted small">{scene!.scene.title} is approved; its clips are locked.</p>}
    </div>
    <div className="ed-section"><h3>Timing</h3>
      <div className="num-row">
        <SecondsField label="Start" field="clip-start" frames={cw.start} fps={S.fps} min={scene ? scene.start - (scene.scene.transitionIn?.frames ?? 0) : 0} disabled={locked} onCommit={(f) => runEdit('Move clip', [{ op: 'setClipTiming', clipId: c.id, startFrame: f - base }], [SCENES, TIMELINE], 'Clip moved')} />
        <SecondsField label="Length" field="clip-length" frames={c.durationFrames} fps={S.fps} min={1} disabled={locked} onCommit={(f) => runEdit('Trim clip', [{ op: 'setClipTiming', clipId: c.id, durationFrames: Math.max(1, f) }], [SCENES, TIMELINE], 'Clip trimmed')} />
        {media && <SecondsField label="Source in" field="clip-in" frames={c.inFrame ?? 0} fps={S.fps} disabled={locked} onCommit={(f) => runEdit('Set clip in point', [{ op: 'setClipTiming', clipId: c.id, inFrame: Math.max(0, f) }], [SCENES, TIMELINE], 'In point saved')} />}
      </div>
    </div>
    <div className="ed-section"><h3>Properties</h3>
      {!audio && <>
        <Slider label="Opacity" field="opacity" value={c.props?.opacity ?? 1} min={0} max={1} step={0.05} onCommit={(v) => props({ opacity: v }, 'opacity')} />
        {media && <label className="slider"><span>Fit</span><select value={c.props?.fit ?? 'cover'} disabled={locked} data-select="fit" onChange={(e) => props({ fit: e.target.value }, 'fit')}><option value="cover">Fill the frame (crop)</option><option value="contain">Show all (letterbox)</option></select></label>}
        {media && track?.kind === 'visual' && <label className="slider"><span>Layer</span><select value={c.props?.layer ?? 'over'} disabled={locked} data-select="layer" onChange={(e) => props({ layer: e.target.value }, 'layer')}><option value="over">In front of the scene</option><option value="under">Behind the scene (titles over footage)</option></select></label>}
      </>}
      {audio && media && <div className="insp-actions" style={{ marginTop: 0, marginBottom: 10 }}>
        {heard === c.id ? <button className="btn" type="button" data-action="audition-stop" onClick={() => stopAudition()}>■ Stop</button>
          : <button className="btn approve" type="button" data-action="audition" onClick={() => void auditionClip(c)}>▶ Play this sound alone</button>}
      </div>}
      {audio && <>
        <Slider label="Volume" field="volume" value={c.props?.volume ?? 1} min={0} max={2} step={0.05} onCommit={(v) => props({ volume: v }, 'volume')} />
        <Slider label="Fade in" field="fade-in" value={c.props?.fadeInFrames ?? 0} min={0} max={Math.min(c.durationFrames, S.fps * 5)} step={1} onCommit={(v) => props({ fadeInFrames: v }, 'fade in')} />
        <Slider label="Fade out" field="fade-out" value={c.props?.fadeOutFrames ?? 0} min={0} max={Math.min(c.durationFrames, S.fps * 5)} step={1} onCommit={(v) => props({ fadeOutFrames: v }, 'fade out')} />
      </>}
    </div>
    <div className="ed-section insp-actions" style={{ marginTop: 0 }}>
      <button className="btn" type="button" disabled={locked} onClick={() => splitSelected()}>Split at playhead</button>
      <button className="btn danger" type="button" disabled={locked} data-action="delete-item" onClick={() => deleteSelected()}>Delete</button>
      <button className="link" type="button" onClick={() => setUi({ item: null })}>Done</button>
    </div>
  </>;
}

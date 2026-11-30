import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { useStudio, useUi, setUi, api, rev, handle, remember, type Tab } from '../store';
import { usePlayback } from '../playback';
import { Chip, FIELD, clock, cx, fmt, secs } from '../util';
import { select, setMode, openBrief } from '../App';
import type { Scene, Comment } from '../types';
import { Canvas } from './Canvas';

const FILTERS = [['all', 'All'], ['review', 'Needs review'], ['changes_requested', 'Changes requested'], ['approved', 'Approved']] as const;

export function Storyboard() {
  const u = useUi();
  return u.sbView === 'canvas'
    ? <section className="mode mode-storyboard is-canvas" data-view="storyboard"><Canvas /><ViewSwitch /></section>
    : <GridBoard />;
}

function ViewSwitch() {
  const u = useUi();
  const set = (v: 'canvas' | 'grid') => { remember('sbView', v); setUi({ sbView: v }); };
  return <div className="seg view-switch" id="sb-view" title="Canvas or grid (G)"><button type="button" className={u.sbView === 'canvas' ? 'on' : ''} onClick={() => set('canvas')}>Canvas</button><button type="button" className={u.sbView === 'grid' ? 'on' : ''} onClick={() => set('grid')}>Grid</button></div>;
}

function GridBoard() {
  const S = useStudio()!; const u = useUi(); const pb = usePlayback();
  const vertical = S.profile.height > S.profile.width;
  const matches = (s: Scene) => u.filter === 'all' || (u.filter === 'review' ? s.status === 'needs_review' || Boolean(S.agentChanges[s.id]) : s.status === u.filter);
  const boardRef = useRef<HTMLOListElement>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; to: number; moved: boolean } | null>(null);

  // Pointer-based reordering: works with mouse, trackpad and synthetic input; a click without movement selects.
  const insertionIndex = (x: number, y: number) => {
    const cards = [...(boardRef.current?.querySelectorAll<HTMLElement>('.card') ?? [])];
    let best = 0;
    cards.forEach((c, i) => { const r = c.getBoundingClientRect(); if (y > r.top - 10 && (x > r.left + r.width / 2 || y > r.bottom)) best = i + 1; });
    return best;
  };
  const onDown = (e: RPointerEvent, s: Scene) => { if (e.button !== 0 || e.metaKey || e.shiftKey) return; setDrag({ id: s.id, x: e.clientX, y: e.clientY, to: -1, moved: false }); };
  const onMove = (e: RPointerEvent) => {
    if (!drag) return;
    const moved = drag.moved || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 8;
    if (moved) { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); setDrag({ ...drag, moved, to: insertionIndex(e.clientX, e.clientY) }); }
  };
  const onUp = async () => {
    const d = drag; setDrag(null);
    if (!d?.moved || d.to < 0) return;
    const from = S.scenes.findIndex((s) => s.id === d.id);
    const to = d.to > from ? d.to - 1 : d.to; // index after removal
    if (to !== from) handle(await api().moveScene(d.id, to, rev()), 'Scene moved. Captions inside it moved too.');
  };

  return (
    <section className="mode mode-storyboard" data-view="storyboard">
      <div className="board-col">
        <div className="board-head">
          <div><h1>Storyboard</h1><span className="muted" id="board-meta">{S.scenes.length} scenes · {fmt(S.totalFrames, S.fps)} · {S.profile.label}</span></div>
          <ViewSwitch />
          <div className="filters" id="filters">{FILTERS.map(([k, label]) => <button key={k} type="button" className={u.filter === k ? 'on' : ''} onClick={() => setUi({ filter: k })}>{label}</button>)}</div>
        </div>
        <ol className={cx('board', drag?.moved && 'is-dragging')} id="board" ref={boardRef} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)}
          style={{ ['--ar' as string]: `${S.profile.width} / ${S.profile.height}`, ['--card-w' as string]: vertical ? '190px' : '300px' }}>
          {S.scenes.map((s, i) => {
            const agent = S.agentChanges[s.id];
            return (
              <li key={s.id} data-scene={s.id} tabIndex={0}
                className={cx('card', s.id === u.sel && 'is-selected', u.multi.includes(s.id) && 'is-multi', !matches(s) && 'is-dim', drag?.moved && drag.id === s.id && 'is-lifted',
                  drag?.moved && drag.to === i && 'drop-before', drag?.moved && drag.to === S.scenes.length && i === S.scenes.length - 1 && 'drop-after')}
                onPointerDown={(e) => onDown(e, s)}
                onClick={(e) => {
                  if (drag?.moved) return;
                  if (e.metaKey || e.shiftKey) { const m = new Set(u.multi); if (u.sel) m.add(u.sel); if (m.has(s.id) && s.id !== u.sel) m.delete(s.id); else m.add(s.id); setUi({ multi: [...m], sel: s.id }); return; }
                  select(s.id);
                }}
                onDoubleClick={() => { select(s.id, { seekTo: true }); setMode('editor'); }}>
                <div className="thumb">
                  {s.thumb ? <img src={s.thumb} alt={`${s.title} frame`} draggable={false} /> : <span className="ph">Rendering frame…</span>}
                  <span className="num">{i + 1}</span><span className="st"><Chip status={s.status} /></span>
                  {agent && <span className="agent-flag agent-tag">{agent.some((a) => a.kind === 'proposal') ? 'Claude proposal' : 'Claude edit'}</span>}
                  {pb.playing && pb.sceneId === s.id && <span className="agent-flag playing-flag">▶ Playing</span>}
                </div>
                <div className="card-body">
                  <div className="card-title"><b>{s.title}</b><span className="muted small">{secs(s.durationFrames, S.fps)}</span></div>
                  <div className="card-copy">{s.onScreenCopy || <span className="muted">No on-screen copy</span>}</div>
                  <div className="card-meta"><span>{s.role}</span>{s.openComments > 0 && <span>{s.openComments} comment{s.openComments > 1 ? 's' : ''}</span>}{(s.references?.length ?? 0) > 0 && <span>{s.references!.length} ref{s.references!.length > 1 ? 's' : ''}</span>}</div>
                </div>
              </li>);
          })}
        </ol>
        <p className="hint">Click to select · drag to reorder (or ⌥← ⌥→) · ⌘-click to select several for a brief · double-click to open in Editor · ⌘Z to undo</p>
      </div>
      <aside className="inspector" id="sb-inspector"><SceneInspector key={u.sel ?? 'none'} /></aside>
    </section>
  );
}

function SceneInspector() {
  const S = useStudio()!; const u = useUi();
  const s = S.scenes.find((x) => x.id === u.sel);
  if (!s) return <div className="empty">Select a scene to see its details, text, references and comments.</div>;
  const idx = S.scenes.indexOf(s) + 1; const locked = s.status === 'approved' || Boolean(s.storyApproval); const agent = S.agentChanges[s.id];
  const comments = S.comments.filter((c) => c.anchor.sceneId === s.id); const open = comments.filter((c) => c.status === 'open');
  const tabs: [Tab, string][] = [['details', 'Details'], ['text', 'Text'], ['refs', `References${s.references?.length ? ` (${s.references.length})` : ''}`], ['comments', `Comments${open.length ? ` (${open.length})` : ''}`]];
  const goReview = () => { const a = agent!.find((x) => x.proposalId) ?? agent![0]; setUi({ review: a.proposalId ? `p:${a.proposalId}` : a.taskId ? `t:${a.taskId}` : null }); setMode('review'); };
  return (
    <>
      <div className="insp-head">
        <div className="insp-title"><span className="num">{idx}</span><Field scene={s} field="title" locked={locked} as="input" aria-label="Scene title" /><Chip status={s.status} /></div>
        <div className="insp-sub">{s.role} · {secs(s.durationFrames, S.fps)} · starts {fmt(s.start, S.fps)}</div>
        <div className="insp-actions">
          {s.status !== 'approved' && <button className="btn approve" type="button" data-action="approve-scene" onClick={async () => handle(await api().decideScene(s.id, 'approved', null, rev()), `Shot of ${s.title} approved`)}>Approve shot</button>}
          <button className="btn pill" type="button" data-action="request-changes" onClick={() => setUi({ requestFor: s.id, tab: 'comments' })}>Request changes</button>
          <button className="btn pill" type="button" onClick={() => openBrief([s.id])}>Brief Claude</button>
          <button className="link" type="button" onClick={() => { select(s.id, { seekTo: true }); setMode('editor'); }}>Open in Editor</button>
        </div>
        {u.requestFor === s.id && <RequestChanges scene={s} />}
        {agent && <div className="notice agent"><span className="agent-tag">{agent.some((a) => a.kind === 'proposal') ? 'Claude Code proposes a change to this scene' : 'Claude Code changed this scene'}</span><button className="btn pill" type="button" onClick={goReview}>Review</button></div>}
        {locked && <div className="notice lock">Approved {s.approval?.at ? `at ${clock(s.approval.at)}` : ''}. Text is locked; Claude Code must propose changes.</div>}
        {s.status === 'changes_requested' && <div className="notice warn">You asked for changes. Open comments go into the next brief.</div>}
      </div>
      <div className="tabs" role="tablist">{tabs.map(([k, label]) => <button key={k} type="button" role="tab" data-tab={k} className={u.tab === k ? 'on' : ''} onClick={() => { remember('tab', k); setUi({ tab: k }); }}>{label}</button>)}</div>
      <div className="tab-body">
        {u.tab === 'details' && <>
          <label className="field-label">{FIELD.objective}</label><Field scene={s} field="objective" locked={locked} rows={2} placeholder="One sentence: what this scene must do." />
          <label className="field-label">{FIELD.direction}</label><Field scene={s} field="direction" locked={locked} rows={4} placeholder="Look, motion and pacing." />
          <label className="field-label">Role</label><Field scene={s} field="role" locked={locked} as="input" />
          <details className="tech" style={{ marginTop: 16 }}><summary>Technical details</summary><dl className="tech-body">
            <dt>Scene id</dt><dd>{s.id}</dd><dt>Frames</dt><dd>{s.start}–{s.end - 1} ({s.durationFrames})</dd>
            <dt>Composition</dt><dd>{s.composition.kind === 'scene-html' ? s.composition.path : s.composition.kind}</dd>
            <dt>Transition in</dt><dd>{s.transitionIn ? `${s.transitionIn.kind}, ${s.transitionIn.frames} frames` : 'cut'}</dd></dl></details>
        </>}
        {u.tab === 'text' && <>
          <label className="field-label">{FIELD.onScreenCopy}</label><Field scene={s} field="onScreenCopy" locked={locked} rows={3} placeholder="Text shown in the video." />
          <label className="field-label">{FIELD.spokenCopy}</label><Field scene={s} field="spokenCopy" locked={locked} rows={4} placeholder="Voiceover or spoken line." />
        </>}
        {u.tab === 'refs' && <>
          {s.references?.length ? <div className="ref-grid">{s.references.map((r) => <figure key={r.path}>{/\.(mp4|mov)$/i.test(r.path) ? <video src={`comp://local/${r.path}`} muted preload="metadata" /> : <img src={`comp://local/${r.path}`} alt={r.label ?? ''} />}<figcaption title={r.path}>{r.label ?? r.path.split('/').pop()}</figcaption></figure>)}</div>
            : <p className="muted">No references yet. Add images or clips that show the look you want.</p>}
          <button className="btn" type="button" onClick={async () => handle(await api().addReference(s.id, rev()), 'Reference added')}>Add reference…</button>
          <p className="muted small">The file is copied into this project. Your original is not changed.</p>
        </>}
        {u.tab === 'comments' && <CommentsTab scene={s} comments={comments} />}
      </div>
    </>
  );
}

/**
 * A scene text field. Saves 0.8 s after typing stops and on blur (blur alone is not enough: Chromium skips
 * blur events while the window has no system focus). External changes refresh it only while it is not focused.
 */
export function Field({ scene, field, locked, as, rows, placeholder, ...rest }: { scene: Scene; field: string; locked: boolean; as?: 'input'; rows?: number; placeholder?: string; 'aria-label'?: string }) {
  const value = String((scene as unknown as Record<string, unknown>)[field] ?? '');
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saved = useRef(value);
  useEffect(() => { saved.current = value; if (ref.current && document.activeElement !== ref.current) ref.current.value = value; }, [value]);
  useEffect(() => () => { clearTimeout(timer.current); flush(); }, []);
  const flush = () => {
    clearTimeout(timer.current);
    const v = ref.current?.value; if (v === undefined || v === saved.current) return;
    saved.current = v;
    void api().updateScene(scene.id, { [field]: v }, rev()).then((r) => handle(r, 'Saved'));
  };
  const common = { ref, defaultValue: value, disabled: locked, placeholder, 'data-field': field, onBlur: flush, onInput: () => { clearTimeout(timer.current); timer.current = setTimeout(flush, 800); }, ...rest };
  return as === 'input' ? <input type="text" {...common} /> : <textarea rows={rows} {...common} />;
}

function RequestChanges({ scene }: { scene: Scene }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="notice warn request-form" style={{ display: 'grid', gap: 8 }}>
      <b>Request changes</b>
      <textarea ref={ref} rows={3} autoFocus placeholder={`What should change in ${scene.title}? This becomes a comment.`} data-role="change-note" />
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn" type="button" onClick={() => setUi({ requestFor: null })}>Cancel</button>
        <button className="btn primary" type="button" data-action="confirm-changes" onClick={async () => {
          const v = ref.current?.value.trim(); if (!v) { ref.current?.focus(); return; }
          const r = handle(await api().decideScene(scene.id, 'changes_requested', v, rev()), 'Changes requested');
          if (r?.ok) setUi({ requestFor: null });
        }}>Request changes</button>
      </div>
    </div>
  );
}

export function CommentsTab({ scene, comments }: { scene: Scene; comments: Comment[] }) {
  const open = comments.filter((c) => c.status === 'open'); const resolved = comments.filter((c) => c.status === 'resolved');
  const txt = useRef<HTMLTextAreaElement>(null); const field = useRef<HTMLSelectElement>(null);
  return <>
    {open.length ? open.map((c) => <CommentView key={c.id} c={c} />) : <p className="muted">No open comments.</p>}
    <div className="add-comment">
      <textarea ref={txt} rows={2} placeholder="Add a comment for this scene…" data-role="new-comment" />
      <div className="row">
        <select ref={field} aria-label="Comment about"><option value="">Whole scene</option>{Object.entries(FIELD).slice(0, 6).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="btn primary" type="button" data-action="add-comment" onClick={async () => {
          const v = txt.current!.value.trim(); if (!v) { txt.current!.focus(); return; }
          txt.current!.value = ''; handle(await api().addComment(scene.id, field.current!.value || null, v), 'Comment added');
        }}>Comment</button>
      </div>
    </div>
    {resolved.length > 0 && <details className="tech" style={{ marginTop: 16 }}><summary>Resolved ({resolved.length})</summary>{resolved.map((c) => <CommentView key={c.id} c={c} />)}</details>}
  </>;
}

function CommentView({ c }: { c: Comment }) {
  return (
    <div className={cx('comment', c.status === 'resolved' && 'resolved')} data-comment={c.id}>
      <div className="comment-top"><span>{c.author === 'user' ? 'You' : c.author} · {clock(c.createdAt)}{c.anchor.field && <> · <span className="field-tag">{FIELD[c.anchor.field] ?? c.anchor.field}</span></>}</span>
        <button className="link" type="button" onClick={async () => handle(await api().setCommentStatus([c.id], c.status === 'open' ? 'resolved' : 'open'), c.status === 'open' ? 'Comment resolved' : 'Comment reopened')}>{c.status === 'open' ? 'Resolve' : 'Reopen'}</button></div>
      <p>{c.text}</p>
    </div>
  );
}


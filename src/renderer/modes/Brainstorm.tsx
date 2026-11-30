// Brainstorm: the creative brief and ideas that are not scenes yet. Promote turns an idea into scenes (one undo step).
// Claude Code adds ideas to brainstorm/ideas.json from a "Pitch ideas" brief; only the user shortlists, passes or promotes.
import { useEffect, useRef, useState } from 'react';
import { useStudio, useUi, setUi, api, handle, runEdit, newId, studio } from '../store';
import { cx, secs } from '../util';
import { openBrief, setMode, select } from '../App';
import type { Idea } from '../types';

const IDEAS = 'brainstorm/ideas.json';
const GROUPS: [Idea['status'], string][] = [['shortlisted', 'Shortlist'], ['open', 'Ideas'], ['promoted', 'In the storyboard'], ['passed', 'Passed']];

export function Brainstorm() {
  const S = useStudio()!; const u = useUi();
  const [sel, setSel] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [briefOpen, setBriefOpen] = useState(() => { try { return localStorage.getItem('bsBrief') !== 'closed'; } catch { return true; } });
  const idea = S.ideas.find((x) => x.id === sel) ?? null;
  const fromClaude = S.ideas.filter((x) => x.createdBy.startsWith('agent') && x.status === 'open').length;
  useEffect(() => { if (sel && !S.ideas.some((x) => x.id === sel)) setSel(null); }, [S.ideas, sel]);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (u.mode !== 'brainstorm' || /INPUT|TEXTAREA|SELECT/.test((document.activeElement as HTMLElement)?.tagName ?? '') || e.metaKey || e.ctrlKey) return;
      if ((e.key === 'p' || e.key === 'P') && idea && idea.status !== 'promoted') void promote(idea);
      if (e.key === 'Escape') setSel(null);
    };
    addEventListener('keydown', down); return () => removeEventListener('keydown', down);
  }, [u.mode, idea]);

  return (
    <section className={cx('mode mode-brainstorm', idea && 'with-panel', !briefOpen && 'brief-closed')} data-view="brainstorm">
      {briefOpen ? <CreativeBrief onClose={() => { setBriefOpen(false); try { localStorage.setItem('bsBrief', 'closed'); } catch { /* optional */ } }} />
        : <button className="cv-float-btn left top" type="button" onClick={() => { setBriefOpen(true); try { localStorage.setItem('bsBrief', 'open'); } catch { /* optional */ } }}>☰ Creative brief</button>}
      <div className="ideas-col">
        <div className="ideas-head">
          <div><h1>Ideas</h1><span className="muted">{S.ideas.filter((x) => x.status !== 'passed').length} ideas{fromClaude ? ` · ${fromClaude} new from Claude Code` : ''}</span></div>
          <div className="row-gap">
            <button className="btn" type="button" data-action="add-idea" onClick={() => setAdding(true)}>＋ Idea</button>
            <button className="btn primary" type="button" data-action="pitch-ideas" onClick={() => openBrief(undefined, 'brainstorm')}>Ask Claude Code for ideas</button>
          </div>
        </div>
        {adding && <NewIdea onDone={(id) => { setAdding(false); if (id) setSel(id); }} />}
        {!S.ideas.length && !adding && <div className="ideas-empty">
          <h2>Start with the brief, then collect ideas</h2>
          <p className="muted">Write what the video must achieve on the left. Add your own ideas, or ask Claude Code to pitch some: it reads the brief and writes ideas into this project. Promote the best one: its outline becomes scenes in the Storyboard.</p>
        </div>}
        {GROUPS.map(([status, label]) => {
          const list = S.ideas.filter((x) => x.status === status);
          if (!list.length) return null;
          const body = <div className="idea-grid">{list.map((x) => <IdeaCard key={x.id} x={x} on={sel === x.id} onClick={() => setSel(sel === x.id ? null : x.id)} />)}</div>;
          return status === 'passed'
            ? <details key={status} className="idea-group"><summary><h3>{label} ({list.length})</h3></summary>{body}</details>
            : <div key={status} className="idea-group"><h3>{label} <span className="muted">({list.length})</span></h3>{body}</div>;
        })}
      </div>
      {idea && <aside className="cv-panel" id="idea-panel"><IdeaPanel x={idea} onClose={() => setSel(null)} /></aside>}
    </section>
  );
}

async function promote(x: Idea) {
  const n = x.parkedScene ? 1 : Math.max(1, x.outline?.length ?? 1);
  const ids = Array.from({ length: n }, () => newId('s'));
  // A new project's untouched starter scene gives way to the first promoted idea (same undo step).
  const S = studio.get()!;
  const starter = S.scenes.length === 1 && S.scenes[0].id === 's-opening' && S.scenes[0].status === 'draft' && !S.scenes[0].storyApproval && !S.scenes[0].origin
    && S.scenes[0].onScreenCopy === S.project.name && !S.timeline.clips.some((c) => c.sceneId === 's-opening') ? S.scenes[0] : null;
  const ops: object[] = [{ op: 'promoteIdea', ideaId: x.id, newSceneIds: ids, at: new Date().toISOString() }];
  if (starter) ops.push({ op: 'removeScene', sceneId: starter.id });
  const r = await runEdit(`Promote "${x.title}"`, ops, ['storyboard/scenes.json', 'edit/timeline.json', 'edit/captions.json', IDEAS, 'storyboard/board.json']);
  if (r?.ok) { select(ids[0]); setUi({ boardSel: `scene:${ids[0]}` }); setMode('storyboard'); }
}

function IdeaCard({ x, on, onClick }: { x: Idea; on: boolean; onClick: () => void }) {
  const S = useStudio()!;
  const scenes = x.parkedScene ? 1 : x.outline?.length ?? 0;
  return <div className={cx('idea', on && 'is-selected', x.status)} data-idea={x.id} onClick={onClick}>
    <div className="idea-top"><span className="chip">{x.parkedScene ? 'parked scene' : x.kind}</span>{x.createdBy.startsWith('agent') && <span className="agent-tag mini">Claude</span>}</div>
    <b>{x.title}</b>
    {x.pitch && <p>{x.pitch}</p>}
    <div className="idea-meta muted small">{scenes ? `${scenes} scene${scenes > 1 ? 's' : ''}` : 'one scene'}{x.outline?.length ? ` · ${secs(x.outline.reduce((n, o) => n + o.durationFrames, 0), S.fps)}` : ''}{x.decision?.note ? ` · “${x.decision.note}”` : ''}</div>
  </div>;
}

function IdeaPanel({ x, onClose }: { x: Idea; onClose: () => void }) {
  const S = useStudio()!;
  const note = useRef<HTMLTextAreaElement>(null);
  const setStatus = (status: 'open' | 'shortlisted' | 'passed') => runEdit(`${status === 'passed' ? 'Pass' : status === 'shortlisted' ? 'Shortlist' : 'Reopen'} "${x.title}"`,
    [{ op: 'setIdeaStatus', ideaId: x.id, status, at: new Date().toISOString(), ...(note.current?.value.trim() ? { note: note.current.value.trim() } : {}) }], [IDEAS],
    status === 'passed' ? 'Passed. Claude Code reads your note next time.' : undefined);
  return <>
    <div className="cvp-head"><b style={{ flex: 1, fontSize: 15 }}>{x.title}</b><button className="icon ghost sm" type="button" title="Close (Esc)" onClick={onClose}>✕</button></div>
    <div className="cvp-state">{x.parkedScene ? 'Parked scene' : x.kind}{x.createdBy.startsWith('agent') ? ` · from Claude Code${x.taskId ? ` (${x.taskId})` : ''}` : ''}</div>
    <div className="cvp-primary">
      {x.status === 'promoted'
        ? <><p className="muted small">In the storyboard as {x.promotedTo.map((id) => S.scenes.find((s) => s.id === id)?.title ?? id).join(', ')}.</p>
          <button className="btn wide" type="button" onClick={() => { const id = x.promotedTo.find((i) => S.scenes.some((s) => s.id === i)); if (id) { select(id); setUi({ boardSel: `scene:${id}` }); } setMode('storyboard'); }}>Show in Storyboard</button></>
        : <><button className="btn approve wide" type="button" data-action="promote-idea" onClick={() => promote(x)}>Promote to storyboard (P)</button>
          <p className="muted small">{x.parkedScene ? 'The scene comes back with its clips and captions.' : `Adds ${Math.max(1, x.outline?.length ?? 1)} draft scene${(x.outline?.length ?? 1) > 1 ? 's' : ''} at the end of the sequence.`}</p></>}
    </div>
    {x.pitch && <div className="cvp-sec"><p style={{ margin: 0, lineHeight: 1.45 }}>{x.pitch}</p></div>}
    {x.body && <details className="cvp-sec"><summary>More detail</summary><p style={{ whiteSpace: 'pre-line' }}>{x.body}</p></details>}
    {x.outline?.length ? <details className="cvp-sec" open><summary>Outline ({x.outline.length} scenes)</summary>
      <ol className="outline">{x.outline.map((o, i) => <li key={i}><b>{o.title}</b><span className="muted small"> · {o.role} · {secs(o.durationFrames, S.fps)}</span>{o.onScreenCopy && <div className="small">“{o.onScreenCopy}”</div>}</li>)}</ol></details> : null}
    {x.status !== 'promoted' && <details className="cvp-sec"><summary>Decide</summary>
      <textarea ref={note} rows={2} placeholder="Optional note (why), for Claude Code" defaultValue={x.decision?.note ?? ''} />
      <div className="cvp-more">
        {x.status !== 'shortlisted' && <button className="btn" type="button" data-action="shortlist-idea" onClick={() => setStatus('shortlisted')}>Shortlist</button>}
        {x.status !== 'passed' && <button className="btn" type="button" data-action="pass-idea" onClick={() => setStatus('passed')}>Pass</button>}
        {x.status !== 'open' && <button className="btn" type="button" onClick={() => setStatus('open')}>Reopen</button>}
      </div></details>}
  </>;
}

function NewIdea({ onDone }: { onDone: (id?: string) => void }) {
  const t = useRef<HTMLInputElement>(null); const p = useRef<HTMLTextAreaElement>(null);
  const save = async () => {
    const title = t.current?.value.trim(); if (!title) { t.current?.focus(); return; }
    const id = newId('i');
    const r = await runEdit('Add idea', [{ op: 'addIdea', idea: { id, kind: 'concept', title, pitch: p.current?.value.trim().slice(0, 600) ?? '', createdAt: new Date().toISOString() } }], [IDEAS], 'Idea added');
    onDone(r?.ok ? id : undefined);
  };
  return <div className="new-idea">
    <input ref={t} type="text" autoFocus placeholder="Idea in a few words" data-role="idea-title" onKeyDown={(e) => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') onDone(); }} />
    <textarea ref={p} rows={2} placeholder="Pitch it in one or two sentences (optional)" data-role="idea-pitch" />
    <div className="row-gap" style={{ justifyContent: 'flex-end' }}><button className="btn" type="button" onClick={() => onDone()}>Cancel</button><button className="btn primary" type="button" data-action="save-idea" onClick={save}>Add idea</button></div>
  </div>;
}

/** brief/creative-brief.md: one text the user writes and Claude Code reads. Saves when typing stops. */
function CreativeBrief({ onClose }: { onClose: () => void }) {
  const S = useStudio()!;
  const ref = useRef<HTMLTextAreaElement>(null); const timer = useRef<ReturnType<typeof setTimeout>>(undefined); const saved = useRef(S.brief);
  const [state, setState] = useState<'saved' | 'typing'>('saved');
  useEffect(() => { saved.current = S.brief; if (ref.current && document.activeElement !== ref.current) ref.current.value = S.brief; }, [S.brief]);
  const flush = async () => { clearTimeout(timer.current); const v = ref.current?.value; if (v === undefined || v === saved.current) { setState('saved'); return; } saved.current = v; handle(await api().saveBrief(v)); setState('saved'); };
  // Closing the stage with typing still pending: save the last text (refs are gone by now). If the project already closed, drop it quietly.
  const latest = useRef<string | null>(null);
  useEffect(() => () => { clearTimeout(timer.current); const v = latest.current; if (v !== null && v !== saved.current) api().saveBrief(v).catch(() => {}); }, []);
  return <aside className="brief-col" id="creative-brief">
    <div className="panel-head"><h3>Creative brief</h3><span className="muted small">{state === 'typing' ? 'Editing…' : 'Saved'}</span><button className="icon ghost sm" type="button" title="Hide the brief" onClick={onClose}>‹</button></div>
    <textarea ref={ref} defaultValue={S.brief} spellCheck data-role="creative-brief" placeholder="# Creative brief&#10;&#10;## Objective&#10;…"
      onInput={(e) => { latest.current = e.currentTarget.value; setState('typing'); clearTimeout(timer.current); timer.current = setTimeout(flush, 800); }} onBlur={flush} />
    <p className="muted small">Saved as brief/creative-brief.md in the project. Claude Code reads it before every task.</p>
  </aside>;
}

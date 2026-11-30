import { useRef, useState } from 'react';
import { useStudio, useUi, setUi, api, rev, handle, toast } from '../store';
import { Chip, FIELD, STATUS, clock, cx } from '../util';
import { Compare } from '../components/Compare';
import { select, setMode } from '../App';
import type { StudioState, ProposalInfo, TaskInfo, Scene, RenderInfo } from '../types';

interface Item { key: string; kind: string; title: string; scenes: string; at?: string; status: string; statusLabel?: string | null; p?: ProposalInfo; t?: TaskInfo; touched?: string[]; r?: RenderInfo }

export function reviewItems(S: StudioState) {
  const needs: Item[] = []; const waiting: Item[] = []; const decided: Item[] = [];
  const names = (ids: string[]) => ids.map((id) => S.scenes.find((s) => s.id === id)?.title ?? id).join(', ');
  for (const p of S.proposals) {
    if (!p.proposal) continue;
    const item: Item = { key: `p:${p.dir}`, kind: 'Proposal', title: p.proposal.title, scenes: names(p.proposal.affects.sceneIds), at: p.proposal.createdAt, p,
      status: p.decision ? p.decision.state : p.stale ? 'stale' : 'needs_review', statusLabel: p.decision ? null : p.stale ? 'Out of date' : 'Needs decision' };
    (p.decision ? decided : needs).push(item);
  }
  for (const t of S.tasks) {
    const touched = t.touchedScenes ?? [];
    const item: Item = { key: `t:${t.task.id}`, kind: t.result ? 'Result' : 'Brief', title: t.task.instruction, scenes: names(touched.length ? touched : t.task.scope.sceneIds), at: t.result?.updatedAt ?? t.task.createdAt, t, touched, status: t.review ? t.review.state : t.state };
    if (t.review) decided.push(item);
    else if (['needs_review', 'complete', 'blocked', 'failed', 'invalid_result'].includes(t.state)) needs.push(item);
    else waiting.push(item);
  }
  const byTime = (a: Item, b: Item) => (b.at ?? '').localeCompare(a.at ?? '');
  const renders: Item[] = (S.renders ?? []).map((r) => ({ key: `r:${r.id}`, kind: 'Export', title: `${r.profileLabel} · ${r.quality}`, scenes: `${(r.frames / r.fps).toFixed(1)} s · ${r.width}×${r.height}`, at: r.createdAt, r,
    status: r.status === 'complete' ? (r.validation?.pass ? 'approved' : 'changes_requested') : r.status === 'cancelled' ? 'draft' : r.status === 'failed' ? 'failed' : 'in_progress',
    statusLabel: r.status === 'complete' ? `${r.validation?.passed}/${r.validation?.total} checks` : r.status === 'rendering' ? `${r.live?.percent ?? 0}%` : r.status }));
  return { needs: needs.sort(byTime), waiting: waiting.sort(byTime), decided: decided.sort(byTime), renders };
}

export function Review() {
  const S = useStudio()!; const u = useUi();
  const { needs, waiting, decided, renders } = reviewItems(S);
  const all = [...needs, ...waiting, ...renders, ...decided];
  const cur = all.find((i) => i.key === u.review) ?? all[0];
  const item = (i: Item) => (
    <button key={i.key} type="button" className={cx('q-item', i.key === cur?.key && 'is-selected')} data-key={i.key} onClick={() => setUi({ review: i.key })}>
      <div className="q-top"><span className="q-kind">{i.kind} · {clock(i.at)}</span><Chip status={i.status} label={i.statusLabel} /></div>
      <div className="q-title">{i.title}</div>{i.scenes && <div className="q-scenes">{i.scenes}</div>}
    </button>);
  const group = (title: string, items: Item[], empty: string) => <div className="q-group"><h3>{title}{items.length ? ` · ${items.length}` : ''}</h3>{items.length ? items.map(item) : <p className="muted small">{empty}</p>}</div>;
  return (
    <section className="mode mode-review" data-view="review">
      <aside className="queue" id="queue">
        {group('Needs your decision', needs, 'Nothing to review.')}
        {group('Waiting for Claude Code', waiting, 'No open briefs.')}
        {renders.length > 0 && group('Renders', renders.slice(0, 6), '')}
        {decided.length > 0 && <details className="tech" open={decided.some((i) => i.key === cur?.key)}><summary>Decided ({decided.length})</summary><div style={{ marginTop: 8 }}>{decided.map(item)}</div></details>}
        <details className="tech" style={{ marginTop: 12 }}><summary>Activity record</summary>
          <ul className="activity">{S.activity.map((a, i) => <li key={i}><time>{clock(a.at)}</time>{(a.actor ?? '?').replace('agent:', 'Claude · ')} — {(a.event ?? 'invalid line').replace(/_/g, ' ')}{a.detail ? `: ${a.detail}` : ''}</li>)}</ul></details>
      </aside>
      <div className="review-main" id="review-main">
        {!cur ? <div className="empty" style={{ marginTop: 80 }}>Nothing to review yet. Brief Claude Code from a scene, then come back when it writes a result.</div>
          : cur.r ? <RenderView key={`${cur.key}-${cur.r.status}`} r={cur.r} />
          : cur.p ? <ProposalView key={`${cur.key}-${cur.status}`} p={cur.p} /> : cur.t!.result ? <ResultView key={`${cur.key}-${cur.status}-${cur.t!.result.updatedAt}`} t={cur.t!} touched={cur.touched!} /> : <BriefView key={cur.key} t={cur.t!} />}
      </div>
    </section>
  );
}

function Quote({ ids }: { ids: string[] }) {
  const S = useStudio()!;
  const found = ids.map((id) => S.comments.find((c) => c.id === id)).filter(Boolean);
  return found.length ? <div className="why">{found.map((c) => <div key={c!.id}>Your comment{c!.status === 'resolved' ? ' (resolved)' : ''}: <q>{c!.text}</q></div>)}</div> : null;
}

function NoteForm({ placeholder, button, onSend, open, onClose }: { placeholder: string; button: string; onSend: (v: string) => void; open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  if (!open) return null;
  return <div className="decision-note"><textarea ref={ref} rows={2} autoFocus placeholder={placeholder} data-role="decision-note" />
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}><button className="btn" type="button" onClick={onClose}>Cancel</button>
      <button className="btn primary" type="button" data-action="send-note" onClick={() => { const v = ref.current?.value.trim(); if (v) onSend(v); }}>{button}</button></div></div>;
}

function ProposalView({ p }: { p: ProposalInfo }) {
  const S = useStudio()!; const pr = p.proposal!;
  const [noteOpen, setNoteOpen] = useState(false); const [resolve, setResolve] = useState(true);
  const commentIds = [...new Set(pr.origin.match(/cm-[\w-]+/g) ?? [])];
  const openIds = commentIds.filter((id) => S.comments.find((c) => c.id === id)?.status === 'open');
  const scene = S.scenes.find((s) => s.id === pr.affects.sceneIds[0]) ?? S.scenes[0];
  const decide = async (state: 'approved' | 'passed' | 'note', note?: string) => handle(await api().decide(p.dir, state, note, state === 'approved' && resolve ? openIds : []),
    state === 'approved' ? 'Approved and applied. ⌘Z undoes it.' : state === 'passed' ? 'Passed. Claude Code sees this in the proposal folder.' : 'Note saved for Claude Code');
  return <>
    <div className="rv">
      <div className="rv-eyebrow"><span className="agent-tag">Proposal from Claude Code</span><span className="muted">· {pr.affects.sceneIds.map((id) => S.scenes.find((s) => s.id === id)?.title ?? id).join(', ')}</span>{pr.schemaVersion === 1 && <span className="chip">v1 format</span>}</div>
      <h2>{pr.title}</h2><div className="rv-summary">{pr.summary}</div>
      <Quote ids={commentIds} />
      {p.changes.map((c, i) => (
        <div className="change" key={i}>
          <div className="col before"><div className="lbl">Now · {c.sceneTitle ?? ''} · {FIELD[c.field] ?? c.field}</div><div className="val">{String(c.before ?? '—')}</div></div>
          <div className="col after"><div className="lbl">Proposed</div><div className="val">{typeof c.after === 'string' ? c.after : JSON.stringify(c.after)}</div></div>
        </div>))}
      {!p.decision && p.preview?.url && <Compare S={S} urls={[S.previewUrl, p.preview.url]} labels={['Now', 'With this proposal']} scene={scene} />}
      {!p.decision && p.preview?.error && <div className="notice warn">The proposal cannot be previewed: {p.preview.error}</div>}
      <details className="tech rv-section"><summary>Technical details</summary><dl className="tech-body">
        <dt>File</dt><dd>agent/proposals/{p.dir}/proposal.json</dd><dt>Format</dt><dd>{pr.schemaVersion === 2 ? 'v2 · operations by scene id' : 'v1 · JSON Pointer by array position'}</dd>
        <dt>Task</dt><dd>{pr.taskId}</dd><dt>Origin</dt><dd>{pr.origin}</dd>
        <dt>Based on</dt><dd>{Object.entries(pr.baseRevisions).map(([f, r]) => `${f} r${r} (now r${S.revisions[f]})`).join(', ')}</dd>
        <dt>Changes</dt><dd>{pr.schemaVersion === 2 ? pr.changes.map((o) => JSON.stringify(o)).join('\n') : pr.patch.map((o) => `${o.op} ${o.file} ${o.path}`).join('\n')}</dd>
        {p.decision?.appliedRevisions && <><dt>Applied</dt><dd>{Object.entries(p.decision.appliedRevisions).map(([f, r]) => `${f} → r${r}`).join(', ')}</dd></>}
      </dl></details>
    </div>
    <div className="decision"><div className="decision-inner">
      {p.decision ? <div className="decided"><Chip status={p.decision.state} />{STATUS[p.decision.state]} at {clock(p.decision.at)}{p.decision.note && <span className="muted">— “{p.decision.note}”</span>}</div> : <>
        {p.stale && <div className="notice warn" style={{ width: '100%', margin: 0 }}>This older-format proposal points at list positions, and the project changed since. Pass it or add a note so Claude Code can update it.</div>}
        {!p.stale && p.changedSince && <div className="notice lock" style={{ width: '100%', margin: 0 }}>The project changed since Claude Code wrote this. The changes are addressed by scene id, so they still apply to the right scenes.</div>}
        <button className="btn approve" type="button" disabled={p.stale} data-action="approve-proposal" onClick={() => decide('approved')}>Approve</button>
        <button className="btn pill" type="button" data-action="pass-proposal" onClick={() => decide('passed')}>Pass</button>
        <button className="link" type="button" data-action="note-proposal" onClick={() => setNoteOpen(true)}>Add a note</button>
        <span className="grow" />
        {openIds.length > 0 && <label><input type="checkbox" checked={resolve} onChange={(e) => setResolve(e.target.checked)} /> Resolve your comment when approved</label>}
        <NoteForm open={noteOpen} onClose={() => setNoteOpen(false)} placeholder="Note for Claude Code" button="Send note" onSend={(v) => decide('note', v)} />
      </>}
    </div></div>
  </>;
}

function ResultView({ t, touched }: { t: TaskInfo; touched: string[] }) {
  const S = useStudio()!; const r = t.result!;
  const scenes = touched.map((id) => S.scenes.find((s) => s.id === id)).filter(Boolean) as Scene[];
  const [tab, setTab] = useState(scenes[0]?.id ?? t.task.scope.sceneIds[0]);
  const scene = S.scenes.find((s) => s.id === tab) ?? scenes[0];
  const [noteOpen, setNoteOpen] = useState(false); const [resolve, setResolve] = useState(true);
  const openAddressed = (r.addressedCommentIds ?? []).filter((id) => { const c = S.comments.find((x) => x.id === id); return c?.status === 'open' && (!touched.length || touched.includes(c.anchor.sceneId ?? '')); });
  return <>
    <div className="rv">
      <div className="rv-eyebrow"><span className="agent-tag">Result from Claude Code</span><Chip status={t.state} /><span className="muted">· {t.task.id}</span></div>
      <h2>{scenes.length ? `Changed ${scenes.map((s) => s.title).join(', ')}` : (r.changedFiles?.length ? 'Task result' : 'Report from Claude Code (no changes)')}</h2>
      <div className="rv-summary">{r.summary ?? r.plan ?? 'No summary yet.'}</div>
      <div className="why">You asked: <q>{t.task.instruction}</q></div>
      <Quote ids={r.addressedCommentIds ?? []} />
      {scenes.length > 1 && <div className="tabs scene-tabs" role="tablist">{scenes.map((s) => <button key={s.id} type="button" className={s.id === scene?.id ? 'on' : ''} data-scene-tab={s.id} onClick={() => setTab(s.id)}>{s.title}</button>)}</div>}
      {(r.previews?.length ?? 0) > 0 && <div className="rv-section"><h3>Previews from Claude Code</h3>
        {r.previews!.filter((pth) => /^generated\/previews\/.+\.(png|jpe?g|webp)$/i.test(pth)).map((pth) => <img key={pth} className="sheet-img" style={{ marginBottom: 10 }} src={`comp://previews/${pth.replace(/^generated\/previews\//, '')}`} alt={pth} title={pth} />)}</div>}
      {scene && touched.length > 0 && (t.before?.url && !t.review
        ? <Compare key={scene.id} S={S} urls={[t.before.url, S.previewUrl]} labels={[`${scene.title} at brief`, `${scene.title} now`]} scene={scene} />
        : <Compare key={scene.id} S={S} urls={[S.previewUrl]} labels={[`${scene.title} now`]} scene={scene} />)}
      {scene && touched.length === 0 && !(r.previews?.length) && <Compare key={scene.id} S={S} urls={[S.previewUrl]} labels={[`${scene.title} now`]} scene={scene} />}
      {(r.proposals?.length ?? 0) > 0 && <div className="rv-section"><h3>Proposals in this result</h3>{r.proposals!.map((pid) => { const x = S.proposals.find((y) => y.dir === pid);
        return <button key={pid} className="scene-chip" type="button" onClick={() => setUi({ review: `p:${pid}` })}><span className="agent-tag">{x?.proposal?.title ?? pid}</span><Chip status={x?.decision?.state ?? 'needs_review'} /></button>; })}</div>}
      {(r.assumptions?.length ?? 0) > 0 && <div className="rv-section"><h3>Assumptions Claude Code made</h3><ul className="list">{r.assumptions!.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
      {(r.blockers?.length ?? 0) > 0 && <div className="notice warn"><b>Blocked: </b>{r.blockers!.join(' · ')}</div>}
      <details className="tech rv-section"><summary>Technical details</summary><dl className="tech-body">
        <dt>Changed files</dt><dd>{(r.changedFiles ?? []).join('\n') || '—'}</dd>
        <dt>Validation</dt><dd>{r.validation ? `${r.validation.passed ? 'passed' : 'FAILED'} · ${r.validation.command}${r.validation.output ? ` · ${r.validation.output}` : ''}` : 'not reported'}</dd>
        <dt>Read revisions</dt><dd>{Object.entries(r.readRevisions ?? {}).map(([f, v]) => `${f} r${v}`).join(', ') || '—'}</dd>
        <dt>Plan</dt><dd>{r.plan ?? '—'}</dd><dt>Brief</dt><dd>agent/inbox/{t.task.id}.md</dd><dt>Snapshot</dt><dd>{t.task.snapshot ?? 'none (brief made before Phase 1)'}</dd><dt>Result file</dt><dd>{t.task.resultFile}</dd>
      </dl></details>
    </div>
    <div className="decision"><div className="decision-inner">
      {t.review ? <div className="decided"><Chip status={t.review.state} />{STATUS[t.review.state]} at {clock(t.review.at)}{t.review.note && <span className="muted">— “{t.review.note}”</span>}</div> : <>
        <button className="btn approve" type="button" data-action="accept-result" onClick={async () => {
          if (resolve && openAddressed.length) await api().setCommentStatus(openAddressed, 'resolved');
          handle(await api().reviewTask(t.task.id, 'accepted'), 'Result accepted');
        }}>Accept result</button>
        <button className="btn pill" type="button" onClick={() => setNoteOpen(true)}>Request changes</button>
        {scenes.filter((s) => s.status !== 'approved').map((s) => <button key={s.id} className="btn pill" type="button" data-action="approve-touched" onClick={async () => handle(await api().decideScene(s.id, 'approved', null, rev()), `${s.title} approved`)}>Approve {s.title}</button>)}
        <span className="grow" />
        {openAddressed.length > 0 && <label><input type="checkbox" checked={resolve} onChange={(e) => setResolve(e.target.checked)} /> Resolve {openAddressed.length} addressed comment{openAddressed.length > 1 ? 's' : ''}</label>}
        <NoteForm open={noteOpen} onClose={() => setNoteOpen(false)} placeholder="What should Claude Code change?" button="Request changes" onSend={async (v) => {
          handle(await api().reviewTask(t.task.id, 'changes_requested', v));
          for (const s of scenes) await api().addComment(s.id, null, v);
          toast('Changes requested. The note is now a comment on the scene, so the next brief includes it.');
        }} />
      </>}
    </div></div>
  </>;
}

function BriefView({ t }: { t: TaskInfo }) {
  const S = useStudio()!;
  const prompt = `Read agent/CLAUDE.md, then complete the task in agent/inbox/${t.task.id}.md.`;
  return <div className="rv">
    <div className="rv-eyebrow"><span className="muted">Brief {t.task.id} · saved {clock(t.task.createdAt)}</span><Chip status={t.state} /></div>
    <h2>{t.task.instruction}</h2>
    <p className="rv-summary">Claude Code has not written a result yet. Run Claude Code in the project folder and paste this prompt. This page updates when it writes files.</p>
    <div className="prompt" style={{ maxWidth: 760 }}><code>{prompt}</code><button className="btn" type="button" onClick={async () => { await api().copy(prompt); toast('Prompt copied'); }}>Copy prompt</button></div>
    <div className="rv-section"><h3>Scenes</h3>{t.task.scope.sceneIds.map((id) => { const s = S.scenes.find((x) => x.id === id); return s ? <button key={id} className="scene-chip" type="button" onClick={() => { select(id); setMode('storyboard'); }}>{s.thumb && <img src={s.thumb} alt="" />}{s.title}<Chip status={s.status} /></button> : null; })}</div>
    {t.task.openComments.length > 0 && <div className="rv-section"><h3>Comments included</h3><ul className="list">{t.task.openComments.map((c) => <li key={c.id}>{c.text}</li>)}</ul></div>}
    <details className="tech rv-section"><summary>Technical details</summary><dl className="tech-body"><dt>Brief</dt><dd>agent/inbox/{t.task.id}.md</dd><dt>Result expected at</dt><dd>{t.task.resultFile}</dd>
      <dt>Based on</dt><dd>{Object.entries(t.task.basedOn).map(([f, r]) => `${f} r${r}`).join(', ')}</dd></dl></details>
  </div>;
}

/** Render inspection: the exported file, its checks, the per-scene comparison with the preview, and a contact sheet. */
export function RenderView({ r }: { r: RenderInfo }) {
  const S = useStudio()!;
  const v = r.validationDetail; const src = `comp://renders/${r.id}/output.mp4#t=${(r.frames / r.fps * 0.3).toFixed(1)}`; // poster from a real frame, not the empty first one
  const vertical = r.height > r.width;
  // Only files that change the picture or sound count; decisions and layout (approvals of masters, canvas, ideas, comments) do not.
  const IGNORE = new Set(['review/final.json', 'storyboard/board.json', 'brainstorm/ideas.json', 'storyboard/comments.json']);
  const changed = Object.entries(r.basedOn).filter(([f, rv]) => !IGNORE.has(f) && S.revisions[f] != null && S.revisions[f] !== rv).map(([f]) => f);
  return <div className="rv">
    <div className="rv-eyebrow"><span className="muted">Export · {r.id}</span><Chip status={r.status === 'complete' ? (r.validation?.pass ? 'approved' : 'changes_requested') : r.status === 'failed' ? 'failed' : 'draft'} label={r.status === 'complete' ? (r.validation?.pass ? 'All checks pass' : 'Check the findings') : r.status} /></div>
    <h2>{r.profileLabel} · {r.width}×{r.height} · {(r.frames / r.fps).toFixed(1)} s</h2>
    {['queued', 'rendering', 'validating'].includes(r.status) && <div className="export-progress"><div className="ep-row"><div className="ep-top"><b>{r.status === 'validating' ? 'Checking the file' : 'Rendering'}</b><span className="muted small">{r.live?.percent ?? 0}% {r.live?.stage}</span></div><div className="pbar"><i style={{ width: `${r.status === 'validating' ? 100 : r.live?.percent ?? 0}%` }} /></div></div></div>}
    {r.error && <div className="notice warn">{r.error}</div>}
    {r.status === 'cancelled' && <p className="muted">You cancelled this export. No video file was kept.</p>}
    {changed.length > 0 && r.status === 'complete' && <div className="notice lock">The project changed after this export ({changed.join(', ')}). Export again to include the changes.</div>}
    {r.status === 'complete' && <>
      <div className="render-main">
        <video className="render-video" data-role="render-video" src={src} controls preload="metadata" style={vertical ? { height: 420 } : { width: 520 }} />
        {v && <div className="checks"><h3>Checks</h3>{v.checks.map((c) => <div key={c.name} className={cx('check', c.pass ? 'pass' : 'fail')} data-check={c.name}><span>{c.pass ? '✓' : '✗'}</span><b>{c.name}</b><em>{c.detail}</em></div>)}
          <p className="muted small">{(v.bytes / 1e6).toFixed(1)} MB · rendered in {r.renderSeconds} s</p>
          <div className="insp-actions"><button className="btn" type="button" onClick={() => api().revealRender(r.id)}>Show in Finder</button></div></div>}
      </div>
      {v && <div className="rv-section"><h3>One frame per scene (export) · similarity to the preview</h3>
        <img className="sheet-img" src={`comp://renders/${r.id}/sheet.png`} alt="Contact sheet of exported frames" />
        <div className="match-row">{v.match.map((m) => <span key={m.sceneId} className={cx('chip', (m.pass ?? m.ssim >= 0.95) ? 'approved' : 'changes_requested')} title={m.footage ? 'Footage scene: small differences come from resampling; a wrong frame scores about 0.7' : 'Graphic scene'}>{m.title} {m.ssim.toFixed(3)}{m.footage ? ' · resampled' : ''}</span>)}</div></div>}
    </>}
    <details className="tech rv-section"><summary>Technical details</summary><dl className="tech-body">
      <dt>Folder</dt><dd>renders/{r.id}/</dd><dt>Quality</dt><dd>{r.quality}</dd><dt>Started</dt><dd>{clock(r.startedAt)}</dd><dt>Finished</dt><dd>{clock(r.finishedAt)}</dd>
      <dt>Based on</dt><dd>{Object.entries(r.basedOn).map(([f, rv]) => `${f} r${rv}`).join(', ')}</dd></dl></details>
  </div>;
}

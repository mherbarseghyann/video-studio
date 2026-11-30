// Final review: watch the exported files, check what is still open, lock the picture and approve one master per format.
import { useEffect, useState } from 'react';
import { useStudio, setUi, runEdit } from '../store';
import { Chip, clock, cx } from '../util';
import { RenderView } from './Review';
import { setMode } from '../App';

const FINAL = 'review/final.json';

export function FinalReview() {
  const S = useStudio()!;
  const [pick, setPick] = useState<string | null>(null);
  // A new export takes the main view as soon as it starts.
  const newest = S.renders[0]?.id ?? null;
  useEffect(() => { setPick(null); }, [newest]);
  const shots = S.scenes.filter((s) => s.status === 'approved').length;
  const openComments = S.comments.filter((c) => c.status === 'open').length;
  const lock = S.final.pictureLock;
  const latest = (pid: string) => S.renders.find((r) => r.profile === pid && r.status === 'complete');
  const master = (pid: string) => S.final.masters.find((m) => m.profileId === pid);
  const r = S.renders.find((x) => x.id === pick) ?? S.renders[0];
  const checks: [boolean, string, string?][] = [
    [shots === S.scenes.length, `${shots} of ${S.scenes.length} shots approved`, shots < S.scenes.length ? 'Approve each shot in the Editor.' : undefined],
    [openComments === 0, openComments ? `${openComments} open comment${openComments > 1 ? 's' : ''}` : 'No open comments'],
    [Boolean(lock), lock ? `Picture locked ${clock(lock.at)}` : 'Picture not locked', lock ? undefined : 'Lock the picture when the cut is final.'],
    [S.project.profiles.every((p) => master(p.id)), `${S.final.masters.length} of ${S.project.profiles.length} masters approved`],
  ];
  const done = checks.every((c) => c[0]);
  return (
    <section className="mode mode-final" data-view="final">
      <aside className="final-side">
        <div className="panel-head"><h3>Delivery</h3>{done && <Chip status="approved" label="Ready to deliver" />}</div>
        <ul className="checklist" id="final-checks">{checks.map(([ok, label, hint], i) => <li key={label} className={ok ? 'ok' : ''}><span>{ok ? '✓' : '○'}</span><div><b>{label}</b>{hint && <div className="muted small">{hint}</div>}
          {i === 0 && !ok && <button type="button" className="btn sm" style={{ marginTop: 6 }} data-action="approve-all-shots" onClick={() => {
            const rest = S.scenes.filter((s) => s.status !== 'approved'); const at = new Date().toISOString(); const rv = (S.revisions['storyboard/scenes.json'] ?? 0) + 1;
            void runEdit(`Approve ${rest.length} shots`, rest.map((s) => ({ op: 'setSceneStatus', sceneId: s.id, status: 'approved', approval: { state: 'approved', at, revision: rv } })), ['storyboard/scenes.json'], `${rest.length} shots approved`);
          }}>Approve the remaining {S.scenes.length - shots}</button>}</div></li>)}</ul>
        <div className="final-actions">
          {lock ? <button className="btn" type="button" data-action="unlock-picture" onClick={() => runEdit('Unlock picture', [{ op: 'setPictureLock', lock: null }], [FINAL], 'Picture unlocked')}>Unlock picture</button>
            : <button className="btn" type="button" data-action="lock-picture" onClick={() => runEdit('Lock picture', [{ op: 'setPictureLock', lock: { at: new Date().toISOString() } }], [FINAL], 'Picture locked')}>Lock picture</button>}
          <button className="btn primary" type="button" onClick={() => setUi({ exportOpen: true })}>Export…</button>
        </div>
        <div className="panel-head sub"><h3>Formats</h3></div>
        <ul className="format-list">{S.project.profiles.map((p) => { const m = master(p.id); const l = latest(p.id);
          return <li key={p.id}><b>{p.label}</b>
            {m ? <span className="chip approved" title={`Approved ${clock(m.at)}`}>Master {m.renderId.slice(2, 17)}</span> : l ? <span className="chip needs_review">Latest export not approved</span> : <span className="chip">Not exported</span>}</li>; })}</ul>
        <div className="panel-head sub"><h3>Exports</h3><span className="muted small">{S.renders.length}</span></div>
        <ul className="render-list">{S.renders.map((x) => <li key={x.id} className={cx(x.id === r?.id && 'on')} onClick={() => setPick(x.id)}>
          <b>{x.profileLabel}</b><span className="muted small">{clock(x.createdAt)} · {x.status === 'complete' ? (x.validation?.pass ? 'checks pass' : 'check findings') : x.status}</span>
          {S.final.masters.some((m) => m.renderId === x.id) && <span className="chip approved">Master</span>}</li>)}</ul>
      </aside>
      <div className="final-main">
        {!r ? <div className="ideas-empty"><h2>No export yet</h2><p className="muted">Export the video to watch the real file here, with its checks. Approve it as the master for its format when it is right.</p>
          <button className="btn primary" type="button" onClick={() => setUi({ exportOpen: true })}>Export…</button>
          <p className="muted small" style={{ marginTop: 16 }}>Still editing? <button className="link" type="button" onClick={() => setMode('editor')}>Go to the Editor</button></p></div>
          : <>
            {r.status === 'complete' && <div className="master-bar">
              {S.final.masters.some((m) => m.renderId === r.id) ? <span className="chip approved">Approved master for {r.profileLabel}</span>
                : <button className="btn approve" type="button" data-action="approve-master" onClick={() => runEdit(`Approve master for ${r.profileLabel}`, [{ op: 'setMaster', master: { profileId: r.profile, renderId: r.id, at: new Date().toISOString(), ...(r.validation?.pass ? {} : { note: 'approved with failed checks' }) } }], [FINAL], `Master approved for ${r.profileLabel}`)}>
                  Approve as master{r.validation?.pass ? '' : ' (checks failed)'}</button>}
            </div>}
            <RenderView key={r.id} r={r} />
          </>}
      </div>
    </section>
  );
}

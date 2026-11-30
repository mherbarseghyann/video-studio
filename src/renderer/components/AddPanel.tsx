// Editor: add things from the Library to the selected scene. Sounds and motion are copied into the project with
// their licence and source; transitions are a scene property. Every add is one undoable operation.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStudio, useUi, setUi, api, handle, toast, runEdit } from '../store';
import { playback } from '../playback';
import { cx, secs } from '../util';
import type { LibraryIndex, MotionItem, SoundPack } from '../types';

let cache: LibraryIndex | null = null;
const shortLicense = (l: string) => (/CC0/i.test(l) ? 'CC0' : /CC BY[- ]?4/i.test(l) || /CC-BY-4/i.test(l) ? 'CC BY 4.0' : /CC BY[- ]?3/i.test(l) ? 'CC BY 3.0' : l.length > 18 ? `${l.slice(0, 16)}…` : l);
const libUrl = (rel: string) => `lib://studio/${rel.split('/').map(encodeURIComponent).join('/')}`;

export function AddPanel() {
  const S = useStudio()!; const u = useUi();
  const [lib, setLib] = useState<LibraryIndex | null>(cache);
  const [tab, setTab] = useState<'sounds' | 'motion' | 'transition'>('sounds');
  const scene = S.scenes.find((s) => s.id === u.sel) ?? S.scenes[0];
  useEffect(() => { void api().library().then((l) => { cache = l; setLib(l); }); }, []);
  const locked = scene.status === 'approved';
  return <aside className="add-panel" id="add-panel">
    <div className="panel-head"><h3>Add to {scene.title}</h3><button className="icon ghost sm" type="button" title="Close (L)" onClick={() => setUi({ addOpen: false })}>✕</button></div>
    <div className="tabs" role="tablist">{([['sounds', 'Sounds'], ['motion', 'Motion'], ['transition', 'Transition']] as const).map(([k, l]) =>
      <button key={k} type="button" role="tab" data-addtab={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
    {locked && <div className="notice lock" style={{ margin: 12 }}>The shot of {scene.title} is approved. Request changes to add more.</div>}
    {!lib ? <p className="muted" style={{ padding: 16 }}>Reading the Library…</p>
      : tab === 'sounds' ? <Sounds packs={lib.sounds} sceneId={scene.id} disabled={locked} />
      : tab === 'motion' ? <Motion items={lib.motion} afterSceneId={scene.id} />
      : <Transition sceneId={scene.id} disabled={locked} />}
  </aside>;
}

function Sounds({ packs, sceneId, disabled }: { packs: SoundPack[]; sceneId: string; disabled: boolean }) {
  const S = useStudio()!;
  const [q, setQ] = useState('');
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => { audio.current?.pause(); }, []);
  const scene = S.scenes.find((s) => s.id === sceneId)!;
  const term = q.trim().toLowerCase();
  const matches = useMemo(() => packs.map((p) => ({ p, files: term ? p.files.filter((f) => `${f.name} ${p.title} ${p.category ?? ''}`.toLowerCase().includes(term)) : p.files }))
    .filter((x) => x.files.length), [packs, term]);
  const preview = (rel: string) => {
    if (playing === rel) { audio.current?.pause(); setPlaying(null); return; }
    audio.current?.pause();
    const a = new Audio(libUrl(rel)); a.volume = 0.8; a.onended = () => setPlaying(null); void a.play(); audio.current = a; setPlaying(rel);
  };
  const add = async (rel: string) => {
    const f = playback.get().frame; const at = f >= scene.start && f < scene.end ? f - scene.start : 0;
    const dur = audio.current && playing === rel && Number.isFinite(audio.current.duration) ? audio.current.duration : 1.5;
    const r = await api().useLibrary({ kind: 'sound', rel, sceneId, atFrame: at, seconds: Math.min(dur, 8) });
    if (handle(r, `Sound added to ${scene.title} at ${secs(at, S.fps)}`)?.ok && r.attribution) toast(`Added. This sound needs a credit: ${r.attribution}`);
  };
  if (!packs.length) return <EmptyLibrary what="sounds" />;
  return <div className="add-body">
    <input type="text" className="add-search" placeholder="Search sounds: whoosh, click, typing…" value={q} onChange={(e) => setQ(e.target.value)} data-role="sound-search" />
    <p className="muted small">Adds at the playhead inside {scene.title}. The file is copied into this project with its licence.</p>
    {matches.slice(0, 40).map(({ p, files }) => <details key={p.id} className="pack" open={Boolean(term) && matches.length < 6}>
      <summary><b>{p.title}</b><span className={cx('lic', p.attributionRequired && 'credit')} title={`${p.license}${p.attributionRequired ? ` · credit: ${p.attribution}` : ''}${p.creator ? ` · ${p.creator}` : ''}`}>{shortLicense(p.license)}{p.attributionRequired ? ' · credit' : ''}</span><span className="muted small">{files.length}</span></summary>
      <ul className="sound-list">{files.slice(0, 60).map((f) => <li key={f.rel} data-sound={f.rel}>
        <button className={cx('icon sm', playing === f.rel && 'on')} type="button" title="Listen" onClick={() => preview(f.rel)}>{playing === f.rel ? '❚❚' : '▶'}</button>
        <span className="sound-name" title={f.rel}>{f.name}</span>
        <button className="btn sm" type="button" data-action="add-sound" disabled={disabled} onClick={() => add(f.rel)}>＋ Add</button></li>)}
        {files.length > 60 && <li className="muted small">{files.length - 60} more: search to narrow down</li>}</ul>
    </details>)}
  </div>;
}

function Motion({ items, afterSceneId }: { items: MotionItem[]; afterSceneId: string }) {
  const S = useStudio()!;
  const kit = S.project.brandKit;
  const scene = S.scenes.find((s) => s.id === afterSceneId)!;
  const c = S.project.colors;
  const brandQuery = c ? `&background=${encodeURIComponent(c.background)}&text=${encodeURIComponent(c.text)}&primary=${encodeURIComponent(c.primary)}&secondary=${encodeURIComponent(c.secondary)}&accent=${encodeURIComponent(c.accent)}` : '';
  if (!items.length) return <EmptyLibrary what="motion items" />;
  const vertical = S.profile.height > S.profile.width;
  return <div className="add-body">
    <p className="muted small">Adds a new scene after {scene.title}. The logo artwork is copied unchanged.</p>
    <div className="motion-grid">{items.map((m) => {
      const other = m.brand?.scope === 'brand' && m.brand.brandKitName && m.brand.brandKitName !== kit;
      const src = `lib://runtime/motion-preview.html?f=${encodeURIComponent(m.fragment)}${brandQuery}${m.brand?.brandKitId ? `&kit=${encodeURIComponent(m.brand.brandKitId)}` : ''}`;
      return <div key={m.id} className={cx('motion-card', other && 'is-other')} data-motion={m.id}>
        <div className="motion-prev" style={{ aspectRatio: vertical ? '9 / 16' : '16 / 9' }}><iframe title={m.title} src={src} sandbox="allow-scripts" loading="lazy" /></div>
        <b>{m.title.replace(/^.*· /, '')}</b>
        <span className="muted small">{m.durationSeconds ? `${m.durationSeconds} s` : ''}{m.loop ? ' · loop' : ''}{m.brand?.brandKitName ? ` · ${m.brand.brandKitName}` : ''}</span>
        {m.useWhen && <span className="small">{m.useWhen}</span>}
        <button className="btn sm" type="button" data-action="add-motion" disabled={Boolean(other)} title={other ? `For the ${m.brand?.brandKitName} brand kit only` : `Add after ${scene.title}`}
          onClick={async () => handle(await api().useLibrary({ kind: 'motion', itemId: m.id, afterSceneId }), `${m.title.replace(/^.*· /, '')} added after ${scene.title}`)}>＋ Add as scene</button>
      </div>; })}</div>
  </div>;
}

function Transition({ sceneId, disabled }: { sceneId: string; disabled: boolean }) {
  const S = useStudio()!;
  const s = S.scenes.find((x) => x.id === sceneId)!;
  const first = S.scenes[0].id === s.id;
  const cur = s.transitionIn?.kind === 'crossfade' ? s.transitionIn.frames : 0;
  const opts: [number, string][] = [[0, 'Cut'], [Math.round(S.fps / 3), 'Crossfade 0.3 s'], [Math.round(S.fps / 2), 'Crossfade 0.5 s'], [S.fps, 'Crossfade 1 s']];
  return <div className="add-body">
    <p className="muted small">How {s.title} starts{first ? ' (it is the first scene: a crossfade fades in from the background)' : ' after the scene before it'}.</p>
    <div className="choice-list">{opts.map(([f, label]) => <button key={label} type="button" className={cx('choice', cur === f && 'on')} disabled={disabled} data-transition={f}
      onClick={() => runEdit(`Transition into ${s.title}`, [{ op: 'setTransitionIn', sceneId: s.id, transition: f ? { kind: 'crossfade', frames: f } : null }], ['storyboard/scenes.json'], `${s.title} now starts with ${label.toLowerCase()}`)}>{label}</button>)}</div>
  </div>;
}

function EmptyLibrary({ what }: { what: string }) {
  return <div className="add-body"><p className="muted">No {what} in the Library yet.</p><p className="muted small">Open Home › Library and import a folder. Every item keeps its licence and source.</p></div>;
}

// Home: the Studio folder. Projects, the shared Library (sounds and motion with licences) and Brand Kits.
import { useEffect, useRef, useState } from 'react';
import { useStudio, useUi, setUi, api, handle, toast, remember } from './store';
import { cx } from './util';
import type { HomeData, KitCard, MotionItem, ProjectCard, SoundPack } from './types';
import { AnimationLibrary } from './AnimationLibrary';

const libUrl = (rel: string) => `lib://studio/${rel.split('/').map(encodeURIComponent).join('/')}`;
const ago = (iso?: string | null) => { if (!iso) return ''; const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString(); };

export function Home() {
  const S = useStudio(); const u = useUi();
  const [data, setData] = useState<HomeData | null>(null);
  const [creating, setCreating] = useState(false);
  const load = () => api().home().then(setData);
  // The Studio folder is the source of truth: read it again on every visit to a page and when the window gets focus (Finder edits).
  useEffect(() => { void load(); }, [S, u.homeTab]);
  useEffect(() => { const f = () => { void load(); }; addEventListener('focus', f); return () => removeEventListener('focus', f); }, []);
  useEffect(() => { (window.__ui as Record<string, unknown>).home = () => data; });
  const tab = u.homeTab;
  const doImport = async () => { const r = await api().importFolder(); if (r.canceled) return; if (handle(r)?.ok) toast(`Imported ${r.count} ${r.kind}${r.skipped?.length ? ` · ${r.skipped.length} skipped (already there or no licence)` : ''}`); void load(); };
  return (
    <div className="home" data-view="home">
      <nav className="home-nav">
        <div className="home-brand"><span className="dot" /><b>Creative Studio</b></div>
        {([['projects', 'Projects'], ['library', 'Library'], ['animations', 'Animation Library'], ['kits', 'Brand Kits']] as const).map(([k, l]) =>
          <button key={k} type="button" data-home={k} className={tab === k ? 'on' : ''} onClick={() => setUi({ homeTab: k })}>{l}
            <span className="muted small">{data ? (k === 'projects' ? data.projects.length : k === 'library' ? data.library.motion.length + data.library.sounds.length : k === 'animations' ? data.library.motion.filter((m) => m.anim?.collection === 'animation-library').length : data.brandKits.length) : ''}</span></button>)}
        <div className="home-folder muted small" title={S?.studioDir}>Studio folder<br /><button className="link small" type="button" onClick={() => api().revealStudio('')}>{(S?.studioDir ?? '').replace(/^\/Users\/[^/]+/, '~')}</button></div>
      </nav>
      <main className={cx('home-main', tab === 'animations' && 'al-main')}>
        {!data ? <p className="muted">Reading the Studio folder…</p>
          : tab === 'projects' ? <Projects data={data} onNew={() => setCreating(true)} />
          : tab === 'library' ? <Library data={data} onImport={doImport} />
          : tab === 'animations' ? <AnimationLibrary items={data.library.motion} />
          : <Kits data={data} onImport={doImport} />}
      </main>
      {creating && data && <NewProject kits={data.brandKits} onClose={() => setCreating(false)} />}
    </div>
  );
}

function Projects({ data, onNew }: { data: HomeData; onNew: () => void }) {
  return <>
    <div className="home-head"><div><h1>Projects</h1><span className="muted">Each project is a folder. Claude Code works in it with you.</span></div>
      <div className="row-gap"><button className="btn" type="button" onClick={async () => handle(await api().openFolder())}>Open folder…</button><button className="btn primary" type="button" data-action="new-project" onClick={onNew}>New project</button></div></div>
    <div className="project-grid">
      <button className="project-card new" type="button" onClick={onNew}><span className="plus">＋</span><b>New project</b><span className="muted small">Choose a brand kit and formats</span></button>
      {data.projects.map((p) => <ProjectTile key={p.path} p={p} />)}
    </div>
  </>;
}

function ProjectTile({ p }: { p: ProjectCard }) {
  if (p.broken) return <div className="project-card broken" title={p.broken}><b>{p.name}</b><span className="muted small">Cannot read this project: {p.broken.slice(0, 80)}</span></div>;
  const c = p.brand?.colors;
  const pct = p.scenes ? Math.round(((p.approved ?? 0) / p.scenes) * 100) : 0;
  return <button className="project-card" type="button" data-project={p.path} onClick={async () => handle(await api().openProject(p.path))}>
    <div className="pc-swatch" style={c ? { background: p.thumb ? c.background : `linear-gradient(135deg, ${c.background} 0 55%, ${c.primary} 55% 75%, ${c.accent} 75%)` } : undefined}>
      {p.thumb && <img className={cx('pc-thumb', p.vertical && 'v')} src={p.thumb} alt="" />}
      {p.status === 'complete' && <span className="chip approved">Delivered</span>}</div>
    <b>{p.name}</b>
    <span className="muted small">{p.brand?.name ?? 'No brand kit'} · {p.formats?.join(', ')}</span>
    <span className="pc-progress"><i style={{ width: `${pct}%` }} /></span>
    <span className="muted small">{p.scenes} scenes · {p.seconds} s · {p.approved} shots approved{p.renders ? ` · ${p.renders} exports` : ''}</span>
    <span className="faint small">{p.openedAt ? `Opened ${ago(p.openedAt)}` : `Changed ${ago(p.modifiedAt)}`}</span>
  </button>;
}

function NewProject({ kits, onClose }: { kits: KitCard[]; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null); const name = useRef<HTMLInputElement>(null);
  const usable = kits.filter((k) => k.kit);
  const [kit, setKit] = useState(usable[0]?.id ?? '');
  const [formats, setFormats] = useState<string[]>(['vertical', 'horizontal']);
  const [busy, setBusy] = useState(false);
  useEffect(() => { ref.current?.showModal(); setTimeout(() => name.current?.focus(), 0); }, []);
  const chosen = usable.find((k) => k.id === kit);
  const missing = chosen?.fonts?.filter((f) => !f.present) ?? [];
  const create = async () => {
    const n = name.current?.value.trim(); if (!n) { name.current?.focus(); return; }
    setBusy(true);
    remember('mode', 'brainstorm'); setUi({ mode: 'brainstorm', sel: null, boardSel: null });
    const r = await api().createProject({ name: n, kitId: kit, profiles: formats });
    if (handle(r)?.ok) { if (r.fontsMissing?.length) toast(`Created. The kit has no font files for ${[...new Set(r.fontsMissing)].join(', ')}: text uses a system font until you add them.`); onClose(); } else setBusy(false);
  };
  return <dialog className="sheet" ref={ref} id="new-project" onClose={onClose}>
    <div className="sheet-head"><h2>New project</h2><button className="icon ghost" type="button" aria-label="Close" onClick={() => ref.current?.close()}>✕</button></div>
    <label className="field-label">Name</label>
    <input ref={name} type="text" placeholder="For example: Spring launch teaser" data-role="project-name" onKeyDown={(e) => { if (e.key === 'Enter') void create(); }} />
    <label className="field-label">Brand kit</label>
    {usable.length ? <div className="kit-pick">{usable.map((k) => <button key={k.id} type="button" className={cx('kit-opt', kit === k.id && 'on')} data-kit={k.id} onClick={() => setKit(k.id)}>
      <span className="swatches">{Object.values(k.kit!.colors).slice(0, 5).map((c, i) => <i key={i} style={{ background: c }} />)}</span><b>{k.kit!.name}</b></button>)}</div>
      : <p className="muted small">No brand kits yet. Import one under Brand Kits first.</p>}
    {missing.length > 0 && <p className="notice warn small">This kit has no font files for {[...new Set(missing.map((f) => f.family))].join(', ')}. Text uses a system font until you add them to the kit.</p>}
    <label className="field-label">Formats</label>
    <div className="chips">{([['vertical', 'Reels 9:16'], ['horizontal', 'X / LinkedIn 16:9']] as const).map(([id, l]) =>
      <button key={id} type="button" className={formats.includes(id) ? 'on' : ''} onClick={() => setFormats(formats.includes(id) ? formats.filter((x) => x !== id) : [...formats, id])}>{l}</button>)}</div>
    <p className="muted small">The project gets its own copy of the brand kit, one draft scene and an empty creative brief. It opens in Brainstorm.</p>
    <div className="sheet-actions"><button className="btn primary" type="button" data-action="create-project" disabled={busy || !kit || !formats.length} onClick={create}>Create project</button></div>
  </dialog>;
}

function Library({ data, onImport }: { data: HomeData; onImport: () => void }) {
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const packs = data.library.sounds.filter((p) => !term || `${p.title} ${p.category ?? ''} ${p.files.map((f) => f.name).join(' ')}`.toLowerCase().includes(term));
  const motion = data.library.motion.filter((m) => !term || `${m.title} ${m.summary ?? ''}`.toLowerCase().includes(term));
  const files = data.library.sounds.reduce((n, p) => n + p.count, 0);
  const credit = data.library.sounds.filter((p) => p.attributionRequired).length;
  return <>
    <div className="home-head"><div><h1>Library</h1><span className="muted">{data.library.motion.length} motion items · {data.library.sounds.length} sound packs ({files} sounds){credit ? ` · ${credit} need a credit` : ''}</span></div>
      <div className="row-gap"><input type="text" className="add-search" placeholder="Search the Library" value={q} onChange={(e) => setQ(e.target.value)} /><button className="btn" type="button" data-action="import" onClick={onImport}>Import folder…</button></div></div>
    {!data.library.motion.length && !data.library.sounds.length && <div className="ideas-empty"><h2>The Library is empty</h2>
      <p className="muted">Import a folder: a sound collection with a LICENSES.csv, or motion items (*.item.json next to *.scene.html). Files are copied into the Studio folder with their licence and source. Folders without licence information are refused.</p></div>}
    {motion.length > 0 && <><h2 className="home-sec">Motion</h2><div className="motion-grid wide">{motion.map((m) => <MotionTile key={m.id} m={m} />)}</div></>}
    {packs.length > 0 && <><h2 className="home-sec">Sounds</h2><div className="pack-table">{packs.map((p) => <PackRow key={p.id} p={p} term={term} />)}</div></>}
  </>;
}

function MotionTile({ m }: { m: MotionItem }) {
  return <div className="motion-card" data-motion={m.id}>
    <div className="motion-prev" style={{ aspectRatio: '16 / 9' }}><iframe title={m.title} src={`lib://runtime/motion-preview.html?f=${encodeURIComponent(m.fragment)}${m.brand?.brandKitId ? `&kit=${encodeURIComponent(m.brand.brandKitId)}` : ''}`} sandbox="allow-scripts" loading="lazy" /></div>
    <b>{m.title}</b>
    <span className="muted small">{m.type} · {m.durationSeconds ? `${m.durationSeconds} s` : ''}{m.loop ? ' · loop' : ''}{m.brand?.brandKitName ? ` · ${m.brand.brandKitName} only` : ''}</span>
    {m.useWhen && <span className="small">Use: {m.useWhen}</span>}
    <span className="lic" title={m.license?.notes}>{m.license?.title ?? m.license?.spdx}{m.license?.status === 'unverified' ? ' · review pending' : ''}</span>
  </div>;
}

function PackRow({ p, term }: { p: SoundPack; term: string }) {
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => { audio.current?.pause(); }, []);
  const files = term ? p.files.filter((f) => `${f.name} ${p.title}`.toLowerCase().includes(term)) : p.files;
  const play = (rel: string) => { if (playing === rel) { audio.current?.pause(); setPlaying(null); return; } audio.current?.pause(); const a = new Audio(libUrl(rel)); a.onended = () => setPlaying(null); void a.play(); audio.current = a; setPlaying(rel); };
  return <details className="pack" data-pack={p.id}>
    <summary><b>{p.title}</b><span className="muted small">{p.category}</span><span className="muted small">{p.creator}</span>
      <span className={cx('lic', p.attributionRequired && 'credit')} title={p.attributionRequired ? `Credit: ${p.attribution}` : p.license}>{p.license}{p.attributionRequired ? ' · credit required' : ''}</span><span className="muted small">{p.count} sounds</span></summary>
    {p.attributionRequired && <p className="small notice warn">Credit when used: {p.attribution}</p>}
    <ul className="sound-list cols">{files.slice(0, 80).map((f) => <li key={f.rel}><button className={cx('icon sm', playing === f.rel && 'on')} type="button" onClick={() => play(f.rel)}>{playing === f.rel ? '❚❚' : '▶'}</button><span className="sound-name" title={f.rel}>{f.name}</span></li>)}
      {files.length > 80 && <li className="muted small">{files.length - 80} more</li>}</ul>
    {p.pageUrl && <p className="muted small">Source: {p.pageUrl}</p>}
  </details>;
}

function Kits({ data, onImport }: { data: HomeData; onImport: () => void }) {
  return <>
    <div className="home-head"><div><h1>Brand Kits</h1><span className="muted">A new project copies its kit. Changing a kit here never changes existing projects.</span></div>
      <button className="btn" type="button" data-action="import-kit" onClick={onImport}>Import kit folder…</button></div>
    {!data.brandKits.length && <div className="ideas-empty"><h2>No brand kits yet</h2><p className="muted">Import a folder that contains a brand-kit.json.</p></div>}
    <div className="kit-grid">{data.brandKits.map((k) => k.kit ? <div key={k.id} className="kit-card" data-kit={k.id}>
      <div className="kit-hero" style={{ background: k.kit.colors.background, color: k.kit.colors.text }}>
        {k.logos?.[0] ? <img src={libUrl(k.logos[0])} alt={`${k.kit.name} logo`} /> : <b style={{ fontSize: 22 }}>{k.kit.name}</b>}</div>
      <div className="kit-body">
        <div className="kit-title"><b>{k.kit.name}</b><span className="muted small">v{k.kit.version}</span></div>
        <div className="swatch-row">{Object.entries(k.kit.colors).map(([name, c]) => <span key={name} className="sw"><i style={{ background: c }} /><span className="small">{name}</span><code>{c}</code></span>)}</div>
        <h3>Fonts</h3>
        <ul className="font-list">{k.fonts?.map((f) => <li key={f.role}><span className="muted small">{f.role}</span><b>{f.family}</b><span className="small">{f.weight}</span>{f.present ? <span className="chip approved">file ok</span> : <span className="chip changes_requested" title={`Missing ${f.file}`}>file missing</span>}</li>)}</ul>
        <details><summary><h3 style={{ display: 'inline' }}>Rules ({Object.keys(k.kit.rules).length})</h3></summary><dl className="rules">{Object.entries(k.kit.rules).flatMap(([r, v]) => [<dt key={r}>{r}</dt>, <dd key={`${r}-v`}>{v}</dd>])}</dl></details>
        {k.kit.notes && <p className="muted small">{k.kit.notes.slice(0, 260)}{k.kit.notes.length > 260 ? '…' : ''}</p>}
      </div>
    </div> : <div key={k.id} className="kit-card broken"><b>{k.id}</b><p className="muted small">{k.broken}</p></div>)}</div>
  </>;
}

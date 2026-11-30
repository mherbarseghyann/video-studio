// Animation Library: the brand's own motion collection (Library motion items in the collection "animation-library",
// built by ../../animation-library/build.mjs). Every preview is the real fragment, played by lib://runtime/anim-player.html
// on one clock, exactly as the export times it. Cards play on hover (real pointers only) and have explicit Play and Open
// buttons for touch and keyboard; the player dialog has play, replay, scrub, length, loop and format controls.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, toast } from './store';
import { cx } from './util';
import type { MotionItem } from './types';

/** Page order of the categories, with one line on what each is for. */
const CATEGORIES: [string, string, string][] = [
  ['logo', 'Logo reveals', 'The mark arrives. Master geometry only: moved, clipped, masked, never redrawn.'],
  ['intro-outro', 'Intros & outros', 'Openers that set the subject, and end cards that sign off.'],
  ['transition', 'Transitions', 'From one scene to the next. Plates A and B stand in for your scenes.'],
  ['type', 'Kinetic type', 'Headlines that move with intent: weight, flaps, depth and constraints.'],
  ['loop-bg', 'Loops & backgrounds', 'Seamless loops to sit behind titles or to hold a frame.'],
  ['particles', 'Particles', 'Many small things, one gesture: points, sparks.'],
  ['abstract', 'Abstract motion', 'Engineering as pattern: mechanisms and toolpaths, solved for real.'],
  ['icon', 'Icon motion', 'Drafted icons that show what they do.'],
  ['loader', 'Loaders', 'Waits that look like work.'],
  ['element', 'Brand elements', 'Pieces for scenes: lower thirds and labels.'],
];
const FEATURED = 'al-fx-pointcloud';
const ASPECTS: [string, string, number][] = [['16:9', 'Wide', 16 / 9], ['9:16', 'Vertical', 9 / 16], ['1:1', 'Square', 1]];

const mq = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches;
const fmt = (s: number) => `${s.toFixed(s < 10 ? 2 : 1)} s`;
const playerSrc = (m: MotionItem, opts: { autoplay?: boolean; loop?: boolean } = {}) => {
  const a = m.anim!;
  const q = new URLSearchParams({ f: m.fragment, kit: m.brand?.brandKitId ?? '', ground: a.groundColor, poster: String(a.posterAt), loop: opts.loop ? '1' : '0', autoplay: opts.autoplay ? '1' : '0' });
  return `lib://runtime/anim-player.html?${q}`;
};
/**
 * Rows that always fill: each card wants 1 or 2 columns (its item's span); a wide card shrinks to fit a row's last
 * column, and a short last row grows its cards so nothing leaves a hole. A card alone in its row becomes a banner.
 */
function layoutRows(items: MotionItem[], cols: number) {
  const rows: { m: MotionItem; span: number }[][] = []; let row: { m: MotionItem; span: number }[] = []; let used = 0;
  for (const m of items) {
    let want = Math.min(cols, m.anim!.span ?? 1);
    if (used + want > cols) { if (cols - used >= 1) want = cols - used; }
    row.push({ m, span: want }); used += want;
    if (used >= cols) { rows.push(row); row = []; used = 0; }
  }
  if (row.length) {
    let left = cols - used;
    const order = [...row].sort((a, b) => (b.m.anim!.span ?? 1) - (a.m.anim!.span ?? 1));
    while (left > 0) for (const c of order) { if (left <= 0) break; c.span++; left--; }
    rows.push(row);
  }
  return rows.flatMap((r) => r.map((c) => ({ ...c, aspect: r.length === 1 && cols > 1 ? '32 / 9' : `${16 * c.span} / 9` })));
}
type PlayerMsg = { lcsAnim: 1; type: 'ready' | 'time' | 'ended'; t: number; dur: number; playing: boolean };

/** One controllable preview: commands go to the iframe, its clock comes back. */
function usePlayer(onMsg?: (m: PlayerMsg) => void) {
  const frame = useRef<HTMLIFrameElement>(null);
  const cb = useRef(onMsg); cb.current = onMsg;
  useEffect(() => {
    const f = (e: MessageEvent) => { if (e.source && e.source === frame.current?.contentWindow && (e.data as PlayerMsg)?.lcsAnim) cb.current?.(e.data as PlayerMsg); };
    addEventListener('message', f); return () => removeEventListener('message', f);
  }, []);
  const send = useCallback((cmd: string, extra: Record<string, unknown> = {}) => frame.current?.contentWindow?.postMessage({ lcsAnim: 1, cmd, ...extra }, '*'), []);
  return { frame, send };
}

export function AnimationLibrary({ items }: { items: MotionItem[] }) {
  const list = useMemo(() => items.filter((m) => m.anim?.collection === 'animation-library').sort((a, b) => a.anim!.order - b.anim!.order), [items]);
  const [cat, setCat] = useState<string>('all');
  const [open, setOpen] = useState<number | null>(null);
  const reduce = useMemo(() => mq('(prefers-reduced-motion: reduce)'), []);
  const hover = useMemo(() => mq('(hover: hover) and (pointer: fine)'), []);
  const page = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(3);
  useEffect(() => {
    const el = page.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => { const w = e.contentRect.width; setCols(w >= 980 ? 3 : w >= 620 ? 2 : 1); });
    ro.observe(el); return () => ro.disconnect();
  }, [list.length]);
  const counts = useMemo(() => Object.fromEntries(CATEGORIES.map(([c]) => [c, list.filter((m) => m.anim!.category === c).length])), [list]);
  const featured = list.find((m) => m.id === FEATURED) ?? list[0];
  const shown = CATEGORIES.filter(([c]) => counts[c] && (cat === 'all' || cat === c));
  if (!list.length) return <div className="ideas-empty"><h2>The Animation Library is empty</h2>
    <p className="muted">Build it from the source folder: <code>node animation-library/build.mjs --install</code>. Its items land in the Library as motion items.</p></div>;
  const openItem = (m: MotionItem) => setOpen(list.indexOf(m));
  return <div className="al-page" data-view="animation-library" ref={page}>
    <header className="al-hero">
      <div className="al-hero-copy">
        <span className="al-eyebrow">ForgeCAD motion · {list.length} items · {shown.length === CATEGORIES.length || cat === 'all' ? `${CATEGORIES.filter(([c]) => counts[c]).length} categories` : 'filtered'}</span>
        <h1 className="al-title">Animation Library</h1>
        <p className="al-lede">Original motion for ForgeCAD films: logo reveals, transitions, kinetic type, loops and the small pieces between. Hover a card to play it, open it to scrub, retime and loop. Every item is a Library motion item: add it to a scene from Editor › Add › Motion.</p>
        {featured && <div className="al-feature-meta">
          <span className="al-num">Featured · {featured.anim!.number}</span>
          <b>{featured.anim!.shortTitle}</b>
          <span className="muted">{featured.summary}</span>
          <button className="btn al-btn-primary" type="button" data-action="open-featured" onClick={() => openItem(featured)}>Open in player</button>
        </div>}
      </div>
      {featured && <div className="al-hero-stage" style={{ background: featured.anim!.groundColor }}>
        <iframe title={`${featured.anim!.shortTitle} (featured)`} src={playerSrc(featured, { autoplay: !reduce, loop: true })} sandbox="allow-scripts" />
      </div>}
    </header>
    <nav className="al-filter" aria-label="Categories">
      <button type="button" className={cx(cat === 'all' && 'on')} aria-pressed={cat === 'all'} data-cat="all" onClick={() => setCat('all')}>All <span>{list.length}</span></button>
      {CATEGORIES.filter(([c]) => counts[c]).map(([c, label]) => <button key={c} type="button" className={cx(cat === c && 'on')} aria-pressed={cat === c} data-cat={c} onClick={() => setCat(c)}>{label} <span>{counts[c]}</span></button>)}
    </nav>
    {shown.map(([c, label, blurb]) => <section key={c} className="al-sec" data-cat-sec={c}>
      <div className="al-sec-head"><span className="al-sec-no">{String(CATEGORIES.findIndex(([x]) => x === c) + 1).padStart(2, '0')}</span><h2>{label}</h2><span className="al-sec-blurb">{blurb}</span><span className="al-sec-count">{counts[c]}</span></div>
      <div className="al-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>{layoutRows(list.filter((m) => m.anim!.category === c), cols).map(({ m, span, aspect }) =>
        <AnimCard key={m.id} m={m} span={span} aspect={aspect} hover={hover && !reduce} onOpen={() => openItem(m)} />)}</div>
    </section>)}
    {open !== null && <AnimPlayer list={list} index={open} reduce={reduce} onNav={setOpen} onClose={() => setOpen(null)} />}
  </div>;
}

function AnimCard({ m, span, aspect, hover, onOpen }: { m: MotionItem; span: number; aspect: string; hover: boolean; onOpen: () => void }) {
  const a = m.anim!; const bar = useRef<HTMLElement>(null);
  const [state, setState] = useState<'idle' | 'playing'>('idle');
  const { frame, send } = usePlayer((msg) => {
    if (msg.type === 'ready') return;
    if (bar.current) bar.current.style.transform = msg.playing || msg.type === 'ended' ? `scaleX(${Math.min(1, msg.t / msg.dur)})` : 'scaleX(0)';
    if (msg.type === 'ended') setState('idle');
  });
  const start = (loop: boolean) => { send('report', { on: true }); send('loop', { on: loop }); send('play', { from: 0 }); setState('playing'); };
  const stop = () => { send('pause'); send('seek', { t: a.posterAt }); send('report', { on: false }); setState('idle'); if (bar.current) bar.current.style.transform = 'scaleX(0)'; };
  return <article className={cx('al-card', state === 'playing' && 'is-playing')} data-anim={m.id} data-span={span} style={{ gridColumn: `span ${span}` }}
    onPointerEnter={hover ? () => start(true) : undefined} onPointerLeave={hover ? stop : undefined}>
    <div className="al-stage" style={{ background: a.groundColor, aspectRatio: aspect }}>
      <iframe ref={frame} title={a.shortTitle} src={playerSrc(m)} sandbox="allow-scripts" loading="lazy" tabIndex={-1} />
      <button type="button" className="al-hit" aria-label={`Open ${a.shortTitle} in the player`} onClick={onOpen} />
      <div className="al-stage-ui">
        <span className="al-tag">{a.number}</span>
        {a.loop && <span className="al-tag ghost">Loop</span>}
        <span className="al-spacer" />
        <button type="button" className="al-icon-btn" data-action="replay" aria-label={state === 'playing' ? `Replay ${a.shortTitle}` : `Play ${a.shortTitle}`} title={state === 'playing' ? 'Replay' : 'Play'} onClick={() => start(a.loop)}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{state === 'playing' ? <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" /> : <path d="M8 5.5v13l10-6.5z" className="fill" />}</svg></button>
        <button type="button" className="al-icon-btn" data-action="open" aria-label={`Open ${a.shortTitle} full screen`} title="Open" onClick={onOpen}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></svg></button>
      </div>
      <i className="al-progress"><b ref={bar} /></i>
    </div>
    <div className="al-meta"><b>{a.shortTitle}</b><span>{m.type.replace('-', ' ')} · {m.durationSeconds} s</span></div>
  </article>;
}

function AnimPlayer({ list, index, reduce, onNav, onClose }: { list: MotionItem[]; index: number; reduce: boolean; onNav: (i: number) => void; onClose: () => void }) {
  const m = list[index]; const a = m.anim!;
  const dlg = useRef<HTMLDialogElement>(null);
  const [t, setT] = useState(a.posterAt); const [dur, setDur] = useState(m.durationSeconds ?? 3);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [length, setLength] = useState(m.durationSeconds ?? 3);
  const [aspect, setAspect] = useState(0);
  const [closing, setClosing] = useState(false);
  const { frame, send } = usePlayer((msg) => {
    setT(msg.t); setDur(msg.dur); setPlaying(msg.playing);
    if (msg.type === 'ready') { send('report', { on: true }); send('loop', { on: loop }); send('rate', { r: msg.dur / length }); if (!reduce) { send('play', { from: 0 }); setPlaying(true); } }
  });
  useEffect(() => { if (!dlg.current?.open) dlg.current?.showModal(); }, []);
  // a new item: reset the controls to its own length
  useEffect(() => { setLength(m.durationSeconds ?? 3); setT(a.posterAt); setPlaying(false); }, [m.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { send('loop', { on: loop }); }, [loop, send]);
  useEffect(() => { send('rate', { r: dur / length }); }, [length, dur, send]);
  const close = () => { if (closing) return; setClosing(true); setTimeout(() => { dlg.current?.close(); }, 160); };
  const toggle = () => { if (playing) { send('pause'); setPlaying(false); } else { send('play'); setPlaying(true); } };
  const replay = () => { send('play', { from: 0 }); setPlaying(true); };
  const go = (d: number) => onNav((index + d + list.length) % list.length);
  const onKey = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'BUTTON') { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; if (tag === 'INPUT') return; }
    if (e.key === ' ') { e.preventDefault(); toggle(); }
    else if (e.key.toLowerCase() === 'r' && !e.metaKey) replay();
    else if (e.key.toLowerCase() === 'l' && !e.metaKey) setLoop((v) => !v);
    else if (e.key === 'ArrowRight') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
  };
  const ar = ASPECTS[aspect][2];
  const copyId = async () => { try { await navigator.clipboard.writeText(m.id); toast(`Copied ${m.id}`); } catch { toast(`Item id: ${m.id}`); } };
  const cat = CATEGORIES.find(([c]) => c === a.category)?.[1] ?? a.category;
  return <dialog ref={dlg} className={cx('al-player', closing && 'closing')} data-player={m.id} onClose={onClose} onCancel={(e) => { e.preventDefault(); close(); }} onKeyDown={onKey} aria-label={`${a.shortTitle} player`}>
    <div className="al-player-main">
      <div className="al-player-top">
        <div className="al-seg" role="group" aria-label="Format">{ASPECTS.map(([id, label], i) => <button key={id} type="button" className={cx(aspect === i && 'on')} aria-pressed={aspect === i} onClick={() => setAspect(i)} title={label}>{id}</button>)}</div>
        <span className="al-spacer" />
        <button type="button" className="al-icon-btn" aria-label="Previous item" title="Previous (←)" onClick={() => go(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></button>
        <span className="al-count">{index + 1} / {list.length}</span>
        <button type="button" className="al-icon-btn" aria-label="Next item" title="Next (→)" onClick={() => go(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg></button>
      </div>
      <div className="al-player-stage">
        <div className="al-frame" style={{ aspectRatio: String(ar), background: a.groundColor, ['--ar' as string]: ar }}>
          <iframe key={m.id} ref={frame} title={`${a.shortTitle} preview`} src={playerSrc(m, { loop })} sandbox="allow-scripts" tabIndex={-1} />
        </div>
      </div>
      <div className="al-transport">
        <button type="button" className="al-play" data-action="toggle" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={toggle}>
          <span className={cx('al-swap', playing && 'b')}><svg viewBox="0 0 24 24" aria-hidden="true" className="i-play"><path d="M8 5.5v13l10-6.5z" className="fill" /></svg><svg viewBox="0 0 24 24" aria-hidden="true" className="i-pause"><path d="M8 5h3v14H8zM13 5h3v14h-3z" className="fill" /></svg></span></button>
        <button type="button" className="al-icon-btn" data-action="replay" aria-label="Replay" title="Replay (R)" onClick={replay}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" /></svg></button>
        <span className="al-time">{t.toFixed(2)}</span>
        <input className="al-scrub" type="range" min={0} max={dur} step={0.01} value={Math.min(t, dur)} aria-label="Time" style={{ ['--p' as string]: `${(Math.min(t, dur) / dur) * 100}%` }}
          onPointerDown={() => { send('pause'); setPlaying(false); }} onChange={(e) => { const v = Number(e.target.value); setT(v); send('seek', { t: v }); }} />
        <span className="al-time muted">{dur.toFixed(2)} s</span>
        <label className="al-length" title="Length: stretch or squeeze the whole animation">Length
          <input type="range" min={(m.durationSeconds ?? 3) * 0.5} max={(m.durationSeconds ?? 3) * 2} step={0.05} value={length} onChange={(e) => setLength(Number(e.target.value))} aria-label="Length in seconds" />
          <span>{fmt(length)}</span></label>
        <button type="button" className={cx('al-toggle', loop && 'on')} aria-pressed={loop} data-action="loop" title="Loop (L)" onClick={() => setLoop((v) => !v)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4" /></svg>Loop</button>
      </div>
    </div>
    <aside className="al-player-info">
      <div className="al-info-head"><span className="al-num">{a.number} · {cat}</span>
        <button className="icon ghost" type="button" aria-label="Close" title="Close (Esc)" onClick={close}>✕</button></div>
      <h2 className="al-info-title">{a.shortTitle}</h2>
      <p>{m.summary}</p>
      {m.useWhen && <><h3>Use it for</h3><p className="muted">{m.useWhen}</p></>}
      <dl className="al-specs">
        <dt>Length</dt><dd>{m.durationSeconds} s{a.loop ? ', seamless loop' : ''}</dd>
        <dt>Ground</dt><dd><i style={{ background: a.groundColor }} />{a.ground}</dd>
        <dt>Formats</dt><dd>16:9 · 9:16 · 1:1</dd>
        <dt>Motion</dt><dd>{(m.tags?.motion ?? []).join(', ')}</dd>
        <dt>Item</dt><dd><code>{m.id}</code> <button className="link small" type="button" onClick={copyId}>Copy</button></dd>
      </dl>
      <div className="al-info-actions">
        <button className="btn" type="button" data-action="reveal" onClick={() => api().revealStudio(m.dir)}>Show files</button>
      </div>
      <p className="muted small">Add it to a scene from Editor › Add › Motion. The fragment uses the brand fonts and colours of the ForgeCAD kit and composes in 16:9, 9:16 and 1:1.</p>
      <p className="faint small al-keys">Space play · R replay · L loop · ← → items · Esc close</p>
    </aside>
  </dialog>;
}

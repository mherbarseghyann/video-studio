// Animation Library player: loads one Library fragment and plays it on its own clock, the way the export does:
// every animation is paused and its time set from one film time (so scrubbing, speed and loops are exact).
// Query: f=<path in the Studio folder>, kit=<brand kit id>, ground=<colour>, poster=<s>, loop=0|1, autoplay=0|1.
// Commands from the parent window (postMessage {lcsAnim: 1, cmd, ...}): play {from?}, pause, seek {t}, rate {r}, loop {on}, report {on}.
// Messages to the parent: {lcsAnim: 1, type: 'ready'|'time'|'ended', t, dur, playing}.
(() => {
  const q = new URLSearchParams(location.search);
  const css = document.documentElement.style;
  const ground = q.get('ground'); if (ground && /^#[0-9a-f]{3,8}$/i.test(ground)) css.setProperty('--al-ground', ground);
  const post = (msg) => parent.postMessage({ lcsAnim: 1, ...msg }, '*');
  const kit = q.get('kit');
  const fonts = (kit && /^[\w-]+$/.test(kit)) ? fetch(`lib://studio/Brand%20Kits/${kit}.brandkit/brand-kit.json`).then((r) => r.json()).then((k) => {
    const base = `lib://studio/Brand%20Kits/${kit}.brandkit/`;
    const fmt = (p) => (/\.ttf$/i.test(p) ? 'truetype' : /\.otf$/i.test(p) ? 'opentype' : 'woff2');
    const seen = new Set(); let face = '';
    for (const fo of Object.values(k.fonts ?? {})) { if (seen.has(fo.file)) continue; seen.add(fo.file); face += `@font-face{font-family:"${fo.family}";src:url("${base}${fo.file.split('/').map(encodeURIComponent).join('/')}") format("${fmt(fo.file)}");font-weight:100 900}`; }
    const st = document.createElement('style'); st.textContent = face; document.head.append(st);
    for (const [key, val] of Object.entries(k.colors ?? {})) css.setProperty(`--brand-${key}`, val);
    for (const [role, fo] of Object.entries(k.fonts ?? {})) css.setProperty(`--font-${role}`, `"${fo.family}", ${role === 'label' ? 'ui-monospace, Menlo, monospace' : 'system-ui, sans-serif'}`);
  }).catch(() => {}) : Promise.resolve();
  const f = q.get('f') ?? '';
  if (!/^Library\//.test(f) || f.includes('..')) return;
  const state = { t: Number(q.get('poster') ?? 0), dur: 3, rate: 1, loop: q.get('loop') === '1', playing: false, report: false, last: 0 };
  const anims = () => document.getAnimations();
  const apply = () => { const ms = state.t * 1000; for (const a of anims()) { if (a.playState !== 'paused') a.pause(); a.currentTime = ms; } };
  const frame = (now) => {
    if (!state.playing) return;
    const dt = Math.max(0, Math.min(0.1, (now - state.last) / 1000)); state.last = Math.max(state.last, now); // the first frame's timestamp can precede the press
    state.t += dt * state.rate;
    if (state.t >= state.dur) {
      if (state.loop) state.t %= state.dur;
      else { state.t = state.dur; state.playing = false; apply(); post({ type: 'ended', t: state.t, dur: state.dur, playing: false }); return; }
    }
    apply(); if (state.report) post({ type: 'time', t: state.t, dur: state.dur, playing: true });
    requestAnimationFrame(frame);
  };
  const play = (from) => {
    if (typeof from === 'number') state.t = from; else if (state.t >= state.dur - 0.001) state.t = 0;
    if (state.playing) { apply(); return; }
    state.playing = true; state.last = performance.now(); requestAnimationFrame(frame);
  };
  const pause = () => { state.playing = false; apply(); post({ type: 'time', t: state.t, dur: state.dur, playing: false }); };
  addEventListener('message', (e) => {
    if (e.source !== parent || !e.data?.lcsAnim) return;
    const m = e.data;
    if (m.cmd === 'play') play(m.from);
    else if (m.cmd === 'pause') pause();
    else if (m.cmd === 'seek') { state.t = Math.max(0, Math.min(state.dur, Number(m.t) || 0)); apply(); if (state.report) post({ type: 'time', t: state.t, dur: state.dur, playing: state.playing }); }
    else if (m.cmd === 'rate') state.rate = Math.max(0.1, Math.min(4, Number(m.r) || 1));
    else if (m.cmd === 'loop') state.loop = Boolean(m.on);
    else if (m.cmd === 'report') state.report = Boolean(m.on);
  });
  Promise.all([fetch(`lib://studio/${f.split('/').map(encodeURIComponent).join('/')}`).then((r) => r.text()), fonts]).then(async ([html]) => {
    // unique ids per instance: two players of one item must not share clip paths or gradients
    const tag = Math.random().toString(36).slice(2, 7);
    const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    for (const id of ids) html = html.split(`id="${id}"`).join(`id="${id}-${tag}"`).split(`url(#${id})`).join(`url(#${id}-${tag})`).split(`href="#${id}"`).join(`href="#${id}-${tag}"`);
    state.dur = Number(/data-duration="([\d.]+)"/.exec(html)?.[1] ?? 3);
    document.getElementById('scene').innerHTML = html;
    await document.fonts.ready;
    apply();
    post({ type: 'ready', t: state.t, dur: state.dur, playing: false });
    if (q.get('autoplay') === '1') play(0);
  });
})();

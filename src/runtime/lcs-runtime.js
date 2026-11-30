// Minimal seek runtime for renderer B and the in-app preview. Active only with ?engine=lcs,
// so the same HTML stays a valid HyperFrames composition.
(() => {
  if (new URLSearchParams(location.search).get('engine') !== 'lcs') return;
  const root = document.querySelector('[data-composition-id="root"]');
  const fps = Number(root.dataset.fps);
  const durationFrames = Math.round(Number(root.dataset.duration) * fps);
  const clips = [...root.querySelectorAll('[data-start]')];
  const videos = clips.filter((e) => e.tagName === 'VIDEO');
  // Audio: silent until the host enables it (only the Editor preview does). Gain follows the same volume and
  // fade attributes the exporter reads, so what you hear matches the file.
  const audios = clips.filter((e) => e.tagName === 'AUDIO');
  for (const a of audios) a.muted = true;
  let actx = null; let master = null; const gains = new Map(); let audioOn = false; let audioMuted = false;
  const ensureAudio = () => {
    if (actx) return;
    actx = new AudioContext(); master = actx.createGain(); master.connect(actx.destination);
    for (const a of audios) { a.muted = false; const g = actx.createGain(); actx.createMediaElementSource(a).connect(g).connect(master); gains.set(a, g); }
  };
  const envelope = (a, t) => {
    const s = Number(a.dataset.start); const d = Number(a.dataset.duration); const vol = Number(a.dataset.volume ?? 1);
    const fi = Number(a.dataset.fadeIn || 0); const fo = Number(a.dataset.fadeOut || 0);
    if (t < s || t >= s + d) return 0;
    return vol * (fi > 0 ? Math.min(1, (t - s) / fi) : 1) * (fo > 0 ? Math.min(1, (s + d - t) / fo) : 1);
  };
  const syncAudio = (t, playing) => {
    if (!audioOn) return;
    ensureAudio(); if (actx.state === 'suspended') actx.resume().catch(() => {});
    master.gain.value = audioMuted ? 0 : 1;
    for (const a of audios) {
      const s = Number(a.dataset.start); const d = Number(a.dataset.duration); const on = playing && t >= s && t < s + d;
      const local = t - s + Number(a.dataset.mediaStart || 0);
      gains.get(a).gain.value = envelope(a, t);
      if (on && a.paused) { a.currentTime = local; a.play().catch(() => {}); }
      if (on && Math.abs(a.currentTime - local) > 0.15) a.currentTime = local;
      if (!on && !a.paused) a.pause();
    }
  };
  const audioState = (t) => audios.map((a) => ({ id: a.id, playing: !a.paused, time: +a.currentTime.toFixed(2), gain: +(gains.get(a)?.gain.value ?? 0).toFixed(3), expected: +envelope(a, t).toFixed(3) }));

  // Scene clock: animations count from their scene's start, except SVG animations that lcs-svgtime.js moved to film time.
  const startOf = (el) => (el?.hasAttribute?.('data-lcs-svgtime') ? 0 : Number(el?.closest('[data-start]')?.dataset.start ?? 0));
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  // All animations to drive: the page's, plus SVG replacements (lcs-svgtime.js) that may have left getAnimations().
  const allAnimations = () => [...new Set([...document.getAnimations(), ...(window.__lcsSvgAnimations ?? [])])];

  window.__lcs = {
    fps, durationFrames,
    setAudio(on, muted) { audioOn = on; audioMuted = muted; if (!on) for (const a of audios) a.pause(); else if (master) master.gain.value = muted ? 0 : 1; },
    audioState,
    async ready() {
      // Load every declared font face, so a failed font is reported instead of silently falling back.
      await Promise.all([...document.fonts].map((f) => f.load().catch(() => null)));
      await document.fonts.ready;
      await Promise.all(videos.map((v) => (v.readyState >= 2 ? 0 : new Promise((r, j) => {
        v.addEventListener('loadeddata', r, { once: true });
        v.addEventListener('error', () => j(new Error(`video failed: ${v.src}`)), { once: true });
      }))));
      return { fps, durationFrames, fonts: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family) };
    },
    // Real-time playback: video plays natively; CSS animations and visibility follow the clock each frame.
    play(fromFrame, onTick, onEnd) {
      this.stop();
      const t0 = performance.now(); let frames = 0; let stopped = false;
      const step = () => {
        if (stopped) return;
        const t = fromFrame / fps + (performance.now() - t0) / 1000;
        const f = Math.floor(t * fps);
        if (f >= durationFrames) { onEnd?.(this.stop()); return; }
        for (const el of clips) { const s = +el.dataset.start; const d = +el.dataset.duration; el.style.visibility = t >= s && t < s + d ? 'visible' : 'hidden'; }
        for (const a of allAnimations()) { a.pause(); a.currentTime = Math.max(0, (t - startOf(a.effect?.target)) * 1000); }
        for (const v of videos) {
          const s = +v.dataset.start; const d = +v.dataset.duration; const on = t >= s && t < s + d;
          const local = t - s + Number(v.dataset.mediaStart || 0);
          if (on && v.paused) { v.currentTime = local; v.play().catch(() => {}); }
          if (on && Math.abs(v.currentTime - local) > 2 / fps) v.currentTime = local; // resync drift
          if (!on && !v.paused) v.pause();
        }
        syncAudio(t, true);
        frames++; onTick?.(f);
        this._raf = requestAnimationFrame(step);
      };
      this._stop = () => { stopped = true; cancelAnimationFrame(this._raf); for (const v of videos) v.pause(); for (const a of audios) a.pause(); return { frames, seconds: (performance.now() - t0) / 1000 }; };
      this._raf = requestAnimationFrame(step);
    },
    stop() { const r = this._stop?.(); this._stop = null; return r; },
    async seek(frame) {
      this.stop();
      const t = frame / fps;
      for (const el of clips) {
        const s = Number(el.dataset.start); const d = Number(el.dataset.duration);
        el.style.visibility = t >= s - 1e-9 && t < s + d - 1e-9 ? 'visible' : 'hidden';
      }
      for (const a of allAnimations()) {
        a.pause();
        a.currentTime = Math.max(0, (t - startOf(a.effect?.target)) * 1000);
      }
      const waits = [];
      for (const v of videos) {
        if (v.paused === false) v.pause();
        const local = Math.max(0, t - Number(v.dataset.start)) + Number(v.dataset.mediaStart || 0);
        const target = Math.min(local + 0.5 / fps, v.duration - 0.5 / fps); // middle of the source frame
        if (Math.abs(v.currentTime - target) > 1e-4) {
          // PoC finding: <video> seeks are not frame-exact here (about 1 in 3 frames shows the previous
          // source frame, with 'seeked' or requestVideoFrameCallback). A product renderer needs decoded frames.
          waits.push(new Promise((r) => v.addEventListener('seeked', r, { once: true })));
          v.currentTime = target;
        }
      }
      await Promise.all(waits);
      await nextFrame();
      return frame;
    },
  };
})();

// Preview bridge: the app UI talks to a sandboxed composition only through postMessage.
(() => {
  if (new URLSearchParams(location.search).get('engine') !== 'lcs') return;
  const reply = (msg) => parent.postMessage(msg, '*');
  window.__lcs.ready().then((info) => reply({ type: 'ready', ...info })).catch((e) => reply({ type: 'error', message: String(e) }));
  addEventListener('message', async (e) => {
    if (e.source !== parent) return;
    if (e.data?.type === 'audio') { window.__lcs.setAudio(Boolean(e.data.on), Boolean(e.data.muted)); return; }
    if (e.data?.type === 'play') { window.__lcs.play(e.data.frame | 0, (f) => { reply({ type: 'tick', frame: f }); if (f % 15 === 0) reply({ type: 'audio-state', frame: f, items: window.__lcs.audioState(f / window.__lcs.fps) }); }, (r) => reply({ type: 'played', ended: true, ...(r ?? {}) })); return; }
    if (e.data?.type === 'stop') { reply({ type: 'played', ...(window.__lcs.stop() ?? {}) }); return; }
    if (e.data?.type !== 'seek') return;
    const t0 = performance.now();
    await window.__lcs.seek(Math.max(0, Math.min(window.__lcs.durationFrames - 1, e.data.frame | 0)));
    reply({ type: 'seeked', frame: e.data.frame, ms: performance.now() - t0, id: e.data.id });
  });
})();

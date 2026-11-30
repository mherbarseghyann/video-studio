// Loaded at the end of <body> in every composition (preview and export), before the seek runtime.
// The export renderer (HyperFrames) seeks CSS animations only on HTML elements, by their clip (scene) time. CSS animations
// on SVG elements (<svg>, <g>, <path>, clip-path shapes) were not seeked: they ran on the page clock, so in any scene after
// the first they were already finished, and even in the first scene they ran ~0.2 s early (measured 2026-11-25).
// The renderer does seek Web Animations (element.animate) by composition time. So each CSS animation on an SVG element is
// replaced by the same animation as a Web Animation (same keyframes, easing, duration, fill, iterations), delayed by its
// scene's start. The element is marked data-lcs-svgtime; the preview runtime seeks those animations on film time too.
(() => {
  const SVG = 'http://www.w3.org/2000/svg';
  const moved = new Map(); // element -> [{ keyframes, timing }]
  // Every replacement animation, so the preview runtime can seek it even when it is not in document.getAnimations().
  const registry = (window.__lcsSvgAnimations = window.__lcsSvgAnimations ?? []);
  for (const a of document.getAnimations()) {
    if (typeof CSSAnimation === 'undefined' || !(a instanceof CSSAnimation)) continue;
    const el = a.effect?.target;
    if (!el || el.namespaceURI !== SVG || a.effect.pseudoElement) continue;
    const keyframes = a.effect.getKeyframes().map(({ computedOffset, ...k }) => k);
    const t = a.effect.getTiming();
    if (!moved.has(el)) moved.set(el, []);
    moved.get(el).push({ keyframes, timing: { delay: t.delay, duration: t.duration, easing: t.easing, fill: t.fill, iterations: t.iterations, direction: t.direction, iterationStart: t.iterationStart, endDelay: t.endDelay } });
  }
  for (const [el, list] of moved) {
    const start = Number(el.closest('[data-start]')?.getAttribute('data-start') ?? 0) * 1000;
    el.style.animation = 'none'; // drop the CSS animations; the base style (the final state) stays
    el.setAttribute('data-lcs-svgtime', String(start / 1000));
    for (const { keyframes, timing } of list) {
      // Paused from the start: a running copy would advance in real time during page load and, once finished with
      // fill "backwards", drop out of document.getAnimations(), so nothing could seek it again (measured).
      const w = el.animate(keyframes, { ...timing, delay: timing.delay + start });
      w.pause(); w.currentTime = 0;
      registry.push(w);
    }
  }
})();

// Library motion preview: loads one fragment from the Studio folder (lib://studio/...) and loops it.
// Motion verbs (data-m) are expanded by the same shared module the compiler uses (seconds only: a Library item has no beat grid).
import { expandMotion, motionTokens, MOTION_CSS } from 'lib://shared/motion.mjs';
// Query: f=<path in the Studio folder>, bg/fg/primary/secondary/accent=<colours>, t=<still time in s> (no loop).
(() => {
  const q = new URLSearchParams(location.search);
  const css = document.documentElement.style;
  for (const k of ['background', 'text', 'primary', 'secondary', 'accent']) { const v = q.get(k); if (v) css.setProperty(`--brand-${k}`, v); }
  // Brand fonts: kit=<brand kit id> loads that kit's font files from the Studio folder.
  const kit = q.get('kit');
  if (kit && /^[\w-]+$/.test(kit)) {
    const base = `lib://studio/Brand%20Kits/${kit}.brandkit/`;
    fetch(`${base}brand-kit.json`).then((r) => r.json()).then((k) => {
      const fmt = (p) => (/\.ttf$/i.test(p) ? 'truetype' : /\.otf$/i.test(p) ? 'opentype' : 'woff2');
      const seen = new Set(); let face = '';
      for (const fo of Object.values(k.fonts ?? {})) { if (seen.has(fo.file)) continue; seen.add(fo.file); face += `@font-face{font-family:"${fo.family}";src:url("${base}${fo.file.split('/').map(encodeURIComponent).join('/')}") format("${fmt(fo.file)}");font-weight:100 900}`; }
      const st = document.createElement('style'); st.textContent = face; document.head.append(st);
      // The kit's colours, unless the caller passed its own (a project's brand).
      for (const [key, val] of Object.entries(k.colors ?? {})) if (!q.get(key)) css.setProperty(`--brand-${key}`, val);
      for (const [role, fo] of Object.entries(k.fonts ?? {})) css.setProperty(`--font-${role}`, `"${fo.family}", ${role === 'label' ? 'ui-monospace, Menlo, monospace' : 'system-ui, sans-serif'}`);
    }).catch(() => {});
  }
  const f = q.get('f') ?? '';
  if (!/^Library\//.test(f) || f.includes('..')) return;
  fetch(`lib://studio/${f.split('/').map(encodeURIComponent).join('/')}`).then((r) => r.text()).then((html) => {
    // Unique ids per instance: two previews of one item must not share clip paths or gradients.
    const tag = Math.random().toString(36).slice(2, 7);
    const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    for (const id of ids) html = html.split(`id="${id}"`).join(`id="${id}-${tag}"`).split(`url(#${id})`).join(`url(#${id}-${tag})`).split(`href="#${id}"`).join(`href="#${id}-${tag}"`);
    const dur = Number(/data-duration="([\d.]+)"/.exec(html)?.[1] ?? 3);
    if (/\sdata-(m|out)\s*=/.test(html)) {
      try {
        const r = expandMotion(html, { sceneId: 'p', file: f, sectionStart: 0, sceneStart: 0, sceneEnd: Math.round(dur * 30), fps: 30, rhythm: {}, tokens: motionTokens(null), soundKit: { sounds: {} } });
        html = `<style>${MOTION_CSS}${r.css}</style>${r.html}`;
      } catch (e) { html = `<div style="position:absolute;inset:8%;color:#ff8a7a;font:12px/1.4 system-ui">${String(e.message).replace(/</g, '&lt;')}</div>`; }
    }
    document.getElementById('scene').innerHTML = html;
    const still = q.get('t');
    const anims = () => document.getAnimations();
    if (still !== null) { for (const a of anims()) { a.pause(); a.currentTime = Number(still) * 1000; } return; }
    const restart = () => { for (const a of anims()) { a.currentTime = 0; a.play(); } };
    restart(); setInterval(restart, (dur + 1.2) * 1000);
  });
})();

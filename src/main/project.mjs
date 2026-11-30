// Load, validate and compile a project folder into one seekable HTML composition.
import { readFile, writeFile, mkdir, cp, stat } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import { CONTRACT, OPTIONAL_DEFAULTS } from '../shared/schema.mjs';
import { sceneWindows, cueWindow } from '../shared/timing.mjs';
import { resolveTime, TimeError } from '../shared/rhythm.mjs';
import { expandMotion, motionTokens, cueAudio, MOTION_CSS } from '../shared/motion.mjs';

/** Resolve a project-relative path and refuse anything outside the project root. */
export function insideProject(root, rel) {
  const abs = resolve(root, rel);
  const r = relative(root, abs);
  if (r === '' || r.startsWith('..') || r.startsWith(sep) || r.includes(`..${sep}`)) throw new Error(`path escapes project: ${rel}`);
  return abs;
}

/** Read and validate every contract file. Returns { data, errors }. Never throws on bad content. */
export async function loadProject(root) {
  const data = {}; const errors = [];
  for (const [rel, schema] of Object.entries(CONTRACT)) {
    let text;
    try { text = await readFile(join(root, rel), 'utf8'); } catch (e) {
      if (e.code === 'ENOENT' && OPTIONAL_DEFAULTS[rel]) { data[rel] = schema.parse(structuredClone(OPTIONAL_DEFAULTS[rel])); continue; }
      errors.push({ file: rel, message: `cannot read: ${e.code}` }); continue;
    }
    let json;
    try { json = JSON.parse(text); } catch (e) { errors.push({ file: rel, message: `invalid JSON: ${e.message}` }); continue; }
    const r = schema.safeParse(json);
    if (!r.success) { errors.push(...r.error.issues.map((i) => ({ file: rel, message: `${i.path.join('.') || '(root)'}: ${i.message}` }))); continue; }
    data[rel] = r.data;
  }
  if (!errors.length) errors.push(...crossCheck(data));
  return { data, errors };
}

function crossCheck(d) {
  const errs = [];
  const sceneIds = new Set(d['storyboard/scenes.json'].scenes.map((s) => s.id));
  const trackIds = new Set(d['edit/timeline.json'].tracks.map((t) => t.id));
  for (const c of d['edit/timeline.json'].clips) {
    if (c.sceneId && !sceneIds.has(c.sceneId)) errs.push({ file: 'edit/timeline.json', message: `clip ${c.id}: unknown scene ${c.sceneId}` });
    if (!trackIds.has(c.trackId)) errs.push({ file: 'edit/timeline.json', message: `clip ${c.id}: unknown track ${c.trackId}` });
  }
  for (const c of d['edit/captions.json'].cues) if (c.sceneId && !sceneIds.has(c.sceneId)) errs.push({ file: 'edit/captions.json', message: `caption ${c.id}: unknown scene ${c.sceneId}` });
  const dup = (list, file, what) => { const seen = new Set(); for (const x of list) { if (seen.has(x.id)) errs.push({ file, message: `duplicate ${what} id ${x.id}` }); seen.add(x.id); } };
  dup(d['edit/timeline.json'].clips, 'edit/timeline.json', 'clip'); dup(d['edit/captions.json'].cues, 'edit/captions.json', 'caption');
  return errs;
}

/** Absolute scene windows. Scene order and length live only in scenes.json. */
export { sceneWindows } from '../shared/timing.mjs';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sec = (f, fps) => +(f / fps).toFixed(6);

/** Compile one profile. `override` replaces loaded data (used for proposal previews). */
export async function compileProject(root, profileId, outDir, override, { sceneRoot } = {}) {
  let data = override;
  if (!data) {
    const r = await loadProject(root);
    if (r.errors.length) throw Object.assign(new Error('project is invalid'), { errors: r.errors });
    data = r.data;
  }
  const project = data['project.json'];
  const brand = data['brand/brand-kit.json'];
  const { scenes } = data['storyboard/scenes.json'];
  const timeline = data['edit/timeline.json'];
  const captions = data['edit/captions.json'];
  const profile = project.profiles.find((p) => p.id === profileId);
  if (!profile) throw new Error(`unknown profile ${profileId}`);
  const fps = project.fps;
  const windows = sceneWindows(scenes);
  const total = windows.at(-1).end;
  const safe = profile.safeZones[0];
  // Motion layer: rhythm, brand motion tokens and the sound kit (optional files; empty documents when missing).
  const rhythm = data['edit/rhythm.json'] ?? { marks: [], regions: [] };
  const tokens = motionTokens(data['brand/motion.json']);
  const soundKit = data['brand/sound-kit.json'] ?? { sounds: {} };
  const motionErrors = []; const cues = [];

  const parts = [];
  for (const [i, w] of windows.entries()) {
    const s = w.scene;
    const overlap = s.transitionIn?.kind === 'crossfade' ? s.transitionIn.frames : 0;
    const start = w.start - overlap;
    const fade = overlap ? ` style="animation: lcs-fade-in ${sec(overlap, fps)}s linear both"` : '';
    const z = 10 + i * 10;
    const attrs = (st, dur, extra = '') => `data-start="${sec(st, fps)}" data-duration="${sec(dur, fps)}" data-track-index="0" data-scene="${s.id}"${extra}`;
    let inner = '';
    if (s.composition.kind === 'title') {
      inner = `<div class="title">${s.onScreenCopy.split('\n').map((line, li) => `<div class="line">${line.split(' ').map((word, wi) =>
        `<span class="word" style="animation-delay:${(0.15 + li * 0.35 + wi * 0.12).toFixed(2)}s">${esc(word)}</span>`).join(' ')}</div>`).join('')}</div>`;
    } else if (s.composition.kind === 'scene-html') {
      // Scene files come from sceneRoot when given (a brief snapshot), else from the project.
      inner = await readFile(insideProject(sceneRoot ?? root, s.composition.path), 'utf8').catch(() => readFile(insideProject(root, s.composition.path), 'utf8'));
      // Motion primitives (data-m): expanded to CSS animations, with sound cues on the same frames.
      if (/\sdata-(m|out)\s*=/.test(inner)) {
        try {
          const r = expandMotion(inner, { sceneId: s.id, title: s.title, file: s.composition.path, sectionStart: start, sceneStart: w.start, sceneEnd: w.end, fps, rhythm, tokens, soundKit });
          inner = r.html + (r.css ? `\n<style>\n${r.css}</style>` : '');
          cues.push(...r.cues.map((c) => ({ ...c, sceneId: s.id })));
        } catch (e) { if (e.errors) motionErrors.push(...e.errors); else throw e; }
      }
    }
    // A video clip with layer "under" plays behind the scene's graphics: the scene is then transparent (titles over footage).
    const under = timeline.clips.some((c) => c.sceneId === s.id && c.props?.layer === 'under');
    parts.push(`<section id="scene-${s.id}" class="clip scene${under ? ' over-footage' : ''}" ${attrs(start, w.end - start)} style="z-index:${z};${fade ? fade.slice(8, -1) : ''}">${inner}</section>`);
    for (const c of timeline.clips.filter((c) => c.sceneId === s.id)) {
      const cs = w.start + c.startFrame;
      // A scene clip never plays past its scene: trimming a scene trims its clips.
      const cDur = Math.min(c.durationFrames, w.end - cs);
      if (cDur <= 0) continue;
      const cFade = cs <= start && overlap ? ` animation: lcs-fade-in ${sec(overlap, fps)}s linear both;` : '';
      const audioTrack = timeline.tracks.find((t) => t.id === c.trackId)?.kind === 'audio';
      if (c.source.kind === 'media' && audioTrack) {
        // A sound attached to a scene: plays at the scene-relative time and moves with the scene.
        const p = c.props ?? {};
        parts.push(`<audio id="clip-${c.id}" src="${esc(c.source.path)}" data-start="${sec(cs, fps)}" data-duration="${sec(cDur, fps)}" data-media-start="${sec(c.inFrame ?? 0, fps)}" data-volume="${p.volume ?? 1}" data-fade-in="${sec(p.fadeInFrames ?? 0, fps)}" data-fade-out="${sec(p.fadeOutFrames ?? 0, fps)}" data-track-index="9" preload="auto" crossorigin="anonymous"></audio>`);
      } else if (c.source.kind === 'media') {
        parts.push(`<video id="clip-${c.id}" class="clip media" src="${esc(c.source.path)}" ${attrs(cs, cDur, ` data-media-start="${sec(c.inFrame ?? 0, fps)}"`)} muted playsinline preload="auto" style="z-index:${c.props?.layer === 'under' ? z - 1 : z + 1}; object-fit:${c.props?.fit ?? 'cover'}; opacity:${c.props?.opacity ?? 1};${cFade}"></video>`);
      } else {
        const text = c.source.text ?? s[c.source.fromScene ?? 'onScreenCopy'];
        parts.push(`<div id="clip-${c.id}" class="clip lower-third" ${attrs(cs, cDur)} style="z-index:${z + 2}"><span>${esc(text)}</span></div>`);
      }
    }
  }
  // Music regions (rhythm.json): silence cuts global audio to zero, duck lowers it. Each clip is split at region edges.
  const regions = [];
  for (const r of rhythm.regions ?? []) {
    try { regions.push({ ...r, a: resolveTime(r.from, { fps, rhythm }), b: resolveTime(r.to, { fps, rhythm }) }); }
    catch (e) { if (e instanceof TimeError) motionErrors.push({ file: 'edit/rhythm.json', message: `region ${r.id}: ${e.message}` }); else throw e; }
  }
  for (const c of timeline.clips.filter((c) => !c.sceneId && c.source.kind === 'media')) {
    const p = c.props ?? {};
    for (const [k, seg] of musicSegments(c, regions).entries()) {
      const id = k ? `clip-${c.id}--${k}` : `clip-${c.id}`;
      parts.push(`<audio id="${id}" src="${esc(c.source.path)}" data-start="${sec(seg.start, fps)}" data-duration="${sec(seg.end - seg.start, fps)}" data-media-start="${sec((c.inFrame ?? 0) + seg.start - c.startFrame, fps)}" data-volume="${+((p.volume ?? 1) * seg.gain).toFixed(4)}" data-fade-in="${seg.fadeIn ?? sec(p.fadeInFrames ?? 0, fps)}" data-fade-out="${seg.fadeOut ?? sec(p.fadeOutFrames ?? 0, fps)}" data-track-index="9" preload="auto" crossorigin="anonymous"></audio>`);
    }
  }
  // Sound cues from motion primitives: one short audio element per event, on the event's frame.
  for (const c of cues) if (c.frame < 0 || c.frame >= total) motionErrors.push({ file: 'brand/sound-kit.json', message: `sound "${c.sound}" for ${c.what} falls outside the film` });
  const cueHtml = cueAudio(cues.filter((c) => c.frame >= 0 && c.frame < total), { soundKit, fps, totalFrames: total, idPrefix: 'cue-snd', esc });
  if (cueHtml) parts.push(cueHtml);
  if (motionErrors.length) throw Object.assign(new Error(`motion: ${motionErrors.map((e) => `${e.file}: ${e.message}`).join('; ')}`), { errors: motionErrors });
  for (const cue of captions.cues) {
    const cw = cueWindow(cue, windows); if (!cw) continue; // anchored cue outside its shortened scene
    parts.push(`<div id="cue-${cue.id}" class="clip caption" data-start="${sec(cw.start, fps)}" data-duration="${sec(cw.end - cw.start, fps)}" data-track-index="5"><span>${esc(cue.text)}</span></div>`);
  }

  const fontFaces = [...new Map(Object.values(brand.fonts).map((f) => [f.file, f])).values()]
    .map((f) => `@font-face{font-family:"${f.family}";src:url("${f.file}") format("${/\.ttf$/i.test(f.file) ? 'truetype' : /\.otf$/i.test(f.file) ? 'opentype' : /\.woff$/i.test(f.file) ? 'woff' : 'woff2'}");font-weight:100 900;font-display:block}`).join('\n');
  const c = brand.colors;
  const capBottom = 100 - (safe.y + safe.h);
  // The brand's design tokens (brand/tokens.css from a kit with a design system), so scenes can use var(--fc-…).
  const brandCss = await readFile(join(root, 'brand/tokens.css'), 'utf8').catch(() => '');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=${profile.width}, height=${profile.height}">
<script src="lcs-guard.js"></script>
<title>${esc(project.name)} - ${esc(profile.label)}</title>
<style>
${brandCss}
${fontFaces}
:root{--brand-primary:${c.primary};--brand-secondary:${c.secondary};--brand-accent:${c.accent};--brand-background:${c.background};--brand-text:${c.text};
${Object.entries(brand.fonts).map(([role, f]) => `--font-${role}:"${f.family}",${role === 'label' || /mono/i.test(f.family) ? 'ui-monospace,"SF Mono",Menlo,monospace' : '-apple-system,"Helvetica Neue",Arial,sans-serif'}`).join(';')}}
html,body{margin:0;padding:0;background:#000;overflow:hidden}
#root{position:relative;width:${profile.width}px;height:${profile.height}px;overflow:hidden;container-type:size;background:var(--brand-background);color:var(--brand-text);font-family:var(--font-body);isolation:isolate}
.clip{position:absolute;inset:0}
video.clip{width:100%;height:100%}
.scene{background:var(--brand-background)}
.scene.over-footage{background:transparent}
.title{position:absolute;left:${safe.x}%;right:${100 - safe.x - safe.w}%;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center;font:${brand.fonts.display.weight} 13cqmin/1.02 var(--font-display);letter-spacing:-.03em}
.title .line:nth-child(2){color:var(--brand-primary)}
.word{display:inline-block;animation:lcs-rise .7s cubic-bezier(.2,.7,.1,1) both}
.lower-third{inset:auto auto ${capBottom + 12}% ${safe.x}%;padding:1.4cqmin 2.4cqmin;background:var(--brand-primary);color:var(--brand-background);font:700 4cqmin/1.1 var(--font-display);border-radius:1cqmin;animation:lcs-slide .45s cubic-bezier(.2,.7,.1,1) both}
.caption{inset:auto ${100 - safe.x - safe.w}% ${capBottom}% ${safe.x}%;display:flex;justify-content:center;z-index:900}
.caption span{background:rgba(0,0,0,.72);color:#fff;font:${brand.fonts.caption.weight} 3.6cqmin/1.25 var(--font-caption);padding:.8cqmin 2cqmin;border-radius:99px;text-align:center}
${MOTION_CSS}
@keyframes lcs-fade-in{from{opacity:0}to{opacity:1}}
@keyframes lcs-rise{from{opacity:0;transform:translateY(.5em)}to{opacity:1;transform:none}}
@keyframes lcs-slide{from{opacity:0;transform:translateX(-3cqmin)}to{opacity:1;transform:none}}
</style></head>
<body>
<div id="root" data-composition-id="root" data-start="0" data-duration="${sec(total, fps)}" data-width="${profile.width}" data-height="${profile.height}" data-fps="${fps}" data-no-timeline>
${parts.join('\n')}
</div>
<script src="lcs-svgtime.js"></script>
<script src="lcs-runtime.js"></script>
</body></html>
`;
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'index.html'), html);
  await cp(new URL('../runtime/lcs-runtime.js', import.meta.url), join(outDir, 'lcs-runtime.js'));
  await cp(new URL('../runtime/lcs-guard.js', import.meta.url), join(outDir, 'lcs-guard.js'));
  await cp(new URL('../runtime/lcs-svgtime.js', import.meta.url), join(outDir, 'lcs-svgtime.js'));
  // Copy only new or changed assets; originals are never modified.
  await cp(join(root, 'assets'), join(outDir, 'assets'), { recursive: true, filter: async (src, dest) => {
    try { const [a, b] = await Promise.all([stat(src), stat(dest)]); return a.isDirectory() || a.size !== b.size || a.mtimeMs > b.mtimeMs; } catch { return true; }
  } });
  return { fps, totalFrames: total, width: profile.width, height: profile.height, outDir, timeline, project, cues: cues.length };
}

/**
 * Split a global audio clip at music-region edges. Returns segments in film frames with a gain.
 * Silence drops the audio (with a tiny anti-click fade at its edges); duck lowers it by the strongest overlapping level.
 */
export function musicSegments(clip, regions) {
  const s0 = clip.startFrame; const e0 = clip.startFrame + clip.durationFrames;
  const cuts = [...new Set([s0, e0, ...regions.flatMap((r) => [r.a, r.b]).filter((f) => f > s0 && f < e0)])].sort((a, b) => a - b);
  const segs = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i]; const b = cuts[i + 1]; const mid = (a + b) / 2;
    const over = regions.filter((r) => r.a <= mid && r.b > mid);
    if (over.some((r) => r.kind === 'silence')) { segs.push({ start: a, end: b, silent: true }); continue; }
    const db = Math.min(0, ...over.filter((r) => r.kind === 'duck').map((r) => r.db ?? -6));
    segs.push({ start: a, end: b, gain: 10 ** (db / 20) });
  }
  // Join neighbours with the same gain; mark fades next to silence.
  const out = [];
  for (const g of segs) { const l = out.at(-1); if (l && !l.silent && !g.silent && l.gain === g.gain) l.end = g.end; else out.push({ ...g }); }
  return out.map((g, i) => (g.silent ? null : {
    ...g,
    fadeIn: g.start !== s0 && out[i - 1]?.silent ? 0.012 : g.start !== s0 ? 0 : undefined,
    fadeOut: g.end !== e0 && out[i + 1]?.silent ? 0.012 : g.end !== e0 ? 0 : undefined,
  })).filter(Boolean);
}

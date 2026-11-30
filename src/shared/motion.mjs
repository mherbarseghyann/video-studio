// Motion primitives (motion layer M2): a small vocabulary of verbs that scene HTML names with data attributes.
// The compiler expands them into plain CSS animations (so preview and export stay identical) and into
// sound cues at the exact frame of each event (so a sound moves when its animation moves).
//
//   <div data-m="rise" data-at="beat:12">Real people.</div>
//   <span data-m="type" data-at="mark:prompt" data-caret>Build me a robot arm</span>
//   <div data-m="pop" data-at="1.2" data-out="beat:20" data-m-out="shrink" data-sound="tick">Publish</div>
//   <p data-m="rise" data-split="words" data-stagger="1 16th">Prompt. Engineer. Print.</p>
//
// Attributes: data-m (in verb), data-at (time, default 0), data-out (time to leave), data-m-out (out verb, default fade),
// data-dur / data-dur-out (length), data-ease / data-ease-out (ease token), data-from (left|right|up|down),
// data-sound / data-sound-out (sound name or "none"), data-sound-volume, data-split="words", data-stagger,
// data-caret (type: show a caret), data-to (push: end scale), data-from-value (count: start number),
// data-from-x / data-from-y (travel: start offset), data-ring (press: ring size in em).
// Brand values (lengths, eases, distances, default sounds) come from brand/motion.json over DEFAULT_MOTION.
import { resolveTime, resolveDuration, TimeError } from './rhythm.mjs';

export const IN_VERBS = ['fade', 'rise', 'pop', 'settle', 'wipe', 'type', 'count', 'draw', 'push', 'travel', 'press', 'glow'];
/** Event verbs act on an element that is already on screen (a button press, a generating glow): no fill before or after. */
export const EVENT_VERBS = ['press', 'glow'];
export const OUT_VERBS = ['fade', 'sink', 'shrink', 'erase', 'backspace', 'cut'];

/** Brand-neutral defaults, tuned from the reference study (REPORT.md §1): snap in, glide holds, quick exits. */
export const DEFAULT_MOTION = {
  eases: {
    snap: 'cubic-bezier(.16,1,.3,1)', // fast in, long settle
    arrive: 'cubic-bezier(.2,1.3,.35,1)', // lands with a small overshoot
    glide: 'linear', // holds that keep moving
    reveal: 'cubic-bezier(.7,0,.84,0)', // masks: slow, then all at once
    exit: 'cubic-bezier(.55,0,.75,.2)', // leaves with intent
  },
  verbs: {
    fade: { seconds: 0.25, ease: 'snap', sound: 'tick' },
    rise: { seconds: 0.36, ease: 'snap', distance: 0.35, sound: 'tick' },
    pop: { seconds: 0.32, ease: 'arrive', scale: 0.6, sound: 'tick' },
    settle: { seconds: 0.42, ease: 'arrive', distance: 1.2, sound: 'snap' },
    wipe: { seconds: 0.45, ease: 'reveal', sound: 'air' },
    type: { sound: 'type' },
    count: { seconds: 0.8, ease: 'snap', sound: 'tick' },
    draw: { seconds: 0.8, ease: 'snap', sound: null },
    push: { ease: 'glide', scale: 1.04, sound: null },
    travel: { seconds: 0.55, ease: 'snap', sound: null }, // a cursor or object moves in from an offset
    press: { seconds: 0.3, ease: 'snap', sound: 'click' }, // a button is pressed: dip and a ring
    glow: { seconds: 0.9, ease: 'glide', sound: null }, // a generating state: brand-colour light runs round the element
    'out-fade': { seconds: 0.2, ease: 'exit', sound: null },
    'out-sink': { seconds: 0.25, ease: 'exit', distance: 0.25, sound: null },
    'out-shrink': { seconds: 0.28, ease: 'exit', sound: null },
    'out-erase': { seconds: 0.45, ease: 'snap', sound: 'air' },
    'out-backspace': { sound: 'type' },
    'out-cut': { seconds: 0, ease: 'glide', sound: null },
  },
  typing: { charsPerSecond: 34, backspacePerSecond: 50, soundEvery: 2 },
  stagger: 0.07,
};

/** Merge brand/motion.json over the defaults (per verb, per field). */
export function motionTokens(doc) {
  const t = structuredClone(DEFAULT_MOTION);
  if (!doc) return t;
  Object.assign(t.eases, doc.eases ?? {});
  for (const [k, v] of Object.entries(doc.verbs ?? {})) t.verbs[k] = { ...(t.verbs[k] ?? {}), ...v };
  Object.assign(t.typing, doc.typing ?? {});
  if (doc.stagger !== undefined) t.stagger = doc.stagger;
  return t;
}

/** CSS shared by every scene: keyframes read their distances from custom properties set per element. */
export const MOTION_CSS = `
@property --lcs-n{syntax:'<integer>';inherits:false;initial-value:0}
@property --lcs-draw{syntax:'<number>';inherits:true;initial-value:0}
@keyframes lcs-in-fade{from{opacity:0}}
@keyframes lcs-in-rise{from{opacity:0;transform:translateY(var(--lcs-d))}}
@keyframes lcs-in-pop{from{opacity:0;transform:scale(var(--lcs-s))}}
@keyframes lcs-in-settle{from{opacity:0;transform:translate(var(--lcs-x),var(--lcs-y))}}
@keyframes lcs-in-wipe{from{clip-path:var(--lcs-clip)}to{clip-path:inset(0 0 0 0)}}
@keyframes lcs-in-push{from{transform:scale(1)}to{transform:scale(var(--lcs-s))}}
@keyframes lcs-in-count{from{--lcs-n:var(--lcs-n0)}to{--lcs-n:var(--lcs-n1)}}
@keyframes lcs-in-travel{from{transform:translate(var(--lcs-x),var(--lcs-y))}}
@keyframes lcs-in-press{0%{transform:scale(1);box-shadow:0 0 0 0 var(--lcs-ring,var(--brand-accent,currentColor))}40%{transform:scale(.84)}100%{transform:scale(1);box-shadow:0 0 0 var(--lcs-ring-size,.9em) transparent}}
@keyframes lcs-in-glow{0%{box-shadow:0 0 0 0 transparent,0 0 0 0 transparent}25%{box-shadow:0 0 1.6em .15em var(--lcs-g1,var(--brand-accent)),0 0 0 .1em var(--lcs-g1,var(--brand-accent))}55%{box-shadow:0 0 2.2em .2em var(--lcs-g2,var(--brand-primary)),0 0 0 .1em var(--lcs-g2,var(--brand-primary))}85%{box-shadow:0 0 1.6em .15em var(--lcs-g3,var(--brand-secondary)),0 0 0 .1em var(--lcs-g3,var(--brand-secondary))}100%{box-shadow:0 0 0 0 transparent,0 0 0 0 transparent}}
@keyframes lcs-in-draw{from{--lcs-draw:1}to{--lcs-draw:0}}
@keyframes lcs-char-in{from{opacity:0}to{opacity:1}}
@keyframes lcs-char-out{from{opacity:1}to{opacity:0}}
@keyframes lcs-blink{0%{opacity:1}50%{opacity:0}}
@keyframes lcs-out-fade{to{opacity:0}}
@keyframes lcs-out-sink{to{opacity:0;transform:translateY(var(--lcs-d))}}
@keyframes lcs-out-shrink{to{opacity:0;transform:scale(.2)}}
@keyframes lcs-out-cut{to{opacity:0}}
@keyframes lcs-out-erase{0%{background-size:0% 100%}55%{background-size:100% 100%;color:inherit}56%{background-size:100% 100%;color:transparent}100%{background-size:100% 100%;color:transparent;opacity:0}}
.lcs-w{display:inline-block}
.lcs-caret-at{display:inline-block;width:0;height:1em;position:relative;vertical-align:-.12em}
.lcs-caret-at::before{content:'';position:absolute;left:.04em;top:0;width:.07em;height:1em;background:var(--lcs-caret,var(--brand-accent,currentColor))}
`;

const TAG = /<([a-zA-Z][\w:-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*(\/?)>/g;
const ATTR = /([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;
const escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const sec = (n) => `${+n.toFixed(4)}s`;

function parseAttrs(src) {
  const out = []; let m; ATTR.lastIndex = 0;
  while ((m = ATTR.exec(src))) out.push([m[1], m[2] ?? m[3] ?? m[4] ?? '']);
  return out;
}
/** Decode the few entities plain scene text uses, so typed characters are real characters. */
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }[e]));

/**
 * Expand motion attributes in one scene's HTML.
 * ctx: { sceneId, title, file, sectionStart (frame the scene's CSS clock starts at), sceneStart, sceneEnd, fps, rhythm, tokens, soundKit }.
 * Returns { html, css, cues: [{ frame, sound, volume, what }], count } or throws an Error with `errors` ([{ file, message }]).
 */
export function expandMotion(html, ctx) {
  const { fps, rhythm, tokens: T, sectionStart, sceneStart, sceneEnd, file, sceneId } = ctx;
  const errors = []; const cues = []; let css = ''; let count = 0;
  const err = (msg) => { errors.push({ file, message: msg }); };
  const frameOf = (expr, what) => {
    try { return resolveTime(expr, { fps, rhythm, sceneStart: sectionStart }); } catch (e) { if (e instanceof TimeError) { err(`${what}: ${e.message}`); return null; } throw e; }
  };
  const lengthOf = (expr, what) => { try { return resolveDuration(expr, { fps, rhythm }); } catch (e) { if (e instanceof TimeError) { err(`${what}: ${e.message}`); return null; } throw e; } };
  const ease = (name, what) => { const v = T.eases[name]; if (!v) { err(`${what}: no ease "${name}" in brand/motion.json (known: ${Object.keys(T.eases).join(', ')})`); return 'linear'; } return v; };
  const delayOf = (frame) => sec((frame - sectionStart) / fps);
  const sound = (name, frame, what, volume = 1) => {
    if (!name || name === 'none' || frame === null) return;
    cues.push({ frame, sound: name, volume, what });
  };

  let out = ''; let last = 0; let m; TAG.lastIndex = 0;
  while ((m = TAG.exec(html))) {
    const [whole, tag, attrSrc, selfClose] = m;
    const attrs = parseAttrs(attrSrc ?? ''); const A = Object.fromEntries(attrs.map(([k, v]) => [k.toLowerCase(), v]));
    if (!('data-m' in A) && !('data-out' in A)) continue;
    const id = `${sceneId}-${++count}`;
    const label = `<${tag}> #${count}${A['data-m'] ? ` (${A['data-m']})` : ''}`;
    const inVerb = A['data-m'] || null; const outVerb = 'data-out' in A ? (A['data-m-out'] || 'fade') : null;
    if (inVerb && !IN_VERBS.includes(inVerb)) { err(`${label}: unknown verb "${inVerb}" (in verbs: ${IN_VERBS.join(', ')})`); continue; }
    if (outVerb && !OUT_VERBS.includes(outVerb)) { err(`${label}: unknown out verb "${outVerb}" (out verbs: ${OUT_VERBS.join(', ')})`); continue; }
    if (/(^|;)\s*animation/i.test(A.style ?? '')) { err(`${label}: remove "animation" from its style; data-m sets the animation`); continue; }

    const inFrame = inVerb ? frameOf(A['data-at'] ?? '0', label) : null;
    const outFrame = outVerb ? frameOf(A['data-out'], `${label} data-out`) : null;
    if (inFrame !== null && (inFrame < sectionStart || inFrame >= sceneEnd)) err(`${label}: starts at frame ${inFrame}, outside its scene (${sectionStart}–${sceneEnd - 1})`);
    if (outFrame !== null && (outFrame <= (inFrame ?? sectionStart) || outFrame > sceneEnd)) err(`${label}: data-out (frame ${outFrame}) must be after its start and inside its scene (ends ${sceneEnd})`);
    const vIn = inVerb ? T.verbs[inVerb] ?? {} : {}; const vOut = outVerb ? T.verbs[`out-${outVerb}`] ?? {} : {};
    const durIn = A['data-dur'] !== undefined ? lengthOf(A['data-dur'], `${label} data-dur`) : vIn.seconds ?? 0.3;
    const durOut = A['data-dur-out'] !== undefined ? lengthOf(A['data-dur-out'], `${label} data-dur-out`) : vOut.seconds ?? 0.2;
    const easeIn = inVerb ? ease(A['data-ease'] ?? vIn.ease ?? 'snap', label) : null;
    const easeOut = outVerb ? ease(A['data-ease-out'] ?? vOut.ease ?? 'exit', label) : null;
    const vol = A['data-sound-volume'] !== undefined ? Number(A['data-sound-volume']) : 1;
    if (!(vol >= 0 && vol <= 4)) err(`${label}: data-sound-volume must be between 0 and 4`);
    const soundIn = A['data-sound'] ?? vIn.sound ?? null; const soundOut = A['data-sound-out'] ?? vOut.sound ?? null;
    const explicit = new Set([A['data-sound'], A['data-sound-out']].filter((x) => x && x !== 'none'));
    for (const s of explicit) if (!ctx.soundKit?.sounds?.[s]) err(`${label}: no sound "${s}" in brand/sound-kit.json`);
    // Default sounds play only when the kit has them; a kit may leave a verb silent on purpose.
    const playable = (s) => s && s !== 'none' && ctx.soundKit?.sounds?.[s];

    // Content for verbs that work per character or per word: plain text only.
    const needsText = inVerb === 'type' || inVerb === 'count' || outVerb === 'backspace' || A['data-split'] === 'words';
    let inner = null; let closeAt = -1;
    if (needsText) {
      if (selfClose) { err(`${label}: needs text content`); continue; }
      const close = `</${tag}>`; const end = html.indexOf('<', TAG.lastIndex);
      if (end < 0 || html.slice(end, end + close.length).toLowerCase() !== close.toLowerCase()) { err(`${label}: ${inVerb === 'type' || outVerb === 'backspace' ? 'type and backspace' : inVerb === 'count' ? 'count' : 'data-split'} need plain text inside the element (no tags)`); continue; }
      inner = decode(html.slice(TAG.lastIndex, end)); closeAt = end;
    }
    if (inVerb === 'type' && outVerb && outVerb !== 'backspace' && outVerb !== 'cut' && outVerb !== 'fade') err(`${label}: typed text can leave with backspace, fade or cut`);

    if ('data-split' in A && A['data-split'] !== 'words') err(`${label}: data-split supports only "words"`);
    if ('data-split' in A && !['fade', 'rise', 'pop', 'settle', 'wipe'].includes(inVerb)) err(`${label}: data-split works with fade, rise, pop, settle or wipe`);
    const styles = []; const anims = []; let body = null; const extra = [];
    const dir = A['data-from'] ?? (inVerb === 'settle' ? 'down' : 'left');
    if (!['left', 'right', 'up', 'down'].includes(dir)) err(`${label}: data-from must be left, right, up or down`);
    // ---------- in ----------
    if (inVerb === 'type') {
      const cps = T.typing.charsPerSecond; const chars = [...inner]; const n = chars.length;
      const bsps = T.typing.backspacePerSecond;
      const outStart = outVerb === 'backspace' ? outFrame : null;
      const t0 = (inFrame - sectionStart) / fps; const o0 = outStart !== null ? (outStart - sectionStart) / fps : null;
      const shown = (i) => t0 + i / cps; // character i appears
      const gone = (i) => o0 + (n - 1 - i) / bsps; // character i is deleted (last character first)
      const typedEnd = inFrame + Math.round((n / cps) * fps);
      const caret = 'data-caret' in A;
      // The caret is a zero-width mark after each character, shown while that character is the last one on screen.
      // Hidden characters keep their space (opacity), so one caret at the end of the line would sit in the wrong place.
      const caretAfter = (i) => {
        const list = [`lcs-char-in 1ms step-end ${sec(shown(i))} both`];
        if (i < n - 1) list.push(`lcs-char-out 1ms step-end ${sec(shown(i + 1))} forwards`);
        else list.push(`lcs-blink 1.06s step-end ${sec((typedEnd - sectionStart) / fps)} infinite`);
        if (o0 !== null) {
          if (i < n - 1) list.push(`lcs-char-in 1ms step-end ${sec(gone(i + 1))} forwards`);
          list.push(`lcs-char-out 1ms step-end ${sec(gone(i))} forwards`);
        } else if (outFrame !== null && i === n - 1) list.push(`lcs-char-out 1ms step-end ${delayOf(outFrame)} forwards`);
        return `<span class="lcs-caret-at" style="animation:${list.join(',')}"></span>`;
      };
      body = chars.map((ch, i) => {
        const list = [`lcs-char-in 1ms step-end ${sec(shown(i))} both`];
        if (o0 !== null) list.push(`lcs-char-out 1ms step-end ${sec(gone(i))} forwards`);
        return `<span style="animation:${list.join(',')}">${ch === ' ' ? ' ' : escText(ch)}</span>${caret ? caretAfter(i) : ''}`;
      }).join('');
      if (typedEnd > sceneEnd) err(`${label}: typing ends at frame ${typedEnd}, after its scene ends (${sceneEnd}); start earlier or shorten the text`);
      if (playable(soundIn)) for (let i = 0; i < n; i += T.typing.soundEvery) if (chars[i].trim()) sound(soundIn, inFrame + Math.round((i / cps) * fps), `${label} key ${i + 1}`, vol);
    } else if (inVerb === 'count') {
      const to = Number(inner.trim()); const from = Number(A['data-from-value'] ?? 0);
      if (!Number.isInteger(to) || !Number.isInteger(from)) err(`${label}: count works with whole numbers (got "${inner.trim()}")`);
      styles.push(`--lcs-n0:${from}`, `--lcs-n1:${to}`, `counter-reset:lcs-n var(--lcs-n)`);
      anims.push(`lcs-in-count ${sec(durIn)} ${easeIn} ${delayOf(inFrame)} both`);
      body = ''; extra.push(`[data-lcs-id="${id}"]::after{content:counter(lcs-n)}`);
      sound(playable(soundIn) ? soundIn : null, inFrame, label, vol);
    } else if (A['data-split'] === 'words') {
      const stagger = A['data-stagger'] !== undefined ? lengthOf(A['data-stagger'], `${label} data-stagger`) : T.stagger;
      const words = inner.split(/(\s+)/);
      let k = 0;
      body = words.map((w) => {
        if (!w.trim()) return w;
        const f = inFrame + Math.round((k * stagger) * fps); k++;
        if (playable(soundIn)) sound(soundIn, f, `${label} word ${k}`, vol);
        return `<span class="lcs-w" style="${verbVars(inVerb, vIn, dir).join(';')};animation:lcs-in-${inVerb} ${sec(durIn)} ${easeIn} ${delayOf(f)} both">${escText(w)}</span>`;
      }).join('');
      if (inFrame + Math.round(((k - 1) * stagger) * fps) >= sceneEnd) err(`${label}: the last word appears after its scene ends`);
    } else if (inVerb) {
      if (inVerb === 'push') {
        const end = outFrame ?? sceneEnd; const len = (end - inFrame) / fps;
        styles.push(`--lcs-s:${A['data-to'] !== undefined ? Number(A['data-to']) : vIn.scale ?? 1.04}`);
        anims.push(`lcs-in-push ${sec(Math.max(len, 1 / fps))} ${easeIn} ${delayOf(inFrame)} both`);
      } else if (inVerb === 'draw') {
        // The element animates an inherited number; its strokes (or the shape itself) read it. Shapes need pathLength="1".
        anims.push(`lcs-in-draw ${sec(durIn)} ${easeIn} ${delayOf(inFrame)} both`);
        if (/^(path|line|polyline|polygon|circle|rect|ellipse)$/i.test(tag)) styles.push('stroke-dasharray:1', 'stroke-dashoffset:var(--lcs-draw)');
        extra.push(`[data-lcs-id="${id}"] :is(path,line,polyline,polygon,circle,rect,ellipse){stroke-dasharray:1;stroke-dashoffset:var(--lcs-draw)}`);
      } else {
        if (inVerb === 'travel') {
          // data-from-x / data-from-y: where it starts, relative to its place (em, cqw, cqh, cqmin or %).
          for (const ax of ['x', 'y']) { const v = A[`data-from-${ax}`] ?? '0em'; if (!/^-?\d+(\.\d+)?(em|cqw|cqh|cqmin|%)$/.test(v)) err(`${label}: data-from-${ax} must be a length like "-6em" or "12cqw"`); styles.push(`--lcs-${ax}:${v}`); }
        } else styles.push(...verbVars(inVerb, vIn, dir));
        if (inVerb === 'press' && A['data-ring']) styles.push(`--lcs-ring-size:${/^\d+(\.\d+)?em$/.test(A['data-ring']) ? A['data-ring'] : '.9em'}`);
        anims.push(`lcs-in-${inVerb} ${sec(durIn)} ${easeIn} ${delayOf(inFrame)} ${EVENT_VERBS.includes(inVerb) ? 'none' : 'both'}`);
      }
      if (playable(soundIn)) sound(soundIn, inFrame, label, vol);
    }
    // ---------- out ----------
    if (outVerb === 'backspace') {
      if (inVerb !== 'type') {
        const chars = [...inner]; const bsps = T.typing.backspacePerSecond;
        body = chars.map((ch, i) => `<span style="animation:lcs-char-out 1ms step-end ${sec((outFrame - sectionStart) / fps + (chars.length - 1 - i) / bsps)} forwards">${ch === ' ' ? ' ' : escText(ch)}</span>`).join('');
      }
      const n = [...inner].length; const bsps = T.typing.backspacePerSecond;
      if (outFrame + Math.round((n / bsps) * fps) > sceneEnd) err(`${label}: backspace ends after its scene ends`);
      if (playable(soundOut)) for (let i = 0; i < n; i += T.typing.soundEvery) if ([...inner].reverse()[i].trim()) sound(soundOut, outFrame + Math.round((i / bsps) * fps), `${label} delete ${i + 1}`, vol);
    } else if (outVerb) {
      if (outVerb === 'erase') styles.push('background:linear-gradient(var(--lcs-erase,var(--brand-accent,currentColor)),var(--lcs-erase,var(--brand-accent,currentColor))) no-repeat 100% 0/0% 100%');
      if (outVerb === 'sink') styles.push(`--lcs-d:${vOut.distance ?? 0.25}em`);
      if (inVerb === 'type' && body) {
        // Typed text leaves as a whole: wrap the characters so one animation can hide them.
        body = `<span style="animation:lcs-out-${outVerb} ${sec(outVerb === 'cut' ? 0.001 : durOut)} ${outVerb === 'cut' ? 'step-end' : easeOut} ${delayOf(outFrame)} forwards">${body}</span>`;
      } else anims.push(`lcs-out-${outVerb} ${sec(outVerb === 'cut' ? 0.001 : durOut)} ${outVerb === 'cut' ? 'step-end' : easeOut} ${delayOf(outFrame)} forwards`);
      if (playable(soundOut)) sound(soundOut, outFrame, `${label} out`, vol);
    }

    // ---------- write the element back ----------
    const kept = attrs.filter(([k]) => k.toLowerCase() !== 'style');
    const style = [A.style?.trim().replace(/;$/, ''), ...styles, anims.length ? `animation:${anims.join(',')}` : null].filter(Boolean).join(';');
    const open = `<${tag}${kept.map(([k, v]) => (v === '' && !attrSrc.includes(`${k}=`) ? ` ${k}` : ` ${k}="${escAttr(v)}"`)).join('')} data-lcs-id="${id}"${style ? ` style="${escAttr(style)}"` : ''}${selfClose ? ' /' : ''}>`;
    out += html.slice(last, m.index) + open;
    if (body !== null) { out += body; last = closeAt; TAG.lastIndex = closeAt; } else last = TAG.lastIndex;
    css += extra.join('\n') + (extra.length ? '\n' : '');
  }
  out += html.slice(last);
  if (errors.length) throw Object.assign(new Error(errors.map((e) => e.message).join('\n')), { errors });
  // Sounds sorted in time; outside-scene events were reported above.
  cues.sort((a, b) => a.frame - b.frame);
  return { html: out, css, cues, count, sceneStart };
}

/** Per-element custom properties for a verb (distances in em, so they scale with the type). */
function verbVars(verb, v, dir) {
  const d = v.distance ?? 0.35;
  if (verb === 'rise') return [`--lcs-d:${d}em`];
  if (verb === 'pop') return [`--lcs-s:${v.scale ?? 0.6}`];
  if (verb === 'settle') {
    const x = dir === 'left' ? -d : dir === 'right' ? d : 0; const y = dir === 'up' ? -d : dir === 'down' ? d : 0;
    return [`--lcs-x:${x}em`, `--lcs-y:${y}em`];
  }
  if (verb === 'wipe') {
    const clip = { left: 'inset(0 100% 0 0)', right: 'inset(0 0 0 100%)', up: 'inset(0 0 100% 0)', down: 'inset(100% 0 0 0)' }[dir];
    return [`--lcs-clip:${clip}`];
  }
  return [];
}

/**
 * Turn sound cues into audio elements, cycling through each sound's files so repeated ticks are not identical.
 * Returns HTML. Cues never play past the film end.
 */
export function cueAudio(cues, { soundKit, fps, totalFrames, idPrefix, esc }) {
  const turn = {}; const parts = [];
  cues.forEach((c, i) => {
    const s = soundKit.sounds[c.sound]; if (!s) return;
    const n = turn[c.sound] = (turn[c.sound] ?? -1) + 1;
    const file = s.files[n % s.files.length];
    const len = Math.min(s.seconds, (totalFrames - c.frame) / fps);
    if (len <= 0) return;
    parts.push(`<audio id="${idPrefix}-${i}" src="${esc(file)}" data-start="${+(c.frame / fps).toFixed(6)}" data-duration="${+len.toFixed(6)}" data-media-start="0" data-volume="${+(s.volume * c.volume).toFixed(4)}" data-fade-in="0" data-fade-out="0" data-track-index="8" data-cue="${esc(c.sound)}" preload="auto" crossorigin="anonymous"></audio>`);
  });
  return parts.join('\n');
}

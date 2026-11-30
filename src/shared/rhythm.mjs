// Rhythm: one way to say "when" across scenes, sounds, marks and regions.
// Shared by the compiler, the operations engine and the Editor.
//
// A time expression is a base time followed by optional offsets:
//   base   = beat:N | 16th:N | bar:N | mark:ID | N | Ns | Nf
//   offset = (+|-) N (s | f | beat | 16th)
// Examples: "beat:12", "bar:4+0.5beat", "16th:49", "mark:drop-2f", "1.2s", "0.4".
//
// beat:0 is the first beat, at tempo.offsetSeconds in film time. Beats, 16ths and bars count from 0.
// Beat, bar and mark times are film times. A plain number is seconds: in a scene file it counts from
// the scene start, in rhythm.json it counts from the film start.
// Every time resolves to a whole frame, so a sound and the picture change land on the same frame.

const NUM = '-?\\d+(?:\\.\\d+)?';
const BASE = new RegExp(`^\\s*(?:(beat|16th|bar):(${NUM})|mark:([A-Za-z0-9][\\w-]*)|(${NUM})\\s*(s|f)?)`);
const OFFSET = /^\s*([+-])\s*(\d+(?:\.\d+)?)\s*(beat|16th|s|f)/;
const DURATION = /^\s*(\d+(?:\.\d+)?)\s*(beat|16th|s|f)?\s*$/;

export class TimeError extends Error {}

/** Parse a time expression. Throws TimeError with a readable message. */
export function parseTime(expr) {
  if (typeof expr === 'number') expr = String(expr);
  if (typeof expr !== 'string' || !expr.trim()) throw new TimeError('empty time');
  const m = BASE.exec(expr);
  if (!m) throw new TimeError(`"${expr}" is not a time (examples: "beat:12", "bar:4+0.5beat", "mark:drop", "1.2s")`);
  if (m[3]) {
    // Mark ids may contain "-", so "mark:logo-0.5beat" is ambiguous: try the longest id whose remainder reads as offsets.
    // Every reading is kept (longest id first); resolveTime picks the first id that names a real mark.
    const head = expr.slice(0, m.index + m[0].length - m[3].length); const candidates = [];
    for (let cut = m[3].length; cut > 0; cut = m[3].lastIndexOf('-', cut - 1)) {
      const offsets = readOffsets(expr.slice(head.length + cut));
      if (offsets) candidates.push({ id: m[3].slice(0, cut), offsets });
    }
    if (candidates.length) return { base: { kind: 'mark', id: candidates[0].id, candidates }, offsets: candidates[0].offsets };
    throw new TimeError(`"${expr}": cannot read the offsets after the mark (offsets look like "+0.5beat", "-2f", "+0.1s", "+1 16th")`);
  }
  const base = m[1] ? { kind: m[1], n: Number(m[2]) } : { kind: m[5] === 'f' ? 'frames' : 'seconds', n: Number(m[4]) };
  const offsets = readOffsets(expr.slice(m[0].length));
  if (!offsets) throw new TimeError(`"${expr}": cannot read "${expr.slice(m[0].length).trim()}" (offsets look like "+0.5beat", "-2f", "+0.1s", "+1 16th")`);
  return { base, offsets };
}

/** Read "+0.5beat-2f…" into offsets, or null when the text is not only offsets. */
function readOffsets(rest) {
  const offsets = [];
  while (rest.trim()) {
    const o = OFFSET.exec(rest);
    if (!o) return null;
    offsets.push({ n: (o[1] === '-' ? -1 : 1) * Number(o[2]), unit: o[3] });
    rest = rest.slice(o[0].length);
  }
  return offsets;
}

export const isTimeExpr = (s) => { try { parseTime(s); return true; } catch { return false; } };

/** Seconds per unit. Beat units need a tempo. */
function unitSeconds(unit, tempo, fps, expr) {
  if (unit === 's') return 1;
  if (unit === 'f') return 1 / fps;
  if (!tempo) throw new TimeError(`"${expr}" uses beats, but the project has no tempo (set it in edit/rhythm.json)`);
  const beat = 60 / tempo.bpm;
  return unit === 'beat' ? beat : unit === '16th' ? beat / 4 : beat * tempo.beatsPerBar; // bar
}

/**
 * Resolve a time expression to an absolute film frame.
 * ctx: { fps, rhythm, sceneStart (frame the plain seconds count from, default 0), allowMarks (default true) }.
 */
export function resolveTime(expr, ctx) {
  const { fps, rhythm, sceneStart = 0, allowMarks = true } = ctx;
  let p = parseTime(expr); const tempo = rhythm?.tempo;
  if (p.base.kind === 'mark') { const c = p.base.candidates.find((x) => rhythm?.marks?.some((mk) => mk.id === x.id)); if (c) p = { base: { kind: 'mark', id: c.id }, offsets: c.offsets }; }
  let sec;
  if (p.base.kind === 'seconds') sec = sceneStart / fps + p.base.n;
  else if (p.base.kind === 'frames') sec = (sceneStart + p.base.n) / fps;
  else if (p.base.kind === 'mark') {
    if (!allowMarks) throw new TimeError(`"${expr}": a mark cannot point at another mark`);
    const mark = rhythm?.marks?.find((x) => x.id === p.base.id);
    if (!mark) throw new TimeError(`"${expr}": no mark "${p.base.id}" in edit/rhythm.json`);
    sec = resolveTime(mark.at, { fps, rhythm, allowMarks: false }) / fps;
  } else sec = (tempo?.offsetSeconds ?? 0) + p.base.n * unitSeconds(p.base.kind, tempo, fps, expr);
  for (const o of p.offsets) sec += o.n * unitSeconds(o.unit, tempo, fps, expr);
  return Math.round(sec * fps);
}

/** Resolve a length like "0.08", "3f", "0.5beat" or "1 16th" to seconds (not rounded). */
export function resolveDuration(expr, { fps, rhythm }) {
  const m = DURATION.exec(String(expr));
  if (!m) throw new TimeError(`"${expr}" is not a length (examples: "0.08", "3f", "0.5beat", "1 16th")`);
  return Number(m[1]) * unitSeconds(m[2] ?? 's', rhythm?.tempo, fps, expr);
}

/** Beat grid for the Editor: every beat inside [0, totalFrames), with bar starts flagged. */
export function beatGrid(rhythm, fps, totalFrames) {
  const t = rhythm?.tempo; if (!t) return [];
  const beat = 60 / t.bpm; const out = [];
  const first = Math.ceil(-t.offsetSeconds / beat - 1e-9);
  for (let k = first; ; k++) {
    const f = Math.round((t.offsetSeconds + k * beat) * fps);
    if (f >= totalFrames) break;
    if (f >= 0) out.push({ frame: f, beat: k, bar: ((k % t.beatsPerBar) + t.beatsPerBar) % t.beatsPerBar === 0 });
    if (out.length > 5000) break;
  }
  return out;
}

/** Marks with their frames. A mark that does not resolve keeps its error, so the Editor can show it. */
export function resolvedMarks(rhythm, fps) {
  return (rhythm?.marks ?? []).map((m) => { try { return { ...m, frame: resolveTime(m.at, { fps, rhythm, allowMarks: false }) }; } catch (e) { return { ...m, frame: null, error: e.message }; } });
}

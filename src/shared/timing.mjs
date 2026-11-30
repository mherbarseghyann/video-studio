// One place for timeline arithmetic, shared by the desktop process, the compiler and the UI.
// Scene order and length live only in scenes.json; everything scene-scoped is stored relative to its scene.

/** Absolute frame windows of scenes, in order. */
export function sceneWindows(scenes) {
  let t = 0;
  return scenes.map((s) => { const w = { scene: s, start: t, end: t + s.durationFrames }; t = w.end; return w; });
}

export const windowOf = (wins, sceneId) => wins.find((w) => w.scene.id === sceneId);

/**
 * Absolute window of a caption cue. Anchored cues (with sceneId) are relative to their scene and never play past it.
 * Returns null when an anchored cue falls completely outside its (shortened) scene.
 */
export function cueWindow(cue, wins) {
  if (!cue.sceneId) return { start: cue.startFrame, end: cue.endFrame };
  const w = windowOf(wins, cue.sceneId);
  if (!w) return null;
  const start = w.start + cue.startFrame; const end = Math.min(w.end, w.start + cue.endFrame);
  return end > start ? { start, end, clipped: w.start + cue.endFrame > w.end } : null;
}

/** Absolute window of a timeline clip. Scene clips are relative to their scene and never play past it. */
export function clipWindow(clip, wins, total) {
  if (!clip.sceneId) return { start: Math.max(0, clip.startFrame), end: Math.min(total ?? Infinity, clip.startFrame + clip.durationFrames) };
  const w = windowOf(wins, clip.sceneId);
  if (!w) return null;
  const start = w.start + clip.startFrame; const end = Math.min(w.end, start + clip.durationFrames);
  return end > start ? { start, end } : null;
}

/** The scene whose window fully contains [start, end), if any. */
export const sceneContaining = (wins, start, end) => wins.find((w) => start >= w.start && end <= w.end) ?? null;

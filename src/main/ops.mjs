// Operations engine: every edit (the app's own, or an approved Claude Code proposal) is a list of
// id-addressed operations applied to the shared JSON files with a revision check and one atomic write per file.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { join } from 'node:path';
import { CONTRACT, Op, AppOp, OPTIONAL_DEFAULTS } from '../shared/schema.mjs';
import { atomicWrite } from './store.mjs';
import { sceneWindows, windowOf } from '../shared/timing.mjs';
import { resolveTime, TimeError } from '../shared/rhythm.mjs';

export const SCENES = 'storyboard/scenes.json';
export const TIMELINE = 'edit/timeline.json';
export const CAPTIONS = 'edit/captions.json';
export const COMMENTS = 'storyboard/comments.json';
export const IDEAS = 'brainstorm/ideas.json';
export const BOARD = 'storyboard/board.json';
export const FINAL = 'review/final.json';
export const RHYTHM = 'edit/rhythm.json';
export const PROJECT = 'project.json';

export class OpError extends Error {}
const fail = (m) => { throw new OpError(m); };

/** Files each operation can change. Captions follow scenes when scene timing moves. */
const FILES = {
  setSceneField: [SCENES], setSceneDuration: [SCENES, CAPTIONS], moveScene: [SCENES, CAPTIONS],
  // Caption and clip edits also read scenes.json (anchors, locks, time order); it is only written if it changes.
  setCaption: [SCENES, CAPTIONS], setClipProps: [SCENES, TIMELINE],
  addCaption: [SCENES, CAPTIONS], removeCaption: [SCENES, CAPTIONS], splitCaption: [SCENES, CAPTIONS], anchorCaption: [SCENES, CAPTIONS],
  setClipTiming: [SCENES, TIMELINE], splitClip: [SCENES, TIMELINE], removeClip: [SCENES, TIMELINE],
  setSceneStatus: [SCENES], setSceneReferences: [SCENES], addComment: [COMMENTS], setCommentStatus: [COMMENTS],
  addScene: [SCENES, CAPTIONS], duplicateScene: [SCENES, TIMELINE, CAPTIONS], parkScene: [SCENES, TIMELINE, CAPTIONS, IDEAS, BOARD],
  setTransitionIn: [SCENES], removeScene: [SCENES, TIMELINE, CAPTIONS, BOARD], addClip: [SCENES, TIMELINE], addTrack: [TIMELINE], setStoryApproval: [SCENES],
  addIdea: [IDEAS], setIdeaStatus: [IDEAS], promoteIdea: [SCENES, TIMELINE, CAPTIONS, IDEAS],
  placeNodes: [BOARD], addNote: [BOARD], setNoteText: [BOARD], removeNodes: [BOARD], setViewport: [BOARD],
  setPictureLock: [FINAL], setMaster: [FINAL],
  // Rhythm reads the picture lock (a locked picture keeps its beat grid) and the frame rate (to order region times).
  setTempo: [RHYTHM, FINAL, SCENES], setMark: [RHYTHM, FINAL, SCENES, PROJECT], removeMark: [RHYTHM, FINAL, SCENES], setRegion: [RHYTHM, FINAL, PROJECT], removeRegion: [RHYTHM, FINAL],
};
export const filesFor = (ops) => [...new Set(ops.flatMap((o) => FILES[o.op] ?? fail(`unknown operation ${o.op}`)))];

/** Keep cues in time order (absolute), so the file reads top to bottom like the video. */
function sortCues(d) {
  const wins = sceneWindows(d[SCENES]?.scenes ?? []);
  const at = (c) => (c.sceneId ? (windowOf(wins, c.sceneId)?.start ?? 0) + c.startFrame : c.startFrame);
  d[CAPTIONS].cues.sort((a, b) => at(a) - at(b));
}
const scene = (d, id) => d[SCENES].scenes.find((s) => s.id === id) ?? fail(`No scene "${id}".`);
const locked = (s) => s.status === 'approved';
/** Story approved: text and length are fixed; the picture (clips, sounds, transition) can still change until the shot is approved. */
const storyLocked = (s) => Boolean(s.storyApproval);
const idea = (d, id) => d[IDEAS].ideas.find((x) => x.id === id) ?? fail(`No idea "${id}".`);
/** Insert scenes at an index (default: end); captions in later scenes move with them. */
function insertScenes(d, list, atIndex) {
  const scenes = d[SCENES].scenes; const oldWins = sceneWindows(scenes);
  scenes.splice(Math.min(atIndex ?? scenes.length, scenes.length), 0, ...list);
  moveCuesWithScenes(d, oldWins, sceneWindows(scenes));
}
const newScene = (x) => ({ id: x.id, title: x.title, role: x.role ?? 'scene', objective: x.objective ?? '', direction: x.direction ?? '', spokenCopy: x.spokenCopy ?? '', onScreenCopy: x.onScreenCopy ?? '',
  durationFrames: x.durationFrames ?? 90, durationLocked: false, composition: x.composition ?? { kind: 'title', template: 'title-rise' }, status: 'draft', ...(x.origin ? { origin: x.origin } : {}) });

/** Shift caption cues that lie fully inside a scene window, using old -> new scene starts. */
function moveCuesWithScenes(d, oldWins, newWins) {
  const newStart = Object.fromEntries(newWins.map((w) => [w.scene.id, w.start]));
  let stayed = 0;
  for (const c of d[CAPTIONS].cues) {
    if (c.sceneId) continue; // anchored: stored relative to its scene, so it already moves with it
    const home = oldWins.find((w) => c.startFrame >= w.start && c.endFrame <= w.end);
    if (!home) { stayed++; continue; }
    const delta = newStart[home.scene.id] - home.start;
    c.startFrame += delta; c.endFrame += delta;
  }
  return stayed;
}

/**
 * Apply one operation to cloned docs (mutates them). `force` skips the approval lock:
 * used for approved proposals and redo, never for direct app edits.
 */
/** Captions and clips that belong to an approved scene are locked for direct edits, like the scene's text. */
function guardItem(d, op, force) {
  if (force) return;
  let sceneId;
  if (['setCaption', 'removeCaption', 'splitCaption', 'anchorCaption'].includes(op.op)) sceneId = d[CAPTIONS].cues.find((c) => c.id === op.cueId)?.sceneId;
  else if (op.op === 'addCaption') sceneId = op.cue.sceneId;
  else if (op.op === 'addClip') sceneId = op.clip.sceneId;
  else if (['setClipTiming', 'splitClip', 'removeClip', 'setClipProps'].includes(op.op)) sceneId = d[TIMELINE].clips.find((c) => c.id === op.clipId)?.sceneId;
  if (op.op === 'anchorCaption' && op.sceneId) sceneId = sceneId ?? op.sceneId;
  if (!sceneId) return;
  const s = d[SCENES]?.scenes.find((x) => x.id === sceneId);
  if (s && locked(s)) fail(`${s.title} is approved. Request changes before you edit its ${op.op.toLowerCase().includes('clip') ? 'clips' : 'captions'}.`);
}

/** Rhythm edits change when beat-timed animations and sounds happen, so they respect the picture lock. */
function guardRhythm(d, force) {
  if (!force && d[FINAL]?.pictureLock) fail('The picture is locked. Unlock it before you change the beat grid, marks or music regions.');
}
/** A note when approved shots exist: their beat-timed motion may move. */
function rhythmNote(d) {
  const n = d[SCENES]?.scenes.filter((s) => s.status === 'approved').length ?? 0;
  return n ? [`${n} approved shot${n > 1 ? 's' : ''} may use the beat grid; check ${n > 1 ? 'them' : 'it'} in the Editor.`] : [];
}
const checkTime = (fn) => { try { return fn(); } catch (e) { if (e instanceof TimeError) fail(e.message); throw e; } };

export function applyOp(d, op, { force = false } = {}) {
  const notes = [];
  guardItem(d, op, force);
  switch (op.op) {
    case 'setSceneField': {
      const s = scene(d, op.sceneId);
      if (locked(s) && !force) fail(`${s.title} is approved. Request changes before you edit it.`);
      if (storyLocked(s) && !force) fail(`The story of ${s.title} is approved. Reopen the story before you edit its text.`);
      s[op.field] = op.value; break;
    }
    case 'setSceneStatus': {
      const s = scene(d, op.sceneId);
      s.status = op.status;
      if (op.approval) s.approval = op.approval; else delete s.approval;
      break;
    }
    case 'setSceneReferences': { scene(d, op.sceneId).references = op.references; break; }
    case 'setSceneDuration': {
      const s = scene(d, op.sceneId);
      if (!force && locked(s)) fail(`${s.title} is approved. Request changes before you change its length.`);
      if (!force && s.durationLocked) fail(`${s.title} has a locked duration.`);
      if (!force && storyLocked(s)) fail(`The story of ${s.title} is approved. Reopen the story before you change its length.`);
      const oldWins = sceneWindows(d[SCENES].scenes);
      s.durationFrames = op.frames;
      // Captions inside later scenes move with them; captions inside this scene keep their times.
      const mine = oldWins.find((w) => w.scene.id === s.id);
      const inMine = new Set(d[CAPTIONS].cues.filter((c) => !c.sceneId && c.startFrame >= mine.start && c.endFrame <= mine.end).map((c) => c.id));
      const others = { ...d, [CAPTIONS]: { ...d[CAPTIONS], cues: d[CAPTIONS].cues.filter((c) => !inMine.has(c.id)) } };
      moveCuesWithScenes(others, oldWins.filter((w) => w.scene.id !== s.id), sceneWindows(d[SCENES].scenes));
      const cut = d[CAPTIONS].cues.filter((c) => (inMine.has(c.id) && c.endFrame > mine.start + op.frames) || (c.sceneId === s.id && c.endFrame > op.frames)).length;
      if (cut) notes.push(`${cut} caption${cut > 1 ? 's now run' : ' now runs'} past the end of ${s.title}.`);
      break;
    }
    case 'moveScene': {
      const list = d[SCENES].scenes;
      const from = list.findIndex((s) => s.id === op.sceneId);
      if (from < 0) fail(`No scene "${op.sceneId}".`);
      const to = Math.min(op.toIndex, list.length - 1);
      if (from === to) break;
      const oldWins = sceneWindows(list);
      const [s] = list.splice(from, 1); list.splice(to, 0, s);
      const stayed = moveCuesWithScenes(d, oldWins, sceneWindows(list));
      if (stayed) notes.push(`${stayed} caption${stayed > 1 ? 's cross a scene boundary and kept their' : ' crosses a scene boundary and kept its'} times.`);
      break;
    }
    case 'setCaption': {
      const c = d[CAPTIONS].cues.find((x) => x.id === op.cueId) ?? fail(`No caption "${op.cueId}".`);
      for (const k of ['text', 'startFrame', 'endFrame']) if (op[k] !== undefined) c[k] = op[k];
      if (c.endFrame <= c.startFrame) fail('A caption must end after it starts.');
      break;
    }
    case 'addCaption': {
      const cues = d[CAPTIONS].cues;
      if (cues.some((c) => c.id === op.cue.id)) fail(`Caption id "${op.cue.id}" already exists.`);
      if (op.cue.sceneId) scene(d, op.cue.sceneId);
      const cue = { styleId: d[CAPTIONS].styles[0]?.id ?? 'cap-default', ...op.cue };
      if (cue.endFrame <= cue.startFrame) fail('A caption must end after it starts.');
      cues.push(cue); sortCues(d); break;
    }
    case 'removeCaption': {
      const i = d[CAPTIONS].cues.findIndex((c) => c.id === op.cueId); if (i < 0) fail(`No caption "${op.cueId}".`);
      d[CAPTIONS].cues.splice(i, 1); break;
    }
    case 'splitCaption': {
      const c = d[CAPTIONS].cues.find((x) => x.id === op.cueId) ?? fail(`No caption "${op.cueId}".`);
      if (d[CAPTIONS].cues.some((x) => x.id === op.newCueId)) fail(`Caption id "${op.newCueId}" already exists.`);
      const at = c.startFrame + op.atFrame;
      if (at >= c.endFrame) fail('Split point must be inside the caption.');
      d[CAPTIONS].cues.push({ ...c, id: op.newCueId, startFrame: at, text: op.text ?? c.text });
      c.endFrame = at; sortCues(d); break;
    }
    case 'anchorCaption': {
      const c = d[CAPTIONS].cues.find((x) => x.id === op.cueId) ?? fail(`No caption "${op.cueId}".`);
      const wins = sceneWindows(d[SCENES].scenes);
      const abs = c.sceneId ? { start: windowOf(wins, c.sceneId).start + c.startFrame, end: windowOf(wins, c.sceneId).start + c.endFrame } : { start: c.startFrame, end: c.endFrame };
      if (op.sceneId === null) { c.startFrame = abs.start; c.endFrame = abs.end; delete c.sceneId; break; }
      const w = windowOf(wins, op.sceneId) ?? fail(`No scene "${op.sceneId}".`);
      if (abs.start < w.start || abs.end > w.end) fail('This caption crosses a scene boundary; it can only keep a fixed time.');
      c.sceneId = op.sceneId; c.startFrame = abs.start - w.start; c.endFrame = abs.end - w.start; break;
    }
    case 'setClipTiming': {
      const c = d[TIMELINE].clips.find((x) => x.id === op.clipId) ?? fail(`No clip "${op.clipId}".`);
      for (const k of ['startFrame', 'durationFrames', 'inFrame']) if (op[k] !== undefined) c[k] = op[k];
      if (!c.sceneId && c.startFrame < 0) fail('A clip cannot start before the video starts.');
      if (c.source.kind !== 'media' && op.inFrame !== undefined) fail('Only media clips have an in point.');
      break;
    }
    case 'splitClip': {
      const list = d[TIMELINE].clips; const i = list.findIndex((x) => x.id === op.clipId); if (i < 0) fail(`No clip "${op.clipId}".`);
      if (list.some((x) => x.id === op.newClipId)) fail(`Clip id "${op.newClipId}" already exists.`);
      const c = list[i];
      if (op.atFrame >= c.durationFrames) fail('Split point must be inside the clip.');
      const right = structuredClone(c);
      right.id = op.newClipId; right.startFrame = c.startFrame + op.atFrame; right.durationFrames = c.durationFrames - op.atFrame;
      if (c.source.kind === 'media') right.inFrame = (c.inFrame ?? 0) + op.atFrame;
      if (c.props?.fadeInFrames) { right.props = { ...right.props }; delete right.props.fadeInFrames; }
      if (c.props?.fadeOutFrames) { c.props = { ...c.props }; delete c.props.fadeOutFrames; }
      c.durationFrames = op.atFrame; list.splice(i + 1, 0, right); break;
    }
    case 'removeClip': {
      const i = d[TIMELINE].clips.findIndex((x) => x.id === op.clipId); if (i < 0) fail(`No clip "${op.clipId}".`);
      d[TIMELINE].clips.splice(i, 1); break;
    }
    case 'setClipProps': {
      const c = d[TIMELINE].clips.find((x) => x.id === op.clipId) ?? fail(`No clip "${op.clipId}".`);
      c.props = { ...(c.props ?? {}), ...op.props }; break;
    }
    case 'addComment': { d[COMMENTS].comments.push(op.comment); break; }
    case 'setCommentStatus': {
      for (const c of d[COMMENTS].comments) if (op.ids.includes(c.id)) { c.status = op.status; if (op.status === 'resolved') c.resolvedAt = op.at; else delete c.resolvedAt; }
      break;
    }
    case 'addScene': {
      if (d[SCENES].scenes.some((x) => x.id === op.scene.id)) fail(`Scene id "${op.scene.id}" already exists.`);
      insertScenes(d, [newScene(op.scene)], op.atIndex); break;
    }
    case 'duplicateScene': {
      const s = scene(d, op.sceneId);
      if (d[SCENES].scenes.some((x) => x.id === op.newSceneId)) fail(`Scene id "${op.newSceneId}" already exists.`);
      const copy = structuredClone(s);
      Object.assign(copy, { id: op.newSceneId, title: `${s.title} copy`, status: 'draft', origin: { kind: 'duplicate', id: s.id, title: s.title } });
      delete copy.approval; delete copy.storyApproval;
      insertScenes(d, [copy], d[SCENES].scenes.indexOf(s) + 1);
      // Its clips and anchored captions come along, with ids derived from the new scene id (stable on redo).
      for (const c of d[TIMELINE].clips.filter((x) => x.sceneId === s.id)) d[TIMELINE].clips.push({ ...structuredClone(c), id: `${c.id}--${op.newSceneId}`, sceneId: op.newSceneId });
      for (const c of d[CAPTIONS].cues.filter((x) => x.sceneId === s.id)) d[CAPTIONS].cues.push({ ...structuredClone(c), id: `${c.id}--${op.newSceneId}`, sceneId: op.newSceneId });
      sortCues(d); break;
    }
    case 'parkScene': {
      const s = scene(d, op.sceneId);
      if (!force && locked(s)) fail(`${s.title} is approved. Request changes before you park it.`);
      if (d[SCENES].scenes.length === 1) fail('A project keeps at least one scene.');
      if (d[IDEAS].ideas.some((x) => x.id === op.ideaId)) fail(`Idea id "${op.ideaId}" already exists.`);
      const oldWins = sceneWindows(d[SCENES].scenes);
      const mine = oldWins.find((w) => w.scene.id === s.id);
      const clips = d[TIMELINE].clips.filter((c) => c.sceneId === s.id);
      const cues = d[CAPTIONS].cues.filter((c) => c.sceneId === s.id);
      d[TIMELINE].clips = d[TIMELINE].clips.filter((c) => c.sceneId !== s.id);
      // Unanchored captions fully inside the scene leave with it; others keep their times.
      const inside = d[CAPTIONS].cues.filter((c) => !c.sceneId && c.startFrame >= mine.start && c.endFrame <= mine.end);
      d[CAPTIONS].cues = d[CAPTIONS].cues.filter((c) => c.sceneId !== s.id && !inside.includes(c));
      d[SCENES].scenes.splice(d[SCENES].scenes.indexOf(s), 1);
      moveCuesWithScenes(d, oldWins.filter((w) => w.scene.id !== s.id), sceneWindows(d[SCENES].scenes));
      const parked = structuredClone(s); delete parked.approval; delete parked.storyApproval; parked.status = 'draft';
      d[IDEAS].ideas.push({ id: op.ideaId, kind: 'other', title: s.title, pitch: s.objective.slice(0, 600), status: 'open', promotedTo: [],
        parkedScene: { scene: parked, clips, cues: [...cues, ...inside.map((c) => ({ ...c, startFrame: c.startFrame - mine.start, endFrame: c.endFrame - mine.start, sceneId: s.id }))] }, createdBy: 'app:park' });
      d[BOARD].nodes = d[BOARD].nodes.filter((n) => !(n.kind === 'scene' && n.sceneId === s.id));
      notes.push(`${s.title} is now an idea in Brainstorm.`);
      break;
    }
    case 'removeScene': {
      const s = scene(d, op.sceneId);
      if (!force && (locked(s) || storyLocked(s))) fail(`${s.title} is approved. It cannot be removed.`);
      if (d[TIMELINE].clips.some((c) => c.sceneId === s.id) || d[CAPTIONS].cues.some((c) => c.sceneId === s.id)) fail(`${s.title} has clips or captions. Park it in Brainstorm instead.`);
      if (d[SCENES].scenes.length === 1) fail('A project keeps at least one scene.');
      const oldWins = sceneWindows(d[SCENES].scenes);
      d[SCENES].scenes.splice(d[SCENES].scenes.indexOf(s), 1);
      moveCuesWithScenes(d, oldWins.filter((w) => w.scene.id !== s.id), sceneWindows(d[SCENES].scenes));
      d[BOARD].nodes = d[BOARD].nodes.filter((n) => !(n.kind === 'scene' && n.sceneId === s.id));
      break;
    }
    case 'setTransitionIn': {
      const s = scene(d, op.sceneId);
      if (!force && locked(s)) fail(`${s.title} is approved. Request changes before you change its transition.`);
      if (op.transition && op.transition.kind !== 'cut') s.transitionIn = op.transition; else delete s.transitionIn;
      break;
    }
    case 'addClip': {
      if (d[TIMELINE].clips.some((c) => c.id === op.clip.id)) fail(`Clip id "${op.clip.id}" already exists.`);
      if (!d[TIMELINE].tracks.some((t) => t.id === op.clip.trackId)) fail(`No track "${op.clip.trackId}".`);
      if (op.clip.sceneId) scene(d, op.clip.sceneId);
      d[TIMELINE].clips.push(structuredClone(op.clip)); break;
    }
    case 'addTrack': {
      if (d[TIMELINE].tracks.some((t) => t.id === op.track.id)) break; // already there: nothing to do
      d[TIMELINE].tracks.push(structuredClone(op.track)); break;
    }
    case 'setStoryApproval': {
      const s = scene(d, op.sceneId);
      if (op.approval) s.storyApproval = op.approval; else delete s.storyApproval;
      break;
    }
    case 'addIdea': {
      if (d[IDEAS].ideas.some((x) => x.id === op.idea.id)) fail(`Idea id "${op.idea.id}" already exists.`);
      d[IDEAS].ideas.push({ ...structuredClone(op.idea), status: 'open', promotedTo: [], createdBy: 'user' }); break;
    }
    case 'setIdeaStatus': {
      const x = idea(d, op.ideaId);
      if (x.status === 'promoted') fail(`"${x.title}" is already in the storyboard.`);
      x.status = op.status; x.decision = { at: op.at, ...(op.note ? { note: op.note } : {}) }; break;
    }
    case 'promoteIdea': {
      const x = idea(d, op.ideaId);
      if (x.status === 'promoted') fail(`"${x.title}" is already in the storyboard.`);
      for (const sid of op.newSceneIds) if (d[SCENES].scenes.some((s) => s.id === sid)) fail(`Scene id "${sid}" already exists.`);
      const origin = { kind: 'idea', id: x.id, title: x.title };
      let list;
      if (x.parkedScene) {
        const ps = { ...x.parkedScene.scene, id: op.newSceneIds[0], origin };
        list = [ps];
        for (const c of x.parkedScene.clips) d[TIMELINE].clips.push({ ...c, sceneId: ps.id });
        for (const c of x.parkedScene.cues) d[CAPTIONS].cues.push({ ...c, sceneId: ps.id });
      } else {
        const outline = x.outline?.length ? x.outline : [{ title: x.title, role: 'scene', objective: x.pitch, onScreenCopy: x.title, durationFrames: 90 }];
        if (outline.length > op.newSceneIds.length) fail('Not enough new scene ids for this outline.');
        list = outline.map((o, i) => newScene({ ...o, id: op.newSceneIds[i], origin }));
      }
      insertScenes(d, list, op.atIndex);
      x.status = 'promoted'; x.promotedTo = list.map((s) => s.id); x.decision = { at: op.at };
      sortCues(d);
      notes.push(`${list.length} scene${list.length > 1 ? 's' : ''} added to the storyboard.`);
      break;
    }
    case 'placeNodes': {
      for (const n of op.nodes) {
        const cur = d[BOARD].nodes.find((x) => x.id === n.id);
        if (cur) { cur.x = n.x; cur.y = n.y; continue; }
        if (n.kind === 'scene' && n.sceneId) d[BOARD].nodes.push({ kind: 'scene', id: n.id, sceneId: n.sceneId, x: n.x, y: n.y });
        else if (n.kind === 'idea' && n.ideaId) d[BOARD].nodes.push({ kind: 'idea', id: n.id, ideaId: n.ideaId, x: n.x, y: n.y });
        else fail(`No board item "${n.id}".`);
      }
      break;
    }
    case 'addNote': { d[BOARD].nodes.push({ kind: 'note', ...structuredClone(op.node) }); break; }
    case 'setNoteText': { const n = d[BOARD].nodes.find((x) => x.id === op.id && x.kind === 'note') ?? fail('No such note.'); n.text = op.text; break; }
    case 'removeNodes': { d[BOARD].nodes = d[BOARD].nodes.filter((n) => !op.ids.includes(n.id)); break; }
    case 'setViewport': { d[BOARD].viewport = op.viewport; break; }
    case 'setPictureLock': { if (op.lock) d[FINAL].pictureLock = op.lock; else delete d[FINAL].pictureLock; break; }
    case 'setMaster': { d[FINAL].masters = [...d[FINAL].masters.filter((m) => m.profileId !== op.master.profileId), op.master]; break; }
    case 'setTempo': {
      guardRhythm(d, force);
      if (op.tempo) d[RHYTHM].tempo = structuredClone(op.tempo); else delete d[RHYTHM].tempo;
      // Marks and regions on beats need a tempo.
      if (!op.tempo) for (const x of [...d[RHYTHM].marks.map((m) => m.at), ...d[RHYTHM].regions.flatMap((r) => [r.from, r.to])]) if (/(beat|16th|bar)/.test(x)) fail(`"${x}" uses beats. Move or remove it before you clear the tempo.`);
      notes.push(...rhythmNote(d)); break;
    }
    case 'setMark': {
      guardRhythm(d, force);
      const fps = d[PROJECT].fps;
      checkTime(() => resolveTime(op.mark.at, { fps, rhythm: d[RHYTHM], allowMarks: false }));
      const list = d[RHYTHM].marks; const i = list.findIndex((m) => m.id === op.mark.id);
      if (i >= 0) list[i] = structuredClone(op.mark); else list.push(structuredClone(op.mark));
      notes.push(...rhythmNote(d)); break;
    }
    case 'removeMark': {
      guardRhythm(d, force);
      const i = d[RHYTHM].marks.findIndex((m) => m.id === op.markId); if (i < 0) fail(`No mark "${op.markId}".`);
      const used = d[RHYTHM].regions.find((r) => [r.from, r.to].some((x) => new RegExp(`mark:${op.markId}(?![\\w-])`).test(x)));
      if (used) fail(`Region "${used.id}" uses this mark. Change the region first.`);
      d[RHYTHM].marks.splice(i, 1); notes.push(...rhythmNote(d)); break;
    }
    case 'setRegion': {
      guardRhythm(d, force);
      const ctx = { fps: d[PROJECT].fps, rhythm: d[RHYTHM] };
      const a = checkTime(() => resolveTime(op.region.from, ctx)); const b = checkTime(() => resolveTime(op.region.to, ctx));
      if (b <= a) fail('A region must end after it starts.');
      if (op.region.kind === 'duck' && op.region.db === undefined) fail('A duck region needs a level in dB, for example -6.');
      const list = d[RHYTHM].regions; const i = list.findIndex((r) => r.id === op.region.id);
      if (i >= 0) list[i] = structuredClone(op.region); else list.push(structuredClone(op.region));
      break;
    }
    case 'removeRegion': {
      guardRhythm(d, force);
      const i = d[RHYTHM].regions.findIndex((r) => r.id === op.regionId); if (i < 0) fail(`No region "${op.regionId}".`);
      d[RHYTHM].regions.splice(i, 1); break;
    }
    default: fail(`Unknown operation ${op.op}.`);
  }
  return notes;
}

const readJson = async (root, rel) => {
  try { return JSON.parse(await readFile(join(root, rel), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT' && OPTIONAL_DEFAULTS[rel]) return CONTRACT[rel].parse(structuredClone(OPTIONAL_DEFAULTS[rel])); throw e; }
};

/**
 * Read the files the ops touch, check revisions, apply, validate, write.
 * Returns { before, after, revisions, notes } or { conflict } / { refused }.
 */
export async function runOps(root, ops, { baseRevisions = {}, force = false, writer = 'app', validateOps = false } = {}) {
  if (validateOps) for (const o of ops) { const r = (validateOps === 'app' ? AppOp : Op).safeParse(o); if (!r.success) return { refused: `Invalid operation: ${r.error.issues[0].message}` }; }
  const files = filesFor(ops);
  const before = {};
  for (const f of files) before[f] = await readJson(root, f);
  for (const [f, rev] of Object.entries(baseRevisions)) {
    if (before[f] && before[f].revision !== rev) return { conflict: { file: f, diskRevision: before[f].revision, baseRevision: rev } };
  }
  const work = structuredClone(before);
  const notes = [];
  try { for (const o of ops) notes.push(...applyOp(work, o, { force })); } catch (e) { if (e instanceof OpError) return { refused: e.message }; throw e; }
  const revisions = {};
  const after = {};
  for (const f of files) {
    if (JSON.stringify(work[f]) === JSON.stringify(before[f])) continue;
    work[f].revision = before[f].revision + 1; work[f].updatedBy = writer;
    const r = CONTRACT[f].safeParse(work[f]);
    if (!r.success) return { refused: `The change would make ${f} invalid: ${r.error.issues[0].path.join('.')} ${r.error.issues[0].message}` };
    after[f] = work[f];
  }
  for (const [f, doc] of Object.entries(after)) { await atomicWrite(join(root, f), JSON.stringify(doc, null, 2) + '\n'); revisions[f] = doc.revision; }
  return { before: Object.fromEntries(Object.keys(after).map((f) => [f, before[f]])), after, revisions, notes };
}

/** Write earlier content back (undo), only if each file is still at the revision the edit produced. */
export async function restoreDocs(root, docs, expectRevisions, writer = 'app:undo') {
  const current = {};
  for (const f of Object.keys(docs)) {
    current[f] = await readJson(root, f);
    if (current[f].revision !== expectRevisions[f]) return { conflict: { file: f, diskRevision: current[f].revision, baseRevision: expectRevisions[f] } };
  }
  const revisions = {};
  for (const [f, doc] of Object.entries(docs)) {
    const out = { ...structuredClone(doc), revision: current[f].revision + 1, updatedBy: writer };
    CONTRACT[f].parse(out);
    await atomicWrite(join(root, f), JSON.stringify(out, null, 2) + '\n');
    revisions[f] = out.revision;
  }
  return { revisions };
}

/**
 * Undo/redo history for app edits in this session. Each entry restores whole earlier file content.
 * `known` holds the last revision the app itself wrote per file: undo and redo run only while no one
 * else (for example Claude Code) has written that file since.
 */
export class History {
  constructor(file) { this.undoStack = []; this.redoStack = []; this.known = {}; this.file = file; }
  /** Load a saved history. Safe after a restart: every undo/redo still checks that no one else wrote the file since. */
  async load() {
    if (!this.file) return this;
    try {
      const h = JSON.parse(await readFile(this.file, 'utf8'));
      if (h.version === 1 && Array.isArray(h.undo) && Array.isArray(h.redo)) { this.undoStack = h.undo; this.redoStack = h.redo; this.known = h.known ?? {}; }
    } catch { /* no history yet */ }
    return this;
  }
  async save() {
    if (!this.file) return;
    await mkdir(dirname(this.file), { recursive: true });
    await writeFile(this.file, JSON.stringify({ version: 1, undo: this.undoStack, redo: this.redoStack, known: this.known }));
  }
  note(revisions) { Object.assign(this.known, revisions ?? {}); }
  noteAndSave(revisions) { this.note(revisions); void this.save(); }
  push(entry) { this.note(entry.revisionsAfter); this.undoStack.push(entry); if (this.undoStack.length > 100) this.undoStack.shift(); this.redoStack = []; void this.save(); }
  peek() { return { undo: this.undoStack.at(-1)?.label ?? null, redo: this.redoStack.at(-1)?.label ?? null }; }
  expect(files) { return Object.fromEntries(files.map((f) => [f, this.known[f] ?? -1])); }
  async undo(root) {
    const e = this.undoStack.at(-1); if (!e) return { refused: 'Nothing to undo.' };
    const r = await restoreDocs(root, e.before, this.expect(Object.keys(e.before)));
    if (r.conflict) return { refused: `Cannot undo "${e.label}": ${r.conflict.file} changed outside the app since.` };
    this.note(r.revisions); this.undoStack.pop(); this.redoStack.push(e); await this.save();
    return { undone: e.label };
  }
  async redo(root) {
    const e = this.redoStack.at(-1); if (!e) return { refused: 'Nothing to redo.' };
    const r = await runOps(root, e.ops, { baseRevisions: this.expect(Object.keys(e.before)), force: true });
    if (r.conflict) return { refused: `Cannot redo "${e.label}": ${r.conflict.file} changed outside the app since.` };
    if (r.refused) return r;
    this.note(r.revisions); this.redoStack.pop(); this.undoStack.push({ ...e, before: r.before, revisionsAfter: r.revisions }); await this.save();
    return { redone: e.label };
  }
}

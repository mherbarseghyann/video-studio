// PoC project schemas (v0). Throwaway: the product will own a versioned copy.
import { z } from 'zod';
import { isTimeExpr } from './rhythm.mjs';

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, 'ids use letters, digits, - and _');
const frames = z.number().int();
const meta = { schemaVersion: z.literal(1), revision: z.number().int().min(1), updatedBy: z.string().min(1) };

export const Project = z.strictObject({
  ...meta,
  id, name: z.string().min(1),
  status: z.enum(['draft', 'in_progress', 'needs_review', 'complete', 'archived']),
  fps: z.number().int().min(1).max(120),
  brandKitRef: z.strictObject({ id, version: z.number().int() }),
  activeProfileId: id,
  profiles: z.array(z.strictObject({
    id, label: z.string(), width: z.number().int().positive(), height: z.number().int().positive(),
    safeZones: z.array(z.strictObject({ id, label: z.string(), x: z.number(), y: z.number(), w: z.number(), h: z.number() })),
  })).min(1),
});

const SceneComposition = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('title'), template: z.enum(['title-rise']) }),
  z.strictObject({ kind: z.literal('scene-html'), path: z.string().regex(/^scenes\/[^.][^]*\.html$/) }),
  z.strictObject({ kind: z.literal('media') }),
]);

export const Scenes = z.strictObject({
  ...meta,
  scenes: z.array(z.strictObject({
    id, title: z.string(), role: z.string(), objective: z.string(), direction: z.string(),
    spokenCopy: z.string(), onScreenCopy: z.string(),
    durationFrames: frames.positive(), durationLocked: z.boolean(),
    transitionIn: z.strictObject({ kind: z.enum(['cut', 'crossfade']), frames: frames.min(0) }).optional(),
    composition: SceneComposition,
    references: z.array(z.strictObject({ path: z.string().regex(/^assets\//), label: z.string().optional() })).optional(),
    status: z.enum(['draft', 'in_progress', 'needs_review', 'approved', 'changes_requested']),
    approval: z.strictObject({ state: z.enum(['approved', 'changes_requested']), at: z.string(), revision: z.number().int() }).optional(),
    // Story approval (Storyboard): locks text and length; the scene can then go to the Editor. `approval` above is the shot approval (full lock).
    storyApproval: z.strictObject({ at: z.string() }).optional(),
    // Where the scene came from: an idea, a library item, a duplicate.
    origin: z.strictObject({ kind: z.enum(['idea', 'library', 'duplicate', 'user']), id: z.string().optional(), title: z.string().optional() }).optional(),
  })).min(1),
}).superRefine((v, ctx) => {
  const seen = new Set();
  v.scenes.forEach((s, i) => { if (seen.has(s.id)) ctx.addIssue({ code: 'custom', path: ['scenes', i, 'id'], message: `duplicate scene id ${s.id}` }); seen.add(s.id); });
});

export const Timeline = z.strictObject({
  ...meta,
  tracks: z.array(z.strictObject({ id, kind: z.enum(['visual', 'text', 'caption', 'audio']), name: z.string(), scope: z.enum(['scene', 'global']) })),
  clips: z.array(z.strictObject({
    id, trackId: id, sceneId: id.optional(), startFrame: frames, durationFrames: frames.positive(), inFrame: frames.min(0).optional(),
    source: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('media'), path: z.string().regex(/^assets\//) }),
      z.strictObject({ kind: z.literal('text'), fromScene: z.literal('onScreenCopy').optional(), text: z.string().optional(), style: z.enum(['lower-third']) }),
    ]),
    props: z.strictObject({
      fit: z.enum(['cover', 'contain']).optional(), opacity: z.number().min(0).max(1).optional(), layer: z.enum(['over', 'under']).optional(),
      volume: z.number().min(0).max(4).optional(), fadeInFrames: frames.min(0).optional(), fadeOutFrames: frames.min(0).optional(),
    }).optional(),
  })),
});

export const Captions = z.strictObject({
  ...meta,
  styles: z.array(z.strictObject({ id, size: z.enum(['s', 'm', 'l']), background: z.enum(['none', 'pill']) })),
  // A cue with sceneId is anchored: its frames are relative to that scene and it moves with the scene.
  cues: z.array(z.strictObject({ id, sceneId: id.optional(), startFrame: frames.min(0), endFrame: frames.positive(), text: z.string().min(1), styleId: id }))
    .superRefine((cues, ctx) => cues.forEach((c, i) => { if (c.endFrame <= c.startFrame) ctx.addIssue({ code: 'custom', path: [i], message: 'endFrame must be after startFrame' }); })),
});

export const BrandKit = z.strictObject({
  schemaVersion: z.literal(1), id, version: z.number().int(), name: z.string(),
  colors: z.strictObject({ primary: z.string(), secondary: z.string(), accent: z.string(), background: z.string(), text: z.string() }),
  fonts: z.record(z.string(), z.strictObject({ family: z.string(), file: z.string().regex(/^assets\/fonts\//), weight: z.number() })),
  rules: z.record(z.string(), z.string()), notes: z.string().optional(),
});

/** Files the app treats as the shared contract, with their schema. */
export const CONTRACT = {
  'project.json': Project,
  'brand/brand-kit.json': BrandKit,
  'storyboard/scenes.json': Scenes,
  'edit/timeline.json': Timeline,
  'edit/captions.json': Captions,
};

export const Comments = z.strictObject({
  ...meta,
  comments: z.array(z.strictObject({
    id, anchor: z.strictObject({ kind: z.enum(['scene', 'field', 'clip']), sceneId: id.optional(), field: z.string().optional(), clipId: id.optional() }),
    author: z.string(), createdAt: z.string(), text: z.string().min(1), status: z.enum(['open', 'resolved']), resolvedAt: z.string().optional(),
  })),
});
CONTRACT['storyboard/comments.json'] = Comments;

// ---------- Optional project files (created on first write; older projects work without them) ----------
const OutlineScene = z.strictObject({
  title: z.string().min(1), role: z.string().default('scene'), objective: z.string().default(''), onScreenCopy: z.string().default(''),
  spokenCopy: z.string().default(''), direction: z.string().default(''), durationFrames: frames.positive().default(90),
});

/** brainstorm/ideas.json — shared. Claude Code adds ideas; only the app writes status, decision and promotedTo. */
export const Ideas = z.strictObject({
  ...meta,
  ideas: z.array(z.strictObject({
    id, kind: z.enum(['concept', 'hook', 'structure', 'visual', 'audio', 'other']).default('concept'),
    title: z.string().min(1), pitch: z.string().max(600).default(''), body: z.string().max(4000).optional(),
    outline: z.array(OutlineScene).optional(),
    status: z.enum(['open', 'shortlisted', 'passed', 'promoted']).default('open'),
    decision: z.strictObject({ at: z.string(), note: z.string().optional() }).optional(),
    promotedTo: z.array(id).default([]),
    parkedScene: z.strictObject({ scene: z.record(z.string(), z.any()), clips: z.array(z.any()).default([]), cues: z.array(z.any()).default([]) }).optional(),
    createdBy: z.string().default('user'), createdAt: z.string().optional(), taskId: z.string().optional(),
  })),
});

/** storyboard/board.json — app-only canvas layout. Order never comes from here; scenes.json owns it. */
const box = { x: z.number(), y: z.number() };
export const Board = z.strictObject({
  ...meta,
  nodes: z.array(z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('scene'), id, sceneId: id, ...box }),
    z.strictObject({ kind: z.literal('idea'), id, ideaId: id, ...box }),
    z.strictObject({ kind: z.literal('note'), id, text: z.string().max(2000), color: z.enum(['yellow', 'blue', 'green', 'pink', 'grey']).default('yellow'), ...box }),
  ])),
  viewport: z.strictObject({ x: z.number(), y: z.number(), zoom: z.number().positive() }).optional(),
});

/** review/final.json — app-only: picture lock and the approved master per format. */
export const Final = z.strictObject({
  ...meta,
  pictureLock: z.strictObject({ at: z.string(), note: z.string().optional() }).optional(),
  masters: z.array(z.strictObject({ profileId: id, renderId: z.string(), at: z.string(), note: z.string().optional() })).default([]),
});

// ---------- Motion layer (M1 + M2): rhythm, motion tokens, sound kit. Optional files. ----------
/** A time expression (see shared/rhythm.mjs): "beat:12", "bar:4+0.5beat", "mark:drop-2f", "1.2s". */
export const TimeExpr = z.string().max(80).refine(isTimeExpr, 'not a time (examples: "beat:12", "bar:4+0.5beat", "mark:drop", "1.2s")');
const Tempo = z.strictObject({ bpm: z.number().min(30).max(300), offsetSeconds: z.number().min(-60).max(3600), beatsPerBar: z.number().int().min(1).max(16) });
const Mark = z.strictObject({ id, label: z.string().max(80).optional(), at: TimeExpr });
const Region = z.strictObject({ id, kind: z.enum(['silence', 'duck']), from: TimeExpr, to: TimeExpr, db: z.number().min(-40).max(-1).optional() });

/** edit/rhythm.json — shared. The beat grid, named marks, and music regions (silence, duck). */
export const Rhythm = z.strictObject({
  ...meta,
  tempo: Tempo.optional(),
  marks: z.array(Mark).default([]),
  regions: z.array(Region).default([]),
}).superRefine((v, ctx) => {
  for (const [list, what] of [[v.marks, 'mark'], [v.regions, 'region']]) {
    const seen = new Set();
    list.forEach((x, i) => { if (seen.has(x.id)) ctx.addIssue({ code: 'custom', path: [what + 's', i, 'id'], message: `duplicate ${what} id ${x.id}` }); seen.add(x.id); });
  }
  v.marks.forEach((m, i) => { if (/^\s*mark:/.test(m.at)) ctx.addIssue({ code: 'custom', path: ['marks', i, 'at'], message: 'a mark cannot point at another mark' }); });
});

/** A CSS easing function. Only these forms, so a token can never inject other CSS. */
const Ease = z.string().max(80).regex(/^(linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|cubic-bezier\(\s*-?[\d.]+\s*,\s*-?[\d.]+\s*,\s*-?[\d.]+\s*,\s*-?[\d.]+\s*\)|steps\(\s*\d+\s*(,\s*(start|end|jump-none|jump-both|jump-start|jump-end))?\s*\))$/, 'an easing such as "linear" or "cubic-bezier(.2,1.2,.3,1)"');
const VerbTokens = z.strictObject({
  seconds: z.number().min(0).max(20).optional(), ease: id.optional(),
  distance: z.number().min(0).max(20).optional(), scale: z.number().min(0).max(4).optional(),
  sound: id.nullable().optional(),
});

/** brand/motion.json — the brand's motion identity. Scenes name verbs and eases; the values live here. */
export const Motion = z.strictObject({
  ...meta,
  eases: z.record(id, Ease).default({}),
  verbs: z.record(id, VerbTokens).default({}),
  typing: z.strictObject({ charsPerSecond: z.number().min(2).max(200).optional(), backspacePerSecond: z.number().min(2).max(400).optional(), soundEvery: z.number().int().min(1).max(20).optional() }).default({}),
  stagger: z.number().min(0).max(4).optional(),
});

/** brand/sound-kit.json — named sounds. Files live in assets/ (copied from the Library with their licence). */
export const SoundKit = z.strictObject({
  ...meta,
  sounds: z.record(id, z.strictObject({
    files: z.array(z.string().regex(/^assets\//)).min(1).max(16),
    volume: z.number().min(0).max(4).default(1),
    seconds: z.number().positive().max(20).default(1),
    note: z.string().max(400).optional(),
  })).default({}),
});

CONTRACT['edit/rhythm.json'] = Rhythm;
CONTRACT['brand/motion.json'] = Motion;
CONTRACT['brand/sound-kit.json'] = SoundKit;
CONTRACT['brainstorm/ideas.json'] = Ideas;
CONTRACT['storyboard/board.json'] = Board;
CONTRACT['review/final.json'] = Final;
/** Contract files that may be missing on disk: readers use this empty document instead. */
export const OPTIONAL_DEFAULTS = {
  'brainstorm/ideas.json': { schemaVersion: 1, revision: 1, updatedBy: 'app', ideas: [] },
  'storyboard/board.json': { schemaVersion: 1, revision: 1, updatedBy: 'app', nodes: [] },
  'review/final.json': { schemaVersion: 1, revision: 1, updatedBy: 'app', masters: [] },
  'edit/rhythm.json': { schemaVersion: 1, revision: 1, updatedBy: 'app', marks: [], regions: [] },
  'brand/motion.json': { schemaVersion: 1, revision: 1, updatedBy: 'app' },
  'brand/sound-kit.json': { schemaVersion: 1, revision: 1, updatedBy: 'app' },
};

export const TaskStatus = z.enum(['planning', 'in_progress', 'validating', 'needs_review', 'complete', 'blocked', 'failed']);

/** agent/outbox/<taskId>.result.json — written only by the agent. */
export const TaskResult = z.strictObject({
  schemaVersion: z.literal(1), taskId: z.string(), status: TaskStatus, updatedAt: z.string(),
  agent: z.string().optional(),
  plan: z.string().optional(), summary: z.string().optional(),
  readRevisions: z.record(z.string(), z.number().int()).optional(),
  changedFiles: z.array(z.string()).default([]), proposals: z.array(z.string()).default([]),
  addressedCommentIds: z.array(z.string()).default([]), previews: z.array(z.string()).default([]),
  validation: z.strictObject({ command: z.string(), passed: z.boolean(), output: z.string().optional() }).optional(),
  assumptions: z.array(z.string()).default([]), blockers: z.array(z.string()).default([]),
});

/** agent/proposals/<id>/proposal.json — written only by the agent. */
/** Scene fields that text edits and proposals may change. */
export const SCENE_TEXT_FIELDS = ['title', 'role', 'objective', 'direction', 'onScreenCopy', 'spokenCopy'];

/**
 * Edit operations, addressed by stable ids (never by array index), so they survive reordering.
 * The app uses them for its own edits (with undo); Claude Code uses them in proposals (schemaVersion 2).
 */
export const Op = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('setSceneField'), sceneId: id, field: z.enum(SCENE_TEXT_FIELDS), value: z.string().max(4000) }),
  z.strictObject({ op: z.literal('setSceneDuration'), sceneId: id, frames: frames.min(6) }),
  z.strictObject({ op: z.literal('moveScene'), sceneId: id, toIndex: z.number().int().min(0) }),
  z.strictObject({ op: z.literal('setCaption'), cueId: id, text: z.string().min(1).optional(), startFrame: frames.min(0).optional(), endFrame: frames.positive().optional() }),
  z.strictObject({ op: z.literal('addCaption'), cue: z.strictObject({ id, sceneId: id.optional(), startFrame: frames.min(0), endFrame: frames.positive(), text: z.string().min(1), styleId: id.optional() }) }),
  z.strictObject({ op: z.literal('removeCaption'), cueId: id }),
  z.strictObject({ op: z.literal('splitCaption'), cueId: id, atFrame: frames.positive(), newCueId: id, text: z.string().min(1).optional() }),
  z.strictObject({ op: z.literal('anchorCaption'), cueId: id, sceneId: id.nullable() }),
  z.strictObject({ op: z.literal('setClipTiming'), clipId: id, startFrame: frames.optional(), durationFrames: frames.positive().optional(), inFrame: frames.min(0).optional() }),
  z.strictObject({ op: z.literal('splitClip'), clipId: id, atFrame: frames.positive(), newClipId: id }),
  z.strictObject({ op: z.literal('removeClip'), clipId: id }),
  z.strictObject({ op: z.literal('setClipProps'), clipId: id, props: z.strictObject({
    fit: z.enum(['cover', 'contain']).optional(), opacity: z.number().min(0).max(1).optional(), layer: z.enum(['over', 'under']).optional(),
    volume: z.number().min(0).max(4).optional(), fadeInFrames: frames.min(0).optional(), fadeOutFrames: frames.min(0).optional() }) }),
  // Scene lifecycle (Phase 5). New scenes always start as drafts; the order stays the user's decision.
  z.strictObject({ op: z.literal('addScene'), atIndex: z.number().int().min(0).optional(), scene: z.strictObject({
    id, title: z.string().min(1), role: z.string().default('scene'), objective: z.string().default(''), direction: z.string().default(''),
    spokenCopy: z.string().default(''), onScreenCopy: z.string().default(''), durationFrames: frames.min(6).default(90),
    composition: SceneComposition.default({ kind: 'title', template: 'title-rise' }),
    origin: z.strictObject({ kind: z.enum(['idea', 'library', 'duplicate', 'user']), id: z.string().optional(), title: z.string().optional() }).optional() }) }),
  z.strictObject({ op: z.literal('duplicateScene'), sceneId: id, newSceneId: id }),
  z.strictObject({ op: z.literal('parkScene'), sceneId: id, ideaId: id }),
  z.strictObject({ op: z.literal('setTransitionIn'), sceneId: id, transition: z.strictObject({ kind: z.enum(['cut', 'crossfade']), frames: frames.min(0).max(60) }).nullable() }),
  z.strictObject({ op: z.literal('addClip'), clip: z.strictObject({
    id, trackId: id, sceneId: id.optional(), startFrame: frames, durationFrames: frames.positive(), inFrame: frames.min(0).optional(),
    source: z.strictObject({ kind: z.literal('media'), path: z.string().regex(/^assets\//) }),
    props: z.strictObject({ volume: z.number().min(0).max(4).optional(), fadeInFrames: frames.min(0).optional(), fadeOutFrames: frames.min(0).optional(), fit: z.enum(['cover', 'contain']).optional(), opacity: z.number().min(0).max(1).optional(), layer: z.enum(['over', 'under']).optional() }).optional() }) }),
  z.strictObject({ op: z.literal('addTrack'), track: z.strictObject({ id, kind: z.enum(['visual', 'text', 'caption', 'audio']), name: z.string(), scope: z.enum(['scene', 'global']) }) }),
  // Rhythm (motion layer M1). Changing the grid moves every beat-timed animation and sound.
  z.strictObject({ op: z.literal('setTempo'), tempo: Tempo.nullable() }),
  z.strictObject({ op: z.literal('setMark'), mark: Mark }),
  z.strictObject({ op: z.literal('removeMark'), markId: id }),
  z.strictObject({ op: z.literal('setRegion'), region: Region }),
  z.strictObject({ op: z.literal('removeRegion'), regionId: id }),
]);

/** Operations only the app may run (decisions and layout). Never accepted in a Claude Code proposal. */
export const AppOp = z.discriminatedUnion('op', [
  ...Op.options,
  z.strictObject({ op: z.literal('setStoryApproval'), sceneId: id, approval: z.strictObject({ at: z.string() }).nullable() }),
  // Remove an empty draft scene (no clips, captions or approvals), for example the starter scene a new project has.
  z.strictObject({ op: z.literal('removeScene'), sceneId: id }),
  // Shot approval or changes requested (also used for bulk approval).
  z.strictObject({ op: z.literal('setSceneStatus'), sceneId: id, status: z.enum(['draft', 'in_progress', 'needs_review', 'approved', 'changes_requested']), approval: z.strictObject({ state: z.enum(['approved', 'changes_requested']), at: z.string(), revision: z.number().int() }).optional() }),
  z.strictObject({ op: z.literal('addIdea'), idea: z.strictObject({ id, kind: z.enum(['concept', 'hook', 'structure', 'visual', 'audio', 'other']).default('concept'), title: z.string().min(1), pitch: z.string().max(600).default(''), outline: z.array(OutlineScene).optional(), createdAt: z.string() }) }),
  z.strictObject({ op: z.literal('setIdeaStatus'), ideaId: id, status: z.enum(['open', 'shortlisted', 'passed']), at: z.string(), note: z.string().max(2000).optional() }),
  z.strictObject({ op: z.literal('promoteIdea'), ideaId: id, newSceneIds: z.array(id).min(1).max(20), atIndex: z.number().int().min(0).optional(), at: z.string() }),
  z.strictObject({ op: z.literal('placeNodes'), nodes: z.array(z.strictObject({ id, kind: z.enum(['scene', 'idea', 'note']), sceneId: id.optional(), ideaId: id.optional(), x: z.number(), y: z.number() })).min(1).max(200) }),
  z.strictObject({ op: z.literal('addNote'), node: z.strictObject({ id, text: z.string().max(2000), color: z.enum(['yellow', 'blue', 'green', 'pink', 'grey']).default('yellow'), x: z.number(), y: z.number() }) }),
  z.strictObject({ op: z.literal('setNoteText'), id, text: z.string().max(2000) }),
  z.strictObject({ op: z.literal('removeNodes'), ids: z.array(id).min(1).max(200) }),
  z.strictObject({ op: z.literal('setViewport'), viewport: z.strictObject({ x: z.number(), y: z.number(), zoom: z.number().positive() }) }),
  z.strictObject({ op: z.literal('setPictureLock'), lock: z.strictObject({ at: z.string(), note: z.string().optional() }).nullable() }),
  z.strictObject({ op: z.literal('setMaster'), master: z.strictObject({ profileId: id, renderId: z.string().regex(/^R-[\w-]+$/), at: z.string(), note: z.string().optional() }) }),
]);

const proposalBase = {
  id, taskId: z.string(), createdAt: z.string(), title: z.string(), summary: z.string(), origin: z.string(),
  baseRevisions: z.record(z.string(), z.number().int()),
  affects: z.strictObject({ sceneIds: z.array(id).default([]), clipIds: z.array(id).default([]) }),
  preview: z.string().optional(),
};

/** agent/proposals/<id>/proposal.json — written only by the agent. v2 (ops by id) is current; v1 (JSON Pointer) is still read. */
export const ProposalV2 = z.strictObject({ schemaVersion: z.literal(2), ...proposalBase, changes: z.array(Op).min(1) });
export const ProposalV1 = z.strictObject({ schemaVersion: z.literal(1), ...proposalBase,
  patch: z.array(z.strictObject({ file: z.enum(['storyboard/scenes.json', 'edit/timeline.json', 'edit/captions.json']), op: z.enum(['replace', 'add', 'remove']), path: z.string().startsWith('/'), value: z.any().optional() })).min(1) });
export const Proposal = z.discriminatedUnion('schemaVersion', [ProposalV2, ProposalV1]);

/** agent/proposals/<id>/decision.json — written only by the app. */
export const Decision = z.strictObject({
  schemaVersion: z.literal(1), proposalId: id, state: z.enum(['approved', 'passed', 'note']), note: z.string().optional(), at: z.string(),
  appliedRevisions: z.record(z.string(), z.number().int()).optional(),
});

/** agent/inbox/<taskId>.review.json — written only by the app: the user's verdict on an agent result. */
export const TaskReview = z.strictObject({
  schemaVersion: z.literal(1), taskId: z.string(), state: z.enum(['accepted', 'changes_requested']), note: z.string().optional(), at: z.string(),
});

/** renders/<id>/render.json — written only by the app. Claude Code may read renders to inspect them. */
export const Render = z.strictObject({
  schemaVersion: z.literal(1), id: z.string().regex(/^R-[\w-]+$/), profile: id, profileLabel: z.string(), quality: z.enum(['draft', 'standard', 'high']),
  status: z.enum(['queued', 'rendering', 'validating', 'complete', 'failed', 'cancelled']),
  createdAt: z.string(), startedAt: z.string().optional(), finishedAt: z.string().optional(), renderSeconds: z.number().optional(),
  basedOn: z.record(z.string(), z.number().int()), width: z.number().int(), height: z.number().int(), fps: z.number().int(), frames: z.number().int(),
  output: z.literal('output.mp4'), sheet: z.literal('sheet.png').optional(), error: z.string().optional(),
  validation: z.strictObject({ passed: z.number().int(), total: z.number().int(), pass: z.boolean() }).optional(),
});

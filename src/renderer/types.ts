// Types for the state the desktop process sends. Document shapes come from the shared zod schemas.
import type { z } from 'zod';
import type { Scenes, Comments, Timeline, Captions, TaskResult, TaskReview, Decision, Proposal, Ideas, Board, BrandKit } from '../shared/schema.mjs';

export type SceneDoc = z.infer<typeof Scenes>['scenes'][number];
export type Scene = SceneDoc & { start: number; end: number; thumb: string | null; openComments: number };
export type Comment = z.infer<typeof Comments>['comments'][number];
export type Track = z.infer<typeof Timeline>['tracks'][number];
export type Clip = z.infer<typeof Timeline>['clips'][number];
export type Cue = z.infer<typeof Captions>['cues'][number];
export type Result = z.infer<typeof TaskResult>;
export type Review = z.infer<typeof TaskReview>;
export type ProposalDoc = z.infer<typeof Proposal>;
export type DecisionDoc = z.infer<typeof Decision>;
export type SceneStatus = SceneDoc['status'];
export type Idea = z.infer<typeof Ideas>['ideas'][number];
export type BoardNode = z.infer<typeof Board>['nodes'][number];
export type Kit = z.infer<typeof BrandKit>;

export interface Profile { id: string; label: string; width: number; height: number; safeZones: { id: string; label: string; x: number; y: number; w: number; h: number }[] }
export interface Preview { url?: string; error?: string }
export interface TaskInfo {
  task: { id: string; createdAt: string; type: string; instruction: string; scope: { sceneIds: string[] }; basedOn: Record<string, number>;
    openComments: { id: string; sceneId?: string; field?: string; text: string }[]; resultFile: string; snapshot?: string };
  result: Result | null; resultError: string | null; state: string; review: Review | null; touchedScenes: string[]; before?: Preview;
}
export interface Change { sceneId?: string; sceneTitle?: string; field: string; before?: unknown; after: unknown; file?: string }
export interface ProposalInfo { dir: string; proposal: ProposalDoc | null; error: string | null; decision: DecisionDoc | null; changes: Change[]; stale: boolean; changedSince: boolean; preview?: Preview }
export interface AgentChange { kind: 'edited' | 'proposal' | 'disk'; taskId?: string; proposalId?: string; at?: string }
export interface Activity { at?: string; actor?: string; event?: string; detail?: string }

export interface StudioState {
  ready: boolean;
  root: string;
  errors: { file: string; message: string }[];
  external: { at: string; files: string[] }[];
  compiledAt: string;
  totalFrames: number;
  fps: number;
  project: { name: string; fps: number; profiles: { id: string; label: string }[]; brandKit: string; colors?: { primary: string; secondary: string; accent: string; background: string; text: string } };
  profile: Profile;
  revisions: Record<string, number | null>;
  scenes: Scene[];
  comments: Comment[];
  timeline: { tracks: Track[]; clips: Clip[] };
  captions: Cue[];
  tasks: TaskInfo[];
  proposals: ProposalInfo[];
  agentChanges: Record<string, AgentChange[]>;
  history: { undo: string | null; redo: string | null };
  thumbStats: { cached: number; rendered: number };
  activity: Activity[];
  previewUrl: string;
  renders: RenderInfo[];
  exporting: boolean;
  tools: ToolsInfo | null;
  ideas: Idea[];
  board: { nodes: BoardNode[]; viewport: { x: number; y: number; zoom: number } | null };
  final: { pictureLock: { at: string; note?: string } | null; masters: { profileId: string; renderId: string; at: string; note?: string }[] };
  brief: string;
  /** Brainstorm and Storyboard stages are shown only when the app setting planningStages is on. */
  planningStages: boolean;
  /** Beat grid, named marks (resolved to frames) and music regions from edit/rhythm.json. */
  rhythm: { tempo: { bpm: number; offsetSeconds: number; beatsPerBar: number } | null; marks: { id: string; label?: string; at: string; frame: number | null; error?: string }[]; regions: { id: string; kind: 'silence' | 'duck'; from: string; to: string; db?: number }[] };
  tracks: Track[];
  /** Home: no project is open. */
  home?: boolean;
  studioDir?: string;
}

export interface ProjectCard { path: string; id?: string; name: string; status?: string; scenes?: number; approved?: number; seconds?: number; renders?: number;
  brand?: { name: string; colors: Kit['colors'] } | null; formats?: string[]; modifiedAt?: string; openedAt?: string | null; broken?: string; thumb?: string | null; vertical?: boolean }
export interface SoundPack { id: string; title: string; category?: string; creator?: string; license: string; licenseUrl?: string; attributionRequired?: boolean; attribution?: string; pageUrl?: string;
  files: { rel: string; name: string }[]; count: number }
export interface MotionItem { id: string; version: number; type: string; title: string; summary?: string; useWhen?: string; avoidWhen?: string; durationSeconds: number | null; loop?: boolean;
  brand?: { scope: string; brandKitId?: string; brandKitName?: string }; license?: { spdx?: string; title?: string; status?: string; notes?: string }; fragment: string; dir: string;
  /** Animation Library items (collection "animation-library"): catalogue number, category, poster time, ground colour. */
  anim?: AnimInfo | null; tags?: { motion?: string[]; mood?: string[] } | null }
export interface AnimInfo { collection: string; number: string; order: number; category: string; loop: boolean; posterAt: number; ground: string; groundColor: string; span: number; shortTitle: string }
export interface LibraryIndex { sounds: SoundPack[]; motion: MotionItem[] }
export interface KitCard { id: string; dir: string; kit?: Kit; fonts?: (Kit['fonts'][string] & { role: string; present: boolean })[]; logos?: string[]; broken?: string }
export interface HomeData { studioDir: string; projects: ProjectCard[]; library: LibraryIndex; brandKits: KitCard[]; tools: ToolsInfo | null }

export interface ToolsInfo {
  ready: boolean;
  ffmpeg: { ok: boolean; path?: string; version?: string; problem?: string | null; install: string };
  ffprobe: { ok: boolean; path?: string; problem?: string };
  browser: { ok: boolean; path?: string; problem?: string; command?: string };
}
export interface RenderCheck { name: string; pass: boolean; detail: string }
export interface RenderInfo {
  id: string; profile: string; profileLabel: string; quality: string; status: 'queued' | 'rendering' | 'validating' | 'complete' | 'failed' | 'cancelled';
  createdAt: string; startedAt?: string; finishedAt?: string; renderSeconds?: number; basedOn: Record<string, number>;
  width: number; height: number; fps: number; frames: number; output: string; sheet?: string; error?: string;
  validation?: { passed: number; total: number; pass: boolean };
  validationDetail: { checks: RenderCheck[]; match: { sceneId: string; title: string; frame: number; ssim: number; min?: number; footage?: boolean; pass?: boolean }[]; bytes: number } | null;
  live: { percent: number; stage: string } | null;
}

export interface EditResult { ok?: boolean; notes?: string[]; conflict?: { file: string; diskRevision: number; baseRevision: number } | string; refused?: string; canceled?: boolean; label?: string; undone?: string; redone?: string }

export interface StudioApi {
  getState(): Promise<StudioState>;
  onState(cb: (s: StudioState) => void): () => void;
  prepareTask(p: { sceneIds: string[]; type: string; instruction: string }): Promise<{ id: string; prompt: string; path: string }>;
  copy(text: string): Promise<boolean>;
  decide(dir: string, state: 'approved' | 'passed' | 'note', note?: string, resolveCommentIds?: string[]): Promise<EditResult>;
  updateScene(sceneId: string, patch: Record<string, string>, baseRevision: number | null): Promise<EditResult>;
  decideScene(sceneId: string, decision: 'approved' | 'changes_requested', note: string | null, baseRevision: number | null): Promise<EditResult>;
  moveScene(sceneId: string, toIndex: number, baseRevision: number | null): Promise<EditResult>;
  setDuration(sceneId: string, frames: number, baseRevision: number | null): Promise<EditResult>;
  addReference(sceneId: string, baseRevision: number | null): Promise<EditResult>;
  addComment(sceneId: string, field: string | null, text: string): Promise<EditResult>;
  setCommentStatus(ids: string[], status: 'open' | 'resolved'): Promise<EditResult>;
  reviewTask(taskId: string, state: 'accepted' | 'changes_requested', note?: string): Promise<EditResult>;
  edit(label: string, ops: object[], baseRevisions?: Record<string, number | null>, coalesce?: string): Promise<EditResult>;
  undo(): Promise<EditResult>;
  toolsStatus(): Promise<ToolsInfo>;
  locateFfmpeg(): Promise<EditResult>;
  startExport(profiles: string[], quality: string): Promise<{ ids?: string[]; refused?: string }>;
  cancelExport(): Promise<{ cancelled: number }>;
  revealRender(id: string): Promise<boolean>;
  redo(): Promise<EditResult>;
  sceneSeen(sceneId: string): Promise<void>;
  setProfile(id: string): Promise<string>;
  openTerminal(): Promise<EditResult>;
  revealProject(): Promise<EditResult>;
  renameProject(name: string): Promise<EditResult>;
  saveBrief(text: string): Promise<EditResult>;
  library(): Promise<LibraryIndex>;
  useLibrary(req: { kind: 'sound'; rel: string; sceneId: string; atFrame?: number; seconds?: number } | { kind: 'motion'; itemId: string; afterSceneId?: string }): Promise<EditResult & { attribution?: string | null }>;
  home(): Promise<HomeData>;
  openProject(path: string): Promise<EditResult>;
  openFolder(): Promise<EditResult>;
  closeProject(): Promise<EditResult>;
  createProject(p: { name: string; kitId: string; profiles: string[] }): Promise<EditResult & { path?: string; fontsMissing?: string[] }>;
  importFolder(path?: string): Promise<EditResult & { kind?: string; count?: number; skipped?: string[] }>;
  revealStudio(rel: string): Promise<boolean>;
  previewReady(info: unknown): void;
  metric(m: unknown): void;
}

declare global { interface Window { studio: StudioApi; __ui: Record<string, unknown> } }

// Two stores: `studio` mirrors the desktop state (read-only here); `ui` holds view state for this window.
import { useSyncExternalStore } from 'react';
import type { StudioState, EditResult } from './types';

type Listener = () => void;
function createStore<T>(initial: T) {
  let value = initial; const listeners = new Set<Listener>();
  return {
    get: () => value,
    set(next: T | ((v: T) => T)) { value = typeof next === 'function' ? (next as (v: T) => T)(value) : next; listeners.forEach((l) => l()); },
    subscribe(l: Listener) { listeners.add(l); return () => listeners.delete(l); },
  };
}

/** Stages 1–4 plus Activity ('review' is the Activity room: Claude Code results, proposals, exports). */
export type Mode = 'brainstorm' | 'storyboard' | 'editor' | 'final' | 'review';
export const STAGES: [Mode, string, string][] = [['brainstorm', 'Brainstorm', '1'], ['storyboard', 'Storyboard', '2'], ['editor', 'Editor', '3'], ['final', 'Final review', '4']];
/** The stages this app shows: without planning stages, the work starts in the Editor. */
export const stagesFor = (planning: boolean) => (planning ? STAGES : STAGES.filter(([m]) => m !== 'brainstorm' && m !== 'storyboard'));
export type Tab = 'details' | 'text' | 'refs' | 'comments';
export interface UiState {
  mode: Mode; sel: string | null; multi: string[]; tab: Tab; filter: 'all' | 'review' | 'changes_requested' | 'approved';
  review: string | null; safe: boolean; briefOpen: boolean; briefScope: string[]; briefType: string; requestFor: string | null;
  toast: { text: string; bad: boolean; id: number } | null;
  /** Selected timeline item in the Editor (a clip or a caption), besides the selected scene. */
  item: { kind: 'clip' | 'cue'; id: string } | null;
  focusCaption: string | null;
  exportOpen: boolean;
  muted: boolean;
  /** Storyboard view: the canvas (default) or the ordered grid. */
  sbView: 'canvas' | 'grid';
  /** Collapsible panels, remembered. */
  panels: { layers: boolean; strip: boolean };
  /** Board selection on the canvas: a note id (scenes use `sel`). */
  boardSel: string | null;
  /** Editor: the Add panel (Library sounds, motion, transitions). */
  addOpen: boolean;
  homeTab: 'projects' | 'library' | 'animations' | 'kits';
  helpOpen: boolean;
  /** Editor: drags snap to beats (marks always snap). Remembered. */
  beatSnap: boolean;
}

const saved = <T,>(k: string, d: T): T => { try { return (JSON.parse(localStorage.getItem(k) ?? 'null') as T) ?? d; } catch { return d; } };
export const remember = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* optional */ } };

export const studio = createStore<StudioState | null>(null);
export const ui = createStore<UiState>({
  mode: saved<Mode>('mode', 'storyboard'), sel: null, multi: [], tab: saved<Tab>('tab', 'details'), filter: 'all',
  review: null, safe: false, briefOpen: false, briefScope: [], briefType: 'revise-scenes', requestFor: null, toast: null, item: null, focusCaption: null, exportOpen: false, muted: saved<boolean>('muted', false),
  sbView: saved<'canvas' | 'grid'>('sbView', 'canvas'), panels: saved('panels', { layers: true, strip: true }), boardSel: null, addOpen: false, homeTab: 'projects', helpOpen: false, beatSnap: saved<boolean>('beatSnap', true),
});

export const useStudio = () => useSyncExternalStore(studio.subscribe, studio.get);
export const useUi = () => useSyncExternalStore(ui.subscribe, ui.get);
export const setUi = (patch: Partial<UiState>) => ui.set((u) => ({ ...u, ...patch }));

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string, bad = false) {
  setUi({ toast: { text, bad, id: Date.now() } });
  clearTimeout(toastTimer); toastTimer = setTimeout(() => setUi({ toast: null }), 2800);
}

/** Show the outcome of an edit: conflicts and refusals as errors, notes and success as info. */
export function handle(r: EditResult | undefined, okText?: string) {
  if (!r) return r;
  if (r.conflict) toast(typeof r.conflict === 'string' ? r.conflict : `${r.conflict.file} changed on disk (now r${r.conflict.diskRevision}). Nothing was saved.`, true);
  else if (r.refused) toast(r.refused, true);
  else if (r.undone) toast(`Undid: ${r.undone}`);
  else if (r.redone) toast(`Redid: ${r.redone}`);
  else if (r.notes?.length) toast(`${okText ? `${okText}. ` : ''}${r.notes.join(' ')}`);
  else if (okText && !r.canceled) toast(okText);
  return r;
}

export const rev = (file = 'storyboard/scenes.json') => studio.get()?.revisions[file] ?? null;
export const api = () => window.studio;

/** Run id-addressed edit operations; the base revisions guard against overwriting outside changes. */
export async function runEdit(label: string, ops: object[], files: string[], okText?: string, coalesce?: string) {
  const base = Object.fromEntries(files.map((f) => [f, rev(f)]));
  return handle(await api().edit(label, ops, base, coalesce), okText);
}
export const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

// Playback state of the main Editor preview. Kept apart from the UI store: ticks arrive at 30–60 per second.
import { useSyncExternalStore } from 'react';
import { main } from './preview';
import { studio } from './store';
import { sceneAt } from './util';

interface Playback { frame: number; playing: boolean; sceneId: string | null }
let value: Playback = { frame: 0, playing: false, sceneId: null };
const listeners = new Set<() => void>();
const set = (p: Partial<Playback>) => { value = { ...value, ...p }; listeners.forEach((l) => l()); };
export const playback = { get: () => value, subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); } };
export const usePlayback = () => useSyncExternalStore(playback.subscribe, playback.get);

const sceneOf = (f: number) => { const S = studio.get(); return S ? sceneAt(S, f)?.id ?? null : null; };
main.onTick = (f) => set({ frame: f, sceneId: sceneOf(f) });
main.onEnd = () => set({ playing: false });

export function play() {
  const S = studio.get(); if (!S || !main.ready) return;
  stopAudition();
  const from = value.frame >= S.totalFrames - 1 ? 0 : value.frame;
  main.play(from); set({ playing: true, frame: from, sceneId: sceneOf(from) });
}
export async function pause() { await main.stop(); set({ playing: false }); }
export async function seek(f: number) {
  const S = studio.get(); if (!S) return;
  if (value.playing) await pause();
  const frame = Math.max(0, Math.min(S.totalFrames - 1, Math.round(f)));
  set({ frame, sceneId: sceneOf(frame) });
  await main.seek(frame);
}
export const toggle = () => (value.playing ? pause() : play());
export const refreshScene = () => set({ sceneId: sceneOf(value.frame) });

/** Audition: play one audio clip on its own (its file, in point, length and volume), away from the mix. */
let audition: { el: HTMLAudioElement; timer: ReturnType<typeof setTimeout>; clipId: string } | null = null;
const auditionListeners = new Set<() => void>();
export const auditionState = { get: () => audition?.clipId ?? null, subscribe: (l: () => void) => { auditionListeners.add(l); return () => auditionListeners.delete(l); } };
export const useAudition = () => useSyncExternalStore(auditionState.subscribe, auditionState.get);
export function stopAudition() {
  if (!audition) return;
  clearTimeout(audition.timer); audition.el.pause(); audition.el.src = ''; audition = null; auditionListeners.forEach((l) => l());
}
export async function auditionClip(c: { id: string; source: { kind: string; path?: string }; inFrame?: number; durationFrames: number; props?: { volume?: number } }) {
  const S = studio.get(); if (!S || c.source.kind !== 'media' || !c.source.path) return;
  stopAudition(); if (value.playing) await pause();
  const el = new Audio(`comp://local/${c.source.path.split('/').map(encodeURIComponent).join('/')}`);
  el.volume = Math.max(0, Math.min(1, c.props?.volume ?? 1));
  el.currentTime = (c.inFrame ?? 0) / S.fps;
  const timer = setTimeout(stopAudition, (c.durationFrames / S.fps) * 1000 + 50);
  audition = { el, timer, clipId: c.id }; auditionListeners.forEach((l) => l());
  el.onended = stopAudition;
  try { await el.play(); } catch { stopAudition(); }
}

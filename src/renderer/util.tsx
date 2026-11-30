import type { StudioState, Scene } from './types';

export const fmt = (f: number, fps = 30) => { const s = Math.floor(f / fps); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}:${String(f % fps).padStart(2, '0')}`; };
export const secs = (f: number, fps = 30) => `${(f / fps).toFixed(1)} s`;
export const clock = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');

export const STATUS: Record<string, string> = { draft: 'Draft', in_progress: 'In progress', needs_review: 'Needs review', approved: 'Approved', changes_requested: 'Changes requested',
  queued: 'Waiting for Claude Code', planning: 'Claude is planning', validating: 'Validating', complete: 'Complete', blocked: 'Blocked', failed: 'Failed',
  invalid_result: 'Invalid result', accepted: 'Accepted', passed: 'Passed', note: 'Note sent', stale: 'Out of date' };
export const FIELD: Record<string, string> = { title: 'Title', role: 'Role', objective: 'Objective', direction: 'Direction', onScreenCopy: 'On-screen copy', spokenCopy: 'Spoken copy', length: 'Length', position: 'Position', caption: 'Caption' };

export function Chip({ status, label }: { status: string; label?: string | null }) {
  return <span className={`chip ${status}`}>{label ?? STATUS[status] ?? status}</span>;
}

export const sceneAt = (S: StudioState, f: number): Scene | undefined => S.scenes.find((s) => f >= s.start && f < s.end) ?? S.scenes.at(-1);
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

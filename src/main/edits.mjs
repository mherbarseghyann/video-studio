// App-owned records that are not shared-document edits. Shared-document edits go through ops.mjs.
import { readFile, copyFile, mkdir } from 'node:fs/promises';
import { join, basename, extname } from 'node:path';
import { appendActivity, atomicWrite } from './store.mjs';
import { insideProject } from './project.mjs';
import { TaskReview } from '../shared/schema.mjs';

/** The user's verdict on an agent result. The agent reads it on its next task. */
export async function reviewTask(root, taskId, state, note) {
  if (!/^T-\d+$/.test(taskId)) throw new Error('bad task id');
  const review = TaskReview.parse({ schemaVersion: 1, taskId, state, note: note?.trim() || undefined, at: new Date().toISOString() });
  await atomicWrite(join(root, 'agent', 'inbox', `${taskId}.review.json`), JSON.stringify(review, null, 2) + '\n');
  await appendActivity(root, { actor: 'app', taskId, event: `task_${state}`, detail: review.note });
  return { review };
}

export async function readTaskReview(root, taskId) {
  try { return TaskReview.parse(JSON.parse(await readFile(join(root, 'agent', 'inbox', `${taskId}.review.json`), 'utf8'))); } catch { return null; }
}

/** Copy a user-picked file into assets/references/. The original is never moved or changed. */
export async function copyReference(root, sourceFile) {
  const ext = extname(sourceFile).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.mov'].includes(ext)) return { refused: 'Use an image or a video file.' };
  const name = `${basename(sourceFile, ext).replace(/[^\w.-]+/g, '-').slice(0, 60)}-${Date.now().toString(36)}${ext}`;
  const rel = `assets/references/${name}`;
  await mkdir(join(root, 'assets', 'references'), { recursive: true });
  await copyFile(sourceFile, insideProject(root, rel));
  return { path: rel, label: basename(sourceFile) };
}

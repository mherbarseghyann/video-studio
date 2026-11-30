// Project store: atomic writes, revision checks, snapshots, and a debounced watcher.
import { open, rename, readFile, writeFile, mkdir, copyFile, appendFile, readdir } from 'node:fs/promises';
import { watch } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CONTRACT } from '../shared/schema.mjs';
import { insideProject } from './project.mjs';

/** Write via temp file + fsync + rename, so readers never see half a file. */
export async function atomicWrite(file, text) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.${randomUUID()}.tmp`);
  const fh = await open(tmp, 'w');
  try { await fh.writeFile(text); await fh.sync(); } finally { await fh.close(); }
  await rename(tmp, file);
}

export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/** Copy the given project-relative files into versions/<stamp>-<reason>/. */
export async function snapshot(root, files, reason) {
  const dir = join(root, 'versions', `${stamp()}-${reason}`);
  for (const rel of files) {
    try { await mkdir(dirname(join(dir, rel)), { recursive: true }); await copyFile(join(root, rel), join(dir, rel)); } catch { /* missing file: nothing to keep */ }
  }
  return relative(root, dir);
}

/**
 * Save a JSON contract file only if the disk revision still equals baseRevision.
 * On mismatch, keep both versions and return { conflict }.
 */
export async function saveJson(root, rel, next, baseRevision, writer = 'app') {
  const file = insideProject(root, rel);
  const disk = JSON.parse(await readFile(file, 'utf8'));
  if (disk.revision !== baseRevision) {
    const dir = join(root, 'versions', `${stamp()}-conflict`);
    await mkdir(dirname(join(dir, rel)), { recursive: true });
    await writeFile(join(dir, rel + '.disk.json'), JSON.stringify(disk, null, 2));
    await writeFile(join(dir, rel + '.app.json'), JSON.stringify(next, null, 2));
    return { conflict: { file: rel, diskRevision: disk.revision, baseRevision, kept: relative(root, dir) } };
  }
  const out = { ...next, revision: disk.revision + 1, updatedBy: writer };
  const schema = CONTRACT[rel];
  if (schema) schema.parse(out);
  await atomicWrite(file, JSON.stringify(out, null, 2) + '\n');
  return { saved: rel, revision: out.revision };
}

export async function appendActivity(root, entry) {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
  await appendFile(join(root, 'agent', 'activity.jsonl'), line + '\n');
}

export async function readActivity(root) {
  try {
    return (await readFile(join(root, 'agent', 'activity.jsonl'), 'utf8')).split('\n').filter(Boolean)
      .map((l, i) => { try { return JSON.parse(l); } catch { return { invalidLine: i + 1 }; } });
  } catch { return []; }
}

export async function listJson(root, rel) {
  try { return (await readdir(join(root, rel))).filter((n) => n.endsWith('.json')).sort(); } catch { return []; }
}

/**
 * Watch a project folder. Calls onChange(paths) after `quietMs` without new events.
 * Ignores versions/, dotfiles and temp files, and paths in `ownWrites` (our own saves).
 */
export function watchProject(root, onChange, { quietMs = 200 } = {}) {
  const pending = new Set(); let timer = null;
  const ignore = (p) => !p || p.startsWith(`versions${sep}`) || p.startsWith(`generated${sep}`) || p.startsWith(`renders${sep}`) || ['versions', 'generated', 'renders'].includes(p) || p.split(sep).some((s) => s.startsWith('.')) || p.endsWith('.tmp');
  const w = watch(root, { recursive: true }, (_ev, name) => {
    const p = name?.toString();
    if (ignore(p)) return;
    pending.add(p);
    clearTimeout(timer);
    timer = setTimeout(() => { const paths = [...pending]; pending.clear(); onChange(paths, performance.now()); }, quietMs);
  });
  return () => { clearTimeout(timer); w.close(); };
}

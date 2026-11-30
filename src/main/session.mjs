// One open project (ProjectSession): its state, compile, thumbnails, proposals, export, edits and IPC handlers.
// main.mjs owns the app, the window and the Home pages; it opens one session at a time and disposes it on close.
import { BrowserWindow, dialog, shell } from 'electron';
import { createExporter } from './renders.mjs';
import { checkFfmpeg } from './tools.mjs';
import { resolve, join, dirname, sep } from 'node:path';
import { readFile, mkdir, writeFile, cp, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { CONTRACT, AppOp } from '../shared/schema.mjs';
import { loadProject, compileProject, sceneWindows } from './project.mjs';
import { resolvedMarks } from '../shared/rhythm.mjs';
import { cueWindow } from '../shared/timing.mjs';
import { watchProject, readActivity, atomicWrite, appendActivity } from './store.mjs';
import { runOps, applyOp, History, SCENES } from './ops.mjs';
import { prepareTask, writeClaudeMd, listTasks, listProposals, decideProposal } from './handoff.mjs';
import { reviewTask, readTaskReview, copyReference } from './edits.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * ctx: { getWin, shared: { thumbWin, checkWin }, ipc: { handle, on }, tools(fresh), toolsCache(), settings }
 * Returns { root, events, fullState, broadcast, compDir(host), dispose }.
 */
export async function openSession(root, ctx) {
  const { shared, ipc } = ctx;
  const tools = ctx.tools;
  let disposed = false;
  let profileId;
  let state = { errors: [], external: [], compiledAt: null };
  let lastValid = null; // last valid contract data, kept when files on disk are invalid
  let thumbs = {}; // sceneId -> data URL, for the current profile and compile
  let thumbStats = { cached: 0, rendered: 0 };
  const THUMB_VERSION = 2; // bump when the capture method changes (2: SVG animations retimed to scene time)
  const proposalPreviews = new Map(); // proposal dir -> { compiledAt, url } | { error }
  const touchedOnDisk = new Map(); // sceneId -> ISO time a scene file changed on disk during this session
  const sceneEdits = new Map(); // sceneId -> { by, at }: scenes changed inside scenes.json by an external writer (this session)
  const events = []; // timing log for the harness

  const previewDir = () => join(root, 'generated', 'preview', profileId);
  const proposalDir = (dir) => join(root, 'generated', 'proposals', dir, profileId);
  const beforeDir = (taskId) => join(root, 'generated', 'before', taskId, profileId);
  const beforePreviews = new Map(); // taskId -> { url } | { error }

  // Rebuilds run one at a time: two compiles into the same folder must never overlap.
  let rebuildChain = Promise.resolve();
  function rebuild(reason, changed = []) {
    rebuildChain = rebuildChain.then(() => doRebuild(reason, changed)).catch((e) => { console.error('[rebuild]', e); });
    return rebuildChain;
  }

  /** Drop paths the app wrote itself; what is left came from Claude Code or another outside writer. */
  // Files the app itself copied in (Library items): not an outside change, so no "Claude" tag.
  const selfWritten = new Map(); // project-relative path -> time
  const markSelf = (rel) => selfWritten.set(rel, Date.now());
  async function outsideChanges(paths) {
    const out = [];
    for (const p of paths) {
      const rel = p.split(sep).join('/');
      if (Date.now() - (selfWritten.get(rel) ?? 0) < 15000) continue;
      if (/^agent\/inbox\//.test(rel) || /^agent\/proposals\/[^/]+\/decision\.json$/.test(rel) || rel === 'agent/CLAUDE.md') continue; // app-owned
      if (/\.json$/.test(rel) && CONTRACT[rel]) {
        try { const doc = JSON.parse(await readFile(join(root, rel), 'utf8')); if (String(doc.updatedBy ?? '').startsWith('app') && history.known[rel] === doc.revision) continue; } catch { /* partial or invalid: treat as outside */ }
      }
      out.push(p);
    }
    return out;
  }

  async function doRebuild(reason, changed = []) {
    const t0 = performance.now();
    const { data, errors } = await loadProject(root);
    if (errors.length) {
      state = { ...state, errors, lastCheck: new Date().toISOString() };
      events.push({ at: t0, kind: 'invalid', reason, changed, errors });
    } else {
      if (lastValid && reason === 'external') {
        const prevRev = Object.fromEntries(Object.entries(lastValid).map(([k, v]) => [k, v.revision]));
        const touched = Object.keys(data).filter((k) => data[k].revision !== prevRev[k]);
        if (touched.length) state.lastSnapshot = await snapshotPrevious(touched);
        // Which scenes did the external writer change inside scenes.json?
        const prev = Object.fromEntries(lastValid['storyboard/scenes.json'].scenes.map((x) => [x.id, JSON.stringify(x)]));
        const doc = data['storyboard/scenes.json'];
        if (touched.includes('storyboard/scenes.json') && doc.updatedBy !== 'app') {
          for (const x of doc.scenes) if (prev[x.id] !== JSON.stringify(x)) sceneEdits.set(x.id, { by: doc.updatedBy, at: new Date().toISOString() });
        }
      }
      lastValid = data;
      profileId ??= data['project.json'].activeProfileId;
      let compiled = null;
      // Motion errors (a bad time, an unknown verb or sound) are reported like file errors; the last good preview stays.
      try { compiled = await compileProject(root, profileId, previewDir(), data); } catch (e) { if (!e.errors) throw e; state = { ...state, errors: e.errors, lastCheck: new Date().toISOString() }; events.push({ at: t0, kind: 'invalid', reason, changed, errors: e.errors }); }
      if (compiled) {
        state = { ...state, errors: [], compiledAt: new Date().toISOString(), totalFrames: compiled.totalFrames, fps: compiled.fps };
        events.push({ at: t0, kind: 'compiled', reason, changed, ms: performance.now() - t0 });
        proposalPreviews.clear(); beforePreviews.clear();
        queueThumbnails();
      }
    }
    if (reason === 'external') {
      const now = new Date().toISOString();
      for (const p of changed) { const m = /^scenes[\\/]([\w-]+)[\\/]/.exec(p); if (m) touchedOnDisk.set(m[1], now); }
      state.external = [{ at: now, files: changed }, ...state.external].slice(0, 6);
    }
    await broadcast();
  }

  async function snapshotPrevious(files) {
    const dir = join(root, 'versions', `${new Date().toISOString().replace(/[:.]/g, '-')}-external`);
    for (const f of files) {
      if (!lastValid[f]) continue;
      await mkdir(dirname(join(dir, f)), { recursive: true });
      await writeFile(join(dir, f), JSON.stringify(lastValid[f], null, 2));
    }
    return dir.slice(root.length + 1);
  }

  // ---------- Scene thumbnails: same composition as the preview, cached on disk by content hash ----------
  let thumbJob = 0;
  function queueThumbnails() { const job = ++thumbJob; setTimeout(() => renderThumbnails(job).catch((e) => { if (job !== thumbJob || shared.thumbWin?.isDestroyed()) return; /* superseded by a newer job */ events.push({ kind: 'thumb-error', message: String(e) }); console.error('[thumbnails]', e); }), 50); }
  const thumbDir = () => join(root, 'generated', 'thumbnails', profileId);

  /** Everything that changes a scene's picture: the scene, its scene file, its clips and captions, brand, profile. */
  async function sceneHash(w, d) {
    const s = w.scene;
    const html = s.composition.kind === 'scene-html' ? await readFile(join(root, s.composition.path), 'utf8').catch(() => '') : '';
    const clips = d['edit/timeline.json'].clips.filter((c) => !c.sceneId || c.sceneId === s.id);
    const cues = d['edit/captions.json'].cues.filter((c) => c.startFrame < w.end && c.endFrame > w.start);
    return createHash('sha1').update(JSON.stringify([s, html, clips, cues, w.start, w.end, d['brand/brand-kit.json'], d['edit/rhythm.json'], d['brand/motion.json'], profileId, THUMB_VERSION])).digest('hex').slice(0, 16);
  }

  async function renderThumbnails(job) {
    if (!shared.thumbWin || shared.thumbWin.isDestroyed() || !lastValid) return;
    const d = lastValid;
    const profile = d['project.json'].profiles.find((p) => p.id === profileId);
    const wins = sceneWindows(d['storyboard/scenes.json'].scenes);
    const out = {}; const missing = [];
    for (const w of wins) {
      const file = join(thumbDir(), `${w.scene.id}-${await sceneHash(w, d)}.png`);
      try { out[w.scene.id] = `data:image/png;base64,${(await readFile(file)).toString('base64')}`; } catch { missing.push({ w, file }); }
    }
    thumbStats = { cached: wins.length - missing.length, rendered: missing.length };
    if (missing.length) {
      shared.thumbWin.setContentSize(profile.width, profile.height);
      await shared.thumbWin.loadURL(`comp://local/index.html?engine=lcs&thumb=${Date.now()}`);
      await shared.thumbWin.webContents.executeJavaScript('window.__lcs.ready()');
      await mkdir(thumbDir(), { recursive: true });
      for (const { w, file } of missing) {
        if (job !== thumbJob) return;
        await shared.thumbWin.webContents.executeJavaScript(`window.__lcs.seek(${w.start + Math.floor((w.end - w.start) * 0.7)})`);
        // Measured: paint events can lag one seek behind; capturePage after a short settle returns the seeked frame.
        await sleep(100);
        const png = (await shared.thumbWin.webContents.capturePage()).resize({ width: profile.width > profile.height ? 480 : 270, quality: 'good' }).toPNG();
        await writeFile(file, png);
        out[w.scene.id] = `data:image/png;base64,${png.toString('base64')}`;
      }
    }
    if (job === thumbJob) { thumbs = out; await broadcast(); }
  }

  // ---------- Proposals in creative terms, with a compiled "after" preview ----------
  const secs = (f) => `${(f / (lastValid['project.json'].fps)).toFixed(1)} s`;
  function describeProposal(p, d) {
    const scenes = d['storyboard/scenes.json'].scenes;
    const title = (sid) => scenes.find((s) => s.id === sid)?.title ?? sid;
    if (p.schemaVersion === 1) {
      return p.patch.map((op) => {
        const m = /^\/scenes\/(\d+)\/(\w+)$/.exec(op.path);
        if (op.file === 'storyboard/scenes.json' && m) { const s = scenes[+m[1]]; return { sceneId: s?.id, sceneTitle: s?.title ?? `scene ${+m[1] + 1}`, field: m[2], before: s?.[m[2]], after: op.value }; }
        return { field: op.path, file: op.file, after: op.value };
      });
    }
    return p.changes.map((o) => {
      const s = scenes.find((x) => x.id === o.sceneId);
      switch (o.op) {
        case 'setSceneField': return { sceneId: o.sceneId, sceneTitle: title(o.sceneId), field: o.field, before: s?.[o.field] ?? '(missing scene)', after: o.value };
        case 'setSceneDuration': return { sceneId: o.sceneId, sceneTitle: title(o.sceneId), field: 'length', before: s ? secs(s.durationFrames) : '—', after: secs(o.frames) };
        case 'moveScene': return { sceneId: o.sceneId, sceneTitle: title(o.sceneId), field: 'position', before: `${scenes.findIndex((x) => x.id === o.sceneId) + 1} of ${scenes.length}`, after: `${o.toIndex + 1} of ${scenes.length}` };
        case 'setCaption': { const c = d['edit/captions.json'].cues.find((x) => x.id === o.cueId); return { field: 'caption', before: c?.text ?? '(missing caption)', after: o.text ?? c?.text }; }
        case 'addScene': return { sceneId: o.scene.id, sceneTitle: o.scene.title, field: 'new scene', before: '—', after: `${o.scene.title} at position ${(o.atIndex ?? scenes.length) + 1}` };
      case 'duplicateScene': return { sceneId: o.sceneId, sceneTitle: title(o.sceneId), field: 'duplicate', before: '—', after: `${title(o.sceneId)} copy` };
      case 'parkScene': return { sceneId: o.sceneId, sceneTitle: title(o.sceneId), field: 'park', before: 'in the storyboard', after: 'an idea in Brainstorm' };
      case 'setTransitionIn': return { sceneId: o.sceneId, sceneTitle: title(o.sceneId), field: 'transition in', before: s?.transitionIn ? `${s.transitionIn.kind} ${secs(s.transitionIn.frames)}` : 'cut', after: o.transition ? `${o.transition.kind} ${secs(o.transition.frames)}` : 'cut' };
      case 'addClip': return { sceneId: o.clip.sceneId, sceneTitle: o.clip.sceneId ? title(o.clip.sceneId) : undefined, field: 'new clip', before: '—', after: o.clip.source.path };
      default: return { field: o.op, after: JSON.stringify(o.props ?? o) };
      }
    });
  }

  /** The proposal applied to a copy of the current data (never written to disk). */
  function proposedData(p) {
    const copy = structuredClone(lastValid);
    if (p.schemaVersion === 2) { for (const o of p.changes) applyOp(copy, o, { force: true }); return copy; }
    for (const op of p.patch) {
      const parts = op.path.slice(1).split('/'); const last = parts.pop();
      let node = copy[op.file]; for (const k of parts) node = node?.[k];
      if (node == null) throw new Error(`path not found: ${op.path}`);
      if (op.op === 'remove') Array.isArray(node) ? node.splice(+last, 1) : delete node[last];
      else if (op.op === 'add' && Array.isArray(node)) node.splice(last === '-' ? node.length : +last, 0, op.value);
      else node[last] = op.value;
    }
    return copy;
  }

  async function ensureProposalPreview(dir, proposal) {
    if (proposalPreviews.has(dir)) return proposalPreviews.get(dir);
    let r;
    try { await compileProject(root, profileId, proposalDir(dir), proposedData(proposal)); r = { url: `comp://p-${dir}/index.html?engine=lcs&v=${encodeURIComponent(state.compiledAt)}` }; }
    catch (e) { r = { error: String(e.message ?? e) }; }
    proposalPreviews.set(dir, r); return r;
  }

  // ---------- Brief snapshots: what the project looked like when the brief was saved ----------
  async function readSnapshot(task) {
    if (!task.snapshot) return null;
    const snap = {};
    for (const rel of ['storyboard/scenes.json', 'edit/timeline.json', 'edit/captions.json']) {
      try { const r = CONTRACT[rel].safeParse(JSON.parse(await readFile(join(root, task.snapshot, rel), 'utf8'))); if (r.success) snap[rel] = r.data; } catch { /* missing */ }
    }
    return snap['storyboard/scenes.json'] ? snap : null;
  }

  /** Scenes that differ from the brief snapshot: scene fields, scene files, scene clips, and captions inside the scene. */
  async function changedSinceBrief(task, snap) {
    const ids = new Set();
    const now = lastValid; const wins = sceneWindows(now['storyboard/scenes.json'].scenes);
    const before = Object.fromEntries(snap['storyboard/scenes.json'].scenes.map((x) => [x.id, JSON.stringify(x)]));
    for (const x of now['storyboard/scenes.json'].scenes) if (before[x.id] !== undefined && before[x.id] !== JSON.stringify(x)) ids.add(x.id);
    for (const x of now['storyboard/scenes.json'].scenes) {
      if (x.composition.kind !== 'scene-html') continue;
      const [a, b] = await Promise.all([readFile(join(root, task.snapshot, x.composition.path), 'utf8').catch(() => null), readFile(join(root, x.composition.path), 'utf8').catch(() => null)]);
      if (a !== null && a !== b) ids.add(x.id);
    }
    if (snap['edit/timeline.json']) {
      const old = Object.fromEntries(snap['edit/timeline.json'].clips.map((c) => [c.id, JSON.stringify(c)]));
      for (const c of now['edit/timeline.json'].clips) if (c.sceneId && old[c.id] !== JSON.stringify(c)) ids.add(c.sceneId);
    }
    if (snap['edit/captions.json']) {
      const old = Object.fromEntries(snap['edit/captions.json'].cues.map((c) => [c.id, JSON.stringify(c)]));
      for (const c of now['edit/captions.json'].cues) {
        if (old[c.id] === JSON.stringify(c)) continue;
        if (c.sceneId) { ids.add(c.sceneId); continue; } // attached: belongs to its scene
        const cw = cueWindow(c, wins); const w = cw && wins.find((x) => cw.start >= x.start && cw.start < x.end); if (w) ids.add(w.scene.id);
      }
      // A caption removed since the brief counts for the scene it was in.
      const nowIds = new Set(now['edit/captions.json'].cues.map((c) => c.id));
      const snapWins = sceneWindows(snap['storyboard/scenes.json'].scenes);
      for (const c of snap['edit/captions.json'].cues) if (!nowIds.has(c.id)) { const cw = cueWindow(c, snapWins); const w = cw && snapWins.find((x) => cw.start >= x.start && cw.start < x.end); if (w) ids.add(w.scene.id); }
    }
    return ids;
  }

  async function ensureBeforePreview(task, snap) {
    if (beforePreviews.has(task.id)) return beforePreviews.get(task.id);
    let r;
    try {
      await compileProject(root, profileId, beforeDir(task.id), { ...lastValid, ...snap }, { sceneRoot: join(root, task.snapshot) });
      r = { url: `comp://b-${task.id}/index.html?engine=lcs&v=${encodeURIComponent(state.compiledAt)}` };
    } catch (e) { r = { error: String(e.message ?? e) }; }
    beforePreviews.set(task.id, r); return r;
  }

  async function fullState() {
    const d = lastValid;
    if (!d) return { ...state, ready: false };
    const project = d['project.json'];
    const profile = project.profiles.find((p) => p.id === profileId);
    const scenesDoc = d['storyboard/scenes.json'];
    const comments = d['storyboard/comments.json'].comments;
    const tasks = await listTasks(root);
    for (const t of tasks) {
      t.review = await readTaskReview(root, t.task.id);
      const ids = new Set((t.result?.changedFiles ?? []).map((f) => /^scenes\/([\w-]+)\//.exec(f)?.[1]).filter(Boolean));
      const snap = t.result ? await readSnapshot(t.task) : null;
      if (snap) {
        // File-based: compare with the brief snapshot, so this survives app restarts.
        if (t.result.changedFiles?.some((f) => /^(storyboard\/scenes|edit\/timeline|edit\/captions)\.json$/.test(f))) for (const sid of await changedSinceBrief(t.task, snap)) ids.add(sid);
        if (!t.review) t.before = await ensureBeforePreview(t.task, snap);
      } else if (t.result?.changedFiles?.includes('storyboard/scenes.json')) {
        for (const [sid, e] of sceneEdits) if (e.by?.startsWith('agent:') && e.at >= t.task.createdAt) ids.add(sid);
      }
      t.touchedScenes = [...ids];
    }
    const proposals = await listProposals(root);
    for (const p of proposals) {
      if (!p.proposal) continue;
      p.changes = describeProposal(p.proposal, d);
      const changed = Object.entries(p.proposal.baseRevisions).some(([f, r]) => d[f] && d[f].revision !== r);
      // v1 (array positions) cannot be applied safely after a change; v2 (scene ids) can, with a warning.
      p.stale = changed && p.proposal.schemaVersion === 1;
      p.changedSince = changed;
      if (!p.decision) p.preview = await ensureProposalPreview(p.dir, p.proposal);
    }
    const agentChanges = {};
    const add = (sid, item) => { if (sid) (agentChanges[sid] ??= []).push(item); };
    for (const t of tasks) {
      if (!t.result || t.review || !['needs_review', 'complete'].includes(t.state)) continue;
      for (const sid of t.touchedScenes) add(sid, { kind: 'edited', taskId: t.task.id });
    }
    for (const p of proposals) if (p.proposal && !p.decision) for (const sid of p.proposal.affects.sceneIds) add(sid, { kind: 'proposal', proposalId: p.dir });
    for (const [sid, at] of touchedOnDisk) if (!agentChanges[sid]) add(sid, { kind: 'disk', at });
    const tl = d['edit/timeline.json'];
    return {
      ...state, ready: true, root,
      // Brainstorm and Storyboard stages: off by default (storyboards are made outside the studio). Setting `planningStages`.
      planningStages: Boolean(ctx.planningStages),
      project: { name: project.name, fps: project.fps, profiles: project.profiles.map((p) => ({ id: p.id, label: p.label })), brandKit: d['brand/brand-kit.json'].name, colors: d['brand/brand-kit.json'].colors },
      profile, revisions: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.revision ?? null])),
      scenes: sceneWindows(scenesDoc.scenes).map((w) => ({ ...w.scene, start: w.start, end: w.end, thumb: thumbs[w.scene.id] ?? null,
        openComments: comments.filter((c) => c.status === 'open' && c.anchor.sceneId === w.scene.id).length })),
      comments,
      timeline: { tracks: tl.tracks, clips: tl.clips },
      captions: d['edit/captions.json'].cues,
      tasks, proposals, agentChanges,
      history: history.peek(), thumbStats,
      renders: await exporter.list(), exporting: exporter.busy(), tools: ctx.toolsCache(),
      activity: (await readActivity(root)).slice(-40).reverse(),
    ideas: d['brainstorm/ideas.json'].ideas, board: { nodes: d['storyboard/board.json'].nodes, viewport: d['storyboard/board.json'].viewport ?? null },
    final: { pictureLock: d['review/final.json'].pictureLock ?? null, masters: d['review/final.json'].masters },
    brief: await readFile(join(root, 'brief/creative-brief.md'), 'utf8').catch(() => ''),
    tracks: tl.tracks,
    rhythm: { tempo: d['edit/rhythm.json'].tempo ?? null, marks: resolvedMarks(d['edit/rhythm.json'], project.fps), regions: d['edit/rhythm.json'].regions },
      previewUrl: `comp://local/index.html?engine=lcs&v=${encodeURIComponent(state.compiledAt)}`,
    };
  }

  async function broadcast() { if (disposed) return; const win = ctx.getWin(); if (win && !win.isDestroyed()) win.webContents.send('state', await fullState()); }

  // ---------- Export ----------

  /** Full-size preview frames from a compiled composition (same runtime as the Editor preview). */
  async function captureFrames(compDir, pid, frames) {
    const profile = lastValid['project.json'].profiles.find((p) => p.id === pid);
    shared.checkWin ??= new BrowserWindow({ show: false, width: profile.width, height: profile.height, useContentSize: true, enableLargerThanScreen: true,
      webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    shared.checkWin.setContentSize(profile.width, profile.height);
    await shared.checkWin.loadURL(`comp://e-${compDir.split(sep).pop()}/index.html?engine=lcs&t=${Date.now()}`);
    await shared.checkWin.webContents.executeJavaScript('window.__lcs.ready()');
    const out = [];
    for (const f of frames) { await shared.checkWin.webContents.executeJavaScript(`window.__lcs.seek(${f})`); await sleep(120); out.push((await shared.checkWin.webContents.capturePage()).toPNG()); }
    return out;
  }

  const exporter = createExporter({
    root, data: () => lastValid, sceneWindows, tools: () => tools(true),
    compile: (pid, outDir, data) => compileProject(root, pid, outDir, data),
    captureFrames, onUpdate: () => { void broadcast(); },
  });
  // ---------- Edits: every app change is a list of operations with a revision check and undo ----------
  const history = new History(join(root, 'generated', 'history.json'));
  const now = () => new Date().toISOString();
  async function edit(label, ops, baseRevisions = {}, { coalesce } = {}) {
    const r = await runOps(root, ops, { baseRevisions });
    if (r.after && Object.keys(r.after).length) {
      // Typing saves several times; edits to the same field within 15 s become one undo step.
      const top = history.undoStack.at(-1);
      if (coalesce && top?.coalesce === coalesce && Date.now() - top.at < 15000 && history.redoStack.length === 0) {
        history.undoStack.pop(); history.push({ ...top, ops, revisionsAfter: r.revisions, at: Date.now() });
      } else history.push({ label, ops, before: r.before, revisionsAfter: r.revisions, coalesce, at: Date.now() });
      await rebuild('app-save');
    }
    return { ok: !r.conflict && !r.refused, notes: r.notes ?? [], conflict: r.conflict, refused: r.refused, label };
  }

  // ---------- IPC: a short list of typed calls; every input is checked here ----------
  // Mutating calls run one at a time, in arrival order (two fast ⌘Z presses must not race).
  let writeChain = Promise.resolve();
  const serial = (fn) => (...args) => { const p = writeChain.then(() => fn(...args)); writeChain = p.catch(() => {}); return p; };
  const handleWrite = (channel, fn) => ipc.handle(channel, serial(fn));
  const str = (v, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  const id = (v) => { if (typeof v !== 'string' || !/^[\w-]+$/.test(v)) throw new Error('bad id'); return v; };
  const int = (v) => { if (!Number.isInteger(v)) throw new Error('bad number'); return v; };
  const scenesRev = (r) => (Number.isInteger(r) ? { [SCENES]: r } : {});
  const sceneTitle = (sid) => lastValid['storyboard/scenes.json'].scenes.find((s) => s.id === sid)?.title ?? sid;
  const newComment = (sceneId, field, text) => ({ id: `cm-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, anchor: field ? { kind: 'field', sceneId, field } : { kind: 'scene', sceneId }, author: 'user', createdAt: now(), text, status: 'open' });

  handleWrite('task:prepare', async (_e, { sceneIds, type, instruction }) => {
    if (!str(instruction)?.trim()) throw new Error('instruction is required');
    const r = await prepareTask(root, { sceneIds: (sceneIds ?? []).map(id), type: str(type, 40) ?? 'revise-scenes', instruction: instruction.trim() });
    await broadcast();
    return { id: r.id, prompt: r.prompt, path: `agent/inbox/${r.id}.md` };
  });
  handleWrite('scene:update', (_e, { sceneId, patch, baseRevision }) => {
    const ops = Object.entries(patch ?? {}).map(([field, value]) => ({ op: 'setSceneField', sceneId: id(sceneId), field: id(field), value: String(value).slice(0, 4000) }));
    return edit(`Edit ${sceneTitle(sceneId)} ${Object.keys(patch ?? {}).join(', ')}`, ops, scenesRev(baseRevision), { coalesce: `field:${sceneId}:${Object.keys(patch ?? {}).join()}` });
  });
  handleWrite('scene:decide', async (_e, { sceneId, decision, note, baseRevision }) => {
    id(sceneId);
    const rev = baseRevision;
    if (decision === 'approved') return edit(`Approve ${sceneTitle(sceneId)}`, [{ op: 'setSceneStatus', sceneId, status: 'approved', approval: { state: 'approved', at: now(), revision: rev + 1 } }], scenesRev(rev));
    if (decision !== 'changes_requested') throw new Error('bad decision');
    if (!str(note)?.trim()) return { refused: 'Say what should change.' };
    const r = await edit(`Request changes to ${sceneTitle(sceneId)}`, [
      { op: 'setSceneStatus', sceneId, status: 'changes_requested', approval: { state: 'changes_requested', at: now(), revision: rev + 1 } },
      { op: 'addComment', comment: newComment(sceneId, null, note.trim()) }], scenesRev(rev));
    if (r.ok) await appendActivity(root, { actor: 'app', event: 'scene_changes_requested', sceneId, detail: note.trim() });
    return r;
  });
  handleWrite('scene:move', (_e, { sceneId, toIndex, baseRevision }) => edit(`Move ${sceneTitle(sceneId)}`, [{ op: 'moveScene', sceneId: id(sceneId), toIndex: int(toIndex) }], scenesRev(baseRevision)));
  handleWrite('scene:duration', (_e, { sceneId, frames, baseRevision }) => edit(`Change length of ${sceneTitle(sceneId)}`, [{ op: 'setSceneDuration', sceneId: id(sceneId), frames: Math.max(6, int(frames)) }], scenesRev(baseRevision)));
  handleWrite('scene:addReference', async (_e, { sceneId, baseRevision }) => {
    const pick = await dialog.showOpenDialog(ctx.getWin(), { title: 'Add a reference', properties: ['openFile'], filters: [{ name: 'Images and video', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'mov'] }] });
    if (pick.canceled || !pick.filePaths[0]) return { canceled: true };
    const ref = await copyReference(root, pick.filePaths[0]);
    if (ref.refused) return ref;
    const s = lastValid['storyboard/scenes.json'].scenes.find((x) => x.id === id(sceneId));
    return edit(`Add reference to ${s.title}`, [{ op: 'setSceneReferences', sceneId, references: [...(s.references ?? []), ref] }], scenesRev(baseRevision));
  });
  handleWrite('comment:add', (_e, { sceneId, field, text }) => { if (!str(text)?.trim()) throw new Error('empty comment'); return edit('Add comment', [{ op: 'addComment', comment: newComment(id(sceneId), field ? id(field) : null, text.trim()) }]); });
  handleWrite('comment:status', (_e, { ids, status }) => { if (!['open', 'resolved'].includes(status)) throw new Error('bad status'); return edit(status === 'resolved' ? 'Resolve comment' : 'Reopen comment', [{ op: 'setCommentStatus', ids: ids.map(id), status, at: now() }]); });
  // Timeline edits from the UI: id-addressed operations from the shared contract (the same verbs Claude Code can propose).
  handleWrite('edit:ops', (_e, { label, ops, baseRevisions, coalesce }) => {
    if (!Array.isArray(ops) || !ops.length || ops.length > 50) throw new Error('bad ops');
    for (const o of ops) { const r = AppOp.safeParse(o); if (!r.success) return { refused: `Invalid edit: ${r.error.issues[0].path.join('.')} ${r.error.issues[0].message}` }; }
    const base = Object.fromEntries(Object.entries(baseRevisions ?? {}).filter(([f, v]) => CONTRACT[f] && Number.isInteger(v)));
    return edit(str(label, 120) ?? 'Edit', ops, base, { coalesce: str(coalesce, 120) });
  });
  ipc.handle('tools:status', async () => { await tools(true); await broadcast(); return ctx.toolsCache(); });
  ipc.handle('tools:locateFfmpeg', async () => {
    const pick = await dialog.showOpenDialog(ctx.getWin(), { title: 'Choose the ffmpeg program', properties: ['openFile', 'showHiddenFiles'], defaultPath: '/usr/local/bin' });
    if (pick.canceled || !pick.filePaths[0]) return { canceled: true };
    const c = await checkFfmpeg(pick.filePaths[0]);
    if (!c.ok) return { refused: `That file cannot export video: ${c.problem}.` };
    await ctx.settings.write({ ffmpegPath: c.path });
    await tools(true); await broadcast(); return { ok: true, label: `FFmpeg ${c.version}` };
  });
  ipc.handle('export:start', async (_e, { profiles, quality }) => {
    if (!Array.isArray(profiles) || !profiles.length || !['draft', 'standard', 'high'].includes(quality)) throw new Error('bad export request');
    return exporter.start(profiles.map(id), quality);
  });
  ipc.handle('export:cancel', () => exporter.cancel());
  ipc.handle('render:reveal', (_e, renderId) => { if (/^R-[\w-]+$/.test(renderId)) shell.showItemInFolder(join(root, 'renders', renderId, 'output.mp4')); return true; });
  handleWrite('edit:undo', async () => { const r = await history.undo(root); await rebuild('undo'); return r; });
  handleWrite('edit:redo', async () => { const r = await history.redo(root); await rebuild('redo'); return r; });
  handleWrite('proposal:decide', async (_e, { dir, state: s, note, resolveCommentIds }) => {
    if (!['approved', 'passed', 'note'].includes(s)) throw new Error('bad decision');
    const p = (await listProposals(root)).find((x) => x.dir === id(dir));
    if (!p?.proposal) throw new Error('proposal missing or invalid');
    let r;
    if (s === 'approved' && p.proposal.schemaVersion === 2) {
      // Id-addressed: apply through the operations engine; it is one undoable step.
      const ops = [...p.proposal.changes];
      if (Array.isArray(resolveCommentIds) && resolveCommentIds.length) ops.push({ op: 'setCommentStatus', ids: resolveCommentIds.map(id), status: 'resolved', at: now() });
      const res = await runOps(root, ops, { force: true, writer: 'app:proposal', validateOps: false });
      if (res.refused) return { refused: `Cannot apply: ${res.refused}` };
      history.push({ label: `Approve proposal "${p.proposal.title}"`, ops, before: res.before, revisionsAfter: res.revisions });
      const decision = { schemaVersion: 1, proposalId: p.proposal.id, state: 'approved', note: str(note, 2000), at: now(), appliedRevisions: res.revisions };
      await atomicWrite(join(root, 'agent', 'proposals', dir, 'decision.json'), JSON.stringify(decision, null, 2) + '\n');
      await appendActivity(root, { actor: 'app', event: 'proposal_approved', proposalId: p.proposal.id, detail: p.proposal.title });
      r = { decision, notes: res.notes };
    } else {
      r = await decideProposal(root, dir, s, str(note, 2000));
      if (r.decision?.appliedRevisions) history.noteAndSave(r.decision.appliedRevisions);
      if (s === 'approved' && r.decision && Array.isArray(resolveCommentIds) && resolveCommentIds.length) {
        const res = await runOps(root, [{ op: 'setCommentStatus', ids: resolveCommentIds.map(id), status: 'resolved', at: now() }]);
        history.noteAndSave(res.revisions);
      }
    }
    await rebuild('decision');
    return r;
  });
  handleWrite('task:review', async (_e, { taskId, state: s, note }) => { if (!['accepted', 'changes_requested'].includes(s)) throw new Error('bad review'); const r = await reviewTask(root, id(taskId), s, str(note)); await rebuild('app-save'); return r; });
  // ---------- Creative brief (shared file: the user writes it, Claude Code reads it) ----------
  handleWrite('brief:save', async (_e, text) => {
    if (typeof text !== 'string' || text.length > 20000) throw new Error('bad brief');
    await atomicWrite(join(root, 'brief/creative-brief.md'), text);
    await appendActivity(root, { actor: 'app', event: 'brief_saved', detail: `${text.length} characters` });
    await broadcast(); return { ok: true };
  });

  // ---------- Library: copy an item into the project (never link out), then add it with an operation ----------
  ipc.handle('library:get', async () => ctx.home.library());
  const has = async (p) => { try { await access(p); return true; } catch { return false; } };
  handleWrite('library:use', async (_e, req) => {
    const lib = await ctx.home.library();
    const studio = ctx.home.studioDir;
    const stamp = Date.now().toString(36);
    if (req?.kind === 'sound') {
      const pack = lib.sounds.find((p) => p.files.some((f) => f.rel === req.rel));
      if (!pack) return { refused: 'That sound is not in the Library.' };
      const sid = id(req.sceneId); const sc = lastValid['storyboard/scenes.json'].scenes.find((x) => x.id === sid);
      if (!sc) return { refused: 'Select a scene first.' };
      const file = req.rel.split('/').pop();
      const rel = `assets/library/sounds/${pack.id}/${file}`;
      if (!(await has(join(root, rel)))) {
        markSelf(rel); markSelf(`${rel}.source.json`);
        await mkdir(join(root, 'assets/library/sounds', pack.id), { recursive: true });
        await cp(join(studio, req.rel), join(root, rel));
        await writeFile(join(root, `${rel}.source.json`), JSON.stringify({ schemaVersion: 1, from: req.rel, pack: pack.title, creator: pack.creator, license: pack.license, licenseUrl: pack.licenseUrl,
          attributionRequired: pack.attributionRequired, attribution: pack.attribution, pageUrl: pack.pageUrl, copiedAt: new Date().toISOString() }, null, 2) + '\n');
      }
      const fps = lastValid['project.json'].fps;
      const dur = Math.max(6, Math.min(sc.durationFrames, Math.round((Number(req.seconds) || 1) * fps)));
      const ops = [];
      if (!lastValid['edit/timeline.json'].tracks.some((t) => t.id === 't-sfx')) ops.push({ op: 'addTrack', track: { id: 't-sfx', kind: 'audio', name: 'Sound effects', scope: 'scene' } });
      ops.push({ op: 'addClip', clip: { id: `c-sfx-${stamp}`, trackId: 't-sfx', sceneId: sid, startFrame: Math.max(0, Math.min(sc.durationFrames - 6, int(req.atFrame ?? 0))), durationFrames: dur, inFrame: 0,
        source: { kind: 'media', path: rel }, props: { volume: 0.9 } } });
      const r = await edit(`Add sound ${file} to ${sc.title}`, ops, { 'edit/timeline.json': lastValid['edit/timeline.json'].revision });
      if (r.ok) await appendActivity(root, { actor: 'app', event: 'library_used', detail: `${pack.title} · ${file} → ${sc.title} (${pack.license}${pack.attributionRequired ? ', credit required' : ''})` });
      return { ...r, attribution: pack.attributionRequired ? pack.attribution : null };
    }
    if (req?.kind === 'motion') {
      const item = lib.motion.find((m) => m.id === req.itemId);
      if (!item) return { refused: 'That motion item is not in the Library.' };
      const kitId = lastValid['brand/brand-kit.json'].id;
      if (item.brand?.scope === 'brand' && item.brand.brandKitId !== kitId) return { refused: `${item.title} belongs to the ${item.brand.brandKitName ?? item.brand.brandKitId} brand kit. This project uses ${lastValid['brand/brand-kit.json'].name}.` };
      const scenes = lastValid['storyboard/scenes.json'].scenes;
      const after = scenes.findIndex((x) => x.id === req.afterSceneId);
      const newId = `s-${item.id.slice(0, 30)}-${stamp}`.replace(/[^\w-]/g, '');
      const dir = `scenes/${newId}`;
      await mkdir(join(root, dir), { recursive: true });
      // Ids get a per-scene suffix so two copies in one composition never share clip paths or gradients. Geometry is unchanged.
      let html = await readFile(join(studio, item.fragment), 'utf8');
      for (const m of new Set([...html.matchAll(/id="([^"]+)"/g)].map((x) => x[1]))) html = html.split(`id="${m}"`).join(`id="${m}-${stamp}"`).split(`url(#${m})`).join(`url(#${m}-${stamp})`).split(`href="#${m}"`).join(`href="#${m}-${stamp}"`);
      markSelf(`${dir}/scene.html`); markSelf(`${dir}/source.json`);
      await writeFile(join(root, dir, 'scene.html'), html);
      await writeFile(join(root, dir, 'source.json'), JSON.stringify({ schemaVersion: 1, item: item.id, version: item.version, from: item.dir, title: item.title, license: item.license, copiedAt: new Date().toISOString() }, null, 2) + '\n');
      const fps = lastValid['project.json'].fps;
      const frames = Math.max(6, Math.round((item.durationSeconds ?? 3) * fps) + Math.round(fps / 2)); // half a second of hold after the motion
      return edit(`Add ${item.title}`, [{ op: 'addScene', atIndex: after < 0 ? scenes.length : after + 1, scene: { id: newId, title: item.title.replace(/^.*· /, ''), role: item.type === 'logo-sting' ? 'brand' : 'scene',
        objective: item.useWhen ?? '', direction: item.summary ?? '', durationFrames: frames, composition: { kind: 'scene-html', path: `${dir}/scene.html` }, origin: { kind: 'library', id: item.id, title: item.title } } }], scenesRev(lastValid['storyboard/scenes.json'].revision));
    }
    throw new Error('bad library request');
  });

  ipc.handle('scene:seen', (_e, sceneId) => { touchedOnDisk.delete(id(sceneId)); return broadcast(); });
  // ---------- Project menu: open the folder in Terminal (for Claude Code) or Finder; rename ----------
  ipc.handle('project:terminal', async () => { const { execFile } = await import('node:child_process'); execFile('open', ['-a', 'Terminal', root]); return { ok: true }; });
  ipc.handle('project:reveal', () => { shell.openPath(root); return { ok: true }; });
  handleWrite('project:rename', async (_e, name) => {
    const n = str(name, 80)?.trim();
    if (!n) return { refused: 'Give the project a name.' };
    const file = join(root, 'project.json');
    const doc = JSON.parse(await readFile(file, 'utf8'));
    if (doc.revision !== lastValid['project.json'].revision) return { conflict: 'project.json changed on disk. Nothing was saved.' };
    const old = doc.name; doc.name = n; doc.revision += 1; doc.updatedBy = 'app';
    history.noteAndSave({ 'project.json': doc.revision });
    await atomicWrite(file, JSON.stringify(doc, null, 2) + '\n');
    await writeClaudeMd(root, n);
    await appendActivity(root, { actor: 'app', event: 'project_renamed', detail: `${old} → ${n}` });
    await rebuild('app-save');
    return { ok: true };
  });
  ipc.handle('file:reveal', (_e, rel) => { const p = resolve(root, String(rel)); if (p.startsWith(root)) shell.showItemInFolder(p); return true; });
  ipc.handle('profile:set', async (_e, pid) => { if (lastValid['project.json'].profiles.some((p) => p.id === pid)) { profileId = pid; await rebuild('profile'); } return profileId; });
  ipc.on('preview:ready', (_e, info) => events.push({ at: performance.now(), kind: 'preview-ready', info }));
  ipc.on('preview:metric', (_e, m) => events.push({ at: performance.now(), kind: 'metric', ...m }));

  // ---------- Open ----------
  await history.load();
  await writeClaudeMd(root, JSON.parse(await readFile(join(root, 'project.json'), 'utf8')).name);
  await rebuild('open');
  const stopWatch = watchProject(root, async (paths) => {
    if (disposed) return;
    events.push({ at: performance.now(), kind: 'fs', paths });
    const outside = await outsideChanges(paths);
    if (outside.length) rebuild('external', outside);
  });

  /** comp://<host>/… → folder. local = preview; p-<proposal>; b-<task>; e-<render>; renders; previews. */
  const compDir = (h = 'local') => (h.startsWith('p-') ? proposalDir(h.slice(2)) : h.startsWith('b-') ? beforeDir(h.slice(2).toUpperCase()) : h.startsWith('e-') ? join(root, 'generated', 'export', h.slice(2))
    : h === 'renders' ? join(root, 'renders') : h === 'previews' ? join(root, 'generated', 'previews') : previewDir());

  async function dispose() {
    disposed = true; thumbJob++;
    stopWatch?.();
    if (exporter.busy()) await exporter.cancel().catch(() => {});
    await rebuildChain.catch(() => {});
    ipc.removeAll();
  }

  return { root, events, fullState, broadcast, compDir, dispose, name: () => lastValid?.['project.json'].name ?? root,
    // Command line export (vs export): the same exporter and checks as the Export sheet.
    exportStart: (profiles, quality) => exporter.start(profiles, quality) };
}

// Local export: compile the same composition as the preview, render it in a utility process,
// then validate the file and compare it with the preview. Everything stays in <project>/renders/.
import { utilityProcess } from 'electron';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWrite, appendActivity } from './store.mjs';
import { Render } from '../shared/schema.mjs';

const workerPath = fileURLToPath(new URL('./render-worker.mjs', import.meta.url));
const run = (bin, args) => new Promise((res) => execFile(bin, args, { timeout: 120000, maxBuffer: 32 << 20 }, (err, stdout, stderr) => res({ err, stdout: String(stdout), stderr: String(stderr) })));
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/**
 * deps: { root, data(): current valid data, sceneWindows, compile(profileId, outDir, data), captureFrames(compDir, profile, frames) -> Buffer[],
 *         tools(): detected tools, onUpdate(): broadcast }
 */
export function createExporter(deps) {
  let queue = []; let active = null; // active = { id, profile, percent, stage, child, cancelled }
  const dirOf = (id) => join(deps.root, 'renders', id);
  const save = async (rec) => { Render.parse(rec); await atomicWrite(join(dirOf(rec.id), 'render.json'), JSON.stringify(rec, null, 2) + '\n'); };

  async function start(profileIds, quality) {
    const tools = await deps.tools();
    if (!tools.ready) return { refused: 'Export needs FFmpeg and the render browser. Open Export to see what is missing.' };
    const data = deps.data();
    // Video under a scene's graphics (layer "under") is footage too: it is re-encoded, so it gets the footage threshold.
    const hasVideoUnder = (d, sceneId) => (d['edit/timeline.json']?.clips ?? []).some((c) => c.sceneId === sceneId && c.source?.kind === 'media' && c.props?.layer === 'under');
    const ids = [];
    for (const pid of profileIds) {
      const profile = data['project.json'].profiles.find((p) => p.id === pid);
      if (!profile) continue;
      const id = `R-${stamp()}-${pid}`;
      const wins = deps.sceneWindows(data['storyboard/scenes.json'].scenes);
      const rec = { schemaVersion: 1, id, profile: pid, profileLabel: profile.label, quality, status: 'queued', createdAt: new Date().toISOString(),
        basedOn: Object.fromEntries(Object.entries(data).filter(([, v]) => typeof v.revision === 'number').map(([k, v]) => [k, v.revision])),
        width: profile.width, height: profile.height, fps: data['project.json'].fps, frames: wins.at(-1).end, output: 'output.mp4' };
      await mkdir(dirOf(id), { recursive: true });
      await save(rec);
      // Compile now, so the render matches the project as it was when you pressed Export.
      const compDir = join(deps.root, 'generated', 'export', id.toLowerCase()); // served as comp://e-<id> (hosts are lower case)
      // A project that does not compile (for example a motion time outside its scene) is not exported: say why.
      try { await deps.compile(pid, compDir, data); } catch (e) {
        const why = e.errors?.length ? `${e.errors[0].file}: ${e.errors[0].message}${e.errors.length > 1 ? ` (and ${e.errors.length - 1} more)` : ''}` : String(e.message ?? e);
        Object.assign(rec, { status: 'failed', finishedAt: new Date().toISOString(), error: `The project has errors. ${why}`.slice(0, 600) }); await save(rec);
        await appendActivity(deps.root, { actor: 'app', event: 'export_failed', detail: `${profile.label} · ${rec.error}` });
        deps.onUpdate();
        return { refused: `Export stopped: ${why}`, ids };
      }
      queue.push({ rec, compDir, tools, sceneFrames: wins.map((w) => ({ sceneId: w.scene.id, title: w.scene.title, footage: w.scene.composition.kind === 'media' || hasVideoUnder(data, w.scene.id), frame: w.start + Math.floor((w.end - w.start) * 0.7) })) });
      ids.push(id);
      await appendActivity(deps.root, { actor: 'app', event: 'export_queued', detail: `${profile.label} · ${quality}` });
    }
    if (!active) void next();
    deps.onUpdate();
    return { ids };
  }

  async function next() {
    const item = queue.shift(); if (!item) { active = null; deps.onUpdate(); return; }
    const { rec, compDir, tools } = item;
    active = { id: rec.id, profile: rec.profile, percent: 0, stage: 'starting', cancelled: false };
    rec.status = 'rendering'; rec.startedAt = new Date().toISOString(); await save(rec); deps.onUpdate();
    const child = utilityProcess.fork(workerPath, [], { serviceName: 'Creative Studio export', stdio: 'pipe', env: { ...process.env,
      HYPERFRAMES_FFMPEG_PATH: tools.ffmpeg.path, HYPERFRAMES_FFPROBE_PATH: tools.ffprobe.path, PRODUCER_HEADLESS_SHELL_PATH: tools.browser.path } });
    active.child = child;
    const result = await new Promise((resolve) => {
      let lastSent = 0;
      child.on('message', (m) => {
        if (m.type === 'progress') { active.percent = m.percent; active.stage = m.stage; if (Date.now() - lastSent > 250) { lastSent = Date.now(); deps.onUpdate(); } }
        else resolve(m);
      });
      child.on('exit', (code) => resolve({ type: active.cancelled ? 'cancelled' : 'error', message: `export process exited (${code})` }));
      child.postMessage({ type: 'start', compDir, outFile: join(dirOf(rec.id), rec.output), fps: rec.fps, quality: rec.quality });
    });
    if (result.type === 'done') {
      rec.status = 'validating'; rec.renderSeconds = +result.seconds.toFixed(1); await save(rec); active.stage = 'checking the file'; deps.onUpdate();
      try { rec.validation = await validate(item); rec.sheet = 'sheet.png'; rec.status = 'complete'; }
      catch (e) { rec.status = 'failed'; rec.error = `Validation failed: ${String(e.message ?? e).slice(0, 300)}`; }
    } else if (result.type === 'cancelled' || active.cancelled) {
      rec.status = 'cancelled'; await rm(join(dirOf(rec.id), rec.output), { force: true });
    } else { rec.status = 'failed'; rec.error = result.message; }
    rec.finishedAt = new Date().toISOString();
    await save(rec);
    await appendActivity(deps.root, { actor: 'app', event: `export_${rec.status}`, detail: `${rec.profileLabel}${rec.validation ? ` · checks ${rec.validation.passed}/${rec.validation.total}` : ''}${rec.error ? ` · ${rec.error}` : ''}` });
    await rm(compDir, { recursive: true, force: true });
    active = null; deps.onUpdate();
    void next();
  }

  async function cancel() {
    const cancelledQueued = queue.length; for (const q of queue) { q.rec.status = 'cancelled'; q.rec.finishedAt = new Date().toISOString(); await save(q.rec); } queue = [];
    if (active?.child) { active.cancelled = true; active.child.postMessage({ type: 'cancel' }); setTimeout(() => { try { active?.child?.kill(); } catch { /* gone */ } }, 4000); }
    deps.onUpdate();
    return { cancelled: (active ? 1 : 0) + cancelledQueued };
  }

  /** File checks, loudness, a contact sheet (one frame per scene), and SSIM against the preview at the same frames. */
  async function validate({ rec, compDir, tools, sceneFrames }) {
    const dir = dirOf(rec.id); const file = join(dir, rec.output); const ff = tools.ffmpeg.path; const fp = tools.ffprobe.path;
    const probe = JSON.parse((await run(fp, ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file])).stdout);
    const v = probe.streams.find((s) => s.codec_type === 'video'); const a = probe.streams.find((s) => s.codec_type === 'audio');
    const [n, d] = v.r_frame_rate.split('/').map(Number);
    const ebur = (await run(ff, ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'])).stderr;
    const tail = ebur.slice(ebur.lastIndexOf('Summary:'));
    const lufs = +(/I:\s+(-?[\d.]+) LUFS/.exec(tail)?.[1] ?? NaN); const peak = +(/Peak:\s+(-?[\d.]+) dBFS/.exec(tail)?.[1] ?? NaN);
    const expectAudio = deps.data()['edit/timeline.json'].clips.some((c) => c.source.kind === 'media' && /\.(m4a|mp3|wav|aac)$/i.test(c.source.path));
    const checks = [
      { name: 'Size', pass: v.width === rec.width && v.height === rec.height, detail: `${v.width}×${v.height} (expected ${rec.width}×${rec.height})` },
      { name: 'Frame rate', pass: Math.abs(n / d - rec.fps) < 1e-6, detail: `${+(n / d).toFixed(3)} fps` },
      { name: 'Frames', pass: Math.abs(+v.nb_read_frames - rec.frames) <= 1, detail: `${v.nb_read_frames} of ${rec.frames}` },
      { name: 'Video codec', pass: v.codec_name === 'h264' && v.pix_fmt === 'yuv420p', detail: `${v.codec_name} ${v.pix_fmt}` },
      { name: 'Audio', pass: expectAudio ? a?.codec_name === 'aac' : true, detail: a ? `${a.codec_name} ${a.channels} ch ${a.sample_rate} Hz` : 'none' },
      { name: 'Duration', pass: Math.abs(+probe.format.duration - rec.frames / rec.fps) <= 1.5 / rec.fps, detail: `${(+probe.format.duration).toFixed(3)} s` },
      { name: 'Loudness', pass: !a || (Number.isFinite(peak) ? peak <= -1 : true), detail: a ? `${lufs} LUFS integrated, ${peak} dBFS true peak` : 'no audio' },
    ];
    // Contact sheet and preview match at each scene's key frame.
    const check = join(dir, 'check'); await mkdir(check, { recursive: true });
    const frames = sceneFrames.map((s) => s.frame);
    const previews = await deps.captureFrames(compDir, rec.profile, frames);
    const match = [];
    for (const [i, s] of sceneFrames.entries()) {
      const ex = join(check, `export-${s.frame}.png`); const pv = join(check, `preview-${s.frame}.png`);
      await run(ff, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vf', `select=eq(n\\,${s.frame})`, '-vsync', '0', '-frames:v', '1', ex]);
      await writeFile(pv, previews[i]);
      const ss = (await run(ff, ['-hide_banner', '-nostats', '-i', ex, '-i', pv, '-lavfi', 'ssim', '-f', 'null', '-'])).stderr;
      // Measured: a wrong frame or missing layer scores ~0.71; resampled footage (16:9 cover of 9:16 source) scores ~0.94.
      const min = s.footage ? 0.9 : 0.95;
      const ssim = +(/All:([\d.]+)/.exec(ss)?.[1] ?? 0);
      match.push({ sceneId: s.sceneId, title: s.title, frame: s.frame, ssim, min, footage: s.footage, pass: ssim >= min });
    }
    checks.push({ name: 'Matches the preview', pass: match.every((m) => m.pass), detail: match.map((m) => `${m.title} ${m.ssim.toFixed(3)}${m.footage ? ' (footage, min 0.90)' : ''}`).join(' · ') });
    const scaleH = rec.height > rec.width ? 480 : 270;
    await run(ff, ['-hide_banner', '-loglevel', 'error', '-y', ...frames.flatMap((f) => ['-i', join(check, `export-${f}.png`)]),
      '-filter_complex', `${frames.map((_, i) => `[${i}:v]scale=-2:${scaleH}[s${i}]`).join(';')};${frames.map((_, i) => `[s${i}]`).join('')}hstack=inputs=${frames.length}`, join(dir, 'sheet.png')]);
    const bytes = (await stat(file)).size;
    const validation = { checks, match, bytes, passed: checks.filter((c) => c.pass).length, total: checks.length, pass: checks.every((c) => c.pass) };
    await writeFile(join(dir, 'validation.json'), JSON.stringify(validation, null, 2) + '\n');
    return { passed: validation.passed, total: validation.total, pass: validation.pass };
  }

  async function list() {
    const out = [];
    for (const id of (await readdir(join(deps.root, 'renders')).catch(() => [])).sort().reverse()) {
      try {
        const rec = Render.parse(JSON.parse(await readFile(join(dirOf(id), 'render.json'), 'utf8')));
        let validation = null; try { validation = JSON.parse(await readFile(join(dirOf(id), 'validation.json'), 'utf8')); } catch { /* not yet */ }
        out.push({ ...rec, validationDetail: validation, live: active?.id === id ? { percent: active.percent, stage: active.stage } : null });
      } catch { /* not a render folder */ }
    }
    return out;
  }

  return { start, cancel, list, busy: () => Boolean(active) || queue.length > 0 };
}

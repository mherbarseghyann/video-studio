// Command line mode (`vs`, or `electron src/main/main.mjs --cli <command> …`): the same project code as the app, run offscreen.
// Every command prints one line `VS_RESULT <json>` on stdout and exits 0 (ok) or 1 (failed). Chromium log lines may surround it.
//
//   vs status   [--project <dir>]                 tools, Studio folder, and the project's state and renders
//   vs validate --project <dir>                   load + compile every format; motion and file errors
//   vs export   --project <dir> [--profile vertical,horizontal,portrait] [--quality draft|standard|high]
//   vs new      --name <name> --kit <brandKitId> [--formats vertical,horizontal,portrait] [--dir <folder>]
//   vs frames   --project <dir> --at <frame,frame,…> --out <dir> [--profile <id>]   full-size preview frames as PNG
//   vs open     --project <dir>                   open the project in the app window (starts the app if needed)
import { BrowserWindow } from 'electron';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { loadProject, compileProject } from './project.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const list = (v, d) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : d);

export async function runCli(cmd, { arg, openProject, session, tools, home, studioDir, shared, version }) {
  const project = arg('--project') ? resolve(arg('--project')) : null;
  const need = () => { if (!project) throw new Error('--project <dir> is required'); };
  switch (cmd) {
    case 'status': {
      const t = await tools(true);
      const out = { version, studioDir, tools: { ready: t.ready, ffmpeg: t.ffmpeg, ffprobe: t.ffprobe, browser: t.browser } };
      if (project) {
        const { data, errors } = await loadProject(project);
        out.project = { root: project, errors, name: data['project.json']?.name, fps: data['project.json']?.fps, profiles: data['project.json']?.profiles.map((p) => p.id),
          scenes: data['storyboard/scenes.json']?.scenes.map((s) => ({ id: s.id, title: s.title, frames: s.durationFrames, status: s.status })) };
        if (!errors.length) { await openProject(project); const st = await session().fullState(); out.project.errors = st.errors; out.project.totalFrames = st.totalFrames; out.project.renders = st.renders.map(slimRender); }
      }
      return { ok: true, ...out };
    }
    case 'validate': {
      need();
      const { data, errors } = await loadProject(project);
      if (errors.length) return { ok: false, errors };
      const results = [];
      for (const p of data['project.json'].profiles) {
        const dir = join(tmpdir(), `vs-validate-${Date.now()}-${p.id}`);
        try { const c = await compileProject(project, p.id, dir, data); results.push({ profile: p.id, ok: true, frames: c.totalFrames, cues: c.cues }); }
        catch (e) { results.push({ profile: p.id, ok: false, errors: e.errors ?? [{ file: '?', message: String(e.message ?? e) }] }); }
        await rm(dir, { recursive: true, force: true });
      }
      return { ok: results.every((r) => r.ok), profiles: results };
    }
    case 'export': {
      need();
      const t = await tools(true);
      if (!t.ready) return { ok: false, error: 'Export needs FFmpeg, ffprobe and the render browser.', tools: { ffmpeg: t.ffmpeg, ffprobe: t.ffprobe, browser: t.browser } };
      await openProject(project);
      const S = session(); const st0 = await S.fullState();
      if (st0.errors.length) return { ok: false, errors: st0.errors };
      const profiles = list(arg('--profile'), [st0.project.profiles[0].id]);
      const quality = arg('--quality') ?? 'high';
      const r = await S.exportStart(profiles, quality);
      if (r.refused) return { ok: false, error: r.refused };
      const ids = new Set(r.ids);
      for (;;) { // a render runs in a utility process; wait for every one to finish
        const rs = (await S.fullState()).renders.filter((x) => ids.has(x.id));
        if (rs.length === ids.size && rs.every((x) => ['complete', 'failed', 'cancelled'].includes(x.status))) {
          return { ok: rs.every((x) => x.status === 'complete' && x.validation?.pass), renders: rs.map((x) => ({ ...slimRender(x), file: join(project, 'renders', x.id, 'output.mp4') })) };
        }
        await sleep(500);
      }
    }
    case 'new': {
      const name = arg('--name');
      if (!name) throw new Error('--name <name> is required');
      await home.ensure();
      const kits = await home.brandKits();
      const choices = kits.filter((k) => k.kit).map((k) => ({ id: k.id, name: k.kit.name }));
      // Never guess a brand: another client's kit would copy their logos and fonts into this project.
      const kitId = arg('--kit');
      if (!kitId) return { ok: false, error: 'Choose a brand kit with --kit <id>: the person\'s own brand, or a neutral kit.', kits: choices };
      const r = await home.createProject({ name, kitId, profiles: list(arg('--formats'), ['vertical']), dir: arg('--dir') ? resolve(arg('--dir')) : undefined });
      return r.ok ? { ok: true, path: r.path, kit: choices.find((k) => k.id === kitId) } : { ok: false, error: r.refused, kits: choices };
    }
    case 'frames': {
      need();
      const at = list(arg('--at'), []).map(Number).filter(Number.isFinite);
      const out = arg('--out') ? resolve(arg('--out')) : null;
      if (!at.length || !out) throw new Error('--at <frames> and --out <dir> are required');
      await openProject(project);
      const st = await session().fullState();
      if (st.errors.length) return { ok: false, errors: st.errors };
      const pid = arg('--profile');
      if (pid && pid !== st.profile.id) throw new Error(`--profile ${pid}: frames render the active profile (${st.profile.id}); switch it in the project first`);
      // Its own offscreen window: the session's thumbnail window may be busy.
      const w = new BrowserWindow({ show: false, width: st.profile.width, height: st.profile.height, useContentSize: true, enableLargerThanScreen: true,
        webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
      w.webContents.setFrameRate(30);
      await w.loadURL(`comp://local/index.html?engine=lcs&cli=${Date.now()}`);
      await w.webContents.executeJavaScript('window.__lcs.ready()');
      await mkdir(out, { recursive: true });
      const files = [];
      for (const f of at) {
        await w.webContents.executeJavaScript(`window.__lcs.seek(${Math.max(0, Math.min(st.totalFrames - 1, f | 0))})`); await sleep(120);
        const file = join(out, `frame-${String(f).padStart(5, '0')}.png`);
        await writeFile(file, (await w.webContents.capturePage()).toPNG()); files.push(file);
      }
      w.destroy();
      return { ok: true, files };
    }
    default:
      throw new Error(`unknown command "${cmd}" (status, validate, export, new, frames, open)`);
  }
}

const slimRender = (r) => ({ id: r.id, profile: r.profile, status: r.status, quality: r.quality, seconds: r.renderSeconds, error: r.error,
  checks: r.validationDetail?.checks?.map((c) => ({ name: c.name, pass: c.pass, detail: c.detail })), pass: r.validation?.pass ?? null });


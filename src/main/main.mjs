// Creative Studio app shell. One window shows Home (Projects, Library, Brand Kits) or one open project (a ProjectSession).
// Usage: electron src/main/main.mjs [--project <dir>] [--studio <dir>] [--harness <results.json> --suite <name> --shots <dir>] [--live-shots <dir>]
//        electron src/main/main.mjs --cli <status|validate|export|new|frames> … (see cli.mjs; bin/vs wraps this)
import { app, BrowserWindow, ipcMain, clipboard, dialog, shell } from 'electron';
import { detectTools, settingsStore, videoStudioConfig } from './tools.mjs';
import { resolve, join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile, appendFile } from 'node:fs/promises';
import { registerSchemes, serveFolder, blockNetwork, quietChromium, COMPOSITION_CSP, UI_CSP, LIBRARY_CSP } from './protocol.mjs';
import { openSession } from './session.mjs';
import { createHome } from './home.mjs';
import { runCli } from './cli.mjs';
import { readFileSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const startProject = arg('--project') ? resolve(arg('--project')) : null;
const harnessOut = arg('--harness');
const liveShots = arg('--live-shots');
const harness = Boolean(harnessOut);
// Command line mode: offscreen, no app window, its own app data (so it runs beside an open app window), one JSON result line.
const cli = arg('--cli');
const offscreen = harness || Boolean(liveShots) || Boolean(cli);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

quietChromium(app);
registerSchemes(['app', 'comp', 'lib']);
// One app window at a time: a second launch focuses the running one (tests run side by side, so they are exempt).
// The app's settings (Studio folder, tool paths) always come from the app's own data, also in command line mode.
const appUserData = app.getPath('userData');
if (cli) { app.setPath('userData', join(app.getPath('appData'), 'Creative Studio CLI')); app.dock?.hide(); }
// A second launch hands its project (already an absolute path) to the running window as data: Chromium adds its own
// switches to the forwarded argv, and a relative path would resolve against the wrong folder.
if (!harness && !cli && !app.requestSingleInstanceLock({ project: startProject })) app.exit(0);
// A second launch focuses the running window; with --project it also opens that project there (`vs open`).
app.on('second-instance', (_e, _argv, _cwd, data) => {
  if (data?.project) void openProject(data.project).catch((err) => console.error('[open]', err));
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
});
// Test runs get their own app data (settings, recent projects, window storage), so they never change the user's app.
if (harness) app.setPath('userData', resolve(arg('--user-data') ?? 'out.nosync/test-userdata'));

let win;
const shared = { thumbWin: null, checkWin: null }; // offscreen windows live as long as the app (re-creating them is fragile)
let S = null; // the open ProjectSession, or null on Home
const events = [];

// ---------- App-level settings and tools ----------
const settings = settingsStore(harness ? app.getPath('userData') : appUserData);
let toolsCache = null;
const tools = async (fresh = false) => { if (fresh || !toolsCache) toolsCache = await detectTools(settings); return toolsCache; };
// The Studio folder: --studio, the app's setting, the video-editor config (~/.video-studio/config.json), then ~/Creative Studio.
const studioDir = resolve(arg('--studio') ?? (await settings.read()).studioDir ?? (await videoStudioConfig()).studioDir ?? join(homedir(), 'Creative Studio'));
const home = createHome({ studioDir, userData: app.getPath('userData') });
// Brainstorm and Storyboard are hidden unless settings.json has "planningStages": true. Test runs keep them (the suites walk through them).
const planningStages = process.env.LCS_PLANNING ? process.env.LCS_PLANNING === '1' : harness || (await settings.read()).planningStages === true;

// ---------- Session-scoped IPC: handlers a session registers are removed when it closes ----------
function sessionIpc() {
  const channels = []; const listeners = [];
  return {
    handle(ch, fn) { ipcMain.handle(ch, fn); channels.push(ch); },
    on(ch, fn) { ipcMain.on(ch, fn); listeners.push([ch, fn]); },
    removeAll() { for (const ch of channels) ipcMain.removeHandler(ch); for (const [ch, fn] of listeners) ipcMain.off(ch, fn); },
  };
}

async function sendState() { if (win && !win.isDestroyed()) win.webContents.send('state', S ? await S.fullState() : homeState()); }
const homeState = () => ({ ready: false, home: true, studioDir, errors: [] });

let switching = Promise.resolve();
function openProject(root) {
  switching = switching.then(async () => {
    if (S) { await S.dispose(); S = null; }
    S = await openSession(root, { getWin: () => win, shared, ipc: sessionIpc(), tools, toolsCache: () => toolsCache, settings, home, planningStages });
    if (!harness) await home.touchRecent(root, S.name()); // test runs never touch the user's recent list
    await sendState();
    return { ok: true };
  });
  return switching;
}
function closeProject() {
  switching = switching.then(async () => { if (S) { await S.dispose(); S = null; } await sendState(); return { ok: true }; });
  return switching;
}

// ---------- App-level IPC ----------
ipcMain.handle('state:get', () => (S ? S.fullState() : homeState()));
ipcMain.handle('clipboard:write', (_e, text) => { clipboard.writeText(String(text).slice(0, 2000)); return true; });
ipcMain.handle('home:get', async () => { await home.ensure(); return { studioDir, projects: await home.listProjects(), library: await home.library(), brandKits: await home.brandKits(), tools: toolsCache }; });
ipcMain.handle('home:open', async (_e, path) => {
  if (typeof path !== 'string') throw new Error('bad path');
  try { return await openProject(resolve(path)); } catch (e) { S = null; await sendState(); return { refused: `Could not open this project: ${String(e.message ?? e).slice(0, 200)}` }; }
});
ipcMain.handle('home:openFolder', async () => {
  const pick = await dialog.showOpenDialog(win, { title: 'Open a project folder', properties: ['openDirectory'] });
  if (pick.canceled || !pick.filePaths[0]) return { canceled: true };
  try { return await openProject(pick.filePaths[0]); } catch (e) { S = null; await sendState(); return { refused: `That folder is not a Creative Studio project: ${String(e.message ?? e).slice(0, 200)}` }; }
});
ipcMain.handle('home:close', () => closeProject());
ipcMain.handle('home:create', async (_e, { name, kitId, profiles }) => {
  if (typeof name !== 'string' || !name.trim() || name.length > 80) return { refused: 'Give the project a name.' };
  const r = await home.createProject({ name, kitId: String(kitId ?? ''), profiles: Array.isArray(profiles) ? profiles.map(String) : ['vertical'] });
  if (r.ok) await openProject(r.path);
  return r;
});
ipcMain.handle('home:import', async (_e, path) => {
  let src = typeof path === 'string' ? path : null;
  if (!src) {
    const pick = await dialog.showOpenDialog(win, { title: 'Import into the Studio folder', message: 'Choose a brand kit folder, a sound collection (with LICENSES.csv) or a folder of motion items.', properties: ['openDirectory'] });
    if (pick.canceled || !pick.filePaths[0]) return { canceled: true };
    src = pick.filePaths[0];
  }
  return home.importFolder(resolve(src));
});
ipcMain.handle('home:reveal', (_e, rel) => { const p = resolve(studioDir, String(rel ?? '')); if (p.startsWith(studioDir)) shell.showItemInFolder(p); return true; });

app.whenReady().then(async () => {
  serveFolder('app', () => join(here, '../../dist/ui'), { csp: UI_CSP });
  serveFolder('comp', (url) => (S ? S.compDir(url?.hostname ?? 'local') : join(here, '../../dist/ui/none')), { csp: COMPOSITION_CSP, cors: true });
  // lib://studio/... = the Studio folder (Library previews, brand kit logos), read-only.
  // lib://shared/ = the pure shared modules (motion verbs, time expressions), so Library previews expand motion like the compiler.
  serveFolder('lib', (url) => (url?.hostname === 'runtime' ? join(here, '../runtime') : url?.hostname === 'shared' ? join(here, '../shared') : studioDir), { csp: LIBRARY_CSP, cors: true });
  const blocked = blockNetwork(['app', 'comp', 'lib']);
  await tools(true);
  shared.thumbWin = new BrowserWindow({ show: false, width: 1080, height: 1920, useContentSize: true, enableLargerThanScreen: true,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  shared.thumbWin.webContents.setFrameRate(30);
  if (cli) {
    const version = JSON.parse(readFileSync(join(here, '../../package.json'), 'utf8')).version;
    let result;
    try { result = await runCli(cli, { arg, openProject, session: () => S, tools, home, studioDir, shared, version }); }
    catch (e) { result = { ok: false, error: String(e.message ?? e) }; }
    try { if (S) await S.dispose(); } catch { /* exiting */ }
    process.stdout.write(`\nVS_RESULT ${JSON.stringify(result)}\n`);
    app.exit(result.ok ? 0 : 1);
    return;
  }
  if (startProject) await openProject(startProject);
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 700, show: !offscreen, backgroundColor: '#111214', title: 'Creative Studio',
    webPreferences: { preload: join(here, '../preload/preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, offscreen, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  await win.loadURL('app://local/index.html');

  if (liveShots && S) {
    await mkdir(liveShots, { recursive: true });
    win.webContents.setFrameRate(30);
    let img = null; let paints = 0; win.webContents.on('paint', (_e, _d, image) => { paints++; img = image; });
    let n = 0; let timer = null;
    const capture = async (label) => {
      const p = paints; win.webContents.invalidate(); while (paints === p) await sleep(5);
      const s = await S.fullState();
      const name = `${String(++n).padStart(2, '0')}-${label}`;
      await writeFile(join(liveShots, `${name}.png`), img.toPNG());
      await appendFile(join(liveShots, 'live-log.jsonl'), JSON.stringify({ at: new Date().toISOString(), shot: name, errors: s.errors, external: s.external[0],
        tasks: s.tasks.map((t) => ({ id: t.task.id, state: t.state })), proposals: s.proposals.map((p) => ({ id: p.dir, decision: p.decision?.state ?? null })),
        scenes: s.scenes.map((x) => ({ id: x.id, status: x.status, copy: x.onScreenCopy, frames: x.durationFrames })) }) + '\n');
    };
    ipcMain.on('preview:ready', () => { clearTimeout(timer); timer = setTimeout(() => capture('refresh'), 1200); });
    const mode = arg('--mode'); if (mode) { await sleep(1500); await win.webContents.executeJavaScript(`window.__ui.mode(${JSON.stringify(mode)})`); }
  }
  if (harness) {
    const { runHarness } = await import(`../../test/${arg('--suite') ?? 'ui'}.mjs`);
    const r = await runHarness({ win, root: S?.root, events: S?.events ?? events, blocked, getState: () => (S ? S.fullState() : homeState()), home, studioDir,
      session: () => S, out: resolve(harnessOut), shots: resolve(arg('--shots') ?? 'out.nosync/shots') });
    if (r !== 'stay') app.exit(0);
  }
}).catch((e) => { console.error(e); app.exit(1); });

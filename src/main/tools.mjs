// Local tools for export: FFmpeg/ffprobe (installed by the user) and the pinned render browser.
// The app never downloads either; when one is missing it says exactly what to run.
import { execFile } from 'node:child_process';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';

const run = (bin, args) => new Promise((res) => execFile(bin, args, { timeout: 8000, maxBuffer: 4 << 20 }, (err, stdout, stderr) => res({ err, out: `${stdout}${stderr}` })));
const exists = async (p) => { try { await access(p, constants.X_OK); return true; } catch { return false; } };
const SEARCH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];

export function settingsStore(userDataDir) {
  const file = join(userDataDir, 'settings.json');
  return {
    async read() { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return {}; } },
    async write(patch) { const s = { ...(await this.read()), ...patch }; await mkdir(dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(s, null, 2)); return s; },
  };
}

/** Check one FFmpeg binary: version and the two encoders export needs. */
export async function checkFfmpeg(path) {
  if (!path || !(await exists(path))) return { ok: false, path, problem: 'not found' };
  const v = await run(path, ['-hide_banner', '-version']);
  if (v.err) return { ok: false, path, problem: 'does not run' };
  const version = /ffmpeg version (\S+)/.exec(v.out)?.[1] ?? 'unknown';
  const enc = await run(path, ['-hide_banner', '-encoders']);
  const h264 = /libx264|h264_videotoolbox/.test(enc.out); const aac = /\baac\b/.test(enc.out);
  return { ok: h264 && aac, path, version, h264, aac, problem: h264 && aac ? null : `missing encoder: ${[!h264 && 'H.264', !aac && 'AAC'].filter(Boolean).join(', ')}` };
}

async function firstOnPath(name) {
  for (const dir of [...(process.env.PATH ?? '').split(':'), ...SEARCH]) if (dir && (await exists(join(dir, name)))) return join(dir, name);
  return null;
}

/** The video-editor toolkit's config (~/.video-studio/config.json): one place for tool paths, shared with vstk. */
export async function videoStudioConfig() {
  const home = process.env.VIDEO_STUDIO_HOME || join(homedir(), '.video-studio');
  try { return JSON.parse(await readFile(join(home, 'config.json'), 'utf8')); } catch { return {}; }
}

/** Order: environment variable, the path picked in the app, the video-editor config, then PATH and the usual Homebrew folders. */
export async function detectTools(settings) {
  const s = await settings.read(); const vc = await videoStudioConfig();
  const ffmpegPath = process.env.LCS_FFMPEG || s.ffmpegPath || vc.ffmpeg || (await firstOnPath('ffmpeg'));
  const ffmpeg = ffmpegPath ? await checkFfmpeg(ffmpegPath) : { ok: false, problem: 'not found' };
  let ffprobePath = process.env.LCS_FFPROBE || s.ffprobePath || vc.ffprobe || null;
  if (!ffprobePath && ffmpegPath && (await exists(join(dirname(ffmpegPath), 'ffprobe')))) ffprobePath = join(dirname(ffmpegPath), 'ffprobe');
  ffprobePath ??= await firstOnPath('ffprobe');
  const ffprobe = ffprobePath && (await exists(ffprobePath)) ? { ok: true, path: ffprobePath } : { ok: false, problem: 'not found' };

  const require = createRequire(import.meta.url);
  let browserPath = null; let pinned = 'pinned version';
  try {
    const engine = await import('@hyperframes/engine');
    browserPath = process.env.PRODUCER_HEADLESS_SHELL_PATH || engine.resolveHeadlessShellPath?.() || null;
    const src = await readFile(join(dirname(require.resolve('@hyperframes/engine')), 'services', 'chromeHostCeiling.js'), 'utf8');
    pinned = /const CHROME_VERSION = "([\d.]+)"/.exec(src)?.[1] ?? pinned;
  } catch { /* engine missing: reported below */ }
  const browser = browserPath ? { ok: true, path: browserPath } : { ok: false, problem: 'not installed', command: `npx @puppeteer/browsers install chrome-headless-shell@${pinned} --path ~/.cache/puppeteer` };
  return {
    ready: ffmpeg.ok && ffprobe.ok && browser.ok,
    ffmpeg: { ...ffmpeg, install: 'Install FFmpeg (for example `brew install ffmpeg`), or pick an ffmpeg binary you already have.' },
    ffprobe, browser,
  };
}

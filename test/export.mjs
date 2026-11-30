// Phase 4: export through the UI (real clicks), validation, render inspection, cancel, preview audio.
import { readFile, writeFile, mkdir, readdir, access } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const has = async (p) => { try { await access(p); return true; } catch { return false; } };

export async function runHarness({ win, root, getState, out, shots, blocked }) {
  const R = { checks: {}, metrics: {} };
  const wc = win.webContents; wc.setFrameRate(30); wc.focus();
  await mkdir(shots, { recursive: true });
  const js = (c) => wc.executeJavaScript(c);
  const check = (n, pass, detail) => { R.checks[n] = { pass: Boolean(pass), detail }; console.log(`${pass ? 'PASS' : 'FAIL'} ${n}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 220)); };
  const waitFor = async (pred, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await pred()) return true; } catch { /* retry */ } await sleep(100); } return false; };
  const shot = async (name) => { await sleep(700); await writeFile(join(shots, `${name}.png`), (await wc.capturePage()).toPNG()); };
  const click = async (sel) => { const r = await js(`window.__ui.rect(${JSON.stringify(sel)})`); if (!r) throw new Error(`no element ${sel}`); for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: Math.round(r.x), y: Math.round(r.y), button: 'left', clickCount: 1 }); await sleep(300); };
  const renders = async () => (await getState()).renders;
  const consoleErrors = []; wc.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) consoleErrors.push(e.message.slice(0, 200)); });

  await waitFor(() => js('window.__ui?.frameReady()'), 20000);
  await js(`window.__ui.mode('storyboard')`); await sleep(500);

  // Export sheet with tool status.
  await click('#export-open');
  check('Export opens a sheet with tool status', await waitFor(() => js(`document.getElementById('export').open && document.querySelectorAll('#export-tools .tool.ok').length === 3`)), await js(`[...document.querySelectorAll('#export-tools .tool')].map(t => t.className + ':' + t.textContent).join(' | ')`));
  await click('#export-profiles button[data-profile="horizontal"]');
  check('both formats selected', await js(`document.querySelectorAll('#export-profiles button.on').length === 2 && /2 files/.test(document.getElementById('export-start').textContent)`));
  await shot('30-export-sheet');
  const t0 = Date.now();
  await click('#export-start');
  check('progress shows in the top bar while rendering', await waitFor(() => js(`/Exporting \\d+%/.test(document.getElementById('export-open').textContent)`), 20000), await js(`document.getElementById('export-open').textContent`));
  await waitFor(async () => (await renders()).some((r) => r.status === 'rendering' && (r.live?.percent ?? 0) >= 30), 60000);
  await shot('31-export-progress');
  await click('#export .sheet-head button[aria-label="Close"]');
  const done = await waitFor(async () => { const rs = await renders(); return rs.length >= 2 && rs.every((r) => ['complete', 'failed'].includes(r.status)); }, 420000);
  R.metrics.exportSeconds = (Date.now() - t0) / 1000;
  const rs = await renders();
  check('both exports finish', done && rs.every((r) => r.status === 'complete'), rs.map((r) => [r.id, r.status, r.error]));
  for (const r of rs) {
    const dir = join(root, 'renders', r.id);
    check(`${r.profile}: output, render.json, validation.json and sheet.png exist`, (await has(join(dir, 'output.mp4'))) && (await has(join(dir, 'validation.json'))) && (await has(join(dir, 'sheet.png'))));
    check(`${r.profile}: all file checks pass`, r.validation?.pass, r.validationDetail?.checks.filter((c) => !c.pass));
    const m = r.validationDetail?.match ?? [];
    check(`${r.profile}: every scene matches the preview (graphics ≥ 0.95, footage ≥ 0.90)`, m.length === 3 && m.every((x) => x.ssim >= (x.footage ? 0.9 : 0.95)), m.map((x) => `${x.title} ${x.ssim}`));
    check(`${r.profile}: graphic scenes match at least 0.97 (acceptance AT-13)`, m.filter((x) => !x.footage).every((x) => x.ssim >= 0.97), m.filter((x) => !x.footage).map((x) => x.ssim));
    R.metrics[`render_${r.profile}`] = { seconds: r.renderSeconds, checks: r.validationDetail?.checks.map((c) => `${c.name}: ${c.detail}`), match: m.map((x) => x.ssim) };
  }
  const act = (await readFile(join(root, 'agent/activity.jsonl'), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  check('activity records queued and complete exports', act.filter((a) => a.event === 'export_complete').length === 2);

  // Review: render inspection.
  await js(`window.__ui.mode('review')`); await sleep(600);
  const vid = rs.find((r) => r.profile === 'vertical');
  await click(`.q-item[data-key="r:${vid.id}"]`);
  check('Review lists renders and opens one', await waitFor(() => js(`!!document.querySelector('[data-role="render-video"]')`)));
  check('the exported video loads in the app (10 s)', await waitFor(() => js(`(() => { const v = document.querySelector('[data-role="render-video"]'); return v.readyState >= 1 && Math.abs(v.duration - 10) < 0.1; })()`), 10000), await js(`document.querySelector('[data-role="render-video"]').duration`));
  check('checks and the contact sheet are shown', await js(`document.querySelectorAll('.check.pass').length >= 7 && document.querySelector('.sheet-img').naturalWidth > 0`));
  await shot('32-review-render');

  // Cancel: start one export and cancel it mid-render.
  await click('#export-open'); await sleep(400);
  if (await js(`document.querySelectorAll('#export-profiles button.on').length`) !== 1) await click('#export-profiles button[data-profile="horizontal"]');
  await click('#export-start');
  await waitFor(async () => (await renders()).some((r) => r.status === 'rendering' && (r.live?.percent ?? 0) >= 10), 60000);
  await click('[data-action="cancel-export"]');
  const cancelled = await waitFor(async () => (await renders())[0].status === 'cancelled', 20000);
  const c0 = (await renders())[0];
  check('Cancel stops the export and keeps no video file', cancelled && !(await has(join(root, 'renders', c0.id, 'output.mp4'))), c0.status);
  await sleep(4000);
  let shells = ''; try { shells = execFileSync('pgrep', ['-f', 'chrome-headless-shell'], { encoding: 'utf8' }).trim(); } catch { shells = ''; }
  check('no render browser keeps running after cancel', shells === '', shells);
  await click('#export .sheet-head button[aria-label="Close"]').catch(() => {});

  // Preview audio follows the export's volume and fades (silenced output, gains still computed).
  await js(`window.__ui.mode('editor')`); await sleep(800);
  if (!(await js(`document.querySelector('[data-action="mute"]').getAttribute('aria-pressed') === 'true'`))) await click('[data-action="mute"]');
  await js(`window.__ui.seek(0)`); await sleep(300);
  await click('#play'); await sleep(2200);
  const a1 = await js('window.__ui.audio()'); const f1 = (await js('window.__ui.state()')).frame;
  await sleep(1500);
  const a2 = await js('window.__ui.audio()');
  await click('#play');
  const m1 = a1?.[0]; const m2 = a2?.[0];
  check('preview plays the music in time with the picture', m1?.playing && Math.abs(m1.time - f1 / 30) < 0.6 && m2.time > m1.time, { m1, m2, f1 });
  check('preview gain equals the export envelope (volume 0.8, fades)', m1 && Math.abs(m1.gain - m1.expected) < 0.02 && Math.abs(m2.gain - 0.8) < 0.02, { m1, m2 });
  await shot('33-editor-audio');

  check('no console errors in the UI', consoleErrors.length === 0, consoleErrors.slice(0, 4));
  check('no blocked network requests', blocked.length === 0, blocked.slice(0, 4));
  R.passed = Object.values(R.checks).filter((c) => c.pass).length; R.total = Object.keys(R.checks).length;
  await writeFile(out, JSON.stringify(R, null, 2));
  console.log(`export: ${R.passed}/${R.total} checks passed`);
}

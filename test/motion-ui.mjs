// Motion layer in the real app (M1 + M2): beat grid and marks in the Editor, the Rhythm panel, beat snapping,
// then a real export of test/fixtures/motion-project with sound cues and a music silence, measured in the file.
// Run: electron src/main/main.mjs --project out.nosync/motion-project --harness out.nosync/motion-ui.json --suite motion-ui --shots out.nosync/motion-shots
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runHarness({ win, root, getState, out, shots, blocked }) {
  const R = { checks: {}, metrics: {} };
  const wc = win.webContents; wc.setFrameRate(30); wc.focus();
  await mkdir(shots, { recursive: true });
  const js = (c) => wc.executeJavaScript(c);
  const check = (n, pass, detail) => { R.checks[n] = { pass: Boolean(pass), detail }; console.log(`${pass ? 'PASS' : 'FAIL'} ${n}`, pass || detail === undefined ? '' : JSON.stringify(detail).slice(0, 300)); };
  const waitFor = async (pred, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await pred()) return true; } catch { /* retry */ } await sleep(100); } return false; };
  const shot = async (name) => { await sleep(700); await writeFile(join(shots, `${name}.png`), (await wc.capturePage()).toPNG()); };
  const mouse = (type, x, y) => wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
  const click = async (sel) => { const r = await js(`window.__ui.rect(${JSON.stringify(sel)})`); if (!r) throw new Error(`no element ${sel}`); mouse('mouseDown', r.x, r.y); mouse('mouseUp', r.x, r.y); await sleep(300); };
  const rd = async (f) => JSON.parse(await readFile(join(root, f), 'utf8'));
  const consoleErrors = []; wc.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) consoleErrors.push(e.message.slice(0, 200)); });

  await waitFor(() => js('window.__ui?.frameReady()'), 20000);
  const st = await getState();
  check('project with rhythm, motion and sound kit compiles (no errors)', st.errors.length === 0 && st.totalFrames === 315, st.errors);
  await js(`window.__ui.mode('editor')`); await sleep(800);

  // ---------- Beat grid and marks ----------
  const g = await js(`(() => { const bars = document.querySelectorAll('#beat-grid i.bar').length; const beats = document.querySelectorAll('#beat-grid i[data-beat]').length; const marks = [...document.querySelectorAll('#ruler .mark')].map(m => m.textContent); return { bars, beats, marks }; })()`);
  check('beat grid: 5 bar lines and every beat at this zoom', g.bars === 5 && g.beats === 21, g);
  check('marks "Drop" and "Logo hit" on the ruler', g.marks.join() === 'Drop,Logo hit', g.marks);
  const markX = await js(`(() => { const r = document.getElementById('ruler').getBoundingClientRect(); const m = document.querySelector('#ruler .mark[data-mark="logo"]').getBoundingClientRect(); return (m.left + 1 - r.left) / r.width; })()`);
  check('Logo hit sits at frame 255 of 315', Math.abs(markX - 255 / 315) < 0.01, markX);
  await click('.blk.scene[data-scene="s-open"]'); await sleep(400);
  check('Rhythm panel shows the tempo', await waitFor(() => js(`document.querySelector('#rhythm [data-num="bpm"]')?.value === '120' && document.querySelectorAll('#rhythm .mark-row').length === 2`)));
  await shot('m1-editor-beat-grid');

  // ---------- Snap a clip edge to a beat ----------
  // Drag the music clip's right edge (frame 300) by the distance to beat 10 (frame 165) plus 3 px, inside the 6 px snap range: it lands on 165.
  // The move is relative to where the pointer grabbed the edge handle, as a person drags.
  const lane = await js(`(() => { const r = document.querySelector('#beat-grid').getBoundingClientRect(); return { left: r.left, width: r.width }; })()`);
  const xOf = (f) => lane.left + (f / 315) * lane.width;
  const edge = await js(`window.__ui.rect('[data-clip="c-music"] .edge.r')`);
  mouse('mouseDown', edge.x, edge.y); await sleep(50);
  for (let k = 1; k <= 12; k++) { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(edge.x + (xOf(165) - xOf(300) + 3) * (k / 12)), y: Math.round(edge.y), modifiers: ['leftButtonDown'] }); await sleep(25); }
  mouse('mouseUp', edge.x + xOf(165) - xOf(300) + 3, edge.y); await sleep(1200);
  let music = (await rd('edit/timeline.json')).clips.find((c) => c.id === 'c-music');
  check('a clip edge dropped 3 px past a beat snaps to the beat (165)', music.durationFrames === 165, music.durationFrames);
  // Beat snap off: the same drag keeps the exact frame. (Deselect the clip so the scene inspector with Rhythm shows.)
  await js(`document.querySelector('.stage').click()`); await sleep(400);
  await click('[data-action="beat-snap"]'); await sleep(300);
  const edge2 = await js(`window.__ui.rect('[data-clip="c-music"] .edge.r')`);
  mouse('mouseDown', edge2.x, edge2.y); await sleep(50);
  for (let k = 1; k <= 12; k++) { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(edge2.x + (xOf(185) - edge2.x) * (k / 12)), y: Math.round(edge2.y), modifiers: ['leftButtonDown'] }); await sleep(25); }
  mouse('mouseUp', xOf(185), edge2.y); await sleep(1200);
  music = (await rd('edit/timeline.json')).clips.find((c) => c.id === 'c-music');
  check('with beat snapping off, the edge stays where it was dropped (not on beat 180)', Math.abs(music.durationFrames - 185) <= 2 && music.durationFrames !== 180, music.durationFrames);
  await js(`document.querySelector('.stage').click()`); await sleep(400);
  await click('[data-action="beat-snap"]'); await sleep(300);
  // Put the music back to 300 frames for the export.
  await js(`window.studio.edit('Music back', [{ op: 'setClipTiming', clipId: 'c-music', durationFrames: 300 }], { 'edit/timeline.json': ${(await rd('edit/timeline.json')).revision} })`); await sleep(800);

  // ---------- Tempo edit, undo ----------
  const r0 = await rd('edit/rhythm.json');
  await js(`(() => { const i = document.querySelector('#rhythm [data-num="bpm"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '100'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  check('changing the tempo writes rhythm.json', await waitFor(async () => (await rd('edit/rhythm.json')).tempo.bpm === 100, 4000));
  await waitFor(async () => (await getState()).errors.length > 0, 5000);
  const st2 = await getState();
  check('a tempo change that pushes beat-timed motion out of its scene is reported, the preview stays', st2.errors.length > 0 && st2.errors.every((e) => e.file === 'scenes/s-close/scene.html'), st2.errors.slice(0, 2));
  await shot('m2-tempo-error');
  // Export refuses a project with motion errors, and says why (no render stuck in the queue).
  const ex = await js(`window.studio.startExport(['vertical'], 'draft')`).catch((e) => ({ error: String(e) }));
  const failedRec = (await getState()).renders[0];
  check('export of a project with motion errors stops and says why', (ex?.refused ?? '').includes('outside its scene') && failedRec?.status === 'failed' && /outside its scene/.test(failedRec.error ?? ''), [ex, failedRec?.status, failedRec?.error]);
  await js(`window.studio.undo()`); await sleep(1500);
  const r1 = await rd('edit/rhythm.json');
  check('undo restores the tempo, and the errors clear', r1.tempo.bpm === 120 && JSON.stringify(r1.marks) === JSON.stringify(r0.marks) && (await getState()).errors.length === 0, [r1.tempo, (await getState()).errors]);

  // ---------- Add a mark at the playhead on a beat ----------
  await js(`document.querySelector('.stage').click()`); await js(`window.__ui.seek(45)`); await sleep(500);
  await click('[data-action="add-mark"]'); await sleep(1000);
  const marks = (await rd('edit/rhythm.json')).marks;
  check('"+ Mark at playhead" on a beat stores it as that beat', marks.length === 3 && marks[2].at === 'beat:2', marks[2]);
  await js(`document.querySelector('[data-mark-row="${marks[2].id}"] button[aria-label^="Remove"]').click()`); await sleep(1000);
  check('a mark can be removed', (await rd('edit/rhythm.json')).marks.length === 2);

  // ---------- Preview frames: typing, words, logo ----------
  await waitFor(() => js('window.__ui.frameReady()'), 10000); await sleep(1500); // the preview reloads after each edit
  for (const [f, name] of [[40, 'm3-typing'], [100, 'm4-words'], [262, 'm5-logo'], [306, 'm6-erase']]) { await js(`window.__ui.seek(${f})`); await sleep(700); await shot(name); }

  // ---------- Export (vertical) ----------
  await click('#export-open'); await sleep(500);
  if (await js(`document.querySelectorAll('#export-profiles button.on').length`) !== 1) await click('#export-profiles button[data-profile="horizontal"]');
  const t0 = Date.now(); await click('#export-start');
  await click('#export .sheet-head button[aria-label="Close"]').catch(() => {});
  const done = await waitFor(async () => { const rs = (await getState()).renders; return rs.length >= 2 && ['complete', 'failed'].includes(rs[0].status); }, 420000);
  R.metrics.exportSeconds = (Date.now() - t0) / 1000;
  const rec = (await getState()).renders.find((r) => r.status !== 'failed' || !/outside its scene/.test(r.error ?? ''));
  check('export finishes', done && rec.status === 'complete', [rec.status, rec.error]);
  check('all export checks pass', rec.validation?.pass, rec.validationDetail?.checks.filter((c) => !c.pass));
  const m = rec.validationDetail?.match ?? [];
  check('every scene matches the preview (graphics ≥ 0.97)', m.length === 3 && m.filter((x) => !x.footage).every((x) => x.ssim >= 0.97), m.map((x) => `${x.title} ${x.ssim}`));
  R.metrics.render = { seconds: rec.renderSeconds, checks: rec.validationDetail?.checks.map((c) => `${c.name}: ${c.detail}`), match: m.map((x) => x.ssim) };

  // ---------- Sound in the exported file ----------
  const ff = process.env.LCS_FFMPEG || 'ffmpeg';
  const pcm = execFileSync(ff, ['-v', 'error', '-i', join(root, 'renders', rec.id, 'output.mp4'), '-vn', '-ac', '1', '-ar', '22050', '-f', 's16le', '-'], { maxBuffer: 64 << 20 });
  const S = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
  const db = (a, b) => { const i0 = Math.round(a * 22050), i1 = Math.round(b * 22050); let s = 0; for (let i = i0; i < i1; i++) s += (S[i] / 32768) ** 2; return 10 * Math.log10(s / Math.max(1, i1 - i0) + 1e-12); };
  // High band (first difference): key clicks are sharp transients; the music bed is mostly low and mid.
  const hp = (a, b) => { const i0 = Math.round(a * 22050), i1 = Math.round(b * 22050); let s = 0; for (let i = Math.max(1, i0); i < i1; i++) s += ((S[i] - S[i - 1]) / 32768) ** 2; return 10 * Math.log10(s / Math.max(1, i1 - i0) + 1e-12); };
  // Silence region: frames 248–255 (8.267–8.5 s). Nothing else sounds there.
  const silence = db(8.29, 8.48); const before = db(7.9, 8.2);
  check('the music stops in the silence region (half a beat before the logo)', silence < -55 && before > -40, { silence: +silence.toFixed(1), before: +before.toFixed(1) });
  // A tick lands on the logo (8.5 s): the level jumps there.
  const logo = db(8.5, 8.56);
  check('the logo tick lands on the logo frame', logo > silence + 25, { logo: +logo.toFixed(1), silence: +silence.toFixed(1) });
  // Typing: key sounds start at beat 1 (1.0 s), not before.
  check('key sounds start with the typing at 1.0 s (high band +10 dB)', hp(1.0, 1.12) > hp(0.86, 0.98) + 10, { at: +hp(1.0, 1.1).toFixed(1), before: +hp(0.88, 0.98).toFixed(1) });
  R.metrics.levels = { silence, before, logo };
  // Picture timing in a later scene: the Close line draws from frame 225 (0.8 s), so it is part-drawn at 231 and complete at 260.
  // (The renderer seeks CSS animations on HTML elements only; this guards the draw verb against film-time playback.)
  // The scene also pushes in (scale 1 → 1.05), so the line moves: scan a band of rows and take the most-lit row.
  const lineFraction = (f, y0 = 500) => { const px = execFileSync(ff, ['-v', 'error', '-i', join(root, 'renders', rec.id, 'output.mp4'), '-vf', `select=eq(n\\,${f}),crop=1080:80:0:${y0}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']); let best = 0; for (let y = 0; y < 80; y++) { let lit = 0; for (let x = 0; x < 1080; x++) { const i = (y * 1080 + x) * 3; if (px[i + 1] > 150 && px[i] < 120) lit++; } best = Math.max(best, lit); } return best / (0.84 * 1080); };
  const part = lineFraction(228), full = lineFraction(260);
  check('the drawn line in a later scene follows scene time (part-drawn at 228, complete at 260)', part > 0.05 && part < 0.9 && full > 0.95, { part: +part.toFixed(2), full: +full.toFixed(2) });
  // Hand-written CSS on an SVG path (as in the logo items): linear over 0.8 s from frame 225 → 25% at frame 231, 50% at 237.
  const svgPart = lineFraction(231, 440), svgHalf = lineFraction(237, 440), svgFull = lineFraction(260, 440);
  check('a plain CSS animation on an SVG element follows scene time in a later scene (25% at 231, 50% at 237)', Math.abs(svgPart - 0.25) < 0.08 && Math.abs(svgHalf - 0.5) < 0.08 && svgFull > 0.95, { svgPart: +svgPart.toFixed(2), svgHalf: +svgHalf.toFixed(2), svgFull: +svgFull.toFixed(2) });
  await shot('m7-after-export');

  check('no console errors in the UI', consoleErrors.length === 0, consoleErrors.slice(0, 4));
  check('no blocked network requests', blocked.length === 0, blocked.slice(0, 4));
  R.passed = Object.values(R.checks).filter((c) => c.pass).length; R.total = Object.keys(R.checks).length;
  await writeFile(out, JSON.stringify(R, null, 2));
  console.log(`motion-ui: ${R.passed}/${R.total} checks passed`);
}

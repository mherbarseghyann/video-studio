// Phase 1–3 click-through: real mouse and keyboard input into the app, checks on the project files, screenshots.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWrite } from '../src/main/store.mjs';
import { loadProject } from '../src/main/project.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runHarness({ win, root, events, blocked, getState, out, shots }) {
  const R = { startedAt: new Date().toISOString(), checks: {}, metrics: {} };
  const wc = win.webContents;
  await mkdir(shots, { recursive: true });
  wc.setFrameRate(60);
  let paints = 0; let img = null; wc.on('paint', (_e, _d, i) => { paints++; img = i; });
  const consoleErrors = []; wc.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) consoleErrors.push(e.message.slice(0, 200)); });
  const js = (code) => wc.executeJavaScript(code);
  const check = (name, pass, detail) => { R.checks[name] = { pass: Boolean(pass), detail }; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 200)); };
  const waitFor = async (pred, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await pred()) return true; } catch { /* retry */ } await sleep(40); } return false; };
  const shot = async (name) => { await sleep(500); const p = paints; wc.invalidate(); while (paints === p) await sleep(5); await writeFile(join(shots, `${name}.png`), img.toPNG()); };
  const readJson = async (rel) => JSON.parse(await readFile(join(root, rel), 'utf8'));
  const uiState = () => js('window.__ui.state()');

  // Real input events at element centres.
  const pos = async (sel) => { const r = await js(`window.__ui.rect(${JSON.stringify(sel)})`); if (!r) throw new Error(`no element ${sel}`); await sleep(30); return r; };
  const click = async (sel, { count = 1, modifiers = [] } = {}) => {
    const { x, y } = await pos(sel);
    for (let i = 1; i <= count; i++) {
      wc.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: i, modifiers });
      wc.sendInputEvent({ type: 'mouseUp', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: i, modifiers });
    }
    await sleep(250);
  };
  const key = async (keyCode, modifiers = []) => { wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers }); if (keyCode.length === 1 && !modifiers.length) wc.sendInputEvent({ type: 'char', keyCode }); wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await sleep(120); };
  const type = async (text) => { for (const ch of text) { wc.sendInputEvent({ type: 'char', keyCode: ch }); await sleep(4); } await sleep(100); };

  wc.focus();
  await waitFor(() => js('window.__ui?.frameReady()'), 15000);
  await js("window.__ui.sbView('grid')"); // Phase 5: the canvas is the default view; this suite drives the ordered grid
  const ok = await waitFor(async () => (await getState()).scenes.every((s) => s.thumb), 20000);
  check('storyboard cards show a rendered frame for every scene', ok);
  const before = { timeline: await readFile(join(root, 'edit/timeline.json'), 'utf8'), captions: await readFile(join(root, 'edit/captions.json'), 'utf8'), project: await readFile(join(root, 'project.json'), 'utf8') };

  // ---------------- Storyboard
  await click('.modes button[data-mode="storyboard"]');
  check('mode switch: Storyboard', (await uiState()).mode === 'storyboard');
  await shot('01-storyboard');
  await click('.card[data-scene="s-proof"]');
  check('click selects a scene card', (await uiState()).sel === 's-proof' && await js(`document.querySelector('.card[data-scene="s-proof"]').classList.contains('is-selected')`));
  check('inspector follows the selection', (await js(`document.querySelector('#sb-inspector input').value`)) === 'Proof');

  await click('.tabs button[data-tab="comments"]');
  await click('[data-role="new-comment"]');
  await type('Can the W4 label be brighter?');
  await click('[data-action="add-comment"]');
  const added = await waitFor(async () => (await readJson('storyboard/comments.json')).comments.some((c) => c.text === 'Can the W4 label be brighter?' && c.anchor.sceneId === 's-proof' && c.status === 'open'));
  check('comment typed in the inspector is saved to comments.json', added);
  const cmt = (await readJson('storyboard/comments.json')).comments.find((c) => c.text === 'Can the W4 label be brighter?');
  await waitFor(() => js(`!!document.querySelector('.comment[data-comment="${cmt.id}"]')`));
  await shot('02-storyboard-comments');
  await click(`.comment[data-comment="${cmt.id}"] .link`);
  check('resolve marks the comment resolved on disk', await waitFor(async () => (await readJson('storyboard/comments.json')).comments.find((c) => c.id === cmt.id).status === 'resolved'));

  await click('.tabs button[data-tab="text"]');
  await click('[data-field="onScreenCopy"]');
  wc.selectAll(); await sleep(80);
  await type('Hours per video, four weeks');
  await click('.board-head h1'); // blur commits the edit
  check('text edit on an open scene is saved with a new revision', await waitFor(async () => (await readJson('storyboard/scenes.json')).scenes[1].onScreenCopy === 'Hours per video, four weeks'));

  await click('.card[data-scene="s-footage"]');
  await click('[data-action="approve-scene"]');
  check('Approve scene writes status and approval', await waitFor(async () => { const s = (await readJson('storyboard/scenes.json')).scenes[2]; return s.status === 'approved' && s.approval?.state === 'approved'; }));
  check('approved scene fields are locked in the inspector', await waitFor(() => js(`document.querySelector('#sb-inspector input').disabled`)));
  await click('[data-action="request-changes"]');
  await click('[data-role="change-note"]');
  await type('Use a calmer clip for the demo.');
  await shot('03-storyboard-request-changes');
  await click('[data-action="confirm-changes"]');
  const reqOk = await waitFor(async () => (await readJson('storyboard/scenes.json')).scenes[2].status === 'changes_requested'
    && (await readJson('storyboard/comments.json')).comments.some((c) => c.anchor.sceneId === 's-footage' && c.text === 'Use a calmer clip for the demo.' && c.status === 'open'));
  check('Request changes sets status and adds the note as an open comment', reqOk);

  // Multi-select + brief
  await click('.card[data-scene="s-hook"]');
  await click('.card[data-scene="s-footage"]', { modifiers: ['meta'] });
  check('⌘-click selects several scenes', (await uiState()).multi.length === 2, (await uiState()).multi);
  await click('#brief-open');
  check('brief sheet opens with the selected scenes', await js(`[...document.querySelectorAll('#brief-scope button.on')].length`) === 2);
  await click('#brief-text');
  await type('Find a calmer demo clip and keep the hook copy.');
  await click('#brief-save');
  const briefOk = await waitFor(async () => (await readdir(join(root, 'agent/inbox'))).includes('T-0002.md'));
  const t2 = briefOk ? JSON.parse(await readFile(join(root, 'agent/inbox/T-0002.json'), 'utf8')) : null;
  check('brief saved as T-0002 with scope, comments and locks', briefOk && t2.scope.sceneIds.length === 2 && t2.openComments.some((c) => c.sceneId === 's-footage') && t2.approvals.some((a) => a.sceneId === 's-hook' && a.locked), t2?.scope);
  await shot('04-brief-sheet');
  await key('Escape');

  // ---------------- Editor
  await click('.card[data-scene="s-proof"]', { count: 2 });
  let st = await uiState();
  check('double-click opens the Editor at the scene', st.mode === 'editor' && st.sel === 's-proof' && st.frame === 90, st);
  await click('.blk.scene[data-scene="s-hook"]');
  st = await uiState();
  check('clicking a timeline scene selects it and moves the playhead', st.sel === 's-hook' && st.frame === 0, st);
  await click('.blk.scene[data-scene="s-proof"]');
  await key('Space');
  await sleep(4400);
  st = await uiState();
  const nowText = await js(`document.getElementById('now-playing').textContent`);
  check('Space plays; playing scene and selected scene are shown separately', st.playing && st.playingScene === 's-footage' && st.sel === 's-proof' && /Playing: Demo/.test(nowText) && /Selected: Proof/.test(nowText), { st, nowText });
  check('timeline marks playing (white) and selected (blue) blocks', await js(`document.querySelector('.blk.scene.is-playing').dataset.scene === 's-footage' && document.querySelector('.blk.scene.is-selected').dataset.scene === 's-proof'`));
  await shot('05-editor-playing');
  await key('Space');
  st = await uiState();
  check('Space pauses', !st.playing, st);
  const f0 = st.frame; await key('Right'); st = await uiState();
  check('→ steps one frame', st.frame === f0 + 1, { f0, f: st.frame });
  await key('S');
  check('S toggles safe zones', (await uiState()).safe && await js(`!document.getElementById('safe').hidden`));
  await click('.blk.scene[data-scene="s-hook"]');
  await sleep(600);
  await shot('06-editor-safe-zones');
  R.metrics.seek = await js('window.__ui.seekBench(30)');
  R.metrics.playback = await js('window.__ui.playBench(2)');
  check('scrub median <= 100 ms', R.metrics.seek.medianMs <= 100, R.metrics.seek);
  check('playback loop >= 24 fps', R.metrics.playback.fps >= 24, R.metrics.playback);

  // ---------------- Claude Code writes a proposal and a result (file writes only)
  const scenesRev = (await readJson('storyboard/scenes.json')).revision;
  await mkdir(join(root, 'agent/proposals/pr-hook-shorter'), { recursive: true });
  await atomicWrite(join(root, 'agent/proposals/pr-hook-shorter/proposal.json'), JSON.stringify({ schemaVersion: 1, id: 'pr-hook-shorter', taskId: 'T-0002', createdAt: new Date().toISOString(),
    title: 'Shorter hook lines', summary: 'Same promise in fewer letters, so each line fits on one row in 9:16.', origin: 'brief T-0002 (keep the hook copy short)',
    baseRevisions: { 'storyboard/scenes.json': scenesRev }, affects: { sceneIds: ['s-hook'], clipIds: [] },
    patch: [{ file: 'storyboard/scenes.json', op: 'replace', path: '/scenes/0/onScreenCopy', value: 'Edit less.\nShip more.' }] }, null, 2));
  await atomicWrite(join(root, 'agent/outbox/T-0002.result.json'), JSON.stringify({ schemaVersion: 1, taskId: 'T-0002', status: 'needs_review', updatedAt: new Date().toISOString(), agent: 'harness',
    summary: 'No calmer clip exists in assets/, so the demo clip is unchanged. Proposed a shorter hook that fits one row per line.', changedFiles: [], proposals: ['pr-hook-shorter'],
    addressedCommentIds: [], blockers: [], assumptions: ['Only clips inside this project were considered.'], validation: { command: 'node tools/lcs-validate.mjs .', passed: true } }, null, 2));
  check('app picks up Claude-written files and shows the review badge', await waitFor(() => js(`document.getElementById('review-badge').textContent === '3'`), 6000), await js(`document.getElementById('review-badge').textContent`));
  check('sync status reports the change from disk', await js(`document.getElementById('sync').classList.contains('updated')`));

  // ---------------- Review
  await key('a');
  check('key 3 switches to Review', (await uiState()).mode === 'review');
  await click('.q-item[data-key="p:pr-hook-shorter"]');
  check('proposal shows current and proposed copy', await waitFor(() => js(`[...document.querySelectorAll('.change .val')].map(n => n.textContent).join('|') === 'You edit less.\\nYou ship more.|Edit less.\\nShip more.'`)));
  check('proposal shows two previews (now / with proposal)', await waitFor(() => js(`document.querySelectorAll('.compare iframe').length === 2`)));
  await sleep(2500);
  await shot('07-review-proposal-before-after');
  check('technical details are collapsed by default', await js(`[...document.querySelectorAll('.review-main details.tech')].every(d => !d.open)`));
  await click('[data-action="review-play"]');
  await sleep(800);
  check('review play runs both previews', await js(`document.querySelector('[data-action="review-play"]').classList.contains('on')`));
  await click('[data-action="approve-proposal"]');
  check('Approve applies the proposal to scenes.json', await waitFor(async () => (await readJson('storyboard/scenes.json')).scenes[0].onScreenCopy === 'Edit less.\nShip more.'));
  check('decision file written', await waitFor(async () => (await readJson('agent/proposals/pr-hook-shorter/decision.json')).state === 'approved'));

  const openItem = async (key) => { for (let i = 0; i < 4; i++) { await sleep(700); await click(`.q-item[data-key="${key}"]`); if ((await uiState()).review === key) return true; } return false; };
  check('review queue item opens after the queue updates', await openItem('t:T-0001'));
  await waitFor(() => js(`!!document.querySelector('[data-action="accept-result"]')`));
  await sleep(1200);
  await shot('08-review-result');
  await click('[data-action="accept-result"]');
  check('Accept result writes the review file', await waitFor(async () => JSON.parse(await readFile(join(root, 'agent/inbox/T-0001.review.json'), 'utf8')).state === 'accepted'));
  check('Accept resolves addressed comments it listed', await waitFor(async () => (await readJson('storyboard/comments.json')).comments.find((c) => c.id === 'cm-2')?.status === 'resolved'));
  await sleep(800);
  await openItem('t:T-0002');
  await sleep(1200);
  await shot('09-review-result-2');

  // ---------------- External change (Claude Code edits a draft field), Storyboard reflects it
  const doc = await readJson('storyboard/scenes.json');
  doc.scenes[1].direction = 'One line drops across four weeks; the last dot lands with a pulse.'; doc.revision += 1; doc.updatedBy = 'agent:harness';
  const t0 = Date.now();
  await atomicWrite(join(root, 'storyboard/scenes.json'), JSON.stringify(doc, null, 2) + '\n');
  await key('2');
  await click('.card[data-scene="s-proof"]');
  await click('.tabs button[data-tab="details"]');
  const synced = await waitFor(() => js(`document.querySelector('[data-field="direction"]').value.includes('lands with a pulse')`), 4000);
  check('external edit appears in the Storyboard inspector', synced, { ms: Date.now() - t0 });
  await shot('10-storyboard-after-review');

  // ---------------- Profile switch keeps the same data
  await click('#profiles button:nth-child(2)');
  check('16:9 profile renders new thumbnails', await waitFor(async () => { const s = await getState(); return s.profile.id === 'horizontal' && s.scenes.every((x) => x.thumb); }, 20000));
  await sleep(800);
  await shot('11-storyboard-16x9');
  await key('3'); await sleep(1500);
  await shot('12-editor-16x9');
  await click('#profiles button:nth-child(1)');

  // ---------------- Integrity
  check('timeline.json untouched by UI work', (await readFile(join(root, 'edit/timeline.json'), 'utf8')) === before.timeline);
  check('captions.json untouched by UI work', (await readFile(join(root, 'edit/captions.json'), 'utf8')) === before.captions);
  check('project.json untouched by UI work', (await readFile(join(root, 'project.json'), 'utf8')) === before.project);
  const probe = await js('window.__ui.probe()');
  check('renderer has no Node access', probe.require === 'undefined' && probe.process === 'undefined', probe);
  check('no console errors in the UI', consoleErrors.length === 0, consoleErrors.slice(0, 5));
  check('no blocked network requests', blocked.length === 0, blocked.slice(0, 5));

  // ======================= Phase 2: operations, undo/redo, reorder, trim, id-based proposals =======================
  const scenesNow = async () => (await readJson('storyboard/scenes.json')).scenes;
  const cue = async (id) => (await readJson('edit/captions.json')).cues.find((c) => c.id === id);
  const drag = async (fromSel, toX, toY) => {
    const a = await pos(fromSel);
    wc.sendInputEvent({ type: 'mouseDown', x: Math.round(a.x), y: Math.round(a.y), button: 'left', clickCount: 1 });
    for (let i = 1; i <= 12; i++) { wc.sendInputEvent({ type: 'mouseMove', x: Math.round(a.x + ((toX - a.x) * i) / 12), y: Math.round(a.y + ((toY - a.y) * i) / 12), modifiers: ['leftButtonDown'] }); await sleep(25); }
    return { up: async () => { wc.sendInputEvent({ type: 'mouseUp', x: Math.round(toX), y: Math.round(toY), button: 'left', clickCount: 1 }); await sleep(400); } };
  };
  await key('2'); await sleep(400);

  // Undo / redo of a text edit (typing saves several times; one undo step).
  await click('.card[data-scene="s-proof"]');
  await click('.tabs button[data-tab="text"]');
  const copyBefore = (await scenesNow())[1].onScreenCopy;
  await click('[data-field="onScreenCopy"]'); wc.selectAll(); await sleep(60);
  await type('Hours per'); await sleep(1100); await type(' video, W1–W4'); await sleep(1100);
  await click('.board-head h1');
  check('typing saves without leaving the field (idle save)', await waitFor(async () => (await scenesNow())[1].onScreenCopy === 'Hours per video, W1–W4'));
  await key('z', ['meta']);
  check('⌘Z undoes the whole typing session in one step', await waitFor(async () => (await scenesNow())[1].onScreenCopy === copyBefore), (await scenesNow())[1].onScreenCopy);
  await key('z', ['meta', 'shift']);
  check('⇧⌘Z redoes it', await waitFor(async () => (await scenesNow())[1].onScreenCopy === 'Hours per video, W1–W4'));
  check('undo button shows the next undo step', await waitFor(async () => /Undo Edit Proof/.test(await js(`document.getElementById('undo').title`))), await js(`document.getElementById('undo').title`));

  // Drag reorder: Demo before Hook. Captions fully inside Demo move with it.
  const cue3 = await cue('cue-3'); const order0 = (await scenesNow()).map((s) => s.id).join();
  const hook = await pos('.card[data-scene="s-hook"]');
  const d1 = await drag('.card[data-scene="s-footage"]', hook.left + 10, hook.y);
  await sleep(200); check('dragging shows an insertion marker', await js(`!!document.querySelector('.card.drop-before')`));
  await shot('13-storyboard-drag-reorder');
  await d1.up();
  check('drop moves the scene by id', await waitFor(async () => (await scenesNow()).map((s) => s.id).join() === 's-footage,s-hook,s-proof'), (await scenesNow()).map((s) => s.id));
  const cue3b = await cue('cue-3');
  check('captions inside the moved scene move with it', cue3b.startFrame === cue3.startFrame - 195 && cue3b.endFrame === cue3.endFrame - 195, [cue3, cue3b]);
  check('timeline shows the new order', await waitFor(() => js(`[...document.querySelectorAll('.blk.scene')].map(b => b.dataset.scene).join() === 's-footage,s-hook,s-proof'`)));
  await sleep(1500); await shot('14-storyboard-after-reorder');
  await key('z', ['meta']);
  check('⌘Z restores order and captions exactly', await waitFor(async () => (await scenesNow()).map((s) => s.id).join() === order0 && JSON.stringify(await cue('cue-3')) === JSON.stringify(cue3)));
  await click('.card[data-scene="s-proof"]');
  await key('Right', ['alt']);
  check('⌥→ moves the selected scene one place', await waitFor(async () => (await scenesNow()).map((s) => s.id).join() === 's-hook,s-footage,s-proof'));
  await key('z', ['meta']); await waitFor(async () => (await scenesNow()).map((s) => s.id).join() === order0);

  // Trim in the Editor: drag the right edge of Proof.
  await key('3'); await sleep(800);
  check('approved scene has no trim handle', await js(`!document.querySelector('[data-trim="s-hook"]') && !!document.querySelector('.blk.scene[data-scene="s-hook"] .trim-lock')`));
  const len0 = (await scenesNow())[1].durationFrames; const cue3t = await cue('cue-3');
  const h = await pos('[data-trim="s-proof"]'); const lane = await pos('#ruler');
  const pxPerFrame = lane.w / (await getState()).totalFrames;
  const d2 = await drag('[data-trim="s-proof"]', h.x - 30 * pxPerFrame, h.y);
  await sleep(200); check('trim previews the new length before saving', await js(`!!document.querySelector('.blk.scene.is-trimming')`));
  await shot('15-editor-trim');
  await d2.up();
  const len1 = (await scenesNow())[1].durationFrames;
  check('release saves the new length (about 1 s shorter)', len1 < len0 && Math.abs(len0 - len1 - 30) <= 3, { len0, len1 });
  check('captions in later scenes shift by the same amount', (await cue('cue-3')).startFrame === cue3t.startFrame - (len0 - len1), { before: cue3t.startFrame, after: (await cue('cue-3')).startFrame });
  check('preview length follows the trim', await waitFor(async () => (await getState()).totalFrames === 300 - (len0 - len1)));
  await sleep(1200); await shot('16-editor-after-trim');
  await click('[data-action="longer"]');
  check('+0.5 s button lengthens by 15 frames', await waitFor(async () => (await scenesNow())[1].durationFrames === len1 + 15));
  await key('z', ['meta']); await key('z', ['meta']);
  check('two undos restore the original length and captions', await waitFor(async () => (await scenesNow())[1].durationFrames === len0 && JSON.stringify(await cue('cue-3')) === JSON.stringify(cue3t)));

  // Id-based proposal (v2) written against an older revision still applies to the right scenes.
  const staleRev = (await readJson('storyboard/scenes.json')).revision - 3;
  await mkdir(join(root, 'agent/proposals/pr-v2-reorder'), { recursive: true });
  await atomicWrite(join(root, 'agent/proposals/pr-v2-reorder/proposal.json'), JSON.stringify({ schemaVersion: 2, id: 'pr-v2-reorder', taskId: 'T-0002', createdAt: new Date().toISOString(),
    title: 'Open on the proof', summary: 'Start with the falling line, then the promise. Hook copy shortened to fit.', origin: 'brief T-0002',
    baseRevisions: { 'storyboard/scenes.json': staleRev }, affects: { sceneIds: ['s-proof', 's-hook'], clipIds: [] },
    changes: [{ op: 'moveScene', sceneId: 's-proof', toIndex: 0 }, { op: 'setSceneField', sceneId: 's-hook', field: 'onScreenCopy', value: 'Less editing.\nMore shipping.' }] }, null, 2));
  await mkdir(join(root, 'agent/proposals/pr-v1-stale'), { recursive: true });
  await atomicWrite(join(root, 'agent/proposals/pr-v1-stale/proposal.json'), JSON.stringify({ schemaVersion: 1, id: 'pr-v1-stale', taskId: 'T-0002', createdAt: new Date().toISOString(),
    title: 'Old-format title change', summary: 'Uses an array position.', origin: 'test', baseRevisions: { 'storyboard/scenes.json': staleRev }, affects: { sceneIds: ['s-hook'], clipIds: [] },
    patch: [{ file: 'storyboard/scenes.json', op: 'replace', path: '/scenes/0/title', value: 'Wrong scene?' }] }, null, 2));
  await key('a');
  await waitFor(() => js(`!!document.querySelector('.q-item[data-key="p:pr-v1-stale"]')`));
  await openItem('p:pr-v1-stale');
  check('v1 proposal on a changed project is blocked', await waitFor(() => js(`document.querySelector('[data-action="approve-proposal"]').disabled`)));
  await openItem('p:pr-v2-reorder');
  check('v2 proposal on a changed project can still be approved', await waitFor(() => js(`!document.querySelector('[data-action="approve-proposal"]').disabled && /still apply/.test(document.querySelector('.decision').textContent)`)));
  check('v2 changes are described in creative terms', await js(`/Position/.test(document.querySelector('.rv').textContent) && /1 of 3/.test(document.querySelector('.rv').textContent)`));
  await sleep(2500); await shot('17-review-v2-proposal');
  await click('[data-action="approve-proposal"]');
  check('approving v2 applies both changes by id', await waitFor(async () => { const s = await scenesNow(); return s[0].id === 's-proof' && s.find((x) => x.id === 's-hook').onScreenCopy === 'Less editing.\nMore shipping.'; }));
  await key('z', ['meta']);
  check('⌘Z undoes an approved proposal', await waitFor(async () => (await scenesNow())[0].id === 's-hook'));

  // Undo refuses after an outside writer (Claude Code) changed the file.
  await key('z', ['meta', 'shift']); await waitFor(async () => (await scenesNow())[0].id === 's-proof');
  const ext = await readJson('storyboard/scenes.json'); ext.revision += 1; ext.updatedBy = 'agent:harness'; ext.scenes[2].direction += ' (outside edit)';
  await atomicWrite(join(root, 'storyboard/scenes.json'), JSON.stringify(ext, null, 2) + '\n');
  await sleep(900); await key('z', ['meta']); await sleep(600);
  check('undo refuses after an outside change, and says why', (await scenesNow())[0].id === 's-proof' && /changed outside the app/.test(await js(`document.getElementById('toast')?.textContent ?? ''`)), await js(`document.getElementById('toast')?.textContent ?? ''`));

  // Thumbnail cache: switching format back reuses cached frames.
  await click('#profiles button:nth-child(2)'); await waitFor(async () => (await getState()).profile.id === 'horizontal' && (await getState()).scenes.every((x) => x.thumb), 20000);
  await click('#profiles button:nth-child(1)'); await waitFor(async () => (await getState()).profile.id === 'vertical' && (await getState()).scenes.every((x) => x.thumb), 20000);
  await sleep(500);
  const ts = (await getState()).thumbStats;
  check('unchanged scenes reuse cached thumbnails', ts.rendered === 0 && ts.cached === 3, ts);
  await key('2'); await sleep(1200); await shot('18-storyboard-final');
  const { errors } = await loadProject(root);
  check('all project files valid after every edit', errors.length === 0, errors.slice(0, 3));

  // ======================= Phase 3: captions and clips in the Editor =======================
  const caps = async () => (await readJson('edit/captions.json')).cues;
  const clips = async () => (await readJson('edit/timeline.json')).clips;
  const winOf = async (sceneId) => { const st = await getState(); return st.scenes.find((x) => x.id === sceneId); };
  await key('3'); await sleep(700);
  const ppf = (await pos('#ruler')).w / (await getState()).totalFrames;

  await click('.blk[data-cue="cue-2"]');
  check('clicking a caption selects it and opens the caption inspector', (await js('JSON.stringify(window.__ui.item())')) === '{"kind":"cue","id":"cue-2"}' && await waitFor(() => js(`!!document.querySelector('[data-role="caption-text"]')`)));
  await click('[data-role="caption-text"]'); wc.selectAll(); await sleep(60);
  await type('This took one morning.'); await sleep(1200);
  check('caption text saves while typing', await waitFor(async () => (await caps()).find((c) => c.id === 'cue-2').text === 'This took one morning.'));
  await click('.board-head h1').catch(() => {});
  const c2abs = (await caps()).find((c) => c.id === 'cue-2');
  await click('[data-action="anchor"]');
  const proofW = await winOf('s-proof');
  check('Attach stores the caption relative to its scene, same time on screen', await waitFor(async () => { const c = (await caps()).find((x) => x.id === 'cue-2'); return c.sceneId === 's-proof' && proofW.start + c.startFrame === c2abs.startFrame; }));
  await shot('19-editor-caption-selected');

  const before2 = (await caps()).find((c) => c.id === 'cue-2');
  const b2 = await pos('.blk[data-cue="cue-2"]');
  let dd = await drag('.blk[data-cue="cue-2"]', b2.x - 10 * ppf, b2.y); await sleep(150);
  check('dragging a caption shows it moving before saving', await js(`!!document.querySelector('.blk[data-cue="cue-2"].is-dragging')`));
  await dd.up();
  const moved2 = (await caps()).find((c) => c.id === 'cue-2');
  check('drag moves the caption (start and end together)', moved2.startFrame < before2.startFrame && moved2.endFrame - moved2.startFrame === before2.endFrame - before2.startFrame, [before2, moved2]);
  const e2 = await pos('.blk[data-cue="cue-2"] .edge.r');
  dd = await drag('.blk[data-cue="cue-2"] .edge.r', e2.x - 20 * ppf, e2.y); await dd.up();
  const trimmed2 = (await caps()).find((c) => c.id === 'cue-2');
  check('dragging the right edge trims the caption end only', trimmed2.startFrame === moved2.startFrame && trimmed2.endFrame < moved2.endFrame, [moved2, trimmed2]);

  // Anchored caption moves with its scene on reorder.
  await key('2'); await click('.card[data-scene="s-proof"]'); await key('Right', ['alt']);
  await waitFor(async () => (await getState()).scenes[1].id === 's-proof');
  const proofW2 = await winOf('s-proof'); const st2 = await getState(); const c2s = st2.captions.find((c) => c.id === 'cue-2');
  check('anchored caption moves with its scene when scenes are reordered', proofW2.start !== proofW.start && c2s.sceneId === 's-proof' && c2s.startFrame === trimmed2.startFrame, { proofStart: [proofW.start, proofW2.start] });
  await key('z', ['meta']); await waitFor(async () => (await getState()).scenes[0].id === 's-proof');

  // Add a caption at the playhead (anchored to the scene under the playhead).
  await key('3'); await sleep(400);
  const demo = await winOf('s-footage');
  await js(`window.__ui.seek(${demo.start + 20})`); await sleep(300);
  const nBefore = (await caps()).length;
  await click('[data-action="add-caption"]');
  check('+ adds an anchored caption at the playhead and focuses its text', await waitFor(async () => (await caps()).length === nBefore + 1) && await waitFor(() => js(`document.activeElement?.dataset.role === 'caption-text'`)));
  const addedCue = (await caps()).find((c) => c.text === 'New caption');
  check('new caption sits in the scene under the playhead', addedCue?.sceneId === 's-footage' && addedCue.startFrame === 20, addedCue);
  await type('Real speed, no cuts.'); await sleep(1200);
  check('typing replaces the new caption text', await waitFor(async () => (await caps()).some((c) => c.id === addedCue.id && c.text === 'Real speed, no cuts.')));
  await click('.stage');
  await click(`.blk[data-cue="${addedCue.id}"]`); await key('Backspace');
  check('Backspace deletes the selected caption', await waitFor(async () => !(await caps()).some((c) => c.id === addedCue.id)));
  await key('z', ['meta']);
  check('⌘Z brings it back', await waitFor(async () => (await caps()).some((c) => c.id === addedCue.id)));

  // Split the footage clip at the playhead with ⌘B.
  await click('.blk[data-clip="c-footage"]');
  // Measured flake: under load the synthetic click sometimes lands before the timeline re-renders; click again until the clip is selected.
  for (let i = 0; i < 3 && (await js('window.__ui.item()'))?.id !== 'c-footage'; i++) { await sleep(400); await click('.blk[data-clip="c-footage"]'); }
  await js(`window.__ui.seek(${demo.start + 40})`); await sleep(300);
  await waitFor(async () => (await js('window.__ui.state()')).frame === demo.start + 40 && (await js('window.__ui.item()'))?.id === 'c-footage', 4000); // measured flake: ⌘B before the seek landed
  const f0c = (await clips()).find((c) => c.id === 'c-footage');
  await key('b', ['meta']);
  check('⌘B splits the selected clip at the playhead', await waitFor(async () => (await clips()).filter((c) => c.sceneId === 's-footage' && c.source.kind === 'media').length === 2),
    await js(`({ toast: document.getElementById('toast')?.textContent ?? null, active: document.activeElement?.tagName + '.' + document.activeElement?.className, state: window.__ui.state(), item: window.__ui.item() })`));
  const parts = (await clips()).filter((c) => c.sceneId === 's-footage' && c.source.kind === 'media');
  const right = parts.find((c) => c.id !== 'c-footage');
  check('the second part continues the picture (in point advances)', right.inFrame === (f0c.inFrame ?? 0) + (right.startFrame - f0c.startFrame) && parts.find((c) => c.id === 'c-footage').durationFrames + right.durationFrames === f0c.durationFrames, parts.map((c) => [c.id, c.startFrame, c.durationFrames, c.inFrame]));
  await sleep(1200); await shot('20-editor-clip-split');

  // Clip properties: music volume slider.
  await click('.blk[data-clip="c-music"]');
  await waitFor(() => js(`!!document.querySelector('[data-slider="volume"]')`));
  const sl = await pos('[data-slider="volume"]');
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(sl.left + sl.w * 0.25), y: Math.round(sl.y), button: 'left', clickCount: 1 });
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(sl.left + sl.w * 0.25), y: Math.round(sl.y), button: 'left', clickCount: 1 }); await sleep(500);
  const vol = (await clips()).find((c) => c.id === 'c-music').props.volume;
  check('volume slider saves the music volume', Math.abs(vol - 0.5) <= 0.1, vol);
  await shot('21-editor-clip-properties');

  // Locked: captions of the approved Hook cannot be edited.
  // Approve Demo: its attached caption becomes locked (fixed-time captions stay editable).
  await js(`window.studio.decideScene('s-footage', 'approved', null, ${(await readJson('storyboard/scenes.json')).revision})`);
  await waitFor(async () => (await scenesNow()).find((x) => x.id === 's-footage').status === 'approved');
  await sleep(500);
  check('attached caption in an approved scene shows no trim edges', await js(`!document.querySelector('.blk[data-cue="${addedCue.id}"] .edge') && document.querySelector('.blk[data-cue="${addedCue.id}"]').classList.contains('is-locked')`));
  const lockedBefore = JSON.stringify((await caps()).find((c) => c.id === addedCue.id));
  const lb = await pos(`.blk[data-cue="${addedCue.id}"]`);
  dd = await drag(`.blk[data-cue="${addedCue.id}"]`, lb.x + 15 * ppf, lb.y); await dd.up();
  check('dragging a locked caption changes nothing', JSON.stringify((await caps()).find((c) => c.id === addedCue.id)) === lockedBefore);
  await key('z', ['meta']); await waitFor(async () => (await scenesNow()).find((x) => x.id === 's-footage').status !== 'approved');
  await click('.stage');
  const { errors: e3 } = await loadProject(root);
  check('all files valid after the Phase 3 edits', e3.length === 0, e3.slice(0, 3));
  R.metrics.historyTop = (await getState()).history.undo;

  R.passed = Object.values(R.checks).filter((c) => c.pass).length; R.total = Object.keys(R.checks).length;
  await writeFile(out, JSON.stringify(R, null, 2));
  console.log(`ui: ${R.passed}/${R.total} checks passed`);
}

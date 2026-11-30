// Phase 5 end-to-end: Home → new project → Brainstorm → canvas → Send to Editor (sound, logo motion, transition) → Final review → export → master.
// Run: electron src/main/main.mjs --studio out.nosync/studio-e2e --harness out.nosync/e2e.json --suite e2e --shots out.nosync/e2e-shots
// (no --project: the app opens on Home). Imports come from ../overnight (sound staging, logo motion items, ForgeCAD kit) and the test fixture kit.
import { readFile, writeFile, mkdir, cp, rm, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const here = fileURLToPath(new URL('.', import.meta.url));
const overnight = resolve(here, '../../overnight');

export async function runHarness({ win, out, shots, home, studioDir, session, getState, blocked }) {
  const R = { checks: {}, metrics: {} };
  const wc = win.webContents; wc.setFrameRate(30); wc.focus();
  await mkdir(shots, { recursive: true });
  const js = (c) => wc.executeJavaScript(c);
  const check = (n, pass, detail) => { R.checks[n] = { pass: Boolean(pass), detail }; console.log(`${pass ? 'PASS' : 'FAIL'} ${n}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 240)); };
  const waitFor = async (pred, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await pred()) return true; } catch { /* retry */ } await sleep(120); } return false; };
  let n = 0; const shot = async (name) => { await sleep(700); await writeFile(join(shots, `${String(++n).padStart(2, '0')}-${name}.png`), (await wc.capturePage()).toPNG()); };
  const rect = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; })()`);
  const mouse = (type, x, y, extra = {}) => wc.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, ...extra });
  const click = async (sel) => { const r = await rect(sel); if (!r) throw new Error(`no element ${sel}`); mouse('mouseDown', r.x, r.y); mouse('mouseUp', r.x, r.y); await sleep(350); };
  const dbl = async (sel) => { const r = await rect(sel); mouse('mouseDown', r.x, r.y); mouse('mouseUp', r.x, r.y); mouse('mouseDown', r.x, r.y, { clickCount: 2 }); mouse('mouseUp', r.x, r.y, { clickCount: 2 }); await sleep(400); };
  const drag = async (sel, dx, dy) => { const r = await rect(sel); mouse('mouseDown', r.x, r.y); for (let i = 1; i <= 8; i++) { mouse('mouseMove', r.x + dx * i / 8, r.y + dy * i / 8); await sleep(30); } mouse('mouseUp', r.x + dx, r.y + dy); await sleep(500); };
  const type = async (text) => { for (const ch of text) wc.sendInputEvent({ type: 'char', keyCode: ch }); await sleep(200); };
  const key = async (k, mods = []) => { wc.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: mods }); wc.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: mods }); await sleep(250); };
  const S = () => getState();
  const consoleErrors = []; wc.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) consoleErrors.push(e.message.slice(0, 200)); });

  // ---------- Studio folder: imports (the same calls as Home › Import folder…) ----------
  try { execFileSync('chmod', ['-R', 'u+w', studioDir]); execFileSync('rm', ['-rf', studioDir]); } catch { /* first run */ }
  await home.ensure();
  const neutral = join(studioDir, '..', 'neutral-kit-src');
  await rm(neutral, { recursive: true, force: true }); await mkdir(join(neutral, 'assets/fonts'), { recursive: true });
  await cp(join(here, 'fixtures/phase05-project/brand/brand-kit.json'), join(neutral, 'brand-kit.json'));
  await cp(join(here, 'fixtures/phase05-project/assets/fonts/inter-latin-wght.woff2'), join(neutral, 'assets/fonts/inter-latin-wght.woff2'));
  const imports = [await home.importFolder(neutral), await home.importFolder(join(overnight, '07-forgecad-brand-kit/brand-kits/forgecad')),
    await home.importFolder(join(overnight, '03-sound-library')), await home.importFolder(join(overnight, '08-logo-motion/concepts'))];
  check('imports: 2 brand kits, 31 sound packs, 5 motion items', imports.every((i) => i.ok) && imports[2].count === 31 && imports[3].count === 5, imports.map((i) => [i.kind, i.count, i.refused]));
  const refused = await home.importFolder(join(overnight, '04-creative-trends'));
  check('a folder without licence information is refused', Boolean(refused.refused), refused.refused);
  const lib = await home.library();
  check('every sound pack shows its licence; CC BY packs carry their credit', lib.sounds.length === 31 && lib.sounds.every((p) => p.license) && lib.sounds.filter((p) => p.attributionRequired).every((p) => p.attribution), lib.sounds.filter((p) => p.attributionRequired).map((p) => p.title));

  // ---------- Home ----------
  await js('location.reload()'); await sleep(1500);
  check('the app opens on Home with no project', await waitFor(() => js(`!!document.querySelector('[data-view="home"]')`)));
  await click('[data-home="library"]'); await waitFor(() => js(`document.querySelectorAll('.motion-card').length === 5`));
  await sleep(2500); await shot('home-library');
  check('Library shows motion items with live previews and sound packs with licence badges', await js(`document.querySelectorAll('.motion-card iframe').length === 5 && document.querySelectorAll('.pack .lic').length === 31`));
  await click('[data-home="kits"]'); await sleep(800); await shot('home-brand-kits');
  check('Brand Kits shows both kits and flags the missing ForgeCAD font files', await js(`document.querySelectorAll('.kit-card').length === 2 && /file missing/.test(document.querySelector('[data-kit="forgecad"]').textContent)`));
  await click('[data-home="projects"]'); await click('[data-action="new-project"]');
  await waitFor(() => js(`document.getElementById('new-project')?.open`));
  await click('[data-role="project-name"]'); await type('Launch teaser');
  await click('.kit-opt[data-kit="forgecad"]'); await shot('home-new-project');
  await click('[data-action="create-project"]');
  check('Create opens the new project in Brainstorm', await waitFor(async () => (await S()).ready && (await S()).project.name === 'Launch teaser', 15000));
  await js(`window.__ui.mode('brainstorm')`); await js(`window.__ui.sbView('canvas')`); await js(`window.__ui.panels({ layers: true, strip: true })`); await sleep(800);
  const root = session().root;
  check('the project lives in the Studio folder with its own copy of the kit', root.startsWith(join(studioDir, 'Projects')) && JSON.parse(await readFile(join(root, 'brand/brand-kit.json'), 'utf8')).id === 'forgecad', root);

  // ---------- Brainstorm: brief, own idea, Claude Code's ideas, promote ----------
  await click('[data-role="creative-brief"]'); await key('End', ['meta']);
  await type('\nLaunch teaser for the new release. 15 s. Calm, precise.');
  await sleep(1400);
  check('the creative brief saves to brief/creative-brief.md', /Calm, precise/.test(await readFile(join(root, 'brief/creative-brief.md'), 'utf8')));
  await click('[data-action="add-idea"]'); await type('Behind the scenes'); await click('[data-action="save-idea"]');
  check('Add idea creates an idea', await waitFor(async () => (await S()).ideas.some((i) => i.title === 'Behind the scenes')));
  // As Claude Code: answer a "Pitch ideas" brief by adding ideas to brainstorm/ideas.json (shared file, revision + 1).
  const ideasDoc = JSON.parse(await readFile(join(root, 'brainstorm/ideas.json'), 'utf8'));
  ideasDoc.ideas.push({ id: 'i-agent-1', kind: 'structure', title: 'Problem, proof, payoff', pitch: 'Name the pain in one line, prove the change with one number, end on the logo.',
    outline: [{ title: 'Hook', role: 'hook', objective: 'Name the pain.', onScreenCopy: 'Hours on every video?', spokenCopy: '', direction: 'Big type, calm rise.', durationFrames: 75 },
      { title: 'Proof', role: 'proof', objective: 'One number.', onScreenCopy: '16 h → 3 h', spokenCopy: '', direction: 'Number counts down.', durationFrames: 90 },
      { title: 'Payoff', role: 'cta', objective: 'The promise.', onScreenCopy: 'Edit less. Ship more.', spokenCopy: '', direction: 'Hold, then cut to logo.', durationFrames: 75 }],
    status: 'open', promotedTo: [], createdBy: 'agent:claude-code', createdAt: new Date().toISOString(), taskId: 'T-0001' },
  { id: 'i-agent-2', kind: 'hook', title: 'Silent first second', pitch: 'Open on a frozen frame with no sound, then snap into motion.', status: 'open', promotedTo: [], createdBy: 'agent:claude-code', createdAt: new Date().toISOString() });
  ideasDoc.revision += 1; ideasDoc.updatedBy = 'agent:claude-code';
  await writeFile(join(root, 'brainstorm/ideas.json'), JSON.stringify(ideasDoc, null, 2));
  check('ideas written by Claude Code appear without a reload', await waitFor(() => js(`!!document.querySelector('[data-idea="i-agent-1"]')`), 8000));
  await click('[data-idea="i-agent-1"]'); await shot('brainstorm-idea');
  await click('[data-action="promote-idea"]');
  check('Promote adds the outline as 3 scenes, replaces the untouched starter scene, and opens the canvas', await waitFor(async () => (await S()).scenes.length === 3 && !(await S()).scenes.some((s) => s.id === 's-opening') && (await js('window.__ui.state().mode')) === 'storyboard'));

  // ---------- Canvas ----------
  await js('window.__ui.canvasFit()'); await key('Escape'); await sleep(600);
  check('canvas: no right panel until something is selected', await js(`!document.getElementById('cv-panel')`));
  const cv = await rect('#canvas'); const tb = await rect('.cv-toolbar');
  check('canvas tools float at the bottom centre (like Figma)', tb && Math.abs(tb.x - cv.x) < 4 && cv.bottom - tb.bottom < 40, { cv, tb });
  await shot('canvas-overview');
  const scenes = (await S()).scenes;
  await click(`.frame[data-frame="${scenes[0].id}"] .frame-thumb`);
  check('selecting a frame opens the contextual right panel with one primary action', await waitFor(() => js(`!!document.getElementById('cv-panel') && !!document.querySelector('[data-action="approve-story"]')`)));
  await shot('canvas-selected');
  const before = (await S()).board.nodes.length;
  await drag(`.frame[data-frame="${scenes[1].id}"] .frame-thumb`, 40, 160);
  check('dragging a frame saves its position, not the order', await waitFor(async () => (await S()).board.nodes.length === before + 1) && (await S()).scenes.map((s) => s.id).join() === scenes.map((s) => s.id).join());
  await key('N'); const c2 = await rect('#canvas'); mouse('mouseDown', c2.left + 160, c2.top + 120); mouse('mouseUp', c2.left + 160, c2.top + 120); await sleep(500);
  await click('[data-role="note-text"]'); await type('Use the real numbers from the brief'); await sleep(1200); await shot('canvas-note'); await click(`.frame[data-frame="${scenes[2].id}"] .frame-thumb`);
  check('N then click adds a sticky note; typing saves it', await waitFor(async () => (await S()).board.nodes.some((x) => x.kind === 'note' && /real numbers/.test(x.text))));
  await click('#cv-layers .panel-head .icon'); await click('#sequence-strip .strip-head');
  check('scene list and sequence collapse', await js(`!document.getElementById('cv-layers') && !document.querySelector('.strip-list')`));
  await click('#sequence-strip .strip-head'); await click('.cv-float-btn.left');
  // Approve every story, from the panel.
  for (const s of scenes) { await click(`.frame[data-frame="${s.id}"] .frame-thumb`); await click('[data-action="approve-story"]'); await waitFor(async () => (await S()).scenes.find((x) => x.id === s.id).storyApproval); }
  check('Approve story on all 3 scenes', (await S()).scenes.every((s) => s.storyApproval));
  await click(`.frame[data-frame="${scenes[0].id}"] .frame-thumb`);
  check('after story approval the panel offers Send to Editor', await waitFor(() => js(`!!document.querySelector('[data-action="send-to-editor"]')`)));
  await shot('canvas-send-to-editor');

  // ---------- Editor: sound, logo motion, transition, approve shot ----------
  await click('[data-action="send-to-editor"]');
  check('Send to Editor opens the Editor on that scene with the Add panel', await waitFor(() => js(`window.__ui.state().mode === 'editor' && !!document.getElementById('add-panel')`)));
  await waitFor(() => js('window.__ui.frameReady()'), 15000);
  await click('[data-role="sound-search"]'); await type('swosh-20');
  await waitFor(() => js(`!!document.querySelector('[data-action="add-sound"]')`));
  await click('[data-action="add-sound"]');
  check('a Library sound is copied into the project and added to the scene', await waitFor(async () => (await S()).timeline.clips.some((c) => c.trackId === 't-sfx' && c.sceneId === scenes[0].id)), (await S()).timeline.clips.map((c) => c.source.path ?? c.source.kind));
  const sfx = (await S()).timeline.clips.find((c) => c.trackId === 't-sfx');
  const src = JSON.parse(await readFile(join(root, `${sfx.source.path}.source.json`), 'utf8'));
  check('the copied sound keeps its licence and source', Boolean(src.license && src.pack && src.from), src);
  await click(`.blk.scene[data-scene="${scenes[2].id}"]`);
  await click('[data-addtab="motion"]'); await waitFor(() => js(`document.querySelectorAll('[data-action="add-motion"]').length === 5`));
  await sleep(2500); await shot('editor-add-motion');
  await click('[data-motion="forgecad-logo-d-signature"] [data-action="add-motion"]');
  check('the construction logo animation becomes a scene after the selected one', await waitFor(async () => (await S()).scenes.some((s) => s.origin?.id === 'forgecad-logo-d-signature')), (await S()).scenes.map((s) => s.title));
  const logo = (await S()).scenes.find((s) => s.origin?.id === 'forgecad-logo-d-signature');
  const frag = await readFile(join(root, logo.composition.path), 'utf8');
  const orig = await readFile(join(overnight, '08-logo-motion/concepts/D-signature.scene.html'), 'utf8');
  const paths = (h) => [...h.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]).join('|');
  check('the logo artwork is copied unchanged (same path data as the source)', paths(frag) === paths(orig) && paths(orig).length > 100);
  await js(`window.__ui.seek(${logo.start + 20})`); await sleep(600);
  // Crossfade into the logo scene.
  await click(`.blk.scene[data-scene="${logo.id}"]`);
  await click('[data-addtab="transition"]'); await click('[data-transition="15"]');
  check('transition: crossfade 0.5 s into the logo scene', await waitFor(async () => (await S()).scenes.find((s) => s.id === logo.id).transitionIn?.frames === 15));
  await js(`window.__ui.seek(${logo.start + 75})`); await sleep(900); await shot('editor-logo-scene');
  // Approve every shot.
  for (const s of (await S()).scenes) {
    await click(`.blk.scene[data-scene="${s.id}"]`); await sleep(300);
    if (await js(`!!document.querySelector('[data-action="approve-shot"]')`)) { await click('[data-action="approve-shot"]'); await waitFor(async () => (await S()).scenes.find((x) => x.id === s.id).status === 'approved'); }
  }
  check('Approve shot on all scenes', await waitFor(async () => (await S()).scenes.every((s) => s.status === 'approved')), (await S()).scenes.map((s) => [s.title, s.status]));

  // ---------- Final review: lock, export, approve master ----------
  await key('4'); await sleep(600);
  await click('[data-action="lock-picture"]');
  check('Lock picture records the lock', await waitFor(async () => Boolean((await S()).final.pictureLock)));
  const t0 = Date.now();
  if ((await S()).tools?.ready) {
    await click('.final-actions .btn.primary'); await waitFor(() => js(`document.getElementById('export').open`));
    if (await js(`document.querySelectorAll('#export-profiles button.on').length`) !== 1) await click('#export-profiles button[data-profile="horizontal"]');
    await click('#export-start'); await click('#export .sheet-head button[aria-label="Close"]').catch(() => {});
    const done = await waitFor(async () => (await S()).renders.some((r) => ['complete', 'failed'].includes(r.status)), 300000);
    const r = (await S()).renders[0];
    R.metrics.exportSeconds = (Date.now() - t0) / 1000;
    check('export finishes and passes its checks (with the sound and the logo scene)', done && r.status === 'complete' && r.validation?.pass, [r.status, r.error, r.validationDetail?.checks.filter((c) => !c.pass)]);
    await sleep(800); await click('[data-action="approve-master"]');
    check('Approve as master pins the render for its format', await waitFor(async () => (await S()).final.masters.length === 1));
    await sleep(1200); await shot('final-review');
  } else check('export tools present (set LCS_FFMPEG to run the export step)', false, (await S()).tools);

  // ---------- Back to Home ----------
  await click('#home-open');
  check('‹ returns to Home and the project card shows progress', await waitFor(() => js(`!!document.querySelector('.project-card[data-project]')`)));
  await shot('home-projects');
  check('no console errors in the UI', consoleErrors.length === 0, consoleErrors.slice(0, 5));
  check('no blocked network requests', blocked.length === 0, blocked.slice(0, 5));
  R.passed = Object.values(R.checks).filter((c) => c.pass).length; R.total = Object.keys(R.checks).length;
  await writeFile(out, JSON.stringify(R, null, 2));
  console.log(`e2e: ${R.passed}/${R.total} checks passed`);
}

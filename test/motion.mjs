// Motion layer checks (M1 rhythm + M2 primitives and sound cues), no UI: node test/motion.mjs.
// Compiles test/fixtures/motion-project and checks the generated composition, then the rhythm operations.
import { rm, cp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadProject, compileProject, musicSegments } from '../src/main/project.mjs';
import { expandMotion, motionTokens } from '../src/shared/motion.mjs';
import { resolveTime, resolveDuration, beatGrid, parseTime } from '../src/shared/rhythm.mjs';
import { runOps, History } from '../src/main/ops.mjs';

const root = fileURLToPath(new URL('../out.nosync/motion-test', import.meta.url));
const outDir = fileURLToPath(new URL('../out.nosync/motion-test-comp', import.meta.url));
await rm(root, { recursive: true, force: true });
await cp(fileURLToPath(new URL('./fixtures/motion-project', import.meta.url)), root, { recursive: true });
let failed = 0; const ok = (n, c, x) => { if (!c) failed++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : JSON.stringify(x ?? '').slice(0, 300)); };

// ---------- Time expressions ----------
const rh = { tempo: { bpm: 120, offsetSeconds: 0.5, beatsPerBar: 4 }, marks: [{ id: 'logo', at: 'bar:4' }] };
const T = (e, extra = {}) => resolveTime(e, { fps: 30, rhythm: rh, ...extra });
ok('beat:0 is the tempo offset', T('beat:0') === 15);
ok('beats, 16ths and bars', T('beat:4') === 75 && T('16th:4') === 30 && T('bar:1') === 75, [T('beat:4'), T('16th:4'), T('bar:1')]);
ok('mark ids with hyphens still read', resolveTime('mark:end-cue-1beat', { fps: 30, rhythm: { ...rh, marks: [{ id: 'end-cue', at: 'beat:4' }] } }) === 60);
ok('marks with offsets in beats, frames and seconds', T('mark:logo') === 255 && T('mark:logo-0.5beat') === 248 && T('mark:logo+2f') === 257 && T('mark:logo+0.1s') === 258, [T('mark:logo'), T('mark:logo-0.5beat')]);
ok('plain seconds count from the scene start', T('1.2', { sceneStart: 225 }) === 261 && T('6f', { sceneStart: 225 }) === 231);
ok('lengths in seconds, frames, beats and 16ths', resolveDuration('0.08', { fps: 30, rhythm: rh }) === 0.08 && resolveDuration('1 16th', { fps: 30, rhythm: rh }) === 0.125 && resolveDuration('0.5beat', { fps: 30, rhythm: rh }) === 0.25);
const bad = ['beat:', 'mark:', 'beat:3 + 2x', 'soon', ''].map((e) => { try { parseTime(e); return null; } catch (x) { return x.message; } });
ok('bad expressions are refused with a readable message', bad.every((m) => m && m.length > 8), bad);
let noTempo; try { resolveTime('beat:2', { fps: 30, rhythm: {} }); } catch (e) { noTempo = e.message; }
ok('beats without a tempo are refused', /no tempo/.test(noTempo ?? ''), noTempo);
const grid = beatGrid(rh, 30, 315);
ok('beat grid: beats from the offset (beat -1 at frame 0), bars flagged', grid[0].frame === 0 && grid[0].beat === -1 && !grid[0].bar && grid[1].frame === 15 && grid[1].bar && grid.filter((g) => g.bar).length === 5, grid.slice(0, 5));

// ---------- Compile the fixture ----------
const { data, errors } = await loadProject(root);
ok('fixture loads (rhythm, motion and sound kit validate)', errors.length === 0, errors);
const comp = await compileProject(root, 'vertical', outDir, data);
const html = await readFile(`${outDir}/index.html`, 'utf8');
const delays = (re) => [...html.matchAll(re)].map((m) => Number(m[1]));
ok('compiles; total 315 frames', comp.totalFrames === 315);
// Typing: 20 characters from beat:1 (1.0 s) at 34 characters per second; backspace from beat:4 (2.5 s) at 50 per second, last character first.
const chars = [...html.matchAll(/<span style="animation:lcs-char-in 1ms step-end ([\d.]+)s both,lcs-char-out 1ms step-end ([\d.]+)s forwards">/g)].map((m) => [+m[1], +m[2]]);
ok('type: one span per character, timed from the beat', chars.length === 20 && chars[0][0] === 1 && Math.abs(chars[19][0] - (1 + 19 / 34)) < 1e-3, chars.slice(0, 3));
ok('backspace: last character leaves first', Math.abs(chars[19][1] - 2.5) < 1e-3 && Math.abs(chars[0][1] - (2.5 + 19 / 50)) < 1e-3, [chars[0], chars[19]]);
const carets = [...html.matchAll(/class="lcs-caret-at" style="animation:([^"]+)"/g)].map((m) => m[1]);
ok('caret: one per letter; the last blinks after typing, then steps back as letters are deleted', carets.length === 20 && /lcs-char-in 1ms step-end 1s both,lcs-char-out 1ms step-end 1\.0294s forwards/.test(carets[0]) && /lcs-blink 1\.06s step-end 1\.6s infinite,lcs-char-out 1ms step-end 2\.5s forwards/.test(carets[19]) && /lcs-char-in 1ms step-end 2\.86s forwards,lcs-char-out 1ms step-end 2\.88s forwards$/.test(carets[0]), [carets[0], carets[19]]);
const words = delays(/class="lcs-w" style="--lcs-d:[\d.]+em;animation:lcs-in-rise [\d.]+s [^ ]+ ([\d.]+)s both/g);
ok('split words land on 16th notes (frames 90, 94, 98)', words.join() === [90 / 30, 94 / 30, 98 / 30].map((x) => +x.toFixed(4)).join(), words);
ok('rise uses the brand ease token and an exit', /animation:lcs-in-rise 0\.36s cubic-bezier\(\.16,1,\.3,1\) 0\.5s both,lcs-out-sink 0\.25s cubic-bezier\(\.55,0,\.75,\.2\) 2\.5s forwards/.test(html));
// s-close starts at frame 225: delays are relative to it.
ok('pop on the logo mark (frame 255 = 1 s into the scene), brand scale 0.5', /--lcs-s:0\.5;animation:lcs-in-pop 0\.32s [^ ]+ 1s both/.test(html));
ok('count: from 0 to 128 at beat 14.5', /--lcs-n0:0;--lcs-n1:128;counter-reset:lcs-n var\(--lcs-n\);animation:lcs-in-count 0\.8s [^ ]+ 0\.2667s both/.test(html) && /::after\{content:counter\(lcs-n\)\}/.test(html));
ok('draw: the HTML wrapper animates --lcs-draw from beat 14 (scene start); its strokes read it', /lcs-in-draw 0\.8s [^ ]+ 0s both/.test(html) && /\[data-lcs-id="s-close-2"\] :is\(path[^)]*\)\{stroke-dasharray:1;stroke-dashoffset:var\(--lcs-draw\)\}/.test(html));
ok('push: the whole scene scales to 1.05 over its 3 s', /--lcs-s:1\.05;animation:lcs-in-push 3s linear 0s both/.test(html));
ok('settle from above, then erase on mark:logo+3beat', /--lcs-x:0em;--lcs-y:-1\.2em;background:linear-gradient[^;]*;animation:lcs-in-settle 0\.42s [^ ]+ 1\.5s both,lcs-out-erase 0\.45s [^ ]+ 2\.5s forwards/.test(html));

// Sound cues.
const cues = [...html.matchAll(/<audio id="cue-snd-\d+" src="([^"]+)" data-start="([\d.]+)"[^>]*data-volume="([\d.]+)"[^>]*data-cue="(\w+)"/g)].map((m) => ({ file: m[1], t: +m[2], vol: +m[3], cue: m[4] }));
const at = (name) => cues.filter((c) => c.cue === name).map((c) => Math.round(c.t * 30));
const text = [...'Build me a robot arm'];
const keyFrames = text.map((ch, i) => (i % 2 === 0 && ch.trim() ? 30 + Math.round((i / 34) * 30) : null)).filter((x) => x !== null);
const delFrames = [...text].reverse().map((ch, i) => (i % 2 === 0 && ch.trim() ? 75 + Math.round((i / 50) * 30) : null)).filter((x) => x !== null);
ok('a key sound on every 2nd typed or deleted letter (not on spaces)', at('type').join() === [...keyFrames, ...delFrames].join(), [at('type'), keyFrames, delFrames]);
ok('tick on the kicker (frame 15), each word (90, 94, 98), the count (233) and the logo (255)', at('tick').join() === '15,90,94,98,233,255', at('tick'));
ok('snap on the settle (270), air on the erase (300), none on draw and push', at('snap').join() === '270' && at('air').join() === '300', [at('snap'), at('air')]);
ok('repeated sounds rotate through the kit files', new Set(cues.filter((c) => c.cue === 'tick').map((c) => c.file)).size === 3);
ok('cue volume = kit volume', cues.find((c) => c.cue === 'type').vol === 0.5);

// Music regions: silence 248–255 (half a beat before the logo), duck -6 dB 270–300.
const music = [...html.matchAll(/<audio id="clip-c-music[^"]*" [^>]*data-start="([\d.]+)" data-duration="([\d.]+)" data-media-start="([\d.]+)" data-volume="([\d.]+)" data-fade-in="([\d.]+)" data-fade-out="([\d.]+)"/g)].map((m) => m.slice(1).map(Number));
ok('music splits around the silence and the duck', music.length === 3 && Math.round(music[0][1] * 30) === 248 && Math.round(music[1][0] * 30) === 255 && Math.round(music[2][0] * 30) === 270, music);
ok('the media time continues across the silence', Math.abs(music[1][2] - 255 / 30) < 1e-4);
ok('duck lowers 0.8 by 6 dB, anti-click fades only at the silence', Math.abs(music[2][3] - 0.8 * 10 ** (-6 / 20)) < 1e-3 && music[0][5] === 0.012 && music[1][4] === 0.012 && music[0][4] === 0.5, music.map((m) => m.slice(3)));
ok('no regions: one music element, as before', musicSegments({ startFrame: 0, durationFrames: 300 }, []).length === 1);

// Change the tempo: beat-timed motion and sound move with it, and anything pushed out of its scene is reported.
const fast = structuredClone(data); fast['edit/rhythm.json'].tempo.bpm = 150;
let fe; try { await compileProject(root, 'vertical', `${outDir}-fast`, fast); } catch (e) { fe = e; }
ok('a faster tempo moves the close scene\'s beats before the scene: reported, not hidden', fe?.errors?.length === 4 && fe.errors.every((x) => x.file === 'scenes/s-close/scene.html' && /outside its scene/.test(x.message)), fe?.errors);
const openHtml = await readFile(`${root}/scenes/s-open/scene.html`, 'utf8');
const ex150 = expandMotion(openHtml, { sceneId: 's-open', file: 'x', sectionStart: 0, sceneStart: 0, sceneEnd: 120, fps: 30, rhythm: fast['edit/rhythm.json'], tokens: motionTokens(data['brand/motion.json']), soundKit: data['brand/sound-kit.json'] });
ok('at 150 BPM the caret starts at beat 1 = 0.9 s and the first key sound moves with it', /class="lcs-caret-at" style="animation:lcs-char-in 1ms step-end 0\.9s both/.test(ex150.html) && ex150.cues.find((c) => c.sound === 'type').frame === 27);

// ---------- Errors are reported per file, never silently skipped ----------
const tok = motionTokens(data['brand/motion.json']); const kit = data['brand/sound-kit.json'];
const ctx = { sceneId: 'x', file: 'scenes/x/scene.html', sectionStart: 0, sceneStart: 0, sceneEnd: 90, fps: 30, rhythm: rh, tokens: tok, soundKit: kit };
const errOf = (h) => { try { expandMotion(h, ctx); return null; } catch (e) { return e.errors?.map((x) => x.message).join(' | ') ?? String(e); } };
const onSvg = expandMotion('<svg><path data-m="draw" data-at="0.5" pathLength="1" d="M0 0H9"/></svg>', ctx).html;
ok('verbs also work on SVG elements (lcs-svgtime.js retimes them in the composition); draw on a bare path reads its own number', /stroke-dasharray:1;stroke-dashoffset:var\(--lcs-draw\);animation:lcs-in-draw/.test(onSvg), onSvg);
ok('unknown verb', /unknown verb "spin"/.test(errOf('<div data-m="spin">a</div>') ?? ''));
ok('bad time', /is not a time/.test(errOf('<div data-m="rise" data-at="soon">a</div>') ?? ''));
ok('unknown sound', /no sound "boom"/.test(errOf('<div data-m="rise" data-sound="boom">a</div>') ?? ''));
ok('outside the scene', /outside its scene/.test(errOf('<div data-m="rise" data-at="beat:8">a</div>') ?? ''));
ok('type needs plain text', /plain text/.test(errOf('<div data-m="type"><b>a</b></div>') ?? ''));
ok('typing that runs past the scene', /typing ends/.test(errOf(`<div data-m="type" data-at="2.5">${'x'.repeat(60)}</div>`) ?? ''));
ok('animation in style conflicts', /remove "animation"/.test(errOf('<div data-m="rise" style="animation:x 1s">a</div>') ?? ''));
ok('unknown ease token', /no ease "bouncy"/.test(errOf('<div data-m="rise" data-ease="bouncy">a</div>') ?? ''));
ok('out before in', /must be after its start/.test(errOf('<div data-m="rise" data-at="1" data-out="0.5">a</div>') ?? ''));
ok('elements without motion attributes are untouched', expandMotion('<div class="a" style="color:red">x</div><img src="a.png">', ctx).html === '<div class="a" style="color:red">x</div><img src="a.png">');
ok('silent default when the kit has no such sound', expandMotion('<div data-m="wipe">a</div>', { ...ctx, soundKit: { sounds: {} } }).cues.length === 0);

// New verbs: travel (from an offset), press and glow (events: no fill before or after).
const ev = expandMotion('<span data-m="travel" data-at="0.5" data-from-x="40cqw" data-from-y="-2em"><svg></svg></span><b data-m="press" data-at="1" data-ring="1.2em">Go</b><div data-m="glow" data-at="1.5" data-dur="1">x</div>', { ...ctx, soundKit: { sounds: { click: { files: ['assets/x.ogg'], volume: 1, seconds: 0.3 } } } });
ok('travel starts at its offset and stays (fill both)', /--lcs-x:40cqw;--lcs-y:-2em;animation:lcs-in-travel 0\.55s [^ ]+ 0\.5s both/.test(ev.html), ev.html);
ok('press and glow are events: no fill, ring size from data-ring', /--lcs-ring-size:1\.2em;animation:lcs-in-press 0\.3s [^ ]+ 1s none/.test(ev.html) && /animation:lcs-in-glow 1s linear 1\.5s none/.test(ev.html));
ok('press plays the click sound on its frame', ev.cues.length === 1 && ev.cues[0].sound === 'click' && ev.cues[0].frame === 30);
ok('travel needs a length with a unit', /must be a length/.test(errOf('<i data-m="travel" data-from-x="40">x</i>') ?? ''));
// The two composer scenes in the Library expand without errors, at seconds (a Library item has no beat grid).
for (const [idc, len, chars] of [['prompt-composer', 4.6, 58], ['forgecad-agent-composer', 4.8, 76]]) {
  const frag = await readFile(fileURLToPath(new URL(`../../product-planning/motion-system/library-items/${idc}/fragment.html`, import.meta.url)), 'utf8');
  const kit = { sounds: { type: { files: ['assets/t.wav'], volume: 1, seconds: 0.3 }, click: { files: ['assets/c.ogg'], volume: 1, seconds: 0.3 } } };
  let ex; try { ex = expandMotion(frag, { sceneId: idc, file: idc, sectionStart: 0, sceneStart: 0, sceneEnd: Math.round(len * 30), fps: 30, rhythm: {}, tokens: motionTokens(null), soundKit: kit }); } catch (e) { ex = { err: e.message }; }
  const letters = (ex.html ?? '').match(/class="lcs-caret-at"/g)?.length;
  ok(`${idc}: expands; ${chars} typed letters with carets, one click on Send, key sounds`, !ex.err && letters === chars && ex.cues.filter((c) => c.sound === 'click').length === 1 && ex.cues.filter((c) => c.sound === 'type').length > 20, ex.err ?? [letters, ex.cues.length]);
}

// A compile with a motion error throws with file errors (the app shows them; the last good preview stays).
await writeFile(`${root}/scenes/s-open/scene.html`, '<div data-m="rise" data-at="beat:99">late</div>');
let ce; try { await compileProject(root, 'vertical', `${outDir}-bad`); } catch (e) { ce = e; }
ok('compile reports motion errors by file', ce?.errors?.[0]?.file === 'scenes/s-open/scene.html', ce?.errors);

// ---------- Rhythm operations ----------
await rm(root, { recursive: true, force: true });
await cp(fileURLToPath(new URL('./fixtures/motion-project', import.meta.url)), root, { recursive: true });
const rd = async (f) => JSON.parse(await readFile(`${root}/${f}`, 'utf8'));
const h = new History();
const run = async (label, ops) => { const r = await runOps(root, ops, { validateOps: true }); if (r.after && Object.keys(r.after).length) h.push({ label, ops, before: r.before, revisionsAfter: r.revisions }); return r; };
const r0 = await rd('edit/rhythm.json');
let r = await run('Tempo 108', [{ op: 'setTempo', tempo: { bpm: 108, offsetSeconds: 0.13, beatsPerBar: 4 } }]);
ok('setTempo writes the grid', (await rd('edit/rhythm.json')).tempo.bpm === 108 && !r.refused, r);
r = await run('Mark', [{ op: 'setMark', mark: { id: 'hit', label: 'Hit', at: 'beat:20' } }]);
ok('setMark adds a mark', (await rd('edit/rhythm.json')).marks.some((m) => m.id === 'hit'));
r = await run('Mark again', [{ op: 'setMark', mark: { id: 'hit', at: 'beat:21' } }]);
ok('setMark replaces a mark with the same id', (await rd('edit/rhythm.json')).marks.filter((m) => m.id === 'hit').map((m) => m.at).join() === 'beat:21');
r = await runOps(root, [{ op: 'setMark', mark: { id: 'chain', at: 'mark:hit' } }], { validateOps: true });
ok('a mark on a mark is refused', Boolean(r.refused), r);
r = await runOps(root, [{ op: 'setRegion', region: { id: 'back', kind: 'silence', from: 'beat:8', to: 'beat:7' } }]);
ok('a region that ends before it starts is refused', /end after/.test(r.refused ?? ''), r);
r = await runOps(root, [{ op: 'setRegion', region: { id: 'd', kind: 'duck', from: 'beat:8', to: 'beat:9' } }]);
ok('a duck needs a level', /needs a level/.test(r.refused ?? ''), r);
r = await runOps(root, [{ op: 'removeMark', markId: 'logo' }]);
ok('a mark used by a region cannot be removed', /uses this mark/.test(r.refused ?? ''), r);
r = await runOps(root, [{ op: 'setTempo', tempo: null }]);
ok('clearing the tempo is refused while marks use beats', /uses beats/.test(r.refused ?? ''), r);
await h.undo(root); await h.undo(root); await h.undo(root);
const strip = (d) => JSON.stringify({ ...d, revision: 0, updatedBy: '' });
ok('three undos restore rhythm.json exactly', strip(await rd('edit/rhythm.json')) === strip(r0));
await mkdir(`${root}/review`, { recursive: true }); await writeFile(`${root}/review/final.json`, JSON.stringify({ schemaVersion: 1, revision: 1, updatedBy: 'app', masters: [], pictureLock: { at: '2026-11-25T10:00:00Z' } }));
r = await runOps(root, [{ op: 'setTempo', tempo: { bpm: 100, offsetSeconds: 0, beatsPerBar: 4 } }]);
ok('a locked picture keeps its beat grid', /picture is locked/.test(r.refused ?? ''), r);

console.log(failed ? `${failed} FAILED` : 'all motion checks passed');
process.exit(failed ? 1 : 0);

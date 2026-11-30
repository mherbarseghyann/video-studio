// Restart check: the app was closed after the UI suite; undo history must still work.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function runHarness({ win, root, getState, out }) {
  const wc = win.webContents; wc.focus();
  const R = { checks: {} };
  const check = (n, pass, detail) => { R.checks[n] = { pass: Boolean(pass), detail }; console.log(`${pass ? 'PASS' : 'FAIL'} ${n}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 200)); };
  await sleep(6000);
  const st = await getState();
  check('undo history is back after a restart', Boolean(st.history.undo), st.history);
  const snap = async () => (await Promise.all(['storyboard/scenes.json', 'edit/timeline.json', 'edit/captions.json', 'storyboard/comments.json'].map((f) => readFile(join(root, f), 'utf8')))).join('\n');
  const before = await snap();
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'z', modifiers: ['meta'] }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'z', modifiers: ['meta'] });
  await sleep(1500);
  check(`⌘Z after restart undoes "${st.history.undo}"`, (await snap()) !== before && (await getState()).history.redo === st.history.undo, (await getState()).history);
  R.passed = Object.values(R.checks).filter((c) => c.pass).length; R.total = Object.keys(R.checks).length;
  await writeFile(out, JSON.stringify(R, null, 2));
  console.log(`persist: ${R.passed}/${R.total} checks passed`);
}

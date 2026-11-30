// Live round trip: create a brief through the real sheet, then keep running and screenshot every refresh.
import { writeFile, mkdir, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ipcMain } from 'electron';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function runHarness({ win, shots, getState }) {
  await mkdir(shots, { recursive: true });
  const wc = win.webContents; wc.setFrameRate(30); wc.focus();
  const js = (c) => wc.executeJavaScript(c);
  const shot = async (name) => { await sleep(700); const img = await wc.capturePage(); await writeFile(join(shots, `${name}.png`), img.toPNG()); };
  const click = async (sel, modifiers = []) => { const r = await js(`window.__ui.rect(${JSON.stringify(sel)})`); for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: Math.round(r.x), y: Math.round(r.y), button: 'left', clickCount: 1, modifiers }); await sleep(250); };
  const type = async (t) => { for (const ch of t) wc.sendInputEvent({ type: 'char', keyCode: ch }); await sleep(150); };
  await sleep(6000);
  await click('.modes button[data-mode="storyboard"]');
  for (const [i, sid] of (process.env.LIVE_SCENES ?? 's-footage').split(',').entries()) await click(`.card[data-scene="${sid}"]`, i ? ['meta'] : []);
  await click('#brief-open');
  await click('#brief-text');
  await type(process.env.LIVE_BRIEF ?? 'Demo: split its long caption into two short ones that move with the scene. Music: propose a longer fade-out at the end.');
  await click('#brief-save');
  await sleep(1500);
  await shot('01-brief-saved');
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  let n = 1; let t = null;
  ipcMain.on('preview:ready', () => { clearTimeout(t); t = setTimeout(async () => {
    const s = await getState();
    for (const m of ['review', 'storyboard']) { await js(`window.__ui.mode('${m}')`); await shot(`${String(++n).padStart(2, '0')}-${m}`); }
    await appendFile(join(shots, 'live-log.jsonl'), JSON.stringify({ at: new Date().toISOString(), tasks: s.tasks.map((x) => [x.task.id, x.state]), agentChanges: s.agentChanges, scenes: s.scenes.map((x) => [x.id, x.status, x.onScreenCopy]) }) + '\n');
  }, 1500); });
  return 'stay';
}

// Final screenshots of a project state: Review (newest result), Storyboard, Editor.
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function runHarness({ win, shots }) {
  await mkdir(shots, { recursive: true });
  const wc = win.webContents; wc.setFrameRate(30);
  const js = (c) => wc.executeJavaScript(c);
  const shot = async (name) => { await sleep(1200); await writeFile(join(shots, `${name}.png`), (await wc.capturePage()).toPNG()); };
  const click = async (sel) => { const r = await js(`window.__ui.rect(${JSON.stringify(sel)})`); for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: Math.round(r.x), y: Math.round(r.y), button: 'left', clickCount: 1 }); await sleep(300); };
  await sleep(7000);
  await js(`window.__ui.mode('review')`); await sleep(800);
  await click('.q-item[data-key="t:T-0002"]'); await shot('20-review-claude-result');
  await js(`window.__ui.mode('storyboard')`); await click('.card[data-scene="s-footage"]'); await shot('21-storyboard-claude-edits');
  await js(`window.__ui.mode('editor')`); await click('.blk.scene[data-scene="s-footage"]'); await shot('22-editor-claude-edit');
}

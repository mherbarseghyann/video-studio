// One-off visual audit (not a suite): every project stage and overlay at the minimum and a large window.
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function runHarness({ win, shots, getState }) {
  const wc = win.webContents; const js = (c) => wc.executeJavaScript(c); await mkdir(shots, { recursive: true });
  const errs = []; wc.on('console-message', (e) => { if (e.level >= 2) errs.push(e.message.slice(0, 160)); });
  await sleep(2500);
  const S = await getState();
  const shot = async (n) => { await sleep(900); await writeFile(join(shots, n + '.png'), (await wc.capturePage()).toPNG()); };
  for (const [w, h] of [[1100, 700], [1600, 1000]]) {
    win.setContentSize(w, h); await sleep(800);
    await js(`window.__ui.mode('brainstorm')`); await shot(`${w}-1-brainstorm`);
    await js(`window.__ui.mode('storyboard'); window.__ui.sbView('canvas'); window.__ui.panels({ layers: true, strip: true })`); await sleep(600); await js(`window.__ui.canvasFit && window.__ui.canvasFit()`); await shot(`${w}-2-canvas`);
    await js(`document.querySelector('.frame[data-frame="${S.scenes[1].id}"] .frame-thumb').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 1, clientY: 1 }))`);
    await js(`document.querySelector('.frame[data-frame="${S.scenes[1].id}"] .frame-thumb').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))`);
    await js(`document.getElementById('canvas').dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))`); await shot(`${w}-3-canvas-selected`);
    await js(`window.__ui.sbView('grid')`); await shot(`${w}-4-grid`); await js(`window.__ui.sbView('canvas')`);
    await js(`window.__ui.mode('editor')`); await sleep(1500); await js(`window.__ui.seek(${S.scenes[2].start + 60})`); await shot(`${w}-5-editor`);
    await js(`document.querySelector('[data-action="open-add"]').click()`); await shot(`${w}-6-editor-add`); await js(`document.querySelector('[data-action="open-add"]').click()`);
    await js(`window.__ui.mode('final')`); await shot(`${w}-7-final`);
    await js(`window.__ui.mode('review')`); await shot(`${w}-8-activity`);
    await js(`document.querySelector('.pmenu-btn').click()`); await shot(`${w}-9-menu`); await js(`document.querySelector('.pmenu-btn').click()`);
    await js(`document.getElementById('brief-open').click()`); await shot(`${w}-10-brief`); await js(`document.getElementById('brief').close()`);
  }
  const over = await js(`[...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1; }).slice(0, 6).map((e) => e.className || e.tagName)`);
  console.log('OVER', JSON.stringify(over), 'ERRS', JSON.stringify(errs.slice(0, 5)));
}

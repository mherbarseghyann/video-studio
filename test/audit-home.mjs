// One-off visual audit (not a suite): Home pages at two window sizes.
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function runHarness({ win, shots }) {
  const wc = win.webContents; const js = (c) => wc.executeJavaScript(c); await mkdir(shots, { recursive: true });
  const errs = []; wc.on('console-message', (e) => { if (e.level >= 2) errs.push(e.message.slice(0, 160)); });
  for (const [w, h] of [[1440, 900], [1100, 700]]) {
    win.setContentSize(w, h); await sleep(1500);
    for (const tab of ['projects', 'library', 'kits']) {
      await js(`document.querySelector('[data-home="${tab}"]').click()`); await sleep(tab === 'library' ? 4500 : 1500);
      await writeFile(join(shots, `${w}-${tab}.png`), (await wc.capturePage()).toPNG());
      if (tab === 'library') { await js(`document.querySelector('.home-main').scrollTop = 1400`); await sleep(2500); await writeFile(join(shots, `${w}-library-2.png`), (await wc.capturePage()).toPNG()); await js(`document.querySelector('.home-main').scrollTop = 0`); }
      const over = await js(`(() => { const m = document.querySelector('.home-main'); const bad = [...document.querySelectorAll('.home-main *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > m.getBoundingClientRect().right + 1; }).slice(0, 5).map((e) => e.className || e.tagName); return { scrollW: m.scrollWidth, clientW: m.clientWidth, bad }; })()`);
      console.log('LAYOUT', w, tab, JSON.stringify(over));
    }
  }
  console.log('ERRS', JSON.stringify(errs.slice(0, 5)));
}

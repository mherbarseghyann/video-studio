// Export with FFmpeg missing: the sheet says what is missing and offers a fix; Export stays disabled.
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function runHarness({ win, out, shots }) {
  const R = { checks: {} }; const wc = win.webContents; wc.focus();
  const js = (c) => wc.executeJavaScript(c);
  const check = (n, pass, detail) => { R.checks[n] = { pass: Boolean(pass), detail }; console.log(`${pass ? 'PASS' : 'FAIL'} ${n}`, detail ?? ''); };
  await mkdir(shots, { recursive: true });
  await sleep(6000);
  await js(`document.getElementById('export-open').click()`); await sleep(1500);
  const rows = await js(`[...document.querySelectorAll('#export-tools .tool')].map(t => ({ ok: t.classList.contains('ok'), text: t.textContent }))`);
  check('FFmpeg row shows missing with the reason', rows[0] && !rows[0].ok && /not found/.test(rows[0].text), rows[0]?.text);
  check('install advice and "Choose ffmpeg…" are offered', await js(`!!document.querySelector('[data-action="locate-ffmpeg"]') && /brew install ffmpeg/.test(document.getElementById('export-tools').textContent)`));
  check('Export button is disabled', await js(`document.getElementById('export-start').disabled`));
  await sleep(500); await writeFile(join(shots, '34-export-no-ffmpeg.png'), (await wc.capturePage()).toPNG());
  R.passed = Object.values(R.checks).filter((c) => c.pass).length; R.total = Object.keys(R.checks).length;
  await writeFile(out, JSON.stringify(R, null, 2));
  console.log(`notools: ${R.passed}/${R.total} checks passed`);
}

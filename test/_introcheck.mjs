// One-off proof (not a suite): a real 9:16 export of the project with validation.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function runHarness({ win, getState }) {
  const js = (c) => win.webContents.executeJavaScript(c); await sleep(3000); await js(`window.__ui.mode('editor')`);
  for (let i = 0; i < 80 && !(await js('window.__ui.frameReady()')); i++) await sleep(250);
  const t0 = Date.now(); await js(`window.studio.startExport(['vertical'], 'high')`);
  for (let i = 0; i < 900; i++) { const r = (await getState()).renders[0]; if (r && ['complete', 'failed', 'cancelled'].includes(r.status)) break; await sleep(1000); }
  const r = (await getState()).renders[0];
  console.log('export', r?.id, r?.status, `${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify(r?.validation), JSON.stringify(r?.validationDetail?.checks?.filter((c) => !c.pass)), JSON.stringify(r?.validationDetail?.match?.map((m) => `${m.title} ${m.ssim}`)), r?.error ?? '');
}

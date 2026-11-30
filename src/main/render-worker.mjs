// Export worker: runs in an Electron utility process so the UI never waits on a render.
// Messages in: { type: 'start', compDir, outFile, fps, quality } | { type: 'cancel' }.
// Messages out: { type: 'progress', percent, stage } | { type: 'done', seconds } | { type: 'cancelled' } | { type: 'error', message }.
const port = process.parentPort;
const abort = new AbortController();
let started = false;

port.on('message', async (e) => {
  const m = e.data;
  if (m.type === 'cancel') { abort.abort(); return; }
  if (m.type !== 'start' || started) return;
  started = true;
  const t0 = performance.now();
  try {
    const { createRenderJob, executeRenderJob } = await import('@hyperframes/producer');
    // PNG frame extraction keeps footage as sharp as the preview (JPEG frames measured 0.87 SSIM on upscaled 16:9 footage).
    // One capture worker: with parallel workers (interleaved frames) 2 of 3 workers drew CSS animations ~5 frames early,
    // so titles jumped back and forth every third frame (measured on "Walk & Talk", 2026-11-24). LCS_RENDER_WORKERS overrides for tests.
    const job = createRenderJob({ fps: m.fps, quality: m.quality, videoFrameFormat: 'png', workers: +(process.env.LCS_RENDER_WORKERS ?? 1) });
    let last = -1;
    await executeRenderJob(job, m.compDir, m.outFile, (j) => {
      const p = Math.floor(j.progress ?? 0);
      if (p !== last) { last = p; port.postMessage({ type: 'progress', percent: p, stage: j.currentStage ?? j.status ?? '' }); }
    }, abort.signal);
    port.postMessage({ type: 'done', seconds: (performance.now() - t0) / 1000 });
  } catch (err) {
    if (abort.signal.aborted) port.postMessage({ type: 'cancelled' });
    else port.postMessage({ type: 'error', message: String(err?.message ?? err).slice(0, 600) });
  }
  setTimeout(() => process.exit(0), 100);
});

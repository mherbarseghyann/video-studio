import { useEffect, useRef, useState } from 'react';
import { useStudio, useUi, setUi, api, handle, toast } from '../store';
import { setMode } from '../App';
import { Chip, cx } from '../util';

/** Local export: choose formats and quality; renders go to <project>/renders/ and never overwrite. */
export function ExportSheet() {
  const S = useStudio()!; const u = useUi();
  const ref = useRef<HTMLDialogElement>(null);
  const [profiles, setProfiles] = useState<string[]>([S.profile.id]);
  const [quality, setQuality] = useState<'draft' | 'standard' | 'high'>('standard');
  useEffect(() => {
    const d = ref.current!;
    if (u.exportOpen && !d.open) { setProfiles([S.profile.id]); d.showModal(); void api().toolsStatus(); }
    if (!u.exportOpen && d.open) d.close();
  }, [u.exportOpen]);
  const t = S.tools;
  const active = S.renders.filter((r) => ['queued', 'rendering', 'validating'].includes(r.status));
  const recent = S.renders.filter((r) => !['queued', 'rendering', 'validating'].includes(r.status)).slice(0, 3);
  const toggle = (id: string) => setProfiles(profiles.includes(id) ? profiles.filter((p) => p !== id) : [...profiles, id]);
  const start = async () => {
    const r = await api().startExport(profiles, quality);
    if (r.refused) toast(r.refused, true); else toast(`Export started: ${r.ids?.length} file${r.ids?.length === 1 ? '' : 's'}`);
  };
  return (
    <dialog id="export" className="sheet" ref={ref} onClose={() => setUi({ exportOpen: false })}>
      <div className="sheet-head"><h2>Export video</h2><button className="icon ghost" type="button" aria-label="Close" onClick={() => setUi({ exportOpen: false })}>✕</button></div>
      <p className="muted small">Renders on this Mac from the same composition as the preview. Each export gets its own folder in <code>renders/</code>; nothing is overwritten or uploaded.</p>
      <label className="field-label">Formats</label>
      <div className="chips" id="export-profiles">{S.project.profiles.map((p) => <button key={p.id} type="button" className={profiles.includes(p.id) ? 'on' : ''} data-profile={p.id} onClick={() => toggle(p.id)}>{p.label}</button>)}</div>
      <label className="field-label" htmlFor="export-quality">Quality</label>
      <select id="export-quality" value={quality} onChange={(e) => setQuality(e.target.value as typeof quality)}>
        <option value="draft">Draft — fastest, for checking timing</option><option value="standard">Standard — for review and posting</option><option value="high">High — final master</option>
      </select>
      <div className="tools" id="export-tools">
        <ToolRow ok={Boolean(t?.ffmpeg.ok)} name="FFmpeg" detail={t?.ffmpeg.ok ? `${t.ffmpeg.version}` : t?.ffmpeg.problem ?? 'checking…'}>
          {t && !t.ffmpeg.ok && <><p className="muted small">{t.ffmpeg.install}</p><button className="btn" type="button" data-action="locate-ffmpeg" onClick={async () => handle(await api().locateFfmpeg(), 'FFmpeg found')}>Choose ffmpeg…</button></>}
        </ToolRow>
        <ToolRow ok={Boolean(t?.ffprobe.ok)} name="ffprobe" detail={t?.ffprobe.ok ? 'found' : 'not found (installed with FFmpeg)'} />
        <ToolRow ok={Boolean(t?.browser.ok)} name="Render browser" detail={t?.browser.ok ? 'pinned headless Chrome' : 'not installed'}>
          {t && !t.browser.ok && <div className="prompt"><code>{t.browser.command}</code><button className="btn" type="button" onClick={async () => { await api().copy(t.browser.command!); toast('Command copied. Run it in Terminal, then reopen Export.'); }}>Copy</button></div>}
        </ToolRow>
      </div>
      {active.length > 0 && <div className="export-progress" id="export-progress">{active.map((r) => (
        <div key={r.id} className="ep-row"><div className="ep-top"><b>{r.profileLabel}</b><span className="muted small">{r.status === 'queued' ? 'waiting' : r.status === 'validating' ? 'checking the file' : `${r.live?.percent ?? 0}% · ${r.live?.stage || 'rendering'}`}</span></div>
          <div className="pbar"><i style={{ width: `${r.status === 'validating' ? 100 : r.live?.percent ?? 0}%` }} className={cx(r.status === 'validating' && 'pulse')} /></div></div>))}
      </div>}
      {recent.length > 0 && active.length === 0 && <div className="export-recent">{recent.map((r) => (
        <button key={r.id} type="button" className="ep-done" onClick={() => { setUi({ exportOpen: false, review: `r:${r.id}` }); setMode('review'); }}>
          <span>{r.profileLabel} · {r.quality}</span><Chip status={r.status === 'complete' ? (r.validation?.pass ? 'approved' : 'changes_requested') : r.status === 'cancelled' ? 'draft' : 'failed'} label={r.status === 'complete' ? `${r.validation?.passed}/${r.validation?.total} checks` : r.status} /><span className="link">Open</span></button>))}
      </div>}
      <div className="sheet-actions" style={{ gap: 8 }}>
        {S.exporting ? <button className="btn danger" type="button" data-action="cancel-export" onClick={async () => { const r = await api().cancelExport(); toast(`Cancelled ${r.cancelled} export${r.cancelled === 1 ? '' : 's'}`); }}>Cancel export</button>
          : <button className="btn primary" type="button" id="export-start" disabled={!t?.ready || profiles.length === 0} onClick={start}>Export {profiles.length > 1 ? `${profiles.length} files` : 'MP4'}</button>}
      </div>
    </dialog>
  );
}

function ToolRow({ ok, name, detail, children }: { ok: boolean; name: string; detail: string; children?: React.ReactNode }) {
  return <div className={cx('tool', ok ? 'ok' : 'bad')}><div className="tool-top"><span className="tool-dot" />{name}<span className="muted small">{detail}</span></div>{children}</div>;
}

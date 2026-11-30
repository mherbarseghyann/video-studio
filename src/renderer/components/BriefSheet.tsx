import { useEffect, useRef, useState } from 'react';
import { useStudio, useUi, setUi, api, toast } from '../store';

/** The only way to hand work to Claude Code: a brief saved in the project folder plus a prompt to paste. */
export function BriefSheet() {
  const S = useStudio()!; const u = useUi();
  const ref = useRef<HTMLDialogElement>(null); const text = useRef<HTMLTextAreaElement>(null);
  const [type, setType] = useState('revise-scenes'); const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ id: string; prompt: string; path: string } | null>(null);
  useEffect(() => {
    const d = ref.current!; if (u.briefOpen && !d.open) { setType(u.briefType); setDone(null); setSaving(false); d.showModal(); setTimeout(() => text.current?.focus(), 0); }
    if (!u.briefOpen && d.open) d.close();
  }, [u.briefOpen]);
  const scope = u.briefScope;
  const toggle = (id: string) => setUi({ briefScope: scope.includes(id) ? scope.filter((x) => x !== id) : [...scope, id] });
  const ids = scope.length ? scope : S.scenes.map((s) => s.id);
  const n = S.comments.filter((c) => c.status === 'open' && ids.includes(c.anchor.sceneId ?? '')).length;
  const save = async () => {
    const instruction = text.current?.value.trim(); if (!instruction) { text.current?.focus(); return; }
    setSaving(true);
    try {
      const r = await api().prepareTask({ sceneIds: scope, type, instruction });
      setDone(r);
      await api().copy(r.prompt); // the prompt is on the clipboard right away
    } catch (e) { toast(String((e as Error).message ?? e), true); setSaving(false); }
  };
  return (
    <dialog id="brief" className="sheet" ref={ref} onClose={() => setUi({ briefOpen: false })}>
      <form method="dialog" id="brief-form" onSubmit={(e) => { if ((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'save') { e.preventDefault(); void save(); } }}>
        <div className="sheet-head"><h2>Brief Claude Code</h2><button className="icon ghost" value="close" aria-label="Close">✕</button></div>
        <p className="muted small">The app saves a task brief in this project folder. Run Claude Code in the folder and paste the prompt. Nothing is sent anywhere.</p>
        {type !== 'brainstorm' && <><label className="field-label">Scenes</label>
        <div className="chips" id="brief-scope">{S.scenes.map((s) => <button key={s.id} type="button" className={scope.includes(s.id) ? 'on' : ''} onClick={() => toggle(s.id)}>{s.title}{s.status === 'approved' ? ' · locked' : ''}</button>)}</div></>}
        <label className="field-label" htmlFor="brief-type">Task</label>
        <select id="brief-type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="brainstorm">Pitch ideas (Brainstorm)</option><option value="revise-scenes">Revise scenes</option><option value="produce-shot">Produce the shot (motion, sound)</option><option value="motion">Animate or restyle a scene</option><option value="captions">Captions and text</option><option value="other">Other</option>
        </select>
        <label className="field-label" htmlFor="brief-text">Instruction</label>
        <textarea id="brief-text" ref={text} rows={4} placeholder={type === 'brainstorm' ? 'What should the ideas explore? Claude Code reads the creative brief and adds ideas to Brainstorm.' : 'What should Claude Code do? Open comments on the selected scenes are included.'} />
        <div className="muted small" id="brief-includes">{type === 'brainstorm' ? 'Claude Code reads the creative brief and earlier ideas, and adds new ideas to Brainstorm.' : <>{scope.length ? `${scope.length} scene${scope.length > 1 ? 's' : ''}` : 'Whole project'} · {n} open comment{n === 1 ? '' : 's'} included · locked (approved) scenes can only get proposals.</>}</div>
        <div className="sheet-actions"><button className="btn primary" id="brief-save" value="save" disabled={saving}>Save brief</button></div>
        {done && <div className="brief-done" id="brief-done">
          <div className="ok-line">Brief <b id="brief-id">{done.id}</b> saved, and the prompt is copied. Open Claude Code in this project and paste it.</div>
          <div className="prompt"><code id="brief-prompt">{done.prompt}</code><button type="button" className="btn" id="brief-copy" onClick={async () => { await api().copy(done.prompt); toast('Prompt copied'); }}>Copy again</button></div>
          <div className="sheet-actions" style={{ justifyContent: 'flex-start', gap: 8 }}>
            <button type="button" className="btn primary" data-action="open-terminal" onClick={async () => { await api().openTerminal(); toast('Terminal opened in the project folder. Start claude and paste.'); }}>Open Terminal here</button>
            <button type="button" className="btn" onClick={() => api().revealProject()}>Show folder</button>
          </div>
          <details className="tech"><summary>File</summary><code id="brief-path">{done.path}</code></details>
        </div>}
      </form>
    </dialog>
  );
}

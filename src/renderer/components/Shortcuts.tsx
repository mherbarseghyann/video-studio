// Keyboard shortcuts, one sheet for the whole app (opened with ? or from the project menu).
import { useEffect, useRef } from 'react';
import { useUi, setUi } from '../store';

const GROUPS: [string, [string, string][]][] = [
  ['Everywhere', [['1 – 4', 'Brainstorm, Storyboard, Editor, Final review'], ['A', 'Activity'], ['⌘Z  ⇧⌘Z', 'Undo, redo'], ['?', 'This sheet']]],
  ['Brainstorm', [['P', 'Promote the selected idea'], ['Esc', 'Close the idea']]],
  ['Storyboard canvas', [['V  H  N', 'Move, hand, sticky note'], ['Space + drag', 'Pan'], ['⌘ + scroll', 'Zoom'], ['⇧1  ⇧0', 'Zoom to fit, 100 %'], ['Enter', 'Send the scene to the Editor'], ['⌫', 'Delete the selected note'], ['G', 'Canvas or grid']]],
  ['Storyboard grid', [['← →', 'Select a scene'], ['⌥← ⌥→', 'Move it in the sequence'], ['Enter', 'Open in the Editor']]],
  ['Editor', [['Space', 'Play, pause'], ['← →', 'One frame (⇧ one second)'], ['[  ]', 'Previous, next scene'], ['L', 'Add: sounds, motion, transitions'], ['⌘B', 'Split the selected clip'], ['⌫', 'Delete the selected clip'], ['S', 'Safe zones']]],
];

export function Shortcuts() {
  const u = useUi(); const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (u.helpOpen && !d.open) d.showModal(); if (!u.helpOpen && d.open) d.close(); }, [u.helpOpen]);
  return <dialog className="sheet help-sheet" id="shortcuts" ref={ref} onClose={() => setUi({ helpOpen: false })} onClick={(e) => { if (e.target === e.currentTarget) setUi({ helpOpen: false }); }}>
    <div className="sheet-head"><h2>Keyboard shortcuts</h2><button className="icon ghost" type="button" aria-label="Close" onClick={() => setUi({ helpOpen: false })}>✕</button></div>
    <div className="help-grid">{GROUPS.map(([g, rows]) => <section key={g}><h3>{g}</h3><dl>{rows.flatMap(([k, d]) => [<dt key={k}><kbd>{k}</kbd></dt>, <dd key={`${k}-d`}>{d}</dd>])}</dl></section>)}</div>
  </dialog>;
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Pv, fitSize } from '../preview';
import { fmt } from '../util';
import type { Scene, StudioState } from '../types';

/** One or two synced previews limited to one scene, with one scrubber and play. */
export function Compare({ S, urls, labels, scene }: { S: StudioState; urls: string[]; labels: string[]; scene: Scene }) {
  const pvs = useMemo(() => urls.map(() => new Pv()), [urls.join('|')]);
  const refs = useRef<(HTMLIFrameElement | null)[]>([]);
  const start = scene.start + Math.floor(scene.durationFrames * 0.7);
  const [frame, setFrame] = useState(start); const [playing, setPlaying] = useState(false);
  const vertical = S.profile.height > S.profile.width;
  const size = fitSize(S.profile.width, S.profile.height, vertical ? 210 : 410, vertical ? 360 : 230);

  useEffect(() => {
    pvs.forEach((pv, i) => { pv.attach(refs.current[i]); pv.frame = start; pv.load(urls[i]); });
    pvs[0].onTick = (f) => { setFrame(f); if (f >= scene.end - 1) stopAll(); };
    return () => { pvs.forEach((pv) => void pv.stop()); };
  }, [pvs, scene.id, scene.start, scene.end]);
  const stopAll = () => { pvs.forEach((pv) => void pv.stop()); setPlaying(false); };

  return <>
    <div className="compare" style={urls.length === 1 ? { gridTemplateColumns: '1fr', justifyItems: 'start' } : undefined}>
      {urls.map((u, i) => (
        <figure key={u}>
          <figcaption><span>{labels[i]}</span></figcaption>
          <div className="pv" style={{ width: size.width, height: size.height }}>
            <iframe ref={(n) => { refs.current[i] = n; }} sandbox="allow-scripts" title={labels[i]} style={{ width: S.profile.width, height: S.profile.height, transform: `scale(${size.k})` }} />
          </div>
        </figure>))}
    </div>
    <div className="pv-controls" style={urls.length === 1 ? { maxWidth: 520 } : undefined}>
      <button className={`icon play${playing ? ' on' : ''}`} type="button" title="Play scene" data-action="review-play"
        onClick={() => { if (playing) { stopAll(); return; } pvs.forEach((pv) => pv.play(scene.start)); setPlaying(true); }}>{playing ? '❚❚' : '▶'}</button>
      <input type="range" min={scene.start} max={scene.end - 1} value={frame} aria-label="Scrub scene"
        onChange={(e) => { stopAll(); const f = +e.target.value; setFrame(f); pvs.forEach((pv) => void pv.seek(f)); }} />
      <span className="tc">{fmt(frame, S.fps)}</span>
    </div>
  </>;
}

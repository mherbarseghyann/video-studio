// Controllers for sandboxed composition iframes. They talk only through postMessage.
export class Pv {
  iframe: HTMLIFrameElement | null = null;
  ready = false; url: string | null = null; frame = 0; playing = false; lastAudio: AudioItem[] = [];
  private pending = new Map<number, (m: unknown) => void>(); private seq = 0; private onStopped: ((m: Played) => void) | null = null;
  onTick: ((f: number) => void) | null = null; onEnd: (() => void) | null = null; onReady: ((m: ReadyMsg) => void) | null = null;

  attach(iframe: HTMLIFrameElement | null) {
    if (iframe === this.iframe) return;
    this.iframe = iframe; this.url = null; this.ready = false;
  }
  load(url: string) {
    if (!this.iframe || url === this.url) return;
    this.url = url; this.ready = false; this.playing = false; this.iframe.src = url;
    if (this.iframe.contentWindow) registry.set(this.iframe.contentWindow, this);
  }
  private post(msg: object) { this.iframe?.contentWindow?.postMessage(msg, '*'); }
  seek(f: number) {
    this.frame = f; if (!this.ready) return Promise.resolve(null);
    const id = ++this.seq; return new Promise((r) => { this.pending.set(id, r); this.post({ type: 'seek', frame: f, id }); });
  }
  audio(on: boolean, muted: boolean) { this.post({ type: 'audio', on, muted }); }
  play(from?: number) { if (!this.ready) return; this.playing = true; this.post({ type: 'play', frame: from ?? this.frame }); }
  stop(): Promise<Played | null> { if (!this.playing) return Promise.resolve(null); this.playing = false; return new Promise((r) => { this.onStopped = r; this.post({ type: 'stop' }); }); }
  handle(m: Msg) {
    if (m.type === 'ready') { this.ready = true; this.onReady?.(m); void this.seek(this.frame); }
    if (m.type === 'seeked') { this.pending.get(m.id)?.(m); this.pending.delete(m.id); }
    if (m.type === 'tick') { this.frame = m.frame; this.onTick?.(m.frame); }
    if (m.type === 'audio-state') this.lastAudio = m.items;
    if (m.type === 'played') { this.playing = false; this.onStopped?.(m); this.onStopped = null; if (m.ended) this.onEnd?.(); }
  }
}
export interface AudioItem { id: string; playing: boolean; time: number; gain: number; expected: number }
interface ReadyMsg { type: 'ready'; durationFrames: number; fonts: string[] }
interface Played { type: 'played'; frames: number; seconds: number; ended?: boolean }
type Msg = ReadyMsg | Played | { type: 'audio-state'; frame: number; items: AudioItem[] } | { type: 'seeked'; id: number; frame: number } | { type: 'tick'; frame: number } | { type: 'csp'; blockedURI: string; directive: string } | { type: 'error'; message: string };

const registry = new Map<MessageEventSource, Pv>();
let onCsp: ((m: { blockedURI: string; directive: string }) => void) | null = null;
export const setCspHandler = (f: typeof onCsp) => { onCsp = f; };
addEventListener('message', (e) => {
  if (!e.source) return;
  const m = e.data as Msg;
  if (m?.type === 'csp') { onCsp?.(m); return; }
  registry.get(e.source)?.handle(m);
});

/** Scale a composition iframe into a box. */
export function fitSize(w: number, h: number, maxW: number, maxH: number) {
  const k = Math.max(0.05, Math.min(maxW / w, maxH / h));
  return { k, width: Math.floor(w * k), height: Math.floor(h * k) };
}

export const main = new Pv();

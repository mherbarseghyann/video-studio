// Shared Electron security setup: one custom scheme per root folder, and no other network.
import { protocol, session } from 'electron';
import { createReadStream, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { extname } from 'node:path';
import { insideProject } from './project.mjs';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.mp4': 'video/mp4',
  '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.webm': 'video/webm', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };

// CSP for compositions: local files only, inline styles allowed, no connections, no frames, no navigation away.
// The comp: scheme is named explicitly because a sandboxed iframe has an opaque origin, so 'self' would not match.
export const COMPOSITION_CSP = "default-src 'none'; script-src 'self' comp:; style-src 'self' comp: 'unsafe-inline'; img-src 'self' comp: data:; media-src 'self' comp:; font-src 'self' comp:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
export const UI_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: comp: lib:; media-src comp: lib:; font-src 'self'; frame-src comp: lib:; connect-src 'none'; base-uri 'none'; form-action 'none'";

// Library previews: a local runtime page that loads one fragment from the Studio folder. Same limits as compositions, plus fetch from lib:.
export const LIBRARY_CSP = "default-src 'none'; script-src lib:; style-src lib: 'unsafe-inline'; img-src lib: data:; media-src lib:; font-src lib:; connect-src lib:; frame-src 'none'; base-uri 'none'; form-action 'none'";

export function registerSchemes(schemes) {
  protocol.registerSchemesAsPrivileged(schemes.map((scheme) => ({ scheme, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } })));
}

/** Serve files under `root` at `<scheme>://local/...`, with byte ranges for media seeking. */
export function serveFolder(scheme, getRoot, { csp, cors } = {}) {
  protocol.handle(scheme, (req) => {
    const url = new URL(req.url);
    let file;
    try { file = insideProject(getRoot(url), decodeURIComponent(url.pathname.slice(1)) || 'index.html'); } catch { return new Response('forbidden', { status: 403 }); }
    let size;
    try { size = statSync(file).size; } catch { return new Response('not found', { status: 404 }); }
    const headers = { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
    if (csp && extname(file) === '.html') headers['content-security-policy'] = csp;
    // A sandboxed preview iframe has an opaque origin; fonts load in CORS mode and need this header.
    if (cors) headers['access-control-allow-origin'] = '*';
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') ?? '');
    if (range) {
      const start = range[1] ? +range[1] : size - +range[2];
      const end = range[1] && range[2] ? Math.min(+range[2], size - 1) : size - 1;
      return new Response(Readable.toWeb(createReadStream(file, { start, end })), {
        status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': String(end - start + 1) } });
    }
    return new Response(Readable.toWeb(createReadStream(file)), { headers: { ...headers, 'content-length': String(size) } });
  });
}

/** Cancel every request that is not one of our schemes. Returns the list of blocked URLs. */
export function blockNetwork(allowedSchemes) {
  const blocked = [];
  const allow = new Set([...allowedSchemes, 'devtools', 'data', 'blob']);
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => {
    const scheme = d.url.slice(0, d.url.indexOf(':'));
    const ok = allow.has(scheme);
    if (!ok) blocked.push(d.url);
    cb({ cancel: !ok });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  return blocked;
}

/** Chromium switches that stop background calls to Google services. */
export function quietChromium(app) {
  for (const s of ['disable-background-networking', 'disable-component-update', 'disable-domain-reliability', 'no-pings', 'disable-sync', 'disable-breakpad'])
    app.commandLine.appendSwitch(s);
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.commandLine.appendSwitch('force-color-profile', 'srgb');
  app.commandLine.appendSwitch('disable-features', 'Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider,SpareRendererForSitePerProcess');
}

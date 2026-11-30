// Studio folder (Home): projects, the Library and Brand Kits.
// One folder holds everything shared across projects (default ~/Creative Studio, outside iCloud-synced Documents):
//   Projects/<slug>/            new projects (projects may also live anywhere; recent.json remembers them)
//   Library/sounds/<pack>/      sound packs, each with pack.json (licence, creator, source) and its licence files
//   Library/motion/<id>/v<N>/   motion items: item.json + fragment.html (scene HTML contract)
//   Brand Kits/<id>.brandkit/   brand-kit.json (+ optional kit.json, assets/)
// Imports copy files in, never link out. Nothing here is ever deleted by the app.
import { readFile, writeFile, mkdir, readdir, stat, cp, access, chmod } from 'node:fs/promises';
import { join, basename, extname, relative, sep } from 'node:path';
import { BrandKit, Project } from '../shared/schema.mjs';
import { atomicWrite } from './store.mjs';

const AUDIO = new Set(['.wav', '.ogg', '.flac', '.mp3', '.m4a']);
const has = async (p) => { try { await access(p); return true; } catch { return false; } };
const readJson = async (p) => JSON.parse(await readFile(p, 'utf8'));
const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 48) || 'project';
const now = () => new Date().toISOString();

/** RFC 4180 CSV (quotes, commas and newlines inside quotes). */
export function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...rest] = rows.filter((r) => r.some((x) => x !== ''));
  return rest.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

async function walk(dir, depth = 6) {
  const out = [];
  if (depth < 0) return out;
  let ents; try { ents = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p, depth - 1)); else out.push(p);
  }
  return out;
}

/** Copies are owned by the user: a read-only source (for example a protected staging folder) must not make the Library undeletable. */
async function ownCopy(dir) {
  await chmod(dir, 0o755).catch(() => {});
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isDirectory()) await ownCopy(p); else await chmod(p, 0o644).catch(() => {});
  }
}

export function createHome({ studioDir, userData }) {
  const P = { projects: join(studioDir, 'Projects'), library: join(studioDir, 'Library'), kits: join(studioDir, 'Brand Kits'), recent: join(userData, 'recent.json') };

  async function ensure() {
    for (const d of [P.projects, join(P.library, 'sounds'), join(P.library, 'motion'), P.kits]) await mkdir(d, { recursive: true });
    const readme = join(studioDir, 'README.md');
    if (!(await has(readme))) await writeFile(readme, `# Creative Studio folder

- Projects/ — new projects. Each project is self-contained: it keeps copies of what it uses.
- Library/ — shared sounds and motion items. Every item keeps its licence and source.
- Brand Kits/ — brand kits. A project copies its kit when it is created.

Claude Code may read this folder. Change Library and Brand Kits through the app or by adding folders; the app rebuilds its index on open.
`);
  }

  // ---------- Recent projects (app cache, rebuildable) ----------
  async function recent() { try { return await readJson(P.recent); } catch { return []; } }
  async function touchRecent(root, name) {
    const list = (await recent()).filter((r) => r.path !== root);
    list.unshift({ path: root, name, openedAt: now() });
    await mkdir(userData, { recursive: true });
    await atomicWrite(P.recent, JSON.stringify(list.slice(0, 20), null, 2));
  }

  async function projectCard(root) {
    try {
      const p = Project.parse(await readJson(join(root, 'project.json')));
      const scenes = (await readJson(join(root, 'storyboard/scenes.json'))).scenes ?? [];
      const kit = await readJson(join(root, 'brand/brand-kit.json')).catch(() => null);
      const frames = scenes.reduce((n, s) => n + s.durationFrames, 0);
      const approved = scenes.filter((s) => s.status === 'approved').length;
      let renders = 0; try { renders = (await readdir(join(root, 'renders'))).filter((n) => n.startsWith('R-')).length; } catch { /* none */ }
      const st = await stat(join(root, 'project.json'));
      // The first scene's cached thumbnail (written by the app), newest first; none for a project never opened.
      let thumb = null;
      try {
        const dir = join(root, 'generated/thumbnails', p.activeProfileId);
        const files = (await readdir(dir)).filter((f) => scenes[0] && f.startsWith(`${scenes[0].id}-`) && f.endsWith('.png'));
        const newest = (await Promise.all(files.map(async (f) => ({ f, t: (await stat(join(dir, f))).mtimeMs })))).sort((a, b) => b.t - a.t)[0];
        if (newest) thumb = `data:image/png;base64,${(await readFile(join(dir, newest.f))).toString('base64')}`;
      } catch { /* no thumbnails yet */ }
      return { path: root, id: p.id, name: p.name, status: p.status, scenes: scenes.length, approved, seconds: +(frames / p.fps).toFixed(1), renders,
        brand: kit ? { name: kit.name, colors: kit.colors } : null, formats: p.profiles.map((x) => x.label), modifiedAt: st.mtime.toISOString(), thumb, vertical: (p.profiles.find((x) => x.id === p.activeProfileId)?.height ?? 0) > (p.profiles.find((x) => x.id === p.activeProfileId)?.width ?? 1) };
    } catch (e) { return { path: root, name: basename(root), broken: String(e.message ?? e).slice(0, 200) }; }
  }

  async function listProjects() {
    const roots = new Set();
    try { for (const e of await readdir(P.projects, { withFileTypes: true })) if (e.isDirectory() && await has(join(P.projects, e.name, 'project.json'))) roots.add(join(P.projects, e.name)); } catch { /* empty */ }
    const rec = await recent();
    for (const r of rec) if (await has(join(r.path, 'project.json'))) roots.add(r.path);
    const cards = await Promise.all([...roots].map(projectCard));
    const opened = Object.fromEntries(rec.map((r) => [r.path, r.openedAt]));
    for (const c of cards) c.openedAt = opened[c.path] ?? null;
    return cards.sort((a, b) => String(b.openedAt ?? b.modifiedAt).localeCompare(String(a.openedAt ?? a.modifiedAt)));
  }

  // ---------- Brand kits ----------
  const rank = (p) => (/horizontal[^/]*full-colour-reversed/i.test(p) ? 0 : /horizontal[^/]*(reversed|white)/i.test(p) ? 1 : /(reversed|white)/i.test(p) ? 2 : 3);
  async function brandKits() {
    const out = [];
    let ents = []; try { ents = await readdir(P.kits, { withFileTypes: true }); } catch { /* none */ }
    for (const e of ents) {
      if (!e.isDirectory() || !e.name.endsWith('.brandkit')) continue;
      const dir = join(P.kits, e.name);
      try {
        const kit = BrandKit.parse(await readJson(join(dir, 'brand-kit.json')));
        const fonts = await Promise.all(Object.entries(kit.fonts).map(async ([role, f]) => ({ role, ...f, present: await has(join(dir, f.file)) })));
        const logos = (await walk(join(dir, 'official'), 5)).filter((p) => /\.svg$/i.test(p) && /logo|mark/i.test(p)).map((p) => relative(studioDir, p).split(sep).join('/'))
          // The header shows the first: the horizontal reversed lockup, then any reversed or white version.
          .sort((a, b) => rank(a) - rank(b)).slice(0, 12);
        out.push({ id: kit.id, dir: relative(studioDir, dir).split(sep).join('/'), kit, fonts, logos });
      } catch (err) { out.push({ id: e.name, dir: e.name, broken: String(err.message ?? err).slice(0, 200) }); }
    }
    return out.sort((a, b) => String(a.kit?.name ?? a.id).localeCompare(String(b.kit?.name ?? b.id)));
  }

  // ---------- Library index (rebuilt on every read: the folder is the source of truth) ----------
  async function library() {
    const sounds = [];
    let packs = []; try { packs = await readdir(join(P.library, 'sounds'), { withFileTypes: true }); } catch { /* none */ }
    for (const e of packs) {
      if (!e.isDirectory()) continue;
      const dir = join(P.library, 'sounds', e.name);
      let meta; try { meta = await readJson(join(dir, 'pack.json')); } catch { continue; } // no licence record: not shown, never used
      const files = (await walk(dir, 4)).filter((p) => AUDIO.has(extname(p).toLowerCase()))
        .map((p) => ({ rel: relative(studioDir, p).split(sep).join('/'), name: basename(p, extname(p)) })).sort((a, b) => a.rel.localeCompare(b.rel));
      sounds.push({ ...meta, id: e.name, files, count: files.length });
    }
    const motion = [];
    for (const f of (await walk(join(P.library, 'motion'), 3)).filter((p) => basename(p) === 'item.json')) {
      try {
        const item = await readJson(f);
        const dir = f.slice(0, -'/item.json'.length);
        motion.push({ id: item.id, version: item.version, type: item.type, title: item.title, summary: item.summary, useWhen: item.useWhen, avoidWhen: item.avoidWhen,
          brand: item.brand, license: item.license, anim: item['x-animationLibrary'] ?? null, tags: item.tags ?? null, durationSeconds: item.timing?.durationSeconds ?? item['x-logoMotion']?.durationSeconds ?? item.durationSeconds ?? null, loop: Boolean(item['x-logoMotion']?.loop),
          fragment: relative(studioDir, join(dir, 'fragment.html')).split(sep).join('/'), dir: relative(studioDir, dir).split(sep).join('/') });
      } catch { /* invalid item: skipped */ }
    }
    return { sounds: sounds.sort((a, b) => a.title.localeCompare(b.title)), motion: motion.sort((a, b) => a.title.localeCompare(b.title)) };
  }

  /**
   * Import a folder into the Studio folder. What it is decides where it goes:
   * - a brand kit (brand-kit.json)                          → Brand Kits/<id>.brandkit/
   * - a sound collection (LICENSES.csv + staging/<pack>/)   → Library/sounds/<pack>/ with pack.json per pack
   * - motion items (*.item.json next to *.scene.html)       → Library/motion/<id>/v<N>/
   * Anything without licence information is refused.
   */
  async function importFolder(src) {
    if (await has(join(src, 'brand-kit.json'))) {
      const kit = BrandKit.parse(await readJson(join(src, 'brand-kit.json')));
      const dest = join(P.kits, `${kit.id}.brandkit`);
      if (await has(dest)) return { refused: `A brand kit "${kit.name}" is already in Brand Kits. Nothing was changed.` };
      await cp(src, dest, { recursive: true, filter: (p) => !basename(p).startsWith('.') });
      await ownCopy(dest);
      return { ok: true, kind: 'brand kit', label: kit.name, count: 1 };
    }
    if (await has(join(src, 'LICENSES.csv')) && await has(join(src, 'staging'))) {
      const rows = parseCsv(await readFile(join(src, 'LICENSES.csv'), 'utf8'));
      let n = 0; const skipped = [];
      for (const r of rows) {
        const folder = (r.folder ?? '').replace(/^staging\//, '');
        if (!folder || !r.license) { skipped.push(r.name || folder); continue; }
        const from = join(src, 'staging', folder);
        const dest = join(P.library, 'sounds', folder);
        if (!(await has(from)) || await has(dest)) { skipped.push(r.name || folder); continue; }
        await cp(from, dest, { recursive: true, filter: (p) => !basename(p).startsWith('.') });
        await ownCopy(dest);
        await writeFile(join(dest, 'pack.json'), JSON.stringify({ schemaVersion: 1, title: r.name, category: r.category, creator: r.creator, license: r.license, licenseUrl: r.license_url,
          attributionRequired: r.attribution_required === 'y', attribution: r.attribution_string || '', pageUrl: r.page_url, downloadedAt: r.download_date, notes: r.notes, importedAt: now() }, null, 2) + '\n');
        n++;
      }
      return { ok: true, kind: 'sound packs', count: n, skipped };
    }
    const itemFiles = (await readdir(src)).filter((f) => f.endsWith('.item.json'));
    if (itemFiles.length) {
      let n = 0; const skipped = [];
      for (const f of itemFiles) {
        const item = await readJson(join(src, f));
        const scene = join(src, f.replace(/\.item\.json$/, '.scene.html'));
        if (!item.id || !item.license || !(await has(scene))) { skipped.push(f); continue; }
        const dest = join(P.library, 'motion', item.id, `v${item.version ?? 1}`);
        if (await has(dest)) { skipped.push(item.title ?? f); continue; }
        await mkdir(dest, { recursive: true });
        await cp(scene, join(dest, 'fragment.html')); await chmod(join(dest, 'fragment.html'), 0o644).catch(() => {});
        await writeFile(join(dest, 'item.json'), JSON.stringify({ ...item, importedAt: now(), importedFrom: basename(src) }, null, 2) + '\n');
        n++;
      }
      return { ok: true, kind: 'motion items', count: n, skipped };
    }
    return { refused: 'This folder has no brand-kit.json, no LICENSES.csv with a staging folder, and no *.item.json files. Nothing was imported.' };
  }

  // ---------- New project ----------
  /**
   * A new project folder with one draft scene, the chosen brand kit copied in, and empty edit files.
   * profiles: subset of ['vertical', 'horizontal'].
   */
  async function createProject({ name, kitId, profiles, dir }) {
    const kits = await brandKits();
    const k = kits.find((x) => x.id === kitId && x.kit);
    if (!k) return { refused: 'Choose a brand kit.' };
    let root = dir ?? join(P.projects, slug(name)); let i = 2;
    while (!dir && await has(root)) root = join(P.projects, `${slug(name)}-${i++}`);
    if (await has(join(root, 'project.json'))) return { refused: 'That folder already holds a project.' };
    const meta = { schemaVersion: 1, revision: 1, updatedBy: 'app' };
    const P916 = { id: 'vertical', label: 'Reels 9:16', width: 1080, height: 1920, safeZones: [{ id: 'ui-safe', label: 'Platform UI safe area', x: 6, y: 12, w: 76, h: 64 }] };
    const P169 = { id: 'horizontal', label: 'X / LinkedIn 16:9', width: 1920, height: 1080, safeZones: [{ id: 'title-safe', label: 'Title safe', x: 5, y: 5, w: 90, h: 90 }] };
    // 4:5 for LinkedIn and the Instagram feed: keep 72 px at the sides and 114 px clear at the bottom (measured on the LinkedIn cut).
    const P45 = { id: 'portrait', label: 'Feed 4:5', width: 1080, height: 1350, safeZones: [{ id: 'feed-safe', label: 'Feed safe area', x: 6.7, y: 5.3, w: 86.6, h: 86.3 }] };
    const chosen = [profiles?.includes('vertical') !== false && P916, profiles?.includes('horizontal') && P169, profiles?.includes('portrait') && P45].filter(Boolean);
    if (!chosen.length) chosen.push(P916);
    const files = {
      'project.json': { ...meta, id: `p_${Date.now().toString(36)}`, name: name.trim(), status: 'draft', fps: 30, brandKitRef: { id: k.kit.id, version: k.kit.version }, activeProfileId: chosen[0].id, profiles: chosen },
      'storyboard/scenes.json': { ...meta, scenes: [{ id: 's-opening', title: 'Opening', role: 'hook', objective: 'Say what this video promises in one line.', direction: '', spokenCopy: '', onScreenCopy: name.trim(), durationFrames: 90, durationLocked: false, composition: { kind: 'title', template: 'title-rise' }, status: 'draft' }] },
      'storyboard/comments.json': { ...meta, comments: [] },
      'storyboard/board.json': { ...meta, nodes: [] },
      'brainstorm/ideas.json': { ...meta, ideas: [] },
      'edit/timeline.json': { ...meta, tracks: [{ id: 't-visual', kind: 'visual', name: 'Footage', scope: 'scene' }, { id: 't-text', kind: 'text', name: 'Labels', scope: 'scene' }, { id: 't-sfx', kind: 'audio', name: 'Sound effects', scope: 'scene' }, { id: 't-music', kind: 'audio', name: 'Music', scope: 'global' }], clips: [] },
      'edit/captions.json': { ...meta, styles: [{ id: 'cap-default', size: 'm', background: 'pill' }], cues: [] },
    };
    for (const [rel, doc] of Object.entries(files)) { await mkdir(join(root, rel, '..'), { recursive: true }); await writeFile(join(root, rel), JSON.stringify(doc, null, 2) + '\n'); }
    // The project's own copy of the kit (with its fonts when the kit has them).
    await mkdir(join(root, 'brand'), { recursive: true });
    await writeFile(join(root, 'brand/brand-kit.json'), JSON.stringify(k.kit, null, 2) + '\n');
    for (const f of k.fonts) if (f.present) { await mkdir(join(root, 'assets/fonts'), { recursive: true }); await cp(join(studioDir, k.dir, f.file), join(root, f.file)); }
    // Font licences and their record travel with the fonts.
    for (const f of ['assets/fonts/FONTS.md', 'assets/fonts/licenses']) if (await has(join(studioDir, k.dir, f))) { await cp(join(studioDir, k.dir, f), join(root, f), { recursive: true }); }
    // The kit's design system, when it has one: tokens and the brand guide in brand/, master artwork in assets/brand/ (copies).
    const kitDir = join(studioDir, k.dir);
    for (const f of ['tokens.css', 'themes.json', 'BRAND.md']) if (await has(join(kitDir, 'system', f))) await cp(join(kitDir, 'system', f), join(root, 'brand', f));
    const art = [['system/grids', 'assets/brand/grids'], ['official/logo-package/01 Mark/SVG', 'assets/brand/logo/mark'], ['official/logo-package/02 Logo horizontal/SVG', 'assets/brand/logo/horizontal'],
      ['official/logo-package/03 Logo stacked/SVG', 'assets/brand/logo/stacked'], ['official/brand-assets/04 Illustrations/White lines (for dark backgrounds)/SVG', 'assets/brand/illustrations/white'],
      ['official/brand-assets/04 Illustrations/Graphite lines (for light backgrounds)/SVG', 'assets/brand/illustrations/graphite'], ['official/brand-assets/03 Graphic elements/Fold band/SVG', 'assets/brand/fold-band'], ['official/icons', 'assets/brand/icons']];
    for (const [from, to] of art) if (await has(join(kitDir, from))) { await cp(join(kitDir, from), join(root, to), { recursive: true }); await ownCopy(join(root, to)); }
    await mkdir(join(root, 'brief'), { recursive: true });
    await writeFile(join(root, 'brief/creative-brief.md'), '# Creative brief\n\n## Objective\n\n## Audience\n\n## Key message\n\n## Tone\n\n## Source material\n\n## Constraints\n\n## Deliverables\n');
    for (const d of ['assets', 'scenes', 'renders', 'versions', 'agent/inbox', 'agent/outbox', 'agent/proposals']) await mkdir(join(root, d), { recursive: true });
    await writeFile(join(root, 'agent/activity.jsonl'), JSON.stringify({ at: now(), actor: 'app', event: 'project_created', detail: `${name.trim()} · ${k.kit.name}` }) + '\n');
    return { ok: true, path: root, fontsMissing: k.fonts.filter((f) => !f.present).map((f) => f.family) };
  }

  return { paths: P, studioDir, ensure, recent, touchRecent, listProjects, brandKits, library, importFolder, createProject };
}

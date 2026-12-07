# Creative Studio

Local-first desktop studio for short videos and motion design. It works with Claude Code through project files only:
no AI chat, no model API, no MCP, no network. See `../product-planning/` for the PRD, audit and phase reports.

## Run

Double-click **Creative Studio.app** in `~/Documents/local-creative-studio` (it runs `tools/launch.sh`: toolchain on PATH, UI build, app detached; logs in `out.nosync/launch*.log`). A second launch brings the open window forward.

From a terminal:

```bash
source ../poc/tools/env.sh          # Node 24 + FFmpeg paths (PoC toolchain)
npm run build                       # React UI -> dist/ui
npx electron src/main/main.mjs                       # opens Home (Studio folder: ~/Creative Studio)
npx electron src/main/main.mjs --project /path/to/project   # opens one project directly
```

## Test

```bash
bash test/all.sh          # every suite in order, with the right tool setup; summary in out.nosync/all.log
bash test/all.sh --no-export   # skip the slow export and end-to-end suites
```

| Suite | Checks | What it covers |
|---|---|---|
| `test/ops.mjs` | 32 | operations engine incl. scene lifecycle, story approval, ideas, optional files, undo |
| `test/ui.mjs` | 85 | click-through of the grid storyboard, Editor and Activity |
| `test/persist.mjs` | 2 | undo after a restart (runs after ui) |
| `test/export.mjs` | 22 | export, validation, preview match, cancel, preview audio |
| `test/e2e.mjs` | 34 | Home → Brainstorm → canvas → Send to Editor → Library sound and logo motion → Final review → export → master |
| `test/notools.mjs` | 3 | export with FFmpeg missing |
| `test/motion.mjs` | 61 | motion layer without UI: time expressions, beat grid, verbs, sound cues, music regions, errors, rhythm operations |
| `test/motion-ui.mjs` | 23 | motion layer in the app: beat grid and marks, Rhythm panel, beat snapping, tempo undo, a real export with sound checks in the file |

Visual audit (screenshots, overflow check), not part of the suites:
`electron src/main/main.mjs --studio "$HOME/Creative Studio" --harness out.nosync/h.json --suite audit-home --shots out.nosync/home-shots` and
`electron src/main/main.mjs --project <copy of a project> --harness out.nosync/s.json --suite audit-stages --shots out.nosync/stage-shots` (1100×700 and 1600×1000).

Test runs use their own app data (`out.nosync/test-userdata`) and never touch your settings or recent projects.

## Layout

| Folder | Role |
|---|---|
| `src/shared/schema.mjs` | Zod schemas: the file contract with Claude Code (also gives the UI its TypeScript types) |
| `src/shared/timing.mjs` | Scene windows and absolute times of attached clips and captions, shared by compiler, engine and UI |
| `src/shared/rhythm.mjs` | Time expressions (`beat:12`, `mark:drop-2f`), the beat grid and marks, shared by compiler, engine and UI |
| `src/shared/motion.mjs` | Motion verbs (`data-m`) → CSS animations, and sound cues on the same frames; brand motion defaults. Shared: the compiler and the Library preview use it |
| `src/main/` | Desktop process: project load/compile, operations engine + saved undo history (`ops.mjs`), handoff files, watcher, IPC, thumbnails |
| `src/preload/` | The only bridge: a short list of typed calls |
| `src/main/main.mjs` · `session.mjs` · `home.mjs` | App shell and Home · one open project (ProjectSession) · the Studio folder (projects, Library, brand kits, imports) |
| `src/renderer/` | React 19 + TypeScript UI: Home, Brainstorm, Storyboard (canvas and grid), Editor (+ Add panel), Final review, Activity |
| `src/runtime/` | Seek runtime and CSP guard copied into every compiled composition |
| `test/` | Click-through suite (`ui.mjs`), restart check (`persist.mjs`), engine checks (`ops.mjs`), round-trip helpers, fixture project |

`node_modules` is a symlink to `node_modules.nosync` and outputs go to `out.nosync/`, so iCloud does not sync them.

## Licence

MIT (see `LICENSE`). The fonts in `src/renderer/fonts` keep SIL OFL 1.1 (files in `src/renderer/fonts/licenses`); the sounds in `test/fixtures` keep CC0 1.0 (`pack.json` next to each pack).

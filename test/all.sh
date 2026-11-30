#!/bin/bash
# Runs every suite in the right order with the right tool setup. Usage: bash test/all.sh [--no-export]
# Writes a summary to out.nosync/all.log. Uses the PoC toolchain (../poc/tools/env.sh); no global installs.
cd "$(dirname "$0")/.."
source ../poc/tools/env.sh
E=./node_modules/.bin/electron
FIX=test/fixtures/phase05-project
fresh() { rm -rf "out.nosync/$1" && cp -R "$FIX" "out.nosync/$1"; }
LOG=out.nosync/all.log; : > "$LOG"
say() { echo "$1" | tee -a "$LOG"; }
OPS=$(node test/ops.mjs 2>&1); say "ops: $(echo "$OPS" | grep -c "^PASS") passed, $(echo "$OPS" | grep -c "^FAIL") failed"; echo "$OPS" | grep "^FAIL" | tee -a "$LOG"
MOT=$(node test/motion.mjs 2>&1); say "motion: $(echo "$MOT" | grep -c "^PASS") passed, $(echo "$MOT" | grep -c "^FAIL") failed"; echo "$MOT" | grep "^FAIL" | tee -a "$LOG"
./node_modules/.bin/tsc --noEmit && say "typecheck: ok" || say "typecheck: FAIL"
npm run -s test:ui 2>&1 | grep -E "checks passed|^FAIL" | tee -a "$LOG"
$E src/main/main.mjs --project out.nosync/test-project --harness out.nosync/persist.json --suite persist --shots out.nosync/persist-shots 2>&1 | grep -E "checks passed|^FAIL" | tee -a "$LOG"
if [ "$1" != "--no-export" ]; then
  fresh export-project
  LCS_FFMPEG="$FF" LCS_FFPROBE="$FP" $E src/main/main.mjs --project out.nosync/export-project --harness out.nosync/export.json --suite export --shots out.nosync/export-shots 2>&1 | grep -E "checks passed|^FAIL" | tee -a "$LOG"
fi
# Motion layer in the app, with a real export (test/fixtures/motion-project).
if [ "$1" != "--no-export" ]; then
  rm -rf out.nosync/motion-project && cp -R test/fixtures/motion-project out.nosync/motion-project
  LCS_FFMPEG="$FF" LCS_FFPROBE="$FP" $E src/main/main.mjs --project out.nosync/motion-project --harness out.nosync/motion-ui.json --suite motion-ui --shots out.nosync/motion-shots 2>&1 | grep -E "checks passed|^FAIL" | tee -a "$LOG"
fi
# Phase 5 end-to-end from Home (imports from ../overnight into a throwaway Studio folder).
if [ "$1" != "--no-export" ]; then
  LCS_FFMPEG="$FF" LCS_FFPROBE="$FP" $E src/main/main.mjs --studio out.nosync/studio-e2e --harness out.nosync/e2e.json --suite e2e --shots out.nosync/e2e-shots 2>&1 | grep -E "checks passed|^FAIL" | tee -a "$LOG"
fi
# No-tools check: drop the PoC ffmpeg from PATH and the env so the app finds nothing.
fresh notools-project
NOPATH=$(echo "$PATH" | tr ':' '\n' | grep -v -e ffmpeg-static -e ffprobe-static | paste -sd: -)
env -u LCS_FFMPEG -u LCS_FFPROBE -u HYPERFRAMES_FFMPEG_PATH -u HYPERFRAMES_FFPROBE_PATH PATH="$NOPATH" $E src/main/main.mjs --project out.nosync/notools-project --harness out.nosync/notools.json --suite notools --shots out.nosync/notools-shots 2>&1 | grep -E "checks passed|^FAIL" | tee -a "$LOG"
say "done"

#!/bin/bash
# Start Creative Studio: PoC toolchain on PATH (Node 24, FFmpeg), rebuild the UI, run the app detached.
cd "$(dirname "$0")/.." || exit 1
source ../poc/tools/env.sh
./node_modules/.bin/vite build > out.nosync/launch-build.log 2>&1
nohup ./node_modules/.bin/electron src/main/main.mjs > out.nosync/launch.log 2>&1 &

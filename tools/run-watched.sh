#!/bin/bash
# Usage: run-watched.sh <log> <egress-log> <command...>. Runs the command and samples its sockets.
log=$1; egress=$2; shift 2
"$@" > "$log" 2>&1 & pid=$!
"$(dirname "$0")/egress-watch.sh" $pid "$egress"
wait $pid; echo "exit=$?" >> "$log"

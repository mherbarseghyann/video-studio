#!/bin/bash
# Usage: egress-watch.sh <root-pid> <log>. Samples every 0.3 s all sockets of the process tree.
root=$1; log=$2; : > "$log"
desc() { local p=$1; echo $p; for c in $(pgrep -P $p); do desc $c; done; }
while kill -0 $root 2>/dev/null; do
  pids=$(desc $root | paste -sd, -)
  lsof -nP -a -p "$pids" -i 2>/dev/null | tail -n +2 | awk '{print $1, $8, $9, $10}' >> "$log"
  sleep 0.3
done
sort -u "$log" -o "$log"

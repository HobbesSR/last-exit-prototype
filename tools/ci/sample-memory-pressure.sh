#!/usr/bin/env bash
# Sample only while the verify container is hitting its memory limit.
cgroup=/sys/fs/cgroup
[[ -r "$cgroup/memory.events" && -r "$cgroup/memory.stat" ]] || exit 0

last=$(awk '$1 == "max" { print $2 }' "$cgroup/memory.events")
while sleep 1; do
  events=$(awk '$1 == "max" { print $2 }' "$cgroup/memory.events")
  if [[ "$events" != "$last" ]]; then
    printf '\n%s Cgroup max events: %s (+%s)\n' "$(date -u +%FT%TZ)" "$events" "$((events - last))"
    awk '$1 ~ /^(anon|file|kernel|shmem)$/ { print $1 " bytes: " $2 }' "$cgroup/memory.stat"
    printf 'Running fast test files (KiB RSS)\n'
    ps -ww -eo rss=,args= | awk '$2 ~ /(^|\/)node$/ && $NF ~ /(^|\/)tests\/[^/]+\.test\.js$/ && $(NF-1) !~ /\.test\.js$/ {
      file = $NF
      sub(/^.*\//, "", file)
      print $1, file
    }'
    last=$events
  fi
done

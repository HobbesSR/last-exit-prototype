#!/usr/bin/env bash
# Track sampled peaks and log more detail when the cgroup approaches its limit.
cgroup=/sys/fs/cgroup
[[ -r "$cgroup/memory.events" && -r "$cgroup/memory.stat" ]] || exit 0

peak_anon=-1
peak_anon_kernel=-1
report_peaks() {
  printf '\nFast test step sampled cgroup peaks (bytes, one-second cadence)\n'
  if (( peak_anon >= 0 )); then
    printf 'Sampled peak anon: %s\n' "$peak_anon"
  fi
  if (( peak_anon_kernel >= 0 )); then
    printf 'Sampled peak anon + kernel: %s\n' "$peak_anon_kernel"
  fi
}
trap report_peaks EXIT
trap 'exit 0' TERM

last=$(awk '$1 == "max" { print $2 }' "$cgroup/memory.events")
while true; do
  read -r events anon anon_kernel < <(awk '
    $1 == "max" { events = $2 }
    $1 == "anon" { anon = $2 }
    $1 == "kernel" { kernel = $2 }
    END {
      printf "%s %s ", events == "" ? "-1" : events, anon == "" ? "-1" : anon
      if (anon == "" || kernel == "") print "-1"
      else printf "%.0f\n", anon + kernel
    }' "$cgroup/memory.events" "$cgroup/memory.stat")
  if (( anon > peak_anon )); then
    peak_anon=$anon
  fi
  if (( anon_kernel > peak_anon_kernel )); then
    peak_anon_kernel=$anon_kernel
  fi
  if (( events > last )); then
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
  sleep 1
done

#!/bin/sh
# lsm-test.sh v2 — test whether LG's compositor honours a smaller output geometry.
# Run as root over SSH on the TV. Install ScreenShrink v1.2+ first (it shows the test pattern).
#
#   sh lsm-test.sh run           # 3 tests (~40 s each), yellow pattern + screen capture + log
#   sh lsm-test.sh collect       # read-only: pack compositor QML + startup script -> /tmp/lsm-collect.tgz
#   sh lsm-test.sh run2          # configd-route tests D-G with the edge ruler (what moved / scaled?)
#   sh lsm-test.sh cfg GEOM      # one configd-route test with any geometry, e.g. 1814x1020+53+30r0s1
#   sh lsm-test.sh custom GEOM   # one env-file test with any geometry
#   sh lsm-test.sh restore       # put everything back + restart compositor
#
# During each test the screen blinks black, then a YELLOW full-screen pattern appears.
# Shrink worked  = yellow rectangle with BLACK around it.
# Shrink failed  = yellow fills the whole screen (damage visible at the edges).
# Everything is restored on exit, Ctrl-C or SSH disconnect. Last resort: `reboot`.

ENVF=/var/systemd/system/env/surface-manager.env
BAK=/tmp/surface-manager.env.screenshrink-bak
NOFILE=/tmp/surface-manager.env.screenshrink-nofile
UNIT=surface-manager-daemon.service

restart_display() {
  # systemd on webOS 5+, upstart on webOS 3/4
  if command -v systemctl >/dev/null 2>&1 && { [ -f /lib/systemd/system/$UNIT ] || [ -f /etc/systemd/system/$UNIT ]; }; then
    systemctl restart "$UNIT"
  elif [ -f /etc/init/surface-manager.conf ] && command -v initctl >/dev/null 2>&1; then
    initctl restart surface-manager 2>/dev/null || { initctl stop surface-manager; initctl start surface-manager; }
  else
    pkill -f "^/usr/bin/surface-manager"
  fi
}

KEY=com.webos.surfacemanager.compositorGeometry
FULL=1920x1080+0+0r0s1
APP=org.homebrew.screenshrink
FLAG=/home/root/.config/screenshrink/disable
LOG=/tmp/lsm-test.log
VIEW=${VIEW:-25}
PATTERN=yellow
DIRTY=0
MADEFLAG=0

say() {
  echo "$*"
  echo "`date +%H:%M:%S` $*" >> "$LOG"
}
logcmd() {
  echo "CMD: $*" >> "$LOG"
  "$@" 2>&1 | tee -a "$LOG"
}

cfg_get() {
  luna-send -n 1 -f luna://com.webos.service.config/getConfigs "{\"configNames\":[\"$KEY\"]}" 2>/dev/null \
    | tr -d '\n' | sed -n "s/.*\"$KEY\"[^\"]*\"\([^\"]*\)\".*/\1/p"
}
cfg_set() {
  luna-send -n 1 luna://com.webos.service.config/setConfigs "{\"configs\":{\"$KEY\":\"$1\"}}" >/dev/null 2>&1
}

lsm_pid() {
  for d in /proc/[0-9]*; do
    case "$(tr '\0' ' ' < $d/cmdline 2>/dev/null)" in /usr/bin/surface-manager\ *) echo "${d#/proc/}"; return ;; esac
  done
}

pause_service() {
  # stop ScreenShrink's background re-apply so it can't interfere
  if [ ! -f "$FLAG" ]; then mkdir -p "$(dirname "$FLAG")"; touch "$FLAG"; MADEFLAG=1; fi
}

restart_lsm() {
  say "restarting compositor ..."
  restart_display
  i=0; while [ $i -lt 20 ]; do [ -f /tmp/lsm-ready ] && [ -n "$(lsm_pid)" ] && break; sleep 1; i=$((i+1)); done
  sleep 4
  P=$(lsm_pid)
  say "compositor pid=$P "
  [ -n "$P" ] && say "compositor sees: $(tr '\0' '\n' < /proc/$P/environ | grep '^WEBOS_COMPOSITOR_GEOMETRY=')"
}

show_pattern() {
  luna-send -n 1 luna://com.webos.applicationManager/launch \
    "{\"id\":\"$APP\",\"params\":{\"pattern\":\"$PATTERN\",\"quiet\":true}}" >/dev/null 2>&1
  sleep 4
}

capture() {
  out=/tmp/lsm-test-$1.jpg; rm -f "$out"
  luna-send -n 1 -w 6000 luna://com.webos.service.tv.capture/executeOneShot \
    "{\"path\":\"$out\",\"method\":\"DISPLAY\",\"width\":1920,\"height\":1080,\"format\":\"JPEG\"}" >> "$LOG" 2>&1
  [ -s "$out" ] && say "screen capture saved: $out" || say "(screen capture not available)"
}

write_env() {
  if [ ! -f "$BAK" ] && [ ! -f "$NOFILE" ]; then
    if [ -f "$ENVF" ]; then cp -p "$ENVF" "$BAK"; else touch "$NOFILE"; fi
  fi
  SRC="$BAK"; [ -f "$SRC" ] || SRC=/dev/null
  mkdir -p "$(dirname "$ENVF")"
  grep -v '^WEBOS_COMPOSITOR_GEOMETRY=' "$SRC" > "$ENVF.tmp" 2>/dev/null
  [ -n "$1" ] && echo "WEBOS_COMPOSITOR_GEOMETRY=$1" >> "$ENVF.tmp"
  mv "$ENVF.tmp" "$ENVF"
}

restore_env() {
  if [ -f "$BAK" ]; then cp -p "$BAK" "$ENVF"; rm -f "$BAK"
  elif [ -f "$NOFILE" ]; then rm -f "$ENVF" "$NOFILE"; fi
}

restore() {
  say "restoring originals ..."
  restore_env
  cfg_set "$FULL"
  restart_lsm
  [ "$MADEFLAG" = 1 ] && rm -f "$FLAG"
  luna-send -n 1 luna://com.webos.applicationManager/launch '{"id":"com.webos.app.home"}' >/dev/null 2>&1
  DIRTY=0
  say "restored."
}

on_exit() {
  if [ "$DIRTY" = 1 ]; then
    say "interrupted - restoring"
    restore
  fi
}
trap on_exit EXIT
trap 'exit 130' INT TERM HUP

geom_ok() {
  # accepts WxH+X+Y with optional rN and sN suffixes
  rest=`echo "$1" | sed -e 's/^[0-9][0-9]*x[0-9][0-9]*+[0-9][0-9]*+[0-9][0-9]*//' -e 's/^r-*[0-9][0-9]*//' -e 's/^s[0-9.][0-9.]*//'`
  [ -n "$1" ] && [ -z "$rest" ]
}

one_test() {  # name, method(env|cfg), geometry
  N=$1; M=$2; G=$3
  if ! geom_ok "$G"; then say "bad geometry: $G"; exit 1; fi
  say ""
  say ">>> TEST $N ($M) geometry $G"
  DIRTY=1
  if [ "$M" = env ]; then write_env "$G"; cfg_set "$FULL"; else write_env ""; cfg_set "$G"; fi
  say "configd now: $(cfg_get)"
  restart_lsm
  show_pattern
  capture "$N"
  if [ "$PATTERN" = ruler ]; then
    say "    LOOK AT THE TV for $VIEW s: which edges are BLACK, and which ruler numbers are cut off at each edge?"
  else
    say "    LOOK AT THE TV for $VIEW s: yellow with BLACK border = works; yellow edge-to-edge = no effect"
  fi
  sleep "$VIEW"
  restore_env; cfg_set "$FULL"
}

info() {
  say "== env dir"; logcmd ls -la /var/systemd/system/env/
  say "== /usr/bin/surface-manager.sh"; logcmd cat /usr/bin/surface-manager.sh
  say "== systemd-environments.log (tail)"; logcmd tail -n 30 /tmp/systemd-environments.log
  say "== configd value now: $(cfg_get)"
}

collect() {
  T=/tmp/lsm-collect; rm -rf $T; mkdir -p $T
  cp /usr/bin/surface-manager.sh /etc/surface-manager.d/product.env $T/ 2>/dev/null
  ls -la /var/systemd/system/env/ > $T/envdir.txt 2>&1
  for d in /usr/lib/qt5/qml/WebOSCompositor /usr/lib/qml/WebOSCompositor /usr/lib/qt5/qml/WebOSCompositorBase \
           /usr/lib/qml/WebOSCompositorBase /usr/lib/qt5/qml/WebOSCoreCompositor /usr/lib/qml/WebOSCoreCompositor; do
    [ -d "$d" ] || continue
    ls -laR "$d" > "$T/ls$(echo $d | tr / _).txt" 2>&1
    find "$d" \( -name '*.qml' -o -name '*.js' -o -name 'qmldir' -o -name '*.json' \) -size -400k 2>/dev/null \
      | while read f; do mkdir -p "$T/files$(dirname "$f")"; cp "$f" "$T/files$f"; done
  done
  find /usr/lib/qml /usr/lib/qt5/qml -maxdepth 2 -type d 2>/dev/null | sort > $T/qml-dirs.txt
  find / -xdev -name '*.rcc' 2>/dev/null | head -n 50 > $T/rcc.txt
  mount > $T/mounts.txt 2>&1
  journalctl -u $UNIT -n 200 --no-pager > $T/journal.txt 2>&1
  cp "$LOG" $T/ 2>/dev/null
  tar czf /tmp/lsm-collect.tgz -C /tmp lsm-collect && rm -rf $T
  ls -la /tmp/lsm-collect.tgz
  echo "Send me /tmp/lsm-collect.tgz  (scp root@<tv-ip>:/tmp/lsm-collect.tgz .)"
}

case "$1" in
  run)
    : > "$LOG"
    luna-send -n 1 -f luna://com.webos.applicationManager/getAppInfo "{\"id\":\"$APP\"}" 2>/dev/null \
      | grep -q '"version": *"1\.[2-9]' || say "NOTE: install ScreenShrink v1.2+ first so the yellow pattern can appear."
    pause_service
    info
    one_test A env "1728x972+96+54r0s1"     # smaller window via startup env file
    one_test B cfg "1728x972+96+54r0s1"     # smaller window via configd key, read at startup?
    one_test C env "1920x1080+0+0r0s0.9"    # ratio 0.9 via env
    restore
    say ""
    say "Done. For A, B, C tell me: yellow full-screen, or yellow with black border?"
    say "Log: $LOG   Captures: /tmp/lsm-test-*.jpg (if any)"
    ;;
  run2)
    # configd route only (the one that reacted). Edge ruler shows exactly what moved/scaled.
    : > "$LOG"
    PATTERN=ruler
    pause_service
    say "== configd value now: $(cfg_get)"
    one_test D cfg "1728x972+0+0r0s1"       # size only: black on RIGHT+BOTTOM if size is honoured
    one_test E cfg "1920x1080+0+0r0s0.9"    # ratio only
    one_test F cfg "1920x1080+0+60r0s1"     # offset only: top 60 black, bottom ruler 10-60 cut off?
    one_test G cfg "1814x1020+53+30r0s1"    # final candidate: 30 px all round (aspect kept)
    restore
    say ""
    say "Done. For D, E, F, G tell me: which edges were black, and which ruler numbers were missing at each edge."
    say "Log: $LOG"
    ;;
  cfg)
    if [ -z "$2" ]; then echo "usage: $0 cfg GEOM   e.g. $0 cfg 1814x1020+53+30r0s1"; exit 1; fi
    : > "$LOG"; PATTERN=ruler; pause_service; one_test X cfg "$2"; restore
    ;;
  custom)
    if [ -z "$2" ]; then echo "usage: $0 custom GEOM"; exit 1; fi
    : > "$LOG"; pause_service; one_test X env "$2"; restore
    ;;
  collect) collect ;;
  restore) DIRTY=1; restore ;;
  *) sed -n '2,17p' "$0" ;;
esac

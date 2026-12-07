#!/bin/sh
# upstart-test.sh — check how an older webOS TV (webOS 3/4, upstart) can be told a smaller size.
# Run as root over SSH:   sh upstart-test.sh
#
# Starts the display with ScreenShrink's webOS 4 method at 90%. The edge ruler is
# then shown for 20 s: look whether it has a BLACK border.
# The normal picture is always restored at the end (and on Ctrl-C).
# If anything ever looks wrong: power the TV off and on — nothing here survives a restart.

APP=org.homebrew.screenshrink
VIEW=${VIEW:-20}
LOG=/tmp/upstart-test.log
DIRTY=0

say() { echo "$*"; echo "`date +%H:%M:%S` $*" >> "$LOG"; }

lsm_env() {
  for d in /proc/[0-9]*; do
    case "`tr '\0' ' ' < $d/cmdline 2>/dev/null`" in
      /usr/bin/surface-manager*)
        echo "pid ${d#/proc/}: `tr '\0' '\n' < $d/environ 2>/dev/null | grep -E '^(WEBOS_COMPOSITOR_GEOMETRY|STARFISH_WINDOW_WIDTH|STARFISH_WINDOW_HEIGHT)=' | tr '\n' ' '`"
        return ;;
    esac
  done
  echo "compositor not found"
}

start_lsm() {   # start_lsm [KEY=VALUE ...]
  initctl stop surface-manager >/dev/null 2>&1
  sleep 1
  initctl start surface-manager "$@" 2>&1 | tee -a "$LOG"
  sleep 8
  say "  compositor: `lsm_env`"
}

ruler() {
  luna-send -n 1 luna://com.webos.applicationManager/launch \
    "{\"id\":\"$APP\",\"params\":{\"pattern\":\"ruler\",\"quiet\":true}}" >/dev/null 2>&1
}

restore() {
  say "restoring the normal picture ..."
  initctl unset-env -g WEBOS_COMPOSITOR_MAIN 2>/dev/null
  start_lsm
  luna-send -n 1 luna://com.webos.applicationManager/launch '{"id":"com.webos.app.home"}' >/dev/null 2>&1
  DIRTY=0
}

on_exit() {
  if [ "$DIRTY" = 1 ]; then restore; fi
}
trap on_exit EXIT
trap 'exit 130' INT TERM HUP

one() {  # name, description, KEY=VALUE...
  N=$1; D=$2; shift 2
  say ""
  say ">>> TEST $N: $D"
  DIRTY=1
  start_lsm "$@"
  ruler
  say "    LOOK AT THE TV for $VIEW s: is there a BLACK border around the ruler? Which ruler numbers are cut off?"
  sleep "$VIEW"
}

if ! command -v initctl >/dev/null 2>&1 || [ ! -f /etc/init/surface-manager.conf ]; then
  echo "This TV does not use upstart for the display; this test is for webOS 3/4 TVs."
  exit 1
fi

: > "$LOG"
say "upstart-test on `grep -o '"webos_release"[^,]*' /var/run/nyx/os_info.json 2>/dev/null`"
say "before: `lsm_env`"
QML=/tmp/upstart-test-main.qml
cat > "$QML" <<'QEOF'
import QtQuick 2.4
FocusScope {
    id: shell
    focus: true
    Loader {
        focus: true
        x: shell.width * 0.05; y: shell.height * 0.05; width: shell.width; height: shell.height
        transformOrigin: Item.TopLeft
        scale: 0.9
        source: "qrc:///YSM/main.qml"
    }
}
QEOF
initctl set-env -g WEBOS_COMPOSITOR_MAIN="$QML"
one A "ScreenShrink 2.7 method: wrapper layout at 90% (WEBOS_COMPOSITOR_MAIN)"
initctl unset-env -g WEBOS_COMPOSITOR_MAIN
restore
say ""
say "Done. Please report: black border or not, and what looked odd (black screen, nothing but the ruler, etc.)."
say "Log: $LOG"

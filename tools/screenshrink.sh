#!/bin/sh
# screenshrink.sh v2 — SSH test / rescue tool for ScreenShrink on a rooted LG webOS TV.
# Run as root over SSH. Pure busybox sh + luna-send.
#
# LG webOS 6 behaviour (verified on OLED55A1PTA): surface-manager.sh reads
# com.webos.surfacemanager.compositorGeometry only when the compositor starts.
# WxH is centred on the panel; +X+Y is an extra shift from centre.
# So every change below = write the key + restart the compositor (screen blinks, apps close).
#
#   sh screenshrink.sh get                 # stored key + what the running compositor uses
#   sh screenshrink.sh set T B L R         # borders in px (aspect kept), applied now
#   sh screenshrink.sh inches N [PANEL]    # N-inch picture on a PANEL-inch TV (default 55), applied now
#   sh screenshrink.sh raw WxH+X+YrRsS     # exact LG geometry, applied now
#   sh screenshrink.sh reset               # full screen now
#   sh screenshrink.sh off                 # full screen + stop ScreenShrink re-applying at boot
#   sh screenshrink.sh on                  # allow ScreenShrink again and apply its saved size
#   sh screenshrink.sh probe               # system details for debugging
#   sh screenshrink.sh input-reset         # webOS 4: reconnect the Magic Remote after applying
#   sh screenshrink.sh probe-app           # run while YouTube/Netflix plays: how it draws
#   sh screenshrink.sh video-test          # run while YouTube plays: can its video window be moved?

KEY=com.webos.surfacemanager.compositorGeometry
UNIT=surface-manager-daemon.service

restart_display() {
  # systemd on webOS 5+, upstart on webOS 3/4
  if command -v systemctl >/dev/null 2>&1 && { [ -f /lib/systemd/system/$UNIT ] || [ -f /etc/systemd/system/$UNIT ]; }; then
    systemctl restart "$UNIT"
  elif [ -f /etc/init/surface-manager.conf ] && command -v initctl >/dev/null 2>&1; then
    initctl restart surface-manager 2>/dev/null || { initctl stop surface-manager; initctl start surface-manager; }
  else
    pkill -x surface-manager
  fi
}

FULL=1920x1080+0+0r0s1
CFG_DIR=/home/root/.config/screenshrink
SVC=com.joonkeat.screenshrink.service

cfg_get() {
  luna-send -n 1 -f luna://com.webos.service.config/getConfigs "{\"configNames\":[\"$KEY\"]}" 2>/dev/null \
    | tr -d '\n' | sed -n "s/.*\"$KEY\"[^\"]*\"\([^\"]*\)\".*/\1/p"
}

running() {
  for d in /proc/[0-9]*; do
    case "`tr '\0' ' ' < $d/cmdline 2>/dev/null`" in
      /usr/bin/surface-manager*)
        case "`tr '\0' ' ' < $d/cmdline`" in
          *surface-manager-starfish*)
            # webOS 4: only the ScreenShrink wrapper shrinks; WEBOS_COMPOSITOR_GEOMETRY is ignored there
            G=`tr '\0' '\n' < $d/environ 2>/dev/null | sed -n 's/^SCREENSHRINK_GEOMETRY=//p'`
            tr '\0' '\n' < $d/environ 2>/dev/null | grep -q '^WEBOS_COMPOSITOR_MAIN=' || G=""
            echo "${G:-$FULL}" ;;
          *) tr '\0' '\n' < $d/environ 2>/dev/null | sed -n 's/^WEBOS_COMPOSITOR_GEOMETRY=//p' ;;
        esac
        return
        ;;
    esac
  done
}

geom_ok() {
  rest=`echo "$1" | sed -e 's/^[0-9][0-9]*x[0-9][0-9]*[-+][0-9][0-9]*[-+][0-9][0-9]*//' -e 's/^r-*[0-9][0-9]*//' -e 's/^s[0-9.][0-9.]*//'`
  [ -n "$1" ] && [ -z "$rest" ]
}

apply() {
  G="$1"
  if ! geom_ok "$G"; then echo "bad geometry: $G"; exit 1; fi
  echo "setting $KEY = $G"
  luna-send -n 1 luna://com.webos.service.config/setConfigs "{\"configs\":{\"$KEY\":\"$G\"}}" >/dev/null
  if [ "`running`" = "$G" ]; then echo "compositor already uses $G"; return; fi
  if [ -f /usr/bin/surface-manager-starfish ] && [ -f /etc/init/surface-manager.conf ]; then
    # webOS 4 ignores the key; the service shrinks via WEBOS_COMPOSITOR_MAIN (initctl set-env)
    if [ "$G" != "$FULL" ]; then echo "webOS 4: use the ScreenShrink app to shrink; this tool can only reset"; exit 1; fi
    initctl unset-env -g WEBOS_COMPOSITOR_MAIN 2>/dev/null; initctl unset-env -g SCREENSHRINK_GEOMETRY 2>/dev/null
  fi
  echo "restarting compositor (screen goes black for a few seconds) ..."
  restart_display
  sleep 8
  echo "compositor now uses: `running`"
  luna-send -n 1 luna://com.webos.applicationManager/launch '{"id":"com.webos.app.home"}' >/dev/null 2>&1
}

# borders T B L R -> LG geometry (aspect kept, even sizes, offset from centre)
calc() {
  awk -v T="$1" -v B="$2" -v L="$3" -v R="$4" 'BEGIN {
    W = 1920; H = 1080
    aw = W - L - R; ah = H - T - B
    s = aw / W; if (ah / H < s) s = ah / H
    if (s < 0.5) s = 0.5
    h = int(H * s + 0.5); h = h - h % 2
    w = int(h * W / H + 0.5); w = w - w % 2
    if (w > aw) { w = aw - aw % 2; h = int(w * H / W); h = h - h % 2 }
    x = L + int((aw - w) / 2) - (W - w) / 2; y = T + int((ah - h) / 2) - (H - h) / 2
    x = (x < 0) ? -int(-x + 0.5) : int(x + 0.5)
    y = (y < 0) ? -int(-y + 0.5) : int(y + 0.5)
    printf "%dx%d%s%d%s%dr0s1\n", w, h, (x < 0 ? "-" : "+"), (x < 0 ? -x : x), (y < 0 ? "-" : "+"), (y < 0 ? -y : y)
  }'
}

case "$1" in
  get)
    echo "stored key:      `cfg_get`"
    echo "compositor uses: `running`"
    ;;
  set)
    if [ $# -lt 5 ]; then echo "usage: $0 set TOP BOTTOM LEFT RIGHT"; exit 1; fi
    apply "`calc "$2" "$3" "$4" "$5"`"
    ;;
  inches)
    N=${2:?inches}; P=${3:-55}
    G=`awk -v n="$N" -v p="$P" 'BEGIN { s = n / p; if (s > 1) s = 1; if (s < 0.5) s = 0.5
      h = int(1080 * s); h = h - h % 2; w = int(h * 16 / 9 + 0.5); w = w - w % 2; printf "%dx%d+0+0r0s1\n", w, h }'`
    apply "$G"
    ;;
  raw)    apply "$2" ;;
  reset)  apply "$FULL" ;;
  off)
    mkdir -p "$CFG_DIR"; touch "$CFG_DIR/disable"
    apply "$FULL"
    echo "ScreenShrink disabled (won't apply at boot). 'on' to re-enable."
    ;;
  on)
    rm -f "$CFG_DIR/disable"
    luna-send -n 1 -w 40000 "luna://$SVC/boot" '{}'
    ;;
  video-test)
    # Run WHILE a YouTube video plays. Moves its video into a small window in the
    # middle for 6 s so you can see whether the TV accepts the move at all.
    ST=`luna-send -n 1 -f luna://com.webos.service.videooutput/getStatus '{}' 2>/dev/null`
    CTX=`echo "$ST" | grep '"context": "_' | head -n 1 | sed 's/.*"context": "\([^"]*\)".*/\1/'`
    if [ -z "$CTX" ]; then echo "no playing video found"; exit 1; fi
    echo "video context: $CTX"
    echo "before: `echo "$ST" | tr -d ' \n' | sed -n 's/.*"displayOutput":{\([^}]*\)}.*"context":"'$CTX'".*/\1/p'`"
    echo ">> moving video to the centre quarter (1920x1080 at 960,540 in 4K units) - WATCH THE TV"
    luna-send -n 1 -f luna://com.webos.service.videooutput/display/setDisplayWindow \
      "{\"context\":\"$CTX\",\"displayOutput\":{\"x\":960,\"y\":540,\"width\":1920,\"height\":1080},\"fullScreen\":false}"
    for t in 1 3 6; do
      sleep 2
      W=`luna-send -n 1 -f luna://com.webos.service.videooutput/getStatus '{}' 2>/dev/null | tr -d ' \n' | grep -o '"displayOutput":{[^}]*}' | head -n 1`
      echo "after ~${t}s: $W"
    done
    echo "== screenshrink log (video lines)"
    grep -i video /tmp/screenshrink.log 2>/dev/null | tail -n 15
    echo "Tell me: did the video visibly jump to a small centre box, and did it stay there or snap back?"
    ;;
  probe-app)
    # Run WHILE a streaming app (YouTube/Netflix) is playing full screen.
    # Read-only. Shows how that app draws, so we can find a way to shrink it.
    OUT=/tmp/screenshrink-app-probe.txt
    {
    echo "== probe-app `date`"
    echo "compositor uses: `running`"
    echo "== foreground app"
    luna-send -n 1 -f luna://com.webos.applicationManager/getForegroundAppInfo '{}' 2>&1 | head -n 20
    echo "== video output status"
    luna-send -n 1 -w 3000 -f luna://com.webos.service.videooutput/getStatus '{}' 2>&1 | head -n 80
    echo "== media pipelines"
    luna-send -n 1 -w 3000 -f luna://com.webos.media/getActivePipelines '{}' 2>&1 | head -n 60
    echo "== graphics clients (processes using wayland / EGL / fb / GPU)"
    for d in /proc/[0-9]*; do
      p=${d#/proc/}
      [ -r $d/maps ] || continue
      M=`awk '{print $6}' $d/maps 2>/dev/null | sort -u`
      F=`ls -l $d/fd 2>/dev/null | sed -n 's/.*-> //p' | grep -E '^/dev/(fb|dri|mali|gfx|mtk|disp|vdec|dfb|gal|osd)' | sort -u | tr '\n' ' '`
      W=`echo "$M" | grep -E 'wayland-client|libEGL|libGLES|directfb|libgal|halgal|libgm|dile|cobalt|netflix' | sed 's|.*/||' | tr '\n' ' '`
      [ -z "$W$F" ] && continue
      C=`tr '\0' ' ' < $d/cmdline 2>/dev/null | cut -c1-160`
      case "$C" in *surface-manager*|"") ;; esac
      echo "--- pid $p: $C"
      echo "    libs: $W"
      echo "    devs: $F"
      tr '\0' '\n' < $d/environ 2>/dev/null | grep -E '^(WAYLAND|EGL|XDG_RUNTIME|QT_QPA|DFB|DIRECTFB|COBALT|NRDP|WEBOS_APP|APP_ID|SDL)' | sed 's/^/    env: /' | head -n 12
    done
    echo "== framebuffers"
    for f in /sys/class/graphics/fb*; do echo "$f: `cat $f/virtual_size 2>/dev/null` `cat $f/name 2>/dev/null` blank=`cat $f/blank 2>/dev/null`"; done
    echo "== mtk / disp proc+sys nodes"
    ls /proc 2>/dev/null | grep -iE 'mtk|disp|osd|gfx|pq|vdp' | head -n 30
    ls /sys/devices/platform 2>/dev/null | grep -iE 'disp|osd|gfx|mtk' | head -n 30
    echo "== compositor log (last 60 lines)"
    journalctl -u surface-manager-daemon.service -n 60 --no-pager 2>/dev/null | cut -c1-220
    echo "== end"
    } > "$OUT" 2>&1
    echo "Saved $OUT  (`wc -l < $OUT` lines). Send me that file."
    ;;
  input-reset)
    # For webOS 4: run when the Magic Remote pointer or Home button stopped working after
    # applying a size. Restarts the TV's remote input services so they reconnect to the
    # display. Worst case the remote stays unresponsive until the TV is turned off and on.
    if ! command -v initctl >/dev/null 2>&1; then echo "This command is for webOS 3/4 (upstart) TVs."; exit 1; fi
    JOBS=`initctl list 2>/dev/null | awk '{print $1}' | grep -iE '^(lginput|lginput2|mrcu|magicremote|cursor)' | sort -u`
    if [ -z "$JOBS" ]; then
      echo "No remote input jobs found. Please post this output:"
      initctl list 2>/dev/null | grep -iE "input|mrcu|remote|cursor|hid"
      exit 1
    fi
    for j in $JOBS; do
      echo ">> restarting $j"
      initctl restart "$j" 2>&1 || { initctl stop "$j"; initctl start "$j"; } 2>&1
      sleep 3
    done
    echo "Done. Does the pointer move and click, and does Home work now? Please report which job names were listed above."
    ;;
  probe)
    uname -a
    grep -o '"webos_release"[^,]*\|"product_id"[^,]*' /var/run/nyx/os_info.json /var/run/nyx/device_info.json 2>/dev/null
    echo "stored key:      `cfg_get`"
    echo "compositor uses: `running`"
    if command -v systemctl >/dev/null 2>&1; then systemctl status "$UNIT" --no-pager 2>&1 | head -n 6; else initctl status surface-manager 2>&1; fi
    tail -n 30 /tmp/screenshrink.log 2>/dev/null
    ;;
  *) sed -n '2,21p' "$0" ;;
esac

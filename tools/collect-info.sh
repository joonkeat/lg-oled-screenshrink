#!/bin/sh
# collect-info.sh — gather what ScreenShrink needs to know about this TV, for bug reports.
#
#   sh collect-info.sh
#
# Read-only: it changes nothing on the TV. Takes about 20 seconds.
# Personal details (serial number, MAC addresses, IP addresses, device IDs, Wi-Fi names)
# are removed automatically, so the report is safe to attach to a public GitHub issue.
# Output: /tmp/screenshrink-info.txt

OUT=/tmp/screenshrink-info.txt
RAW=/tmp/screenshrink-info.raw
KEY=com.webos.surfacemanager.compositorGeometry
SVCDIR=/media/developer/apps/usr/palm/services/com.joonkeat.screenshrink.service

has() { command -v "$1" >/dev/null 2>&1; }
sec() { echo; echo "=== $* ==="; }
luna() { if has timeout; then timeout 15 luna-send -n 1 -w 12000 -f "$@" 2>&1; else luna-send -n 1 -w 12000 -f "$@" 2>&1; fi; }

{
echo "ScreenShrink info report  `date -u '+%Y-%m-%d %H:%M UTC'`"

sec "TV and firmware"
for f in /var/run/nyx/os_info.json /var/run/nyx/device_info.json; do
  [ -f "$f" ] && tr -d '\n' < "$f" | tr ',' '\n' | grep -E 'webos_release|webos_build_id|core_os_release|webos_imagename|webos_manufacturing_version|product_id|board_type|device_name|hardware_id|ram_size'
done
uname -srm
cat /proc/device-tree/compatible 2>/dev/null | tr '\0' ' '; echo
grep -m1 -iE 'hardware|model name' /proc/cpuinfo 2>/dev/null
echo "userspace: `head -c 5 /bin/busybox 2>/dev/null | od -An -c | tr -d ' \n'` class=`od -An -tx1 -j4 -N1 /bin/busybox 2>/dev/null | tr -d ' '` (01=32-bit, 02=64-bit)"

sec "Init system and tools"
for c in systemctl initctl luna-send luna-send-pub pkill killall timeout awk sed node; do
  printf '%-14s %s\n' "$c" "`command -v $c 2>/dev/null || echo MISSING`"
done
[ -L /sbin/init ] && echo "/sbin/init -> `readlink /sbin/init`"
has node && echo "node `node --version 2>/dev/null`"

sec "Compositor service definition"
ls -la /lib/systemd/system/*urface* /etc/systemd/system/*urface* /etc/init/*urface* 2>/dev/null
for f in /lib/systemd/system/surface-manager*.service /etc/init/surface-manager*.conf; do
  [ -f "$f" ] && { echo "--- $f"; grep -vE '^\s*#|^\s*$' "$f"; }
done

sec "Compositor startup script (geometry-related lines)"
for f in /usr/bin/surface-manager.sh /usr/sbin/surface-manager.sh /etc/surface-manager.d/*; do
  [ -f "$f" ] && { echo "--- $f"; grep -nE -i 'geometry|GEOMETRY|getConfigs|compositor|configd|exec ' "$f" | head -n 40; }
done
ls /var/systemd/system/env/ 2>/dev/null

sec "Compositor process"
FOUND=""
for d in /proc/[0-9]*; do
  p=${d#/proc/}
  comm=`cat $d/comm 2>/dev/null`
  cmd=`tr '\0' ' ' 2>/dev/null < $d/cmdline | cut -c1-150`
  case "$comm $cmd" in
    *surface-manager*|*surfacemanager*|*LunaSysMgr*|*webos-compositor*)
      case "$cmd" in *screenshrink*|*collect-info*|*grep*|"") continue ;; esac
      echo "pid $p  comm=$comm  exe=`readlink $d/exe 2>/dev/null`"
      echo "   cmd: $cmd"
      tr '\0' '\n' < $d/environ 2>/dev/null | grep -E '^WEBOS_COMPOSITOR|^WEBOS_DEVICE_PIXEL|^QT_QPA_EGLFS|^QT_QPA_PLATFORM=' | sed 's/^/   env: /'
      FOUND="$FOUND $p"
      ;;
  esac
done
[ -z "$FOUND" ] && echo "NO COMPOSITOR PROCESS FOUND"

sec "Does the compositor understand a size setting?"
for p in $FOUND; do
  for f in `readlink /proc/$p/exe 2>/dev/null` `awk '{print $6}' /proc/$p/maps 2>/dev/null | grep -iE 'compositor|starfish|surface|lsm' | grep '\.so' | sort -u`; do
    [ -f "$f" ] || continue
    HITS=`grep -a -o -E 'WEBOS_COMPOSITOR_GEOMETRY|WEBOS_COMPOSITOR_DISPLAY_CONFIG|compositorGeometry|STARFISH_WINDOW_(WIDTH|HEIGHT)|setGeometryConfig|outputGeometry' "$f" 2>/dev/null | sort -u | tr '\n' ' '`
    [ -n "$HITS" ] && echo "$f: $HITS"
  done
done
echo "(names listed above are settings the compositor program contains)"
for m in lsm-ready surface-manager-ready lsm-respawned; do [ -e /tmp/$m ] && echo "/tmp/$m exists"; done

sec "Geometry config key"
luna luna://com.webos.service.config/getConfigs "{\"configNames\":[\"$KEY\"]}"

sec "Luna services ScreenShrink uses (listing can be incomplete on older webOS)"
for s in com.webos.service.config com.webos.service.videooutput com.webos.notification com.webos.applicationManager com.webos.service.tvpower; do
  if ls /usr/share/luna-service2/services.d 2>/dev/null | grep -q "^$s"; then echo "$s: present"; else echo "$s: not listed"; fi
done
echo "--- videooutput/getStatus"
luna luna://com.webos.service.videooutput/getStatus '{}' | tr -d ' \n' | sed 's/},{/},\n{/g' | grep -oE '"(connected|appId|sink|displayOutput|fullScreen)":[^,]*(,"[a-z]+":[0-9]+)*' | head -n 30
echo; echo "--- foreground app"
luna luna://com.webos.applicationManager/getForegroundAppInfo '{}' | grep -E 'appId'

sec "Homebrew Channel"
ls -d /media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service 2>/dev/null && echo "hbchannel service: present"
ls /media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/elevate-service >/dev/null 2>&1 && echo "elevate-service: present"
echo "init.d: `ls /var/lib/webosbrew/init.d 2>/dev/null | tr '\n' ' '`"
echo "running as uid `id -u`"

sec "Homebrew Channel failsafe and recent compositor messages"
ls -la /var/luna/preferences/webosbrew_failsafe /tmp/webosbrew_startup 2>/dev/null
for f in /var/log/messages /tmp/var/log/messages; do
  [ -f "$f" ] && { echo "--- $f"; grep -iE "surface-manager|qml|YSM|keyfilter|Key_webOS_Home|failsafe" "$f" 2>/dev/null | tail -n 60 | cut -c1-220; }
done
[ -f /home/root/.config/screenshrink/webos4-main.qml ] && { echo "--- webOS 4 wrapper in use"; head -n 3 /home/root/.config/screenshrink/webos4-main.qml; }

sec "Input services (Magic Remote pointer and buttons)"
if command -v initctl >/dev/null 2>&1; then
  initctl list 2>/dev/null | grep -iE "input|mrcu|remote|cursor|hid|pointer|bluetooth" | head -n 20
fi
for d in /proc/[0-9]*; do
  c=`tr '\0' ' ' 2>/dev/null < $d/cmdline | cut -c1-120`
  case "$c" in *lginput*|*mrcu*|*magicremote*|*cursor*|*inputhook*|*bthid*) echo "pid ${d#/proc/}: $c";; esac
done

sec "ScreenShrink"
[ -f "$SVCDIR/package.json" ] && grep '"version"' "$SVCDIR/package.json"
cat /home/root/.config/screenshrink/config.json 2>/dev/null
[ -f /home/root/.config/screenshrink/disable ] && echo "DISABLED by flag file"
echo "--- service process"
for d in /proc/[0-9]*; do
  case "`tr '\0' ' ' 2>/dev/null < $d/cmdline`" in *screenshrink.service*) echo "pid ${d#/proc/} uid=`awk '/^Uid:/{print $2}' $d/status 2>/dev/null`";; esac
done
echo "--- log (last 40 lines)"
tail -n 40 /tmp/screenshrink.log 2>/dev/null || echo "(no log)"

sec "End"
} > "$RAW" 2>&1

# Remove personal details before anyone shares the file.
sed -E \
  -e 's/("(serial_number|nduid|device_id|deviceId|wifi_addr|wired_addr|bt_addr|ssid|SSID|mac|macAddress)"[[:space:]]*:[[:space:]]*)"[^"]*"/\1"<removed>"/g' \
  -e 's/([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}/<mac>/g' \
  -e 's/([0-9]{1,3}\.){3}[0-9]{1,3}/<ip>/g' \
  -e 's/[0-9a-f]{32,64}/<id>/g' \
  "$RAW" > "$OUT"
rm -f "$RAW"

cat "$OUT"
echo
echo "Saved to $OUT ($(wc -l < "$OUT") lines). Personal details have been removed."
echo "Copy it to your computer with:  scp root@<tv-ip>:$OUT ."
echo "Then attach it to your GitHub issue."

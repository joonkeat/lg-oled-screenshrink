/*
 * ScreenShrink root service for rooted LG webOS TVs (webOS 6 / Node 8.12).
 *
 * How LG's compositor sizes its output (verified on OLED55A1PTA, webOS 6.5.3):
 *   /usr/bin/surface-manager.sh reads configd key
 *   com.webos.surfacemanager.compositorGeometry ONCE at compositor start and
 *   exports it as WEBOS_COMPOSITOR_GEOMETRY. The WxH window is centred on the
 *   panel; +X+Y shifts it from centre. Changing the key does nothing live.
 *
 * So to apply: write the key, then restart surface-manager-daemon.service
 * (screen blinks ~5-10 s, open apps close). After that, every input, app,
 * menu and video is drawn inside the smaller window.
 *
 * Must be elevated to root via Homebrew Channel's elevate-service
 * (the app does this on first launch).
 */
'use strict';

var Service = require('webos-service');
var fs = require('fs');
var path = require('path');
var childProcess = require('child_process');
var geom = require('./geometry');
var pkgInfo = require('./package.json');

var SERVICE_ID = pkgInfo.name;                       // com.joonkeat.screenshrink.service
var APP_ID = SERVICE_ID.replace(/\.service$/, '');
var GEOM_KEY = 'com.webos.surfacemanager.compositorGeometry';
var LSM_UNIT = 'surface-manager-daemon.service';
var FULL = '1920x1080+0+0r0s1';
var CONFIG_DIR = '/home/root/.config/screenshrink';
var CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
var DISABLE_FLAG = path.join(CONFIG_DIR, 'disable');
var INITD_DIR = '/var/lib/webosbrew/init.d';
var INITD_FILE = path.join(INITD_DIR, 'screenshrink');
var LOG_FILE = '/tmp/screenshrink.log';
var CHECK_INTERVAL_MS = 60000;
var CONFIRM_TIMEOUT_MS = 45000;

var service = new Service(SERVICE_ID);

/* Versions up to 2.7.1 used the app ID org.homebrew.screenshrink. */
var LEGACY_ID = 'org.homebrew.screenshrink';
var LEGACY_DIR = '/media/developer/apps/usr/palm/applications/' + LEGACY_ID;

/*
 * webOS 4: restarting the display during the first minutes after power-on, while the
 * Magic Remote is still being connected, leaves the pointer and buttons dead (#5, #2).
 * Users found that applying 2-3 minutes after power-on works, so wait until then.
 */
var STARFISH_SETTLE_S = parseInt(process.env.SCREENSHRINK_SETTLE_S || '180', 10);

function uptimeSeconds() {
  try { return parseFloat(fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0]) || 0; } catch (e) { return 0; }
}

function settleWait() {
  if (!isStarfish()) return 0;
  return Math.max(0, Math.ceil(STARFISH_SETTLE_S - uptimeSeconds()));
}

function legacyInstalled() {
  try { return fs.existsSync(LEGACY_DIR); } catch (e) { return false; }
}

var DEFAULT_CONFIG = {
  version: 2,
  enabled: false,
  mode: 'margins',          // 'margins' | 'size'
  preset: 'topbottom',      // bottom|top|topbottom|leftright|all|left|right|custom
  amount: 30,               // px applied to the preset edges
  top: 30, bottom: 30, left: 0, right: 0,
  keepAspect: true,
  panelInches: 55,
  targetInches: 54,
  autostart: true,
  videoFix: true            // move full-panel video windows of streaming apps into the shrunk area
};

var state = {
  config: null,
  busy: false,              // compositor restart in progress
  lastError: null,
  lastCheck: null,
  pending: null,            // { config, geometry, previous, timer, deadline }
  keepAlive: false,
  timer: null
};

/* ---------------- utils ---------------- */

function log(msg) {
  var line = new Date().toISOString() + ' ' + msg + '\n';
  try {
    var st = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE) : null;
    if (st && st.size > 256 * 1024) fs.writeFileSync(LOG_FILE, '');
    fs.appendFileSync(LOG_FILE, line);
  } catch (e) { /* ignore */ }
  console.log('[screenshrink] ' + msg);
}

function mkdirp(dir) {
  if (fs.existsSync(dir)) return;
  mkdirp(path.dirname(dir));
  fs.mkdirSync(dir);
}

function assign(target) {
  for (var i = 1; i < arguments.length; i++) {
    var src = arguments[i];
    if (!src) continue;
    Object.keys(src).forEach(function (k) { target[k] = src[k]; });
  }
  return target;
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function loadConfig() {
  var cfg = assign({}, DEFAULT_CONFIG);
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      var saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      delete saved.original;   // v1 field, no longer used
      saved.keepAspect = true; // v2.1: always
      assign(cfg, saved);
      cfg.version = 2;
    }
  } catch (e) {
    log('config read failed: ' + e.message);
  }
  return cfg;
}

function saveConfig() {
  try {
    mkdirp(CONFIG_DIR);
    var tmp = CONFIG_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state.config, null, 2));
    fs.renameSync(tmp, CONFIG_FILE);
    return true;
  } catch (e) {
    log('config write failed: ' + e.message);
    state.lastError = 'config write failed: ' + e.message;
    return false;
  }
}

function isElevated() {
  return typeof process.getuid === 'function' && process.getuid() === 0;
}

function luna(uri, params) {
  return new Promise(function (resolve, reject) {
    service.call(uri, params || {}, function (msg) {
      var p = msg && msg.payload ? msg.payload : {};
      if (p.returnValue === false) {
        var err = new Error(p.errorText || ('luna call failed: ' + uri));
        err.payload = p;
        reject(err);
      } else {
        resolve(p);
      }
    });
  });
}

function sh(cmd, timeoutMs) {
  return new Promise(function (resolve) {
    childProcess.exec(cmd, { timeout: timeoutMs || 8000, maxBuffer: 512 * 1024 }, function (err, stdout, stderr) {
      resolve({ code: err ? (err.code || 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

/* ---------------- geometry ---------------- */

var BASE = geom.parse(FULL);

/* LG-format geometry string for a config (FULL when disabled). */
function geometryFor(cfg) {
  if (!cfg || !cfg.enabled) return FULL;
  // LG's compositor always scales uniformly and left-aligns a non-16:9 window,
  // so a stretched size just leaves a big right border. Always keep aspect.
  var target = geom.compute(BASE, assign({}, cfg, { keepAspect: true }));
  if (geom.isFullScreen(BASE, target)) return FULL;
  return geom.format(geom.toLg(BASE, target));
}

/* Safety net: refuse anything smaller than 50% or shifted off-panel. */
function sane(str) {
  var g = geom.parse(str);
  if (!g) return false;
  if (g.w < BASE.w / 2 || g.h < BASE.h / 2 || g.w > BASE.w || g.h > BASE.h) return false;
  var abs = geom.fromLg(BASE, g);
  return abs.x >= 0 && abs.y >= 0 && abs.x + abs.w <= BASE.w && abs.y + abs.h <= BASE.h;
}

function readConfigd() {
  return luna('luna://com.webos.service.config/getConfigs', { configNames: [GEOM_KEY] })
    .then(function (p) { return p.configs && p.configs[GEOM_KEY] !== undefined ? String(p.configs[GEOM_KEY]) : null; });
}

function writeConfigd(str) {
  if (!sane(str)) return Promise.reject(new Error('refusing unsafe geometry: ' + str));
  var cfgs = {};
  cfgs[GEOM_KEY] = str;
  return luna('luna://com.webos.service.config/setConfigs', { configs: cfgs }).then(function () { return str; });
}

function compositorPid() {
  try {
    var ids = fs.readdirSync('/proc');
    for (var i = 0; i < ids.length; i++) {
      if (!/^\d+$/.test(ids[i])) continue;
      var cmd;
      try { cmd = fs.readFileSync('/proc/' + ids[i] + '/cmdline', 'utf8'); } catch (e) { continue; }
      // Path and name vary between webOS versions: match on the program's file name,
      // e.g. /usr/bin/surface-manager or /usr/sbin/surface-manager (not the .sh wrapper).
      var argv0 = cmd.split('\0')[0];
      var base = argv0.slice(argv0.lastIndexOf('/') + 1);
      // webOS 6: surface-manager; webOS 4.x: surface-manager-starfish
      if (base === 'surface-manager' || base === 'surface-manager-starfish' || base === 'LunaSysMgr') return ids[i];
    }
  } catch (e) { /* ignore */ }
  return null;
}

/* Geometry the running compositor actually started with. */
function runningGeometry() {
  var pid = compositorPid();
  if (!pid) return null;
  try {
    var env = fs.readFileSync('/proc/' + pid + '/environ', 'utf8').split('\0');
    if (isStarfish()) {
      // webOS 4 ignores WEBOS_COMPOSITOR_GEOMETRY (2.6.0 may have left it set on a running
      // compositor). Only our wrapper shrinks, so trust SCREENSHRINK_GEOMETRY together with
      // WEBOS_COMPOSITOR_MAIN pointing at it; anything else is a full-size picture.
      var g = null, main = null;
      for (var j = 0; j < env.length; j++) {
        if (env[j].indexOf(STARFISH_ENV + '=') === 0) g = env[j].slice(STARFISH_ENV.length + 1);
        if (env[j].indexOf('WEBOS_COMPOSITOR_MAIN=') === 0) main = env[j].slice(22);
      }
      return (g && main === STARFISH_QML) ? g : FULL;
    }
    for (var i = 0; i < env.length; i++) {
      if (env[i].indexOf('WEBOS_COMPOSITOR_GEOMETRY=') === 0) return env[i].slice(26);
    }
  } catch (e) { /* ignore */ }
  return null;
}

/*
 * webOS 4 (upstart, /usr/bin/surface-manager-starfish) never reads compositorGeometry.
 * Its core lib does honour WEBOS_COMPOSITOR_MAIN (root QML), so we point it at a wrapper
 * that loads LG's qrc:///YSM/main.qml scaled into the shrunk rectangle. The variable is set
 * with `initctl set-env -g` (global: the service itself runs inside the ls-hubd job, so a
 * plain set-env would only reach that job). It lives in init's memory only: a reboot always
 * comes back full screen until the boot hook re-applies. Verified on OLED55B9SLA, webOS 4.10.2.
 */
var STARFISH_ENV = 'SCREENSHRINK_GEOMETRY';
var STARFISH_QML = path.join(CONFIG_DIR, 'webos4-main.qml');

function isStarfish() {
  return fs.existsSync('/usr/bin/surface-manager-starfish') && fs.existsSync('/etc/init/surface-manager.conf');
}

function starfishQml(str) {
  var a = geom.fromLg(BASE, geom.parse(str));
  // Values are in 1920x1080 units; scale to the real root size in case it differs.
  return [
    '// Generated by ScreenShrink for ' + str + '. Loaded via WEBOS_COMPOSITOR_MAIN.',
    'import QtQuick 2.4',
    'FocusScope {',
    '    id: shell',
    '    focus: true',
    '    property real k: width / ' + BASE.w,
    '    property real gx: ' + a.x + ' * k',
    '    property real gy: ' + a.y + ' * k',
    '    property real gw: ' + a.w + ' * k',
    '    property real gh: ' + a.h + ' * k',
    '    Loader {',
    '        id: ldr',
    '        focus: true',
    '        x: shell.gx; y: shell.gy; width: shell.width; height: shell.height',
    '        transformOrigin: Item.TopLeft',
    '        scale: shell.gw / shell.width',
    '        source: "qrc:///YSM/main.qml"',
    // LG's layout handles the Home key itself; give it keyboard focus explicitly once
    // loaded (and whenever the wrapper regains it), or Home stops working (#2, C9).
    '        onLoaded: if (item) { item.focus = true; item.forceActiveFocus(); }',
    '    }',
    '    onActiveFocusChanged: if (activeFocus && ldr.item) ldr.item.forceActiveFocus()',
    // Borders only (not a full black fill) so video punch-through inside the picture still shows.
    '    Rectangle { color: "black"; z: 10; x: 0; y: 0; width: shell.width; height: shell.gy }',
    '    Rectangle { color: "black"; z: 10; x: 0; y: shell.gy + shell.gh; width: shell.width; height: shell.height - y }',
    '    Rectangle { color: "black"; z: 10; x: 0; y: shell.gy; width: shell.gx; height: shell.gh }',
    '    Rectangle { color: "black"; z: 10; x: shell.gx + shell.gw; y: shell.gy; width: shell.width - x; height: shell.gh }',
    '}',
    ''
  ].join('\n');
}

/* Set (or clear, for FULL) the init env the next compositor start will pick up. */
function prepareStarfish(str) {
  if (str === FULL) {
    return sh('initctl unset-env -g WEBOS_COMPOSITOR_MAIN; initctl unset-env -g ' + STARFISH_ENV + '; true');
  }
  return writeStarfish(str);
}

function writeStarfish(str) {
  mkdirp(CONFIG_DIR);
  fs.writeFileSync(STARFISH_QML, starfishQml(str));
  return sh('initctl set-env -g WEBOS_COMPOSITOR_MAIN=' + STARFISH_QML + ' && initctl set-env -g ' + STARFISH_ENV + '=' + str)
    .then(function (r) { if (r.code !== 0) throw new Error('initctl set-env -g failed: ' + (r.stderr || r.stdout).trim()); });
}

/*
 * Restart the compositor with whatever init system this webOS uses:
 *   webOS 5+  : systemd   (surface-manager-daemon.service)
 *   webOS 3/4 : upstart   (/etc/init/surface-manager.conf)
 * Falls back to killing the process and letting its supervisor respawn it.
 */
var RESTART_SCRIPT = [
  'if command -v systemctl >/dev/null 2>&1 && { [ -f /lib/systemd/system/' + LSM_UNIT + ' ] || [ -f /etc/systemd/system/' + LSM_UNIT + ' ]; }; then',
  '  echo "init: systemd"; systemctl restart ' + LSM_UNIT,
  'elif [ -f /etc/init/surface-manager.conf ] && command -v initctl >/dev/null 2>&1; then',
  // webOS 4.x: the size comes from WEBOS_COMPOSITOR_MAIN set by prepareStarfish() (#4)
  '  echo "init: upstart"; initctl stop surface-manager >/dev/null 2>&1; initctl start surface-manager',
  'else',
  '  echo "init: unknown, killing compositor for respawn"; pkill -f "^/usr/bin/surface-manager" || exit 3',
  'fi'
].join('\n');

function restartCompositor() {
  var before = compositorPid();
  log('restarting compositor (pid ' + before + ')');
  return sh(RESTART_SCRIPT, 30000).then(function (r) {
    log('restart: ' + (r.stdout + r.stderr).trim().replace(/\s+/g, ' '));
    if (r.code !== 0) throw new Error('could not restart the display (' + (r.stderr || r.stdout).trim() + ')');
    var tries = 0;
    function wait() {
      var pid = compositorPid();
      // /tmp/lsm-ready exists on webOS 6; older versions may not create it, so a new pid
      // plus a short settle time is enough there.
      if (pid && pid !== before && (fs.existsSync('/tmp/lsm-ready') || tries >= 8)) {
        return sleep(3000).then(function () { return pid; });
      }
      // If the display process can't be identified on this webOS, don't fail:
      // give it a fixed 10 s to come back and carry on.
      if (!before && tries >= 20) {
        log('display process not identifiable on this TV; continuing after fixed wait');
        return sleep(3000).then(function () { return null; });
      }
      if (++tries > 60) throw new Error('the display did not come back within 30 s');
      return sleep(500).then(wait);
    }
    return wait();
  }).then(function (pid) {
    log('compositor up (pid ' + pid + ') with ' + runningGeometry());
    return pid;
  });
}

function launchApp(params) {
  return luna('luna://com.webos.applicationManager/launch', { id: APP_ID, params: params || {} })
    .catch(function (e) { log('relaunch app failed: ' + e.message); });
}

/*
 * Make the compositor use `str`. Writes configd; restarts only when the running
 * compositor differs (or force). Serialised: only one restart at a time.
 */
function applyGeometry(str, opts) {
  opts = opts || {};
  if (state.busy) return Promise.reject(new Error('a compositor restart is already in progress'));
  state.busy = true;
  return writeConfigd(str).then(function () {
    var running = runningGeometry();
    if (running === str && !opts.force) {
      log('compositor already at ' + str + ' (no restart)');
      return false;
    }
    return (isStarfish() ? prepareStarfish(str) : Promise.resolve())
      .then(function () { return restartCompositor(); }).then(function () { return true; });
  }).then(function (restarted) {
    state.busy = false;
    state.lastError = null;
    return restarted;
  }, function (e) {
    state.busy = false;
    state.lastError = e.message;
    log('apply failed: ' + e.message);
    throw e;
  });
}

/* ---------------- preview / confirm ---------------- */

function clearPending() {
  if (state.pending) {
    if (state.pending.timer) clearTimeout(state.pending.timer);
    if (state.pending.alertId) closeAlert(state.pending.alertId);
  }
  state.pending = null;
}

/* ---- on-screen confirmation that survives the compositor restart ---- */

function foregroundAppId() {
  return luna('luna://com.webos.applicationManager/getForegroundAppInfo', {})
    .then(function (p) { return p.appId || ''; }, function () { return ''; });
}

/* System pop-up drawn by webOS itself, so it shows even if our app is not in front. */
function showAlert(geometry) {
  var secs = Math.round(CONFIRM_TIMEOUT_MS / 1000);
  function attempt(sourceId) {
    return luna('luna://com.webos.notification/createAlert', {
      sourceId: sourceId,
      title: 'ScreenShrink',
      message: 'Keep this screen size?<br>' + geometry + '<br>Reverting automatically in ' + secs + ' s.',
      modal: false,
      buttons: [
        { label: 'Keep', onclick: 'luna://' + SERVICE_ID + '/confirm', params: {} },
        { label: 'Revert', onclick: 'luna://' + SERVICE_ID + '/cancel', params: {} }
      ]
    });
  }
  return attempt(APP_ID).catch(function () { return attempt(SERVICE_ID); }).then(function (p) {
    log('confirm alert shown (' + p.alertId + ')');
    if (state.pending) state.pending.alertId = p.alertId;
  }).catch(function (e) {
    log('createAlert failed: ' + e.message);
    // last resort: a toast so the user at least knows what is happening
    return luna('luna://com.webos.notification/createToast',
      { sourceId: APP_ID, message: 'ScreenShrink: open the app and press Keep within ' + secs + ' s' })
      .catch(function () {});
  });
}

function closeAlert(id) {
  luna('luna://com.webos.notification/closeAlert', { alertId: id }).catch(function () {});
}

/* Relaunch the app on the ruler + Keep/Revert prompt; retry until it is really in front
   (after a compositor restart LG may bring Home up over it). */
function bringConfirmApp() {
  var tries = 0;
  function attempt() {
    if (!state.pending) return Promise.resolve(false);
    return launchApp({ confirm: true, pattern: 'ruler' })
      .then(function () { return sleep(2500); })
      .then(foregroundAppId)
      .then(function (id) {
        if (id === APP_ID) { log('confirm screen in front (try ' + (tries + 1) + ')'); return true; }
        log('foreground is ' + (id || '?') + ', retrying confirm screen');
        if (++tries >= 6) return false;
        return sleep(1500).then(attempt);
      });
  }
  return attempt();
}

function startPreview(cfg) {
  var want = geometryFor(cfg);
  var previous = runningGeometry() || geometryFor(state.config);
  if (!sane(want)) return Promise.reject(new Error('unsafe geometry ' + want));
  clearPending();
  state.pending = { config: cfg, geometry: want, previous: previous, deadline: Date.now() + CONFIRM_TIMEOUT_MS };
  log('preview ' + want + ' (previous ' + previous + ')');
  return applyGeometry(want, { force: false }).then(function (restarted) {
    if (!state.pending) return;
    // Let LG finish bringing its own screens back before we show ours.
    return sleep(restarted ? 4000 : 0).then(function () {
      if (!state.pending) return;
      state.pending.deadline = Date.now() + CONFIRM_TIMEOUT_MS;
      state.pending.timer = setTimeout(function () { timeoutRevert(); }, CONFIRM_TIMEOUT_MS);
      showAlert(want);
      return bringConfirmApp().then(function (ok) {
        // If the app got in front after the alert, the app has its own Keep/Revert box.
        if (ok && state.pending && state.pending.alertId) { /* keep both; whichever is pressed wins */ }
      });
    });
  }, function (e) {
    clearPending();
    throw e;
  });
}

function timeoutRevert() {
  if (!state.pending) return;
  var prev = state.pending.previous;
  log('no confirmation, reverting to ' + prev);
  clearPending();
  applyGeometry(sane(prev) ? prev : FULL).then(function () {
    return launchApp({ reverted: true });
  }).catch(function () { /* logged */ });
}


/* ---------------- streaming-app video windows ----------------
 * Live TV / HDMI video is placed by the compositor (setDisplayWindow with the
 * shrunk rectangle). Native streaming apps (YouTube/Cobalt, Netflix, ...) set
 * their own full-panel video window (e.g. 3840x2160 at 0,0), which bypasses the
 * shrink. Watch videooutput and move any full-panel window into the shrunk area,
 * using the same call LG's compositor uses.
 */
var videoSub = null;
var videoFixed = {};          // context -> { t, rect }
var VIDEO_GUARD_MS = 1500;

function shrunkRect(unitW) {
  var running = runningGeometry();
  if (!running || running === FULL) return null;
  var g = geom.parse(running);
  if (!g) return null;
  var abs = geom.fromLg(BASE, g);
  var k = unitW / BASE.w;
  return { x: Math.round(abs.x * k), y: Math.round(abs.y * k), width: Math.round(abs.w * k), height: Math.round(abs.h * k) };
}

function fixVideoWindows(payload, opts) {
  opts = opts || {};
  var done = [];
  if (!state.config || !state.config.enabled || state.config.videoFix === false) return done;
  if (fs.existsSync(DISABLE_FLAG)) return done;
  (payload.video || []).forEach(function (v) {
    if (!v || !v.connected || !v.context) return;
    var d = v.displayOutput || {};
    if (!d.width || !d.height) return;
    // getStatus REPORTS in panel units (3840 wide on this 4K set), but setDisplayWindow
    // TAKES 1920x1080 screen units (verified: sent 1920x1080+960+540, status showed 3840x2160+1920+1080).
    var reportW = d.width > BASE.w ? BASE.w * 2 : BASE.w;
    var reportH = reportW * BASE.h / BASE.w;
    var exp = shrunkRect(reportW);            // where the window should be, in report units
    if (!exp) return;
    var isFull = d.x <= 0 && d.y <= 0 && d.width >= reportW - 4 && d.height >= reportH - 4;
    // Shrunk size but stuck at the wrong position (seen on HDMI, webOS 5 / CX). Thanks @Mesyme (#1).
    var isMisplaced = Math.abs(d.width - exp.width) <= 4 && Math.abs(d.height - exp.height) <= 4 &&
      (Math.abs(d.x - exp.x) > 2 || Math.abs(d.y - exp.y) > 2);
    if (!isFull && !isMisplaced && !opts.force) return;
    var rect = shrunkRect(opts.unitW || BASE.w);
    if (!rect) return;
    var last = videoFixed[v.context] || { t: 0, n: 0, since: Date.now() };
    if (Date.now() - last.t < VIDEO_GUARD_MS) return;   // loop guard
    // If the TV keeps undoing it, stop after 6 tries a minute rather than fight forever.
    if (Date.now() - last.since > 60000) { last.n = 0; last.since = Date.now(); }
    if (last.n >= 6 && !opts.force) {
      if (last.n === 6) { log('video window ' + (v.appId || '?') + ' keeps resetting; giving up for a minute'); last.n++; }
      return;
    }
    videoFixed[v.context] = { t: Date.now(), n: last.n + 1, since: last.since, rect: rect };
    var params = { context: v.context, displayOutput: rect, fullScreen: false };
    log('video window ' + (v.appId || '?') + (isMisplaced ? ' (misplaced) ' : ' ') + d.width + 'x' + d.height + '+' + d.x + '+' + d.y +
      ' -> ' + rect.width + 'x' + rect.height + '+' + rect.x + '+' + rect.y);
    luna('luna://com.webos.service.videooutput/display/setDisplayWindow', params)
      .catch(function (e) { log('setDisplayWindow failed: ' + e.message + ' ' + JSON.stringify(e.payload || {}) + ' params ' + JSON.stringify(params)); });
    done.push({ appId: v.appId, context: v.context, from: d, to: rect });
  });
  return done;
}

function startVideoWatch() {
  if (videoSub) return;
  try {
    videoSub = service.subscribe('luna://com.webos.service.videooutput/getStatus', { subscribe: true });
    videoSub.on('response', function (msg) {
      try { fixVideoWindows(msg && msg.payload ? msg.payload : {}); } catch (e) { log('video watch: ' + e.message); }
    });
    videoSub.on('cancel', function () { log('video watch cancelled; restarting in 5 s'); videoSub = null; setTimeout(startVideoWatch, 5000); });
    log('video watch started');
  } catch (e) {
    log('video watch failed: ' + e.message);
    videoSub = null;
  }
}

function stopVideoWatch() {
  if (videoSub) { try { videoSub.cancel(); } catch (e) { /* ignore */ } }
  videoSub = null;
}

/* ---------------- background ---------------- */

function periodicCheck() {
  if (state.busy || state.pending || fs.existsSync(DISABLE_FLAG)) return;
  var want = geometryFor(state.config);
  readConfigd().then(function (cur) {
    state.lastCheck = new Date().toISOString();
    // Keep the stored key right so any compositor respawn (crash, firmware) comes back shrunk.
    if (cur !== want) {
      log('configd drifted to ' + cur + ', restoring ' + want);
      return writeConfigd(want);
    }
  }).catch(function (e) { state.lastError = e.message; });
}

function startBackground() {
  if (state.keepAlive) return;
  state.keepAlive = true;
  try {
    service.activityManager.create('keepAlive', function () { log('keepAlive activity created'); });
  } catch (e) {
    log('keepAlive failed: ' + e.message);
  }
  state.timer = setInterval(periodicCheck, CHECK_INTERVAL_MS);
  startVideoWatch();
}

function stopBackground() {
  stopVideoWatch();
  if (state.timer) { clearInterval(state.timer); state.timer = null; }
  clearPending();
  try { service.activityManager.complete('keepAlive', function () {}); } catch (e) { /* ignore */ }
  state.keepAlive = false;
}

/* ---------------- autostart ---------------- */

function autostartScript() {
  return [
    '#!/bin/sh',
    '# ScreenShrink autostart, installed by ' + APP_ID,
    '# Disable without uninstalling: touch ' + DISABLE_FLAG,
    '(',
    '  [ -f "' + DISABLE_FLAG + '" ] && exit 0',
    '  sleep 8',
    '  i=0',
    '  while [ $i -lt 60 ]; do',
    '    out=$(luna-send -n 1 -w 40000 luna://' + SERVICE_ID + '/boot \'{}\' 2>&1)',
    '    echo "$out" | grep -q \'"returnValue": *true\' && exit 0',
    '    i=$((i+1))',
    '    sleep 5',
    '  done',
    ') >/dev/null 2>&1 &',
    ''
  ].join('\n');
}

function setAutostart(enabled) {
  try {
    if (enabled) {
      mkdirp(INITD_DIR);
      fs.writeFileSync(INITD_FILE, autostartScript());
      fs.chmodSync(INITD_FILE, parseInt('755', 8));
    } else if (fs.existsSync(INITD_FILE)) {
      fs.unlinkSync(INITD_FILE);
    }
    return true;
  } catch (e) {
    state.lastError = 'autostart: ' + e.message;
    log('autostart change failed: ' + e.message);
    return false;
  }
}

/* ---------------- status ---------------- */

function statusPayload(extra) {
  var want = state.config ? geometryFor(state.config) : null;
  var info = null;
  if (want) info = geom.describe(BASE, geom.fromLg(BASE, geom.parse(want)), state.config.panelInches);
  return assign({
    returnValue: true,
    elevated: isElevated(),
    version: pkgInfo.version,
    config: state.config,
    desired: want,
    running: runningGeometry(),
    busy: state.busy,
    pending: state.pending ? {
      geometry: state.pending.geometry,
      config: state.pending.config,
      secondsLeft: Math.max(0, Math.round((state.pending.deadline - Date.now()) / 1000))
    } : null,
    lastError: state.lastError,
    lastCheck: state.lastCheck,
    background: state.keepAlive,
    autostartInstalled: fs.existsSync(INITD_FILE),
    legacyInstalled: legacyInstalled(),
    disabledByFlag: fs.existsSync(DISABLE_FLAG),
    info: info
  }, extra || {});
}

function reply(message, promise) {
  promise.then(function (extra) {
    message.respond(statusPayload(extra && typeof extra === 'object' ? extra : {}));
  }).catch(function (e) {
    message.respond(statusPayload({ returnValue: false, errorText: e.message }));
  });
}

function requireRoot() {
  if (!isElevated()) {
    return Promise.reject(new Error('service is not running as root; open the ScreenShrink app to elevate it'));
  }
  return Promise.resolve();
}

/* ---------------- methods ---------------- */

var ALLOWED_KEYS = ['enabled', 'mode', 'preset', 'amount', 'top', 'bottom', 'left', 'right',
  'keepAspect', 'panelInches', 'targetInches', 'autostart', 'videoFix'];

function pickConfig(params) {
  var out = {};
  ALLOWED_KEYS.forEach(function (k) {
    if (params[k] !== undefined) out[k] = params[k];
  });
  return out;
}

service.register('status', function (message) {
  message.respond(statusPayload());
});

service.register('getConfig', function (message) {
  message.respond(statusPayload());
});

/*
 * Try a size: apply it (compositor restart), relaunch the app with a
 * Keep/Revert prompt, auto-revert after 30 s unless confirm is called.
 * Responds immediately; the restart happens right after.
 */
service.register('preview', function (message) {
  requireRoot().then(function () {
    if (state.busy) throw new Error('busy, try again in a few seconds');
    var early = settleWait();
    if (early > 0) {
      throw new Error('please wait ' + early + ' more seconds: on this TV the Magic Remote can stop working if the picture is resized in the first 3 minutes after turning it on');
    }
    var cfg = assign({}, state.config, pickConfig(message.payload || {}), { enabled: true });
    var want = geometryFor(cfg);
    if (!sane(want)) throw new Error('unsafe geometry ' + want);
    startBackground();
    message.respond(statusPayload({ previewing: want, restarting: runningGeometry() !== want }));
    // Give the reply time to reach the app before the restart closes it.
    setTimeout(function () { startPreview(cfg).catch(function () { /* logged */ }); }, 800);
  }).catch(function (e) {
    message.respond(statusPayload({ returnValue: false, errorText: e.message }));
  });
});

// Keep the previewed size: save it as the configuration.
service.register('confirm', function (message) {
  reply(message, requireRoot().then(function () {
    if (!state.pending) throw new Error('nothing to confirm (it may have already reverted)');
    var p = state.pending;
    clearPending();
    assign(state.config, p.config, { enabled: true });
    saveConfig();
    setAutostart(!!state.config.autostart);
    log('confirmed ' + p.geometry);
    return writeConfigd(p.geometry);
  }));
});

// Discard the preview immediately.
service.register('cancel', function (message) {
  requireRoot().then(function () {
    if (!state.pending) { message.respond(statusPayload()); return; }
    var prev = state.pending.previous;
    clearPending();
    message.respond(statusPayload({ restarting: true }));
    setTimeout(function () {
      applyGeometry(sane(prev) ? prev : FULL).then(function () { return launchApp({ reverted: true }); })
        .catch(function () { /* logged */ });
    }, 800);
  }).catch(function (e) {
    message.respond(statusPayload({ returnValue: false, errorText: e.message }));
  });
});

// Save settings without trying them (used for toggles like autostart; and to turn off).
service.register('setConfig', function (message) {
  requireRoot().then(function () {
    assign(state.config, pickConfig(message.payload || {}));
    saveConfig();
    setAutostart(!!state.config.autostart);
    var want = geometryFor(state.config);
    var restart = message.payload && message.payload.apply && runningGeometry() !== want;
    message.respond(statusPayload({ restarting: !!restart }));
    if (restart) {
      setTimeout(function () {
        applyGeometry(want).then(function () { return launchApp({}); }).catch(function () { /* logged */ });
      }, 800);
    } else {
      writeConfigd(want).catch(function (e) { state.lastError = e.message; });
    }
  }).catch(function (e) {
    message.respond(statusPayload({ returnValue: false, errorText: e.message }));
  });
});

// Full screen now, and turn the shrink off.
service.register('revert', function (message) {
  requireRoot().then(function () {
    clearPending();
    state.config.enabled = false;
    saveConfig();
    var restart = runningGeometry() !== FULL;
    message.respond(statusPayload({ restarting: restart }));
    setTimeout(function () {
      applyGeometry(FULL).then(function (did) { if (did) return launchApp({ reverted: true }); })
        .catch(function () { /* logged */ });
    }, 800);
  }).catch(function (e) {
    message.respond(statusPayload({ returnValue: false, errorText: e.message }));
  });
});

// Called by the init.d script at boot.
service.register('boot', function (message) {
  reply(message, requireRoot().then(function () {
    startBackground();
    if (fs.existsSync(DISABLE_FLAG)) return { skipped: 'disabled by flag' };
    var want = geometryFor(state.config);
    if (runningGeometry() === want) {
      log('boot: compositor already at ' + want);
      return writeConfigd(want).then(function () { return { restarted: false }; });
    }
    var wait = settleWait();
    if (wait > 0) {
      if (state.bootTimer) return { scheduled: true, inSeconds: wait };
      log('boot: webOS 4, applying ' + want + ' in ' + wait + ' s (after the remote has connected)');
      state.bootTimer = setTimeout(function () {
        state.bootTimer = null;
        if (fs.existsSync(DISABLE_FLAG) || !state.config.enabled) return;
        var w = geometryFor(state.config);
        if (runningGeometry() === w) return;
        log('boot: applying ' + w);
        applyGeometry(w).catch(function () { /* logged */ });
      }, wait * 1000);
      return { scheduled: true, inSeconds: wait };
    }
    log('boot: applying ' + want);
    return applyGeometry(want).then(function (did) {
      if (did) luna('luna://com.webos.applicationManager/launch', { id: 'com.webos.app.home' }).catch(function () {});
      return { restarted: did };
    });
  }));
});

service.register('setAutostart', function (message) {
  reply(message, requireRoot().then(function () {
    var en = !!(message.payload && message.payload.enabled);
    state.config.autostart = en;
    saveConfig();
    if (!setAutostart(en)) throw new Error(state.lastError);
  }));
});

// Manual / test: re-check video windows now. {force:true} moves even non-full windows; {unitW:1920|3840} overrides units.
service.register('fixVideo', function (message) {
  reply(message, requireRoot().then(function () {
    var p = message.payload || {};
    videoFixed = {};
    return luna('luna://com.webos.service.videooutput/getStatus', {}).then(function (st) {
      return { fixed: fixVideoWindows(st, { force: !!p.force, unitW: p.unitW }), video: st.video };
    });
  }));
});

// Remove the pre-2.8 app (org.homebrew.screenshrink): stop its service, then uninstall it.
service.register('removeLegacy', function (message) {
  reply(message, requireRoot().then(function () {
    if (!legacyInstalled()) return { removed: false };
    // stop the old service: match its exact program name, never anything else
    try {
      fs.readdirSync('/proc').forEach(function (id) {
        if (!/^\d+$/.test(id) || String(process.pid) === id) return;
        var argv0;
        try { argv0 = fs.readFileSync('/proc/' + id + '/cmdline', 'utf8').split('\0')[0]; } catch (e) { return; }
        if (argv0 === LEGACY_ID + '.service') {
          try { process.kill(parseInt(id, 10)); log('stopped old service pid ' + id); } catch (e) { /* ignore */ }
        }
      });
    } catch (e) { /* ignore */ }
    return Promise.resolve()
      .then(function () { return luna('luna://com.webos.appInstallService/dev/remove', { id: LEGACY_ID, subscribe: false }); })
      .then(function () {
        log('removed old app ' + LEGACY_ID);
        // our boot hook has the same file name, so make sure it's ours
        if (state.config.autostart) setAutostart(true);
        return { removed: true };
      });
  }));
});

service.register('diagnostics', function (message) {
  var out = {};
  readConfigd().then(function (v) { out.configd = v; }, function (e) { out.configdError = e.message; })
    .then(function () {
      out.running = runningGeometry();
      out.compositorPid = compositorPid();
      return sh('sh ' + path.join(__dirname, 'collect-info.sh') + ' 2>&1 | head -n 400', 60000);
    })
    .then(function (r) {
      out.system = r.stdout;
      message.respond(statusPayload({ diagnostics: out }));
    });
});

/* ---------------- startup ---------------- */

state.config = loadConfig();
log('service started v' + pkgInfo.version + ' uid=' + (process.getuid ? process.getuid() : '?') +
  ' running=' + runningGeometry());
// Take over the boot hook from older versions (same file name, old service ID).
if (isElevated() && state.config.autostart) {
  try {
    if (!fs.existsSync(INITD_FILE) || fs.readFileSync(INITD_FILE, 'utf8').indexOf(SERVICE_ID) < 0) {
      setAutostart(true);
      log('boot hook updated for ' + SERVICE_ID);
    }
  } catch (e) { /* ignore */ }
}
if (isElevated() && state.config.enabled && !fs.existsSync(DISABLE_FLAG)) {
  startBackground();
}

process.on('uncaughtException', function (e) {
  log('uncaught: ' + (e && e.stack ? e.stack : e));
});

module.exports = { _state: state, _stop: stopBackground, _geometryFor: geometryFor, _sane: sane };

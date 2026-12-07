/* ScreenShrink settings app (webOS 6 / Chromium 79: ES2017, no ?. or ??) */
(function () {
  'use strict';

  var G = window.ScreenShrinkGeometry;
  var SERVICE = 'luna://com.joonkeat.screenshrink.service';
  var SERVICE_ID = 'com.joonkeat.screenshrink.service';
  var HBC = 'luna://org.webosbrew.hbchannel.service';
  var CONFIRM_SECONDS = 15;

  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 461, ESC: 27, BACKSPACE: 8, RED: 403, YELLOW: 405 };

  var PATTERNS = [
    { name: 'Yellow', c: '#ffff00' },
    { name: 'White', c: '#ffffff' },
    { name: 'Edge ruler', c: '#ffff00', ruler: true },
    { name: 'Red', c: '#ff0000' },
    { name: 'Green', c: '#00ff00' },
    { name: 'Blue', c: '#0000ff' },
    { name: 'Cyan', c: '#00ffff' },
    { name: 'Magenta', c: '#ff00ff' },
    { name: 'Grey 50%', c: '#808080' }
  ];

  var PRESET_ORDER = ['bottom', 'top', 'topbottom', 'all', 'leftright', 'left', 'right', 'custom'];
  var PRESET_LABEL = {
    bottom: 'Bottom', top: 'Top', topbottom: 'Top + bottom', all: 'All sides',
    leftright: 'Left + right', left: 'Left', right: 'Right', custom: 'Custom'
  };
  var MODE_LABEL = { margins: 'Border margins', size: 'Target diagonal' };

  var draft = null;          // working copy of config
  var status = null;         // last status from service
  var base = { w: 1920, h: 1080, x: 0, y: 0, r: 0, s: '1', hasR: true, hasS: true };
  var focusIndex = 0;
  var modalOpen = false;
  var diagOpen = false;
  var modalTimer = null;
  var modalFocus = 0;
  var bridges = [];
  var patternOpen = false;
  var patternIndex = 0;
  var labelTimer = null;

  /* ---------------- luna bridge ---------------- */

  function call(uri, params) {
    return new Promise(function (resolve, reject) {
      if (typeof window.PalmServiceBridge !== 'function') {
        reject(new Error('PalmServiceBridge unavailable (not running on a TV)'));
        return;
      }
      var bridge = new window.PalmServiceBridge();
      bridges.push(bridge);
      var done = false;
      bridge.onservicecallback = function (msg) {
        if (done) return;
        done = true;
        var i = bridges.indexOf(bridge);
        if (i >= 0) bridges.splice(i, 1);
        var res;
        try { res = JSON.parse(msg); } catch (e) { res = { returnValue: false, errorText: 'bad response: ' + msg }; }
        if (res.returnValue === false) {
          var err = new Error(res.errorText || res.errorMessage || 'call failed');
          err.payload = res;
          reject(err);
        } else {
          resolve(res);
        }
      };
      bridge.call(uri, JSON.stringify(params || {}));
    });
  }

  function svc(method, params) { return call(SERVICE + '/' + method, params); }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* ---------------- elevation ---------------- */

  function elevate() {
    setBadge('Elevating to root…', 'warn');
    var cmd =
      '/media/developer/apps/usr/palm/services/org.webosbrew.hbchannel.service/elevate-service ' + SERVICE_ID +
      ' ; for d in /proc/[0-9]*; do p=${d#/proc/}; [ "$p" = "$$" ] && continue; ' +
      'grep -q "screenshrink[.]service" $d/cmdline 2>/dev/null && kill $p; done; true';
    return call(HBC + '/exec', { command: cmd })
      .catch(function (e) {
        throw new Error('Homebrew Channel exec failed (is HBC installed and rooted?): ' + e.message);
      })
      .then(function () { return pollElevated(12); });
  }

  function pollElevated(tries) {
    return sleep(1000).then(function () {
      return svc('status').then(function (s) {
        if (s.elevated) return s;
        if (tries <= 1) throw new Error('service still not root after elevation');
        return pollElevated(tries - 1);
      }, function (e) {
        if (tries <= 1) throw e;
        return pollElevated(tries - 1);
      });
    });
  }

  /* ---------------- state + rendering ---------------- */

  function rows() {
    return Array.prototype.filter.call(document.querySelectorAll('#controls .row'), function (el) {
      return !el.classList.contains('dim');
    });
  }

  function marginMax(key) {
    return (key === 'left' || key === 'right') ? Math.floor(base.w / 4) : Math.floor(base.h / 4);
  }

  function mm(px) {
    var d = G.describe(base, base, draft.panelInches);
    return (px * d.mmPerPx).toFixed(1);
  }

  function fmtValue(key) {
    var v = draft[key];
    switch (key) {
      case 'enabled': case 'keepAspect': case 'autostart': return v ? 'On' : 'Off';
      case 'videoFix': return v === false ? 'Off' : 'On (YouTube, Netflix…)';
      case 'mode': return MODE_LABEL[v] || v;
      case 'preset': return PRESET_LABEL[v] || v;
      case 'amount': case 'top': case 'bottom': case 'left': case 'right':
        return v + ' px · ' + mm(v) + ' mm';
      case 'targetInches': return Number(v).toFixed(1) + '"  (' + Math.round(100 * v / draft.panelInches) + '%)';
      case 'panelInches': return v + '"';
      default: return String(v);
    }
  }

  function updateVisibility() {
    document.querySelectorAll('#controls .row[data-key]').forEach(function (el) {
      var m = el.getAttribute('data-mode');
      var hide = false;
      if (m && m !== draft.mode) hide = true;
      if (el.hasAttribute('data-custom-only') && draft.preset !== 'custom') hide = true;
      if (el.hasAttribute('data-preset-only') && draft.preset === 'custom') hide = true;
      el.classList.toggle('dim', hide);
    });
  }

  function render() {
    if (!draft) return;
    updateVisibility();
    document.querySelectorAll('#controls .row[data-key]').forEach(function (el) {
      el.querySelector('.value').textContent = fmtValue(el.getAttribute('data-key'));
    });
    var list = rows();
    if (focusIndex >= list.length) focusIndex = list.length - 1;
    document.querySelectorAll('#controls .row').forEach(function (el) { el.classList.remove('focus'); });
    if (!modalOpen && !diagOpen && !patternOpen && list[focusIndex]) list[focusIndex].classList.add('focus');
    renderPreview();
  }

  function renderPreview() {
    var cfg = Object.assign({}, draft, { enabled: true, keepAspect: true });
    var t = draft.enabled ? G.compute(base, cfg) : base;
    var panel = document.getElementById('panel');
    var pic = document.getElementById('picture');
    var pw = panel.clientWidth, ph = panel.clientHeight;
    pic.style.left = ((t.x - base.x) / base.w * pw) + 'px';
    pic.style.top = ((t.y - base.y) / base.h * ph) + 'px';
    pic.style.width = (t.w / base.w * pw) + 'px';
    pic.style.height = (t.h / base.h * ph) + 'px';

    var d = G.describe(base, t, draft.panelInches);
    var rowsHtml = [
      ['Picture', t.w + ' × ' + t.h + '  at  (' + (t.x - base.x) + ', ' + (t.y - base.y) + ')'],
      ['Scale', (d.scaleW * 100).toFixed(1) + '% × ' + (d.scaleH * 100).toFixed(1) + '%'],
      ['Equivalent size', d.diagonalInches.toFixed(1) + '"'],
      ['Borders (mm)', 'T ' + d.bordersMm.top.toFixed(1) + '  B ' + d.bordersMm.bottom.toFixed(1) +
        '  L ' + d.bordersMm.left.toFixed(1) + '  R ' + d.bordersMm.right.toFixed(1)],
      ['Geometry (LG)', G.format(G.toLg(base, t))],
      ['Compositor now', status && status.running ? status.running : '—']
    ];
    if (status && status.lastError) rowsHtml.push(['Last error', status.lastError]);
    document.getElementById('readout').innerHTML = rowsHtml.map(function (r) {
      return '<dt>' + r[0] + '</dt><dd>' + escapeHtml(r[1]) + '</dd>';
    }).join('');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function setBadge(text, cls) {
    var b = document.getElementById('badge');
    b.textContent = text;
    b.className = 'badge' + (cls ? ' ' + cls : '');
  }

  function toast(text, ms) {
    var t = document.getElementById('toast');
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.add('hidden'); }, ms || 3500);
  }

  function refreshBadge() {
    if (!status) return;
    if (!status.elevated) return setBadge('Not root', 'bad');
    if (status.lastError) return setBadge('Error — see Diagnostics', 'bad');
    if (status.busy) return setBadge('Restarting display…', 'warn');
    if (status.config && status.config.enabled) return setBadge('Active · ' + (status.running || ''), 'ok');
    setBadge('Root OK · inactive', '');
  }

  function adoptStatus(s) {
    status = s;
    var lb = document.querySelector('[data-action=legacy]');
    if (lb) lb.classList.toggle('dim', !s.legacyInstalled);
    refreshBadge();
  }

  /* ---------------- editing ---------------- */

  function cycle(list, value, dir) {
    var i = list.indexOf(value);
    if (i < 0) i = 0;
    return list[(i + dir + list.length) % list.length];
  }

  function adjust(key, dir) {
    var step;
    switch (key) {
      case 'enabled': case 'keepAspect': case 'autostart':
        draft[key] = !draft[key];
        break;
      case 'videoFix':
        draft.videoFix = draft.videoFix === false;
        // takes effect immediately, no compositor restart needed
        svc('setConfig', { videoFix: draft.videoFix }).then(function (s) {
          adoptStatus(s); toast('Streaming video shrink ' + (draft.videoFix ? 'on' : 'off'));
        }, function (e) { toast('Failed: ' + e.message, 6000); });
        break;
      case 'mode':
        draft.mode = cycle(['margins', 'size'], draft.mode, dir);
        break;
      case 'preset':
        var next = cycle(PRESET_ORDER, draft.preset, dir);
        if (next === 'custom') {
          var m = G.marginsFromConfig(draft);
          draft.top = m.top; draft.bottom = m.bottom; draft.left = m.left; draft.right = m.right;
        }
        draft.preset = next;
        break;
      case 'amount': case 'top': case 'bottom': case 'left': case 'right':
        step = 2;
        draft[key] = Math.max(0, Math.min(marginMax(key), (Number(draft[key]) || 0) + dir * step));
        break;
      case 'targetInches':
        draft.targetInches = Math.max(draft.panelInches * 0.6,
          Math.min(draft.panelInches, Math.round((Number(draft.targetInches) + dir * 0.5) * 2) / 2));
        break;
      case 'panelInches':
        draft.panelInches = Math.max(24, Math.min(120, Number(draft.panelInches) + dir));
        if (draft.targetInches > draft.panelInches) draft.targetInches = draft.panelInches;
        break;
    }
    render();
  }


  /* ---------------- test pattern ---------------- */

  function drawPattern() {
    var pat = PATTERNS[patternIndex];
    var cv = document.getElementById('ruler');
    var W = window.innerWidth || 1920, H = window.innerHeight || 1080;
    cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d');
    ctx.fillStyle = pat.c;
    ctx.fillRect(0, 0, W, H);
    if (!pat.ruler) return;
    // Lines every 10 px inward from each edge (thick every 50). Units = app px = Border size px.
    ctx.fillStyle = '#000';
    ctx.font = 'bold 15px sans-serif';
    for (var d = 10; d <= 120; d += 10) {
      var t = d % 50 === 0 ? 4 : 2;
      ctx.fillRect(0, d - t / 2, W, t);            // top
      ctx.fillRect(0, H - d - t / 2, W, t);        // bottom
      ctx.fillRect(d - t / 2, 0, t, H);            // left
      ctx.fillRect(W - d - t / 2, 0, t, H);        // right
    }
    for (d = 10; d <= 120; d += 10) {
      var lx = W * 0.5 + (d / 10) * 46 - 300;
      ctx.fillText(String(d), lx, d - 3);                       // top labels, staggered
      ctx.fillText(String(d), lx, H - d + 15);                  // bottom labels
      var ly = H * 0.5 + (d / 10) * 34 - 220;
      ctx.fillText(String(d), d + 4, ly);                       // left labels
      ctx.fillText(String(d), W - d - 4 - ctx.measureText(String(d)).width, ly); // right labels
    }
  }

  function showPatternLabel() {
    var lab = document.getElementById('pattern-label');
    var pat = PATTERNS[patternIndex];
    lab.innerHTML = '<b>' + pat.name + '</b>' +
      (pat.ruler ? '<br>Lines every 10 px from each edge (same units as Border size)' : '') +
      '<br>◀▶ change colour · OK / BACK close';
    lab.classList.remove('faded', 'hidden');
    clearTimeout(labelTimer);
    labelTimer = setTimeout(function () { lab.classList.add('faded'); }, pat.ruler ? 5000 : 2500);
  }

  function showPattern(withLabel) {
    patternOpen = true;
    document.getElementById('pattern').classList.remove('hidden');
    drawPattern();
    var lab = document.getElementById('pattern-label');
    if (withLabel) showPatternLabel(); else lab.classList.add('hidden');
    render();
  }

  function hidePattern() {
    patternOpen = false;
    document.getElementById('pattern').classList.add('hidden');
    render();
  }

  function cyclePattern(dir, withLabel) {
    patternIndex = (patternIndex + dir + PATTERNS.length) % PATTERNS.length;
    drawPattern();
    if (withLabel) showPatternLabel();
  }

  /* ---------------- actions ---------------- */

  function configPayload() {
    var keys = ['enabled', 'mode', 'preset', 'amount', 'top', 'bottom', 'left', 'right',
      'keepAspect', 'panelInches', 'targetInches', 'autostart', 'videoFix'];
    var out = {};
    keys.forEach(function (k) { out[k] = draft[k]; });
    out.keepAspect = true;
    return out;
  }

  function doApply() {
    if (!status || !status.elevated) { toast('Service is not root yet'); return; }
    if (!draft.enabled) { doRevert(); return; }
    svc('preview', configPayload()).then(function (s) {
      adoptStatus(s);
      render();
      if (s.restarting) {
        toast('Applying ' + s.previewing + ' — the screen will go black for a few seconds…', 8000);
      }
    }, function (e) {
      toast('Apply failed: ' + e.message, 7000);
      refreshStatus();
    });
  }

  /* Shown after the compositor restart, when the service relaunches us with {confirm:true}. */
  function openConfirm(seconds) {
    modalOpen = true;
    modalFocus = 0;
    showPattern(false);
    var left = seconds || CONFIRM_SECONDS;
    var body = document.getElementById('modal-body');
    document.getElementById('modal').classList.remove('hidden');
    clearTimeout(modalTimer);
    function tick() {
      body.textContent = 'Reverting automatically in ' + left + ' s if you don’t press Keep.';
      left--;
      // The service owns the timeout; every 2 s check whether it was decided elsewhere
      // (system pop-up pressed, or auto-revert).
      if (left % 2 === 0 || left < 0) {
        svc('status').then(function (s) {
          if (!modalOpen) return;
          if (!s.pending) { dismissConfirm(s); return; }
          left = Math.max(0, s.pending.secondsLeft);
        }, function () {});
      }
      modalTimer = setTimeout(tick, 1000);
    }
    tick();
    renderModalFocus();
    render();
  }

  function renderModalFocus() {
    var btns = document.querySelectorAll('#modal .btn');
    btns.forEach(function (b, i) { b.classList.toggle('focus', i === modalFocus); });
  }

  /* Close the prompt without deciding anything (decision was made elsewhere). */
  function dismissConfirm(s) {
    clearTimeout(modalTimer);
    modalOpen = false;
    document.getElementById('modal').classList.add('hidden');
    hidePattern();
    adoptStatus(s);
    draft = Object.assign({}, draft, s.config);
    render();
    toast(s.config && s.config.enabled && s.running === s.desired ? 'Saved.' : 'Reverted to the previous size', 5000);
  }

  function closeConfirm(keep) {
    clearTimeout(modalTimer);
    modalOpen = false;
    document.getElementById('modal').classList.add('hidden');
    hidePattern();
    if (keep) {
      svc('confirm').then(function (s) {
        adoptStatus(s);
        draft = Object.assign({}, draft, s.config);
        render();
        toast('Saved' + (s.config.autostart ? ' — applied automatically at every boot.' : '.'), 5000);
      }, function (e) { toast('Save failed: ' + e.message, 7000); refreshStatus(); });
    } else {
      svc('cancel').then(function (s) {
        adoptStatus(s); render();
        if (s.restarting) toast('Reverting — the screen will go black for a few seconds…', 8000);
      }, function (e) { toast('Revert failed: ' + e.message, 7000); });
    }
    render();
  }

  function doRevert() {
    svc('revert').then(function (s) {
      adoptStatus(s);
      draft = Object.assign({}, draft, s.config);
      render();
      toast(s.restarting ? 'Restoring full screen — the screen will go black for a few seconds…'
                         : 'Full screen (shrink turned off)', 7000);
    }, function (e) { toast('Failed: ' + e.message, 6000); });
  }

  function doDiag() {
    var pre = document.getElementById('diag');
    pre.textContent = 'Collecting…';
    pre.classList.remove('hidden');
    diagOpen = true;
    render();
    svc('diagnostics').then(function (s) {
      adoptStatus(s);
      var d = s.diagnostics || {};
      pre.textContent =
        'ScreenShrink v' + s.version + '   elevated=' + s.elevated + '   background=' + s.background +
        '   autostartInstalled=' + s.autostartInstalled + '   disabledByFlag=' + s.disabledByFlag + '\n\n' +
        'Saved (desired):   ' + s.desired + '\n' +
        'Stored in config:  ' + d.configd + (d.configdError ? '  (' + d.configdError + ')' : '') + '\n' +
        'Compositor uses:   ' + d.running + '   (pid ' + d.compositorPid + ')\n' +
        'Last check: ' + s.lastCheck + '\nLast error: ' + s.lastError + '\n\n' +
        '--- TV report ---\n' + (d.system || '') +
        '\n\nThis report is saved on the TV as /tmp/screenshrink-info.txt (personal details removed).' +
        '\nAttach it to your GitHub issue: scp root@<tv-ip>:/tmp/screenshrink-info.txt .' +
        '\n\n(▲▼ scroll · BACK to close)';
    }, function (e) {
      pre.textContent = 'Diagnostics failed: ' + e.message + '\n\n(BACK to close)';
    });
  }

  function closeDiag() {
    diagOpen = false;
    document.getElementById('diag').classList.add('hidden');
    render();
  }

  function hideApp() {
    try { window.close(); } catch (e) { /* ignore */ }
  }

  function activate(el) {
    var action = el.getAttribute('data-action');
    var key = el.getAttribute('data-key');
    if (key) { adjust(key, 1); return; }
    if (action === 'apply') doApply();
    else if (action === 'revert') doRevert();
    else if (action === 'diag') doDiag();
    else if (action === 'pattern') showPattern(true);
    else if (action === 'legacy') {
      svc('removeLegacy').then(function (s) { adoptStatus(s); render(); toast('Old version removed'); },
        function (e) { toast('Could not remove the old version: ' + e.message, 7000); });
    }
    else if (action === 'exit') hideApp();
  }

  /* ---------------- input ---------------- */

  document.addEventListener('keydown', function (ev) {
    var k = ev.keyCode;
    var handled = true;
    if (diagOpen) {
      if (k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE || k === KEY.ENTER) closeDiag();
      else if (k === KEY.DOWN) document.getElementById('diag').scrollTop += 120;
      else if (k === KEY.UP) document.getElementById('diag').scrollTop -= 120;
    } else if (modalOpen) {
      if (k === KEY.LEFT || k === KEY.RIGHT) { modalFocus = 1 - modalFocus; renderModalFocus(); }
      else if (k === KEY.UP || k === KEY.DOWN || k === KEY.YELLOW) cyclePattern(k === KEY.UP ? -1 : 1, false);
      else if (k === KEY.ENTER) closeConfirm(modalFocus === 0);
      else if (k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE) closeConfirm(false);
    } else if (patternOpen) {
      if (k === KEY.LEFT || k === KEY.UP) cyclePattern(-1, true);
      else if (k === KEY.RIGHT || k === KEY.DOWN) cyclePattern(1, true);
      else if (k === KEY.ENTER || k === KEY.BACK || k === KEY.ESC || k === KEY.BACKSPACE || k === KEY.YELLOW) hidePattern();
    } else {
      var list = rows();
      var cur = list[focusIndex];
      var isBtn = function (el) { return el && el.classList.contains('btn'); };
      if (k === KEY.UP) {
        focusIndex = Math.max(0, focusIndex - (isBtn(cur) && isBtn(list[focusIndex - 2]) ? 2 : 1));
        if (isBtn(cur) && !isBtn(list[focusIndex])) {
          // leaving the button grid upward: land on the last setting row
          focusIndex = list.filter(function (el) { return !isBtn(el); }).length - 1;
        }
        render();
      }
      else if (k === KEY.DOWN) {
        var step = isBtn(cur) ? 2 : 1;
        if (focusIndex + step < list.length) focusIndex += step;
        else if (isBtn(cur) && focusIndex + 1 < list.length) focusIndex += 1; // onto the wide Hide button
        render();
      }
      else if ((k === KEY.LEFT || k === KEY.RIGHT) && cur) {
        var dir = k === KEY.LEFT ? -1 : 1;
        if (cur.hasAttribute('data-key')) adjust(cur.getAttribute('data-key'), dir);
        else {
          // move across the 2-column button grid
          focusIndex = Math.max(0, Math.min(list.length - 1, focusIndex + dir));
          render();
        }
      } else if (k === KEY.ENTER && cur) activate(cur);
      else if (k === KEY.RED) doRevert();
      else if (k === KEY.YELLOW) showPattern(true);
      else if (k === KEY.BACK || k === KEY.ESC) hideApp();
      else handled = false;
    }
    if (handled) ev.preventDefault();
  });

  // Pointer (magic remote) support
  document.addEventListener('click', function (ev) {
    var mb = ev.target.closest('[data-modal]');
    if (mb && modalOpen) { closeConfirm(mb.getAttribute('data-modal') === 'ok'); return; }
    if (patternOpen && !modalOpen) { hidePattern(); return; }
    var el = ev.target.closest('#controls .row');
    if (!el || modalOpen || diagOpen) return;
    focusIndex = rows().indexOf(el);
    activate(el);
  });

  /* ---------------- boot ---------------- */

  function refreshStatus() {
    return svc('status').then(function (s) { adoptStatus(s); render(); return s; });
  }

  function init() {
    draft = {
      enabled: false, mode: 'margins', preset: 'topbottom', amount: 30, top: 30, bottom: 30, left: 0, right: 0,
      keepAspect: true, panelInches: 55, targetInches: 54, autostart: true, videoFix: true
    };
    render();
    setBadge('Connecting…');
    svc('status')
      .then(function (s) { return s.elevated ? s : elevate(); })
      .then(function (s) {
        adoptStatus(s);
        draft = Object.assign({}, draft, s.config || {});
        render();
      })
      .catch(function (e) {
        setBadge('Service error', 'bad');
        toast(e.message, 10000);
      });
  }

  /* Launch params: {"pattern":"yellow"|"white"|"ruler"|"red"|...} opens a full-screen
     test pattern immediately (used by lsm-test.sh after a compositor restart). */
  function launchParams(ev) {
    var p = null;
    try {
      if (ev && ev.detail) p = ev.detail;
      else if (window.PalmSystem && window.PalmSystem.launchParams) p = JSON.parse(window.PalmSystem.launchParams);
    } catch (e) { p = null; }
    return p || {};
  }

  function handleLaunch(ev) {
    var p = launchParams(ev);
    if (p.reverted) { hidePattern(); toast('Reverted to the previous size', 5000); return; }
    if (p.confirm) {
      patternIndex = 2; // edge ruler
      for (var j = 0; j < PATTERNS.length; j++) if (PATTERNS[j].ruler) patternIndex = j;
      svc('status').then(function (s) {
        adoptStatus(s);
        if (s.pending) {
          draft = Object.assign({}, draft, s.pending.config);
          render();
          openConfirm(Math.max(3, s.pending.secondsLeft - 2));
        }
      });
      return;
    }
    if (!p.pattern) return;
    var want = String(p.pattern).toLowerCase();
    for (var i = 0; i < PATTERNS.length; i++) {
      var n = PATTERNS[i].name.toLowerCase();
      if (n === want || (want === 'ruler' && PATTERNS[i].ruler)) { patternIndex = i; break; }
    }
    showPattern(!p.quiet);
  }

  document.addEventListener('webOSRelaunch', function (ev) { refreshStatus(); handleLaunch(ev); });
  init();
  handleLaunch(null);
})();

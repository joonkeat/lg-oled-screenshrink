/*
 * ScreenShrink geometry helpers (shared by the web app and the root service).
 * Plain ES5 so it runs on webOS 6 Node 8.12 and Chromium 79 alike.
 *
 * Compositor geometry string format (Luna Surface Manager):
 *   WxH+X+YrROTsRATIO      e.g.  1920x1080+0+0r0s1
 * All margins are expressed in the compositor's own pixel space
 * (normally 1920x1080 on a 4K LG panel; the real base is read from the TV).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ScreenShrinkGeometry = factory();
  }
}(this, function () {
  'use strict';

  var RE = /^(\d+)x(\d+)([+-]\d+)([+-]\d+)(?:r(-?\d+))?(?:s([0-9.]+))?$/;

  function parse(str) {
    if (typeof str !== 'string') return null;
    var m = RE.exec(str.trim());
    if (!m) return null;
    return {
      w: parseInt(m[1], 10),
      h: parseInt(m[2], 10),
      x: parseInt(m[3], 10),
      y: parseInt(m[4], 10),
      r: m[5] !== undefined ? parseInt(m[5], 10) : 0,
      s: m[6] !== undefined ? m[6] : '1',
      hasR: m[5] !== undefined,
      hasS: m[6] !== undefined
    };
  }

  function signed(n) {
    return (n < 0 ? '-' : '+') + Math.abs(n);
  }

  function format(g) {
    var out = g.w + 'x' + g.h + signed(g.x) + signed(g.y);
    out += 'r' + (g.r || 0);
    out += 's' + (g.s === undefined ? '1' : g.s);
    return out;
  }

  function clampInt(v, lo, hi) {
    v = Math.round(Number(v) || 0);
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
  }

  function even(n) {
    n = Math.round(n);
    return n - (n % 2);
  }

  /*
   * Edge presets: which edges the single "amount" applies to.
   */
  var PRESETS = {
    bottom:     { top: 0, bottom: 1, left: 0, right: 0 },
    top:        { top: 1, bottom: 0, left: 0, right: 0 },
    topbottom:  { top: 1, bottom: 1, left: 0, right: 0 },
    leftright:  { top: 0, bottom: 0, left: 1, right: 1 },
    all:        { top: 1, bottom: 1, left: 1, right: 1 },
    left:       { top: 0, bottom: 0, left: 1, right: 0 },
    right:      { top: 0, bottom: 0, left: 0, right: 1 }
  };

  function marginsFromConfig(cfg) {
    if (cfg.preset && cfg.preset !== 'custom' && PRESETS[cfg.preset]) {
      var p = PRESETS[cfg.preset];
      var a = Number(cfg.amount) || 0;
      return { top: p.top * a, bottom: p.bottom * a, left: p.left * a, right: p.right * a };
    }
    return {
      top: Number(cfg.top) || 0,
      bottom: Number(cfg.bottom) || 0,
      left: Number(cfg.left) || 0,
      right: Number(cfg.right) || 0
    };
  }

  /*
   * compute(base, cfg) -> target geometry object
   *   base: parsed original geometry (full screen)
   *   cfg:  { mode: 'margins'|'size', preset, amount, top, bottom, left, right,
   *           keepAspect (default true), targetInches, panelInches }
   */
  function compute(base, cfg) {
    var W = base.w, H = base.h;
    var target = { w: W, h: H, x: base.x, y: base.y, r: base.r, s: base.s, hasR: base.hasR, hasS: base.hasS };
    var keepAspect = cfg.keepAspect !== false;

    if (cfg.mode === 'size') {
      var panel = Number(cfg.panelInches) || 55;
      var inches = Number(cfg.targetInches) || panel;
      var sc = Math.min(1, Math.max(0.5, inches / panel));
      var nh = even(H * sc);
      var nw = even(nh * W / H);
      target.w = nw;
      target.h = nh;
      target.x = base.x + Math.floor((W - nw) / 2);
      target.y = base.y + Math.floor((H - nh) / 2);
      return target;
    }

    var m = marginsFromConfig(cfg);
    var top = clampInt(m.top, 0, Math.floor(H / 4));
    var bottom = clampInt(m.bottom, 0, Math.floor(H / 4));
    var left = clampInt(m.left, 0, Math.floor(W / 4));
    var right = clampInt(m.right, 0, Math.floor(W / 4));

    var availW = W - left - right;
    var availH = H - top - bottom;

    if (!keepAspect) {
      availW = even(availW); availH = even(availH);
      target.w = availW;
      target.h = availH;
      target.x = base.x + left;
      target.y = base.y + top;
      return target;
    }

    var scale = Math.min(availW / W, availH / H);
    var h2 = even(H * scale);
    var w2 = even(h2 * W / H);
    if (w2 > availW) { w2 = even(availW); h2 = even(w2 * H / W); }
    target.w = w2;
    target.h = h2;
    target.x = base.x + left + Math.floor((availW - w2) / 2);
    target.y = base.y + top + Math.floor((availH - h2) / 2);
    return target;
  }

  /*
   * Human-readable summary of a target relative to base, for a panel of given diagonal.
   */
  function describe(base, target, panelInches) {
    panelInches = Number(panelInches) || 55;
    var diagPx = Math.sqrt(base.w * base.w + base.h * base.h);
    var mmPerPx = (panelInches * 25.4) / diagPx;
    var scaleW = target.w / base.w;
    var scaleH = target.h / base.h;
    var diagIn = Math.sqrt(Math.pow(target.w * mmPerPx, 2) + Math.pow(target.h * mmPerPx, 2)) / 25.4;
    var b = {
      top: target.y - base.y,
      left: target.x - base.x,
      bottom: (base.y + base.h) - (target.y + target.h),
      right: (base.x + base.w) - (target.x + target.w)
    };
    return {
      scaleW: scaleW,
      scaleH: scaleH,
      diagonalInches: diagIn,
      mmPerPx: mmPerPx,
      bordersPx: b,
      bordersMm: {
        top: b.top * mmPerPx,
        bottom: b.bottom * mmPerPx,
        left: b.left * mmPerPx,
        right: b.right * mmPerPx
      }
    };
  }

  function sameRect(a, b) {
    return a && b && a.w === b.w && a.h === b.h && a.x === b.x && a.y === b.y;
  }

  function isFullScreen(base, t) {
    return sameRect(base, t);
  }

  /*
   * LG webOS 6 compositor semantics (verified on OLED55A1PTA, 2026-11-01):
   * the WxH window is CENTRED on the panel, and +X+Y is an extra shift from centre.
   * toLg converts an absolute target rectangle into that format.
   */
  function toLg(base, t) {
    var cx = (base.w - t.w) / 2, cy = (base.h - t.h) / 2;
    return {
      w: t.w, h: t.h,
      x: Math.round((t.x - base.x) - cx),
      y: Math.round((t.y - base.y) - cy),
      r: base.r || 0, s: base.s === undefined ? '1' : base.s, hasR: true, hasS: true
    };
  }

  function fromLg(base, g) {
    return {
      w: g.w, h: g.h,
      x: base.x + Math.round((base.w - g.w) / 2) + g.x,
      y: base.y + Math.round((base.h - g.h) / 2) + g.y,
      r: g.r, s: g.s, hasR: g.hasR, hasS: g.hasS
    };
  }

  return {
    toLg: toLg,
    fromLg: fromLg,
    parse: parse,
    format: format,
    compute: compute,
    describe: describe,
    marginsFromConfig: marginsFromConfig,
    sameRect: sameRect,
    isFullScreen: isFullScreen,
    PRESETS: PRESETS,
    even: even
  };
}));

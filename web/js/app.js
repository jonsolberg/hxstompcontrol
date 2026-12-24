/*
 * HX Stomp Control — user interface.
 * Copyright (C) 2026 Jon Solberg — GPL-3.0-or-later (see LICENSE).
 */
(function () {
  'use strict';

  var VERSION = '0.6.38';
  var PF = window.HXPlatform, HLX = window.HLX, CC = window.HXMidiMap.CC;

  // ------------------------------------------------------------------ settings (kept in the browser)
  var KEY = PF.isDemo ? 'hx-settings-demo' : 'hx-settings';
  var DEF = {
    model: 'stomp', ch: 1, numbering: 'bank', theme: 'auto', port: '', fw: 'auto',
    fs: [{ label: 'FS1', color: '#9a7bff' }, { label: 'FS2', color: '#3ccf6b' }, { label: 'FS3', color: '#ff4a3d' },
      { label: 'FS4', color: '#3b82f6' }, { label: 'FS5', color: '#f5a524' }],
    fsMode: 'latch',
    names: null
  };
  function loadSettings() {
    var s = {};
    try { s = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { }
    var out = JSON.parse(JSON.stringify(DEF));
    Object.keys(s).forEach(function (k) { out[k] = s[k]; });
    return out;
  }
  var CFG = loadSettings();
  function saveSettings() { try { localStorage.setItem(KEY, JSON.stringify(CFG)); } catch (e) { } }

  // ------------------------------------------------------------------ state
  var S = {
    page: 'direct',
    midi: new PF.Midi(),
    preset: null, snapshot: null, tuner: false, bypassed: false, fsOn: [false, false, false, false, false], knobs: [64, 64, 64], exp: [0, 0],
    looper: { state: null, rev: false, half: false },
    tempo: 120, taps: [], clockOut: false, clockIn: null, clockTicks: [],
    seen: { any: false, pc: false, cc69: false, clock: false },
    log: [], logPaused: false,
    filter: '',
    set: null,        // open setlist {fileName, wrapper, inner, presets}
    doc: null,        // open preset {fileName, doc, preset, fromSetlist: index|null}
    docOrig: null, dirty: false, block: null, blockDsp: 'dsp0'
  };

  // ------------------------------------------------------------------ DOM helpers
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { add(el, x); });
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  function $(id) { return document.getElementById(id); }
  function pad(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
  function toast(msg, kind) {
    var t = h('div', { class: 'toast ' + (kind || '') }, msg);
    $('toasts').appendChild(t);
    var life = kind === 'err' ? 7000 : 3000;
    setTimeout(function () { t.classList.add('out'); }, life);
    setTimeout(function () { t.remove(); }, life + 500);
  }
  /**
   * A dialog in the app's own look (the browser's prompt/confirm boxes ignore the theme).
   * ask(text) → true/false; ask(text, { input: 'default' }) → the text or null.
   */
  function ask(text, o) {
    o = o || {};
    return new Promise(function (resolve) {
      var inp = o.input != null ? h('input', { type: 'text', value: o.input, maxlength: o.max || 64, class: 'dlgin', placeholder: o.placeholder || '' }) : null;
      function done(v) { wrap.remove(); document.removeEventListener('keydown', key, true); resolve(v); }
      function okv() { return inp ? inp.value : true; }
      function key(e) { if (e.key === 'Escape') { e.preventDefault(); done(inp ? null : false); } else if (e.key === 'Enter' && inp) { e.preventDefault(); done(okv()); } }
      var box = h('div', { class: 'dlg', role: 'dialog' },
        o.title ? h('h3', null, o.title) : null,
        h('p', null, text), inp,
        h('div', { class: 'row dlgbtns' }, h('span', { class: 'grow' }),
          h('button', { onclick: function () { done(inp ? null : false); } }, o.cancel || 'Cancel'),
          h('button', { class: o.danger ? 'danger' : 'primary', onclick: function () { done(okv()); } }, o.ok || 'OK')));
      var wrap = h('div', { class: 'dlgwrap', onclick: function (e) { if (e.target === wrap) done(inp ? null : false); } }, box);
      document.body.appendChild(wrap);
      document.addEventListener('keydown', key, true);
      setTimeout(function () { if (inp) { inp.focus(); inp.select(); } else box.querySelector('button.primary,button.danger').focus(); }, 30);
    });
  }
  function errToast(e) { console.error(e); toast(e && e.message ? e.message : String(e), 'err'); }

  // ------------------------------------------------------------------ preset numbers and names
  function count() { return CFG.model === 'xl' ? 128 : 126; }
  function perBank() { return CFG.model === 'xl' ? 4 : 3; }
  function firstBank() { return CFG.model === 'xl' ? 1 : 0; }
  function label(slot) {
    if (slot == null) return '---';
    if (CFG.numbering === 'num') return pad(slot, 3);
    return pad(Math.floor(slot / perBank()) + firstBank(), 2) + 'ABCD'[slot % perBank()];
  }
  function names() {
    if (!CFG.names || CFG.names.length !== count()) {
      var n = []; for (var i = 0; i < count(); i++) n.push('');
      if (CFG.names) for (var j = 0; j < Math.min(n.length, CFG.names.length); j++) n[j] = CFG.names[j] || '';
      CFG.names = n;
    }
    return CFG.names;
  }
  function nameOf(slot) { return slot == null ? '' : (names()[slot] || ''); }

  // ------------------------------------------------------------------ what the setlist file tells about each preset
  // Kept in the browser (small): snapshot names, the footswitch labels and blocks, the chain colours.
  var INFO_KEY = PF.isDemo ? 'hx-setinfo-demo' : 'hx-setinfo';
  var SETINFO = (function () { try { return JSON.parse(localStorage.getItem(INFO_KEY) || 'null') || {}; } catch (e) { return {}; } })();
  function presetSummary(p) {
    if (!p || HLX.isEmptyPreset(p)) return null;
    var blocks = [], fsmap = {};
    ['dsp0', 'dsp1'].forEach(function (dsp) {
      HLX.blocks(p, dsp).forEach(function (x) {
        if (x.kind !== 'block') return;
        blocks.push({ k: dsp + '/' + x.key, c: x.info.color, n: x.info.name, on: x.b['@enabled'] !== false });
        // footswitch assignments: in tone.footswitch[dsp][block] or on the block itself
        var f = (p.tone.footswitch && p.tone.footswitch[dsp] && p.tone.footswitch[dsp][x.key]) || (x.b['@fs_index'] != null ? x.b : null);
        if (f && f['@fs_index'] != null && f['@fs_enabled'] !== false) {
          var idx = f['@fs_index'];
          (fsmap[idx] = fsmap[idx] || []).push({ k: dsp + '/' + x.key, label: f['@fs_customlabel'] || f['@fs_label'] || x.info.name.replace(/^(Amp|Preamp|Cab|Dist|Delay|Reverb|Mod|Compressor|EQ|Pitch|Filter|Wah|Vol|Looper) /, '') });
        }
      });
    });
    var fs = Object.keys(fsmap).map(Number).sort(function (a, b) { return a - b; }).slice(0, 5).map(function (i) {
      var l = fsmap[i]; return { label: l[0].label.slice(0, 16), keys: l.map(function (x) { return x.k; }) };
    });
    var snaps = HLX.snapshots(p).map(function (sn) {
      var st = {};
      Object.keys(sn.s.blocks || {}).forEach(function (dsp) { Object.keys(sn.s.blocks[dsp] || {}).forEach(function (b) { st[dsp + '/' + b] = !!sn.s.blocks[dsp][b]; }); });
      return { name: sn.s['@name'] || ('SNAPSHOT ' + (sn.index + 1)), valid: sn.s['@valid'] !== false, on: st };
    });
    return { blocks: blocks, fs: fs, snaps: snaps };
  }
  function storeSetlistInfo(list) {
    SETINFO = {};
    list.forEach(function (p, i) { var s = presetSummary(p); if (s && i < count()) SETINFO[i] = s; });
    try { localStorage.setItem(INFO_KEY, JSON.stringify(SETINFO)); } catch (e) { }
  }
  function infoOf(slot) { return slot == null ? null : SETINFO[slot] || null; }
  /** Footswitch lights for the current preset and snapshot, from the setlist file. */
  function syncFootswitches() {
    var inf = infoOf(S.preset);
    S.fsOn = [false, false, false, false, false];
    if (!inf) return;
    var snap = S.snapshot != null && inf.snaps[S.snapshot] ? inf.snaps[S.snapshot].on : {};
    inf.fs.forEach(function (f, i) {
      S.fsOn[i] = f.keys.some(function (k) {
        if (k in snap) return snap[k];
        var b = inf.blocks.filter(function (x) { return x.k === k; })[0]; return b ? b.on : false;
      });
    });
  }

  // ------------------------------------------------------------------ MIDI out
  function ch() { return (Math.max(1, Math.min(16, CFG.ch | 0)) - 1); }
  function send(bytes) {
    try { S.midi.send(bytes); return true; }
    catch (e) { errToast(e); return false; }
  }
  function cc(n, v) { return send([0xB0 | ch(), n, Math.max(0, Math.min(127, v | 0))]); }
  function pc(n) { return send([0xC0 | ch(), n & 0x7F]); }

  function selectPreset(slot) {
    if (slot < 0 || slot >= count()) return;
    if (S.live && S.live.conn) {
      S.live.sel = null; S.live.picker = null;
      lv('select', { bank: 0, index: slot }, { busy: true, clean: true }).then(function (r) { if (r) { S.preset = slot; S.snapshot = null; refreshDirect(); refreshPresetMarks(); } });
      return;
    }
    if (pc(slot)) { S.preset = slot; S.snapshot = null; syncFootswitches(); refreshDirect(); refreshPresetMarks(); }
  }
  function stepPreset(dir) {
    if (!cc(CC.PRESET_STEP, dir > 0 ? 127 : 0)) return;
    if (S.preset != null) S.preset = (S.preset + dir + count()) % count();
    S.snapshot = null; syncFootswitches(); refreshDirect(); refreshPresetMarks();
  }
  function selectSnapshot(i) {
    if (!cc(CC.SNAPSHOT, i)) return false;
    S.sentSnap = { i: i, t: performance.now() };
    if (i < 8) { S.snapshot = i; if (hxtra()) L.snapBank = i >= 3 ? 'B' : 'A'; }
    else if (S.snapshot != null) { S.snapshot = (S.snapshot + (i === 8 ? 1 : -1) + snapCount()) % snapCount(); if (hxtra()) L.snapBank = S.snapshot >= 3 ? 'B' : 'A'; }
    syncFootswitches(); refreshDirect();
    return true;
  }
  function snapCount() { return hxtra() ? 6 : CFG.model === 'xl' ? 4 : 3; }
  /** HXtra (modified HX Stomp firmware): set under System, or found on the pedal (see lvDetectFirmware). */
  function hxtra() { return CFG.fw === 'hxtra' || (CFG.fw !== 'stock' && !!CFG.hxtraSeen && CFG.model !== 'xl'); }

  // ------------------------------------------------------------------ MIDI in
  function describe(m) {
    if (!m || !m.length) return '';
    var st = m[0] & 0xF0, c = (m[0] & 0x0F) + 1;
    if (m[0] === 0xF8) return 'Clock';
    if (m[0] === 0xFA) return 'Start'; if (m[0] === 0xFC) return 'Stop'; if (m[0] === 0xFB) return 'Continue';
    if (st === 0xC0) return 'Program ' + m[1] + ' (' + label(m[1]) + ')  ch ' + c;
    if (st === 0xB0) {
      var row = window.HXMidiMap.TABLE.filter(function (r) { return r[0] === m[1]; })[0];
      return 'CC ' + m[1] + ' = ' + m[2] + (row ? '  ' + row[2] : '') + '  ch ' + c;
    }
    if (st === 0x90) return 'Note on ' + m[1] + ' vel ' + m[2];
    if (st === 0x80) return 'Note off ' + m[1];
    if (m[0] === 0xF0) return 'SysEx (' + m.length + ' bytes)';
    return '';
  }
  function logMsg(dir, m) {
    if (m[0] === 0xF8 || S.logPaused) return;
    var t = new Date(), ts = pad(t.getHours(), 2) + ':' + pad(t.getMinutes(), 2) + ':' + pad(t.getSeconds(), 2) + '.' + pad(t.getMilliseconds(), 3);
    S.log.push({ t: ts, dir: dir, hex: PF.hex(m), txt: describe(m) });
    if (S.log.length > 500) S.log.splice(0, S.log.length - 500);
    if (S.page === 'midi') renderMonitor();
  }
  S.midi.onSend(function (m) { logMsg('out', m); });
  S.midi.onMessage(function (m) {
    if (m === null) { toast('The pedal was disconnected'); S.midi.clockStop(); S.clockOut = false; renderStatus(); render(); return; }
    if (m === 'reconnected') { toast('The pedal is back'); renderStatus(); return; }
    S.seen.any = true;
    logMsg('in', m);
    if (m[0] === 0xF8) { clockTick(); return; }
    var st = m[0] & 0xF0, mc = m[0] & 0x0F;
    if (mc !== ch() && st !== 0xF0) return;
    if (st === 0xC0) {
      S.seen.pc = true;
      if (m[1] < count()) { S.preset = m[1]; S.snapshot = null; syncFootswitches(); refreshDirect(); refreshPresetMarks(); }
    } else if (st === 0xB0 && m[1] === CC.SNAPSHOT && m[2] <= 5) {
      S.seen.cc69 = true;
      // HXtra reports its snapshots 4–6 as 1–3: right after the app picked one of them, keep that
      var ss = S.sentSnap, mine = ss && performance.now() - ss.t < 1000 && ss.i >= 3 && ss.i < 6 && m[2] === ss.i - 3;
      if (!mine) { S.snapshot = m[2]; if (hxtra()) L.snapBank = m[2] >= 3 ? 'B' : 'A'; }
      syncFootswitches(); refreshDirect();
      // the demo pedal has no MIDI of its own: tell its live side, as a real pedal would switch itself
      if (PF.isDemo && L.conn && L.p) lv('snapshot', { index: m[2] }, { dirty: false }).then(function () { lvRefresh(); });
    }
  });
  function clockTick() {
    var now = performance.now();
    S.seen.clock = true;
    S.clockTicks.push(now);
    if (S.clockTicks.length > 97) S.clockTicks.shift();
    if (S.clockTicks.length >= 25 && S.clockTicks.length % 24 === 1) {
      var span = S.clockTicks[S.clockTicks.length - 1] - S.clockTicks[0];
      S.clockIn = Math.round(60000 / (span / (S.clockTicks.length - 1) * 24) * 10) / 10;
      
      var tt = $('tempoTxt'); if (tt && !S.clockOut) tt.textContent = S.clockIn.toFixed(1);
    }
  }

  // ------------------------------------------------------------------ connection
  function renderStatus() {
    var b = $('status');
    b.innerHTML = '';
    var live = S.live && S.live.conn;
    add(b, [h('span', { class: 'dot' + (S.midi.connected || live ? ' ok' : '') }),
      h('span', null, S.midi.connected ? S.midi.name : live ? 'Live editing' : (S.midi.available() ? 'Connect pedal' : 'No MIDI in this browser'))]);
    var sp = S.preset != null ? ' · ' + label(S.preset) : '';
    if ((S.midi.connected || live) && sp) add(b.lastChild, sp);
  }
  /** The panel under the connection button: what is connected, connect/disconnect, and the pedal's MIDI setup. */
  function statusPanel() {
    var old = $('statusPop'); if (old) { old.remove(); return; }
    function check(ok, title, text) {
      return h('div', { class: 'check' }, h('span', { class: 'st ' + (ok ? 'ok' : 'no') }, ok ? '✓' : '•'),
        h('div', null, h('b', null, title), h('div', { class: 'muted small' }, text)));
    }
    var conn = S.midi.connected;
    var pop = h('div', { class: 'statuspop', id: 'statusPop' },
      h('div', { class: 'row nowrap' }, h('span', { class: 'dot' + (conn ? ' ok' : '') }),
        h('b', { class: 'grow' }, conn ? S.midi.name : S.midi.available() ? 'Not connected' : 'No MIDI in this browser'),
        conn ? h('button', { class: 'small', onclick: function () { S.midi.disconnect(); pop.remove(); renderStatus(); render(); } }, 'Disconnect')
          : S.midi.available() ? h('button', { class: 'primary small', onclick: function () { pop.remove(); connect(); } }, 'Connect') : null),
      h('p', { class: 'muted small' }, 'Set on the pedal: hold the PAGE knobs (or use HX Edit) › Global Settings › MIDI/Tempo. ✓ means the app has seen it working.'),
      check(conn, 'USB MIDI: On', 'Page 3. MIDI over the USB cable.'),
      check(conn, 'MIDI Base Channel: ' + CFG.ch, liveAvailable() ? 'Page 1. The app reads it from the pedal and uses the same.' : 'Page 1. Must match the MIDI channel under System.'),
      check(false, 'MIDI PC Rx: USB or MIDI/USB', 'Page 3. Lets the app switch presets.'),
      check(S.seen.pc, 'MIDI PC Tx: USB or MIDI/USB', 'Page 3. The app follows preset changes on the pedal.'),
      check(S.seen.cc69, 'Snapshot CC Send: On', 'Page 4. The app follows snapshot changes on the pedal.'),
      check(S.seen.clock, 'Tx MIDI Clock: USB (optional)', 'Page 2. The app shows the pedal\'s tempo.'),
      check(false, 'Rx MIDI Clock: USB or Auto (optional)', 'Page 1. The app\'s MIDI clock sets the pedal\'s tempo.'));
    document.body.appendChild(pop);
    setTimeout(function () {
      document.addEventListener('pointerdown', function off(e) {
        if (!pop.isConnected) { document.removeEventListener('pointerdown', off, true); return; }
        if (!pop.contains(e.target) && !$('status').contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', off, true); }
      }, true);
    }, 0);
  }
  async function connect(prefer) {
    try {
      var n = await S.midi.connect(prefer || CFG.port || undefined);
      toast('Connected: ' + n);
      renderStatus(); render();
    } catch (e) { errToast(e); renderStatus(); }
  }

  // ------------------------------------------------------------------ pages
  function setPage(p) {
    if (p !== 'editor') { var fb = $('focusbar'); if (fb) fb.remove(); document.body.classList.remove('hasfocus'); }
    if (p === 'editor' && S.page !== 'editor' && S.live) S.live.autoVisit = true;
    S.page = p;
    document.querySelectorAll('nav.tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.page === p); });
    try { history.replaceState(null, '', location.pathname + location.search + '#' + p); } catch (e) { }
    render();
  }
  function render() {
    if (LV) LV.Catalog.hxtra = hxtra();
    var m = $('main');
    m.innerHTML = '';
    var pages = { direct: pageDirect, presets: pagePresets, editor: pageEditor, midi: pageMidi, system: pageSystem, help: pageHelp };
    m.appendChild((pages[S.page] || pageDirect)());
    // size the pedal drawing before the first paint, so it never shows at full size
    var pw = m.querySelector('.hxwrap'), pp = pw && pw.querySelector('.hxpanel'); if (pp) fitPanel(pw, pp);
    m.scrollTop = 0;
  }
  var HTTPS = 'https://jonsolberg.github.io/hxstompcontrol/';
  function notConnectedNote() {
    if (S.midi.connected || (S.live && S.live.conn)) return null;
    if (!PF.isAndroid && !PF.isDemo && !window.isSecureContext) {
      return h('div', { class: 'warn' }, h('b', null, 'Direct mode needs the secure (https) version. '),
        'Browsers only allow USB MIDI on https pages. The Editor works here too. ',
        h('a', { href: HTTPS + location.hash }, 'Open the https version'), ' · ', h('a', { href: '?demo#direct' }, 'or try the demo'));
    }
    return h('div', { class: 'warn' },
      h('b', null, 'Not connected. '),
      S.midi.available()
        ? ['Connect the HX Stomp with a USB cable, turn on ', h('i', null, 'USB MIDI'), ' in Global Settings › MIDI/Tempo, then ',
          h('button', { class: 'small primary', onclick: function () { connect(); } }, 'Connect'), ' ',
          h('a', { href: '?demo#direct' }, 'or try the demo')]
        : 'This browser has no Web MIDI. Use Firefox, Chrome or Edge on a computer, or the Android app.');
  }

  // ---------------------------------------------------------------- Direct
  function pageDirect() {
    // in the app, connect to the pedal quietly to see what the preset holds (the looper needs a Looper block)
    if (LV && liveAvailable() && pedalPresent() && !L.conn && !L.busy && !L.quietTried) { L.quietTried = true; setTimeout(function () { liveConnect(true); }, 600); }
    var page = h('div', { class: 'page' }, notConnectedNote());
    var fs = CFG.fs;

    // The pedal as a panel of fixed size (920 × 660), scaled to fit. Our own drawing of the layout:
    // screen, VIEW/ACTION and PAGE buttons with their knobs, VOLUME, three parameter knobs, footswitches and jacks.
    function at(x, y, el) { el.style.left = x + 'px'; el.style.top = y + 'px'; return el; }
    var conn = S.midi.connected;
    var lcd = h('div', { class: 'lcd' + (S.tuner ? ' tuner' : ''), id: 'lcd' });
    var panel = h('div', { class: 'hxpanel' + (conn ? '' : ' off') },
      // jacks along the top edge
      // the top edge, left to right as seen from the front (the manual shows it from behind)
      [[83, '⏻', 'switch'], [147, 'DC IN', 'dc'], [221, 'USB', 'usb'],
        [322, 'RIGHT', ''], [432, 'L/MONO', ''], [552, 'RIGHT', ''], [672, 'L/MONO', ''], [800, 'FS 4/5', '']].map(function (j) {
        // seen from above only the 1/4" jacks stick out; USB, DC IN and the power switch are flush, so they only get their label
        return [j[2] ? null : at(j[0], -7, h('span', { class: 'jack' })), at(j[0], -26, h('span', { class: 'jlabel' }, j[1]))];
      }),
      at(377, -44, h('span', { class: 'jlabel grp' }, 'OUTPUT')), at(612, -44, h('span', { class: 'jlabel grp' }, 'INPUT')),
      at(800, -44, h('span', { class: 'jlabel grp' }, 'EXP 1/2')),
      // left side, back to front: MIDI IN, MIDI OUT/THRU, PHONES
      [[282, 'MIDI IN', 'din'], [390, 'MIDI OUT/THRU', 'din'], [505, 'PHONES', '']].map(function (j) {
        return [j[2] === 'din' ? null : at(-8, j[0], h('span', { class: 'jack side' })), at(-28, j[0], h('span', { class: 'jlabel vert' }, j[1]))];
      }),
      // right side, back to front: RETURN/AUX IN RIGHT and L/MONO, SEND (stereo)
      [[264, 'RETURN R'], [389, 'RETURN L/MONO'], [515, 'SEND']].map(function (j) {
        return [at(928, j[0], h('span', { class: 'jack side right' })), at(948, j[0], h('span', { class: 'jlabel vert' }, j[1]))];
      }),
      // tap an edge for a drawing of its jacks, as in the manual
      at(460, -22, h('button', { class: 'jzone top', title: 'The jacks on the back', onclick: function () { jackSheet('back'); } })),
      at(-6, 300, h('button', { class: 'jzone side', title: 'The jacks on the left side', onclick: function () { jackSheet('left'); } })),
      at(926, 300, h('button', { class: 'jzone side', title: 'The jacks on the right side', onclick: function () { jackSheet('right'); } })),
      // the screen
      at(284, 164, h('div', { class: 'bezel' }, lcd)),
      // VIEW / ACTION with the upper knob, PAGE with the lower knob
      at(615, 95, h('div', { class: 'pill' },
        hwkey('view', 'VIEW', 'Play/Edit view (CC 73)', function () { cc(CC.VIEW, 127); }),
        hwkey('action', 'ACTION', 'ACTION has no MIDI control', null))),
      at(615, 95, bigKnob('Turn: previous/next preset (CC 72)', function (d) { stepPreset(d); })),
      at(615, 150, h('span', { class: 'plabel bracket' }, 'SAVE')),
      at(615, 236, h('div', { class: 'pill' },
        hwkey('pl', '◀ PAGE', 'Page left (CC 81)', function () { cc(CC.PAGE, 0); }),
        hwkey('pr', 'PAGE ▶', 'Page right (CC 81)', function () { cc(CC.PAGE, 127); }))),
      at(615, 236, bigKnob('Turn: page left/right (CC 81)', function (d) { cc(CC.PAGE, d > 0 ? 127 : 0); })),
      at(615, 291, h('span', { class: 'plabel bracket' }, '☰')),
      at(816, 92, h('span', { class: 'plabel' }, 'VOLUME')),
      at(816, 160, h('div', { class: 'knob vol', title: 'The volume knob has no MIDI control' }, h('div', { class: 'k' }))),
      // the three parameter knobs
      [0, 1, 2].map(function (i) { return at([144, 280, 417][i], 352, knob('Knob ' + (i + 1), i)); }),
      at(690, 352, h('div', { class: 'panelinfo', id: 'panelinfo' })),
      // the footswitch section
      at(460, 417, h('span', { class: 'seamshade' })),
      [0, 1, 2].map(function (i) { return at([100, 460, 820][i], 556, footswitch(i, fs[i])); }));
    var wrap = h('div', { class: 'hxwrap' }, panel);
    if (S.panelFit) { panel.style.transform = 'scale(' + S.panelFit.s + ')'; panel.style.top = S.panelFit.top; panel.style.left = S.panelFit.left; wrap.style.height = S.panelFit.h; }
    add(page, wrap);
    setTimeout(function () { fitPanel(wrap, panel); }, 0);

    // the rest of the pedal's functions: one compact bar with icons
    var ext = [3, 4].map(function (i) {
      var b = h('button', { id: 'fs' + i, class: 'ib', disabled: !conn, title: 'External footswitch ' + (i + 1) + ' (CC ' + (CC.FS1 + i) + ')' },
        ico('fs'), h('span', null, fs[i].label));
      momentary(b, CC.FS1 + i, i); return b;
    });
    add(page, h('div', { class: 'card ctlbar' }, h('div', { class: 'ibar' },
      ibtn('tunerBtn', 'tuner', 'Tuner', 'Tuner on/off (CC 68)', function () { S.tuner = !S.tuner; cc(CC.TUNER, 127); refreshDirect(); }),
      ibtn('bypassBtn', 'power', 'Bypass', 'All bypass (CC 70)', function () { S.bypassed = !S.bypassed; cc(CC.ALL_BYPASS, S.bypassed ? 0 : 127); refreshDirect(); }),
      modeButton(conn),
      ext)));

    // presets and snapshots: step through, jump, pick a snapshot
    var snapBtns = h('div', { class: 'seg snapseg' });
    for (var i = 0; i < snapCount(); i++) (function (i) {
      snapBtns.appendChild(h('button', { class: S.snapshot === i ? 'on' : '', disabled: !conn, onclick: function () { selectSnapshot(i); } }, h('span', { class: 'snum' }, i + 1), snapName(i) !== String(i + 1) ? h('span', { class: 'sname' }, snapName(i)) : null));
    })(i);
    var jump = dropdown({ cls: 'grow', placeholder: 'Go to preset…', value: S.preset == null ? '' : S.preset, disabled: !conn,
      options: names().map(function (n, i) { return [i, label(i) + (n ? '   ' + n : '')]; }), onchange: function (v) { selectPreset(+v); } });
    var looperState = { rec: 'Recording', dub: 'Overdubbing', play: 'Playing', stop: 'Stopped', once: 'Playing once' }[S.looper.state] || 'Ready';
    function lp(state, fn) { return function () { fn(); S.looper.state = state; refreshLooper(); }; }
    var tiles = h('div', { class: 'tiles' },
      h('div', { class: 'card' }, h('h3', { style: 'margin:0' }, 'Presets and snapshots'),
        bankGrid(conn),
        h('div', { class: 'row nowrap', style: 'margin-top:8px' }, jump),
        h('div', { class: 'snaplabel' }, 'Snapshot'),
        snapBtns),

      hxtra() ? extraFsCard(conn) : null,

      h('div', { class: 'card tempocard' },
        h('div', { class: 'tempobox' },
          h('button', { class: 'tstep', disabled: !conn, title: 'Slower', onclick: function () { buzz(); setTempo(Math.max(30, Math.round(S.tempo) - 1)); } }, '−'),
          h('div', { class: 'tdisp', title: S.clockIn ? S.clockIn.toFixed(1) + ' BPM from the pedal' : 'Tempo' }, h('span', { class: 'beat', id: 'beat' }), h('span', { class: 'tempo', id: 'tempoTxt' }, S.tempo.toFixed(1)), h('span', { class: 'bpm' }, 'BPM')),
          h('button', { class: 'tstep', disabled: !conn, title: 'Faster', onclick: function () { buzz(); setTempo(Math.min(240, Math.round(S.tempo) + 1)); } }, '+'),
          h('button', { class: 'tapbig', id: 'tapBtn2', disabled: !conn, onclick: function () { buzz(); tap(); }, title: 'Tap tempo (CC 64)' }, ico('tap'), 'TAP'))),

      looperCard(),

      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Expression pedals'),
        h('div', { class: 'exps' }, [0, 1].map(function (i) { return expPedal(i, conn); })),
        h('p', { class: 'muted small', style: 'margin:6px 0 0' }, 'Drag a pedal down to press the toe. Works on whatever EXP 1/2 controls in the preset.')));
    add(page, tiles);
    add(page, h('p', { class: 'muted small keyhint', style: 'text-align:center;margin-top:12px' },
      'Keys: ', kb('1'), kb('2'), kb('3'), ' footswitches · ', kb('←'), kb('→'), ' preset · ', kb('↑'), kb('↓'), ' snapshot · ',
      kb('T'), ' tap · ', kb('U'), ' tuner · ', kb('V'), ' view'));
    setTimeout(function () { refreshDirect(); beatLoop(); }, 0);
    return page;
  }
  function kb(k) { return h('span', { class: 'kbd' }, k); }
  function hwkey(cls, text, title, fn) {
    return h('button', { class: 'hwkey ' + cls, title: title, disabled: !S.midi.connected || !fn, onclick: fn || undefined }, text);
  }
  /** A knob that turns in steps (the pedal's two endless knobs). */
  function bigKnob(title, onStep) {
    var cap = h('div', { class: 'k' }), k = h('div', { class: 'knob big', title: title }, cap);
    var rot = 0, acc = 0, lastY = null;
    function step(d) { if (!S.midi.connected) return; rot += d * 24; cap.style.setProperty('--rot', rot + 'deg'); onStep(d); }
    k.addEventListener('pointerdown', function (e) { k.setPointerCapture(e.pointerId); lastY = e.clientY; acc = 0; e.preventDefault(); });
    k.addEventListener('pointermove', function (e) {
      if (lastY === null) return;
      acc += lastY - e.clientY; lastY = e.clientY;
      while (acc > 22) { acc -= 22; step(1); } while (acc < -22) { acc += 22; step(-1); }
    });
    k.addEventListener('pointerup', function () { lastY = null; });
    k.addEventListener('wheel', function (e) { e.preventDefault(); step(e.deltaY < 0 ? 1 : -1); }, { passive: false });
    return k;
  }
  function fitPanel(wrap, panel) {
    var W = 920, H = 660, TOP = 58, SIDE = 42;   // room for the jack labels above and at the sides
    var s = Math.min(1, (wrap.clientWidth || W) / (W + 2 * SIDE));
    panel.style.transform = 'scale(' + s + ')';
    panel.style.top = Math.round(TOP * s) + 'px';
    panel.style.left = Math.max(0, Math.round(((wrap.clientWidth || W) - W * s) / 2)) + 'px';
    // the boxes below the pedal line up with its edges
    document.documentElement.style.setProperty('--pedalw', Math.round(W * s) + 'px');
    wrap.style.height = Math.ceil((H + TOP) * s) + 'px';
    S.panelFit = { s: s, top: panel.style.top, left: panel.style.left, h: wrap.style.height };
  }
  window.addEventListener('resize', function () { var w = document.querySelector('.hxwrap'), p = document.querySelector('.hxpanel'); if (w && p) fitPanel(w, p); });
  function hw(text, title, fn, id) {
    return h('button', { class: 'hwbtn', title: title, id: id, disabled: !S.midi.connected, onclick: fn || undefined }, text);
  }
  function loopBtn(text, fn) { return h('button', { disabled: !S.midi.connected, onclick: fn }, text); }
  // small line icons (original drawings), coloured by the text colour
  var ICONS = {
    rec: '<circle cx="12" cy="12" r="7" fill="currentColor"/>',
    dub: '<circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>',
    play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor"/>',
    once: '<path d="M5 5.5v13l9.5-6.5z" fill="currentColor"/><path d="M18 7.5l2-1.5v12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    undo: '<path d="M9 7L4.5 11.5 9 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 11.5h9a5 5 0 010 10h-2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    rev: '<path d="M7 8h12M15 4.5L19 8l-4 3.5M17 16H5M9 12.5L5 16l4 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    half: '<text x="12" y="17" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor" font-family="system-ui">½</text>',
    tap: '<path d="M12 3.5l5.5 17h-11z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 15l5-8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    tuner: '<path d="M9 3v8a3 3 0 006 0V3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M12 14v7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    power: '<path d="M12 3.5v8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M7.2 6.8a7 7 0 109.6 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    mode: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5" fill="currentColor"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" fill="currentColor"/>',
    star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8L3.5 9.7l5.9-.8z" fill="currentColor"/>',
    fs: '<circle cx="12" cy="12" r="7.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>',
    prev: '<path d="M14.5 5.5L8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
    next: '<path d="M9.5 5.5L16 12l-6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
    m_stomp: '<circle cx="5" cy="15" r="2.6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="15" r="2.6" fill="currentColor"/><circle cx="19" cy="15" r="2.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 8h4M10 8h4M17 8h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    m_scroll: '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    m_preset: '<path d="M5 6h14M5 12h14M5 18h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="5" cy="12" r="2" fill="currentColor"/>',
    m_snapshot: '<rect x="3.5" y="6.5" width="17" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12.5" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.5 6.5l1.5-2h4l1.5 2" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
    trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.5 10.5v6M13.5 10.5v6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
  };
  function ico(n) { return h('span', { class: 'ico', html: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">' + ICONS[n] + '</svg>' }); }
  // the footswitch modes (CC 71): the button shows the one the app last set
  var FS_MODES = [['stomp', 'Stomp', 0], ['scroll', 'Scroll', 1], ['preset', 'Preset', 2], ['snapshot', 'Snapshot', 3]];
  function modeButton(conn) {
    var cur = FS_MODES.filter(function (m) { return m[0] === S.fsMode; })[0];
    // a tap steps to the next mode (sent as that mode's own value, so the button always shows the right one)
    var b = ibtn('modeBtn', cur ? 'm_' + cur[0] : 'mode', cur ? cur[1] : 'Mode', 'Footswitch mode: tap for the next one (CC 71)', function () {
      var i = FS_MODES.indexOf(cur), next = FS_MODES[(i + 1) % FS_MODES.length];
      S.fsMode = next[0]; cc(CC.MODE, next[2]);
      var nb = modeButton(conn); b.parentNode.replaceChild(nb, b);
    });
    b.disabled = !conn;
    return b;
  }
  function ibtn(id, icon, text, title, fn) {
    return h('button', { id: id, class: 'ib', disabled: !S.midi.connected, title: title, onclick: function (e) { buzz(); fn(e); } }, ico(icon), h('span', null, text));
  }
  /** HXtra's virtual footswitches FS6–FS10 (MIDI CC 20–24): on the pedal they are long presses. Each tap here turns one on or off. */
  function extraFsCard(conn) {
    S.vfs = S.vfs || [false, false, false, false, false];
    var row = h('div', { class: 'vfsrow' });
    for (var k = 0; k < 5; k++) (function (k) {
      var blocks = L.p && L.p.dsps ? lvSlots().filter(function (x) { return lvIsBlock(x) && x.fsCc === 20 + k; }).map(function (x) { return LV.Catalog.model(x.model).name; }) : [];
      var b = h('button', { class: 'vfs' + (S.vfs[k] ? ' on' : ''), disabled: !conn, title: 'MIDI CC ' + (20 + k), onclick: function () {
        buzz(); S.vfs[k] = !S.vfs[k]; cc(20 + k, S.vfs[k] ? 127 : 0); b.classList.toggle('on', S.vfs[k]);
      } }, h('b', null, 'FS' + (6 + k)), h('span', null, blocks.join(', ') || ' '));
      row.appendChild(b);
    })(k);
    return h('div', { class: 'card' }, h('h3', { style: 'margin:0 0 8px' }, 'Extra footswitches (HXtra)'), row,
      h('p', { class: 'muted small', style: 'margin:6px 0 0' }, 'Long presses on the pedal. Put a block on one with its FS button in the editor.'));
  }
  /** The jacks of one edge, drawn face-on as the manual shows them, with what goes where. */
  var JACKS = {
    back: { title: 'Back (seen from behind)', groups: [[1, 'EXP 1/2', 'FS 4/5'], [2, 'INPUT', ''], [2, 'OUTPUT', 'BAL/UNBAL']],
      items: [['jack', 'EXP 1/2 · FS 4/5', 'An expression pedal or a momentary footswitch. Two of them with a Y cable.'],
        ['jack', 'INPUT L/MONO', 'Your guitar. Use L/MONO alone for mono.'], ['jack', 'INPUT RIGHT', 'The right side of a stereo source.'],
        ['jack', 'OUTPUT L/MONO', 'To an amp, FRFR speaker or mixer. L/MONO alone for mono.'], ['jack', 'OUTPUT RIGHT', 'The right side in stereo.'],
        ['usb', 'USB', 'To this phone or a computer: editing, MIDI and USB audio.'], ['dc', 'DC IN 9V 3A', 'The supplied power supply.'], ['switch', 'POWER', 'On and off.']] },
    left: { title: 'Left side', items: [['din', 'MIDI IN', 'From a MIDI controller.'], ['din', 'MIDI OUT/THRU', 'To other MIDI gear.'], ['jack', 'PHONES', 'Headphones; the VOLUME knob sets the level.']] },
    right: { title: 'Right side', items: [['jack', 'SEND STEREO', 'Stereo TRS send: an effects loop, or two with a Y cable, or 4-cable method.'],
      ['jack', 'RETURN/AUX IN L/MONO', 'Back from the loop, or an aux source.'], ['jack', 'RETURN/AUX IN RIGHT', 'The right side of a stereo return.']] }
  };
  /**
   * One edge of the pedal as the manual draws it: the edge's own outline, with the knobs and footswitches showing over the top,
   * and its jacks where they really are (from the pedal drawing above: x on the back, y on the sides).
   */
  var EDGE = {
    back: { len: 920, pos: [800, 672, 552, 432, 322, 221, 147, 83].map(function (x) { return 920 - x; }) },
    left: { len: 660, pos: [282, 390, 505] },
    right: { len: 660, pos: [515, 389, 264].map(function (y) { return 660 - y; }) }
  };
  function jackSheet(side) {
    var d = JACKS[side], e = EDGE[side], NS = 'http://www.w3.org/2000/svg', sc = 0.6, M = 18;
    var L = e.len * sc, W = L + 2 * M, TOP = 46, BOT = 196, H = BOT + 10, cy = 140;
    function el(t, a, txt) { var q = document.createElementNS(NS, t); Object.keys(a).forEach(function (k) { q.setAttribute(k, a[k]); }); if (txt) q.textContent = txt; return q; }
    function X(pos) { return M + pos * sc; }
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'jackface' });
    svg.style.maxWidth = Math.round(W * 1.2) + 'px';
    var defs = el('defs', {}), lg = el('linearGradient', { id: 'jfMetal', x1: '0', y1: '0', x2: '1', y2: '1' });
    [['0', '#eef0f2'], ['0.45', '#b4b8bd'], ['1', '#6c7076']].forEach(function (st) { lg.appendChild(el('stop', { offset: st[0], 'stop-color': st[1] })); });
    var rg = el('radialGradient', { id: 'jfBevel' });
    [['0.7', '#1b1c1f'], ['0.9', '#2b2d31'], ['1', '#0d0e10']].forEach(function (st) { rg.appendChild(el('stop', { offset: st[0], 'stop-color': st[1] })); });
    var cg = el('linearGradient', { id: 'jfCap', x1: '0', y1: '0', x2: '1', y2: '0' });
    [['0', '#7b7f85'], ['0.35', '#f4f5f6'], ['0.6', '#c9ccd0'], ['1', '#6e7277']].forEach(function (st) { cg.appendChild(el('stop', { offset: st[0], 'stop-color': st[1] })); });
    var bg = el('linearGradient', { id: 'jfBody', x1: '0', y1: '0', x2: '0', y2: '1' });
    [['0', '#2a2b2f'], ['0.08', '#1a1b1e'], ['1', '#101113']].forEach(function (st) { bg.appendChild(el('stop', { offset: st[0], 'stop-color': st[1] })); });
    [lg, rg, cg, bg].forEach(function (g) { defs.appendChild(g); }); svg.appendChild(defs);

    // what shows over the top edge: the knobs and the footswitches (with their coloured rings)
    var fsCols = ['#8b5cf6', '#22c55e', '#ef4444'];
    function knob(pos, w, h0) { svg.appendChild(el('rect', { x: X(pos) - w / 2, y: TOP - h0, width: w, height: h0 + 4, rx: 3, class: 'jfknob' })); svg.appendChild(el('rect', { x: X(pos) - w / 2 + 3, y: TOP - h0 + 2, width: w - 6, height: 3, rx: 1.5, class: 'jfknobtop' })); }
    function fsw(pos, col, base) {
      base = base || TOP;
      svg.appendChild(el('rect', { x: X(pos) - 11, y: base - 30, width: 22, height: 20, rx: 2, fill: 'url(#jfCap)', class: 'jfcap' }));
      svg.appendChild(el('rect', { x: X(pos) - 16, y: base - 12, width: 32, height: 9, rx: 1, fill: 'url(#jfCap)', class: 'jfcap' }));
      svg.appendChild(el('rect', { x: X(pos) - 24, y: base - 5, width: 48, height: 5, rx: 2.5, fill: col, class: 'jfring' }));
    }
    var front = side === 'back' ? null : side === 'left' ? function (y) { return y; } : function (y) { return 660 - y; };
    if (side === 'back') {
      [104].forEach(function (p) { knob(p, 30, 22); });
      [305].forEach(function (p) { knob(p, 40, 20); });
      [776, 640, 503].forEach(function (p) { knob(p, 34, 26); });
      [820, 460, 100].forEach(function (p, i) { fsw(p, fsCols[i]); });
    } else {
      knob(front(95), 40, 20); knob(front(165), 30, 22); knob(front(232), 40, 20); knob(front(350), 34, 26);
    }
    // the edge itself: the main body, and on the sides the raised footswitch plate at the front
    if (!front) svg.appendChild(el('rect', { x: M, y: TOP, width: L, height: BOT - TOP, rx: 6, fill: 'url(#jfBody)', class: 'jfedge' }));
    else {
      var fx = X(front(660)), sx = X(front(417)), dir = fx < sx ? 1 : -1, bx = X(front(0));
      svg.appendChild(el('path', { d: 'M' + fx + ' ' + (BOT - 6) + ' V' + (TOP + 26) + ' L' + (fx + dir * 44) + ' ' + (TOP - 10) + ' H' + (sx - dir * 6) + ' L' + sx + ' ' + TOP +
        ' H' + (bx - dir * 6) + ' Q' + bx + ' ' + TOP + ' ' + bx + ' ' + (TOP + 6) + ' V' + (BOT - 6) + ' Q' + bx + ' ' + BOT + ' ' + (bx - dir * 6) + ' ' + BOT + ' H' + (fx + dir * 6) + ' Q' + fx + ' ' + BOT + ' ' + fx + ' ' + (BOT - 6) + ' Z',
        fill: 'url(#jfBody)', class: 'jfedge' }));
      fsw(front(555), fsCols[side === 'left' ? 0 : 2], TOP - 10);
    }
    if (false) {
      var a = X(Math.min(front(417), front(660))), b = X(Math.max(front(417), front(660)));
      // the footswitch plate stands a little higher, with its own top edge
      svg.appendChild(el('path', { d: 'M' + a + ' ' + (TOP + 30) + ' V' + (TOP - 2) + ' Q' + a + ' ' + (TOP - 8) + ' ' + (a + 6) + ' ' + (TOP - 8) + ' H' + (b - 6) + ' Q' + b + ' ' + (TOP - 8) + ' ' + b + ' ' + (TOP - 2) + ' V' + (TOP + 30), fill: 'url(#jfBody)', class: 'jfplate' }));
      svg.appendChild(el('line', { x1: a + 2, y1: TOP + 30, x2: b - 2, y2: TOP + 30, class: 'jfseam' }));
    }
    [M + 22, M + L - 22].forEach(function (x) { svg.appendChild(el('rect', { x: x - 16, y: BOT - 2, width: 32, height: 8, rx: 3, class: 'jffoot' })); });

    function hex(r) { var pts = []; for (var q = 0; q < 6; q++) { var t = (q * 60 + 30) * Math.PI / 180; pts.push((r * Math.cos(t)).toFixed(2) + ',' + (r * Math.sin(t)).toFixed(2)); } return pts.join(' '); }
    var groups = side === 'back' ? [[1, 2, 'INPUT'], [3, 4, 'OUTPUT BAL/UNBAL']] : side === 'right' ? [[1, 2, 'RETURN/AUX IN']] : side === 'left' ? [[0, 1, 'MIDI']] : [];
    function inGroup(k) { return groups.some(function (g) { return k >= g[0] && k <= g[1]; }); }
    d.items.forEach(function (it, k) {
      var cx = X(e.pos[k]);
      var g = el('g', { transform: 'translate(' + cx.toFixed(1) + ' ' + cy + ')' });
      if (it[0] === 'jack') {
        // 1/4" jack: a bevelled black plastic spacer against the chassis and the silver hex nut on it
        g.appendChild(el('circle', { r: 24, class: 'jfspacer' }));
        g.appendChild(el('circle', { r: 22, class: 'jfspacertop' }));
        // as on the real one: just the plain hex nut, the end of the bushing and the hole
        g.appendChild(el('polygon', { points: hex(20), class: 'jfhex' }));
        g.appendChild(el('circle', { r: 11.5, class: 'jfbush' }));
        g.appendChild(el('circle', { r: 7.5, class: 'jfhole' }));
      } else if (it[0] === 'din') {
        // 5-pin DIN socket (female), all black plastic: a round body, the key notch at the top, five holes in a half circle
        g.appendChild(el('circle', { r: 22, class: 'jfdinbody' }));
        g.appendChild(el('circle', { r: 15.5, class: 'jfdinface' }));
        g.appendChild(el('rect', { x: -2.4, y: -16.5, width: 4.8, height: 5.5, rx: 1, class: 'jfdinnotch' }));
        [180, 135, 90, 45, 0].forEach(function (a) { var t = a * Math.PI / 180; g.appendChild(el('circle', { cx: 8.5 * Math.cos(t), cy: 1 + 8.5 * Math.sin(t), r: 2, class: 'jfdinhole' })); });
      } else if (it[0] === 'usb') {
        g.appendChild(el('path', { d: 'M-10 -6 L-6 -10 H6 L10 -6 V10 H-10 Z', class: 'jfusbshell' }));
        g.appendChild(el('path', { d: 'M-7.5 -4.5 L-4.5 -7.5 H4.5 L7.5 -4.5 V7.5 H-7.5 Z', class: 'jfhole' }));
        g.appendChild(el('rect', { x: -4, y: -3.5, width: 8, height: 7, rx: 0.8, class: 'jftongue' }));
      } else if (it[0] === 'dc') {
        g.appendChild(el('circle', { r: 12, class: 'jfwasher' }));
        g.appendChild(el('circle', { r: 8.5, class: 'jfhole' }));
        g.appendChild(el('circle', { r: 2.6, class: 'jfpin' }));
      } else {
        g.appendChild(el('rect', { x: -9, y: -14, width: 18, height: 28, rx: 3, class: 'jfusbshell' }));
        g.appendChild(el('rect', { x: -6, y: -11, width: 12, height: 22, rx: 2, class: 'jfbutton' }));
        g.appendChild(el('line', { x1: -3, y1: -6, x2: 3, y2: -6, class: 'jfmark' }));
      }
      svg.appendChild(g);
      // the markings printed under each jack
      var words = it[1].replace('SEND STEREO', 'SEND\nSTEREO').replace('RETURN/AUX IN ', '').replace('MIDI ', '').replace('EXP 1/2 · ', 'EXP 1/2\n').replace('INPUT ', '').replace('OUTPUT ', '').replace('DC IN 9V 3A', 'DC IN\n9VDC 3A').replace('PHONES', '🎧').replace('POWER', '•').split('\n');
      words.forEach(function (w, j) { svg.appendChild(el('text', { x: cx, y: cy - 34 - (words.length - 1 - j) * 11, class: 'jftext' + ((j === 0 && words.length > 1) || (words.length === 1 && !inGroup(k)) ? ' big' : '') }, w)); });
    });
    // group markings over INPUT, OUTPUT, MIDI and the return pair
    groups.forEach(function (g) { var a = X(e.pos[g[0]]), b = X(e.pos[g[1]]);
      var m = (a + b) / 2, half = g[2].length * 2.7 + 5, y = cy - 52;
      svg.appendChild(el('text', { x: m, y: y + 4, class: 'jftext grp' }, g[2]));
      svg.appendChild(el('line', { x1: a - 28, y1: y, x2: m - half, y2: y, class: 'jfline' })); svg.appendChild(el('line', { x1: m + half, y1: y, x2: b + 28, y2: y, class: 'jfline' })); });
    var list = h('dl', { class: 'jacklist' });
    d.items.forEach(function (it) { list.appendChild(h('dt', null, it[1])); list.appendChild(h('dd', null, it[2])); });
    var tabs = h('div', { class: 'seg', style: 'margin-bottom:10px' }, ['left', 'back', 'right'].map(function (k) {
      return h('button', { class: k === side ? 'on' : '', onclick: function () { w.remove(); jackSheet(k); } }, k === 'back' ? 'Back' : k === 'left' ? 'Left' : 'Right');
    }));
    var note = h('p', { class: 'muted small', style: 'margin:0 0 8px' }, side === 'back' ? 'Seen from behind, like in the manual.' : side === 'left' ? 'Seen from the left: the back is to the left, the footswitches to the right.' : 'Seen from the right: the footswitches are to the left, the back to the right.');
    var w = sheet('Jacks · ' + d.title, h('div', null, tabs, note, svg, list));
  }
  function looperCard() {
    var lp = function (k, fn) { return function () { fn(); S.looper.state = k; refreshLooper(); }; };
    var looperState = { rec: 'Recording', dub: 'Overdubbing', play: 'Playing', stop: 'Stopped', once: 'Playing once' }[S.looper.state] || 'Ready';
    return h('div', { class: 'card looper' + (looperOk() ? '' : ' off'), id: 'looperCard' },
        h('div', { class: 'row nowrap' }, h('h3', { style: 'margin:0', class: 'grow' }, 'Looper'),
          h('span', { class: 'lstate ' + (S.looper.state || ''), id: 'looperState' }, looperState)),
        h('div', { class: 'ltransport' },
          lbtn('rec', 'Record', 'Record (CC 60 = 127)', lp('rec', function () { cc(CC.LOOPER_REC, 127); })),
          lbtn('dub', 'Overdub', 'Overdub (CC 60 = 0)', lp('dub', function () { cc(CC.LOOPER_REC, 0); })),
          lbtn('play', 'Play', 'Play (CC 61 = 127)', lp('play', function () { cc(CC.LOOPER_PLAY, 127); })),
          lbtn('stop', 'Stop', 'Stop (CC 61 = 0)', lp('stop', function () { cc(CC.LOOPER_PLAY, 0); })),
          lbtn('once', 'Once', 'Play once (CC 62)', lp('once', function () { cc(CC.LOOPER_ONCE, 127); })),
          lbtn('undo', 'Undo', 'Undo / redo (CC 63)', function () { cc(CC.LOOPER_UNDO, 127); }),
          ltoggle('rev', 'Reverse', S.looper.rev, function (on) { S.looper.rev = on; cc(CC.LOOPER_REV, on ? 127 : 0); }),
          ltoggle('half', 'Half', S.looper.half, function (on) { S.looper.half = on; cc(CC.LOOPER_HALF, on ? 127 : 0); })),
        looperOk() ? null : h('p', { class: 'muted small', style: 'margin:8px 0 0' }, S.midi.connected && hasLooper() === null ? 'Checking the preset for a Looper block…' : 'Add a Looper block to the preset to use it.'));
  }
  /** Re-draws only the looper card (when the pedal's preset changes), not the whole page. */
  function refreshLooperCard() {
    var old = $('looperCard'); if (old && old.parentNode) old.parentNode.replaceChild(looperCard(), old);
  }
  /** Whether the current preset has a Looper block: true / false, or null when the app can't tell. */
  function hasLooper() {
    if (L.conn && L.p && L.p.dsps) return L.p.dsps.some(function (d) { return d.slots.some(function (x) { return x.model != null && (x.kind === 7 || (x.kind === 6 && LV.Catalog.model(x.model).cat === 15)); }); });
    var inf = S.preset != null ? SETINFO[S.preset] : null;
    if (inf && inf.blocks) return inf.blocks.some(function (b) { return /looper/i.test(b.n || ''); });
    return null;
  }
  function looperOk() { return S.midi.connected && (hasLooper() === true || (hasLooper() === null && !(liveAvailable() && pedalPresent()))); }
  function lbtn(kind, text, title, fn) {
    return h('button', { class: 'lb ' + kind + (S.looper.state === kind ? ' on' : ''), 'data-k': kind, disabled: !looperOk(), title: title, onclick: function () { buzz(); fn(); } }, ico(kind), h('span', null, text));
  }
  function ltoggle(kind, text, on, fn) {
    var b = h('button', { class: 'lb tog ' + kind + (on ? ' on' : ''), disabled: !looperOk(), title: text,
      onclick: function () { var v = !b.classList.contains('on'); b.classList.toggle('on', v); fn(v); } }, ico(kind), h('span', null, text));
    return b;
  }
  function refreshLooper() {
    document.querySelectorAll('#looperCard .lb[data-k]').forEach(function (b) { b.classList.toggle('on', b.dataset.k === S.looper.state); });
    var st = $('looperState');
    if (st) { st.textContent = { rec: 'Recording', dub: 'Overdubbing', play: 'Playing', stop: 'Stopped', once: 'Playing once' }[S.looper.state] || 'Ready'; st.className = 'lstate ' + (S.looper.state || ''); }
  }
  /** The current bank's presets as big buttons, with the bank arrows (like the pedal's preset list). */
  function bankGrid(conn) {
    var per = perBank(), nb = Math.ceil(count() / per);
    if (S.viewBank == null || S.viewBankFor !== S.preset) { S.viewBank = S.preset != null ? Math.floor(S.preset / per) : 0; S.viewBankFor = S.preset; }
    var box = h('div', { class: 'bankgrid', id: 'bankGrid' });
    function draw() {
      box.innerHTML = '';
      var b = S.viewBank;
      box.appendChild(h('button', { class: 'icon', title: 'Previous bank', onclick: function () { S.viewBank = (b - 1 + nb) % nb; draw(); buzz(); } }, ico('prev')));
      var col = h('div', { class: 'bankcol' }, h('div', { class: 'bankno' }, 'BANK ' + pad(b + firstBank(), 2)));
      var row = h('div', { class: 'bankbtns' });
      for (var j = 0; j < per; j++) (function (sl) {
        if (sl >= count()) return;
        row.appendChild(h('button', { class: 'pbtn' + (S.preset === sl ? ' on' : ''), disabled: !conn && !(S.live && S.live.conn),
          onclick: function () { buzz(); selectPreset(sl); } },
          h('span', { class: 'pl' }, label(sl)), h('span', { class: 'pn' }, nameOf(sl) || '—')));
      })(b * per + j);
      col.appendChild(row); box.appendChild(col);
      box.appendChild(h('button', { class: 'icon', title: 'Next bank', onclick: function () { S.viewBank = (b + 1) % nb; draw(); buzz(); } }, ico('next')));
    }
    draw();
    box.__draw = draw;
    return box;
  }

  /** An expression pedal seen from the side: drag down to press the toe, up to rock back to the heel. */
  function expPedal(i, conn) {
    var NS = 'http://www.w3.org/2000/svg';
    function el(t, a) { var e = document.createElementNS(NS, t); Object.keys(a).forEach(function (k) { e.setAttribute(k, a[k]); }); return e; }
    // Side view of a real expression pedal: a base, a rocker in the middle, and the treadle hinged on top of it.
    var svg = el('svg', { viewBox: '0 0 140 90', class: 'exppedal' + (conn ? '' : ' off') });
    svg.appendChild(el('rect', { x: 6, y: 66, width: 128, height: 9, rx: 3, class: 'ebase' }));
    svg.appendChild(el('rect', { x: 10, y: 75, width: 12, height: 3, rx: 1.5, class: 'efoot' }));
    svg.appendChild(el('rect', { x: 118, y: 75, width: 12, height: 3, rx: 1.5, class: 'efoot' }));
    svg.appendChild(el('path', { d: 'M50 66 L62 46 H78 L90 66 Z', class: 'erocker' }));
    var tr = el('g', {});
    tr.appendChild(el('path', { d: 'M10 40 Q10 35 15 35 H125 Q130 35 130 40 V44 Q130 46 128 46 H12 Q10 46 10 44 Z', class: 'etread' }));
    tr.appendChild(el('rect', { x: 16, y: 31, width: 108, height: 5, rx: 2.5, class: 'epad' }));
    for (var k = 0; k < 9; k++) tr.appendChild(el('line', { x1: 26 + k * 11, y1: 32.5, x2: 26 + k * 11, y2: 34.5, class: 'egrip' }));
    svg.appendChild(tr);
    svg.appendChild(el('circle', { cx: 70, cy: 46, r: 4, class: 'epivot' }));
    svg.appendChild(el('circle', { cx: 70, cy: 46, r: 1.5, class: 'epin' }));
    var heel = el('text', { x: 26, y: 88, class: 'elbl' }); heel.textContent = 'HEEL'; svg.appendChild(heel);
    var toe = el('text', { x: 114, y: 88, class: 'elbl', 'text-anchor': 'end' }); toe.textContent = 'TOE'; svg.appendChild(toe);
    var pct = h('span', { class: 'expv' }), bar = h('i');
    function show() {
      var v = S.exp[i] / 127;
      tr.setAttribute('transform', 'rotate(' + (-12 + 24 * v).toFixed(2) + ' 70 46)'); // heel down … toe down, around the hinge in the middle
      pct.textContent = Math.round(v * 100) + '%'; bar.style.width = (v * 100) + '%';
    }
    var last = 0;
    function set(v, force) {
      v = Math.max(0, Math.min(127, Math.round(v)));
      if (v === S.exp[i] && !force) return;
      S.exp[i] = v; show();
      var now = performance.now();
      if (force || now - last > 15) { last = now; cc(i ? CC.EXP2 : CC.EXP1, v); }
      else { clearTimeout(svg._t); svg._t = setTimeout(function () { cc(i ? CC.EXP2 : CC.EXP1, S.exp[i]); }, 20); }
    }
    var drag = null;
    svg.addEventListener('pointerdown', function (e) { if (!S.midi.connected) return; e.preventDefault(); svg.setPointerCapture(e.pointerId); drag = { y: e.clientY, v: S.exp[i] }; });
    svg.addEventListener('pointermove', function (e) { if (drag) set(drag.v + (e.clientY - drag.y) * 127 / 90); });
    svg.addEventListener('pointerup', function () { drag = null; }); svg.addEventListener('pointercancel', function () { drag = null; });
    show();
    return h('div', { class: 'expcol' },
      h('div', { class: 'row nowrap', style: 'width:100%' }, h('b', { class: 'grow' }, 'EXP ' + (i + 1)), pct),
      svg, h('div', { class: 'ebar' }, bar),
      h('div', { class: 'row nowrap', style: 'gap:6px;width:100%' },
        h('button', { class: 'small grow', disabled: !conn, onclick: function () { buzz(); set(0, true); } }, 'Heel'),
        h('button', { class: 'small grow', disabled: !conn, onclick: function () { buzz(); set(64, true); } }, '½'),
        h('button', { class: 'small grow', disabled: !conn, onclick: function () { buzz(); set(127, true); } }, 'Toe')));
  }

  /** The beat light blinks along with the tempo while Direct is open. */
  var beatTimer = null;
  function beatLoop() {
    clearTimeout(beatTimer);
    if (S.page !== 'direct') return;
    var bt = $('beat'); if (bt) { bt.classList.add('on'); setTimeout(function () { bt.classList.remove('on'); }, 90); }
    beatTimer = setTimeout(beatLoop, 60000 / (S.clockIn || S.tempo));
  }

  /** A short tap on the phone's vibration motor, for buttons that are played. */
  function buzz() { if (PF.isAndroid && navigator.vibrate) try { navigator.vibrate(8); } catch (e) { } }

  function snapName(i) {
    var info = S.preset != null && SETINFO[S.preset];
    var n = info && info.snaps && info.snaps[i] && info.snaps[i].name;
    return n && !/^SNAPSHOT \d+$/i.test(n) ? n : String(i + 1);
  }
  function toggle(text, on, fn) {
    var b = h('button', { class: on ? 'on' : '', disabled: !S.midi.connected, onclick: function () { var v = !b.classList.contains('on'); b.classList.toggle('on', v); fn(v); } }, text);
    return b;
  }
  /**
   * A footswitch. The pedal gets a real press (127) and release (0), like its own switch.
   * Latching (default): each tap turns the switch's light on or off. Momentary: lit while held.
   * As on the pedal, any switch first leaves the tuner or All bypass.
   */
  function momentary(el, n, i) {
    var down = false;
    function lit() {
      var on = CFG.fsMode === 'momentary' ? down : !!S.fsOn[i];
      el.classList.toggle(el.tagName === 'BUTTON' ? 'on' : 'lit', on);
    }
    function press(e) {
      if (!S.midi.connected) return; if (e) e.preventDefault(); if (down) return;
      down = true; el.classList.add('down'); cc(n, 127); lit(); buzz();
    }
    function release() {
      if (!down) return; down = false; el.classList.remove('down'); cc(n, 0);
      if (S.tuner || S.bypassed) { S.tuner = false; S.bypassed = false; refreshDirect(); return; }
      if (CFG.fsMode !== 'momentary' && i != null) { S.fsOn[i] = !S.fsOn[i]; refreshDirect(); }
      lit();
    }
    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointerleave', release);
    el.addEventListener('pointercancel', release);
    el._press = press; el._release = release; el._lit = lit;
    lit();
  }
  function footswitch(i, f) {
    var ring = h('div', { class: 'ring', id: 'fs' + i, style: '--c:' + f.color, title: f.label + ' — footswitch ' + (i + 1) + ' (CC ' + (CC.FS1 + i) + ')' },
      h('div', { class: 'nut' }), h('div', { class: 'cap' }));
    momentary(ring, CC.FS1 + i, i);
    return h('div', { class: 'fs' }, ring);
  }
  /** A short line on the pedal's screen (a knob's name and value while it turns). */
  function lcdNote(text) {
    var l = document.querySelector('.bezel .lcd'); if (!l) return;
    var n = l.querySelector('.lcdnote'); if (!n) { n = h('div', { class: 'lcdnote' }); l.appendChild(n); }
    n.textContent = text; n.classList.add('on'); clearTimeout(lcdNote.t); lcdNote.t = setTimeout(function () { n.classList.remove('on'); }, 1200);
  }
  function knob(name, i) {
    var k = h('div', { class: 'k' }), v = h('div', { class: 'v' }, String(S.knobs[i]));
    var kn = h('div', { class: 'knob', title: name + ' (CC ' + (CC.KNOB1 + i) + ') — drag up/down, double-click for the middle' }, k);
    var el = h('div', { class: 'knobwrap' }, kn, h('span', { class: 'kl' }, name), v);
    function show() { k.style.setProperty('--rot', ((S.knobs[i] / 127) * 270 - 135) + 'deg'); v.textContent = S.knobs[i]; }
    var last = 0;
    function set(val) {
      val = Math.max(0, Math.min(127, Math.round(val)));
      if (val === S.knobs[i]) return;
      S.knobs[i] = val; show(); lcdNote(name + '  ' + val);
      var now = performance.now();
      if (now - last > 15) { last = now; if (S.midi.connected) cc(CC.KNOB1 + i, val); }
      else { clearTimeout(el._t); el._t = setTimeout(function () { if (S.midi.connected) cc(CC.KNOB1 + i, S.knobs[i]); }, 20); }
    }
    var startY = 0, startV = 0, drag = false;
    kn.addEventListener('pointerdown', function (e) { drag = true; startY = e.clientY; startV = S.knobs[i]; kn.setPointerCapture(e.pointerId); });
    kn.addEventListener('pointermove', function (e) { if (drag) set(startV + (startY - e.clientY) * 0.6); });
    kn.addEventListener('pointerup', function () { drag = false; });
    kn.addEventListener('wheel', function (e) { e.preventDefault(); set(S.knobs[i] + (e.deltaY < 0 ? 2 : -2)); }, { passive: false });
    kn.addEventListener('dblclick', function () { set(64); });
    show();
    return el;
  }
  function fork() {
    return h('span', { class: 'fork', html: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 3l9 9M9 3l7 7M12.5 10.5l6.5 9"/><circle cx="19.5" cy="20" r="1.3" fill="currentColor"/></svg>' });
  }
  function refreshDirect() {
    renderStatus();
    var lcd = $('lcd'); if (!lcd) return;
    lcd.className = 'lcd' + (S.tuner ? ' tuner' : S.bypassed ? ' bypass' : '');
    lcd.innerHTML = '';
    var fs = CFG.fs, inf = infoOf(S.preset);
    if (S.tuner) {
      // The pedal's tuner screen while it waits for a note. The app can't show the note itself:
      // the pitch is only shown on the pedal, it isn't sent over MIDI.
      add(lcd, [
        h('div', { class: 'tn-note' }, h('span', null, '›'), h('b', null, ''), h('span', null, '‹')),
        h('div', { class: 'tn-strobe' }),
        h('div', { class: 'tn-sep' }),
        h('div', { class: 'tn-title' }, fork(), 'Tuner'),
        h('div', { class: 'tn-params' }, [['Mute', 'Output', 0], ['440 Hz', 'Refrnc', .5], ['Strobe', 'Type', 1]].map(function (p) {
          return h('div', null, h('span', { class: 'v' }, p[0]), h('i', { style: '--p:' + p[2] }), h('span', { class: 'n' }, p[1]));
        }))
      ]);
    } else if (S.bypassed) {
      add(lcd, h('div', { class: 'bp' },
        h('span', { class: 'bp-icon', html: '<svg viewBox="0 0 48 42" width="64" height="56"><path d="M24 3L45 39H3Z" fill="none" stroke="#f5e93a" stroke-width="4" stroke-linejoin="round"/><path d="M24 15v12" stroke="#f5e93a" stroke-width="4.5" stroke-linecap="round"/><circle cx="24" cy="33" r="2.6" fill="#f5e93a"/></svg>' }),
        h('div', null, h('b', null, 'DSP Bypass!'), h('b', null, 'Press any switch'))));
    } else {
      var snapName = inf && S.snapshot != null && inf.snaps[S.snapshot] ? inf.snaps[S.snapshot].name : null;
      var chain = inf ? inf.blocks.slice(0, 9) : null;
      add(lcd, [
        h('div', { class: 'snapicon', title: snapName || 'Snapshot' }, S.snapshot != null ? String(S.snapshot + 1) : '–'),
        h('div', { class: 'pn' }, label(S.preset)),
        h('div', { class: 'pname' }, S.preset == null ? (S.midi.connected ? 'Pick a preset' : '') : (nameOf(S.preset) || 'Preset ' + label(S.preset))),
        snapName ? h('div', { class: 'snapname' }, snapName) : null,
        h('div', { class: 'chainline' }, chain ? chain.map(function (b) { return h('i', { title: b.n, style: 'background:' + b.c }); }) : [h('i'), h('i'), h('i'), h('i'), h('i')]),
        h('div', { class: 'fsl' }, [0, 1, 2].map(function (i) {
          var lab = inf && inf.fs[i] ? inf.fs[i].label : (inf ? '' : fs[i].label);
          return h('div', { style: 'color:' + fs[i].color }, h('span', null, lab || ' '), h('b', { class: S.fsOn[i] ? 'on' : '', style: 'border-color:' + fs[i].color }));
        }))
      ]);
    }
    [0, 1, 2, 3, 4].forEach(function (i) { var r = $('fs' + i); if (r && r._lit) r._lit(); });
    var info = $('panelinfo');
    if (info) info.textContent = S.bypassed ? 'ALL BYPASS' : S.midi.connected ? 'MIDI ch ' + CFG.ch + (S.snapshot != null ? ' · snapshot ' + (S.snapshot + 1) : '') : 'not connected';
    var t = $('tunerBtn'); if (t) t.classList.toggle('on', S.tuner);
    var b = $('bypassBtn'); if (b) b.classList.toggle('on', S.bypassed);
    var tt = $('tempoTxt'); if (tt) tt.textContent = S.tempo.toFixed(1);
    var bg = $('bankGrid'); if (bg && bg.__draw) { if (S.viewBankFor !== S.preset) { S.viewBank = S.preset != null ? Math.floor(S.preset / perBank()) : S.viewBank; S.viewBankFor = S.preset; } bg.__draw(); }
    document.querySelectorAll('.snapseg button').forEach(function (b, i) { b.classList.toggle('on', S.snapshot === i); });
  }
  function tap() {
    if (!cc(CC.TAP, 127)) return;
    var now = performance.now();
    S.taps = S.taps.filter(function (t) { return now - t < 2500; });
    S.taps.push(now);
    if (S.taps.length >= 2) {
      var d = (S.taps[S.taps.length - 1] - S.taps[0]) / (S.taps.length - 1);
      setTempo(60000 / d);
    }
    beatLoop();
    ['tapBtn', 'tapBtn2'].forEach(function (id) { var tb = $(id); if (tb) { tb.classList.add('lit'); setTimeout(function () { tb.classList.remove('lit'); }, 120); } });
  }
  function setTempo(bpm) {
    if (!isFinite(bpm)) return;
    S.tempo = Math.max(30, Math.min(240, Math.round(bpm * 10) / 10));
    if (S.clockOut) S.midi.clockSet(S.tempo);
    refreshDirect();
  }

  document.addEventListener('keydown', function (e) {
    if (S.page !== 'direct' || e.ctrlKey || e.metaKey || e.altKey || !S.midi.connected) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) return;
    var k = e.key;
    if (k >= '1' && k <= '3') { var r = $('fs' + (+k - 1)); if (r && r._press) r._press(e); return; }
    if (k === 'ArrowLeft') { e.preventDefault(); stepPreset(-1); }
    else if (k === 'ArrowRight') { e.preventDefault(); stepPreset(1); }
    else if (k === 'ArrowUp') { e.preventDefault(); selectSnapshot(8); }
    else if (k === 'ArrowDown') { e.preventDefault(); selectSnapshot(9); }
    else if (k === 't' || k === 'T') tap();
    else if (k === 'u' || k === 'U') { S.tuner = !S.tuner; cc(CC.TUNER, 127); refreshDirect(); }
    else if (k === 'v' || k === 'V') cc(CC.VIEW, 127);
  });
  document.addEventListener('keyup', function (e) {
    if (e.key >= '1' && e.key <= '3') { var r = $('fs' + (+e.key - 1)); if (r && r._release) r._release(); }
  });

  // ---------------------------------------------------------------- Presets
  function pagePresets() {
    var page = h('div', { class: 'page' }, notConnectedNote());
    if (L.busy) add(page, h('div', { class: 'card lvwait' }, h('span', { class: 'spin' }), h('span', null, 'Working on the pedal…')));
    var more = h('button', { class: 'icon', title: 'More', onclick: function () {
      popMenu(more, [
        ['Take names from a setlist (.hls)…', function () { openFile('names'); }],
        ['Export the list as text', exportNames],
        ['Forget all names…', async function () {
          if (await ask('Forget all preset names and what the setlist said about them?', { ok: 'Forget', danger: true })) {
            CFG.names = null; saveSettings(); SETINFO = {}; try { localStorage.removeItem(INFO_KEY); } catch (e) { } drawBanks();
          }
        }]]);
    } }, '⋮');
    var favs = (CFG.favs || []).length;
    add(page, h('div', { class: 'card lvbar' },
      h('div', { class: 'row nowrap' },
        h('input', { type: 'search', placeholder: 'Find a preset…', value: S.filter, class: 'grow', style: 'min-width:0',
          oninput: function () { S.filter = this.value; drawBanks(); } }),
        h('button', { class: 'small' + (S.favOnly ? ' on' : ''), title: 'Only the presets you starred', onclick: function () { S.favOnly = !S.favOnly; render(); } }, ico('star'), favs ? ' ' + favs : ''),
        h('button', { class: 'small', title: 'Show the current preset', disabled: S.preset == null, onclick: function () { var c = document.querySelector('.pr.cur'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, '◎'),
        PF.Pedal.available() ? h('button', { class: 'small', title: 'Read the names from the pedal', onclick: readNames }, '⟳') : null,
        more),
      h('p', { class: 'muted small', style: 'margin:6px 0 0' }, 'Tap to switch · ⋯ more' + (liveAvailable() ? ' · hold and drag to move' : '') + ' · ★ favourite · ◎ current preset' + (PF.Pedal.available() ? ' · ⟳ read names from the pedal' : ''))));
    var banks = h('div', { class: 'banks', id: 'banks' });
    add(page, banks);
    setTimeout(function () { drawBanks(); var c = document.querySelector('.pr.cur'); if (c) c.scrollIntoView({ block: 'center' }); }, 0);
    return page;
  }
  // copy, move, swap and empty presets on the pedal (over the live connection)
  function isEmptySlot(s) { var n = nameOf(s); return !n || /^new preset$/i.test(n.trim()); }
  async function ensureLive() {
    if (L.conn) return true;
    if (!liveAvailable()) { toast('This works in the Android app, with the pedal on USB.', 'err'); return false; }
    if (!pedalPresent()) { toast('Connect the HX Stomp with a USB cable first', 'err'); return false; }
    await liveConnect();
    return L.conn;
  }
  async function okToLeave() {
    return !L.dirty || await ask('The preset on the pedal has unsaved changes. Continue and lose them?', { ok: 'Continue', danger: true });
  }
  async function pickTarget(verb, src) {
    var t = await ask(verb + ' ' + label(src) + ' ' + (nameOf(src) || '') + ' to which preset? (for example ' + label((src + 1) % count()) + ')', { input: '', max: 4, ok: 'Next' });
    if (t == null) return null;
    var to = parseLabel(t);
    if (to == null) { toast('Don\'t know preset ' + t, 'err'); return null; }
    if (to === src) { toast('That\'s the same preset', 'err'); return null; }
    return to;
  }
  async function refreshNamesFromPedal() {
    var list = await lv('list', {}, { dirty: false });
    if (Array.isArray(list)) { var n = names(); list.forEach(function (p) { if (p.slot < n.length) n[p.slot] = p.name; }); saveSettings(); }
    drawBanks(); refreshDirect();
  }
  /** Copies (or moves) a preset: load it on the pedal, save it in the other place (and empty the first). */
  async function presetCopy(src, move, to) {
    var dst = to != null ? to : await pickTarget(move ? 'Move' : 'Copy', src); if (dst == null) return;
    if (!isEmptySlot(dst) && !await ask(label(dst) + ' "' + nameOf(dst) + '" will be replaced.', { ok: 'Replace', danger: true })) return;
    if (!await ensureLive() || !await okToLeave()) return;
    var was = L.info ? L.info.index : null, name = nameOf(src) || 'New Preset';
    toast((move ? 'Moving ' : 'Copying ') + label(src) + ' to ' + label(dst) + '…');
    if (!await lv('select', { bank: 0, index: src }, { busy: true, clean: true })) return;
    if (!await lv('save', { bank: 0, index: dst, name: name }, { busy: true, clean: true })) return;
    if (move) await lv('clear', { bank: 0, index: src }, { busy: true, dirty: false });
    var back = move ? dst : was;
    if (back != null && back !== (L.info && L.info.index)) await lv('select', { bank: 0, index: back }, { busy: true, clean: true });
    S.preset = L.info ? L.info.index : S.preset;
    await refreshNamesFromPedal();
    toast((move ? 'Moved to ' : 'Copied to ') + label(dst));
  }
  /** Swaps two presets, through an empty place. */
  async function presetSwap(a, to) {
    var b = to != null ? to : await pickTarget('Swap', a); if (b == null) return;
    var temp = -1; for (var i = count() - 1; i >= 0; i--) if (i !== a && i !== b && isEmptySlot(i)) { temp = i; break; }
    if (temp < 0) { toast('Swapping needs one empty preset to pass through. Delete one first.', 'err'); return; }
    if (!await ensureLive() || !await okToLeave()) return;
    var was = L.info ? L.info.index : null, na = nameOf(a) || 'New Preset', nb = nameOf(b) || 'New Preset';
    toast('Swapping ' + label(a) + ' and ' + label(b) + ' (through ' + label(temp) + ')…');
    var steps = [['select', { index: a }], ['save', { index: temp, name: na }], ['select', { index: b }], ['save', { index: a, name: nb }],
      ['select', { index: temp }], ['save', { index: b, name: na }], ['clear', { index: temp }]];
    for (var k = 0; k < steps.length; k++) {
      var arg = steps[k][1]; arg.bank = 0;
      if (!await lv(steps[k][0], arg, { busy: true, clean: true })) { await refreshNamesFromPedal(); return; }
    }
    if (was != null) await lv('select', { bank: 0, index: was === a ? b : was === b ? a : was }, { busy: true, clean: true });
    S.preset = L.info ? L.info.index : S.preset;
    await refreshNamesFromPedal();
    toast('Swapped ' + label(a) + ' and ' + label(b));
  }
  async function presetClear(s) {
    if (!await ask('Delete ' + label(s) + ' "' + (nameOf(s) || '') + '" on the pedal? It becomes an empty New Preset. This can\'t be undone.', { ok: 'Delete', danger: true })) return;
    if (!await ensureLive()) return;
    if (await lv('clear', { bank: 0, index: s }, { busy: true, dirty: false })) {
      if (L.info && L.info.index === s) await lv('read', {}, { busy: true, dirty: false });
      await refreshNamesFromPedal(); toast('Deleted ' + label(s));
    }
  }
  async function presetDuplicate(s) {
    var to = -1; for (var i = s + 1; i < count() + s; i++) { var j = i % count(); if (isEmptySlot(j)) { to = j; break; } }
    if (to < 0) { toast('There\'s no empty preset to copy to', 'err'); return; }
    if (!await ensureLive() || !await okToLeave()) return;
    var was = L.info ? L.info.index : null;
    if (!await lv('select', { bank: 0, index: s }, { busy: true, clean: true })) return;
    if (!await lv('save', { bank: 0, index: to, name: nameOf(s) || 'New Preset' }, { busy: true, clean: true })) return;
    if (was != null && was !== s) await lv('select', { bank: 0, index: was }, { busy: true, clean: true });
    await refreshNamesFromPedal(); toast('Copied to ' + label(to) + ', the next empty preset');
  }
  async function presetRename(s) {
    if (!(liveAvailable() && pedalPresent())) return rename(s);
    var v = await ask('Name for preset ' + label(s) + ' on the pedal', { input: nameOf(s), max: 16, ok: 'Rename' });
    if (v == null) return;
    if (!await ensureLive()) return;
    if (await lv('rename', { bank: 0, index: s, name: v.slice(0, 16) }, { busy: true, dirty: false })) {
      names()[s] = v.slice(0, 16); saveSettings(); if (L.info && L.info.index === s) L.info.name = v.slice(0, 16); drawBanks(); refreshDirect();
    }
  }
  function presetMenu(anchor, s) {
    var onPedal = liveAvailable();
    popMenu(anchor, [
      onPedal ? ['Edit it on the pedal', function () { selectPreset(s); S.editorMode = 'live'; setPage('editor'); }] : null,
      ['Rename…', function () { presetRename(s); }],
      onPedal ? ['Copy to…', function () { presetCopy(s, false); }] : null,
      onPedal ? ['Duplicate to the next empty preset', function () { presetDuplicate(s); }] : null,
      onPedal ? ['Move to…', function () { presetCopy(s, true); }] : null,
      onPedal ? ['Swap with…', function () { presetSwap(s); }] : null,
      onPedal ? ['Delete…', function () { presetClear(s); }] : null]);
  }
  function isFav(s) { return (CFG.favs || []).indexOf(s) >= 0; }
  function toggleFav(s) {
    var f = CFG.favs || (CFG.favs = []), i = f.indexOf(s);
    if (i >= 0) f.splice(i, 1); else f.push(s);
    saveSettings();
  }
  function drawBanks() {
    var el = $('banks'); if (!el) return;
    el.innerHTML = '';
    var f = S.filter.trim().toLowerCase(), n = names(), per = perBank();
    for (var b = 0; b * per < count(); b++) {
      var rows = [], cur = false;
      for (var j = 0; j < per; j++) {
        var s = b * per + j; if (s >= count()) break;
        if (f && (n[s] || '').toLowerCase().indexOf(f) < 0 && label(s).toLowerCase().indexOf(f) < 0) continue;
        if (S.favOnly && !isFav(s)) continue;
        if (s === S.preset) cur = true;
        rows.push(presetRow(s));
      }
      if (rows.length) el.appendChild(h('div', { class: 'bank' + (cur ? ' curbank' : '') }, h('div', { class: 'bh' }, 'BANK ' + pad(b + firstBank(), 2)), rows));
    }
    if (!el.firstChild) el.appendChild(h('p', { class: 'muted' }, S.favOnly ? 'No starred presets yet. Tap ★ on a preset to star it.' : 'No preset matches.'));
  }
  function presetRow(s) {
    var inSet = S.set && S.set.presets[s] && !HLX.isEmptyPreset(S.set.presets[s]);
    var inf = SETINFO[s], live = S.live && S.live.conn;
    var row = h('div', { class: 'pr' + (S.preset === s ? ' cur' : ''), 'data-slot': s, 'data-drop': s, onclick: function () { if (row.__dragged) return; buzz(); selectPreset(s); } },
      h('span', { class: 'num' }, label(s)),
      h('span', { class: 'nmw' },
        h('span', { class: 'nm' + (nameOf(s) ? '' : ' muted') }, nameOf(s) || 'New Preset'),
        inf && inf.blocks && inf.blocks.length ? h('span', { class: 'dots' }, inf.blocks.slice(0, 10).map(function (x) { return h('i', { style: 'background:' + x.c + (x.on ? '' : ';opacity:.35'), title: x.n }); })) : null),
      h('button', { class: 'more', title: 'Rename, copy, move, delete…', onclick: function (e) { e.stopPropagation(); presetMenu(this, s); } }, '⋯'),
      h('button', { class: 'star' + (isFav(s) ? ' on' : ''), title: isFav(s) ? 'Unstar' : 'Star', onclick: function (e) { e.stopPropagation(); toggleFav(s); this.classList.toggle('on', isFav(s)); if (S.favOnly) drawBanks(); } }, ico('star')));
    // hold a preset and drop it on another: move, swap or copy (on the pedal)
    if (liveAvailable()) dragChip(row, function (t) { presetDropMenu(t, s, +t.dataset.drop); });
    return row;
  }
  function presetDropMenu(target, src, dst) {
    if (src === dst) return;
    var empty = isEmptySlot(dst), what = label(dst) + (empty ? '' : ' "' + (nameOf(dst) || '') + '"');
    popMenu(target, [
      [(empty ? 'Move to ' : 'Move here, replacing ') + what, function () { presetCopy(src, true, dst); }],
      empty ? null : ['Swap with ' + what, function () { presetSwap(src, dst); }],
      [(empty ? 'Copy to ' : 'Copy here, replacing ') + what, function () { presetCopy(src, false, dst); }]], { wide: true });
  }
  function refreshPresetMarks() {
    document.querySelectorAll('.pr').forEach(function (r) { r.classList.toggle('cur', +r.dataset.slot === S.preset); });
    renderStatus();
  }
  async function rename(s) {
    var v = await ask('Name for preset ' + label(s), { input: nameOf(s), max: 16, ok: 'Rename' });
    if (v === null) return;
    names()[s] = v.slice(0, 16); saveSettings(); drawBanks(); refreshDirect();
  }
  async function readNames() {
    try {
      toast('Reading presets from the pedal…');
      var list = await PF.Pedal.presets(), n = names();
      list.forEach(function (p) { if (p.slot < n.length) n[p.slot] = p.name; });
      saveSettings(); drawBanks(); refreshDirect();
      toast('Read ' + list.length + ' preset names');
    } catch (e) { errToast(e); }
  }
  function exportNames() {
    var txt = names().map(function (n, i) { return label(i) + '\t' + (n || ''); }).join('\n') + '\n';
    PF.saveFile(new Blob([txt], { type: 'text/plain' }), 'hx-stomp-presets.txt').catch(errToast);
  }

  // ---------------------------------------------------------------- files
  var fileMode = 'editor';
  function openFile(mode) { fileMode = mode; var i = $('fileinput'); i.value = ''; i.click(); }
  $('fileinput').addEventListener('change', function () { if (this.files[0]) loadFile(this.files[0], fileMode); });
  async function loadFile(file, mode) {
    try {
      var r = await HLX.open(file);
      if (r.kind === 'setlist') {
        S.set = r;
        if (mode === 'names' || mode === 'editor') {
          var n = names();
          r.presets.forEach(function (p, i) { if (i < n.length) n[i] = HLX.isEmptyPreset(p) ? '' : HLX.presetName(p); });
          saveSettings(); storeSetlistInfo(r.presets); syncFootswitches(); refreshDirect();
          toast('Setlist "' + file.name + '": ' + r.presets.length + ' presets — names, snapshots and footswitches updated');
        }
        if (S.page === 'presets') drawBanks(); else if (mode === 'editor') render();
        return;
      }
      if (mode === 'names') { toast('That is a single preset. Pick a setlist (.hls) for names.', 'err'); return; }
      openDoc({ fileName: file.name, doc: r.doc, preset: r.preset, fromSetlist: null });
    } catch (e) { errToast(e); }
  }
  function openDoc(d) {
    S.doc = d; S.dirty = false; S.block = null; S.blockDsp = 'dsp0';
    S.docOrig = HLX.stringify(d.doc);
    setPage('editor');
  }
  function openFromSetlist(i) {
    var p = S.set.presets[i];
    openDoc({ fileName: (HLX.presetName(p) || 'preset') + '.hlx', doc: HLX.presetDoc(p), preset: HLX.presetDoc(p).data || p, fromSetlist: i });
  }
  function changed() { S.dirty = true; var b = $('dirtyMark'); if (b) b.style.display = ''; }


  // ---------------------------------------------------------------- dragging blocks around (mouse, or hold then drag on a touch screen)
  function dragChip(el, onDrop, handle, locate) {
    var st = null, ghost = null, over = null, found = null;
    function cleanup() {
      if (st && st.timer) clearTimeout(st.timer);
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel); window.removeEventListener('touchmove', noScroll, { passive: false });
      if (ghost) ghost.remove();
      if (over) over.classList.remove('dropover');
      el.classList.remove('dragging');
      if (locate) locate(null);
      ghost = over = null; st = null;
    }
    function place(x, y) {
      var lift = el.classList.contains('tile');   // a block rides above the finger, so the drop marker stays visible
      ghost.style.left = (lift ? x - ghost.offsetWidth / 2 : st.ox != null ? (el.classList.contains('pr') ? st.lx : x - st.ox) : x - ghost.offsetWidth / 2) + 'px';
      ghost.style.top = (lift ? y - ghost.offsetHeight - 18 : st.oy != null ? y - st.oy : y - ghost.offsetHeight / 2) + 'px';
      var sc = el.closest('.chaintiles');
      if (sc) { var r = sc.getBoundingClientRect(); if (x < r.left + 36) sc.scrollLeft -= 12; else if (x > r.right - 36) sc.scrollLeft += 12; }
      var m = $('main');
      if (m) { var mr = m.getBoundingClientRect(); if (y < mr.top + 60) m.scrollTop -= 10; else if (y > mr.bottom - 120) m.scrollTop += 10; }
      if (locate) { found = locate(x, y, ghost); var fe = found && found.el; if (fe !== over) { if (over) over.classList.remove('dropover'); over = fe || null; if (over) over.classList.add('dropover'); } return; }
      var t = document.elementFromPoint(x, y); t = t && t.closest('[data-drop]');
      if (t === el) t = null;
      if (t !== over) { if (over) over.classList.remove('dropover'); over = t; if (over) over.classList.add('dropover'); }
    }
    function begin() {
      st.on = true;
      var er = el.getBoundingClientRect(); st.ox = st.x - er.left; st.oy = st.y - er.top; st.lx = er.left;
      ghost = el.cloneNode(true); ghost.classList.add('ghost'); ghost.classList.remove('sel');
      ghost.style.width = el.offsetWidth + 'px';
      document.body.appendChild(ghost);
      ghost.style.visibility = 'hidden';
      el.classList.add('dragging');
      if (st.touch && navigator.vibrate) try { navigator.vibrate(15); } catch (e) { }
      place(st.x, st.y);
      ghost.style.visibility = '';
    }
    function noScroll(e) { if (st && st.on) e.preventDefault(); }
    function onMove(e) {
      if (!st || e.pointerId !== st.id) return;
      if (!st.on) {
        var far = Math.abs(e.clientX - st.x) + Math.abs(e.clientY - st.y) > 8;
        if (!far) return;
        if (st.touch && !handle) { cleanup(); return; } // moving before the hold is a scroll
        begin();
      }
      st.x = e.clientX; st.y = e.clientY; place(e.clientX, e.clientY);
    }
    function onUp(e) {
      if (!st || e.pointerId !== st.id) return;
      var target = st.on ? (locate ? found : over) : null, dragged = st.on;
      found = null;
      cleanup();
      if (dragged) { el.__dragged = true; setTimeout(function () { el.__dragged = false; }, 300); }
      if (target) onDrop(target);
    }
    function onCancel() { cleanup(); }
    (handle || el).addEventListener('pointerdown', function (e) {
      if (e.button > 0 || st) return;
      if (handle) e.preventDefault();
      st = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false, touch: e.pointerType !== 'mouse' };
      window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel); window.addEventListener('touchmove', noScroll, { passive: false });
      if (handle) begin(); // the grip is only for dragging, so no hold is needed
      else if (st.touch) st.timer = setTimeout(function () { if (st && !st.on) begin(); }, 300);
    });
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    return el;
  }

  // ---------------------------------------------------------------- Live editing (on the pedal)
  var LV = window.HXLive;
  var L = S.live = { conn: false, busy: false, info: null, p: null, sel: null, picker: null, dirty: false, catLoaded: false, undo: [] };
  function liveAvailable() { return !!LV && LV.Link.available(); }
  function lvSlots() { return L.p && L.p.dsps && L.p.dsps[0] ? L.p.dsps[0].slots : []; }
  function lvSlot(n) { return lvSlots().filter(function (x) { return x.slot === n; })[0] || null; }
  function lvIsBlock(x) { return x && (x.kind === 6 || x.kind === 7); }
  function lvTake(r) { if (r && r.preset) { if (L.info && r.info && r.info.index !== L.info.index) { L.undo = []; L.snapBank = 'A'; } L.p = r.preset; L.info = r.info || L.info; if (L.sel != null && !lvSlot(L.sel)) L.sel = null; } }
  /**
   * Whether the pedal runs HXtra. The pedal reports the same firmware version either way, so the app looks at
   * what it sends: a model HX Edit doesn't know, or a block with settings HX Edit doesn't have (HXtra adds some).
   * Needs the model names from HX Edit; found once, it's remembered.
   */
  function lvDetectFirmware() {
    if (CFG.fw === 'stock' || CFG.fw === 'hxtra' || CFG.hxtraSeen || PF.isDemo || !LV.Catalog.data || !L.p || !L.p.dsps || CFG.model === 'xl') return;
    var hit = L.p.dsps.some(function (d) { return d.slots.some(function (x) {
      if (x.kind !== 6 || x.model == null) return false;
      var m = LV.Catalog.model(x.model);
      return !m.sym || (m.params && x.params && x.params.length - m.params.length >= 2);
    }); });
    if (!hit) return;
    CFG.hxtraSeen = true; saveSettings();
    toast('This pedal runs HXtra: snapshots 4–6 and NAM captures are on (change it under System)');
  }
  function lvRefresh() { lvDetectFirmware(); if (S.page === 'editor') render(); else if (S.page === 'direct') refreshLooperCard(); renderStatus(); }

  async function liveConnect(quiet) {
    if (L.busy) return;
    L.busy = true; lvRefresh();
    try {
      if (!L.catLoaded) { await LV.Catalog.load(); L.catLoaded = true; }
      lvTake(await LV.Link.open());
      L.conn = true; L.dirty = false; L.err = null; L.favs = null; L.globals = null; L.irs = null; L.irsAsked = false;
      // first time with a real pedal and no model names: show how to get them
      if (!PF.isDemo && !CFG.namesGuideSeen) LV.Catalog.load().then(function () { if (!LV.Catalog.data && !$('statusPop')) modelNamesGuide(); });
      if (L.info) { S.preset = L.info.index; }
      if (!quiet) toast('Connected to the pedal for live editing');
    } catch (e) { L.err = e.message || String(e); if (!quiet) errToast(e); }
    L.busy = false; lvRefresh();
    // the app uses the pedal's own MIDI channel
    if (L.conn) lv('settings', {}, { dirty: false }).then(function (g) { if (g && typeof g === 'object') { L.globals = g; syncChannel(); } });
  }
  /** Takes the MIDI base channel from the pedal's Global Settings (setting 9, 0–15). */
  function syncChannel() {
    var g = L.globals && L.globals[9]; if (!g) return;
    var ch = Math.round(g[1]) + 1;
    if (ch >= 1 && ch <= 16 && ch !== CFG.ch) { CFG.ch = ch; saveSettings(); toast('MIDI channel ' + ch + ', as set on the pedal'); render(); }
  }
  function liveDisconnect() { LV.Link.close(); }
  /** Runs one command on the pedal; [reread] = the reply carries the preset as it is now. */
  async function lv(op, args, opts) {
    opts = opts || {};
    if (!L.conn) { toast('Not connected to the pedal', 'err'); return null; }
    if (opts.busy) { L.busy = true; lvRefresh(); }
    try {
      var r = await LV.Link.cmd(op, args);
      lvTake(r);
      if (opts.dirty !== false) L.dirty = opts.clean ? false : true;
      return r;
    } catch (e) { errToast(e); return null; }
    finally { if (opts.busy) { L.busy = false; } if (opts.busy || opts.render) lvRefresh(); }
  }
  if (LV) LV.Link.onEvent(function (ev) {
    var x;
    if (ev.type === 'closed') {
      var was = L.conn; L.conn = false; L.busy = false;
      if (was && ev.reason) toast('Live editing stopped: ' + ev.reason, 'err');
      lvRefresh(); return;
    }
    if (ev.type === 'preset') { lvTake(ev); L.dirty = false; if (L.info) S.preset = L.info.index; lvRefresh(); return; }
    if (ev.type === 'bypass' && (x = lvSlot(ev.slot))) { x.on = ev.on; L.dirty = true; lvRefresh(); return; }
    if (ev.type === 'param' && (x = lvSlot(ev.slot))) {
      var arr = ev.paired ? x.pparams : x.params; if (!arr) return;
      var i = ev.extra ? arr.length - 1 : ev.param;
      if (i < 0 || i >= arr.length) return;
      arr[i] = ev.value; L.dirty = true;
      var el = document.getElementById('lp-' + ev.slot + '-' + (ev.paired ? 1 : 0) + '-' + i);
      if (el && el.__set) el.__set(ev.value[1]); else if (S.page === 'editor' && L.sel === ev.slot) render();
    }
  });

  // Values go out one at a time per control, always the newest one.
  var lvSending = {};
  function lvSendParam(slot, idx, tv, paired, extra) {
    var key = slot + '/' + (paired ? 1 : 0) + '/' + idx, q = lvSending[key];
    if (q) { q.next = tv; return; }
    q = lvSending[key] = { next: tv };
    (async function pump() {
      while (q.next) {
        var v = q.next; q.next = null;
        await lv('param', { slot: slot, index: idx, value: v, paired: !!paired, extra: !!extra });
      }
      delete lvSending[key];
    })();
  }

  // -------- shared controls: knobs, small menus

  /** A rotary knob like HX Edit's: drag up/right to turn it up, tap the value to type one, double-tap to reset. */
  function ctlKnob(o) {
    // o: { name, value, min, max, int, fmt(v), parse(text), def, onchange(v) }
    var lo = o.min, hi = o.max, v = o.value, R = 21, C = 28;
    function arc(frac) {
      var a0 = Math.PI * 0.75, a1 = a0 + Math.PI * 1.5 * frac;
      var x0 = C + R * Math.cos(a0), y0 = C + R * Math.sin(a0), x1 = C + R * Math.cos(a1), y1 = C + R * Math.sin(a1);
      return 'M' + x0.toFixed(2) + ' ' + y0.toFixed(2) + 'A' + R + ' ' + R + ' 0 ' + (frac > 2 / 3 ? 1 : 0) + ' 1 ' + x1.toFixed(2) + ' ' + y1.toFixed(2);
    }
    var NS = 'http://www.w3.org/2000/svg';
    function el(t, a) { var e = document.createElementNS(NS, t); Object.keys(a).forEach(function (k) { e.setAttribute(k, a[k]); }); return e; }
    var svg = el('svg', { viewBox: '0 0 56 56', class: 'kn' });
    // scale dots around the knob, like a hardware panel
    for (var t = 0; t <= 10; t++) {
      var a = Math.PI * 0.75 + Math.PI * 1.5 * t / 10;
      svg.appendChild(el('circle', { cx: (C + 26 * Math.cos(a)).toFixed(2), cy: (C + 26 * Math.sin(a)).toFixed(2), r: t % 5 ? 0.9 : 1.3, class: 'tick' }));
    }
    svg.appendChild(el('path', { d: arc(1), class: 'trk' }));
    var val = el('path', { d: arc(0), class: 'arc' }); svg.appendChild(val);
    svg.appendChild(el('circle', { cx: C, cy: C + 1.5, r: 16, class: 'shadow' }));
    svg.appendChild(el('circle', { cx: C, cy: C, r: 16, class: 'cap' }));
    svg.appendChild(el('circle', { cx: C, cy: C, r: 12.5, class: 'cap2' }));
    var ptr = el('line', { x1: C, y1: C - 4, x2: C, y2: C - 15, class: 'ptr' }); svg.appendChild(ptr);
    var out = h('button', { class: 'kv', title: 'Type a value' });
    function frac(x) { return hi > lo ? Math.min(1, Math.max(0, (x - lo) / (hi - lo))) : 0; }
    function draw() {
      var f = frac(v);
      val.setAttribute('d', f > 0.001 ? arc(f) : 'M0 0');
      ptr.setAttribute('transform', 'rotate(' + (-135 + 270 * f) + ' ' + C + ' ' + C + ')');
      out.textContent = o.fmt(v);
    }
    function set(x, send) {
      x = Math.min(hi, Math.max(lo, x)); if (o.int) x = Math.round(x);
      if (x === v) return; v = x; draw(); if (send) o.onchange(v);
    }
    var drag = null, lastTap = 0;
    svg.addEventListener('pointerdown', function (e) {
      e.preventDefault(); svg.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, v: v, moved: false };
      wrap.classList.add('turning');
    });
    svg.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var d = (e.clientX - drag.x) - (e.clientY - drag.y);
      if (Math.abs(d) > 3) drag.moved = true;
      if (drag.moved) set(drag.v + d * (hi - lo) / 220, true);
    });
    function end() {
      if (!drag) return;
      wrap.classList.remove('turning');
      if (!drag.moved) {
        var now = Date.now();
        if (now - lastTap < 350 && o.def != null) set(o.def, true);
        lastTap = now;
      }
      drag = null;
    }
    svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
    out.onclick = async function () {
      var t = await ask(o.name + ' (now ' + o.fmt(v) + ')', { input: o.fmt(v).replace(/[^\d.,+-]/g, ''), ok: 'Set' });
      if (t == null) return; var x = o.parse(t);
      if (x == null || isNaN(x)) { toast('Not a number', 'err'); return; }
      set(x, true);
    };
    var wrap = h('div', { class: 'kcell', title: o.title || o.name }, svg, h('div', { class: 'kname' }, o.name), out);
    wrap.__set = function (x) { v = x; draw(); };
    draw();
    return wrap;
  }
  /** A cell with a switch or a list in place of the knob, same size. */
  function toggleCell(name, on, onchange) {
    var b = h('button', { class: 'ktog' + (on ? ' on' : '') }, on ? 'ON' : 'OFF');
    b.onclick = function () { on = !on; b.classList.toggle('on', on); b.textContent = on ? 'ON' : 'OFF'; onchange(on); };
    var w = h('div', { class: 'kcell' }, h('div', { class: 'kbox' }, b), h('div', { class: 'kname' }, name), h('div', { class: 'kv dim' }, ''));
    w.__set = function (x) { on = !!x; b.classList.toggle('on', on); b.textContent = on ? 'ON' : 'OFF'; };
    return w;
  }
  /** A drop-down in the app's own look (the system's list doesn't follow the theme). options: [[value, label]] */
  function dropdown(o) {
    var b = h('button', { class: 'dropdown ' + (o.cls || ''), disabled: !!o.disabled, title: o.title || '' });
    function text() { var hit = o.options.filter(function (x) { return String(x[0]) === String(o.value); })[0]; b.textContent = ''; b.appendChild(h('span', { class: 'dv' }, hit ? hit[1] : (o.placeholder || '—'))); b.appendChild(h('span', { class: 'dcar' }, '▾')); }
    b.onclick = function () {
      popMenu(b, o.options.map(function (x) {
        return [x[1], function () { if (!o.keep) o.value = x[0]; text(); o.onchange(x[0]); }, false, String(x[0]) === String(o.value)];
      }), { wide: true });
    };
    b.__set = function (v) { o.value = v; text(); };
    text();
    return b;
  }
  function listCell(name, value, labels, base, onchange) {
    var s = dropdown({ cls: 'ksel', value: Math.round(value), options: labels.map(function (lab, k) { return [base + k, lab]; }), onchange: function (v) { onchange(+v); } });
    var w = h('div', { class: 'kcell wide' }, h('div', { class: 'kbox' }, s), h('div', { class: 'kname' }, name), h('div', { class: 'kv dim' }, ''));
    w.__set = function (x) { s.__set(Math.round(x)); };
    return w;
  }
  /** A small menu under a button. items: [label, action, disabled?] */
  function popMenu(anchor, items, opt) {
    opt = opt || {};
    var old = document.querySelector('.popmenu'); if (old) { old.remove(); if (old.__for === anchor) return; }
    var m = h('div', { class: 'popmenu' }, items.filter(Boolean).map(function (it) {
      return h('button', { class: it[3] ? 'cur' : '', disabled: !!it[2], onclick: function () { m.remove(); it[1](); } }, it[0]);
    }));
    m.__for = anchor;
    document.body.appendChild(m);
    var r = anchor.getBoundingClientRect(), below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    if (opt.wide) m.style.minWidth = r.width + 'px';
    var up = m.offsetHeight > below && above > below;
    m.style.maxHeight = Math.max(160, up ? above : below) + 'px';
    m.style.top = (up ? Math.max(8, r.top - 4 - Math.min(m.offsetHeight, above)) : r.bottom + 4) + 'px';
    m.style.left = Math.max(8, Math.min(window.innerWidth - m.offsetWidth - 8, opt.wide ? r.left : r.right - m.offsetWidth)) + 'px';
    var cur = m.querySelector('.cur'); if (cur) cur.scrollIntoView({ block: 'center' });
    setTimeout(function () {
      document.addEventListener('pointerdown', function close(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('pointerdown', close, true); } }, true);
    }, 0);
  }

  var CAT_ICON = {
    1: '<rect x="3" y="6" width="18" height="12" rx="1.5"/><circle cx="8" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="16" cy="12" r="1.2"/>',
    13: '<rect x="3" y="8" width="18" height="8" rx="1.5"/><circle cx="9" cy="12" r="1.2"/><circle cx="15" cy="12" r="1.2"/>',
    2: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><circle cx="12" cy="13" r="5"/><circle cx="12" cy="13" r="1.4"/>',
    16: '<path d="M3 12h3l2-6 3 12 3-9 2 3h5"/>',
    3: '<path d="M3 15l3-6h4l4 6h4l3-6"/>',
    4: '<path d="M4 18a8 8 0 0 1 16 0"/><path d="M12 18l4-6"/>',
    14: '<path d="M6 4v16M12 4v16M18 4v16"/><path d="M4 15h4M10 8h4M16 12h4" stroke-width="3"/>',
    8: '<path d="M2.5 12c2.4-6 5.1-6 7.5 0s5.1 6 7.5 0c.9-2.2 2-3.4 4-3.6"/>',
    9: '<path d="M5 6v12M10 8v8M15 10v4M20 11v2"/>',
    10: '<circle cx="5" cy="12" r="1.4"/><path d="M9 8a5 5 0 0 1 0 8M13 5a9 9 0 0 1 0 14M17 2.5a12.5 12.5 0 0 1 0 19"/>',
    7: '<path d="M8 19V5M5 8l3-3 3 3M16 5v14M13 16l3 3 3-3"/>',
    6: '<path d="M3 9h9c3 0 4 2 5 5l2 5"/>',
    11: '<path d="M4 18h16M6 18l12-8"/><circle cx="18" cy="10" r="1.5"/>',
    17: '<path d="M4 18h16V6z"/>',
    15: '<path d="M20 12a8 8 0 1 1-3-6.2"/><path d="M17 2.5V6h3.5"/>',
    12: '<path d="M4 9h12M13 6l3 3-3 3M20 15H8M11 12l-3 3 3 3"/>'
  };
  CAT_ICON[19] = CAT_ICON[101] = CAT_ICON[2]; CAT_ICON[100] = CAT_ICON[1];
  function catIcon(cat) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'ci');
    svg.innerHTML = CAT_ICON[cat] || '<circle cx="12" cy="12" r="4"/>';
    return svg;
  }
  var ABBR = { 1: 'AMP', 2: 'CAB', 3: 'DIST', 4: 'DYN', 6: 'FILT', 7: 'PITCH', 8: 'MOD', 9: 'DLY', 10: 'REV', 11: 'WAH', 12: 'FX LP', 13: 'PRE', 14: 'EQ', 15: 'LOOP', 16: 'IR', 17: 'VOL', 19: 'CAB' };

  // -------- the live page

  /** Is a pedal plugged in (so the editor may connect by itself)? */
  function pedalPresent() {
    if (PF.isDemo) return true;
    try { return !!(window.HXNative && HXNative.pedalPresent && HXNative.pedalPresent()); } catch (e) { return false; }
  }
  function pageLive(page) {
    var auto = false;
    if (!L.conn && !L.busy && L.autoVisit) { L.autoVisit = false; if (pedalPresent()) { auto = true; setTimeout(liveConnect, 0); } }
    if (!L.conn && (L.busy || auto)) {
      // the pedal is plugged in: no connect screen, just a moment's wait
      add(page, h('div', { class: 'card lvwait' }, h('span', { class: 'spin' }), h('span', null, 'Connecting to the pedal…')));
      return;
    }
    if (!L.conn && L.err && pedalPresent()) {
      add(page, h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Couldn\'t connect to the pedal'),
        h('p', { class: 'muted' }, L.err),
        h('div', { class: 'row' }, h('button', { class: 'primary', onclick: liveConnect }, 'Try again'))));
      add(page, catalogCard());
      return;
    }
    if (!L.conn) {
      add(page, h('div', { class: 'card' }, h('h2', null, 'Edit on the pedal'),
        h('p', null, 'Connect the HX Stomp with a USB cable to change the current preset live, like HX Edit: turn blocks on and off, set every parameter, change models, add, move and remove blocks, switch and rename snapshots, set footswitches, and save.'),
        h('p', { class: 'muted small' }, 'Close HX Edit on any computer the pedal is connected to. Changes are heard at once; they stay on the pedal only when you save.'),
        h('div', { class: 'row' }, h('button', { class: 'primary', disabled: L.busy, onclick: liveConnect }, L.busy ? 'Connecting…' : 'Connect to the pedal'))),
        h('div', { class: 'warn' }, h('b', null, 'Early test version. '), 'Live editing uses the pedal\'s private USB protocol, worked out by others (fretwire). If the pedal ever stops responding, unplug its power supply for a moment.'));
      add(page, catalogCard());
      return;
    }
    page.classList.add('lvpage');
    var info = L.info || {}, names = (L.p && L.p.snapshots) || [];

    // the top bar: preset, snapshots, save
    var more = h('button', { class: 'icon', title: 'More', onclick: function () {
      popMenu(more, [['Save to another preset…', liveSaveAs], ['Rename on the pedal…', liveRename],
        ['Tempo…', async function () {
          var t = (L.p.settings || {})[16];
          var v = await ask('Tempo in BPM (40–240)', { input: t ? String(Math.round(t[1] * 10) / 10) : '120', max: 6, ok: 'Set' });
          if (v == null) return;
          var bpm = Math.max(40, Math.min(240, parseFloat(String(v).replace(',', '.')) || 120));
          lv('presetSetting', { id: 16, value: ['f', bpm] }, { busy: true });
        }],
        ['Footswitches…', lvSwitchSheet],
        (function () { var b = L.sel != null ? lvSlot(L.sel) : null; return b && lvIsBlock(b) && b.kind === 6 ? ['Save ' + LV.Catalog.model(b.model).name + ' as a favourite…', function () { lvSaveFavorite(b); }] : null; })(),
        ['Rename this snapshot…', function () {
          var i = L.p.snapshot || 0;
          ask('Name for snapshot ' + (i + 1), { input: names[i] || '', max: 16, ok: 'Rename' }).then(function (v) { if (v != null) lv('renameSnapshot', { index: i, name: v.slice(0, 16) }, { render: true }); });
        }],
        ['Read from the pedal again', function () { lv('read', {}, { busy: true, dirty: false }); }],
        ['Disconnect', liveDisconnect]]);
    } }, '⋮');
    add(page, h('div', { class: 'card lvbar' },
      h('div', { class: 'row nowrap' },
        h('button', { class: 'pnum', title: 'Presets', onclick: function () { setPage('presets'); } }, info.index != null ? label(info.index) : '—'),
        h('div', { class: 'pname grow' }, info.name || 'Preset', L.dirty ? h('span', { class: 'dirtydot', title: 'Changed since it was saved' }) : null),
        L.busy ? h('span', { class: 'spin', title: 'Working…' }) : null,
        h('button', { class: 'icon', title: 'Undo', disabled: !L.undo.length, onclick: lvUndo }, '↶'),
        h('button', { class: 'primary small', onclick: liveSave }, 'Save'),
        more),
      h('div', { class: 'snaps' + (hxtra() ? ' six' : '') }, (hxtra() ? names.slice(0, 3).concat(['', '', '']) : names).map(function (n, i) {
        // With HXtra every snapshot goes over MIDI CC 69 (0–5): the editor channel only reaches the 1–3 of the bank in use,
        // so from 4–6 it couldn't get back to 1–3. The pedal reports 4–6 as 1–3; the app keeps track of the bank.
        var cur = (L.snapBank === 'B' ? 3 : 0) + (L.p.snapshot || 0);
        return h('button', { class: cur === i ? 'on' : '', title: 'Snapshot ' + (i + 1), onclick: function () {
          L.undo = [];
          if (hxtra()) { if (!selectSnapshot(i)) { toast('HXtra\'s snapshots need the MIDI connection too', 'err'); return; } render(); return; }
          lv('snapshot', { index: i }, { render: true, dirty: false });
        } }, h('span', { class: 'snum' }, i + 1), h('span', { class: 'sname' }, n || 'Snapshot ' + (i + 1)));
      }))));

    // One picture of the chain, left to right like the pedal and HX Edit, and one place to edit the
    // chosen block under it. On a phone the block's values are chips with a wide control at the bottom.
    setTimeout(function () {
      lvFocusBar();
      var t = document.querySelector('.chaintiles .tile.sel'); if (t) t.scrollIntoView({ inline: 'center', block: 'nearest' });
    }, 0);
    // the chain, as tiles, and the footswitches under it
    var slots = lvSlots(), chain = h('div', { class: 'chaintiles' });
    chain.appendChild(lvChainGrid());
    var addBtn = h('button', { class: 'small', onclick: function () { lvAddMenu(addBtn); } }, '+ Add block');
    var chainNote = h('div', { class: 'row chainnote' }, addBtn,
      h('span', { class: 'muted small grow' }, 'Double-tap: on/off · Hold and drag: swap'));
    var fs = h('div', { class: 'fsstrip' });
    for (var n = 1; n <= 5; n++) {
      var on = slots.filter(function (x) { return lvIsBlock(x) && x.fs === n; });
      if (!on.length && n > 3) continue;
      fs.appendChild(h('span', { class: 'fsx', style: '--fc:' + ((CFG.fs[n - 1] || {}).color || '#888') }, h('b', null, 'FS' + n),
        on.length ? on.map(function (x) {
          var m = LV.Catalog.model(x.model);
          return h('button', { class: x.on === false ? 'off' : '', onclick: function () { L.sel = x.slot; L.picker = null; render(); } }, x.label || m.name);
        }) : h('span', { class: 'muted' }, '—')));
    }
    add(page, h('div', { class: 'card lvchain' }, chain, chainNote));

    // the selected block, like HX Edit's inspector
    var sel = L.sel != null ? lvSlot(L.sel) : null;
    if (!sel || !(lvIsBlock(sel) || (sel.kind >= 0 && sel.kind <= 3))) {
      sel = lvSlots().filter(lvIsBlock)[0] || null; L.sel = sel ? sel.slot : null;
      if (sel) setTimeout(function () { var t = document.querySelector('.cgrid .cell.sel, .cgrid .tile[data-drop="' + sel.slot + '"]'); }, 0);
    }
    if (sel && lvIsBlock(sel)) add(page, lvInspector(sel));
    else if (sel && sel.kind >= 0 && sel.kind <= 3) add(page, lvNodeInspector(sel));
    if (L.picker) add(page, pickerSheet());
    add(page, catalogCard());
  }

  // ================================================================ the editor on a phone
  //
  // The chain stays left to right, like the pedal. The chosen block's values are chips; tapping one
  // brings up a wide control at the bottom of the screen, where the whole width of the phone is the
  // travel – no small knob to hit.
  function lvNarrow() { return window.innerWidth < 760; }

  function inputText(x) { return ({ 1: 'Main L/R', 4: 'Return L/R', 6: 'USB 5/6' })[x.source] || 'Input'; }
  function outputText(x) { var p = x.params || []; return p[1] ? fmtDb(p[1][1]) + (p[0] ? ' · ' + fmtPan(p[0][1]) : '') : 'Output'; }
  function splitText(x) { return (splitTypes().filter(function (t) { return t.index === x.model; })[0] || { name: 'Split' }).name; }
  function lvOpen(slot) { L.sel = L.sel === slot ? null : slot; L.focus = null; L.picker = null; render();
    if (L.sel != null) setTimeout(function () { var r = document.querySelector('.frow.open'); if (r) r.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60); }

  function lvFlowBody(x, m) {
    var body = h('div', { class: 'fbody' });
    var paired = x.paired != null, showCab = paired && L.cabTab;
    var other = m.variant ? LV.Catalog.indexOf(m.base + (m.variant === 'Mono' ? 'Stereo' : 'Mono')) : -1;
    var rowPos = lvSlots().filter(function (q) { return q.row === x.row && (q.kind === 6 || q.kind === 7 || q.kind === 8); });
    var at = rowPos.indexOf(x);
    var actions = h('div', { class: 'factions' },
      h('button', { disabled: !lvStepTarget(x, -1), title: 'Move left', onclick: function () { var t = lvStepTarget(x, -1); if (t) lvDrop(x.slot, t.slot); } }, '◀'),
      h('button', { disabled: !lvStepTarget(x, 1), title: 'Move right', onclick: function () { var t = lvStepTarget(x, 1); if (t) lvDrop(x.slot, t.slot); } }, '▶'),
      other >= 0 ? h('button', { class: 'ia-wide', onclick: function () { L.undo = []; lvSwapKeep(x.slot, other, paired ? x.paired : -1); } }, m.variant === 'Mono' ? 'Make stereo' : 'Make mono') : null,
      h('button', { class: 'ia-wide', onclick: function () { lvToPath(x, x.row ? 0 : 1); } }, 'To path ' + (x.row ? 'A' : 'B')),
      h('button', { class: 'ia-wide', title: 'EXP pedals, footswitches, snapshots and MIDI', onclick: function () { lvControllerSheet(x); } }, 'Controllers'),
      h('button', { class: 'dangerish ia-del', onclick: async function () { if (await ask('Remove ' + m.name + ' from the preset?', { ok: 'Remove', danger: true })) { L.sel = null; L.undo = []; lv('delete', { slot: x.slot }, { busy: true }); } }, title: 'Remove the block' }, ico('trash')));
    add(body, actions);
    if (paired) add(body, h('div', { class: 'seg tabs2' },
      h('button', { class: showCab ? '' : 'on', onclick: function () { L.cabTab = false; L.focus = null; render(); } }, m.name),
      h('button', { class: showCab ? 'on' : '', onclick: function () { L.cabTab = true; L.focus = null; render(); } }, 'Cab: ' + LV.Catalog.model(x.paired).name)));
    if (!LV.Catalog.data && !PF.isDemo) add(body, h('p', { class: 'muted small' }, 'Import the model names from HX Edit (at the bottom) to see what each value is.'));
    add(body, showCab ? lvKnobs(x, LV.Catalog.describe(x.paired, x.pparams || []), true) : lvKnobs(x, LV.Catalog.describe(x.model, x.params).filter(function (q) { var ip = (m.cat === 16 || isNam(x)) && irParam(x); return !ip || q.i !== ip.i; }), false)); // an IR block's IR is picked from the list below
    if (snapCount() > 1) add(body, h('p', { class: 'muted small snaphint' }, 'On/off is kept per snapshot. A setting only differs per snapshot when it is on ', h('b', null, 'Snapshots'), ' under Controllers.'));
    return body;
  }
  /** Which footswitch turns a block on and off: 1–5, or 6–10 for HXtra's FS6–FS10 (MIDI CC 20–24). */
  function lvFsOf(x) { return x.fs || (x.fsCc >= 20 && x.fsCc <= 24 ? x.fsCc - 14 : 0); }
  function lvFsButton(x) {
    var cur = lvFsOf(x);
    var b = h('button', { onclick: function () {
      var ns = hxtra() ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [0, 1, 2, 3, 4, 5];
      popMenu(b, ns.map(function (n) {
        var text = !n ? 'No footswitch' : n <= 5 ? 'Footswitch ' + n + (n > 3 ? ' (external)' : '') : 'FS' + n + ' (HXtra, MIDI CC ' + (n + 14) + ')';
        return [text, async function () {
          if (n === cur) return;
          L.undo = [];
          if (x.fs) { if (!await lv('assign', { slot: x.slot, fs: x.fs, on: false })) return render(); }
          if (cur > 5 && n <= 5) { if (!await lv('assign', { slot: x.slot, cc: 0 })) return render(); }
          if (n > 5) await lv('assign', { slot: x.slot, cc: n + 14 });
          else if (n) await lv('assign', { slot: x.slot, fs: n, on: true });
          render();
        }, null, n === cur];
      }));
    } }, cur ? 'FS' + cur : 'FS –');
    b.className = 'ia-fs'; b.title = 'Which footswitch turns this block on and off';
    return b;
  }

  // ---- parameters as chips, with one wide control at the bottom of the screen for the chosen one
  /** What a parameter needs for showing and changing it, wherever it's drawn. */
  function lvParam(x, p, paired) {
    var id = 'lp-' + x.slot + '-' + (paired ? 1 : 0) + '-' + p.i;
    var lo = p.min != null ? p.min : (p.t === 'f' ? 0 : Math.min(0, p.v)), hi = p.max != null ? p.max : (p.t === 'f' ? Math.max(1, p.v) : Math.max(10, p.v));
    return {
      id: id, p: p, lo: lo, hi: hi,
      fmt: function (v) { return p.fmt ? p.fmt(v) : LV.display({ t: p.t, v: v, min: p.min, max: p.max, ctl: p.ctl }); },
      set: function (v) {
        if (p.t === 'i') v = Math.round(v);
        if (p.t !== 'b') v = Math.min(hi, Math.max(lo, v));
        if (v === p.v) return;
        lvRemember({ key: id, op: 'param', args: { slot: x.slot, index: p.i, value: [p.t, p.v], paired: !!paired, extra: !!p.extra } });
        var tv = [p.t, v]; (paired ? x.pparams : x.params)[p.i] = tv; p.v = v;
        lvSendParam(x.slot, p.i, tv, paired, p.extra);
        var c = document.getElementById(id); if (c && c.__show) c.__show();
        if (L.focus && L.focus.id === id) lvFocusBar(true);
      }
    };
  }
  function lvChips(x, list, paired) {
    var grid = h('div', { class: 'chips' });
    list.forEach(function (p) {
      if (!p.settable) return;
      grid.appendChild(chipFor(p, lvParam(x, p, paired)));
    });
    if (!grid.firstChild) grid.appendChild(h('p', { class: 'muted small' }, 'No settings.'));
    return grid;
  }
  /** One parameter chip: tap to bring up the wide control (or, for a switch, to flip it). */
  function chipFor(p, q) {
      var chip;
      if (p.t === 'b') {
        chip = h('button', { class: 'chip tog' + (p.v ? ' on' : ''), id: q.id, onclick: function () { q.set(!p.v); } },
          h('span', { class: 'cn' }, p.name), h('span', { class: 'cv' }, p.v ? 'ON' : 'OFF'));
        chip.__show = function () { chip.classList.toggle('on', !!p.v); chip.lastChild.textContent = p.v ? 'ON' : 'OFF'; };
        chip.__set = function (v) { p.v = !!v; chip.__show(); };
      } else {
        var bar = h('i'), val = h('span', { class: 'cv' });
        chip = h('button', { class: 'chip' + (L.focus && L.focus.id === q.id ? ' focus' : ''), id: q.id, onclick: function () {
          L.focus = L.focus && L.focus.id === q.id ? null : { id: q.id, q: q, name: p.name };
          document.querySelectorAll('.chip.focus').forEach(function (c) { c.classList.remove('focus'); });
          if (L.focus) chip.classList.add('focus');
          lvFocusBar();
        } }, h('span', { class: 'cn' }, p.name), val, h('span', { class: 'cbar' }, bar));
        chip.__show = function () {
          var lab = p.ctl && p.ctl.l ? (p.ctl.l[Math.round(p.v) - (p.min != null ? p.min : 0)] || String(p.v)) : q.fmt(p.v);
          val.textContent = lab; bar.style.width = (q.hi > q.lo ? (p.v - q.lo) / (q.hi - q.lo) * 100 : 0) + '%';
        };
        chip.__set = function (v) { p.v = v; chip.__show(); if (L.focus && L.focus.id === q.id) lvFocusBar(true); };
        if (L.focus && L.focus.id === q.id) L.focus.q = q;
      }
      chip.__show();
      return chip;
  }
  /** The wide control for the chosen parameter, along the bottom of the screen. */
  function lvFocusBar(update) {
    var bar = $('focusbar');
    var f = L.focus;
    if (!f || !f.q || S.page !== 'editor' || !document.getElementById(f.id)) { if (bar) bar.remove(); if (!f) document.body.classList.remove('hasfocus'); return; }
    var q = f.q, p = q.p;
    if (update && bar) { bar.__sync(); return; }
    if (bar) bar.remove();
    var fill = h('i'), thumb = h('b'), valBtn = h('button', { class: 'fval', title: 'Type a value' });
    var track = h('div', { class: 'ftrack' }, fill, thumb);
    var labels = p.ctl && p.ctl.l, base = p.min != null ? p.min : 0;
    function sync() {
      var fr = q.hi > q.lo ? (p.v - q.lo) / (q.hi - q.lo) : 0;
      fill.style.width = (fr * 100) + '%'; thumb.style.left = (fr * 100) + '%';
      valBtn.textContent = labels ? (labels[Math.round(p.v) - base] || p.v) : q.fmt(p.v);
    }
    // drag anywhere on the track: the whole width is the travel, and you never have to hit a small thumb
    var drag = null;
    track.addEventListener('pointerdown', function (e) {
      e.preventDefault(); track.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, v: p.v, w: track.getBoundingClientRect().width };
    });
    track.addEventListener('pointermove', function (e) {
      if (!drag) return;
      q.set(drag.v + (e.clientX - drag.x) / drag.w * (q.hi - q.lo));
    });
    track.addEventListener('pointerup', function () { drag = null; }); track.addEventListener('pointercancel', function () { drag = null; });
    var step = p.t === 'f' ? (q.hi - q.lo) / 100 : 1;
    function nudge(d) { q.set(+(p.v + d * step).toFixed(6)); buzz(); }
    function hold(btn, d) {
      var t1, t2;
      btn.addEventListener('pointerdown', function (e) { e.preventDefault(); nudge(d); t1 = setTimeout(function () { t2 = setInterval(function () { nudge(d); }, 70); }, 380); });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) { btn.addEventListener(ev, function () { clearTimeout(t1); clearInterval(t2); }); });
      return btn;
    }
    valBtn.onclick = async function () {
      var t = await ask(p.name + ' (now ' + valBtn.textContent + ')', { input: String(valBtn.textContent).replace(/[^\d.,+-]/g, ''), ok: 'Set' });
      if (t == null) return; var v = lvParse(p, t); if (v == null || isNaN(v)) { toast('Not a number', 'err'); return; } q.set(v);
    };
    bar = h('div', { class: 'focusbar', id: 'focusbar' },
      h('div', { class: 'row nowrap' }, h('b', { class: 'grow fname2' }, p.name), valBtn,
        p.def != null ? h('button', { class: 'small', title: 'Back to the default', onclick: function () { q.set(p.def); } }, 'Default') : null,
        h('button', { class: 'icon', title: 'Close', onclick: function () { L.focus = null; document.querySelectorAll('.chip.focus').forEach(function (c) { c.classList.remove('focus'); }); lvFocusBar(); } }, '✕')),
      labels ? h('select', { class: 'fsel', onchange: function () { q.set(+this.value); } }, labels.map(function (lab, k) { return h('option', { value: base + k, selected: Math.round(p.v) === base + k }, lab); }))
        : h('div', { class: 'row nowrap', style: 'gap:8px' }, hold(h('button', { class: 'fstep' }, '−'), -1), track, hold(h('button', { class: 'fstep' }, '+'), 1)));
    bar.__sync = sync;
    sync();
    var c = document.getElementById(f.id), bc = c && getComputedStyle(c).getPropertyValue('--bc');
    if (bc) bar.style.setProperty('--bc', bc.trim());
    document.body.appendChild(bar);
    document.body.classList.add('hasfocus');
  }

  /**
   * The chain drawn like the pedal's screen: path A left to right from IN to OUT, path B under it,
   * and the wires showing where the signal splits off and where it joins again. Every place has its
   * own column, so a block on B sits under the A place it runs beside.
   */
  /**
   * The chain in its parts, as the signal runs: blocks before the split, the two parallel paths, and the
   * blocks after the merge. Empty places are left out, so the blocks get the room.
   */
  function lvParts() {
    var slots = lvSlots(), dsp = L.p.dsps[0];
    var node = function (k) { return slots.filter(function (x) { return x.kind === k; })[0]; };
    var pos = function (row) { return slots.filter(function (x) { return x.row === row && (x.kind === 6 || x.kind === 7 || x.kind === 8); }); };
    var split = !!(dsp.split || pos(1).some(lvIsBlock));
    var sn = node(2), mn = node(3);
    var sc = split && sn && sn.col ? sn.col : 0, mc = split && mn && mn.col ? mn.col : 8;
    var colA = function (x) { return x.index; };
    var seg = function (x) { // which part a place on path A belongs to
      if (!split) return 'a';
      var c = colA(x); return c <= sc ? 'pre' : c > mc ? 'post' : 'a';
    };
    var P = { split: split, sn: sn, mn: mn, input: node(0), output: node(1), pre: [], a: [], b: [], post: [], free: { pre: [], a: [], b: [], post: [] } };
    pos(0).forEach(function (x) { (lvIsBlock(x) ? P[seg(x)] : P.free[seg(x)]).push(x); });
    pos(1).forEach(function (x) { (lvIsBlock(x) ? P.b : P.free.b).push(x); });
    P.seg = function (x) { return x.row ? 'b' : seg(x); };
    return P;
  }
  /** A free place at the end of a part (or anywhere in it). */
  function lvFreeIn(P, part) {
    var blocks = P[part], free = P.free[part];
    var last = blocks.length ? blocks[blocks.length - 1].index : -1;
    return free.filter(function (f) { return f.index > last; })[0] || free[0] || null;
  }
  /** Where ◀ / ▶ takes a block: the next block (they swap) or the next free place in another part. */
  function lvStepTarget(x, dir) {
    var P = lvParts(), here = P.seg(x);
    var row = lvSlots().filter(function (q) { return q.row === x.row && (q.kind === 6 || q.kind === 7 || q.kind === 8); });
    var i = row.indexOf(x);
    for (var j = i + dir; j >= 0 && j < row.length; j += dir) {
      var q = row[j];
      if (lvIsBlock(q) || P.seg(q) !== here) return q;
    }
    return null;
  }
  /** "+ Add block": the places a new block can go. */
  function lvAddMenu(btn) {
    var P = lvParts(), items = [];
    function place(text, part) { var f = lvFreeIn(P, part); if (f) items.push([text, function () { L.sel = null; openPicker('add', f.slot); }]); }
    if (P.split) { place('Before the split', 'pre'); place('On path A', 'a'); place('On path B', 'b'); place('After the merge', 'post'); }
    else { place('At the end of the chain', 'a'); place('On a parallel path B (splits the signal)', 'b'); }
    if (!items.length) { toast('The chain is full. Remove a block first.', 'err'); return; }
    popMenu(btn, items);
  }

  function lvChainGrid() {
    var P = lvParts(), split = P.split;
    var cols = [], cells = [];
    function col(w) { cols.push(w); return cols.length; }
    function cell(x) { var m = LV.Catalog.model(x.model);
      return h('div', { class: 'cell' + (x.on === false ? ' off' : '') + (L.sel === x.slot ? ' sel' : '') }, lvTile(x), h('span', { class: 'cap' }, x.label || m.name)); }
    function put(el, c, r, cls) { el.style.gridColumn = c; el.style.gridRow = r; el.dataset.c = c; el.dataset.r = r; if (cls) el.classList.add(cls); cells.push(el); return el; }
    if (P.input) put(lvJack(P.input, 'IN'), col('io'), 1);
    P.pre.forEach(function (x) { put(cell(x), col('b'), 1); });
    var fork = null, merge = null;
    if (split) fork = put(lvForkNode(P.sn, '⑂', 'Split'), col('n'), 1, 'fork');
    var lane = Math.max(P.a.length, split ? P.b.length : 0, 1), first = cols.length + 1;
    for (var k = 0; k < lane; k++) col('b');
    P.a.forEach(function (x, k) { put(cell(x), first + k, 1); });
    if (split) P.b.forEach(function (x, k) { put(cell(x), first + k, 2); });
    if (!P.a.length && !P.pre.length && !P.post.length && !P.b.length)
      put(h('button', { class: 'chainempty', onclick: function (e) { lvAddMenu(e.currentTarget); } }, '+ Add a block'), first, 1);
    if (split) merge = put(lvForkNode(P.mn, '⑃', 'Merge'), col('n'), 1, 'merge');
    P.post.forEach(function (x) { put(cell(x), col('b'), 1); });
    if (P.output) put(lvJack(P.output, 'OUT'), col('io'), 1);
    var nb = cols.filter(function (w) { return w === 'b'; }).length;
    var grid = h('div', { class: 'cgrid hxstage' + (split ? ' two' : '') + (nb <= 4 ? ' roomy' : '') });
    grid.style.gridTemplateColumns = cols.map(function (w) { return w === 'io' ? (innerWidth <= 600 ? '0px' : '24px') : w === 'n' ? '36px' : 'minmax(0, 88px)'; }).join(' ');
    grid.style.setProperty('--cols', cols.filter(function (w) { return w === 'b'; }).length);
    cells.forEach(function (c) { grid.appendChild(c); });
    if (split) grid.appendChild(h('span', { class: 'lanetag', style: 'grid-column:' + first + ';grid-row:2' }));
    grid.__wire = function () { drawWires(grid, fork, merge); };
    setTimeout(grid.__wire, 0);
    return grid;
  }
  function lvJack(x, text) {
    return h('button', { class: 'jack' + (L.sel === x.slot ? ' sel' : ''), title: text === 'IN' ? 'Input' : 'Output',
      onclick: function () { L.sel = x.slot; L.picker = null; render(); } }, text);
  }
  function lvForkNode(x, sym, name) {
    return h('button', { class: 'wnode' + (x && L.sel === x.slot ? ' sel' : ''), title: name, disabled: !x,
      onclick: function () { if (x) { L.sel = x.slot; L.picker = null; render(); } } }, sym);
  }
  /** The wires behind the tiles: path A straight through, path B down from the split and back up at the merge. */
  function drawWires(grid, fork, merge) {
    if (!grid.isConnected) return;
    var old = grid.querySelector('svg.wires'); if (old) old.remove();
    var NS = 'http://www.w3.org/2000/svg', g0 = grid.getBoundingClientRect();
    var svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'wires');
    svg.setAttribute('width', grid.scrollWidth); svg.setAttribute('height', grid.scrollHeight);
    function mid(el) { var r = el.getBoundingClientRect(); return { x: r.left - g0.left + r.width / 2, y: r.top - g0.top + r.height / 2 }; }
    function line(d, cls) { var p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('class', cls); svg.appendChild(p); }
    var ends = [].filter.call(grid.querySelectorAll('.jack'), function (e) { return e.offsetWidth > 0; });
    var t1 = grid.querySelector('[data-r="1"] .tile, .tile[data-r="1"], .chainempty'), y1 = t1 ? mid(t1).y : 30;
    var a = ends.length ? mid(ends[0]) : { x: 0, y: y1 }, z = ends.length > 1 ? mid(ends[ends.length - 1]) : { x: grid.scrollWidth, y: y1 };
    line('M' + a.x + ' ' + a.y + 'H' + z.x, 'wa');
    if (fork && merge) {
      var f = mid(fork), m = mid(merge), bt = grid.querySelector('[data-r="2"] .tile') || grid.querySelector('.lanetag');
      var yb = bt ? mid(bt).y : f.y + 60, r = 10;
      line('M' + f.x + ' ' + f.y + 'V' + (yb - r) + 'Q' + f.x + ' ' + yb + ' ' + (f.x + r) + ' ' + yb + 'H' + (m.x - r) + 'Q' + m.x + ' ' + yb + ' ' + m.x + ' ' + (yb - r) + 'V' + m.y, 'wb');
      // path names, just above each lane, next to the split
      function tag(txt, y) { var t = document.createElementNS(NS, 'text'); t.setAttribute('x', bt ? bt.getBoundingClientRect().left - g0.left + 2 : f.x + 16); t.setAttribute('y', y); t.setAttribute('class', 'lanelbl'); t.textContent = txt; svg.appendChild(t); }
      var top1 = t1 ? t1.getBoundingClientRect().top - g0.top : 14, top2 = bt ? bt.getBoundingClientRect().top - g0.top : yb - 20;
      tag('PATH A', top1 - 5); tag('PATH B', top2 - 5);
    }
    grid.insertBefore(svg, grid.firstChild);
  }
  window.addEventListener('resize', function () { var g = document.querySelector('.cgrid'); if (g && g.__wire) g.__wire(); });

  /** Input, output, split and merge: small grey tiles that open their own settings. */
  function lvNodeTile(x, text) {
    var names = { 0: 'Input', 1: 'Output', 2: 'Split', 3: 'Merge (mixer)' };
    return h('button', { class: 'tile io node' + (L.sel === x.slot ? ' sel' : ''), title: names[x.kind],
      onclick: function () { L.sel = x.slot; L.picker = null; render(); } }, text);
  }

  // The structural nodes' values, with names and ranges for when no HX Edit data is imported.
  function fmtPan(v) { var d = Math.round((v - 0.5) * 200); return d === 0 ? 'Center' : (d < 0 ? 'L' + (-d) : 'R' + d); }
  function fmtDb(v) { return (v > 0 ? '+' : '') + v.toFixed(1) + ' dB'; }
  function fmtPct(v) { return Math.round(v * 100) + '%'; }
  var NODE_PARAMS = {
    0: [['Noise Gate', null, null], ['Threshold', -96, 0, fmtDb], ['Decay', 0, 1, function (v) { return (v * 1000).toFixed(0) + ' ms'; }]],
    1: [['Pan', 0, 1, fmtPan], ['Level', -60, 12, fmtDb]],
    3: [['A Level', -60, 12, fmtDb], ['A Pan', 0, 1, fmtPan], ['B Level', -60, 12, fmtDb], ['B Pan', 0, 1, fmtPan], ['B Polarity', null, null], ['Level', -60, 12, fmtDb]]
  };
  var SPLIT_PARAMS = {
    Y: [['Balance A', 0, 1, fmtPan], ['Balance B', 0, 1, fmtPan], ['Bypass', null, null]],
    AB: [['Route To', 0, 1, function (v) { return v < 0.02 ? 'A' : v > 0.98 ? 'B' : 'A' + Math.round((1 - v) * 100) + '/B' + Math.round(v * 100); }], ['Bypass', null, null]]
  };
  function nodeSymbol(x) {
    if (x.kind === 0) return 'HelixStomp_AppDSPFlowInput';
    if (x.kind === 1) return 'HelixStomp_AppDSPFlowOutput';
    return null;
  }
  /** The split types the imported data knows (or the two known ones). */
  function splitTypes() {
    var d = LV.Catalog.data, out = [];
    if (d) d.syms.forEach(function (e, i) {
      if (/^HD2_AppDSPFlowSplit/.test(e[0])) { var n = d.names[e[0]]; out.push({ index: i, name: n && n[0] ? n[0] : e[0].replace('HD2_AppDSPFlowSplit', 'Split ') }); }
    });
    if (!out.length) out = [{ index: 257, name: 'Split Y' }, { index: 256, name: 'Split A/B' }];
    return out;
  }
  function nodeParamList(x) {
    var d = LV.Catalog.data, idx = x.model != null ? x.model : (nodeSymbol(x) ? LV.Catalog.indexOf(nodeSymbol(x)) : -1);
    var named = d && idx >= 0 && d.syms[idx] && d.syms[idx][1].length >= (x.params || []).length;
    if (named) return LV.Catalog.describe(idx, x.params);
    var tpl = x.kind === 2 ? ((x.params || []).length === 2 ? SPLIT_PARAMS.AB : SPLIT_PARAMS.Y) : NODE_PARAMS[x.kind] || [];
    return (x.params || []).map(function (tv, i) {
      var t = tpl[i] || ['Value ' + (i + 1), null, null];
      return { i: i, sym: t[0], name: t[0], t: tv[0], v: tv[1], min: t[1], max: t[2], fmt: t[3], settable: true, extra: false };
    });
  }
  var INZ = ['Auto', '10k', '22k', '32k', '70k', '90k', '136k', '230k', '1M'];
  var CTL_SOURCES = [[0, 'None'], [1, 'EXP 1'], [2, 'EXP 2'], [3, 'FS1'], [4, 'FS2'], [5, 'FS3'], [6, 'FS4'], [7, 'FS5'], [9, 'Snapshots'], [8, 'MIDI CC']];
  function ctlName(src) { var c = CTL_SOURCES.filter(function (q) { return q[0] === src; })[0]; return c ? c[1] : '?'; }
  function lvCtlFor(x, paired, index) {
    return ((L.p && L.p.ctl) || []).filter(function (c) { return c.slot === x.slot && !!c.paired === !!paired && c.param === index; })[0] || null;
  }
  var LED_COLORS = ['Auto', 'White', 'Red', 'Dark orange', 'Light orange', 'Yellow', 'Green', 'Turquoise', 'Blue', 'Violet', 'Pink', 'Off'];
  var LED_HEX = [null, '#f2f2f2', '#e5484d', '#e0661c', '#f5a524', '#f2d544', '#22c55e', '#14b8a6', '#3b82f6', '#a855f7', '#ec4899', '#333'];

  /** A sheet over the bottom of the screen with a title and a close button. */
  function sheet(title, body) {
    var wrap = h('div', { class: 'sheetwrap', onclick: function (e) { if (e.target === wrap) wrap.remove(); } },
      h('div', { class: 'sheet' }, h('div', { class: 'row nowrap bhead' }, h('b', { class: 'grow' }, title),
        h('button', { class: 'icon', title: 'Close', onclick: function () { wrap.remove(); } }, '✕')), body));
    document.body.appendChild(wrap);
    return wrap;
  }

  /** Footswitch labels, LED colours and latching/momentary, for the preset on the pedal. */
  function lvSwitchSheet() {
    var body = h('div', { class: 'fsheet' });
    function draw() {
      body.innerHTML = '';
      for (var n = 1; n <= 5; n++) (function (n) {
        var e = ((L.p.switches || [])[n - 1] || [])[0] || {};
        var on = lvSlots().filter(function (x) { return lvIsBlock(x) && x.fs === n; }).map(function (x) { return LV.Catalog.model(x.model).name; });
        var label = h('input', { type: 'text', maxlength: 16, value: e.label || '', placeholder: on[0] || 'Label', onchange: function () {
          lv('switch', { fs: n, label: this.value.trim() || null }, { busy: true }).then(draw);
        } });
        body.appendChild(h('div', { class: 'fsrow2' },
          h('b', { class: 'fsn', style: e.color ? '--led:' + LED_HEX[e.color] : '' }, 'FS' + n),
          label,
          dropdown({ value: e.color || 0, options: LED_COLORS.map(function (c, i) { return [i, c]; }), onchange: function (v) { lv('switch', { fs: n, color: +v || null }, { busy: true }).then(draw); } }),
          h('div', { class: 'seg' }, h('button', { class: e.momentary ? '' : 'on', onclick: function () { lv('switch', { fs: n, momentary: false }, { busy: true }).then(draw); } }, 'Latch'),
            h('button', { class: e.momentary ? 'on' : '', onclick: function () { lv('switch', { fs: n, momentary: true }, { busy: true }).then(draw); } }, 'Moment.'))));
      })(n);
      body.appendChild(h('p', { class: 'muted small' }, 'FS4 and FS5 are the external switches. Saved with the preset.'));
    }
    draw();
    sheet('Footswitches', body);
  }

  /** Which control moves each of a block's values: EXP pedals, footswitches, snapshots or MIDI. */
  function lvControllerSheet(x) {
    var body = h('div', { class: 'csheet' }), wrap;
    function draw() {
      x = lvSlot(x.slot) || x;
      body.innerHTML = '';
      // the block's on/off on a MIDI CC, as HX Edit's Bypass controller (footswitches are under the FS button)
      if (lvIsBlock(x)) {
        var onCc = x.fsCc != null && x.fsCc > 0;
        body.appendChild(h('div', { class: 'crow' }, h('span', { class: 'cname' }, h('b', null, 'On/off')),
          dropdown({ value: onCc ? 8 : 0, options: [[0, 'None'], [8, 'MIDI CC']], onchange: function (v) {
            var used = lvSlots().map(function (q) { return q.fsCc; }), cc = 20; while (used.indexOf(cc) >= 0 && cc < 31) cc++;
            lv('assign', { slot: x.slot, cc: +v === 8 ? cc : 0 }, { busy: true }).then(draw);
          } })));
        if (onCc) body.appendChild(h('div', { class: 'ctravel' }, h('label', { class: 'ccc' }, 'CC', h('input', { type: 'number', min: 1, max: 127, value: x.fsCc,
          onchange: function () { lv('assign', { slot: x.slot, cc: Math.max(1, Math.min(127, +this.value)) }, { busy: true }).then(draw); } })),
          h('span', { class: 'muted small' }, 'Values 0–63 turn it off, 64–127 on.' + (hxtra() && x.fsCc >= 20 && x.fsCc <= 24 ? ' CC ' + x.fsCc + ' is HXtra\'s FS' + (x.fsCc - 14) + '.' : ''))));
      }
      [[LV.Catalog.describe(x.model, x.params), false]].concat(x.paired != null ? [[LV.Catalog.describe(x.paired, x.pparams || []), true]] : []).forEach(function (grp) {
        grp[0].forEach(function (p) {
          if (!p.settable || p.extra) return;
          var c = lvCtlFor(x, grp[1], p.i);
          var row = h('div', { class: 'crow' },
            h('span', { class: 'cname' }, (grp[1] ? 'Cab · ' : '') + p.name),
            dropdown({ value: c ? c.source : 0, options: CTL_SOURCES, onchange: function (v) {
              lv('controller', { slot: x.slot, paired: grp[1], index: p.i, source: +v }, { busy: true }).then(draw);
            } }));
          body.appendChild(row);
          if (c && p.t !== 'b') {
            var lo = p.min != null ? p.min : 0, hi = p.max != null ? p.max : 1;
            var travel = h('div', { class: 'ctravel' });
            [['Min', 'min', c.min ? c.min[1] : lo], ['Max', 'max', c.max ? c.max[1] : hi]].forEach(function (m) {
              travel.appendChild(ctlKnob({ name: m[0], value: m[2], min: lo, max: hi, int: p.t === 'i',
                fmt: p.fmt || function (v) { return LV.display({ t: p.t, v: v, min: p.min, max: p.max, ctl: p.ctl }); },
                onchange: function (v) { var a = { slot: x.slot, paired: grp[1], index: p.i }; a[m[1]] = [p.t, v]; lv('controller', a, { dirty: true }); } }));
            });
            if (c.source === 8) travel.appendChild(h('label', { class: 'ccc' }, 'CC', h('input', { type: 'number', min: 0, max: 127, value: c.cc != null && c.cc !== 4 ? c.cc : '',
              onchange: function () { lv('controller', { slot: x.slot, paired: grp[1], index: p.i, cc: Math.max(0, Math.min(127, +this.value)) }, { busy: true }); } })));
            body.appendChild(travel);
          }
        });
      });
      body.appendChild(h('p', { class: 'muted small' }, 'Snapshots: the value is remembered per snapshot. Min and Max set how far the pedal or switch turns it. Saved with the preset.'));
    }
    draw();
    wrap = sheet('Controllers · ' + LV.Catalog.model(x.model).name, body);
  }

  function lvNodeInspector(x) {
    var title = { 0: 'Input', 1: 'Output', 2: 'Split', 3: 'Merge (mixer)' }[x.kind];
    var card = h('div', { class: 'card insp hxinsp', id: 'blockCard', style: '--bc:#8b8f98' });
    add(card, h('div', { class: 'row nowrap ihead' },
      h('div', { class: 'model grow' }, h('span', { class: 'cat' }, x.kind <= 1 ? 'Path A' : 'Paths A and B'), h('span', { class: 'mn' }, title)),
      null));
    if (x.kind === 0) {
      var srcs = [[1, 'Main L/R'], [4, 'Return L/R'], [6, 'USB 5/6']];
      add(card, h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'muted small' }, 'Source'),
        h('div', { class: 'seg' }, srcs.map(function (sv) {
          return h('button', { class: x.source === sv[0] ? 'on' : '', onclick: function () { L.undo = []; lv('io', { slot: x.slot, input: sv[0] }, { busy: true }); } }, sv[1]);
        }))));
      var ps = L.p.settings || {};
      if (x.source === 1 && ps[30]) add(card, h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'muted small', style: 'min-width:64px' }, 'In-Z'),
        dropdown({ value: ps[30][1], options: INZ.map(function (n, i) { return [i, n]; }), onchange: function (v) { lv('presetSetting', { id: 30, value: [ps[30][0], +v] }, { busy: true }); } })));
      if (x.source === 1 && ps[134]) add(card, h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'muted small', style: 'min-width:64px' }, 'Gtr Pad'),
        h('div', { class: 'seg' }, ['Global', 'Off', 'On'].map(function (n, i) {
          return h('button', { class: ps[134][1] === i ? 'on' : '', onclick: function () { lv('presetSetting', { id: 134, value: [ps[134][0], i] }, { busy: true }); } }, n);
        }))));
    }
    if (x.kind === 2) {
      var types = splitTypes();
      add(card, h('div', { class: 'row', style: 'margin-top:8px' }, h('span', { class: 'muted small' }, 'Type'),
        h('div', { class: 'seg' }, types.map(function (t) {
          return h('button', { class: x.model === t.index ? 'on' : '', onclick: function () { if (x.model !== t.index) { L.undo = []; lv('swap', { slot: x.slot, model: t.index, paired: -1 }, { busy: true }); } } }, t.name.replace(/^Split /, ''));
        }))));
    }
    add(card, lvKnobs(x, nodeParamList(x), false));
    if (x.kind === 2 || x.kind === 3) add(card, h('div', { class: 'row', style: 'margin-top:10px' },
      h('span', { class: 'muted small grow' }, x.kind === 2 ? 'Y sends the signal to both paths; A/B sends it to one or the other.' : 'Sets how loud each path is and where it sits in the stereo field.'),
      h('button', { class: 'small', onclick: lvUnsplit }, 'Back to one path')));
    return card;
  }
  /** Moves every block on path B back onto path A. */
  async function lvUnsplit() {
    var b = lvSlots().filter(function (x) { return x.row === 1 && lvIsBlock(x); });
    var free = lvSlots().filter(function (x) { return x.row === 0 && x.kind === 8; });
    if (b.length > free.length) { toast('Path A has room for ' + free.length + ' more block' + (free.length === 1 ? '' : 's') + '. Remove some first.', 'err'); return; }
    if (!b.length) { render(); return; }
    L.busy = true; L.undo = []; L.sel = null; lvRefresh();
    try { for (var i = 0; i < b.length; i++) if (!await lv('move', { src: b[i].slot, dst: free[i].slot })) break; }
    finally { L.busy = false; lvRefresh(); }
  }
  /** Moves a block to the first free place on the other path. */
  async function lvToPath(x, row) {
    var free = lvSlots().filter(function (s) { return s.row === row && s.kind === 8; })[0];
    if (!free) { toast('Path ' + (row ? 'B' : 'A') + ' is full', 'err'); return; }
    L.undo = []; L.sel = free.slot;
    await lv('move', { src: x.slot, dst: free.slot }, { busy: true });
  }
  /** Changes a block's model and keeps the settings the old and new model share. */
  async function lvSwapKeep(slot, model, paired, single) {
    var x = lvSlot(slot), keep = {}, op = x && lvIsBlock(x) ? 'swap' : 'add';
    if (op === 'swap') LV.Catalog.describe(x.model, x.params).forEach(function (p) { keep[p.sym] = [p.t, p.v]; });
    var args = { slot: slot, model: model, paired: paired };
    if (single != null && single >= 0) args.single = single;
    if (!await lv(op, args, { busy: true })) return;
    var y = lvSlot(slot); if (!y || op !== 'swap') return;
    var sent = 0;
    LV.Catalog.describe(y.model, y.params).forEach(function (p) {
      var k = keep[p.sym];
      if (!k || !p.settable || k[0] !== p.t || k[1] === p.v || p.extra) return;
      y.params[p.i] = k; lvSendParam(slot, p.i, k, false, false); sent++;
    });
    if (sent) render();
  }

  var lastTileTap = { slot: -1, t: 0 };
  function lvTile(x) {
    if (x.kind === 8) return h('button', { class: 'tile empty' + (L.picker && L.picker.slot === x.slot ? ' sel' : ''), 'data-drop': x.slot, title: 'Add a block here',
      onclick: function () { L.sel = null; openPicker('add', x.slot); } }, '+');
    var m = LV.Catalog.model(x.model);
    var el = h('div', { class: 'tile' + (x.on === false ? ' off' : '') + (L.sel === x.slot ? ' sel' : ''), style: '--bc:' + m.color, title: m.name, 'data-drop': x.slot,
      onclick: function () {
        if (el.__dragged) return;
        var now = Date.now();
        if (lastTileTap.slot === x.slot && now - lastTileTap.t < 350) { lastTileTap.t = 0; lvBypass(x, x.on === false); return; }
        lastTileTap = { slot: x.slot, t: now };
        if (L.sel !== x.slot) { L.sel = x.slot; L.picker = null; render(); }
      } },
      catIcon(x.kind === 7 ? 15 : m.cat),
      lvFsOf(x) ? h('span', { class: 'tfs' }, lvFsOf(x)) : null);
    return dragChip(el, function (t) {
      if (t.swap != null) lvDrop(x.slot, t.swap);
      else if (t.part) lvInsert(x, t.part, t.k);
    }, null, function (px, py, ghost) { return lvLocate(el, x, px, py, ghost); });
  }

  /**
   * Where a dragged block would land, like HX Edit: on another block it swaps with it; anywhere else
   * along a path it moves to that place — before the split, on path A or B, after the merge, or onto
   * a new path B below a single path. Shows a marker at the spot.
   */
  function lvLocate(el, src, x, y, ghost) {
    var grid = el.closest('.cgrid');
    if (!grid) return null;
    var mk = grid.querySelector('.dropmark');
    if (x == null) { grid.classList.remove('dragging'); if (mk) mk.remove(); return null; }
    if (!grid.classList.contains('dragging')) { grid.classList.add('dragging'); if (grid.__wire) grid.__wire(); }
    if (!mk) { mk = h('div', { class: 'dropmark' }); grid.appendChild(mk); }
    if (ghost) ghost.style.display = 'none';
    var under = document.elementFromPoint(x, y);
    if (ghost) ghost.style.display = '';
    var tile = under && under.closest('.cgrid .tile[data-drop]');
    if (tile && +tile.dataset.drop !== src.slot) { mk.style.display = 'none'; return { el: tile, swap: +tile.dataset.drop }; }
    var P = lvParts(), g = grid.getBoundingClientRect();
    var tiles = {}; grid.querySelectorAll('.tile[data-drop]').forEach(function (t) { tiles[t.dataset.drop] = t.getBoundingClientRect(); });
    var any = grid.querySelector('.tile[data-drop]'); if (!any) return null;
    var r1 = any.getBoundingClientRect(), th = r1.height, tw = r1.width;
    var top1 = null; Object.keys(tiles).forEach(function (k) { var s = lvSlot(+k); if (s && s.row === 0) top1 = tiles[k].top; });
    if (top1 == null) top1 = r1.top;
    var row = y > top1 + th + 6 ? 1 : 0;
    var fork = grid.querySelector('.fork'), merge = grid.querySelector('.merge');
    var fx = fork ? fork.getBoundingClientRect() : null, mx = merge ? merge.getBoundingClientRect() : null;
    var part = row ? 'b' : 'a';
    if (P.split && !row) part = x < fx.left + fx.width / 2 ? 'pre' : x > mx.left + mx.width / 2 ? 'post' : 'a';
    var blocks = P[part].filter(function (b) { return b.slot !== src.slot; });
    var free = P.free[part].concat(P.seg(src) === part ? [] : []).filter(function (f) { return f.slot !== src.slot; });
    if (P.seg(src) === part) free.push(src);
    var k = 0; blocks.forEach(function (b) { var r = tiles[b.slot]; if (r && x > r.left + r.width / 2) k++; });
    var lo = k > 0 ? blocks[k - 1].index : -1, hi = k < blocks.length ? blocks[k].index : 99;
    var plan = lvPlanInsert(src, part, k);
    if (!plan || !plan.length) { mk.style.display = 'none'; return null; }
    // the marker: a bar where the block would go (a box for a new path B)
    var mxPos;
    if (k > 0 && tiles[blocks[k - 1].slot]) mxPos = tiles[blocks[k - 1].slot].right + 3;
    else if (k < blocks.length && tiles[blocks[k].slot]) mxPos = tiles[blocks[k].slot].left - 3;
    else mxPos = part === 'post' && mx ? mx.right + 6 : (fx ? fx.right + 6 : r1.left);
    var my = row ? (P.split ? top1 + th + 14 : top1 + th + 18) : top1;
    mk.style.display = '';
    mk.className = 'dropmark' + (row && !blocks.length ? ' box' : '');
    mk.style.left = (mxPos - g.left - (row && !blocks.length ? 0 : 2)) + 'px';
    mk.style.top = (my - g.top) + 'px';
    mk.style.height = th + 'px';
    mk.style.width = row && !blocks.length ? tw + 'px' : '';
    return { el: null, part: part, k: k };
  }

  /**
   * The moves that put [src] at place [k] (among the other blocks) of [part], like HX Edit: the
   * blocks after it step one place along to make room (or the ones before step back when the path
   * is full at that end). Returns [[fromSlot, toSlot], …], [] when it is already there, or null
   * when there is no room.
   */
  function lvPlanInsert(src, part, k) {
    var P = lvParts(), row = part === 'b' ? 1 : 0;
    var all = lvSlots().filter(function (q) { return q.row === row && (q.kind === 6 || q.kind === 7 || q.kind === 8); });
    var pos = all.filter(function (q) { return P.seg(q) === part; });
    if (!pos.length) return null;
    var at = {}; pos.forEach(function (q) { at[q.index] = q.slot; });
    var min = pos[0].index, max = pos[pos.length - 1].index;
    var others = pos.filter(function (q) { return lvIsBlock(q) && q.slot !== src.slot; });
    k = Math.max(0, Math.min(k, others.length));
    if (others.length + 1 > pos.length) return null;
    var want = {}; // block slot -> new index
    var lo = k > 0 ? others[k - 1].index : min - 1;
    var mine = lo + 1, ok = mine <= max, prev = mine;
    for (var i = k; ok && i < others.length; i++) { var ni = Math.max(others[i].index, prev + 1); if (ni > max) ok = false; want[others[i].slot] = ni; prev = ni; }
    if (!ok) { // pack towards the start instead
      want = {};
      var hi = k < others.length ? others[k].index : max + 1;
      mine = hi - 1; var next = mine; ok = mine >= min;
      for (var j = k - 1; ok && j >= 0; j--) { var nj = Math.min(others[j].index, next - 1); if (nj < min) ok = false; want[others[j].slot] = nj; next = nj; }
      if (!ok) return null;
    }
    var moves = [], occupied = {};
    all.forEach(function (q) { if (lvIsBlock(q)) occupied[q.index] = q.slot; });
    var targets = {}; Object.keys(want).forEach(function (b) { targets[want[b]] = true; }); targets[mine] = true;
    var srcHere = src.row === row && occupied[src.index] === src.slot;
    if (srcHere && src.index === mine && Object.keys(want).every(function (b) { return want[b] === lvSlot(+b).index; })) return [];
    // the dragged block steps aside first when it sits where the others are going
    var srcFrom = src.slot;
    if (srcHere && targets[src.index] && src.index !== mine) {
      var tmp = all.filter(function (q) { return !occupied[q.index] && !targets[q.index]; })[0];
      if (!tmp) return null;
      moves.push([src.slot, tmp.slot]); delete occupied[src.index]; occupied[tmp.index] = src.slot; srcFrom = tmp.slot;
    }
    // then the others make room: the furthest first, so every step lands on an empty place
    var shift = others.filter(function (b) { return want[b.slot] != null && want[b.slot] !== b.index; });
    shift.sort(function (a, b) { return want[a.slot] > a.index ? b.index - a.index : a.index - b.index; });
    for (var m = 0; m < shift.length; m++) {
      var b = shift[m], to = want[b.slot];
      if (occupied[to] && occupied[to] !== src.slot) return null;
      if (occupied[to] === src.slot) return null;
      moves.push([at[b.index], at[to]]); delete occupied[b.index]; occupied[to] = b.slot;
    }
    if (!(srcHere && src.index === mine && srcFrom === src.slot)) {
      if (occupied[mine]) return null;
      moves.push([srcFrom, at[mine]]);
    }
    return moves;
  }

  async function lvInsert(x, part, k) {
    var plan = lvPlanInsert(x, part, k);
    if (!plan) { toast('There is no room there', 'err'); return; }
    if (!plan.length) return;
    L.undo = [];
    var dest = plan[plan.length - 1][1];
    for (var i = 0; i < plan.length; i++) {
      var r = await lv('move', { src: plan[i][0], dst: plan[i][1] }, { busy: true });
      if (r == null) return;
    }
    L.sel = dest; render();
  }

  async function lvDrop(src, dst) {
    var d = lvSlot(dst); if (!d || src === dst) return;
    L.undo = [];
    if (L.sel === src) L.sel = dst;
    if (d.kind === 8) { await lv('move', { src: src, dst: dst }, { busy: true }); return; }
    var free = lvSlots().filter(function (s) { return s.kind === 8; })[0];
    if (!free) { toast('There\'s no free place to swap through. Remove a block first.', 'err'); return; }
    var via = free.slot;
    L.busy = true; lvRefresh();
    try {
      if (!await lv('move', { src: src, dst: via })) return;
      if (!await lv('move', { src: dst, dst: src })) return;
      await lv('move', { src: via, dst: dst });
    } finally { L.busy = false; lvRefresh(); }
  }

  // undo for on/off and values (the pedal itself keeps no history)
  function lvRemember(entry) {
    var last = L.undo[L.undo.length - 1];
    if (last && last.key === entry.key && Date.now() - last.t < 1500) { last.t = Date.now(); return; } // one turn = one step
    entry.t = Date.now(); L.undo.push(entry);
    if (L.undo.length > 50) L.undo.shift();
    var u = document.querySelector('.lvbar .icon[title=Undo]'); if (u) u.disabled = false;
  }
  function lvBypass(x, on) {
    lvRemember({ key: 'b' + x.slot, op: 'bypass', args: { slot: x.slot, on: x.on !== false } });
    x.on = on; lv('bypass', { slot: x.slot, on: on }, { render: true });
  }
  async function lvUndo() {
    var u = L.undo.pop(); if (!u) return;
    var x = lvSlot(u.args.slot);
    if (u.op === 'bypass' && x) x.on = u.args.on;
    if (u.op === 'param' && x) { var arr = u.args.paired ? x.pparams : x.params; arr[u.args.extra ? arr.length - 1 : u.args.index] = u.args.value; }
    render();
    await lv(u.op, u.args);
  }

  function lvInspector(x) {
    var nm = LV.Catalog.model(x.model), on = x.on !== false;
    var knobs = lvFlowBody(x, nm);
    return h('div', { class: 'card insp hxinsp', id: 'blockCard', style: '--bc:' + nm.color },
      h('div', { class: 'row nowrap ihead' },
        h('button', { class: 'fpwr' + (on ? ' lit' : ''), title: on ? 'Turn off' : 'Turn on', onclick: function () { lvBypass(x, !on); } }, '⏻'),
        h('button', { class: 'model grow', disabled: x.kind !== 6, title: 'Change the model', onclick: function () { openPicker('swap', x.slot); } },
          h('span', { class: 'cat' }, (nm.catName || 'Block') + (nm.variant ? ' · ' + nm.variant : '') + ' · path ' + (x.row ? 'B' : 'A')),
          h('span', { class: 'mn' }, nm.name, x.kind === 6 ? ' ▾' : '')),
        lvFsButton(x)),
      knobs,
      nm.cat === 16 || isNam(x) ? irCard(x) : null);
  }

  /** A value typed the way the pedal shows it, back to what the pedal stores. */
  function lvParse(p, text) {
    var v = parseFloat(String(text).replace(',', '.'));
    if (isNaN(v)) return null;
    var c = p.ctl;
    if (c && c.r && c.r.length === 1 && c.r[0][2] === 1) {
      var scale = c.s != null ? c.s : 1, offset = 0;
      if (c.span && p.min != null && p.max != null && p.max !== p.min) { scale = (c.span[1] - c.span[0]) / (p.max - p.min); offset = c.span[0] - p.min * scale; }
      v = (v - offset) / scale;
    } else if (!c && p.t === 'f' && (p.min == null || p.min === 0) && (p.max == null || p.max === 1)) v = v / 10;
    return v;
  }

  function lvKnobs(x, list, paired) {
    var grid = h('div', { class: 'knobs krow' });
    list.forEach(function (p) {
      if (!p.settable) return;
      var id = 'lp-' + x.slot + '-' + (paired ? 1 : 0) + '-' + p.i, cell;
      function send(v) {
        lvRemember({ key: id, op: 'param', args: { slot: x.slot, index: p.i, value: [p.t, p.v], paired: !!paired, extra: !!p.extra } });
        var tv = [p.t, v]; (paired ? x.pparams : x.params)[p.i] = tv; p.v = v;
        lvSendParam(x.slot, p.i, tv, paired, p.extra);
      }
      if (p.t === 'b') cell = toggleCell(p.name, !!p.v, send);
      else if (p.ctl && p.ctl.l) cell = listCell(p.name, p.v, p.ctl.l, p.min != null ? p.min : 0, send);
      else {
        var lo = p.min != null ? p.min : (p.t === 'f' ? 0 : Math.min(0, p.v)), hi = p.max != null ? p.max : (p.t === 'f' ? Math.max(1, p.v) : Math.max(10, p.v));
        cell = ctlKnob({ name: p.name, title: p.sym, value: p.v, min: lo, max: hi, int: p.t === 'i', def: p.def,
          fmt: p.fmt || function (v) { return LV.display({ t: p.t, v: v, min: p.min, max: p.max, ctl: p.ctl }); },
          parse: function (t) { return lvParse(p, t); }, onchange: send });
      }
      cell.id = id;
      var ca = lvCtlFor(x, paired, p.i);
      if (ca) cell.appendChild(h('span', { class: 'kctl', title: 'Moved by ' + ctlName(ca.source) }, ctlName(ca.source)));
      grid.appendChild(cell);
    });
    if (!grid.firstChild) grid.appendChild(h('p', { class: 'muted small' }, 'No settings.'));
    return grid;
  }

  // the model browser, as a sheet over the bottom of the screen
  var RECENT_KEY = PF.isDemo ? 'hx-recent-models-demo' : 'hx-recent-models';
  function recentModels() { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch (e) { return []; } }
  function openPicker(mode, slot) {
    if (!LV.Catalog.data) { toast('Import the model names from HX Edit first (at the bottom of this page)', 'err'); render(); return; }
    var x = lvSlot(slot), cur = x && lvIsBlock(x) ? LV.Catalog.model(x.model).cat : null;
    if (x && x.paired != null) cur = 100;
    L.picker = { mode: mode, slot: slot, cat: cur || 3, q: '', stereo: false, current: x && lvIsBlock(x) ? x.model : null };
    render();
  }
  async function lvSaveFavorite(b) {
    var name = await ask('Name for the favourite', { input: LV.Catalog.model(b.model).name, max: 31, ok: 'Save' });
    if (name == null) return;
    var f = await lv('saveFavorite', { slot: b.slot, name: name.slice(0, 31) }, { busy: true, dirty: false });
    if (Array.isArray(f)) { L.favs = f; toast('Saved as a favourite'); }
  }
  async function loadFavs() {
    var f = await lv('favorites', {}, { dirty: false });
    L.favs = Array.isArray(f) ? f : [];
    if (L.picker) render();
  }
  function pickerSheet() {
    var pk = L.picker, list = h('div', { class: 'picklist blist' }), cats = h('div', { class: 'bcats' });
    async function choose(c) {
      var slot = pk.slot; L.picker = null; L.sel = slot; L.undo = [];
      var rec = recentModels().filter(function (r) { return r.index !== c.index; });
      rec.unshift({ index: c.index, paired: c.paired, name: c.name, dual: !!c.dual });
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(rec.slice(0, 8))); } catch (e) { }
      await lvSwapKeep(slot, c.index, c.paired, pk.mode === 'add' && c.dual ? LV.Catalog.dualSingle(c.index) : null);
    }
    function pickBtn(c) {
      var m = LV.Catalog.model(c.index);
      return h('button', { class: 'pick' + (pk.current === c.index ? ' cur' : ''), style: '--bc:' + m.color, onclick: function () { choose(c); } }, c.name);
    }
    function fill() {
      list.innerHTML = ''; cats.innerHTML = '';
      var q = pk.q.trim().toLowerCase();
      if (pk.mode === 'add' && L.conn) cats.appendChild(h('button', { class: 'bcat' + (!q && pk.cat === 'fav' ? ' on' : ''), style: '--bc:#f5a524',
        onclick: function () { pk.cat = 'fav'; pk.q = ''; search.value = ''; fill(); if (!L.favs) loadFavs(); } }, h('span', { class: 'bci' }, '♥'), h('span', null, 'Favorites')));
      if (recent.length) cats.appendChild(h('button', { class: 'bcat' + (!q && pk.cat === 'recent' ? ' on' : ''), style: '--bc:var(--muted)',
        onclick: function () { pk.cat = 'recent'; pk.q = ''; search.value = ''; fill(); } }, h('span', { class: 'bci' }, '★'), h('span', null, 'Recent')));
      if (hxtra()) cats.appendChild(h('button', { class: 'bcat' + (!q && pk.cat === 'nam' ? ' on' : ''), style: '--bc:' + NAM_COLOR, onclick: function () { pk.cat = 'nam'; pk.q = ''; search.value = ''; fill(); } },
        h('span', { class: 'bci' }, catIcon(3)), h('span', null, 'NAM')));
      LV.PICKER_ORDER.forEach(function (c) {
        cats.appendChild(h('button', { class: 'bcat' + (!q && pk.cat === c ? ' on' : ''), style: '--bc:' + LV.CAT[c][1], onclick: function () { pk.cat = c; pk.q = ''; search.value = ''; fill(); } },
          h('span', { class: 'bci' }, catIcon(c)), h('span', null, LV.CAT[c][0])));
      });
      var found = [];
      if (q) LV.PICKER_ORDER.forEach(function (c) { LV.Catalog.choices(c, pk.stereo).forEach(function (m) { if (m.name.toLowerCase().indexOf(q) >= 0 && (m.index !== namId() || hxtra())) found.push(m); }); });
      else if (pk.cat === 'fav') {
        if (!L.favs) list.appendChild(h('p', { class: 'muted', style: 'padding:12px' }, 'Reading your favourites from the pedal…'));
        else if (!L.favs.length) list.appendChild(h('p', { class: 'muted', style: 'padding:12px' }, 'No favourites on the pedal. Save some in HX Edit or on the pedal.'));
        else L.favs.forEach(function (f) {
          var m = LV.Catalog.model(f.model);
          list.appendChild(h('button', { class: 'pick', style: '--bc:' + m.color, onclick: function () {
            var slot = pk.slot; L.picker = null; L.sel = slot; L.undo = [];
            lv('addFavorite', { slot: slot, index: f.index }, { busy: true });
          } }, f.name || m.name, h('span', { class: 'muted small', style: 'margin-left:8px' }, m.name)));
        });
        return;
      }
      else if (pk.cat === 'recent') found = recent;
      else if (pk.cat === 'nam') found = [{ index: namId(), name: 'NAM A2 Lite', paired: null }];
      else found = LV.Catalog.choices(pk.cat, pk.stereo).filter(function (c) { return c.index !== namId() || hxtra(); });
      found.forEach(function (c) { list.appendChild(pickBtn(c)); });
      if (!list.firstChild) list.appendChild(h('p', { class: 'muted' }, 'Nothing here.'));
      var sc = cats.querySelector('.on'); if (sc) setTimeout(function () { sc.scrollIntoView({ block: 'nearest' }); }, 0);
    }
    var search = h('input', { type: 'search', placeholder: 'Find any model…', class: 'grow', oninput: function () { pk.q = this.value; fill(); } });
    var recent = recentModels();
    var sheet = h('div', { class: 'sheet browser', id: 'pickerCard' },
      h('div', { class: 'row nowrap bhead' }, h('b', { class: 'grow' }, pk.mode === 'add' ? 'Add a block' : 'Change the model'),
        h('label', { class: 'row small nowrap' }, h('input', { type: 'checkbox', checked: pk.stereo, onchange: function () { pk.stereo = this.checked; fill(); } }), 'Stereo'),
        h('button', { class: 'icon', onclick: function () { L.picker = null; render(); } }, '✕')),
      h('div', { class: 'row nowrap', style: 'margin:8px 0' }, search),
      h('div', { class: 'bbody' }, cats, list));
    fill();
    return h('div', { class: 'sheetwrap', onclick: function (e) { if (e.target === this) { L.picker = null; render(); } } }, sheet);
  }

  // saving
  async function lvName(def, ok) {
    var v = await ask('Preset name (up to 16 characters)', { input: def || '', max: 16, ok: ok || 'Save' });
    return v == null ? null : v.slice(0, 16);
  }
  async function liveSave() {
    var i = L.info; if (!i) return;
    var n = await lvName(i.name); if (n == null) return;
    if (await lv('save', { bank: i.bank || 0, index: i.index, name: n }, { busy: true, clean: true })) {
      names()[i.index] = n; saveSettings(); toast('Saved as ' + label(i.index) + ' ' + n);
    }
  }
  async function liveSaveAs() {
    var i = L.info || {};
    var where = await ask('Save to which preset? (for example ' + label(Math.min(count() - 1, (i.index || 0) + 1)) + ')', { input: '', max: 4, ok: 'Next' });
    if (where == null) return;
    var to = parseLabel(where);
    if (to == null) { toast('Don\'t know preset ' + where, 'err'); return; }
    if (to !== i.index && !await ask('This replaces preset ' + label(to) + (nameOf(to) ? ' "' + nameOf(to) + '"' : '') + ' on the pedal.', { ok: 'Replace', danger: true })) return;
    var n = await lvName(i.name); if (n == null) return;
    if (await lv('save', { bank: i.bank || 0, index: to, name: n }, { busy: true, clean: true })) {
      names()[to] = n; saveSettings(); S.preset = to; toast('Saved as ' + label(to) + ' ' + n);
    }
  }
  async function liveRename() {
    var i = L.info; if (!i) return;
    var n = await lvName(i.name, 'Rename'); if (n == null) return;
    if (await lv('rename', { bank: i.bank || 0, index: i.index, name: n }, { busy: true, dirty: false })) {
      i.name = n; names()[i.index] = n; saveSettings(); toast('Renamed'); render();
    }
  }
  function parseLabel(s) {
    s = s.trim().toUpperCase();
    var m = /^(\d{1,3})([A-D])$/.exec(s);
    if (m) { var b = +m[1] - firstBank(), k = 'ABCD'.indexOf(m[2]); if (k < perBank()) { var v = b * perBank() + k; return v >= 0 && v < count() ? v : null; } return null; }
    if (/^\d{1,3}$/.test(s) && +s < count()) return +s;
    return null;
  }

  // the model names from HX Edit
  // ---------------------------------------------------------------- the pedal's own settings (live)
  var GLOBALS = [
    ['Inputs and outputs', [
      [31, 'Input level', 'seg', [[false, 'Instrument'], [true, 'Line']]],
      [94, 'Output level', 'seg', [[false, 'Instrument'], [true, 'Line']]],
      [2, 'Send/Return L', 'seg', [[false, 'Instrument'], [true, 'Line']]],
      [3, 'Send/Return R', 'seg', [[false, 'Instrument'], [true, 'Line']]],
      [154, 'Return type', 'seg', [[0, 'Return'], [1, 'Aux in']]],
      [156, 'Volume knob', 'seg', [[1, 'Phones'], [2, 'Main + phones']]],
      [158, 'Phones monitor', 'seg', [[1, 'Main L/R'], [2, 'Send']]]]],
    ['Preferences', [
      [81, 'Bypass', 'seg', [[false, 'Analog'], [true, 'DSP']]],
      [73, 'Snapshot edits', 'seg', [[0, 'Recall'], [1, 'Discard']]],
      [27, 'Preset numbers', 'seg', [[false, '00A–41C'], [true, '000–125']]]]],
    ['MIDI and tempo', [
      [9, 'MIDI base channel', 'list', Array.from({ length: 16 }, function (_, i) { return [i, 'Channel ' + (i + 1)]; })],
      [11, 'MIDI over USB', 'seg', [[false, 'Off'], [true, 'On']]],
      [14, 'Tempo applies to', 'seg', [[0, 'Snapshot'], [1, 'Preset'], [2, 'Global']]],
      [16, 'Tempo', 'knob', [40, 240, function (v) { return Math.round(v * 10) / 10 + ' BPM'; }]]]],
    ['Global EQ', [
      [199, 'Low cut', 'knob', [19.9, 500, function (v) { return v <= 20 ? 'Off' : Math.round(v) + ' Hz'; }]],
      [190, 'Low freq', 'knob', [20, 1000, function (v) { return Math.round(v) + ' Hz'; }]],
      [192, 'Low gain', 'knob', [-12, 12, function (v) { return (v > 0 ? '+' : '') + v.toFixed(1) + ' dB'; }]],
      [193, 'Mid freq', 'knob', [100, 10000, function (v) { return v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz'; }]],
      [195, 'Mid gain', 'knob', [-12, 12, function (v) { return (v > 0 ? '+' : '') + v.toFixed(1) + ' dB'; }]],
      [194, 'Mid Q', 'knob', [0.1, 10, function (v) { return v.toFixed(2); }]],
      [196, 'High freq', 'knob', [1000, 20000, function (v) { return (v / 1000).toFixed(1) + ' kHz'; }]],
      [198, 'High gain', 'knob', [-12, 12, function (v) { return (v > 0 ? '+' : '') + v.toFixed(1) + ' dB'; }]],
      [200, 'High cut', 'knob', [1000, 20100, function (v) { return v >= 20000 ? 'Off' : (v / 1000).toFixed(1) + ' kHz'; }]]]]];

  async function loadGlobals() {
    if (!await ensureLive()) return;
    var g = await lv('settings', {}, { dirty: false });
    if (g && typeof g === 'object') { L.globals = g; syncChannel(); render(); }
  }
  function pedalSettingsCard() {
    var card = h('div', { class: 'card' }, h('div', { class: 'row nowrap' }, h('h2', { class: 'grow', style: 'margin:0' }, 'Pedal settings'),
      L.globals ? h('button', { class: 'small', onclick: loadGlobals }, 'Read again') : null));
    if (PF.isDemo || L.conn || pedalPresent()) { if (!L.globals && L.conn && !L.gLoading) { L.gLoading = true; loadGlobals().finally(function () { L.gLoading = false; }); } }
    if (!L.globals) {
      add(card, h('p', { class: 'muted' }, 'The HX Stomp\'s Global Settings — inputs and outputs, bypass, MIDI, tempo and the Global EQ — read from and written to the pedal.'));
      add(card, h('button', { class: 'primary', onclick: loadGlobals }, L.conn ? 'Reading…' : 'Read from the pedal'));
      return card;
    }
    var g = L.globals;
    GLOBALS.forEach(function (grp) {
      var rows = grp[1].filter(function (it) { return g[it[0]]; });
      if (!rows.length) return;
      add(card, h('h3', null, grp[0]));
      var knobs = h('div', { class: 'knobs krow' });
      rows.forEach(function (it) {
        var id = it[0], cur = g[id];
        function write(v) { var val = [cur[0], cur[0] === 'i' ? Math.round(v) : v]; g[id] = val; var r = lv('setting', { id: id, value: val }, { dirty: false }); if (id === 9) syncChannel(); return r; }
        if (it[2] === 'knob') {
          knobs.appendChild(ctlKnob({ name: it[1], value: cur[1], min: it[3][0], max: it[3][1], fmt: it[3][2],
            parse: function (t) { return parseFloat(String(t).replace(',', '.')); }, onchange: write }));
        } else if (it[2] === 'list') {
          add(card, h('div', { class: 'grow2' }, h('span', { class: 'glabel' }, it[1]),
            dropdown({ value: cur[1], options: it[3], onchange: function (v) { write(+v).then(render); } })));
        } else {
          add(card, h('div', { class: 'grow2' }, h('span', { class: 'glabel' }, it[1]),
            h('div', { class: 'seg' }, it[3].map(function (o) {
              return h('button', { class: cur[1] === o[0] ? 'on' : '', onclick: function () { if (cur[1] !== o[0]) write(o[0]).then(render); } }, o[1]);
            }))));
        }
      });
      if (knobs.firstChild) add(card, knobs);
    });
    add(card, h('p', { class: 'muted small' }, 'Changes take effect on the pedal at once.'));
    return card;
  }

  // ---------------------------------------------------------------- the pedal's user IRs (live)
  /**
   * A WAV file as the pedal stores an IR: the first channel, at 48 kHz, 2048 little-endian f32
   * samples (cut or padded with silence). Reads 16/24/32-bit PCM and 32-bit float.
   */
  function wavToIr(buf) {
    var v = new DataView(buf), u = new Uint8Array(buf);
    function tag(o) { return String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]); }
    if (buf.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('That isn\'t a WAV file.');
    var fmt = null, data = null, o = 12;
    while (o + 8 <= buf.byteLength) {
      var id = tag(o), len = v.getUint32(o + 4, true), b = o + 8;
      if (id === 'fmt ') {
        fmt = { format: v.getUint16(b, true), ch: v.getUint16(b + 2, true), rate: v.getUint32(b + 4, true), bits: v.getUint16(b + 14, true) };
        if (fmt.format === 0xFFFE && len >= 26) fmt.format = v.getUint16(b + 24, true);
      } else if (id === 'data') data = [b, Math.min(len, buf.byteLength - b)];
      o = b + len + (len & 1);
    }
    if (!fmt || !data) throw new Error('The WAV file has no audio.');
    var bps = fmt.bits / 8, frame = bps * Math.max(1, fmt.ch), n = Math.floor(data[1] / frame), x = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var p = data[0] + i * frame;
      if (fmt.format === 3 && fmt.bits === 32) x[i] = v.getFloat32(p, true);
      else if (fmt.format === 1 && fmt.bits === 16) x[i] = v.getInt16(p, true) / 32768;
      else if (fmt.format === 1 && fmt.bits === 24) x[i] = ((u[p] | (u[p + 1] << 8) | (u[p + 2] << 16)) << 8 >> 8) / 8388608;
      else if (fmt.format === 1 && fmt.bits === 32) x[i] = v.getInt32(p, true) / 2147483648;
      else throw new Error('This WAV format (' + fmt.bits + '-bit, format ' + fmt.format + ') isn\'t supported. Use 16/24-bit PCM or 32-bit float.');
    }
    if (!n) throw new Error('The WAV file is empty.');
    var out = new Float32Array(2048), step = fmt.rate / 48000;
    for (var k = 0; k < 2048; k++) {
      var t = k * step, j = Math.floor(t), f = t - j;
      out[k] = j + 1 < n ? x[j] * (1 - f) + x[j + 1] * f : j < n ? x[j] : 0;
    }
    var bytes = new Uint8Array(out.buffer), bin = '';
    for (var q = 0; q < bytes.length; q += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(q, q + 0x8000));
    return { base64: btoa(bin), rate: fmt.rate, long: n / fmt.rate > 2048 / 48000 };
  }
  async function irUpload(kind) {
    var nam = kind === 'nam';
    if (!await ensureLive()) return;
    if (!L.irs) await loadIrs();
    var used = {}; (L.irs || []).forEach(function (r) { used[r.slot] = r; });
    var input = h('input', { type: 'file', accept: nam ? '.nam' : '.wav,audio/wav,audio/x-wav', style: 'display:none', onchange: async function () {
      var file = this.files && this.files[0]; input.remove(); if (!file) return;
      var ir;
      var isNam = nam;
      try {
        if (isNam) { var c = HXNam.convert(await file.text()); ir = { base64: c.base64, rate: 48000, long: false, title: c.name }; }
        else ir = wavToIr(await file.arrayBuffer());
      } catch (e) { errToast(e); return; }
      var free = 0; while (used[free] && free < 128) free++;
      var where = await ask('Upload "' + file.name + '" to which IR place (1–128)?' + (free < 128 ? ' The first free one is ' + (free + 1) + '.' : ''), { input: String(Math.min(free, 127) + 1), max: 3, ok: 'Next' });
      if (where == null) return;
      var slot = parseInt(where, 10) - 1;
      if (!(slot >= 0 && slot < 128)) { toast('Pick a place from 1 to 128', 'err'); return; }
      if (used[slot] && !await ask('Place ' + (slot + 1) + ' holds "' + used[slot].name + '". Replace it? Presets that use it will use the new IR.', { ok: 'Replace', danger: true })) return;
      var name = await ask('Name on the pedal', { input: (ir.title || file.name.replace(/\.(wav|nam)$/i, '')).slice(0, 31), max: 31, ok: 'Upload' });
      if (name == null) return;
      if (ir.rate !== 48000) toast('Converted from ' + ir.rate + ' Hz to 48 kHz');
      var d = await lv('irUpload', { slot: slot, name: name.slice(0, 31), data: ir.base64 }, { busy: true, dirty: false });
      if (Array.isArray(d)) { L.irs = d; render(); toast((isNam ? 'Uploaded the capture to place ' : 'Uploaded IR ') + (slot + 1) + (isNam ? '' : ir.long ? ' (cut to the first 2048 samples, like HX Edit)' : '')); }
    } });
    document.body.appendChild(input); input.click();
  }
  async function loadIrs() {
    if (!await ensureLive()) return;
    var r = await lv('irList', {}, { dirty: false });
    if (Array.isArray(r)) { L.irs = r; render(); }
  }
  /** The setting of an IR block that holds which IR it plays (Index in HX Edit's files). */
  /** HXtra's NAM A2 Lite block (HD2_DistNAMLite, model 555); the demo has a stand-in. */
  var NAM_COLOR = '#c08457';
  function namId() { return PF.isDemo ? LV.Catalog.indexOf('DemoNamMono') : 555; }
  function isNam(x) { return !!x && x.model === namId(); }
  /** The setting that picks the IR place: an IR block's Index (0-based), or the NAM block's Model (1-based, as HXtra stores it). */
  function irParam(x) {
    var ps = LV.Catalog.describe(x.model, x.params);
    if (isNam(x)) return ps.filter(function (p) { return p.sym === 'Model'; })[0] || ps[0] || null;
    return ps.filter(function (p) { return /^(index|ir|irindex|irselect)$/i.test(p.sym || '') || /^(index|ir)$/i.test(p.name || ''); })[0] || null;
  }
  function irCard(x) {
    var nam = isNam(x), ip = x ? irParam(x) : null, base = nam ? 1 : 0, cur = ip ? Math.round(ip.v) - base : null;
    var what = nam ? 'capture' : 'IR', upload = function () { irUpload(nam ? 'nam' : 'wav'); };
    function useIr(slot) {
      var id = 'lp-' + x.slot + '-0-' + ip.i, tv = [ip.t === 'f' ? 'f' : 'i', slot + base];
      lvRemember({ key: id, op: 'param', args: { slot: x.slot, index: ip.i, value: [ip.t, ip.v], paired: false, extra: !!ip.extra } });
      x.params[ip.i] = tv; lvSendParam(x.slot, ip.i, tv, false, ip.extra); render();
    }
    // shown under a selected IR block, or HXtra's NAM block, in the editor
    var card = h('div', { class: 'irsec' }, h('div', { class: 'row nowrap' }, h('h3', { class: 'grow', style: 'margin:0' }, nam ? 'Captures on the pedal' : 'IRs on the pedal'),
      L.irs ? h('button', { class: 'small', onclick: loadIrs }, 'Read again') : null));
    var upBtn = function (cls) { return h('button', { class: cls || '', onclick: upload }, nam ? 'Upload a .nam capture…' : 'Upload a WAV…'); };
    if (!L.irs) {
      // read the list by itself the first time the block is selected
      if (x && L.conn && !L.irsAsked) { L.irsAsked = true; setTimeout(loadIrs, 0); }
      if (ip) add(card, h('p', { class: 'irnow' }, 'This block plays ' + what + ' ', h('b', null, String(cur + 1).padStart(3, '0')), '.'));
      add(card, h('div', { class: 'row' }, h('button', { onclick: loadIrs }, 'Show the list'), upBtn()));
      return card;
    }
    if (!L.irs.length) add(card, h('p', { class: 'muted' }, nam ? 'Nothing stored on the pedal yet.' : 'No IRs on the pedal.'));
    if (x) {
      var used = L.irs.filter(function (r) { return r.slot === cur; })[0];
      add(card, ip ? h('p', { class: 'irnow' }, 'This block plays ', h('b', null, String(cur + 1).padStart(3, '0') + ' ' + (used ? used.name || '(no name)' : '(empty place)')), '. Tap another to use it.')
        : h('p', { class: 'muted small' }, 'Can\'t tell which IR this block plays (import the model names to see it).'));
    }
    var list = h('div', { class: 'irlist' });
    L.irs.forEach(function (r) {
      var more = h('button', { class: 'more', title: 'Rename or delete', onclick: function () {
        popMenu(more, [['Rename…', async function () {
          var v = await ask('New name for ' + (r.slot + 1), { input: r.name, max: 31, ok: 'Rename' });
          if (v == null) return;
          var d = await lv('irRename', { slot: r.slot, name: v.slice(0, 31) }, { busy: true, dirty: false }); if (Array.isArray(d)) { L.irs = d; render(); }
        }], ['Delete…', async function () {
          if (!await ask('Delete ' + (r.slot + 1) + ' "' + r.name + '" from the pedal? Presets that use it lose it. This can\'t be undone.', { ok: 'Delete', danger: true })) return;
          var d = await lv('irDelete', { slot: r.slot }, { busy: true, dirty: false }); if (Array.isArray(d)) { L.irs = d; render(); toast('Deleted ' + (r.slot + 1)); }
        }]]);
      } }, '⋯');
      var row = h('div', { class: 'pr' + (ip && r.slot === cur ? ' cur' : ''), onclick: ip ? function (e) { if (e.target === more || r.slot === cur) return; useIr(r.slot); } : null },
        h('span', { class: 'num' }, String(r.slot + 1).padStart(3, '0')), h('span', { class: 'nmw' }, h('span', { class: 'nm' }, r.name || '(no name)')),
        ip && r.slot === cur ? h('span', { class: 'irtick' }, '✓') : null, more);
      list.appendChild(row);
    });
    add(card, list);
    add(card, h('div', { class: 'row', style: 'margin-top:10px' }, upBtn('primary')));
    add(card, h('p', { class: 'muted small' }, nam
      ? 'HXtra keeps NAM captures in the IR places, so this is the same list as for IR blocks. A .nam file must be an A2 Lite capture at 48 kHz; it is converted like HXtra\'s nam2ir does. Don\'t unplug the pedal while it uploads.'
      : 'Mono or stereo WAV (the left channel is used), converted to 48 kHz and 2048 samples like HX Edit does. Writing IRs changes the pedal\'s memory: don\'t unplug it while it uploads.'));
    return card;
  }

  /** Opens the file picker for the zip from HX Edit (Prepare-HX-model-names.cmd). */
  function importModelNames() {
    var input = h('input', { type: 'file', multiple: true, accept: '.zip,.sym,.bin,.json,.models', style: 'display:none', onchange: async function () {
      var files = this.files; if (!files || !files.length) return;
      try { var r = await LV.Catalog.importFiles(files); toast('Imported ' + r.named + ' model names from ' + r.files + ' files'); render(); }
      catch (e) { errToast(e); }
      input.remove();
    } });
    document.body.appendChild(input); input.click();
  }
  /** In the editor: a note when the model names are missing, which opens the guide. */
  function catalogCard() {
    if (PF.isDemo) return h('p', { class: 'muted small' }, 'The demo pedal has made-up models. With a real pedal, the names come from your own HX Edit.');
    if (LV.Catalog.data) return null;
    return h('div', { class: 'card row nowrap' }, h('span', { class: 'grow' }, 'Model names are missing, so blocks show as numbers.'),
      h('button', { class: 'primary small', onclick: modelNamesGuide }, 'Set up'));
  }
  /** How to bring in the model names from HX Edit, with the import. */
  function modelNamesGuide() {
    var C = LV.Catalog, has = !!C.data && !PF.isDemo;
    CFG.namesGuideSeen = true; saveSettings();
    var w = sheet('Model names', h('div', { class: 'guide' },
      has ? h('p', null, '✓ Imported from your HX Edit (' + C.data.syms.length + ' models).') : null,
      h('p', null, 'The pedal sends models as numbers. Their names come from your own HX Edit, imported once — the app has none of Line 6\'s data.'),
      h('ol', { class: 'small' },
        h('li', null, 'On the Windows PC with HX Edit, download ', h('a', { href: 'https://github.com/jonsolberg/hxstompcontrol/releases/latest/download/Prepare-HX-model-names.cmd', target: '_blank' }, 'Prepare-HX-model-names.cmd'),
          ' and double-click it. It puts ', h('b', null, 'HX Stomp model names.zip'), ' on the desktop. (If Windows warns: More info › Run anyway.)'),
        h('li', null, 'Copy the zip to the phone (cable, Google Drive, e-mail…).'),
        h('li', null, 'Tap Import the zip and pick it.')),
      h('p', { class: 'muted small' }, 'On a Mac, or by hand: zip Helix.sym, HelixModelDefs.bin, HelixControls.json and the .models files from HX Edit\'s resources folder.'),
      PF.isDemo ? h('p', { class: 'warn small' }, 'Importing is off in demo mode.') : null,
      h('div', { class: 'row' },
        h('button', { class: has ? '' : 'primary', disabled: PF.isDemo, onclick: function () { w.remove(); importModelNames(); } }, has ? 'Import again…' : 'Import the zip…'),
        has ? h('button', { onclick: async function () { if (await ask('Forget the imported model names?', { ok: 'Forget', danger: true })) { await C.clear(); w.remove(); render(); } } }, 'Forget')
          : h('button', { onclick: function () { w.remove(); } }, 'Later'))));
  }


  // ---------------------------------------------------------------- Editor
  function pageEditor() {
    var page = h('div', { class: 'page' });
    if (liveAvailable()) {
      if (!S.editorMode) S.editorMode = S.doc ? 'files' : 'live';
      add(page, h('div', { class: 'seg', style: 'margin-bottom:12px' },
        h('button', { class: S.editorMode === 'live' ? 'on' : '', onclick: function () { S.editorMode = 'live'; render(); } }, 'On the pedal'),
        h('button', { class: S.editorMode === 'files' ? 'on' : '', onclick: function () { S.editorMode = 'files'; render(); } }, 'Files')));
      if (S.editorMode === 'live') { pageLive(page); return page; }
    }
    if (!S.doc) {
      var drop = h('div', { class: 'drop' },
        h('p', null, h('b', null, 'Drop a preset (.hlx) or setlist (.hls) here')),
        h('p', null, h('button', { class: 'primary', onclick: function () { openFile('editor'); } }, 'Open file…')),
        h('p', { class: 'muted small' }, 'Export them from HX Edit (Preset › Export, or Export on a setlist). Edit here, save, and import the file with HX Edit.'));
      ['dragover', 'dragenter'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
      drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
      drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0], 'editor'); });
      add(page, h('div', { class: 'card' }, h('h2', null, 'Preset editor'),
        h('p', null, 'Edit HX Stomp presets as files: the name, tempo, every block\'s settings and on/off state, and the snapshots.'),
        drop));
      if (S.set) add(page, setlistCard());
      add(page, h('div', { class: 'warn' }, liveAvailable()
        ? ['To change the preset on the pedal itself, switch to ', h('b', null, 'On the pedal'), ' above.']
        : [h('b', null, 'Live editing is in the Android app. '), 'Browsers can\'t reach the pedal\'s editing interface, so here it works on files. In Direct mode you can still turn the pedal\'s three parameter knobs and page through the blocks.']));
      return page;
    }
    var d = S.doc, p = d.preset;
    page.classList.add('lvpage');
    var nameIn = h('input', { type: 'text', maxlength: 16, value: HLX.presetName(p), class: 'grow fname', title: 'Preset name',
      oninput: function () { HLX.setPresetName(p, this.value); changed(); } });
    var g = p.tone.global || {};
    var tempoIn = h('input', { type: 'number', min: 20, max: 240, step: 0.1, class: 'ftempo', title: 'Tempo (BPM)', value: g['@tempo'] != null ? g['@tempo'] : 120,
      onchange: function () { g['@tempo'] = +this.value; HLX.setFloat(g, '@tempo'); changed(); } });
    var more = h('button', { class: 'icon', title: 'More', onclick: function () {
      popMenu(more, [
        d.fromSetlist != null ? ['Put back into the setlist', putBackInSetlist] : null,
        ['Undo all changes (revert)', revertDoc],
        ['Close the file', async function () { if (!S.dirty || await ask('Close without saving?', { ok: 'Close', danger: true })) { S.doc = null; render(); } }]]);
    } }, '⋮');
    add(page, h('div', { class: 'card lvbar' },
      h('div', { class: 'row nowrap' }, nameIn,
        h('span', { class: 'dirtydot', id: 'dirtyMark', title: 'Changed', style: S.dirty ? '' : 'display:none' }),
        tempoIn, h('span', { class: 'muted small' }, 'BPM'),
        h('button', { class: 'primary small', onclick: saveDoc }, 'Save'), more),
      h('div', { class: 'muted small', style: 'margin-top:6px' }, d.fileName + (d.fromSetlist != null ? ' · setlist position ' + label(d.fromSetlist) : '') + ' · import the saved file into HX Edit')));

    // chain
    var dsps = ['dsp0', 'dsp1'].filter(function (k) { return p.tone[k] && HLX.blocks(p, k).length; });
    var chainCard = h('div', { class: 'card' });
    dsps.forEach(function (dsp) {
      var bl = HLX.blocks(p, dsp), chain = h('div', { class: 'chaintiles' });
      if (dsps.length > 1) add(chainCard, h('div', { class: 'muted small' }, dsp === 'dsp0' ? 'DSP 1' : 'DSP 2'));
      [0, 1].forEach(function (path) {
        var row = bl.filter(function (x) { return (x.kind === 'input' || x.kind === 'output') ? (x.key.slice(-1) === (path ? 'B' : 'A')) : x.path === path && x.kind !== 'cab'; });
        if (!row.some(function (x) { return x.kind === 'block' || x.kind === 'split' || x.kind === 'join'; }) && path === 1) return;
        chain.appendChild(h('div', { class: 'trow' }, h('span', { class: 'tl' }, path ? 'B' : 'A'), row.map(function (x) { return blockChip(dsp, x); })));
      });
      add(chainCard, chain);
    });
    add(chainCard, h('p', { class: 'muted small', style: 'margin:8px 0 0' }, 'Tap a block to edit it · double-tap to turn it on or off · hold and drag onto another block to swap them'));
    if (!dsps.length) add(chainCard, h('p', { class: 'muted' }, 'This preset is empty.'));
    add(page, chainCard);

    if (S.block) add(page, blockCard(p, S.blockDsp, S.block));
    add(page, snapshotsCard(p));
    add(page, controllersCard(p));
    if (S.set) add(page, setlistCard());
    return page;
  }
  var FILE_ABBR = { Amp: 'AMP', Preamp: 'PRE', Cab: 'CAB', IR: 'IR', Distortion: 'DIST', Dynamics: 'DYN', EQ: 'EQ', Modulation: 'MOD', Delay: 'DLY', Reverb: 'REV',
    'Pitch/Synth': 'PITCH', 'Filter/Wah': 'FILT', 'Volume/Pan': 'VOL', Looper: 'LOOP', 'Send/Return': 'FX LP', Routing: '' };
  var lastFileTap = { key: '', t: 0 };
  function blockChip(dsp, x) {
    var b = x.b;
    if (x.kind !== 'block') {
      var t = x.kind === 'input' ? 'IN' : x.kind === 'output' ? 'OUT' : x.kind === 'split' ? '⑂' : x.kind === 'join' ? '⑃' : '';
      return h('div', { class: 'tile io', title: x.kind === 'split' ? 'Split' : x.kind === 'join' ? 'Merge' : (x.kind === 'input' ? 'Input ' : 'Output ') + x.key.slice(-1) }, t);
    }
    var off = b['@enabled'] === false;
    var el = h('div', { class: 'tile' + (off ? ' off' : '') + (S.block === x.key && S.blockDsp === dsp ? ' sel' : ''), style: '--bc:' + x.info.color, title: b['@model'], 'data-drop': dsp + '/' + x.key,
      onclick: function () {
        if (el.__dragged) return;
        var now = Date.now(), k = dsp + '/' + x.key;
        if (lastFileTap.key === k && now - lastFileTap.t < 350 && '@enabled' in b) { lastFileTap.t = 0; b['@enabled'] = off; changed(); render(); return; }
        lastFileTap = { key: k, t: now };
        if (S.block !== x.key || S.blockDsp !== dsp) { S.block = x.key; S.blockDsp = dsp; render(); }
      } },
      h('span', { class: 'tab' }, FILE_ABBR[x.info.cat] != null ? FILE_ABBR[x.info.cat] : x.info.cat.slice(0, 4).toUpperCase()),
      h('span', { class: 'tn' }, x.info.name));
    // drop on another block: the two swap places (path and position); snapshots and controllers follow, they go by block
    return dragChip(el, function (t) {
      var to = t.dataset.drop.split('/'), tone = S.doc.preset.tone;
      if (to[0] !== dsp) { toast('Blocks can only be swapped within the same DSP', 'err'); return; }
      var a = tone[dsp][x.key], c = tone[to[0]][to[1]];
      ['@path', '@position'].forEach(function (k) { var v = a[k]; a[k] = c[k]; c[k] = v; });
      changed(); render();
    });
  }
  function blockCard(p, dsp, key) {
    var b = p.tone[dsp] && p.tone[dsp][key];
    if (!b) return null;
    var info = HLX.modelInfo(b['@model']);
    var ctl = HLX.controlled(p, dsp, key);
    var card = h('div', { class: 'card insp', id: 'blockCard', style: '--bc:' + info.color });
    var off = b['@enabled'] === false;
    add(card, h('div', { class: 'row nowrap ihead' },
      '@enabled' in b ? h('button', { class: 'pwr big' + (off ? '' : ' lit'), title: off ? 'Turn on' : 'Turn off', onclick: function () { b['@enabled'] = off; changed(); render(); } }, '⏻') : null,
      h('div', { class: 'model grow' }, h('span', { class: 'cat' }, info.cat + (b['@stereo'] ? ' · stereo' : '')), h('span', { class: 'mn', title: b['@model'] }, info.name)),
      h('button', { class: 'icon', title: 'Close', onclick: function () { S.block = null; render(); } }, '✕')));
    var cabKey = b['@cab'], cb = cabKey && p.tone[dsp][cabKey];
    if (!cb) S.fileCabTab = false;
    if (cb) add(card, h('div', { class: 'seg tabs2' },
      h('button', { class: S.fileCabTab ? '' : 'on', onclick: function () { S.fileCabTab = false; render(); } }, info.name),
      h('button', { class: S.fileCabTab ? 'on' : '', onclick: function () { S.fileCabTab = true; render(); } }, 'Cab: ' + HLX.modelInfo(cb['@model']).name)));
    if (cb && S.fileCabTab) add(card, paramGrid(cb, HLX.controlled(p, dsp, cabKey)));
    else add(card, paramGrid(b, ctl));
    return card;
  }
  /** A file block's settings as knobs; ranges and names from the imported HX Edit data when there is some. */
  function paramGrid(b, ctl) {
    var grid = h('div', { class: 'knobs krow' });
    var cat = window.HXLive && HXLive.Catalog.data, meta = cat && (cat.meta[b['@model']] || cat.meta[String(b['@model']).replace(/(Mono|Stereo)$/, '')]) || {};
    HLX.params(b).forEach(function (k) {
      var v = b[k], c = ctl[k], m = meta[k], name = m ? m[0] : k.replace(/([a-z])([A-Z])/g, '$1 $2'), cell;
      var cc = m && m[4] && cat ? cat.ctl[m[4]] : null;
      if (false) { var bp = { name: name, t: 'b', v: v }; cell = chipFor(bp, { id: 'fp-' + k.replace(/\W/g, '_'), p: bp, set: function (x) { bp.v = x; b[k] = x; changed(); var ch = document.getElementById('fp-' + k.replace(/\W/g, '_')); if (ch) ch.__show(); } }); }
      else if (typeof v === 'boolean') cell = toggleCell(name, v, function (x) { b[k] = x; changed(); });
      else if (cc && cc.l) cell = listCell(name, v, cc.l, m[1] != null ? m[1] : 0, function (x) { b[k] = x; changed(); });
      else {
        var fl = HLX.isFloat(b, k);
        var lo = m && m[1] != null ? m[1] : (fl && v >= 0 && v <= 1 ? 0 : null), hi = m && m[2] != null ? m[2] : (fl && v >= 0 && v <= 1 ? 1 : null);
        var p = { t: fl ? 'f' : 'i', min: lo, max: hi, ctl: cc };
        if (lo == null || hi == null) {
          var inp = h('input', { type: 'number', class: 'knum', value: v, step: fl ? (Math.abs(v) <= 1 ? 0.01 : 0.1) : 1,
            onchange: function () { var x = +this.value; if (!isFinite(x)) return; b[k] = fl ? x : Math.round(x); changed(); } });
          cell = h('div', { class: 'kcell' }, h('div', { class: 'kbox' }, inp), h('div', { class: 'kname' }, name), h('div', { class: 'kv dim' }, ''));
        } else if (false) {
          var fp = { i: k, name: name, t: p.t, v: v, min: lo, max: hi, ctl: cc, def: m && m[5] != null ? m[5] : null };
          var fq = { id: 'fp-' + k.replace(/\W/g, '_'), p: fp, lo: lo, hi: hi,
            fmt: function (x) { return HXLive.display({ t: fp.t, v: x, min: lo, max: hi, ctl: cc }); },
            set: function (x) {
              if (!fl) x = Math.round(x); x = Math.min(hi, Math.max(lo, x));
              if (x === fp.v) return; fp.v = x; b[k] = x; if (fl) HLX.setFloat(b, k); changed();
              var ch = document.getElementById(fq.id); if (ch && ch.__show) ch.__show();
              if (L.focus && L.focus.id === fq.id) lvFocusBar(true);
            } };
          cell = chipFor(fp, fq);
        } else cell = ctlKnob({ name: name, title: k, value: v, min: lo, max: hi, int: !fl, def: m && m[5] != null ? m[5] : null,
          fmt: function (x) { return HXLive.display({ t: p.t, v: x, min: lo, max: hi, ctl: cc }); },
          parse: function (t) { return lvParse(p, t); },
          onchange: function (x) { b[k] = fl ? x : Math.round(x); if (fl) HLX.setFloat(b, k); changed(); } });
      }
      if (c) add(cell, h('span', { class: 'snapdot', title: controllerText(c) }, '● ' + controllerName(c['@controller'])));
      grid.appendChild(cell);
    });
    if (!grid.children.length) grid.appendChild(h('p', { class: 'muted' }, 'No settings.'));
    return grid;
  }
  function controllerName(n) {
    return ({ 1: 'EXP 1', 2: 'EXP 2', 9: 'Snapshot', 18: 'MIDI CC', 19: 'Snapshot' })[n] || ('controller ' + n);
  }
  function controllerText(c) {
    return controllerName(c['@controller']) + (c['@cc'] != null ? ' CC ' + c['@cc'] : '') + ': ' + c['@min'] + ' → ' + c['@max'];
  }
  function snapshotsCard(p) {
    var snaps = HLX.snapshots(p);
    var card = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Snapshots'));
    if (!snaps.length) { add(card, h('p', { class: 'muted' }, 'No snapshots in this preset.')); return card; }
    var keys = [];
    ['dsp0', 'dsp1'].forEach(function (dsp) {
      HLX.blocks(p, dsp).forEach(function (x) { if (x.kind === 'block') keys.push({ dsp: dsp, key: x.key, info: x.info }); });
    });
    var showN = Math.max(snapCount(), snaps.filter(function (s) { return s.s['@valid']; }).length);
    snaps = snaps.slice(0, Math.max(showN, 1));
    var t = h('table', { class: 'grid snaps' });
    t.appendChild(h('tr', null, h('th', null, ''), snaps.map(function (s) {
      return h('th', null, h('input', { type: 'text', maxlength: 16, value: s.s['@name'] || ('SNAPSHOT ' + (s.index + 1)),
        oninput: function () { s.s['@name'] = this.value; s.s['@custom_name'] = true; changed(); } }));
    })));
    t.appendChild(h('tr', null, h('td', { class: 'muted' }, 'Tempo'), snaps.map(function (s) {
      return h('td', null, h('input', { type: 'number', step: 0.1, min: 20, max: 240, value: s.s['@tempo'] != null ? s.s['@tempo'] : 120,
        onchange: function () { s.s['@tempo'] = +this.value; HLX.setFloat(s.s, '@tempo'); changed(); } }));
    })));
    keys.forEach(function (k) {
      t.appendChild(h('tr', null, h('td', null, h('span', { style: 'color:' + k.info.color }, '■ '), k.info.name),
        snaps.map(function (s) {
          var bl = s.s.blocks && s.s.blocks[k.dsp];
          var on = bl && k.key in bl ? bl[k.key] : null;
          return h('td', null, h('input', { type: 'checkbox', checked: on === null ? p.tone[k.dsp][k.key]['@enabled'] !== false : on, title: 'Block on in this snapshot',
            onchange: function () { s.s.blocks = s.s.blocks || {}; s.s.blocks[k.dsp] = s.s.blocks[k.dsp] || {}; s.s.blocks[k.dsp][k.key] = this.checked; changed(); } }));
        })));
    });
    // per-snapshot parameter values
    snaps.forEach(function (s) {
      var c = s.s.controllers || {};
      Object.keys(c).forEach(function (dsp) {
        Object.keys(c[dsp] || {}).forEach(function (bk) {
          Object.keys(c[dsp][bk] || {}).forEach(function (pn) {
            var rowId = 'snp-' + dsp + bk + pn;
            var row = t.querySelector('[data-r="' + rowId + '"]');
            if (!row) {
              var blk = p.tone[dsp] && p.tone[dsp][bk];
              row = h('tr', { 'data-r': rowId }, h('td', null, (blk ? HLX.modelInfo(blk['@model']).name : bk) + ' › ', h('b', null, pn)),
                snaps.map(function () { return h('td'); }));
              t.appendChild(row);
            }
            var o = c[dsp][bk][pn], v = o['@value'], cell = row.children[1 + snaps.indexOf(s)];
            cell.innerHTML = '';
            cell.appendChild(typeof v === 'boolean'
              ? h('input', { type: 'checkbox', checked: v, onchange: function () { o['@value'] = this.checked; changed(); } })
              : h('input', { type: 'number', value: v, step: 0.01, onchange: function () { var x = +this.value; if (isFinite(x)) { o['@value'] = HLX.isFloat(o, '@value') ? x : Math.round(x); changed(); } } }));
          });
        });
      });
    });
    add(card, h('div', { style: 'overflow-x:auto' }, t));
    add(card, h('p', { class: 'muted small', style: 'margin:8px 0 0' }, 'Rows with a ', h('b', null, '›'), ' are settings that change per snapshot.'));
    return card;
  }
  function controllersCard(p) {
    var c = p.tone.controller, rows = [];
    if (c) Object.keys(c).forEach(function (dsp) {
      Object.keys(c[dsp] || {}).forEach(function (bk) {
        var blk = p.tone[dsp] && p.tone[dsp][bk];
        Object.keys(c[dsp][bk] || {}).forEach(function (pn) {
          var o = c[dsp][bk][pn];
          rows.push(h('tr', null, h('td', null, blk ? HLX.modelInfo(blk['@model']).name : bk), h('td', null, pn),
            h('td', null, controllerName(o['@controller']) + (o['@cc'] != null ? ' ' + o['@cc'] : '')),
            h('td', null, numIn(o, '@min')), h('td', null, numIn(o, '@max'))));
        });
      });
    });
    if (!rows.length) return null;
    return h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Controller assignments'),
      h('table', { class: 'grid' }, h('tr', null, h('th', null, 'Block'), h('th', null, 'Setting'), h('th', null, 'Controlled by'), h('th', null, 'Min'), h('th', null, 'Max')), rows));
  }
  function numIn(o, k) {
    if (typeof o[k] === 'boolean') return h('input', { type: 'checkbox', checked: o[k], onchange: function () { o[k] = this.checked; changed(); } });
    return h('input', { type: 'number', value: o[k], step: 0.01, onchange: function () { var x = +this.value; if (isFinite(x)) { o[k] = x; changed(); } } });
  }
  function setlistCard() {
    var sl = S.set;
    return h('div', { class: 'card' }, h('div', { class: 'row' }, h('b', null, 'Setlist: ' + sl.fileName), h('span', { class: 'grow' }),
      dropdown({ placeholder: 'Open a preset from the setlist…', keep: true, value: '',
        options: sl.presets.map(function (pp, i) { return HLX.isEmptyPreset(pp) ? null : [i, label(i) + '  ' + HLX.presetName(pp)]; }).filter(Boolean),
        onchange: function (v) { openFromSetlist(+v); } }),
      h('button', { onclick: saveSetlist, title: 'Experimental: save the whole setlist with your changes' }, 'Save setlist .hls'),
      h('button', { onclick: function () { S.set = null; render(); } }, 'Close')));
  }
  function fileName(base, ext) { return (base || 'preset').replace(/[\\/:*?"<>|]+/g, '_').trim() + ext; }
  function saveDoc() {
    var d = S.doc;
    PF.saveFile(HLX.presetFile(d.doc), fileName(HLX.presetName(d.preset), '.hlx'))
      .then(function () { S.dirty = false; S.docOrig = HLX.stringify(d.doc); toast('Saved — import it with HX Edit'); render(); }, errToast);
  }
  function revertDoc() {
    if (!S.dirty) return;
    var doc = HLX.parse(S.docOrig);
    S.doc.doc = doc; S.doc.preset = HLX.presetOf(doc); S.dirty = false; render();
  }
  function putBackInSetlist() {
    var i = S.doc.fromSetlist, src = S.set.presets[i];
    var p = S.doc.preset;
    src.tone = p.tone; if (src.meta) src.meta.name = HLX.presetName(p); else src.meta = p.meta;
    var n = names(); if (i < n.length) { n[i] = HLX.presetName(p); saveSettings(); }
    S.dirty = false; toast('Put back into the setlist — save the setlist to keep it');
  }
  async function saveSetlist() {
    try {
      var blob = await HLX.setlistFile(S.set);
      await PF.saveFile(blob, S.set.fileName.replace(/\.hls$/i, '') + '-edited.hls');
      toast('Setlist saved (experimental) — import it with HX Edit');
    } catch (e) { errToast(e); }
  }

  // ---------------------------------------------------------------- MIDI page
  function pageMidi() {
    var pcIn = h('input', { type: 'number', min: 0, max: 127, value: S.preset || 0 });
    var ccN = h('input', { type: 'number', min: 0, max: 127, value: 69 }), ccV = h('input', { type: 'number', min: 0, max: 127, value: 0 });
    return h('div', { class: 'page' },
      h('button', { class: 'small', style: 'margin-bottom:10px', onclick: function () { setPage('system'); } }, '‹ System'),
      notConnectedNote(),
      h('div', { class: 'card' }, h('h2', null, 'Send'),
        h('div', { class: 'sendgrid' },
          h('span', null, 'Program'), pcIn, h('span'), h('button', { disabled: !S.midi.connected, onclick: function () { selectPreset(+pcIn.value); } }, 'Send PC'),
          h('span', null, 'CC / value'), ccN, ccV, h('button', { disabled: !S.midi.connected, onclick: function () { cc(+ccN.value, +ccV.value); } }, 'Send CC')),
        h('p', { class: 'muted small', style: 'margin:8px 0 0' }, 'On MIDI channel ' + CFG.ch + (liveAvailable() ? ', as on the pedal.' : ' (change it under System).'))),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { class: 'grow', style: 'margin:0' }, 'Monitor'),
        h('button', { class: S.logPaused ? 'on' : '', onclick: function () { S.logPaused = !S.logPaused; this.classList.toggle('on', S.logPaused); } }, 'Pause'),
        h('button', { onclick: function () { S.log = []; renderMonitor(); } }, 'Clear')),
        h('div', { class: 'mon', id: 'mon', style: 'margin-top:10px' })), setTimeout(renderMonitor, 0) && null);
  }
  function renderMonitor() {
    var m = $('mon'); if (!m) return;
    m.innerHTML = '';
    if (!S.log.length) { m.appendChild(h('div', { class: 'muted' }, 'Nothing yet. Messages from and to the pedal show up here (MIDI clock is left out).')); return; }
    S.log.slice(-200).forEach(function (l) {
      m.appendChild(h('div', { class: l.dir }, l.t + ' ' + (l.dir === 'in' ? '◀ ' : '▶ ') + l.hex.padEnd(10) + ' ' + l.txt));
    });
    m.scrollTop = m.scrollHeight;
  }

  // ---------------------------------------------------------------- System
  function pageSystem() {
    var page = h('div', { class: 'page' });
    if (liveAvailable()) add(page, pedalSettingsCard());

    function sel(key, opts, after) {
      return dropdown({ value: CFG[key], options: opts, onchange: function (v) { CFG[key] = isNaN(+v) || key === 'port' ? v : +v; saveSettings(); if (after) after(); renderStatus(); } });
    }
    var chs = []; for (var c = 1; c <= 16; c++) chs.push([c, 'Channel ' + c]);
    var ports = (S.midi.ports || []).map(function (n) { return [n, n]; });
    var form = h('div', { class: 'form' },
      'Pedal', sel('model', [['stomp', 'HX Stomp (126 presets, 3 snapshots)'], ['xl', 'HX Stomp XL (128 presets, 4 snapshots)']], function () { CFG.names = null; names(); }),
      liveAvailable() ? null : 'MIDI channel', liveAvailable() ? null : sel('ch', chs),
      'Footswitches', sel('fsMode', [['latch', 'Latching: tap on, tap off (like most effects)'], ['momentary', 'Momentary: on while held']], render),
      'Preset numbers', sel('numbering', [['bank', 'Banks (00A, 00B, 00C …)'], ['num', 'Numbers (000–125)']]),
      'Firmware', sel('fw', [['auto', 'Find out from the pedal' + (CFG.model !== 'xl' && CFG.hxtraSeen ? ' (HXtra found)' : '')], ['stock', 'Line 6 (stock)'], ['hxtra', 'HXtra']], render),
      'Theme', sel('theme', [['auto', 'Like the system'], ['light', 'Light'], ['dark', 'Dark']], applyTheme),
      PF.isAndroid ? null : 'MIDI device', PF.isAndroid ? null : h('div', { class: 'row' }, sel('port', [['', 'Find the HX Stomp by itself']].concat(ports)),
        h('button', { onclick: function () { S.midi.disconnect(); connect(CFG.port); } }, 'Connect')));
    var monitorCard = h('div', { class: 'card row nowrap' }, h('div', { class: 'grow' }, h('b', null, 'MIDI monitor'), h('div', { class: 'muted small' }, 'See what goes to and from the pedal, and send your own messages. For troubleshooting.')),
      h('button', { class: 'small', onclick: function () { setPage('midi'); } }, 'Open'));
    add(page, h('div', { class: 'card' }, h('h2', null, 'App settings'), form,
      h('label', { class: 'switchrow', style: 'margin-top:12px' },
        h('span', { class: 'grow' }, 'Send MIDI clock', h('span', { class: 'muted small', style: 'display:block' }, 'The pedal follows the app\'s tempo when Rx MIDI Clock is USB or Auto')),
        h('input', { type: 'checkbox', class: 'switch', checked: S.clockOut, disabled: !S.midi.connected, onchange: function () {
          S.clockOut = this.checked;
          if (S.clockOut) S.midi.clockStart(S.tempo); else S.midi.clockStop();
        } }))));

    var palette = ['#9a7bff', '#3ccf6b', '#ff4a3d', '#3b82f6', '#f5a524', '#ec4899', '#14b8a6', '#e5e7eb'];
    add(page, h('div', { class: 'card' }, h('h2', null, 'Footswitch labels'),
      h('p', { class: 'muted' }, 'Shown on the on-screen pedal. The pedal\'s own labels can\'t be read over MIDI.'),
      h('div', { class: 'form' }, CFG.fs.map(function (f, i) {
        return [h('span', null, 'FS' + (i + 1) + (i > 2 ? ' (external)' : '')),
          h('div', { class: 'row' }, h('input', { type: 'text', maxlength: 14, value: f.label, oninput: function () { f.label = this.value; saveSettings(); } }),
            h('div', { class: 'colors' }, palette.map(function (c) {
              return h('button', { class: f.color === c ? 'sel' : '', style: 'background:' + c, title: c,
                onclick: function () { f.color = c; saveSettings(); render(); } });
            })))];
      }))));
    add(page, monitorCard);
    return page;
  }

  // ---------------------------------------------------------------- Help
  function pageHelp() {
    return h('div', { class: 'page' },
      h('div', { class: 'warn' }, h('b', null, 'Experimental and under development. '), 'Independent hobby project, not affiliated with Line 6 or Yamaha Guitar Group.'),
      h('div', { class: 'card helpcard' }, h('h2', null, 'Pages'),
        h('dl', null,
          h('dt', null, 'Direct'), h('dd', null, 'Play the pedal from the screen: footswitches, knobs, presets, snapshots, tuner, tempo, looper and EXP pedals.'),
          h('dt', null, 'Presets'), h('dd', null, 'Tap a preset to switch to it. ⋯ or hold and drag to rename, copy, move, swap or delete.'),
          h('dt', null, 'Editor'), h('dd', null, 'Edit the preset on the pedal, live. Or open .hlx/.hls files from HX Edit under Files.'),
          h('dt', null, 'System'), h('dd', null, 'The pedal\'s Global Settings and EQ, the app\'s settings, and a MIDI monitor for troubleshooting. Tap the connection button at the top for the pedal setup.'))),
      h('div', { class: 'card helpcard' }, h('h2', null, 'In the editor'),
        h('ul', null,
          h('li', null, 'Tap a block to edit it, double-tap to turn it on or off.'),
          h('li', null, 'Hold a block and drag it: onto another block to swap them, between blocks or onto path B to move it there.'),
          h('li', null, 'Tap ⑂ or ⑃ for the split and the mixer.'),
          h('li', null, 'Select an IR block to see, upload, rename or delete the IRs on the pedal.'),
          h('li', null, h('b', null, 'Controllers'), ' puts a setting on EXP 1/2, a footswitch, snapshots or MIDI.'),
          h('li', null, '⋮ has tempo, footswitch labels and colours, saving a block as a favourite, and saving the preset.'),
          h('li', null, 'Model names come from your own HX Edit. ', h('a', { href: '#', onclick: function (e) { e.preventDefault(); modelNamesGuide(); } }, 'How to import them'), '.'))),
      h('div', { class: 'card helpcard' }, h('h2', null, 'If something goes wrong'),
        h('ul', null,
          h('li', null, 'Close HX Edit while the app is connected: only one of them can talk to the pedal.'),
          h('li', null, 'If Direct does nothing, tap the connection button at the top: it shows the pedal setup the app needs.'),
          h('li', null, 'If the pedal stops responding, unplug its power for a moment and connect again.'))),
      midiTableCard(),
      h('div', { class: 'card' }, h('h2', null, 'About'),
        h('p', null, 'HX Stomp Control ' + VERSION + (PF.isDemo ? ' · demo mode' : '') + (PF.isAndroid ? ' · Android app' : ' · web') + ' · © 2026 Jon Solberg. Free software under the GNU GPL v3 or later.'),
        h('p', null, h('a', { href: 'https://github.com/jonsolberg/hxstompcontrol', target: '_blank', rel: 'noopener' }, 'Source on GitHub'), ' · ',
          h('a', { href: 'https://jonsolberg.se:8080/', target: '_blank', rel: 'noopener' }, 'jonsolberg.se'), ' · ',
          h('a', { href: 'https://ko-fi.com/jonsolberg', target: '_blank', rel: 'noopener' }, '❤️ Support me on Ko-fi')),
        h('div', { class: 'row nowrap aboutbtns' },
          h('button', { onclick: function () { location.href = PF.isDemo ? location.pathname : '?demo'; } }, PF.isDemo ? 'Leave the demo' : 'Try the demo'),
          PF.isAndroid ? h('button', { onclick: function () { var pre = $('usblog'); pre.style.display = ''; pre.textContent = PF.Pedal.log() || '(empty)'; } }, 'Show USB log') : null,
          h('button', { onclick: async function () { if (await ask('Reset all app settings and preset names?', { ok: 'Reset', danger: true })) { localStorage.removeItem(KEY); location.reload(); } } }, 'Reset settings')),
        h('pre', { id: 'usblog', class: 'mon', style: 'display:none;margin-top:10px;white-space:pre-wrap' }),
        h('p', { class: 'muted small' }, 'Line 6, HX Stomp, HX Edit and Helix are trademarks of Yamaha Guitar Group, Inc.')));
  }
  /** The CCs Direct mode sends, folded away behind a button. */
  function midiTableCard() {
    var rows = window.HXMidiMap.TABLE.map(function (r) { return h('tr', null, h('td', null, String(r[0])), h('td', null, r[1]), h('td', null, r[2])); });
    var body = h('div', { style: 'display:none' },
      h('p', { class: 'muted small' }, 'Program Change 0–125 picks a preset; these CCs do the rest, on the pedal\'s MIDI base channel.'),
      h('table', { class: 'grid' }, h('tbody', null, h('tr', null, h('th', null, 'CC'), h('th', null, 'Values'), h('th', null, 'What it does')), rows)));
    var btn = h('button', { class: 'small', onclick: function () { var open = body.style.display === 'none'; body.style.display = open ? '' : 'none'; btn.textContent = open ? 'Hide' : 'Show'; } }, 'Show');
    return h('div', { class: 'card helpcard' }, h('div', { class: 'row nowrap' }, h('h2', { class: 'grow', style: 'margin:0' }, 'MIDI messages Direct sends'), btn), body);
  }

  // ------------------------------------------------------------------ start
  function applyTheme() {
    if (CFG.theme === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', CFG.theme);
  }
  window.hxBack = function () { if (S.page === 'midi') { setPage('system'); return true; } if (S.page !== 'direct') { setPage('direct'); return true; } return false; };
  window.addEventListener('beforeunload', function (e) { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });
  document.querySelectorAll('nav.tabs button').forEach(function (b) { b.addEventListener('click', function () { setPage(b.dataset.page); }); });
  $('status').addEventListener('click', statusPanel);
  // Number fields keep to their range (MIDI values 0–127 and the like), before any field's own handler sees the value
  function clampNumber(e, final) {
    var t = e.target; if (!t || t.type !== 'number') return;
    if (t.value === '') { if (final && t.min !== '') t.value = t.min; return; }
    var v = Number(t.value), lo = t.min !== '' ? Number(t.min) : -Infinity, hi = t.max !== '' ? Number(t.max) : Infinity;
    if (isNaN(v)) { t.value = t.min !== '' ? t.min : ''; return; }
    if (!t.step || t.step === '1') v = Math.round(v);
    if (v > hi) v = hi; if (final && v < lo) v = lo;
    if (String(v) !== t.value) t.value = String(v);
  }
  document.addEventListener('input', function (e) { clampNumber(e, false); }, true);
  document.addEventListener('change', function (e) { clampNumber(e, true); }, true);
  document.addEventListener('dragover', function (e) { e.preventDefault(); });
  document.addEventListener('drop', function (e) { e.preventDefault(); if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0], 'editor'); });

  applyTheme();
  document.body.insertAdjacentHTML('beforeend', '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>' +
    '</defs></svg>');
  if (LV) LV.Catalog.load().then(function () { L.catLoaded = true; if (S.page === 'editor') render(); });
  var start = (location.hash || '').replace('#', '');
  setPage(['direct', 'presets', 'editor', 'midi', 'system', 'help'].indexOf(start) >= 0 ? start : 'direct');
  renderStatus();
  S.midi.autoConnect(function (n) {
    toast('Connected: ' + n); renderStatus(); render();
    if (PF.isDemo) { S.preset = 2; S.snapshot = 0; if (!names().some(Boolean)) { PF.demoNames.forEach(function (x, i) { if (i < count()) names()[i] = x; }); } refreshDirect(); }
  });
  // plugging the pedal in while the live editor is open connects it too
  var midiAdded = window.__hxMidiAdded;
  window.__hxMidiAdded = function () {
    if (midiAdded) midiAdded();
    if (S.page === 'editor' && S.editorMode !== 'files' && !L.conn && !L.busy && liveAvailable()) setTimeout(function () { if (pedalPresent()) liveConnect(); }, 800);
  };
})();

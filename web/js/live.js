/*
 * HX Stomp Control — live editing on the pedal (Android app, and a demo pedal anywhere).
 * Copyright (C) 2026 Jon Solberg — GPL-3.0-or-later (see LICENSE).
 *
 * The app talks to the pedal's editor interface the way HX Edit does (see live/ in the app; the
 * protocol is fretwire's documentation, MIT). Model and parameter names are not part of that
 * traffic: they come from the user's own HX Edit installation, imported once (Helix.sym,
 * HelixModelDefs.bin, the *.models files and HelixControls.json). None of Line 6's data ships here.
 */
(function (root) {
  'use strict';
  var PF = root.HXPlatform;
  var Native = root.HXNative || null;

  // ------------------------------------------------------------------ MessagePack (for HelixModelDefs.bin)
  function mpDecode(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), p = 0, td = new TextDecoder();
    function str(n) { var s = td.decode(u8.subarray(p, p + n)); p += n; return s; }
    function bin(n) { var b = u8.subarray(p, p + n); p += n; return b; }
    function arr(n) { var a = new Array(n); for (var i = 0; i < n; i++) a[i] = val(); return a; }
    function map(n) { var o = {}; for (var i = 0; i < n; i++) { var k = val(); o[String(k).replace(/\0+$/, '')] = val(); } return o; }
    function val() {
      var t = u8[p++], v;
      if (t === undefined) throw new Error('MessagePack data ended early');
      if (t <= 0x7f) return t;
      if (t >= 0xe0) return t - 256;
      if (t >= 0x80 && t <= 0x8f) return map(t & 15);
      if (t >= 0x90 && t <= 0x9f) return arr(t & 15);
      if (t >= 0xa0 && t <= 0xbf) return str(t & 31);
      switch (t) {
        case 0xc0: return null; case 0xc2: return false; case 0xc3: return true;
        case 0xc4: v = u8[p]; p += 1; return bin(v);
        case 0xc5: v = dv.getUint16(p); p += 2; return bin(v);
        case 0xc6: v = dv.getUint32(p); p += 4; return bin(v);
        case 0xca: v = dv.getFloat32(p); p += 4; return v;
        case 0xcb: v = dv.getFloat64(p); p += 8; return v;
        case 0xcc: return u8[p++];
        case 0xcd: v = dv.getUint16(p); p += 2; return v;
        case 0xce: v = dv.getUint32(p); p += 4; return v;
        case 0xcf: v = dv.getUint32(p) * 4294967296 + dv.getUint32(p + 4); p += 8; return v;
        case 0xd0: return dv.getInt8(p++);
        case 0xd1: v = dv.getInt16(p); p += 2; return v;
        case 0xd2: v = dv.getInt32(p); p += 4; return v;
        case 0xd3: v = dv.getInt32(p) * 4294967296 + dv.getUint32(p + 4); p += 8; return v;
        case 0xd9: v = u8[p]; p += 1; return str(v);
        case 0xda: v = dv.getUint16(p); p += 2; return str(v);
        case 0xdb: v = dv.getUint32(p); p += 4; return str(v);
        case 0xdc: v = dv.getUint16(p); p += 2; return arr(v);
        case 0xdd: v = dv.getUint32(p); p += 4; return arr(v);
        case 0xde: v = dv.getUint16(p); p += 2; return map(v);
        case 0xdf: v = dv.getUint32(p); p += 4; return map(v);
      }
      throw new Error('Unsupported MessagePack type 0x' + t.toString(16));
    }
    return val();
  }

  // ------------------------------------------------------------------ .zip reading (stored and deflated entries)
  async function inflateRaw(data) {
    var ds = new DecompressionStream('deflate-raw');
    var out = new Response(new Blob([data]).stream().pipeThrough(ds));
    return new Uint8Array(await out.arrayBuffer());
  }
  async function unzip(buf) {
    var u8 = new Uint8Array(buf), dv = new DataView(buf), files = {};
    var e = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('Not a .zip file');
    var n = dv.getUint16(e + 10, true), off = dv.getUint32(e + 16, true), td = new TextDecoder();
    for (var k = 0; k < n; k++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      var method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true);
      var nlen = dv.getUint16(off + 28, true), xlen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true);
      var local = dv.getUint32(off + 42, true);
      var name = td.decode(u8.subarray(off + 46, off + 46 + nlen));
      off += 46 + nlen + xlen + clen;
      var base = name.split('/').pop();
      if (!wanted(base)) continue;
      var start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      var data = u8.slice(start, start + csize);
      files[base] = method === 0 ? data : method === 8 ? await inflateRaw(data) : null;
    }
    return files;
  }
  function wanted(name) { return /^(Helix\.sym|HelixModelDefs\.bin|HelixControls\.json|.+\.models)$/.test(name); }

  // ------------------------------------------------------------------ the model catalog
  var CAT = {
    1: ['Amp', '#e5484d'], 2: ['Cab', '#c2703d'], 3: ['Distortion', '#f5a524'], 4: ['Dynamics', '#f2d544'],
    6: ['Filter', '#ec4899'], 7: ['Pitch/Synth', '#a855f7'], 8: ['Modulation', '#3b82f6'], 9: ['Delay', '#22c55e'],
    10: ['Reverb', '#f97316'], 11: ['Wah', '#ec4899'], 12: ['Send/Return', '#0ea5e9'], 13: ['Preamp', '#e5484d'],
    14: ['EQ', '#9a9a9a'], 15: ['Looper', '#14b8a6'], 16: ['IR', '#c2703d'], 17: ['Volume/Pan', '#64748b'],
    19: ['Cab (Mic+IR)', '#c2703d'], 100: ['Amp+Cab', '#e5484d'], 101: ['Cab (Dual)', '#c2703d']
  };
  var PICKER_ORDER = [3, 4, 14, 6, 11, 8, 9, 10, 7, 100, 1, 13, 2, 19, 101, 16, 17, 12, 15];
  function canon(c) { return c === 5 ? 7 : c; }
  function splitVariant(s) {
    var m = /^(.*?)(Mono|Stereo)$/.exec(s || '');
    return m ? [m[1], m[2]] : [s, null];
  }
  function isDualCab(s) { return /^HD2_CabMicIr_/.test(s) && /WithPan$/.test(s); }

  /** Turns HX Edit's files into the small catalog the app keeps. [files]: name → Uint8Array. */
  function buildCatalog(files) {
    var td = new TextDecoder();
    function json(name) { return files[name] ? JSON.parse(td.decode(files[name])) : null; }
    var sym = json('Helix.sym');
    if (!Array.isArray(sym)) throw new Error('Helix.sym is missing or isn\'t the file from HX Edit');
    var cat = { v: 1, syms: [], names: {}, meta: {}, cab: {}, ctl: {} };
    sym.forEach(function (e) { cat.syms.push([e.symbol, e.parameters || []]); });

    if (files['HelixModelDefs.bin']) {
      var defs = mpDecode(files['HelixModelDefs.bin']);
      (Array.isArray(defs) ? defs : []).forEach(function (d) {
        if (!d || typeof d.symbolicID !== 'string') return;
        var id = d.symbolicID.replace(/\0+$/, '');
        cat.names[id] = [typeof d.name === 'string' ? d.name.replace(/\0+$/, '') : '', typeof d.category === 'number' ? d.category : null];
      });
    }
    Object.keys(files).filter(function (n) { return /\.models$/.test(n); }).forEach(function (n) {
      var list; try { list = JSON.parse(td.decode(files[n])); } catch (e) { return; }
      if (!Array.isArray(list)) return;
      list.forEach(function (m) {
        if (!m || !m.symbolicID) return;
        if (!cat.names[m.symbolicID] && m.name) cat.names[m.symbolicID] = [m.name, m.category != null ? m.category : null];
        if (m.cablink) cat.cab[m.symbolicID] = m.cablink;
        var meta = {};
        (m.params || []).forEach(function (p) {
          if (!p || !p.symbolicID) return;
          meta[p.symbolicID] = [p.name || p.symbolicID, num(p.min), num(p.max), p.valueType != null ? p.valueType : null, p.displayType || null,
            typeof p.default === 'boolean' ? p.default : num(p.default)];
        });
        cat.meta[m.symbolicID] = meta;
      });
    });
    var ctl = json('HelixControls.json');
    if (ctl && typeof ctl === 'object') {
      Object.keys(ctl).forEach(function (name) {
        var c = ctl[name];
        for (var i = 0; i < 8 && c && typeof c.alias === 'string' && ctl[c.alias]; i++) c = ctl[c.alias];
        if (!c || typeof c !== 'object') return;
        if (c.isDiscrete === true) {
          if (Array.isArray(c.format) && c.format.length && c.format.every(function (x) { return typeof x === 'string'; })) cat.ctl[name] = { l: c.format };
          return;
        }
        var rules = [];
        var units = function (x) { var t = x.formatUnits != null ? x.formatUnits : x.format; return typeof t === 'string' ? t : null; };
        if (Array.isArray(c.format)) c.format.forEach(function (x) {
          var t = x && units(x); if (t == null) return;
          rules.push([num(x.lowerBound), num(x.upperBound), x.unitsMultiplier != null ? +x.unitsMultiplier : 1, t]);
        });
        else if (units(c) != null) rules.push([null, null, 1, units(c)]);
        if (!rules.length) return;
        var o = { r: rules };
        if (typeof c.dspToDisplayScale === 'number') o.s = c.dspToDisplayScale;
        else if (typeof c.minimumValue === 'number' && typeof c.maximumValue === 'number') o.span = [c.minimumValue, c.maximumValue];
        cat.ctl[name] = o;
      });
    }
    if (!Object.keys(cat.names).length) throw new Error('No model names found. Add HelixModelDefs.bin and the .models files too.');
    return cat;
  }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }

  var DB = 'hx-live', STORE = 'kv';
  function idb(mode, fn) {
    return new Promise(function (res, rej) {
      var open = indexedDB.open(DB, 1);
      open.onupgradeneeded = function () { open.result.createObjectStore(STORE); };
      open.onerror = function () { rej(open.error); };
      open.onsuccess = function () {
        var tx = open.result.transaction(STORE, mode), st = tx.objectStore(STORE), r = fn(st);
        tx.oncomplete = function () { res(r && r.result); open.result.close(); };
        tx.onerror = function () { rej(tx.error); };
      };
    });
  }

  var Catalog = {
    data: null, source: null,
    load: async function () {
      if (PF.isDemo) { this.data = DEMO_CATALOG; this.source = 'demo'; return this.data; }
      try { var d = await idb('readonly', function (s) { return s.get('catalog'); }); if (d && d.v === 1) { this.data = d; this.source = 'HX Edit'; } } catch (e) { console.error(e); }
      return this.data;
    },
    importFiles: async function (fileList) {
      var files = {};
      for (var i = 0; i < fileList.length; i++) {
        var f = fileList[i], buf = await f.arrayBuffer();
        if (/\.zip$/i.test(f.name)) { var z = await unzip(buf); Object.keys(z).forEach(function (k) { if (z[k]) files[k] = z[k]; }); }
        else if (wanted(f.name)) files[f.name] = new Uint8Array(buf);
      }
      var cat = buildCatalog(files);
      await idb('readwrite', function (s) { return s.put(cat, 'catalog'); });
      this.data = cat; this.source = 'HX Edit';
      return { models: cat.syms.length, named: Object.keys(cat.names).length, files: Object.keys(files).length };
    },
    clear: async function () { await idb('readwrite', function (s) { return s.delete('catalog'); }); this.data = null; },

    /** What's known about the model at a Helix.sym index. */
    model: function (index) {
      var d = this.data, e = d && d.syms[index];
      // HXtra's own block, which HX Edit's files don't have
      if (!e && index === 555 && this.hxtra) return { name: 'NAM A2 Lite', cat: 3, catName: 'NAM', color: '#c08457', sym: null, base: null, hxtra: true,
        params: ['Model'].concat([2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (n) { return 'Setting' + n; })), meta: { Model: ['Capture', 1, 128, 0, null, 1] } };
      if (!e) return { name: index == null ? '' : 'Model ' + index, cat: null, color: '#8b8f98', params: null, sym: null, base: null };
      var sv = splitVariant(e[0]), base = sv[0];
      var nm = d.names[e[0]] || d.names[base] || null;
      var c = nm && nm[1] != null ? canon(nm[1]) : null;
      return { name: (nm && nm[0]) || base, cat: c, catName: c != null && CAT[c] ? CAT[c][0] : '', color: c != null && CAT[c] ? CAT[c][1] : '#8b8f98',
        params: e[1], sym: e[0], base: base, variant: sv[1], meta: d.meta[base] || {} };
    },
    indexOf: function (symbol) {
      var s = this.data ? this.data.syms : [];
      for (var i = 0; i < s.length; i++) if (s[i][0] === symbol) return i;
      return -1;
    },
    /** The models to pick from in a category, one per model (Mono unless [stereo]). */
    choices: function (category, stereo) {
      var d = this.data, self = this;
      if (!d) return [];
      if (category === 100) {
        return this.choices(1, stereo).map(function (c) {
          var cab = d.cab[c.base]; var pi = cab ? self.indexOf(cab) : -1;
          return pi >= 0 ? { index: c.index, paired: pi, name: c.name, base: c.base } : null;
        }).filter(Boolean);
      }
      var out = [], chosen = {};
      d.syms.forEach(function (e, idx) {
        var s = e[0], sv = splitVariant(s), base = sv[0];
        var nm = d.names[s] || d.names[base];
        if (!nm || !nm[0]) return;
        if (category === 101) { if (isDualCab(s)) out.push({ index: idx, paired: idx, name: nm[0], base: s, dual: true }); return; }
        if (canon(nm[1]) !== category || isDualCab(base)) return;
        var want = stereo ? 'Stereo' : 'Mono';
        var prev = chosen[base];
        if (prev && (prev.variant === want || sv[1] !== want)) return;
        chosen[base] = { index: idx, paired: -1, name: nm[0], base: base, variant: sv[1] };
      });
      if (category !== 101) out = Object.keys(chosen).map(function (k) { return chosen[k]; });
      out.sort(function (a, b) { return a.name.localeCompare(b.name) || a.base.localeCompare(b.base); });
      for (var i = 0; i < out.length;) {
        var j = i + 1; while (j < out.length && out[j].name === out[i].name) j++;
        if (j - i > 1) for (var k = i; k < j; k++) out[k].name += ' (' + typeToken(out[k].base) + ')';
        i = j;
      }
      return out;
    },
    /** A dual cab goes in as its single cab first. */
    dualSingle: function (index) {
      var e = this.data && this.data.syms[index];
      return e && isDualCab(e[0]) ? this.indexOf(e[0].replace(/WithPan$/, '')) : -1;
    },
    /** Name, range and how to show each of a block's values. */
    describe: function (index, values) {
      var m = this.model(index), d = this.data, out = [];
      var names = m.params || [];
      (values || []).forEach(function (tv, i) {
        var extra = !!m.params && i >= names.length;
        var lone = i === names.length && values.length === names.length + 1;
        var pname = names[i] || (lone ? (m.cat === 2 || m.cat === 19 ? 'Mic' : 'Trails') : '#' + (i + 1));
        var meta = (m.meta && m.meta[pname]) || null;
        var ctl = meta && meta[4] && d ? d.ctl[meta[4]] : null;
        out.push({ i: i, sym: pname, name: meta ? meta[0] : pname.replace(/([a-z])([A-Z])/g, '$1 $2'), t: tv[0], v: tv[1],
          min: meta ? meta[1] : null, max: meta ? meta[2] : null, def: meta && meta[5] != null ? meta[5] : null, ctl: ctl, extra: extra, settable: !extra || lone });
      });
      return out;
    }
  };
  function typeToken(sym) {
    var body = sym.indexOf('_') >= 0 ? sym.slice(sym.indexOf('_') + 1) : sym;
    var m = /^[A-Z]?[a-z0-9]+/.exec(body); return m ? m[0] : body;
  }

  /** The text the pedal would show for a value. */
  function display(p) {
    if (p.t === 'b') return p.v ? 'On' : 'Off';
    var c = p.ctl;
    if (c && c.l) { var i = Math.round(p.v) - (p.min != null ? p.min : 0); return c.l[i] != null ? c.l[i] : String(p.v); }
    if (c && c.r) {
      var scale = c.s != null ? c.s : 1, offset = 0;
      if (c.span && p.min != null && p.max != null && p.max !== p.min) { scale = (c.span[1] - c.span[0]) / (p.max - p.min); offset = c.span[0] - p.min * scale; }
      var v = p.v * scale + offset, rule = null;
      for (var k = 0; k < c.r.length; k++) { var r = c.r[k]; if ((r[0] == null || v >= r[0]) && (r[1] == null || v < r[1])) { rule = r; break; } }
      rule = rule || c.r[c.r.length - 1];
      return printf(rule[3], v * rule[2]);
    }
    if (p.t === 'f') {
      if ((p.min == null || p.min === 0) && (p.max == null || p.max === 1)) return (p.v * 10).toFixed(1);
      return (Math.abs(p.v) >= 100 ? p.v.toFixed(0) : p.v.toFixed(2));
    }
    return String(p.v);
  }
  function printf(t, v) {
    var used = false;
    return t.replace(/%%|%(\+)?(?:\.(\d+))?f/g, function (m, plus, prec) {
      if (m === '%%') return '%';
      if (used) return m; used = true;
      var s = v.toFixed(prec ? +prec : 0);
      return (plus && v >= 0 ? '+' : '') + s;
    });
  }

  // ------------------------------------------------------------------ the link to the pedal
  var listeners = [];
  function emit(ev) { listeners.forEach(function (f) { try { f(ev); } catch (e) { console.error(e); } }); }
  root.__hxLive = function (json) { try { emit(JSON.parse(json)); } catch (e) { console.error(e); } };

  var pending = {}, nextId = 1e6;
  var prevNative = root.__hxNative;
  root.__hxNative = function (id, ok, payload) {
    var p = pending[id];
    if (!p) return prevNative && prevNative(id, ok, payload);
    delete pending[id];
    ok ? p.res(payload) : p.rej(new Error(payload || 'Failed'));
  };
  function call(fn) { return new Promise(function (res, rej) { var id = nextId++; pending[id] = { res: res, rej: rej }; fn(id); }); }

  var Link = {
    available: function () { return PF.isDemo || (!!Native && !!Native.liveOpen); },
    onEvent: function (f) { listeners.push(f); },
    open: async function () {
      if (PF.isDemo) return Demo.open();
      return JSON.parse(await call(function (id) { Native.liveOpen(id); }));
    },
    cmd: async function (op, args) {
      if (PF.isDemo) return Demo.cmd(op, args || {});
      var r = await call(function (id) { Native.liveCmd(id, op, JSON.stringify(args || {})); });
      return r ? JSON.parse(r) : {};
    },
    close: function () { if (PF.isDemo) Demo.close(); else if (Native) Native.liveClose(); }
  };

  // ------------------------------------------------------------------ demo pedal (invented models)
  var DEMO_MODELS = [
    ['DemoDriveMono', 'Tube Drive', 3, ['Gain', 'Tone', 'Level']], ['DemoFuzzMono', 'Fuzz Box', 3, ['Fuzz', 'Tone', 'Level']],
    ['DemoCompMono', 'Studio Comp', 4, ['Threshold', 'Ratio', 'Level']], ['DemoGateMono', 'Noise Gate', 4, ['Threshold', 'Decay']],
    ['DemoChorusMono', 'Chorus', 8, ['Speed', 'Depth', 'Mix']], ['DemoTremMono', 'Tremolo', 8, ['Speed', 'Depth', 'Wave']],
    ['DemoDelayMono', 'Tape Echo', 9, ['Time', 'Feedback', 'Mix']], ['DemoDigiDelayMono', 'Digital Delay', 9, ['Time', 'Feedback', 'Mix']],
    ['DemoRoomMono', 'Room', 10, ['Decay', 'Tone', 'Mix']], ['DemoHallMono', 'Hall', 10, ['Decay', 'PreDelay', 'Mix']],
    ['DemoAmpCleanMono', 'Clean Amp', 1, ['Drive', 'Bass', 'Mid', 'Treble', 'Master']], ['DemoAmpCrunchMono', 'Crunch Amp', 1, ['Drive', 'Bass', 'Mid', 'Treble', 'Master']],
    ['DemoCab212Mono', '2x12 Cab', 2, ['LowCut', 'HighCut']], ['DemoCab412Mono', '4x12 Cab', 2, ['LowCut', 'HighCut']],
    ['DemoWahMono', 'Wah', 11, ['Position', 'Mix']], ['DemoEqMono', 'Graphic EQ', 14, ['Low', 'Mid', 'High']],
    ['DemoOctaveMono', 'Octaver', 7, ['Octave', 'Mix']], ['DemoVolumeMono', 'Volume', 17, ['Position']],
    ['DemoLooperMono', 'Looper', 15, ['Playback', 'Overdub']], ['DemoIrMono', 'Impulse Response', 16, ['Index', 'LowCut', 'HighCut', 'Mix']], ['DemoNamMono', 'NAM A2 Lite', 3, ['Model', 'Gain', 'Level']]
  ];
  var DEMO_CATALOG = (function () {
    var c = { v: 1, syms: [], names: {}, meta: {}, cab: { DemoAmpClean: 'DemoCab212Mono', DemoAmpCrunch: 'DemoCab412Mono' }, ctl: { demo_wave: { l: ['Sine', 'Square', 'Triangle'] } } };
    DEMO_MODELS.forEach(function (m) {
      c.syms.push([m[0], m[3]]);
      var base = splitVariant(m[0])[0];
      c.names[base] = [m[1], m[2]];
      var meta = {}; m[3].forEach(function (p) { meta[p] = [p.replace(/([a-z])([A-Z])/g, '$1 $2'), 0, 1, 1, null, 0.5]; });
      if (base === 'DemoTrem') meta.Wave = ['Wave', 0, 2, 0, 'demo_wave', 0];
      if (base === 'DemoIr') meta.Index = ['IR', 0, 127, 0, null, 0];
      if (base === 'DemoNam') meta.Model = ['Capture', 1, 128, 0, null, 1];
      c.meta[base] = meta;
    });
    return c;
  })();
  var Demo = (function () {
    var st = null, timer = null;
    function blk(slot, model, on, paired, fs) {
      var p = DEMO_MODELS[model][3].map(function (n) { return n === 'Wave' || n === 'Index' ? ['i', 1] : n === 'Model' ? ['f', 3] : ['f', Math.round(Math.random() * 10) / 10]; });
      if (DEMO_MODELS[model][2] === 9 || DEMO_MODELS[model][2] === 10) p.push(['b', false]); // Trails
      var pp = paired >= 0 ? DEMO_MODELS[paired][3].map(function () { return ['f', 0.5]; }) : [];
      return { slot: slot, index: slot, kind: 6, row: slot > 10 ? 1 : 0, model: model, paired: paired >= 0 ? paired : null, on: on, params: p, pparams: pp, fs: fs || 0 };
    }
    function fresh() {
      var slots = [];
      for (var i = 0; i < 20; i++) slots.push({ slot: i, index: i, kind: i === 0 ? 0 : i === 9 ? 1 : i === 10 ? 2 : i === 19 ? 3 : 8, row: i > 10 ? 1 : 0, params: [] });
      slots[0].params = [['b', false], ['f', -48], ['f', 0.5]]; slots[0].source = 1;
      slots[9].params = [['f', 0.5], ['f', 0]];
      slots[10].model = 257; slots[10].params = [['f', 0.5], ['f', 0.5], ['b', false]];
      slots[19].model = 151; slots[19].params = [['f', 0], ['f', 0.5], ['f', 0], ['f', 0.5], ['b', false], ['f', 0]];
      slots[1] = blk(1, 2, true, -1, 0); slots[2] = blk(2, 0, true, -1, 1); slots[3] = blk(3, 10, true, 12, 0);
      slots[4] = blk(4, 4, false, -1, 2); slots[5] = blk(5, 6, true, -1, 3); slots[6] = blk(6, 9, true, -1, 0);
      return { dsps: [{ dsp: 0, split: false, splitIndex: 10, mixerIndex: 19, slots: slots }], snapshot: 0, snapshots: ['Verse', 'Chorus', 'Solo'], switches: [], device: 'P33', focus: 2,
        settings: { 16: ['f', 120], 30: ['i', 0], 134: ['i', 0] }, ctl: [] };
    }
    var presets = {};
    var globals = { 31: ['b', false], 94: ['b', false], 156: ['i', 1], 73: ['i', 0], 81: ['b', true], 27: ['b', false], 9: ['i', 0], 11: ['b', true], 14: ['i', 1], 16: ['f', 120],
      190: ['f', 110], 191: ['f', 0.707], 192: ['f', 0], 193: ['f', 2000], 194: ['f', 0.707], 195: ['f', 0], 196: ['f', 8000], 197: ['f', 0.707], 198: ['f', 0], 199: ['f', 19.9], 200: ['f', 20100] };
    var irs = [{ slot: 0, name: 'My 1x12 Green' }, { slot: 1, name: 'Studio 4x12 SM57' }, { slot: 4, name: 'Acoustic body' }];
    var favs = [{ index: 0, model: 0, paired: null, name: 'Solo boost' }, { index: 1, model: 10, paired: 12, name: 'Clean rig' }, { index: 2, model: 7, paired: null, name: 'Slap echo' }];
    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function current() { return { info: { bank: 0, index: st.index, name: st.name, snapshot: st.p.snapshot }, preset: clone(st.p) }; }
    function load(i) {
      st.index = i; st.name = PF.demoNames[i] || 'New Preset';
      if (!presets[i] && /^New Preset$/.test(st.name)) { st.p = fresh(); st.p.dsps[0].slots.forEach(function (x) { if (x.kind === 6) { x.kind = 8; x.params = []; delete x.model; } }); }
      else st.p = presets[i] ? clone(presets[i]) : fresh();
      st.p.snap6 = st.p.snapshot || 0; snaps(); recall(now6());
    }
    function slot(n) { return st.p.dsps[0].slots[n]; }
    // Snapshots, like on the pedal: each one keeps every block's on/off, and the values of settings put on Snapshots.
    function snapCtl(b, paired, i) { return st.p.ctl.some(function (c) { return c.source === 9 && c.slot === b.slot && !!c.paired === !!paired && c.param === i; }); }
    function snapNow() {
      var o = { on: {}, v: {} };
      st.p.dsps[0].slots.forEach(function (b) {
        if (b.kind !== 6 && b.kind !== 7) return;
        o.on[b.slot] = b.on !== false;
        b.params.forEach(function (tv, i) { if (snapCtl(b, false, i)) o.v[b.slot + ':0:' + i] = clone(tv); });
        (b.pparams || []).forEach(function (tv, i) { if (snapCtl(b, true, i)) o.v[b.slot + ':1:' + i] = clone(tv); });
      });
      return o;
    }
    // six with HXtra (4–6 are its bank B); the pedal still reports 1–3, so the one in use is kept here as 0–5
    function snaps() { if (!st.p.snapState) st.p.snapState = [0, 1, 2, 3, 4, 5].map(snapNow); while (st.p.snapState.length < 6) st.p.snapState.push(snapNow()); return st.p.snapState; }
    function now6() { return st.p.snap6 != null ? st.p.snap6 : st.p.snapshot || 0; }
    function forget(n) { (st.p.snapState || []).forEach(function (o) { delete o.on[n]; Object.keys(o.v).forEach(function (k) { if (+k.split(':')[0] === n) delete o.v[k]; }); }); }
    function keep() { snaps()[now6()] = snapNow(); }
    function recall(n) {
      var o = snaps()[n]; if (!o) return;
      st.p.dsps[0].slots.forEach(function (b) {
        if (o.on[b.slot] != null) b.on = o.on[b.slot];
        Object.keys(o.v).forEach(function (k) { var q = k.split(':'); if (+q[0] === b.slot) (q[1] === '1' ? b.pparams : b.params)[+q[2]] = clone(o.v[k]); });
      });
    }
    return {
      open: async function () {
        await PF.sleep(400);
        if (!st) { st = {}; load(2); }
        clearInterval(timer);
        // now and then the "pedal" changes something itself, like a real one being played
        timer = setInterval(function () {
          var b = slot(4); if (!b || b.kind !== 6) return;
          b.on = !b.on; emit({ type: 'bypass', slot: 4, on: b.on });
        }, 15000);
        return current();
      },
      close: function () { clearInterval(timer); setTimeout(function () { emit({ type: 'closed', reason: null }); }, 50); },
      cmd: async function (op, a) {
        await PF.sleep(op === 'read' || op === 'select' || op === 'list' ? 250 : 40);
        var b;
        switch (op) {
          case 'read': return current();
          case 'bypass': slot(a.slot).on = !!a.on; keep(); return {};
          case 'param': b = slot(a.slot); (a.paired ? b.pparams : b.params)[a.extra ? b.params.length - 1 : a.index] = a.value; keep(); return {};
          case 'snapshot': {
            keep();
            if (globals[73] && globals[73][1] === 1 && presets[st.index]) { var saved = clone(presets[st.index]); if (saved.snapState) snaps()[now6()] = saved.snapState[now6()]; } // Snapshot edits: Discard
            st.p.snap6 = a.index; st.p.snapshot = a.index % 3; recall(a.index); return current();
          }
          case 'renameSnapshot': st.p.snapshots[a.index] = a.name; return current();
          case 'select': load(a.index); return current();
          case 'save': keep(); presets[a.index] = clone(st.p); PF.demoNames[a.index] = a.name; st.name = a.name; return current();
          case 'clear': PF.demoNames[a.index] = 'New Preset'; delete presets[a.index]; if (a.index === st.index) load(a.index); return {};
          case 'rename': PF.demoNames[a.index] = a.name; if (a.index === st.index) st.name = a.name; return {};
          case 'io': slot(a.slot).source = a.input; return current();
          case 'swap': case 'add': {
            forget(a.slot);
            if (slot(a.slot).kind === 2) { b = slot(a.slot); b.model = a.model; b.params = a.model === 256 ? [['f', 0.5], ['b', false]] : [['f', 0.5], ['f', 0.5], ['b', false]]; return current(); }
            var m = a.model, nb = blk(a.slot, m, true, a.paired != null ? a.paired : -1, op === 'swap' ? slot(a.slot).fs : 0);
            nb.row = slot(a.slot).row; st.p.dsps[0].slots[a.slot] = nb; return current();
          }
          case 'move': {
            forget(a.src); forget(a.dst);
            var s = slot(a.src), d = slot(a.dst);
            if (d.kind !== 8) throw new Error('The pedal refused the move (code -3).');
            s.slot = s.index = a.dst; s.row = d.row; d.slot = d.index = a.src; d.row = a.src > 10 ? 1 : 0;
            st.p.dsps[0].slots[a.dst] = s; st.p.dsps[0].slots[a.src] = d;
            st.p.dsps[0].split = st.p.dsps[0].slots.some(function (q) { return q.row === 1 && (q.kind === 6 || q.kind === 7); });
            return current();
          }
          case 'delete': forget(a.slot); st.p.dsps[0].slots[a.slot] = { slot: a.slot, index: a.slot, kind: 8, row: slot(a.slot).row, params: [] }; return current();
          case 'assign': b = slot(a.slot); if (a.cc != null) { b.fs = 0; b.fsCc = a.cc || null; } else { b.fs = a.on ? a.fs : 0; if (a.on) b.fsCc = null; } return current();
          case 'list': return PF.demoNames.map(function (n, i) { return { slot: i, name: n }; });
          case 'settings': return clone(globals);
          case 'setting': globals[a.id] = a.value; if (a.id === 16) st.p.settings[16] = a.value; return a.value;
          case 'presetSetting': st.p.settings[a.id] = a.value; if (a.id === 16) globals[16] = a.value; return current();
          case 'controller': {
            var same = function (c) { return c.slot === a.slot && !!c.paired === !!a.paired && c.param === a.index; };
            var c = st.p.ctl.filter(same)[0];
            if (a.source != null) {
              st.p.ctl = st.p.ctl.filter(function (q) { return !same(q); });
              if (a.source > 0) { c = { source: a.source, slot: a.slot, paired: !!a.paired, param: a.index, cc: a.source === 8 ? 1 : 4, min: c ? c.min : null, max: c ? c.max : null }; st.p.ctl.push(c); }
              if (a.source === 9) { var sb = slot(a.slot), cv = (a.paired ? sb.pparams : sb.params)[a.index]; snaps().forEach(function (o) { o.v[a.slot + ':' + (a.paired ? 1 : 0) + ':' + a.index] = clone(cv); }); }
              else c = null;
            }
            if (c) { if (a.min) c.min = a.min; if (a.max) c.max = a.max; if (a.cc != null) c.cc = a.cc; }
            return current();
          }
          case 'switch': {
            var n = a.fs - 1, sw = st.p.switches[n] && st.p.switches[n][0] || { fs: a.fs, kind: 1, name: '' };
            if ('momentary' in a) sw.momentary = !!a.momentary;
            if ('label' in a) sw.label = a.label || null;
            if ('color' in a) sw.color = a.color || null;
            while (st.p.switches.length <= n) st.p.switches.push([]);
            st.p.switches[n] = [sw];
            return current();
          }
          case 'irList': return clone(irs);
          case 'irRename': irs.forEach(function (r) { if (r.slot === a.slot) r.name = a.name; }); return clone(irs);
          case 'irDelete': irs = irs.filter(function (r) { return r.slot !== a.slot; }); return clone(irs);
          case 'favorites': return clone(favs);
          case 'saveFavorite': {
            var fb0 = slot(a.slot), used = favs.map(function (q) { return q.index; }), ix = 0; while (used.indexOf(ix) >= 0) ix++;
            favs.push({ index: ix, model: fb0.model, paired: fb0.paired, name: a.name }); return clone(favs);
          }
          case 'irUpload': irs = irs.filter(function (r) { return r.slot !== a.slot; }); irs.push({ slot: a.slot, name: a.name }); irs.sort(function (p, q) { return p.slot - q.slot; }); return clone(irs);
          case 'addFavorite': {
            var f = favs.filter(function (q) { return q.index === a.index; })[0]; if (!f) throw new Error('No such favourite');
            var fb = blk(a.slot, f.model, true, f.paired != null ? f.paired : -1, 0); fb.row = slot(a.slot).row; st.p.dsps[0].slots[a.slot] = fb;
            st.p.dsps[0].split = st.p.dsps[0].slots.some(function (q) { return q.row === 1 && (q.kind === 6 || q.kind === 7); });
            return current();
          }
        }
        throw new Error('Unknown command ' + op);
      }
    };
  })();

  root.HXLive = { Catalog: Catalog, Link: Link, CAT: CAT, PICKER_ORDER: PICKER_ORDER, display: display, _build: buildCatalog, _mp: mpDecode, _unzip: unzip };
})(window);

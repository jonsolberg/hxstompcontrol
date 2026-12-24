/*
 * HXtra's NAM A2 Lite captures: a .nam file (a 3-channel "A2 Lite" WaveNet) as the 2048-sample
 * User IR that HXtra's NAM A2 Lite block plays.
 * Ported from hxtra-editor's crates/hxs-core/src/nam.rs (danisommer/hxtra-editor, GPL-3.0-or-later),
 * which gives the same samples as HXtra's tools/nam2ir.py.
 * Copyright (C) 2026 Jon Solberg. GPL-3.0-or-later.
 */
(function (root) {
  'use strict';
  var IR_SAMPLES = 2048, C = 3, HEAD_TAPS = 16, IR_LIMIT = 15.8489, PEAK_LIMIT = 15.5;
  var KERNEL = [6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 15, 15, 6, 6, 6, 6, 6, 6, 6];
  var DILATION = [1, 3, 7, 17, 41, 101, 239, 1, 3, 7, 17, 41, 101, 239, 1, 13, 1, 3, 7, 17, 41, 101, 239];
  var N_WEIGHTS = 1871, LOUD_REF = -18, SAMPLE_RATE = 48000;
  var FILM = ['conv_pre_film', 'conv_post_film', 'input_mixin_pre_film', 'input_mixin_post_film',
    'activation_pre_film', 'activation_post_film', 'layer1x1_post_film', 'head1x1_post_film'];
  var f = Math.fround;

  function bad(why) { var e = new Error(why); e.nam = true; return e; }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function absent(v) { return v === undefined || v === null; }
  function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  function uint(v) { return typeof v === 'number' && v >= 0 && Math.floor(v) === v ? v : null; }

  function pickModel(d) {
    var arch = d && typeof d.architecture === 'string' ? d.architecture : null;
    if (!arch) throw bad('This is not a NAM model file: it has no architecture.');
    var subs = arch === 'SlimmableContainer' ? ((obj(d.config).submodels || []).map(function (s) { return obj(s).model; })) : [d];
    function channels(m) { var l = (obj(obj(m).config).layers || [])[0]; return l ? uint(l.channels) : null; }
    var found = subs.filter(function (m) { return obj(m).architecture === 'WaveNet' && channels(m) === C; })[0];
    if (found) return found;
    var seen = subs.map(function (m) {
      var a = obj(m).architecture, c = channels(m);
      return a === 'WaveNet' && c != null ? c + '-channel WaveNet' : typeof a === 'string' ? a : 'nothing usable';
    });
    throw bad('No 3-channel A2 Lite model inside (found: ' + seen.join(', ') + '). NAM A2 Lite plays A2 Lite captures only.');
  }

  /** What would make the block compute something else than this capture. */
  function problems(m) {
    var out = [], cfg = obj(m.config), layers = Array.isArray(cfg.layers) ? cfg.layers : [], l = obj(layers[0]), n = KERNEL.length;
    function off(v) { return absent(v) || v === false || (typeof v === 'object' && !Array.isArray(v) && !(v.active === true)); }
    function same(a, b) { return Array.isArray(a) && a.length === b.length && a.every(function (x, i) { return x === b[i]; }); }
    if (layers.length !== 1) out.push(layers.length + ' layer arrays; A2 Lite has 1');
    if (!absent(cfg.head) || !absent(cfg.condition_dsp)) out.push('a post-stack head or a condition DSP');
    if (typeof cfg.head_scale !== 'number' || (!absent(cfg.in_channels) && cfg.in_channels !== 1)) out.push('no head_scale');
    if (l.input_size !== 1 || l.condition_size !== 1) out.push('input_size and condition_size are not 1');
    if (l.bottleneck !== C) out.push('bottleneck is not ' + C);
    if (absent(l.kernel_sizes) || absent(l.dilations)) out.push('no kernel sizes or dilations');
    if (!Array.isArray(l.activation) || l.activation.length !== n) out.push('not one activation per layer');
    if (l.gated === true) out.push('gated');
    var sa = l.secondary_activation;
    if (!(absent(sa) || (Array.isArray(sa) && sa.length === n && sa.every(absent)))) out.push('a secondary activation');
    if (obj(l.head1x1).active === true) out.push('head1x1 is on');
    var l1 = obj(l.layer1x1);
    if (l1.active !== true || (!absent(l1.groups) && l1.groups !== 1)) out.push('layer1x1 is not on with groups 1');
    var hd = obj(l.head);
    if (!(hd.out_channels === 1 && hd.kernel_size === HEAD_TAPS && (absent(hd.head_dilation) || hd.head_dilation === 1) && hd.bias === true)) out.push('the head is not ' + HEAD_TAPS + ' taps with a bias');
    FILM.forEach(function (k) { if (!off(l[k])) out.push('FiLM (' + k + ')'); });
    function grouped(k) { return !absent(l[k]) && l[k] !== 1; }
    if (grouped('groups_input') || grouped('groups_input_mixin')) out.push('grouped convolutions');
    if (!absent(l.slimmable)) out.push('slimmable layers');
    if (Array.isArray(l.kernel_sizes) && !same(l.kernel_sizes, KERNEL)) out.push('kernel sizes differ from A2\'s');
    if (Array.isArray(l.dilations) && !same(l.dilations, DILATION)) out.push('dilations differ from A2\'s');
    (Array.isArray(l.activation) ? l.activation : []).forEach(function (a, i) {
      a = obj(a); var slope = isNum(a.negative_slope) ? a.negative_slope : 0;
      if (a.type !== 'LeakyReLU' || Math.abs(slope - 0.01) > 1e-7) out.push('layer ' + (i + 1) + ' uses ' + (typeof a.type === 'string' ? a.type : '?') + '; the kernel has LeakyReLU 0.01');
    });
    var g = l.gating_mode;
    if (Array.isArray(g)) {
      g.forEach(function (mode, i) { if (mode !== 'none') out.push('layer ' + (i + 1) + ' is gated (' + JSON.stringify(mode) + ')'); });
      if (g.length !== n) out.push('not one gating mode per layer');
    } else if (!absent(g)) out.push('not one gating mode per layer');
    var nw = Array.isArray(m.weights) ? m.weights.length : 0;
    if (nw !== N_WEIGHTS) out.push(nw + ' weights; A2 Lite has ' + N_WEIGHTS);
    return out;
  }

  function layerWeights(w) {
    var o = C, blocks = [];
    KERNEL.forEach(function (k) {
      var conv = o; o += C * C * k;
      var bias = o, mixin = o + C; o += 2 * C;
      var w1 = o; o += C * C;
      var b1 = o; o += C;
      var blk = [], i, j, t;
      for (i = 0; i < C; i++) blk.push(w[bias + i], w[mixin + i]);
      for (t = 0; t < k; t++) for (j = 0; j < C; j++) for (i = 0; i < C; i++) blk.push(w[conv + (i * C + j) * k + t]);
      for (i = 0; i < C; i++) { blk.push(w[b1 + i]); for (j = 0; j < C; j++) blk.push(w[w1 + i * C + j]); }
      blocks.push(blk);
    });
    var head = [w[o + C * HEAD_TAPS]];
    for (var t = 0; t < HEAD_TAPS; t++) for (var j = 0; j < C; j++) head.push(w[o + j * HEAD_TAPS + t]);
    return { blocks: blocks, head: head, rechannel: w.slice(0, C), scale: w[o + C * HEAD_TAPS + 1] };
  }

  /** What the kernel's rings hold after silence, in float32 op for op. */
  function silence(w) {
    var lw = layerWeights(w.map(f));
    var x = lw.rechannel.map(function (r) { return f(r * 0); });
    var hs = [0, 0, 0], xs = [];
    KERNEL.forEach(function (k, n) {
      var blk = lw.blocks[n], a = [0, 0, 0], i, j, t;
      xs.push.apply(xs, x);
      for (i = 0; i < C; i++) {
        var v = f(f(blk[2 * i] + f(blk[2 * i + 1] * 0)) + 0);
        for (t = 0; t < k; t++) for (j = 0; j < C; j++) v = f(v + f(blk[2 * C + (t * C + j) * C + i] * x[j]));
        a[i] = Math.max(v, f(v * f(0.01)));
      }
      for (i = 0; i < C; i++) hs[i] = f(hs[i] + a[i]);
      var o = 2 * C + k * C * C;
      for (i = 0; i < C; i++) {
        var u = blk[o + 4 * i];
        for (j = 0; j < C; j++) u = f(u + f(a[j] * blk[o + 4 * i + 1 + j]));
        x[i] = f(x[i] + u);
      }
    });
    return hs.concat(xs);
  }

  function loudWord(db) {
    var g = db == null ? 0 : f(Math.pow(10, (LOUD_REF - db) / 20));
    return g > 0 && g < IR_LIMIT ? g : 0;
  }
  function levelWord(dbu) {
    if (dbu == null) return 0;
    var g = f(Math.pow(10, -dbu / 20));
    if (g > 0 && g < IR_LIMIT) return g;
    throw bad('Input level ' + dbu + ' dBu is out of range (above -24 dBu).');
  }

  function irSamples(w, dbu, loud) {
    var lw = layerWeights(w);
    var stream = lw.rechannel.concat(lw.head, [lw.scale]);
    lw.blocks.forEach(function (b) { stream.push.apply(stream, b); });
    silence(w).forEach(function (v) { stream.push(v / 16); });
    var peak = stream.reduce(function (p, x) { return Math.max(p, Math.abs(x)); }, 0), e = 0;
    while (e < 64 && peak / Math.pow(2, e) > PEAK_LIMIT) e++;
    if (e >= 64) throw bad('The weights are too large to scale.');
    var s = Math.pow(2, e);
    var vals = [0.5, -0.5, C, s, N_WEIGHTS / 1024, levelWord(dbu), loudWord(loud), 0].concat(stream.map(function (x) { return x / s; }));
    if (vals.length >= IR_SAMPLES) throw bad('Too many weights for one IR slot.');
    vals.forEach(function (v) { if (isNaN(v) || Math.abs(v) >= IR_LIMIT) throw bad('A sample the pedal would refuse (' + v + ').'); });
    var out = new Float32Array(IR_SAMPLES); out.set(vals);
    return { samples: out, exponent: e };
  }

  /** The text of a .nam file → { samples (Float32Array 2048), name, base64 (8192 bytes LE) }, or an error saying why the block can't run it. */
  function convert(text) {
    var d;
    try { d = JSON.parse(text); } catch (e) { throw bad('The file is not valid JSON, so not a .nam file.'); }
    var m = pickModel(d), p = problems(m);
    if (p.length) throw bad('Not an A2 Lite capture the NAM block can run: ' + p.join('; ') + '.');
    [d.sample_rate, m.sample_rate].forEach(function (r) { if (isNum(r) && r !== SAMPLE_RATE) throw bad('Trained at ' + r + ' Hz; the Stomp runs at 48 kHz and does not resample.'); });
    var meta = obj(d.metadata);
    function num(k) { return isNum(meta[k]) ? meta[k] : null; }
    var w = m.weights.filter(isNum);
    var r = irSamples(w, num('input_level_dbu'), num('loudness'));
    var bytes = new Uint8Array(r.samples.buffer.slice(0)), bin = '';
    if (new Uint8Array(new Float32Array([1]).buffer)[3] !== 0x3f) throw bad('This device is big-endian.');
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return { samples: r.samples, exponent: r.exponent, name: typeof meta.name === 'string' && meta.name ? meta.name : null, base64: btoa(bin) };
  }

  root.HXNam = { convert: convert, IR_SAMPLES: IR_SAMPLES, N_WEIGHTS: N_WEIGHTS };
})(typeof window !== 'undefined' ? window : globalThis);

// ---------------------------------------------------------------------------
// Aseba protocol driver for Thymio II (USB cable or Thymio Wireless dongle)
// Talks the robot's native binary protocol directly over Web Serial — no
// Thymio Suite / Thymio Device Manager needed.
//
// Wire format (little-endian 16-bit words):
//   [payload_len][source_node][msg_type][payload ...]
// ---------------------------------------------------------------------------
(function (global) {
  'use strict';

  const MSG = {
    DESCRIPTION: 0x9000,
    NAMED_VARIABLE_DESCRIPTION: 0x9001,
    LOCAL_EVENT_DESCRIPTION: 0x9002,
    NATIVE_FUNCTION_DESCRIPTION: 0x9003,
    VARIABLES: 0x9005,
    EXECUTION_STATE_CHANGED: 0x900a,
    NODE_PRESENT: 0x900c,
    DEVICE_INFO: 0x900d,
    GET_DESCRIPTION: 0xa000,
    SET_BYTECODE: 0xa001,
    RESET: 0xa002,
    RUN: 0xa003,
    STOP: 0xa006,
    GET_VARIABLES: 0xa00b,
    SET_VARIABLES: 0xa00c,
    GET_NODE_DESCRIPTION: 0xa010,
    LIST_NODES: 0xa011,
    GET_DEVICE_INFO: 0xa012,
  };
  const PROTOCOL_VERSION = 5;
  const HOST_NODE = 1;
  const THYMIO_USB_VENDOR = 0x0617; // Mobsya / EPFL

  // ---------------- framing helpers ----------------
  function words(arr) {
    const b = new Uint8Array(arr.length * 2);
    arr.forEach((w, i) => { b[2 * i] = w & 0xff; b[2 * i + 1] = (w >> 8) & 0xff; });
    return b;
  }
  function frame(type, payload) {
    const out = new Uint8Array(6 + payload.length);
    out.set(words([payload.length, HOST_NODE, type]), 0);
    out.set(payload, 6);
    return out;
  }
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function s16(v) { return v & 0x8000 ? v - 0x10000 : v; }
  function str(b, o) {
    const n = b[o];
    return [new TextDecoder().decode(b.slice(o + 1, o + 1 + n)), o + 1 + n];
  }

  // ---------------- tiny Aseba VM assembler ----------------
  // Accepts a list of items: {label}, {dc:[...]}, {op, arg?, arg2?}
  // Args may be numbers or label names (resolved in a second pass).
  const OPS = {
    stop: () => [0x0000],
    'push.s': (a) => {
      if (a >= 0x800 || a < -0x800) throw new Error('push.s overflow ' + a);
      return [0x1000 | (a & 0xfff)];
    },
    push: (a) => [0x2000, a & 0xffff],
    load: (a) => [0x3000 | (a & 0xfff)],
    store: (a) => [0x4000 | (a & 0xfff)],
    add: () => [0x8002], sub: () => [0x8003],
    callnat: (a) => [0xc000 | (a & 0xfff)],
  };
  const COND = { eq: 0x0a, ne: 0x0b, gt: 0x0c, ge: 0x0d, lt: 0x0e, le: 0x0f };
  function assemble(items) {
    let labels = {};
    let bc = [];
    for (let pass = 0; pass < 2; pass++) {
      bc = [];
      const R = (a) => (typeof a === 'string' ? (pass ? labels[a] : 0) : a);
      for (const it of items) {
        if (it.label) { labels[it.label] = bc.length; continue; }
        if (it.dc) { bc.push(...it.dc.map((v) => R(v) & 0xffff)); continue; }
        if (it.op === 'jump.if.not') {
          const pc = bc.length;
          bc.push(0xa000 | COND[it.arg], (R(it.arg2) - pc) & 0xffff);
          continue;
        }
        const f = OPS[it.op];
        if (!f) throw new Error('bad op ' + it.op);
        bc.push(...f(R(it.arg)));
      }
      if (pass === 0) {
        // verify no undefined labels referenced
        for (const it of items) for (const k of ['arg', 'arg2']) {
          if (typeof it[k] === 'string' && !(it.op === 'jump.if.not' && k === 'arg') && !(it[k] in labels))
            throw new Error('undefined label ' + it[k]);
        }
      }
    }
    return bc;
  }

  // User events the host sends to the helper program on the robot
  const EV = { TOP: 0, BOTTOM: 1, CIRCLE: 2, SYS_SOUND: 3, FREQ: 4, MARK: 5 };
  const HELPER_MARK = 0x5a17;

  // Build the little "helper" program that lives on the robot. It turns
  // host->robot events into native LED/sound calls (those can't be set as
  // plain variables), counts taps/claps so short ones aren't missed, and
  // runs a WATCHDOG: if the laptop stops talking for ~1.5 s, motors stop.
  function buildHelper(node) {
    const v = (n) => {
      if (!(n in node.varOffset)) throw new Error('robot has no variable ' + n);
      return node.varOffset[n];
    };
    const nf = (n) => {
      const i = node.natives.map(norm).indexOf(norm(n));
      if (i < 0) throw new Error('robot has no native function ' + n);
      return i;
    };
    const ev = (n) => {
      const i = node.events.indexOf(n);
      return i < 0 ? null : 0xfffe - i;
    };
    const A = 'event.args' in node.varOffset ? v('event.args') : v('args');
    const U = node.varTotal; // first free user-data word
    const WD = U, TAPS = U + 1, CLAPS = U + 2, MARK = U + 3;
    node.helperVars = { wd: WD, taps: TAPS, claps: CLAPS, mark: MARK };

    const toc = [
      [0xffff, 'init'], [EV.TOP, 'ev_top'], [EV.BOTTOM, 'ev_bottom'],
      [EV.CIRCLE, 'ev_circle'], [EV.SYS_SOUND, 'ev_sys'], [EV.FREQ, 'ev_freq'], [EV.MARK, 'ev_mark'],
    ];
    if (ev('timer0') !== null) toc.push([ev('timer0'), 'ev_timer']);
    if (ev('tap') !== null) toc.push([ev('tap'), 'ev_tap']);
    if (ev('mic') !== null) toc.push([ev('mic'), 'ev_mic']);

    const P = (a) => ({ op: 'push.s', arg: a });
    const args = (n) => Array.from({ length: n }, (_, i) => P(A + n - 1 - i)); // reverse order
    const it = [{ dc: [1 + 2 * toc.length] }];
    toc.forEach(([id, l]) => it.push({ dc: [id, l] }));
    it.push(
      { label: 'init' },
      P(100), { op: 'store', arg: v('timer.period') },       // timer0 = 100 ms
      P(0), { op: 'store', arg: WD },
      P(0), { op: 'store', arg: TAPS },
      P(0), { op: 'store', arg: CLAPS },
      { op: 'push', arg: HELPER_MARK }, { op: 'store', arg: MARK },  // "I'm running" marker
      { op: 'stop' },

      // host asks "are you running my program?" -> write the marker
      { label: 'ev_mark' }, { op: 'push', arg: HELPER_MARK }, { op: 'store', arg: MARK }, { op: 'stop' },
      { label: 'ev_top' }, ...args(3), { op: 'callnat', arg: nf('leds.top') }, { op: 'stop' },
      { label: 'ev_bottom' }, ...args(3), { op: 'callnat', arg: nf('leds.bottom.left') },
      ...args(3), { op: 'callnat', arg: nf('leds.bottom.right') }, { op: 'stop' },
      { label: 'ev_circle' }, ...args(8), { op: 'callnat', arg: nf('leds.circle') }, { op: 'stop' },
      { label: 'ev_sys' }, ...args(1), { op: 'callnat', arg: nf('sound.system') }, { op: 'stop' },
      { label: 'ev_freq' }, ...args(2), { op: 'callnat', arg: nf('sound.freq') }, { op: 'stop' },

      // watchdog: if (wd > 0) wd--; else motors = 0
      { label: 'ev_timer' },
      { op: 'load', arg: WD }, P(0), { op: 'jump.if.not', arg: 'gt', arg2: 'wd_zero' },
      { op: 'load', arg: WD }, P(1), { op: 'sub' }, { op: 'store', arg: WD }, { op: 'stop' },
      { label: 'wd_zero' },
      P(0), { op: 'store', arg: v('motor.left.target') },
      P(0), { op: 'store', arg: v('motor.right.target') }, { op: 'stop' },

      { label: 'ev_tap' }, { op: 'load', arg: TAPS }, P(1), { op: 'add' }, { op: 'store', arg: TAPS }, { op: 'stop' },
      { label: 'ev_mic' }, { op: 'load', arg: CLAPS }, P(1), { op: 'add' }, { op: 'store', arg: CLAPS }, { op: 'stop' },
    );
    return assemble(it);
  }

  // Standard Thymio II native function table (stable across firmware releases).
  // Over the wireless dongle most NATIVE_FUNCTION_DESCRIPTION messages get dropped
  // (seen on a real robot: 6 of 49 arrive), so we fill the gaps from this table
  // after checking that what did arrive matches it.
  const STD_NATIVES = ['_system.reboot', '_system.settings.read', '_system.settings.write', '_system.settings.flash',
    'math.copy', 'math.fill', 'math.addscalar', 'math.add', 'math.sub', 'math.mul', 'math.div', 'math.min',
    'math.max', 'math.clamp', 'math.dot', 'math.stat', 'math.argbounds', 'math.sort', 'math.muldiv',
    'math.atan2', 'math.sin', 'math.cos', 'math.rot2', 'math.sqrt', 'math.rand', '_leds.set', 'sound.record',
    'sound.play', 'sound.replay', 'sound.system', 'leds.circle', 'leds.top', 'leds.bottom.left',
    'leds.bottom.right', 'sound.freq', 'leds.buttons', 'leds.prox.h', 'leds.prox.v', 'leds.rc',
    'leds.sound', 'leds.temperature', 'sound.wave', 'prox.comm.enable', 'sd.open', 'sd.write', 'sd.read',
    'sd.seek', '_rf.nodeid', '_poweroff'];
  const STD_EVENTS = ['button.backward', 'button.left', 'button.center', 'button.forward', 'button.right',
    'buttons', 'prox', 'prox.comm', 'tap', 'acc', 'mic', 'sound.finished', 'temperature', 'rc5', 'motor',
    'timer0', 'timer1'];
  const norm = (n) => n.replace(/_/g, '.').replace(/^\./, '_');

  // Variable layouts of real Thymio firmwares, read off actual robots. Used to fill
  // gaps when the radio mangles the description burst (it drops bytes mid-message).
  const KNOWN_LAYOUTS = [
    // older firmware, e.g. Cam's Thymio Wireless (bytecode 1534, 38 vars, 108 words)
    [['_id', 1], ['event.source', 1], ['event.args', 32], ['_fwversion', 2], ['_productId', 1], ['buttons._raw', 5],
      ['button.backward', 1], ['button.left', 1], ['button.center', 1], ['button.forward', 1], ['button.right', 1],
      ['buttons._mean', 5], ['buttons._noise', 5], ['prox.horizontal', 7], ['prox.comm.rx._payloads', 7],
      ['prox.comm.rx._intensities', 7], ['prox.comm.rx', 1], ['prox.comm.tx', 1], ['prox.ground.ambiant', 2],
      ['prox.ground.reflected', 2], ['prox.ground.delta', 2], ['motor.left.target', 1], ['motor.right.target', 1],
      ['_vbat', 2], ['_imot', 2], ['motor.left.speed', 1], ['motor.right.speed', 1], ['motor.left.pwm', 1],
      ['motor.right.pwm', 1], ['acc', 3], ['temperature', 1], ['rc5.address', 1], ['rc5.command', 1],
      ['mic.intensity', 1], ['mic.threshold', 1], ['mic._mean', 1], ['timer.period', 2], ['acc._tap', 1]],
  ];
  const isSubsequence = (got, all) => { let j = 0; for (const x of got) { while (j < all.length && all[j] !== x) j++; if (j++ >= all.length) return false; } return true; };

  // ---------------- the connection ----------------
  class ThymioLink {
    constructor() {
      this.buf = new Uint8Array(0);
      this.node = null;
      this.listeners = {};
      this.ready = false;
      this.sensors = blankSensors();
      this.debug = false;
    }
    on(ev, f) { (this.listeners[ev] = this.listeners[ev] || []).push(f); }
    emit(ev, ...a) { (this.listeners[ev] || []).forEach((f) => f(...a)); }
    log(...a) { if (this.debug) console.log('[aseba]', ...a); this.emit('log', a.join(' ')); }

    // transport: {write(Uint8Array) -> Promise, close()}
    attach(transport) { this.transport = transport; }

    async send(type, wordsArr) {
      if (!this.transport) return;
      await this.transport.write(frame(type, words(wordsArr)));
    }

    // Robust framing. The wireless dongle sometimes loses bytes in the middle of a
    // message; a naive parser then reads garbage lengths and goes deaf forever.
    // So: sanity-check every header, skip a byte when it's nonsense, and give up on a
    // message that never completes.
    plausible(len, src, type) {
      if (len > 520) return false;
      if ((len & 1) && (type === MSG.VARIABLES || type === MSG.NODE_PRESENT)) return false;
      if (this.node && src !== this.node.id) return false;
      return (type >= 0x9000 && type <= 0x9010) || type < 0x8000;
    }
    feed(chunk) {
      const nb = new Uint8Array(this.buf.length + chunk.length);
      nb.set(this.buf); nb.set(chunk, this.buf.length);
      this.buf = nb;
      this.parse();
    }
    parse() {
      clearTimeout(this.stallTimer);
      while (this.buf.length >= 6) {
        const len = u16(this.buf, 0), src = u16(this.buf, 2), type = u16(this.buf, 4);
        if (!this.plausible(len, src, type)) { this.buf = this.buf.slice(1); this.resyncs = (this.resyncs || 0) + 1; continue; }
        if (this.buf.length < 6 + len) {
          // wait a little for the rest; if it never comes the header was bogus
          this.stallTimer = setTimeout(() => { this.buf = this.buf.slice(1); this.resyncs = (this.resyncs || 0) + 1; this.parse(); }, 250);
          break;
        }
        const payload = this.buf.slice(6, 6 + len);
        this.buf = this.buf.slice(6 + len);
        try { this.handle(src, type, payload); } catch (e) { this.log('handle error', e.message); }
      }
    }

    handle(src, type, p) {
      if (this.node) this.node.lastSeen = Date.now();
      switch (type) {
        case MSG.NODE_PRESENT: {
          if (this.node && this.node.id === src) return;
          const version = p.length >= 2 ? u16(p, 0) : 0;
          this.log('node present', src, 'protocol', version);
          this.node = {
            id: src, version, varOffset: {}, varSize: {}, varNames: [], varTotal: 0,
            events: [], natives: [], lastSeen: Date.now(),
          };
          const cached = this.descCache && this.descCache.get(src);
          if (cached) {
            // seen this robot before: skip the big description burst entirely
            this.log('using remembered description for robot ' + src);
            this.applyDescription(cached);
            this.go();
            break;
          }
          this.send(MSG.GET_NODE_DESCRIPTION, [src, PROTOCOL_VERSION]);
          // if the header itself gets mangled we'd wait forever: patch after a while
          this.descTimer = setTimeout(() => this.patchDescription(), 3000);
          break;
        }
        case MSG.DESCRIPTION: {
          if (!this.node) return;
          let o, nm; [nm, o] = str(p, 0);
          const f = []; for (let i = 0; i < 7; i++) f.push(u16(p, o + 2 * i));
          if (!/^[\x21-\x7e]{1,40}$/.test(nm) || f[4] > 200 || f[5] > 100 || f[6] > 200 || p.length !== o + 14) { this.log('ignored corrupt description header'); break; }
          this.node.name = nm;
          [this.node.protocol, this.node.bytecodeSize, this.node.stackSize, this.node.maxVarSize,
            this.node.numVars, this.node.numEvents, this.node.numNatives] = f;
          this.log('description', this.node.name, JSON.stringify(f));
          break;
        }
        case MSG.NAMED_VARIABLE_DESCRIPTION: {
          if (!this.node) return;
          const size = u16(p, 0); const [name] = str(p, 2);
          if (p.length !== 3 + p[2] || !/^[\x21-\x7e]{1,40}$/.test(name) || size < 1 || size > 64 || name in this.node.varOffset) { this.log('ignored corrupt variable description'); break; }
          this.node.varOffset[name] = this.node.varTotal;
          this.node.varSize[name] = size;
          this.node.varNames.push(name);
          this.node.varTotal += size;
          this.checkComplete();
          break;
        }
        case MSG.LOCAL_EVENT_DESCRIPTION: {
          if (!this.node) return;
          const ev = str(p, 0)[0]; if (!/^[\x21-\x7e]{1,40}$/.test(ev)) break;
          this.node.events.push(ev);
          this.checkComplete();
          break;
        }
        case MSG.NATIVE_FUNCTION_DESCRIPTION: {
          if (!this.node) return;
          const nf = str(p, 0)[0]; if (!/^[\x21-\x7e]{1,40}$/.test(nf)) break;
          this.node.natives.push(nf);
          this.checkComplete();
          break;
        }
        case MSG.VARIABLES: {
          if (!this.node) return;
          const off = u16(p, 0);
          if (this.markerWait) {
            const vv = []; for (let o = 2; o + 1 < p.length; o += 2) vv.push(u16(p, o));
            this.markerWait(off, vv);
          }
          if (!this.ready) return;
          const vals = []; for (let o = 2; o + 1 < p.length; o += 2) vals.push(s16(u16(p, o)));
          // The robot splits big replies into several VARIABLES messages (older firmware:
          // ~47 words max each), so the poll is answered when we've seen its last word.
          if (this.pollSpan && off >= this.pollSpan[0] && off + vals.length >= this.pollSpan[0] + this.pollSpan[1]) this.inflight = 0;
          this.decodeSensors(off, vals);
          break;
        }
        default:
          break;
      }
    }

    checkComplete() {
      const n = this.node;
      if (this.ready || this.starting) return;
      clearTimeout(this.descTimer);
      if (n.numVars === undefined) { this.descTimer = setTimeout(() => this.patchDescription(), 1500); return; }
      if (n.varNames.length >= n.numVars && n.events.length >= n.numEvents && n.natives.length >= n.numNatives) {
        // looks complete - but only trust it if it matches the known Thymio tables
        // (a mangled count could make a gappy list look complete, and a wrong native
        // index could call something like _poweroff)
        return this.normaliseAndGo();
      }
      // radio dropped some description messages: wait for stragglers, then patch
      this.descTimer = setTimeout(() => this.patchDescription(), 1200);
    }
    exportDescription() {
      const n = this.node;
      return { name: n.name, vars: n.varNames.map((v) => [v, n.varSize[v]]), events: n.events.slice(), natives: n.natives.slice() };
    }
    applyDescription(d) {
      const n = this.node;
      n.name = d.name || 'thymio-II'; n.varOffset = {}; n.varSize = {}; n.varNames = []; n.varTotal = 0;
      for (const [nm, sz] of d.vars) { n.varOffset[nm] = n.varTotal; n.varSize[nm] = sz; n.varNames.push(nm); n.varTotal += sz; }
      n.events = d.events.slice(); n.natives = d.natives.slice();
      n.numVars = n.varNames.length; n.numEvents = n.events.length; n.numNatives = n.natives.length;
    }
    normaliseAndGo() {
      const n = this.node;
      const namesOk = (got, std) => isSubsequence(got.map(norm), std.map(norm));
      if (!namesOk(n.natives, STD_NATIVES)) return this.patchDescription(true);
      if (!namesOk(n.events, STD_EVENTS)) return this.patchDescription(true);
      n.natives = STD_NATIVES.slice(); n.numNatives = STD_NATIVES.length;
      n.events = STD_EVENTS.slice(); n.numEvents = STD_EVENTS.length;
      const layout = KNOWN_LAYOUTS.find((L) => isSubsequence(n.varNames, L.map((v) => v[0]))
        && n.varNames.every((nm) => L.find((v) => v[0] === nm)[1] === n.varSize[nm]));
      if (layout) {
        n.varOffset = {}; n.varSize = {}; n.varNames = []; n.varTotal = 0;
        for (const [nm, sz] of layout) { n.varOffset[nm] = n.varTotal; n.varSize[nm] = sz; n.varNames.push(nm); n.varTotal += sz; }
        n.numVars = layout.length;
      }
      this.go();
    }
    go() {
      clearTimeout(this.descTimer);
      if (this.starting || this.ready) return;
      this.starting = true;
      this.startHelper().catch((e) => { this.starting = false; this.log('helper failed: ' + e.message); this.emit('error', e); });
    }
    patchDescription(corrupt) {
      const n = this.node;
      if (this.ready || this.starting) return;
      if (corrupt) {
        this.log('description looked corrupted - asking again');
        if ((this.descTries = (this.descTries || 0) + 1) > 3) return this.emit('error', new Error('NO_DESCRIPTION'));
        n.varOffset = {}; n.varSize = {}; n.varNames = []; n.varTotal = 0; n.events = []; n.natives = []; n.numVars = undefined; n.numEvents = undefined; n.numNatives = undefined;
        this.send(MSG.GET_NODE_DESCRIPTION, [n.id, PROTOCOL_VERSION]);
        this.descTimer = setTimeout(() => this.patchDescription(), 3000);
        return;
      }
      this.log(`description incomplete: vars ${n.varNames.length}/${n.numVars}, events ${n.events.length}/${n.numEvents}, natives ${n.natives.length}/${n.numNatives}`);
      // what arrived must appear in the standard table in the same order (gaps = dropped by radio)
      const prefixOk = (got, std) => { let j = 0; for (const x of got) { while (j < std.length && norm(std[j]) !== norm(x)) j++; if (j++ >= std.length) return false; } return true; };
      this.log('natives received: ' + n.natives.join(' '));
      if (n.numNatives === undefined || n.natives.length < n.numNatives) {
        if ((n.numNatives === undefined || n.numNatives === STD_NATIVES.length) && prefixOk(n.natives, STD_NATIVES)) {
          n.numNatives = STD_NATIVES.length;
          n.natives = STD_NATIVES.slice(); this.log('filled native functions from the standard Thymio table');
        } else { this.log('UNEXPECTED natives'); return this.emit('error', new Error('robot firmware has unexpected functions')); }
      }
      if (n.numEvents === undefined || n.events.length < n.numEvents) {
        if ((n.numEvents === undefined || n.numEvents === STD_EVENTS.length) && prefixOk(n.events, STD_EVENTS)) {
          n.numEvents = STD_EVENTS.length;
          n.events = STD_EVENTS.slice(); this.log('filled events from the standard Thymio table');
        } else return this.emit('error', new Error('robot firmware has unexpected events'));
      }
      if (!(n.varNames.length >= n.numVars)) {
        // fill from a known firmware layout, but only if everything we did get fits it exactly
        const layout = KNOWN_LAYOUTS.find((L) => (n.numVars === undefined || L.length === n.numVars)
          && isSubsequence(n.varNames, L.map((v) => v[0]))
          && n.varNames.every((nm) => L.find((v) => v[0] === nm)[1] === n.varSize[nm]));
        if (layout && n.varNames.length >= 3) {
          this.log(`filled variables from known layout (${n.varNames.length}/${layout.length} arrived)`);
          n.varOffset = {}; n.varSize = {}; n.varNames = []; n.varTotal = 0;
          for (const [nm, sz] of layout) { n.varOffset[nm] = n.varTotal; n.varSize[nm] = sz; n.varNames.push(nm); n.varTotal += sz; }
          n.numVars = layout.length;
        } else {
          if ((this.descTries = (this.descTries || 0) + 1) > 3) return this.emit('error', new Error('NO_DESCRIPTION'));
          this.log('re-requesting description');
          n.varOffset = {}; n.varSize = {}; n.varNames = []; n.varTotal = 0; n.events = []; n.natives = []; n.numVars = undefined;
          this.send(MSG.GET_NODE_DESCRIPTION, [n.id, PROTOCOL_VERSION]);
          this.descTimer = setTimeout(() => this.patchDescription(), 3000);
          return;
        }
      }
      if (n.numEvents === undefined) { n.events = STD_EVENTS.slice(); n.numEvents = STD_EVENTS.length; }
      if (n.numNatives === undefined) { n.natives = STD_NATIVES.slice(); n.numNatives = STD_NATIVES.length; }
      this.normaliseAndGo();
    }

    async startHelper() {
      const n = this.node;
      const bc = buildHelper(n);
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      // The radio drops packets when rushed, so pace the upload, then read back
      // the marker the helper's init code writes, and retry if it isn't there.
      for (let attempt = 1; attempt <= 4; attempt++) {
        this.log(`uploading helper program, ${bc.length} words (try ${attempt})`);
        for (let i = 0; i < bc.length; i += 32) {
          await this.send(MSG.SET_BYTECODE, [n.id, i, ...bc.slice(i, i + 32)]);
          await pause(60);
        }
        // NB: no RESET - on the real (older-firmware) robot, RESET after a program
        // upload made it go silent on the radio. Do the init work from here instead.
        await this.send(MSG.RUN, [n.id]);
        await pause(80);
        await this.send(MSG.SET_VARIABLES, [n.id, n.varOffset['timer.period'], 100]); // starts watchdog timer
        await pause(40);
        await this.send(MSG.SET_VARIABLES, [n.id, n.varOffset['mic.threshold'], this.micThreshold || 150]); // before counters reset
        await pause(60);
        await this.send(MSG.SET_VARIABLES, [n.id, n.helperVars.wd, 15, 0, 0, 0]);      // wd, taps, claps, marker=0
        await pause(60);
        await this.send(EV.MARK, []);                                                  // program writes the marker
        await pause(150);
        if (await this.readMarker()) {
          this.log('helper confirmed running');
          // the layout is proven right (the marker landed where we computed) - remember it
          if (this.descCache) this.descCache.set(n.id, this.exportDescription());
          break;
        }
        if (attempt === 4) { if (this.descCache) this.descCache.forget(n.id); throw new Error('HELPER_NOT_RUNNING'); }
      }
      // sensor block to poll: from first to last var we care about
      const want = ['button.backward', 'button.left', 'button.center', 'button.forward', 'button.right',
        'prox.horizontal', 'prox.ground.delta', 'acc', 'mic.intensity', 'motor.left.speed', 'motor.right.speed'];
      let lo = Infinity, hi = 0;
      for (const w of want) if (w in n.varOffset) {
        lo = Math.min(lo, n.varOffset[w]); hi = Math.max(hi, n.varOffset[w] + n.varSize[w]);
      }
      // one read covers the sensors AND the helper's counters at the start of user data
      hi = Math.max(hi, n.helperVars.claps + 1);
      this.pollSpan = [lo, hi - lo];
      this.ready = true;
      this.log('ready');
      this.emit('ready', n);
      this.setMicThreshold(this.micThreshold || 180);
    }

    readMarker() {
      const n = this.node, at = n.helperVars.mark;
      return new Promise((resolve) => {
        let done = false;
        this.markerWait = (off, vals) => {
          if (off <= at && at < off + vals.length && !done) { done = true; resolve(vals[at - off] === HELPER_MARK); }
        };
        const ask = async () => {
          for (let i = 0; i < 3 && !done; i++) {
            await this.send(MSG.GET_VARIABLES, [n.id, at, 1]);
            await new Promise((r) => setTimeout(r, 400));
          }
          if (!done) { done = true; resolve(false); }
        };
        ask();
      });
    }
    decodeSensors(off, vals) {
      const n = this.node, s = this.sensors;
      const get = (name, i = 0) => {
        const o = n.varOffset[name] + i - off;
        return o >= 0 && o < vals.length ? vals[o] : undefined;
      };
      const upd = (key, name, size) => {
        if (!(name in n.varOffset)) return;
        if (size) {
          const a = []; for (let i = 0; i < size; i++) a.push(get(name, i));
          if (a.every((x) => x !== undefined)) s[key] = a;
        } else { const x = get(name); if (x !== undefined) s[key] = x; }
      };
      const b = {};
      for (const k of ['forward', 'backward', 'left', 'right', 'center']) {
        const x = get('button.' + k); if (x !== undefined) b[k] = !!x;
      }
      if (Object.keys(b).length) s.buttons = Object.assign({}, s.buttons, b);
      upd('prox', 'prox.horizontal', 7);
      upd('ground', 'prox.ground.delta', 2);
      upd('acc', 'acc', 3);
      upd('mic', 'mic.intensity');
      const sl = get('motor.left.speed'), sr = get('motor.right.speed');
      if (sl !== undefined && sr !== undefined) s.speed = [sl, sr];
      const hv = n.helperVars;
      if (hv) {
        const t = vals[hv.taps - off]; if (t !== undefined) s.tapCount = t;
        const c = vals[hv.claps - off]; if (c !== undefined) s.clapCount = c;
      }
      this.emit('sensors', s);
    }

    // ---------- commands ----------
    // Flow-controlled: the wireless link manages ~5-10 sensor reads a second, so never
    // ask again until the last answer is back (otherwise a queue builds up on the
    // radio and motor commands arrive seconds late).
    async poll() {
      if (!this.ready) return;
      const now = performance.now();
      if (this.inflight && now - this.inflight < 600) return;
      this.inflight = now;
      const n = this.node;
      if (!this.lastFeed || now - this.lastFeed > 300) { // feed the watchdog (1.5 s)
        this.lastFeed = now;
        await this.send(MSG.SET_VARIABLES, [n.id, n.helperVars.wd, 15]);
      }
      await this.send(MSG.GET_VARIABLES, [n.id, this.pollSpan[0], this.pollSpan[1]]);
    }
    async setVar(name, values) {
      if (!this.ready) return;
      const n = this.node;
      await this.send(MSG.SET_VARIABLES, [n.id, n.varOffset[name], ...values.map((x) => x & 0xffff)]);
    }
    async userEvent(id, args) { if (this.ready) await this.send(id, args.map((x) => x & 0xffff)); }

    motors(l, r) { return this.setVar('motor.left.target', [clamp(l, -500, 500), clamp(r, -500, 500)]); }
    top(r, g, b) { return this.userEvent(EV.TOP, [r, g, b].map((x) => clamp(x, 0, 32))); }
    bottom(r, g, b) { return this.userEvent(EV.BOTTOM, [r, g, b].map((x) => clamp(x, 0, 32))); }
    circle(a8) { return this.userEvent(EV.CIRCLE, a8.map((x) => clamp(x, 0, 32))); }
    systemSound(i) { return this.userEvent(EV.SYS_SOUND, [i]); }
    tone(hz, sixtieths) { return this.userEvent(EV.FREQ, [hz, sixtieths]); }
    setMicThreshold(t) { this.micThreshold = t; return this.setVar('mic.threshold', [t]); }
    // The dongle re-enumerated: forget everything and redo the handshake + helper upload.
    async rehello() {
      this.log('dongle reconnected - saying hello again');
      const wasReady = this.ready;
      this.ready = false; this.starting = false; this.node = null; this.buf = new Uint8Array(0); this.inflight = 0; this.descTries = 0;
      clearTimeout(this.descTimer);
      for (let i = 0; i < 20 && !this.node; i++) {
        await this.send(MSG.LIST_NODES, [PROTOCOL_VERSION]);
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!this.node) this.emit('lost');
      else if (wasReady) this.once('ready', () => this.emit('rehello'));
    }
    once(ev, f) { const g = (...a) => { this.listeners[ev] = this.listeners[ev].filter((x) => x !== g); f(...a); }; this.on(ev, g); }
    alive() { return this.ready && Date.now() - this.node.lastSeen < 3000; }
  }

  function blankSensors() {
    return {
      buttons: { forward: false, backward: false, left: false, right: false, center: false },
      prox: [0, 0, 0, 0, 0, 0, 0], ground: [800, 800], acc: [0, 0, 21], mic: 0, tapCount: 0, clapCount: 0,
    };
  }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, Math.round(x))); }

  // ---------------- Web Serial transport ----------------
  async function connectSerial(link, onClose) {
    if (!('serial' in navigator)) throw new Error('NO_WEBSERIAL');
    let port;
    try {
      port = await navigator.serial.requestPort({ filters: [{ usbVendorId: THYMIO_USB_VENDOR }] });
    } catch (e) {
      // fall back to unfiltered picker (some clones / hubs report differently)
      port = await navigator.serial.requestPort();
    }
    await port.open({ baudRate: 115200, bufferSize: 4096 });
    try { await port.setSignals({ dataTerminalReady: true, requestToSend: true }); } catch (e) { /* ok */ }
    const writer = port.writable.getWriter();
    let reading = true;
    const reader = port.readable.getReader();
    (async () => {
      try {
        while (reading) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) link.feed(value);
        }
      } catch (e) { link.log('read error ' + e.message); }
      finally { onClose && onClose(); }
    })();
    link.attach({
      write: (b) => writer.write(b),
      close: async () => {
        reading = false;
        try { await reader.cancel(); } catch (e) {}
        try { reader.releaseLock(); writer.releaseLock(); } catch (e) {}
        try { await port.close(); } catch (e) {}
      },
    });
    // discover robot (the wireless dongle relays this to the robot)
    for (let i = 0; i < 20 && !link.node; i++) {
      await link.send(MSG.LIST_NODES, [PROTOCOL_VERSION]);
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!link.node) throw new Error('NO_ROBOT');
    return port;
  }

  // ---------------- Pi bridge transport (robot plugged into the Pi) ----------------
  // Status messages from the bridge arrive as text frames; robot bytes as binary.
  function connectBridge(link, onClose) {
    return new Promise((resolve, reject) => {
      const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      let opened = false, settled = false;
      const fail = (m) => { if (!settled) { settled = true; reject(new Error(m)); } };
      ws.onmessage = async (ev) => {
        if (typeof ev.data === 'string') {
          const st = JSON.parse(ev.data).status;
          link.log('bridge: ' + st);
          if (st === 'no-robot') return fail('NO_USB_ON_PI');
          if (st === 'taken-over') link.emit('takenover');
          if (st === 'replugged') return link.rehello();
          if (st !== 'ok') return;
          opened = true;
          link.attach({ write: async (b) => { if (ws.readyState === 1) ws.send(b); }, close: async () => ws.close() });
          for (let i = 0; i < 20 && !link.node; i++) {
            await link.send(MSG.LIST_NODES, [PROTOCOL_VERSION]);
            await new Promise((r) => setTimeout(r, 500));
          }
          if (!link.node) return fail('NO_ROBOT');
          settled = true; resolve(ws);
        } else link.feed(new Uint8Array(ev.data));
      };
      ws.onerror = () => fail('NO_BRIDGE');
      ws.onclose = () => { if (!settled) fail(opened ? 'NO_ROBOT' : 'NO_BRIDGE'); else onClose && onClose(); };
    });
  }
  async function bridgeAvailable() {
    if (!/^https?:$/.test(location.protocol)) return false;
    try { const r = await fetch('/bridge-info', { cache: 'no-store' }); return r.ok && (await r.json()).bridge === true; } catch (e) { return false; }
  }

  global.Aseba = { MSG, EV, ThymioLink, connectSerial, connectBridge, bridgeAvailable, assemble, buildHelper, frame, words, blankSensors, PROTOCOL_VERSION };
  if (typeof module !== 'undefined') module.exports = global.Aseba;
})(typeof window !== 'undefined' ? window : globalThis);

// A fake Thymio II: speaks the Aseba wire protocol and runs a mini Aseba VM
// so the helper bytecode we upload is genuinely executed, not just accepted.
'use strict';

// Real Thymio firmware variable layout (from robot description, fw 14)
const VARS = [
  ['_id', 1], ['event.source', 1], ['event.args', 32], ['_fwversion', 2], ['_productId', 1],
  ['buttons._raw', 5], ['button.backward', 1], ['button.left', 1], ['button.center', 1],
  ['button.forward', 1], ['button.right', 1], ['buttons._mean', 5], ['buttons._noise', 5],
  ['prox.horizontal', 7], ['prox.comm.rx._payloads', 7], ['prox.comm.rx._intensities', 7],
  ['prox.comm.rx', 1], ['prox.comm.tx', 1], ['prox.ground.ambiant', 2], ['prox.ground.reflected', 2],
  ['prox.ground.delta', 2], ['motor.left.target', 1], ['motor.right.target', 1], ['_vbat', 2],
  ['_imot', 2], ['motor.left.speed', 1], ['motor.right.speed', 1], ['motor.left.pwm', 1],
  ['motor.right.pwm', 1], ['_integrator', 1], ['acc', 3], ['leds.top', 3], ['leds.bottom.left', 3],
  ['leds.bottom.right', 3], ['leds.circle', 8], ['temperature', 1], ['rc5.address', 1],
  ['rc5.command', 1], ['mic.intensity', 1], ['mic.threshold', 1], ['mic._mean', 1],
  ['timer.period', 2], ['acc._tap', 1],
];
const NATIVES = ['_system.reboot', '_system.settings.read', '_system.settings.write', '_system.settings.flash',
  'math.copy', 'math.fill', 'math.addscalar', 'math.add', 'math.sub', 'math.mul', 'math.div', 'math.min',
  'math.max', 'math.clamp', 'math.dot', 'math.stat', 'math.argbounds', 'math.sort', 'math.muldiv',
  'math.atan2', 'math.sin', 'math.cos', 'math.rot2', 'math.sqrt', 'math.rand', '_leds.set', 'sound.record',
  'sound.play', 'sound.replay', 'sound.system', 'leds.circle', 'leds.top', 'leds.bottom.left',
  'leds.bottom.right', 'sound.freq', 'leds.buttons', 'leds.prox.h', 'leds.prox.v', 'leds.rc',
  'leds.sound', 'leds.temperature', 'sound.wave', 'prox.comm.enable', 'sd.open', 'sd.write', 'sd.read',
  'sd.seek', '_rf.nodeid', '_poweroff'];
const NATIVE_NARGS = { 'leds.top': 3, 'leds.bottom.left': 3, 'leds.bottom.right': 3, 'leds.circle': 8, 'sound.system': 1, 'sound.freq': 2 };
const EVENTS = ['button.backward', 'button.left', 'button.center', 'button.forward', 'button.right',
  'buttons', 'prox', 'prox.comm', 'tap', 'acc', 'mic', 'sound.finished', 'temperature', 'rc5', 'motor',
  'timer0', 'timer1'];

function cat(arrs) { let n = 0; for (const a of arrs) n += a.length; const o = new Uint8Array(n); let i = 0; for (const a of arrs) { o.set(a, i); i += a.length; } return o; }

// Older firmware layout, dumped from Cam's real Thymio Wireless over the radio
const VARS_OLD = [['_id', 1], ['event.source', 1], ['event.args', 32], ['_fwversion', 2], ['_productId', 1], ['buttons._raw', 5],
  ['button.backward', 1], ['button.left', 1], ['button.center', 1], ['button.forward', 1], ['button.right', 1],
  ['buttons._mean', 5], ['buttons._noise', 5], ['prox.horizontal', 7], ['prox.comm.rx._payloads', 7],
  ['prox.comm.rx._intensities', 7], ['prox.comm.rx', 1], ['prox.comm.tx', 1], ['prox.ground.ambiant', 2],
  ['prox.ground.reflected', 2], ['prox.ground.delta', 2], ['motor.left.target', 1], ['motor.right.target', 1],
  ['_vbat', 2], ['_imot', 2], ['motor.left.speed', 1], ['motor.right.speed', 1], ['motor.left.pwm', 1],
  ['motor.right.pwm', 1], ['acc', 3], ['temperature', 1], ['rc5.address', 1], ['rc5.command', 1],
  ['mic.intensity', 1], ['mic.threshold', 1], ['mic._mean', 1], ['timer.period', 2], ['acc._tap', 1]];

class FakeThymio {
  constructor(nodeId = 47853, opts = {}) {
    this.id = nodeId;
    this.VARS = opts.oldFirmware ? VARS_OLD : VARS;
    this.offset = {}; let o = 0;
    for (const [n, s] of this.VARS) { this.offset[n] = o; o += s; }
    this.varTotal = o;
    this.mem = new Int16Array(620);
    this.bytecode = new Uint16Array(1536);
    this.running = false;
    this.nativeCalls = [];
    this.buf = new Uint8Array(0);
    this.out = null; // function(Buffer)
    this.rxLog = [];
  }
  str(s) { const b = new TextEncoder().encode(s); return cat([Uint8Array.of(b.length), b]); }
  w(arr) { const b = new Uint8Array(arr.length * 2); arr.forEach((x, i) => { b[2 * i] = x & 0xff; b[2 * i + 1] = (x >> 8) & 0xff; }); return b; }
  sendMsg(type, payload) {
    const h = this.w([payload.length, this.id, type]);
    let b = cat([h, payload]);
    // radio mangling: drop a few random bytes from messages in the description burst
    if (this.inBurst && this.mangle && Math.random() < this.mangle) {
      const i = 1 + Math.floor(Math.random() * (b.length - 2));
      b = cat([b.slice(0, i), b.slice(i + 1 + Math.floor(Math.random() * 3))]);
    }
    this.out(b);
  }
  // host -> robot bytes
  write(bytes) {
    this.buf = cat([this.buf, Uint8Array.from(bytes)]);
    const r16 = (b, o) => b[o] | (b[o + 1] << 8);
    while (this.buf.length >= 6) {
      const len = r16(this.buf, 0);
      if (this.buf.length < 6 + len) break;
      const src = r16(this.buf, 2), type = r16(this.buf, 4);
      const p = this.buf.slice(6, 6 + len); this.buf = this.buf.slice(6 + len);
      const ws = []; for (let i = 0; i + 1 < p.length; i += 2) ws.push(r16(p, i));
      this.rxLog.push([type, ws]);
      this.onMsg(src, type, ws);
    }
  }
  onMsg(src, type, ws) {
    if (type === 0xa011) { this.sendMsg(0x900c, this.w([5])); return; }
    if (type === 0xa010 && ws[0] === this.id) {
      this.descriptionRequests = (this.descriptionRequests || 0) + 1;
      this.inBurst = true;
      this.sendMsg(0x9000, cat([this.str('thymio-II'), this.w([5, 1536, 32, 620, this.VARS.length, EVENTS.length, NATIVES.length])]));
      for (const [n, s] of this.VARS) this.sendMsg(0x9001, cat([this.w([s]), this.str(n)]));
      for (const e of EVENTS) this.sendMsg(0x9002, cat([this.str(e), this.str('')]));
      for (const f of NATIVES.slice(0, this.dropNativesAfter || NATIVES.length)) this.sendMsg(0x9003, cat([this.str(f), this.str(''), this.w([0])]));
      this.inBurst = false;
      return;
    }
    if (type === 0xa001 && ws[0] === this.id && this.dropBytecodeChunks > 0) { this.dropBytecodeChunks--; return; } // radio loss
    if (type === 0xa001 && ws[0] === this.id) { for (let i = 2; i < ws.length; i++) this.bytecode[ws[1] + i - 2] = ws[i]; return; }
    // like the real VM: RESET arms the init event, RUN lets it execute
    if (type === 0xa002 && ws[0] === this.id) { this.pendingInit = true; return; }
    if (type === 0xa003 && ws[0] === this.id) { this.running = true; if (this.pendingInit) { this.pendingInit = false; this.trigger(0xffff); } return; }
    if (type === 0xa00c && ws[0] === this.id) { for (let i = 2; i < ws.length; i++) this.mem[ws[1] + i - 2] = ws[i]; return; }
    if (type === 0xa00b && ws[0] === this.id) {
      // like the real (older) firmware: replies are split into messages of <= 47 words
      for (let start = 0; start < ws[2]; start += 47) {
        const vals = []; for (let i = start; i < Math.min(ws[2], start + 47); i++) vals.push(this.mem[ws[1] + i]);
        this.sendMsg(0x9005, this.w([ws[1] + start, ...vals]));
      }
      return;
    }
    if (type < 0x8000) { // user event
      for (let i = 0; i < ws.length; i++) this.mem[this.offset['event.args'] + i] = ws[i];
      this.trigger(type);
    }
  }
  localEvent(name) { this.trigger(0xfffe - EVENTS.indexOf(name)); }
  trigger(evId) {
    if (!this.running) return;
    const bc = this.bytecode, n = bc[0];
    for (let i = 1; i < n; i += 2) if (bc[i] === evId) return this.exec(bc[i + 1]);
  }
  exec(pc) {
    const bc = this.bytecode, st = [], mem = this.mem;
    for (let guard = 0; guard < 10000; guard++) {
      const ins = bc[pc], op = ins >> 12, a12 = ins & 0xfff, s12 = a12 & 0x800 ? a12 - 0x1000 : a12;
      switch (op) {
        case 0: return; // stop
        case 1: st.push(s12); pc++; break;
        case 2: st.push((bc[pc + 1] << 16) >> 16); pc += 2; break;
        case 3: st.push(mem[a12]); pc++; break;
        case 4: mem[a12] = st.pop(); pc++; break;
        case 8: { const b = st.pop(), a = st.pop();
          const r = { 2: a + b, 3: a - b, 0x0c: +(a > b) }[ins & 0xff];
          if (r === undefined) throw new Error('binop ' + ins.toString(16)); st.push(r); pc++; break; }
        case 0xa: { const b = st.pop(), a = st.pop(); const c = ins & 0xff;
          const r = { 0x0a: a === b, 0x0b: a !== b, 0x0c: a > b, 0x0d: a >= b, 0x0e: a < b, 0x0f: a <= b }[c];
          const rel = (bc[pc + 1] << 16) >> 16; pc = r ? pc + 2 : pc + rel; break; }
        case 0xc: { const name = NATIVES[a12]; const k = NATIVE_NARGS[name];
          if (k === undefined) throw new Error('unexpected native ' + name);
          const args = []; for (let i = 0; i < k; i++) args.push(mem[st.pop()]); // pops first arg first
          this.nativeCalls.push([name, args]); pc++; break; }
        default: throw new Error('opcode ' + op + ' at ' + pc);
      }
    }
    throw new Error('runaway');
  }
}
if (typeof module !== 'undefined') module.exports = { FakeThymio }; else globalThis.FakeThymio = FakeThymio;

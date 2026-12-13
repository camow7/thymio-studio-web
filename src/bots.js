// ---------------------------------------------------------------------------
// Robot backends with one shared API:
//   motors(l,r)  top(r,g,b)  bottom(r,g,b)  circle([8])  systemSound(i)
//   tone(hz, sixtieths)  sensors  isReal
// SimBot = pretend robot on screen (also used when the real one is flat).
// RealBot = the Thymio via the Aseba link.
// ---------------------------------------------------------------------------
(function (global) {
  'use strict';

  // ---------- tiny sound engine for the pretend robot ----------
  let actx = null;
  function audio() {
    if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  function beep(hz, sec, when = 0, type = 'square', vol = 0.06) {
    const a = audio(); if (!a || hz <= 0) return;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.value = hz;
    const t = a.currentTime + when;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + sec);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + sec + 0.02);
  }
  const SYS_SOUNDS = {
    0: [[523, .12], [659, .12], [784, .12], [1047, .25]],   // start-up
    1: [[1047, .12], [784, .12], [659, .12], [523, .3]],    // shutdown / sleepy
    2: [[1200, .08]], 3: [[800, .1]],                      // beeps
    4: [[1500, .5, 'sawtooth']],                           // whoa / free-fall
    5: [[150, .2, 'sawtooth']],                            // bump
    6: [[660, .1], [880, .1], [1320, .25]],                // yay
    7: [[900, .08], [0, .05], [900, .08]],                 // spotted
  };
  function playSys(i) {
    let t = 0;
    for (const [hz, d, type] of SYS_SOUNDS[i] || []) { beep(hz, d, t, type || 'square'); t += d; }
  }

  // ---------- pretend robot ----------
  const W = 1000, H = 700; // arena in mm
  const K = 0.4;           // mm/s per Thymio speed unit (500 ≈ 20 cm/s)
  const BASE = 95;         // wheel base mm
  const R = 58;            // body radius for collisions

  class SimBot {
    constructor() {
      this.isReal = false;
      this.pose = { x: 200, y: 350, th: 0 };
      this.ml = 0; this.mr = 0;
      this.led = { top: [0, 0, 0], bottom: [0, 0, 0], circle: [0, 0, 0, 0, 0, 0, 0, 0] };
      this.sensors = Aseba.blankSensors();
      this.box = { x: 760, y: 90, w: 110, h: 110 };
      this.floor = document.createElement('canvas');
      this.floor.width = W; this.floor.height = H;
      this.trail = [];
      this.drawFloor('track');
      this.held = {};
    }
    drawFloor(kind) {
      this.floorKind = kind;
      const c = this.floor.getContext('2d');
      c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
      c.strokeStyle = '#111'; c.lineWidth = 22;
      if (kind === 'track') {
        c.beginPath(); c.ellipse(W / 2, H / 2, 330, 210, 0, 0, Math.PI * 2); c.stroke();
      } else if (kind === 'table') {
        c.lineWidth = 60; c.strokeRect(30, 30, W - 60, H - 60); // dark edge = "end of the table"
      } else if (kind === 'wiggle') {
        c.beginPath(); c.moveTo(80, 350);
        for (let x = 80; x <= 920; x += 10) c.lineTo(x, 350 + 160 * Math.sin((x - 80) / 135));
        c.stroke();
      }
      this.floorData = c.getImageData(0, 0, W, H).data;
    }
    reset() {
      this.pose = { x: 200, y: 350, th: 0 }; if (this.floorKind === 'track') { this.pose = { x: 500, y: 140, th: 0 }; }
      if (this.floorKind === 'wiggle') this.pose = { x: 90, y: 350, th: 0.9 };
      // keep the box clear of the black lines
      this.box = { wiggle: { x: 445, y: 560 }, table: { x: 700, y: 110 } }[this.floorKind] || { x: 445, y: 295 };
      this.box.w = this.box.h = 110;
      this.trail = []; this.motors(0, 0); this.top(0, 0, 0); this.bottom(0, 0, 0); this.circle([0, 0, 0, 0, 0, 0, 0, 0]);
    }
    motors(l, r) { this.ml = clamp(l, -500, 500); this.mr = clamp(r, -500, 500); }
    top(r, g, b) { this.led.top = [r, g, b]; }
    bottom(r, g, b) { this.led.bottom = [r, g, b]; }
    circle(a) { this.led.circle = a.slice(); }
    systemSound(i) { if (i >= 0) playSys(i); }
    tone(hz, sixtieths) { beep(hz, sixtieths / 60 * 0.95, 0, 'triangle', 0.12); }
    pressButton(name, down) { this.sensors.buttons[name] = down; }
    clap() { this.sensors.clapCount++; }
    tap() { this.sensors.tapCount++; }

    blocked(x, y) {
      if (x < R || y < R || x > W - R || y > H - R) return true;
      const b = this.box;
      const cx = Math.max(b.x, Math.min(x, b.x + b.w)), cy = Math.max(b.y, Math.min(y, b.y + b.h));
      return (cx - x) ** 2 + (cy - y) ** 2 < R * R;
    }
    solidAt(x, y) {
      if (x < 0 || y < 0 || x > W || y > H) return true;
      const b = this.box; return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
    }
    step(dt) {
      const p = this.pose;
      const v = (this.ml + this.mr) / 2 * K, w = (this.mr - this.ml) * K / BASE;
      const th = p.th - w * dt;
      const nx = p.x + v * Math.cos(th) * dt, ny = p.y + v * Math.sin(th) * dt;
      if (!this.blocked(nx, ny)) { p.x = nx; p.y = ny; }
      else if (!this.blocked(nx, p.y)) p.x = nx;
      else if (!this.blocked(p.x, ny)) p.y = ny;
      p.th = th;
      if (v !== 0) { this.trail.push([p.x, p.y]); if (this.trail.length > 600) this.trail.shift(); }
      this.sense();
    }
    local(lx, ly) {
      const p = this.pose, c = Math.cos(p.th), s = Math.sin(p.th);
      return [p.x + lx * c - ly * s, p.y + lx * s + ly * c];
    }
    sense() {
      const p = this.pose;
      const front = [[-40, 48, -28], [-20, 54, -15], [0, 56, 0], [20, 54, 15], [40, 48, 28]];
      const back = [[180, -50, -30], [180, -50, 30]];
      const prox = [];
      for (const [deg, lx, ly] of [...front, ...back]) {
        const [sx, sy] = this.local(lx, ly), a = p.th + deg * Math.PI / 180;
        let val = 0;
        for (let d = 0; d <= 110; d += 3) {
          if (this.solidAt(sx + d * Math.cos(a), sy + d * Math.sin(a))) {
            val = Math.round(d <= 10 ? 4500 : 4500 * (1 - (d - 10) / 110)); break;
          }
        }
        prox.push(val);
      }
      this.sensors.prox = prox;
      this.sensors.ground = [-11, 11].map((ly) => {
        const [gx, gy] = this.local(62, ly);
        const xi = Math.round(gx), yi = Math.round(gy);
        if (xi < 0 || yi < 0 || xi >= W || yi >= H) return 5; // off the edge = nothing below
        return Math.round(80 + 900 * this.floorData[(yi * W + xi) * 4] / 255);
      });
    }
  }

  // ---------- real robot ----------
  class RealBot {
    constructor(link) {
      this.isReal = true; this.link = link;
      this.led = { top: [0, 0, 0], bottom: [0, 0, 0], circle: [0, 0, 0, 0, 0, 0, 0, 0] };
      this.ml = 0; this.mr = 0;
      this.timer = setInterval(() => link.poll().catch(() => {}), 30);
      // re-send the motor targets now and then, in case a radio packet went missing
      this.resend = setInterval(() => { const m = this.lastMotors; if (m) link.motors(m[0], m[1]).catch(() => {}); }, 700);
      this.last = {};
    }
    get sensors() { return this.link.sensors; }
    // skip duplicate commands so loops don't flood the radio link
    dedupe(key, val) { const s = JSON.stringify(val); if (this.last[key] === s) return false; this.last[key] = s; return true; }
    motors(l, r) { this.ml = l; this.mr = r; this.lastMotors = [l, r]; if (this.dedupe('m', [l, r])) this.link.motors(l, r).catch(() => {}); }
    top(r, g, b) { this.led.top = [r, g, b]; if (this.dedupe('t', [r, g, b])) this.link.top(r, g, b).catch(() => {}); }
    bottom(r, g, b) { this.led.bottom = [r, g, b]; if (this.dedupe('b', [r, g, b])) this.link.bottom(r, g, b).catch(() => {}); }
    circle(a) { this.led.circle = a.slice(); if (this.dedupe('c', a)) this.link.circle(a).catch(() => {}); }
    systemSound(i) { this.link.systemSound(i).catch(() => {}); }
    tone(hz, sixtieths) { this.link.tone(hz, sixtieths).catch(() => {}); }
    forget() { this.last = {}; }
    destroy() { clearInterval(this.timer); clearInterval(this.resend); }
  }

  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  global.Bots = { SimBot, RealBot, beep, playSys, ARENA: { W, H }, K, BASE };
})(window);

(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const store = {
    get(k, d) { try { const v = localStorage.getItem('robotstudio.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('robotstudio.' + k, JSON.stringify(v)); } catch (e) {} },
  };

  // ---------------- settings ----------------
  // House defaults can come from the bridge's optional config.json
  // ({"kids": ["Sam", "Alex"], "levels": {"Sam": 2, "Alex": 1}}); saved settings on this device win.
  let houseCfg = {};
  if (/^https?:$/.test(location.protocol)) {
    try { const x = new XMLHttpRequest(); x.open('GET', '/config.json', false); x.send(); if (x.status === 200) houseCfg = JSON.parse(x.responseText) || {}; } catch (e) {}
  }
  const settings = Object.assign({
    kids: ['Player 1', 'Player 2', 'Player 3'],
    levels: { 'Player 1': 1, 'Player 2': 1, 'Player 3': 1 },
    turnTrim: 1, stepTrim: 1, micThr: 150,
  }, houseCfg, store.get('settings', {}));
  const saveSettings = () => store.set('settings', settings);
  const KID_ICONS = ['🦄', '🐬', '🐝', '🦊', '🐼', '🐸'];
  let kid = store.get('kid', settings.kids[0]);
  if (!settings.kids.includes(kid)) kid = settings.kids[0];

  function toast(msg, ms = 3500) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms);
  }
  const logLines = [];
  function log(s) { logLines.push(new Date().toLocaleTimeString() + ' ' + s); if (logLines.length > 300) logLines.shift(); $('#log').textContent = logLines.join('\n'); }

  // ---------------- robots ----------------
  const sim = new Bots.SimBot();
  sim.reset();
  let real = null, link = null;
  const bot = () => real || sim;

  // ---------------- blockly ----------------
  KidBlocks.register();
  const ws = Blockly.inject('blocklyDiv', {
    toolbox: KidBlocks.toolbox(settings.levels[kid] || 2),
    renderer: 'zelos', trashcan: true, sounds: true, media: undefined,
    zoom: { controls: true, wheel: true, startScale: matchMedia('(max-width: 700px)').matches ? 0.65 : 0.85, maxScale: 2, minScale: 0.4 },
    grid: { spacing: 40, length: 2, colour: '#e4defc', snap: false },
    move: { scrollbars: true, drag: true, wheel: false },
  });
  const runner = new KidBlocks.Runner(bot, ws, { trim: () => ({ turn: settings.turnTrim, step: settings.stepTrim }) });
  runner.onState = (on) => { $('#goBtn').classList.toggle('running', on); };

  function loadXml(xml) {
    ws.clear();
    Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom('<xml>' + xml + '</xml>'), ws);
  }
  function loadKid() {
    runner.stop(true);
    const lvl = settings.levels[kid] || 2;
    ws.updateToolbox(KidBlocks.toolbox(lvl));
    $('#levelSel').value = String(lvl);
    const saved = store.get('ws.' + kid, null);
    ws.clear();
    try { if (saved) Blockly.serialization.workspaces.load(saved, ws); } catch (e) { console.warn(e); }
    if (ws.getAllBlocks(false).length === 0) loadXml('<block type="ev_go" x="40" y="40"></block>');
    ws.scrollCenter();
    renderKids();
  }
  let saveT;
  ws.addChangeListener((e) => {
    if (e.isUiEvent) return;
    clearTimeout(saveT);
    saveT = setTimeout(() => store.set('ws.' + kid, Blockly.serialization.workspaces.save(ws)), 300);
  });

  function renderKids() {
    const box = $('#kids'); box.innerHTML = '';
    settings.kids.forEach((name, i) => {
      const b = document.createElement('button');
      b.className = 'kid' + (name === kid ? ' active' : '');
      b.textContent = KID_ICONS[i % KID_ICONS.length] + ' ' + name;
      b.onclick = () => { if (name === kid) return; store.set('ws.' + kid, Blockly.serialization.workspaces.save(ws)); kid = name; store.set('kid', kid); loadKid(); };
      box.appendChild(b);
    });
  }

  // level + examples
  for (const [k, L] of Object.entries(KidBlocks.LEVELS)) {
    const o = document.createElement('option'); o.value = k; o.textContent = L.name; $('#levelSel').appendChild(o);
  }
  $('#levelSel').onchange = (e) => { settings.levels[kid] = Number(e.target.value); saveSettings(); ws.updateToolbox(KidBlocks.toolbox(settings.levels[kid])); };
  for (const [k, ex] of Object.entries(KidBlocks.EXAMPLES)) {
    const o = document.createElement('option'); o.value = k; o.textContent = ex.name + (ex.level === 2 ? ' ⭐⭐' : ''); $('#exampleSel').appendChild(o);
  }
  $('#exampleSel').onchange = (e) => {
    if (!wide()) setSheet(false);
    const ex = KidBlocks.EXAMPLES[e.target.value]; e.target.value = '';
    if (!ex) return;
    if (ws.getAllBlocks(false).length > 1 && !confirm('Swap your blocks for this example?')) return;
    runner.stop(true);
    if (ex.level > (settings.levels[kid] || 1)) { settings.levels[kid] = ex.level; saveSettings(); ws.updateToolbox(KidBlocks.toolbox(ex.level)); $('#levelSel').value = String(ex.level); }
    loadXml(ex.xml);
    if (e.target.value === 'line' || ex.name.includes('line')) { $('#floorSel').value = 'wiggle'; setFloor('wiggle'); }
    if (ex.name.includes('table')) { $('#floorSel').value = 'table'; setFloor('table'); }
  };
  $('#clearBtn').onclick = () => {
    if (!confirm('Start a brand new program? (the old one goes in the bin)')) return;
    runner.stop(true); loadXml('<block type="ev_go" x="40" y="40"></block>');
  };

  $('#goBtn').onclick = () => {
    Bots.beep(0, 0); // unlock audio on first click
    if (!real) sim.trail = [];
    runner.start();
    if (!runner.hats.length) toast('Add a 🏁 "when I press GO" block to start your program!');
  };
  $('#stopBtn').onclick = () => { runner.stop(); stopDrive(); };
  // Robot panel: docked beside the code on big screens, a pop-over drawer on
  // tablets/phones so the code area keeps the full width.
  const side = $('.side');
  const wide = () => matchMedia('(min-width: 1100px) and (min-height: 600px)').matches;
  const setSheet = (open) => {
    side.classList.toggle('open', open);
    $('#sheetBtn').classList.toggle('on', open);
    setTimeout(() => { Blockly.svgResize(ws); window.dispatchEvent(new Event('simresize')); }, 260);
  };
  setSheet(wide());
  $('#sheetBtn').onclick = () => setSheet(!side.classList.contains('open'));
  $('#sideClose').onclick = () => setSheet(false);
  $('#goBtn').addEventListener('click', () => { if (!real) setSheet(true); });
  matchMedia('(min-width: 1100px) and (min-height: 600px)').addEventListener('change', () => setSheet(wide()));

  // ---------------- tabs ----------------
  $$('.tab').forEach((t) => t.onclick = () => {
    $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === t.dataset.tab + 'View'));
    runner.stop(true); stopDrive();
    if (t.dataset.tab === 'code') setTimeout(() => Blockly.svgResize(ws), 0);
  });

  // ---------------- pretend robot controls ----------------
  $$('#simControls [data-btn]').forEach((b) => {
    const k = b.dataset.btn;
    const down = (e) => { e.preventDefault(); b.classList.add('held'); if (real) return; sim.pressButton(k, true); };
    const up = () => { b.classList.remove('held'); sim.pressButton(k, false); };
    b.addEventListener('pointerdown', down); b.addEventListener('pointerup', up); b.addEventListener('pointerleave', up);
  });
  $('#clapBtn').onclick = () => { sim.clap(); };
  $('#tapBtn').onclick = () => { sim.tap(); };
  function setFloor(kind) {
    if (kind === 'blank') { sim.drawFloor('blank'); } else sim.drawFloor(kind);
    sim.reset(); store.set('floor', kind);
  }
  $('#floorSel').onchange = (e) => setFloor(e.target.value);
  $('#floorSel').value = store.get('floor', 'track'); setFloor($('#floorSel').value);
  $('#resetSim').onclick = () => { runner.stop(true); sim.reset(); };

  // ---------------- drawing ----------------
  const { W, H } = Bots.ARENA;
  const rgb = (c, minA = 0) => {
    const m = Math.max(...c);
    if (m === 0) return null;
    return `rgb(${c.map((x) => Math.round(Math.min(255, x / 32 * 255 + (minA)))).join(',')})`;
  };
  function drawRobot(ctx, b, x, y, th, s) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(th); ctx.scale(s, s);
    // bottom glow
    const bc = rgb(b.led.bottom);
    if (bc) { ctx.shadowColor = bc; ctx.shadowBlur = 40; }
    // body: Thymio shape (flat back, round front)
    ctx.beginPath();
    ctx.moveTo(-55, -55); ctx.lineTo(10, -55); ctx.quadraticCurveTo(62, -52, 62, 0); ctx.quadraticCurveTo(62, 52, 10, 55);
    ctx.lineTo(-55, 55); ctx.closePath();
    ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.shadowBlur = 0;
    ctx.lineWidth = 4; ctx.strokeStyle = '#3d3570'; ctx.stroke();
    // wheels
    ctx.fillStyle = '#2d2a4a'; ctx.fillRect(-22, -62, 36, 9); ctx.fillRect(-22, 53, 36, 9);
    // top light
    const tc = rgb(b.led.top);
    ctx.beginPath(); ctx.arc(-8, 0, 33, 0, Math.PI * 2);
    ctx.fillStyle = tc || '#ece9f7'; ctx.fill();
    if (tc) { ctx.shadowColor = tc; ctx.shadowBlur = 25; ctx.fill(); ctx.shadowBlur = 0; }
    // circle LEDs (orange ring)
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4; // LED 0 = front, then clockwise
      const v = (b.led.circle[i] || 0) / 32;
      ctx.beginPath(); ctx.arc(-8 + 40 * Math.cos(a), 40 * Math.sin(a), 5, 0, Math.PI * 2);
      ctx.fillStyle = v ? `rgba(255,140,0,${0.3 + 0.7 * v})` : '#d9d4ee'; ctx.fill();
    }
    // face: eyes looking forward
    ctx.fillStyle = '#3d3570';
    ctx.beginPath(); ctx.arc(30, -14, 5, 0, Math.PI * 2); ctx.arc(30, 14, 5, 0, Math.PI * 2); ctx.fill();
    // front sensor dots
    const prox = b.sensors.prox || [];
    [[-40, 48, -28], [-20, 54, -15], [0, 57, 0], [20, 54, 15], [40, 48, 28], [180, -55, -30], [180, -55, 30]].forEach(([deg, lx, ly], i) => {
      const v = Math.min(1, (prox[i] || 0) / 4000);
      ctx.beginPath(); ctx.arc(lx, ly, 4, 0, Math.PI * 2); ctx.fillStyle = v > 0.05 ? `rgba(255,0,0,${0.3 + 0.7 * v})` : '#b8b2d6'; ctx.fill();
      if (v > 0.05) { // show what it "sees"
        const a = deg * Math.PI / 180, len = 20 + 60 * v;
        ctx.strokeStyle = `rgba(255,60,60,${0.25 + 0.5 * v})`; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx + len * Math.cos(a), ly + len * Math.sin(a)); ctx.stroke();
      }
    });
    ctx.restore();
  }
  function drawWorld(cv) {
    const w = cv.clientWidth; if (!w) return;
    const dpr = window.devicePixelRatio || 1, h = Math.round(w * H / W);
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = h + 'px'; }
    const ctx = cv.getContext('2d'), s = cv.width / W;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
    if (real) { drawLive(ctx, cv, s); return; }
    ctx.drawImage(sim.floor, 0, 0, cv.width, cv.height);
    ctx.save(); ctx.scale(s, s);
    // trail
    ctx.strokeStyle = 'rgba(108,76,245,.25)'; ctx.lineWidth = 6; ctx.beginPath();
    sim.trail.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
    // box
    const bx = sim.box; ctx.fillStyle = '#f9b34c'; ctx.strokeStyle = '#a86a12'; ctx.lineWidth = 5;
    ctx.fillRect(bx.x, bx.y, bx.w, bx.h); ctx.strokeRect(bx.x, bx.y, bx.w, bx.h);
    ctx.font = '60px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('📦', bx.x + bx.w / 2, bx.y + bx.h / 2);
    // walls
    ctx.strokeStyle = '#8e86c9'; ctx.lineWidth = 10; ctx.strokeRect(5, 5, W - 10, H - 10);
    drawRobot(ctx, sim, sim.pose.x, sim.pose.y, sim.pose.th, 1);
    ctx.restore();
  }
  function drawLive(ctx, cv, s) {
    ctx.fillStyle = '#f7f5ff'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.save(); ctx.scale(s, s);
    ctx.fillStyle = '#6a62a8'; ctx.font = 'bold 34px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('🟢 Real robot — what it feels right now', W / 2, 50);
    const g = real.sensors.ground || [];
    drawRobot(ctx, real, W / 2, H / 2 + 20, -Math.PI / 2, 2.2);
    // ground sensors
    g.forEach((v, i) => {
      const x = W / 2 + (i ? 60 : -60), y = H - 70, dark = v < 400;
      ctx.fillStyle = dark ? '#111' : '#fff'; ctx.strokeStyle = '#6a62a8'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(x, y, 26, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });
    ctx.fillStyle = '#6a62a8'; ctx.font = 'bold 24px system-ui';
    ctx.fillText('floor sensors: ' + (g.some((v) => v < 400) ? '⬛ sees black / edge' : '⬜ white floor'), W / 2, H - 18);
    const b = real.sensors.buttons || {};
    const pressed = Object.entries(b).filter(([, v]) => v).map(([k]) => ({ forward: '▲', backward: '▼', left: '◀', right: '▶', center: '●' }[k]));
    if (pressed.length) { ctx.font = 'bold 40px system-ui'; ctx.fillText('button ' + pressed.join(' '), W - 160, 120); }
    ctx.restore();
  }

  // drag robot / box in the pretend world
  function attachDrag(cv) {
    let drag = null;
    const pt = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H]; };
    cv.addEventListener('pointerdown', (e) => {
      if (real) return; const [x, y] = pt(e), b = sim.box;
      if (Math.hypot(x - sim.pose.x, y - sim.pose.y) < 70) drag = { t: 'robot', dx: sim.pose.x - x, dy: sim.pose.y - y };
      else if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) drag = { t: 'box', dx: b.x - x, dy: b.y - y };
      if (drag) cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drag) return; const [x, y] = pt(e);
      if (drag.t === 'robot') { sim.pose.x = Math.max(60, Math.min(W - 60, x + drag.dx)); sim.pose.y = Math.max(60, Math.min(H - 60, y + drag.dy)); sim.trail = []; }
      else { sim.box.x = Math.max(0, Math.min(W - sim.box.w, x + drag.dx)); sim.box.y = Math.max(0, Math.min(H - sim.box.h, y + drag.dy)); }
    });
    cv.addEventListener('pointerup', () => { drag = null; });
    cv.addEventListener('wheel', (e) => { if (!real && Math.hypot(...pt(e).map((v, i) => v - [sim.pose.x, sim.pose.y][i])) < 70) { e.preventDefault(); sim.pose.th += e.deltaY > 0 ? 0.15 : -0.15; } }, { passive: false });
  }
  attachDrag($('#sim')); attachDrag($('#sim2'));

  let lastT = performance.now();
  function frame(t) {
    const dt = Math.min(0.05, (t - lastT) / 1000); lastT = t;
    sim.step(dt);
    drawWorld($('#codeView').classList.contains('active') ? $('#sim') : $('#sim2'));
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---------------- drive mode ----------------
  const DRIVE = { f: [300, 300], b: [-250, -250], l: [-180, 180], r: [180, -180], s: [0, 0] };
  let driveSeq = 0;
  function stopDrive() { driveSeq++; bot().motors(0, 0); $$('.arrow').forEach((a) => a.classList.remove('held')); }
  $$('.arrow').forEach((a) => {
    const d = a.dataset.drive;
    const down = (e) => { e.preventDefault(); driveSeq++; a.classList.add('held'); bot().motors(...DRIVE[d]); };
    const up = () => { if (!a.classList.contains('held')) return; a.classList.remove('held'); bot().motors(0, 0); };
    a.addEventListener('pointerdown', down); a.addEventListener('pointerup', up); a.addEventListener('pointerleave', up); a.addEventListener('pointercancel', up);
  });
  const keyMap = { ArrowUp: 'f', ArrowDown: 'b', ArrowLeft: 'l', ArrowRight: 'r' };
  document.addEventListener('keydown', (e) => {
    if (!$('#driveView').classList.contains('active') || !keyMap[e.key] || e.repeat) return;
    e.preventDefault(); bot().motors(...DRIVE[keyMap[e.key]]); $(`.arrow[data-drive="${keyMap[e.key]}"]`).classList.add('held');
  });
  document.addEventListener('keyup', (e) => { if (keyMap[e.key] && $('#driveView').classList.contains('active')) { bot().motors(0, 0); $$('.arrow').forEach((a) => a.classList.remove('held')); } });

  for (const [name, c] of Object.entries(KidBlocks.COLOURS)) {
    const s = document.createElement('button'); s.className = 'swatch'; s.title = name;
    s.style.background = name === 'off' ? 'repeating-linear-gradient(45deg,#333,#333 6px,#555 6px,#555 12px)' : `rgb(${c.map((x) => Math.round(x / 32 * 255)).join(',')})`;
    s.onclick = () => { driveSeq++; const b = bot(); b.top(...c); b.bottom(...c); b.circle(Array(8).fill(name === 'off' ? 0 : 20)); };
    $('#swatches').appendChild(s);
  }
  [['🎉', 6], ['😱', 4], ['💥', 5], ['🚀', 0]].forEach(([e, n]) => {
    const b = document.createElement('button'); b.className = 'noise'; b.textContent = e;
    b.onclick = () => bot().systemSound(n); $('#noises').appendChild(b);
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function sequence(steps) {
    const my = ++driveSeq;
    for (const s of steps) { if (my !== driveSeq) return; await s(); }
  }
  const col = (n) => () => { const c = KidBlocks.COLOURS[n]; bot().top(...c); bot().bottom(...c); };
  $('#danceBtn').onclick = () => sequence([
    () => bot().systemSound(6),
    ...[0, 1, 2, 3].flatMap((i) => [col(['pink', 'aqua', 'yellow', 'purple'][i]), () => bot().motors(i % 2 ? 250 : -250, i % 2 ? -250 : 250), () => wait(450)]),
    () => bot().motors(-200, 200), col('green'), () => wait(1800), () => bot().motors(0, 0), () => bot().systemSound(6), col('off'),
  ]);
  $('#rainbowBtn').onclick = () => sequence(['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'pink', 'off'].flatMap((n) => [col(n), () => wait(220)]));
  $('#songBtn').onclick = () => sequence('E E E . E E E . E G C D E'.split(' ').flatMap((n) => [
    () => { if (n !== '.') bot().tone(KidBlocks.NOTES[n], 15); }, () => wait(300)]));

  // ---------------- connect to the real robot ----------------
  function setStatus(kind, text) {
    const s = $('#status'); s.className = 'status ' + kind; $('#statusText').textContent = text;
    const db = $('#driveBanner');
    if (db) { db.className = 'driveBanner ' + kind; db.innerHTML = kind === 'on' ? '🟢 Driving the REAL robot!' : kind === 'busy' ? '🟡 ' + text : '🖥️ Pretend robot <button id="driveConnect">🔌 Use the real one</button>';
      const dc = $('#driveConnect'); if (dc) dc.onclick = () => $('#connectBtn').click(); }
    $('#connectBtn').innerHTML = kind === 'on' ? '⏏️ <span class="lbl">Disconnect</span>' : '🔌 <span class="lbl">Connect real robot</span>';
  }
  async function disconnect(msg) {
    runner.stop(true); stopDrive();
    if (real) { real.destroy(); real = null; }
    if (link && link.transport) { const t = link.transport; link.transport = null; try { await t.close(); } catch (e) {} }
    link = null; setStatus('off', 'Pretend robot');
    if (msg) toast(msg);
  }
  $('#connectBtn').onclick = async () => {
    if (link) return disconnect('Robot disconnected — using the pretend robot.');
    const viaPi = await Aseba.bridgeAvailable();
    if (!viaPi && !('serial' in navigator)) {
      toast('To use the real robot, open this page in Chrome or Edge on a laptop/desktop. The pretend robot works anywhere!', 7000);
      return;
    }
    runner.stop(true);
    link = new Aseba.ThymioLink();
    link.descCache = {
      get: (id) => store.get('robotdesc.' + id, null),
      set: (id, d) => store.set('robotdesc.' + id, d),
      forget: (id) => { try { localStorage.removeItem('robotstudio.robotdesc.' + id); } catch (e) {} },
    };
    link.on('log', log);
    link.on('lost', () => disconnect('📴 Lost the robot (switched off or out of range?)'));
    link.on('ready', (n) => {
      if (real) { real.forget(); log('robot back after dongle hiccup'); setStatus('on', 'Robot connected'); return; }
      real = new Bots.RealBot(link);
      link.setMicThreshold(settings.micThr).catch(() => {});
      setStatus('on', 'Robot connected');
      toast('🎉 Robot connected! Press GO to run your program on it.');
      real.systemSound(0); real.top(0, 32, 0); setTimeout(() => real && real.top(0, 0, 0), 800);
      log(`robot ${n.name} node ${n.id}: ${n.varNames.length} variables, ${n.natives.length} native functions, ${n.events.length} events`);
    });
    link.on('takenover', () => toast('Someone on another screen took over the robot 🙂', 5000));
    link.on('error', (e) => { log('error: ' + e.message); if (e.message === 'HELPER_NOT_RUNNING') disconnect('The robot isn\'t hearing us properly (radio trouble). Bring it closer, check it\'s charged, then try again.'); else toast('Hmm, the robot said something odd: ' + e.message, 6000); });
    setStatus('busy', 'Looking for robot…');
    try {
      const lost = () => { if (link) disconnect('📴 Lost the robot (switched off, out of range, or someone else connected?)'); };
      if (viaPi) await Aseba.connectBridge(link, lost); else await Aseba.connectSerial(link, lost);
      // wait for the full handshake
      for (let i = 0; i < 120 && !real && link; i++) await wait(150); // radio can be slow: allow ~18 s
      if (!real) throw new Error('NO_HANDSHAKE');
    } catch (e) {
      log('connect failed: ' + e.message);
      const why = {
        NO_ROBOT: 'Found the dongle but not the robot. Is the robot switched on? (hold the middle button for 3 seconds)',
        NO_USB_ON_PI: 'The robot\'s USB stick isn\'t plugged into the robot box (the Pi). Plug the dongle (or the robot\'s cable) into it and try again.',
        NO_BRIDGE: 'Couldn\'t reach the robot box (the Pi). Is it switched on?',
        NO_DESCRIPTION: 'The robot\'s radio is very patchy right now. Move it closer to the robot box and try again.',
        HELPER_NOT_RUNNING: 'The robot isn\'t hearing us properly (radio trouble). Bring it closer, check it\'s charged, then try again.',
        NO_HANDSHAKE: 'The robot answered but didn\'t finish saying hello. Try switching it off and on again.',
      }[e.message] || (e.name === 'NotFoundError' ? 'No robot picked — plug in the dongle and choose "Thymio" in the list.' : 'Couldn\'t connect: ' + e.message);
      await disconnect(); toast(why, 7000);
    }
  };
  // iOS long-press: kill the selection / callout bubble and the context menu
  const editable = (t) => t && (t.closest && t.closest('input, textarea, .blocklyHtmlInput'));
  document.addEventListener('selectstart', (e) => { if (!editable(e.target)) e.preventDefault(); });
  document.addEventListener('contextmenu', (e) => { if (!editable(e.target)) e.preventDefault(); });
  // hold-to-drive buttons: stop iOS treating a long hold as a text press
  // (only on press-and-hold buttons: they run on pointer events, so cancelling the touch is safe)
  $$('.arrow, .pad button').forEach((b) => b.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false }));
  // safety: stop motors if the page is hidden or closed
  document.addEventListener('visibilitychange', () => { if (document.hidden) { runner.stop(true); stopDrive(); } });
  window.addEventListener('beforeunload', () => { try { bot().motors(0, 0); } catch (e) {} });

  // live watchdog of the link
  setInterval(() => { if (real && link && !link.alive()) setStatus('busy', 'Robot not answering…'); else if (real) setStatus('on', 'Robot connected'); }, 1000);

  // ---------------- settings dialog ----------------
  const bindRange = (id, key, fmt = (v) => v) => {
    const el = $('#' + id), out = $('#' + id + 'V');
    el.value = settings[key]; out.textContent = fmt(settings[key]);
    el.oninput = () => { settings[key] = Number(el.value); out.textContent = fmt(settings[key]); saveSettings();
      if (key === 'micThr' && link && link.ready) link.setMicThreshold(settings.micThr).catch(() => {}); };
  };
  bindRange('turnTrim', 'turnTrim', (v) => '×' + Number(v).toFixed(2));
  bindRange('stepTrim', 'stepTrim', (v) => '×' + Number(v).toFixed(2));
  bindRange('micThr', 'micThr');
  $('#kidNames').value = settings.kids.join(', ');
  $('#kidNames').onchange = () => {
    const names = $('#kidNames').value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 6);
    if (!names.length) return;
    settings.kids = names; names.forEach((n) => { if (!settings.levels[n]) settings.levels[n] = 1; });
    saveSettings(); if (!names.includes(kid)) { kid = names[0]; store.set('kid', kid); loadKid(); } else renderKids();
  };
  $('#settingsBtn').onclick = () => $('#settings').showModal();

  setStatus('off', 'Pretend robot');
  // go!
  loadKid();
  // Served from the robot box (Pi)? Then just connect - no buttons to find.
  (async () => {
    if (!(await Aseba.bridgeAvailable())) return;
    try { const info = await (await fetch('/bridge-info', { cache: 'no-store' })).json(); if (!info.robot_plugged_in) return; } catch (e) { return; }
    if (!link) $('#connectBtn').click();
  })();
  window.addEventListener('resize', () => Blockly.svgResize(ws));
  window.__app = { ws, runner, sim, bot, KidBlocks, loadXml, get real() { return real; }, get link() { return link; } };
})();

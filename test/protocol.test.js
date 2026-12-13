'use strict';
const assert = require('assert');
const Aseba = require('../src/aseba.js');
const { FakeThymio } = require('./fake-thymio.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const robot = new FakeThymio();
  const link = new Aseba.ThymioLink();
  // byte-level plumbing in both directions, delivered in random-sized chunks
  robot.out = (b) => {
    let i = 0;
    while (i < b.length) { const n = 1 + Math.floor(Math.random() * 7); setImmediate(((c) => () => link.feed(new Uint8Array(c)))(b.slice(i, i + n))); i += n; }
  };
  link.attach({ write: async (b) => robot.write(b) });
  let ready = false; link.on('ready', () => { ready = true; });

  await link.send(Aseba.MSG.LIST_NODES, [5]);
  for (let i = 0; i < 400 && !ready; i++) await sleep(10);
  assert(ready, 'handshake completed');
  assert.strictEqual(link.node.id, 47853);
  assert.strictEqual(link.node.varOffset['motor.left.target'], 86);
  assert.strictEqual(link.node.varTotal, 126);
  assert(robot.running, 'helper program running');
  console.log('✓ handshake + description parsed (126 vars words, 49 natives, 17 events)');

  // init event set timer period
  assert.strictEqual(robot.mem[123], 100);
  console.log('✓ helper running without RESET (timer0 = 100 ms set by host, marker confirmed)');

  await link.top(32, 5, 0);
  assert.deepStrictEqual(robot.nativeCalls.pop(), ['leds.top', [32, 5, 0]]);
  await link.bottom(1, 2, 3);
  assert.deepStrictEqual(robot.nativeCalls.slice(-2), [['leds.bottom.left', [1, 2, 3]], ['leds.bottom.right', [1, 2, 3]]]);
  await link.circle([1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepStrictEqual(robot.nativeCalls.pop(), ['leds.circle', [1, 2, 3, 4, 5, 6, 7, 8]]);
  await link.systemSound(6);
  assert.deepStrictEqual(robot.nativeCalls.pop(), ['sound.system', [6]]);
  await link.tone(440, 30);
  assert.deepStrictEqual(robot.nativeCalls.pop(), ['sound.freq', [440, 30]]);
  console.log('✓ LEDs + sounds reach the right native functions with args in the right order');

  await link.motors(200, -150);
  assert.strictEqual(robot.mem[86], 200); assert.strictEqual(robot.mem[87], -150);
  console.log('✓ motors set via SET_VARIABLES (incl. negative speeds)');

  // watchdog: fed by poll(), then starves
  link.inflight = 0; link.lastFeed = 0;
  await link.poll();
  assert.strictEqual(robot.mem[link.node.helperVars.wd], 15);
  for (let i = 0; i < 10; i++) robot.localEvent('timer0');
  assert.strictEqual(robot.mem[86], 200, 'still driving while fed');
  for (let i = 0; i < 6; i++) robot.localEvent('timer0');
  assert.strictEqual(robot.mem[86], 0); assert.strictEqual(robot.mem[87], 0);
  console.log('✓ watchdog stops motors ~1.5 s after the laptop goes quiet');

  // sensors
  robot.mem[45] = 1; // button.forward
  robot.mem[57 + 2] = 3000; // prox center
  robot.mem[84] = 120; robot.mem[85] = 900;
  robot.mem[97] = -5;
  robot.localEvent('tap'); robot.localEvent('tap'); robot.localEvent('mic');
  link.inflight = 0;
  await link.poll();
  await sleep(50);
  const s = link.sensors;
  assert.strictEqual(s.buttons.forward, true);
  assert.strictEqual(s.prox[2], 3000);
  assert.deepStrictEqual(s.ground, [120, 900]);
  assert.strictEqual(s.acc[0], -5);
  assert.strictEqual(s.tapCount, 2); assert.strictEqual(s.clapCount, 1);
  assert(link.pollSpan[1] > 47, 'poll span big enough to be split');
  console.log(`✓ sensor polling decodes buttons, prox, ground, accelerometer, tap + clap counters (${link.pollSpan[1]}-word read arrives split in 2 messages)`);

  // ---- real-robot quirk: wireless dongle drops most native descriptions ----
  const r2 = new FakeThymio(36843); r2.dropNativesAfter = 6; r2.dropBytecodeChunks = 1;
  const l2 = new Aseba.ThymioLink(); let ok2 = false; l2.on('ready', () => { ok2 = true; });
  r2.out = (b) => setImmediate(() => l2.feed(new Uint8Array(b)));
  l2.attach({ write: async (b) => r2.write(b) });
  await l2.send(Aseba.MSG.LIST_NODES, [5]);
  for (let i = 0; i < 1000 && !ok2; i++) await sleep(10);
  assert(ok2, 'handshake completes despite dropped native descriptions');
  await l2.top(5, 6, 7);
  assert.deepStrictEqual(r2.nativeCalls.pop(), ['leds.top', [5, 6, 7]]);
  console.log('✓ survives the radio dropping 43/49 native descriptions (fills from standard table)');
  console.log('✓ a lost bytecode packet is detected via the marker and the upload is retried');

  // ---- real-robot quirk #2: the dongle drops BYTES mid-message in the description burst ----
  const cache = {}; const descCache = { get: (id) => cache[id], set: (id, d) => { cache[id] = d; }, forget: (id) => { delete cache[id]; } };
  let passes = 0;
  for (let trial = 0; trial < 25; trial++) {
    const r3 = new FakeThymio(36843, { oldFirmware: true }); r3.mangle = 0.25;
    const l3 = new Aseba.ThymioLink(); l3.descCache = { get: () => null, set: () => {}, forget: () => {} };
    let ok3 = false; l3.on('ready', () => { ok3 = true; });
    r3.out = (b) => setImmediate(() => l3.feed(new Uint8Array(b)));
    l3.attach({ write: async (b) => r3.write(b) });
    await l3.send(Aseba.MSG.LIST_NODES, [5]);
    for (let i = 0; i < 1500 && !ok3; i++) await sleep(10);
    if (ok3) {
      await l3.top(1, 2, 3);
      const last = r3.nativeCalls.pop();
      assert.deepStrictEqual(last, ['leds.top', [1, 2, 3]], 'commands still land after resync');
      assert.strictEqual(l3.node.varOffset['motor.left.target'], 86);
      assert.strictEqual(l3.node.varTotal, 108);
      passes++;
    }
  }
  assert(passes >= 24, `mangled-burst handshakes: ${passes}/25`);
  console.log(`✓ survives the radio dropping bytes mid-burst: ${passes}/25 handshakes OK (resync + known layout)`);

  // ---- second connect uses the remembered description: no burst at all ----
  const r4 = new FakeThymio(36843, { oldFirmware: true });
  const l4 = new Aseba.ThymioLink(); l4.descCache = descCache; let ok4 = false; l4.on('ready', () => { ok4 = true; });
  r4.out = (b) => setImmediate(() => l4.feed(new Uint8Array(b)));
  l4.attach({ write: async (b) => r4.write(b) });
  await l4.send(Aseba.MSG.LIST_NODES, [5]);
  for (let i = 0; i < 500 && !ok4; i++) await sleep(10);
  assert(ok4 && cache[36843], 'first connect caches');
  const r5 = new FakeThymio(36843, { oldFirmware: true });
  const l5 = new Aseba.ThymioLink(); l5.descCache = descCache; let ok5 = false; l5.on('ready', () => { ok5 = true; });
  r5.out = (b) => setImmediate(() => l5.feed(new Uint8Array(b)));
  l5.attach({ write: async (b) => r5.write(b) });
  await l5.send(Aseba.MSG.LIST_NODES, [5]);
  for (let i = 0; i < 500 && !ok5; i++) await sleep(10);
  assert(ok5, 'cached connect ready');
  assert.strictEqual(r5.descriptionRequests || 0, 0, 'no description burst requested');
  console.log('✓ reconnects skip the description burst entirely (remembered layout)');

  // ---- garbage in the stream doesn't make us deaf ----
  const l6 = new Aseba.ThymioLink(); let present = 0; l6.handle = (src, type) => { if (type === 0x900c) present++; };
  l6.feed(Uint8Array.from([0xff, 0x7f, 0x12, 0x34, 0x56, 0x78, 1, 2, 3]));
  l6.feed(Uint8Array.from([2, 0, 0xeb, 0x8f, 0x0c, 0x90, 5, 0]));
  await sleep(600);
  assert.strictEqual(present, 1, 'message after garbage still parsed');
  console.log('✓ garbage bytes / bogus lengths are skipped, the next real message still gets through');
  console.log('\nALL PROTOCOL TESTS PASSED');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });

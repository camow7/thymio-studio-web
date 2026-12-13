// Pretends to be navigator.serial with a Thymio wireless dongle plugged in.
(function () {
  const robot = new FakeThymio(51234);
  window.__fakeRobot = robot;
  let onData = null;
  robot.out = (b) => setTimeout(() => onData && onData(b), 5); // a little radio latency
  // simulate the robot's sensors + timer ticks
  setInterval(() => robot.localEvent('timer0'), 100);
  const port = {
    async open() {}, async setSignals() {}, async close() {},
    writable: { getWriter: () => ({ write: async (b) => robot.write(b), releaseLock() {} }) },
    readable: { getReader: () => {
      const q = []; let wake = null;
      onData = (b) => { q.push(b); if (wake) { wake(); wake = null; } };
      return { async read() { while (!q.length) await new Promise((r) => (wake = r)); return { value: q.shift(), done: false }; }, async cancel() {}, releaseLock() {} };
    } },
  };
  Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => port } });
})();

// Fake Thymio on stdin/stdout (bytes), for testing the Pi bridge through a pty.
const { FakeThymio } = require('./fake-thymio.js');
const r = new FakeThymio(4242);
r.out = (b) => process.stdout.write(Buffer.from(b));
process.stdin.on('data', (d) => r.write(new Uint8Array(d)));
setInterval(() => r.localEvent('timer0'), 100);
// report robot state to stderr for the test
setInterval(() => process.stderr.write(JSON.stringify({run: r.running, m: [r.mem[86], r.mem[87]], nat: r.nativeCalls.slice(-2)}) + '\n'), 500);

// Build: inline everything into ONE html file that works offline (double-click it).
const fs = require('fs'), path = require('path');
const R = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');
const safe = (js) => js.replace(/<\/script/gi, '<\\/script');
const libs = [R('node_modules/blockly/blockly_compressed.js'), R('node_modules/blockly/msg/en.js')];
const app = ['src/aseba.js', 'src/bots.js', 'src/blocks.js', 'src/app.js'].map(R);
function page(extra = []) {
  const html = R('src/index.html');
  const scripts = [...libs, ...extra, ...app].map((js) => '<script>' + safe(js) + '</script>').join('\n');
  return html.replace('<style>/*CSS*/</style>', () => '<style>' + R('src/style.css') + '</style>')
             .replace('<script>/*JS*/</script>', () => scripts);
}
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist/thymio-studio-web.html'), page());
// test build: a fake Thymio behind a fake navigator.serial, to exercise the real-robot path end to end
fs.writeFileSync(path.join(__dirname, 'dist/test-fake-robot.html'), page([R('test/fake-thymio.js'), R('test/mock-serial.js')]));
console.log('built', fs.statSync(path.join(__dirname, 'dist/thymio-studio-web.html')).size, 'bytes');

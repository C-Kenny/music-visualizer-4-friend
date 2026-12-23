// Run with node scripts/test/controller-motion.cjs. No network or sketch needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync(__dirname + "/../../web/remote/controller.html", "utf8");
const script = html.split("<script>")[1].split("</script>")[0];
new vm.Script(script);
const elements = {};
function element() {
  return {
    style: {},
    setAttribute(key, value) { this[key] = value; },
    addEventListener(key, fn) { this[key] = fn; },
    removeEventListener(key) { delete this[key]; },
    setPointerCapture() {},
    getBoundingClientRect() { return {left:0, top:0, width:100, height:100}; }
  };
}
const document = element();
document.getElementById = id => elements[id] ??= element();
const window = element();
const screen = {orientation:{angle:0}};
let tick, packet, now = 0;
vm.runInNewContext(script.slice(script.indexOf("// ---- Sticks"), script.indexOf("// ---- Buttons")), {
  document, window, screen, performance:{now:() => now}, SEND_HZ:60,
  setInterval(fn) { tick = fn; }, send(data) { packet = data; }
});

async function test() {
  const {tilt, gyro, center, padL} = elements;
  await tilt.onclick();
  assert.match(elements["motion-status"].textContent, /HTTPS/);
  window.isSecureContext = true;
  window.DeviceMotionEvent = {requestPermission:async () => "denied"};
  await gyro.onclick();
  assert.equal(window.devicemotion, undefined);
  window.DeviceMotionEvent.requestPermission = async () => "granted";
  await tilt.onclick();
  await gyro.onclick();
  function move(x, gamma) {
    window.devicemotion({accelerationIncludingGravity:{x, y:2}, rotationRate:{gamma, beta:0}});
    tick();
  }
  move(1, 0);
  assert.equal(packet, undefined);
  move(6, 240);
  assert.equal(packet.lx, 1);
  assert.equal(packet.rx, 1);
  padL.pointerdown({pointerId:1, clientX:0, clientY:50});
  move(6, 0);
  assert.equal(packet.lx, -1);
  padL.pointerup();
  tick();
  assert.equal(packet.lx, 1);
  center.onclick();
  move(6, 0);
  assert.equal(packet.lx, 0);
  screen.orientation.angle = 90;
  move(2, 120);
  assert.equal(packet.ly, 0);
  assert.equal(packet.ry, -1);
  now += 500;
  tick();
  assert.equal(packet.ry, 0);
  move(7, 120);
  document.hidden = true;
  document.visibilitychange();
  assert.equal(window.devicemotion, undefined);
  assert.equal(packet.ly, 0);
  assert.equal(packet.ry, 0);
}
test();

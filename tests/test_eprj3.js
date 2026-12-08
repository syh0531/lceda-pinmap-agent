/**
 * 测试案例 1：解析真实格式的 .eprj3 工程
 * 验证：行格式解析、ATTR 归并到器件、网络标签、导线/引脚、网络就近关联
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { parseLine, loadProject, attachNetNames } = require('../src/eprj3');

const FIXTURE = path.join(__dirname, 'fixtures', 'iot-node');

test('parseLine 能解析 {header}||{payload}| 与简写格式', () => {
  const r = parseLine('{"type":"COMPONENT","ticket":3,"id":"c1"}||{"x":100,"y":100}|');
  assert.equal(r.header.type, 'COMPONENT');
  assert.equal(r.header.id, 'c1');
  assert.equal(r.payload.x, 100);

  const r2 = parseLine('{"type":"CANVAS","ticket":2,"id":"CANVAS"}|');
  assert.equal(r2.header.type, 'CANVAS');
  assert.deepEqual(r2.payload, {});
  assert.equal(parseLine(''), null);
});

test('loadProject 从真实 .eprj3 工程提取器件与属性', () => {
  const p = loadProject(FIXTURE);
  assert.equal(p.projectName, 'iot-node');
  assert.equal(p.components.length, 5, '应解析出 5 个器件');
  assert.equal(p.pages.length, 1, '应解析出 1 个原理图页');

  const u1 = p.components.find(c => c.designator === 'U1');
  assert.ok(u1, '应存在 U1');
  assert.equal(u1.deviceName, 'ESP32-WROOM-32');
  assert.equal(u1.footprintName, 'WIFIMODULE');

  const u2 = p.components.find(c => c.designator === 'U2');
  assert.equal(u2.deviceName, 'SHT30');
});

test('loadProject 提取网络标签、导线与引脚', () => {
  const p = loadProject(FIXTURE);
  const netNames = p.nets.map(n => n.name);
  for (const n of ['SDA', 'SCL', 'VCC', 'GND', 'LED_CTRL']) {
    assert.ok(netNames.includes(n), `应含网络 ${n}`);
  }
  assert.equal(p.wires.length, 1);
  assert.equal(p.pins.length, 1);
});

test('attachNetNames 把网络按坐标就近关联到器件', () => {
  const p = loadProject(FIXTURE, { attachNets: false });
  attachNetNames(p, 100);
  const u2 = p.components.find(c => c.designator === 'U2');
  assert.ok(u2.netNames.includes('SDA'), 'U2 应关联 SDA');
  assert.ok(u2.netNames.includes('SCL'), 'U2 应关联 SCL');
  const j1 = p.components.find(c => c.designator === 'J1');
  assert.ok(j1.netNames.includes('VCC'), 'J1 应关联 VCC');
});

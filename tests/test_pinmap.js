/**
 * 测试案例 2：引脚映射表生成与外设推断
 * 验证：三种外设组合（I2C 传感器 / GPIO LED / 无源器件）、MCU 引脚不冲突、
 *       Markdown / CSV 导出、闭环校验通过
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadProject } = require('../src/eprj3');
const { buildPinMap, toMarkdown, toCSV } = require('../src/pinmap');
const { inferPeripheral } = require('../src/peripheral');
const { validate } = require('../src/validate');

const FIXTURE = path.join(__dirname, 'fixtures', 'iot-node');

test('inferPeripheral：网络名优先，命中 I2C / 电源 / ADC', () => {
  assert.equal(inferPeripheral({ designator: 'U9' }, ['SDA']).type, 'I2C');
  assert.equal(inferPeripheral({ designator: 'U9' }, ['SCL']).signal, 'SCL');
  assert.equal(inferPeripheral({ designator: 'U9' }, ['VCC']).type, 'POWER');
  assert.equal(inferPeripheral({ designator: 'U9' }, ['ADC1']).type, 'ADC');
  assert.equal(inferPeripheral({ designator: 'R1' }, []).type, 'PASSIVE');
  assert.equal(inferPeripheral({ deviceName: 'SHT30', designator: 'U2' }, []).type, 'I2C');
  assert.equal(inferPeripheral({ deviceName: 'LED-0805', designator: 'D1' }, []).type, 'GPIO');
});

test('buildPinMap 生成映射且外设推断正确', () => {
  const project = loadProject(FIXTURE, { netRadius: 100 });
  const pinmap = buildPinMap(project, 'esp32');

  assert.equal(pinmap.mcu, 'ESP32');
  assert.equal(pinmap.rows.length, 5);

  const byDes = Object.fromEntries(pinmap.rows.map(r => [r.designator, r]));
  assert.equal(byDes['U2'].peripheral, 'I2C', 'SHT30 应被识别为 I2C');
  assert.equal(byDes['D1'].peripheral, 'GPIO', 'LED 应被识别为 GPIO');
  assert.equal(byDes['R1'].peripheral, 'PASSIVE', '电阻无需 MCU 引脚');
  assert.equal(byDes['R1'].mcuPin, null);
  assert.equal(byDes['J1'].peripheral, 'POWER', 'Type-C 按供电处理');
});

test('buildPinMap 不重复占用 MCU 引脚', () => {
  const project = loadProject(FIXTURE, { netRadius: 100 });
  const pinmap = buildPinMap(project, 'esp32');
  const pins = pinmap.rows.map(r => r.mcuPin).filter(p => p != null);
  assert.equal(new Set(pins).size, pins.length, 'MCU 引脚不得重复');
});

test('toMarkdown / toCSV 导出可读结果', () => {
  const project = loadProject(FIXTURE, { netRadius: 100 });
  const pinmap = buildPinMap(project, 'esp32');
  const md = toMarkdown(pinmap);
  const csv = toCSV(pinmap);
  assert.ok(md.includes('| 位号 |'), 'Markdown 应含表头');
  assert.ok(md.includes('SHT30'), 'Markdown 应含器件名');
  assert.equal(csv.trim().split('\n').length, 6, 'CSV 应为表头 + 5 行');
});

test('validate 闭环校验通过（无重复引脚、位号均来自工程）', () => {
  const project = loadProject(FIXTURE, { netRadius: 100 });
  const pinmap = buildPinMap(project, 'esp32');
  const report = validate(pinmap, project);
  assert.equal(report.ok, true, JSON.stringify(report.issues));
  assert.equal(report.summary.totalComponents, 5);
});

/**
 * 测试案例 3：外设驱动代码生成 + 端到端 CLI + 多模型接口
 * 验证：ESP32/STM32 代码骨架、完整流程产物、离线可跑
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadProject } = require('../src/eprj3');
const { buildPinMap } = require('../src/pinmap');
const { generateDriverCode } = require('../src/generator');
const { crossValidate, availableProviders } = require('../src/agent');
const { parseNetNames } = require('../src/cli');
const { main } = require('../src/index');

const FIXTURE = path.join(__dirname, 'fixtures', 'iot-node');

function fixturePinmap(mcu = 'esp32') {
  return buildPinMap(loadProject(FIXTURE, { netRadius: 100 }), mcu);
}

test('generateDriverCode(ESP32) 生成 GPIO/I2C 初始化骨架', () => {
  const code = generateDriverCode(fixturePinmap('esp32'), 'esp32');
  assert.ok(code.includes('#include "driver/gpio.h"'));
  assert.ok(code.includes('gpio_reset_pin('));
  assert.ok(code.includes('void gpio_init_from_pinmap(void)'));
  assert.ok(code.includes('i2c_new_master_bus'), '检测到 SHT30 应生成 I2C 初始化');
  assert.ok(code.includes('sda_io_num = 21'));
});

test('generateDriverCode(STM32) 生成 HAL 风格骨架', () => {
  const code = generateDriverCode(fixturePinmap('stm32'), 'stm32');
  assert.ok(code.includes('GPIO_InitTypeDef'));
  assert.ok(code.includes('HAL_GPIO_Init'));
  assert.ok(code.includes('GPIO_MODE_OUTPUT_PP'));
});

test('未知 MCU 抛出明确错误', () => {
  assert.throws(() => fixturePinmap('avr'), /未知 MCU/);
});

test('crossValidate 离线可跑，返回确定性 baseline', () => {
  const project = loadProject(FIXTURE, { netRadius: 100 });
  const r = crossValidate(project.components);
  assert.equal(r.results.length, 5);
  assert.ok(r.note.includes('确定性'));
  assert.ok(Array.isArray(availableProviders()));
});

test('parseNetNames 从网表文本提取网络名', () => {
  const names = parseNetNames('NET: SDA\nNET: SCL\nNET: GND\n');
  assert.ok(names.includes('SDA'));
  assert.ok(names.includes('GND'));
});

test('端到端：main() 在临时目录生成 4 个产物文件', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pinmap-out-'));
  const orig = process.argv;
  process.argv = ['node', 'index.js', '--project', FIXTURE, '--mcu', 'esp32', '--out', out];
  let code;
  try { code = await main(); } finally { process.argv = orig; }
  assert.equal(code, 0, '校验应通过');
  for (const f of ['pinmap.md', 'pinmap.csv', 'peripherals.c', 'validation.json']) {
    assert.ok(fs.existsSync(path.join(out, f)), `应生成 ${f}`);
  }
  const validation = JSON.parse(fs.readFileSync(path.join(out, 'validation.json'), 'utf-8'));
  assert.equal(validation.report.ok, true);
  fs.rmSync(out, { recursive: true, force: true });
});

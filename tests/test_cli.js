/**
 * 测试案例 4：EDA CLI 网表接入与闭环校验
 * 使用嘉立创 EDA 4.1.126 真实导出的 Protel 网表做 fixture，
 * 验证网络名解析与「工程网络 vs EDA 网表」比对逻辑。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseNetNames, compareNetlists, resolveRunner } = require('../src/cli');

const FIXTURE = path.join(__dirname, 'fixtures', 'netlist', 'real_protel.net');
const realNetlist = fs.readFileSync(FIXTURE, 'utf-8');

test('parseNetNames 从真实 Protel 网表提取网络名', () => {
  const names = parseNetNames(realNetlist);
  assert.ok(names.includes('VCC'), '应包含 VCC');
  assert.ok(names.includes('GND'), '应包含 GND');
  assert.ok(names.includes('$1N10'), '应包含自动网络 $1N10');
  assert.ok(names.includes('$1N12'), '应包含自动网络 $1N12');
  assert.ok(!names.some(n => /\s/.test(n)), '网络名不应含空格');
});

test('parseNetNames 兼容 NET: 前缀格式与空输入', () => {
  assert.deepEqual(parseNetNames('NET: SDA\nNET: SCL\nNET: GND\n'), ['SDA', 'SCL', 'GND']);
  assert.deepEqual(parseNetNames(null), []);
  assert.deepEqual(parseNetNames(''), []);
});

test('compareNetlists 按网络名比对并给出差异', () => {
  const r = compareNetlists(
    ['VCC', 'GND', 'SDA', 'SCL'],
    ['VCC', 'GND', '$1N10'],
  );
  assert.equal(r.ok, true, '有交集即视为接入有效');
  assert.equal(r.matchedCount, 2);
  assert.ok(r.matched.includes('VCC') && r.matched.includes('GND'));
  assert.ok(r.onlyInProject.includes('SDA') && r.onlyInProject.includes('SCL'));
  assert.ok(r.onlyInEda.includes('$1N10'));
});

test('compareNetlists 两侧都为空时通过，单侧为空时不通过', () => {
  assert.equal(compareNetlists([], []).ok, true);
  assert.equal(compareNetlists(['VCC'], []).ok, false);
  assert.equal(compareNetlists([], ['VCC']).ok, false);
});

test('resolveRunner 优先使用已安装的 CLI Skill 封装', () => {
  const r = resolveRunner();
  assert.equal(typeof r.node, 'boolean');
  assert.ok(r.bin, '应解析出可执行的 runner 路径');
});

/**
 * 测试案例 5：真实模型接入（DeepSeek）
 * 用注入 fetch 的方式测试模型调用、一致率计算与降级路径，不依赖真实网络。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadProject } = require('../src/eprj3');
const {
  availableProviders,
  crossValidate,
  crossValidateWithModel,
  buildPrompt,
  parseModelJson,
} = require('../src/agent');

const FIXTURE = path.join(__dirname, 'fixtures', 'iot-node');
const components = () => loadProject(FIXTURE, { netRadius: 100 }).components;

/** 构造一个假的 fetch，返回指定模型内容 */
function fakeFetch(content, { ok = true, status = 200 } = {}) {
  return async () => ({
    ok,
    status,
    json: async () => ({ choices: [{ message: { content } }] }),
  });
}

test('buildPrompt 包含所有器件位号、器件名与网络，并限定 JSON 输出', () => {
  const prompt = buildPrompt(components());
  assert.ok(prompt.includes('U1'));
  assert.ok(prompt.includes('JSON'));
  assert.ok(prompt.includes('POWER'));
  assert.ok(prompt.includes('网络:'));
});

test('parseModelJson 解析纯 JSON 数组', () => {
  const r = parseModelJson('[{"designator":"U1","type":"i2c","reason":"SDA/SCL"}]');
  assert.equal(r.length, 1);
  assert.equal(r[0].type, 'I2C');
  assert.equal(r[0].designator, 'U1');
});

test('parseModelJson 兼容 ```json 代码块与前后文字', () => {
  const r = parseModelJson('结果如下：\n```json\n[{"designator":"R1","type":"PASSIVE"}]\n```\n谢谢');
  assert.equal(r.length, 1);
  assert.equal(r[0].type, 'PASSIVE');
});

test('parseModelJson 过滤非法类型与缺字段项', () => {
  const r = parseModelJson('[{"designator":"U1","type":"MAGIC"},{"designator":"U2","type":"GPIO"},{"type":"GPIO"}]');
  assert.equal(r.length, 1);
  assert.equal(r[0].designator, 'U2');
});

test('parseModelJson 对不可解析内容返回空数组', () => {
  assert.deepEqual(parseModelJson('not json at all'), []);
  assert.deepEqual(parseModelJson(null), []);
});

test('无 API Key 时降级为 baseline，不标记调用成功', async () => {
  const orig = process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  try {
    const r = await crossValidateWithModel(components(), { fetch: fakeFetch('[]') });
    assert.equal(r.modelCount, 0);
    assert.equal(r.degraded, 'no-api-key');
    assert.equal(r.results.length, 5);
    assert.equal(r.agreementRate, 1.0);
  } finally {
    if (orig !== undefined) process.env.DEEPSEEK_API_KEY = orig;
  }
});

test('有 Key + 模型返回一致结果：agreementRate = 1，providers = deepseek', async () => {
  const base = crossValidate(components());
  const content = JSON.stringify(base.results.map(r => ({
    designator: r.designator,
    type: r.type,
    reason: '模型复核一致',
  })));
  const r = await crossValidateWithModel(components(), {
    apiKey: 'test-key',
    fetch: fakeFetch(content),
  });
  assert.equal(r.degraded, undefined);
  assert.deepEqual(r.providers, ['deepseek']);
  assert.equal(r.modelCount, 1);
  assert.equal(r.agreementRate, 1.0);
  assert.ok(r.note.includes('DeepSeek'));
  assert.ok(r.results.every(x => x.agreement === 1));
});

test('模型返回部分不同结果：一致率按匹配器件计算', async () => {
  const base = crossValidate(components());
  const items = base.results.map((r, i) => ({
    designator: r.designator,
    type: i === 0 ? (r.type === 'GPIO' ? 'ADC' : 'GPIO') : r.type,
    reason: '测试分歧',
  }));
  const r = await crossValidateWithModel(components(), {
    apiKey: 'test-key',
    fetch: fakeFetch(JSON.stringify(items)),
  });
  assert.equal(r.degraded, undefined);
  assert.equal(r.agreementRate, 0.8);
  assert.equal(r.results.filter(x => x.agreement === 0).length, 1);
});

test('模型返回无法解析内容时降级 baseline，记录 api-error', async () => {
  const r = await crossValidateWithModel(components(), {
    apiKey: 'test-key',
    fetch: fakeFetch('模型今天不想说话'),
  });
  assert.equal(r.modelCount, 0);
  assert.ok(r.degraded.startsWith('api-error'));
  assert.equal(r.results.length, 5);
});

test('HTTP 失败时降级 baseline，不伪造结果', async () => {
  const r = await crossValidateWithModel(components(), {
    apiKey: 'test-key',
    fetch: fakeFetch('', { ok: false, status: 401 }),
  });
  assert.equal(r.modelCount, 0);
  assert.ok(r.degraded.includes('401'));
});

test('availableProviders 读取环境变量中的密钥', () => {
  const orig = process.env.DEEPSEEK_API_KEY;
  process.env.DEEPSEEK_API_KEY = 'x';
  try {
    assert.ok(availableProviders().includes('deepseek'));
  } finally {
    if (orig === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = orig;
  }
});

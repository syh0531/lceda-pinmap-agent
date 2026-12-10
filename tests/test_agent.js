/**
 * 测试案例 5：真实模型接入（DeepSeek）
 * 用注入 fetch 的方式测试模型调用、一致率计算与降级路径，不依赖真实网络。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadProject } = require('../src/eprj3');
const {
  PROVIDERS,
  availableProviders,
  crossValidate,
  crossValidateWithModel,
  crossValidateMulti,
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
  assert.ok(prompt.includes('不得遗漏'));
  assert.ok(prompt.includes('UNKNOWN'));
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

/** 根据 URL 路由到不同厂商的假 fetch */
function routingFetch(handlers) {
  return async (url, opts) => {
    if (url.includes('deepseek')) return handlers.deepseek(opts);
    if (url.includes('openai.com')) return handlers.openai(opts);
    if (url.includes('dashscope')) return handlers.qwen(opts);
    if (url.includes('anthropic')) return handlers.anthropic(opts);
    if (url.includes('bigmodel')) return handlers.zhipu(opts);
    if (url.includes('volces') || url.includes('volcengine')) return handlers.doubao(opts);
    throw new Error(`unexpected url ${url}`);
  };
}

function okResponse(content, model) {
  return {
    ok: true,
    json: async () => ({ model, choices: [{ message: { content } }], content: [{ text: content }] }),
  };
}

test('PROVIDERS 注册表包含 6 家厂商及各自的调用格式', () => {
  const ids = PROVIDERS.map(p => p.id);
  assert.deepEqual(ids, ['deepseek', 'openai', 'qwen', 'anthropic', 'zhipu', 'doubao']);
  assert.equal(PROVIDERS.find(p => p.id === 'anthropic').format, 'anthropic');
  assert.equal(PROVIDERS.find(p => p.id === 'zhipu').format, 'openai');
  assert.equal(PROVIDERS.find(p => p.id === 'doubao').format, 'openai');
  assert.ok(PROVIDERS.every(p => p.envKey && p.url && p.model));
});

test('crossValidateMulti 无 Key 时降级 baseline', async () => {
  const keys = {};
  for (const p of PROVIDERS) delete process.env[p.envKey];
  const r = await crossValidateMulti(components(), { keys, fetch: routingFetch({}) });
  assert.equal(r.degraded, 'no-api-key');
  assert.equal(r.modelCount, 0);
});

test('crossValidateMulti 单厂商与 baseline 一致：一致率 100%', async () => {
  const base = crossValidate(components());
  const content = JSON.stringify(base.results.map(r => ({ designator: r.designator, type: r.type })));
  const r = await crossValidateMulti(components(), {
    providers: ['deepseek'], keys: { deepseek: 'k' },
    fetch: routingFetch({ deepseek: () => okResponse(content, 'deepseek-flash') }),
  });
  assert.equal(r.degraded, undefined);
  assert.deepEqual(r.providers, ['deepseek']);
  assert.equal(r.modelCount, 1);
  assert.equal(r.agreementRate, 1.0);
  assert.ok(r.results.every(x => x.agreement === 1));
});

test('crossValidateMulti 多厂商分歧：多数投票取多数类型', async () => {
  const base = crossValidate(components());
  const make = (firstType) => JSON.stringify(base.results.map((r, i) => ({
    designator: r.designator, type: i === 0 ? firstType : r.type,
  })));
  const otherType = base.results[0].type === 'GPIO' ? 'ADC' : 'GPIO';
  const r = await crossValidateMulti(components(), {
    providers: ['deepseek', 'openai', 'qwen'],
    keys: { deepseek: 'k', openai: 'k', qwen: 'k' },
    fetch: routingFetch({
      deepseek: () => okResponse(make(otherType), 'ds'),
      openai: () => okResponse(make(otherType), 'gpt'),
      qwen: () => okResponse(make(base.results[0].type), 'qwen'),
    }),
  });
  assert.equal(r.modelCount, 3);
  assert.equal(r.results[0].votes.length, 3);
  assert.equal(r.results[0].finalType, otherType, '2:1 多数投票应取其他两家的类型');
  assert.ok(r.agreementRate < 1.0);
});

test('crossValidateMulti Anthropic 使用 x-api-key 与 content[0].text', async () => {
  const base = crossValidate(components());
  const content = JSON.stringify(base.results.map(r => ({ designator: r.designator, type: r.type })));
  let seenHeaders;
  const r = await crossValidateMulti(components(), {
    providers: ['anthropic'], keys: { anthropic: 'sk-ant-test' },
    fetch: routingFetch({
      anthropic: (opts) => {
        seenHeaders = opts.headers;
        return okResponse(content, 'claude-3-5-haiku-latest');
      },
    }),
  });
  assert.equal(seenHeaders['x-api-key'], 'sk-ant-test');
  assert.equal(seenHeaders['anthropic-version'], '2023-06-01');
  assert.equal(r.providers[0], 'anthropic');
  assert.equal(r.agreementRate, 1.0);
});

test('crossValidateMulti 智谱/豆包走 OpenAI 兼容格式并可参与投票', async () => {
  const base = crossValidate(components());
  const content = JSON.stringify(base.results.map(r => ({ designator: r.designator, type: r.type })));
  const seen = {};
  const r = await crossValidateMulti(components(), {
    providers: ['zhipu', 'doubao'],
    keys: { zhipu: 'zhipu-test', doubao: 'ark-test' },
    fetch: routingFetch({
      zhipu: (opts) => { seen.zhipu = { url: opts.url, headers: opts.headers }; return okResponse(content, 'glm-4-flash'); },
      doubao: (opts) => { seen.doubao = { url: opts.url, headers: opts.headers }; return okResponse(content, 'doubao-seed-2-1-pro-260915'); },
    }),
  });
  assert.deepEqual(r.providers, ['zhipu', 'doubao']);
  assert.equal(r.modelCount, 2);
  assert.equal(r.agreementRate, 1.0);
  assert.ok(PROVIDERS.find(p => p.id === 'zhipu').url.includes('bigmodel'));
  assert.ok(PROVIDERS.find(p => p.id === 'doubao').url.includes('volces'));
  assert.equal(seen.zhipu.headers.Authorization, 'Bearer zhipu-test');
  assert.equal(seen.doubao.headers.Authorization, 'Bearer ark-test');
});

test('crossValidateMulti 部分厂商失败：仍返回成功厂商并记录 failed', async () => {
  const base = crossValidate(components());
  const content = JSON.stringify(base.results.map(r => ({ designator: r.designator, type: r.type })));
  const r = await crossValidateMulti(components(), {
    providers: ['deepseek', 'openai'], keys: { deepseek: 'k', openai: 'k' },
    fetch: routingFetch({
      deepseek: () => okResponse(content, 'ds'),
      openai: () => ({ ok: false, status: 500, json: async () => ({}) }),
    }),
  });
  assert.deepEqual(r.providers, ['deepseek']);
  assert.equal(r.modelCount, 1);
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].id, 'openai');
  assert.ok(r.failed[0].error.includes('500'));
});

test('crossValidateMulti 全部厂商失败：降级 baseline 不伪造', async () => {
  const r = await crossValidateMulti(components(), {
    providers: ['deepseek', 'openai'], keys: { deepseek: 'k', openai: 'k' },
    fetch: routingFetch({
      deepseek: () => ({ ok: false, status: 401, json: async () => ({}) }),
      openai: () => ({ ok: false, status: 500, json: async () => ({}) }),
    }),
  });
  assert.equal(r.modelCount, 0);
  assert.ok(r.degraded.startsWith('all-apis-failed'));
  assert.ok(r.degraded.includes('deepseek'));
  assert.equal(r.results.length, 5);
});

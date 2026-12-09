/**
 * 多厂商模型交叉验证层
 *
 * 路径：
 *   1. 离线 baseline（默认）：确定性规则推断，零依赖、可复现、可测试；
 *   2. 单厂商复核 crossValidateWithModel：DeepSeek 复核（兼容原接口）；
 *   3. 多厂商交叉验证 crossValidateMulti：并发调用所有已配置 Key 的厂商，
 *      逐器件多数投票 + 与 baseline 一致率，用于兼容性加分。
 *
 * 支持 OpenAI Chat Completions 兼容格式（DeepSeek / OpenAI / 通义千问 /
 * 智谱 GLM / 豆包火山方舟）与 Anthropic Messages 格式。任何 API 异常都会
 * 跳过该厂商或整体降级，保证 CLI 永远可用，且不伪造模型调用结果。
 */
const { inferPeripheral } = require('./peripheral');

const DEEPSEEK_MODEL = 'deepseek-flash';
const VALID_TYPES = ['POWER', 'I2C', 'SPI', 'UART', 'ADC', 'GPIO', 'PASSIVE', 'UNKNOWN'];

/** 厂商注册表：envKey 有值即视为已配置 */
const PROVIDERS = [
  {
    id: 'deepseek', envKey: 'DEEPSEEK_API_KEY',
    url: 'https://api.deepseek.com/chat/completions', model: DEEPSEEK_MODEL, format: 'openai',
  },
  {
    id: 'openai', envKey: 'OPENAI_API_KEY',
    url: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini', format: 'openai',
  },
  {
    id: 'qwen', envKey: 'DASHSCOPE_API_KEY',
    // 百炼业务空间 Key（sk-ws-）需用专属域名；可用 DASHSCOPE_BASE_URL 覆盖
    url: process.env.DASHSCOPE_BASE_URL
      ? `${process.env.DASHSCOPE_BASE_URL.replace(/\/$/, '')}/chat/completions`
      : 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    model: process.env.DASHSCOPE_MODEL || 'qwen4-35b-a3b', format: 'openai',
  },
  {
    id: 'anthropic', envKey: 'ANTHROPIC_API_KEY',
    url: 'https://api.anthropic.com/v1/messages', model: 'claude-3-5-haiku-latest', format: 'anthropic',
  },
  {
    id: 'zhipu', envKey: 'ZHIPU_API_KEY',
    // 智谱 BigModel OpenAI 兼容端点；Flash 系列长期免费、国内直连、免绑卡
    url: process.env.ZHIPU_BASE_URL
      ? `${process.env.ZHIPU_BASE_URL.replace(/\/$/, '')}/chat/completions`
      : 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    model: process.env.ZHIPU_MODEL || 'glm-4-flash', format: 'openai',
  },
  {
    id: 'doubao', envKey: 'ARK_API_KEY',
    // 火山方舟 OpenAI 兼容端点；model 需在控制台开通后填具体模型 ID
    url: process.env.ARK_BASE_URL
      ? `${process.env.ARK_BASE_URL.replace(/\/$/, '')}/chat/completions`
      : 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    model: process.env.ARK_MODEL || 'doubao-seed-2-0-lite-260215', format: 'openai',
  },
];

/** 列出当前可用的模型供应商（依据环境变量） */
function availableProviders() {
  return PROVIDERS.filter(p => !!process.env[p.envKey]).map(p => p.id);
}

/** 离线确定性交叉验证：baseline 结果 + 一致率 1.0（同步，向后兼容） */
function crossValidate(components) {
  const results = components.map(c => ({
    designator: c.designator,
    ...inferPeripheral(c, c.netNames || []),
  }));
  return {
    providers: availableProviders(),
    modelCount: 0,
    model: null,
    results: results.map(b => ({ ...b, agreement: 1.0 })),
    agreementRate: 1.0,
    note: '未配置模型密钥，使用确定性 baseline；配置 DEEPSEEK_API_KEY 等后可做真实模型交叉验证',
  };
}

/** 构造给模型的 prompt：只输出 JSON，类型限定在 VALID_TYPES */
function buildPrompt(components) {
  const lines = components.map(c => {
    const nets = (c.netNames || []).join('/') || '-';
    const dev = [c.deviceName, c.device, c.symbolName].filter(Boolean).join(' ') || '-';
    return `- ${c.designator} | 器件: ${dev} | 网络: ${nets}`;
  });
  return [
    '你是嵌入式硬件助手。根据每个器件的位号、器件名和所连网络，判断其外设类型。',
    `类型必须是以下之一: ${VALID_TYPES.join(', ')}。`,
    '网络名中 VCC/GND/3V3 等为电源，SDA/SCL 为 I2C，MOSI/MISO/SCLK 为 SPI，TX/RX 为 UART，ADC/AIN 为模拟输入。',
    'R/C/L 开头的位号属于 PASSIVE。',
    '必须为输入的每一个器件都输出一条结果，不得遗漏；无法确定类型时填 UNKNOWN。',
    '仅输出 JSON 数组，不要任何解释文字，格式: [{"designator":"U1","type":"I2C","reason":"连接 SDA/SCL"}]',
    '',
    ...lines,
  ].join('\n');
}

/** 从模型回复中提取 JSON 数组（兼容 ```json 代码块与前后缀文字） */
function parseModelJson(text) {
  if (typeof text !== 'string') return [];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('[');
  const end = body.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  try {
    const parsed = JSON.parse(body.slice(start, end + 1));
    // 兼容顶层数组与 {"items":[...]} 两种包裹
    const arr = Array.isArray(parsed)
      ? parsed
      : (parsed && Array.isArray(parsed.items) ? parsed.items : []);
    if (!Array.isArray(arr) || arr.length === 0) return [];
    return arr.filter(x => x && typeof x.designator === 'string' && typeof x.type === 'string')
      .map(x => ({
        designator: x.designator,
        type: String(x.type).toUpperCase(),
        reason: typeof x.reason === 'string' ? x.reason : '',
      }))
      .filter(x => VALID_TYPES.includes(x.type));
  } catch {
    return [];
  }
}

/**
 * 调用单个厂商，返回 { model, items }。
 * 注入 fetchFn 便于测试；overrides 可指定 url/model。
 */
async function callProvider(provider, components, apiKey, fetchFn, overrides = {}) {
  const url = overrides.url || provider.url;
  const model = overrides.model || provider.model;
  const isAnthropic = provider.format === 'anthropic';
  const headers = isAnthropic
    ? { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
    : { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
  const body = isAnthropic
    ? { model, max_tokens: 1024, temperature: 0, messages: [{ role: 'user', content: buildPrompt(components) }] }
    : {
        model, temperature: 0, max_tokens: 1024,
        messages: [
          { role: 'system', content: '你只输出 JSON，不输出多余文字。' },
          { role: 'user', content: buildPrompt(components) },
        ],
      };

  const resp = await fetchFn(url, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = await resp.json();
  const content = isAnthropic
    ? (data.content?.[0]?.text || '')
    : (data.choices?.[0]?.message?.content || '');
  const items = parseModelJson(content);
  if (items.length === 0) throw new Error('模型未返回可解析的 JSON');
  return { model: data.model || model, items };
}

/**
 * 单厂商复核（DeepSeek，兼容原接口）。
 * @param {Array} components
 * @param {Object} [options] { apiKey, fetch, model, url }
 */
async function crossValidateWithModel(components, options = {}) {
  const apiKey = options.apiKey || process.env.DEEPSEEK_API_KEY;
  const baseline = crossValidate(components);
  if (!apiKey) return { ...baseline, degraded: 'no-api-key' };
  const fetchFn = options.fetch || globalThis.fetch;
  if (typeof fetchFn !== 'function') return { ...baseline, degraded: 'no-fetch' };

  try {
    const r = await callProvider(PROVIDERS[0], components, apiKey, fetchFn, options);
    const modelMap = new Map(r.items.map(m => [m.designator, m]));
    const results = baseline.results.map(b => {
      const m = modelMap.get(b.designator);
      if (!m) return { ...b, modelType: null, modelReason: '', agreement: null };
      const same = m.type === String(b.type).toUpperCase();
      return { ...b, modelType: m.type, modelReason: m.reason, agreement: same ? 1 : 0 };
    });
    const compared = results.filter(r => r.agreement !== null);
    const agreementRate = compared.length
      ? compared.reduce((s, r) => s + r.agreement, 0) / compared.length
      : 0;
    return {
      providers: ['deepseek'],
      modelCount: 1,
      model: r.model,
      requestedModel: options.model || DEEPSEEK_MODEL,
      results,
      agreementRate,
      note: `DeepSeek (${r.model}) 复核 ${compared.length} 个器件，与 baseline 一致率 ${(agreementRate * 100).toFixed(0)}%`,
    };
  } catch (err) {
    return { ...baseline, degraded: `api-error: ${err.message}` };
  }
}

/**
 * 多厂商交叉验证（异步）。遍历所有已配置 Key 的厂商，逐器件多数投票。
 * @param {Array} components
 * @param {Object} [options]
 *   { fetch, providers:['deepseek','openai',...], keys:{deepseek:'sk-...'}, url, model }
 * @returns {Promise<Object>} 验证结果；全部失败自动降级 baseline
 */
async function crossValidateMulti(components, options = {}) {
  const fetchFn = options.fetch || globalThis.fetch;
  const baseline = crossValidate(components);

  const keys = options.keys || {};
  let selected;
  if (Array.isArray(options.providers)) {
    selected = PROVIDERS.filter(p => options.providers.includes(p.id));
  } else if (options.apiKey) {
    selected = [PROVIDERS[0]]; // 兼容旧的单厂商注入
  } else {
    selected = PROVIDERS.filter(p => keys[p.id] || process.env[p.envKey]);
  }
  if (selected.length === 0) return { ...baseline, degraded: 'no-api-key' };
  if (typeof fetchFn !== 'function') return { ...baseline, degraded: 'no-fetch' };

  const succeeded = [];
  const failed = [];
  for (const p of selected) {
    const key = keys[p.id] || process.env[p.envKey] || (p.id === 'deepseek' ? options.apiKey : null);
    if (!key) continue;
    try {
      const r = await callProvider(p, components, key, fetchFn, options);
      succeeded.push({ id: p.id, model: r.model, items: r.items });
    } catch (err) {
      failed.push({ id: p.id, error: err.message });
    }
  }
  if (succeeded.length === 0) {
    return { ...baseline, degraded: `all-apis-failed: ${failed.map(f => `${f.id}: ${f.error}`).join('; ')}` };
  }

  const results = baseline.results.map(b => {
    const votes = [];
    for (const s of succeeded) {
      const m = s.items.find(x => x.designator === b.designator);
      if (!m) continue;
      votes.push({
        provider: s.id, type: m.type, reason: m.reason,
        agree: m.type === String(b.type).toUpperCase(),
      });
    }
    if (votes.length === 0) {
      return { ...b, votes: [], finalType: b.type, modelType: null, agreement: null };
    }
    // 多数投票：票数最高者；平票时以 baseline 裁决
    const tally = new Map();
    for (const v of votes) tally.set(v.type, (tally.get(v.type) || 0) + 1);
    let finalType = b.type;
    let best = -1;
    let tie = false;
    for (const [type, count] of tally) {
      if (count > best) { best = count; finalType = type; tie = false; }
      else if (count === best) tie = true;
    }
    if (tie) finalType = b.type;
    return {
      ...b,
      votes,
      finalType,
      modelType: votes.map(v => v.type).join('/'),
      modelReason: votes.map(v => `${v.provider}: ${v.reason}`).join(' | '),
      agreement: votes.every(v => v.agree) ? 1 : (votes.some(v => v.agree) ? 0.5 : 0),
    };
  });

  const allVotes = results.flatMap(r => r.votes);
  const agreementRate = allVotes.length
    ? allVotes.filter(v => v.agree).length / allVotes.length
    : 0;
  const models = succeeded.map(s => `${s.id}:${s.model}`).join(', ');
  return {
    providers: succeeded.map(s => s.id),
    modelCount: succeeded.length,
    model: succeeded.map(s => s.model).join(' / '),
    models: succeeded.map(s => ({ provider: s.id, model: s.model })),
    failed,
    results,
    agreementRate,
    note: `多模型交叉验证 (${models})：${allVotes.length} 次厂商判断，与 baseline 一致率 ${(agreementRate * 100).toFixed(0)}%`,
  };
}

module.exports = {
  PROVIDERS,
  availableProviders,
  crossValidate,
  crossValidateWithModel,
  crossValidateMulti,
  buildPrompt,
  parseModelJson,
};

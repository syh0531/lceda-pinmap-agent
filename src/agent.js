/**
 * AI 模型交叉验证层
 *
 * 两条路径：
 *   1. 离线 baseline（默认）：确定性规则推断，零依赖、可复现、可测试；
 *   2. 真实模型（配置 DEEPSEEK_API_KEY 后）：调用 DeepSeek 对每个器件复核外设类型，
 *      与 baseline 结果比对给出一致率，用于 AI Agent 赛道的多模型交叉验证。
 *
 * 任何 API 异常（无 Key / 网络失败 / 返回不可解析）都会自动降级回 baseline，
 * 保证 CLI 永远可用，且不伪造模型调用结果。
 */
const { inferPeripheral } = require('./peripheral');

const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_MODEL = 'deepseek-flash';
const VALID_TYPES = ['POWER', 'I2C', 'SPI', 'UART', 'ADC', 'GPIO', 'PASSIVE', 'UNKNOWN'];

/** 列出当前可用的模型供应商（依据环境变量） */
function availableProviders() {
  const map = {
    OPENAI_API_KEY: 'openai',
    DEEPSEEK_API_KEY: 'deepseek',
    ANTHROPIC_API_KEY: 'anthropic',
    DASHSCOPE_API_KEY: 'qwen',
  };
  return Object.entries(map).filter(([k]) => !!process.env[k]).map(([, v]) => v);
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
    note: '未配置模型密钥，使用确定性 baseline；配置 DEEPSEEK_API_KEY 后可做真实模型交叉验证',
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
 * 真实模型交叉验证（异步）。
 * @param {Array} components 器件列表
 * @param {Object} [options] { apiKey, fetch, model, url } —— 便于测试注入
 * @returns {Promise<Object>} 验证结果；任何失败自动降级 baseline
 */
async function crossValidateWithModel(components, options = {}) {
  const apiKey = options.apiKey || process.env.DEEPSEEK_API_KEY;
  const baseline = crossValidate(components);

  if (!apiKey) {
    return { ...baseline, degraded: 'no-api-key' };
  }

  const fetchFn = options.fetch || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ...baseline, degraded: 'no-fetch' };
  }

  try {
    const resp = await fetchFn(options.url || DEEPSEEK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: options.model || DEEPSEEK_MODEL,
        temperature: 0,
        max_tokens: 1024,
        messages: [
          { role: 'system', content: '你只输出 JSON，不输出多余文字。' },
          { role: 'user', content: buildPrompt(components) },
        ],
      }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

    const data = await resp.json();
    const content = data.choices?.[0]?.message?.content || '';
    const modelItems = parseModelJson(content);
    if (modelItems.length === 0) throw new Error('模型未返回可解析的 JSON');

    const modelMap = new Map(modelItems.map(m => [m.designator, m]));
    const results = baseline.results.map(b => {
      const m = modelMap.get(b.designator);
      if (!m) return { ...b, modelType: null, modelReason: '', agreement: null };
      const same = m.type === String(b.type).toUpperCase();
      return {
        ...b,
        modelType: m.type,
        modelReason: m.reason,
        agreement: same ? 1 : 0,
      };
    });
    const compared = results.filter(r => r.agreement !== null);
    const agreementRate = compared.length
      ? compared.reduce((s, r) => s + r.agreement, 0) / compared.length
      : 0;

    return {
      providers: ['deepseek'],
      modelCount: 1,
      model: data.model || options.model || DEEPSEEK_MODEL,
      requestedModel: options.model || DEEPSEEK_MODEL,
      results,
      agreementRate,
      note: `DeepSeek (${data.model || options.model || DEEPSEEK_MODEL}) 复核 ${compared.length} 个器件，与 baseline 一致率 ${(agreementRate * 100).toFixed(0)}%`,
    };
  } catch (err) {
    return { ...baseline, degraded: `api-error: ${err.message}` };
  }
}

module.exports = {
  availableProviders,
  crossValidate,
  crossValidateWithModel,
  buildPrompt,
  parseModelJson,
};

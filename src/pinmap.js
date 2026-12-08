/**
 * 引脚映射表生成
 *
 * 输入：loadProject() 得到的真实工程数据
 * 输出：结构化引脚映射（器件位号 / 器件名 / 网络 / 推断的外设类型 / 建议 MCU 引脚）
 *
 * 外设类型推断基于「网络名 + 器件关键字」的确定性规则，不依赖大模型，
 * 保证结果可复现、可测试。大模型交叉验证在 agent 层（见 src/agent.js）。
 */
const { inferPeripheral } = require('./peripheral');

/** MCU 可用引脚池（可在此扩展 STM32 等） */
const MCU_PROFILES = {
  esp32: {
    name: 'ESP32',
    gpio: [4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33],
    fixed: { I2C: { SDA: 21, SCL: 22 }, SPI: { MOSI: 23, MISO: 19, SCLK: 18 }, UART: { TX: 1, RX: 3 } },
  },
  stm32: {
    name: 'STM32F103',
    gpio: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    fixed: { I2C: { SDA: 7, SCL: 6 }, SPI: { MOSI: 5, MISO: 6, SCLK: 7 }, UART: { TX: 9, RX: 10 } },
  },
};

/**
 * 生成引脚映射。
 * 每条记录 = 一个「有网络归属的器件引脚」或「一个需分配的器件」。
 */
function buildPinMap(project, mcu = 'esp32') {
  const profile = MCU_PROFILES[mcu];
  if (!profile) throw new Error(`未知 MCU: ${mcu}，可选: ${Object.keys(MCU_PROFILES).join(', ')}`);

  const gpioPool = [...profile.gpio];
  const used = new Set();
  const rows = [];

  // 按位号排序，保证输出稳定
  const comps = [...project.components].sort((a, b) =>
    String(a.designator || '').localeCompare(String(b.designator || ''), undefined, { numeric: true })
  );

  for (const c of comps) {
    const p = inferPeripheral(c, c.netNames || []);
    let gpio = null;
    let note = '';

    if (p.type === 'POWER' || p.type === 'PASSIVE' || p.type === 'UNKNOWN') {
      note = p.type === 'POWER' ? '电源/地，无需 MCU 引脚'
           : p.type === 'PASSIVE' ? '无源器件/阻容，无需 MCU 引脚'
           : '未识别，需人工确认';
    } else if (p.type === 'I2C' || p.type === 'SPI' || p.type === 'UART') {
      // 总线类优先用 MCU 固定功能引脚
      const fixed = profile.fixed[p.type];
      const sig = p.signal && fixed[p.signal] != null ? fixed[p.signal] : null;
      if (sig != null) {
        gpio = sig;
        used.add(sig);
        note = `${p.type} 复用默认 ${p.signal || ''} 引脚`;
      }
    }

    if (gpio == null && (p.type === 'GPIO' || p.type === 'ADC' || (p.type !== 'POWER' && p.type !== 'PASSIVE' && p.type !== 'UNKNOWN'))) {
      const free = gpioPool.find(g => !used.has(g));
      if (free != null) { gpio = free; used.add(free); note = note || '自动分配空闲 GPIO'; }
      else note = 'MCU 引脚池已耗尽';
    }

    rows.push({
      designator: c.designator || '?',
      device: c.deviceName || c.device || c.symbolName || '',
      footprint: c.footprintName || '',
      peripheral: p.type,
      signal: p.signal || '',
      reason: p.reason || '',
      mcuPin: gpio,
      note,
    });
  }

  return { mcu: profile.name, rows, usedPins: [...used].sort((a, b) => a - b) };
}

/** 导出为 Markdown 表格 */
function toMarkdown(pinmap) {
  const lines = [
    `# 引脚映射表（${pinmap.mcu}）`,
    '',
    '| 位号 | 器件 | 封装 | 外设 | 信号 | 推断依据 | MCU 引脚 | 备注 |',
    '|------|------|------|------|------|----------|----------|------|',
  ];
  for (const r of pinmap.rows) {
    lines.push(`| ${r.designator} | ${r.device} | ${r.footprint} | ${r.peripheral} | ${r.signal} | ${r.reason} | ${r.mcuPin == null ? '—' : r.mcuPin} | ${r.note} |`);
  }
  lines.push('', `已用引脚：${pinmap.usedPins.join(', ') || '（无）'}`, '');
  return lines.join('\n');
}

/** 导出为 CSV */
function toCSV(pinmap) {
  const head = ['designator', 'device', 'footprint', 'peripheral', 'signal', 'reason', 'mcuPin', 'note'];
  const esc = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  return [head.join(','), ...pinmap.rows.map(r => head.map(h => esc(r[h])).join(','))].join('\n') + '\n';
}

module.exports = { MCU_PROFILES, buildPinMap, toMarkdown, toCSV };

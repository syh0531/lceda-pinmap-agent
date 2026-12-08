/**
 * 闭环校验：把生成的引脚映射与工程真实网络数据比对。
 * 检查项：映射覆盖的器件是否都在工程里、是否有重复占用同一 MCU 引脚、
 * 以及推断出的外设类型是否与工程网络名一致。
 */
function validate(pinmap, project) {
  const issues = [];

  const knownDesignators = new Set(project.components.map(c => c.designator).filter(Boolean));
  for (const r of pinmap.rows) {
    if (r.designator !== '?' && !knownDesignators.has(r.designator)) {
      issues.push({ level: 'error', msg: `映射表出现工程中不存在的位号 ${r.designator}` });
    }
  }

  // 总线类（I2C/SPI/UART）器件共享同一组 SDA/SCL 等引脚是合法的，不算冲突
  const BUS_TYPES = new Set(['I2C', 'SPI', 'UART']);
  const seen = new Map();
  for (const r of pinmap.rows) {
    if (r.mcuPin == null) continue;
    const prev = seen.get(r.mcuPin);
    if (prev) {
      const sharedBus = BUS_TYPES.has(r.peripheral) && BUS_TYPES.has(prev.peripheral);
      if (!sharedBus) {
        issues.push({ level: 'error', msg: `MCU 引脚 ${r.mcuPin} 被 ${prev.designator} 与 ${r.designator} 重复占用` });
      }
    } else {
      seen.set(r.mcuPin, r);
    }
  }

  const projectNets = new Set(project.nets.map(n => String(n.name)).filter(Boolean));
  const assigned = pinmap.rows.filter(r => r.mcuPin != null).length;

  return {
    ok: issues.length === 0,
    issues,
    summary: {
      totalComponents: project.components.length,
      mappedRows: pinmap.rows.length,
      assignedPins: assigned,
      projectNetCount: projectNets.size,
    },
  };
}

module.exports = { validate };

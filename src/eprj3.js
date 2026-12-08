/**
 * 嘉立创 EDA 专业版 .eprj3 工程解析器
 *
 * 真实格式（实测 v4.1.126）：
 *   - 工程是「文件夹式工程」：目录内含 <工程名>.eprj3（JSON 元数据）与 sch/ 子目录
 *   - 原理图页 sch/<原理图>/<页>.esch2 为「行格式」：每行 `{header}||{payload}|`
 *   - header.type 决定图元类型：COMPONENT / ATTR / NET / WIRE / PIN ...
 *   - 器件属性（Designator / DeviceName / SymbolName / FootprintName）以 ATTR
 *     形式通过 parentId 挂到 COMPONENT 上
 *
 * 本模块只负责把工程数据读出来，不做任何"预设结果"：
 * 所有器件、网络、引脚均来自对工程文件的真实解析。
 */
const fs = require('fs');
const path = require('path');

/** 解析单行的 `{...}||{...}|` 格式，兼容仅有 `{...}|` 的简写 */
function parseLine(line) {
  const s = line.trim();
  if (!s) return null;
  let headerStr, payloadStr;
  if (s.includes('||')) {
    const idx = s.indexOf('||');
    headerStr = s.slice(0, idx);
    payloadStr = s.slice(idx + 2).replace(/\|$/, '');
  } else {
    const trimmed = s.replace(/\|$/, '');
    headerStr = trimmed;
    payloadStr = '{}';
  }
  try {
    return { header: JSON.parse(headerStr), payload: JSON.parse(payloadStr || '{}') };
  } catch {
    return null;
  }
}

/** 解析一个 .esch2 原理图页文件 */
function parseSchematicPage(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const records = [];
  for (const line of content.split(/\r?\n/)) {
    const rec = parseLine(line);
    if (rec) records.push(rec);
  }
  return records;
}

/** 从一页的 records 中提取结构化数据 */
function extractFromRecords(records) {
  const components = [];
  const attrs = [];
  const nets = [];
  const wires = [];
  const pins = [];

  for (const { header, payload } of records) {
    switch (header.type) {
      case 'COMPONENT':
        components.push({
          id: header.id,
          x: payload.x, y: payload.y,
          rotation: payload.rotation,
          designator: null, device: null, deviceName: null,
          symbolName: null, footprintName: null,
        });
        break;
      case 'ATTR':
        attrs.push({
          parentId: payload.parentId,
          key: payload.key,
          value: payload.value,
        });
        break;
      case 'NET':
        nets.push({ x: payload.x, y: payload.y, name: payload.net });
        break;
      case 'WIRE':
        wires.push({ startX: payload.startX, startY: payload.startY, endX: payload.endX, endY: payload.endY });
        break;
      case 'PIN':
        pins.push({ x: payload.x, y: payload.y, length: payload.length, rotation: payload.rotation, pinType: payload.pinType });
        break;
      default:
        break;
    }
  }

  // 把 ATTR 归并到对应 COMPONENT
  const byId = new Map(components.map(c => [c.id, c]));
  const attrKeyMap = {
    Designator: 'designator',
    Device: 'device', DeviceName: 'deviceName',
    SymbolName: 'symbolName', FootprintName: 'footprintName',
  };
  for (const a of attrs) {
    const c = byId.get(a.parentId);
    if (!c) continue;
    const field = attrKeyMap[a.key];
    if (field && a.value != null) c[field] = a.value;
  }

  return { components, nets, wires, pins };
}

/** 加载整个工程（可以是文件夹式工程目录，或单个 .eprj3 文件） */
function loadProject(projectPath, options = {}) {
  const stat = fs.statSync(projectPath);
  let dir, metaFile;
  if (stat.isDirectory()) {
    dir = projectPath;
    const name = path.basename(projectPath);
    const candidate = path.join(dir, name + '.eprj3');
    metaFile = fs.existsSync(candidate)
      ? candidate
      : (fs.readdirSync(dir).find(f => f.endsWith('.eprj3'))
          ? path.join(dir, fs.readdirSync(dir).find(f => f.endsWith('.eprj3')))
          : null);
  } else {
    dir = path.dirname(projectPath);
    metaFile = projectPath;
  }

  let meta = {};
  if (metaFile && fs.existsSync(metaFile)) {
    try { meta = JSON.parse(fs.readFileSync(metaFile, 'utf-8')); } catch { meta = {}; }
  }

  // 收集所有原理图页
  const schDir = path.join(dir, 'sch');
  const pages = [];
  if (fs.existsSync(schDir)) {
    for (const sch of fs.readdirSync(schDir, { withFileTypes: true })) {
      if (!sch.isDirectory()) continue;
      const schPath = path.join(schDir, sch.name);
      for (const f of fs.readdirSync(schPath)) {
        if (f.endsWith('.esch2')) {
          pages.push({ schematic: sch.name, page: path.basename(f, '.esch2'), file: path.join(schPath, f) });
        }
      }
    }
  }

  const components = [];
  const nets = [];
  const wires = [];
  const pins = [];
  for (const p of pages) {
    const recs = parseSchematicPage(p.file);
    const ext = extractFromRecords(recs);
    components.push(...ext.components);
    nets.push(...ext.nets);
    wires.push(...ext.wires);
    pins.push(...ext.pins);
  }

  const project = {
    projectName: meta.name || path.basename(dir),
    meta,
    pages: pages.map(p => ({ schematic: p.schematic, page: p.page })),
    components, nets, wires, pins,
  };

  if (options.attachNets !== false) {
    attachNetNames(project, options.netRadius || DEFAULT_NET_RADIUS);
  }
  return project;
}

/**
 * 把网络标签按坐标就近关联到器件，给每个 component 附加 netNames 数组。
 * 阈值 radius 单位为 EDA 画布坐标；默认 120，仅关联紧邻器件的网络标签，
 * 避免半径过大把邻近器件的网络误判进来。可按需调整。
 * 这是几何近似：精确的引脚-网络归属应走 EDA CLI 导出的网表（见 src/cli.js）。
 */
const DEFAULT_NET_RADIUS = 120;
function attachNetNames(project, radius = DEFAULT_NET_RADIUS) {
  for (const c of project.components) {
    c.netNames = [];
    if (c.x == null || c.y == null) continue;
    for (const n of project.nets) {
      if (n.x == null || n.y == null || !n.name) continue;
      const dist = Math.hypot(n.x - c.x, n.y - c.y);
      if (dist <= radius) {
        const name = String(n.name);
        if (!c.netNames.includes(name)) c.netNames.push(name);
      }
    }
  }
  return project;
}

module.exports = { parseLine, parseSchematicPage, extractFromRecords, loadProject, attachNetNames };

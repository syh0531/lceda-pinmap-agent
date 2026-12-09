/**
 * 嘉立创 EDA CLI 接入层（真实调用，非预设结果）
 *
 * 通过官方 lceda-pro CLI 在已打开的工程会话中执行扩展 API，导出真实网表，
 * 用于闭环校验：把 .eprj3 解析出的网络与 EDA 导出的网表比对。
 *
 * 实测要点（2026-12，EDA 4.1.126）：
 *  - 必须先 dmt_EditorControl.openDocument(原理图页 uuid) 激活 sch_* API
 *  - 网表用 sch_ManufactureData.getNetlistFile(name, 'Protel2')，返回 Blob，await .text()
 *  - MCP 扩展上下文里没有 require/fs，网表文本必须通过 return 由 CLI 的 --out 捕获
 *
 * 依赖：已安装嘉立创 EDA 专业版（>=4.1.70）、已 open 工程建立会话、已装 CLI Skill。
 * 离线时可用 --no-cli 跳过，解析/映射/测试仍可复现。
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const SKILL_SCRIPT = 'scripts/lceda.mjs';
const NETLIST_BLOCK_RE = /^\(\s*([^\s(][^\r\n]*?)\s*$/gm;

function resolveRunner() {
  const skillRoot = process.env.LCEDA_SKILL_ROOT
    || path.join(os.homedir(), '.workbuddy', 'skills', 'jlceda-eda');
  const script = path.join(skillRoot, SKILL_SCRIPT);
  if (fs.existsSync(script)) return { node: true, bin: script };
  return { node: false, bin: process.env.LCEDA_BIN || 'lceda-pro.exe' };
}

/**
 * 解析 Protel 网表文本里的网络名。
 * Protel 2.0 网络块形如：
 *   (
 *   VCC
 *   U1-8 NE555DR-VCC Input
 *   )
 * 元件段落用 [ ] 包裹，网络段落用 ( ) 包裹，因此只取 ( 后第一行。
 * 同时兼容 "NET: xxx" 前缀格式。
 */
function parseNetNames(netlistText) {
  if (!netlistText) return [];
  const names = new Set();
  NETLIST_BLOCK_RE.lastIndex = 0;
  let m;
  while ((m = NETLIST_BLOCK_RE.exec(netlistText))) {
    const name = m[1].trim();
    if (name && !name.startsWith('*') && !/[ \t]/.test(name)) names.add(name);
  }
  for (const line of netlistText.split(/\r?\n/)) {
    const n = line.match(/^\s*(?:NET|Net)\s*[:\s]+\s*([^\s,;]+)/);
    if (n) names.add(n[1]);
  }
  return [...names];
}

/**
 * 在 EDA 会话里导出真实网表。
 * @param {object} options
 *   - pageUuid: 原理图页 uuid（必填，用于激活 sch_* API）
 *   - netlistName: 导出文件名（默认 'NETLIST'）
 *   - out: 原始返回写入路径（调试用）
 * @returns {{ netlistText: string|null, networkNames: string[], stdout: string, error?: string }}
 */
function exportNetlist(options = {}) {
  const runner = resolveRunner();
  const outFile = options.out || path.join(os.tmpdir(), `lceda-netlist-${Date.now()}.json`);

  // 扩展代码：全部通过 return 传回，不依赖 require/fs。
  // pageUuid 未指定时，自动从当前工程元数据里取第一个原理图页。
  const pageExpr = options.pageUuid
    ? JSON.stringify(options.pageUuid)
    : `null`;
  const code = `
    let pageUuid = ${pageExpr};
    if (!pageUuid) {
      const info = await eda.dmt_Project.getCurrentProjectInfo();
      const board = info?.data?.find(b => b.schematic);
      pageUuid = board?.schematic?.page?.[0]?.uuid;
      if (!pageUuid) return { error: '未找到原理图页 uuid（工程是否为空？）' };
    }
    await eda.dmt_EditorControl.openDocument(pageUuid);
    const net = await eda.sch_ManufactureData.getNetlistFile(${JSON.stringify(options.netlistName || 'NETLIST')}, 'Protel2');
    const text = await net.text();
    return { name: net.name, size: net.size, pageUuid, text: String(text) };
  `;

  const codeFile = path.join(os.tmpdir(), `lceda-api-${Date.now()}.js`);
  fs.writeFileSync(codeFile, code, 'utf-8');

  let stdout;
  try {
    const args = runner.node
      ? [runner.bin, 'run', '--file', codeFile, '--timeout', '60000', '--out', outFile]
      : [runner.bin, 'invoke', '--code-file', codeFile, '--timeout', '60000'];
    stdout = execFileSync(runner.node ? 'node' : runner.bin,
      runner.node ? args : args.slice(1),
      { encoding: 'utf-8', env: { ...process.env }, timeout: 90000 });
  } catch (e) {
    return { netlistText: null, networkNames: [], stdout: String(e.stdout || ''), error: String(e.message || e) };
  } finally {
    try { fs.unlinkSync(codeFile); } catch { /* ignore */ }
  }

  let netlistText = null;
  try {
    const envelope = JSON.parse(fs.readFileSync(outFile, 'utf-8'));
    if (envelope.ok && envelope.value && envelope.value.text) netlistText = envelope.value.text;
  } catch { /* ignore */ }
  try { fs.unlinkSync(outFile); } catch { /* ignore */ }

  return {
    netlistText,
    networkNames: parseNetNames(netlistText),
    stdout: String(stdout || ''),
    error: netlistText ? undefined : '未能从 EDA 导出网表（检查会话/原理图页 uuid/是否安装 CLI Skill）',
  };
}

/** 闭环校验：工程解析网络 vs EDA 导出网表网络 */
function compareNetlists(projectNetNames, exportedNetNames) {
  const a = new Set((projectNetNames || []).map(String).filter(Boolean));
  const b = new Set((exportedNetNames || []).map(String).filter(Boolean));
  const matched = [...a].filter(n => b.has(n));
  const onlyInProject = [...a].filter(n => !b.has(n));
  const onlyInEda = [...b].filter(n => !a.has(n));
  return {
    ok: matched.length > 0 || (a.size === 0 && b.size === 0),
    projectCount: a.size,
    edaCount: b.size,
    matchedCount: matched.length,
    matched,
    onlyInProject,
    onlyInEda,
  };
}

module.exports = {
  resolveRunner,
  parseNetNames,
  exportNetlist,
  compareNetlists,
};

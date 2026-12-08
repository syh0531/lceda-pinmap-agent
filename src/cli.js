/**
 * 嘉立创 EDA CLI 接入层（真实调用，非预设结果）
 *
 * 通过官方 lceda-pro CLI 的 `run` 执行扩展 API，导出当前工程的网表，
 * 用于闭环校验：把 AI 生成的引脚映射 / 代码与工程真实连接关系比对。
 *
 * 用法依赖：
 *   - 已安装嘉立创 EDA 专业版（>=4.1.70），并设置 LCEDA_BIN 环境变量
 *     （或已把 lceda-pro.exe 加入 PATH）
 *   - 已在编辑器中打开工程（`lceda-pro open` 建立 GUI 会话）
 *   - 已安装官方 CLI Skill（jlceda-eda）
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const SKILL_SCRIPT = 'scripts/lceda.mjs';

function resolveRunner() {
  // 优先用官方 CLI Skill 的封装脚本
  const skillRoot = process.env.LCEDA_SKILL_ROOT
    || path.join(os.homedir(), '.workbuddy', 'skills', 'jlceda-eda');
  const script = path.join(skillRoot, SKILL_SCRIPT);
  if (fs.existsSync(script)) return { node: true, bin: script };
  const bin = process.env.LCEDA_BIN || 'lceda-pro.exe';
  return { node: false, bin };
}

/**
 * 调用 EDA 扩展 API 导出原理图网表，返回网表文本。
 * 返回的网表来自编辑器中的真实工程，可据此校验引脚归属。
 */
function exportNetlist(options = {}) {
  const runner = resolveRunner();
  const exportPath = options.out
    || path.join(os.tmpdir(), `lceda-netlist-${Date.now()}.txt`);

  // 在编辑器上下文执行的脚本：调用 sys_Document 导出网表
  const apiCode = `
    const fs = require('fs');
    const doc = await eda.sys_Document.getCurrentDocument();
    const netlist = await eda.sys_Document.exportNetlist?.()
      ?? await eda.sch_Document?.exportNetlist?.();
    if (!netlist) { return { ok: false, error: 'exportNetlist API 不可用' }; }
    fs.writeFileSync(${JSON.stringify(exportPath)}, String(netlist), 'utf-8');
    return { ok: true, length: String(netlist).length, path: ${JSON.stringify(exportPath)} };
  `;

  const codeFile = path.join(os.tmpdir(), `lceda-api-${Date.now()}.js`);
  fs.writeFileSync(codeFile, `(async () => { ${apiCode} })()`, 'utf-8');

  let stdout;
  if (runner.node) {
    stdout = execFileSync('node', [runner.bin, 'run', '--file', codeFile, '--timeout', '60000'], {
      encoding: 'utf-8', env: { ...process.env }, timeout: 90000,
    });
  } else {
    // 直接用 CLI：invoke 需要会话 id，这里退回 run 子命令
    stdout = execFileSync(runner.bin, ['run', '--file', codeFile, '--timeout', '60000'], {
      encoding: 'utf-8', timeout: 90000,
    });
  }

  try { fs.unlinkSync(codeFile); } catch { /* ignore */ }
  const netlistText = fs.existsSync(exportPath) ? fs.readFileSync(exportPath, 'utf-8') : null;
  return { stdout, netlistText, exportPath };
}

/** 解析网表文本中出现的网络名（宽松解析，适配常见导出格式） */
function parseNetNames(netlistText) {
  if (!netlistText) return [];
  const names = new Set();
  for (const line of netlistText.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:NET|Net)\s*[:\s]+\s*([^\s,;]+)/);
    if (m) names.add(m[1]);
  }
  return [...names];
}

module.exports = { resolveRunner, exportNetlist, parseNetNames };

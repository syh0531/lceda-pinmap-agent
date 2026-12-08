#!/usr/bin/env node
/**
 * CLI 入口：.eprj3 工程 → 引脚映射表 + 外设驱动代码 + 校验报告
 *
 * 用法：
 *   node src/index.js --project <eprj3目录或文件> --mcu esp32 --out ./out
 */
const fs = require('fs');
const path = require('path');
const { loadProject } = require('./eprj3');
const { buildPinMap, toMarkdown, toCSV } = require('./pinmap');
const { generateDriverCode } = require('./generator');
const { validate } = require('./validate');
const { crossValidate } = require('./agent');

function parseArgs(argv) {
  const a = { project: null, mcu: 'esp32', out: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--project') a.project = argv[++i];
    else if (argv[i] === '--mcu') a.mcu = argv[++i];
    else if (argv[i] === '--out') a.out = argv[++i];
  }
  return a;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.project) {
    console.log('用法: node src/index.js --project <eprj3工程> [--mcu esp32|stm32] [--out 目录]');
    process.exit(1);
  }
  if (!fs.existsSync(args.project)) {
    console.error(`工程不存在: ${args.project}`);
    process.exit(2);
  }

  const project = loadProject(args.project);
  const pinmap = buildPinMap(project, args.mcu);
  const code = generateDriverCode(pinmap, args.mcu);
  const report = validate(pinmap, project);
  const ai = crossValidate(project.components);

  const outDir = args.out || path.join(process.cwd(), 'out');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'pinmap.md'), toMarkdown(pinmap), 'utf-8');
  fs.writeFileSync(path.join(outDir, 'pinmap.csv'), toCSV(pinmap), 'utf-8');
  fs.writeFileSync(path.join(outDir, 'peripherals.c'), code, 'utf-8');
  fs.writeFileSync(path.join(outDir, 'validation.json'), JSON.stringify({ report, ai }, null, 2), 'utf-8');

  console.log(`工程: ${project.projectName}`);
  console.log(`器件 ${project.components.length} 个，网络标签 ${project.nets.length} 个，原理图页 ${project.pages.length} 个`);
  console.log(`引脚映射 ${pinmap.rows.length} 行，分配 MCU 引脚 ${report.summary.assignedPins} 个`);
  console.log(`校验: ${report.ok ? '通过' : `发现 ${report.issues.length} 个问题`}；模型供应商 ${ai.modelCount} 个`);
  console.log(`产物目录: ${outDir}`);
  for (const issue of report.issues) console.log(`  [${issue.level}] ${issue.msg}`);
  return report.ok ? 0 : 3;
}

if (require.main === module) process.exit(main());
module.exports = { main, parseArgs };

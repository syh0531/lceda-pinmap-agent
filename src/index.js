#!/usr/bin/env node
/**
 * CLI 入口：.eprj3 工程 → 引脚映射表 + 外设驱动代码 + 校验报告
 *
 * 用法：
 *   node src/index.js --project <eprj3目录或文件> --mcu esp32 --out ./out
 *   node src/index.js --project <...> --no-cli     # 离线跳过 EDA 网表导出
 */
const fs = require('fs');
const path = require('path');
const { loadProject } = require('./eprj3');
const { buildPinMap, toMarkdown, toCSV } = require('./pinmap');
const { generateDriverCode } = require('./generator');
const { validate } = require('./validate');
const { crossValidateWithModel } = require('./agent');
const { exportNetlist, compareNetlists } = require('./cli');

function parseArgs(argv) {
  const a = { project: null, mcu: 'esp32', out: null, noCli: false, pageUuid: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--project') a.project = argv[++i];
    else if (argv[i] === '--mcu') a.mcu = argv[++i];
    else if (argv[i] === '--out') a.out = argv[++i];
    else if (argv[i] === '--page-uuid') a.pageUuid = argv[++i];
    else if (argv[i] === '--no-cli') a.noCli = true;
  }
  return a;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.project) {
    console.log('用法: node src/index.js --project <eprj3工程> [--mcu esp32|stm32] [--out 目录] [--page-uuid 页uuid] [--no-cli]');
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
  const ai = await crossValidateWithModel(project.components);

  // EDA CLI 网表导出 + 闭环比对（真实接入；--no-cli 可跳过）
  const cli = {
    enabled: !args.noCli,
    attempted: !args.noCli,
    ok: false,
    error: null,
    networkNames: [],
    comparison: null,
  };
  if (!args.noCli) {
    const exported = exportNetlist({ pageUuid: args.pageUuid || undefined });
    if (exported.error) {
      cli.error = exported.error;
    } else {
      cli.ok = true;
      cli.networkNames = exported.networkNames;
      const projectNets = project.nets
        .map(n => n && n.name)
        .filter(n => typeof n === 'string' && n.trim() && n !== 'undefined');
      cli.comparison = compareNetlists(projectNets, exported.networkNames);
    }
  }

  const outDir = args.out || path.join(process.cwd(), 'out');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'pinmap.md'), toMarkdown(pinmap), 'utf-8');
  fs.writeFileSync(path.join(outDir, 'pinmap.csv'), toCSV(pinmap), 'utf-8');
  fs.writeFileSync(path.join(outDir, 'peripherals.c'), code, 'utf-8');
  fs.writeFileSync(path.join(outDir, 'validation.json'),
    JSON.stringify({ report, ai, cli }, null, 2), 'utf-8');

  console.log(`工程: ${project.projectName}`);
  console.log(`器件 ${project.components.length} 个，网络标签 ${project.nets.length} 个，原理图页 ${project.pages.length} 个`);
  console.log(`引脚映射 ${pinmap.rows.length} 行，分配 MCU 引脚 ${report.summary.assignedPins} 个`);
  console.log(`校验: ${report.ok ? '通过' : `发现 ${report.issues.length} 个问题`}；模型供应商 ${ai.modelCount} 个`);
  if (ai.degraded) console.log(`模型复核: 降级为 baseline（${ai.degraded}）`);
  else console.log(`模型复核: ${ai.note}`);
  if (cli.attempted) {
    if (cli.ok) {
      console.log(`EDA CLI 网表: 导出成功，网络 ${cli.networkNames.length} 个；与工程匹配 ${cli.comparison.matchedCount} 个`);
    } else {
      console.log(`EDA CLI 网表: 跳过（${cli.error}）`);
    }
  } else {
    console.log('EDA CLI 网表: 已由 --no-cli 关闭');
  }
  console.log(`产物目录: ${outDir}`);
  for (const issue of report.issues) console.log(`  [${issue.level}] ${issue.msg}`);
  return report.ok ? 0 : 3;
}

if (require.main === module) {
  main().then(code => process.exit(code)).catch(err => {
    console.error(err);
    process.exit(1);
  });
}
module.exports = { main, parseArgs };

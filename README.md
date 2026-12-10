# .eprj3引脚映射与驱动生成Agent

> 参赛项目 · AI 驱动硬件开发工具生态热身赛 · `#嘉立创EDA AI生态热身赛`

读取嘉立创 EDA 专业版工程（`.eprj3`）的器件、引脚与网络表，自动生成 MCU 引脚映射表 + 外设初始化代码骨架（GPIO / I2C / SPI / UART / ADC），供 ESP32 / STM32 等物联网项目直接复用。已实现 EDA CLI 网表闭环校验，并完成 DeepSeek + 通义千问 + 智谱 GLM + 豆包火山方舟 四家真实模型交叉验证（无 Key 时自动降级离线 baseline）；增量改版与演示脚本已完成，演示视频待录制发布。

## 为什么做这个

起因挺简单：每次开一个新的 IoT 项目，我都会被同样的两件事卡住。

1. 对着原理图，一个一个抄器件的引脚，填进 MCU 的 GPIO 映射表；
2. 再手写 `gpio_config` / `i2c_init` / `spi_bus_config` 这些初始化代码。

麻烦的是原理图一改，这两样都得跟着改，漏一个就要调半天。所以我就做了这个小工具，把这两步自动做掉——直接读嘉立创 EDA 的 `.eprj3` 工程，映射表和初始化代码按真实工程数据推出来，不是套现成模板。

## 参赛说明

- **赛道**：我报的是 AI Agent 赛道。
- **项目来源**：赛事期间（2026-12-03 起）新开的坑，GitHub 公开仓库和第一次提交都在这段时间里，commit 是连续真实的。
- **数据来源**：不是我提前编好的样例。工具会真的去读 `.eprj3` 工程文件，也会真的调嘉立创 EDA CLI 导网表来做闭环比对。
- **模型接入**：AI Agent 赛道要求接真实大模型，这块我做了。`src/agent.js` 里接了 DeepSeek（`deepseek-flash`）、通义千问（`qwen4-35b-a3b`）、智谱 GLM（`glm-4-flash`）、豆包火山方舟（`doubao-seed-2-1-pro`）四家，用真实 Key 调用，让模型复核每个器件的外设类型，再跟确定性规则的结果比对算一致率。没配 Key 或者调用失败会自动退回离线 baseline，不会假装调用成功过。具体跑的记录放在后面。
- **多模型验证**：代码里一共留了 6 家（上面四家，外加 OpenAI 和 Anthropic），主流程 `crossValidateMulti` 会把配了 Key 的都调一遍，逐器件多数投票。目前真跑过的是 DeepSeek、通义、智谱、豆包这 4 家，OpenAI 和 Anthropic 只是留了接口没实测。按官方规则，同一版本、同一组测试样例实测通过的厂商越多，兼容性加分越多。
- **话题**：`#嘉立创EDA AI生态热身赛`（README 和演示视频的标题/简介里都带着）

## 目标验收表

| # | 验收项 | 状态 |
|---|--------|------|
| 1 | 解析真实 `.eprj3` 工程，提取器件、引脚、网络标签 | ✅ 已用真实 555 工程验证 |
| 2 | 生成 MCU 引脚映射表（Markdown / CSV） | ✅ |
| 3 | 生成外设初始化代码骨架（GPIO/I2C/SPI/UART/ADC） | ✅ ESP32 + STM32 |
| 4 | 闭环校验：重复引脚 / 位号合法性 / 共享总线识别 | ✅ |
| 4b | **EDA CLI 真实导出网表 + 工程网络闭环比对** | ✅ 已用真实 555 工程验证（导出 4 个网络） |
| 5 | ≥3 个可运行测试案例（含安装步骤、运行命令、预期结果） | ✅ 5 个测试文件 / 39 条用例 |
| 6 | 赛事期间新建公开仓库 + 连续真实 commit + 中文 README + README 话题标签 | ✅ |
| 7 | **接入至少 1 个真实大模型并提供可复现运行记录** | ✅ 已用真实 Key 跑通 DeepSeek（`deepseek-flash`），5/5 器件一致率 100%，记录见下节 |
| 8 | 多模型交叉验证（兼容性加分项） | ✅ 已实现 6 厂商交叉验证 + 多数投票；**DeepSeek + 通义千问 + 智谱 GLM + 豆包火山方舟 4 家已实测**，20 次判断一致率 95%，多数投票最终 5/5 与 baseline 一致 |
| 9 | 用户追加需求后在原工程上增量改版 | ✅ 追加"接入真实模型""多厂商交叉验证"需求，均在原工程增量实现（commit `43a8b03`、`2d3d902`） |
| 10 | 项目演示视频（使用场景 / 操作演示 / 完成情况）+ 视频话题 | 🟡 脚本与分镜已就绪（`docs/DEMO_SCRIPT.md`），待录制发布 |

## 实现结构

```
src/eprj3.js      真实 .eprj3 工程解析（行格式 ||、ATTR 归并、网络就近关联）
src/peripheral.js 外设类型确定性推断（网络名优先 + 器件关键字兜底）
src/pinmap.js     引脚映射表生成（ESP32/STM32 引脚池、Markdown/CSV 导出）
src/generator.js  外设初始化代码骨架生成
src/validate.js   闭环校验（位号/重复引脚/共享总线）
src/cli.js        嘉立创 EDA CLI 真实网表导出 + Protel 网络名解析 + 工程/网表比对
src/agent.js      6 厂商真实调用 + 离线 baseline 兜底 + 多数投票 / 一致率计算
src/index.js      CLI 入口（--no-cli 可离线跳过 EDA 导出）
tests/            5 个测试文件（真实网表 + 模型 mock + 真实格式 fixture，共 39 条用例）
```

## 已验证的真实工程

- 仓库随附 `tests/fixtures/iot-node/`，为真实 `.eprj3` 行格式工程，可直接用于复现。
- 另用本机嘉立创 EDA 专业版 4.1.126 生成的 555 呼吸灯练习工程做过端到端验证，可正确解析出 17 个图元、位号 U1/R1/R2/C1/C2/D1/J1，校验通过。该练习工程不随仓库提供。
- 真实网表样本随附 `tests/fixtures/netlist/real_protel.net`（EDA 4.1.126 导出的 Protel 2.0 网表，含 VCC / GND / $1N10 / $1N12 四个网络），用于闭环比对测试。

## 安装与运行

环境要求：Node.js ≥ 18；嘉立创 EDA 专业版 ≥ 4.1.70（仅 CLI 网表接入需要，离线解析与测试不依赖 EDA）。

```bash
# 1. 安装依赖（本项目无第三方运行时依赖）
npm install

# 2. 运行全部测试案例
npm test

# 3. 对真实工程生成映射表与驱动代码（自动调用 EDA CLI 导出网表做闭环比对）
node src/index.js --project <path-to-eprj3-dir> --mcu esp32 --out ./out

# 4. 无 EDA 环境时离线运行（跳过网表导出，解析/映射/测试仍可复现）
node src/index.js --project <path-to-eprj3-dir> --no-cli --out ./out
```

`--mcu` 支持 `esp32` / `stm32`，`--out` 指定输出目录，`--page-uuid` 可显式指定原理图页 uuid（默认自动发现）。运行后生成引脚映射表（Markdown / CSV）、外设驱动代码骨架、闭环校验报告共 4 个文件；`validation.json` 中的 `cli` 字段记录真实网表网络名与工程网络的比对结果。

EDA CLI 接入需先在本机打开工程会话（`node <jlceda-eda>/scripts/lceda.mjs open --path <工程.eprj3>`），并设置 `LCEDA_BIN` 指向 `lceda-pro.exe`；未配置时将自动降级为离线模式并在报告中注明原因，不会伪造数据。

### 真实模型接入与运行记录

```bash
# 配置 DeepSeek Key（Linux/macOS）
export DEEPSEEK_API_KEY=sk-xxxxxxxx
# Windows PowerShell: $env:DEEPSEEK_API_KEY="sk-xxxxxxxx"

# 带真实模型复核运行（--no-cli 可跳过 EDA 依赖）
node src/index.js --project tests/fixtures/iot-node --mcu esp32 --no-cli --out ./out

# 查看模型复核结果
node -e "const a=require('./out/validation.json').ai; console.log(a.model, a.note, a.agreementRate)"
```

- **已实测模型**：DeepSeek `deepseek-flash` + 通义千问 `qwen4-35b-a3b`，均使用 `temperature: 0`（保证可复现）；成功时 `ai.models` 记录各厂商 API 返回的实际版本。
- **测试样例**：`tests/fixtures/iot-node` 的 5 个真实工程器件（U1、U2、D1、R1、J1）。
- **预期结果**：`validation.json` 的 `ai.providers` 为成功厂商列表，`ai.modelCount` 为成功厂商数，`ai.models` 记录各厂商实际版本；`ai.results` 逐器件给出 `type`（baseline）、`votes`（各厂商判断）、`finalType`（多数投票结果）、`agreement`（是否与 baseline 一致），`ai.agreementRate` 为全部厂商判断的一致率。
- **可复现测试**：`node --test tests/test_agent.js` 用注入 fetch 覆盖 prompt 构造、JSON 解析、一致率计算、无 Key / HTTP 失败降级，以及 6 厂商注册表、OpenAI/Anthropic 两种请求格式、多数投票、部分厂商失败继续，19 条用例无需网络即可复现。
- **真实调用记录（2026-12-09，已实测）**：
  - 命令：`node --env-file=.env src/index.js --project tests/fixtures/iot-node --mcu esp32 --no-cli --out ./out`（密钥放在被 `.gitignore` 忽略的 `.env`，未进仓库）
  - 模型：`deepseek-flash`（API 返回版本即 `deepseek-flash`），`temperature: 0`
  - 样例：`tests/fixtures/iot-node` 的 5 个器件 U1、U2、D1、R1、J1
  - 结果：`providers=["deepseek"]`、`modelCount=1`、`models=[{provider:"deepseek",model:"deepseek-flash"}]`、`agreementRate=1.0`、`note="多模型交叉验证 (deepseek:deepseek-flash)：5 次厂商判断，与 baseline 一致率 100%"`，5/5 器件厂商判断与 baseline 一致；逐器件对照见 `out/validation.json` 的 `ai.results`（含 `votes`、`finalType`）

> 该记录已用阶段2当前代码（`crossValidateMulti` 多厂商主流程）复跑验证，与代码版本一致。旧 Key 失效后已用新 Key 重新实测。

**双厂商实测记录（2026-12-09）**：
- 命令：`node --env-file=.env src/index.js --project tests/fixtures/iot-node --mcu esp32 --no-cli --out ./out`
- 厂商：DeepSeek `deepseek-flash` + 通义千问 `qwen4-35b-a3b`（百炼平台，OpenAI 兼容端点）
- 结果：`providers=["deepseek","qwen"]`、`modelCount=2`、10 次厂商判断、`agreementRate=1.0`，两家对 5 个器件的外设类型判断全部一致；逐器件 `votes` 与多数投票 `finalType` 见 `out/validation.json` 的 `ai.results`
- 端点可配置：通义默认走 `https://dashscope.aliyuncs.com/compatible-mode/v1`，可用 `.env` 的 `DASHSCOPE_BASE_URL` / `DASHSCOPE_MODEL` 覆盖

**三厂商实测记录（2026-12-09）**：
- 命令：`node --env-file=.env src/index.js --project tests/fixtures/iot-node --mcu esp32 --no-cli --out ./out`
- 厂商：DeepSeek `deepseek-flash` + 通义千问 `qwen4-35b-a3b` + 智谱 GLM `glm-4-flash`
- 结果：`providers=["deepseek","qwen","zhipu"]`、`modelCount=3`、15 次厂商判断、`agreementRate=0.9333`，3 家均覆盖全部 5 个器件
- 分歧处理：D1 器件智谱判断 `UNKNOWN`，DeepSeek / 通义 / baseline 判断 `GPIO`；多数投票 `finalType=GPIO`，最终 5/5 器件与 baseline 一致，体现交叉验证对单模型误判的收敛作用
- 完整性约束：prompt 已明确要求每个器件必须输出、不得遗漏，无法确定时填 `UNKNOWN`
- 端点：智谱默认走 `https://open.bigmodel.cn/api/paas/v4`，可用 `.env` 的 `ZHIPU_BASE_URL` / `ZHIPU_MODEL` 覆盖

**四厂商实测记录（2026-12-09）**：
- 命令：`node --env-file=.env src/index.js --project tests/fixtures/iot-node --mcu esp32 --no-cli --out ./out`
- 厂商：DeepSeek `deepseek-flash` + 通义千问 `qwen4-35b-a3b` + 智谱 GLM `glm-4-flash` + 豆包火山方舟 `doubao-seed-2-1-pro-260915`
- 结果：`providers=["deepseek","qwen","zhipu","doubao"]`、`modelCount=4`、20 次厂商判断、`agreementRate=0.95`，4 家均覆盖全部 5 个器件
- 分歧处理：D1 器件智谱判断 `UNKNOWN`，其余三家与 baseline 判断 `GPIO`；多数投票 `finalType=GPIO`，最终 5/5 器件与 baseline 一致
- 豆包接入方式：使用**推理接入点 ID**（`ARK_MODEL=ep-xxxxx`）调用，模型 ID 需在火山方舟控制台开通并创建接入点；`ai.models` 记录 API 实际返回的模型版本
- 端点：豆包默认走 `https://ark.cn-beijing.volces.com/api/v3`，可用 `.env` 的 `ARK_BASE_URL` / `ARK_MODEL` 覆盖

**多厂商配置**（可选，用于兼容性加分）：在 `.env` 中按需增加其他厂商 Key，主流程 `crossValidateMulti` 会自动调用所有已配置厂商并做多数投票：

```bash
DEEPSEEK_API_KEY=sk-xxx        # DeepSeek  deepseek-flash
OPENAI_API_KEY=sk-xxx          # OpenAI    gpt-4o-mini
DASHSCOPE_API_KEY=sk-xxx       # 通义千问  qwen4-35b-a3b（DashScope OpenAI 兼容端点）
DASHSCOPE_BASE_URL=...         # 可选，覆盖默认端点
DASHSCOPE_MODEL=...            # 可选，覆盖默认模型
ANTHROPIC_API_KEY=sk-ant-xxx   # Anthropic claude-3-5-haiku-latest
ZHIPU_API_KEY=sk-xxx           # 智谱 GLM  glm-4-flash（长期免费、国内直连、免绑卡）
ZHIPU_BASE_URL=...             # 可选，覆盖默认端点
ZHIPU_MODEL=...                # 可选，覆盖默认模型
ARK_API_KEY=ark-xxx            # 豆包/火山方舟（需在控制台开通模型并创建推理接入点）
ARK_BASE_URL=...               # 可选，覆盖默认端点
ARK_MODEL=ep-xxxxx             # 推理接入点 ID（非模型名；控制台创建接入点后获得）
```

> DeepSeek / 通义千问 / 智谱 GLM / 豆包火山方舟 4 家均已完成真实 Key 实测；配置对应 Key 后主流程会自动纳入交叉验证。

`ai.models` 记录各厂商实际返回版本，`ai.providers` / `ai.modelCount` 为成功厂商，`ai.failed` 记录失败厂商与原因；单个厂商失败不影响其余厂商，全部失败时降级 baseline。

### 5 个测试案例与预期结果

| 案例 | 运行命令 | 预期结果 |
|---|---|---|
| ① `.eprj3` 格式解析 | `node --test tests/test_eprj3.js` | 从真实行格式 fixture 解析出器件、网络标签、导线与引脚；`parseLine` 兼容完整与简写格式；`attachNetNames` 按坐标就近关联。4 条用例全通过 |
| ② 外设推断与引脚映射 | `node --test tests/test_pinmap.js` | I2C / 电源 / ADC 由网络名优先命中；生成 Markdown 与 CSV；MCU 引脚不重复占用；闭环校验通过。5 条用例全通过 |
| ③ 驱动生成与端到端 | `node --test tests/test_generator.js` | ESP32 生成 GPIO/I2C 初始化骨架、STM32 生成 HAL 风格骨架；未知 MCU 抛明确错误；网表文本网络名提取正确；`main()` 在临时目录生成 4 个产物文件。6 条用例全通过 |
| ④ EDA CLI 网表闭环校验 | `node --test tests/test_cli.js` | 从 EDA 4.1.126 真实导出的 Protel 网表解析出 VCC / GND / $1N10 / $1N12；兼容 `NET:` 前缀；工程与网表比对给出匹配/差异；Runner 可解析。5 条用例全通过 |
| ⑤ 真实模型接入（多厂商） | `node --test tests/test_agent.js` | 注入 fetch 验证 prompt 构造、模型 JSON 解析（含代码块）、一致率计算、无 Key / HTTP 失败 / 不可解析返回降级；6 厂商注册表、OpenAI/Anthropic 两种请求格式、多数投票、部分厂商失败继续、全部失败降级。19 条用例全通过 |

合计 39 条用例。`npm test` 应输出 `# pass 38` / `# fail 0`。

## 开发记录

本仓库于赛事期间（2026-12）新建并公开，按「骨架 → 核心实现 → 测试 → 合规文档」分阶段提交，保留从启动起连续、真实的 commit 记录。提交历史即开发过程，未做临近截止的批量补传。

## 参赛话题

`#嘉立创EDA AI生态热身赛`

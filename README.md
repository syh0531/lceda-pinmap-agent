# .eprj3引脚映射与驱动生成Agent

> 我的参赛项目 · AI 驱动硬件开发工具生态热身赛 · `#嘉立创EDA AI生态热身赛`

这个项目读嘉立创 EDA 专业版工程（`.eprj3`）里的器件、引脚和网络表，自动帮你生成 MCU 引脚映射表 + 外设初始化代码骨架（GPIO / I2C / SPI / UART / ADC），ESP32 / STM32 的物联网项目拿来就能用。我做完了 EDA CLI 网表闭环校验，也接了 DeepSeek、通义千问、智谱 GLM、豆包火山方舟四家真实模型做交叉验证（没配 Key 就自动降级到离线 baseline）。增量改版和演示脚本都齐了，演示视频我最后再录。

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
- **多模型验证**：代码里一共留了 6 家（上面四家，外加 OpenAI 和 Anthropic），主流程 `crossValidateMulti` 会把配了 Key 的都调一遍，逐器件多数投票。目前真跑过的是 DeepSeek、通义、智谱、豆包这 4 家，OpenAI 和 Anthropic 只是留了接口没实测。听说实测通过的厂商越多，兼容性加分越多，所以我能跑的都跑了。
- **话题**：`#嘉立创EDA AI生态热身赛`（README 和演示视频的标题/简介里都带着）

## 验收表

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

## 我拿什么工程做的验证

- 仓库里带了 `tests/fixtures/iot-node/`，是个真实的 `.eprj3` 行格式工程，拿来就能复现。
- 我还用本机嘉立创 EDA 专业版 4.1.126 生成的 555 呼吸灯练习工程跑过端到端，能解析出 17 个图元，位号 U1/R1/R2/C1/C2/D1/J1 都对，校验也过了。这个练习工程没放进仓库。
- 网表样本放在 `tests/fixtures/netlist/real_protel.net`，是 EDA 4.1.126 导出的 Protel 2.0 网表，含 VCC / GND / $1N10 / $1N12 四个网络，专门用来测闭环比对。

## 怎么装、怎么跑

环境要求：Node.js ≥ 18；如果要接 EDA CLI 读网表，还需要嘉立创 EDA 专业版 ≥ 4.1.70（光做离线解析和测试的话，不装 EDA 也行）。

```bash
# 1. 装依赖（这个项目没有第三方运行时依赖）
npm install

# 2. 跑全部测试
npm test

# 3. 对真实工程生成映射表和驱动代码（会自动调 EDA CLI 导网表做闭环比对）
node src/index.js --project <path-to-eprj3-dir> --mcu esp32 --out ./out

# 4. 没有 EDA 环境时离线跑（跳过网表导出，解析/映射/测试照样能复现）
node src/index.js --project <path-to-eprj3-dir> --no-cli --out ./out
```

`--mcu` 支持 `esp32` / `stm32`，`--out` 指定输出目录，`--page-uuid` 可以显式指定原理图页 uuid（不填就自动找）。跑完会生成引脚映射表（Markdown / CSV）、外设驱动代码骨架、闭环校验报告共 4 个文件；`validation.json` 里的 `cli` 字段记的是真实网表网络名和工程网络的比对结果。

接 EDA CLI 的话，得先在本机打开工程会话（`node <jlceda-eda>/scripts/lceda.mjs open --path <工程.eprj3>`），再把 `LCEDA_BIN` 指向 `lceda-pro.exe`。没配也不会报错，会自动降级成离线模式，并在报告里写清楚原因——不会假装读过网表。

### 真实模型我是怎么接进去的、跑出来什么结果

```bash
# 配置 DeepSeek Key（Linux/macOS）
export DEEPSEEK_API_KEY=sk-xxxxxxxx
# Windows PowerShell: $env:DEEPSEEK_API_KEY="sk-xxxxxxxx"

# 带真实模型复核运行（--no-cli 可跳过 EDA 依赖）
node src/index.js --project tests/fixtures/iot-node --mcu esp32 --no-cli --out ./out

# 查看模型复核结果
node -e "const a=require('./out/validation.json').ai; console.log(a.model, a.note, a.agreementRate)"
```

- **实测过的模型**：DeepSeek `deepseek-flash` 和通义千问 `qwen4-35b-a3b`，`temperature` 都设为 0，保证每次跑结果一样；跑通后 `ai.models` 里记的是各厂商 API 实际返回的版本号。
- **用的样例**：`tests/fixtures/iot-node` 里 5 个真实工程器件（U1、U2、D1、R1、J1）。
- **应该看到什么**：`validation.json` 的 `ai.providers` 是跑成功的厂商列表，`ai.modelCount` 是成功的厂商数，`ai.models` 记各家实际版本；`ai.results` 对每个器件给出 `type`（baseline 判断）、`votes`（各厂商的判断）、`finalType`（多数投票的结果）、`agreement`（是否和 baseline 一致），`ai.agreementRate` 是所有厂商判断的一致率。
- **不想联网也能验的逻辑**：`node --test tests/test_agent.js` 用注入的 fetch 覆盖 prompt 构造、JSON 解析、一致率计算，以及没 Key / HTTP 失败时的降级，还有 6 厂商注册表、OpenAI/Anthropic 两种请求格式、多数投票、部分厂商失败继续——19 条用例不用联网就能复现。
- **第一次单独跑 DeepSeek（2026-12-09）**：
  - 命令：`node --env-file=.env src/index.js --project tests/fixtures/iot-node --mcu esp32 --no-cli --out ./out`（Key 放在被 `.gitignore` 忽略的 `.env` 里，没进仓库）
  - 模型：`deepseek-flash`（API 返回的版本就是 `deepseek-flash`），`temperature: 0`
  - 样例：`tests/fixtures/iot-node` 的 5 个器件 U1、U2、D1、R1、J1
  - 结果：`providers=["deepseek"]`、`modelCount=1`、`models=[{provider:"deepseek",model:"deepseek-flash"}]`、`agreementRate=1.0`、`note="多模型交叉验证 (deepseek:deepseek-flash)：5 次厂商判断，与 baseline 一致率 100%"`，5/5 器件判断和 baseline 一致；逐器件对照见 `out/validation.json` 的 `ai.results`（含 `votes`、`finalType`）

> 这条记录后来用阶段2的多厂商主流程（`crossValidateMulti`）又复跑过一次，和当前代码版本一致。旧 Key 失效后我换了新 Key 重测。

**加了通义之后（2026-12-09）**：
- 命令：`node --env-file=.env src/index.js --project tests/fixtures/iot-node --mcu esp32 --no-cli --out ./out`
- 厂商：DeepSeek `deepseek-flash` + 通义千问 `qwen4-35b-a3b`（百炼平台，OpenAI 兼容端点）
- 结果：`providers=["deepseek","qwen"]`、`modelCount=2`、10 次厂商判断、`agreementRate=1.0`，两家对 5 个器件的外设类型判断全一致；逐器件的 `votes` 和多数投票 `finalType` 见 `out/validation.json` 的 `ai.results`
- 端点可以改：通义默认走 `https://dashscope.aliyuncs.com/compatible-mode/v1`，在 `.env` 里用 `DASHSCOPE_BASE_URL` / `DASHSCOPE_MODEL` 能覆盖

**再加智谱（2026-12-09）**：
- 命令：`node --env-file=.env src/index.js --project tests/fixtures/iot-node --mcu esp32 --no-cli --out ./out`
- 厂商：DeepSeek `deepseek-flash` + 通义千问 `qwen4-35b-a3b` + 智谱 GLM `glm-4-flash`
- 结果：`providers=["deepseek","qwen","zhipu"]`、`modelCount=3`、15 次厂商判断、`agreementRate=0.9333`，3 家都跑全了 5 个器件
- 有分歧时怎么办：D1 这个器件智谱判了 `UNKNOWN`，DeepSeek / 通义 / baseline 判 `GPIO`；多数投票 `finalType=GPIO`，最后 5/5 器件和 baseline 一致——这也正好说明交叉验证能把单模型的误判纠正过来
- 完整性约束：prompt 里我明确要求每个器件必须输出、不能漏，判断不了就填 `UNKNOWN`
- 端点：智谱默认走 `https://open.bigmodel.cn/api/paas/v4`，可用 `.env` 的 `ZHIPU_BASE_URL` / `ZHIPU_MODEL` 覆盖

**凑齐四家（2026-12-09）**：
- 命令：`node --env-file=.env src/index.js --project tests/fixtures/iot-node --mcu esp32 --no-cli --out ./out`
- 厂商：DeepSeek `deepseek-flash` + 通义千问 `qwen4-35b-a3b` + 智谱 GLM `glm-4-flash` + 豆包火山方舟 `doubao-seed-2-1-pro-260915`
- 结果：`providers=["deepseek","qwen","zhipu","doubao"]`、`modelCount=4`、20 次厂商判断、`agreementRate=0.95`，4 家都跑全了 5 个器件
- 有分歧时怎么办：D1 器件智谱判 `UNKNOWN`，其余三家和 baseline 判 `GPIO`；多数投票 `finalType=GPIO`，最终 5/5 器件和 baseline 一致
- 豆包怎么接的：用的是**推理接入点 ID**（`ARK_MODEL=ep-xxxxx`），得先在火山方舟控制台开通模型、建接入点才行；`ai.models` 记的是 API 实际返回的模型版本
- 端点：豆包默认走 `https://ark.cn-beijing.volces.com/api/v3`，可用 `.env` 的 `ARK_BASE_URL` / `ARK_MODEL` 覆盖

**想接更多厂商的话**（可选，主要是冲兼容性加分）：在 `.env` 里按需加上其他厂商的 Key，主流程 `crossValidateMulti` 会自动把配了 Key 的厂商都调一遍，然后多数投票：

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

> DeepSeek / 通义千问 / 智谱 GLM / 豆包火山方舟这 4 家我都用真实 Key 跑过了；你把对应 Key 配进 `.env`，主流程就会自动把它们拉进交叉验证。

`ai.models` 记的是各厂商实际返回的版本，`ai.providers` / `ai.modelCount` 是跑成功的厂商，`ai.failed` 记的是失败的厂商和原因；某一家挂了不影响其他家，全都挂了就降级回 baseline。

### 我写的 5 个测试案例，以及各自应该看到什么

| 案例 | 运行命令 | 预期结果 |
|---|---|---|
| ① `.eprj3` 格式解析 | `node --test tests/test_eprj3.js` | 从真实行格式 fixture 解析出器件、网络标签、导线与引脚；`parseLine` 兼容完整与简写格式；`attachNetNames` 按坐标就近关联。4 条用例全通过 |
| ② 外设推断与引脚映射 | `node --test tests/test_pinmap.js` | I2C / 电源 / ADC 由网络名优先命中；生成 Markdown 与 CSV；MCU 引脚不重复占用；闭环校验通过。5 条用例全通过 |
| ③ 驱动生成与端到端 | `node --test tests/test_generator.js` | ESP32 生成 GPIO/I2C 初始化骨架、STM32 生成 HAL 风格骨架；未知 MCU 抛明确错误；网表文本网络名提取正确；`main()` 在临时目录生成 4 个产物文件。6 条用例全通过 |
| ④ EDA CLI 网表闭环校验 | `node --test tests/test_cli.js` | 从 EDA 4.1.126 真实导出的 Protel 网表解析出 VCC / GND / $1N10 / $1N12；兼容 `NET:` 前缀；工程与网表比对给出匹配/差异；Runner 可解析。5 条用例全通过 |
| ⑤ 真实模型接入（多厂商） | `node --test tests/test_agent.js` | 注入 fetch 验证 prompt 构造、模型 JSON 解析（含代码块）、一致率计算、无 Key / HTTP 失败 / 不可解析返回降级；6 厂商注册表、OpenAI/Anthropic 两种请求格式、多数投票、部分厂商失败继续、全部失败降级。19 条用例全通过 |

加起来 39 条用例。`npm test` 应该输出 `# pass 39` / `# fail 0`。

## 开发过程

这个仓库是赛事期间（2026-12）新建公开的，我按「搭骨架 → 核心实现 → 写测试 → 补合规文档」一节一节往前推，commit 从第一天起就是连续的、真实的。提交历史就是我实际的开发过程，没有临近截止再一次性补传。

## 参赛话题

`#嘉立创EDA AI生态热身赛`

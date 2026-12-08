# 嘉立创 EDA → 嵌入式引脚映射与外设驱动生成助手

> 参赛项目 · AI 驱动硬件开发工具生态热身赛 · `#嘉立创EDA AI生态热身赛`

读取嘉立创 EDA 专业版工程（`.eprj3`）的器件、引脚与网络表，自动生成 MCU 引脚映射表 + 外设初始化代码骨架（GPIO / I2C / SPI / UART / ADC），供 ESP32 / STM32 等物联网项目直接复用，并在原工程上支持增量更新与闭环校验。

## 痛点

每个 IoT 项目都要手工做两件重复且易错的事：

1. 对着原理图，一个个抄器件引脚到 MCU 的 GPIO 映射表；
2. 手写 `gpio_config` / `i2c_init` / `spi_bus_config` 等初始化骨架。

原理图一改，映射表和初始化代码就要同步改，极易遗漏。本项目把这两步自动化，并让 AI 基于真实工程数据生成，而非预设模板。

## 赛道与硬要求

- **赛道**：AI Agent 赛道
- **真实接入**：直接解析 `.eprj3` 工程数据 + 调用嘉立创 EDA CLI 读网表，非预设结果
- **多模型验证**：预留 WorkBuddy / DeepSeek / Claude 交叉校验接口

## 目标验收表

| # | 验收项 | 状态 |
|---|--------|------|
| 1 | 解析真实 `.eprj3` 工程，提取器件、引脚、网络标签 | ✅ 已用真实 555 工程验证 |
| 2 | 生成 MCU 引脚映射表（Markdown / CSV） | ✅ |
| 3 | 生成外设初始化代码骨架（GPIO/I2C/SPI/UART/ADC） | ✅ ESP32 + STM32 |
| 4 | 用户追加需求后在原工程上增量更新 | ⬜ 规划中 |
| 5 | 闭环校验：重复引脚 / 位号合法性 / 共享总线识别 | ✅ |
| 6 | 接入至少 1 个大模型，预留多模型交叉验证 | ✅ 接口就绪（离线 baseline） |
| 7 | ≥3 个可运行测试案例 | ✅ 3 个测试文件 / 15 条用例 |
| 8 | 演示视频 + 话题标签 | ✅ 话题标签已就位 / 视频待录 |

## 实现结构

```
src/eprj3.js      真实 .eprj3 工程解析（行格式 ||、ATTR 归并、网络就近关联）
src/peripheral.js 外设类型确定性推断（网络名优先 + 器件关键字兜底）
src/pinmap.js     引脚映射表生成（ESP32/STM32 引脚池、Markdown/CSV 导出）
src/generator.js  外设初始化代码骨架生成
src/validate.js   闭环校验
src/cli.js        嘉立创 EDA CLI 网表接入层
src/agent.js      多模型交叉验证接口
src/index.js      CLI 入口
tests/            3 个测试文件（真实格式 fixture + 15 条用例）
```

## 已验证的真实工程

`Documents/LCEDA-Pro/projects/555呼吸灯练习`（嘉立创 EDA 4.1.126 生成）可正确解析出
17 个图元、位号 U1/R1/R2/C1/C2/D1/J1，校验通过。


## 快速开始

```bash
npm install
npm test
node src/index.js --project <path-to-prj3> --mcu esp32
```

## 开发记录

按赛事要求，从启动起保持连续、真实的 commit 记录。

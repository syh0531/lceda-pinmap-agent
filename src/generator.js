/**
 * 外设初始化代码骨架生成（ESP32 / STM32）
 * 依据引脚映射表生成可直接拷贝进工程的 C 代码骨架。
 */
const { MCU_PROFILES } = require('./pinmap');

function collect(pinmap) {
  const groups = { GPIO: [], ADC: [], I2C: [], SPI: [], UART: [] };
  for (const r of pinmap.rows) {
    if (groups[r.peripheral]) groups[r.peripheral].push(r);
  }
  return groups;
}

function generateESP32(pinmap) {
  const g = collect(pinmap);
  const out = [];
  out.push('/* 由 lceda-pinmap-agent 依据真实 .eprj3 工程生成 */');
  out.push('#include "driver/gpio.h"');
  if (g.ADC.length) out.push('#include "driver/adc.h"');
  if (g.I2C.length) out.push('#include "driver/i2c_master.h"');
  if (g.SPI.length) out.push('#include "driver/spi_master.h"');
  if (g.UART.length) out.push('#include "driver/uart.h"');
  out.push('');

  if (g.GPIO.length || g.ADC.length) {
    out.push('void gpio_init_from_pinmap(void) {');
    const mask = [...g.GPIO, ...g.ADC].filter(r => r.mcuPin != null);
    for (const r of g.GPIO) {
      if (r.mcuPin == null) continue;
      out.push(`    // ${r.designator} ${r.device} (${r.reason})`);
      out.push(`    gpio_reset_pin(${r.mcuPin});`);
      out.push(`    gpio_set_direction(${r.mcuPin}, GPIO_MODE_OUTPUT);`);
    }
    for (const r of g.ADC) {
      if (r.mcuPin == null) continue;
      out.push(`    // ${r.designator} ${r.device} ADC 输入 (${r.reason})`);
      out.push(`    gpio_reset_pin(${r.mcuPin});`);
      out.push(`    gpio_set_direction(${r.mcuPin}, GPIO_MODE_INPUT);`);
    }
    out.push('}', '');
  }

  if (g.I2C.length) {
    const sda = MCU_PROFILES.esp32.fixed.I2C.SDA, scl = MCU_PROFILES.esp32.fixed.I2C.SCL;
    out.push('void i2c_init_from_pinmap(void) {');
    out.push(`    // 器件: ${g.I2C.map(r => r.designator + ' ' + r.device).join(', ')}`);
    out.push('    i2c_master_bus_config_t cfg = {');
    out.push('        .clk_source = I2C_CLK_SRC_DEFAULT,');
    out.push('        .i2c_port = I2C_NUM_0,');
    out.push(`        .scl_io_num = ${scl},`);
    out.push(`        .sda_io_num = ${sda},`);
    out.push('        .glitch_ignore_cnt = 7,');
    out.push('    };');
    out.push('    i2c_master_bus_handle_t bus;');
    out.push('    i2c_new_master_bus(&cfg, &bus);');
    out.push('}', '');
  }

  if (g.SPI.length) {
    out.push('void spi_init_from_pinmap(void) {');
    out.push(`    // 器件: ${g.SPI.map(r => r.designator + ' ' + r.device).join(', ')}`);
    const f = MCU_PROFILES.esp32.fixed.SPI;
    out.push(`    // MOSI=${f.MOSI} MISO=${f.MISO} SCLK=${f.SCLK}`);
    out.push('    spi_bus_config_t cfg = {');
    out.push(`        .mosi_io_num = ${f.MOSI},`);
    out.push(`        .miso_io_num = ${f.MISO},`);
    out.push(`        .sclk_io_num = ${f.SCLK},`);
    out.push('        .quadwp_io_num = -1, .quadhd_io_num = -1,');
    out.push('    };');
    out.push('    spi_bus_initialize(SPI2_HOST, &cfg, SPI_DMA_CH_AUTO);');
    out.push('}', '');
  }

  if (g.UART.length) {
    const f = MCU_PROFILES.esp32.fixed.UART;
    out.push('void uart_init_from_pinmap(void) {');
    out.push(`    // 器件: ${g.UART.map(r => r.designator + ' ' + r.device).join(', ')}`);
    out.push('    uart_config_t cfg = { .baud_rate = 115200, .data_bits = UART_DATA_8_BITS,');
    out.push('        .parity = UART_PARITY_DISABLE, .stop_bits = UART_STOP_BITS_1,');
    out.push('        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE };');
    out.push('    uart_param_config(UART_NUM_1, &cfg);');
    out.push(`    uart_set_pin(UART_NUM_1, ${f.TX}, ${f.RX}, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE);`);
    out.push('    uart_driver_install(UART_NUM_1, 1024, 0, 0, NULL, 0);');
    out.push('}', '');
  }

  return out.join('\n');
}

function generateSTM32(pinmap) {
  const g = collect(pinmap);
  const out = ['/* 由 lceda-pinmap-agent 依据真实 .eprj3 工程生成 (STM32 HAL) */', '#include "main.h"', ''];
  out.push('void peripherals_init_from_pinmap(void) {');
  out.push('    GPIO_InitTypeDef g = {0};');
  for (const r of [...g.GPIO, ...g.ADC]) {
    if (r.mcuPin == null) continue;
    const mode = r.peripheral === 'ADC' ? 'GPIO_MODE_ANALOG' : 'GPIO_MODE_OUTPUT_PP';
    out.push(`    // ${r.designator} ${r.device} (${r.reason})`);
    out.push(`    g.Pin = GPIO_PIN_${r.mcuPin}; g.Mode = ${mode}; g.Pull = GPIO_NOPULL; g.Speed = GPIO_SPEED_FREQ_LOW;`);
    out.push('    HAL_GPIO_Init(GPIOA, &g);');
  }
  if (g.I2C.length) out.push('    // TODO: MX_I2C1_Init() — SDA/SCL 见引脚映射表');
  if (g.SPI.length) out.push('    // TODO: MX_SPI1_Init()');
  if (g.UART.length) out.push('    // TODO: MX_USART1_UART_Init()');
  out.push('}', '');
  return out.join('\n');
}

function generateDriverCode(pinmap, mcu = 'esp32') {
  const key = mcu.toLowerCase();
  if (key === 'stm32') return generateSTM32(pinmap);
  return generateESP32(pinmap);
}

module.exports = { collect, generateDriverCode, generateESP32, generateSTM32 };

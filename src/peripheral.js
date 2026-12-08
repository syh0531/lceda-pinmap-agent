/**
 * 外设类型确定性推断（可复现、可测试）
 *
 * 依据两部分真实工程数据：
 *   1. 器件的 DeviceName / SymbolName / Designator
 *   2. 该器件所连网络的名称（VCC/GND/SCL/SDA/MOSI/... ）
 * 规则优先级从强到弱，命中即返回，附带 reason 便于评审核验。
 */

const POWER_NETS = /^(VCC|VDD|3V3|5V|VBUS|GND|AGND|DGND|VSS|V-|V\+)$/i;
const I2C_SDA = /^(SDA|I2C.?SDA|SDA\d*)$/i;
const I2C_SCL = /^(SCL|I2C.?SCL|SCL\d*)$/i;
const SPI_MOSI = /^(MOSI|SDO|COPI|SPI.?MOSI)$/i;
const SPI_MISO = /^(MISO|SDI|CIPO|SPI.?MISO)$/i;
const SPI_SCLK = /^(SCLK|SCK|CLK|SPI.?CLK)$/i;
const UART_TX = /^(TX|TXD|UART.?TX|USART.?TX)$/i;
const UART_RX = /^(RX|RXD|UART.?RX|USART.?RX)$/i;
const ADC_NET = /^(ADC|AIN|ANALOG|VBAT|SENSE|ADC\d+)$/i;

function inferPeripheral(component, netNames = []) {
  const text = [component.deviceName, component.device, component.symbolName, component.designator]
    .filter(Boolean).join(' ');
  const d = String(component.designator || '');

  // 无源器件（R/C/L）与连接器电源脚，直接归类
  if (/^[RLC]\d+/i.test(d)) {
    return { type: 'PASSIVE', reason: `位号 ${d} 属阻容感` };
  }
  for (const n of netNames) {
    if (POWER_NETS.test(n)) return { type: 'POWER', reason: `网络 ${n} 为电源/地` };
  }

  // 总线信号（网络名优先）
  for (const n of netNames) {
    if (I2C_SDA.test(n)) return { type: 'I2C', signal: 'SDA', reason: `网络 ${n} 命中 I2C SDA` };
    if (I2C_SCL.test(n)) return { type: 'I2C', signal: 'SCL', reason: `网络 ${n} 命中 I2C SCL` };
    if (SPI_MOSI.test(n)) return { type: 'SPI', signal: 'MOSI', reason: `网络 ${n} 命中 SPI MOSI` };
    if (SPI_MISO.test(n)) return { type: 'SPI', signal: 'MISO', reason: `网络 ${n} 命中 SPI MISO` };
    if (SPI_SCLK.test(n)) return { type: 'SPI', signal: 'SCLK', reason: `网络 ${n} 命中 SPI SCLK` };
    if (UART_TX.test(n)) return { type: 'UART', signal: 'TX', reason: `网络 ${n} 命中 UART TX` };
    if (UART_RX.test(n)) return { type: 'UART', signal: 'RX', reason: `网络 ${n} 命中 UART RX` };
    if (ADC_NET.test(n)) return { type: 'ADC', reason: `网络 ${n} 命中模拟输入` };
  }

  // 器件关键字兜底
  if (/sensor|bme|sht|mpu|oled|ssd|rtc|eeprom|24c/i.test(text)) {
    return { type: 'I2C', reason: `器件 ${text} 为常见 I2C 器件` };
  }
  if (/flash|sd.?card|nrf24|ili9|st77|spi/i.test(text)) {
    return { type: 'SPI', reason: `器件 ${text} 为常见 SPI 器件` };
  }
  if (/led|relay|buzzer|button|key|switch/i.test(text)) {
    return { type: 'GPIO', reason: `器件 ${text} 为数字 IO 外设` };
  }
  if (/type.?c|usb|connector|conn|header/i.test(text)) {
    return { type: 'POWER', reason: `器件 ${text} 按连接器供电处理` };
  }

  return { type: 'UNKNOWN', reason: '无明确特征' };
}

module.exports = { inferPeripheral };

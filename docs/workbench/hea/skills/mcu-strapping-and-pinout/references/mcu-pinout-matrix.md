# Comprehensive MCU Strapping & Pinout Matrix

This reference catalogs critical strapping, boot, and multi-function pins across popular microcontroller architectures.

---

## 1. Espressif ESP32 Series Matrix

### ESP32 (Classic - Dual Core Xtensa)
| Pin / GPIO | Default Pull | State for Flash Boot | State for Flashing / DFU | Dangerous Condition / Trap |
| :--- | :---: | :---: | :---: | :--- |
| **GPIO0** | Internal UP | HIGH ($3.3\,\text{V}$) | LOW ($0\,\text{V}$) | External load pulling low prevents normal boot |
| **GPIO2** | Internal DOWN | Floating / LOW | Floating / LOW | High state interferes with download boot |
| **GPIO12 (MTDI)**| Internal DOWN | LOW ($3.3\,\text{V}$ Flash) | LOW ($3.3\,\text{V}$ Flash) | ⚠️ **PULLED HIGH BURNS/LOCKS FLASH (sets 1.8V LDO)** |
| **GPIO15 (MTDO)**| Internal UP | HIGH | HIGH | Low silences debug UART ROM output |
| **GPIO5** | Internal UP | HIGH | HIGH | Timing strap for SDIO slave |
| **ADC2 Pins** | N/A | Available | Available | ⚠️ **Cannot read analog values while Wi-Fi is active!** (GPIO0, 2, 4, 12, 13, 14, 15, 25, 26, 27) |
| **GPIO34-39** | None | Input only | Input only | ⚠️ **Input ONLY! No output driver, no internal pull-ups!** |

### ESP32-S3 (Xtensa Dual Core with Vector Instructions)
| Pin / GPIO | Default Pull | Normal Boot | Flashing Mode | Note |
| :--- | :---: | :---: | :---: | :--- |
| **GPIO0** | Internal UP | HIGH | LOW | Same as classic ESP32 |
| **GPIO45** | Internal DOWN | LOW ($3.3\,\text{V}$ SPI) | LOW | Flash voltage selection ($1.8\,\text{V}$ vs $3.3\,\text{V}$) |
| **GPIO46** | Internal DOWN | LOW | LOW | ROM boot mode selection. Must NOT be pulled HIGH! |
| **GPIO3** | None | JTAG / GPIO | JTAG / GPIO | Strapping pin for JTAG USB |

### ESP32-C3 & ESP32-C6 (RISC-V)
| Pin / GPIO | Default Pull | Normal Boot | Flashing Mode | Note |
| :--- | :---: | :---: | :---: | :--- |
| **GPIO9** | Internal UP | HIGH | LOW | Boot mode toggle pin |
| **GPIO8** | Internal UP | Don't care | HIGH | Must be HIGH when GPIO9 is LOW for download boot |

---

## 2. STMicroelectronics STM32 Matrix

| Pin | Default Connection | Normal Operation | DFU / System ROM Mode | Critical Design Rule |
| :--- | :---: | :---: | :---: | :--- |
| **BOOT0** | Pull-down ($10\,\text{k}\Omega$) | LOW ($0\,\text{V}$) | HIGH ($3.3\,\text{V}$) | Never leave floating; floating causes random boot to bootloader |
| **BOOT1 / PB2** | Internal Pull | Ignored on many STM32 | LOW for SRAM boot | Used on older STM32F103/F4 |
| **NRST** | Internal UP | HIGH ($3.3\,\text{V}$) | Pulsed LOW to reset | Connect $100\,\text{nF}$ filter cap to GND close to pin |
| **SWCLK** | Internal DOWN | SWD Clock | SWD Clock | Keep trace short; avoid routing next to noisy PWM |
| **SWDIO** | Internal UP | SWD Data | SWD Data | Bi-directional debug pin |
| **OSC_IN / OSC_OUT** | Crystal | $8\text{--}25\,\text{MHz}$ | Clock input | If using external oscillator, bypass OSC_OUT |

---

## 3. Raspberry Pi RP2040 Matrix

| Pin Group | Pins Involved | Permitted Function | Restricted Function |
| :--- | :--- | :--- | :--- |
| **QSPI Interface** | `QSPI_SD0` .. `SD3`, `QSPI_SS`, `QSPI_SCLK` | External Flash memory only | ⚠️ **Never connect general sensors, buttons or headers** |
| **RUN** | Pin 30 | Active-low system reset | Needs $10\,\text{k}\Omega$ pull-up to $3.3\,\text{V}$ |
| **ADC (GPIO26-29)** | GPIO 26, 27, 28, 29 | 12-bit ADC inputs or Digital GPIO | Max input voltage $3.3\,\text{V}$; use $A_{VDD}$ decoupling |
| **USB D+ / D-** | `USB_DP`, `USB_DM` | USB 1.1 / 2.0 Full Speed | Requires external $27\,\Omega \pm 1\%$ series resistors |

---
name: mcu-strapping-and-pinout
description: >-
  Microcontroller strapping pins, boot modes, and critical pinout verification.
  Use this skill when designing or reviewing pin assignments for microcontrollers
  including ESP32 series (ESP32, S2, S3, C3, C6), STM32 family (BOOT0/BOOT1, SWD),
  RP2040 (QSPI, RUN), and Raspberry Pi Pico, ensuring fail-safe boot and programming.
metadata:
  author: VLab Software
  version: 1.0.0
---

# MCU Strapping & Pinout Verification Skill

This skill prevents the most common hardware trap in embedded systems: **unintended strapping pin states** and **conflicted microcontroller pins** that cause MCUs to fail to boot, enter unexpected bootloader modes, or suffer latch-up.

## When to Run This Skill

- When selecting or assigning GPIOs for sensors, LEDs, buttons, and communication peripherals.
- When reviewing schematics containing ESP32, STM32, RP2040, or Nordic nRF microcontrollers.
- When an engineer reports an MCU that fails to execute flash firmware after PCB fabrication.

---

## Tool Integration Workflow (e.g. EasyEDA MCP)

When working with an active EDA session (such as `easyeda-pro` MCP):
1. **Identify MCU:** Call `easyeda_find_component` or search by part number prefix (`ESP32`, `STM32`, `RP2040`).
2. **Inspect Pin Connections:** Call `easyeda_get_component_pins` on the MCU symbol to map every physical pin to its connected net.
3. **Trace Strapping Nets:** Call `easyeda_trace_net` on all critical strapping pins to check for pull-up/pull-down resistors, external buttons, or peripheral loads.
4. **Inspect State at Reset:** Verify what logic level will be applied during power-up or while `RESET` is transitioning from LOW to HIGH.

---

## High-Risk Strapping Pin Rules by Family

```mermaid
flowchart TD
    MCU{"Identify MCU Family"}
    MCU -->|ESP32 Classic| E1["Audit GPIO0, GPIO2, GPIO12, GPIO15"]
    MCU -->|ESP32-S3| E2["Audit GPIO0, GPIO45, GPIO46"]
    MCU -->|ESP32-C3 / C6| E3["Audit GPIO8, GPIO9"]
    MCU -->|STM32| S1["Audit BOOT0 (Pull down 10k)"]
    MCU -->|RP2040| R1["Protect QSPI0-5, verify RUN pin pull-up"]
```

### 1. ESP32 Classic (ESP32-WROOM-32 / ESP32-WROVER)
- **GPIO0 (Boot Mode):**
  - High at reset $\rightarrow$ Normal SPI Boot from Flash.
  - Low at reset $\rightarrow$ Download Boot (UART flashing mode).
  - *Design Rule:* Must have external pull-up ($10\,\text{k}\Omega$ to $3.3\,\text{V}$) and optional button to GND. Never tie directly to low-impedance external load.
- **GPIO12 / MTDI (Flash Voltage Selection - CRITICAL!):**
  - High at reset $\rightarrow$ Sets flash internal LDO to $1.8\,\text{V}$.
  - Low at reset $\rightarrow$ Sets flash internal LDO to $3.3\,\text{V}$.
  - *Catastrophic Trap:* Most ESP32 modules use $3.3\,\text{V}$ flash. If GPIO12 is pulled HIGH by an external circuit or peripheral at boot, the internal regulator drops to $1.8\,\text{V}$, and the module **will permanently fail to boot (flash read brownout)**.
  - *Design Rule:* Leave floating or pull down. Never connect external pull-up to GPIO12!
- **GPIO2 (Download Mode & Boot Log):**
  - Must be left floating or pulled LOW for download mode to work reliably on original ESP32 revisions.
  - Connected to internal pull-down. Often drives user LED (active high).
- **GPIO15 (MTDO - Silent Boot):**
  - High at reset $\rightarrow$ Normal UART print. Low $\rightarrow$ Silent boot.
  - Connected to internal pull-up.

### 2. ESP32-S3
- **GPIO0:** Boot mode strap (High = Flash boot, Low = Download mode).
- **GPIO45 (VDD_SPI LDO):** Straps SPI flash voltage ($1.8\,\text{V}$ vs $3.3\,\text{V}$). Must remain LOW ($3.3\,\text{V}$) for standard modules.
- **GPIO46:** Boot mode strap (Must be LOW to boot into flash). Do not pull high!
- **USB D+/D- (GPIO19 / GPIO20):** Connect to internal USB Serial/JTAG controller. Route with $90\,\Omega$ differential impedance.

### 3. ESP32-C3 & ESP32-C6 (RISC-V)
- **GPIO9:** Boot mode pin. Pulled HIGH internally. Pull LOW during boot to enter download mode.
- **GPIO8:** Strapping pin for boot control. Must be HIGH to enter download mode when GPIO9 is LOW.

### 4. STM32 Family (Cortex-M0/M3/M4/M7)
- **BOOT0 Pin:**
  - `BOOT0 = LOW` (0V) $\rightarrow$ Boots from User Flash Memory (Standard operational mode).
  - `BOOT0 = HIGH` (3.3V) $\rightarrow$ Boots from System Memory (Internal ROM bootloader / DFU / UART flash).
  - *Design Rule:* Always include a $10\,\text{k}\Omega$ pull-down resistor to $GND$. If DFU flashing via USB is required, add a jumper/tactile button to $3.3\,\text{V}$.
- **NRST Pin:** Active-low reset pin. Keep trace short with $100\,\text{nF}$ capacitor close to MCU.

### 5. Raspberry Pi RP2040
- **QSPI Pins (QSPI_SD0..SD3, QSPI_SCLK, QSPI_SS):** Exclusively dedicated to external SPI NOR Flash. Do not route to general GPIO headers or sensors.
- **RUN Pin:** Active-low reset input. Connect $10\,\text{k}\Omega$ pull-up to $3.3\,\text{V}$ and optional push button to $GND$.
- **USB Data:** Integrated full-speed PHY. Always include external $27\,\Omega$ series resistors on `USB_DP` and `USB_DM` close to the RP2040.

---

## Detailed References

- [Complete MCU Strapping Pin Matrix](./references/mcu-pinout-matrix.md)
- [Schematic Review Skill](../schematic-review-audit/SKILL.md)

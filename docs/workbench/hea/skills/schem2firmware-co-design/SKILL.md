---
name: schem2firmware-co-design
description: >-
  Hardware-to-firmware co-design, Device Tree generation, pinout mapping, and peripheral initialization.
  Use this skill when converting schematic nets into firmware configurations: Zephyr RTOS app.overlay,
  Linux Device Tree (.dts), ESP-IDF sdkconfig / gpio_map.h, STM32CubeMX pinmux, or I2C/SPI peripheral addresses.
metadata:
  author: VLab Software
  version: 1.0.0
---

# Schematic-to-Firmware Co-Design Skill

This skill acts as the automated bridge between hardware schematics and embedded firmware. It maps schematic nets directly into concrete, production-grade firmware configuration files, eliminating manual pinout transposition bugs.

## When to Run This Skill

- When a schematic is finalized and firmware development begins.
- When generating Board Support Package (BSP) definitions, Device Tree overlays, or pin assignment headers.
- When validating I2C address maps to ensure zero address collisions between sensors.
- When generating:
  - **Zephyr RTOS:** `app.overlay` / `boards/<board>.dts`
  - **Embedded C:** `pin_definitions.h` / `hal_config.h`
  - **ESP-IDF:** `pin_config.h` & Kconfig defaults
  - **Linux / Embedded Linux:** `.dts` Device Tree source

---

## Tool Integration Workflow (e.g. EasyEDA MCP)

When working with an active EDA session (such as `easyeda-pro` MCP):
1. **Discover All MCU Connections:** Call `easyeda_get_component_pins` on the primary microcontroller symbol.
2. **Trace Peripherals:** For every connected net, call `easyeda_trace_net` to discover target ICs, sensors, switches, LEDs, and connectors.
3. **Extract Component Part Numbers:** Call `easyeda_list_schematic_components` to identify exact sensor MPNs (e.g. `BME280`, `LIS3DH`, `W25Q64JV`).
4. **I2C Address Resolution:** Cross-reference hardware pin strap configurations (e.g., `SDO` high or low) to calculate physical 7-bit I2C addresses.

---

## 4-Step Co-Design Protocol

```mermaid
flowchart TD
    F1["1. Net-to-Pin Mapping Matrix"] --> F2["2. Bus & Address Resolution (I2C/SPI)"]
    F2 --> F3["3. Peripheral Direction & Pull Modes"]
    F3 --> F4["4. Configuration Artifact Generation"]
```

### Step 1: Net-to-Pin Extraction Matrix
Construct an exhaustive mapping of every physical pin:
- Physical Pin Number
- Microcontroller Port/Pin Identifier (e.g., `GPIOA.5`, `GPIO21`)
- Net Name
- Target IC & Function (e.g., `U3.CS`, `STATUS_LED`, `USER_BTN`)

### Step 2: Bus Architecture & Address Verification
- **I2C Buses:**
  - Group all components sharing the same `SDA`/`SCL` lines.
  - Determine 7-bit address for each peripheral based on address strapping pins (`ADDR`, `SDO`, `SA0`).
  - Flag any address collision immediately as a **CRITICAL BLOCKER**.
- **SPI Buses:**
  - Group devices sharing `SCK`, `MOSI`, `MISO`.
  - Assign dedicated `CS` / `SS` GPIOs for each peripheral.

### Step 3: Direction, Voltage & Bias Determination
For each GPIO:
- Determine direction: `INPUT`, `OUTPUT`, `ANALOG_IN`, `PWM_OUT`.
- Determine default idle state: `ACTIVE_HIGH` (e.g., LED tied to ground with series resistor) vs `ACTIVE_LOW` (e.g., LED tied to $3.3\,\text{V}$).
- Determine internal pull requirement: `PULL_UP`, `PULL_DOWN`, or `FLOAT` (e.g., tactile switch connected to GND requires internal or external pull-up).

### Step 4: Firmware Code Generation
Generate the target firmware files formatted to industry conventions:
- **`pin_map.h`**: Clean C/C++ macro header with named defines.
- **Zephyr Device Tree (`app.overlay`)**: Nodes for `gpio_keys`, `leds`, `&i2c1`, `&spi1`.
- **Linux DTS**: Compatible strings, reg addresses, and interrupt pins (`interrupt-parent`).

---

## Detailed References

- [Firmware Bridge Templates (Zephyr, ESP-IDF, C Header, Linux DTS)](./references/firmware-bridge-templates.md)
- [MCU Strapping & Pinout Skill](../mcu-strapping-and-pinout/SKILL.md)

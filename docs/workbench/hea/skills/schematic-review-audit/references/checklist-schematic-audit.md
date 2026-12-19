# Schematic Audit Checklist & Common Circuit Traps

This reference provides a granular, tabular verification guide for schematic review.

---

## 1. Power Supply & Decoupling Checklist

| Check Item | Requirement | Common Failure Mode | Severity |
| :--- | :--- | :--- | :---: |
| **IC VDD Decoupling** | $100\,\text{nF}$ ceramic per $V_{DD}$ pin | High-frequency noise causes MCU resets and brownouts | 🔴 High |
| **Bulk Capacitance** | $\ge 10\,\mu\text{F}$ at each regulator output & power inlet | Voltage sag during Wi-Fi / cellular transmit bursts | 🔴 High |
| **LDO EN / SHDN Pin** | Tied to $V_{IN}$ or controlled via GPIO | Floating EN pin causes intermittent regulator shutdown | 🔴 High |
| **Analog Rail (AVDD/VREF)** | LC or RC filter isolated from noisy digital $V_{DD}$ | ADC readings fluctuate with digital MCU activity | 🟡 Medium |
| **Reverse Polarity** | Series Schottky or P-FET on battery/jack inputs | Accidental reverse polarity fries entire board | 🔴 High |
| **Inrush Current / Fuse** | PTC resettable fuse on $V_{BUS}$ / DC input | Short circuit destroys host USB port or power supply | 🟡 Medium |

---

## 2. Microcontroller & Digital Subsystem

| Check Item | Requirement | Common Failure Mode | Severity |
| :--- | :--- | :--- | :---: |
| **Reset Pull-Up** | $10\,\text{k}\Omega$ to $3.3\,\text{V}$ + $100\,\text{nF}$ to GND | MCU resets unexpectedly due to stray EMI coupling | 🔴 High |
| **Boot Strapping Pins** | Configured per datasheet default boot mode | MCU boots into wrong mode (ROM bootloader or JTAG) | 🔴 High |
| **Crystal Load Caps** | $C_L = 2 \times (C_{load} - C_{stray})$, typically $12\text{--}22\,\text{pF}$ | Oscillator fails to start or runs at wrong frequency | 🟡 Medium |
| **SWD / JTAG Header** | SWDIO, SWCLK, GND, and optional nRST exposed | Placa fabricated without programming access | 🔴 High |
| **Unused Logic Inputs** | Tied to $V_{DD}$ or $GND$ via resistor | Floating CMOS inputs oscillate, drawing heavy current | 🟡 Medium |
| **Unused Op-Amps** | Negative input tied to output, positive to mid-rail/GND | Rail-to-rail oscillation injects noise across power planes | 🟡 Medium |

---

## 3. Communication Interfaces Checklist

### I2C Bus Checklist
- [ ] Pull-up resistors present on both `SDA` and `SCL` ($2.2\,\text{k}\Omega\text{--}4.7\,\text{k}\Omega$).
- [ ] Only one pull-up set per physical I2C bus segment (avoid parallel pull-ups from multiple breakout boards yielding $< 1\,\text{k}\Omega$).
- [ ] Device addresses on the bus do not conflict.
- [ ] Bus voltage levels match across all devices (or level translators used).

### SPI Bus Checklist
- [ ] Dedicated `CS` (Chip Select) per peripheral, each pulled up ($10\,\text{k}\Omega$) to prevent bus contention.
- [ ] Series damping resistors ($22\text{--}33\,\Omega$) on `SCK` and `MOSI` lines if traces exceed $50\,\text{mm}$.
- [ ] Correct polarity for MISO/MOSI routing (MOSI to MOSI, MISO to MISO, unless peripheral uses SDI/SDO notation).

### UART Checklist
- [ ] Crossover connection verified: `TX` of transmitter connects to `RX` of receiver.
- [ ] If hardware flow control is used, verify `RTS` connects to `CTS`.
- [ ] Logic voltage matches ($3.3\,\text{V}$ vs $5\,\text{V}$ vs RS-232 true $\pm 12\,\text{V}$!).

---

## 4. Protection & Transients

| Interface | Protection Component | Placement Rule |
| :--- | :--- | :--- |
| **USB Type-C Connector** | $5.1\,\text{k}\Omega$ pull-down resistors on CC1 and CC2 | Mandatory for Sink devices to negotiate $5\,\text{V}$ from PD chargers |
| **USB Data Lines (D+/D-)** | Ultra-low capacitance ($< 1\,\text{pF}$) TVS diode array | Place immediately at connector pins before series resistors |
| **Relay / Solenoid Coils** | Fast recovery / Schottky diode anti-parallel with coil | Cathode to positive coil rail, anode to driver switch |
| **GPIO to External World** | Series $100\text{--}1\,\text{k}\Omega$ resistor + clamping TVS | Protects MCU from ESD discharges during handling |

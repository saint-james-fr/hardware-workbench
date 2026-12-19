# DFT Test Point Geometry, Fixture Coordinates & Netlist Format

This reference defines test point density guidelines, probe sizes, and automated fixture data export formats.

---

## 1. Pogo-Pin Probe Selection Matrix

| Center-to-Center Spacing | Pogo-Pin Receptacle Size | Probe Tip Style | Reliability / Lifecycle | Recommended Test Target |
| :--- | :--- | :--- | :---: | :--- |
| **$2.54\,\text{mm}$ ($100\,\text{mil}$)**| Size 100 ($1.37\,\text{mm}$ barrel) | Serrated / Crown / Spear | $> 500,000$ cycles | Standard $\varnothing 1.0\,\text{mm}$ flat test pads |
| **$1.91\,\text{mm}$ ($75\,\text{mil}$)** | Size 75 ($1.00\,\text{mm}$ barrel) | Crown / Chisel | $> 250,000$ cycles | Medium density boards |
| **$1.27\,\text{mm}$ ($50\,\text{mil}$)** | Size 50 ($0.68\,\text{mm}$ barrel) | Point / Spear | $> 100,000$ cycles | High density boards ($\varnothing 0.8\,\text{mm}$ pads) |
| **$< 1.00\,\text{mm}$** | Micro-probes | Needle point | Low ($< 25,000$ cycles) | Fragile, prone to bending. Avoid if possible! |

---

## 2. Minimum Test Point Coverage Checklist

To guarantee $100\%$ manufacturing defect detection:

- [ ] **All Power Rails:** Every independent power net (`VBUS`, `3V3`, `5V`, `1V8`, `VBAT`, `GND`) has a test point for short-circuit pre-power check.
- [ ] **Reset & Boot Pins:** Test points present on `NRST`, `BOOT0`, `GPIO0`.
- [ ] **Programming Interfaces:** Dedicated pads for SWD (`SWCLK`, `SWDIO`), UART (`TX`, `RX`), or JTAG.
- [ ] **Analog Sensing Nodes:** Battery divider tap, current shunt output, temperature sensors.
- [ ] **Clock & Critical Busses:** Low-capacitance test points on I2C `SDA`/`SCL` and SPI `CS` lines.

---

## 3. Pogo-Pin Test Fixture Export Format (`testpoints.csv`)

For CNC routing of acrylic/Bakelite fixture plates:

```csv
RefDes,NetName,X_mm,Y_mm,Layer,PadDiameter_mm,SignalType
TP1,VBUS,12.50,45.20,Bottom,1.00,Power
TP2,+3V3,15.20,45.20,Bottom,1.00,Power
TP3,GND,17.90,45.20,Bottom,1.00,Ground
TP4,MCU_NRST,22.10,30.40,Bottom,1.00,Control
TP5,UART_TX,25.40,30.40,Bottom,1.00,Digital
TP6,UART_RX,28.70,30.40,Bottom,1.00,Digital
```

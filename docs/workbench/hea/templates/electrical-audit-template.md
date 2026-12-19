# Schematic Electrical Audit Report

**Project Name:** {{PROJECT_NAME}}  
**Revision:** {{REVISION}}  
**Date:** {{DATE}}  
**Auditor:** Hardware Engineering Assistant (HEA)  
**Overall Status:** {{STATUS_BADGE}} <!-- 🟢 PASSED | 🟡 PASSED WITH WARNINGS | 🔴 FAILED -->

---

## 1. Executive Summary

| Category | Status | Notes |
| :--- | :---: | :--- |
| **Power Architecture & Rails** | {{POWER_STATUS}} | Rails inspected: {{POWER_RAILS_LIST}} |
| **Decoupling Capacitors** | {{DECOUPLING_STATUS}} | Total ICs checked: {{TOTAL_ICS}} |
| **MCU Boot & Strapping Pins** | {{STRAPPING_STATUS}} | MCUs inspected: {{MCU_LIST}} |
| **Communication Buses** | {{BUSES_STATUS}} | I2C, SPI, UART, USB verification |
| **Unconnected / Floating Pins** | {{UNCONNECTED_STATUS}} | Floating nets checked against intentional NC |
| **Protection & ESD** | {{PROTECTION_STATUS}} | TVS, fuse, reverse polarity checks |

---

## 2. Power Tree & Integrity Analysis

### Rail Inventory & Voltage Levels
| Rail Name | Target Voltage | Source / Regulator | Max Current Est. | Bulk Cap | Status |
| :--- | :--- | :--- | :--- | :--- | :---: |
| `{{RAIL_NAME}}` | {{VOLTAGE}} V | `{{REGULATOR_REF}}` | {{CURRENT}} mA | {{BULK_CAP}} | {{STATUS}} |

### Decoupling Audit by Integrated Circuit
| IC RefDes | Device Part Number | VDD Pins | Decoupling Assigned | Distance Constraint |
| :--- | :--- | :--- | :--- | :--- |
| `{{IC_REF}}` | `{{IC_MPN}}` | `{{PIN_LIST}}` | {{CAP_VALUES}} | $\le 3$ mm from pin |

---

## 3. Microcontroller Strapping & Reset Audit

### Strapping Pin Configuration
| MCU RefDes | Pin / GPIO | Default Function | Required Boot Level | Design Circuit | Risk Level |
| :--- | :--- | :--- | :--- | :--- | :---: |
| `{{MCU_REF}}` | `{{PIN_NAME}}` | {{FUNCTION}} | {{REQUIRED_LEVEL}} | {{CIRCUIT_SUMMARY}} | {{RISK}} |

### Reset & Programming Interface
- [ ] **Reset Pin RC:** Reset line features pull-up ($10\,\text{k}\Omega$) and filter capacitor ($100\,\text{nF}$) or dedicated supervisor.
- [ ] **Programming Header:** SWD / JTAG / UART pins accessible with ground reference.
- [ ] **Boot Toggle:** Tactile button or auto-reset DTR/RTS circuit present for firmware upload.

---

## 4. Signal Buses & Terminal Logic

### Bus Verification Table
| Bus / Signal | Net Name | Pull-Up / Termination | Series Resistors | Logic Voltage | Compliance |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **I2C SDA** | `{{SDA_NET}}` | {{SDA_PULLUP}} | {{SDA_SERIES}} | {{LOGIC_LEVEL}} V | {{STATUS}} |
| **I2C SCL** | `{{SCL_NET}}` | {{SCL_PULLUP}} | {{SCL_SERIES}} | {{LOGIC_LEVEL}} V | {{STATUS}} |
| **USB D+** | `{{USBD_P_NET}}` | None / Pull-up | {{DP_SERIES}} $\Omega$ | 3.3V | {{STATUS}} |
| **USB D-** | `{{USBD_N_NET}}` | None | {{DN_SERIES}} $\Omega$ | 3.3V | {{STATUS}} |

---

## 5. Floating Pins & ERC Anomalies

### Potentially Unintended Floating Pins
* `{{REFDES}}.{{PIN_NUMBER}}` (`{{PIN_NAME}}`): {{DESCRIPTION_AND_FIX}}

---

## 6. Recommendations & Action Plan

1. **[Priority 1 - Blocker]**: {{P1_ACTION}}
2. **[Priority 2 - Reliability]**: {{P2_ACTION}}
3. **[Priority 3 - Optimization]**: {{P3_ACTION}}

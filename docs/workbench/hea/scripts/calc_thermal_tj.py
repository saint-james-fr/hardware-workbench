#!/usr/bin/env python3
"""
Regulator & IC Junction Temperature (TJ) and Power Dissipation Evaluator.
Calculates linear power dissipation and evaluates thermal risk against package Theta_JA.
"""

import argparse

PACKAGE_THETA_JA = {
    "sot-23": 250.0,
    "sot-23-5": 220.0,
    "sot-89": 110.0,
    "sot-223": 80.0,
    "soic-8": 140.0,
    "soic-8-ep": 45.0,
    "dfn-8": 40.0,
    "qfn-16": 38.0,
    "to-252": 45.0,
    "to-220": 60.0
}


def evaluate_thermal(vin, vout, iout_amps, iq_ma=5.0, package="sot-223", ta=50.0):
    theta_ja = PACKAGE_THETA_JA.get(package.lower(), 80.0)
    iq_a = iq_ma / 1000.0

    pd = (vin - vout) * iout_amps + (vin * iq_a)
    tj = ta + (pd * theta_ja)

    return pd, tj, theta_ja


def main():
    parser = argparse.ArgumentParser(description="Linear Regulator Power Dissipation and Junction Temp Calculator")
    parser.add_argument("--vin", type=float, required=True, help="Input voltage in Volts")
    parser.add_argument("--vout", type=float, required=True, help="Output voltage in Volts")
    parser.add_argument("--iout", type=float, required=True, help="Output load current in Amperes")
    parser.add_argument("--iq", type=float, default=5.0, help="Quiescent current in mA (default: 5.0 mA)")
    parser.add_argument("--pkg", type=str, default="sot-223", choices=list(PACKAGE_THETA_JA.keys()), help="IC Package")
    parser.add_argument("--ta", type=float, default=50.0, help="Ambient temperature in °C (default: 50°C)")

    args = parser.parse_args()
    pd, tj, theta = evaluate_thermal(args.vin, args.vout, args.iout, args.iq, args.pkg, args.ta)

    print(f"=== Thermal & Power Dissipation Analysis ===")
    print(f"Voltage Drop:       {args.vin:.2f}V -> {args.vout:.2f}V (Delta: {args.vin - args.vout:.2f}V)")
    print(f"Load Current:       {args.iout * 1000:.1f} mA ({args.iout:.2f} A)")
    print(f"Package:            {args.pkg.upper()} (Theta_JA: {theta:.1f} °C/W)")
    print(f"Ambient Temp (TA):  {args.ta:.1f} °C")
    print(f"--------------------------------------------")
    print(f"Power Dissipation:  {pd:.2f} W")
    print(f"Junction Temp (TJ): {tj:.1f} °C")

    if tj >= 125.0:
        print(f"Status:             [CRITICAL FAIL] TJ exceeds 125°C! Thermal shutdown / destruction.")
        print(f"Fix:                MANDATORY: Switch to Buck Converter or increase copper heatsinking.")
    elif tj > 85.0:
        print(f"Status:             [WARNING] TJ exceeds 85°C reliable operating margin.")
        print(f"Fix:                Add thermal via array to ground plane or choose larger package.")
    else:
        print(f"Status:             [PASS] Safely below 85°C target limit.")


if __name__ == "__main__":
    main()

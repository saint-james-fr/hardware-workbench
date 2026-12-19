#!/usr/bin/env python3
"""
IPC-2152 PCB Trace Width and Current Capacity Calculator.
Calculates required trace width for external and internal layers given current and allowable temperature rise.
"""

import math
import argparse


def calc_trace_width(current_amps, delta_t_celsius=10.0, copper_oz=1.0, is_internal=False):
    """
    Calculates trace width based on IPC-2152 empirical formulas.
    Area (mils^2) = (Current / (k * (DeltaT ^ b))) ^ (1 / c)
    """
    if is_internal:
        k = 0.024
        b = 0.44
        c = 0.725
    else:
        k = 0.048
        b = 0.44
        c = 0.725

    area_mil2 = (current_amps / (k * (delta_t_celsius ** b))) ** (1.0 / c)
    thickness_mil = copper_oz * 1.378  # 1 oz = 1.378 mil ~ 35 um

    width_mil = area_mil2 / thickness_mil
    width_mm = width_mil * 0.0254

    return width_mm, width_mil, area_mil2


def main():
    parser = argparse.ArgumentParser(description="IPC-2152 PCB Trace Current Capacity & Width Calculator")
    parser.add_argument("-i", "--current", type=float, required=True, help="Current in Amperes")
    parser.add_argument("-dt", "--delta-t", type=float, default=10.0, help="Allowable temperature rise in °C (default: 10°C)")
    parser.add_argument("-oz", "--copper-oz", type=float, default=1.0, help="Copper weight in oz (default: 1.0 oz)")
    parser.add_argument("--internal", action="store_true", help="Set if routing on internal layer (4-layer core)")

    args = parser.parse_args()
    w_mm, w_mil, area = calc_trace_width(args.current, args.delta_t, args.copper_oz, args.internal)

    layer_type = "Internal Layer" if args.internal else "External Layer (Top/Bottom)"
    print(f"=== IPC-2152 Trace Width Calculation ===")
    print(f"Current Load:       {args.current:.2f} A")
    print(f"Allowable Temp Rise:{args.delta_t:.1f} °C")
    print(f"Copper Thickness:   {args.copper_oz:.1f} oz ({args.copper_oz * 35.0:.1f} um)")
    print(f"Layer Type:         {layer_type}")
    print(f"----------------------------------------")
    print(f"Required Width:     {w_mm:.3f} mm ({w_mil:.1f} mils)")
    print(f"Cross-Section Area: {area:.1f} mils²")
    if w_mm > 3.0:
        print(f"Recommendation:     [ADVISE] Width > 3mm. Consider polygon pour or busbar.")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
Coplanar Waveguide with Ground (CPWG) Impedance Calculator.
Uses standard conformal mapping approximations for characteristic impedance (Z0).
"""

import math
import sys
import argparse


def ellipk(k):
    """Complete elliptic integral of the first kind approximation."""
    if k >= 1.0:
        return float("inf")
    if k <= 0.0:
        return math.pi / 2.0
    # Arithmetic-Geometric Mean (AGM)
    a, b = 1.0, math.sqrt(1.0 - k * k)
    while abs(a - b) > 1e-12:
        a, b = (a + b) / 2.0, math.sqrt(a * b)
    return math.pi / (2.0 * a)


def calc_cpwg(w, s, h, er, t=0.035):
    """
    w: trace width (mm)
    s: gap to coplanar ground (mm)
    h: dielectric height to L2 ground (mm)
    er: relative permittivity (FR4 ~ 4.2 - 4.5)
    t: copper thickness (mm, 1oz = 0.035mm)
    """
    # Effective width and gap considering copper thickness t
    delta_w = (1.25 * t / math.pi) * (1.0 + math.log(4.0 * math.pi * w / t)) if t > 0 else 0
    w_eff = w + delta_w
    s_eff = max(s - delta_w, 0.01)

    a = w_eff / 2.0
    b = a + s_eff

    k1 = a / b
    k1_prime = math.sqrt(1.0 - k1 * k1)

    k2 = math.tanh(math.pi * a / (2.0 * h)) / math.tanh(math.pi * b / (2.0 * h))
    k2 = min(max(k2, 1e-6), 1.0 - 1e-6)
    k2_prime = math.sqrt(1.0 - k2 * k2)

    k_k1 = ellipk(k1) / ellipk(k1_prime)
    k_k2 = ellipk(k2) / ellipk(k2_prime)

    q = k_k2 / (k_k1 + k_k2)
    er_eff = 1.0 + q * (er - 1.0)

    c0 = 299792458.0  # Speed of light m/s
    mu0 = 4.0 * math.pi * 1e-7
    eps0 = 8.8541878128e-12

    z0 = (60.0 * math.pi / math.sqrt(er_eff)) / (k_k1 + k_k2)
    return z0, er_eff


def main():
    parser = argparse.ArgumentParser(description="Calculate CPWG Characteristic Impedance")
    parser.add_argument("-w", "--width", type=float, required=True, help="Trace width (mm)")
    parser.add_argument("-s", "--gap", type=float, required=True, help="Gap to ground (mm)")
    parser.add_argument("-H", "--height", type=float, required=True, help="Substrate height to ground (mm)")
    parser.add_argument("-e", "--er", type=float, default=4.3, help="Relative permittivity (default: 4.3 for FR4)")
    parser.add_argument("-t", "--copper", type=float, default=0.035, help="Copper thickness in mm (default: 0.035 for 1oz)")

    args = parser.parse_args()
    z0, er_eff = calc_cpwg(args.width, args.gap, args.height, args.er, args.copper)

    print(f"=== CPWG Impedance Calculation ===")
    print(f"Width (W):         {args.width:.3f} mm")
    print(f"Gap (G):           {args.gap:.3f} mm")
    print(f"Height (H):        {args.height:.3f} mm")
    print(f"Permittivity (Er): {args.er:.2f}")
    print(f"Copper Thickness:  {args.copper:.3f} mm")
    print(f"----------------------------------")
    print(f"Effective Er:      {er_eff:.2f}")
    print(f"Characteristic Z0: {z0:.2f} Ohms")
    if 45.0 <= z0 <= 55.0:
        print(f"Result:            [PASS] Matched for 50 Ohm RF system")
    else:
        print(f"Result:            [WARN] Outside 50 Ohm +/-10% target (Delta: {z0 - 50.0:+.1f} Ohms)")


if __name__ == "__main__":
    main()

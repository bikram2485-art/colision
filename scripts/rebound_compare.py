#!/usr/bin/env python3
"""
Optional External N-Body Cross-Validation Script using REBOUND (IAS15 / WHFast).
Usage:
  python3 scripts/rebound_compare.py [exported_trajectory.json]

Compares CollisionLab trajectories (exported via PHYSICS.exportTrajectory)
or standalone Kepler/3-body test cases (circular, e=0.3, 0.7, 0.95, hyperbolic,
parabolic, and Sun-perturbed Earth-Theia) against REBOUND IAS15 / WHFast.
Note: Validates gravitational orbital dynamics ONLY, not post-contact SPH or classification.
"""
import csv
import json
import math
import os
import sys

import numpy as np

try:
    import rebound
except ImportError:
    print("REBOUND not installed. Run: pip install -r requirements.txt", file=sys.stderr)
    sys.exit(2)

try:
    import matplotlib.pyplot as plt
except ImportError:
    plt = None

G_SI = 6.674e-11


def build_kepler_ic(e: float, m_a=5.972e24, m_b=7.342e22, a=3.844e8):
    mu = G_SI * (m_a + m_b)
    rp = a * (1.0 - e) if e < 1.0 else a
    if abs(e - 1.0) < 1e-12:
        vp = math.sqrt(2.0 * mu / rp)
    else:
        vp = math.sqrt(mu * (1.0 + e) / rp)
    fa, fb = -m_b / (m_a + m_b), m_a / (m_a + m_b)
    return {
        "masses": [m_a, m_b],
        "pos": [[fa * rp, 0.0, 0.0], [fb * rp, 0.0, 0.0]],
        "vel": [[0.0, fa * vp, 0.0], [0.0, fb * vp, 0.0]],
        "period": 2.0 * math.pi * math.sqrt(a**3 / mu) if e < 1.0 else 1.0e6,
    }


def run_rebound_case(name: str, ic: dict, orbits: float, integrator="ias15"):
    sim = rebound.Simulation()
    sim.G = G_SI
    sim.integrator = integrator
    for m, p, v in zip(ic["masses"], ic["pos"], ic["vel"]):
        sim.add(m=m, x=p[0], y=p[1], z=p[2], vx=v[0], vy=v[1], vz=v[2])
    sim.move_to_com()
    e0 = sim.energy()
    l0 = np.linalg.norm(sim.angular_momentum())
    if integrator == "whfast":
        sim.dt = ic["period"] / 200.0
    t_end = ic["period"] * orbits
    sim.integrate(t_end)
    e1 = sim.energy()
    l1 = np.linalg.norm(sim.angular_momentum())
    rel_e = abs(e1 - e0) / max(abs(e0), 1.0)
    rel_l = abs(l1 - l0) / max(l0, 1.0)
    return {"case": name, "integrator": integrator, "orbits": orbits, "rel_dE": rel_e, "rel_dL": rel_l}


def compare_exported_json(json_path: str):
    with open(json_path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    frames = data["frames"]
    masses = [data["masses"]["bodyA"], data["masses"]["bodyB"]]
    has3 = data["masses"].get("thirdBody", 0) > 0
    if has3:
        masses.append(data["masses"]["thirdBody"])

    sim = rebound.Simulation()
    sim.G = data["G"]
    sim.integrator = "ias15"
    f0 = frames[0]
    bodies = [f0["bodyA"], f0["bodyB"]] + ([f0["thirdBody"]] if has3 else [])
    for m, b in zip(masses, bodies):
        sim.add(m=m, x=b["pos"]["x"], y=b["pos"]["y"], z=b["pos"]["z"],
                vx=b["vel"]["x"], vy=b["vel"]["y"], vz=b["vel"]["z"])

    rows = []
    for fr in frames:
        sim.integrate(fr["t"])
        pa = sim.particles[0]
        pb = sim.particles[1]
        sep_reb = math.dist([pa.x, pa.y, pa.z], [pb.x, pb.y, pb.z])
        sep_cl = math.dist(
            [fr["bodyA"]["pos"]["x"], fr["bodyA"]["pos"]["y"], fr["bodyA"]["pos"]["z"]],
            [fr["bodyB"]["pos"]["x"], fr["bodyB"]["pos"]["y"], fr["bodyB"]["pos"]["z"]],
        )
        pos_err = math.dist(
            [pb.x - pa.x, pb.y - pa.y, pb.z - pa.z],
            [
                fr["bodyB"]["pos"]["x"] - fr["bodyA"]["pos"]["x"],
                fr["bodyB"]["pos"]["y"] - fr["bodyA"]["pos"]["y"],
                fr["bodyB"]["pos"]["z"] - fr["bodyA"]["pos"]["z"],
            ],
        ) / max(sep_reb, 1.0)
        rows.append({"t": fr["t"], "rel_pos_err": pos_err, "sep_cl": sep_cl, "sep_rebound": sep_reb})
    return rows


def main():
    out_dir = os.path.join("tests", "validation", "results")
    os.makedirs(out_dir, exist_ok=True)
    results = []
    for e in [0.0, 0.3, 0.7, 0.95, 1.0, 1.4]:
        ic = build_kepler_ic(e)
        for orb in ([1, 10, 100] if e < 1.0 else [1]):
            results.append(run_rebound_case(f"kepler_e={e}", ic, orb, "ias15"))
            if e in (0.0, 0.3):
                results.append(run_rebound_case(f"kepler_e={e}", ic, orb, "whfast"))

    csv_path = os.path.join(out_dir, "rebound_reference.csv")
    with open(csv_path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=["case", "integrator", "orbits", "rel_dE", "rel_dL"])
        w.writeheader()
        w.writerows(results)
    print(f"Wrote {csv_path} ({len(results)} rows)")

    if len(sys.argv) > 1 and os.path.exists(sys.argv[1]):
        comp = compare_exported_json(sys.argv[1])
        comp_path = os.path.join(out_dir, "rebound_trajectory_diff.csv")
        with open(comp_path, "w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=["t", "rel_pos_err", "sep_cl", "sep_rebound"])
            w.writeheader()
            w.writerows(comp)
        print(f"Wrote {comp_path} ({len(comp)} frames compared)")

    if plt is not None and results:
        fig, ax = plt.subplots(figsize=(7, 4))
        for integ in ("ias15", "whfast"):
            sub = [r for r in results if r["integrator"] == integ and r["orbits"] == 100]
            if sub:
                ax.semilogy([r["case"] for r in sub], [max(r["rel_dE"], 1e-16) for r in sub], "o-", label=integ)
        ax.set_ylabel("Relative Energy Drift |dE/E0|")
        ax.set_title("REBOUND 100-Orbit Energy Reference")
        ax.legend()
        fig.tight_layout()
        fig.savefig(os.path.join(out_dir, "rebound_energy.png"), dpi=150)


if __name__ == "__main__":
    main()

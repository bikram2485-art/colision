# CollisionLab — Claims-to-Evidence Matrix

| Document / Location | Claim Summary | Evidence / Test / Source | Status | Corrected / Nuanced Wording (if needed) |
|---|---|---|---|---|
| `README.md` / `index.html` | Gravity-regime Leinhardt–Stewart (2012) scaling (`c*=1.9, mu_bar=0.36, rho1=1000`) | `phase4-scaling`, `phase6-constants-audit`, `[LS12]` | Verified | Accurate; opt-in `BA99_BASALT` strength and `KG10` hit-and-run now available separately |
| `README.md` / `index.html` | 3D/2D Velocity Verlet + Time-Symmetric Adaptive Verlet (`G=6.674e-11`) | `phase1`, `phase2`, `phase9`, `phase11`, `[HM95]` | Verified | Verified against analytic Kepler (`100+` orbits); `rebound_compare.py` provides optional IAS15 cross-check |
| `README.md` / `index.html` | `1.8 x Q'*_RD` (`Super-catastrophic disruption`) | `phase4`, `phase6-constants-audit`, `[LS12 Eq. 44]` | Verified | Explicitly clarified: marks `M_lr/M_tot <= 0.10` fragmentation break, NOT thermodynamic vaporization |
| `README.md` / `index.html` | Boundary-margin classifier confidence (`50%-95%`) | `phase4`, `phase7-classifier-metrics` | Partially verified | Explicitly labelled **uncalibrated boundary-margin heuristic**; superseded by opt-in seeded MC `computeOutcomeStability` (also uncalibrated until benchmarked) |
| `README.md` / `index.html` | Post-contact cubic-spline SPH with barotropic+ideal EOS | `phase3`, `phase8-sph-convergence` | Partially verified | Numerically consistent (`worker === CPU`), but fixed `h`, `c0 = 0.85 v_esc` softening & `N>1000` monopole distort shock jumps & disk tides |
| `index.html` (`PARTICLES`) | Opt-in Tillotson EOS | `phase10-material-eos-shocks`, `[BR13][TI62]` | Partially verified | Confirmed & enabled for **Iron only**; Granite, Basalt, and Ice remain **BLOCKED** pending human verification (`[verify]`) |
| `index.html` (`PHYSICS`) | Planar Hugoniot shock & 46 GPa melt diagnostic | `phase10-material-eos-shocks`, `[MA80][PI97]` | Partially verified | Analytical 1D impedance diagnostic only; does not feed back into SPH |
| `benchmarks.json` | 14 literature benchmark scenarios | `phase6-literature-benchmarks`, `VERIFY_CHECKLIST.md` | Unverified (pending human review) | Marked `SKIPPED-UNVERIFIED` until human verifies tables and flips `verified_by_human: true` |
| `index.html` | Spin-dependent `Q'*_RD` & full `M-ANEOS` | `phase6-literature-benchmarks`, `phase10` | Out of scope | Explicitly excluded and documented in scope notes |
| `index.html` | Calibrated ML / planetary core-mantle chemistry | `phase6`, `README.md` | Out of scope | Explicitly excluded |

## Scientific Identity Statement

- **One-sentence**: CollisionLab is an educational and exploratory interactive planetary collision simulator coupling 2-body/3-body Velocity Verlet orbital dynamics with Leinhardt–Stewart (2012) fragmentation scaling, rule-based regime classification, and a simplified self-gravitating SPH solver.
- **One-paragraph**: Scientifically, CollisionLab accurately solves the classical few-body Newtonian encounter problem and faithfully implements the gravity-regime Leinhardt–Stewart (2012) disruption scaling law alongside opt-in Benz & Asphaug (1999) basalt strength, Kokubo & Genda (2010) hit-and-run boundaries, and confirmed Iron Tillotson thermodynamics. Its default post-contact SPH engine preserves mass, linear momentum, and explicit radiative energy accounting with deterministic Worker/CPU parity, while intentionally trading adaptive smoothing lengths, multi-phase `M-ANEOS` tables, and `N > 1000` multipole tree gravity for browser responsiveness; consequently, N-body trajectories and scaling transitions are quantitatively verified, whereas post-impact disk masses, shock pressures, and compositional/melt metrics remain qualitative approximations unless calibrated per regime.

## Ten Hardest Skeptical Peer-Reviewer Questions

1. **Why trust `N > 1000` particle simulations using a single COM monopole?** You shouldn't for asymmetric tidal stripping: `phase8` quantifies median/p95/p99 force errors vs direct summation at `N=1500` and reveals the discrepancy across `N=1000` vs `1001`.
2. **Does `c0 = 0.85 v_esc` make planets artificially compressible compared to solid silicates?** Yes: planetary sound speeds near zero pressure are ~4–6 km/s independent of planet size, whereas giant-impact SPH softens bulk modulus on small bodies; `phase10` shows planar Hugoniot shock pressures exceed simplified SPH pressures accordingly.
3. **Why mark Granite, Basalt, and Water Ice Tillotson EOS `BLOCKED`?** Part A revealed unit-scaling conflicts (`1.8e10` vs `1.8e11 Pa`) and `alpha/beta` conflicts across secondary summaries; per the evidence gate, disabled parameters stay closed until human table confirmation.
4. **Why is your Sod shock tube error larger than adaptive-`h` SPH codes?** `_stepKernel` uses uniform fixed `h`, introducing smoothing and pressure blips across an 8:1 density jump.
5. **Can CollisionLab distinguish Mercury mantle stripping vs core retention?** No: bulk particle `matId` layers track geometry qualitatively, not silicate-vs-Fe phase partitioning or chemical equilibration.
6. **Is "Outcome Stability" calibrated probability?** No (`calibratedProbability: false`); it measures boundary sensitivity under assumed input priors, not frequentist empirical calibration (`Brier/ECE`).
7. **Why does "Super-catastrophic" trigger below silica vaporization energy?** `1.8 * Q'*_RD` is LS12's `M_lr <= 10%` fragmentation break; README & tests explicitly separate it from `~12 MJ/kg` thermodynamic vaporization.
8. **Does Velocity Verlet stay symplectic under adaptive `dt`?** No; standard adaptive `dt` breaks time-reversibility and exhibits secular energy drift, which is why opt-in Hut–Makino–McMillan (1995) symmetric adaptive iteration is included and tested in `phase11`.
9. **Are the 14 literature benchmark rows already validated?** No (`0/14 verified_by_human` at generation time); the harness treats them strictly as `SKIPPED-UNVERIFIED` until human sign-off.
10. **What does REBOUND validate vs not validate?** `scripts/rebound_compare.py` cross-validates orbital dynamics (Kepler + 3-body) only; it does not validate SPH hydrodynamics or LS12 outcome labels.

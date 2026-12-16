# CollisionLab — Verification & Validation Report

*Generated automatically by `scripts/make-validation-report.mjs` on 2026-12-16T13:14:58.572Z.*

## 1. Scientific Purpose & Model Scope

CollisionLab is an interactive, browser-based educational and exploratory planetary collision simulator combining:
- 3D/2D fixed/adaptive and time-symmetric adaptive Velocity Verlet orbital mechanics (`G = 6.674e-11`);
- Gravity-regime Leinhardt & Stewart (2012) scaling (`c* = 1.9`, `mu_bar = 0.36`, `rho_1 = 1000 kg/m^3`), plus **opt-in** BA99 basalt strength, Kokubo & Genda (2010) hit-and-run curve, and `fluid/rigid/auto` Roche modes;
- A 14-outcome swap-invariant rule classifier with Monte-Carlo input-uncertainty **Outcome Stability** (`computeOutcomeStability`, uncalibrated);
- A closure-free Float64-internal cubic-spline SPH post-contact solver with cold-barotropic + ideal-gas EOS (and **opt-in** confirmed Iron Tillotson EOS), radiative cooling, pairwise gravity for `N <= 1000`, and exact-gradient COM monopole gravity for `N > 1000`.

## 2. Environment & Reproducibility Provenance

- **Node.js**: `v22.24.0`
- **Platform / Arch**: `linux-4.19.0-gvisor` / `x64`
- **CPU**: unknown (4 cores)
- **Reproduction**: `npm run validate && npm run validate:all`
- **Optional External N-Body Check**: `python3 scripts/rebound_compare.py` (requires `pip install -r requirements.txt`)

## 3. Suite Summary from Recorded JSON Results

| Suite JSON | Pass | Fail | Info | Skip/Blocked |
|---|---:|---:|---:|---:|
| `phase10-material-eos-shocks` | 3 | 0 | 5 | 3 |
| `phase11-convergence-determinism` | 3 | 0 | 0 | 0 |
| `phase6-constants-audit` | 10 | 0 | 4 | 3 |
| `phase6-literature-benchmarks` | 9 | 0 | 0 | 14 |
| `phase7-classifier-metrics` | 3 | 0 | 0 | 1 |
| `phase8-sph-convergence` | 3 | 0 | 1 | 0 |
| `phase9-orbital-kepler-rebound` | 5 | 0 | 0 | 0 |

## 4. Literature Benchmark Verification Status

- **Total rows in `benchmarks.json`**: 14
- **Verified by human**: 0
- **Pending verification / `[verify]`**: 14 (see `tests/validation/data/VERIFY_CHECKLIST.md`)

## 5. SPH Analytic Tests & Monopole Gravity Diagnostics

- **2D Sod Shock Tube** (fixed-h): `N=724`, `L1(rho)=0.0452`, `L1(P)=0.0538` — Fixed smoothing length h causes contact-discontinuity smoothing/blip at 8:1 density jump vs adaptive-h SPH [SP10][PR12].
- **3D Sedov-Taylor** (`gamma=5/3`, `beta=1.1517`): `R_sim=0.844` vs `R_exact=0.757` (relErr=11.5%).
- **3D Lane-Emden `n=1`**: `v_rms / v_esc = 4.6%` over `2 t_dyn`.
- **Monopole vs Pairwise at N=1500**: force error median `62.8%`, p95 `541.2%`, p99 `1068.9%`.

## 6. Morris Sensitivity Ranking (`earth_theia` Remnant Mass)

| Factor | `mu*` (Remnant sensitivity) | `sigma` (Nonlinearity/Interaction) |
|---|---:|---:|
| `angleDeg` | 0.0158 | 0.0047 |
| `massB_frac` | 0.0079 | 0.0042 |
| `radiusB_km` | 0.0024 | 0.0014 |
| `vInfKms` | 0.0014 | 0.0010 |
| `massA_scale` | 0.0002 | 0.0002 |

## 7. Validity Envelope & Scope Exclusions

| Axis | Trustworthy Envelope (Numerical/Gravity) | Illustrative / Scope Excluded |
|---|---|---|
| Body Radius / Mass | Gravity-dominated planets (`R >= 100 km`); opt-in BA99 basalt `R >= 10 m` | Icy small bodies (`[verify]` BA99 ice); porous/rubble friction & spin strength |
| Velocity & Relativistic | Non-relativistic (`v < 300 km/s`); orbital Verlet well-resolved up to `100+` orbits | Hyper-velocity relativistic collisions; shock Hugoniot EOS of silicate/ice (`BLOCKED`) |
| Post-Impact Hydrodynamics | Qualitative bulk momentum/remnant bins (`N <= 1000` exact pairwise gravity) | Quantitative `N > 1000` secondary clump tides (monopole), thermodynamic vapor fraction (`M-ANEOS`), core-mantle chemistry |
| Classifier Confidence | Input-uncertainty stability (`computeOutcomeStability`) | Calibrated real-world outcome probabilities |

## 8. Primary Source Bibliography (Part A Dossier)

- **[LS12]** Leinhardt, Z. M. & Stewart, S. T. (2012), *ApJ* 745:79, arXiv:1106.6084
- **[KG10]** Kokubo, E. & Genda, H. (2010), *ApJL* 714:L21, arXiv:1003.3095
- **[BA99]** Benz, W. & Asphaug, E. (1999), *Icarus* 142:5–20
- **[CA04]** Canup, R. M. (2004), *Icarus* 168:433–456
- **[CS12]** Cuk, M. & Stewart, S. T. (2012), *Science* 338:1047–1052
- **[BE07]** Benz, W., Anic, A., Horner, J. & Whitby, J. A. (2007), *SSR* 132:189–202
- **[TI62] / [BR13]** Tillotson, J. H. (1962), GA-3216; Brundage, A. L. (2013), SAND2013-8824C
- **[HM95]** Hut, P., Makino, J. & McMillan, S. (1995), *ApJL* 443:L93–L96
- **[MO92] / [SP10] / [PR12]** Monaghan (1992); Springel (2010); Price (2012)
- **[HO06]** Holsapple, K. A. & Michel, P. (2006), *Icarus* 183:331–348

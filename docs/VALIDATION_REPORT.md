# CollisionLab — Verification & Validation Report

*Generated automatically by `scripts/make-validation-report.mjs` on 2026-12-17T14:52:50.103Z.*

## 1. Scientific Purpose & Model Scope

CollisionLab is an interactive, browser-based educational and exploratory planetary collision simulator combining:
- 3D/2D fixed/adaptive and time-symmetric adaptive Velocity Verlet orbital mechanics (`G = 6.674e-11`);
- Gravity-regime Leinhardt & Stewart (2012) scaling (`c* = 1.9`, `mu_bar = 0.36`, `rho_1 = 1000 kg/m^3`), plus **opt-in** BA99 basalt strength, Kokubo & Genda (2010) hit-and-run curve, and `fluid/rigid/auto` Roche modes;
- A 14-outcome swap-invariant rule classifier with Monte-Carlo input-uncertainty **Outcome Stability** (`computeOutcomeStability`, uncalibrated);
- A closure-free Float64-internal cubic-spline SPH post-contact solver with adaptive per-particle smoothing lengths (`~50` neighbors 3D), Balsara switch + Morris–Monaghan (1997) time-dependent artificial viscosity, default **Tillotson EOS** (iron, granite, basalt, ice) + ideal-gas H–He (with simplified barotropic fallback), differentiated hydrostatically relaxed bodies, opacity-limited radiative cooling, pairwise Plummer gravity for `N <= 1000`, and a **Barnes–Hut octree** (`theta = 0.6`, quadrupole moments, residual force/torque removal) for `N > 1000`, handing off bound debris after the shock phase to a rigid-core N-body fast-forward stage.

## 2. Environment & Reproducibility Provenance

- **Node.js**: `v22.24.0`
- **Platform / Arch**: `linux-4.19.0-gvisor` / `x64`
- **CPU**: unknown (4 cores)
- **Reproduction**: `npm run validate && npm run validate:all`
- **Optional External N-Body Check**: `python3 scripts/rebound_compare.py` (requires `pip install -r requirements.txt`)

## 3. Suite Summary from Recorded JSON Results

| Suite JSON | Pass | Fail | Info | Skip/Blocked |
|---|---:|---:|---:|---:|
| `phase10-material-eos-shocks` | 7 | 0 | 5 | 0 |
| `phase11-convergence-determinism` | 3 | 0 | 0 | 0 |
| `phase12-tree-disk-and-eos` | 12 | 0 | 0 | 0 |
| `phase6-constants-audit` | 13 | 0 | 4 | 0 |
| `phase6-literature-benchmarks` | 9 | 0 | 0 | 14 |
| `phase7-classifier-metrics` | 3 | 0 | 0 | 1 |
| `phase8-sph-convergence` | 4 | 0 | 0 | 0 |
| `phase9-orbital-kepler-rebound` | 5 | 0 | 0 | 0 |

## 4. Literature Benchmark Verification Status

- **Total rows in `benchmarks.json`**: 14
- **Audited against open-access primary full text (arXiv)**: 8
- **Abstract-only / Not-verified (paywalled or unretrieved, flagged `[verify]`)**: 6
- **Verified by human sign-off (`verified_by_human: true`)**: 0
- **Pending human sign-off**: 14 (see `tests/validation/data/VERIFY_CHECKLIST.md`)

## 5. SPH Analytic Tests & Barnes–Hut Gravity Diagnostics

- **2D Sod Shock Tube** (fixed-h): `N=724`, `L1(rho)=0.0452`, `L1(P)=0.0538` — Fixed smoothing length h causes contact-discontinuity smoothing/blip at 8:1 density jump vs adaptive-h SPH [SP10][PR12].
- **3D Sedov-Taylor** (`gamma=5/3`, `beta=1.1517`): `R_sim=0.844` vs `R_exact=0.757` (relErr=11.5%).
- **3D Lane-Emden `n=1`**: `v_rms / v_esc = 4.6%` over `2 t_dyn`.
- **Barnes–Hut (`theta=0.6`, quadrupole) vs Pairwise at N=1500**: RMS `0.514%`, median `0.495%`, p95 `0.723%`, p99 `0.851%`.

## 5b. Barnes–Hut, Adaptive-h, Tillotson EOS & Disk/Moon Suite (Phase 12)

- **Octree (`N=1200, theta=0.6`)**: quadrupole RMS `0.127%` vs monopole `0.663%`, potential err `0.0033%`.
- **Earth–Theia (`N=1500`, `39.0 h`)**: `M_lr=96.68%`, `M_disk=0.42 M_L` (inner `0.10%` / outer `0.40%`), `M_moon,est=0.35 M_L`, `Fe=13.3%`, `a_R=2.78 R_E`, status=`protolunar_disk`, `dP=0.00000%`, `dL=0.00000%`, `dE=0.084%`.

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
| Body Radius / Mass | Gravity-dominated planets (`R >= 100 km`); opt-in BA99 basalt `R >= 10 m` | Icy small bodies (BA99 ice Table 3 verified, not enabled in `PHYSICS`); porous/rubble friction & spin strength |
| Velocity & Relativistic | Non-relativistic (`v < 300 km/s`); orbital Verlet well-resolved up to `100+` orbits | Hyper-velocity relativistic collisions; full tabular `M-ANEOS` phase curves (Tillotson used instead) |
| Post-Impact Hydrodynamics | Qualitative-to-semi-quantitative momentum, disk & clump dynamics (`N <= 1000` pairwise; `N > 1000` Barnes–Hut `theta = 0.6` quadrupole; Tillotson EOS) | High-resolution (`10^5–10^6`) disk circularization & inner-disk viscosity, `M-ANEOS` thermodynamic vapor entropy, chemical/isotopic equilibration |
| Classifier Confidence | Input-uncertainty stability (`computeOutcomeStability`) | Calibrated real-world outcome probabilities |

## 8. Primary Source Bibliography (Part A & Phase 1.5 Audit)

- **[LS12]** Leinhardt, Z. M. & Stewart, S. T. (2012), *ApJ* 745:79, arXiv:1106.6084
- **[KG10]** Kokubo, E. & Genda, H. (2010), *ApJL* 714:L21, arXiv:1003.4384
- **[BA99]** Benz, W. & Asphaug, E. (1999), *Icarus* 142:5–20
- **[CA04]** Canup, R. M. (2004), *Icarus* 168:433–456
- **[CS12]** Cuk, M. & Stewart, S. T. (2012), *Science* 338:1047–1052
- **[BE07]** Benz, W., Anic, A., Horner, J. & Whitby, J. A. (2007), *SSR* 132:189–202
- **[TI62] / [BR13] / [RE17]** Tillotson, J. H. (1962), GA-3216; Brundage, A. L. (2013), SAND2013-8824C; Reinhardt, C. & Stadel, J. (2017), *MNRAS* 467:4252, arXiv:1701.08296
- **[ICS97]** Ida, S., Canup, R. M. & Stewart, G. R. (1997), *Nature* 389:353–357
- **[MM97]** Morris, J. P. & Monaghan, J. J. (1997), *J. Comput. Phys.* 136:41–50
- **[BH86]** Barnes, J. & Hut, P. (1986), *Nature* 324:446–449
- **[HM95]** Hut, P., Makino, J. & McMillan, S. (1995), *ApJL* 443:L93–L96
- **[MO92] / [SP10] / [PR12]** Monaghan (1992); Springel (2010); Price (2012)
- **[HO06]** Holsapple, K. A. & Michel, P. (2006), *Icarus* 183:331–348

# CollisionLab — Planetary Collision Prediction & Simulation

CollisionLab is a browser-only, single-file (`index.html`) planetary collision simulator combining a 3D Velocity Verlet orbital integrator (standard adaptive or time-symmetric adaptive), gravity-regime Leinhardt–Stewart (2012) scaling, fluid/rigid Roche-limit diagnostics, a 14-outcome rule-based classifier, and a simplified Smoothed Particle Hydrodynamics (SPH) Web Worker.

> **Scope note:** CollisionLab is an educational and exploratory numerical simulator—it does **not** include a trained machine-learning model, a material-strength regime, or a tabular thermodynamic equation of state (e.g., M-ANEOS/Tillotson).

## Features & Numerical Models

- **N-Body Orbital Integration (`PHYSICS`)**:
  - 3D/2D Velocity Verlet solver in SI units (`G = 6.674e-11`), with 6 astrophysical presets, interactive slingshot aiming, and optional third-body (Sun/Jupiter) softened perturbations (pre-contact only).
  - Selectable **Adaptive** or **Time-Symmetric Adaptive** Velocity Verlet (Hut, Makino & McMillan 1995 midpoint-`dt` iteration to suppress secular energy drift on multi-orbit runs).
  - Cubic Hermite periapsis continuous collision detection (CCD) with 36-step contact bisection, interior Roche-breach CCD, `ConservationLedger` tracking, and scale-normalized energy error (`ΔE/E_scale`) safe on parabolic ($E_0 = 0$) orbits.
- **Scaling Laws & 14-Outcome Rule Classifier (`PHYSICS.computeLS12Scaling`, `CLASSIFIER`)**:
  - Gravity-regime Leinhardt & Stewart (2012) disruption threshold with unequal-mass correction, spherical-cap interacting mass fraction $\alpha(b)$, oblique $Q_{RD}^{\prime *}(b)$ recomputed at actual contact `bActual`, interacting mutual escape velocity $v'_{\text{esc}}$, and universal remnant-mass law ($c^* = 1.9$, $\bar{\mu} = 0.36$, $\rho_1 = 1000\ \text{kg m}^{-3}$).
  - Fluid Roche limit (`2.44`) plus rigid-body diagnostic (`1.26`), recomputing effective bulk density $\rho = M / (\frac{4}{3}\pi R^3)$ whenever `manualRadius` is enabled.
  - 14 reachable, $A \leftrightarrow B$ swap-invariant outcome rules with an **uncalibrated boundary-margin score** (`50%` on active threshold edges, asymptotically approaching `95%` deep inside a regime—not a calibrated probability).
- **Post-Impact SPH Web Worker (`PARTICLES`)**:
  - Shared closure-free Float64-internal `_stepKernel` (bit-identical between Web Worker and CPU fallback), Monaghan cubic-spline kernel, artificial shock viscosity, Monaghan viscous CFL substepping, two-term cold-barotropic + ideal-gas thermal EOS, and exact radiative cooling sink accounting.
  - Direct pairwise Plummer gravity for $N \le 1000$ and exact-gradient COM monopole gravity for $N > 1000$ (note: default UI resolutions of `1.5k / 3k / 5k` use the $O(N)$ monopole regime).
  - Exact $3 \times 3$ discrete inertia-tensor spin solve at spawn, primary-core-anchored settlement classification (primary/secondary remnants, bound orbiting disk, escaped mass), and mass/momentum-preserving `downsample()`.
- **Visualization & Controls (`RENDERER`, `CAMERA`, `UI`)**:
  - Procedural Three.js `r147` WebGL rendering with automatic 2D Canvas fallback, timeline snapshot ring buffer (`MAX_SNAPSHOTS = 500`), Web Audio synthesis, Reduce Motion support, and keyboard shortcuts.

## Known Simplifications & Limitations

- **Gravity-regime scaling only**: No tensile/material-strength regime, spin-dependent $Q_{RD}^{\prime *}$, or Kokubo & Genda (2010) hit-and-run curve; the grazing boundary uses $v_{\text{imp}} \ge v'_{\text{esc}}$.
- **No vaporization phase curve**: The `1.8 × Q*'_RD` threshold (`Super-catastrophic disruption`) marks the LS12 mass-fragmentation break ($M_{\text{lr}}/M_{\text{tot}} \le 10\%$), **not** thermodynamic vaporization (~12 MJ/kg for silicates); an analytical 1D planar Hugoniot shock and incipient-melt diagnostic (`PHYSICS.computePlanarImpedanceShock`, 46 GPa threshold) is available diagnostically.
- **Opt-in research-extension modes (off by default)**: `strengthModel` (`'ba99_basalt_3kms' | 'ba99_basalt_5kms'`), `hitAndRunModel: 'kokubo2010'`, `rocheMode` (`'fluid' | 'rigid' | 'auto'`), `CLASSIFIER.computeOutcomeStability` (Monte-Carlo outcome stability under input uncertainty; uncalibrated), `PHYSICS.exportTrajectory`, and `PARTICLES.eosMode = 'tillotson'` (confirmed for **Iron only**; Granite/Basalt/Ice remain `BLOCKED` pending human table confirmation).
- **Universal $M_{\text{lr}}/M_{\text{tot}}$ applicability**: `ls12RemnantApplicable` is `false` for `hit_and_run` and `flyby` encounters where the projectile escapes without merging.
- **Post-impact third-body exclusion**: `PARTICLES` integrates the isolated two-body subsystem after contact (`ConservationLedger` flags `excludesThirdBody: true`).
- **`flybyFactor` geometry**: At `90°`, preset flybys scale specific angular momentum $L$ rather than periapsis $r_p$ directly; `metrics.expectedPeriapsis` and the *Predicted Closest Approach* card show the exact resulting $r_p$.
- **Comparator composition hints**: `CLASSIFIER.compareWithParticles` reports both a display `simOutcomeLabel` (which maps shared mass bins onto composition-specific subclasses) and a strictly rule-independent `independentSimId` (surfaced in the UI as `pure bins: ...` when a hint is applied).

## Development & Verification

```bash
# Start development server on port 3000
npm run dev

# Type-check project configuration
npm run lint

# Run fast security & core physics regression test suite
npm test

# Run baseline security + 5-phase V&V validation suite (36 tests)
npm run validate

# Run full validation pipeline + UQ + convergence + regime map + report
npm run validate:all

# Regenerate docs/VALIDATION_REPORT.md from tests/validation/results/*.json
npm run report:validation

# Optional external N-body cross-check (requires pip install -r requirements.txt)
python3 scripts/rebound_compare.py

# Build production bundle into dist/
npm run build
```

Validation suites under `tests/validation/`:
1. `phase1-conservation.test.mjs` — Energy, linear/angular momentum (incl. third-body torque identity), mass closure, and `ConservationLedger`.
2. `phase2-orbital-and-integrator.test.mjs` — Kepler laws, scattering, contact bisection, symmetric vs asymmetric adaptive Verlet, 3-body stability, and Roche metrics.
3. `phase3-particles-sph.test.mjs` — Cubic-spline kernel, spawn spin/inertia, Worker/CPU bit-parity, hydro shock/expansion, preset energy/momentum budgets, monopole scaling, and `NaN`/`Inf` rejection.
4. `phase4-scaling-and-classifier.test.mjs` — LS12 identities, contact obliquity, `manualRadius`/Roche consistency, 14-outcome reachability & invariance, boundary-margin score, flyby handling, and primary-anchored settlement.
5. `phase5-integration-and-regression.test.mjs` — Metadata/UI honesty, `MAIN` lifecycle & symmetric integrator toggle, security/hygiene regression, and Node CPU timing benchmarks.
6. `phase6-constants-audit.test.mjs` & `phase6-literature-benchmarks.test.mjs` — Code-vs-literature audit, BA99 basalt strength, KG10 curve, Roche modes, and gated literature benchmark runner.
7. `phase7-classifier-metrics.test.mjs` — Confusion matrix, Wilson 95% CIs, Monte-Carlo outcome stability, and 14-rule grid gap audit.
8. `phase8-sph-convergence.test.mjs` — 2D Sod shock tube, 3D Sedov-Taylor, 3D Lane-Emden `n=1`, `N=1000/1001` monopole jump, and `N=1500` gravity quantiles.
9. `phase9-orbital-kepler-rebound.test.mjs`, `phase10-material-eos-shocks.test.mjs`, `phase11-convergence-determinism.test.mjs` — 100-orbit Kepler & trajectory export, Tillotson Iron EOS & Hugoniot shocks, `dt` convergence & determinism.

## Security & Deployment Notes

- See [SECURITY.md](./SECURITY.md) for the threat model, SHA-256 CSP policy, SHA-384 Subresource Integrity hashes, input validation, and Web Worker isolation details.
- Whenever the inline `<script>` in `index.html` is edited, sync its SHA-256 digest in both `index.html` and `public/_headers` before deploying (`npm run build` checks/syncs `dist/index.html` via `vite.config.ts`).
- Production deployments should serve the headers in `public/_headers` (copied into `dist/_headers` during `npm run build`) over HTTPS.
- `.env.example` documents optional environment variables (`GEMINI_API_KEY`, `APP_URL`); no secrets are bundled or required by the client simulation.

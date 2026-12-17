# CollisionLab — Planetary Collision Prediction & Simulation

CollisionLab is a browser-only, single-file (`index.html`) planetary collision simulator combining a 3D Velocity Verlet orbital integrator (standard adaptive or time-symmetric adaptive), gravity-regime Leinhardt–Stewart (2012) scaling, fluid/rigid Roche-limit diagnostics, a 14-outcome rule-based classifier, and a post-impact Smoothed Particle Hydrodynamics (SPH) Web Worker with a rigid-core Barnes–Hut N-body fast-forward stage.

> **Scope note:** CollisionLab is an educational and exploratory numerical simulator—it does **not** include a trained machine-learning model, a material-strength regime (by default), or a full tabular thermodynamic equation of state (e.g., M-ANEOS/SESAME). It uses a verified analytic Tillotson EOS (iron, granite, basalt, ice) plus an ideal-gas H–He EOS for gas bodies.

## Features & Numerical Models

- **N-Body Orbital Integration (`PHYSICS`)**:
  - 3D/2D Velocity Verlet solver in SI units (`G = 6.674e-11`), with 6 astrophysical presets, interactive slingshot aiming, and optional third-body (Sun/Jupiter) softened perturbations (pre-contact only).
  - Selectable **Adaptive** or **Time-Symmetric Adaptive** Velocity Verlet (Hut, Makino & McMillan 1995 midpoint-`dt` iteration to suppress secular energy drift on multi-orbit runs).
  - Cubic Hermite periapsis continuous collision detection (CCD) with 36-step contact bisection, interior Roche-breach CCD, `ConservationLedger` tracking, and scale-normalized energy error (`ΔE/E_scale`) safe on parabolic ($E_0 = 0$) orbits.
- **Scaling Laws & 14-Outcome Rule Classifier (`PHYSICS.computeLS12Scaling`, `CLASSIFIER`)**:
  - Gravity-regime Leinhardt & Stewart (2012) disruption threshold with unequal-mass correction, spherical-cap interacting mass fraction $\alpha(b)$, oblique $Q_{RD}^{\prime *}(b)$ recomputed at actual contact `bActual`, interacting mutual escape velocity $v'_{\text{esc}}$, and universal remnant-mass law ($c^* = 1.9$, $\bar{\mu} = 0.36$, $\rho_1 = 1000\ \text{kg m}^{-3}$).
  - Fluid Roche limit (`2.44` pre-impact / `2.456` condensed-material post-impact) plus rigid-body diagnostic (`1.26`), recomputing effective bulk density $\rho = M / (\frac{4}{3}\pi R^3)$ whenever `manualRadius` is enabled.
  - 14 reachable, $A \leftrightarrow B$ swap-invariant outcome rules with an **uncalibrated boundary-margin score** (`50%` on active threshold edges, asymptotically approaching `95%` deep inside a regime—not a calibrated probability).
- **Post-Impact SPH & Rigid-Core N-Body Web Worker (`PARTICLES`)**:
  - Shared closure-free Float64-internal `_stepKernel` (bit-identical between Web Worker and CPU fallback), Monaghan cubic-spline kernel with gather–scatter symmetrized gradients, adaptive per-particle smoothing lengths $h_i$ (~50 neighbors in 3D / ~20 in 2D via octree number density), Balsara (1995) shear switch, Morris & Monaghan (1997) time-dependent artificial viscosity ($\alpha_i \in [0.1, 2.0]$), energy-conserving $du/dt$ ($PdV$ + viscous heating), Monaghan viscous CFL substepping, and opacity-limited Stefan–Boltzmann radiative cooling sink accounting.
  - Direct pairwise Plummer gravity for $N \le 1000$ and a softened **Barnes–Hut octree** ($\theta = 0.6$, traceless quadrupole moments, `LEAF_CAP = 12`) with exact residual net-force and net-torque cancellation for $N > 1000$ (up to `MAX_PARTICLE_COUNT = 20000`, with UI tiers `2k / 5k / 10k / 20k` and last-resort FPS auto-downsampling).
  - **Default Tillotson EOS** (`eosMode = 'tillotson'`, selectable in UI) with verified published parameters for **iron, granite, basalt, and ice** (tension cutoff $P \ge 0$, compressed, expanded-cold, mixed-transition, and expanded-hot vapor-fraction branches; fail-closed if any parameter is `null` or `blocked`), plus ideal-gas H–He for gas layers and a legacy barotropic fallback mode.
  - **Differentiated, relaxed initial conditions**: Layered core/mantle spawns (iron core + silicate mantle for rocky bodies, iron-rich, icy Fe/rock/ice, and core/H–He gas), deterministic isolated damped hydrostatic relaxation (`relaxBody`, cached), volume-preserving tidal quadrupole deformation, and exact $3 \times 3$ discrete inertia-tensor spin solve at spawn.
  - **Extended timeline & rigid-core N-body fast-forward**: Full SPH integration during the shock phase (`sphPhaseDuration = max(10 t_dyn, 3600 s)`, ~4 h for Earth–Theia), followed by a gravity-only Barnes–Hut `nbody_fast` stage out to `simDuration = max(96 t_dyn, 10800 s)` (~38.5–39 h for Earth–Theia). At handoff, the condensed bound primary remnant is locked into a rigidly rotating core (Rodrigues' formula + Newton's 3rd-law reaction force/torque + inelastic accretion with $\Delta K \to u$) to prevent pressureless core collapse while conserving $M, \mathbf{P}, \mathbf{L}$, and $E$.
  - **Disk, Roche & clump settlement analysis**: Iterative bound-mass/density primary finder, core-only spin period, condensed-material fluid/rigid Roche limits, periapsis/eccentricity/inclination orbiting-disk classification (`inner` inside Roche vs `outer` outside Roche, plus `infallingPct` diagnostic), Friends-of-Friends (FoF) self-bound clump detection outside Roche, Ida–Canup–Stewart (1997) / Canup (2004) predicted Moon mass (capped at $M_{\text{disk}}$), and explicit `moonStatus` (`clump_outside_roche`, `protolunar_disk`, `inner_ring_only`, `tenuous_disk`, `none`).
- **Visualization & Controls (`RENDERER`, `CAMERA`, `UI`)**:
  - Procedural Three.js `r147` WebGL rendering (up to `20000` particles, `NormalBlending` with dynamic point size, 4 particle color modes: `thermal`, `origin`, `vapor`, `regime`, and post-impact Roche-limit ring) with automatic 2D Canvas fallback, EOS selector, fast-forward toggle, post-impact clock/phase chip, timeline snapshot ring buffer (`MAX_SNAPSHOTS = 500`), Web Audio synthesis, Reduce Motion support, and keyboard shortcuts.

## Known Simplifications & Limitations

- **Analytic Tillotson EOS (not M-ANEOS/SESAME)**: Tillotson lacks an explicit liquid–vapor phase boundary, entropy, and melt curve (only a continuous `vaporFrac` interpolation between $u_{iv}$ and $u_{cv}$), and does not model silicate–iron geochemical equilibration, latent heat, or molecular dissociation.
- **Gravity-only `nbody_fast` stage**: After the SPH shock phase (~4 h for Earth–Theia), pressure forces are turned off and the primary remnant is locked as a rigid rotator. Eccentric debris dipping inside the core radius accretes inelastically rather than shock-circularizing, and viscous/spiral-arm disk spreading beyond gravity torques is absent.
- **Browser particle resolution**: Interactive tiers (`2k–20k`, default `1.5k` in automated benchmarks) are 1–2 orders of magnitude below research giant-impact runs ($10^5$–$10^6+$ particles). Combined with gravity-only fast-forward and equal-count particle splitting across bodies, thin tidal arms and Moon-forming disk masses are typically lower than Canup (2004) ($0.4\,M_L$ vs $1.5$–$2.2\,M_L$ at $N=1500$).
- **Gravity-regime scaling only**: No tensile/material-strength regime (by default), spin-dependent $Q_{RD}^{\prime *}$, or Kokubo & Genda (2010) hit-and-run curve; the default grazing boundary uses $v_{\text{imp}} \ge v'_{\text{esc}}$.
- **No vaporization phase curve in LS12**: The `1.8 × Q*'_RD` threshold (`Super-catastrophic disruption`) marks the LS12 mass-fragmentation break ($M_{\text{lr}}/M_{\text{tot}} \le 10\%$), **not** thermodynamic vaporization (~12 MJ/kg for silicates); an analytical 1D planar Hugoniot shock and incipient-melt diagnostic (`PHYSICS.computePlanarImpedanceShock`, 46 GPa threshold) is available diagnostically.
- **Opt-in research-extension modes (off by default)**: `strengthModel` (`'ba99_basalt_3kms' | 'ba99_basalt_5kms'`), `hitAndRunModel: 'kokubo2010'`, `rocheMode` (`'fluid' | 'rigid' | 'auto'`), `CLASSIFIER.computeOutcomeStability` (Monte-Carlo outcome stability under input uncertainty; uncalibrated), and `PHYSICS.exportTrajectory`.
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
3. `phase3-particles-sph.test.mjs` — Cubic-spline kernel, spawn spin/inertia, Worker/CPU bit-parity, hydro shock/expansion, preset energy/momentum budgets, Barnes–Hut scaling, and `NaN`/`Inf` rejection (including `h`, `alphaV`, `vaporFrac`).
4. `phase4-scaling-and-classifier.test.mjs` — LS12 identities, contact obliquity, `manualRadius`/Roche consistency, 14-outcome reachability & invariance, boundary-margin score, flyby handling, and primary-anchored settlement.
5. `phase5-integration-and-regression.test.mjs` — Metadata/UI honesty, `MAIN` lifecycle & symmetric integrator toggle, security/hygiene regression, and Node CPU timing benchmarks.
6. `phase6-constants-audit.test.mjs` & `phase6-literature-benchmarks.test.mjs` — Code-vs-literature audit (including confirmed Tillotson iron/granite/basalt/ice tables), BA99 basalt strength, KG10 curve, Roche modes, and gated literature benchmark runner.
7. `phase7-classifier-metrics.test.mjs` — Confusion matrix, Wilson 95% CIs, Monte-Carlo outcome stability, and 14-rule grid gap audit.
8. `phase8-sph-convergence.test.mjs` — 2D Sod shock tube, 3D Sedov-Taylor, 3D Lane-Emden `n=1`, `N=1000/1001` tree handoff, and `N=1500` Barnes–Hut (`theta = 0.6`, quadrupole) vs direct-sum force accuracy.
9. `phase9-orbital-kepler-rebound.test.mjs`, `phase10-material-eos-shocks.test.mjs`, `phase11-convergence-determinism.test.mjs` — 100-orbit Kepler & trajectory export, 4-material Tillotson EOS + vapor fraction + fail-closed guards & Hugoniot shocks, `dt` convergence & determinism.
10. `phase12-tree-disk-and-eos.test.mjs` — Barnes–Hut quadrupole/residual accuracy (`N = 1200`), adaptive smoothing lengths, Balsara shear suppression & Morris–Monaghan viscosity, relaxed differentiated body equilibrium, Tillotson EOS table verification, synthetic disk/Roche/FoF-clump classifier checks, and full 39-hour `N = 1500` Earth–Theia SPH + rigid-core `nbody_fast` run.

## Security & Deployment Notes

- See [SECURITY.md](./SECURITY.md) for the threat model, SHA-256 CSP policy, SHA-384 Subresource Integrity hashes, input validation, and Web Worker isolation details.
- Whenever the inline `<script>` in `index.html` is edited, sync its SHA-256 digest in both `index.html` and `public/_headers` before deploying (`npm run build` checks/syncs `dist/index.html` via `vite.config.ts`).
- Production deployments should serve the headers in `public/_headers` (copied into `dist/_headers` during `npm run build`) over HTTPS.
- `.env.example` documents optional environment variables (`GEMINI_API_KEY`, `APP_URL`); no secrets are bundled or required by the client simulation.

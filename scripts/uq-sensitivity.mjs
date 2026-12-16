/**
 * Uncertainty Quantification & Morris/OAT Sensitivity Screening (S7)
 * Writes tests/validation/results/uq-sensitivity.json
 */
import { loadCollisionLabRuntime, buildPresetConfig } from '../tests/helpers/sim-loader.mjs';
import { createPrng } from '../tests/helpers/prng.mjs';
import { writeValidationResult } from '../tests/helpers/results-writer.mjs';

const { lab } = loadCollisionLabRuntime();
const { PHYSICS, CLASSIFIER, PARTICLES } = lab;

const SEED = 20261216;
const MC_N = 400;
const MORRIS_TRAJECTORIES = 24;
const rng = createPrng(SEED);

function quantiles(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const n = s.length;
  const mean = s.reduce((a, b) => a + b, 0) / Math.max(n, 1);
  const std = n > 1 ? Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  return {
    mean,
    std,
    p05: s[Math.floor(n * 0.05)],
    p50: s[Math.floor(n * 0.50)],
    p95: s[Math.floor(n * 0.95)]
  };
}

const presetsUQ = {};
for (const pid of ['earth_theia', 'asteroid_earth', 'mars_mars', 'comet_moon', 'hit_and_run', 'near_miss']) {
  const base = buildPresetConfig(lab, pid);
  const qRatios = [];
  const remFracs = [];
  const outcomes = {};

  for (let k = 0; k < MC_N; k++) {
    const cfg = buildPresetConfig(lab, pid, {
      bodyA: { mass: base.bodyA.massEarth * 5.972e24 * (1 + rng.normal(0, 0.05)), radius: base.bodyA.radiusKm * 1000 * (1 + rng.normal(0, 0.03)) },
      bodyB: { mass: base.bodyB.massEarth * 5.972e24 * (1 + rng.normal(0, 0.05)), radius: base.bodyB.radiusKm * 1000 * (1 + rng.normal(0, 0.03)) },
      vInfKms: Math.max(0, base.vInfKms * (1 + rng.normal(0, 0.08))),
      angleDeg: Math.max(0, Math.min(89, base.angleDeg + rng.normal(0, 3.0)))
    });
    const st = PHYSICS.createInitialState(cfg);
    const pr = PHYSICS.predictTrajectory(cfg);
    const out = CLASSIFIER.classify(st, pr);
    qRatios.push(st.metrics.qrRatio || 0);
    remFracs.push(st.metrics.predictedRemnantFrac ?? 1);
    outcomes[out.id] = (outcomes[out.id] || 0) + 1;
  }

  presetsUQ[pid] = {
    samples: MC_N,
    qRatio: quantiles(qRatios),
    remnantFrac: quantiles(remFracs),
    outcomeCounts: outcomes
  };
}

// Morris elementary effects sensitivity screening on earth_theia M_lr/M_tot & Q_R/Q*_RD
const factors = [
  { name: 'vInfKms', base: 4.5, span: 2.0 },
  { name: 'angleDeg', base: 45, span: 20 },
  { name: 'massB_frac', base: 0.14, span: 0.08 },
  { name: 'radiusB_km', base: 3400, span: 500 },
  { name: 'massA_scale', base: 1.0, span: 0.15 }
];

function evalVector(vec) {
  const mA = 5.972e24 * vec[4];
  const mB = mA * Math.max(0.01, vec[2]);
  const rA = 6.371e6;
  const rB = Math.max(1e5, vec[3] * 1000);
  const cfg = buildPresetConfig(lab, 'earth_theia', {
    bodyA: { mass: mA, radius: rA },
    bodyB: { mass: mB, radius: rB },
    vInfKms: Math.max(0, vec[0]),
    angleDeg: Math.max(0, Math.min(89, vec[1]))
  });
  const st = PHYSICS.createInitialState(cfg);
  return { rem: st.metrics.predictedRemnantFrac ?? 1, qRatio: st.metrics.qrRatio || 0 };
}

const eeRem = factors.map(() => []);
const delta = 0.5; // normalized +/- 0.5 of span
for (let t = 0; t < MORRIS_TRAJECTORIES; t++) {
  const u = factors.map(() => rng.uniform(-0.5, 0.5));
  const x = factors.map((f, i) => f.base + u[i] * f.span);
  let yPrev = evalVector(x);
  for (let i = 0; i < factors.length; i++) {
    const xNext = [...x];
    const stepSign = u[i] < 0 ? 1 : -1;
    xNext[i] = factors[i].base + (u[i] + stepSign * delta) * factors[i].span;
    const yNext = evalVector(xNext);
    const ee = (yNext.rem - yPrev.rem) / (stepSign * delta);
    eeRem[i].push(ee);
    x[i] = xNext[i];
    yPrev = yNext;
  }
}

const tornado = factors.map((f, i) => {
  const absArr = eeRem[i].map(Math.abs);
  const muStar = absArr.reduce((a, b) => a + b, 0) / absArr.length;
  const meanSigned = eeRem[i].reduce((a, b) => a + b, 0) / eeRem[i].length;
  const sigma = Math.sqrt(eeRem[i].reduce((a, b) => a + (b - meanSigned) ** 2, 0) / Math.max(eeRem[i].length - 1, 1));
  return { factor: f.name, muStarRemnant: muStar, sigmaRemnant: sigma, trajectories: MORRIS_TRAJECTORIES };
}).sort((a, b) => b.muStarRemnant - a.muStarRemnant);

// Small bounded SPH UQ sample (3 seeded perturbations on earth_theia, N=300)
const sphSamples = [];
for (let s = 0; s < 3; s++) {
  const cfg = buildPresetConfig(lab, 'earth_theia', {
    vInfKms: 4.0 * (1 + rng.normal(0, 0.05)),
    angleDeg: Math.max(0, Math.min(89, 45 + rng.normal(0, 2.5))),
    particleCount: 300
  });
  const st = PHYSICS.createInitialState(cfg);
  for (let step = 0; step < 500 && !st.collided; step++) PHYSICS.stepVerlet(st);
  PARTICLES.spawnFromContact(st, 300);
  for (let step = 0; step < 4; step++) PARTICLES.stepFallbackCPU(st, 350, null, PARTICLES.c0Base, 12, 2);
  const cls = PARTICLES.classifySettlement(st);
  sphSamples.push({ seedIdx: s, largestRemnantPct: cls.largestRemnantPct, diskPct: cls.diskPct });
}

const outPath = writeValidationResult('uq-sensitivity', {
  seed: SEED,
  mcSamplesPerPreset: MC_N,
  presets: presetsUQ,
  morrisSensitivityTornado: tornado,
  boundedSphSamples: sphSamples,
  caveat: 'Morris elementary effects capture parameter sensitivity under normal priors on analytic LS12 pipeline; SPH UQ uses reduced N=300 sample for runtime safety.'
});
console.log(`UQ & Sensitivity written to ${outPath}`);

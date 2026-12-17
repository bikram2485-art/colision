/**
 * SPH Resolution Convergence Study (S4)
 * Usage:
 *   node scripts/sph-convergence.mjs --tier=fast   (N=250, 500, 1000, 1500 x 3 seeds; CI/quick run)
 *   node scripts/sph-convergence.mjs --tier=full   (N=500, 1500, 3000, 5000, 10000 x 5 seeds; full study)
 */
import { loadCollisionLabRuntime, buildPresetConfig } from '../tests/helpers/sim-loader.mjs';
import { createPrng } from '../tests/helpers/prng.mjs';
import { writeValidationResult } from '../tests/helpers/results-writer.mjs';

const args = new Set(process.argv.slice(2));
const tier = args.has('--tier=full') ? 'full' : 'fast';
const N_LIST = tier === 'full' ? [500, 1500, 3000, 5000, 10000] : [250, 500, 1000, 1500];
const SEEDS = tier === 'full' ? [101, 202, 303, 404, 505] : [101, 202, 303];
const PRESETS = ['earth_theia', 'mars_mars'];
const STEPS = tier === 'full' ? 10 : 5;

const { lab } = loadCollisionLabRuntime();
const { PHYSICS, PARTICLES, ConservationLedger } = lab;

function stats(arr) {
  const n = arr.length;
  const mean = arr.reduce((a, b) => a + b, 0) / Math.max(n, 1);
  const varSum = arr.reduce((a, b) => a + (b - mean) ** 2, 0);
  return { mean, std: n > 1 ? Math.sqrt(varSum / (n - 1)) : 0, n };
}

function advanceToContact(cfg) {
  const st = PHYSICS.createInitialState(cfg);
  for (let i = 0; i < 600 && !st.collided; i++) {
    PHYSICS.stepVerlet(st);
  }
  return st;
}

const report = {
  tier,
  note: 'Convergence of this adaptive-h Tillotson + Barnes-Hut SPH model reflects internal numerical consistency only, NOT full M-ANEOS / high-resolution (10^5-10^6 particle) validation.',
  presets: {}
};

for (const presetId of PRESETS) {
  const byN = [];
  for (const N of N_LIST) {
    const remArr = [];
    const diskArr = [];
    const escArr = [];
    const dEArr = [];
    const dLArr = [];

    for (const seed of SEEDS) {
      const rng = createPrng(seed);
      // Small seeded input jitter (0.5% velocity, 0.5 deg angle) around preset contact to capture seed scatter
      const baseCfg = buildPresetConfig(lab, presetId, { particleCount: N });
      const jitterCfg = buildPresetConfig(lab, presetId, {
        vInfKms: baseCfg.vInfKms * (1 + rng.normal(0, 0.005)),
        angleDeg: Math.max(0, Math.min(89, baseCfg.angleDeg + rng.normal(0, 0.5))),
        particleCount: N
      });
      const st = advanceToContact(jitterCfg);
      PARTICLES.spawnFromContact(st, N);
      const snap0 = ConservationLedger.snapshot(st, PARTICLES);
      const l0 = snap0.angularMomentum.magBary;

      // Step across the active SPH shock phase (not the full 38 h N-body window) so fast-tier completes promptly
      const dtStep = Math.max(Math.min(PARTICLES.sphPhaseDuration / (STEPS * 4), 250), 25);
      for (let s = 0; s < STEPS; s++) {
        PARTICLES.stepFallbackCPU(st, dtStep, null, PARTICLES.c0Base, 12, 2);
      }
      const cls = PARTICLES.classifySettlement(st);
      const snap1 = ConservationLedger.snapshot(st, PARTICLES);
      // snap.energy.total already includes particles.radiatedEnergy in ConservationLedger
      const eTotal1 = snap1.energy.total;
      const relDE = Math.abs(eTotal1 - snap0.energy.total) / Math.max(snap0.energy.scale, 1);
      const dlVec = {
        x: snap1.angularMomentum.totalBary.x - snap0.angularMomentum.totalBary.x,
        y: snap1.angularMomentum.totalBary.y - snap0.angularMomentum.totalBary.y,
        z: snap1.angularMomentum.totalBary.z - snap0.angularMomentum.totalBary.z
      };
      const relDL = Math.hypot(dlVec.x, dlVec.y, dlVec.z) / Math.max(l0, 1);

      remArr.push(cls.largestRemnantPct);
      diskArr.push(cls.diskPct);
      escArr.push(cls.escapedPct);
      dEArr.push(relDE);
      dLArr.push(relDL);
    }

    byN.push({
      N,
      gravityModel: N <= PARTICLES.DIRECT_GRAV_MAX_N ? 'pairwise_plummer' : 'barnes_hut_octree',
      largestRemnantPct: stats(remArr),
      diskPct: stats(diskArr),
      escapedPct: stats(escArr),
      relEnergyDrift: stats(dEArr),
      relAngMomDrift: stats(dLArr)
    });
  }

  // Compute consecutive differences across resolved levels
  const diffs = [];
  for (let i = 1; i < byN.length; i++) {
    diffs.push({
      fromN: byN[i - 1].N,
      toN: byN[i].N,
      deltaRemnantPct: byN[i].largestRemnantPct.mean - byN[i - 1].largestRemnantPct.mean,
      deltaDiskPct: byN[i].diskPct.mean - byN[i - 1].diskPct.mean
    });
  }

  // Observed Richardson estimate if last two steps strictly shrink with same sign
  let richardsonRemnant = null;
  if (diffs.length >= 2) {
    const d1 = diffs[diffs.length - 2].deltaRemnantPct;
    const d2 = diffs[diffs.length - 1].deltaRemnantPct;
    if (d1 * d2 > 0 && Math.abs(d1) > Math.abs(d2) && Math.abs(d2) > 1e-6) {
      const ratio = Math.abs(d1 / d2);
      richardsonRemnant = byN[byN.length - 1].largestRemnantPct.mean + d2 / (ratio - 1);
    }
  }

  report.presets[presetId] = { byN, consecutiveDiffs: diffs, richardsonExtrapolatedRemnantPct: richardsonRemnant };
}

const outPath = writeValidationResult('sph-convergence', report);
console.log(`SPH convergence (${tier}) written to ${outPath}`);

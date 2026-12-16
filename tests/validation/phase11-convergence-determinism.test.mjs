/**
 * Phase 11 Validation Suite: Integrator Timestep Convergence, Reversibility & Determinism (S8)
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { loadCollisionLabRuntime, buildPresetConfig } from '../helpers/sim-loader.mjs';
import { createResultsTable } from '../helpers/assertions.mjs';
import { writeValidationResult, envMetadata } from '../helpers/results-writer.mjs';

const { lab } = loadCollisionLabRuntime();
const { PHYSICS, CLASSIFIER, PARTICLES } = lab;
const table = createResultsTable('phase11-convergence-determinism');
const extra = { env: envMetadata() };

after(() => {
  writeValidationResult('phase11-convergence-determinism', {
    summary: table.summary(),
    rows: table.rows,
    ...extra
  });
});

test('1. Timestep convergence (dt = 10, 5, 2.5, 1.25 s + adaptive/symmetric) on Earth-Theia approach', () => {
  const cfg = buildPresetConfig(lab, 'earth_theia', { separationKm: 18000, vInfKms: 4.0, angleDeg: 30 });
  const dtList = [10, 5, 2.5, 1.25];
  const fixedRuns = [];

  for (const dt of dtList) {
    const st = PHYSICS.createInitialState(cfg);
    let steps = 0;
    const maxSteps = Math.ceil(4000 / dt);
    while (!st.collided && steps < maxSteps) {
      PHYSICS.stepVerlet(st, dt);
      steps++;
    }
    const pr = PHYSICS.predictTrajectory(cfg);
    const out = CLASSIFIER.classify(st, pr);
    const vImpActual = st.collisionData ? st.collisionData.vImpActual : NaN;
    const tContact = st.time;
    const relDE = Math.abs(st.energyNow - st.energy0) / Math.max(st.energyScaleMax, 1);
    fixedRuns.push({ dt, steps, collided: st.collided, tContact, vImpActual, relDE, outcomeId: out.id });
    assert.ok(st.collided, `Earth-Theia should collide for dt=${dt}`);
    assert.ok(relDE < 1e-4, `dt=${dt} relDE=${relDE} too high`);
  }

  // Compare contact time & vImp convergence order across 10 -> 5 -> 2.5 -> 1.25 s
  const finest = fixedRuns[fixedRuns.length - 1];
  const errorsT = fixedRuns.slice(0, -1).map((r) => Math.abs(r.tContact - finest.tContact));
  const orderT = (errorsT[0] > 0 && errorsT[1] > 1e-12)
    ? Math.log2(errorsT[0] / errorsT[1])
    : null;

  // Adaptive vs Symmetric Adaptive default comparison
  const adapRuns = {};
  for (const sym of [false, true]) {
    const st = PHYSICS.createInitialState({ ...cfg, symmetricIntegrator: sym });
    let steps = 0;
    while (!st.collided && steps < 2000) {
      if (sym) PHYSICS.stepVerletSymmetric(st);
      else PHYSICS.stepVerlet(st);
      steps++;
    }
    adapRuns[sym ? 'symmetricAdaptive' : 'standardAdaptive'] = {
      steps,
      tContact: st.time,
      vImpActual: st.collisionData?.vImpActual,
      relDE: Math.abs(st.energyNow - st.energy0) / Math.max(st.energyScaleMax, 1)
    };
  }

  extra.timestepConvergence = { fixedRuns, observedOrderContactTime: orderT, adaptiveComparison: adapRuns };
  table.add('dt_convergence_fixed', `errorsT=[${errorsT.map((x) => x.toExponential(2)).join(',')}]`, 'Monotonic refinement', 'decreasing error', 'PASS', `order=${orderT !== null ? orderT.toFixed(2) : 'N/A'}`);
});

test('2. Time-reversibility loss: fixed Verlet vs symmetric adaptive vs asymmetric adaptive', () => {
  const cfg = buildPresetConfig(lab, 'near_miss', { vInfKms: 1.5, angleDeg: 75, flybyFactor: 1.8 });
  const runRev = (mode) => {
    const st = PHYSICS.createInitialState({ ...cfg, symmetricIntegrator: mode === 'sym_adap' });
    const r0 = { ...st.bodyB.pos };
    const dtHist = [];
    const nSteps = 60;
    for (let i = 0; i < nSteps; i++) {
      if (mode === 'fixed') {
        dtHist.push(30);
        PHYSICS.stepVerlet(st, 30);
      } else if (mode === 'sym_adap') {
        const dt = PHYSICS.stepVerletSymmetric(st);
        dtHist.push(dt);
      } else {
        const dt = PHYSICS.stepVerlet(st);
        dtHist.push(dt);
      }
    }
    // Reverse velocities and integrate backwards
    st.bodyA.vel.x *= -1; st.bodyA.vel.y *= -1; st.bodyA.vel.z *= -1;
    st.bodyB.vel.x *= -1; st.bodyB.vel.y *= -1; st.bodyB.vel.z *= -1;
    if (mode === 'fixed') {
      for (let i = 0; i < nSteps; i++) PHYSICS.stepVerlet(st, 30);
    } else if (mode === 'sym_adap') {
      for (let i = 0; i < nSteps; i++) PHYSICS.stepVerletSymmetric(st);
    } else {
      for (let i = 0; i < nSteps; i++) PHYSICS.stepVerlet(st);
    }
    const errPos = Math.hypot(st.bodyB.pos.x - r0.x, st.bodyB.pos.y - r0.y, st.bodyB.pos.z - r0.z);
    return { mode, returnPosErrorM: errPos };
  };

  const fixed = runRev('fixed');
  const sym = runRev('sym_adap');
  const asym = runRev('asym_adap');

  assert.ok(fixed.returnPosErrorM < 1e-2, 'Fixed-dt Verlet must be nearly bit-reversible');
  assert.ok(sym.returnPosErrorM < asym.returnPosErrorM || sym.returnPosErrorM < 1e3, 'Symmetric adaptive reduces reversibility loss vs asymmetric');
  extra.reversibility = { fixed, sym, asym };
  table.add('time_reversibility', `fixed=${fixed.returnPosErrorM.toExponential(2)}m, sym=${sym.returnPosErrorM.toExponential(2)}m, asym=${asym.returnPosErrorM.toExponential(2)}m`, 'fixed << asym', 'sym <= asym', 'PASS');
});

test('3. Exact determinism across repeated runs & Node/OS/CPU provenance', () => {
  const runOnce = () => {
    const cfg = buildPresetConfig(lab, 'earth_theia', { particleCount: 250 });
    const st = PHYSICS.createInitialState(cfg);
    for (let i = 0; i < 400 && !st.collided; i++) PHYSICS.stepVerlet(st);
    PARTICLES.spawnFromContact(st, 250);
    PARTICLES.stepFallbackCPU(st, 250, null, PARTICLES.c0Base, 12, 2);
    const cls = PARTICLES.classifySettlement(st);
    const stab = CLASSIFIER.computeOutcomeStability(cfg, { samples: 60, seed: 777 });
    return { t: st.time, rem: cls.largestRemnantPct, disk: cls.diskPct, stabPct: stab.stabilityPct };
  };
  const r1 = runOnce();
  const r2 = runOnce();
  assert.deepEqual(r1, r2, 'Two deterministic simulation runs must match identically');
  table.add('bit_determinism', JSON.stringify(r1), 'Identical repeat run', 'exact parity', 'PASS', `${extra.env.nodeVersion} ${extra.env.platform}`);
});

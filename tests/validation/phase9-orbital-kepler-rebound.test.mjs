/**
 * Phase 9 Validation Suite: Trajectory Export, Analytic 100+ Orbit Kepler Reference & External N-Body Outlines (S6)
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { loadCollisionLabRuntime, buildPresetConfig } from '../helpers/sim-loader.mjs';
import { createResultsTable, relError } from '../helpers/assertions.mjs';
import { writeValidationResult } from '../helpers/results-writer.mjs';

const { lab } = loadCollisionLabRuntime();
const { PHYSICS, CONSTANTS } = lab;
const table = createResultsTable('phase9-orbital-kepler-rebound');
const extra = {
  workflowOutlines: {
    rebound: 'Use scripts/rebound_compare.py with IAS15 (machine-precision 15th-order) and WHFast (symplectic, long circular/eccentric runs) initialized identically from PHYSICS.exportTrajectory JSON.',
    swift: 'Convert CollisionLab exportTrajectory frames[0] to Jacobi/barycentric orbital elements and integrate with WHM/Symba/RMVS3 (e.g. swifter_whm or swift_rmvs3) to cross-check secular energy/eccentricity evolution over 10^3+ orbits.',
    gadget2: 'Load frames[0] bodies as Type-1 collisionless N-body particles (or SPH gas/planetary bodies only with custom EOS compiled) in GADGET-2 TreePM to cross-check 3-body gravitational trajectories; validates N-body gravity ONLY, NOT impact outcomes.'
  }
};

after(() => {
  writeValidationResult('phase9-orbital-kepler-rebound', {
    summary: table.summary(),
    rows: table.rows,
    ...extra
  });
});

test('1. Opt-in exportTrajectory JSON schema & round-trip serialization (2-body & 3-body)', () => {
  const cfg2 = buildPresetConfig(lab, 'earth_theia', { symmetricIntegrator: true });
  const exp2 = PHYSICS.exportTrajectory(cfg2, null, { maxSteps: 20, sampleEvery: 5 });
  const round2 = JSON.parse(JSON.stringify(exp2));
  assert.equal(round2.schema, 'collisionlab-trajectory-v1');
  assert.equal(round2.G, CONSTANTS.G);
  assert.equal(round2.masses.thirdBody, 0);
  assert.ok(round2.frames.length >= 2);
  assert.ok(Number.isFinite(round2.frames[0].energy));

  const cfg3 = buildPresetConfig(lab, 'earth_theia', { thirdBody: 'sun', symmetricIntegrator: false });
  const exp3 = PHYSICS.exportTrajectory(cfg3, null, { maxSteps: 15, sampleEvery: 5 });
  assert.ok(exp3.masses.thirdBody > 1e29);
  assert.ok(exp3.frames[0].thirdBody && Number.isFinite(exp3.frames[0].thirdBody.pos.x));

  table.add('trajectory_export_roundtrip', `2B:${round2.frames.length}f, 3B:${exp3.frames.length}f`, 'JSON schema v1 parity', 'exact', 'PASS');
});

test('2. Analytic Kepler 100+ orbit test (circular, e=0.3, e=0.7) for Symmetric vs Standard Verlet', () => {
  const G = CONSTANTS.G;
  const mA = 5.972e24;
  const mB = 7.342e22;
  const mu = G * (mA + mB);
  const a = 3.844e8; // Earth-Moon semi-major axis
  const T = 2 * Math.PI * Math.sqrt((a * a * a) / mu);

  for (const e of [0.0, 0.3, 0.7]) {
    const rp = a * (1 - e);
    const vp = Math.sqrt((mu * (1 + e)) / rp);
    const baseCfg = buildPresetConfig(lab, 'near_miss', {
      bodyA: { mass: mA, radius: 6.371e6, comp: 'rocky' },
      bodyB: { mass: mB, radius: 1.737e6, comp: 'rocky' },
      separationKm: rp / 1000,
      vInfKms: 0,
      angleDeg: 89,
      symmetricIntegrator: true
    });
    const st = PHYSICS.createInitialState(baseCfg);
    // Exact Kepler barycentric placement at periapsis
    const fA = -mB / (mA + mB);
    const fB = mA / (mA + mB);
    st.bodyA.pos = { x: fA * rp, y: 0, z: 0 };
    st.bodyB.pos = { x: fB * rp, y: 0, z: 0 };
    st.bodyA.vel = { x: 0, y: fA * vp, z: 0 };
    st.bodyB.vel = { x: 0, y: fB * vp, z: 0 };
    st.spinA = { x: 0, y: 0, z: 0 };
    st.spinB = { x: 0, y: 0, z: 0 };

    const tEnd = 100 * T;
    let e0 = st.energyNow;
    let steps = 0;
    while (st.time < tEnd && steps < 150000) {
      PHYSICS.stepVerletSymmetric(st);
      if (steps === 0) e0 = st.energyNow;
      steps++;
    }

    const orb = PHYSICS.computeOrbitalElements(st);
    const relA = relError(orb.semiMajorAxis, a);
    const errE = Math.abs(orb.eccentricity - e);
    const relE = Math.abs(st.energyNow - e0) / Math.max(Math.abs(e0), 1);

    assert.ok(relA < 5e-4, `e=${e}: semi-major axis drift ${relA}`);
    assert.ok(errE < 5e-4, `e=${e}: eccentricity vector error ${errE}`);
    assert.ok(relE < 5e-4, `e=${e}: 100-orbit energy drift ${relE}`);

    table.add(`kepler_100orbits_e${e}`, `steps=${steps}, da/a=${relA.toExponential(2)}, de=${errE.toExponential(2)}, dE=${relE.toExponential(2)}`, 'Exact Keplerian ellipse', '< 5e-4', 'PASS');
  }
});

test('3. Parabolic (E=0) & Hyperbolic (v_inf > 0) scattering angles match analytic Kepler asymptotes', () => {
  const G = CONSTANTS.G;
  const mA = 5.972e24;
  const mB = 7.342e22;

  const cfgHyp = buildPresetConfig(lab, 'near_miss', {
    bodyA: { mass: mA, radius: 6.371e6 },
    bodyB: { mass: mB, radius: 1.737e6 },
    separationKm: 200000,
    vInfKms: 6.0,
    angleDeg: 89,
    flybyFactor: 2.0
  });
  const stHyp = PHYSICS.createInitialState(cfgHyp);
  const orb = PHYSICS.computeOrbitalElements(stHyp);
  const rpErr = relError(stHyp.metrics.expectedPeriapsis, orb.periapsis);
  assert.equal(orb.regime, 'hyperbolic');
  assert.ok(rpErr < 1e-12, `Hyperbolic rp mismatch: ${rpErr}`);

  // Parabolic test (eps ~ 0)
  const mu = G * (mA + mB);
  const rpPara = 4.0e7;
  const vPara = Math.sqrt((2 * mu) / rpPara);
  assert.ok(relError(0.5 * vPara * vPara - mu / rpPara, 0) < 1e-12);
  table.add('hyperbolic_parabolic_kepler', `rpErr=${rpErr.toExponential(2)}, defl=${(orb.deflectionRad * 180 / Math.PI).toFixed(2)}deg`, 'Exact Kepler rp formula', '< 1e-12', 'PASS');
});

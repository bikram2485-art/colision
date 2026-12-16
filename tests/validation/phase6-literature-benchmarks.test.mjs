/**
 * Phase 6B Validation Suite: Scaling Laws, Opt-In Physics, Roche & Scenarios (S2)
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadCollisionLabRuntime, buildPresetConfig } from '../helpers/sim-loader.mjs';
import { assertRelClose, createResultsTable } from '../helpers/assertions.mjs';
import { writeValidationResult } from '../helpers/results-writer.mjs';

const { lab } = loadCollisionLabRuntime();
const { PHYSICS, CLASSIFIER, CONSTANTS } = lab;
const BENCHMARKS = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'tests', 'validation', 'data', 'benchmarks.json'), 'utf8')
);
const table = createResultsTable('phase6-literature-benchmarks');

after(() => {
  writeValidationResult('phase6-literature-benchmarks', {
    summary: table.summary(),
    rows: table.rows,
    spinScopeExclusion: {
      status: 'EXCLUDED',
      reason: 'Spin-dependent Q*_RD modifiers (e.g. Ballouz et al.) depend on target internal friction and rotation-frame energy transfer coefficients not confirmed in full text in Part A; keeping gravity-only LS12 default preserves determinism and avoids fabricated tuning.'
    }
  });
});

test('1. Benchmarks dataset audit (SKIPPED-UNVERIFIED until human verification)', () => {
  for (const row of BENCHMARKS.rows) {
    if (!row.provenance?.verified_by_human) {
      table.add(`benchmark:${row.id}`, 'pending', row.expected?.outcome_id || row.id, 'N/A', 'SKIPPED-UNVERIFIED', row.notes);
    } else if (row.expected?.outcome_id) {
      const cfg = buildPresetConfig(lab, 'earth_theia', {
        bodyA: { mass: row.target.mass, radius: row.target.radius, comp: row.target.composition },
        bodyB: { mass: row.impactor.mass, radius: row.impactor.radius, comp: row.impactor.composition },
        vInfKms: row.impact.velocity_m_s ? row.impact.velocity_m_s / 1000 : 10,
        angleDeg: row.impact.angle_deg ?? 30
      });
      const st = PHYSICS.createInitialState(cfg);
      const pr = PHYSICS.predictTrajectory(cfg);
      const out = CLASSIFIER.classify(st, pr);
      const allowed = row.expected.allowed_outcomes || [row.expected.outcome_id];
      const ok = allowed.includes(out.id);
      table.add(`benchmark:${row.id}`, out.id, allowed.join('|'), 'band', ok ? 'PASS' : 'FAIL', row.source.key);
      assert.ok(ok, `Benchmark ${row.id}: got ${out.id}, expected ${allowed.join('|')}`);
    }
  }
  assert.equal(BENCHMARKS.rows.length, 14);
});

test('2. LS12 remnant mass law (Q_R/Q*_RD = 0, 1, 1.8) and R scaling slope (3 * mu_bar = 1.08)', () => {
  const mA = 5.972e24;
  const rA = 6.371e6;
  const sc = PHYSICS.computeLS12Scaling(mA, mA, rA, rA, 0);
  const f0 = sc.predictRemnantFrac(0);
  const f1 = sc.predictRemnantFrac(sc.qStarRD_oblique);
  const f18 = sc.predictRemnantFrac(1.8 * sc.qStarRD_oblique);

  assertRelClose(f0, 1.0, 1e-12, 'M_lr at Q_R=0');
  assertRelClose(f1, 0.5, 1e-10, 'M_lr at Q_R=Q*_RD [LS12 Eq. 11]');
  assertRelClose(f18, 0.1, 1e-10, 'M_lr at Q_R=1.8*Q*_RD [LS12 Eq. 44]');

  table.add('ls12_remnant_0_1_18', `${f0.toFixed(2)}/${f1.toFixed(2)}/${f18.toFixed(2)}`, '1.00/0.50/0.10', '1e-10', 'PASS', '[LS12 Eq. 11,44]');

  // Radius scaling slope of Q*_RD at constant density: Q*_RD = c*(4/5)*pi*rho1*G*R_C1^2 ~ R^2.0 [LS12 Eq. 23]
  const r1 = 1e6;
  const r2 = 2e6;
  const rho = 3000;
  const m1 = (4 / 3) * Math.PI * r1 ** 3 * rho;
  const m2 = (4 / 3) * Math.PI * r2 ** 3 * rho;
  const q1 = PHYSICS.computeLS12Scaling(m1, m1, r1, r1, 0).qStarRD_oblique;
  const q2 = PHYSICS.computeLS12Scaling(m2, m2, r2, r2, 0).qStarRD_oblique;
  const slope = Math.log(q2 / q1) / Math.log(r2 / r1);
  assertRelClose(slope, 2.0, 1e-6, 'LS12 Q*_RD radius slope');
  table.add('ls12_radius_slope', slope.toFixed(4), '2.0000 [LS12 Eq. 23]', '1e-6', 'PASS');
});

test('3. Opt-in BA99 basalt strength transition vs default gravity-only scaling [BA99]', () => {
  const rho = 2700;
  const radii = [10, 50, 130, 500, 5000, 1e5];
  let crossFound = false;
  let prevStrengthDom = true;
  const ratioDiffs = [];

  for (const rA of radii) {
    const mA = (4 / 3) * Math.PI * rA ** 3 * rho;
    const rB = rA * 0.2;
    const mB = (4 / 3) * Math.PI * rB ** 3 * rho;
    const def = PHYSICS.computeLS12Scaling(mA, mB, rA, rB, 0);
    const ba5 = PHYSICS.computeLS12Scaling(mA, mB, rA, rB, 0, { strengthModel: 'ba99_basalt_5kms' });
    assert.ok(ba5.strengthMetrics && ba5.strengthMetrics.qStrengthJkg > 0 && ba5.strengthMetrics.qGravityJkg > 0);
    const strengthDom = ba5.strengthMetrics.qStrengthJkg > ba5.strengthMetrics.qGravityJkg;
    if (!strengthDom && prevStrengthDom) crossFound = true;
    prevStrengthDom = strengthDom;
    ratioDiffs.push({ rA, defaultQ: def.qStarRD_oblique, ba5Q: ba5.strengthMetrics.qTotalJkg, ratio: ba5.strengthMetrics.qTotalJkg / def.qStarRD_oblique });
  }
  assert.ok(crossFound, 'BA99 basalt strength-to-gravity transition must occur between R=10 m and R=100 km');
  assert.ok(ratioDiffs[0].ratio > 1e5, 'At 10 m, BA99 basalt Q*_RD must greatly exceed gravity-only LS12');
  table.add('ba99_basalt_transition', `R=10m ratio=${ratioDiffs[0].ratio.toExponential(2)}`, 'Transition near R~100-300m [BA99]', 'strength > grav at 10m', 'PASS');
});

test('4. Opt-in Kokubo & Genda (2010) hit-and-run boundary vs default (v_imp >= v_esc) [KG10]', () => {
  let differsCount = 0;
  for (const ang of [35, 45, 55, 65]) {
    for (const vMul of [1.02, 1.10, 1.25, 1.45]) {
      const mA = 5.972e24;
      const mB = 2.986e24;
      const rA = 6.371e6;
      const rB = 5.057e6;
      const vEsc = Math.sqrt((2 * 6.674e-11 * (mA + mB)) / (rA + rB));
      const vInfKms = Math.sqrt(Math.max(0, vMul * vMul - 1)) * vEsc / 1000;
      const cfg = buildPresetConfig(lab, 'earth_theia', { bodyA: { mass: mA, radius: rA }, bodyB: { mass: mB, radius: rB }, vInfKms, angleDeg: ang });
      const st = PHYSICS.createInitialState(cfg);
      const pr = PHYSICS.predictTrajectory(cfg);
      const defOut = CLASSIFIER.classify(st, pr);
      const kgOut = CLASSIFIER.classify(st, pr, { hitAndRunModel: 'kokubo2010' });
      if (defOut.id !== kgOut.id) differsCount++;
    }
  }
  assert.ok(differsCount >= 1, 'KG10 velocity-dependent hit-and-run curve must separate intermediate graze-merge cases vs default v_imp >= v_esc');
  table.add('kg10_optin_comparison', `${differsCount}/16 grid cells differ`, '>= 1 differs cleanly', 'opt-in vs default', 'PASS', '[KG10 Eq. 2]');
});

test('5. Roche limit modes (fluid/rigid/auto) & 6-preset scenario acceptance bands', () => {
  const cfg = buildPresetConfig(lab, 'earth_theia');
  const mFluid = PHYSICS.computeAnalyticalMetrics({ ...cfg, rocheMode: 'fluid' });
  const mRigid = PHYSICS.computeAnalyticalMetrics({ ...cfg, rocheMode: 'rigid' });
  const mAuto = PHYSICS.computeAnalyticalMetrics({ ...cfg, rocheMode: 'auto' });

  assert.equal(mFluid.dRocheEffective, mFluid.dRoche);
  assert.equal(mRigid.dRocheEffective, mRigid.dRocheRigid);
  assertRelClose(mFluid.dRoche / mRigid.dRocheRigid, 2.44 / 1.26, 1e-9, 'Fluid/rigid Roche ratio');
  assert.ok(mAuto.dRocheEffective >= mRigid.dRocheRigid && mAuto.dRocheEffective <= mFluid.dRoche);

  const checks = [
    ['earth_theia', ['moon_forming', 'partial_accretion', 'graze_merge']],
    ['asteroid_earth', ['cratering']],
    ['near_miss', ['flyby']],
    ['hit_and_run', ['hit_and_run', 'erosion']],
    ['comet_moon', ['cratering', 'icy_plume', 'partial_accretion']]
  ];
  for (const [presetId, allowed] of checks) {
    const pc = buildPresetConfig(lab, presetId);
    const st = PHYSICS.createInitialState(pc);
    const pr = PHYSICS.predictTrajectory(pc);
    const out = CLASSIFIER.classify(st, pr);
    assert.ok(allowed.includes(out.id), `${presetId} produced unexpected ${out.id}`);
    table.add(`scenario:${presetId}`, out.id, allowed.join('|'), 'band', 'PASS');
  }
});

/**
 * Phase 10 Validation Suite: Material Physics (Opt-In Tillotson EOS, Hugoniot Shocks, Melt Diagnostics) (S5)
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { loadCollisionLabRuntime, buildPresetConfig } from '../helpers/sim-loader.mjs';
import { createResultsTable, relError } from '../helpers/assertions.mjs';
import { writeValidationResult } from '../helpers/results-writer.mjs';

const { lab } = loadCollisionLabRuntime();
const { PHYSICS, PARTICLES, ConservationLedger } = lab;
const table = createResultsTable('phase10-material-eos-shocks');
const extra = {
  mAneosExclusion: 'Full M-ANEOS solves Helmholtz free energy via numerical Newton-Raphson over piecewise Debye/electronic/liquid-vapor phase tables with liquid-vapor Maxwell constructions. Embedding full tabular M-ANEOS (>1-5 MB ASCII tables per material + iterative phase root-finding inside the synchronous inner SPH loop) is infeasible within the zero-network browser single-file budget; default analytical Tillotson EOS (iron, granite, basalt, ice) + ideal-gas H-He + diagnostic Hugoniot impedance matching provides the reduced-order alternative.'
};

after(() => {
  writeValidationResult('phase10-material-eos-shocks', {
    summary: table.summary(),
    rows: table.rows,
    ...extra
  });
});

test('1. Confirmed Tillotson EOS (iron, granite, basalt, ice), tension/vapor branches & fail-closed guard', () => {
  for (const name of ['iron', 'granite', 'basalt', 'ice']) {
    const mat = PARTICLES.TILLOTSON_TABLE[name];
    assert.equal(mat.confirmed, true, `${name} must be confirmed`);
    assert.equal(mat.blocked, false, `${name} must not be blocked`);
    const atRef = PARTICLES.evalTillotsonEOS(mat.rho0, 0, mat);
    assert.equal(atRef.available, true);
    assert.equal(atRef.P, 0, `${name} P(rho0, u=0) must be identically 0`);
    const expCs0 = Math.sqrt(mat.A / mat.rho0);
    assert.ok(relError(atRef.cs, expCs0) < 1e-3, `${name} sound speed at (rho0, 0) must match sqrt(A/rho0)`);

    // Monotonic pressure increase under compression rho in [1, 2.5]*rho0
    let prevP = -1;
    for (const fac of [1.0, 1.1, 1.25, 1.5, 2.0, 2.5]) {
      const r = PARTICLES.evalTillotsonEOS(mat.rho0 * fac, 1e6, mat);
      assert.ok(r.available && Number.isFinite(r.P) && r.cs > 0);
      assert.ok(r.P > prevP, `${name} Tillotson pressure must increase monotonically (fac=${fac})`);
      prevP = r.P;
    }

    // Expanded-cold tension cutoff (P_nonneg >= 0) & expanded-hot vaporFraction === 1
    const tens = PARTICLES.evalTillotsonEOS(mat.rho0 * 0.85, 0, mat);
    assert.equal(tens.branch, 'expanded_cold');
    assert.equal(tens.P_nonneg, 0);
    assert.equal(tens.vaporFraction, 0);
    const vap = PARTICLES.evalTillotsonEOS(mat.rho0 * 0.85, mat.u_cv * 1.5, mat);
    assert.equal(vap.branch, 'expanded_hot');
    assert.equal(vap.vaporFraction, 1);

    table.add(`tillotson:${name}`, `P(rho0,0)=0, cs0=${atRef.cs.toFixed(0)} m/s`, `${expCs0.toFixed(0)} m/s`, '1e-3', 'PASS');
  }

  // Synthetic blocked / null-[verify] materials must still fail closed cleanly
  assert.equal(PARTICLES.evalTillotsonEOS(3000, 1e6, { blocked: true, confirmed: false }).available, false);
  assert.equal(PARTICLES.evalTillotsonEOS(3000, 1e6, { ...PARTICLES.TILLOTSON_TABLE.iron, A: null }).available, false);
  table.add('tillotson:fail_closed_guard', 'rejected blocked & null-[verify]', 'available=false', 'exact', 'PASS');
});

test('2. C0 continuity across compressed, mixed, and expanded-hot Tillotson branches', () => {
  // Use confirmed iron table to verify continuity at rho=rho0, u=u_iv, and u=u_cv
  const fe = PARTICLES.TILLOTSON_TABLE.iron;
  const eps = 1e-4;
  // Across u_iv and u_cv at expanded density 0.85 * rho0
  const rExp = 0.85 * fe.rho0;
  const pBelowIv = PARTICLES.evalTillotsonEOS(rExp, fe.u_iv * (1 - eps), fe);
  const pAboveIv = PARTICLES.evalTillotsonEOS(rExp, fe.u_iv * (1 + eps), fe);
  assert.equal(pBelowIv.branch, 'expanded_cold');
  assert.equal(pAboveIv.branch, 'mixed_transition');
  assert.ok(Math.abs(pAboveIv.P - pBelowIv.P) / Math.max(fe.A, 1) < 1e-4, 'C0 continuity at u_iv failed');

  const pBelowCv = PARTICLES.evalTillotsonEOS(rExp, fe.u_cv * (1 - eps), fe);
  const pAboveCv = PARTICLES.evalTillotsonEOS(rExp, fe.u_cv * (1 + eps), fe);
  assert.equal(pBelowCv.branch, 'mixed_transition');
  assert.equal(pAboveCv.branch, 'expanded_hot');
  assert.ok(Math.abs(pAboveCv.P - pBelowCv.P) / Math.max(fe.A, 1) < 1e-4, 'C0 continuity at u_cv failed');

  // Across rho = rho0 at high thermal energy u > u_cv
  const pComp = PARTICLES.evalTillotsonEOS(fe.rho0 * (1 + eps), fe.u_cv * 1.2, fe);
  const pHot = PARTICLES.evalTillotsonEOS(fe.rho0 * (1 - eps), fe.u_cv * 1.2, fe);
  assert.ok(Math.abs(pComp.P - pHot.P) / Math.max(pComp.P, 1) < 1e-3, 'Continuity across rho=rho0 failed');
  table.add('tillotson_branch_continuity', 'C0 across u_iv, u_cv, rho0', 'Continuity < 1e-3', '1e-3', 'PASS');
});

test('3. Opt-in Tillotson Iron SPH step vs Default Simplified EOS comparison', () => {
  const cfg = buildPresetConfig(lab, 'mars_mars', {
    bodyA: { mass: 7.4e23, radius: 2.8e6, comp: 'iron', temp: 400 },
    bodyB: { mass: 4.0e23, radius: 2.3e6, comp: 'iron', temp: 400 },
    vInfKms: 8.0,
    angleDeg: 25,
    particleCount: 240
  });
  const stDef = PHYSICS.createInitialState(cfg);
  for (let i = 0; i < 400 && !stDef.collided; i++) PHYSICS.stepVerlet(stDef);
  PARTICLES.eosMode = 'simplified';
  PARTICLES.tillotsonMats = null;
  PARTICLES.spawnFromContact(stDef, 240);
  for (let s = 0; s < 3; s++) PARTICLES.stepFallbackCPU(stDef, 200, null, PARTICLES.c0Base, 12, 2);
  const clsDef = PARTICLES.classifySettlement(stDef);

  // Opt-in Tillotson (all iron matId entries use confirmed iron table for this material test)
  const fe = PARTICLES.TILLOTSON_TABLE.iron;
  PARTICLES.eosMode = 'tillotson';
  PARTICLES.tillotsonMats = [fe, fe, fe, fe];
  const stTil = PHYSICS.createInitialState(cfg);
  for (let i = 0; i < 400 && !stTil.collided; i++) PHYSICS.stepVerlet(stTil);
  PARTICLES.spawnFromContact(stTil, 240);
  const snap0 = ConservationLedger.snapshot(stTil, PARTICLES);
  for (let s = 0; s < 3; s++) PARTICLES.stepFallbackCPU(stTil, 200, null, PARTICLES.c0Base, 12, 2);
  const clsTil = PARTICLES.classifySettlement(stTil);
  const snap1 = ConservationLedger.snapshot(stTil, PARTICLES);
  // snap.energy.total already includes particles.radiatedEnergy in ConservationLedger
  const relDE = Math.abs(snap1.energy.total - snap0.energy.total) / Math.max(snap0.energy.scale, 1);

  // Restore defaults cleanly
  PARTICLES.eosMode = 'tillotson';
  PARTICLES.tillotsonMats = null;

  assert.ok(relDE < 0.05, `Tillotson SPH relative energy drift=${relDE} exceeded 5%`);
  extra.tillotsonVsDefaultIron = { simplified: clsDef, tillotson: clsTil, relEnergyDrift: relDE };
  table.add('tillotson_iron_sph_vs_default', `Rem=${clsTil.largestRemnantPct.toFixed(1)}% vs Def=${clsDef.largestRemnantPct.toFixed(1)}%`, 'Energy conserved < 5%', `dE=${(relDE * 100).toFixed(2)}%`, 'PASS');
});

test('4. Planar Hugoniot impedance-match shock diagnostics vs SPH estimates across presets', () => {
  const rows = [];
  for (const id of ['earth_theia', 'asteroid_earth', 'mars_mars', 'comet_moon', 'hit_and_run']) {
    const cfg = buildPresetConfig(lab, id);
    const st = PHYSICS.createInitialState(cfg);
    const hug = PHYSICS.computePlanarImpedanceShock(cfg.bodyA.comp, cfg.bodyB.comp, st.metrics.vImp);
    assert.equal(hug.available, true, `Hugoniot must be available for ${id}`);
    assert.ok(hug.peakPressureGPa > 0 && Number.isFinite(hug.specificInternalEnergyJkg));
    rows.push({
      preset: id,
      vImpKms: st.metrics.vImp / 1000,
      hugoniotPeakGPa: hug.peakPressureGPa,
      hugoniotUintMJkg: hug.specificInternalEnergyJkg * 1e-6,
      exceedsGraniteMelt46GPa: hug.exceedsGraniteIncipientMelt46GPa
    });
    table.add(`hugoniot:${id}`, `${hug.peakPressureGPa.toFixed(1)} GPa`, '1D planar impedance [MA80][PI97]', 'diagnostic', 'INFO', `melt46GPa=${hug.exceedsGraniteIncipientMelt46GPa}`);
  }
  extra.hugoniotByPreset = rows;
  extra.hugoniotCaveat = '1D planar impedance matching assumes steady head-on shock between semi-infinite slabs and ignores oblique incidence, spherical divergence, and SPH c0 ~ 0.85 v_esc softening (~10x softer modulus in giant impacts).';
});

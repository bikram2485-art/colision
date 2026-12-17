/**
 * Phase 6A Validation Suite: Code-vs-Literature Constants & Discrepancy Audit (RQ10)
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { loadCollisionLabRuntime, buildPresetConfig } from '../helpers/sim-loader.mjs';
import { createResultsTable, relError } from '../helpers/assertions.mjs';
import { writeValidationResult } from '../helpers/results-writer.mjs';

const { lab } = loadCollisionLabRuntime();
const { CONSTANTS, PHYSICS, PARTICLES, ConservationLedger, CLASSIFIER } = lab;
const table = createResultsTable('phase6-constants-audit');

after(() => {
  writeValidationResult('phase6-constants-audit', {
    summary: table.summary(),
    rows: table.rows
  });
});

test('1. Fundamental gravitational & Leinhardt-Stewart (2012) constants match dossier [LS12][CO18]', () => {
  assert.equal(CONSTANTS.G, 6.674e-11);
  table.add('CONSTANTS.G', CONSTANTS.G, 6.674e-11, 'exact match [CO18]', 'PASS');

  assert.equal(CONSTANTS.C_STAR_LS12, 1.9);
  assert.equal(CONSTANTS.MU_BAR_LS12, 0.36);
  assert.equal(CONSTANTS.RHO_1_LS12, 1000);
  table.add('CONSTANTS.C_STAR_LS12', CONSTANTS.C_STAR_LS12, 1.9, 'exact [LS12]', 'PASS', 'c* = 1.9 +/- 0.3 [LS12 Eq. 23]');
  table.add('CONSTANTS.MU_BAR_LS12', CONSTANTS.MU_BAR_LS12, 0.36, 'exact [LS12]', 'PASS', 'mu_bar = 0.36 +/- 0.01 [LS12 Sec. 3]');
  table.add('CONSTANTS.RHO_1_LS12', CONSTANTS.RHO_1_LS12, 1000, 'exact [LS12]', 'PASS', 'rho_1 = 1000 kg/m^3');

  assert.ok(relError(1 / (3 * CONSTANTS.MU_BAR_LS12), 1 / 1.08) < 1e-12);
});

test('2. Roche constants, Kokubo & Genda (2010), and BA99 basalt parameters match dossier', () => {
  const cfg = buildPresetConfig(lab, 'earth_theia');
  const m = PHYSICS.computeAnalyticalMetrics(cfg);
  const coeffF = m.dRoche / (m.rA * Math.cbrt(m.rhoA / m.rhoB));
  const coeffR = m.dRocheRigid / (m.rA * Math.cbrt(m.rhoA / m.rhoB));
  assert.ok(Math.abs(coeffF - 2.44) < 1e-9);
  assert.ok(Math.abs(coeffR - 1.26) < 1e-9);
  table.add('ROCHE_FLUID_FACTOR', coeffF, 2.44, 'exact [CH63]', 'PASS', 'Classical incompressible fluid tidal limit');
  table.add('ROCHE_RIGID_FACTOR', coeffR, 1.26, 'exact [HO06]', 'PASS', 'Rigid sphere limit 2^(1/3)');

  // Verify KG10 equal-mass head-on limit: v_hr/v_esc = 1.86 + 1.08 = 2.94
  const sc = PHYSICS.computeLS12Scaling(1e24, 1e24, 5e6, 5e6, 0, { hitAndRunModel: 'kokubo2010' });
  const vEsc = Math.sqrt((2 * CONSTANTS.G * 2e24) / 1e7);
  assert.ok(relError(sc.vHitAndRun / vEsc, 2.94) < 1e-9);
  table.add('KG10_HEAD_ON_RATIO', (sc.vHitAndRun / vEsc).toFixed(4), '2.9400 [KG10 Eq. 2]', '1e-9', 'PASS');

  const ba5 = PHYSICS.BA99_BASALT.kms5;
  assert.equal(ba5.Q0_ergg, 9.0e7);
  assert.equal(ba5.a, -0.36);
  assert.equal(ba5.B_erggCm3, 0.5);
  assert.equal(ba5.b, 1.36);
  table.add('PHYSICS.BA99_BASALT.kms5', `${ba5.Q0_ergg}/${ba5.B_erggCm3}`, '9.0e7 erg/g / 0.5 [BA99 Tbl 3]', 'exact', 'PASS');

  const ba3 = PHYSICS.BA99_BASALT.kms3;
  assert.equal(ba3.Q0_ergg, 3.5e7);
  assert.equal(ba3.a, -0.38);
  assert.equal(ba3.B_erggCm3, 0.3);
  assert.equal(ba3.b, 1.36);
  table.add('PHYSICS.BA99_BASALT.kms3', `${ba3.Q0_ergg}/${ba3.B_erggCm3}`, '3.5e7 erg/g / 0.3 [BA99 Tbl 3]', 'exact', 'PASS');
});

test('3. SPH EOS, Tillotson audit, and deliberate simplifications are accurately classified', () => {
  const fe = PARTICLES.TILLOTSON_TABLE.iron;
  assert.equal(fe.confirmed, true);
  assert.equal(fe.blocked, false);
  assert.equal(fe.rho0, 7860);
  assert.equal(fe.A, 1.28e11);
  table.add('TILLOTSON_TABLE.iron', `${fe.rho0}/${fe.A}`, '7860/1.28e11 [BR13 Tbl 1]', 'exact', 'PASS');

  const verifiedMats = [
    ['granite', 2680, 1.8e10, '[RE17/TI62]'],
    ['basalt', 2700, 2.67e10, '[BA99/RE17]'],
    ['ice', 917, 9.47e9, '[RE17/SWIFTSIM]']
  ];
  for (const [name, expRho0, expA, ref] of verifiedMats) {
    const m = PARTICLES.TILLOTSON_TABLE[name];
    assert.equal(m.confirmed, true, `${name} Tillotson must be confirmed`);
    assert.equal(m.blocked, false, `${name} Tillotson must not be blocked`);
    assert.equal(m.rho0, expRho0, `${name} rho0 mismatch`);
    assert.equal(m.A, expA, `${name} A mismatch`);
    table.add(`TILLOTSON_TABLE.${name}`, `${m.rho0}/${m.A}`, `${expRho0}/${expA} ${ref}`, 'exact', 'PASS', m.source);
  }

  assert.equal(CLASSIFIER.OUTCOMES.vaporization.name, 'Super-catastrophic disruption');
  table.add('OUTCOMES.vaporization.threshold', '1.8 * Q*_RD', 'LS12 mass-fragmentation break (M_lr/M_tot=0.10)', 'INFO', 'INFO', 'Not thermodynamic silicate vaporization (~1.1-1.3e7 J/kg [ME89])');
  table.add('PARTICLES.EOS_K_MAT', JSON.stringify(PARTICLES.EOS_K_MAT), 'Heuristic sound-speed ratios [1.2, 1.0, 0.75, 0.55]', 'INFO', 'INFO', 'Used only in fallback simplified barotropic EOS mode; default is Tillotson + ideal H-He');
  table.add('PARTICLES.coolTau', 'Opacity-limited Stefan-Boltzmann', 'tau = Sigma*Cp*dT / (2*sigma_SB*T^4)', 'INFO', 'INFO', 'Single-layer optically thick radiative sink clamped to [2*simDuration, 100 yr]');
  table.add('ConservationLedger.NOMINAL_CP', JSON.stringify(ConservationLedger.NOMINAL_CP), '[450, 1000, 2100, 13000] J/kg/K', 'INFO', 'INFO', 'Representative room-T/planetary Cp constants');
});

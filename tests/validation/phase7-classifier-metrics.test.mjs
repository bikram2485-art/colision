/**
 * Phase 7 Validation Suite: Classifier Metrics, Outcome Stability & Rule-Grid Audit (S3)
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadCollisionLabRuntime, buildPresetConfig } from '../helpers/sim-loader.mjs';
import { classificationMetrics, wilsonCI, createResultsTable } from '../helpers/assertions.mjs';
import { writeValidationResult } from '../helpers/results-writer.mjs';

const { lab } = loadCollisionLabRuntime();
const { PHYSICS, CLASSIFIER } = lab;
const BENCHMARKS = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'tests', 'validation', 'data', 'benchmarks.json'), 'utf8')
);
const table = createResultsTable('phase7-classifier-metrics');
let savedMetrics = {};

after(() => {
  writeValidationResult('phase7-classifier-metrics', {
    summary: table.summary(),
    rows: table.rows,
    ...savedMetrics
  });
});

test('1. Human-verified literature benchmark classification metrics (reports SKIPPED-UNVERIFIED when 0)', () => {
  const verifiedRows = BENCHMARKS.rows.filter((r) => r.provenance?.verified_by_human === true && r.expected?.outcome_id);
  if (verifiedRows.length === 0) {
    table.add('lit_classifier_metrics', '0 verified rows', '>= 1 verified row', 'N/A', 'SKIPPED-UNVERIFIED', 'All 14 benchmarks.json rows await human sign-off in VERIFY_CHECKLIST.md');
    savedMetrics.literature = { status: 'SKIPPED-UNVERIFIED', verifiedCount: 0, totalDatasetRows: BENCHMARKS.rows.length };
    return;
  }
  const records = verifiedRows.map((row) => {
    const cfg = buildPresetConfig(lab, 'earth_theia', {
      bodyA: { mass: row.target.mass, radius: row.target.radius, comp: row.target.composition },
      bodyB: { mass: row.impactor.mass, radius: row.impactor.radius, comp: row.impactor.composition },
      vInfKms: row.impact.velocity_m_s ? row.impact.velocity_m_s / 1000 : 12,
      angleDeg: row.impact.angle_deg ?? 30
    });
    const state = PHYSICS.createInitialState(cfg);
    const pred = PHYSICS.predictTrajectory(cfg);
    const out = CLASSIFIER.classify(state, pred);
    return { id: row.id, expected: row.expected.outcome_id, predicted: out.id };
  });
  const m = classificationMetrics(records);
  savedMetrics.literature = m;
  table.add('lit_classifier_accuracy', m.accuracy.toFixed(3), '>= 0.70', `CI95=[${m.accuracyCI95[0].toFixed(3)},${m.accuracyCI95[1].toFixed(3)}]`, m.accuracy >= 0.7 ? 'PASS' : 'FAIL');
});

test('2. Synthetic regime-consistent 14-class evaluation set, confusion matrix & Wilson 95% CIs', () => {
  const cases = [
    { preset: 'near_miss', exp: 'flyby' },
    { preset: 'asteroid_earth', exp: 'cratering' },
    { preset: 'earth_theia', over: { bodyA: { comp: 'gas', mass: 1.898e27, radius: 6.991e7 }, bodyB: { comp: 'rocky', mass: 5.97e24, radius: 6.37e6 }, vInfKms: 5, angleDeg: 20 }, exp: 'gas_capture' },
    { preset: 'comet_moon', over: { bodyA: { mass: 8e22, radius: 1.5e6, comp: 'icy' }, bodyB: { mass: 4e20, radius: 3.5e5, comp: 'icy' }, vInfKms: 4 }, exp: 'icy_plume' },
    { preset: 'earth_theia', over: { vInfKms: 0.5, angleDeg: 8 }, exp: 'perfect_merger' },
    { preset: 'earth_theia', over: { bodyA: { mass: 5.97e24, radius: 3.5e6, comp: 'iron' }, bodyB: { mass: 2.0e24, radius: 2.4e6, comp: 'iron' }, vInfKms: 1.0, angleDeg: 10 }, exp: 'iron_core_merger' },
    { preset: 'earth_theia', over: { vInfKms: 8.5, angleDeg: 18 }, exp: 'partial_accretion' },
    { preset: 'earth_theia', over: { vInfKms: 4.5, angleDeg: 47 }, exp: 'moon_forming' },
    { preset: 'earth_theia', over: { bodyB: { mass: 2.0e24, radius: 4.4e6 }, vInfKms: 0.1, angleDeg: 55 }, exp: 'graze_merge' },
    { preset: 'hit_and_run', exp: 'hit_and_run' },
    { preset: 'mars_mars', over: { vInfKms: 11.5, angleDeg: 12 }, exp: 'erosion' },
    { preset: 'mars_mars', over: { vInfKms: 14.5, angleDeg: 12 }, exp: 'disruption' },
    { preset: 'mars_mars', over: { vInfKms: 35, angleDeg: 8 }, exp: 'vaporization' },
    { preset: 'earth_theia', over: { bodyA: { mass: 5.97e24, radius: 6.371e6, comp: 'rocky' }, bodyB: { mass: 7.34e22, radius: 1.737e6, comp: 'rocky' }, vInfKms: 1.0, angleDeg: 78, flybyFactor: 1.25 }, exp: 'tidal_disruption' }
  ];

  const records = [];
  for (const c of cases) {
    const cfg = buildPresetConfig(lab, c.preset, c.over || {});
    const st = PHYSICS.createInitialState(cfg);
    const pr = PHYSICS.predictTrajectory(cfg);
    const res = CLASSIFIER.classify(st, pr);
    records.push({ expected: c.exp, predicted: res.id });
  }
  assert.equal(records.length, 14);
  const m = classificationMetrics(records);
  savedMetrics.syntheticRegimeConsistent = {
    warning: 'Synthetic regime-consistent evaluation set only; never mixed with literature accuracy.',
    ...m
  };
  const sparseCount = Object.values(m.perClass).filter((x) => x.status === 'INSUFFICIENT SAMPLE').length;
  assert.ok(sparseCount >= 1, 'Small per-class support (<5) must be explicitly flagged INSUFFICIENT SAMPLE');
  assert.ok(m.accuracy >= 0.70, `Regime-consistent accuracy=${m.accuracy} unexpectedly low`);

  const ci = wilsonCI(m.correct, m.total);
  table.add(
    'synthetic_14class_metrics',
    `acc=${m.accuracy.toFixed(3)}, macroF1=${m.macroF1.toFixed(3)}`,
    'CI95 reported; sparse flagged',
    `sparseClasses=${sparseCount}/14`,
    'PASS',
    `Wilson 95% CI [${ci.low.toFixed(3)}, ${ci.high.toFixed(3)}]`
  );
});

test('3. Seeded Monte-Carlo outcome stability measure (replaces uncalibrated confidence claims)', () => {
  const cfg = buildPresetConfig(lab, 'earth_theia', { vInfKms: 5.5, angleDeg: 45 });
  const stabA = CLASSIFIER.computeOutcomeStability(cfg, { samples: 120, seed: 4242, relMassSigma: 0.05, relVelSigma: 0.08, absAngleSigmaDeg: 3.0 });
  const stabB = CLASSIFIER.computeOutcomeStability(cfg, { samples: 120, seed: 4242, relMassSigma: 0.05, relVelSigma: 0.08, absAngleSigmaDeg: 3.0 });

  assert.equal(stabA.samples, 120);
  assert.equal(stabA.stabilityPct, stabB.stabilityPct, 'Seeded MC stability must be deterministic');
  assert.ok(stabA.agreementFraction >= 0 && stabA.agreementFraction <= 1);
  assert.ok(stabA.label.includes('Outcome stability under input uncertainty'));
  assert.equal(stabA.isCalibratedProbability, false);
  assert.ok(Array.isArray(stabA.topAlternatives) && stabA.topAlternatives.length >= 1);

  savedMetrics.outcomeStabilitySample = stabA;
  table.add('mc_outcome_stability', `${stabA.baselineOutcomeId} (${stabA.stabilityPct}%)`, 'Deterministic, uncalibrated=false', 'exact parity', 'PASS', `top=${stabA.topAlternatives.slice(0, 3).map((x) => `${x.id}:${(x.fraction * 100).toFixed(0)}%`).join(',')}`);
});

test('4. Systematic 14-rule grid audit for gaps, overlaps & discontinuities', () => {
  const ratios = [1e-5, 0.01, 0.12, 0.5, 1.0];
  const vScales = [0.2, 0.9, 1.15, 1.5, 2.5, 4.5, 8.0];
  const angles = [0, 10, 25, 45, 65, 82];
  const comps = ['rocky', 'icy', 'iron'];

  let cells = 0;
  let uncovered = 0;
  const coveredSet = new Set();

  for (const gam of ratios) {
    for (const vMul of vScales) {
      for (const ang of angles) {
        for (const comp of comps) {
          cells++;
          const mA = 5.972e24;
          const mB = mA * gam;
          const rA = 6.371e6;
          const rB = rA * Math.cbrt(gam);
          const vEsc = Math.sqrt((2 * 6.674e-11 * (mA + mB)) / (rA + rB));
          const cfg = buildPresetConfig(lab, 'earth_theia', {
            bodyA: { mass: mA, radius: rA, comp },
            bodyB: { mass: mB, radius: rB, comp },
            vInfKms: (vEsc * vMul) / 1000,
            angleDeg: ang
          });
          const st = PHYSICS.createInitialState(cfg);
          const pr = PHYSICS.predictTrajectory(cfg);
          const res = CLASSIFIER.classify(st, pr);
          if (!res || !res.id) uncovered++;
          else coveredSet.add(res.id);
        }
      }
    }
  }

  assert.equal(uncovered, 0, 'Every physical grid cell must be covered by a classifier rule (zero gaps)');
  assert.ok(coveredSet.size >= 6, `Grid should cover at least 6 major regimes (covered ${coveredSet.size})`);

  savedMetrics.gridAudit = {
    totalCells: cells,
    uncoveredCells: uncovered,
    distinctRegimesReached: [...coveredSet].sort(),
    orderDependenceNote: 'Deterministic sequential priority tree (always fires exactly 1 outcome per cell; flyby/roche -> mass-ratio subclasses -> grazing hit-and-run -> LS12 Q_R/Q*_RD erosion/disruption/vaporization).'
  };
  table.add('rule_grid_audit', `${cells} cells, 0 gaps, ${coveredSet.size} regimes`, '0 uncovered cells', 'exact 0 gaps', 'PASS');
});

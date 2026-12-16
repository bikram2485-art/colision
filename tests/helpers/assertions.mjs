/**
 * Validation assertion, statistical metric, and results-table helpers.
 */
import assert from 'node:assert/strict';

export function relError(measured, reference) {
  if (!Number.isFinite(measured) || !Number.isFinite(reference)) return NaN;
  const denom = Math.abs(reference);
  if (denom === 0) return Math.abs(measured);
  return Math.abs(measured - reference) / denom;
}

export function assertRelClose(measured, reference, maxRelTol, label = 'value') {
  const err = relError(measured, reference);
  assert.ok(
    Number.isFinite(err) && err <= maxRelTol,
    `${label}: measured=${measured}, reference=${reference}, relErr=${err} > tol=${maxRelTol}`
  );
  return err;
}

/**
 * Wilson score 95% binomial confidence interval [BR01 / Wilson 1927].
 */
export function wilsonCI(k, n, z = 1.959963984540054) {
  if (!(n > 0)) return { p: 0, low: 0, high: 0, n: 0, k: 0 };
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return {
    p,
    low: Math.max(0, center - half),
    high: Math.min(1, center + half),
    n,
    k
  };
}

/**
 * Multi-class confusion matrix, accuracy, Wilson 95% CI, and per-class P/R/F1.
 */
export function classificationMetrics(records, classes = null) {
  const set = new Set(classes || []);
  for (const r of records) {
    if (r.expected) set.add(r.expected);
    if (r.predicted) set.add(r.predicted);
  }
  const labels = [...set].sort();
  const matrix = {};
  for (const exp of labels) {
    matrix[exp] = {};
    for (const pred of labels) matrix[exp][pred] = 0;
  }
  let correct = 0;
  for (const r of records) {
    if (!matrix[r.expected]) matrix[r.expected] = {};
    matrix[r.expected][r.predicted] = (matrix[r.expected][r.predicted] || 0) + 1;
    if (r.expected === r.predicted) correct++;
  }
  const total = records.length;
  const accCI = wilsonCI(correct, total);
  const perClass = {};
  let macroF1Sum = 0;
  let macroClasses = 0;
  let weightedF1Sum = 0;
  let supportTotal = 0;

  for (const cls of labels) {
    const tp = matrix[cls]?.[cls] || 0;
    let fp = 0;
    let fn = 0;
    for (const other of labels) {
      if (other !== cls) {
        fp += matrix[other]?.[cls] || 0;
        fn += matrix[cls]?.[other] || 0;
      }
    }
    const support = tp + fn;
    const prec = tp + fp > 0 ? tp / (tp + fp) : 0;
    const rec = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
    const sparse = support < 5;
    perClass[cls] = {
      support,
      tp,
      fp,
      fn,
      precision: prec,
      recall: rec,
      f1,
      status: sparse ? 'INSUFFICIENT SAMPLE' : 'OK'
    };
    if (support > 0) {
      macroF1Sum += f1;
      macroClasses++;
      weightedF1Sum += f1 * support;
      supportTotal += support;
    }
  }

  return {
    total,
    correct,
    accuracy: total > 0 ? correct / total : 0,
    accuracyCI95: [accCI.low, accCI.high],
    macroF1: macroClasses > 0 ? macroF1Sum / macroClasses : 0,
    weightedF1: supportTotal > 0 ? weightedF1Sum / supportTotal : 0,
    labels,
    perClass,
    matrix
  };
}

export function createResultsTable(suiteName) {
  const rows = [];
  function add(id, measured, reference, tolerance, status, notes = '') {
    rows.push({ id, measured, reference, tolerance, status, notes });
  }
  function summary() {
    const counts = { PASS: 0, FAIL: 0, INFO: 0, 'SKIPPED-UNVERIFIED': 0, BLOCKED: 0 };
    for (const r of rows) counts[r.status] = (counts[r.status] || 0) + 1;
    return { suite: suiteName, total: rows.length, ...counts };
  }
  return { rows, add, summary };
}

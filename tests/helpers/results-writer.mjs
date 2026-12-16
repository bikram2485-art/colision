/**
 * Provenance-aware JSON results writer for tests/validation/results/*.json.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const RESULTS_DIR = path.join(process.cwd(), 'tests', 'validation', 'results');

export function envMetadata() {
  const cpus = os.cpus() || [];
  return {
    nodeVersion: process.version,
    platform: `${os.platform()}-${os.release()}`,
    arch: os.arch(),
    cpuModel: cpus[0]?.model || 'unknown',
    cpuCount: cpus.length
  };
}

export function writeValidationResult(suiteKey, payload) {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const record = {
    schema: 'collisionlab-validation-result-v1',
    suite: suiteKey,
    generatedAt: new Date().toISOString(),
    environment: envMetadata(),
    ...payload
  };
  const outPath = path.join(RESULTS_DIR, `${suiteKey}.json`);
  fs.writeFileSync(outPath, JSON.stringify(record, null, 2) + '\n', 'utf8');
  return outPath;
}

export function readValidationResults() {
  if (!fs.existsSync(RESULTS_DIR)) return {};
  const out = {};
  for (const f of fs.readdirSync(RESULTS_DIR).sort()) {
    if (!f.endsWith('.json')) continue;
    try {
      out[f.replace(/\.json$/, '')] = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, f), 'utf8'));
    } catch {}
  }
  return out;
}

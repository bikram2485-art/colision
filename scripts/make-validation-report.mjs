/**
 * Programmatic Validation Report Generator (S9)
 * Reads all JSON results under tests/validation/results/ and builds docs/VALIDATION_REPORT.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readValidationResults, envMetadata } from '../tests/helpers/results-writer.mjs';

const results = readValidationResults();
const env = envMetadata();
const benchmarks = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'tests', 'validation', 'data', 'benchmarks.json'), 'utf8')
);

const lines = [];
lines.push('# CollisionLab — Verification & Validation Report');
lines.push('');
lines.push(`*Generated automatically by \`scripts/make-validation-report.mjs\` on ${new Date().toISOString()}.*`);
lines.push('');
lines.push('## 1. Scientific Purpose & Model Scope');
lines.push('');
lines.push('CollisionLab is an interactive, browser-based educational and exploratory planetary collision simulator combining:');
lines.push('- 3D/2D fixed/adaptive and time-symmetric adaptive Velocity Verlet orbital mechanics (`G = 6.674e-11`);');
lines.push('- Gravity-regime Leinhardt & Stewart (2012) scaling (`c* = 1.9`, `mu_bar = 0.36`, `rho_1 = 1000 kg/m^3`), plus **opt-in** BA99 basalt strength, Kokubo & Genda (2010) hit-and-run curve, and `fluid/rigid/auto` Roche modes;');
lines.push('- A 14-outcome swap-invariant rule classifier with Monte-Carlo input-uncertainty **Outcome Stability** (`computeOutcomeStability`, uncalibrated);');
lines.push('- A closure-free Float64-internal cubic-spline SPH post-contact solver with cold-barotropic + ideal-gas EOS (and **opt-in** confirmed Iron Tillotson EOS), radiative cooling, pairwise gravity for `N <= 1000`, and exact-gradient COM monopole gravity for `N > 1000`.');
lines.push('');
lines.push('## 2. Environment & Reproducibility Provenance');
lines.push('');
lines.push(`- **Node.js**: \`${env.nodeVersion}\``);
lines.push(`- **Platform / Arch**: \`${env.platform}\` / \`${env.arch}\``);
lines.push(`- **CPU**: ${env.cpuModel} (${env.cpuCount} cores)`);
lines.push(`- **Reproduction**: \`npm run validate && npm run validate:all\``);
lines.push('- **Optional External N-Body Check**: `python3 scripts/rebound_compare.py` (requires `pip install -r requirements.txt`)');
lines.push('');
lines.push('## 3. Suite Summary from Recorded JSON Results');
lines.push('');
lines.push('| Suite JSON | Pass | Fail | Info | Skip/Blocked |');
lines.push('|---|---:|---:|---:|---:|');
for (const [key, data] of Object.entries(results)) {
  if (key === 'baseline' || !data?.summary) continue;
  const s = data.summary;
  const sb = (s['SKIPPED-UNVERIFIED'] || 0) + (s.BLOCKED || 0);
  lines.push(`| \`${key}\` | ${s.PASS || 0} | ${s.FAIL || 0} | ${s.INFO || 0} | ${sb} |`);
}
lines.push('');
lines.push('## 4. Literature Benchmark Verification Status');
lines.push('');
lines.push(`- **Total rows in \`benchmarks.json\`**: ${benchmarks.rows.length}`);
lines.push(`- **Verified by human**: ${benchmarks.rows.filter((r) => r.provenance?.verified_by_human).length}`);
lines.push(`- **Pending verification / \`[verify]\`**: ${benchmarks.rows.filter((r) => !r.provenance?.verified_by_human).length} (see \`tests/validation/data/VERIFY_CHECKLIST.md\`)`);
lines.push('');
if (results['phase8-sph-convergence']) {
  const p8 = results['phase8-sph-convergence'];
  lines.push('## 5. SPH Analytic Tests & Monopole Gravity Diagnostics');
  lines.push('');
  if (p8.sodShockTube) lines.push(`- **2D Sod Shock Tube** (fixed-h): \`N=${p8.sodShockTube.N}\`, \`L1(rho)=${p8.sodShockTube.l1Rho.toFixed(4)}\`, \`L1(P)=${p8.sodShockTube.l1Pressure.toFixed(4)}\` — ${p8.sodShockTube.caveat}`);
  if (p8.sedovTaylor) lines.push(`- **3D Sedov-Taylor** (\`gamma=5/3\`, \`beta=1.1517\`): \`R_sim=${p8.sedovTaylor.rSim.toFixed(3)}\` vs \`R_exact=${p8.sedovTaylor.rExact.toFixed(3)}\` (relErr=${(p8.sedovTaylor.relError * 100).toFixed(1)}%).`);
  if (p8.laneEmden) lines.push(`- **3D Lane-Emden \`n=1\`**: \`v_rms / v_esc = ${(p8.laneEmden.vRmsOverVesc * 100).toFixed(1)}%\` over \`2 t_dyn\`.`);
  if (p8.monopoleAccuracy) {
    const q = p8.monopoleAccuracy.forceErrorAtN1500;
    lines.push(`- **Monopole vs Pairwise at N=1500**: force error median \`${(q.median * 100).toFixed(1)}%\`, p95 \`${(q.p95 * 100).toFixed(1)}%\`, p99 \`${(q.p99 * 100).toFixed(1)}%\`.`);
  }
  lines.push('');
}
if (results['uq-sensitivity']?.morrisSensitivityTornado) {
  lines.push('## 6. Morris Sensitivity Ranking (`earth_theia` Remnant Mass)');
  lines.push('');
  lines.push('| Factor | `mu*` (Remnant sensitivity) | `sigma` (Nonlinearity/Interaction) |');
  lines.push('|---|---:|---:|');
  for (const row of results['uq-sensitivity'].morrisSensitivityTornado) {
    lines.push(`| \`${row.factor}\` | ${row.muStarRemnant.toFixed(4)} | ${row.sigmaRemnant.toFixed(4)} |`);
  }
  lines.push('');
}
lines.push('## 7. Validity Envelope & Scope Exclusions');
lines.push('');
lines.push('| Axis | Trustworthy Envelope (Numerical/Gravity) | Illustrative / Scope Excluded |');
lines.push('|---|---|---|');
lines.push('| Body Radius / Mass | Gravity-dominated planets (`R >= 100 km`); opt-in BA99 basalt `R >= 10 m` | Icy small bodies (`[verify]` BA99 ice); porous/rubble friction & spin strength |');
lines.push('| Velocity & Relativistic | Non-relativistic (`v < 300 km/s`); orbital Verlet well-resolved up to `100+` orbits | Hyper-velocity relativistic collisions; shock Hugoniot EOS of silicate/ice (`BLOCKED`) |');
lines.push('| Post-Impact Hydrodynamics | Qualitative bulk momentum/remnant bins (`N <= 1000` exact pairwise gravity) | Quantitative `N > 1000` secondary clump tides (monopole), thermodynamic vapor fraction (`M-ANEOS`), core-mantle chemistry |');
lines.push('| Classifier Confidence | Input-uncertainty stability (`computeOutcomeStability`) | Calibrated real-world outcome probabilities |');
lines.push('');
lines.push('## 8. Primary Source Bibliography (Part A Dossier)');
lines.push('');
lines.push('- **[LS12]** Leinhardt, Z. M. & Stewart, S. T. (2012), *ApJ* 745:79, arXiv:1106.6084');
lines.push('- **[KG10]** Kokubo, E. & Genda, H. (2010), *ApJL* 714:L21, arXiv:1003.3095');
lines.push('- **[BA99]** Benz, W. & Asphaug, E. (1999), *Icarus* 142:5–20');
lines.push('- **[CA04]** Canup, R. M. (2004), *Icarus* 168:433–456');
lines.push('- **[CS12]** Cuk, M. & Stewart, S. T. (2012), *Science* 338:1047–1052');
lines.push('- **[BE07]** Benz, W., Anic, A., Horner, J. & Whitby, J. A. (2007), *SSR* 132:189–202');
lines.push('- **[TI62] / [BR13]** Tillotson, J. H. (1962), GA-3216; Brundage, A. L. (2013), SAND2013-8824C');
lines.push('- **[HM95]** Hut, P., Makino, J. & McMillan, S. (1995), *ApJL* 443:L93–L96');
lines.push('- **[MO92] / [SP10] / [PR12]** Monaghan (1992); Springel (2010); Price (2012)');
lines.push('- **[HO06]** Holsapple, K. A. & Michel, P. (2006), *Icarus* 183:331–348');
lines.push('');

fs.mkdirSync(path.join(process.cwd(), 'docs'), { recursive: true });
const outPath = path.join(process.cwd(), 'docs', 'VALIDATION_REPORT.md');
fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
console.log(`Generated ${outPath}`);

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
lines.push('- A closure-free Float64-internal cubic-spline SPH post-contact solver with adaptive per-particle smoothing lengths (`~50` neighbors 3D), Balsara switch + Morris–Monaghan (1997) time-dependent artificial viscosity, default **Tillotson EOS** (iron, granite, basalt, ice) + ideal-gas H–He (with simplified barotropic fallback), differentiated hydrostatically relaxed bodies, opacity-limited radiative cooling, pairwise Plummer gravity for `N <= 1000`, and a **Barnes–Hut octree** (`theta = 0.6`, quadrupole moments, residual force/torque removal) for `N > 1000`, handing off bound debris after the shock phase to a rigid-core N-body fast-forward stage.');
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
const verifiedSourceCount = benchmarks.rows.filter((r) => r.provenance?.status_code === 'VERIFIED').length;
const unverifiedSourceCount = benchmarks.rows.length - verifiedSourceCount;
lines.push(`- **Total rows in \`benchmarks.json\`**: ${benchmarks.rows.length}`);
lines.push(`- **Audited against open-access primary full text (arXiv)**: ${verifiedSourceCount}`);
lines.push(`- **Abstract-only / Not-verified (paywalled or unretrieved, flagged \`[verify]\`)**: ${unverifiedSourceCount}`);
lines.push(`- **Verified by human sign-off (\`verified_by_human: true\`)**: ${benchmarks.rows.filter((r) => r.provenance?.verified_by_human).length}`);
lines.push(`- **Pending human sign-off**: ${benchmarks.rows.filter((r) => !r.provenance?.verified_by_human).length} (see \`tests/validation/data/VERIFY_CHECKLIST.md\`)`);
lines.push('');
if (results['phase8-sph-convergence']) {
  const p8 = results['phase8-sph-convergence'];
  lines.push('## 5. SPH Analytic Tests & Barnes–Hut Gravity Diagnostics');
  lines.push('');
  if (p8.sodShockTube) lines.push(`- **2D Sod Shock Tube** (fixed-h): \`N=${p8.sodShockTube.N}\`, \`L1(rho)=${p8.sodShockTube.l1Rho.toFixed(4)}\`, \`L1(P)=${p8.sodShockTube.l1Pressure.toFixed(4)}\` — ${p8.sodShockTube.caveat}`);
  if (p8.sedovTaylor) lines.push(`- **3D Sedov-Taylor** (\`gamma=5/3\`, \`beta=1.1517\`): \`R_sim=${p8.sedovTaylor.rSim.toFixed(3)}\` vs \`R_exact=${p8.sedovTaylor.rExact.toFixed(3)}\` (relErr=${(p8.sedovTaylor.relError * 100).toFixed(1)}%).`);
  if (p8.laneEmden) lines.push(`- **3D Lane-Emden \`n=1\`**: \`v_rms / v_esc = ${(p8.laneEmden.vRmsOverVesc * 100).toFixed(1)}%\` over \`2 t_dyn\`.`);
  if (p8.treeAccuracy) {
    const q = p8.treeAccuracy.forceErrorAtN1500;
    lines.push(`- **Barnes–Hut (\`theta=${p8.treeAccuracy.theta}\`, quadrupole) vs Pairwise at N=1500**: RMS \`${(q.rms * 100).toFixed(3)}%\`, median \`${(q.median * 100).toFixed(3)}%\`, p95 \`${(q.p95 * 100).toFixed(3)}%\`, p99 \`${(q.p99 * 100).toFixed(3)}%\`.`);
  }
  lines.push('');
}
if (results['phase12-tree-disk-and-eos']) {
  const p12 = results['phase12-tree-disk-and-eos'];
  lines.push('## 5b. Barnes–Hut, Adaptive-h, Tillotson EOS & Disk/Moon Suite (Phase 12)');
  lines.push('');
  if (p12.tree) lines.push(`- **Octree (\`N=${p12.tree.N}, theta=${p12.tree.theta}\`)**: quadrupole RMS \`${(p12.tree.rmsQuad * 100).toFixed(3)}%\` vs monopole \`${(p12.tree.rmsMono * 100).toFixed(3)}%\`, potential err \`${(p12.tree.potErr * 100).toFixed(4)}%\`.`);
  if (p12.earthTheia) {
    const et = p12.earthTheia;
    lines.push(`- **Earth–Theia (\`N=${et.N}\`, \`${et.simHours.toFixed(1)} h\`)**: \`M_lr=${et.largestRemnantPct.toFixed(2)}%\`, \`M_disk=${et.diskMassLunar.toFixed(2)} M_L\` (inner \`${et.innerDiskPct.toFixed(2)}%\` / outer \`${et.outerDiskPct.toFixed(2)}%\`), \`M_moon,est=${et.moonMassEstLunar.toFixed(2)} M_L\`, \`Fe=${et.diskIronPct.toFixed(1)}%\`, \`a_R=${et.rocheFluidRE.toFixed(2)} R_E\`, status=\`${et.moonStatus}\`, \`dP=${et.momentumErrorPct.toFixed(5)}%\`, \`dL=${et.angMomentumErrorPct.toFixed(5)}%\`, \`dE=${et.energyErrorPct.toFixed(3)}%\`.`);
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
lines.push('| Body Radius / Mass | Gravity-dominated planets (`R >= 100 km`); opt-in BA99 basalt `R >= 10 m` | Icy small bodies (BA99 ice Table 3 verified, not enabled in `PHYSICS`); porous/rubble friction & spin strength |');
lines.push('| Velocity & Relativistic | Non-relativistic (`v < 300 km/s`); orbital Verlet well-resolved up to `100+` orbits | Hyper-velocity relativistic collisions; full tabular `M-ANEOS` phase curves (Tillotson used instead) |');
lines.push('| Post-Impact Hydrodynamics | Qualitative-to-semi-quantitative momentum, disk & clump dynamics (`N <= 1000` pairwise; `N > 1000` Barnes–Hut `theta = 0.6` quadrupole; Tillotson EOS) | High-resolution (`10^5–10^6`) disk circularization & inner-disk viscosity, `M-ANEOS` thermodynamic vapor entropy, chemical/isotopic equilibration |');
lines.push('| Classifier Confidence | Input-uncertainty stability (`computeOutcomeStability`) | Calibrated real-world outcome probabilities |');
lines.push('');
lines.push('## 8. Primary Source Bibliography (Part A & Phase 1.5 Audit)');
lines.push('');
lines.push('- **[LS12]** Leinhardt, Z. M. & Stewart, S. T. (2012), *ApJ* 745:79, arXiv:1106.6084');
lines.push('- **[KG10]** Kokubo, E. & Genda, H. (2010), *ApJL* 714:L21, arXiv:1003.4384');
lines.push('- **[BA99]** Benz, W. & Asphaug, E. (1999), *Icarus* 142:5–20');
lines.push('- **[CA04]** Canup, R. M. (2004), *Icarus* 168:433–456');
lines.push('- **[CS12]** Cuk, M. & Stewart, S. T. (2012), *Science* 338:1047–1052');
lines.push('- **[BE07]** Benz, W., Anic, A., Horner, J. & Whitby, J. A. (2007), *SSR* 132:189–202');
lines.push('- **[TI62] / [BR13] / [RE17]** Tillotson, J. H. (1962), GA-3216; Brundage, A. L. (2013), SAND2013-8824C; Reinhardt, C. & Stadel, J. (2017), *MNRAS* 467:4252, arXiv:1701.08296');
lines.push('- **[ICS97]** Ida, S., Canup, R. M. & Stewart, G. R. (1997), *Nature* 389:353–357');
lines.push('- **[MM97]** Morris, J. P. & Monaghan, J. J. (1997), *J. Comput. Phys.* 136:41–50');
lines.push('- **[BH86]** Barnes, J. & Hut, P. (1986), *Nature* 324:446–449');
lines.push('- **[HM95]** Hut, P., Makino, J. & McMillan, S. (1995), *ApJL* 443:L93–L96');
lines.push('- **[MO92] / [SP10] / [PR12]** Monaghan (1992); Springel (2010); Price (2012)');
lines.push('- **[HO06]** Holsapple, K. A. & Michel, P. (2006), *Icarus* 183:331–348');
lines.push('');

fs.mkdirSync(path.join(process.cwd(), 'docs'), { recursive: true });
const outPath = path.join(process.cwd(), 'docs', 'VALIDATION_REPORT.md');
fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
console.log(`Generated ${outPath}`);

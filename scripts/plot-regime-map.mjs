/**
 * Generates tests/validation/results/regime-map.svg showing CollisionLab impact
 * classification across (v_imp / v_esc, impact angle 0..89 deg) for gamma = 0.1 & 1.0,
 * overlaid with the opt-in Kokubo & Genda (2010) hit-and-run critical boundary.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadCollisionLabRuntime, buildPresetConfig } from '../tests/helpers/sim-loader.mjs';

const { lab } = loadCollisionLabRuntime();
const { PHYSICS, CLASSIFIER } = lab;

const COLORS = {
  flyby: '#64748b',
  tidal_disruption: '#a78bfa',
  perfect_merger: '#2ee59d',
  partial_accretion: '#1db954',
  moon_forming: '#34d399',
  graze_merge: '#10b981',
  hit_and_run: '#f59e0b',
  erosion: '#fb923c',
  disruption: '#f43f5e',
  vaporization: '#e11d48',
  cratering: '#3b82f6',
  gas_capture: '#d97706',
  icy_plume: '#38bdf8',
  iron_core_merger: '#94a3b8'
};

function samplePanel(massRatio, offsetX) {
  const mA = 5.972e24;
  const mB = mA * massRatio;
  const rA = 6.371e6;
  const rB = rA * Math.cbrt(massRatio);
  const vEsc = Math.sqrt((2 * 6.674e-11 * (mA + mB)) / (rA + rB));
  const nx = 30;
  const ny = 24;
  const w = 360;
  const h = 260;
  const cw = w / nx;
  const ch = h / ny;
  const rects = [];

  for (let ix = 0; ix < nx; ix++) {
    const vMul = 0.5 + (ix + 0.5) / nx * 5.5; // 0.5 .. 6.0 v_esc
    for (let iy = 0; iy < ny; iy++) {
      const ang = (iy + 0.5) / ny * 85;
      const vInfKms = Math.sqrt(Math.max(0, vMul * vMul - 1)) * vEsc / 1000;
      const cfg = buildPresetConfig(lab, 'earth_theia', {
        bodyA: { mass: mA, radius: rA, comp: 'rocky' },
        bodyB: { mass: mB, radius: rB, comp: 'rocky' },
        vInfKms,
        angleDeg: ang
      });
      const st = PHYSICS.createInitialState(cfg);
      const pr = PHYSICS.predictTrajectory(cfg);
      const out = CLASSIFIER.classify(st, pr);
      const rx = offsetX + ix * cw;
      const ry = 40 + h - (iy + 1) * ch;
      rects.push(`<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${(cw + 0.4).toFixed(1)}" height="${(ch + 0.4).toFixed(1)}" fill="${COLORS[out.id] || '#475569'}" />`);
    }
  }

  // Kokubo & Genda (2010) curve points
  const vEscSurf = Math.sqrt((2 * 6.674e-11 * (mA + mB)) / (rA + rB));
  const kgPts = [];
  for (let iy = 0; iy < 36; iy++) {
    const thetaRad = ((iy / 35) * 85 * Math.PI) / 180;
    const vHR = PHYSICS.computeLS12Scaling(mA, mB, rA, rB, Math.sin(thetaRad), { hitAndRunModel: 'kokubo2010' }).vHitAndRun;
    const vRatio = vHR / vEscSurf;
    if (vRatio >= 0.5 && vRatio <= 6.0) {
      const px = offsetX + ((vRatio - 0.5) / 5.5) * w;
      const py = 40 + h - (iy / 35) * h;
      kgPts.push(`${px.toFixed(1)},${py.toFixed(1)}`);
    }
  }
  const poly = kgPts.length > 1
    ? `<polyline fill="none" stroke="#ffffff" stroke-width="2" stroke-dasharray="4 3" points="${kgPts.join(' ')}" />`
    : '';
  return { rects: rects.join('\n'), poly, title: `gamma = ${massRatio}` };
}

const p1 = samplePanel(0.1, 60);
const p2 = samplePanel(1.0, 480);

const legend = Object.entries(COLORS)
  .map(([id, col], idx) => {
    const lx = 60 + (idx % 5) * 160;
    const ly = 340 + Math.floor(idx / 5) * 20;
    return `<rect x="${lx}" y="${ly - 10}" width="12" height="12" fill="${col}" /><text x="${lx + 18}" y="${ly}" fill="#e2e8f0" font-size="11" font-family="monospace">${id}</text>`;
  })
  .join('\n');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="420" viewBox="0 0 900 420" style="background:#07130f">
  <text x="60" y="24" fill="#eef6f2" font-size="14" font-family="sans-serif" font-weight="bold">CollisionLab Regime Map (Rocky, Default Rules + KG10 Dashed Overlay)</text>
  <text x="60" y="37" fill="#94a3b8" font-size="11" font-family="sans-serif">${p1.title} | x: v_imp / v_esc [0.5..6.0], y: angle [0..85 deg]</text>
  <text x="480" y="37" fill="#94a3b8" font-size="11" font-family="sans-serif">${p2.title} | dashed white: KG10 critical hit-and-run curve</text>
  ${p1.rects}
  ${p1.poly}
  ${p2.rects}
  ${p2.poly}
  ${legend}
</svg>\n`;

const outDir = path.join(process.cwd(), 'tests', 'validation', 'results');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'regime-map.svg');
fs.writeFileSync(outPath, svg, 'utf8');
console.log(`Wrote ${outPath} (${svg.length} bytes)`);

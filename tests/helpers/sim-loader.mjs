/**
 * Isolated Node vm runtime loader for /index.html inline simulation modules.
 * Mirrors the sandbox pattern of tests/security-and-physics.test.mjs without altering production code.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const HTML_PATH = path.join(process.cwd(), 'index.html');

function createMockElement(tagName = 'div') {
  const attrs = new Map();
  const children = [];
  const classSet = new Set();
  const el = {
    tagName: tagName.toUpperCase(),
    style: {},
    dataset: {},
    value: '',
    checked: false,
    disabled: false,
    max: '0',
    clientWidth: 1024,
    clientHeight: 640,
    width: 1024,
    height: 640,
    textContent: '',
    children,
    classList: {
      add: (...c) => c.forEach((x) => classSet.add(x)),
      remove: (...c) => c.forEach((x) => classSet.delete(x)),
      toggle: (c, force) => (force === undefined ? (classSet.has(c) ? (classSet.delete(c), false) : (classSet.add(c), true)) : (force ? (classSet.add(c), true) : (classSet.delete(c), false))),
      contains: (c) => classSet.has(c)
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    appendChild: (node) => { children.push(node); return node; },
    replaceChildren: (...nodes) => { children.length = 0; children.push(...nodes); },
    addEventListener: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getContext: () => ({
      canvas: el,
      clearRect: () => {},
      fillRect: () => {},
      beginPath: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      moveTo: () => {},
      lineTo: () => {},
      save: () => {},
      restore: () => {},
      setLineDash: () => {},
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      ellipse: () => {}
    }),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1024, height: 640 })
  };
  el.parentElement = { clientWidth: 1024, clientHeight: 640 };
  return el;
}

export function loadCollisionLabRuntime() {
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!match) throw new Error('Inline script missing in index.html');
  const scriptBody = match[1].replace(
    "window.addEventListener('DOMContentLoaded', () => MAIN.init());",
    'globalThis.__LAB__ = { SECURITY, CONSTANTS, UNITS, PHYSICS, ConservationLedger, PARTICLES, COLLISION, CLASSIFIER, EFFECTS, AUDIO, RENDERER, CAMERA, ANIMATIONS, VALIDATION, UI, MAIN };'
  );

  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, createMockElement(id.includes('Canvas') ? 'canvas' : 'div'));
    return elements.get(id);
  };

  class MockWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
      this.lastPosted = null;
    }
    postMessage(data) { this.lastPosted = data; }
    terminate() { this.terminated = true; }
  }

  const sandbox = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    JSON,
    Float32Array,
    Float64Array,
    Int32Array,
    Uint8Array,
    ArrayBuffer,
    performance: { now: () => 1000 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    setTimeout: () => 1,
    Blob: class MockBlob { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    Worker: MockWorker,
    document: {
      hidden: false,
      documentElement: createMockElement('html'),
      getElementById: getEl,
      querySelectorAll: () => [],
      createElement: (tag) => createMockElement(tag),
      createElementNS: (_ns, tag) => createMockElement(tag),
      addEventListener: () => {}
    },
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      devicePixelRatio: 2,
      scrollY: 0,
      addEventListener: () => {},
      matchMedia: () => ({ matches: false })
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(scriptBody, sandbox, { filename: 'index.html' });
  const lab = sandbox.__LAB__;
  if (lab && lab.PARTICLES && typeof lab.PARTICLES._stepKernel === 'function') {
    // Recompile the pure, closure-free SPH kernel on the host V8 realm so tests avoid Node vm
    // cross-realm typed-array deoptimization (~14x speedup); IEEE-754 output is bit-identical.
    lab.PARTICLES._stepKernelVm = lab.PARTICLES._stepKernel;
    lab.PARTICLES._stepKernel = (new Function('return (' + Function.prototype.toString.call(lab.PARTICLES._stepKernel) + ')'))();
  }
  return { lab, html };
}

export function buildPresetConfig(lab, presetId, overrides = {}) {
  const p = lab.CONSTANTS.PRESETS[presetId];
  if (!p) throw new Error(`Unknown preset: ${presetId}`);
  const normBody = (base, over = {}) => {
    const b = { ...base, ...over };
    if (Number.isFinite(over.mass)) b.massEarth = over.mass / lab.CONSTANTS.M_EARTH;
    if (Number.isFinite(over.radius)) {
      b.radiusKm = over.radius / 1000;
      b.manualRadius = true;
      const mKg = b.massEarth * lab.CONSTANTS.M_EARTH;
      b.densityGcm3 = (mKg / ((4 / 3) * Math.PI * over.radius ** 3)) / 1000;
    }
    return b;
  };
  const cfg = {
    preset: presetId,
    bodyA: normBody(p.bodyA, overrides.bodyA),
    bodyB: normBody(p.bodyB, overrides.bodyB),
    separationKm: overrides.separationKm ?? p.separationKm,
    vInfKms: overrides.vInfKms ?? p.vInfKms,
    angleDeg: overrides.angleDeg ?? p.angleDeg,
    flybyFactor: overrides.flybyFactor ?? p.flybyFactor,
    is2D: overrides.is2D ?? false,
    symmetricIntegrator: overrides.symmetricIntegrator ?? false,
    thirdBody: overrides.thirdBody !== undefined ? overrides.thirdBody : p.thirdBody,
    particleCount: overrides.particleCount ?? 1500,
    rocheMode: overrides.rocheMode ?? 'fluid',
    hitAndRunModel: overrides.hitAndRunModel ?? 'default',
    strengthModel: overrides.strengthModel ?? 'gravity_only',
    ...(overrides.eosMode ? { eosMode: overrides.eosMode } : {})
  };
  lab.VALIDATION.validateConfig(cfg);
  return cfg;
}

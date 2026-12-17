# Security Policy — CollisionLab

## Architecture Scope

CollisionLab is an entirely client-side web application (`index.html`) powered by Three.js (`r147`), procedural HTML5 Canvas rendering, Web Audio synthesis, and an inline `Blob` Web Worker for Smoothed Particle Hydrodynamics (SPH).

- **No Backend / Database / Auth**: There is no server-side API, persistent database, authentication system, user session, or secret storage at runtime.
- **No Sensitive Browser Storage**: User inputs stay in ephemeral memory; no cookies, `localStorage`, or `sessionStorage` secrets are written.

## Implemented Security Controls

1. **Content Security Policy (CSP)**:
   - Inline simulation logic is authorized strictly via an exact SHA-256 hash (`'sha256-...'`) automatically verified against the built bundle during `vite build` (`sync-inline-script-csp` plugin in `vite.config.ts`), eliminating `script-src 'unsafe-inline'` and `'unsafe-eval'`.
   - `default-src 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'none'`, and `worker-src 'self' blob:` restrict script execution, plugin loading, form exfiltration, and worker origins.
2. **Subresource Integrity (SRI)**:
   - External Three.js (`three.min.js`) and `OrbitControls.js` CDN scripts are pinned to version `0.147.0` with verified `sha384` `integrity` digests, `crossorigin="anonymous"`, and `referrerpolicy="no-referrer"`.
   - If CDN loading fails or SRI verification fails, `RENDERER` falls back automatically to the built-in 2D Canvas renderer.
3. **DOM XSS Prevention & Safe SVG Rendering**:
   - All `innerHTML` usage has been removed from `index.html`.
   - Body labels (`RENDERER._renderLabelDOM`) write sanitized strings solely via `.textContent` on reused DOM nodes.
   - Dynamic icons use `createElementNS` or `SECURITY.createSafeSvgFromStatic`, which parses SVG via `DOMParser('image/svg+xml')` and filters elements/attributes against strict allowlists.
4. **Centralized Input Validation & Prototype-Pollution Defense**:
   - `SECURITY` and `VALIDATION` validate and clamp every planetary, orbital, slingshot velocity, composition, third-body, and particle resolution parameter before physics state creation.
   - `CONSTANTS` is deeply frozen (`SECURITY.deepFreeze`).
   - All dictionary lookups (`PRESETS`, `COMPOSITIONS`, `OUTCOMES`) use `SECURITY.hasOwn` and block `__proto__`, `constructor`, and `prototype`.
5. **Web Worker Isolation & Resource Limits**:
   - Both `self.onmessage` (inside the Worker) and `worker.onmessage` (main thread) enforce strict schema validation (`runId`, `count <= 20000`, `substeps <= 24`, finite scalars, exact `ArrayBuffer` byte lengths for required and optional buffers `u`, `rho`, `h`, `alphaV`, `vaporFrac`, `coreMask`, and a full-array `NaN`/`Infinity` scan across returned buffers before swapping state, counting discards in `rejectedFrames`).
   - Malformed or failing worker responses terminate the worker cleanly (`PARTICLES.terminateWorker()`) and fail over to the shared bit-identical CPU fallback (`stepFallbackCPU`).
6. **WebGL Memory & Runtime Resilience**:
   - Temporary `PMREMGenerator` environment scene geometry and materials are disposed immediately after generation; `RENDERER.dispose()` releases textures, geometries, materials, and controls on teardown or page exit.
   - Viewport resize dimensions are clamped to `[1, 4096]` and DPR is capped at `<= 2`.
   - `webglcontextlost` and `webglcontextrestored` events fall back cleanly to 2D Canvas and recover safely.
   - `MAIN.loop` includes numerical divergence (`NaN`/`Infinity`) checks, loop error containment, duplicate-initialization guards, and tab-visibility throttling/pausing.

## HTTP Security Headers for Production Hosting

Production static hosts should serve the headers defined in `public/_headers`:

- `X-Frame-Options: SAMEORIGIN` and `Content-Security-Policy: ... frame-ancestors 'self'`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`

## Reporting a Vulnerability

If you discover a security issue in CollisionLab, please report steps to reproduce privately to the project maintainers rather than opening a public issue containing exploit payloads.

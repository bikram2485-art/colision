# Security Policy — CollisionLab

## Architecture Scope

CollisionLab is an entirely client-side web application (`index.html` + `src/styles/main.css`) powered by self-hosted Three.js (`r147`), bundled `@fontsource/*` webfonts, procedural HTML5 Canvas rendering, Web Audio synthesis, and an inline `Blob` Web Worker for Smoothed Particle Hydrodynamics (SPH).

- **No Backend / Database / Auth**: There is no server-side API, persistent database, authentication system, user session, or secret storage at runtime.
- **No Sensitive Browser Storage**: User inputs stay in ephemeral memory; no cookies, `localStorage`, or `sessionStorage` secrets are written.
- **Zero External Network Dependencies**: All scripts (`/vendor/three.min.js`, `/vendor/OrbitControls.js`), stylesheets (`src/styles/main.css`), and fonts (`@fontsource/inter`, `@fontsource/jetbrains-mono`, `@fontsource/outfit`) are bundled/served from `'self'`.

## Implemented Security Controls

1. **Content Security Policy (CSP)**:
   - Inline simulation logic is authorized strictly via an exact SHA-256 hash (`'sha256-...'`) automatically synced into `dist/index.html` and `dist/_headers` during `vite build` (`sync-inline-script-csp` plugin in `vite.config.ts`), eliminating `script-src 'unsafe-inline'` and `'unsafe-eval'`.
   - All CSS was moved out of inline `<style>` blocks and all 58 `style="..."` HTML/SVG attributes were replaced with semantic CSS classes so `style-src 'self'` holds with zero `'unsafe-inline'`.
   - `tests/csp-integrity.test.mjs` enforces hash parity, single-CSP validity, `'self'`-only `style-src`/`font-src`/`connect-src`, zero inline `<style>`/`style=`/`cssText`, and `_headers`/`<meta>` agreement.
2. **Self-Hosted Vendor Assets**:
   - `three@0.147.0` (`three.min.js` + `OrbitControls.js`) is installed as an exact pinned npm dependency and served from same-origin `/vendor/` in both Vite dev (`bundle-vendor-three` middleware) and production `dist/vendor/`.
   - If WebGL or Three.js initialization is unavailable, `RENDERER` falls back automatically to the built-in 2D Canvas renderer.
3. **DOM XSS Prevention & Safe SVG Rendering**:
   - Zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, `cssText`, or `setAttribute('style', ...)` usage exists in `index.html`.
   - Body labels (`RENDERER._renderLabelDOM`) write sanitized strings solely via `.textContent` on reused DOM nodes.
   - Dynamic icons use `createElementNS` or `SECURITY.createSafeSvgFromStatic`, which parses SVG via `DOMParser('image/svg+xml')` and filters elements/attributes against strict allowlists (with `'style'` excluded from `SVG_ALLOWED_ATTRS`).
4. **Centralized Input Validation & Prototype-Pollution Defense**:
   - `SECURITY` and `VALIDATION` (`validateConfig`, `validateUiScalar`, `validateSlingshotVel`) validate and clamp every planetary, orbital, slingshot velocity, UI time-scale, composition, third-body, Roche mode, hit-and-run model, strength model, and particle resolution parameter before physics state creation.
   - `CONSTANTS` is deeply frozen (`SECURITY.deepFreeze`).
   - All dictionary lookups (`PRESETS`, `COMPOSITIONS`, `OUTCOMES`) use `SECURITY.hasOwn` and strip/block `__proto__`, `constructor`, and `prototype` keys (including nested `bodyA`/`bodyB`).
5. **Web Worker Isolation & Bidirectional Validation**:
   - **Inbound (`self.onmessage`)**: Rejects non-object/array payloads, invalid `count` (`[1, 20000]`), invalid `substeps <= 24` (`[0, 24]`), out-of-range scalars (`hSmooth`, `gSoft`, `totalMass`, `dt`, `vMaxCap`, `bhTheta`, `c0Base`, `rhoA/B`, `rhoFloor`, `targetNeighbors`, `alphaVisc`, `betaVisc`, `eosMode`, `gammaOverride`, `tillotsonMats`), truncated/mismatched `ArrayBuffer` byte lengths, and any `NaN`/`Infinity`/out-of-domain elements inside typed arrays before stepping.
   - **Outbound (`worker.onmessage`)**: Rejects non-object/array messages, checks `runId`, verifies exact byte lengths for all required/optional `ArrayBuffer` fields, validates `gravityModel` allowlist, integer `substepsUsed <= 2048`, finite `potential`/`thermal >= 0`, non-negative energy accumulators, and runs a full-array `NaN`/`Infinity` scan before swapping state, counting discards in `rejectedFrames`.
   - Structural/schema violations terminate the worker immediately via `PARTICLES.terminateWorker()`, repeated numerical frame rejections (`rejectedFrames >= 10`) also terminate it, and execution fails over to the shared bit-identical CPU fallback (`stepFallbackCPU`).
6. **WebGL Memory & Runtime Resilience**:
   - Temporary `PMREMGenerator` environment scene geometry and materials are disposed immediately after generation; `RENDERER.dispose()` releases textures, geometries, materials, and controls on teardown or page exit.
   - Viewport resize dimensions are clamped to `[1, 4096]` and DPR is capped at `<= 2`.
   - `webglcontextlost` and `webglcontextrestored` events fall back cleanly to 2D Canvas and recover safely.
   - `MAIN.loop` includes numerical divergence (`NaN`/`Infinity`) checks, loop error containment, duplicate-initialization guards, and tab-visibility throttling/pausing.

## Content Security Policy Directives

| Directive | Value | Purpose |
|---|---|---|
| `default-src` | `'none'` | Denies all resource types not explicitly allowlisted below. |
| `script-src` | `'self' 'sha256-...'` | Permits bundled same-origin scripts (`/vendor/three.min.js`, `/vendor/OrbitControls.js`) and the single hashed inline `<script>`; forbids `'unsafe-inline'`, `'unsafe-eval'`, and external origins. |
| `worker-src` | `'self' blob:` | Allows the inline SPH `Blob` Web Worker (targeted to become `'self'`-only when modularized in Phase 5). |
| `style-src` | `'self'` | Strictly allows same-origin bundled CSS (`src/styles/main.css` -> `dist/assets/*.css`); `'unsafe-inline'` removed. |
| `font-src` | `'self'` | Strictly allows bundled `@fontsource/*` `.woff2` font files from same origin. |
| `img-src` | `'self' data:` | Permits same-origin images and inline `data:` images only (unused `blob:` removed). |
| `connect-src` | `'self'` | Tightened to `'self'` only; no client-side `fetch`/`XHR` calls to external APIs or CDNs exist. |
| `object-src` | `'none'` | Blocks legacy plugin embeddings (`<object>`, `<embed>`, `<applet>`). |
| `base-uri` | `'self'` | Prevents `<base>` tag hijacking of relative URLs. |
| `form-action` | `'none'` | Prevents form-based data exfiltration. |
| `frame-ancestors` | `'self'` | **HTTP header only** (`public/_headers`; ignored in `<meta>`): prevents clickjacking by disallowing cross-origin framing. |
| `upgrade-insecure-requests` | *(no value)* | **HTTP header only** (`public/_headers`): instructs browsers on HTTPS hosts to upgrade any HTTP subresource reference. |

## HTTP Security Headers (`public/_headers`)

| Header | Value | Purpose |
|---|---|---|
| `X-Frame-Options` | `SAMEORIGIN` | Legacy clickjacking defense complementing CSP `frame-ancestors 'self'`. |
| `X-Content-Type-Options` | `nosniff` | Prevents MIME-type sniffing of scripts, styles, and static assets. |
| `Referrer-Policy` | `no-referrer` | Prevents leaking URL/query parameters in `Referer` headers. |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` | Explicitly disables sensitive browser hardware/payment APIs. |
| `X-Permitted-Cross-Domain-Policies` | `none` | Blocks cross-domain policy files (`crossdomain.xml`). |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | Enforces HTTPS for 1 year across domain and subdomains after first HTTPS visit. |
| `Cross-Origin-Opener-Policy` | `same-origin` | Isolates the top-level browsing context from cross-origin opener windows. |
| `Cross-Origin-Resource-Policy` | `same-origin` | Prevents other origins from embedding CollisionLab's own static assets. |
| *(Omitted)* `Cross-Origin-Embedder-Policy` | *(not set)* | Intentionally omitted: `SharedArrayBuffer` is not used (particle buffers transfer via `ArrayBuffer` transfer lists). |

## Per-Host Deployment Notes

- **Netlify & Cloudflare Pages**: Supported out-of-the-box via `public/_headers` (copied to `dist/_headers` during `npm run build`).
- **Vercel**: Does **not** read `_headers`; configure the exact header key/value pairs in `vercel.json` under `"headers": [{ "source": "/(.*)", "headers": [...] }]`.
- **Nginx**: Configure `add_header <Name> "<Value>" always;` inside the `server` or `location` block (note `always` ensures headers appear on non-200 responses too).
- **Apache**: Configure `Header always set <Name> "<Value>"` in `.htaccess` or virtual host config (`mod_headers` enabled).
- **GitHub Pages**: **Cannot set custom HTTP response headers** (`_headers` is ignored). On GitHub Pages, the `<meta http-equiv="Content-Security-Policy">` tag in `index.html` still enforces script/style/font/worker/connect/object/base-uri/form-action policies, **but you lose**: `frame-ancestors 'self'` and `X-Frame-Options` (clickjacking protection), `X-Content-Type-Options: nosniff`, `Permissions-Policy`, `COOP`, `CORP`, custom `HSTS` subdomains/max-age, and the `upgrade-insecure-requests` header.

## Post-Deploy `curl -I` Verification Checklist

Run against your production HTTPS URL (Netlify/Cloudflare/Vercel/Nginx/Apache) after deploying:

```bash
curl -sI https://<your-domain>/
```

Verify every header below appears on the live HTTP `200` response (and check an asset URL such as `/vendor/three.min.js` for `nosniff` + `same-origin`):

1. `content-security-policy:` contains `default-src 'none'`, `script-src 'self' 'sha256-...'`, `style-src 'self'`, `font-src 'self'`, `frame-ancestors 'self'`, `upgrade-insecure-requests`, and **zero** `'unsafe-inline'` or `'unsafe-eval'`.
2. `x-frame-options: SAMEORIGIN`
3. `x-content-type-options: nosniff`
4. `referrer-policy: no-referrer`
5. `permissions-policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`
6. `x-permitted-cross-domain-policies: none`
7. `strict-transport-security: max-age=31536000; includeSubDomains`
8. `cross-origin-opener-policy: same-origin`
9. `cross-origin-resource-policy: same-origin`

## Reporting a Vulnerability

If you discover a security issue in CollisionLab, please report steps to reproduce privately to the project maintainers rather than opening a public issue containing exploit payloads.


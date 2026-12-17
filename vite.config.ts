import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Permitted-Cross-Domain-Policies': 'none',
};

export default defineConfig(() => {
  return {
    plugins: [
      {
        name: 'sync-inline-script-csp',
        enforce: 'post',
        transformIndexHtml(html: string): string {
          const match = html.match(/<script>([\s\S]*?)<\/script>/);
          if (!match) return html;
          const sha = crypto.createHash('sha256').update(match[1]).digest('base64');
          return html.replace(
            /'sha256-[A-Za-z0-9+/=]+'/,
            `'sha256-${sha}'`,
          );
        },
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const distHtmlPath = path.join(distDir, 'index.html');
          const distHeadersPath = path.join(distDir, '_headers');
          if (!fs.existsSync(distHtmlPath) || !fs.existsSync(distHeadersPath)) return;
          const distHtml = fs.readFileSync(distHtmlPath, 'utf8');
          const match = distHtml.match(/<script>([\s\S]*?)<\/script>/);
          if (!match) return;
          const sha = crypto.createHash('sha256').update(match[1]).digest('base64');
          const headers = fs.readFileSync(distHeadersPath, 'utf8').replace(
            /'sha256-[A-Za-z0-9+/=]+'/,
            `'sha256-${sha}'`,
          );
          fs.writeFileSync(distHeadersPath, headers, 'utf8');
        },
      },
      {
        name: 'bundle-vendor-three',
        configureServer(server) {
          const threePath = path.resolve(import.meta.dirname, 'node_modules/three/build/three.min.js');
          const orbitPath = path.resolve(import.meta.dirname, 'node_modules/three/examples/js/controls/OrbitControls.js');
          server.middlewares.use((req, res, next) => {
            const url = (req.url || '').split('?')[0];
            if (url === '/vendor/three.min.js' || url === '/vendor/OrbitControls.js') {
              const filePath = url === '/vendor/three.min.js' ? threePath : orbitPath;
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
              res.setHeader('X-Content-Type-Options', 'nosniff');
              res.end(fs.readFileSync(filePath));
              return;
            }
            next();
          });
        },
        buildStart(): void {
          const threePath = path.resolve(import.meta.dirname, 'node_modules/three/build/three.min.js');
          const orbitPath = path.resolve(import.meta.dirname, 'node_modules/three/examples/js/controls/OrbitControls.js');
          this.emitFile({
            type: 'asset',
            fileName: 'vendor/three.min.js',
            source: fs.readFileSync(threePath),
          });
          this.emitFile({
            type: 'asset',
            fileName: 'vendor/OrbitControls.js',
            source: fs.readFileSync(orbitPath),
          });
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      headers: SECURITY_HEADERS,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      headers: {
        ...SECURITY_HEADERS,
        'X-Frame-Options': 'SAMEORIGIN',
        'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
      },
    },
  };
});

/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Generates `sw.js` at build time from `src/sw/sw.js`, injecting the list of
 * files to precache (the app shell) and a content-derived cache version.
 * No Workbox dependency: the worker is small and fully readable.
 */
function serviceWorkerPlugin(): Plugin {
  const publicDir = join(process.cwd(), 'public');
  const listPublic = (dir: string): string[] =>
    readdirSync(dir).flatMap((name: string) => {
      const full = join(dir, name);
      return statSync(full).isDirectory() ? listPublic(full) : [relative(publicDir, full).split('\\').join('/')];
    });

  return {
    name: 'homefield-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const hash = createHash('sha256');
      const files = new Set<string>(['index.html']);
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (fileName.endsWith('.map')) continue;
        files.add(fileName);
        hash.update(fileName);
        hash.update(chunk.type === 'chunk' ? chunk.code : String(chunk.source));
      }
      for (const file of listPublic(publicDir)) {
        // Large source artwork is not needed offline; everything else in public/ is.
        if (file.endsWith('.svg') && file.includes('source')) continue;
        files.add(file);
        hash.update(file);
        hash.update(readFileSync(join(publicDir, file)));
      }
      const template = readFileSync(join(process.cwd(), 'src/sw/sw.js'), 'utf8');
      const version = hash.update(template).digest('hex').slice(0, 12);
      const source = template
        .replace('__PRECACHE_MANIFEST__', JSON.stringify([...files].sort()))
        .replace('__CACHE_VERSION__', JSON.stringify(version));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  // Relative base so the static build works at any path (ChatGPT Sites, GitHub Pages, a subfolder, file preview).
  base: './',
  plugins: [preact(), serviceWorkerPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
    cssCodeSplit: true,
  },
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0'),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // The alert Worker imports Cloudflare's runtime module; tests use a stand-in.
    alias: { 'cloudflare:workers': join(process.cwd(), 'tests/stubs/cloudflare-workers.ts') },
  },
});

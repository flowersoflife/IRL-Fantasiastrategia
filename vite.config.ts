import { defineConfig } from 'vite';

/** Tämän julkaisun tunniste: sama koodiin ja tiedostoon versio.json, josta avoinna oleva peli huomaa uuden version (src/ui/update.ts). */
const BUILD = `${new Date().toISOString()}${process.env.GITHUB_SHA ? `-${process.env.GITHUB_SHA.slice(0, 7)}` : ''}`;

export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [{
    name: 'versio',
    apply: 'build',
    generateBundle(this: { emitFile(f: object): void }) { this.emitFile({ type: 'asset', fileName: 'versio.json', source: JSON.stringify({ id: BUILD }) }); },
  }],
  build: { target: 'es2022', chunkSizeWarningLimit: 800 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
} as any);

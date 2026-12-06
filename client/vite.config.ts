import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const serverUrl = `http://localhost:${process.env.PORT ?? 8080}`;

export default defineConfig({
  root: import.meta.dirname,
  appType: 'mpa',
  plugins: [pwa()],
  server: {
    host: true, // reachable from phones on the same Wi-Fi
    proxy: {
      '/api': serverUrl,
      '/ws': { target: serverUrl, ws: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        board: resolve(import.meta.dirname, 'board.html'),
        admin: resolve(import.meta.dirname, 'admin.html'),
      },
    },
  },
});

// ---- PWA (owner: S6 booth) ----
// Adds the manifest + service worker registration to index.html (the player page) and writes
// dist/sw.js from client/src/net/sw-template.js with the list of files to precache.

interface ChunkLike {
  type: 'chunk' | 'asset';
  fileName: string;
  name?: string;
  isEntry?: boolean;
  imports?: string[];
  viteMetadata?: { importedCss: Set<string>; importedAssets: Set<string> };
}

function pwa(): Plugin {
  return {
    name: 'allnighter-pwa',
    transformIndexHtml: {
      order: 'pre',
      handler(_html, ctx) {
        if (basename(ctx.filename) !== 'index.html') return;
        return [
          {
            tag: 'link',
            attrs: { rel: 'manifest', href: '/manifest.webmanifest' },
            injectTo: 'head',
          },
          { tag: 'link', attrs: { rel: 'icon', href: '/icons/favicon-48.png' }, injectTo: 'head' },
          {
            tag: 'link',
            attrs: { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' },
            injectTo: 'head',
          },
          {
            tag: 'meta',
            attrs: { name: 'apple-mobile-web-app-capable', content: 'yes' },
            injectTo: 'head',
          },
          { tag: 'script', attrs: { type: 'module', src: '/src/net/pwa.ts' }, injectTo: 'body' },
        ];
      },
    },
    apply: 'build',
    writeBundle(options, bundle) {
      const outDir = options.dir ?? resolve(import.meta.dirname, 'dist');
      const files = [...playerPageFiles(bundle as Record<string, ChunkLike>), ...publicFiles()];
      const precache = ['/index.html', ...new Set(files)].sort();
      const indexHtml = readFileSync(join(outDir, 'index.html'));
      const version = createHash('sha256')
        .update(precache.join('\n'))
        .update(indexHtml)
        .digest('hex')
        .slice(0, 12);
      const template = readFileSync(resolve(import.meta.dirname, 'src/net/sw-template.js'), 'utf8');
      const sw = template
        .replace("'__SW_VERSION__'", JSON.stringify(version))
        .replace("['__SW_PRECACHE__']", JSON.stringify(precache));
      writeFileSync(join(outDir, 'sw.js'), sw);
      this.info(`sw.js ${version}: ${precache.length} files precached`);
    },
  };
}

/** The index entry chunk, its static imports, and their CSS and assets, as "/path". */
function playerPageFiles(bundle: Record<string, ChunkLike>): string[] {
  const entry = Object.values(bundle).find(
    (c) => c.type === 'chunk' && c.isEntry && c.name === 'index',
  );
  if (!entry) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const visit = (fileName: string) => {
    if (seen.has(fileName)) return;
    seen.add(fileName);
    const chunk = bundle[fileName];
    if (!chunk) return;
    out.push(`/${fileName}`);
    chunk.viteMetadata?.importedCss.forEach((css) => out.push(`/${css}`));
    chunk.viteMetadata?.importedAssets.forEach((asset) => out.push(`/${asset}`));
    chunk.imports?.forEach(visit);
  };
  visit(entry.fileName);
  return out;
}

/** Icons and manifest from client/public (copied to dist as they are). */
function publicFiles(): string[] {
  const root = resolve(import.meta.dirname, 'public');
  if (!existsSync(root)) return [];
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
    );
  return walk(root)
    .filter((file) => !basename(file).startsWith('.'))
    .map((file) => `/${relative(root, file).split('\\').join('/')}`);
}

// İstemci derlemesi: içerik özetiyle adlandırılmış dosyalar dist/public/assets altına yazılır.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { ROOT } from '../src/server/config.ts';
const out = path.join(ROOT, 'dist/public'), assets: Record<string, string> = {};
rmSync(path.join(ROOT, 'dist'), { recursive: true, force: true }); mkdirSync(path.join(out, 'assets'), { recursive: true });
const put = (name: string, data: Uint8Array | string) => { const h = createHash('sha256').update(data).digest('hex').slice(0, 10), f = name.replace(/(\.\w+)$/, `-${h}$1`); writeFileSync(path.join(out, 'assets', f), data); assets[name] = f; };
for (const [n, p] of [['inter-latin', 'inter/files/inter-latin'], ['inter-latin-ext', 'inter/files/inter-latin-ext'], ['jakarta-latin', 'plus-jakarta-sans/files/plus-jakarta-sans-latin'], ['jakarta-latin-ext', 'plus-jakarta-sans/files/plus-jakarta-sans-latin-ext']]) put(`${n}.woff2`, readFileSync(path.join(ROOT, `node_modules/@fontsource-variable/${p}-wght-normal.woff2`)));
const fonts = (s: string) => s.replace(/url\(([\w-]+\.woff2)\)/g, (_, f) => `url(${assets[f]})`);
// Özgün arayüzün Tailwind sınıfları derleme anında üretilir; çalışma anında dış betik yoktur.
const require = createRequire(import.meta.url), postcss = createRequire(require.resolve('tailwindcss'))('postcss');
const tw = await postcss([require('tailwindcss')({
  content: [path.join(ROOT, 'src/web/*.{html,js}')], darkMode: 'class',
  theme: { extend: { fontFamily: { sans: ['Inter', 'system-ui', 'sans-serif'], display: ['Jakarta', 'Inter', 'system-ui', 'sans-serif'] }, colors: { page: '#F6F7F9', ink: '#111827', darkpage: '#0D1117', darkcard: '#161B22', darkelev: '#1F2630', darkborder: '#2D3643', brand: '#D62839' } } },
})]).process(readFileSync(path.join(ROOT, 'src/web/styles.css'), 'utf8'), { from: undefined });
put('app.css', (await build({ stdin: { contents: fonts(tw.css), loader: 'css' }, minify: true, write: false })).outputFiles[0]!.contents);
put('noscript.css', readFileSync(path.join(ROOT, 'src/web/noscript.css')));
const css = await build({ stdin: { contents: fonts(readFileSync(path.join(ROOT, 'src/client/style.css'), 'utf8')), loader: 'css' }, minify: true, write: false });
put('style.css', css.outputFiles[0]!.contents);
const opts = { bundle: true, minify: true, target: 'es2022', legalComments: 'none' as const };
put('theme.js', (await build({ ...opts, entryPoints: [path.join(ROOT, 'src/client/theme.ts')], format: 'iife', write: false })).outputFiles[0]!.contents);
const js = await build({ ...opts, entryPoints: { main: path.join(ROOT, 'src/client/main.ts'), app: path.join(ROOT, 'src/web/app.js') }, format: 'esm', splitting: true, outdir: path.join(out, 'assets'), entryNames: '[name]-[hash]', chunkNames: '[name]-[hash]', metafile: true });
for (const [f, o] of Object.entries(js.metafile.outputs)) { if (o.entryPoint?.endsWith('src/web/app.js')) assets['app.js'] = path.basename(f); else if (o.entryPoint?.endsWith('src/client/main.ts')) assets['main.js'] = path.basename(f); }
const chunks = Object.entries(js.metafile.outputs).filter(([f]) => ![assets['app.js'], assets['main.js']].includes(path.basename(f))).map(([f]) => `/assets/${path.basename(f)}`);
cpSync(path.join(ROOT, 'public'), out, { recursive: true });
const version = createHash('sha256').update(JSON.stringify(assets)).update(readFileSync(path.join(ROOT, 'src/client/sw.ts'))).update(readFileSync(path.join(ROOT, 'src/web/body.html'))).digest('hex').slice(0, 10);
const shell = [...['app.css', 'app.js', 'style.css', 'theme.js', 'main.js', 'inter-latin.woff2', 'inter-latin-ext.woff2', 'jakarta-latin.woff2', 'jakarta-latin-ext.woff2'].map((a) => `/assets/${assets[a]}`), ...chunks, '/icons/icon-192.png'];
await build({ ...opts, entryPoints: [path.join(ROOT, 'src/client/sw.ts')], format: 'iife', outfile: path.join(out, 'sw.js'), define: { __VERSION__: JSON.stringify(version), __SHELL__: JSON.stringify(shell) } });
writeFileSync(path.join(ROOT, 'dist/assets.json'), JSON.stringify({ version, assets }, null, 1));
console.log(`Derlendi: ${version}`);

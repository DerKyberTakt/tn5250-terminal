// Builds the extension host bundle (Node) and the webview bundle (browser).
import * as esbuild from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const common = {
  bundle: true,
  sourcemap: production ? false : 'inline',
  minify: production,
  target: 'es2022',
  logLevel: 'info',
};

const extension = await esbuild.context({
  ...common,
  entryPoints: ['src/extension/extension.ts'],
  outfile: 'dist/extension.js',
  format: 'cjs',
  platform: 'node',
  external: ['vscode'],
});

// The double-byte (beta) tables, one file per host code page, read only when a connection
// asks for the double-byte display: the extension bundle stays small without them.
const dbcsPages = [930, 939, 1399, 933, 1364, 935, 1388, 937, 1371];
const dbcs = await esbuild.context({
  ...common,
  entryPoints: Object.fromEntries(dbcsPages.map((c) => [`cp${c}`, `src/engine/dbcs/cp${c}.generated.ts`])),
  outdir: 'dist/dbcs',
  format: 'cjs',
  platform: 'node',
  charset: 'utf8',
});

const webview = await esbuild.context({
  ...common,
  entryPoints: {
    main: 'src/webview/main.ts',
    terminal: 'src/webview/terminal.css',
    settings: 'src/settings/main.ts',
    'settings-style': 'src/settings/settings.css',
  },
  outdir: 'dist/webview',
  format: 'iife',
  platform: 'browser',
});

if (watch) {
  await Promise.all([extension.watch(), dbcs.watch(), webview.watch()]);
} else {
  await Promise.all([extension.rebuild(), dbcs.rebuild(), webview.rebuild()]);
  await Promise.all([extension.dispose(), dbcs.dispose(), webview.dispose()]);
}

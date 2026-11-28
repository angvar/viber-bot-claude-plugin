// Bundles src/ into one self-contained, readable file: plugin/server/viber-connector.mjs.
// The server has no runtime dependencies, so the plugin runs with plain `node`,
// needs no install step, and stays well under the directory's 256 KiB limit.
import { build } from 'esbuild'
import { readFileSync, statSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const outfile = 'plugin/server/viber-connector.mjs'

await build({
  entryPoints: ['src/server.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node18',
  minify: false,
  legalComments: 'none',
  define: { __VERSION__: JSON.stringify(pkg.version) },
  banner: { js: `// viber-connector v${pkg.version}. Built from src/ by scripts/build.mjs (https://github.com/angvar/viber-bot-claude-plugin). Do not edit.` },
  logLevel: 'warning',
})

const kib = statSync(outfile).size / 1024
if (kib >= 256) throw new Error(`${outfile} is ${kib.toFixed(1)} KiB; the directory limit is 256 KiB`)
console.log(`${outfile}: ${kib.toFixed(1)} KiB`)

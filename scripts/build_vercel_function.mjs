// Builds the single Vercel Function bundle (api/index.js) from the server source.
// All npm dependencies are bundled in, so the function does not need server/node_modules at runtime.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'server', 'package.json'));
const esbuild = require('esbuild');

await esbuild.build({
  stdin: {
    contents: "import { server } from './server/src/app.ts';\nmodule.exports = server;\n",
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: path.join(root, 'api', 'server.js'),
  legalComments: 'none',
  logLevel: 'info',
  // Optional native add-ons that ws / engine.io try to load inside try/catch
  external: ['bufferutil', 'utf-8-validate', 'canvas'],
});

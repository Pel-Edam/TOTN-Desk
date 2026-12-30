// Copies the tracked landing page files to TOTN-Study-App/site-dist/assets.
// The local installer in site/ is not copied.
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const out = join(root, 'site-dist', 'assets');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const name of ['index.html', 'favicon.svg']) {
  cpSync(join(root, 'site', name), join(out, name));
}
cpSync(join(root, 'site', 'images'), join(out, 'images'), { recursive: true });
console.log('Landing page files copied to', out);

// Regenerates every HTML page from content/*.json. Run: node tools/build.mjs
// Studio does the same on publish, so this is only needed after editing the
// templates (assets/render.js) or the JSON files by hand.
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isGeneratedPage, renderSite } from '../assets/render.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async (name) => JSON.parse(await readFile(join(root, 'content', name), 'utf8'));
const files = renderSite(await readJson('portfolio.json'), await readJson('settings.json'));

for (const entry of await readdir(root, { recursive: true })) {
  const path = entry.replaceAll('\\', '/');
  if (!path.startsWith('.git/') && isGeneratedPage(path) && !files[path]) await rm(dirname(join(root, path)), { recursive: true });
}
for (const [path, html] of Object.entries(files)) {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), html);
}
console.log(`Wrote ${Object.keys(files).length} files`);

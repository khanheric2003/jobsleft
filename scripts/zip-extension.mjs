import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';

const ROOT = process.cwd();
const EXT_DIR = path.resolve(ROOT, 'dist', 'extension');
const FIREFOX_EXT_DIR = path.resolve(ROOT, 'dist', 'extension-firefox');
const MANIFEST_PATH = path.join(EXT_DIR, 'manifest.json');

if (!fs.existsSync(EXT_DIR) || !fs.existsSync(MANIFEST_PATH)) {
  console.error(`[zip:extension] Missing ${EXT_DIR}. Run "npm run build:extension" first.`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const version = manifest.version || '0.1.0';

function buildZip(srcDir, outPath) {
  const zip = new AdmZip();

  function addDirRecursive(absDir, zipPrefix) {
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        addDirRecursive(fullPath, zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name);
      } else if (entry.isFile()) {
        // Skip source maps to keep store packages clean and small
        if (entry.name.endsWith('.map')) continue;
        zip.addLocalFile(fullPath, zipPrefix);
      }
    }
  }

  addDirRecursive(srcDir, '');
  zip.writeZip(outPath);
  const stat = fs.statSync(outPath);
  console.log(`[zip:extension] Created ${outPath} (${(stat.size / 1024).toFixed(1)} KB)`);
}

const chromiumOutputs = [
  path.resolve(ROOT, 'dist', 'jobsleft-extension.zip'),
  path.resolve(ROOT, 'dist', `jobsleft-extension-chrome-v${version}.zip`),
  path.resolve(ROOT, 'dist', `jobsleft-extension-edge-v${version}.zip`),
];

for (const out of chromiumOutputs) {
  buildZip(EXT_DIR, out);
}

if (fs.existsSync(FIREFOX_EXT_DIR)) {
  buildZip(
    FIREFOX_EXT_DIR,
    path.resolve(ROOT, 'dist', `jobsleft-extension-firefox-v${version}.zip`),
  );
}

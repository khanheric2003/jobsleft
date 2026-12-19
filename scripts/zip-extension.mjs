import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';

const ROOT = process.cwd();
const EXT_DIR = path.resolve(ROOT, 'dist', 'extension');
const OUT_ZIP = path.resolve(ROOT, 'dist', 'jobsleft-extension.zip');

if (!fs.existsSync(EXT_DIR)) {
  console.error(`[zip:extension] Missing ${EXT_DIR}. Run "npm run build:extension" first.`);
  process.exit(1);
}

const zip = new AdmZip();

function addDirRecursive(absDir, zipPrefix) {
  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      addDirRecursive(fullPath, zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name);
    } else if (entry.isFile()) {
      // Skip source maps to keep the distributable zip clean and small
      if (entry.name.endsWith('.map')) continue;
      zip.addLocalFile(fullPath, zipPrefix);
    }
  }
}

addDirRecursive(EXT_DIR, '');
zip.writeZip(OUT_ZIP);

const stat = fs.statSync(OUT_ZIP);
console.log(`[zip:extension] Created ${OUT_ZIP} (${(stat.size / 1024).toFixed(1)} KB)`);

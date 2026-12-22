import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const MANIFEST_PATH = path.resolve(ROOT, 'src', 'extension', 'manifest.json');

if (!fs.existsSync(MANIFEST_PATH)) {
  console.error(`[zip:extension] Missing ${MANIFEST_PATH}.`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const version = manifest.version || '0.1.0';
const versionDir = path.join(DIST_DIR, 'extensions', `v${version}`);

if (!fs.existsSync(versionDir)) {
  console.error(`[zip:extension] Missing ${versionDir}. Run "npm run build:extension" first.`);
  process.exit(1);
}

// Clean up any legacy duplicate zips directly in dist/ root (keep dist/jobsleft-extension.zip for /api/extension/download)
for (const entry of fs.readdirSync(DIST_DIR)) {
  if (/^jobsleft-extension-.*\.zip$/i.test(entry)) {
    fs.rmSync(path.join(DIST_DIR, entry), { force: true });
  }
}
// Clean up any legacy top-level browser folders/zips directly inside dist/extensions/v<version>/
for (const legacy of ['chrome', 'edge', 'firefox']) {
  fs.rmSync(path.join(versionDir, legacy), { recursive: true, force: true });
}
for (const entry of fs.readdirSync(versionDir)) {
  if (/\.zip$/i.test(entry)) {
    fs.rmSync(path.join(versionDir, entry), { force: true });
  }
}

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

for (const variant of ['public', 'local']) {
  const variantDir = path.join(versionDir, variant);
  for (const browser of ['chrome', 'edge', 'firefox']) {
    const srcDir = path.join(variantDir, browser);
    if (fs.existsSync(srcDir)) {
      buildZip(srcDir, path.join(variantDir, `jobsleft-${variant}-${browser}-v${version}.zip`));
    }
  }
}

// Keep dist/jobsleft-extension.zip (from public/chrome) for /api/extension/download on the landing page
const publicChromeDir = path.join(versionDir, 'public', 'chrome');
if (fs.existsSync(publicChromeDir)) {
  buildZip(publicChromeDir, path.join(DIST_DIR, 'jobsleft-extension.zip'));
}

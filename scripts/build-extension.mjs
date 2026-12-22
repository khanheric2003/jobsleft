import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_EXT_DIR = path.join(ROOT_DIR, 'src', 'extension');
const DIST_EXT_DIR = path.join(ROOT_DIR, 'dist', 'extension');
const LEGACY_FIREFOX_DIR = path.join(ROOT_DIR, 'dist', 'extension-firefox');

// CRC32 table for valid PNG chunk generation
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const lenBytes = Buffer.alloc(4);
  lenBytes.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBytes = Buffer.alloc(4);
  crcBytes.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBytes, typeBytes, data, crcBytes]);
}

function generatePng(size) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const radius = size * 0.18;

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type None
    for (let x = 0; x < size; x += 1) {
      const px = rowStart + 1 + x * 4;
      // Rounded square badge in indigo (#2563eb -> #1d4ed8) with crisp white "J" mark
      const dx = Math.max(radius - x, 0, x - (size - 1 - radius));
      const dy = Math.max(radius - y, 0, y - (size - 1 - radius));
      const inside = dx * dx + dy * dy <= radius * radius;

      if (!inside) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      const nx = x / size;
      const ny = y / size;
      // Draw a clean checkmark / J glyph in the center
      const inVerticalBar = nx >= 0.48 && nx <= 0.64 && ny >= 0.24 && ny <= 0.72;
      const inTopBar = nx >= 0.36 && nx <= 0.70 && ny >= 0.22 && ny <= 0.34;
      const inBottomHook = nx >= 0.30 && nx <= 0.64 && ny >= 0.62 && ny <= 0.76;
      const inLeftHook = nx >= 0.28 && nx <= 0.42 && ny >= 0.52 && ny <= 0.72;

      if (inVerticalBar || inTopBar || inBottomHook || inLeftHook) {
        raw[px] = 255;
        raw[px + 1] = 255;
        raw[px + 2] = 255;
        raw[px + 3] = 255;
      } else {
        raw[px] = 37;
        raw[px + 1] = 99;
        raw[px + 2] = 235;
        raw[px + 3] = 255;
      }
    }
  }

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function ensureIcons() {
  const srcIconsDir = path.join(SRC_EXT_DIR, 'icons');
  const distIconsDir = path.join(DIST_EXT_DIR, 'icons');
  fs.mkdirSync(srcIconsDir, { recursive: true });
  fs.mkdirSync(distIconsDir, { recursive: true });

  for (const size of [16, 48, 128]) {
    const filename = `icon${size}.png`;
    const srcPath = path.join(srcIconsDir, filename);
    const distPath = path.join(distIconsDir, filename);
    if (!fs.existsSync(srcPath) || fs.statSync(srcPath).size < 64) {
      fs.writeFileSync(srcPath, generatePng(size));
    }
    fs.copyFileSync(srcPath, distPath);
  }
}

function createFirefoxManifest(chromeManifest) {
  const firefoxManifest = {
    ...chromeManifest,
    permissions: (chromeManifest.permissions ?? []).filter((p) => p !== 'sidePanel'),
    background: {
      scripts: ['background.js'],
      type: 'module',
    },
    action: {
      ...(chromeManifest.action ?? {}),
      default_title: 'JobsLeft',
      default_popup: 'popup.html',
    },
    sidebar_action: {
      default_panel: 'popup.html',
      default_title: 'JobsLeft',
      default_icon: chromeManifest.icons,
    },
    browser_specific_settings: {
      gecko: {
        id: 'jobsleft@khanh-bui.com',
        strict_min_version: '140.0',
        data_collection_permissions: {
          required: ['personallyIdentifyingInfo', 'authenticationInfo', 'websiteContent'],
        },
      },
      gecko_android: {
        strict_min_version: '140.0',
      },
    },
  };
  delete firefoxManifest.side_panel;
  return firefoxManifest;
}

async function buildVariant({ outChromiumDir, outFirefoxDir, defaultBackendUrl, chromeManifest }) {
  fs.rmSync(outChromiumDir, { recursive: true, force: true });
  fs.mkdirSync(outChromiumDir, { recursive: true });

  // Copy icons and static assets
  const srcIconsDir = path.join(SRC_EXT_DIR, 'icons');
  const distIconsDir = path.join(outChromiumDir, 'icons');
  fs.mkdirSync(distIconsDir, { recursive: true });
  for (const size of [16, 48, 128]) {
    const filename = `icon${size}.png`;
    fs.copyFileSync(path.join(srcIconsDir, filename), path.join(distIconsDir, filename));
  }

  for (const [fromRel, toRel] of [
    ['manifest.json', 'manifest.json'],
    ['popup/popup.html', 'popup.html'],
    ['popup/popup.css', 'popup.css'],
  ]) {
    fs.copyFileSync(path.join(SRC_EXT_DIR, fromRel), path.join(outChromiumDir, toRel));
  }

  const sharedOptions = {
    bundle: true,
    platform: 'browser',
    target: ['chrome120', 'firefox109'],
    sourcemap: true,
    logLevel: 'warning',
    define: {
      __JOBSLEFT_DEFAULT_BACKEND_URL__: JSON.stringify(defaultBackendUrl),
    },
  };

  await Promise.all([
    esbuild.build({
      ...sharedOptions,
      entryPoints: [path.join(SRC_EXT_DIR, 'background', 'service-worker.ts')],
      outfile: path.join(outChromiumDir, 'background.js'),
      format: 'esm',
    }),
    esbuild.build({
      ...sharedOptions,
      entryPoints: [path.join(SRC_EXT_DIR, 'content', 'index.ts')],
      outfile: path.join(outChromiumDir, 'content.js'),
      format: 'iife',
    }),
    esbuild.build({
      ...sharedOptions,
      entryPoints: [path.join(SRC_EXT_DIR, 'popup', 'popup.ts')],
      outfile: path.join(outChromiumDir, 'popup.js'),
      format: 'iife',
    }),
  ]);

  fs.rmSync(outFirefoxDir, { recursive: true, force: true });
  fs.cpSync(outChromiumDir, outFirefoxDir, { recursive: true });
  const firefoxManifest = createFirefoxManifest(chromeManifest);
  fs.writeFileSync(
    path.join(outFirefoxDir, 'manifest.json'),
    `${JSON.stringify(firefoxManifest, null, 2)}\n`,
    'utf8',
  );
}

async function buildExtension() {
  // Remove legacy dist/extension-firefox folder if present
  fs.rmSync(LEGACY_FIREFOX_DIR, { recursive: true, force: true });
  fs.rmSync(DIST_EXT_DIR, { recursive: true, force: true });
  fs.mkdirSync(DIST_EXT_DIR, { recursive: true });

  ensureIcons();

  const chromeManifest = JSON.parse(
    fs.readFileSync(path.join(SRC_EXT_DIR, 'manifest.json'), 'utf8'),
  );
  const version = chromeManifest.version || '0.1.0';
  const versionRoot = path.join(ROOT_DIR, 'dist', 'extensions', `v${version}`);

  const variants = [
    { name: 'public', defaultBackendUrl: 'https://jobsleft.khanh-bui.com' },
    { name: 'local', defaultBackendUrl: 'http://127.0.0.1:4311' },
  ];

  for (const variant of variants) {
    const variantRoot = path.join(versionRoot, variant.name);
    const chromeDir = path.join(variantRoot, 'chrome');
    const edgeDir = path.join(variantRoot, 'edge');
    const firefoxDir = path.join(variantRoot, 'firefox');

    await buildVariant({
      outChromiumDir: chromeDir,
      outFirefoxDir: firefoxDir,
      defaultBackendUrl: variant.defaultBackendUrl,
      chromeManifest,
    });

    fs.rmSync(edgeDir, { recursive: true, force: true });
    fs.cpSync(chromeDir, edgeDir, { recursive: true });
  }

  // Keep dist/extension synced with the public Chrome build for E2E tests and quick Load Unpacked
  fs.rmSync(DIST_EXT_DIR, { recursive: true, force: true });
  fs.cpSync(path.join(versionRoot, 'public', 'chrome'), DIST_EXT_DIR, { recursive: true });

  console.log(`Built public & local extensions (Chrome, Edge, Firefox) in ${versionRoot}`);
}

buildExtension().catch((err) => {
  console.error('Failed to build extension:', err);
  process.exit(1);
});

#!/usr/bin/env node
// Builds editor/src/codemirror-entry.js into editor/codemirror.bundle.js
// (a minified IIFE global `MdSnCM`) using esbuild. The previous bundle is only
// replaced after a successful build that passes the size budget.

import { build } from 'esbuild';
import { mkdir, readFile, rename, unlink, stat } from 'fs/promises';
import { gzipSync } from 'zlib';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const ENTRY = path.join(ROOT, 'editor/src/codemirror-entry.js');
const OUT_FILE = path.join(ROOT, 'editor/codemirror.bundle.js');
const TMP_FILE = path.join(ROOT, 'editor', `.codemirror.bundle.${process.pid}.tmp.js`);

const MAX_MINIFIED_BYTES = 450 * 1024;
const MAX_GZIP_BYTES = 150 * 1024;

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

async function cleanupTemp() {
  try {
    await unlink(TMP_FILE);
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      // ignore cleanup failures
    }
  }
}

async function main() {
  await mkdir(path.dirname(OUT_FILE), { recursive: true });

  try {
    await build({
      entryPoints: [ENTRY],
      bundle: true,
      format: 'iife',
      globalName: 'MdSnCM',
      platform: 'browser',
      target: ['chrome100'],
      minify: true,
      legalComments: 'eof',
      outfile: TMP_FILE,
      logLevel: 'silent'
    });
  } catch (err) {
    await cleanupTemp();
    console.error('Editor bundle build failed:', err && err.message ? err.message : err);
    process.exit(1);
  }

  let bytes;
  try {
    bytes = await readFile(TMP_FILE);
  } catch (err) {
    await cleanupTemp();
    console.error('Editor bundle build produced no output file:', err && err.message ? err.message : err);
    process.exit(1);
  }

  const minifiedBytes = bytes.length;
  const gzipBytes = gzipSync(bytes, { level: 9 }).length;

  console.log(`Built ${path.relative(ROOT, OUT_FILE)}`);
  console.log(`  minified: ${minifiedBytes} bytes (${formatKb(minifiedBytes)})`);
  console.log(`  gzip:     ${gzipBytes} bytes (${formatKb(gzipBytes)})`);
  console.log(
    `  budget:   ${MAX_MINIFIED_BYTES} bytes minified / ${MAX_GZIP_BYTES} bytes gzip`
  );

  if (minifiedBytes > MAX_MINIFIED_BYTES || gzipBytes > MAX_GZIP_BYTES) {
    await cleanupTemp();
    console.error(
      `Editor bundle exceeds size budget (minified ${minifiedBytes}/${MAX_MINIFIED_BYTES}, gzip ${gzipBytes}/${MAX_GZIP_BYTES}). ` +
        'Remove optional features (e.g. @codemirror/search) and rebuild.'
    );
    process.exit(1);
  }

  try {
    await rename(TMP_FILE, OUT_FILE);
  } catch (err) {
    await cleanupTemp();
    console.error('Failed to replace editor bundle:', err && err.message ? err.message : err);
    process.exit(1);
  }

  const finalStat = await stat(OUT_FILE);
  console.log(`Wrote ${path.relative(ROOT, OUT_FILE)} (${finalStat.size} bytes)`);
}

main().catch(async (err) => {
  await cleanupTemp();
  console.error(err);
  process.exit(1);
});

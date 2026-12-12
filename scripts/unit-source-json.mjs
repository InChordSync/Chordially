#!/usr/bin/env node
// Prints a unit folder as the single JSON document Studio's "Import" dialog (and POST /v1/studio/subjects/:id/versions) accepts.
// Usage: node scripts/unit-source-json.mjs content/mathematics/linear-equations > linear-equations.json
import { loadUnitSource } from '../packages/content-tools/dist/index.js';

const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node scripts/unit-source-json.mjs <unit folder>');
  process.exit(2);
}
process.stdout.write(`${JSON.stringify(loadUnitSource(dir), null, 2)}\n`);

#!/usr/bin/env node
'use strict';

/**
 * File: scripts/export-i18n-review.js
 * Purpose: Verify worker i18n key parity between en.json and te.json and export docs/handover/telugu-review.md (Task 5)
 * Owning phase: Phase 7 (v0.0.8)
 */

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const EN_PATH = path.join(REPO_ROOT, 'web/shared/lang/en.json');
const TE_PATH = path.join(REPO_ROOT, 'web/shared/lang/te.json');
const OUT_PATH = path.join(REPO_ROOT, 'docs/handover/telugu-review.md');

function escCell(val) {
  return String(val === null || val === undefined ? '' : val)
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function main() {
  const en = JSON.parse(fs.readFileSync(EN_PATH, 'utf8'));
  const te = JSON.parse(fs.readFileSync(TE_PATH, 'utf8'));

  const workerEnKeys = Object.keys(en).filter((k) => !k.startsWith('_') && !k.startsWith('r.') && !k.startsWith('owner.'));
  const teKeys = Object.keys(te).filter((k) => !k.startsWith('_'));

  const missingInTe = workerEnKeys.filter((k) => !Object.prototype.hasOwnProperty.call(te, k));
  const extraInTe = teKeys.filter((k) => !workerEnKeys.includes(k));

  if (missingInTe.length > 0 || extraInTe.length > 0) {
    if (missingInTe.length > 0) {
      console.error('Worker keys missing in te.json:', missingInTe.join(', '));
    }
    if (extraInTe.length > 0) {
      console.error('Extra keys in te.json not in English worker keys:', extraInTe.join(', '));
    }
    process.exit(1);
  }

  const lines = [
    '# Telugu Worker UI Review (DRAFT)',
    '',
    '> **Instructions for native Telugu reviewer:**',
    '> Every Telugu line below is machine-drafted (`DRAFT`) and **must be reviewed before real pilot use**.',
    '> Check that each line reads naturally for car-wash workers on a phone. Leave `{count}`, `{time}` placeholders intact.',
    '> In the **OK / change to** column, write `OK` if accurate, or write the exact corrected Telugu text.',
    '> Keep any marked-up working copy offline in `private/` if you add notes, or update `web/shared/lang/te.json` cleanly.',
    '',
    '| Key | English Text | Telugu Text (DRAFT) | OK / change to |',
    '| :--- | :--- | :--- | :--- |'
  ];

  for (const k of workerEnKeys) {
    lines.push(`| \`${k}\` | ${escCell(en[k])} | ${escCell(te[k])} | |`);
  }
  lines.push('');

  fs.writeFileSync(OUT_PATH, lines.join('\n'), 'utf8');
  console.log(`Exported ${workerEnKeys.length} worker i18n keys to docs/handover/telugu-review.md`);
}

main();

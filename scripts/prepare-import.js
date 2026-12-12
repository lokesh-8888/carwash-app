#!/usr/bin/env node
'use strict';

/**
 * File: scripts/prepare-import.js
 * Purpose: Local-only CSV/TSV normalization tool writing D-43 import CSV inside private/ only (D-61)
 * Owning phase: Phase 7 (v0.0.8)
 * Rule: Zero dependencies; refuses any path outside private/; prints ONLY counts and row numbers (zero PII).
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const REPO_ROOT = path.resolve(__dirname, '..');

function loadCoreHelpers() {
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  for (const rel of ['worker-api/core/AuthCore.js', 'worker-api/core/BillingCore.js', 'worker-api/core/ManageCore.js', 'worker-api/core/ImportCore.js']) {
    const code = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: path.basename(rel) });
  }
  return sandbox;
}

function resolveWithExistingAncestor(targetAbs) {
  let cur = path.resolve(targetAbs);
  const missingParts = [];
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    missingParts.unshift(path.basename(cur));
    cur = parent;
  }
  const realBase = fs.existsSync(cur) ? fs.realpathSync(cur) : cur;
  return path.join(realBase, ...missingParts);
}

function assertPathInPrivate(userPath, repoRoot = REPO_ROOT) {
  const raw = String(userPath || '').trim();
  if (!raw) {
    throw new Error('Path is required and must be inside private/.');
  }
  const privateDir = path.join(repoRoot, 'private');
  const privateReal = fs.existsSync(privateDir) ? fs.realpathSync(privateDir) : path.resolve(privateDir);
  const candidateAbs = path.isAbsolute(raw) ? raw : path.resolve(repoRoot, raw);
  const candidateReal = resolveWithExistingAncestor(candidateAbs);

  const rel = path.relative(privateReal, candidateReal);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw new Error('Refused path outside private/: paths must stay inside the repo private/ directory.');
  }
  return candidateReal;
}

function parseDelimitedText(text, forcedDelim) {
  const clean = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!clean.trim()) return { headers: [], rows: [] };

  let delim = forcedDelim || '';
  if (!delim) {
    const firstLine = clean.split(/\r?\n/)[0] || '';
    const tabs = (firstLine.match(/\t/g) || []).length;
    const commas = (firstLine.match(/,/g) || []).length;
    delim = tabs > commas ? '\t' : ',';
  }

  const matrix = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => String(cell).trim() !== '')) {
        matrix.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => String(cell).trim() !== '')) {
    matrix.push(row);
  }

  if (matrix.length === 0) return { headers: [], rows: [] };
  const headers = matrix[0].map((h) => String(h).trim());
  const rows = matrix.slice(1).map((cols, idx) => {
    const obj = {};
    headers.forEach((h, ci) => {
      obj[h] = cols[ci] !== undefined ? String(cols[ci]).trim() : '';
    });
    return { rowNum: idx + 2, data: obj };
  });
  return { headers, rows };
}

function formatCsvCell(val) {
  const s = String(val === null || val === undefined ? '' : val);
  if (/[",\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function prepareImportData(rawText, mapObj, opts = {}) {
  const Core = loadCoreHelpers();
  const parsed = parseDelimitedText(rawText, opts.delimiter);
  const countryCode = String(opts.defaultCountryCode || '91').trim();
  const map = mapObj || null;

  const colMap = (map && map.columns) || {};
  const planAliases = (map && map.plan_aliases) || {};
  const defaults = (map && map.defaults) || {};
  const vehGroups = (map && Array.isArray(map.vehicle_groups) && map.vehicle_groups.length > 0)
    ? map.vehicle_groups
    : [{ type: 'vehicle_type', number_plate: 'number_plate', model: 'model', colour: 'colour' }];

  const getField = (rowObj, targetField) => {
    const srcCol = colMap[targetField] || targetField;
    return Object.prototype.hasOwnProperty.call(rowObj, srcCol) ? String(rowObj[srcCol] || '').trim() : '';
  };

  const problems = [];
  const seenPlates = new Map();
  const outputRows = [];
  let sourceRowCount = 0;

  for (const entry of parsed.rows) {
    sourceRowCount += 1;
    const rNum = entry.rowNum;
    const raw = entry.data;

    const custRef = getField(raw, 'customer_ref');
    const name = getField(raw, 'name');
    if (!name) {
      problems.push({ type: 'missing_name', row: rNum });
    }

    let phone = getField(raw, 'phone');
    if (!phone) {
      problems.push({ type: 'missing_phone', row: rNum });
    } else {
      try {
        phone = Core.normalisePhone(phone, countryCode);
      } catch (e) {
        problems.push({ type: 'bad_phone', row: rNum });
      }
    }

    const rawPlan = getField(raw, 'plan_code') || String(defaults.plan_code || '').trim();
    const mappedPlan = Object.prototype.hasOwnProperty.call(planAliases, rawPlan)
      ? String(planAliases[rawPlan]).trim().toUpperCase()
      : rawPlan.trim().toUpperCase();
    if (!mappedPlan) {
      problems.push({ type: 'missing_plan', row: rNum });
    }

    let startDate = getField(raw, 'start_date') || String(defaults.start_date || '').trim();
    if (startDate) {
      try {
        startDate = Core.parseImportDate(startDate);
      } catch (e) {
        problems.push({ type: 'bad_date', row: rNum });
      }
    }

    let endDate = getField(raw, 'end_date');
    if (endDate) {
      try {
        endDate = Core.parseImportDate(endDate);
      } catch (e) {
        problems.push({ type: 'bad_date', row: rNum });
      }
    }

    const baseCustomer = {
      customer_ref: custRef,
      name,
      phone,
      flat_or_address: getField(raw, 'flat_or_address'),
      plan_code: mappedPlan,
      custom_price: getField(raw, 'custom_price'),
      start_date: startDate,
      end_date: endDate,
      notes: getField(raw, 'notes')
    };

    let emittedForRow = 0;
    for (let gi = 0; gi < vehGroups.length; gi++) {
      const vg = vehGroups[gi];
      const vType = String((vg.type && raw[vg.type]) || '').trim().toLowerCase();
      const rawPlate = String((vg.number_plate && raw[vg.number_plate]) || '').trim();
      const vModel = String((vg.model && raw[vg.model]) || '').trim();
      const vColour = String((vg.colour && raw[vg.colour]) || '').trim();

      if (!vType && !rawPlate && !vModel && !vColour) {
        if (gi === 0 && vehGroups.length === 1) {
          // Single-row format: let missing plate/type surface via bad_plate if no vehicle
          if (!rawPlate) problems.push({ type: 'bad_plate', row: rNum });
        }
        continue;
      }

      let normPlate = rawPlate;
      if (!rawPlate) {
        problems.push({ type: 'bad_plate', row: rNum });
      } else {
        try {
          normPlate = Core.normalisePlate(rawPlate);
          if (seenPlates.has(normPlate)) {
            problems.push({ type: 'duplicate_plate', row: rNum });
          } else {
            seenPlates.set(normPlate, rNum);
          }
        } catch (e) {
          problems.push({ type: 'bad_plate', row: rNum });
        }
      }

      emittedForRow += 1;
      outputRows.push({
        ...baseCustomer,
        vehicle_type: vType || 'car',
        number_plate: normPlate,
        model: vModel,
        colour: vColour
      });
    }

    if (emittedForRow === 0 && vehGroups.length > 1) {
      problems.push({ type: 'missing_vehicle', row: rNum });
    }
  }

  const headers = Array.from(Core.IMPORT_COLUMNS);
  const csvLines = [headers.join(',')];
  for (const outRow of outputRows) {
    csvLines.push(headers.map((h) => formatCsvCell(outRow[h])).join(','));
  }
  const csvText = '\uFEFF' + csvLines.join('\r\n') + '\r\n';

  return {
    sourceRows: sourceRowCount,
    outputRows,
    problems,
    csvText
  };
}

function formatSummary(res) {
  const countsByType = new Map();
  for (const p of res.problems || []) {
    if (!countsByType.has(p.type)) countsByType.set(p.type, []);
    countsByType.get(p.type).push(p.row);
  }
  const lines = [
    `Source rows read: ${res.sourceRows}`,
    `Output vehicle rows written: ${res.outputRows.length}`,
    `Total problem flags: ${res.problems.length}`
  ];
  for (const [type, rows] of countsByType.entries()) {
    lines.push(`  - ${type}: count=${rows.length}, rows=[${rows.join(', ')}]`);
  }
  return lines.join('\n');
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--in') out.inPath = argv[++i];
    else if (argv[i] === '--out') out.outPath = argv[++i];
    else if (argv[i] === '--map') out.mapPath = argv[++i];
  }
  return out;
}

if (require.main === module) {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (!args.inPath || !args.outPath) {
      console.error('Usage: node scripts/prepare-import.js --in private/<file>.csv --out private/<file>-ready.csv [--map private/<map>.json]');
      process.exit(1);
    }
    const inReal = assertPathInPrivate(args.inPath, REPO_ROOT);
    const outReal = assertPathInPrivate(args.outPath, REPO_ROOT);
    const mapObj = args.mapPath ? JSON.parse(fs.readFileSync(assertPathInPrivate(args.mapPath, REPO_ROOT), 'utf8')) : null;
    const rawText = fs.readFileSync(inReal, 'utf8');
    const result = prepareImportData(rawText, mapObj);
    fs.writeFileSync(outReal, result.csvText, 'utf8');
    console.log(formatSummary(result));
  } catch (err) {
    console.error('Error:', err && err.message ? err.message : String(err));
    process.exit(1);
  }
}

module.exports = {
  assertPathInPrivate,
  parseDelimitedText,
  prepareImportData,
  formatSummary
};

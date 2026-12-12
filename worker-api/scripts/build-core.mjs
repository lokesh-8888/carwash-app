/**
 * Bundles the pure business-logic modules in worker-api/core/*Core.js (plain functions, unit-tested in
 * tests/unit via node:vm) into worker-api/src/core.js as one ES module for the Worker.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

const CORE_FILES = [
  'AuthCore.js',
  'BillingCore.js',
  'ManageCore.js',
  'DashboardCore.js',
  'ReportCore.js',
  'WashCore.js',
  'ImportCore.js',
  'PilotCore.js',
  'RetentionCore.js'
];

// Explicit exports needed by worker-api handlers
const EXPORTS = [
  'isWeakPin', 'pickStrongWorkerPin', 'validateApiAction', 'sanitizePayloadObject',
  'toPaise', 'fromPaise', 'daysInMonth', 'roundToNearestTenHalfUp', 'activeDaysInMonth',
  'isEligible', 'buildLines', 'generateInvoices', 'recomputeCustomer', 'recomputeCustomerWithTrace',
  'validatePayment', 'buildReversal',
  'normalisePhone', 'normalisePlate', 'nextId', 'validateCustomerInput', 'validateVehicleInput',
  'validatePlanInput', 'validateVpa', 'maskVpa', 'validateSettingsPatch',
  'buildReminderMessage', 'deriveFollowups', 'reminderDue', 'rangeWashCounts', 'buildCsv',
  'DEFAULT_REMINDER_TEMPLATE', 'DEFAULT_WELCOME_TEMPLATE',
  'computeHome', 'buildDuesRows', 'filterAndSortDues', 'photoState', 'summariseCustomer',
  'monthWindow', 'findWindowStartRow', 'buildCalendar', 'canViewReport', 'shapeReport',
  'buildInvoicePreviewFromRun',
  'istDay', 'yesterdayIst', 'isValidWashId', 'resolveWashedAt', 'decideDuplicate',
  'buildTodayList', 'validateLogWash',
  'parseImportDate', 'validateImportBatch', 'buildWelcomeMessage', 'isMonthBeforeFirstBilling',
  'buildPilotSummary',
  'ROLE_PERMISSIONS', 'isRoleAllowed', 'validateWorkerInput', 'canEditStartDate', 'latestReminder',
  'backupStale', 'cleanupStale', 'buildImportAuditDetail', 'addDaysYmd_'
];

let out = '// AUTO-GENERATED from worker-api/core/*Core.js via worker-api/scripts/build-core.mjs\n';
out += '// Do not edit by hand; edit worker-api/core/*Core.js and re-run build-core.mjs.\n\n';

for (const file of CORE_FILES) {
  const code = fs.readFileSync(path.join(rootDir, 'worker-api', 'core', file), 'utf8');
  out += `// === ${file} ===\n`;
  out += code + '\n\n';
}

out += `export {\n  ${EXPORTS.join(',\n  ')}\n};\n`;

fs.writeFileSync(path.join(__dirname, '../src/core.js'), out, 'utf8');
console.log('Generated worker-api/src/core.js (' + CORE_FILES.length + ' Core files bundled).');

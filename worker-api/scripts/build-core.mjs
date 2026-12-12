/**
 * Bundles pure apps-script/*Core.gs modules into worker-api/src/core.js (ES module)
 * so v2 Cloudflare Workers reuses the exact tested v1 business logic with zero duplication.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

const CORE_FILES = [
  'AuthCore.gs',
  'BillingCore.gs',
  'ManageCore.gs',
  'DashboardCore.gs',
  'ReportCore.gs',
  'WashCore.gs',
  'ImportCore.gs',
  'PilotCore.gs',
  'RetentionCore.gs'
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

let out = '// AUTO-GENERATED from apps-script/*Core.gs via worker-api/scripts/build-core.mjs\n';
out += '// Do not edit by hand; edit apps-script/*Core.gs and re-run build-core.mjs.\n\n';

for (const file of CORE_FILES) {
  const code = fs.readFileSync(path.join(rootDir, 'apps-script', file), 'utf8');
  out += `// === ${file} ===\n`;
  out += code + '\n\n';
}

out += `export {\n  ${EXPORTS.join(',\n  ')}\n};\n`;

fs.writeFileSync(path.join(__dirname, '../src/core.js'), out, 'utf8');
console.log('Generated worker-api/src/core.js (' + CORE_FILES.length + ' Core files bundled).');

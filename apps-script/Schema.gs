/**
 * File: apps-script/Schema.gs
 * Purpose: Single source of truth for Sheet tab names and column headers
 * Owning phase: Phase 1 (v0.0.2)
 * Rule: All tab names and column headers live in Schema.gs only.
 */

var SCHEMA = {
  Plans: ['plan_code', 'label', 'price', 'active'],
  Customers: [
    'customer_id', 'name', 'phone', 'flat_or_address', 'plan_code',
    'custom_price', 'start_date', 'end_date', 'active', 'report_token_hash', 'notes',
    'token_version'
  ],
  Vehicles: ['vehicle_id', 'customer_id', 'type', 'number_plate', 'model', 'colour', 'active'],
  Workers: ['worker_id', 'name', 'phone', 'pin_hash', 'active', 'pin_changed_at'],
  Washes: ['wash_id', 'vehicle_id', 'customer_id', 'worker_id', 'washed_at', 'photo_file_id', 'photo_deleted', 'source'],
  Invoices: [
    'invoice_ref', 'customer_id', 'month', 'line_items_json', 'amount_due',
    'created_at', 'sent_at', 'status', 'amount_received', 'balance', 'days_overdue'
  ],
  Payments: [
    'payment_id', 'customer_id', 'invoice_ref', 'amount', 'paid_on',
    'mode', 'utr', 'screenshot_file_id', 'reason', 'marked_by', 'marked_at',
    'reverses_payment_id'
  ],
  Settings: [
    'business_name', 'logo_url', 'owner_slug', 'owner_name', 'owner_vpa',
    'whatsapp_number', 'owner_pin_hash', 'invoice_prefix', 'billing_day',
    'reminder_days', 'reminder_template', 'worker_language', 'photo_retention_days', 'last_backup_at',
    'default_country_code', 'welcome_template', 'first_billing_month', 'logging_started_on'
  ],
  Audit: ['audit_id', 'at', 'actor_role', 'actor_id', 'action', 'target', 'detail', 'device_id'],
  Followups: ['followup_id', 'customer_id', 'kind', 'note', 'invoice_ref', 'next_followup_date', 'created_at', 'created_by']
};

var FOLLOWUP_KINDS = ['note', 'followup_done', 'reminder', 'welcome'];

var WASH_SOURCES = ['app', 'manual', 'late'];

var CACHEABLE_TABS = ['Customers', 'Vehicles', 'Workers', 'Plans', 'Settings'];

var APPEND_ONLY_TABS = ['Washes', 'Payments', 'Audit', 'Followups'];

var UPDATE_WHITELIST_TABS = ['Customers', 'Vehicles', 'Plans', 'Workers', 'Settings'];

/**
 * Columns formatted as plain text ('@') to prevent Sheet formula injection (D-49).
 */
var FREE_TEXT_COLUMNS = {
  Plans: ['plan_code', 'label', 'active'],
  Customers: ['customer_id', 'name', 'phone', 'flat_or_address', 'plan_code', 'active', 'report_token_hash', 'notes'],
  Vehicles: ['vehicle_id', 'customer_id', 'type', 'number_plate', 'model', 'colour', 'active'],
  Workers: ['worker_id', 'name', 'phone', 'pin_hash', 'active'],
  Washes: ['wash_id', 'vehicle_id', 'customer_id', 'worker_id', 'photo_file_id', 'photo_deleted', 'source'],
  Invoices: ['invoice_ref', 'customer_id', 'line_items_json', 'status'],
  Payments: ['payment_id', 'customer_id', 'invoice_ref', 'mode', 'utr', 'screenshot_file_id', 'reason', 'marked_by', 'reverses_payment_id'],
  Settings: [
    'business_name', 'logo_url', 'owner_slug', 'owner_name', 'owner_vpa',
    'whatsapp_number', 'owner_pin_hash', 'invoice_prefix', 'reminder_days',
    'reminder_template', 'worker_language', 'default_country_code',
    'welcome_template', 'first_billing_month', 'logging_started_on'
  ],
  Audit: ['audit_id', 'actor_role', 'actor_id', 'action', 'target', 'detail', 'device_id'],
  Followups: ['followup_id', 'customer_id', 'kind', 'note', 'invoice_ref', 'created_by']
};

/**
 * Pure helper to detect strings that Sheets would treat as formulas or signed numbers (D-49).
 */
function isSheetFormulaLike(text) {
  if (typeof text !== 'string') return false;
  return /^[\s\t]*[=+\-@]/.test(text);
}


/**
 * File: apps-script/Triggers.gs
 * Purpose: Time-driven trigger installation (invoicing P2, photo cleanup & weekly backup P6a)
 * Owning phase: Phase 2 invoicing (v0.0.3), Phase 6a cleanup/backup (v0.0.7-a)
 * Rule: All trigger installation lives in Triggers.gs only; idempotent (1 trigger per handler).
 */

var MANAGED_TRIGGERS = ['runMonthlyInvoicesJob', 'runPhotoCleanup', 'runWeeklyBackup'];

function installAllTriggers() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (MANAGED_TRIGGERS.indexOf(triggers[i].getHandlerFunction()) !== -1) {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }

  // Daily 05:00-06:00 IST: monthly invoicing check
  ScriptApp.newTrigger('runMonthlyInvoicesJob')
    .timeBased()
    .everyDays(1)
    .atHour(5)
    .inTimezone('Asia/Kolkata')
    .create();

  // Daily 02:00-03:00 IST: 90-day photo cleanup (N-2)
  ScriptApp.newTrigger('runPhotoCleanup')
    .timeBased()
    .everyDays(1)
    .atHour(2)
    .inTimezone('Asia/Kolkata')
    .create();

  // Weekly Sunday 03:00-04:00 IST: verified Sheet backup (N-6)
  ScriptApp.newTrigger('runWeeklyBackup')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(3)
    .inTimezone('Asia/Kolkata')
    .create();

  return MANAGED_TRIGGERS.slice();
}

function installBillingTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'runMonthlyInvoicesJob') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('runMonthlyInvoicesJob')
    .timeBased()
    .everyDays(1)
    .atHour(5)
    .inTimezone('Asia/Kolkata')
    .create();
}

function runMonthlyInvoicesJob() {
  var t0 = Date.now();
  var settingsRows = readTable('Settings', { useCache: false });
  var settings = settingsRows[0] || {};
  var billingDay = settings.billing_day ? Number(settings.billing_day) : 1;
  var todayDay = Number(Utilities.formatDate(new Date(), 'Asia/Kolkata', 'd'));

  if (todayDay !== billingDay) {
    Logger.log('runMonthlyInvoicesJob skipped: todayDay=' + todayDay + ', billingDay=' + billingDay);
    return { skipped: true, elapsedMs: Date.now() - t0 };
  }

  var prevMonth = previousIstMonth_();
  var firstBilling = settings.first_billing_month ? normalizeMonth_(settings.first_billing_month) : '';
  if (isMonthBeforeFirstBilling(prevMonth, firstBilling)) {
    logAudit('system', 'TRIGGER', 'runMonthlyInvoicesJob.skipped', prevMonth, 'Before first_billing_month ' + firstBilling, '');
    Logger.log('runMonthlyInvoicesJob skipped: ' + prevMonth + ' < first_billing_month ' + firstBilling);
    return { skipped: true, reason: 'BEFORE_FIRST_BILLING_MONTH', month: prevMonth, elapsedMs: Date.now() - t0 };
  }

  var result = runInvoicesForMonth({ role: 'system', id: 'TRIGGER', deviceId: '' }, prevMonth);
  var elapsed = Date.now() - t0;
  Logger.log('runMonthlyInvoicesJob completed in ' + elapsed + ' ms: ' + JSON.stringify(result.summary));
  return { skipped: false, month: prevMonth, summary: result.summary, elapsedMs: elapsed };
}

/**
 * File: apps-script/Triggers.gs
 * Purpose: Time-driven trigger installation (invoicing P2, backup/cleanup/archive P6)
 * Owning phase: Phase 2 invoicing (v0.0.3), Phase 6 others (v0.0.7)
 * Rule: All trigger installation lives in Triggers.gs only.
 */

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
  var billingDay = settingsRows.length && settingsRows[0].billing_day ? Number(settingsRows[0].billing_day) : 1;
  var todayDay = Number(Utilities.formatDate(new Date(), 'Asia/Kolkata', 'd'));

  if (todayDay !== billingDay) {
    Logger.log('runMonthlyInvoicesJob skipped: todayDay=' + todayDay + ', billingDay=' + billingDay);
    return { skipped: true, elapsedMs: Date.now() - t0 };
  }

  var prevMonth = previousIstMonth_();
  var result = runInvoicesForMonth({ role: 'system', id: 'TRIGGER', deviceId: '' }, prevMonth);
  var elapsed = Date.now() - t0;
  Logger.log('runMonthlyInvoicesJob completed in ' + elapsed + ' ms: ' + JSON.stringify(result.summary));
  return { skipped: false, month: prevMonth, summary: result.summary, elapsedMs: elapsed };
}


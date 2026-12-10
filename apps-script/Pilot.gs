/**
 * File: apps-script/Pilot.gs
 * Purpose: Editor-only pilotSummary() runner reading windowed Washes and logging counts/IDs only (D-60)
 * Owning phase: Phase 7 (v0.0.8)
 * Rule: NOT in ROLE_PERMISSIONS; never log names, phones, or plates; writes one Audit summary row.
 */

function pilotSummary() {
  var rawDays = getScriptProp('PILOT_DAYS');
  var days = clampPilotDays_(rawDays);
  var todayYmd = todayIstYmd_();
  var startYmd = pilotAddDaysYmd_(todayYmd, -(days - 1));

  var customers = readTable('Customers', { useCache: false }).map(function (c) {
    return Object.assign({}, c, {
      start_date: normalizeYmd_(c.start_date),
      end_date: normalizeYmd_(c.end_date)
    });
  });
  var vehicles = readTable('Vehicles', { useCache: false });
  var washes = readWashesSince(startYmd + 'T00:00:00+05:30', DEFAULT_WINDOW_MARGIN_MS);

  var summary = buildPilotSummary({
    days: days,
    todayYmd: todayYmd,
    customers: customers,
    vehicles: vehicles,
    washes: washes
  });

  for (var i = 0; i < summary.days.length; i++) {
    var d = summary.days[i];
    Logger.log(
      '[pilotSummary] ' + d.day +
      ' | washes=' + d.total_washes +
      ' | distinct_veh=' + d.distinct_vehicles +
      '/' + d.active_vehicles + ' (' + d.coverage_percent + '%)' +
      ' | workers=' + JSON.stringify(d.washes_by_worker) +
      ' | late=' + d.late_log_count +
      ' | again=' + d.wash_again_count +
      ' | blank_photo=' + d.blank_photo_count
    );
  }
  Logger.log(
    '[pilotSummary] missed on ' + summary.last_complete_day +
    ' (total=' + summary.missed_vehicle_total + ', showing=' + summary.missed_vehicle_ids.length + '): ' +
    JSON.stringify(summary.missed_vehicle_ids)
  );

  var lastDayRow = summary.days.length >= 2 ? summary.days[summary.days.length - 2] : summary.days[0];
  logAudit(
    'system',
    'EDITOR',
    'pilotSummary',
    days + 'd',
    JSON.stringify({
      start_day: summary.start_day,
      today: summary.today,
      last_complete_day: summary.last_complete_day,
      last_complete_washes: lastDayRow ? lastDayRow.total_washes : 0,
      last_complete_coverage: lastDayRow ? lastDayRow.coverage_percent : 0,
      missed_total: summary.missed_vehicle_total
    }),
    ''
  );

  return summary;
}

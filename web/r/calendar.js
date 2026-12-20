/**
 * File: web/r/calendar.js
 * Purpose: Monday-first month wash calendar, vehicle tabs, legend, and summary (C-1, D-31)
 * Owning phase: Phase 5 (v0.0.6)
 * Rule: Vanilla DOM only; no inline styles; text marks + colour; future/not_active not tappable.
 */

(function (global) {
    'use strict';

    var DOW_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

    function mondayFirstLeadingBlanks(monthStr) {
        var parts = /^(\d{4})-(\d{2})$/.exec(String(monthStr || ''));
        if (!parts) return 0;
        var y = parseInt(parts[1], 10);
        var m = parseInt(parts[2], 10) - 1;
        var jsDay = new Date(Date.UTC(y, m, 1)).getUTCDay(); // 0=Sun..6=Sat
        return (jsDay + 6) % 7; // Mon=0..Sun=6
    }

    function prevMonthStr(ym) {
        var parts = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
        if (!parts) return '';
        var y = parseInt(parts[1], 10);
        var m = parseInt(parts[2], 10) - 1;
        if (m === 0) {
            y -= 1;
            m = 12;
        }
        return y + '-' + (m < 10 ? '0' + m : String(m));
    }

    function renderCalendar(container, report, state, callbacks) {
        if (!container || !report || !report.calendar) return;
        var t = callbacks.t;
        var fmt = callbacks.format;
        var cal = report.calendar;
        var vehiclesMeta = Array.isArray(report.vehicles) ? report.vehicles : [];
        var calVehicles = Array.isArray(cal.vehicles) ? cal.vehicles : [];

        container.textContent = '';

        // Month toggle (This month / Last month)
        var curMonth = state.currentIstMonth || cal.month;
        var lastMonth = prevMonthStr(curMonth);

        var controls = document.createElement('div');
        controls.className = 'cal-controls';

        var seg = document.createElement('div');
        seg.className = 'seg-group';
        seg.setAttribute('role', 'group');
        seg.setAttribute('aria-label', t('r.calendar_heading'));

        var btnThis = document.createElement('button');
        btnThis.type = 'button';
        btnThis.className = 'seg-btn' + (cal.month === curMonth ? ' is-active' : '');
        btnThis.textContent = t('r.this_month');
        btnThis.addEventListener('click', function () {
            if (cal.month !== curMonth) callbacks.onMonthSelect(curMonth);
        });

        var btnLast = document.createElement('button');
        btnLast.type = 'button';
        btnLast.className = 'seg-btn' + (cal.month === lastMonth ? ' is-active' : '');
        btnLast.textContent = t('r.last_month');
        btnLast.addEventListener('click', function () {
            if (cal.month !== lastMonth) callbacks.onMonthSelect(lastMonth);
        });

        seg.appendChild(btnThis);
        seg.appendChild(btnLast);
        controls.appendChild(seg);

        var monthTitle = document.createElement('div');
        monthTitle.className = 'cal-month-title';
        monthTitle.textContent = fmt.formatMonthYear(cal.month);
        controls.appendChild(monthTitle);
        container.appendChild(controls);

        if (calVehicles.length === 0) {
            var empty = document.createElement('p');
            empty.className = 'muted-line';
            empty.textContent = t('r.no_vehicles');
            container.appendChild(empty);
            return;
        }

        var metaById = {};
        vehiclesMeta.forEach(function (v) {
            metaById[String(v.vehicle_id)] = v;
        });

        var activeVid = state.selectedVehicleId;
        var hasSelected = calVehicles.some(function (cv) { return cv.vehicle_id === activeVid; });
        if (!hasSelected) {
            activeVid = calVehicles[0].vehicle_id;
            state.selectedVehicleId = activeVid;
        }

        if (calVehicles.length > 1) {
            var tabs = document.createElement('div');
            tabs.className = 'veh-tabs';
            tabs.setAttribute('role', 'tablist');
            calVehicles.forEach(function (cv) {
                var meta = metaById[cv.vehicle_id] || {};
                var label = (meta.number_plate || cv.vehicle_id) + (meta.type ? ' · ' + meta.type : '');
                var tab = document.createElement('button');
                tab.type = 'button';
                tab.className = 'veh-tab' + (cv.vehicle_id === activeVid ? ' is-active' : '');
                tab.setAttribute('role', 'tab');
                tab.setAttribute('aria-selected', cv.vehicle_id === activeVid ? 'true' : 'false');
                tab.textContent = label;
                tab.addEventListener('click', function () {
                    state.selectedVehicleId = cv.vehicle_id;
                    renderCalendar(container, report, state, callbacks);
                });
                tabs.appendChild(tab);
            });
            container.appendChild(tabs);
        } else {
            var singleMeta = metaById[activeVid];
            if (singleMeta) {
                var vehLine = document.createElement('p');
                vehLine.className = 'muted-line';
                var desc = singleMeta.number_plate;
                if (singleMeta.model) desc += ' · ' + singleMeta.model;
                if (singleMeta.colour) desc += ' (' + singleMeta.colour + ')';
                vehLine.textContent = desc;
                container.appendChild(vehLine);
            }
        }

        var activeCalVeh = calVehicles.find(function (cv) { return cv.vehicle_id === activeVid; }) || calVehicles[0];
        var activeMeta = metaById[activeCalVeh.vehicle_id] || {};

        var grid = document.createElement('div');
        grid.className = 'cal-grid';

        DOW_LABELS.forEach(function (dow) {
            var hdr = document.createElement('div');
            hdr.className = 'cal-dow';
            hdr.textContent = dow;
            grid.appendChild(hdr);
        });

        var blanks = mondayFirstLeadingBlanks(cal.month);
        for (var b = 0; b < blanks; b++) {
            var sp = document.createElement('div');
            sp.className = 'cal-spacer';
            sp.setAttribute('aria-hidden', 'true');
            grid.appendChild(sp);
        }

        var washedDays = 0;
        var elapsedActiveDays = 0;

        (activeCalVeh.days || []).forEach(function (dayObj) {
            var isToday = cal.today_day !== null && Number(cal.today_day) === Number(dayObj.day);
            var tappable = dayObj.state === 'washed' || dayObj.state === 'not_washed';
            if (dayObj.state === 'washed') {
                washedDays += 1;
                elapsedActiveDays += 1;
            } else if (dayObj.state === 'not_washed') {
                elapsedActiveDays += 1;
            }

            var cell = document.createElement(tappable ? 'button' : 'div');
            if (tappable) cell.type = 'button';

      var stateCls = 'day-inactive';
      var mark = '\u2013';
      var ariaState = t('r.legend_not_active');
      if (dayObj.state === 'washed') {
        stateCls = 'day-washed';
        var count = Array.isArray(dayObj.washes) ? dayObj.washes.length : 1;
        mark = count > 1 ? ('\u2713' + count) : '\u2713';
        ariaState = t('r.legend_washed');
      } else if (dayObj.state === 'not_washed') {
        stateCls = 'day-missed';
        mark = '\u00D7';
        ariaState = t('r.legend_not_washed');
      } else if (dayObj.state === 'not_recorded') {
        stateCls = 'day-not-recorded';
        mark = '\u2022';
        ariaState = t('r.legend_not_recorded');
      } else if (dayObj.state === 'future') {
        stateCls = 'day-future';
        mark = '';
        ariaState = 'Future';
      }

            cell.className = 'cal-cell ' + stateCls + (isToday ? ' is-today' : '');
            var dayNumEl = document.createElement('span');
            dayNumEl.className = 'cal-num';
            dayNumEl.textContent = String(dayObj.day);

            var markEl = document.createElement('span');
            markEl.className = 'cal-mark';
            markEl.textContent = mark;

            cell.appendChild(dayNumEl);
            cell.appendChild(markEl);

            if (tappable) {
                var dd = dayObj.day < 10 ? '0' + dayObj.day : String(dayObj.day);
                var fullDate = cal.month + '-' + dd;
                cell.setAttribute('aria-label', fmt.formatDayMonYear(fullDate) + ': ' + ariaState);
                cell.addEventListener('click', function () {
                    callbacks.onDayTap({
                        dateYmd: fullDate,
                        dayObj: dayObj,
                        vehicle: activeMeta,
                        openerEl: cell
                    });
                });
            }

            grid.appendChild(cell);
        });

        container.appendChild(grid);

        var legend = document.createElement('div');
        legend.className = 'cal-legend';

        [
          { cls: 'day-washed', mark: '\u2713', label: t('r.legend_washed') },
          { cls: 'day-missed', mark: '\u00D7', label: t('r.legend_not_washed') },
          { cls: 'day-inactive', mark: '\u2013', label: t('r.legend_not_active') },
          { cls: 'day-not-recorded', mark: '\u2022', label: t('r.legend_not_recorded') }
        ].forEach(function (item) {
          var li = document.createElement('span');
          li.className = 'legend-item';
          var badge = document.createElement('span');
          badge.className = 'legend-badge ' + item.cls;
          badge.setAttribute('aria-hidden', 'true');
          badge.textContent = item.mark;
          var txt = document.createElement('span');
          txt.textContent = item.label;
          li.appendChild(badge);
          li.appendChild(txt);
          legend.appendChild(li);
        });
        container.appendChild(legend);

    var summary = document.createElement('p');
    summary.className = 'cal-summary';
    var summaryKey = cal.month === curMonth ? 'r.calendar_summary' : 'r.calendar_summary_past';
    summary.textContent = t(summaryKey, { washed: washedDays, total: elapsedActiveDays });
    container.appendChild(summary);

    var logStart = String(report.logging_started_on || '').trim();
    var hasNotRecorded = (activeCalVeh.days || []).some(function (d) { return d.state === 'not_recorded'; });
    if (logStart && (logStart.slice(0, 7) <= cal.month || hasNotRecorded)) {
      var noteEl = document.createElement('p');
      noteEl.className = 'cal-logging-note';
      noteEl.textContent = t('r.logging_started_note', { date: logStart });
      container.appendChild(noteEl);
    }
  }

  global.ReportCalendar = {
    renderCalendar: renderCalendar
  };
})(typeof window !== 'undefined' ? window : globalThis);


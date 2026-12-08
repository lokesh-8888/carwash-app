/**
 * File: apps-script/Followups.gs
 * Purpose: Append-only Followups and WhatsApp click-to-chat reminder endpoints (O-10, O-11, D-4, D-27, D-28)
 * Owning phase: Phase 4b (v0.0.5)
 * Rule: Followups tab is append-only; never edit or delete rows; server always appends S-2 line to reminders.
 */

function ownerAddFollowup(actor, payload) {
  var customerId = String(payload.customerId || '').trim();
  var note = String(payload.note || '').trim();
  var nextDate = String(payload.nextDate || '').trim();
  if (!customerId) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);
  if (note.length < 1 || note.length > 500) {
    throw new AppError_('BAD_REQUEST', 'Note must be 1-500 characters.', false);
  }
  var today = todayIstYmd_();
  if (nextDate && (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate) || nextDate < today)) {
    throw new AppError_('BAD_REQUEST', 'nextDate must be YYYY-MM-DD and >= today.', false);
  }

  var customers = readTable('Customers', { useCache: false });
  if (!customers.some(function (c) { return String(c.customer_id) === customerId; })) {
    throw new AppError_('NOT_FOUND', 'Customer not found.', false);
  }

  var row = {
    followup_id: generateId('FOL'),
    customer_id: customerId,
    kind: 'note',
    note: note,
    invoice_ref: String(payload.invoiceRef || '').trim(),
    next_followup_date: nextDate,
    created_at: nowIsoString(),
    created_by: actor.id
  };
  appendRows('Followups', [row]);
  logAudit(actor.role, actor.id, 'owner.addFollowup', customerId, row.followup_id, actor.deviceId);
  return { followup: row };
}

function ownerCompleteFollowup(actor, payload) {
  var customerId = String(payload.customerId || '').trim();
  if (!customerId) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);
  var row = {
    followup_id: generateId('FOL'),
    customer_id: customerId,
    kind: 'followup_done',
    note: String(payload.note || 'Done').trim().slice(0, 500),
    invoice_ref: '',
    next_followup_date: '',
    created_at: nowIsoString(),
    created_by: actor.id
  };
  appendRows('Followups', [row]);
  logAudit(actor.role, actor.id, 'owner.completeFollowup', customerId, row.followup_id, actor.deviceId);
  return { followup: row };
}

function readFollowupsNormalized_() {
  return readTable('Followups', { useCache: false }).map(function (r) {
    return Object.assign({}, r, {
      next_followup_date: normalizeYmd_(r.next_followup_date),
      created_at: normalizeIso_(r.created_at)
    });
  });
}

function ownerListFollowups() {
  var today = todayIstYmd_();
  var rows = readFollowupsNormalized_();
  var customers = readTable('Customers', { useCache: false });
  var custNames = {};
  for (var i = 0; i < customers.length; i++) {
    custNames[String(customers[i].customer_id)] = String(customers[i].name || '');
  }
  var active = deriveFollowups(rows, today).map(function (f) {
    return Object.assign({}, f, { customer_name: custNames[String(f.customer_id)] || '' });
  });
  return { followups: active, today: today };
}

function ownerCustomerNotes(payload) {
  var customerId = String(payload.customerId || '').trim();
  if (!customerId) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);
  var rows = readFollowupsNormalized_()
    .filter(function (r) { return String(r.customer_id) === customerId; })
    .sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
  return { notes: rows };
}

function ownerGetReminderQueue() {
  var today = todayIstYmd_();
  var customers = readTable('Customers', { useCache: false });
  var invoices = readTable('Invoices', { useCache: false }).map(function (inv) {
    return Object.assign({}, inv, {
      month: normalizeMonth_(inv.month),
      created_at: normalizeIso_(inv.created_at)
    });
  });
  var followups = readFollowupsNormalized_();
  var settings = readTable('Settings', { useCache: false })[0] || {};
  var thresholds = String(settings.reminder_days || '5,10,20').split(',').map(Number);

  var activeFollowupByCust = {};
  deriveFollowups(followups, today).forEach(function (f) {
    activeFollowupByCust[String(f.customer_id)] = f;
  });

  var openByCust = {};
  for (var i = 0; i < invoices.length; i++) {
    var inv = invoices[i];
    if (dashToPaise_(inv.balance) > 0) {
      var cid = String(inv.customer_id);
      if (!openByCust[cid]) openByCust[cid] = [];
      openByCust[cid].push(inv);
    }
  }

  var queue = [];
  for (var c = 0; c < customers.length; c++) {
    var cust = customers[c];
    var custId = String(cust.customer_id);
    var openInvs = openByCust[custId] || [];
    if (openInvs.length === 0) continue;

    openInvs.sort(function (a, b) { return String(a.month).localeCompare(String(b.month)); });
    var totalDuePaise = 0;
    var maxOverdue = 0;
    for (var k = 0; k < openInvs.length; k++) {
      totalDuePaise += dashToPaise_(openInvs[k].balance);
      var ov = Number(openInvs[k].days_overdue || 0);
      if (ov > maxOverdue) maxOverdue = ov;
    }

    var hasPhone = Boolean(String(cust.phone || '').trim());
    var custReminders = followups.filter(function (f) {
      return String(f.customer_id) === custId && f.kind === 'reminder';
    });
    var lastRem = latestReminder(followups, custId);
    var isDue = reminderDue({
      openInvoices: openInvs,
      reminders: custReminders,
      thresholds: thresholds,
      today: today,
      hasPhone: hasPhone
    });

    queue.push({
      customer_id: custId,
      name: String(cust.name || ''),
      has_phone: hasPhone,
      phone: String(cust.phone || ''),
      total_due_paise: totalDuePaise,
      total_due: dashFromPaise_(totalDuePaise),
      oldest_invoice_ref: String(openInvs[0].invoice_ref),
      days_overdue: maxOverdue,
      due: isDue,
      last_reminded_at: lastRem ? lastRem.created_at : '',
      active_followup: activeFollowupByCust[custId] || null
    });
  }

  queue.sort(function (a, b) {
    if (b.days_overdue !== a.days_overdue) return b.days_overdue - a.days_overdue;
    return b.total_due_paise - a.total_due_paise;
  });

  return {
    queue: queue,
    default_country_code: String(settings.default_country_code || '91'),
    as_of: nowIstString()
  };
}

function ownerBuildReminder(actor, payload) {
  var customerId = String(payload.customerId || '').trim();
  if (!customerId) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);

  var customers = readTable('Customers', { useCache: false });
  var cust = customers.find(function (c) { return String(c.customer_id) === customerId; });
  if (!cust) throw new AppError_('NOT_FOUND', 'Customer not found.', false);

  var settings = readTable('Settings', { useCache: false })[0] || {};
  var openInvs = readTable('Invoices', { useCache: false })
    .filter(function (inv) { return String(inv.customer_id) === customerId && dashToPaise_(inv.balance) > 0; })
    .map(function (inv) { return Object.assign({}, inv, { month: normalizeMonth_(inv.month) }); })
    .sort(function (a, b) { return String(a.month).localeCompare(String(b.month)); });

  var totalDuePaise = 0;
  for (var i = 0; i < openInvs.length; i++) {
    totalDuePaise += dashToPaise_(openInvs[i].balance);
  }
  var oldest = openInvs[0] || { invoice_ref: '', month: '' };
  var linkInfo = ownerGetReportLink(actor, { customerId: customerId });
  var token = linkInfo.matches ? linkInfo.token : '';
  var slug = String(payload.slug || settings.owner_slug || '').trim();
  var origin = String(payload.origin || '').replace(/\/+$/, '');
  var clientLink = '';
  if (token) {
    if (payload.reportUrlBase) {
      clientLink = String(payload.reportUrlBase).replace('{token}', token);
    } else {
      var qs = 't=' + encodeURIComponent(token) + (slug ? '&o=' + encodeURIComponent(slug) : '');
      clientLink = (origin || '') + '/r/?' + qs;
    }
  }

  var amountFormatted = '\u20B9' + dashFromPaise_(totalDuePaise).toFixed(2);
  var message;
  try {
    message = buildReminderMessage({
      template: settings.reminder_template || DEFAULT_REMINDER_TEMPLATE,
      fields: {
        name: cust.name || '',
        amount: amountFormatted,
        ref: oldest.invoice_ref || '',
        link: clientLink,
        business: settings.business_name || '',
        month: oldest.month || ''
      },
      ownerName: settings.owner_name || settings.business_name || 'the owner'
    });
  } catch (err) {
    rethrowCoreError_(err);
  }

  return {
    customerId: customerId,
    phone: String(cust.phone || ''),
    default_country_code: String(settings.default_country_code || '91'),
    hasReportLink: Boolean(token),
    token: token,
    needs_regenerate: Boolean(linkInfo.needs_regenerate),
    message: message
  };
}

function ownerLogReminder(actor, payload) {
  var customerId = String(payload.customerId || '').trim();
  if (!customerId) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);

  return withScriptLock_(function () {
    var existing = readFollowupsNormalized_();
    var nowStr = nowIsoString();
    var nowMin = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm');
    for (var i = 0; i < existing.length; i++) {
      var r = existing[i];
      if (String(r.customer_id) === customerId && r.kind === 'reminder') {
        var rMin = Utilities.formatDate(new Date(Date.parse(r.created_at)), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm');
        if (rMin === nowMin) {
          return { duplicate: true, followup: r };
        }
      }
    }

    var row = {
      followup_id: generateId('REM'),
      customer_id: customerId,
      kind: 'reminder',
      note: 'WhatsApp reminder tapped',
      invoice_ref: String(payload.invoiceRef || '').trim(),
      next_followup_date: '',
      created_at: nowStr,
      created_by: actor.id
    };
    appendRowsUnlocked_('Followups', [row]);
    return { duplicate: false, followup: row };
  });
}

function ownerGetWelcomeQueue() {
  var customers = readTable('Customers', { useCache: false });
  var settings = readTable('Settings', { useCache: false })[0] || {};
  var cc = String(settings.default_country_code || '91');
  var followups = readFollowupsNormalized_();

  var welcomeByCust = {};
  for (var i = 0; i < followups.length; i++) {
    if (followups[i].kind === 'welcome') {
      welcomeByCust[String(followups[i].customer_id)] = followups[i];
    }
  }

  var toSend = [];
  var sent = [];
  var noPhone = [];
  for (var c = 0; c < customers.length; c++) {
    var cust = customers[c];
    if (String(cust.active) !== 'Y') continue;
    var cid = String(cust.customer_id);
    var phone = String(cust.phone || '').trim();
    var hasPhone = Boolean(phone);
    var wel = welcomeByCust[cid] || null;
    var item = {
      customer_id: cid,
      name: String(cust.name || ''),
      flat_or_address: String(cust.flat_or_address || ''),
      phone: phone,
      has_phone: hasPhone,
      welcomed_at: wel ? wel.created_at : ''
    };
    if (wel) {
      sent.push(item);
    } else if (hasPhone) {
      toSend.push(item);
    } else {
      noPhone.push(item);
    }
  }

  return {
    to_send: toSend,
    sent: sent,
    no_phone: noPhone,
    default_country_code: cc,
    as_of: nowIstString()
  };
}

function ownerBuildWelcome(actor, payload) {
  var customerId = String((payload && payload.customerId) || '').trim();
  if (!customerId) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);

  var customers = readTable('Customers', { useCache: false });
  var cust = customers.find(function (c) { return String(c.customer_id) === customerId; });
  if (!cust) throw new AppError_('NOT_FOUND', 'Customer not found.', false);

  var settings = readTable('Settings', { useCache: false })[0] || {};
  var linkInfo = ownerGetReportLink(actor, { customerId: customerId });
  var token = linkInfo.matches ? linkInfo.token : '';
  var slug = String((payload && payload.slug) || settings.owner_slug || '').trim();
  var origin = String((payload && payload.origin) || '').replace(/\/+$/, '');
  var clientLink = '';
  if (token) {
    if (payload && payload.reportUrlBase) {
      clientLink = String(payload.reportUrlBase).replace('{token}', token);
    } else {
      var qs = 't=' + encodeURIComponent(token) + (slug ? '&o=' + encodeURIComponent(slug) : '');
      clientLink = (origin || '') + '/r/?' + qs;
    }
  }

  var message;
  try {
    message = buildWelcomeMessage({
      template: settings.welcome_template || DEFAULT_WELCOME_TEMPLATE,
      fields: {
        name: cust.name || '',
        business: settings.business_name || '',
        owner_name: settings.owner_name || settings.business_name || 'the owner',
        link: clientLink
      }
    });
  } catch (err) {
    rethrowCoreError_(err);
  }

  return {
    customerId: customerId,
    name: String(cust.name || ''),
    phone: String(cust.phone || ''),
    default_country_code: String(settings.default_country_code || '91'),
    hasReportLink: Boolean(token),
    token: token,
    needs_regenerate: Boolean(linkInfo.needs_regenerate),
    message: message
  };
}

function ownerLogWelcome(actor, payload) {
  var customerId = String((payload && payload.customerId) || '').trim();
  if (!customerId) throw new AppError_('BAD_REQUEST', 'customerId is required.', false);

  return withScriptLock_(function () {
    var existing = readFollowupsNormalized_();
    for (var i = 0; i < existing.length; i++) {
      if (String(existing[i].customer_id) === customerId && existing[i].kind === 'welcome') {
        return { duplicate: true, followup: existing[i] };
      }
    }

    var row = {
      followup_id: generateId('WEL'),
      customer_id: customerId,
      kind: 'welcome',
      note: 'Welcome link tapped',
      invoice_ref: '',
      next_followup_date: '',
      created_at: nowIsoString(),
      created_by: actor.id
    };
    appendRowsUnlocked_('Followups', [row]);
    return { duplicate: false, followup: row };
  });
}

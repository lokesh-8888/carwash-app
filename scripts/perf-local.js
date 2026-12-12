#!/usr/bin/env node
'use strict';

/**
 * File: scripts/perf-local.js
 * Purpose: Local CPU benchmark for pure Core modules with synthetic 300-customer / 150k-wash datasets
 * Owning phase: Performance engineering (Stage 1)
 * Rule: Zero dependencies; fake data only; reports median and p95 over 20 runs per case.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadCore(files) {
  const sandbox = { console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map };
  vm.createContext(sandbox);
  for (const f of files) {
    const code = fs.readFileSync(path.resolve(__dirname, '../worker-api/core', f), 'utf8');
    vm.runInContext(code, sandbox, { filename: f });
  }
  return sandbox;
}

const core = loadCore([
  'AuthCore.js',
  'BillingCore.js',
  'DashboardCore.js',
  'ReportCore.js',
  'WashCore.js',
  'ManageCore.js',
  'ImportCore.js'
]);

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function bench(name, runs, fn) {
  // Warmup
  fn();
  const times = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return {
    case: name,
    runs,
    median_ms: percentile(times, 50),
    p95_ms: percentile(times, 95)
  };
}

// Build synthetic 300-customer / 400-vehicle dataset
const plans = [
  { plan_code: 'CAR', label: '1 Car', price: 400, active: 'Y' },
  { plan_code: 'CAR_BIKE', label: '1 Car + 1 Bike', price: 500, active: 'Y' },
  { plan_code: 'BIKE', label: '1 Bike', price: 150, active: 'Y' }
];

const customers = [];
const vehicles = [];
const invoices = [];
const payments = [];
const importRows = [];

for (let i = 1; i <= 300; i++) {
  const cid = 'CW' + String(i).padStart(3, '0');
  const plan = i % 5 === 0 ? 'CAR_BIKE' : 'CAR';
  customers.push({
    customer_id: cid,
    name: 'ZZPERF-Cust-' + i,
    phone: '90000' + String(i).padStart(5, '0'),
    flat_or_address: 'Flat ' + i + ' Test Apts',
    plan_code: plan,
    custom_price: i % 10 === 0 ? 350 : '',
    start_date: '2026-10-01',
    end_date: '',
    active: 'Y',
    notes: ''
  });

  const vid1 = 'V' + String(vehicles.length + 1).padStart(3, '0');
  vehicles.push({
    vehicle_id: vid1,
    customer_id: cid,
    type: 'car',
    number_plate: 'TS09ZZ' + String(1000 + i),
    model: 'Swift',
    colour: 'White',
    active: 'Y'
  });

  if (i <= 100) {
    const vid2 = 'V' + String(vehicles.length + 1).padStart(3, '0');
    vehicles.push({
      vehicle_id: vid2,
      customer_id: cid,
      type: i % 5 === 0 ? 'bike' : 'car',
      number_plate: 'TS10YY' + String(1000 + i),
      model: 'Activa',
      colour: 'Black',
      active: 'Y'
    });
  }

  const ref = cid + '-1126';
  const due = 400 + ((i % 99) + 1) / 100;
  const paid = i % 3 === 0 ? due : (i % 3 === 1 ? 200 : 0);
  const status = paid === 0 ? 'Unpaid' : (paid < due ? 'Partial' : 'Paid');
  invoices.push({
    invoice_ref: ref,
    customer_id: cid,
    month: '2026-11',
    line_items_json: JSON.stringify({ version: 1, lines: [{ label: '1 Car', amount: 400 }], flags: [] }),
    amount_due: due,
    created_at: '2026-12-01T05:15:00+05:30',
    sent_at: '2026-12-01T08:00:00+05:30',
    status,
    amount_received: paid,
    balance: Number((due - paid).toFixed(2)),
    days_overdue: status === 'Paid' ? 0 : 10
  });

  if (paid > 0) {
    payments.push({
      payment_id: 'PAY' + String(i).padStart(4, '0'),
      customer_id: cid,
      invoice_ref: ref,
      amount: paid,
      paid_on: '2026-12-05',
      mode: 'UPI',
      utr: 'UTRPERF' + i,
      marked_at: '2026-12-05T10:00:00+05:30',
      reverses_payment_id: ''
    });
  }
}

for (let r = 1; r <= 700; r++) {
  importRows.push({
    customer_ref: 'IMP' + r,
    name: 'ZZPERF-Imp-' + r,
    phone: '98000' + String(r).padStart(5, '0'),
    flat_or_address: 'Block ' + r,
    plan_code: 'CAR',
    custom_price: '',
    start_date: '2026-12-01',
    vehicle_type: 'car',
    number_plate: 'AP39XX' + String(1000 + r),
    model: 'i20',
    colour: 'Grey',
    notes: ''
  });
}

// 150,000 wash timestamps spanning ~375 days
const washes150k = [];
const washedAtCol150k = [];
const baseMs = Date.parse('2025-12-01T06:00:00+05:30');
for (let w = 0; w < 150000; w++) {
  const dayOffset = Math.floor(w / 400);
  const tsMs = baseMs + dayOffset * 86400000 + (w % 400) * 30000;
  const iso = new Date(tsMs + 330 * 60 * 1000).toISOString().slice(0, 19) + '+05:30';
  washedAtCol150k.push(iso);
  const cIdx = (w % 300) + 1;
  washes150k.push({
    wash_id: 'W' + w,
    vehicle_id: 'V' + String(cIdx).padStart(3, '0'),
    customer_id: 'CW' + String(cIdx).padStart(3, '0'),
    worker_id: 'W' + ((w % 3) + 1),
    washed_at: iso,
    photo_file_id: 'FID' + w,
    photo_deleted: 'N',
    source: 'app'
  });
}

const washesToday = washes150k.slice(-400).slice(0, 250).map((w) => Object.assign({}, w, {
  washed_at: '2026-12-11T07:00:00+05:30'
}));

const csvHeaders = ['customer_id', 'name', 'phone', 'flat_or_address', 'plan_code', 'custom_price', 'start_date', 'active'];
const csvRows = customers.map((c) => [c.customer_id, c.name, c.phone, c.flat_or_address, c.plan_code, c.custom_price, c.start_date, c.active]);

const RUNS = 20;
const results = [
  bench('BillingCore.generateInvoices (300 cust)', RUNS, () => {
    core.generateInvoices({
      customers,
      vehicles,
      plans,
      existingInvoices: [],
      settings: { invoice_prefix: 'CW' },
      month: '2026-11',
      now: '2026-12-01T05:15:00+05:30'
    });
  }),
  bench('BillingCore.recomputeCustomer (300 cust)', RUNS, () => {
    for (let i = 0; i < customers.length; i++) {
      const cid = customers[i].customer_id;
      core.recomputeCustomer([invoices[i]], payments[i] ? [payments[i]] : [], '2026-12-11');
    }
  }),
  bench('DashboardCore.computeHome (300 cust)', RUNS, () => {
    core.computeHome({
      customers,
      invoices,
      payments,
      washesTodayCount: 250,
      now: Date.parse('2026-12-11T10:00:00+05:30')
    });
  }),
  bench('DashboardCore.buildDuesRows+filterAndSort (300 cust)', RUNS, () => {
    const rows = core.buildDuesRows({ customers, invoices, plans });
    core.filterAndSortDues(rows, 'all');
  }),
  bench('ReportCore.findWindowStartRow (150k rows)', RUNS, () => {
    core.findWindowStartRow(washedAtCol150k, '2026-11-01T00:00:00+05:30', 48 * 3600 * 1000);
  }),
  bench('ReportCore.buildCalendar (windowed 12k rows)', RUNS, () => {
    core.buildCalendar({
      customer: customers[0],
      vehicles: [vehicles[0]],
      washes: washes150k.slice(-12000),
      month: '2026-12',
      today: '2026-12-11',
      retentionDays: 90
    });
  }),
  bench('WashCore.buildTodayList (400 veh)', RUNS, () => {
    core.buildTodayList({
      vehicles,
      customers,
      washesToday,
      workerId: 'W1',
      dayIst: '2026-12-11'
    });
  }),
  bench('ImportCore.validateImportBatch (700 rows)', RUNS, () => {
    core.validateImportBatch({
      rows: importRows,
      plans,
      existingCustomers: [],
      existingVehicles: [],
      settings: { default_country_code: '91' },
      today: '2026-12-11',
      defaultStartDate: '2026-12-01'
    });
  }),
  bench('ManageCore.buildCsv (300 cust)', RUNS, () => {
    core.buildCsv(csvHeaders, csvRows, { custom_price: true });
  })
];

console.table(results);
console.log('JSON_LOCAL_BENCH=' + JSON.stringify(results));

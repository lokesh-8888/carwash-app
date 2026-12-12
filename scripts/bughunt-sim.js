/**
 * File: scripts/bughunt-sim.js
 * Purpose: Seeded 14-month multi-customer ledger invariant simulation (Section 2)
 * Rule: Read-only QA harness; loads real worker-api/core/*Core.js files via node:vm.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function loadCoreStack() {
  const sandbox = {
    console, Math, JSON, Date, RegExp, Error, String, Number, Array, Object, Set, Map,
    parseInt, parseFloat, isNaN, isFinite
  };
  vm.createContext(sandbox);
  const files = [
    'BillingCore.js',
    'ManageCore.js',
    'DashboardCore.js',
    'ReportCore.js',
    'WashCore.js',
    'RetentionCore.js'
  ];
  for (const f of files) {
    const code = fs.readFileSync(path.resolve(__dirname, '../worker-api/core', f), 'utf8');
    vm.runInContext(code, sandbox, { filename: f });
  }
  return sandbox;
}

const S = loadCoreStack();

function pad2(n) { return n < 10 ? '0' + n : String(n); }
function daysInMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
function addMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1);
}

function runOneSeed(seed) {
  const rng = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const randInt = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

  // 14 months: 2027-03 .. 2028-04 (includes 2027-12 -> 2028-01 rollover & 2028-02 leap month)
  const months = [];
  for (let i = 0; i < 14; i++) months.push(addMonth('2027-03', i));

  let plans = [
    { plan_code: 'CAR', label: 'Car Only', price: 400, active: 'Y' },
    { plan_code: 'BIKE', label: 'Bike Only', price: 150, active: 'N' },
    { plan_code: 'CAR_BIKE', label: 'Car + Bike', price: 500, active: 'Y' },
    { plan_code: 'SUV_PRO', label: 'SUV Pro', price: 650, active: 'Y' }
  ];

  const customers = [];
  const vehicles = [];
  let vehSeq = 1;
  const numCustomers = 300;

  for (let i = 1; i <= numCustomers; i++) {
    const cid = 'CW' + String(i).padStart(3, '0');
    const joinMonthIdx = randInt(0, 12);
    const joinYm = months[joinMonthIdx];
    const joinDay = ((i - 1) % daysInMonth(joinYm)) + 1;
    const startDate = joinYm + '-' + pad2(joinDay);

    const planCode = i % 10 === 0 ? 'SUV_PRO' : (i % 3 === 0 ? 'CAR_BIKE' : 'CAR');
    const customPrice = i % 7 === 0 ? String(300 + randInt(1, 50) * 10) : '';

    customers.push({
      customer_id: cid,
      name: 'ZZBUG-' + cid,
      phone: '98' + String(10000000 + i),
      flat_or_address: 'Flat ' + i,
      plan_code: planCode,
      custom_price: customPrice,
      active: 'Y',
      start_date: startDate,
      end_date: ''
    });

    const vCount = randInt(1, 3);
    for (let v = 0; v < vCount; v++) {
      const type = planCode === 'CAR_BIKE' && v === 1 ? 'bike' : 'car';
      vehicles.push({
        vehicle_id: 'V' + String(vehSeq).padStart(4, '0'),
        customer_id: cid,
        number_plate: 'TS09ZZ' + String(1000 + vehSeq).slice(-4),
        type,
        active: 'Y'
      });
      vehSeq++;
    }
  }

  let invoices = [];
  let payments = [];
  const invByCust = new Map();
  const payByCust = new Map();
  for (const c of customers) { invByCust.set(c.customer_id, []); payByCust.set(c.customer_id, []); }
  const washes = [];
  let paySeq = 1;
  let utrSeq = 1;
  const violations = [];

  function fail(invariant, month, cid, detail) {
    violations.push({ seed, invariant, month, customer_id: cid, detail });
    return false;
  }

  const settings = {
    invoice_prefix: 'CW',
    first_billing_month: '2027-03',
    logging_started_on: '2027-03-01',
    photo_retention_days: 90
  };

  for (let mIdx = 0; mIdx < months.length; mIdx++) {
    const ym = months[mIdx];
    const dim = daysInMonth(ym);
    const runIso = addMonth(ym, 1) + '-01T05:35:00+05:30';
    const asOfYmd = addMonth(ym, 1) + '-15';

    // Activate BIKE in month 3; change CAR price in month 6
    if (mIdx === 3) plans[1].active = 'Y';
    if (mIdx === 6) plans[0].price = 450;

    // Random stops & reactivations
    for (let cIdx = 0; cIdx < customers.length; cIdx++) {
      const c = customers[cIdx];
      if (c.active === 'Y' && rng() < 0.03) {
        const stopDay = randInt(1, dim);
        const stopYmd = ym + '-' + pad2(stopDay);
        if (stopYmd >= c.start_date) {
          c.active = 'N';
          c.end_date = stopYmd;
        }
      } else if (c.active === 'N' && rng() < 0.15) {
        c.active = 'Y';
        c.end_date = '';
      }
    }

    // Generate invoices for ym
    const snapshotBefore = JSON.stringify(invoices.map((x) => ({ ref: x.invoice_ref, due: x.amount_due, json: x.line_items_json })));
    const gen = S.generateInvoices({
      customers,
      vehicles,
      plans,
      existingInvoices: invoices,
      settings,
      month: ym,
      now: runIso
    });
    invoices = invoices.concat(gen.newInvoices);
    for (const ni of gen.newInvoices) invByCust.get(ni.customer_id).push(ni);

    // INV-4 & INV-5: re-run idempotence & price-change snapshot immutability
    const genAgain = S.generateInvoices({
      customers, vehicles, plans, existingInvoices: invoices, settings, month: ym, now: runIso
    });
    if (genAgain.newInvoices.length !== 0) {
      fail('INV-4', ym, '*', 'Re-running generateInvoices created ' + genAgain.newInvoices.length + ' duplicate invoices');
      break;
    }
    const snapshotAfter = JSON.stringify(invoices.slice(0, JSON.parse(snapshotBefore).length).map((x) => ({ ref: x.invoice_ref, due: x.amount_due, json: x.line_items_json })));
    if (snapshotBefore !== snapshotAfter) {
      fail('INV-5', ym, '*', 'Existing invoice mutated across generateInvoices');
      break;
    }

    // INV-8: unique paise check on newly generated invoices
    const seenWhole = new Map();
    for (const ni of gen.newInvoices) {
      const p = S.toPaise(ni.amount_due);
      if (!Number.isInteger(p) || p < 0 || !Number.isFinite(ni.amount_due)) {
        fail('INV-1', ym, ni.customer_id, 'Bad amount_due ' + ni.amount_due);
      }
      const mod = p % 100;
      if (mod < 1 || mod > 99) {
        fail('INV-8', ym, ni.customer_id, 'Unique paise out of 1..99: ' + mod);
      }
    }

    // Record random payments (exact, partial, over, cash, UPI, same-second, IST midnight, reversals, duplicate requestId)
    for (let cIdx = 0; cIdx < customers.length; cIdx++) {
      const c = customers[cIdx];
      const custInvs = invByCust.get(c.customer_id);
      if (custInvs.length === 0) continue;
      const custPays = payByCust.get(c.customer_id);
      const rec = S.recomputeCustomer(custInvs, custPays, asOfYmd);
      const openTotal = rec.reduce((s, r) => s + S.toPaise(r.balance), 0);
      if (openTotal <= 0 || rng() > 0.65) continue;

      const kind = rng();
      let amtPaise = openTotal;
      if (kind < 0.25) amtPaise = Math.max(100, Math.floor(openTotal / 2));
      else if (kind < 0.35) amtPaise = openTotal + 10000;

      const mode = rng() < 0.7 ? 'UPI' : 'cash';
      const utr = mode === 'UPI' ? ('UTR' + String(utrSeq++).padStart(8, '0')) : '';
      const invRef = rng() < 0.4 ? custInvs[custInvs.length - 1].invoice_ref : '';
      const paidOn = rng() < 0.15 ? (ym + '-' + pad2(dim)) : asOfYmd;
      const markedAt = rng() < 0.15 ? (ym + '-' + pad2(dim) + 'T23:59:59+05:30') : (asOfYmd + 'T10:00:00+05:30');
      const reqId = 'req_' + seed + '_' + paySeq;

      const v1 = S.validatePayment(
        { customerId: c.customer_id, invoiceRef: invRef, amount: S.fromPaise(amtPaise), mode, utr, paidOn, requestId: reqId },
        payments, custInvs, asOfYmd
      );
      if (v1.duplicate) {
        fail('INV-2', ym, c.customer_id, 'Fresh requestId marked duplicate');
        break;
      }
      const pRow = Object.assign({}, v1.payment, { payment_id: reqId, marked_at: markedAt, reverses_payment_id: '' });
      payments.push(pRow);
      custPays.push(pRow);
      paySeq++;

      // Duplicate tap check
      const vDup = S.validatePayment(
        { customerId: c.customer_id, invoiceRef: invRef, amount: S.fromPaise(amtPaise), mode, utr, paidOn, requestId: reqId },
        custPays, custInvs, asOfYmd
      );
      if (!vDup.duplicate) {
        fail('INV-6', ym, c.customer_id, 'Duplicate requestId not detected');
        break;
      }

      // Occasional reversal + re-record
      if (rng() < 0.08) {
        const builtRev = S.buildReversal(pRow, custPays, 'ZZBUG reversal', paidOn);
        const rev = Object.assign({}, builtRev, { payment_id: 'REV' + paySeq, marked_at: markedAt });
        payments.push(rev);
        custPays.push(rev);
        paySeq++;
        // Double reversal must throw
        let threw = false;
        try {
          S.buildReversal(pRow, payments, 'dup rev', paidOn);
        } catch (e) { threw = true; }
        if (!threw) {
          fail('INV-6', ym, c.customer_id, 'Allowed reversing the same payment twice');
          break;
        }
        // Reversing a reversal must throw
        let threwRev = false;
        try {
          S.buildReversal(rev, payments, 'rev rev', paidOn);
        } catch (e) { threwRev = true; }
        if (!threwRev) {
          fail('INV-6', ym, c.customer_id, 'Allowed reversing a reversal row');
          break;
        }
      }
    }
    if (violations.length > 0) break;

    // Persist recomputed statuses for DashboardCore checks
    for (const c of customers) {
      const custInvs = invByCust.get(c.customer_id);
      if (custInvs.length === 0) continue;
      const custPays = payByCust.get(c.customer_id);
      const rec = S.recomputeCustomerWithTrace(custInvs, custPays, asOfYmd);
      let allocSum = 0;
      for (const r of rec.invoices) {
        const orig = invoices.find((x) => x.invoice_ref === r.invoice_ref);
        if (!orig || orig.amount_due === '' || orig.amount_due === null || orig.amount_due === undefined) {
          fail('INV-1', ym, c.customer_id, 'Missing orig/amount_due on invoice ' + JSON.stringify(r));
          break;
        }
        const dueP = S.toPaise(orig.amount_due);
        const recP = S.toPaise(r.amount_received);
        const balP = S.toPaise(r.balance);
        if (dueP - recP !== balP) {
          fail('INV-3', ym, c.customer_id, 'balance != amount_due - amount_received');
          break;
        }
        allocSum += recP;
        orig.status = r.status;
        orig.amount_received = r.amount_received;
        orig.balance = r.balance;
        orig.days_overdue = r.days_overdue;
      }
      const payNet = custPays.reduce((s, p) => s + S.toPaise(p.amount), 0);
      const creditVal = rec.unabsorbed_credit !== undefined ? rec.unabsorbed_credit : (rec.unabsorbedCredit || 0);
      const creditP = S.toPaise(creditVal);
      if (allocSum + creditP !== payNet) {
        fail('INV-2', ym, c.customer_id, 'allocSum(' + allocSum + ') + credit(' + creditP + ') != payNet(' + payNet + ')');
        break;
      }
    }
    if (violations.length > 0) break;

    // INV-10: Home dues total == sum of per-customer dues
    const home = S.computeHome({ customers, vehicles, invoices, payments, washes, today: asOfYmd, nowIso: asOfYmd + 'T12:00:00+05:30' });
    const duesRows = S.buildDuesRows({ customers, vehicles, invoices, payments });
    const duesSumP = duesRows.reduce((s, r) => s + S.toPaise(r.total_due), 0);
    const homeDuesP = S.toPaise(home.total_due);
    if (duesSumP !== homeDuesP) {
      fail('INV-10', ym, '*', 'Home total_due (' + homeDuesP + ') != sum(duesRows) (' + duesSumP + ')');
      break;
    }

    // INV-11: Calendar days sum == month length for sample customers
    for (let k = 0; k < 5; k++) {
      const c = customers[randInt(0, customers.length - 1)];
      const cal = S.buildCalendar({
        customer: c,
        vehicles: vehicles.filter((v) => v.customer_id === c.customer_id),
        washes: [],
        month: ym,
        today: asOfYmd,
        retentionDays: 90,
        loggingStartedOn: settings.logging_started_on
      });
      const calDays = (cal.vehicles && cal.vehicles[0] && cal.vehicles[0].days) ? cal.vehicles[0].days : [];
      if (cal.days_in_month !== dim || calDays.length !== dim) {
        fail('INV-11', ym, c.customer_id, 'Calendar days ' + calDays.length + ' != dim ' + dim);
        break;
      }
    }
    if (violations.length > 0) break;
  }

  return violations;
}

const args = process.argv.slice(2);
const seedArg = args.find((a) => a.startsWith('--seed='));
const runsArg = args.find((a) => a.startsWith('--runs='));
const baseSeed = seedArg ? parseInt(seedArg.split('=')[1], 10) : 20261212;
const runs = runsArg ? parseInt(runsArg.split('=')[1], 10) : 200;

const t0 = Date.now();
const allViolations = [];
for (let r = 0; r < runs; r++) {
  const s = baseSeed + r;
  const v = runOneSeed(s);
  if (v.length > 0) {
    allViolations.push(v[0]);
    break;
  }
}

console.log(JSON.stringify({
  baseSeed,
  runsAttempted: allViolations.length ? (allViolations[0].seed - baseSeed + 1) : runs,
  runsConfigured: runs,
  elapsedMs: Date.now() - t0,
  violations: allViolations
}, null, 2));

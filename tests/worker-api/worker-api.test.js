/**
 * Regression tests for the Cloudflare Worker backend (worker-api/), run against node:sqlite through the
 * D1 adapter in worker-api/scripts/local-server.mjs. The full Apps Script contract suites
 * (scripts/api-tests-*.js) can also be run against `node worker-api/scripts/local-server.mjs`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../worker-api/src/index.js';
import { hashSecret } from '../../worker-api/src/crypto.js';
import { createLocalEnv } from '../../worker-api/scripts/local-server.mjs';

const TINY_JPEG = 'data:image/jpeg;base64,' + Buffer.from('fake-jpeg-bytes-for-test').toString('base64');

async function setup() {
  const local = await createLocalEnv();
  // Second owner in the same database, to prove tenant isolation.
  local.sqlite.prepare(`INSERT INTO settings (owner_slug, business_name, owner_name, owner_pin_hash, invoice_prefix, billing_day, env)
    VALUES ('test2', 'Second Wash', 'Second Owner', ?, 'SW', 1, 'test')`).run(await hashSecret(local.env.SALT, 'owner', '777777'));
  const call = async (action, payload = {}, slug = 'test1') => {
    const res = await worker.fetch(new Request('https://api.test/', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, slug, ...payload })
    }), local.env);
    return res.json();
  };
  const owner = (await call('login.owner', { pin: '654321', deviceId: 'dev-owner-1' })).data.token;
  const workerTok = (await call('login.worker', { name: 'Ramesh', pin: '1111', deviceId: 'dev-worker-1' })).data.token;
  return { ...local, call, owner, workerTok };
}

const washId = (n) => `wash-regression-${String(n).padStart(6, '0')}`;

test('requests must name a valid owner; tokens are bound to their owner', async () => {
  const { call, owner, env } = await setup();
  const noSlug = await worker.fetch(new Request('https://api.test/', { method: 'POST', body: JSON.stringify({ action: 'ping' }) }), env);
  assert.equal((await noSlug.json()).error.code, 'BAD_REQUEST');

  // test1's PIN does not open test2, and a test1 token cannot read test2.
  assert.equal((await call('login.owner', { pin: '654321', deviceId: 'd2' }, 'test2')).ok, false);
  const cross = await call('owner.getSettings', { token: owner }, 'test2');
  assert.equal(cross.error.code, 'UNAUTHENTICATED');
  const own2 = (await call('login.owner', { pin: '777777', deviceId: 'd3' }, 'test2')).data.token;
  const s2 = await call('owner.getSettings', { token: own2 }, 'test2');
  assert.equal(s2.data.settings.business_name, 'Second Wash');
  const dues2 = await call('owner.listDues', { token: own2 }, 'test2');
  assert.equal(dues2.data.rows.length, 0, 'test2 must not see test1 customers');
});

test('same vehicle cannot be logged twice on one day without confirmAgain', async () => {
  const { call, workerTok } = await setup();
  const first = await call('worker.logWash', { token: workerTok, washId: washId(1), vehicleId: 'V001', photoBase64: TINY_JPEG, day: 'today' });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.data.my_count, 1);

  const second = await call('worker.logWash', { token: workerTok, washId: washId(2), vehicleId: 'V001', photoBase64: TINY_JPEG, day: 'today' });
  assert.equal(second.ok, false);
  assert.equal(second.error.code, 'ALREADY_WASHED');

  const again = await call('worker.logWash', { token: workerTok, washId: washId(3), vehicleId: 'V001', photoBase64: TINY_JPEG, day: 'today', confirmAgain: true });
  assert.equal(again.ok, true);

  const retry = await call('worker.logWash', { token: workerTok, washId: washId(1), vehicleId: 'V001', photoBase64: TINY_JPEG, day: 'today' });
  assert.equal(retry.data.duplicate, true, 'offline retry of the same washId is idempotent');

  const list = await call('worker.listToday', { token: workerTok });
  assert.equal(list.data.my_count, 2);
  assert.ok(list.data.day && list.data.server_time);
});

test('owner home counts today\'s washes; photos come back as dataUrl', async () => {
  const { call, owner, workerTok, tokens } = await setup();
  await call('worker.logWash', { token: workerTok, washId: washId(10), vehicleId: 'V002', photoBase64: TINY_JPEG });
  const boot = await call('owner.bootstrap', { token: owner });
  assert.equal(boot.data.home.washes_today, 1);
  assert.equal(typeof boot.data.home.collected_this_month, 'number');
  assert.ok(!Number.isNaN(boot.data.home.collected_this_month));

  const cust = await call('owner.getCustomerBundle', { token: owner, customerId: 'CW002' });
  assert.equal(cust.ok, true);
  const wash = cust.data.customer.washes.find((w) => w.wash_id === washId(10));
  assert.ok(wash, 'wash listed on customer page');
  assert.equal(cust.data.link.matches, true);

  const photo = await call('customer.washPhoto', { customerToken: tokens.CW002, washId: washId(10) });
  assert.ok(photo.data.dataUrl.startsWith('data:image/jpeg;base64,'));
  const otherCust = await call('customer.washPhoto', { customerToken: tokens.CW001, washId: washId(10) });
  assert.equal(otherCust.error.code, 'NOT_FOUND');
});

test('owner create flows accept the web app payloads (fields/patch/amount/base64)', async () => {
  const { call, owner } = await setup();
  const plan = await call('owner.createPlan', { token: owner, requestId: 'plan_regress_1', fields: { plan_code: 'SUV', label: 'SUV', price: 600, active: 'Y' } });
  assert.equal(plan.ok, true, JSON.stringify(plan));

  const created = await call('owner.createCustomer', {
    token: owner, requestId: 'cust_regress_1',
    fields: { name: 'Regression Person', phone: '9123456780', flat_or_address: 'Z-9', plan_code: 'SUV', start_date: '2026-11-01', notes: 'gate code 12' },
    vehicles: [{ type: 'car', number_plate: 'TS01ZZ9999' }]
  });
  assert.equal(created.ok, true, JSON.stringify(created));
  assert.equal(created.data.customer.notes, 'gate code 12');
  const dup = await call('owner.createCustomer', { token: owner, requestId: 'cust_regress_1', fields: {} });
  assert.equal(dup.data.duplicate, true, 'double-tap returns the first result');

  const wk = await call('owner.createWorker', { token: owner, requestId: 'wrk_regress_1', fields: { name: 'Mahesh', phone: '', pin: '' } });
  assert.equal(wk.ok, true, JSON.stringify(wk));
  assert.match(wk.data.pin, /^\d{4}$/);
  const wl = await call('login.worker', { name: 'Mahesh', pin: wk.data.pin, deviceId: 'dev-m' });
  assert.equal(wl.ok, true);

  // Reset in the same millisecond window must still revoke the old session.
  const reset = await call('owner.resetWorkerPin', { token: owner, workerId: wk.data.worker.worker_id, pin: '5862' });
  assert.equal(reset.ok, true);
  const stale = await call('worker.listToday', { token: wl.data.token });
  assert.equal(stale.error.code, 'UNAUTHENTICATED');

  const up = await call('uploadPhoto', { token: owner, base64: TINY_JPEG, fileName: 'pay.jpg', folderMonth: '2026-12' });
  assert.equal(up.ok, true, JSON.stringify(up));

  const settings = await call('owner.updateSettings', { token: owner, patch: { logo_url: '', whatsapp_number: '9876543210' } });
  assert.equal(settings.ok, true, JSON.stringify(settings));

  const csv = await call('owner.exportMonth', { token: owner, month: '2026-11' });
  assert.ok(csv.data.invoicesCsv.startsWith('﻿'));
});

test('invoice amount edit, payment, reversal and re-use of UTR after reversal', async () => {
  const { call, owner } = await setup();
  const run = await call('owner.runInvoices', { token: owner, month: '2026-11' });
  assert.equal(run.ok, true, JSON.stringify(run));
  const inv = (await call('owner.listInvoices', { token: owner, month: '2026-11' })).data.invoices.find((i) => i.customer_id === 'CW001');
  const edit = await call('owner.updateInvoiceAmount', { token: owner, invoiceRef: inv.invoice_ref, amount: 380.21, reason: 'discount' });
  assert.equal(edit.ok, true, JSON.stringify(edit));
  const pay = await call('owner.recordPayment', { token: owner, customerId: 'CW001', amount: 380.21, mode: 'UPI', utr: '123456789012', requestId: 'pay_regress_1' });
  assert.equal(pay.ok, true, JSON.stringify(pay));
  assert.equal(pay.data.invoices[0].status, 'Paid');
  const rev = await call('owner.reversePayment', { token: owner, paymentId: pay.data.payment.payment_id, reason: 'bounced' });
  assert.equal(rev.ok, true, JSON.stringify(rev));
  const again = await call('owner.recordPayment', { token: owner, customerId: 'CW001', amount: 380.21, mode: 'UPI', utr: '123456789012', requestId: 'pay_regress_2' });
  assert.equal(again.ok, true, JSON.stringify(again));
});

test('cron: one failing owner does not stop the others; cleanup stamps last_cleanup_at', async () => {
  const { env, sqlite } = await setup();
  sqlite.prepare("UPDATE settings SET first_billing_month = '2099-01' WHERE owner_slug = 'test1'").run();
  await worker.scheduled({ cron: '30 20 * * *' }, env);
  const rows = sqlite.prepare('SELECT owner_slug, last_cleanup_at FROM settings ORDER BY owner_slug').all();
  assert.ok(rows.every((r) => r.last_cleanup_at), JSON.stringify(rows));
  await worker.scheduled({ cron: '0 0 * * *' }, env); // must not throw even if test1 billing is refused
});

test('fresh install: no false cleanup alarm; report marks days before first wash as not recorded', async () => {
  const { call, owner, tokens, sqlite } = await setup();
  const home = await call('owner.getHome', { token: owner });
  assert.equal(home.data.ops.cleanup_stale, false, 'no photo is past retention, so no cleanup warning before the first cron run');

  // Remove the 2026-10 seed washes so the first recorded wash is today's.
  sqlite.prepare("DELETE FROM washes WHERE wash_id LIKE 'TEST_WASH_%'").run();
  const workerTok = (await call('login.worker', { name: 'Ramesh', pin: '1111', deviceId: 'dev-w9' })).data.token;
  await call('worker.logWash', { token: workerTok, washId: washId(50), vehicleId: 'V001', photoBase64: TINY_JPEG });
  const rep = await call('customer.report', { customerToken: tokens.CW001 });
  assert.equal(rep.ok, true, JSON.stringify(rep));
  const json = JSON.stringify(rep.data);
  assert.ok(json.includes('not_recorded'), 'earlier days are not_recorded, not missed');
});

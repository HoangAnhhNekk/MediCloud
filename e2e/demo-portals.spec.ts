import {randomUUID} from 'node:crypto';
import {expect, test, type Page} from '@playwright/test';
import {DEMO_EMAILS} from '../apps/clinical-api/src/demo/seed';
import type {DashboardMutationInput} from '../apps/clinical-api/src/clinical/dashboard-service';
import type {QueueTicketItem, WorkspaceOverviewData} from '../apps/patient-portal/lib/api/workspace-client';

const PATIENT = 'http://127.0.0.1:53000';
const STAFF = 'http://127.0.0.1:53001';

function password() {
  const value = process.env.DEMO_ACCOUNT_PASSWORD;
  if (!value) throw new Error('Set DEMO_ACCOUNT_PASSWORD to run E2E against the isolated demo database');
  return value;
}

async function login(page: Page, portal: string, email: string) {
  await page.goto(`${portal}/login`);
  await page.getByLabel('Địa chỉ email').fill(email);
  await page.getByLabel('Mật khẩu', {exact: true}).fill(password());
  await page.getByRole('button', {name: 'Đăng nhập', exact: true}).click();
  await expect(page).toHaveURL(`${portal}/`);
}

async function mutation(page: Page, portal: string, data: DashboardMutationInput, status = 200) {
  const response = await page.request.post(`${portal}/api/bff/dashboard`, {data});
  expect(response.status(), `dashboard action ${data.action}`).toBe(status);
  return response.json();
}

async function workspace(page: Page, portal: string, resource: string) {
  const response = await page.request.get(`${portal}/api/bff/workspace/${resource}`);
  expect(response.status(), `workspace ${resource}`).toBe(200);
  return response.json();
}

test('patient books in the browser, staff checks in and completes the visit, then patient sees the record', async ({browser}) => {
  const patient = await browser.newPage();
  const receptionist = await browser.newPage();
  const physician = await browser.newPage();
  await Promise.all([
    login(patient, PATIENT, DEMO_EMAILS.patient),
    login(receptionist, STAFF, DEMO_EMAILS.receptionist),
    login(physician, STAFF, DEMO_EMAILS.physician),
  ]);

  await patient.getByRole('region', {name: 'Tổng quan hoạt động'}).getByRole('button', {name: 'Đặt lịch khám mới'}).click();
  const dialog = patient.getByRole('dialog');
  await dialog.getByRole('radio', {name: /Phạm Minh Khang/}).check();
  await dialog.getByRole('button', {name: 'Tiếp tục'}).click();
  await dialog.getByRole('button', {name: 'Tiếp tục'}).click();
  const request = patient.waitForResponse(response => response.url().endsWith('/api/bff/dashboard') && response.request().method() === 'POST');
  await dialog.getByRole('button', {name: 'Xác nhận đặt lịch'}).click();
  const confirmation = await request;
  expect(confirmation.status()).toBe(200);
  const {appointmentId} = await confirmation.json();
  await expect(patient.getByText('Đặt lịch khám mới thành công!')).toBeVisible();

  // Check-in is a staff operation under the current authorization matrix.
  await mutation(patient, PATIENT, {action: 'check_in', appointmentId}, 403);
  await mutation(receptionist, STAFF, {action: 'check_in', appointmentId, channel: 'desk'});
  const queue = await workspace(receptionist, STAFF, 'queue?status=WAITING');
  const ticket = queue.data.find((row: QueueTicketItem) => row.appointmentId === appointmentId);
  expect(ticket).toBeDefined();
  await mutation(receptionist, STAFF, {action: 'queue_transition', ticketId: ticket.id, toStatus: 'CALLED'});
  await physician.goto(`${STAFF}/?tab=queue`);
  const visitRow = physician.getByRole('row').filter({hasText: ticket.ticketNumber});
  await expect(visitRow).toBeVisible();
  const start = physician.waitForResponse(response => response.url().endsWith('/api/bff/dashboard') && response.request().method() === 'POST');
  await visitRow.getByRole('button', {name: 'Bắt đầu khám'}).click();
  const started = await start;
  expect(started.status()).toBe(200);
  const {encounterId} = await started.json();
  const {observationId} = await mutation(physician, STAFF, {action: 'record_observation', encounterId, code: 'synthetic-heart-rate', value: 76, unit: 'bpm'});
  await mutation(physician, STAFF, {action: 'amend_observation', encounterId, observationId, value: 78, unit: 'bpm', reason: 'Hiệu chỉnh số đo mẫu', expectedVersion: 1});
  await mutation(physician, STAFF, {action: 'complete_encounter', encounterId});

  await patient.goto(`${PATIENT}/?tab=records`);
  await expect(patient.getByText(`HS-${encounterId.slice(-6).toUpperCase()}`)).toBeVisible();
  const records = await workspace(patient, PATIENT, 'records');
  expect(records.data).toEqual(expect.arrayContaining([expect.objectContaining({id: encounterId, status: 'COMPLETED'})]));
  const vitals = await workspace(patient, PATIENT, 'vitals');
  expect(vitals.data).toEqual(expect.arrayContaining([expect.objectContaining({encounterId, value: 78})]));
});

test('patient signs up, reschedules and cancels without crossing facility boundaries', async ({browser}) => {
  const patient = await browser.newPage();
  await patient.goto(`${PATIENT}/signup`);
  await patient.getByLabel('Họ và tên').fill('Người bệnh kiểm thử');
  await patient.getByLabel('Địa chỉ email').fill(`synthetic-${randomUUID()}@example.test`);
  await patient.getByLabel('Mật khẩu', {exact: true}).fill(password());
  await patient.getByRole('checkbox').check();
  await patient.getByRole('button', {name: 'Tạo tài khoản', exact: true}).click();
  await expect(patient).toHaveURL(`${PATIENT}/`);

  const overview: WorkspaceOverviewData = await workspace(patient, PATIENT, 'overview');
  const [first, second] = overview.slots ?? [];
  expect(first).toBeDefined();
  expect(second).toBeDefined();
  const {appointmentId} = await mutation(patient, PATIENT, {action: 'book_appointment', slotId: first.id});
  const changed = await mutation(patient, PATIENT, {action: 'reschedule_appointment', appointmentId, newSlotId: second.id});
  await mutation(patient, PATIENT, {action: 'cancel_appointment', appointmentId: changed.appointmentId, reason: 'Lịch hẹn mẫu'});
  const appointments = await workspace(patient, PATIENT, 'appointments');
  expect(appointments.data).toEqual(expect.arrayContaining([expect.objectContaining({id: changed.appointmentId, status: 'CANCELLED'})]));

  const other = await browser.newPage();
  await login(other, PATIENT, DEMO_EMAILS.patientB);
  const crossTenant = await other.request.get(`${PATIENT}/api/bff/workspace/records?tenantCode=${overview.tenant.code}`);
  expect(crossTenant.status()).toBe(404);
});

test('guardian delegation, assigned nursing, facility administration and restricted auditing', async ({browser, request}) => {
  const guardian = await browser.newPage();
  const nurse = await browser.newPage();
  const admin = await browser.newPage();
  const auditor = await browser.newPage();
  await Promise.all([
    login(guardian, PATIENT, DEMO_EMAILS.guardian),
    login(nurse, STAFF, DEMO_EMAILS.nurse),
    login(admin, STAFF, DEMO_EMAILS.admin),
    login(auditor, STAFF, DEMO_EMAILS.auditor),
  ]);
  expect((await request.get(`${STAFF}/api/bff/dashboard`)).status()).toBe(401);
  expect((await request.post(`${STAFF}/api/bff/dashboard`, {data: {}})).status()).toBe(401);
  expect((await request.get(`${PATIENT}/api/bff/slots`)).status()).toBe(401);
  const delegated = await workspace(guardian, PATIENT, 'records');
  expect(delegated.data.length).toBeGreaterThan(0);

  const queue = await workspace(nurse, STAFF, 'queue');
  const nursingTicket = queue.data.find((ticket: QueueTicketItem) => ticket.ticketNumber === 'DEMO-WAITING-NURSE');
  const physicianTicket = queue.data.find((ticket: QueueTicketItem) => ticket.ticketNumber === 'DEMO-WAITING-PHYSICIAN');
  await mutation(nurse, STAFF, {action: 'create_encounter', appointmentId: physicianTicket.appointmentId}, 403);
  const {encounterId} = await mutation(nurse, STAFF, {action: 'create_encounter', appointmentId: nursingTicket.appointmentId});
  await mutation(nurse, STAFF, {action: 'record_observation', encounterId, code: 'synthetic-temperature', value: 36.8, unit: 'Cel'});
  await mutation(nurse, STAFF, {action: 'complete_encounter', encounterId}, 403);

  const departmentCode = `demo-${randomUUID().slice(0, 8)}`;
  const department = await admin.request.post(`${STAFF}/api/bff/admin`, {
    data: {action: 'create_department', departmentName: 'Khoa trình diễn', departmentCode},
  });
  expect(department.status()).toBe(200);
  const adminView = await admin.request.get(`${STAFF}/api/bff/admin`);
  const {departments} = await adminView.json();
  const newDepartment = departments.find((item: {code: string}) => item.code === departmentCode);
  expect(newDepartment).toBeDefined();
  const invite = await admin.request.post(`${STAFF}/api/bff/admin`, {
    data: {
      action: 'provision_staff', fullName: 'Bác sĩ kiểm thử', email: `synthetic-staff-${randomUUID()}@example.test`,
      password: password(), role: 'PHYSICIAN', departmentId: newDepartment.id,
    },
  });
  expect(invite.status()).toBe(200);
  const {practitionerId} = await invite.json();
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const publish = await admin.request.post(`${STAFF}/api/bff/admin`, {
    data: {action: 'publish_slots', practitionerId, date, startHour: 8, endHour: 10, capacity: 2},
  });
  expect(publish.status()).toBe(200);
  const slots = await guardian.request.get(`${PATIENT}/api/bff/slots?doctor_id=${practitionerId}`);
  expect(slots.status()).toBe(200);
  expect((await slots.json()).data).toHaveLength(2);

  await expect(auditor.getByRole('button', {name: 'Nhật ký kiểm toán'})).toBeVisible();
  await expect(auditor.getByRole('button', {name: 'Hàng đợi phòng khám'})).toHaveCount(0);
  await expect(auditor.getByRole('button', {name: /Đặt lịch|Mở hàng đợi/})).toHaveCount(0);
  const summary = await workspace(auditor, STAFF, 'overview');
  expect(summary.patients).toEqual([]);
  expect((await auditor.request.get(`${STAFF}/api/bff/workspace/queue`)).status()).toBe(403);
  expect((await auditor.request.get(`${STAFF}/api/bff/admin`)).status()).toBe(403);
  const audit = await workspace(auditor, STAFF, 'audit');
  expect(audit.data.length).toBeGreaterThan(0);
});

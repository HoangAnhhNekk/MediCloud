import {createHash} from 'node:crypto';
import {Prisma, PrismaClient, type MembershipRole} from '@prisma/client';
import {hashPassword} from '../modules/auth/service.js';
import {lockPractitionerSchedule} from '../scheduling/schedule-lock.js';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const LOCAL_OFFSET_MS = 7 * HOUR_MS;
const legacyId = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

export const DEMO_EMAILS = {
  patient: 'demo.patient@example.test',
  guardian: 'demo.guardian@example.test',
  receptionist: 'demo.receptionist@example.test',
  physician: 'demo.physician@example.test',
  nurse: 'demo.nurse@example.test',
  auditor: 'demo.auditor@example.test',
  admin: 'demo.admin@example.test',
  patientB: 'demo.patient-b@example.test',
} as const;

const accounts = [
  ['patient', 'PATIENT', 'Nguyễn Minh An (Mẫu)', 0],
  ['guardian', 'GUARDIAN', 'Trần Minh Lan (Mẫu)', 0],
  ['receptionist', 'RECEPTIONIST', 'Lê Khánh Ly (Mẫu)', 0],
  ['physician', 'PHYSICIAN', 'BS. Phạm Minh Khang (Mẫu)', 0],
  ['nurse', 'NURSE', 'ĐD. Võ Thu Hương (Mẫu)', 0],
  ['auditor', 'AUDITOR', 'Đỗ Minh Phúc (Mẫu)', 0],
  ['admin', 'RECEPTIONIST', 'Quản trị cơ sở (Mẫu)', 0],
  ['patientB', 'PATIENT', 'Trần Gia Bảo (Mẫu)', 1],
] as const satisfies ReadonlyArray<readonly [keyof typeof DEMO_EMAILS, MembershipRole, string, 0 | 1]>;

export function isDemoEnvironment(environment: string | undefined): boolean {
  return environment === 'demo' || environment === 'development';
}

type SeedEnvironment = {MEDICLOUD_ENV?: string; DEMO_ACCOUNT_PASSWORD?: string};

export function validateSeedEnvironment(env: SeedEnvironment): string {
  if (!isDemoEnvironment(env.MEDICLOUD_ENV)) {
    throw new Error('Demo seed requires MEDICLOUD_ENV=demo or development');
  }
  const password = env.DEMO_ACCOUNT_PASSWORD;
  if (!password || password.length < 12 || password.length > 128 || !password.trim()) {
    throw new Error('Set DEMO_ACCOUNT_PASSWORD to a value between 12 and 128 characters');
  }
  return password;
}

function fixtureId(...parts: string[]): string {
  const hash = createHash('sha256').update(JSON.stringify(['medicloud-demo', ...parts])).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function localDay(now: Date): number {
  return Math.floor((now.getTime() + LOCAL_OFFSET_MS) / DAY_MS) * DAY_MS - LOCAL_OFFSET_MS;
}

async function seedDirectory(tx: Prisma.TransactionClient, password: string, now: Date) {
  // Keep the established IDs and codes used by the local synthetic integrations.
  const facilities = await Promise.all([
    {id: legacyId(1), code: 'synthetic-hospital-a', name: 'MediCloud Clinic A (Hà Nội)', orgCode: 'FAC-HN-01', orgName: 'Cơ sở Trung tâm Hà Nội'},
    {id: legacyId(2), code: 'synthetic-hospital-b', name: 'MediCloud Clinic B (TP.HCM)', orgCode: 'FAC-HCM-01', orgName: 'Cơ sở Trung tâm TP.HCM'},
  ].map(async ({id, code, name, orgCode, orgName}) => {
    const tenant = await tx.tenant.upsert({where: {code}, update: {}, create: {id, code, name}});
    if (tenant.id !== id) throw new Error('A demo facility code is already used by another facility');
    if (tenant.status !== 'ACTIVE') throw new Error('A demo facility is suspended; ask the operator to review it');
    const organization = await tx.organization.upsert({
      where: {tenantId_code: {tenantId: tenant.id, code: orgCode}},
      update: {},
      create: {tenantId: tenant.id, code: orgCode, name: orgName},
    });
    return {tenantId: tenant.id, organizationId: organization.id};
  }));
  const [facilityA, facilityB] = facilities;

  const departments = await Promise.all(([
    [facilityA, 'DEPT-INTERNAL', 'Khoa Nội tổng quát'],
    [facilityA, 'DEPT-CARDIO', 'Khoa Tim mạch'],
    [facilityA, 'DEPT-PEDS', 'Khoa Nhi tổng quát'],
    [facilityB, 'DEPT-INTERNAL-B', 'Khoa Nội B'],
  ] as const).map(async ([{tenantId, organizationId}, code, name]) => {
    return tx.department.upsert({
      where: {tenantId_code: {tenantId, code}},
      update: {},
      create: {tenantId, organizationId, code, name},
    });
  }));

  const accountIds = new Map<keyof typeof DEMO_EMAILS, string>();
  for (const [key, role, displayName, facility] of accounts) {
    const subject = `synthetic-demo-${key.toLowerCase()}`;
    const email = DEMO_EMAILS[key];
    const id = fixtureId('account', key);
    const tenantId = facilities[facility].tenantId;
    const existing = await tx.user.findUnique({where: {subject}, select: {id: true}});
    if (existing && existing.id !== id) throw new Error('A demo identity is already used by another account');
    const user = existing ?? await tx.user.create({
      data: {id, subject, email, displayName, emailVerifiedAt: now, passwordHash: hashPassword(password)},
      select: {id: true},
    });
    accountIds.set(key, user.id);
    await tx.membership.upsert({
      where: {tenantId_userId_role: {tenantId, userId: user.id, role}},
      update: {},
      create: {tenantId, userId: user.id, role},
    });
  }

  const legacyPatient = await tx.user.upsert({
    where: {subject: 'synthetic-subject-1'}, update: {}, create: {id: legacyId(10), subject: 'synthetic-subject-1'},
  });
  const legacyDoctor = await tx.user.upsert({
    where: {subject: 'synthetic-subject-4'}, update: {}, create: {id: legacyId(13), subject: 'synthetic-subject-4'},
  });
  if (legacyPatient.id !== legacyId(10) || legacyDoctor.id !== legacyId(13)) {
    throw new Error('A legacy demo identity is already used by another account');
  }
  for (const {userId, role} of [
    {userId: legacyPatient.id, role: 'PATIENT'},
    {userId: legacyDoctor.id, role: 'PHYSICIAN'},
    {userId: legacyDoctor.id, role: 'RECEPTIONIST'},
  ] as const) {
    const tenantId = facilityA.tenantId;
    await tx.membership.upsert({where: {tenantId_userId_role: {tenantId, userId, role}}, update: {}, create: {tenantId, userId, role}});
  }

  const patients = await Promise.all([
    {tenantId: facilityA.tenantId, userId: accountIds.get('patient')!, profileRef: 'synthetic-demo-profile-a', displayName: accounts[0][2], medicalRecordCode: 'MC-DEMO-A', bloodType: 'O+', allergies: ['Phấn hoa']},
    {tenantId: facilityB.tenantId, userId: accountIds.get('patientB')!, profileRef: 'synthetic-demo-profile-b', displayName: accounts[7][2], medicalRecordCode: 'MC-DEMO-B', bloodType: 'A+', allergies: []},
    {id: legacyId(30), tenantId: facilityA.tenantId, userId: legacyPatient.id, profileRef: 'synthetic-profile-1', displayName: 'Nguyễn Minh An (Mẫu kỹ thuật)', medicalRecordCode: 'MC-SYN-2026-001', bloodType: 'O+', allergies: []},
  ].map(async ({id, tenantId, userId, profileRef, ...profile}) => {
    const patient = await tx.patient.upsert({
      where: {tenantId_userId: {tenantId, userId}},
      update: {},
      create: {id, tenantId, userId, profileRef},
    });
    await tx.patientProfile.upsert({
      where: {tenantId_patientId: {tenantId, patientId: patient.id}},
      update: {},
      create: {tenantId, patientId: patient.id, ...profile, careTeamNotes: 'Hồ sơ giả lập dùng để trình diễn.'},
    });
    return patient;
  }));
  const guardian = {tenantId: facilityA.tenantId, guardianUserId: accountIds.get('guardian')!, patientId: patients[0].id};
  await tx.guardianDelegation.upsert({
    where: {tenantId_guardianUserId_patientId: guardian},
    update: {},
    create: {...guardian, scope: 'FULL_PORTAL', expiresAt: new Date(now.getTime() + 365 * DAY_MS)},
  });

  // A nurse needs a practitioner assignment for the existing clinical authorization checks.
  const practitioners = await Promise.all([
    {id: fixtureId('physician'), ...facilityA, departmentId: departments[0].id, userId: accountIds.get('physician')!, specialty: 'Nội tổng quát', displayName: accounts[3][2], roomLabel: 'Phòng A101'},
    {id: fixtureId('nurse'), ...facilityA, departmentId: departments[1].id, userId: accountIds.get('nurse')!, specialty: 'Điều dưỡng', displayName: accounts[4][2], roomLabel: 'Phòng A102'},
    {id: legacyId(40), ...facilityA, departmentId: departments[2].id, userId: legacyDoctor.id, specialty: 'Nhi khoa', displayName: 'BS. Nguyễn Hoàng Minh (Mẫu)', roomLabel: 'Phòng A103'},
  ].map(practitioner => tx.practitioner.upsert({
    where: {tenantId_userId: {tenantId: practitioner.tenantId, userId: practitioner.userId}},
    update: {},
    create: practitioner,
  })));

  // A second facility is usable while its data remains isolated from facility A.
  const doctorB = await tx.practitioner.upsert({
    where: {tenantId_userId: {tenantId: facilityB.tenantId, userId: legacyDoctor.id}},
    update: {},
    create: {id: fixtureId('physician-b'), ...facilityB, departmentId: departments[3].id, userId: legacyDoctor.id, specialty: 'Nội tổng quát', displayName: 'BS. Nguyễn Hoàng Minh (Mẫu)', roomLabel: 'Phòng B101'},
  });
  const membershipB = {tenantId: facilityB.tenantId, userId: legacyDoctor.id, role: 'PHYSICIAN'} as const;
  await tx.membership.upsert({where: {tenantId_userId_role: membershipB}, update: {}, create: membershipB});
  return {patients, practitioners: [...practitioners, doctorB], accountIds};
}

async function seedAvailableSlots(tx: Prisma.TransactionClient, practitioners: Awaited<ReturnType<typeof seedDirectory>>['practitioners'], now: Date) {
  const firstDay = localDay(now);
  const until = new Date(firstDay + 14 * DAY_MS);
  let slotsCreated = 0;
  for (const practitioner of practitioners) {
    const {tenantId, id: practitionerId} = practitioner;
    await lockPractitionerSchedule(tx, practitionerId);
    const existing = await tx.schedule.findMany({
      where: {tenantId, practitionerId, startsAt: {lt: until}, endsAt: {gt: new Date(firstDay)}},
      select: {startsAt: true, endsAt: true},
    });
    for (let day = firstDay; day < until.getTime(); day += DAY_MS) {
      for (const hour of [8, 9, 10, 14, 15, 16]) {
        const start = new Date(day + hour * HOUR_MS);
        const end = new Date(start.getTime() + HOUR_MS);
        if (start <= now || existing.some(s => s.startsAt < end && s.endsAt > start)) continue;
        const id = fixtureId('schedule', practitionerId, start.toISOString());
        await tx.schedule.create({data: {id, tenantId, practitionerId, startsAt: start, endsAt: end}});
        await tx.appointmentSlot.create({data: {id: fixtureId('slot', id), tenantId, scheduleId: id, startsAt: start, endsAt: end, capacity: 3}});
        slotsCreated += 1;
      }
    }
  }
  return slotsCreated;
}

async function seedClinicalHistory(tx: Prisma.TransactionClient, directory: Awaited<ReturnType<typeof seedDirectory>>, now: Date) {
  const [patientA, patientB] = directory.patients;
  const [physician, nurse, , doctorB] = directory.practitioners;
  const fixtures = [
    {key: 'history-a-older', patient: patientA, practitioner: physician, daysAgo: 14, hour: 9, complete: true},
    {key: 'history-a-recent', patient: patientA, practitioner: physician, daysAgo: 3, hour: 9, complete: true},
    {key: 'history-b', patient: patientB, practitioner: doctorB, daysAgo: 4, hour: 10, complete: true},
    {key: 'waiting-physician', patient: patientA, practitioner: physician, daysAgo: 0, hour: 7, complete: false},
    {key: 'waiting-nurse', patient: patientA, practitioner: nurse, daysAgo: 0, hour: 7, complete: false},
  ];
  for (const fixture of fixtures) {
    const {key, patient, practitioner, complete} = fixture;
    const {tenantId} = patient;
    const idempotencyKey = `synthetic-demo-${key}`;
    const existing = await tx.appointment.findUnique({where: {tenantId_idempotencyKey: {tenantId, idempotencyKey}}, select: {id: true}});
    if (existing) continue;

    const startsAt = new Date(Math.min(localDay(now) - fixture.daysAgo * DAY_MS + fixture.hour * HOUR_MS, now.getTime()));
    const endsAt = new Date(startsAt.getTime() + HOUR_MS);
    const appointmentId = fixtureId('appointment', key);
    const slotId = fixtureId('history-slot', key);
    const scheduleId = fixtureId('history-schedule', key);
    const checkedInByUserId = tenantId === patientA.tenantId ? directory.accountIds.get('receptionist')! : practitioner.userId;
    await tx.schedule.create({data: {id: scheduleId, tenantId, practitionerId: practitioner.id, startsAt, endsAt}});
    await tx.appointmentSlot.create({data: {id: slotId, tenantId, scheduleId, startsAt, endsAt, capacity: 1, bookedCount: complete ? 0 : 1}});
    await tx.appointment.create({data: {
      id: appointmentId, tenantId, patientId: patient.id, slotId, idempotencyKey,
      checkInStatus: 'CHECKED_IN', checkedInByUserId, checkedInAt: startsAt,
      status: complete ? 'COMPLETED' : 'CONFIRMED',
      visitType: 'in_person', visitReason: 'Khám định kỳ (Mẫu)', createdAt: startsAt,
    }});
    await tx.queueTicket.create({data: {
      id: fixtureId('ticket', key), tenantId, patientId: patient.id, appointmentId,
      ticketNumber: `DEMO-${key.toUpperCase()}`, status: complete ? 'DONE' : 'WAITING',
      createdAt: startsAt, completedAt: complete ? endsAt : null,
    }});
    if (complete) {
      const encounterId = fixtureId('encounter', key);
      await tx.encounter.create({data: {
        id: encounterId, tenantId, patientId: patient.id, practitionerId: practitioner.id, appointmentId,
        status: 'COMPLETED', createdAt: startsAt, startedAt: startsAt, completedAt: endsAt, completedByUserId: practitioner.userId,
      }});
      await tx.observation.createMany({data: [
        {code: 'synthetic-systolic-bp', value: 116 + fixture.daysAgo % 6, unit: 'mmHg'},
        {code: 'synthetic-diastolic-bp', value: 75, unit: 'mmHg'},
        {code: 'synthetic-heart-rate', value: 70 + fixture.daysAgo % 6, unit: 'bpm'},
        {code: 'synthetic-temperature', value: 36.7, unit: 'Cel'},
      ].map(observation => ({...observation, tenantId, encounterId, status: 'FINAL', measuredAt: startsAt, authorUserId: practitioner.userId}))});
    }
  }

  const tenantId = patientA.tenantId;
  await tx.auditEvent.createMany({skipDuplicates: true, data: [{
    id: fixtureId('audit', tenantId), tenantId, actorId: directory.accountIds.get('patient')!,
    action: 'synthetic.seed', purpose: 'testing', resourceRef: 'synthetic-demo-seed',
    correlationId: 'synthetic-demo-seed', metadata: {fixture: true},
  }]});
}

export async function seedDemo(prisma: PrismaClient, env: SeedEnvironment, now = new Date()) {
  const password = validateSeedEnvironment(env);
  return prisma.$transaction(async tx => {
    // Serialize overlapping seed runs without locking unrelated business rows.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(298316584)`;
    const directory = await seedDirectory(tx, password, now);
    await seedClinicalHistory(tx, directory, now);
    const slotsCreated = await seedAvailableSlots(tx, directory.practitioners, now);
    return {slotsCreated};
  }, {maxWait: 10_000, timeout: 60_000});
}

export async function runDemoSeed(env: SeedEnvironment): Promise<void> {
  validateSeedEnvironment(env);
  const prisma = new PrismaClient();
  try {
    console.log(JSON.stringify({demoSeed: 'ready', ...await seedDemo(prisma, env)}));
  } catch (error) {
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : 'failed';
    throw new Error(`Demo seed failed (${code})`);
  } finally {
    await prisma.$disconnect();
  }
}

import {randomBytes} from 'node:crypto';
import {PrismaClient} from '@prisma/client';
import {afterAll, describe, expect, it} from 'vitest';
import {DEMO_EMAILS, seedDemo, validateSeedEnvironment} from '../apps/clinical-api/src/demo/seed.js';

it('requires an explicit demo environment and a runtime password', () => {
  const password = randomBytes(24).toString('hex');
  for (const environment of ['production', 'staging', undefined]) {
    expect(() => validateSeedEnvironment({MEDICLOUD_ENV: environment, DEMO_ACCOUNT_PASSWORD: password})).toThrow(/demo or development/);
  }
  expect(() => validateSeedEnvironment({MEDICLOUD_ENV: 'demo'})).toThrow(/DEMO_ACCOUNT_PASSWORD/);
  expect(validateSeedEnvironment({MEDICLOUD_ENV: 'demo', DEMO_ACCOUNT_PASSWORD: password})).toBe(password);
});

describe.skipIf(!process.env.DATABASE_URL || process.env.MEDICLOUD_TEST_DEMO !== 'true')('demo seed on disposable PostgreSQL', () => {
  const prisma = new PrismaClient();
  afterAll(() => prisma.$disconnect());

  it('preserves data changed after provisioning and generates unique future slots', async () => {
    const now = new Date();
    const env = {MEDICLOUD_ENV: process.env.MEDICLOUD_ENV, DEMO_ACCOUNT_PASSWORD: process.env.DEMO_ACCOUNT_PASSWORD};
    await seedDemo(prisma, env, now);
    const patient = await prisma.user.findUniqueOrThrow({
      where: {email: DEMO_EMAILS.patientB}, include: {patients: {include: {profile: true}}},
    });
    const profile = patient.patients[0].profile!;
    const queue = await prisma.queueTicket.findFirstOrThrow({
      where: {tenantId: profile.tenantId, patientId: profile.patientId, ticketNumber: 'DEMO-HISTORY-B'},
    });
    await prisma.patientProfile.update({where: {id: profile.id}, data: {careTeamNotes: 'Ghi chú giữ lại sau seed'} });
    await prisma.queueTicket.update({where: {id: queue.id}, data: {status: 'SKIPPED'}});
    await prisma.appointment.update({where: {id: queue.appointmentId}, data: {intakeNote: 'Nội dung giữ lại sau seed'} });
    const fixtureSlots = {startsAt: {gt: now}, schedule: {practitioner: {user: {
      subject: {in: ['synthetic-demo-physician', 'synthetic-demo-nurse']},
    }}}};
    const before = await prisma.appointmentSlot.findMany({
      where: fixtureSlots,
      select: {id: true, scheduleId: true, startsAt: true, bookedCount: true, capacity: true},
      orderBy: {id: 'asc'},
    });
    expect(before.length).toBeGreaterThan(100);
    const reseedEnv = {...env, DEMO_ACCOUNT_PASSWORD: randomBytes(24).toString('hex')};
    const runs = await Promise.all([seedDemo(prisma, reseedEnv, now), seedDemo(prisma, reseedEnv, now)]);
    expect(runs).toEqual([{slotsCreated: 0}, {slotsCreated: 0}]);
    expect(await prisma.appointmentSlot.findMany({
      where: fixtureSlots,
      select: {id: true, scheduleId: true, startsAt: true, bookedCount: true, capacity: true},
      orderBy: {id: 'asc'},
    })).toEqual(before);
    expect((await prisma.user.findUniqueOrThrow({where: {id: patient.id}})).passwordHash).toBe(patient.passwordHash);
    expect((await prisma.patientProfile.findUniqueOrThrow({where: {id: profile.id}})).careTeamNotes).toBe('Ghi chú giữ lại sau seed');
    expect((await prisma.queueTicket.findUniqueOrThrow({where: {id: queue.id}})).status).toBe('SKIPPED');
    expect((await prisma.appointment.findUniqueOrThrow({where: {id: queue.appointmentId}})).intakeNote).toBe('Nội dung giữ lại sau seed');
  });
});

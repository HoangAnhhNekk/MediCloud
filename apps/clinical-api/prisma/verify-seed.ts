import assert from 'node:assert/strict';
import {PrismaClient} from '@prisma/client';
import {DEMO_EMAILS, isDemoEnvironment} from '../src/demo/seed.js';

if (!isDemoEnvironment(process.env.MEDICLOUD_ENV)) {
  throw new Error('Demo verification requires MEDICLOUD_ENV=demo or development');
}
const prisma = new PrismaClient();
try {
  const accounts = await prisma.user.count({where: {email: {in: Object.values(DEMO_EMAILS)}, passwordHash: {not: null}}});
  const activeFacilities = await prisma.tenant.count({where: {code: {in: ['synthetic-hospital-a', 'synthetic-hospital-b']}, status: 'ACTIVE'}});
  const upcomingSlots = await prisma.appointmentSlot.count({where: {
    startsAt: {gt: new Date()}, tenant: {code: {in: ['synthetic-hospital-a', 'synthetic-hospital-b']}},
  }});
  assert.equal(accounts, Object.keys(DEMO_EMAILS).length, 'Missing demo accounts');
  assert.equal(activeFacilities, 2, 'Missing active demo facilities');
  assert.ok(upcomingSlots > 0, 'No upcoming demo slots; run the seed again to extend the schedule');
  console.log(JSON.stringify({accounts, activeFacilities, upcomingSlots}));
} finally {
  await prisma.$disconnect();
}

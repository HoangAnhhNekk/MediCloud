import type {RlsSqlExecutor} from '../db/tenant-rls.js';

export async function lockPractitionerSchedule(tx: Partial<RlsSqlExecutor>, practitionerId: string): Promise<void> {
  if (typeof tx.$executeRawUnsafe === 'function') {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', `medicloud-schedule:${practitionerId}`);
  }
}

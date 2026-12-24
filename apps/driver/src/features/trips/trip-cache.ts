import { tripPageSchema, type TripPage } from '@taxi/shared';
import Storage from 'expo-sqlite/kv-store';

/**
 * The newest page of trips, kept for when the server cannot be reached
 * (#322). The kv-store has its own database file, so the fix queue keeps its
 * one connection. ONE entry, tagged with its driver: another driver on the
 * same phone reads `null`. A sign-out hook could not do this job alone, since
 * nothing of this slice is mounted when Home signs out.
 */
const KEY = 'sakta.driver.trips';

/** Never rejects: a phone that cannot store the page still shows it. */
export async function saveTrips(
  driverId: string,
  page: TripPage,
): Promise<void> {
  try {
    await Storage.setItemAsync(KEY, JSON.stringify({ driverId, page }));
  } catch {
    // The list is on screen already; only the offline copy is lost.
  }
}

/** `null` for another driver's page, an unreadable one, or none. */
export async function loadTrips(driverId: string): Promise<TripPage | null> {
  try {
    const raw = await Storage.getItemAsync(KEY);
    if (raw === null) return null;
    const saved = JSON.parse(raw) as { driverId?: unknown; page?: unknown };
    if (saved.driverId !== driverId) return null;
    const page = tripPageSchema.safeParse(saved.page);
    return page.success ? page.data : null;
  } catch {
    return null;
  }
}

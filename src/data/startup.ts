import type { Platform } from '../platform';
import { tidyContainers } from './pages';
import { seedLists } from './reminders';
import { createStore, type Store } from './store';
import { hasSynced } from './sync/track';

export const REMINDER_PHOTOS = 'files/reminder_photos';

/** Loads everything after `openData`, with the Kotlin app's start-up fixes. */
export async function startStore(platform: Platform): Promise<Store> {
  const store = await createStore(platform.db);
  await tidyContainers(store, !(await hasSynced(platform.db)));
  await seedLists(store);
  // Photos of deleted reminders wait until now, so deleting could be undone.
  const used = new Set(store.get().reminder_photos.map((p) => p.file));
  for (const file of await platform.files.list(REMINDER_PHOTOS)) if (!used.has(file)) await platform.files.remove(`${REMINDER_PHOTOS}/${file}`);
  return store;
}

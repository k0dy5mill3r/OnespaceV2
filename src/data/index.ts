import type { Platform } from '../platform';
import { undoUnfinishedRestore } from './restore';
import { trackChanges } from './sync/track';
import { loadSettings, type Settings } from './settings';
import { upgradeDatabase } from './upgrade';

export interface AppData {
  settings: Settings;
}

/** Gets the data ready at start, and again after a restore. */
export async function openData(platform: Platform): Promise<AppData> {
  await undoUnfinishedRestore(platform);
  await platform.db.open();
  await upgradeDatabase(platform.db);
  await trackChanges(platform.db);
  return { settings: await loadSettings(platform.files) };
}

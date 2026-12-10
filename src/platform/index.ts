import { Capacitor } from '@capacitor/core';
import { isTauri } from '@tauri-apps/api/core';
import type { Platform } from './types';

export type * from './types';

/** Picks the adapter for where the app is running. Each one loads only on its own platform. */
export async function loadPlatform(): Promise<Platform> {
  if (isTauri()) return (await import('./tauri')).createTauriPlatform();
  if (Capacitor.isNativePlatform()) return (await import('./capacitor')).createCapacitorPlatform();
  return (await import('./web')).createWebPlatform();
}

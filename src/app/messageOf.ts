/** Tauri rejects with plain strings, everything else with errors. */
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

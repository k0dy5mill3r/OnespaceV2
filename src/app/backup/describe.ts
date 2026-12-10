import type { DataCounts } from '../../data/backup';

const NAMES: [keyof DataCounts, string][] = [
  ['pages', 'page'],
  ['reminders', 'reminder'],
  ['projects', 'project'],
  ['countdowns', 'countdown'],
  ['upkeep', 'upkeep item'],
  ['photos', 'photo'],
];

/** "280 pages, 1 project, 255 photos" */
export function describeCounts(counts: DataCounts): string {
  const parts = NAMES.filter(([key]) => counts[key] > 0).map(([key, name]) => `${counts[key].toLocaleString()} ${name}${counts[key] === 1 ? '' : 's'}`);
  return parts.join(', ') || 'No data';
}

export const formatSize = (bytes: number) => (bytes < 1_048_576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);

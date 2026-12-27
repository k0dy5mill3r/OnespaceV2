import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { version } from '../../package.json';
import { openData } from '../data';
import { keepAlertsCurrent } from '../data/alerts';
import { startBackups, type BackupService } from '../data/autobackup';
import { formatTime } from '../data/dates';
import { loadDevice, type Device } from '../data/device';
import { startMirror, type Mirror } from '../data/export/mirror';
import { completeReminder } from '../data/reminders';
import type { Settings } from '../data/settings';
import { startStore } from '../data/startup';
import type { Store } from '../data/store';
import { deviceName, startSync, type SyncService } from '../data/sync/service';
import type { Platform } from '../platform';
import { create } from './commands';
import { getPrefs } from './layout';
import { messageOf } from './messageOf';
import { drawing } from './notes/drawing';
import { openPalette } from './Palette';
import { usePlatform } from './PlatformContext';
import { go } from './router';
import { flushAll, SessionContext, type Session } from './session';
import { Shell } from './Shell';
import { AppLock } from './lock/AppLock';
import { closeAll, hasOverlay, OverlayHost, report, run } from './ui/host';

interface Opened {
  settings: Settings;
  store: Store;
  device: Device;
  sync: SyncService;
  backups: BackupService;
  markdown: Mirror;
}

let current: Opened | undefined;

async function open(platform: Platform): Promise<Opened> {
  // What was open before a restore must not touch the new data.
  current?.backups.stop();
  await Promise.all([current?.sync.stop(), current?.markdown.stop()]);
  const { settings } = await openData(platform);
  const store = await startStore(platform);
  const device = await loadDevice(platform.files, platform.secrets);
  const sync = await startSync(store, platform, device, { flush: flushAll, canApply: () => !hasOverlay(), onProblem: report });
  const backups = startBackups(platform, device, { version, deviceName: () => deviceName(platform, device), flush: flushAll, exclusively: sync.exclusively, onProblem: report });
  const markdown = startMirror(store, platform, device, { draw: drawing, flush: flushAll });
  current = { settings, store, device, sync, backups, markdown };
  return current;
}

// React mounts twice in development; opening twice at once could trip over an unfinished restore.
let firstOpen: Promise<Opened> | undefined;
const openOnce = (platform: Platform) => (firstOpen ??= open(platform));

export function App() {
  const platform = usePlatform();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    openOnce(platform).then(setOpened, (error: unknown) => setProblem(messageOf(error)));
  }, [platform]);
  const reload = useCallback(async () => setOpened(await open(platform)), [platform]);

  if (problem) {
    return (
      <main className="mx-auto max-w-xl p-6">
        <div role="alert" className="rounded-card bg-surface px-5 py-4">
          <h1 className="font-semibold text-error">Onespace couldn't open your data</h1>
          <p className="mt-1 text-on-surface-variant">{problem}</p>
          <p className="mt-1 text-on-surface-variant">Nothing was deleted. Close Onespace and open it again.</p>
        </div>
      </main>
    );
  }
  return opened && <Running platform={platform} opened={opened} onRestored={reload} />;
}

function Running({ platform, opened: { settings, store, device, sync: syncing, backups, markdown }, onRestored }: { platform: Platform; opened: Opened; onRestored: () => Promise<void> }) {
  const sync = useRef<() => void>(undefined);
  const [chosen, setChosen] = useState<{ settings: Settings; theme: string } | null>(null);
  // A restored backup brings its own choice.
  const theme = chosen?.settings === settings ? chosen.theme : (settings.get('theme') ?? 'SYSTEM');

  const session = useMemo<Session>(
    () => ({
      platform, store, settings, device, sync: syncing, backups, markdown, theme, onRestored,
      search: openPalette,
      syncAlerts: () => sync.current?.(),
      setTheme: (next) => {
        setChosen({ settings, theme: next });
        settings.set('theme', next).catch(report);
      },
    }),
    [platform, store, settings, device, syncing, backups, markdown, theme, onRestored],
  );
  const latest = useRef(session);
  useEffect(() => {
    latest.current = session;
  }, [session]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const alerts = keepAlertsCurrent(store, platform, report);
    sync.current = alerts.sync;
    return alerts.stop;
  }, [store, platform]);

  useEffect(() => {
    // Whatever was open in a form gives way to what was asked for from the tray.
    const fromTray = (action: () => void) => () => {
      closeAll();
      action();
    };
    platform.tray
      ?.install({
        tooltip: 'Onespace',
        items: [
          { id: 'note', label: 'New note', onSelect: fromTray(() => create(latest.current, 'notes')) },
          { id: 'reminder', label: 'New reminder', onSelect: fromTray(() => create(latest.current, 'reminders')) },
          {
            id: 'sync', label: 'Sync now',
            background: () => latest.current.sync.isOn() && !latest.current.device.get().paused,
            // With nothing to sync with yet, it opens the place to set that up.
            onSelect: () => (latest.current.sync.isOn() && !latest.current.device.get().paused ? run(latest.current.sync.syncNow)() : go('settings', 'sync')),
          },
        ],
        keepRunning: () => getPrefs().keepRunning,
        beforeLeaving: flushAll,
        beforeQuitting: () => latest.current.backups.beforeQuitting(),
      })
      .catch(report);
  }, [platform]);

  useEffect(() => {
    const { tray } = platform;
    if (!tray) return;
    let shown = '';
    const tell = () => {
      const { running, lastAt, sources } = syncing.get();
      const text = running ? 'Onespace: syncing' : Object.values(sources).some((s) => s.problem) ? 'Onespace: sync needs attention' : lastAt ? `Onespace: synced at ${formatTime(lastAt)}` : 'Onespace';
      if (text !== shown) tray.setTooltip((shown = text)).catch(report);
    };
    tell();
    return syncing.subscribe(tell);
  }, [platform, syncing]);

  useEffect(() => {
    platform.notifications
      .onAction?.((target, action) => {
        const { store: now } = latest.current;
        const [kind, id] = target.split('/');
        closeAll();
        if (kind !== 'reminder') return go(kind === 'upkeep' ? 'upkeep' : 'countdowns');
        const reminder = now.get().reminders.find((r) => r.id === id);
        if (action === 'done' && reminder && reminder.completedAt === null) run(() => completeReminder(now, reminder))();
        go('reminders', reminder && action === 'open' ? reminder.id : null);
      })
      .catch(report);
  }, [platform]);

  useEffect(() => {
    // Phones may end the app any time after it goes to the background.
    const save = () => document.visibilityState === 'hidden' && void flushAll().catch(report);
    document.addEventListener('visibilitychange', save);
    return () => document.removeEventListener('visibilitychange', save);
  }, []);

  return (
    <SessionContext value={session}>
      <AppLock>
        <Shell />
        <OverlayHost />
      </AppLock>
    </SessionContext>
  );
}

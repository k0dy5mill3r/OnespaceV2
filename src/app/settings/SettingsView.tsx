import { useEffect, useRef, useState } from 'react';
import { revision, version } from '../../../package.json';
import type { NotificationPermission } from '../../platform';
import { BackupScreen } from '../backup/BackupScreen';
import { shortcut, shortcutsFor } from '../commands';
import { DeviceCheckPanel } from '../DeviceCheckPanel';
import { setPref, usePrefs, ZOOMS } from '../layout';
import { openTransfer } from '../notes/NotesTransfer';
import { useSession } from '../session';
import { report, run } from '../ui/host';
import { Button } from '../ui/overlays';
import { Bar, Body, Choices, Section, Toggle } from '../ui/parts';
import { SecuritySection } from './SecuritySection';

const THEMES = [['SYSTEM', 'Same as device'], ['LIGHT', 'Light'], ['DARK', 'Dark']] as const;

export function SettingsView({ id }: { id: string | null }) {
  const { platform, theme, setTheme, syncAlerts } = useSession();
  const { keepRunning, zoom } = usePrefs();
  const { notifications, tray } = platform;
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  useEffect(() => {
    notifications.permission().then(setPermission, report);
  }, [notifications]);
  const backup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (id === 'sync') backup.current?.scrollIntoView();
  }, [id]);
  const allow = run(async () => {
    const answer = await notifications.requestPermission();
    setPermission(answer);
    if (answer === 'granted') syncAlerts();
  });

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <Bar title="Settings" />
      <Body>
        <Section title="Colors">
          <Choices label="Colors" value={THEMES.find(([id]) => id === theme)?.[0] ?? 'SYSTEM'} options={THEMES} onChange={setTheme} />
        </Section>
        {platform.zoom && (
          <Section title="Size">
            <Choices label="Size" value={String(zoom)} options={ZOOMS.map((z) => [String(z), `${Math.round(z * 100)}%`] as const)} onChange={(z) => setPref('zoom', Number(z))} />
            <p className="mt-2 text-sm text-on-surface-variant">How large everything is drawn. {shortcut(platform, '+')} and {shortcut(platform, '-')} change it too, {shortcut(platform, '0')} goes back to 85%.</p>
          </Section>
        )}
        <Section title="Reminder alerts" action={permission === 'prompt' && <Button kind="soft" onClick={allow}>Allow alerts</Button>}>
          <p className="text-on-surface-variant">
            {permission === 'granted' && 'Onespace can show alerts for reminders, countdowns and upkeep.'}
            {permission === 'prompt' && "Onespace can't show alerts until you allow them."}
            {permission === 'denied' && "Alerts are turned off for Onespace in this device's settings."}
            {permission && !notifications.survivesExit && ' They only show while Onespace is running.'}
          </p>
        </Section>
        {tray && (
          <Section title="Window">
            <Toggle
              label="Keep running when closed" detail="Closing the window leaves Onespace in the tray, so alerts still show. Quit from the tray icon."
              value={keepRunning} onChange={(on) => setPref('keepRunning', on)}
            />
            <div className="mt-2 -ml-5">
              <Button onClick={run(tray.hide)}>Minimize to tray now</Button>
            </div>
          </Section>
        )}
        <SecuritySection />
        <Section title="Import & export" action={<Button kind="soft" onClick={openTransfer}>Open</Button>}>
          <p className="text-on-surface-variant">Bring notes in from OneNote, Notion, Evernote, Google Keep or Markdown files, take them out as Word or Markdown, or keep a Markdown copy in a folder.</p>
        </Section>
        <div ref={backup} className="space-y-6">
          <BackupScreen />
        </div>
        {platform.kind !== 'capacitor' && (
          <Section title="Keyboard shortcuts">
            <dl className="divide-y divide-line">
              {shortcutsFor(platform).map(([keys, what]) => (
                <div key={what} className="flex items-baseline justify-between gap-4 py-2">
                  <dt>{what}</dt>
                  <dd className="shrink-0 text-on-surface-variant">{keys}</dd>
                </div>
              ))}
            </dl>
          </Section>
        )}
        <Section title="About">
          <p className="text-on-surface-variant select-text">Onespace {version}{platform.os === 'android' && ` (revision ${revision})`}</p>
          <div className="mt-2 -ml-5">
            <DeviceCheckPanel />
          </div>
        </Section>
      </Body>
    </div>
  );
}

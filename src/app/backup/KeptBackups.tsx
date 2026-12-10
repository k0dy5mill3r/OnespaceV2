import { useEffect, useState } from 'react';
import { BACKUP_DIR, listBackups, type StoredBackup } from '../../data/autobackup';
import { restoreBackup } from '../../data/restore';
import { listCopies, restoreCopy, type SafetyCopy } from '../../data/sync/snapshots';
import { useSession } from '../session';
import { menuButton, report, run, toast } from '../ui/host';
import { Button, IconButton } from '../ui/overlays';
import { Section, Select, TextButton, Toggle } from '../ui/parts';
import type { Restore } from './BackupScreen';
import { formatSize } from './describe';
import { Card, fullTime, Row, useDevice, useSyncStatus } from './SyncSections';

const KEEP = [3, 7, 14, 30].map((n) => [String(n), `The last ${n}`] as const);

export function AutoBackups({ restore }: { restore: Restore }) {
  const { platform, device, backups } = useSession();
  const { backup } = useDevice();
  const [stored, setStored] = useState<StoredBackup[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    // While one is being made, the list may still lose its oldest.
    if (!busy) listBackups(platform).then((b) => current && setStored(b), report);
    return () => {
      current = false;
    };
  }, [platform, backup.lastAt, busy]);
  const set = (changes: Partial<typeof backup>) => void device.set({ backup: { ...device.get().backup, ...changes } }).catch(report);
  const backUp = run(async () => {
    setBusy(true);
    try {
      await backups.backUpNow();
      toast('Backed up');
    } finally {
      setBusy(false);
    }
  });
  const { folders, files } = platform;
  const pickFolder = run(async () => {
    const picked = await folders!.pick('Folder for backups');
    if (picked) await backups.setFolder(picked);
  });
  const phone = platform.kind === 'capacitor';
  return (
    <>
      <Section title="Automatic backups" action={<Button kind="soft" disabled={busy} onClick={backUp}>{busy ? 'Backing up…' : 'Back up now'}</Button>}>
        <Card>
          <div className="py-2">
            <Toggle label="Every day" detail={phone ? 'When you use Onespace, if something changed.' : 'While Onespace runs, if something changed.'} value={backup.daily} onChange={(daily) => set({ daily })} />
          </div>
          {platform.tray && (
            <div className="py-2">
              <Toggle label="When you quit" detail="If something changed. Quitting waits until it's done." value={backup.onQuit} onChange={(onQuit) => set({ onQuit })} />
            </div>
          )}
          <div className="py-2">
            <Select label="Keep" value={String(backup.keep)} options={KEEP} onChange={(keep) => set({ keep: Number(keep) })} />
          </div>
          {folders && (
            <Row icon="folder" title={backup.folder ? `Also in ${backup.folder.name}` : 'Second copy'} detail={backup.folder ? 'Under “Onespace Backups”.' : 'In a folder such as OneDrive, in case you lose this device.'}>
              {backup.folder ? (
                <IconButton
                  icon="more" label="Backup folder actions"
                  onClick={menuButton(() => [
                    { label: 'Choose another folder', icon: 'folder', onSelect: pickFolder },
                    { label: 'Stop copying there', icon: 'close', onSelect: run(() => backups.setFolder(null)) },
                  ])}
                />
              ) : (
                <Button kind="soft" onClick={pickFolder}>Choose</Button>
              )}
            </Row>
          )}
        </Card>
      </Section>
      {stored.length > 0 && (
        <Section title="Backups on this device" count={stored.length} action={<span className="text-sm text-on-surface-variant">{formatSize(stored.reduce((sum, b) => sum + b.size, 0))}</span>}>
          <ul className="divide-y divide-line rounded-card bg-card px-5 py-1">
            {stored.map((b) => {
              const path = `${BACKUP_DIR}/${b.name}`;
              const ask = () =>
                restore({
                  title: 'Restore this backup?', action: 'Replace everything', done: `Onespace is as it was on ${fullTime(b.at)}.`,
                  body: `Everything in Onespace on this device is replaced with the backup from ${fullTime(b.at)}. Back up first if you might want today's data.`,
                  work: () => restoreBackup(platform, path),
                });
              return (
                <li key={b.name} className="flex items-center gap-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate font-medium">{fullTime(b.at)}</span>
                  <span className="text-sm text-on-surface-variant">{formatSize(b.size)}</span>
                  <IconButton
                    icon="more" label={`Actions for the backup from ${fullTime(b.at)}`}
                    onClick={menuButton(() => [
                      { label: 'Restore', icon: 'undo', onSelect: ask },
                      { label: phone ? 'Share' : 'Save a copy', icon: 'share', onSelect: run(() => files.exportFile(path, b.name)) },
                    ])}
                  />
                </li>
              );
            })}
          </ul>
        </Section>
      )}
    </>
  );
}

export function SafetyCopies({ restore }: { restore: Restore }) {
  const { platform, store } = useSession();
  const { merges } = useSyncStatus();
  const [copies, setCopies] = useState<SafetyCopy[]>([]);
  useEffect(() => {
    let current = true;
    listCopies(platform).then((c) => current && setCopies(c), report);
    return () => {
      current = false;
    };
  }, [platform, store, merges]);
  if (copies.length === 0) return null;
  return (
    <Section title="Copies from before syncing" count={copies.length}>
      <ul className="divide-y divide-line rounded-card bg-card px-5 py-1">
        {copies.map((c) => (
          <li key={c.at} className="flex items-center gap-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{fullTime(c.at)}</span>
              <span className="block truncate text-sm text-on-surface-variant">{c.reason}</span>
            </span>
            <TextButton
              onClick={() =>
                restore({
                  title: 'Go back to this copy?', action: 'Go back', done: `Onespace is as it was on ${fullTime(c.at)}.`,
                  body: `Everything on this device goes back to ${fullTime(c.at)}. How things are now is kept as another copy, and syncing pauses until you start it again.`,
                  work: () => restoreCopy(platform, c),
                })
              }
            >
              Go back
            </TextButton>
          </li>
        ))}
      </ul>
    </Section>
  );
}

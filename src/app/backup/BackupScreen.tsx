import { useEffect, useState } from 'react';
import { version } from '../../../package.json';
import { countData, exportBackup, inspectBackup, type DataCounts } from '../../data/backup';
import { restoreBackup } from '../../data/restore';
import { messageOf } from '../messageOf';
import { flushAll, useData, useSession } from '../session';
import { Button, Dialog } from '../ui/overlays';
import { Section } from '../ui/parts';
import { describeCounts, formatSize } from './describe';
import { AutoBackups, SafetyCopies } from './KeptBackups';
import { ConflictLog, SyncSection } from './SyncSections';

const PICKED = 'cache/restore.zip';

interface Restoring {
  title: string;
  body: string;
  action: string;
  /** Shown when it worked. */
  done: string;
  work: () => Promise<unknown>;
  onCancel?: () => void;
}
/** Asks first, then replaces the data and reads everything again. */
export type Restore = (what: Restoring) => void;

type Step = { kind: 'busy'; label: string } | { kind: 'message'; title: string; body: string } | { kind: 'confirm'; what: Restoring };

export function BackupScreen() {
  const { platform, settings, sync, onRestored } = useSession();
  const data = useData();
  const [counts, setCounts] = useState<DataCounts | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const lastBackup = settings.get('last_backup_at');

  useEffect(() => {
    let current = true;
    void countData(platform).then((c) => current && setCounts(c));
    return () => {
      current = false;
    };
  }, [platform, data]);

  const fail = (title: string) => (error: unknown) => setStep({ kind: 'message', title, body: messageOf(error) });

  const backUp = async () => {
    setStep({ kind: 'busy', label: 'Backing up…' });
    await flushAll();
    const manifest = await sync.exclusively(() => exportBackup(platform, version));
    if (!manifest) return setStep(null);
    await settings.set('last_backup_at', manifest.createdAt);
    setStep({ kind: 'message', title: 'Backed up', body: `${describeCounts(manifest)} · ${formatSize(manifest.bytes)}` });
  };

  const restore = async ({ work, done }: Restoring) => {
    setStep({ kind: 'busy', label: 'Restoring…' });
    await flushAll();
    try {
      await sync.exclusively(work);
    } finally {
      // Right after, so that a merge waiting its turn finds syncing stopped.
      await onRestored();
    }
    setStep({ kind: 'message', title: 'Restored', body: done });
  };

  const pick = async () => {
    setStep({ kind: 'busy', label: 'Reading the backup…' });
    const { files } = platform;
    if (!(await files.importFile(PICKED, { title: 'Onespace backup', extensions: ['zip'] }))) return setStep(null);
    const manifest = await inspectBackup(platform, PICKED);
    const made = new Date(manifest.createdAt).toLocaleDateString(undefined, { dateStyle: 'long' });
    ask({
      title: 'Restore this backup?', action: 'Replace everything', done: `Now on this device: ${describeCounts(manifest)}`,
      body: `It's from ${made} (Onespace ${manifest.appVersion}) and has ${describeCounts(manifest)}. Everything in Onespace on this device will be replaced. Back up first if you might want today's data.`,
      work: () => restoreBackup(platform, PICKED).finally(() => files.remove(PICKED)),
      onCancel: () => void files.remove(PICKED),
    });
  };
  const ask: Restore = (what) => setStep({ kind: 'confirm', what });
  const cancel = (what: Restoring) => {
    setStep(null);
    what.onCancel?.();
  };

  return (
    <>
      <SyncSection />
      <ConflictLog />
      <SafetyCopies restore={ask} />
      <AutoBackups restore={ask} />
      <Section title="Backup and restore">
        <div className="space-y-2">
          <div className="rounded-card bg-card px-5 py-4">
            <h3 className="font-semibold">On this device</h3>
            <p className="mt-1 text-on-surface-variant">{counts ? describeCounts(counts) : 'Counting…'}</p>
          </div>
          <Action
            title="Save a backup file"
            description="One file with all your notes, reminders, projects, countdowns, upkeep, photos and settings."
            note={lastBackup ? `Last saved ${new Date(lastBackup).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : null}
            onClick={() => void backUp().catch(fail('Backup failed'))}
          />
          <Action
            title="Restore from a backup file"
            description="Replaces everything on this device, also with files from the Android app. To combine devices, use Sync instead."
            onClick={() => void pick().catch(fail("Can't restore that file"))}
          />
        </div>
      </Section>

      {step?.kind === 'busy' && <Dialog key="busy" title={step.label} />}
      {step?.kind === 'message' && (
        <Dialog key="message" title={step.title} onClose={() => setStep(null)} actions={<Button onClick={() => setStep(null)}>OK</Button>}>
          <p>{step.body}</p>
        </Dialog>
      )}
      {step?.kind === 'confirm' && (
        <Dialog
          key="confirm"
          title={step.what.title}
          onClose={() => cancel(step.what)}
          actions={
            <>
              <Button onClick={() => cancel(step.what)}>Cancel</Button>
              <Button kind="danger" onClick={() => void restore(step.what).catch(fail("That couldn't be restored"))}>
                {step.what.action}
              </Button>
            </>
          }
        >
          <p>{step.what.body}</p>
        </Dialog>
      )}
    </>
  );
}

function Action({ title, description, note, onClick }: { title: string; description: string; note?: string | null; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="block w-full cursor-pointer rounded-card bg-card px-5 py-4 text-left hover:bg-card-hover">
      <span className="block font-semibold">{title}</span>
      <span className="mt-1 block text-on-surface-variant">{description}</span>
      {note && <span className="mt-1 block text-sm text-on-surface-variant">{note}</span>}
    </button>
  );
}

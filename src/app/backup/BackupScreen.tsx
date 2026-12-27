import { useEffect, useState } from 'react';
import { version } from '../../../package.json';
import { countData, exportBackup, inspectBackup, type DataCounts } from '../../data/backup';
import { decryptBackup, ENCRYPTED_EXTENSION, isEncryptedBackup } from '../../data/backupCrypto';
import { restoreBackup } from '../../data/restore';
import { messageOf } from '../messageOf';
import { flushAll, useData, useSession } from '../session';
import { Button, Dialog } from '../ui/overlays';
import { Form, Section, TextInput, Toggle } from '../ui/parts';
import { describeCounts, formatSize } from './describe';
import { AutoBackups, SafetyCopies } from './KeptBackups';
import { ConflictLog, SyncSection } from './SyncSections';

const PICKED = 'cache/restore.zip';
/** A picked encrypted backup, once decrypted. */
const OPENED = 'cache/restore-opened.zip';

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

type Step =
  | { kind: 'busy'; label: string }
  | { kind: 'message'; title: string; body: string }
  | { kind: 'confirm'; what: Restoring }
  | { kind: 'password'; purpose: 'backup' | 'restore' };

export function BackupScreen() {
  const { platform, settings, sync, onRestored } = useSession();
  const data = useData();
  const [counts, setCounts] = useState<DataCounts | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [encrypt, setEncrypt] = useState(false);
  const lastBackup = settings.get('last_backup_at');

  useEffect(() => {
    let current = true;
    void countData(platform).then((c) => current && setCounts(c));
    return () => {
      current = false;
    };
  }, [platform, data]);

  const fail = (title: string) => (error: unknown) => setStep({ kind: 'message', title, body: messageOf(error) });

  const backUp = async (password: string | null) => {
    setStep({ kind: 'busy', label: password ? 'Backing up and encrypting…' : 'Backing up…' });
    await flushAll();
    const manifest = await sync.exclusively(() => exportBackup(platform, version, new Date(), password));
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
    if (!(await files.importFile(PICKED, { title: 'Onespace backup', extensions: ['zip', ENCRYPTED_EXTENSION] }))) return setStep(null);
    if (await isEncryptedBackup(files, PICKED)) return setStep({ kind: 'password', purpose: 'restore' });
    await confirmRestore(PICKED);
  };
  const openEncrypted = async (password: string) => {
    const { files } = platform;
    setStep({ kind: 'busy', label: 'Decrypting the backup…' });
    try {
      await decryptBackup(files, PICKED, OPENED, password);
    } finally {
      await files.remove(PICKED);
    }
    await confirmRestore(OPENED);
  };
  const confirmRestore = async (path: string) => {
    const { files } = platform;
    const manifest = await inspectBackup(platform, path).catch(async (error: unknown) => {
      await files.remove(path);
      throw error;
    });
    const made = new Date(manifest.createdAt).toLocaleDateString(undefined, { dateStyle: 'long' });
    ask({
      title: 'Restore this backup?', action: 'Replace everything', done: `Now on this device: ${describeCounts(manifest)}`,
      body: `It's from ${made} (Onespace ${manifest.appVersion}) and has ${describeCounts(manifest)}. Everything in Onespace on this device will be replaced. Back up first if you might want today's data.`,
      work: () => restoreBackup(platform, path).finally(() => files.remove(path)),
      onCancel: () => void files.remove(path),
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
            onClick={() => (encrypt ? setStep({ kind: 'password', purpose: 'backup' }) : void backUp(null).catch(fail('Backup failed')))}
          />
          <div className="rounded-card bg-card py-1">
            <Toggle
              label="Encrypt backup with password" detail="Only this app can restore it, and only with the password. The Android app 1.39 can’t read encrypted backups."
              value={encrypt} onChange={setEncrypt}
            />
          </div>
          <Action
            title="Restore from a backup file"
            description="Replaces everything on this device, also with files from the Android app. To combine devices, use Sync instead."
            onClick={() => void pick().catch(fail("Can't restore that file"))}
          />
        </div>
      </Section>

      {step?.kind === 'password' && (
        <PasswordDialog
          confirm={step.purpose === 'backup'}
          onClose={() => {
            if (step.purpose === 'restore') void platform.files.remove(PICKED);
            setStep(null);
          }}
          onDone={(password) =>
            step.purpose === 'backup'
              ? void backUp(password).catch(fail('Backup failed'))
              : void openEncrypted(password).catch(fail("Can't restore that file"))
          }
        />
      )}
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

function PasswordDialog({ confirm, onClose, onDone }: { confirm: boolean; onClose: () => void; onDone: (password: string) => void }) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const short = confirm && password.length < 8;
  const ready = password !== '' && !short && (!confirm || password === again);
  return (
    <Dialog
      title={confirm ? 'Encrypt the backup' : 'This backup is encrypted'}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="filled" disabled={!ready} onClick={() => onDone(password)}>{confirm ? 'Save backup' : 'Open'}</Button>
        </>
      }
    >
      <p>{confirm ? 'At least 8 characters. Without it the backup can’t be restored: Onespace keeps no copy.' : 'Enter the password it was saved with.'}</p>
      <Form>
        <TextInput label="Password" value={password} secret autoFocus onChange={setPassword} />
        {confirm && <TextInput label="Same password again" value={again} secret onChange={setAgain} />}
      </Form>
      {confirm && again !== '' && password !== again && <p className="text-error">The two passwords differ.</p>}
    </Dialog>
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

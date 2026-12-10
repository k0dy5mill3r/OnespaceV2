import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { formatDate, formatTime, relativeTime } from '../../data/dates';
import type { CloudId } from '../../data/device';
import { canSignIn, CLOUD_IDS, cloudName } from '../../data/sync/auth';
import { readLog, swapVersions, type LogEntry } from '../../data/sync/engine';
import { deviceName, type SourceStatus } from '../../data/sync/service';
import { messageOf } from '../messageOf';
import { useNow, useSession } from '../session';
import { confirm, menuButton, report, run, show, toast } from '../ui/host';
import { Icon, type IconName } from '../ui/Icon';
import { Button, Dialog, IconButton } from '../ui/overlays';
import { Form, Section, TextButton, TextInput, Tile, Toggle } from '../ui/parts';

/** This device's own choices, which don't sync. */
export const useDevice = () => {
  const { device } = useSession();
  return useSyncExternalStore(device.subscribe, device.get);
};
export const useSyncStatus = () => {
  const { sync } = useSession();
  return useSyncExternalStore(sync.subscribe, sync.get);
};

export const fullTime = (at: number): string => `${formatDate(at)}, ${formatTime(at)}`;
const ago = (at: number, now: number) => relativeTime(at, now).replace('Just', 'just');

export const Card = ({ children }: { children: ReactNode }) => <div className="rounded-card bg-card px-5 py-3 [&_.field]:bg-raised">{children}</div>;

interface RowProps {
  icon: IconName;
  title: string;
  detail: string;
  problem?: string | null | undefined;
  children: ReactNode;
}
export const Row = ({ icon, title, detail, problem, children }: RowProps) => (
  <div className="flex items-center gap-3 py-2">
    <Tile>
      <Icon name={icon} />
    </Tile>
    <span className="min-w-0 flex-1">
      <span className="block truncate font-medium">{title}</span>
      <span className={`block text-sm [overflow-wrap:anywhere] ${problem ? 'text-error' : 'text-on-surface-variant'}`}>{problem || detail}</span>
    </span>
    {children}
  </div>
);

function AddDevice({ close }: { close: () => void }) {
  const { sync } = useSession();
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const add = () => {
    setBusy(true);
    setProblem('');
    sync.addPeer(address, code).then(
      (peer) => {
        close();
        toast(`Connected to ${peer.name}`);
      },
      (error: unknown) => {
        setBusy(false);
        setProblem(messageOf(error));
      },
    );
  };
  return (
    <Dialog
      title="Connect to a computer" onClose={close}
      actions={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button kind="filled" disabled={busy || !address.trim() || !code.trim()} onClick={add}>
            {busy ? 'Connecting…' : 'Connect'}
          </Button>
        </>
      }
    >
      <p>On that computer, open Onespace's settings and turn on “Let other devices connect”. It then shows its address and pairing code.</p>
      <Form>
        <TextInput label="Address" value={address} autoFocus placeholder="192.168.1.20" onChange={setAddress} />
        <TextInput label="Pairing code" value={code} onChange={setCode} />
      </Form>
      {problem && (
        <p role="alert" className="text-error">
          {problem}
        </p>
      )}
    </Dialog>
  );
}

function SignIn({ service, close }: { service: CloudId; close: () => void }) {
  const { sync } = useSession();
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(1);
  useEffect(() => {
    const stop = new AbortController();
    sync.addCloud(service, stop.signal).then(
      (done) => {
        if (stop.signal.aborted) return;
        close();
        if (done) toast(`Connected to ${cloudName(service)}`);
      },
      (error: unknown) => !stop.signal.aborted && setProblem(messageOf(error)),
    );
    return () => stop.abort();
  }, [sync, service, close, tries]);
  return (
    <Dialog
      title={`Connect to ${cloudName(service)}`} onClose={close}
      actions={
        <>
          <Button onClick={close}>Cancel</Button>
          {problem && (
            <Button
              kind="filled"
              onClick={() => {
                setProblem('');
                setTries(tries + 1);
              }}
            >
              Try again
            </Button>
          )}
        </>
      }
    >
      {problem ? (
        <p role="alert" className="text-error [overflow-wrap:anywhere]">
          {problem}
        </p>
      ) : (
        <p role="status">Sign in on the page that opens, then come back here. Onespace can only see the files it puts there itself.</p>
      )}
    </Dialog>
  );
}

export function SyncSection() {
  const { platform, device, sync } = useSession();
  const { folder, clouds, peers: devices, paused, serve, name: savedName } = useDevice();
  const status = useSyncStatus();
  const now = useNow();
  const [name, setName] = useState(savedName);
  const { cloud, folders, peers } = platform;
  if (!cloud && !folders && !peers) {
    return (
      <Section title="Sync">
        <p className="text-on-surface-variant">Syncing works in the Windows, Mac and phone apps, not in a browser.</p>
      </Section>
    );
  }
  const on = sync.isOn();
  const stateOf = (s: SourceStatus | undefined) => ({ detail: s?.waiting || (s?.at ? `Synced ${ago(s.at, now)}` : 'Not synced yet'), problem: s?.problem });
  const pickFolder = run(async () => {
    const picked = await folders!.pick('Folder to sync through');
    if (picked) await sync.setFolder(picked);
  });
  const summary = () => {
    if (paused) return 'Paused, because a backup was restored.';
    if (status.running) return 'Syncing…';
    if (!on && !serve.on) return "This device isn't syncing yet.";
    if (!on) return status.lastAt ? `Another device synced ${ago(status.lastAt, now)}.` : 'Waiting for other devices to connect.';
    if (Object.values(status.sources).some((s) => s.problem)) return "Not everything synced. It's tried again every minute.";
    if (status.held) return 'Changes are waiting until the open window is closed.';
    return status.lastAt ? `Last synced ${ago(status.lastAt, now)}.` : 'Not synced yet.';
  };

  return (
    <Section title="Sync" action={on && !paused && <Button kind="soft" disabled={status.running} onClick={run(sync.syncNow)}>Sync now</Button>}>
      <p role="status" className="text-on-surface-variant">
        {summary()}
      </p>
      <div className="mt-3 space-y-2">
        {paused && (
          <Card>
            <p className="py-1">Your other devices still have newer changes. If you sync again, those are merged with what you restored, so some of what you went back from returns.</p>
            <div className="-ml-5">
              <Button onClick={run(sync.resume)}>Sync again</Button>
            </div>
          </Card>
        )}
        {cloud && (
          <Card>
            {CLOUD_IDS.map((service) => {
              const label = cloudName(service);
              const config = clouds.find((c) => c.service === service);
              const connect = () => show((close) => <SignIn service={service} close={close} />);
              if (config) {
                const { detail, problem } = stateOf(status.sources[service]);
                return (
                  <Row key={service} icon="cloud" title={label} detail={[config.account, detail].filter(Boolean).join(' · ')} problem={problem}>
                    <IconButton
                      icon="more" label={`${label} actions`}
                      onClick={menuButton(() => [
                        { label: 'Sign in again', icon: 'repeat', onSelect: connect },
                        { label: 'Stop syncing with it', icon: 'close', onSelect: run(() => sync.removeCloud(service)) },
                      ])}
                    />
                  </Row>
                );
              }
              const ready = canSignIn(platform, service);
              return (
                <Row key={service} icon="cloud" title={label} detail={ready ? 'Sign in with the same account on each device.' : 'This copy of Onespace was built without a client ID for it.'}>
                  {ready && <Button kind="soft" onClick={connect}>Connect</Button>}
                </Row>
              );
            })}
          </Card>
        )}
        {folders && (
          <Card>
            <Row icon="folder" title={folder?.name ?? 'Synced folder'} {...(folder ? stateOf(status.sources.folder) : { detail: 'Choose the same OneDrive, iCloud Drive or Syncthing folder on each device.' })}>
              {folder ? (
                <IconButton
                  icon="more" label="Synced folder actions"
                  onClick={menuButton(() => [
                    { label: 'Choose another folder', icon: 'folder', onSelect: pickFolder },
                    { label: 'Stop syncing with it', icon: 'close', onSelect: run(() => sync.setFolder(null)) },
                  ])}
                />
              ) : (
                <Button kind="soft" onClick={pickFolder}>Choose</Button>
              )}
            </Row>
          </Card>
        )}
        {peers && (
          <Card>
            {devices.map((p) => (
              <Row key={p.id} icon="repeat" title={p.name} {...stateOf(status.sources[p.id])}>
                <IconButton icon="more" label={`Actions for ${p.name}`} onClick={menuButton(() => [{ label: 'Disconnect', icon: 'close', onSelect: run(() => sync.removePeer(p.id)) }])} />
              </Row>
            ))}
            <Row icon="link" title={devices.length > 0 ? 'Another computer' : 'Directly with a computer'} detail="Over the same network or Tailscale, without cloud storage.">
              <Button kind="soft" onClick={() => show((close) => <AddDevice close={close} />)}>Connect</Button>
            </Row>
            {peers.serve && (
              <div className="py-2">
                <Toggle label="Let other devices connect" detail="With the pairing code, while Onespace runs on this computer." value={serve.on} onChange={(next) => void sync.serve(next).catch(report)} />
              </div>
            )}
            {peers.serve && serve.on && !paused && (
              <div className="pb-2">
                {status.serveProblem && (
                  <p role="alert" className="text-error">
                    {status.serveProblem}
                  </p>
                )}
                <dl className="grid grid-cols-[auto_1fr_auto] items-baseline gap-x-5 gap-y-1 select-text">
                  <dt className="text-on-surface-variant">Address</dt>
                  <dd className="col-span-2 font-medium">
                    {status.addresses.map((a) => (
                      <span key={a} className="block">
                        {a}
                      </span>
                    ))}
                  </dd>
                  <dt className="text-on-surface-variant">Pairing code</dt>
                  <dd className="font-medium">{serve.code}</dd>
                  <dd>
                    <TextButton
                      onClick={() => confirm({ title: 'Change the pairing code?', body: 'Devices that use the current code stop syncing with this one until you connect them again.', action: 'Change code', onConfirm: sync.changeCode })}
                    >
                      Change
                    </TextButton>
                  </dd>
                </dl>
              </div>
            )}
          </Card>
        )}
        <Card>
          <div className="py-1">
            <TextInput
              label="This device's name" value={name} placeholder={deviceName(platform, device)}
              onChange={(next) => {
                setName(next);
                device.set({ name: next }).catch(report);
              }}
            />
          </div>
        </Card>
      </div>
    </Section>
  );
}

// ---------- What merging decided

const KINDS: Record<string, string> = {
  pages: 'Note', blocks: 'Note text', reminder_lists: 'List', projects: 'Project', reminders: 'Reminder', reminder_photos: 'Photo', project_expenses: 'Expense', project_photos: 'Photo',
  project_ideas: 'Idea', countdowns: 'Countdown', assets: 'Upkeep item', upkeep_tasks: 'Upkeep task', upkeep_logs: 'Upkeep log',
};
const fieldName = (column: string) => column.replace(/(At|Id|Index|Cents)$/, '').replace(/^is(?=[A-Z])/, '').replace(/([A-Z])/g, ' $1').trim().toLowerCase();

/** Values people can read; references and codes are left out. */
function valueText(column: string, value: string | number | null): string {
  if (value === null || value === '') return 'empty';
  if (typeof value === 'number') return value > 1e11 ? fullTime(value) : '';
  if (column.endsWith('Id') || /^[[{]/.test(value)) return '';
  return `“${value.length > 80 ? `${value.slice(0, 80)}…` : value}”`;
}

function describe({ kind, detail }: LogEntry): string {
  if (kind === 'revived') return 'Deleted on one device but changed on another, so it was kept.';
  if (kind === 'both') return 'Changed on both at once, so both versions were kept.';
  const lost = Object.entries(JSON.parse(detail) as Record<string, string | number | null>);
  return `The other version has ${lost.map(([column, value]) => [fieldName(column), valueText(column, value)].filter(Boolean).join(' ')).join(', ')}.`;
}

export function ConflictLog() {
  const { store } = useSession();
  const { merges } = useSyncStatus();
  const now = useNow();
  const [log, setLog] = useState<LogEntry[]>([]);
  const [swaps, setSwaps] = useState(0);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let current = true;
    readLog(store).then((entries) => current && setLog(entries), report);
    return () => {
      current = false;
    };
  }, [store, merges, swaps]);
  if (log.length === 0) return null;
  const swap = (entry: LogEntry) =>
    run(async () => {
      toast((await swapVersions(store, entry)) ? 'Switched to the other version' : "It's been deleted since");
      setSwaps((n) => n + 1);
    });
  return (
    <Section title="Changed on two devices" count={log.length} action={log.length > 4 && <TextButton onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all'}</TextButton>}>
      <ul className="divide-y divide-line rounded-card bg-card px-5 py-1">
        {log.slice(0, all ? undefined : 4).map((entry) => (
          <li key={entry.id} className="flex items-center gap-3 py-3">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="block font-medium">{entry.title || 'Untitled'}</span>
              <span className="block text-sm text-on-surface-variant">
                {KINDS[entry.tbl] ?? 'Item'}, {ago(entry.at, now)}. {describe(entry)}
              </span>
            </span>
            {entry.kind === 'fields' && <Button kind="soft" onClick={swap(entry)}>Use it</Button>}
          </li>
        ))}
      </ul>
    </Section>
  );
}

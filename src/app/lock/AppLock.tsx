import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { flushAll, useSession } from '../session';
import { report } from '../ui/host';
import { Button } from '../ui/overlays';
import { nextLockState, startState, type LockEvent, type LockState } from './autoLock';
import { verifyPin, waitAfter } from './pin';

/**
 * Shows `children` (everything with notes, reminders and the calendar in it) only while unlocked: when locked they aren't
 * mounted at all. Also covers the window while it's in the background or out of focus, if the person chose that.
 */
export function AppLock({ children }: { children: ReactNode }) {
  const { device, platform } = useSession();
  const lock = useSyncExternalStore(device.subscribe, () => device.get().lock);
  const active = lock.on && lock.pin !== '';
  const [state, setState] = useState<LockState>(() => startState(active, Date.now()));
  const current = useRef(state);
  const after = useRef(lock.after);
  after.current = lock.after;

  const send = useCallback((kind: LockEvent['kind']) => {
    const before = current.current;
    const next = nextLockState(before, { kind, at: Date.now() }, after.current);
    if (next === before) return;
    current.current = next;
    // Unsaved typing is saved before the editor goes away.
    if (next.locked && !before.locked) void flushAll().catch(report).finally(() => setState(current.current));
    else setState(next);
  }, []);

  useEffect(() => {
    if (!active) return;
    // Turned on just now, or Onespace just opened: idle time counts from here.
    send('activity');
    const visibility = () => send(document.visibilityState === 'hidden' ? 'hidden' : 'shown');
    const activity = () => send('activity');
    const tick = setInterval(() => send('tick'), 10_000);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pointerdown', activity, { capture: true, passive: true });
    window.addEventListener('keydown', activity, { capture: true, passive: true });
    return () => {
      clearInterval(tick);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pointerdown', activity, { capture: true });
      window.removeEventListener('keydown', activity, { capture: true });
    };
  }, [active, send]);

  const covered = usePrivacyCover(lock.hideScreen);
  useEffect(() => {
    platform.protectScreen?.(lock.hideScreen).catch(report);
  }, [platform, lock.hideScreen]);

  const locked = active && state.locked;
  return (
    <>
      {locked ? <LockScreen pin={lock.pin} biometric={lock.biometric} onUnlock={() => send('unlock')} /> : children}
      {covered && !locked && <div aria-hidden className="fixed inset-0 z-[2147483647] bg-surface" />}
    </>
  );
}

/** True while the window is in the background or, on computers, out of focus. */
function usePrivacyCover(on: boolean): boolean {
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    if (!on) return;
    const cover = () => setCovered(true);
    const uncover = () => setCovered(document.visibilityState === 'hidden');
    const visibility = () => (document.visibilityState === 'hidden' ? cover() : uncover());
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', cover);
    window.addEventListener('pagehide', cover);
    window.addEventListener('focus', uncover);
    window.addEventListener('pageshow', uncover);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', cover);
      window.removeEventListener('pagehide', cover);
      window.removeEventListener('focus', uncover);
      window.removeEventListener('pageshow', uncover);
    };
  }, [on]);
  return on && covered;
}

function LockScreen({ pin: verifier, biometric, onUnlock }: { pin: string; biometric: boolean; onUnlock: () => void }) {
  const { platform } = useSession();
  const [pin, setPin] = useState('');
  const [problem, setProblem] = useState('');
  const [failures, setFailures] = useState(0);
  const [waitUntil, setWaitUntil] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [checking, setChecking] = useState(false);
  const canBiometric = biometric && platform.biometric !== null;
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);

  const tryBiometric = useCallback(async () => {
    if (!platform.biometric || !(await platform.biometric.available())) return;
    if (await platform.biometric.verify('Unlock your notes')) onUnlock();
  }, [platform, onUnlock]);

  // Asked when the window comes to the front, never while it's hidden in the tray or the background.
  useEffect(() => {
    if (!canBiometric) return;
    const ask = () => document.visibilityState === 'visible' && void tryBiometric().catch(report);
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => document.removeEventListener('visibilitychange', ask);
  }, [canBiometric, tryBiometric]);

  useEffect(() => {
    if (waitUntil <= now) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waitUntil, now]);
  const waiting = Math.ceil(Math.max(0, waitUntil - now) / 1000);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (waiting > 0 || checking) return;
    setChecking(true);
    try {
      if (await verifyPin(pin, verifier)) return onUnlock();
      const count = failures + 1;
      setFailures(count);
      setWaitUntil(Date.now() + waitAfter(count));
      setNow(Date.now());
      setPin('');
      setProblem('That PIN isn’t right.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <main className="fixed inset-0 z-[2147483646] flex items-center justify-center bg-surface p-6">
      <form onSubmit={(e) => void submit(e)} className="w-full max-w-xs space-y-4 rounded-card bg-card p-6 text-center">
        <h1 className="text-[22px] font-semibold">Onespace is locked</h1>
        <label className="block">
          <span className="sr-only">PIN</span>
          <input
            className="field text-center text-2xl tracking-[0.4em]"
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            ref={field}
            value={pin}
            disabled={waiting > 0}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        <p role="status" className="min-h-5 text-sm text-error">
          {waiting > 0 ? `Too many tries. Wait ${waiting} s.` : problem}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          {canBiometric && <Button onClick={() => void tryBiometric().catch(report)}>{platform.os === 'windows' ? 'Windows Hello' : 'Fingerprint or face'}</Button>}
          <Button kind="filled" type="submit" disabled={pin.length < 4 || waiting > 0 || checking}>
            Unlock
          </Button>
        </div>
      </form>
    </main>
  );
}

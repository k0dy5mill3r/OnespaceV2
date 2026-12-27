import { useEffect, useState, useSyncExternalStore } from 'react';
import type { LockAfter, LockConfig } from '../../data/device';
import { hashPin, isPin } from '../lock/pin';
import { useSession } from '../session';
import { report, run } from '../ui/host';
import { Button, Dialog } from '../ui/overlays';
import { Choices, Form, Section, TextInput, Toggle } from '../ui/parts';

const AFTER = [['0', 'In background'], ['1', '1 min'], ['5', '5 min'], ['15', '15 min']] as const;

/** Settings → Security & Privacy: the app lock and hiding the screen. Both belong to this device only. */
export function SecuritySection() {
  const { device, platform } = useSession();
  const lock = useSyncExternalStore(device.subscribe, () => device.get().lock);
  const [settingPin, setSettingPin] = useState(false);
  const [canBiometric, setCanBiometric] = useState(false);
  useEffect(() => {
    platform.biometric?.available().then(setCanBiometric, report);
  }, [platform]);
  const change = (changes: Partial<LockConfig>) => void device.set({ lock: { ...device.get().lock, ...changes } }).catch(report);
  const on = lock.on && lock.pin !== '';

  return (
    <Section title="Security & Privacy">
      <div className="space-y-2">
        <Toggle
          label="App lock" detail="Asks for a PIN when Onespace opens and after it has been away."
          value={on} onChange={(next) => (next ? setSettingPin(true) : change({ on: false, pin: '' }))}
        />
        {on && (
          <>
            <div className="-ml-5">
              <Button onClick={() => setSettingPin(true)}>Change PIN</Button>
            </div>
            {platform.biometric && canBiometric && (
              <Toggle
                label={platform.os === 'windows' ? 'Unlock with Windows Hello' : 'Unlock with fingerprint or face'} detail="The PIN still works."
                value={lock.biometric} onChange={(biometric) => change({ biometric })}
              />
            )}
            <p className="pt-2 font-semibold">Lock automatically</p>
            <Choices label="Lock automatically" value={String(lock.after) as `${LockAfter}`} options={AFTER} onChange={(after) => change({ after: Number(after) as LockAfter })} />
          </>
        )}
        <Toggle
          label="Hide screen in app switcher / block screenshots"
          detail={platform.protectScreen ? 'Covers Onespace while it’s in the background or out of focus, and keeps it out of screenshots.' : 'Covers Onespace while it’s in the background or out of focus.'}
          value={lock.hideScreen} onChange={(hideScreen) => change({ hideScreen })}
        />
      </div>
      {settingPin && (
        <PinDialog
          onClose={() => setSettingPin(false)}
          onSave={async (pin) => {
            const verifier = await hashPin(pin);
            const first = !on;
            await device.set({ lock: { ...device.get().lock, on: true, pin: verifier, ...(first ? { hideScreen: true } : {}) } });
            setSettingPin(false);
          }}
        />
      )}
    </Section>
  );
}

function PinDialog({ onClose, onSave }: { onClose: () => void; onSave: (pin: string) => Promise<void> }) {
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const digits = (set: (v: string) => void) => (v: string) => set(v.replace(/\D/g, '').slice(0, 6));
  const ready = isPin(pin) && pin === again;
  return (
    <Dialog
      title="Set a PIN"
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="filled" disabled={!ready} onClick={run(() => onSave(pin))}>Save</Button>
        </>
      }
    >
      <p>4 to 6 digits. It stays on this device, and only a salted hash of it is kept.</p>
      <Form>
        <TextInput label="PIN" value={pin} secret inputMode="numeric" autoFocus onChange={digits(setPin)} />
        <TextInput label="Same PIN again" value={again} secret inputMode="numeric" onChange={digits(setAgain)} />
      </Form>
      {again.length >= pin.length && pin.length >= 4 && pin !== again && <p className="text-error">The two PINs differ.</p>}
    </Dialog>
  );
}

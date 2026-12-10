import { useState } from 'react';
import { runDeviceCheck, type CheckResult } from './deviceCheck';
import { usePlatform } from './PlatformContext';
import { Button } from './ui/overlays';

export function DeviceCheckPanel() {
  const platform = usePlatform();
  const [results, setResults] = useState<CheckResult[] | 'running' | null>(null);

  if (results === null) {
    return (
      <Button
        onClick={() => {
          setResults('running');
          void runDeviceCheck(platform).then(setResults);
        }}
      >
        Check this device
      </Button>
    );
  }
  return (
    <section aria-live="polite" aria-busy={results === 'running'}>
      <h2 className="font-semibold">
        Device check: {platform.os} ({platform.kind})
      </h2>
      {results === 'running' ? (
        <p className="mt-2 text-on-surface-variant">Checking…</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {results.map((r) => (
            <li key={r.name} className="rounded-[22px] bg-card px-5 py-3">
              <div className="flex justify-between gap-4 font-medium">
                <span>{r.name}</span>
                <span className={r.ok ? 'text-primary' : 'text-error'}>{r.ok ? 'OK' : 'Failed'}</span>
              </div>
              <p className="text-sm text-on-surface-variant">{r.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

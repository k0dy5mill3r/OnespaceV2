import type { Session } from './session';
import { report } from './ui/host';

let asked = false;

/** Asks to show notifications the first time there's something to be reminded of, and at most once per start. */
export function askForAlerts({ platform, syncAlerts }: Session): void {
  if (asked) return;
  asked = true;
  const { notifications } = platform;
  void (async () => {
    if ((await notifications.permission()) === 'prompt' && (await notifications.requestPermission()) === 'granted') syncAlerts();
  })().catch(report);
}

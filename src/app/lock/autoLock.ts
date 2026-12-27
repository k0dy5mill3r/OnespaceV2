import type { LockAfter } from '../../data/device';

/** When the app lock closes, apart from React so it can be tested. Times are milliseconds. */
export interface LockState {
  locked: boolean;
  /** When Onespace went into the background; null while it's in front. */
  hiddenAt: number | null;
  /** The last touch, click or key. */
  activeAt: number;
}

export type LockEvent =
  | { kind: 'hidden' | 'shown' | 'activity' | 'tick' | 'unlock' | 'lock'; at: number };

export const startState = (locked: boolean, at: number): LockState => ({ locked, hiddenAt: null, activeAt: at });

const MINUTE = 60_000;

export function nextLockState(state: LockState, event: LockEvent, after: LockAfter): LockState {
  const { at } = event;
  const limit = after * MINUTE;
  switch (event.kind) {
    case 'lock':
      return { ...state, locked: true };
    case 'unlock':
      return { locked: false, hiddenAt: null, activeAt: at };
    case 'hidden':
      if (state.hiddenAt !== null) return state;
      return { ...state, locked: state.locked || after === 0, hiddenAt: at };
    case 'shown':
      return { locked: state.locked || (state.hiddenAt !== null && at - state.hiddenAt >= limit), hiddenAt: null, activeAt: at };
    case 'activity':
      return state.locked ? state : { ...state, activeAt: at };
    case 'tick': {
      if (state.locked || after === 0) return state;
      const since = state.hiddenAt ?? state.activeAt;
      return at - since >= limit ? { ...state, locked: true } : state;
    }
  }
}

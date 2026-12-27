import { describe, expect, it } from 'vitest';
import type { LockAfter } from '../../data/device';
import { nextLockState, startState, type LockEvent, type LockState } from './autoLock';

const MIN = 60_000;
const run = (after: LockAfter, events: [LockEvent['kind'], number][], start = startState(false, 0)): LockState =>
  events.reduce((s, [kind, at]) => nextLockState(s, { kind, at }, after), start);

describe('auto-lock', () => {
  it('starts locked when the lock is on, and unlocks', () => {
    expect(startState(true, 0).locked).toBe(true);
    expect(run(5, [['unlock', 10]], startState(true, 0))).toEqual({ locked: false, hiddenAt: null, activeAt: 10 });
  });

  it('locks at once in the background when set to', () => {
    expect(run(0, [['hidden', 1]]).locked).toBe(true);
    // Never for being idle in front.
    expect(run(0, [['tick', 60 * MIN]]).locked).toBe(false);
  });

  it('locks after the time away, not before', () => {
    expect(run(1, [['hidden', 0], ['shown', MIN - 1]]).locked).toBe(false);
    expect(run(1, [['hidden', 0], ['shown', MIN]]).locked).toBe(true);
    expect(run(5, [['hidden', 0], ['tick', 5 * MIN]]).locked).toBe(true);
    // A second "hidden" doesn't restart the clock.
    expect(run(5, [['hidden', 0], ['hidden', 4 * MIN], ['shown', 5 * MIN]]).locked).toBe(true);
  });

  it('locks after the time without a touch or key', () => {
    expect(run(15, [['activity', 10 * MIN], ['tick', 24 * MIN]]).locked).toBe(false);
    expect(run(15, [['activity', 10 * MIN], ['tick', 25 * MIN]]).locked).toBe(true);
  });

  it('ignores activity while locked, and stays locked until unlocked', () => {
    const locked = run(1, [['lock', 0], ['activity', 1], ['shown', 2], ['tick', 3]]);
    expect(locked.locked).toBe(true);
    expect(run(1, [['unlock', 4], ['tick', 5]], locked).locked).toBe(false);
  });
});

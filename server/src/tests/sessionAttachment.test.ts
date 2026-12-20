import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  createAttachWatchdog,
  isAttachedSocket,
  isCurrentAttachAttempt,
  type AttachWatchdogTimers,
} from '../../../client/src/lib/sessionAttachment.ts';

class FakeTimers implements AttachWatchdogTimers {
  private now = 0;
  private nextId = 1;
  private tasks = new Map<number, { at: number; fn: () => void }>();

  setTimeout = (fn: () => void, ms: number) => {
    const id = this.nextId++;
    this.tasks.set(id, { at: this.now + ms, fn });
    return id;
  };
  clearTimeout = (handle: unknown) => {
    this.tasks.delete(handle as number);
  };
  count() {
    return this.tasks.size;
  }
  advance(ms: number) {
    const target = this.now + ms;
    for (;;) {
      let nextId: number | null = null;
      let nextAt = Infinity;
      for (const [id, t] of this.tasks.entries()) {
        if (t.at <= target && t.at < nextAt) {
          nextAt = t.at;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const task = this.tasks.get(nextId)!;
      this.tasks.delete(nextId);
      this.now = task.at;
      task.fn();
    }
    this.now = target;
  }
}

test('only a current attempt on its connected socket can acknowledge attachment', () => {
  assert.equal(isCurrentAttachAttempt(2, 2, 'new', true, 'new'), true);
  assert.equal(isCurrentAttachAttempt(1, 2, 'new', true, 'new'), false);
  assert.equal(isCurrentAttachAttempt(2, 2, 'old', true, 'new'), false);
  assert.equal(isCurrentAttachAttempt(2, 2, 'old', false, 'old'), false);
  assert.equal(isCurrentAttachAttempt(2, 2, undefined, true, undefined), false);
});

test('readiness requires attachment to the currently connected socket', () => {
  assert.equal(isAttachedSocket(null, true, 'new'), false);
  assert.equal(isAttachedSocket('old', true, 'new'), false);
  assert.equal(isAttachedSocket('new', false, 'new'), false);
  assert.equal(isAttachedSocket('new', true, 'new'), true);
});

test('lost session:attach ack retries twice and then forces a fresh reconnect', () => {
  const timers = new FakeTimers();
  const events: string[] = [];
  const watchdog = createAttachWatchdog({ ackTimeoutMs: 6000, maxRetriesBeforeReconnect: 2, timers });

  const armAttempt = () => {
    watchdog.arm(
      () => true,
      () => {
        events.push(`retry:${watchdog.getRetryCount()}`);
        armAttempt();
      },
      () => {
        events.push('force_reconnect');
      }
    );
  };

  armAttempt();
  timers.advance(5999);
  assert.deepEqual(events, []);

  timers.advance(1);
  assert.deepEqual(events, ['retry:1']);

  timers.advance(6000);
  assert.deepEqual(events, ['retry:1', 'retry:2']);

  timers.advance(6000);
  assert.deepEqual(events, ['retry:1', 'retry:2', 'force_reconnect']);
  assert.equal(timers.count(), 0);
});

test('attach watchdog cancels cleanly on ack/reset and skips stale attempts', () => {
  const timers = new FakeTimers();
  const events: string[] = [];
  const watchdog = createAttachWatchdog({ ackTimeoutMs: 6000, maxRetriesBeforeReconnect: 2, timers });

  watchdog.arm(() => true, () => events.push('retry'), () => events.push('force'));
  watchdog.reset();
  timers.advance(20_000);
  assert.deepEqual(events, []);
  assert.equal(timers.count(), 0);

  // Stale attempt predicate returns false -> never retries or reconnects
  watchdog.arm(() => false, () => events.push('retry'), () => events.push('force'));
  timers.advance(10_000);
  assert.deepEqual(events, []);
});

test('App wires attachment guards, watchdog recovery, and action gating', () => {
  const source = readFileSync(new URL('../../../client/src/App.tsx', import.meta.url), 'utf8');
  assert.equal((source.match(/!isCurrentAttachAttempt\(seq,/g) ?? []).length, 2);
  assert.equal((source.match(/attachWatchdogRef\.current\?\.arm\(/g) ?? []).length, 2);
  assert.ok(source.includes('!isAttachedSocket(attachedSocketIdRef.current, getSocket().connected, getSocket().id)'));
  assert.ok(source.includes('Connection confirmation timed out. Retrying…'));
  assert.ok(source.includes('!socket.connected || !socket.id'));
});

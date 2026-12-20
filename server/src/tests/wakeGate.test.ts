import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  startBackendReadinessProbe,
  type ReadinessProbeTimers,
} from '../../../client/src/lib/readinessProbe.ts';

interface FakeTask {
  id: number;
  at: number;
  intervalMs: number | null;
  fn: () => void;
}

class FakeClock implements ReadinessProbeTimers {
  private currentMs = 0;
  private nextId = 1;
  private tasks = new Map<number, FakeTask>();

  now = () => this.currentMs;

  setTimeout = (fn: () => void, ms: number) => {
    const id = this.nextId++;
    this.tasks.set(id, { id, at: this.currentMs + ms, intervalMs: null, fn });
    return id;
  };

  clearTimeout = (handle: unknown) => {
    this.tasks.delete(handle as number);
  };

  setInterval = (fn: () => void, ms: number) => {
    const id = this.nextId++;
    this.tasks.set(id, { id, at: this.currentMs + ms, intervalMs: ms, fn });
    return id;
  };

  clearInterval = (handle: unknown) => {
    this.tasks.delete(handle as number);
  };

  activeCount(): number {
    return this.tasks.size;
  }

  async advanceBy(ms: number): Promise<void> {
    const target = this.currentMs + ms;
    for (;;) {
      let next: FakeTask | null = null;
      for (const task of this.tasks.values()) {
        if (task.at <= target && (!next || task.at < next.at || (task.at === next.at && task.id < next.id))) {
          next = task;
        }
      }
      if (!next) break;
      this.currentMs = next.at;
      if (next.intervalMs === null) {
        this.tasks.delete(next.id);
      } else {
        next.at = this.currentMs + next.intervalMs;
      }
      next.fn();
      await flushMicrotasks();
    }
    this.currentMs = target;
    await flushMicrotasks();
  }
}

async function flushMicrotasks(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

test('App.tsx delegates readiness probing to startBackendReadinessProbe', () => {
  const source = readFileSync(new URL('../../../client/src/App.tsx', import.meta.url), 'utf8');
  assert.ok(source.includes('startBackendReadinessProbe('));
  assert.ok(source.includes('onReady:'));
  assert.ok(source.includes('onShow:'));
  assert.ok(source.includes('onDown:'));
});

test('fast 200 OK cancels showTimer and tickTimer so the wake overlay never appears late', async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  let elapsedTicks = 0;

  startBackendReadinessProbe(
    {
      hasSnapshot: () => false,
      onReady: () => events.push('ready'),
      onShow: () => events.push('show'),
      onElapsed: () => {
        elapsedTicks += 1;
      },
      onDown: () => events.push('down'),
    },
    {
      timers: clock,
      fetchImpl: (async () => ({ ok: true }) as Response) as typeof fetch,
    }
  );

  await flushMicrotasks();
  assert.deepEqual(events, ['ready']);
  assert.equal(clock.activeCount(), 0, 'all timers should be cleared immediately after fast 200 OK');

  // Advance well past the 1.2s show delay and multiple 1s ticks.
  await clock.advanceBy(5000);
  assert.deepEqual(events, ['ready']);
  assert.equal(elapsedTicks, 0);
  assert.equal(clock.activeCount(), 0);
});

test('slow 200 OK shows wake overlay at 1.2s, hides it on success, and stops ticking', async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  const elapsed: number[] = [];
  let resolveFetch!: (res: Response) => void;

  startBackendReadinessProbe(
    {
      hasSnapshot: () => false,
      onReady: () => events.push('ready'),
      onShow: () => events.push('show'),
      onElapsed: (sec) => elapsed.push(sec),
      onDown: () => events.push('down'),
    },
    {
      timers: clock,
      fetchImpl: (() =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })) as typeof fetch,
    }
  );

  await clock.advanceBy(1199);
  assert.deepEqual(events, []);
  await clock.advanceBy(1);
  assert.deepEqual(events, ['show']);
  assert.deepEqual(elapsed, [1]);

  await clock.advanceBy(300);
  resolveFetch({ ok: true } as Response);
  await flushMicrotasks();

  assert.deepEqual(events, ['show', 'ready']);
  assert.equal(clock.activeCount(), 0, 'tick and abort timers must stop once ready');

  await clock.advanceBy(5000);
  assert.deepEqual(elapsed, [1]);
  assert.deepEqual(events, ['show', 'ready']);
});

test('transient failure retries cleanly and clears timers on subsequent 200 OK', async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  let calls = 0;

  startBackendReadinessProbe(
    {
      hasSnapshot: () => false,
      onReady: () => events.push('ready'),
      onShow: () => events.push('show'),
      onElapsed: () => {},
      onDown: () => events.push('down'),
    },
    {
      timers: clock,
      fetchImpl: (async () => {
        calls += 1;
        if (calls === 1) throw new Error('network hiccup');
        return { ok: true } as Response;
      }) as typeof fetch,
    }
  );

  await flushMicrotasks();
  assert.equal(calls, 1);
  assert.deepEqual(events, []);

  // Retry delay for attempt 0 is 1200ms; wake overlay may show right around 1200ms,
  // then the second fetch resolves ok and clears every remaining timer.
  await clock.advanceBy(1200);
  assert.equal(calls, 2);
  assert.equal(events.at(-1), 'ready');
  assert.equal(clock.activeCount(), 0);
});

test('exhausted retries report down and clear lingering interval/timeout timers', async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  let elapsedTicks = 0;
  let calls = 0;

  startBackendReadinessProbe(
    {
      hasSnapshot: () => false,
      onReady: () => events.push('ready'),
      onShow: () => events.push('show'),
      onElapsed: () => {
        elapsedTicks += 1;
      },
      onDown: () => events.push('down'),
    },
    {
      timers: clock,
      maxAttempts: 2,
      retryDelayMs: () => 500,
      fetchImpl: (async () => {
        calls += 1;
        return { ok: false } as Response;
      }) as typeof fetch,
    }
  );

  await flushMicrotasks();
  assert.equal(calls, 1);
  await clock.advanceBy(500);
  assert.equal(calls, 2);
  assert.deepEqual(events, ['down']);
  assert.equal(clock.activeCount(), 0);

  const ticksAtDown = elapsedTicks;
  await clock.advanceBy(5000);
  assert.equal(elapsedTicks, ticksAtDown);
  assert.deepEqual(events, ['down']);
});

test('cancel aborts in-flight probe, clears all timers, and ignores late 200 OK', async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  let aborted = false;
  let resolveFetch!: (res: Response) => void;

  const cancel = startBackendReadinessProbe(
    {
      hasSnapshot: () => false,
      onReady: () => events.push('ready'),
      onShow: () => events.push('show'),
      onElapsed: () => events.push('tick'),
      onDown: () => events.push('down'),
    },
    {
      timers: clock,
      fetchImpl: ((_url: string, init?: RequestInit) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
        });
        return new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        });
      }) as typeof fetch,
    }
  );

  await flushMicrotasks();
  cancel();
  assert.equal(aborted, true);
  assert.equal(clock.activeCount(), 0);

  resolveFetch({ ok: true } as Response);
  await clock.advanceBy(5000);
  assert.deepEqual(events, []);
});

test('active match snapshot skips probing and never shows the wake overlay', async () => {
  const clock = new FakeClock();
  const events: string[] = [];
  let calls = 0;

  startBackendReadinessProbe(
    {
      hasSnapshot: () => true,
      onReady: () => events.push('ready'),
      onShow: () => events.push('show'),
      onElapsed: () => events.push('tick'),
      onDown: () => events.push('down'),
    },
    {
      timers: clock,
      fetchImpl: (async () => {
        calls += 1;
        return { ok: false } as Response;
      }) as typeof fetch,
    }
  );

  await clock.advanceBy(5000);
  assert.equal(calls, 0);
  assert.deepEqual(events, ['ready']);
  assert.equal(clock.activeCount(), 0);
});

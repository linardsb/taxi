import * as TaskManager from 'expo-task-manager';
import { InMemoryFixQueue } from './in-memory-fix-queue';
import { LOCATION_TASK } from './location-options';
import { createLocationRuntime } from './location-task';
import type { DriverSocket } from './socket';

const T0 = 1_800_000_000_000;
const raw = (offsetMs: number) => ({
  timestamp: T0 + offsetMs,
  coords: { latitude: 56.95, longitude: 24.1, heading: 90 },
});

describe('location runtime', () => {
  it('registers the background task at module scope (expected — the defineTask rule)', () => {
    expect(TaskManager.defineTask).toHaveBeenCalledWith(
      LOCATION_TASK,
      expect.any(Function),
    );
  });

  it('throttles a burst, enqueues before any send, notifies the fix, and kicks the uploader (expected)', async () => {
    const queue = new InMemoryFixQueue();
    const runtime = createLocationRuntime(queue);
    const onFix = jest.fn();
    runtime.subscribe({ onFix });
    const kick = jest.spyOn(runtime.uploader, 'kick').mockImplementation();

    await runtime.handleLocations([raw(0), raw(1000), raw(4000)]);

    expect(await queue.count()).toBe(2);
    expect(onFix).toHaveBeenCalledWith(T0 + 4000);
    expect(kick).toHaveBeenCalledTimes(1);
  });

  it('a replayed older batch enqueues nothing and does not kick (edge)', async () => {
    const queue = new InMemoryFixQueue();
    const runtime = createLocationRuntime(queue);
    const kick = jest.spyOn(runtime.uploader, 'kick').mockImplementation();
    await runtime.handleLocations([raw(8000)]);
    kick.mockClear();

    await runtime.handleLocations([raw(0), raw(4000)]);

    expect(await queue.count()).toBe(1);
    expect(kick).not.toHaveBeenCalled();
  });

  it('an unsubscribed listener stops hearing fixes (failure)', async () => {
    const runtime = createLocationRuntime(new InMemoryFixQueue());
    jest.spyOn(runtime.uploader, 'kick').mockImplementation();
    const onFix = jest.fn();
    const off = runtime.subscribe({ onFix });
    off();

    await runtime.handleLocations([raw(0)]);

    expect(onFix).not.toHaveBeenCalled();
  });

  describe('offer-card listeners (#15)', () => {
    const socket = {
      on: jest.fn(),
      onAny: jest.fn(),
    } as unknown as DriverSocket;

    it('announces every socket change to subscribers, including the detach (expected)', () => {
      const runtime = createLocationRuntime(new InMemoryFixQueue());
      const onSocket = jest.fn();
      runtime.subscribe({ onSocket });

      runtime.setSocket(socket);
      runtime.setSocket(null);

      expect(onSocket.mock.calls).toEqual([[socket], [null]]);
    });

    it('hands a late subscriber the socket already in the slot (edge)', () => {
      const runtime = createLocationRuntime(new InMemoryFixQueue());
      runtime.setSocket(socket);
      const onSocket = jest.fn();

      runtime.subscribe({ onSocket });

      // The offers provider mounts in the root layout, but a re-mount after
      // presence connected must not stay deaf until the next reconnect.
      expect(onSocket).toHaveBeenCalledWith(socket);
    });

    it('reports the newest position even when the throttle drops it from the wire (edge)', async () => {
      const queue = new InMemoryFixQueue();
      const runtime = createLocationRuntime(queue);
      jest.spyOn(runtime.uploader, 'kick').mockImplementation();
      const onLatestFix = jest.fn();
      runtime.subscribe({ onLatestFix });

      await runtime.handleLocations([raw(0)]);
      await runtime.handleLocations([
        { ...raw(1000), coords: { ...raw(1000).coords, speed: 3.5 } },
      ]);

      // Only the first fix reached the wire queue; the card still saw both.
      expect(await queue.count()).toBe(1);
      expect(onLatestFix).toHaveBeenCalledTimes(2);
      expect(onLatestFix).toHaveBeenLastCalledWith({
        lat: 56.95,
        lng: 24.1,
        speedMps: 3.5,
        atMs: T0 + 1000,
      });
    });

    it('turns an unknown speed (absent or iOS -1) into null, never a number (edge)', async () => {
      const runtime = createLocationRuntime(new InMemoryFixQueue());
      jest.spyOn(runtime.uploader, 'kick').mockImplementation();
      const onLatestFix = jest.fn();
      runtime.subscribe({ onLatestFix });

      await runtime.handleLocations([raw(0)]);
      await runtime.handleLocations([
        { ...raw(4000), coords: { ...raw(4000).coords, speed: -1 } },
      ]);

      const speeds = onLatestFix.mock.calls.map(
        ([fix]) => (fix as { speedMps: number | null }).speedMps,
      );
      expect(speeds).toEqual([null, null]);
    });
  });

  describe('the server is not answering this phone (#322)', () => {
    function makeSocket() {
      const handlers: Record<string, () => void> = {};
      const acks: ((err: Error | null) => void)[] = [];
      const anyEvent: (() => void)[] = [];
      const socket = {
        connected: true,
        on: (event: string, handler: () => void) => {
          handlers[event] = handler;
        },
        onAny: (handler: () => void) => anyEvent.push(handler),
        timeout: () => ({
          emit: (
            _event: string,
            _ping: unknown,
            ack: (err: Error | null) => void,
          ) => acks.push(ack),
        }),
      } as unknown as DriverSocket;
      const serverSends = () => anyEvent.forEach((handler) => handler());
      return { socket, handlers, acks, serverSends };
    }

    it('follows the socket down and up, tells a late subscriber, and an empty slot is not offline (expected)', () => {
      const runtime = createLocationRuntime(new InMemoryFixQueue());
      const { socket, handlers } = makeSocket();
      const onUnreachable = jest.fn();
      runtime.subscribe({ onUnreachable });
      runtime.setSocket(socket);

      handlers['disconnect']!();
      handlers['connect']!();
      handlers['connect_error']!();
      const late = jest.fn();
      runtime.subscribe({ onUnreachable: late });
      expect(late.mock.calls).toEqual([[true]]);
      runtime.setSocket(null);

      expect(onUnreachable.mock.calls).toEqual([
        [true],
        [false],
        [true],
        [false],
      ]);
    });

    describe('a ping with no ack in time', () => {
      beforeEach(() => {
        jest.useFakeTimers({
          doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'],
        });
      });
      afterEach(() => {
        jest.useRealTimers();
      });
      const flush = () =>
        new Promise<void>((resolve) => setImmediate(() => resolve()));

      async function pingInFlight() {
        const runtime = createLocationRuntime(new InMemoryFixQueue());
        const { socket, acks, serverSends } = makeSocket();
        const onUnreachable = jest.fn();
        runtime.subscribe({ onUnreachable });
        runtime.setSocket(socket);
        await runtime.handleLocations([raw(0)]);
        await flush();
        expect(acks).toHaveLength(1);
        const timeOut = () => acks[0]!(new Error());
        return { runtime, onUnreachable, timeOut, serverSends };
      }

      it('says unreachable while its socket is still in the slot (expected)', async () => {
        const { runtime, onUnreachable, timeOut } = await pingInFlight();

        timeOut();
        await flush();

        expect(onUnreachable.mock.calls).toEqual([[true]]);
        runtime.uploader.stop();
      });

      it('any event from the server clears it before the next ping is acked (edge)', async () => {
        const { runtime, onUnreachable, timeOut, serverSends } =
          await pingInFlight();
        timeOut();
        await flush();
        expect(onUnreachable.mock.calls).toEqual([[true]]);

        serverSends();

        expect(onUnreachable.mock.calls).toEqual([[true], [false]]);
        runtime.uploader.stop();
      });

      it('says nothing once the slot was emptied under it (edge)', async () => {
        const { runtime, onUnreachable, timeOut } = await pingInFlight();

        runtime.setSocket(null);
        timeOut();
        await flush();

        expect(onUnreachable).not.toHaveBeenCalled();
        runtime.uploader.stop();
      });
    });
  });

  it("the task's own error leaves a trace instead of vanishing (failure)", async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    const executor = (TaskManager.defineTask as jest.Mock).mock
      .calls[0]![1] as (body: {
      data: unknown;
      error: { code: string; message: string } | null;
    }) => Promise<void>;

    await executor({
      data: null,
      error: { code: 'E_LOCATION_UNAVAILABLE', message: 'provider gone' },
    });

    expect(warn).toHaveBeenCalledWith(
      'location task error',
      'E_LOCATION_UNAVAILABLE',
      'provider gone',
    );
    warn.mockRestore();
  });
});

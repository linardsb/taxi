import {
  BOARD_LIVE_RIDE_STATUSES,
  dispatchBoardEventSchema,
  formatMessage,
  type DispatchBoardEvent,
} from '@taxi/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RideQueue } from './ride-queue';

type BoardRide = DispatchBoardEvent['rides'][number];

const NOW = Date.parse('2026-08-15T12:00:00.000Z');

const ride = (over: Partial<BoardRide>): BoardRide => ({
  rideId: '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c',
  status: 'requested',
  pickup: { location: { lat: 56.95, lng: 24.11 }, address: 'Brīvības 1' },
  driverId: null,
  driverName: null,
  bookingChannel: 'phone',
  requestedAt: '2026-08-15T11:58:00.000Z',
  unclaimedSeconds: 120,
  announceArrival: false,
  pickupPinRequired: false,
  cascade: null,
  ...over,
});

const none: ReadonlySet<string> = new Set();

/** #19 threads two callbacks through; tests that don't exercise them say so. */
const noop = () => undefined;

describe('RideQueue', () => {
  it('buckets rides and shows status, driver and age in place (expected)', () => {
    render(
      <RideQueue
        rides={[
          ride({}),
          ride({
            rideId: '4f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c',
            status: 'offered',
            pickup: {
              location: { lat: 56.96, lng: 24.12 },
              address: 'Hanzas 3',
            },
          }),
          ride({
            rideId: '5f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c',
            status: 'in_progress',
            driverId: 'd0000000-0000-4000-8000-000000000001',
            driverName: 'Jānis Ozols',
            pickup: {
              location: { lat: 56.97, lng: 24.13 },
              address: 'Teika 5',
            },
            unclaimedSeconds: 0,
          }),
        ]}
        orders={[]}
        serverNowMs={NOW}
        flashRideIds={none}
        onAssign={noop}
        onCancel={noop}
        onShowPin={noop}
      />,
    );

    expect(
      screen.getByText(`${formatMessage('lv', 'console.queue_requested')} (1)`),
    ).toBeInTheDocument();
    expect(
      screen.getByText(`${formatMessage('lv', 'console.queue_offered')} (1)`),
    ).toBeInTheDocument();
    expect(
      screen.getByText(`${formatMessage('lv', 'console.queue_active')} (1)`),
    ).toBeInTheDocument();
    expect(
      screen.getByText(formatMessage('lv', 'console.status_in_progress')),
    ).toBeInTheDocument();
    expect(screen.getByText('Jānis Ozols')).toBeInTheDocument();
    // All three fixture rides were requested 2 min before NOW.
    expect(screen.getAllByText('02:00')).toHaveLength(3);
    // No order on the board (#22): the three queues are all there is.
    expect(
      screen.getAllByRole('heading').map((heading) => heading.textContent),
    ).toEqual(['Gaida šoferi (1)', 'Piedāvāti (1)', 'Aktīvie braucieni (1)']);
  });

  it('shows catalog empty-copy per empty bucket (edge)', () => {
    render(
      <RideQueue
        rides={[]}
        orders={[]}
        serverNowMs={NOW}
        flashRideIds={none}
        onAssign={noop}
        onCancel={noop}
        onShowPin={noop}
      />,
    );
    expect(
      screen.getAllByText(formatMessage('lv', 'console.empty_queue')),
    ).toHaveLength(3);
  });

  it('flashes ONLY rides with an active unclaimed alert (edge — S9-4)', () => {
    render(
      <RideQueue
        rides={[
          ride({}),
          ride({
            rideId: '4f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c',
            pickup: {
              location: { lat: 56.96, lng: 24.12 },
              address: 'Hanzas 3',
            },
          }),
        ]}
        orders={[]}
        serverNowMs={NOW}
        flashRideIds={new Set(['3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c'])}
        onAssign={noop}
        onCancel={noop}
        onShowPin={noop}
      />,
    );

    const flashed = screen.getByText('Brīvības 1').closest('li');
    const calm = screen.getByText('Hanzas 3').closest('li');
    expect(flashed).toHaveClass('console-flash');
    expect(calm).not.toHaveClass('console-flash');
  });

  it('offers the right verb per row and reports the ride back (#19, expected)', () => {
    const onAssign = vi.fn();
    const onCancel = vi.fn();
    render(
      <RideQueue
        rides={[
          ride({}),
          ride({
            rideId: '4f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c',
            status: 'accepted',
            driverId: 'd0000000-0000-4000-8000-000000000001',
            driverName: 'Jānis Ozols',
            pickup: {
              location: { lat: 56.96, lng: 24.12 },
              address: 'Hanzas 3',
            },
            unclaimedSeconds: 0,
          }),
        ]}
        orders={[]}
        serverNowMs={NOW}
        flashRideIds={none}
        onAssign={onAssign}
        onCancel={onCancel}
        onShowPin={noop}
      />,
    );

    // An unassigned ride gets «Piešķirt»; one with a car gets the reassign verb.
    //
    // Queried by ACCESSIBLE NAME, which carries the pickup: on a real board
    // every row's buttons would otherwise be called the same thing, and a
    // screen-reader user tabbing between them could not tell which ride they
    // were about to cancel (#120 review M6). That the query needs the address
    // to disambiguate here is the point.
    fireEvent.click(
      screen.getByRole('button', { name: 'Piešķirt braucienu — Brīvības 1' }),
    );
    expect(onAssign).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'requested' }),
    );

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Piešķirt atkārtoti braucienu — Hanzas 3',
      }),
    );
    expect(onAssign).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'accepted' }),
    );

    // Two cancel buttons, and no two share a name.
    const cancels = screen.getAllByRole('button', {
      name: /^Atcelt braucienu/,
    });
    expect(cancels).toHaveLength(2);
    expect(new Set(cancels.map((b) => b.getAttribute('aria-label'))).size).toBe(
      2,
    );

    // The VISIBLE label stays short — the address lives in the accessible name.
    expect(cancels[0]).toHaveTextContent('Atcelt braucienu');
  });

  it('offers no assign verb once the driver has reached the ride (#19, edge)', () => {
    render(
      <RideQueue
        rides={[
          ride({
            status: 'arrived',
            driverId: 'd0000000-0000-4000-8000-000000000001',
            driverName: 'Jānis Ozols',
            unclaimedSeconds: 0,
          }),
        ]}
        orders={[]}
        serverNowMs={NOW}
        flashRideIds={none}
        onAssign={noop}
        onCancel={noop}
        onShowPin={noop}
      />,
    );

    // The api refuses it (RELEASABLE_STATUSES), so no button — a disabled one
    // would invite a click that can only 409. Cancel stays: a dispatcher can
    // always kill a ride.
    expect(
      screen.queryByRole('button', { name: /^Piešķirt atkārtoti/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Atcelt braucienu — Brīvības 1' }),
    ).toBeInTheDocument();
  });

  it('mounts the cascade strip under an offered ride (expected)', () => {
    render(
      <RideQueue
        rides={[
          ride({
            status: 'offered',
            cascade: {
              offeredToDriverId: 'd0000000-0000-4000-8000-000000000001',
              offeredToName: 'Jānis Ozols',
              expiresAt: new Date(NOW + 12_000).toISOString(),
              nextDriverName: 'Māra Liepa',
              attempts: 1,
              explanation: { key: 'explain.auto_match', params: { eta: 4 } },
            },
          }),
        ]}
        orders={[]}
        serverNowMs={NOW}
        flashRideIds={none}
        onAssign={noop}
        onCancel={noop}
        onShowPin={noop}
      />,
    );

    expect(
      screen.getByText(
        formatMessage('lv', 'console.cascade_offered_to', {
          driver: 'Jānis Ozols',
        }),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  it('draws no strip on an accepted ride, whose cascade is over (edge)', () => {
    // The frame may still carry a cascade for a ride outside the «Piedāvāti»
    // bucket; a countdown on a ride nobody is being offered would be status
    // that means nothing, spent from the same attention budget as the alarms.
    render(
      <RideQueue
        rides={[
          ride({
            status: 'accepted',
            driverName: 'Jānis Ozols',
            cascade: {
              offeredToDriverId: null,
              offeredToName: null,
              expiresAt: null,
              nextDriverName: null,
              attempts: 3,
              explanation: null,
            },
          }),
        ]}
        orders={[]}
        serverNowMs={NOW}
        flashRideIds={none}
        onAssign={noop}
        onCancel={noop}
        onShowPin={noop}
      />,
    );

    expect(
      screen.queryByText(formatMessage('lv', 'console.cascade_unheld')),
    ).not.toBeInTheDocument();
  });

  it('cannot be handed a terminal ride — the wire schema refuses it (failure)', () => {
    // This used to be a runtime drop: the wire enum was the FULL RIDE_STATUSES
    // and the component silently bucketed a `completed` ride nowhere. Narrowed
    // to BOARD_LIVE_RIDE_STATUSES, the payload never parses in the first place,
    // so the console cannot receive one — `ride({ status: 'completed' })` is
    // now a type error too.
    const withTerminal = {
      cityId: '00000000-0000-4000-8000-000000000001',
      at: '2026-08-15T12:00:00.000Z',
      rides: [{ ...ride({}), status: 'completed' }],
      drivers: [],
    };
    expect(dispatchBoardEventSchema.safeParse(withTerminal).success).toBe(
      false,
    );
  });

  it('labels every status the board can carry — no raw enum can leak (edge)', () => {
    // STATUS_KEY is total over BoardRideStatus, so this is the runtime half of
    // that guarantee: an unlabelled status would print a raw English enum on
    // an LV-only console.
    render(
      <RideQueue
        rides={BOARD_LIVE_RIDE_STATUSES.map((status, i) =>
          ride({
            rideId: `${i}f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c`,
            status,
            pickup: {
              location: { lat: 56.95, lng: 24.11 },
              address: `Adrese ${i}`,
            },
          }),
        )}
        orders={[]}
        serverNowMs={NOW}
        flashRideIds={none}
        onAssign={noop}
        onCancel={noop}
        onShowPin={noop}
      />,
    );

    for (const status of BOARD_LIVE_RIDE_STATUSES) {
      expect(screen.queryByText(status)).not.toBeInTheDocument(); // never raw
    }
    expect(
      screen.getAllByText(formatMessage('lv', 'console.status_requested')),
    ).toHaveLength(1);
  });

  const queue = (
    rides: BoardRide[],
    onShowPin: (r: BoardRide) => void = noop,
  ) =>
    render(
      <RideQueue
        rides={rides}
        orders={[]}
        serverNowMs={NOW}
        flashRideIds={none}
        onAssign={noop}
        onCancel={noop}
        onShowPin={onShowPin}
      />,
    );

  it('badges ONLY the ride booked with a voice announcement (expected + regression, #275)', () => {
    queue([
      ride({ announceArrival: true }),
      ride({
        rideId: '4f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c',
        pickup: { location: { lat: 56.96, lng: 24.12 }, address: 'Hanzas 3' },
      }),
    ]);

    const badge = formatMessage('lv', 'console.badge_announce_arrival');
    const [withFlag, without] = screen.getAllByRole('listitem');
    expect(withFlag).toHaveTextContent(badge);
    expect(without).not.toHaveTextContent(badge);
    // State, not an alarm: the row carries no flash and no live region.
    expect(withFlag).not.toHaveClass('console-flash');
    expect(
      withFlag!.querySelector('[role="alert"], [role="status"]'),
    ).toBeNull();
  });

  it('offers «Rādīt PIN» only on a phone PIN ride at arrived (edge, #275)', () => {
    const showPin = formatMessage('lv', 'console.show_pin');
    const at = (status: BoardRide['status'], pickupPinRequired: boolean) =>
      ride({
        status,
        pickupPinRequired,
        driverId: 'd0000000-0000-4000-8000-000000000001',
        driverName: 'Jānis Ozols',
        unclaimedSeconds: 0,
      });

    const arriving = queue([at('arriving', true)]);
    expect(screen.queryByText(showPin)).toBeNull();
    arriving.unmount();

    const noPin = queue([at('arrived', false)]);
    expect(screen.queryByText(showPin)).toBeNull();
    noPin.unmount();

    // An app rider has the PIN on screen and gets no SMS (PR #300 M1).
    const app = queue([
      ride({
        status: 'arrived',
        pickupPinRequired: true,
        bookingChannel: 'app',
        driverId: 'd0000000-0000-4000-8000-000000000001',
        driverName: 'Jānis Ozols',
        unclaimedSeconds: 0,
      }),
    ]);
    expect(screen.queryByText(showPin)).toBeNull();
    app.unmount();

    queue([at('arrived', true)]);
    expect(screen.getByText(showPin)).toBeInTheDocument();
  });

  it('reports the ride back from «Rādīt PIN», named with its address (expected, #275)', () => {
    const onShowPin = vi.fn();
    const target = ride({
      status: 'arrived',
      pickupPinRequired: true,
      driverId: 'd0000000-0000-4000-8000-000000000001',
      driverName: 'Jānis Ozols',
      unclaimedSeconds: 0,
    });
    queue([target], onShowPin);

    fireEvent.click(
      screen.getByRole('button', {
        name: formatMessage('lv', 'console.show_pin_at', {
          address: 'Brīvības 1',
        }),
      }),
    );
    expect(onShowPin).toHaveBeenCalledWith(target);
  });
});

describe('RideQueue — a multi-car order (#22)', () => {
  type Car = DispatchBoardEvent['orders'][number]['cars'][number];

  const CAR_1 = '11111111-1111-4111-8111-111111111111';
  const CAR_2 = '22222222-2222-4222-8222-222222222222';
  const CAR_3 = '33333333-3333-4333-8333-333333333333';

  const car1 = ride({
    rideId: CAR_1,
    status: 'accepted',
    driverId: 'd0000000-0000-4000-8000-000000000001',
    driverName: 'Jānis Ozols',
    unclaimedSeconds: 0,
  });
  const car2 = ride({ rideId: CAR_2 });
  const single = ride({
    rideId: '44444444-4444-4444-8444-444444444444',
    pickup: { location: { lat: 56.96, lng: 24.12 }, address: 'Hanzas 3' },
  });

  /** The three cars by status; a dispatcher's cancel is for no driver. */
  const statuses = (
    ...three: [Car['status'], Car['status'], Car['status']]
  ): Car[] =>
    [CAR_1, CAR_2, CAR_3].map((rideId, i) => ({
      rideId,
      status: three[i]!,
      cancelReasonCode:
        three[i] === 'cancelled_by_dispatcher'
          ? 'dispatcher_no_driver_available'
          : null,
    }));

  /** Car 1 has a driver, car 2 waits for one, car 3 found none. */
  const mixed = statuses('accepted', 'requested', 'cancelled_by_system');

  const board = (
    rides: BoardRide[],
    cars: Car[],
    over: Partial<React.ComponentProps<typeof RideQueue>> = {},
  ) => (
    <RideQueue
      rides={rides}
      orders={[{ orderId: '55555555-5555-4555-8555-555555555555', cars }]}
      serverNowMs={NOW}
      flashRideIds={none}
      onAssign={noop}
      onCancel={noop}
      onShowPin={noop}
      {...over}
    />
  );

  /** A car's own row: the order's card is an `li` too, around all of them. */
  const row = (number: number) =>
    screen.getByText(`Auto ${number}`).closest('li')!;
  const button = (name: string) => screen.getByRole('button', { name });

  const ASSIGN_2 = 'Piešķirt braucienu — Brīvības 1, auto 2';

  it('shows one card with every car and its missing count, and keeps its cars out of the queues (expected)', () => {
    render(board([car1, car2, single], mixed));

    const orders = screen
      .getByRole('heading', { name: 'Pasūtījumi ar vairākiem auto (1)' })
      .closest('section')!;
    expect(
      within(orders).getByRole('heading', { name: 'Brīvības 1' }),
    ).toBeInTheDocument();
    expect(
      within(orders).getByText('Auto skaits: 3. Pasūtījums tiek izpildīts.'),
    ).toBeInTheDocument();
    expect(within(orders).getByText('Trūkst auto: 1')).toBeInTheDocument();
    expect(
      within(orders)
        .getAllByText(/^Auto \d$/)
        .map((title) => title.textContent),
    ).toEqual(['Auto 1', 'Auto 2', 'Auto 3']);
    expect(row(1)).toHaveTextContent('Šoferis pieņēmis');
    expect(row(1)).toHaveTextContent('Jānis Ozols');
    expect(row(2)).toHaveTextContent('Meklē šoferi');
    expect(row(3)).toHaveTextContent('Atcelts');

    const requested = screen
      .getByRole('heading', { name: 'Gaida šoferi (1)' })
      .closest('section')!;
    const [only, ...rest] = within(requested).getAllByRole('listitem');
    expect(only).toHaveTextContent('Hanzas 3');
    expect(rest).toEqual([]);
    expect(
      screen.getByRole('heading', { name: 'Aktīvie braucieni (0)' }),
    ).toBeInTheDocument();
  });

  it('assigns the car whose button was pressed, and offers nothing on an ended one (expected)', () => {
    const onAssign = vi.fn();
    render(board([car1, car2], mixed, { onAssign }));

    fireEvent.click(button(ASSIGN_2));

    expect(onAssign).toHaveBeenCalledTimes(1);
    expect(onAssign).toHaveBeenCalledWith(car2);
    expect(within(row(3)).queryByRole('button')).toBeNull();
  });

  it('says what a live car missing from `rides` is doing, and flashes only the car with the alert (edge)', () => {
    render(board([car2], mixed, { flashRideIds: new Set([CAR_2]) }));

    expect(row(1)).toHaveTextContent('Šoferis pieņēmis');
    expect(within(row(1)).queryByRole('button')).toBeNull();
    expect([...document.querySelectorAll('.console-flash')]).toEqual([row(2)]);
  });

  it('never flashes an ended car, though its alert is unacknowledged (edge)', () => {
    render(board([car1, car2], mixed, { flashRideIds: new Set([CAR_3]) }));

    expect(document.querySelector('.console-flash')).toBeNull();
  });

  it("counts a dispatcher's cancel as missing only for no driver (edge)", () => {
    const [coming, asked, noDriver] = statuses(
      'accepted',
      'cancelled_by_dispatcher',
      'cancelled_by_dispatcher',
    );
    render(
      board(
        [car1],
        [
          coming!,
          { ...asked!, cancelReasonCode: 'dispatcher_rider_request' },
          noDriver!,
        ],
      ),
    );

    expect(screen.getByText('Trūkst auto: 1')).toBeInTheDocument();
  });

  it("keeps a keyboard user on the car's button, then on its row when the car ends (edge, WCAG 2.4.3)", () => {
    const { rerender } = render(board([car1, car2], mixed));
    button(ASSIGN_2).focus();

    const accepted: BoardRide = {
      ...car2,
      status: 'accepted',
      driverId: 'd0000000-0000-4000-8000-000000000002',
      driverName: 'Māra Liepa',
      unclaimedSeconds: 0,
    };
    rerender(
      board(
        [car1, accepted],
        statuses('accepted', 'accepted', 'cancelled_by_system'),
      ),
    );
    expect(
      button('Piešķirt atkārtoti braucienu — Brīvības 1, auto 2'),
    ).toHaveFocus();

    rerender(
      board(
        [car1],
        statuses('accepted', 'cancelled_by_dispatcher', 'cancelled_by_system'),
      ),
    );
    expect(row(2)).toHaveFocus();
  });

  it('takes no focus for a car that ends while the user is elsewhere (edge)', () => {
    const ended = board(
      [car1],
      statuses('accepted', 'cancelled_by_dispatcher', 'cancelled_by_system'),
    );
    const { rerender } = render(board([car1, car2], mixed));
    button(ASSIGN_2).focus();
    const cancel1 = button('Atcelt braucienu — Brīvības 1, auto 1');
    cancel1.focus();
    rerender(ended);
    expect(cancel1).toHaveFocus();

    // And on nothing: the user left car 2's button for the page itself.
    rerender(board([car1, car2], mixed));
    button(ASSIGN_2).focus();
    button(ASSIGN_2).blur();
    rerender(ended);
    expect(document.body).toHaveFocus();
  });
});

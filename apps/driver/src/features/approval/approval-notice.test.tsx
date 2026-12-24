import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type {
  DriverApprovalNotice,
  DriverApprovalStatus,
  DriverMe,
} from '@taxi/shared';
import { useEffect } from 'react';
import { AccessibilityInfo, Text } from 'react-native';
import { ApiError, type RequestOptions } from '@/features/auth';
import { MeProvider, useMe, type MeContextValue } from '@/features/onboarding';
import { ApprovalNotice } from './approval-notice';

/**
 * The notice inside the REAL `MeProvider`; only the network is scripted. The
 * copy is written out in LV (the test locale), not read from the catalog: the
 * wording is what #322 asks for.
 */
const DRIVER_ID = 'd0000000-0000-4000-8000-000000000001';

const mockRequest = jest.fn();
// ONE session object and ONE `api`: `MeProvider` loads again whenever `api`
// changes identity, so a fresh one per render would read forever.
const mockSession = {
  state: {
    status: 'signedIn',
    session: { accessToken: 'token', user: { id: DRIVER_ID } },
  },
  api: { request: mockRequest },
};
// The REAL `ApiError`: the provider and the notice branch on `instanceof`.
jest.mock('@/features/auth', () => ({
  ...jest.requireActual<typeof import('@/features/auth')>('@/features/auth'),
  useSession: () => mockSession,
}));

const ASK = 'Lūgt pārskatīt lēmumu';
const RETRY = 'Mēģināt vēlreiz';
const REQUESTED = 'Pārskatīšana ir pieprasīta.';
const OFFLINE = 'Nav savienojuma ar serveri.';

const offline = () => new ApiError(0, 'offline');

type Answer = object | Error | undefined;
let gets: Answer[] = [];
let posts: Answer[] = [];

/** Each call takes the next answer; one that was not scripted fails the test. */
const unscripted: string[] = [];
const answer = (method: string, path: string): Answer => {
  const queue =
    method === 'GET' && path === '/drivers/me'
      ? gets
      : method === 'POST' && path === '/drivers/me/review-request'
        ? posts
        : [];
  if (queue.length === 0) unscripted.push(`${method} ${path}`);
  return queue.shift();
};

const calls = (method: 'GET' | 'POST') =>
  mockRequest.mock.calls.filter(([m]) => m === method).length;

/** `GET /drivers/me` as the api sends it, for a driver with no vehicle. */
const meIs = (
  approvalStatus: DriverApprovalStatus,
  approval: DriverApprovalNotice | null = null,
) => ({
  profile: { userId: DRIVER_ID, approvalStatus },
  vehicles: [],
  activeRideId: null,
  licence: null,
  approval,
});

const suspendedMe = (reviewRequested: boolean) =>
  meIs('suspended', {
    reason: { code: 'suspend_documents_expired', text: null },
    reviewRequested,
  });

let meValue: MeContextValue | null = null;
/** Hands `useMe()` out of the same provider, and says when the read is done. */
function Probe() {
  const value = useMe();
  useEffect(() => {
    meValue = value;
  }, [value]);
  return <Text testID="me-status">{value.status}</Text>;
}

/** Renders and waits for the first read to settle. */
const mount = async () => {
  await render(
    <MeProvider>
      <ApprovalNotice />
      <Probe />
    </MeProvider>,
  );
  await waitFor(() =>
    expect(screen.getByTestId('me-status')).toHaveTextContent('ready'),
  );
};

const notice = () => screen.getByTestId('approval-notice');
const expectNotice = (...lines: string[]) => {
  for (const line of lines)
    expect(notice()).toHaveTextContent(line, { exact: false });
};
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.press(button(name));

describe('ApprovalNotice (#322)', () => {
  let announce: jest.SpyInstance;
  beforeEach(() => {
    gets = [];
    posts = [];
    unscripted.length = 0;
    meValue = null;
    mockRequest.mockReset();
    mockRequest.mockImplementation(
      async (method: string, path: string, opts?: RequestOptions<DriverMe>) => {
        // Awaited, so a scripted promise holds its answer back.
        const next = await answer(method, path);
        if (next instanceof Error) throw next;
        return opts?.schema ? opts.schema.parse(next) : undefined;
      },
    );
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation();
  });
  afterEach(() => {
    announce.mockRestore();
    expect(unscripted).toEqual([]);
  });

  it('T11 (#322): a suspended driver sees the decision and its reason, asks once, and hears that it was asked (expected)', async () => {
    gets = [suspendedMe(false), suspendedMe(true)];
    posts = [undefined];
    await mount();
    expectNotice(
      'Jūsu profils ir apturēts.',
      'Iemesls: Dokumentiem beidzies termiņš',
    );
    expect(screen.queryByText(REQUESTED, { exact: false })).toBeNull();
    announce.mockClear();

    await press(ASK);

    await waitFor(() => expectNotice(REQUESTED));
    expectNotice(
      'Jūsu profils ir apturēts.',
      'Iemesls: Dokumentiem beidzies termiņš',
    );
    expect(calls('POST')).toBe(1);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(announce).toHaveBeenCalledWith(expect.stringContaining(REQUESTED));
  });

  it('T12 (#322): an admin’s own words stand as the reason (expected)', async () => {
    gets = [
      meIs('rejected', {
        reason: { code: 'reject_other', text: 'Apdrošināšana beigusies' },
        reviewRequested: false,
      }),
    ];
    await mount();

    expectNotice(
      'Jūsu profils ir noraidīts.',
      'Iemesls: Apdrošināšana beigusies',
    );
  });

  it('T12 (#322): with no recorded reason none is invented, and a review can still be asked for (edge)', async () => {
    gets = [meIs('rejected', { reason: null, reviewRequested: false })];
    await mount();

    expectNotice(
      'Jūsu profils ir noraidīts.',
      'Iemesls mūsu ierakstos nav norādīts.',
    );
    expect(button(ASK)).toBeEnabled();
  });

  it('T13 (#322): a pending driver is told they await approval, with nothing to press (edge)', async () => {
    gets = [meIs('pending')];
    await mount();

    // Exact: no reason line beside it.
    expect(notice()).toHaveTextContent(
      'Jūsu profils vēl gaida apstiprinājumu. Mēs sazināsimies.',
    );
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('T13 (#322): an approved driver sees no notice (edge)', async () => {
    gets = [meIs('approved')];
    // `mount` waits for the read, so this is not the loading state's blank.
    await mount();

    expect(meValue?.me?.profile.approvalStatus).toBe('approved');
    expect(screen.queryByTestId('approval-notice')).toBeNull();
    expect(screen.queryByTestId('approval-error')).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('T14 (#322): a request that fails offline says so, keeps the decision, and is sent again on retry (failure)', async () => {
    gets = [suspendedMe(false), suspendedMe(true)];
    posts = [offline(), undefined];
    await mount();

    await press(ASK);
    expect(await screen.findByText(OFFLINE, { exact: false })).toBeTruthy();
    expectNotice('Jūsu profils ir apturēts.');
    expect(screen.queryByText(REQUESTED, { exact: false })).toBeNull();
    expect(calls('POST')).toBe(1);

    await press(RETRY);
    await waitFor(() => expectNotice(REQUESTED));
    expect(calls('POST')).toBe(2);
    expect(screen.queryByText(OFFLINE, { exact: false })).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('T14b (#322): a request that times out after a read already showed it recorded is no error (edge)', async () => {
    gets = [suspendedMe(false), suspendedMe(true)];
    let timeOut!: (e: Error) => void;
    posts = [new Promise((_resolve, reject) => (timeOut = reject))];
    await mount();
    await press(ASK);

    await act(async () => {
      await meValue!.refetch();
    });
    expectNotice(REQUESTED);
    await act(async () => timeOut(offline()));

    expectNotice(REQUESTED);
    expect(screen.queryByText(OFFLINE, { exact: false })).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(calls('POST')).toBe(1);
  });

  it('T14c (#322): a new decision read after a failed request replaces the error and can be reviewed (edge)', async () => {
    gets = [
      suspendedMe(false),
      meIs('rejected', {
        reason: { code: 'reject_documents_missing', text: null },
        reviewRequested: false,
      }),
    ];
    posts = [offline()];
    await mount();
    await press(ASK);
    await screen.findByText(OFFLINE, { exact: false });
    expect(button(RETRY)).toBeTruthy();

    await act(async () => {
      await meValue!.refetch();
    });

    expectNotice('Jūsu profils ir noraidīts.', 'Iemesls: Trūkst dokumentu');
    expect(screen.queryByText(OFFLINE, { exact: false })).toBeNull();
    expect(screen.queryByRole('button', { name: RETRY })).toBeNull();
    expect(button(ASK)).toBeEnabled();
    expect(calls('POST')).toBe(1);
  });

  it('T15 (#322): when the read after the request fails, retry reads again and never asks twice (failure)', async () => {
    gets = [suspendedMe(false), offline(), suspendedMe(true)];
    posts = [undefined];
    await mount();

    await press(ASK);
    await screen.findByText(OFFLINE, { exact: false });
    expect(screen.queryByRole('button', { name: ASK })).toBeNull();
    expect([calls('GET'), calls('POST')]).toEqual([2, 1]);

    await press(RETRY);
    await waitFor(() => expectNotice(REQUESTED));
    expect([calls('GET'), calls('POST')]).toEqual([3, 1]);
    expect(screen.queryByText(OFFLINE, { exact: false })).toBeNull();
  });

  it('T16 (#322): a 409 because an admin has approved them since clears the notice and shows no error (edge)', async () => {
    gets = [suspendedMe(false), meIs('approved')];
    posts = [new ApiError(409, 'review_not_available')];
    await mount();

    await press(ASK);

    await waitFor(() =>
      expect(screen.queryByTestId('approval-notice')).toBeNull(),
    );
    expect(meValue?.me?.profile.approvalStatus).toBe('approved');
    expect(screen.queryByTestId('approval-error')).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect([calls('GET'), calls('POST')]).toEqual([2, 1]);
  });
});

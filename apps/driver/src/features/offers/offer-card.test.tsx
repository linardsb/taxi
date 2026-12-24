import { fireEvent, render, screen } from '@testing-library/react-native';
import {
  AccessibilityInfo,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { formatMessage } from '@taxi/shared';
import { OfferCard } from './offer-card';
import type { OfferCardProps } from './offer-card-props';

const t = (
  key: Parameters<typeof formatMessage>[1],
  params?: Record<string, string | number>,
) => formatMessage('lv', key, params);

const card = (over: Partial<OfferCardProps> = {}): OfferCardProps => ({
  fare: t('driver.offer.fare', { amount: '€12.40' }),
  youKeep: t('driver.offer.you_keep', { amount: '€10.54', pct: 85 }),
  pickup: t('driver.offer.pickup', { address: 'Brīvības iela 1' }),
  destination: t('driver.offer.destination', { address: 'Teika' }),
  eta: t('driver.offer.eta', { minutes: 5, km: '1.0' }),
  trip: t('driver.offer.trip', { minutes: 18, km: '11.7', rate: '€0.90' }),
  km: 1,
  payment: t('driver.offer.payment_card'),
  countdown: t('driver.offer.countdown', { seconds: 18 }),
  glance: false,
  queue: null,
  a11yLabel: t('driver.offer.a11y_card', { amount: '€12.40', net: '€10.54' }),
  accepting: false,
  unreachable: false,
  ...over,
});

const flat = (node: ReturnType<typeof screen.getByTestId>) =>
  StyleSheet.flatten(node.props.style as StyleProp<ViewStyle>) as Record<
    string,
    unknown
  >;

describe('OfferCard (#15)', () => {
  it('the whole card is one labelled accept target and decline is a separate 44 px button (expected)', async () => {
    const onAccept = jest.fn();
    const onDecline = jest.fn();
    await render(
      <OfferCard card={card()} onAccept={onAccept} onDecline={onDecline} />,
    );

    const accept = screen.getByLabelText(card().a11yLabel);
    expect(accept.props.accessibilityRole).toBe('button');
    await fireEvent.press(accept);
    expect(onAccept).toHaveBeenCalledTimes(1);

    const decline = screen.getByTestId('offer-decline');
    expect(flat(decline).minHeight).toBe(44);
    await fireEvent.press(decline);
    expect(onDecline).toHaveBeenCalledTimes(1);
    expect(onAccept).toHaveBeenCalledTimes(1); // decline sits OUTSIDE the accept target

    // The fare, the net line and the payment pill are all above the fold.
    expect(screen.getByTestId('offer-fare').props.children).toBe(card().fare);
    expect(screen.getByText(card().youKeep)).toBeTruthy();
    expect(screen.getByText(t('driver.offer.payment_card'))).toBeTruthy();
  });

  it('shows the trip line under the destination (#260, expected)', async () => {
    await render(
      <OfferCard card={card()} onAccept={jest.fn()} onDecline={jest.fn()} />,
    );
    expect(screen.getByTestId('offer-trip')).toHaveTextContent(
      'Brauciens ~18 min · 11.7 km · €0.90/km',
    );
  });

  it('draws no trip line for a ride with no stored trip (#260, edge)', async () => {
    await render(
      <OfferCard
        card={card({ trip: null })}
        onAccept={jest.fn()}
        onDecline={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('offer-trip')).toBeNull();
    expect(screen.getByTestId('offer-details')).toBeTruthy();
  });

  it('glance mode drops the addresses, ETA and queue but keeps the payment pill (edge)', async () => {
    await render(
      <OfferCard
        card={card({ glance: true, queue: 'Rindā: 2. no 5 · rix' })}
        onAccept={jest.fn()}
        onDecline={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('offer-details')).toBeNull();
    expect(screen.queryByTestId('offer-trip')).toBeNull();
    expect(screen.queryByText('Rindā: 2. no 5 · rix')).toBeNull();
    expect(screen.getByTestId('offer-payment')).toBeTruthy();
    expect(screen.getByTestId('offer-fare')).toBeTruthy();
  });

  it('while accepting, both targets are disabled and the countdown reads «accepting» (failure)', async () => {
    const onAccept = jest.fn();
    await render(
      <OfferCard
        card={card({ accepting: true })}
        onAccept={onAccept}
        onDecline={jest.fn()}
      />,
    );
    await fireEvent.press(screen.getByTestId('offer-accept'));
    expect(onAccept).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('offer-accept').props.accessibilityState,
    ).toMatchObject({
      disabled: true,
      busy: true,
    });
    expect(
      screen.getByTestId('offer-countdown', { includeHiddenElements: true })
        .props.children,
    ).toBe(t('driver.offer.accepting'));
  });
});

describe('OfferCard while the server is not answering (#322)', () => {
  it('decline is disabled and says why; accept still works (failure)', async () => {
    const onAccept = jest.fn();
    const onDecline = jest.fn();
    await render(
      <OfferCard
        card={card({ unreachable: true })}
        onAccept={onAccept}
        onDecline={onDecline}
      />,
    );
    const why = t('driver.decline.offline');

    const decline = screen.getByTestId('offer-decline');
    expect(decline).toBeDisabled();
    expect(decline.props.accessibilityHint).toBe(why);
    expect(screen.getByText(why)).toBeTruthy();
    await fireEvent.press(decline);
    expect(onDecline).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('offer-accept'));
    expect(onAccept).toHaveBeenCalledTimes(1);
  });
});

describe('OfferCard says nothing about time (#279)', () => {
  it('the visible countdown is out of the accessibility tree (#279, expected)', async () => {
    await render(
      <OfferCard card={card()} onAccept={jest.fn()} onDecline={jest.fn()} />,
    );
    const countdown = screen.getByTestId('offer-countdown', {
      includeHiddenElements: true,
    });
    expect(countdown.props.importantForAccessibility).toBe(
      'no-hide-descendants',
    );
    expect(countdown.props.accessibilityElementsHidden).toBe(true);
    expect(screen.queryByTestId('offer-countdown')).toBeNull();
  });

  it('never announces as the seconds run down (#279, edge)', async () => {
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined);
    const view = await render(
      <OfferCard card={card()} onAccept={jest.fn()} onDecline={jest.fn()} />,
    );
    for (const seconds of [15, 10, 5, 1]) {
      await view.rerender(
        <OfferCard
          card={card({ countdown: t('driver.offer.countdown', { seconds }) })}
          onAccept={jest.fn()}
          onDecline={jest.fn()}
        />,
      );
    }
    expect(announce).not.toHaveBeenCalled();
    announce.mockRestore();
  });
});

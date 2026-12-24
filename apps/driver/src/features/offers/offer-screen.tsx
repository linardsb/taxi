import { Redirect } from 'expo-router';
import { useT } from '@/features/i18n';
import { DeclineSheet } from './decline-sheet';
import { OfferCard } from './offer-card';
import { offerCardProps } from './offer-card-props';
import { useOffers } from './use-offers';

/**
 * The `/offer` route: the card while one is pending or being answered, the
 * reason sheet in its place while the driver is declining it (#322), a
 * redirect home otherwise (a push tap after the card expired lands here with
 * nothing to show — home carries the banner).
 */
export function OfferScreen() {
  const t = useT();
  const { state, latest, accept, decline, closeDecline, submitDecline } =
    useOffers();
  const card = offerCardProps(state, latest, t);
  if (!card) return <Redirect href="/home" />;
  if (state.declineOpen) {
    return (
      <DeclineSheet
        countdown={card.countdown}
        busy={state.phase === 'declining'}
        unreachable={state.unreachable}
        failed={state.declineFailed}
        onSubmit={submitDecline}
        onClose={closeDecline}
      />
    );
  }
  return <OfferCard card={card} onAccept={accept} onDecline={decline} />;
}

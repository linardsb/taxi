import { render, screen } from '@testing-library/react-native';
import { formatMessage } from '@taxi/shared';
import { PaymentLine } from './payment-line';

const t = (key: Parameters<typeof formatMessage>[1]) =>
  formatMessage('lv', key);

describe('PaymentLine', () => {
  it('shows the label and the card method (expected — #317)', async () => {
    await render(<PaymentLine />);

    expect(screen.getByText(t('rider.book.payment_label'))).toBeTruthy();
    expect(screen.getByText(t('rider.book.payment_card'))).toBeTruthy();
  });

  it('is one node a screen reader reads as «Payment: card» (edge — a11y)', async () => {
    await render(<PaymentLine />);

    // `accessible` groups the label and value into a single stop; the label
    // names the whole statement so the reader says one phrase, not two.
    expect(screen.getAllByLabelText(t('rider.book.payment_a11y'))).toHaveLength(
      1,
    );
    expect(
      screen.getByLabelText(t('rider.book.payment_a11y')).props.accessible,
    ).toBe(true);
  });

  it('offers no choice: no radio group, no radio, no button (failure-shaped — #317)', async () => {
    await render(<PaymentLine />);

    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

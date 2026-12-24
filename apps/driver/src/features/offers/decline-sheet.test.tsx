import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { formatMessage } from '@taxi/shared';
import { DeclineSheet } from './decline-sheet';

const t = (
  key: Parameters<typeof formatMessage>[1],
  params?: Record<string, string | number>,
) => formatMessage('lv', key, params);

const REASONS = [
  t('reason.decline_too_far'),
  t('reason.decline_unwanted_destination'),
  t('reason.decline_vehicle_unsuitable'),
  t('reason.decline_on_break'),
  t('reason.decline_other'),
];

const sheet = (over: Partial<ComponentProps<typeof DeclineSheet>> = {}) => (
  <DeclineSheet
    countdown={t('driver.offer.countdown', { seconds: 18 })}
    busy={false}
    unreachable={false}
    failed={false}
    onSubmit={jest.fn()}
    onClose={jest.fn()}
    {...over}
  />
);

const button = (name: string) => screen.getByRole('button', { name });
const note = () => screen.getByLabelText(t('driver.decline.note_label'));

describe('DeclineSheet (#322)', () => {
  let announce: jest.SpyInstance;
  beforeEach(() => {
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined);
  });
  afterEach(() => {
    announce.mockRestore();
  });

  it('offers five labelled 44 px reasons, none selected, and no text field (expected)', async () => {
    await render(sheet());

    for (const name of REASONS) {
      const reason = button(name);
      const style = StyleSheet.flatten(
        reason.props.style as StyleProp<ViewStyle>,
      );
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
      expect(reason).not.toBeSelected();
    }
    expect(screen.queryByLabelText(t('driver.decline.note_label'))).toBeNull();
  });

  it('«Cits iemesls» sends only with text, trimmed (failure)', async () => {
    const onSubmit = jest.fn();
    const required = t('driver.decline.note_required');
    await render(sheet({ onSubmit }));
    await fireEvent.press(button(t('reason.decline_other')));
    const send = button(t('driver.decline.send'));

    await fireEvent.press(send);
    expect(screen.getByText(required)).toBeTruthy();

    await fireEvent.changeText(note(), '   ');
    expect(screen.queryByText(required)).toBeNull();
    await fireEvent.press(send);
    expect(screen.getByText(required)).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    await fireEvent.changeText(note(), '  riepa  ');
    await fireEvent.press(send);
    expect(onSubmit.mock.calls).toEqual([
      [{ reasonCode: 'decline_other', reasonText: 'riepa' }],
    ]);
  });

  it('the keyboard’s own key sends, and refuses a blank text like the button (failure)', async () => {
    const onSubmit = jest.fn();
    await render(sheet({ onSubmit }));
    await fireEvent.press(button(t('reason.decline_other')));

    await fireEvent(note(), 'submitEditing');
    expect(screen.getByText(t('driver.decline.note_required'))).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    await fireEvent.changeText(note(), 'riepa');
    await fireEvent(note(), 'submitEditing');
    expect(onSubmit.mock.calls).toEqual([
      [{ reasonCode: 'decline_other', reasonText: 'riepa' }],
    ]);
  });

  it('the other reasons make room for the keyboard and come back on a second tap (edge)', async () => {
    const other = t('reason.decline_other');
    const shown = () =>
      REASONS.filter((name) => screen.queryByRole('button', { name }));
    await render(sheet());

    await fireEvent.press(button(other));
    expect(shown()).toEqual([other]);

    await fireEvent.press(button(other));
    expect(shown()).toEqual(REASONS);
    expect(screen.queryByLabelText(t('driver.decline.note_label'))).toBeNull();
  });

  it.each([
    ['the server is not answering', { unreachable: true }, true],
    ['a decline is being sent', { busy: true }, false],
  ])(
    'nothing can be sent while %s (edge)',
    async (_when, blocked, offlineShown) => {
      const onSubmit = jest.fn();
      const view = await render(sheet({ onSubmit, ...blocked }));
      for (const name of REASONS) await fireEvent.press(button(name));

      await view.rerender(sheet({ onSubmit }));
      await fireEvent.press(button(t('reason.decline_other')));
      await fireEvent.changeText(note(), 'riepa');
      await view.rerender(sheet({ onSubmit, ...blocked }));
      await fireEvent.press(button(t('driver.decline.send')));

      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.queryAllByText(t('driver.decline.offline'))).toHaveLength(
        offlineShown ? 1 : 0,
      );
    },
  );

  it('announces its title once and never the seconds (edge)', async () => {
    const view = await render(sheet());
    const countdown = t('driver.offer.countdown', { seconds: 5 });
    await view.rerender(sheet({ countdown }));

    expect(announce.mock.calls).toEqual([[t('driver.decline.title')]]);
    expect(
      screen.getByText(countdown, { includeHiddenElements: true }),
    ).toBeTruthy();
    expect(screen.queryByText(countdown)).toBeNull();
  });

  it('hardware back closes the sheet instead of leaving the screen (edge)', async () => {
    const listen = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockReturnValue({ remove: jest.fn() });
    const onClose = jest.fn();
    await render(sheet({ onClose }));

    const [event, onBack] = listen.mock.calls[0]!;
    expect(event).toBe('hardwareBackPress');
    expect(onBack({} as Parameters<typeof onBack>[0])).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    listen.mockRestore();
  });

  it('a failed decline is shown and announced (failure)', async () => {
    const failed = t('driver.decline.failed');
    const view = await render(sheet());
    await view.rerender(sheet({ failed: true }));

    expect(screen.getByText(failed)).toBeTruthy();
    expect(announce.mock.calls).toEqual([
      [t('driver.decline.title')],
      [failed],
    ]);
  });
});

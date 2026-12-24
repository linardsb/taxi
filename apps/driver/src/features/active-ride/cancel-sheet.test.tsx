import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import {
  AccessibilityInfo,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { formatMessage } from '@taxi/shared';
import { CancelSheet } from './cancel-sheet';

const t = (key: Parameters<typeof formatMessage>[1]) =>
  formatMessage('lv', key);

const CAR = t('reason.driver_vehicle_problem');
const SAFETY = t('reason.driver_safety_concern');
const OTHER = t('reason.driver_other');
const REASONS = [t('reason.driver_rider_no_show'), CAR, SAFETY, OTHER];
const CONFIRM = t('driver.cancel.confirm');
const BACK = t('driver.cancel.back');
const OFFLINE = t('driver.cancel.offline');
const REQUIRED = t('driver.decline.note_required');

const sheet = (over: Partial<ComponentProps<typeof CancelSheet>> = {}) => (
  <CancelSheet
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
/** Every button's name, top to bottom. */
const buttons = () =>
  screen
    .getAllByRole('button')
    .map((b) => b.props.accessibilityLabel as string);
const selected = () =>
  screen
    .queryAllByRole('button', { selected: true })
    .map((b) => b.props.accessibilityLabel as string);

describe('CancelSheet (#322)', () => {
  let announce: jest.SpyInstance;
  beforeEach(() => {
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined);
  });
  afterEach(() => {
    announce.mockRestore();
  });

  it('opens on the consequence and four 44 px reasons, none chosen, no confirm (expected)', async () => {
    await render(sheet());

    expect(buttons()).toEqual([...REASONS, BACK]);
    expect(selected()).toEqual([]);
    for (const name of REASONS) {
      const style = StyleSheet.flatten(
        button(name).props.style as StyleProp<ViewStyle>,
      );
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
    }
    expect(screen.getByText(t('driver.cancel.consequence'))).toBeTruthy();
    expect(announce).toHaveBeenCalledTimes(1);
    const [spoken] = announce.mock.calls[0] as [string];
    expect(spoken).toContain(t('driver.cancel.title'));
    expect(spoken).toContain(t('driver.cancel.consequence'));
  });

  it('a tap only chooses and moves nothing, so a double tap cannot send; confirm sends once (expected)', async () => {
    const onSubmit = jest.fn();
    await render(sheet({ onSubmit }));

    // The same reason twice, then another: confirm is always below them all.
    for (const name of [CAR, CAR, SAFETY]) {
      await fireEvent.press(button(name));
      expect(buttons()).toEqual([...REASONS, CONFIRM, BACK]);
      expect(selected()).toEqual([name]);
    }
    expect(onSubmit).not.toHaveBeenCalled();

    await fireEvent.press(button(CONFIRM));
    expect(onSubmit.mock.calls).toEqual([
      [{ reasonCode: 'driver_safety_concern', reasonText: null }],
    ]);
  });

  it('«Cits iemesls» needs text, trimmed, and only the button sends it (failure)', async () => {
    const onSubmit = jest.fn();
    await render(sheet({ onSubmit }));
    await fireEvent.press(button(OTHER));

    await fireEvent.press(button(CONFIRM));
    expect(screen.getByText(REQUIRED)).toBeTruthy();

    await fireEvent.changeText(note(), '   ');
    expect(screen.queryByText(REQUIRED)).toBeNull();
    await fireEvent.press(button(CONFIRM));
    expect(screen.getByText(REQUIRED)).toBeTruthy();

    // Valid text, so only the missing handler can be what keeps it unsent.
    await fireEvent.changeText(note(), '  riepa  ');
    await fireEvent(note(), 'submitEditing');
    expect(onSubmit).not.toHaveBeenCalled();

    await fireEvent.press(button(CONFIRM));
    expect(onSubmit.mock.calls).toEqual([
      [{ reasonCode: 'driver_other', reasonText: 'riepa' }],
    ]);
  });

  it('«Cits iemesls» hides the others until tapped again; its text goes with no other reason (edge)', async () => {
    const onSubmit = jest.fn();
    await render(sheet({ onSubmit }));
    await fireEvent.press(button(OTHER));
    expect(buttons()).toEqual([OTHER, CONFIRM, BACK]);
    await fireEvent.changeText(note(), 'riepa');
    await fireEvent.press(button(OTHER));
    expect(buttons()).toEqual([...REASONS, BACK]);
    expect(selected()).toEqual([]);

    await fireEvent.press(button(CAR));
    await fireEvent.press(button(CONFIRM));

    expect(onSubmit.mock.calls).toEqual([
      [{ reasonCode: 'driver_vehicle_problem', reasonText: null }],
    ]);
  });

  it('text left under «Cits iemesls» is gone when it is chosen again, so confirm is refused (failure)', async () => {
    const onSubmit = jest.fn();
    await render(sheet({ onSubmit }));
    await fireEvent.press(button(OTHER));
    await fireEvent.changeText(note(), 'riepa');
    await fireEvent.press(button(OTHER));
    await fireEvent.press(button(OTHER));

    expect(note()).toHaveDisplayValue('');
    await fireEvent.press(button(CONFIRM));
    expect(screen.getByText(REQUIRED)).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each([
    ['offline', { unreachable: true }, { offline: 1, backDisabled: false }],
    ['it is being sent', { busy: true }, { offline: 0, backDisabled: true }],
  ])(
    'while %s neither a reason nor confirm can be pressed (edge)',
    async (_when, blocked, { offline, backDisabled }) => {
      const view = await render(sheet(blocked));
      for (const name of REASONS) expect(button(name)).toBeDisabled();
      expect(screen.queryAllByText(OFFLINE)).toHaveLength(offline);

      await view.rerender(sheet());
      await fireEvent.press(button(CAR));
      expect(button(CONFIRM)).toBeEnabled();
      await view.rerender(sheet(blocked));

      expect(button(CONFIRM)).toBeDisabled();
      expect(button(BACK).props.accessibilityState).toMatchObject({
        disabled: backDisabled,
      });
    },
  );

  it('a failed cancel says so and keeps the choice and the text (failure)', async () => {
    const view = await render(sheet());
    await fireEvent.press(button(OTHER));
    await fireEvent.changeText(note(), 'riepa');
    await view.rerender(sheet({ busy: true }));
    await view.rerender(sheet({ failed: true }));

    expect(screen.getByText(t('driver.cancel.failed'))).toBeTruthy();
    expect(button(OTHER)).toBeSelected();
    expect(note()).toHaveDisplayValue('riepa');
    expect(button(CONFIRM)).toBeEnabled();
  });
});

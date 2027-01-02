import { render, screen, userEvent } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { formatMessage } from '@taxi/shared';
import { CancelSheet } from './cancel-sheet';

const t = (key: Parameters<typeof formatMessage>[1]) =>
  formatMessage('lv', key);

const WAIT = t('reason.rider_wait_too_long');
const OTHER = t('reason.rider_other');
const REASONS = [
  t('reason.rider_changed_plans'),
  WAIT,
  t('reason.rider_booked_by_mistake'),
  OTHER,
];
const CONFIRM = t('rider.cancel.confirm');
const BACK = t('rider.cancel.back');

const sheet = (over: Partial<ComponentProps<typeof CancelSheet>> = {}) => (
  <CancelSheet
    busy={false}
    errorKey={null}
    onSubmit={jest.fn()}
    onClose={jest.fn()}
    {...over}
  />
);

const button = (name: string) => screen.getByRole('button', { name });
const note = () => screen.getByLabelText(t('rider.cancel.note_label'));
/** Every button's name, top to bottom. */
const buttons = () =>
  screen
    .getAllByRole('button')
    .map((b) => b.props.accessibilityLabel as string);

describe('CancelSheet (#326)', () => {
  let focusSpy: jest.SpyInstance;
  beforeEach(() => {
    focusSpy = jest
      .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
      .mockImplementation();
  });
  afterEach(() => {
    focusSpy.mockRestore();
  });

  it('opens on its header with the four rider reasons, none chosen and no confirm (expected)', async () => {
    await render(sheet());

    expect(screen.getByRole('header')).toHaveTextContent(
      t('rider.cancel.title'),
    );
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText(t('rider.cancel.consequence'))).toBeTruthy();
    expect(buttons()).toEqual([...REASONS, BACK]);
    expect(screen.queryAllByRole('button', { selected: true })).toEqual([]);
    for (const name of REASONS) {
      const style = StyleSheet.flatten(
        button(name).props.style as StyleProp<ViewStyle>,
      );
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
    }
  });

  it('a tap only chooses; confirm sends the chosen reason once (expected)', async () => {
    const onSubmit = jest.fn();
    await render(sheet({ onSubmit }));

    await userEvent.press(button(WAIT));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(button(WAIT).props.accessibilityState).toMatchObject({
      selected: true,
    });

    await userEvent.press(button(CONFIRM));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      reasonCode: 'rider_wait_too_long',
      reasonText: null,
    });
  });

  it('one tap moves the choice from another reason to "other" (expected — #16)', async () => {
    await render(sheet());

    await userEvent.press(button(WAIT));
    await userEvent.press(button(OTHER));

    expect(note()).toBeTruthy();
    expect(button(OTHER).props.accessibilityState).toMatchObject({
      selected: true,
    });
  });

  it.each(['', '   '])(
    '"other" with text %j is refused and asks for a note (failure)',
    async (text) => {
      const onSubmit = jest.fn();
      await render(sheet({ onSubmit }));

      await userEvent.press(button(OTHER));
      // The field hides the other reasons, so the keyboard covers nothing.
      expect(buttons()).toEqual([OTHER, CONFIRM, BACK]);
      if (text) await userEvent.type(note(), text);
      await userEvent.press(button(CONFIRM));

      expect(onSubmit).not.toHaveBeenCalled();
      expect(screen.getByText(t('rider.cancel.note_required'))).toBeTruthy();
    },
  );

  it('"other" sends its note trimmed (edge)', async () => {
    const onSubmit = jest.fn();
    await render(sheet({ onSubmit }));

    await userEvent.press(button(OTHER));
    await userEvent.type(note(), ' late ');
    await userEvent.press(button(CONFIRM));

    expect(onSubmit).toHaveBeenCalledWith({
      reasonCode: 'rider_other',
      reasonText: 'late',
    });
  });

  it('tapping "other" again clears the note and brings the reasons back (edge)', async () => {
    await render(sheet());

    await userEvent.press(button(OTHER));
    await userEvent.type(note(), 'late');
    await userEvent.press(button(OTHER));

    expect(buttons()).toEqual([...REASONS, BACK]);
    await userEvent.press(button(OTHER));
    expect(note().props.value).toBe('');
  });

  it('[Back] and hardware back each close the sheet (expected)', async () => {
    const listen = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockReturnValue({ remove: jest.fn() });
    const onClose = jest.fn();
    await render(sheet({ onClose }));

    await userEvent.press(button(BACK));
    expect(onClose).toHaveBeenCalledTimes(1);

    const [event, onBack] = listen.mock.calls[0]!;
    expect(event).toBe('hardwareBackPress');
    expect(onBack({} as Parameters<typeof onBack>[0])).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(2);
    listen.mockRestore();
  });

  it('while sending, confirm is busy and nothing else can be pressed (edge — loading)', async () => {
    const view = await render(sheet());
    await userEvent.press(button(WAIT));
    await view.rerender(sheet({ busy: true }));

    expect(
      screen.getByTestId('cancel-send').props.accessibilityState,
    ).toMatchObject({
      busy: true,
      disabled: true,
    });
    expect(button(BACK).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    for (const name of REASONS) {
      expect(button(name).props.accessibilityState).toMatchObject({
        disabled: true,
      });
    }
  });
});

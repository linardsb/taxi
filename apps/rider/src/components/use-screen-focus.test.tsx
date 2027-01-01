import { render } from '@testing-library/react-native';
import { useRef } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import { useScreenFocus } from './use-screen-focus';

const router = jest.requireMock<typeof import('expo-router')>('expo-router');

function Header({
  mounted = true,
  onReturn,
}: {
  mounted?: boolean;
  onReturn?: boolean;
}) {
  const ref = useRef<Text>(null);
  useScreenFocus(ref, { onReturn });
  return (
    <View>
      {mounted ? (
        <Text ref={ref} accessibilityRole="header">
          Kurp dosimies?
        </Text>
      ) : null}
    </View>
  );
}

describe('useScreenFocus', () => {
  it('moves screen-reader focus to the header on mount (expected)', async () => {
    const focus = jest
      .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
      .mockImplementation();
    try {
      await render(<Header />);

      // The HANDLE the call receives is whatever this renderer invents, so the
      // assertion is that focus was moved once — not what it was moved to. The
      // TalkBack walkthrough is what confirms the cursor actually lands there.
      expect(focus).toHaveBeenCalledTimes(1);
    } finally {
      focus.mockRestore();
    }
  });

  it('does nothing, and does not throw, when the ref never attached (edge)', async () => {
    const focus = jest
      .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
      .mockImplementation();
    try {
      // A conditionally rendered header is an ordinary state — a screen that
      // crashed here would be worse than one that simply did not move focus.
      await expect(render(<Header mounted={false} />)).resolves.toBeDefined();

      expect(focus).not.toHaveBeenCalled();
    } finally {
      focus.mockRestore();
    }
  });

  it.each([
    ['moves it once, on mount, without the flag (expected — #22)', {}, 1],
    ['moves it again with onReturn (edge — #22)', { onReturn: true }, 2],
  ] as const)(
    'when the screen comes back into focus, %s',
    async (_name, props, calls) => {
      const focus = jest
        .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
        .mockImplementation();
      const isFocused = router.useIsFocused as jest.Mock;
      try {
        const { rerender } = await render(<Header {...props} />);
        // Another screen opens over this one, then closes.
        isFocused.mockReturnValue(false);
        await rerender(<Header {...props} />);
        isFocused.mockReturnValue(true);
        await rerender(<Header {...props} />);

        expect(focus).toHaveBeenCalledTimes(calls);
      } finally {
        isFocused.mockReturnValue(true);
        focus.mockRestore();
      }
    },
  );
});

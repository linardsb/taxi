'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/**
 * The add form of a carrier list screen (#323): open or closed, whether the
 * last one was saved, and THE rule for where the focus goes when it closes:
 * after a save the heading above the refreshed list, after a cancel back to
 * the add button.
 */
export function useAddPanel(
  heading: RefObject<HTMLElement | null>,
  addButton: RefObject<HTMLElement | null>,
  reload: () => void,
) {
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState(false);
  // Set when the form closes; an effect, so it runs once the closed form's
  // place is rendered again and the add button exists to take focus.
  const focusAfterClose = useRef<'heading' | 'add' | null>(null);

  useEffect(() => {
    if (adding || focusAfterClose.current === null) return;
    const target = focusAfterClose.current === 'heading' ? heading : addButton;
    focusAfterClose.current = null;
    target.current?.focus();
  }, [adding, heading, addButton]);

  const open = useCallback(() => {
    setSaved(false);
    setAdding(true);
  }, []);

  const cancel = useCallback(() => {
    focusAfterClose.current = 'add';
    setAdding(false);
  }, []);

  const onSaved = useCallback(() => {
    focusAfterClose.current = 'heading';
    setSaved(true);
    reload();
    setAdding(false);
  }, [reload]);

  return { adding, saved, open, cancel, onSaved };
}

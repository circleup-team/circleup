import { useEffect, useRef, type RefObject } from 'react';

/**
 * Moves the keyboard focus along when the call changes between full screen and minimised, instead
 * of losing it with the view that went away. Focus that is somewhere else, such as in the message
 * box, stays there.
 */
export function useFocusWhenShown(target: RefObject<HTMLElement | null>, shown: boolean) {
  const before = useRef(shown);
  useEffect(() => {
    const appeared = shown && !before.current;
    before.current = shown;
    if (!appeared) return;
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.closest('[inert]')) {
      target.current?.focus({ preventScroll: true });
    }
  }, [shown, target]);
}

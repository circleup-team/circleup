import { useEffect, useRef } from 'react';

// Long forms can put the first error above both the keyboard and the viewport.
export function useFormFeedback(errors: object, message: string | null) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const target = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
      ?? form.current?.querySelector<HTMLElement>('.cu-auth-banner-error');
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center' });
    }
  }, [errors, message]);
  return form;
}

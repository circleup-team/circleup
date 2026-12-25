import { useEffect, useRef, useState } from 'react';
import { googleClientId, loadGoogleIdentity } from '../../shared/auth/googleIdentity.ts';

export interface GoogleSignInButtonProps {
  /** Receives the Google ID token. The server verifies it; nothing here is trusted. */
  onCredential: (credential: string) => void;
  disabled?: boolean;
}

/**
 * Google's own "Continue with Google" button (rendered by Google's script so it follows their branding
 * rules). Renders nothing when no client id is configured or when Google's script cannot load.
 */
export function GoogleSignInButton({ onCredential, disabled = false }: GoogleSignInButtonProps) {
  const clientId = googleClientId();
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(onCredential);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    latest.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    loadGoogleIdentity()
      .then((google) => {
        const element = host.current;
        if (cancelled || !element) return;
        google.initialize({
          client_id: clientId,
          callback: (response) => {
            if (response.credential) latest.current(response.credential);
          },
          auto_select: false,
          cancel_on_tap_outside: true,
        });
        google.renderButton(element, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          logo_alignment: 'left',
          width: Math.min(320, element.clientWidth || 320),
        });
      })
      .catch(() => {
        if (!cancelled) setUnavailable(true);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  if (!clientId || unavailable) return null;
  return (
    <div className="cu-google">
      <div className="cu-google-divider" aria-hidden="true">
        <span>or</span>
      </div>
      <div
        ref={host}
        className={`cu-google-button${disabled ? ' cu-google-button-disabled' : ''}`}
        aria-disabled={disabled}
      />
    </div>
  );
}

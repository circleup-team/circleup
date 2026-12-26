import { useEffect, useRef, useState } from 'react';
import { googleClientId, loadGoogleIdentity } from '../../shared/auth/googleIdentity.ts';

export interface GoogleSignInButtonProps {
  /** Receives the Google ID token. The server verifies it; nothing here is trusted. */
  onCredential: (credential: string) => void;
  /** "Sign up with Google" on the page that creates an account. */
  signUp?: boolean;
  disabled?: boolean;
}

/** Google's "G", in the colours their branding guidelines ask for. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/**
 * Google's own button (rendered by Google's script so it follows their branding rules), with the
 * "or" line below it. Renders nothing when Google's script cannot load, or on a real site without a
 * client id. The dev server shows a look-alike then, which says what is missing.
 */
export function GoogleSignInButton({ onCredential, signUp = false, disabled = false }: GoogleSignInButtonProps) {
  const clientId = googleClientId();
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(onCredential);
  const [unavailable, setUnavailable] = useState(false);
  const [explained, setExplained] = useState(false);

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
          text: signUp ? 'signup_with' : 'continue_with',
          shape: 'rectangular',
          logo_alignment: 'center',
          width: Math.min(400, element.clientWidth || 320),
        });
      })
      .catch(() => {
        if (!cancelled) setUnavailable(true);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, signUp]);

  if (unavailable || (!clientId && !import.meta.env?.DEV)) return null;
  return (
    <div className="cu-auth-google">
      {clientId ? (
        <div
          ref={host}
          className={`cu-auth-google-host${disabled ? ' cu-auth-google-disabled' : ''}`}
          aria-disabled={disabled}
        />
      ) : (
        <>
          <button type="button" className="cu-auth-google-button" disabled={disabled} onClick={() => setExplained(true)}>
            <GoogleMark />
            {signUp ? 'Sign up with Google' : 'Continue with Google'}
          </button>
          {explained && (
            <p className="cu-auth-note" role="status">
              Google sign-in is not set up on this computer. It needs GOOGLE_CLIENT_ID and VITE_GOOGLE_CLIENT_ID.
            </p>
          )}
        </>
      )}
      <div className="cu-auth-or" aria-hidden="true">or</div>
    </div>
  );
}

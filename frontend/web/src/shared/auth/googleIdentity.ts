/**
 * Google Identity Services ("Sign in with Google") loader. The script is Google's own and renders Google's
 * official button; the browser only forwards the ID token it hands back. The server verifies that token.
 */

export const GOOGLE_IDENTITY_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

export interface GoogleCredentialResponse {
  credential?: string;
}

export interface GoogleAccountsId {
  initialize(config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
  }): void;
  renderButton(element: HTMLElement, options: Record<string, unknown>): void;
}

/** The public OAuth client id baked in at build time ({@code VITE_GOOGLE_CLIENT_ID}); empty hides the button. */
export function googleClientId(): string {
  const raw: unknown =
    typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.VITE_GOOGLE_CLIENT_ID : undefined;
  return typeof raw === 'string' ? raw.trim() : '';
}

function accountsId(): GoogleAccountsId | undefined {
  return (window as unknown as { google?: { accounts?: { id?: GoogleAccountsId } } }).google?.accounts?.id;
}

let loading: Promise<GoogleAccountsId> | null = null;

/** Loads Google's script once and resolves with its {@code accounts.id} API. A failed load can be retried. */
export function loadGoogleIdentity(): Promise<GoogleAccountsId> {
  const existing = accountsId();
  if (existing) return Promise.resolve(existing);
  if (loading) return loading;

  loading = new Promise<GoogleAccountsId>((resolve, reject) => {
    const fail = () => {
      loading = null;
      reject(new Error('Google sign-in could not be loaded'));
    };
    const script = document.createElement('script');
    script.src = GOOGLE_IDENTITY_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const api = accountsId();
      if (api) resolve(api);
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return loading;
}

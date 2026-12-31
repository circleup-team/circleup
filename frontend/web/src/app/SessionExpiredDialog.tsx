import { useId } from 'react';
import { Button, Modal } from '../components/ui/index.ts';
import { useAuth } from '../shared/auth/index.ts';
import { SIGN_IN_PATH } from './router.tsx';
import { useRouter } from './routerContext.ts';

/** Says once that the session ended; signing in leads back to the page that was open. */
export function SessionExpiredDialog() {
  const { sessionExpired, acknowledgeSessionExpired, rememberDestination } = useAuth();
  const { currentPath, navigate } = useRouter();
  const textId = useId();

  if (!sessionExpired || SIGN_IN_PATH.test(currentPath)) return null;

  function signIn() {
    rememberDestination(currentPath);
    acknowledgeSessionExpired();
    navigate(/^\/admin(\/|$)/.test(currentPath) ? '/admin/login' : '/login');
  }

  return (
    <Modal
      open
      onClose={signIn}
      title="Session expired"
      size="sm"
      hideHeader
      closeOnBackdrop={false}
      closeOnEscape={false}
      footer={
        <Button size="lg" autoFocus aria-describedby={textId} onClick={signIn}>
          Sign in
        </Button>
      }
    >
      <h2 className="cu-modal-title">Session expired</h2>
      <p id={textId} className="cu-modal-subtitle">
        Please sign in again to continue.
      </p>
    </Modal>
  );
}

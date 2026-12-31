import type { NotificationSocketStatus } from './types.ts';

/** Says that new notifications are not arriving by themselves. Nothing while they are. */
export function ConnectionNote({ status }: { status: NotificationSocketStatus }) {
  if (status === 'connected') return null;
  return <span className="cu-notif-connection">{status === 'disconnected' ? 'Offline' : 'Connecting…'}</span>;
}

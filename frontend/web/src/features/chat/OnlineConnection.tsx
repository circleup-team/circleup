import { useEffect } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { ChatSocket } from './chatSocket.ts';
import { useChatSocketUrl } from './useChatSocketUrl.ts';

/** Keeps a {@code /ws/chat} connection open while signed in, which shows the user as online. */
export function OnlineConnection() {
  const { user } = useAuth();
  const getUrl = useChatSocketUrl();
  const userId = user?.id;
  useEffect(() => {
    if (!userId || !isFlagOn('FEATURE_PRESENCE')) return;
    const socket = new ChatSocket({ getUrl });
    socket.start();
    return () => socket.stop();
  }, [userId, getUrl]);
  return null;
}

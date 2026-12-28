import { useContext, useEffect, useState } from 'react';
import { AuthContext } from '../auth/index.ts';
import { loadPhoto } from './profilePhotos.ts';

/** Loads an authenticated photo URL for the current viewer and caches the resulting object URL. */
export function useLoadedPhoto(url: string | null): string | undefined {
  const auth = useContext(AuthContext);
  const viewerId = auth?.user?.id;
  const authorizedFetch = auth?.authorizedFetch;
  const [photo, setPhoto] = useState<{ url: string; src: string } | null>(null);

  useEffect(() => {
    if (!url || !viewerId || !authorizedFetch) return;
    let active = true;
    void loadPhoto(viewerId, url, authorizedFetch).then((src) => {
      if (active && src) setPhoto({ url, src });
    });
    return () => {
      active = false;
    };
  }, [url, viewerId, authorizedFetch]);

  return photo && photo.url === url ? photo.src : undefined;
}

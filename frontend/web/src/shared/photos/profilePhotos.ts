import { resolveApiBaseUrl } from '../auth/authClient.ts';

type AuthorizedFetch = (pathOrUrl: string, init?: RequestInit) => Promise<Response>;

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const PHOTO_PATH = new RegExp(`^/api/v1/avatars/(${UUID})/(${UUID})$`, 'i');
const GROUP_PHOTO_PATH = new RegExp(`^/api/v1/avatars/groups/(${UUID})/(${UUID})$`, 'i');

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_PHOTO_MB = 20;

function scopedPhotoUrl(
  ownerId: string,
  avatarUrl: string | null | undefined,
  apiBaseUrl: string,
  pattern: RegExp,
): string | null {
  if (!avatarUrl) return null;
  try {
    const gateway = new URL(resolveApiBaseUrl(apiBaseUrl)).origin;
    const { pathname } = new URL(avatarUrl, gateway);
    const match = pattern.exec(pathname);
    return match && match[1]!.toLowerCase() === ownerId.toLowerCase() ? gateway + pathname : null;
  } catch {
    return null;
  }
}

/**
 * The photo's address on this gateway, or null if {@code avatarUrl} is not {@code userId}'s own
 * CircleUp photo. Addresses elsewhere on the web are never loaded: that would tell another site
 * who is looking.
 */
export function photoUrlFor(userId: string, avatarUrl: string | null | undefined, apiBaseUrl: string): string | null {
  return scopedPhotoUrl(userId, avatarUrl, apiBaseUrl, PHOTO_PATH);
}

/** The group photo's address on this gateway, or null if {@code avatarUrl} does not belong to {@code groupId}. */
export function groupPhotoUrlFor(groupId: string, avatarUrl: string | null | undefined, apiBaseUrl: string): string | null {
  return scopedPhotoUrl(groupId, avatarUrl, apiBaseUrl, GROUP_PHOTO_PATH);
}

/** Photos already loaded, as object URLs, so a list with the same person many times loads one. */
const loaded = new Map<string, Promise<string | null>>();

/**
 * Has the browser drop the photos and files it kept on disk, and lets go of the loaded photos;
 * those on screen stay, others are loaded again when needed.
 */
export async function clearCachedMedia(authorizedFetch: AuthorizedFetch): Promise<void> {
  // Browsers listen to Clear-Site-Data from another origin only when credentials are included.
  const response = await authorizedFetch('/media/cache', { method: 'DELETE', credentials: 'include' });
  await requireOk(response, 'Could not clear the cached media.');
  for (const loading of loaded.values()) void loading.then((src) => src && URL.revokeObjectURL(src));
  loaded.clear();
}

/** Loads the photo with the user's login; null if it is gone. A failed load is tried again next time. */
export function loadPhoto(viewerId: string, url: string, authorizedFetch: AuthorizedFetch): Promise<string | null> {
  const key = `${viewerId} ${url}`;
  const known = loaded.get(key);
  if (known) return known;
  const loading = authorizedFetch(url)
    .then(async (response) => (response.ok ? URL.createObjectURL(await response.blob()) : null))
    .catch(() => null)
    .then((photo) => {
      if (!photo) loaded.delete(key);
      return photo;
    });
  loaded.set(key, loading);
  return loading;
}

export function photoProblem(file: Pick<File, 'type' | 'size'>): string | null {
  if (!PHOTO_TYPES.includes(file.type)) return 'Choose a JPEG, PNG or WebP photo.';
  if (file.size > MAX_PHOTO_MB * 1024 * 1024) return `Choose a photo of at most ${MAX_PHOTO_MB} MB.`;
  return null;
}

async function requireOk(response: Response, fallback: string): Promise<Response> {
  if (response.ok) return response;
  const message = await response
    .json()
    .then((body: { message?: string }) => body.message)
    .catch(() => undefined);
  throw new Error(message || fallback);
}

async function putAvatarFile(
  endpoint: string,
  file: Blob,
  apiBaseUrl: string,
  authorizedFetch: AuthorizedFetch,
  fallback: string,
): Promise<string> {
  const response = await authorizedFetch(endpoint, {
    method: 'PUT',
    headers: { 'Content-Type': file.type },
    body: file,
  });
  await requireOk(response, fallback);
  const { path } = (await response.json()) as { path: string };
  return new URL(path, resolveApiBaseUrl(apiBaseUrl)).href;
}

/** Uploads the photo to Media Service and returns the address to save in the profile. */
export async function uploadPhoto(file: Blob, apiBaseUrl: string, authorizedFetch: AuthorizedFetch): Promise<string> {
  return putAvatarFile('/avatars/me', file, apiBaseUrl, authorizedFetch, 'Could not upload the photo.');
}

export async function deletePhoto(authorizedFetch: AuthorizedFetch): Promise<void> {
  await requireOk(await authorizedFetch('/avatars/me', { method: 'DELETE' }), 'Could not remove the photo.');
}

/** Uploads a group profile photo to Media Service and returns the address to save in the group. */
export async function uploadGroupPhoto(
  groupId: string,
  file: Blob,
  apiBaseUrl: string,
  authorizedFetch: AuthorizedFetch,
): Promise<string> {
  return putAvatarFile(
    `/avatars/groups/${encodeURIComponent(groupId)}`,
    file,
    apiBaseUrl,
    authorizedFetch,
    'Could not upload the group photo.',
  );
}

export async function deleteGroupPhoto(groupId: string, authorizedFetch: AuthorizedFetch): Promise<void> {
  await requireOk(
    await authorizedFetch(`/avatars/groups/${encodeURIComponent(groupId)}`, { method: 'DELETE' }),
    'Could not remove the group photo.',
  );
}

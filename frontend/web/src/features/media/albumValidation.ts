export const ALBUM_NAME_MAX_LENGTH = 120;
export const ALBUM_DESCRIPTION_MAX_LENGTH = 2000;

export interface AlbumDraft {
  name: string;
  description: string;
}

export type AlbumDraftValidationResult =
  | { ok: true; payload: { name: string; description: string | null } }
  | { ok: false; error: string };

/**
 * Validates create-album input using the same limits as media-service
 * (services/media-service/src/albums/albumsValidation.js).
 */
export function validateAlbumDraft(draft: AlbumDraft): AlbumDraftValidationResult {
  const name = draft.name.trim();
  if (!name) {
    return { ok: false, error: 'Album name is required.' };
  }
  if (name.length > ALBUM_NAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `Album name must be at most ${ALBUM_NAME_MAX_LENGTH} characters.`,
    };
  }
  if (draft.description.length > ALBUM_DESCRIPTION_MAX_LENGTH) {
    return {
      ok: false,
      error: `Description must be at most ${ALBUM_DESCRIPTION_MAX_LENGTH} characters.`,
    };
  }
  const description = draft.description.trim() || null;
  return { ok: true, payload: { name, description } };
}

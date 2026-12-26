export const FOLDER_NAME_MAX_LENGTH = 120;
export const FOLDER_DESCRIPTION_MAX_LENGTH = 2000;

export interface FolderDraft {
  name: string;
  description: string;
}

export type FolderDraftValidationResult =
  | { ok: true; payload: { name: string; description: string | null } }
  | { ok: false; error: string };

/**
 * Validates create-folder input using the same limits as media-service
 * (services/media-service/src/albums/albumsValidation.js).
 */
export function validateFolderDraft(draft: FolderDraft): FolderDraftValidationResult {
  const name = draft.name.trim();
  if (!name) {
    return { ok: false, error: 'Folder name is required.' };
  }
  if (name.length > FOLDER_NAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `Folder name must be at most ${FOLDER_NAME_MAX_LENGTH} characters.`,
    };
  }
  if (draft.description.length > FOLDER_DESCRIPTION_MAX_LENGTH) {
    return {
      ok: false,
      error: `Description must be at most ${FOLDER_DESCRIPTION_MAX_LENGTH} characters.`,
    };
  }
  const description = draft.description.trim() || null;
  return { ok: true, payload: { name, description } };
}

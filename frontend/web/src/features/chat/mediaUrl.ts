/** The full address of a Media Service path such as {@code /api/v1/chat-attachments/{id}}. */
export function resolveMediaUrl(apiBaseUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const origin = apiBaseUrl.trim().replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
  return `${origin}${path.startsWith('/') ? '' : '/'}${path}`;
}

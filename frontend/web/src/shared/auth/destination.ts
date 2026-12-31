// Only remember shell paths, never an external URL, query string or auth form.
export function safeDestination(path: string): string | null {
  if (!/^\/[a-zA-Z0-9_/-]*$/.test(path) || path.includes('//') || /^\/(login|register)\/?$/i.test(path)) return null;
  // Signing out happens in Settings. Signing in again opens the chats, not Settings.
  if (/^\/(settings|account)(\/|$)/.test(path)) return null;
  return path;
}

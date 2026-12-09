// Display form of a share link: host and path with the long random token cut
// short, e.g. "lexams.app/register/3f9a2c…". The full link is still what gets
// copied, opened and printed; this is only the text shown in the app.
export function shortLink(url) {
  const text = String(url || '');
  const withoutScheme = text.replace(/^https?:\/\//, '');
  return withoutScheme.replace(/\/([A-Za-z0-9_-]{12,})$/, (_, token) => `/${token.slice(0, 6)}…`);
}

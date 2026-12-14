
// Turns "http://localhost:3001, https://app.example.com/" into exact, normalized origins.
// Throws on anything suspicious, so a typo stops the app at startup.


export function parseOrigins(value: string): string[] {
  const origins = new Set<string>();

  for (const part of value.split(',')) {
    const entry = part.trim();
    if (!entry) continue;

    if (entry === '*') {
      throw new Error(
        "CORS_ORIGINS must list exact origins. '*' is not allowed because the API uses cookies",
      );
    }

    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      throw new Error(`CORS_ORIGINS has an invalid origin: ${entry}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error(`CORS_ORIGINS must use http or https: ${entry}`);
    }

    origins.add(url.origin);
  }

  if (origins.size === 0) throw new Error('CORS_ORIGINS has no origins');
  return [...origins];
}
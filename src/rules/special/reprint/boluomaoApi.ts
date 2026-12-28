export function decodeBoluomaoObf(encoded: string): string {
  const raw = atob(encoded.trim());
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i) ^ ((i % 127) + 1);
  }
  return new TextDecoder("utf-8").decode(bytes);
}

export function pickNextBoluomaoTocPageUrl(
  hrefs: string[],
  visited: Iterable<string>
): string | null {
  const seen = new Set(visited);
  for (const href of hrefs) {
    if (href && !seen.has(href) && /[?&]cp=\d+/.test(href)) {
      return href;
    }
  }
  return null;
}

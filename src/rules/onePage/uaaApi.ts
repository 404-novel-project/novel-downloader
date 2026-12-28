export function parseUaaLimitCode(scriptText: string): number | null {
  const match = scriptText.match(
    /window\.UAA_LIMIT\s*=\s*\{[^}]*?["']?code["']?\s*:\s*["']?(-?\d+)/
  );
  if (!match) {
    return null;
  }
  const code = Number.parseInt(match[1], 10);
  return Number.isNaN(code) ? null : code;
}

export function isUaaReadableAccess(
  accessText: string | null | undefined
): boolean {
  const access = (accessText ?? "").trim();
  return access === "" || access === "游客" || access === "注册会员";
}

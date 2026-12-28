function parseCssNumber(value: string): number | null {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isTransparentColor(value: string): boolean {
  if (value === "transparent") {
    return true;
  }
  if (/^#[0-9a-f]{4}$/.test(value)) {
    return value.endsWith("0");
  }
  if (/^#[0-9a-f]{8}$/.test(value)) {
    return value.endsWith("00");
  }
  const match = value.match(/^rgba?\((.*)\)$/);
  if (!match) {
    return false;
  }
  const inner = match[1].trim();
  let alpha: string | undefined;
  if (inner.includes("/")) {
    alpha = inner.split("/").pop();
  } else {
    const parts = inner.split(",").map((part) => part.trim());
    if (parts.length === 4) {
      alpha = parts[3];
    }
  }
  return alpha !== undefined && parseCssNumber(alpha) === 0;
}

export function isHiddenInlineStyle(
  styleText: string | null | undefined
): boolean {
  if (!styleText) {
    return false;
  }
  const declarations = new Map<string, string>();
  for (const declaration of styleText.split(";")) {
    const separatorIndex = declaration.indexOf(":");
    if (separatorIndex <= 0) {
      continue;
    }
    const property = declaration.slice(0, separatorIndex).trim().toLowerCase();
    const value = declaration
      .slice(separatorIndex + 1)
      .trim()
      .toLowerCase()
      .replace(/\s*!important\s*$/, "");
    if (value) {
      declarations.set(property, value);
    }
  }

  const display = declarations.get("display");
  if (display === "none") {
    return true;
  }
  const visibility = declarations.get("visibility");
  if (visibility === "hidden" || visibility === "collapse") {
    return true;
  }
  const opacity = declarations.get("opacity");
  if (opacity !== undefined && parseCssNumber(opacity) === 0) {
    return true;
  }
  const fontSize = declarations.get("font-size");
  if (fontSize !== undefined && parseCssNumber(fontSize) === 0) {
    return true;
  }
  const color = declarations.get("color");
  if (color !== undefined && isTransparentColor(color)) {
    return true;
  }
  return false;
}

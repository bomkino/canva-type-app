// Style Sync: find the deck's type roles from what's there (by size), let the
// user set each role once, then apply it to every paragraph of that role.

export type RoleId = "display" | "title" | "heading" | "body" | "small";

export type RoleStyle = {
  id: RoleId;
  label: string;
  fontSize: number;
  lineHeight: number; // multiple
  letterSpacing: number; // Canva units (thousandths of an em)
  fontName?: string;
};

export type Sample = { key: string; fontSize: number; fontName?: string; chars: number };

/** Group sizes into up to 5 roles by size. Returns role per sample key. */
export function detectRoles(samples: Sample[]): { roles: RoleStyle[]; assign: Map<string, RoleId> } {
  const sizes = [...new Set(samples.map((s) => Math.round(s.fontSize)))].sort((a, b) => b - a);
  // body = size with most characters
  const byChars = new Map<number, number>();
  samples.forEach((s) => byChars.set(Math.round(s.fontSize), (byChars.get(Math.round(s.fontSize)) ?? 0) + s.chars));
  const body = [...byChars.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 24;
  const roleOf = (size: number): RoleId => {
    if (size < body * 0.85) return "small";
    if (size <= body * 1.15) return "body";
    if (size <= body * 1.8) return "heading";
    if (size <= body * 3.2) return "title";
    return "display";
  };
  const assign = new Map<string, RoleId>();
  const acc = new Map<RoleId, { sizes: number[]; fonts: Map<string, number> }>();
  for (const s of samples) {
    const r = roleOf(s.fontSize);
    assign.set(s.key, r);
    const a = acc.get(r) ?? { sizes: [] as number[], fonts: new Map<string, number>() };
    a.sizes.push(s.fontSize);
    if (s.fontName) a.fonts.set(s.fontName, (a.fonts.get(s.fontName) ?? 0) + s.chars);
    acc.set(r, a);
  }
  const labels: Record<RoleId, string> = { display: "Display", title: "Title", heading: "Heading", body: "Body", small: "Small print" };
  const defaults: Record<RoleId, [number, number]> = { display: [0.9, -20], title: [1.0, -10], heading: [1.15, 0], body: [1.4, 0], small: [1.4, 10] };
  const order: RoleId[] = ["display", "title", "heading", "body", "small"];
  const roles = order
    .filter((r) => acc.has(r))
    .map((r) => {
      const a = acc.get(r)!;
      const mode = mostCommon(a.sizes.map((x) => Math.round(x)));
      const font = [...a.fonts.entries()].sort((p, q) => q[1] - p[1])[0]?.[0];
      return { id: r, label: labels[r], fontSize: mode, lineHeight: defaults[r][0], letterSpacing: defaults[r][1], fontName: font };
    });
  void sizes;
  return { roles, assign };
}

function mostCommon(xs: number[]) {
  const m = new Map<number, number>();
  xs.forEach((x) => m.set(x, (m.get(x) ?? 0) + 1));
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 24;
}

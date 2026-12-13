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

// Ties retain the first size encountered, as in the original stable sort.
function mostFrequent<T>(counts: Map<T, number>) {
  let winner: T | undefined;
  let most = -Infinity;
  for (const [key, n] of counts)
    if (n > most) {
      winner = key;
      most = n;
    }
  return winner;
}

export function classifySizes(byChars: Map<number, number>) {
  const body = mostFrequent(byChars) ?? 24;
  return (size: number): RoleId => {
    if (size < body * 0.85) return "small";
    if (size <= body * 1.15) return "body";
    if (size <= body * 1.8) return "heading";
    if (size <= body * 3.2) return "title";
    return "display";
  };
}

/** Group sizes into up to 5 roles by size. Returns role per sample key. */
export function detectRoles(samples: Sample[]): { roles: RoleStyle[]; assign: Map<string, RoleId> } {
  const byChars = new Map<number, number>();
  for (const sample of samples) {
    const size = Math.round(sample.fontSize);
    byChars.set(size, (byChars.get(size) ?? 0) + sample.chars);
  }
  const roleOf = classifySizes(byChars);
  const assign = new Map<string, RoleId>();
  const acc = new Map<RoleId, { sizes: Map<number, number>; fonts: Map<string, number> }>();
  for (const s of samples) {
    const r = roleOf(s.fontSize);
    assign.set(s.key, r);
    const a = acc.get(r) ?? { sizes: new Map<number, number>(), fonts: new Map<string, number>() };
    const size = Math.round(s.fontSize);
    a.sizes.set(size, (a.sizes.get(size) ?? 0) + 1);
    if (s.fontName) a.fonts.set(s.fontName, (a.fonts.get(s.fontName) ?? 0) + s.chars);
    acc.set(r, a);
  }
  const labels: Record<RoleId, string> = {
    display: "Display",
    title: "Title",
    heading: "Heading",
    body: "Body",
    small: "Small print",
  };
  const defaults: Record<RoleId, [number, number]> = {
    display: [0.9, -20],
    title: [1.0, -10],
    heading: [1.15, 0],
    body: [1.4, 0],
    small: [1.4, 10],
  };
  const order: RoleId[] = ["display", "title", "heading", "body", "small"];
  const roles: RoleStyle[] = [];
  for (const r of order) {
    const a = acc.get(r);
    if (a)
      roles.push({
        id: r,
        label: labels[r],
        fontSize: mostFrequent(a.sizes) ?? 24,
        lineHeight: defaults[r][0],
        letterSpacing: defaults[r][1],
        fontName: mostFrequent(a.fonts),
      });
  }
  return { roles, assign };
}

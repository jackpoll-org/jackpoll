export type Mark = "bold" | "italic" | "strike";

export interface InlineSegment {
  text: string;
  marks: readonly Mark[];
  start: number;
}

interface Run {
  start: number;
  end: number;
  char: string;
  left: number;
}

interface Pair {
  open: Run;
  close: Run;
  mark: Mark;
  size: number;
}

export const MARKS: readonly Mark[] = ["bold", "italic", "strike"];
export const WORD = /[\p{L}\p{N}]/u;
export const SPACE = /[\t-\r\p{Z}]/u;

// Mirrored by InlineFormat.java; both run the cases in __tests__/fixtures/inline-format.json.
// Longer texts stay unformatted: translations and page texts have no length limit of their own.
const MAX_LENGTH = 10_000;

function findPairs(text: string): Pair[] {
  if (text.length > MAX_LENGTH) return [];
  const open: Record<string, Run[]> = { "*": [], "~": [] };
  const pairs: Pair[] = [];
  for (const match of text.matchAll(/\*+|~+/g)) {
    const char = match[0][0];
    const length = match[0].length;
    if (char === "*" ? length > 3 : length !== 2) continue;
    const start = match.index;
    const end = start + length;
    const run: Run = { start, end, char, left: length };
    const before = text.charAt(start - 1);
    const after = text.charAt(end);
    if (before && !SPACE.test(before) && !"([{".includes(before) && !WORD.test(after)) {
      closeRun(run, open[char], open[char === "*" ? "~" : "*"], pairs);
    }
    if (run.left === length && after && !SPACE.test(after) && !")]}".includes(after) && !WORD.test(before)) {
      open[char].push(run);
    }
  }
  return completePairs(pairs);
}

function closeRun(run: Run, open: Run[], others: Run[], pairs: Pair[]): void {
  while (run.left > 0) {
    const opener = open.at(-1);
    if (!opener || (opener.left < 3 && run.left < 3 && opener.left !== run.left)) return;
    const size = Math.min(opener.left, run.left, 2);
    pairs.push({ open: opener, close: run, mark: run.char === "~" ? "strike" : size === 2 ? "bold" : "italic", size });
    opener.left -= size;
    run.left -= size;
    if (opener.left === 0) open.pop();
    while ((others.at(-1)?.start ?? -1) > opener.start) others.pop();
  }
}

function completePairs(pairs: Pair[]): Pair[] {
  const partners = new Map<Run, Run[]>();
  for (const { open, close } of pairs) {
    partners.set(open, [...(partners.get(open) ?? []), close]);
    partners.set(close, [...(partners.get(close) ?? []), open]);
  }
  const broken = new Set([...partners.keys()].filter((run) => run.left > 0));
  for (const run of broken) partners.get(run)?.forEach((partner) => broken.add(partner));
  return pairs.filter((p) => !broken.has(p.open) && !broken.has(p.close));
}

export function parseInline(text: string): InlineSegment[] {
  const pairs = findPairs(text);
  const runs = [...new Set(pairs.flatMap((p) => [p.open, p.close]))].toSorted((a, b) => a.start - b.start);
  const depth: Record<Mark, number> = { bold: 0, italic: 0, strike: 0 };
  const segments: InlineSegment[] = [];
  const changes = new Map<Run, [Mark, number][]>();
  for (const { open, close, mark } of pairs) {
    changes.set(open, [...(changes.get(open) ?? []), [mark, 1]]);
    changes.set(close, [...(changes.get(close) ?? []), [mark, -1]]);
  }
  let from = 0;
  for (const run of [...runs, null]) {
    const to = run?.start ?? text.length;
    if (to > from) {
      segments.push({ text: text.slice(from, to), marks: MARKS.filter((mark) => depth[mark] > 0), start: from });
    }
    if (!run) break;
    for (const [mark, change] of changes.get(run) ?? []) depth[mark] += change;
    from = run.end;
  }
  return segments;
}

export function plainInline(text: string | null | undefined): string {
  return parseInline(text ?? "").map((s) => s.text).join("");
}

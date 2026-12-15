import { MARKS, parseInline, SPACE, WORD, type Mark } from "./inline-format";
import { TOKEN } from "./piping";

const MARKERS: Record<Mark, string> = { bold: "**", italic: "*", strike: "~~" };

interface StyledChar {
  char: string;
  marks: readonly Mark[];
  at: number;
}

function styledChars(text: string): StyledChar[] {
  return parseInline(text).flatMap(({ text: part, marks, start }) =>
    part.split("").map((char, i) => ({ char, marks, at: start + i })),
  );
}

function serialize(chars: readonly StyledChar[], marks: readonly Mark[] = MARKS): string {
  const [mark, ...rest] = marks;
  if (!mark) return chars.map((c) => c.char).join("");
  let out = "";
  for (let i = 0; i < chars.length; ) {
    const marked = chars[i].marks.includes(mark);
    const next = chars.findIndex((c, j) => j > i && c.marks.includes(mark) !== marked);
    const end = next < 0 ? chars.length : next;
    const part = serialize(chars.slice(i, end), rest);
    const content = part.trim();
    out += marked && content ? part.replace(content, () => `${MARKERS[mark]}${content}${MARKERS[mark]}`) : part;
    i = end;
  }
  return out;
}

function wholeWords(text: string, from: number, to: number): [number, number] {
  let [start, end] = [from, to];
  while (start < end && SPACE.test(text[start])) start++;
  while (end > start && SPACE.test(text[end - 1])) end--;
  for (const token of text.matchAll(TOKEN)) {
    const tokenEnd = token.index + token[0].length;
    if (start < tokenEnd && end > token.index) [start, end] = [Math.min(start, token.index), Math.max(end, tokenEnd)];
  }
  while (WORD.test(text.charAt(start - 1))) start--;
  while (WORD.test(text.charAt(end))) end++;
  return [start, end];
}

export function toggleMark(
  text: string,
  selection: { start: number; end: number },
  mark: Mark,
): { text: string; start: number; end: number } {
  const unchanged = { text, ...selection };
  const chars = styledChars(text);
  const plain = chars.map((c) => c.char).join("");
  const toPlain = (offset: number) => chars.filter((c) => c.at < offset).length;
  const [start, end] = wholeWords(plain, toPlain(selection.start), toPlain(selection.end));
  if (start === end) return unchanged;
  const on = !chars.slice(start, end).every((c) => c.marks.includes(mark));
  const next = serialize(
    chars.map((c, i) => {
      if (i < start || i >= end) return c;
      const others = c.marks.filter((m) => m !== mark);
      return { ...c, marks: on ? [...others, mark] : others };
    }),
  );
  const after = styledChars(next);
  if (after.map((c) => c.char).join("") !== plain) return unchanged;
  return { text: next, start: after[start].at, end: after[end - 1].at + 1 };
}

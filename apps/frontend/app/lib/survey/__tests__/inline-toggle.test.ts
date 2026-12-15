import { describe, expect, it } from "vitest";
import { MARKS, plainInline, type Mark } from "../inline-format";
import { toggleMark } from "../inline-toggle";

function toggle(marked: string, mark: Mark): string {
  const start = marked.indexOf("|");
  const end = marked.lastIndexOf("|");
  const text = marked.replaceAll("|", "");
  const next = toggleMark(text, { start, end: end > start ? end - 1 : start }, mark);
  return `${next.text.slice(0, next.start)}|${next.text.slice(next.start, next.end)}|${next.text.slice(next.end)}`;
}

describe("toggleMark", () => {
  it.each<[string, Mark, string]>([
    ["What is |this|?", "bold", "What is **|this|**?"],
    ["What is| this |now", "italic", "What is *|this|* now"],
    ["What is th|is?", "strike", "What is ~~|this|~~?"],
    ["un|believ|able", "bold", "**|unbelievable|**"],
    ["a **|b|** c", "bold", "a |b| c"],
    ["a |**b**| c", "bold", "a |b| c"],
    ["a **b|b** c", "bold", "a |bb| c"],
    ["**a |b| c**", "bold", "**a** |b| **c**"],
    ["|a **b** c|", "bold", "**|a b c|**"],
    ["*a |b* c|", "bold", "*a* ***|b* c|**"],
    ["**|a b|**", "italic", "***|a b|***"],
    ["**a |b|**", "italic", "**a *|b|***"],
    ["Hi {{q|-1}}!", "bold", "Hi **|{{q-1}}|**!"],
    ["Hi {{q-1|}} a|ll", "bold", "Hi **|{{q-1}} all|**"],
    ["a | | b", "bold", "a | | b"],
    ["||", "bold", "||"],
    ["|Preis:|10", "bold", "**|Preis:10|**"],
    ["|Name|*", "bold", "|Name|*"],
    ["5* (|x|)", "bold", "5* (**|x|**)"],
  ])("toggles %j as %s", (before, mark, after) => {
    expect(toggle(before, mark)).toBe(after);
  });

  it("never changes the words and always undoes itself", () => {
    const words = "Why, {{q-1}} is (this) 3*4 „so“ _odd_?";
    for (let start = 0; start <= words.length; start++) {
      for (let end = start; end <= words.length; end++) {
        for (const first of MARKS) {
          for (const second of MARKS) {
            const once = toggleMark(words, { start, end }, first);
            const twice = toggleMark(once.text, { start: 5, end: 16 }, second);
            expect(plainInline(twice.text)).toBe(words);
            expect(toggleMark(once.text, once, first).text).toBe(words);
          }
        }
      }
    }
  });
});

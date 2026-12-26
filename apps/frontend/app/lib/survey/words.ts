export function addWord(words: string[], raw: string): string[] {
  const word = raw.trim().replace(/\s+/g, " ");
  const known = words.some((w) => w.toLowerCase() === word.toLowerCase());
  return !word || known ? words : [...words, word];
}

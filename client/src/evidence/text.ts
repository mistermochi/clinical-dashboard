// Concept-match text primitives: normalisation, term occurrences (split from evidence.ts).

/* ---------- relevance: where does the concept actually match? ---------- */

/** Lowercase, diacritic-free, punctuation as spaces, padded for phrase tests. */
export function normText(s: string): string {
  const clean = s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return clean ? ` ${clean} ` : " ";
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Short all-caps aliases (AF, GDM) match case-sensitively as whole words. */
export function isAbbreviation(term: string): boolean {
  return /^[A-Z][A-Z0-9]{1,5}$/.test(term.trim());
}

export function termOccurrences(term: string, raw: string, normed: string): number {
  if (isAbbreviation(term)) {
    return raw.match(new RegExp(`\\b${escapeRegExp(term.trim())}\\b`, "g"))?.length ?? 0;
  }
  const phrase = normText(term).trim();
  if (!phrase) return 0;
  const variants = [phrase, `${phrase}s`];
  if (phrase.endsWith("s")) variants.push(phrase.slice(0, -1));
  let count = 0;
  for (const variant of variants) {
    let at = normed.indexOf(` ${variant} `);
    while (at !== -1) {
      count++;
      at = normed.indexOf(` ${variant} `, at + variant.length);
    }
  }
  return count;
}

/**
 * Every word of the term present in the text (any order), allowing a
 * shared stem for long words: osteoporosis/osteoporotic,
 * diabetes/diabetic, hypertension/hypertensive. Catches MeSH's reversed
 * forms too ("Diabetes, Gestational").
 */
export function allWordsIn(term: string, normed: string): boolean {
  const words = normText(term).trim().split(" ").filter((w) => w.length >= 3);
  if (!words.length) return false;
  const tokens = normed.trim().split(" ");
  return words.every((word) =>
    tokens.some(
      (token) =>
        token === word ||
        token === `${word}s` ||
        word === `${token}s` ||
        (word.length >= 8 && token.startsWith(word.slice(0, 6))) ||
        (token.length >= 8 && word.startsWith(token.slice(0, 6))),
    ),
  );
}

/** Lower case, without accents: "Pärt" is found as "part" and the other way round. */
function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The words of a name or a query, as the Mac app splits them: letters and digits, folded. */
export function searchWords(text: string): string[] {
  return fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Whether every word of the query begins a word of `text`. */
export function matchesWords(text: string, query: string[]): boolean {
  const words = searchWords(text);
  return query.every((q) => words.some((w) => w.startsWith(q)));
}

/** Whether `name` holds the query as typed, anywhere in it. */
export function nameContains(name: string, query: string): boolean {
  const q = fold(query.trim());
  return q !== '' && fold(name).includes(q);
}

/** How well a name fits: 0 it is the query, 1 begins with it, 2 holds its words, 3 not by name. */
function nameRank(name: string, query: string[]): number {
  const text = searchWords(name).join(' ');
  const wanted = query.join(' ');
  if (text === wanted) return 0;
  if (text.startsWith(wanted)) return 1;
  return matchesWords(name, query) ? 2 : 3;
}

/**
 * What was asked for first: entries named like the query, the best fit on top, then the ones the
 * search found another way (by a song in them). Several names count in turn — an album's title
 * before its artist. Otherwise the order stays.
 */
export function byName<T>(list: T[], query: string, ...names: Array<(entry: T) => string>): T[] {
  const words = searchWords(query);
  const rank = (entry: T) => {
    const i = names.findIndex((name) => nameRank(name(entry), words) < 3);
    return i < 0 ? names.length * 3 : i * 3 + nameRank(names[i]!(entry), words);
  };
  return list
    .map((entry) => ({ entry, rank: rank(entry) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ entry }) => entry);
}

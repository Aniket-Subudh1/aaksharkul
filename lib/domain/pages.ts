// A page of a list made of parts one after the other, each with its own order: what to skip and to read in each part,
// from how many each holds. A part with nothing on the page is left out.
export function pageAcross(
  counts: readonly number[],
  page: number,
  size: number,
): { part: number; skip: number; limit: number }[] {
  const [from, to] = [(page - 1) * size, page * size];
  let before = 0;
  return counts.flatMap((count, part) => {
    const skip = Math.max(0, from - before);
    const limit = Math.min(count, to - before) - skip;
    before += count;
    return limit > 0 ? [{ part, skip, limit }] : [];
  });
}

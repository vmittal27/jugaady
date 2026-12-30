export const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US")}`;

/** Each option's share of the votes, from 0 to 1, and whether it came top. */
export function pollResults(counts: number[]) {
  const total = counts.reduce((sum, votes) => sum + votes, 0);
  const most = Math.max(...counts);
  return counts.map((votes) => ({
    votes,
    share: total ? votes / total : 0,
    top: votes > 0 && votes === most,
  }));
}

export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

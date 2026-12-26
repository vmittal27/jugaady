export const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US")}`;

export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

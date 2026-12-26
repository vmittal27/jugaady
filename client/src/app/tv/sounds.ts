import type { Phase } from "@/lib/protocol";

export type SoundName = "buzz" | "times-up";

/**
 * The sound to play when the game moves from one phase to the next. Undoing a
 * ruling also returns to "answering", but silently: nobody buzzed.
 */
export function soundFor(before: Phase, after: Phase): SoundName | null {
  if (before.kind !== "clue" || after.kind !== "clue") return null;
  if (before.clue.clueId !== after.clue.clueId) return null;
  const from = before.clue.step;
  const to = after.clue.step;
  const undone = after.clue.lockedOutTeamIds.length < before.clue.lockedOutTeamIds.length;
  if (from.kind === "live" && to.kind === "answering" && !undone) return "buzz";
  if (from.kind === "live" && to.kind === "closed" && to.reason === "timeUp") return "times-up";
  if (from.kind === "answering" && to.kind === "answering" && !from.timeUp && to.timeUp) {
    return "times-up";
  }
  return null;
}

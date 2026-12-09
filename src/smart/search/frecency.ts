// Frecency of picked search results (H-10 implements). Ids are result/intent ids.

export function recordPick(id: string): void {
  void id;
}

/** Multiplier >= 1 for results the user picks often / recently. */
export function frecencyBoost(id: string): number {
  void id;
  return 1;
}

// This is the dedicated machine's monthly cap before credits. A scoped
// credential cannot see other products or the organization's invoice.
export type ServerBudgetInfo = {
  limitCents: number;
  spentCents: number | null;
  reached: boolean;
};

export function remainingCents(budget: ServerBudgetInfo) {
  if (budget.reached) return 0;
  if (budget.spentCents === null) return null;
  return Math.max(0, budget.limitCents - budget.spentCents);
}

export const activePlan = (state) => state.plans.find((plan) => plan.id === state.activePlanId) ?? null;

export const planIdFor = (sourceHash, importedAt) => `plan-${importedAt}-${String(sourceHash).slice(0, 12)}`;

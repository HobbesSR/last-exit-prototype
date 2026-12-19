/**
 * The builder-generation SDK (20.3, 20.9): the reusable utilities builders use during micro
 * generation, gathered by scope. Each scope's file states the rule for what belongs in it. A name
 * belongs in the SDK only if a builder could use it while building a region, as mechanics rather
 * than content. A builder passes its content (pieces, tables, densities, filters) to the mechanics,
 * and keeps any exception of its region type in its own module. No catalogue (strategies and
 * their content stay in `strategies/` and `placeables/`), no building appearance
 * (`building/appearance.ts`), no live game state, no runtime ID allocator, and no explorer or lab
 * tooling (`decomposition/` exports only what production allocation uses; labs import the rest there).
 */

export * from './sdk/facts.ts';
export * from './sdk/construction.ts';
export * from './sdk/placement.ts';
export * from './sdk/composition.ts';
export * from './sdk/checks.ts';
export * from './sdk/buildings.ts';

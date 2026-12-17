import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegion, REGION_TYPES } from '../map/micro/region-types.ts';
import { builtRegion } from '../map/micro/result.ts';
import { attestPortalConnectivity, BuilderContractError } from '../map/micro/attestation.ts';
import { dispatchDelegationPartition, executeDelegation, executionLeaves, flattenDelegationResult } from '../map/micro/delegation-execute.ts';
import { saveDelegationSnapshot, readDelegationSnapshot } from '../map/micro/delegation-snapshot.ts';
import { diagnoseRegion } from '../map/micro/diagnose.ts';
import { validateBriefPartition } from '../map/micro/delegation.ts';
import { rect } from '../shared/shape.ts';

const cells = (x, y, w, h) => Array.from({ length: w * h }, (_, i) => ({ x: x + i % w, y: y + Math.floor(i / w) }));
const makeBrief = (id = 'att-root', type = 'custom', w = 12, h = 6) => ({
  id,
  seed: 42,
  type,
  cellSize: 40,
  cells: cells(0, 0, w, h),
  zones: [{ tier: 1, bonus: 0, cells: cells(0, 0, w, h) }],
  portals: [
    { id: 'west', axis: 'v', x: 0, y: 2, length: 2 },
    { id: 'east', axis: 'v', x: w, y: 2, length: 2 },
  ],
});

const wallElement = (label, x, y, w, h) => ({
  label,
  x,
  y,
  template: { w, h, parts: [{ part: 'obstacle', kind: 'wall', shape: rect(0, 0, w, h) }] },
});

test('forgotten direct sign-off is rejected with builder and brief identity', () => {
  const registry = {
    custom: brief => builtRegion(brief, [], []),
  };
  assert.throws(
    () => buildRegion(makeBrief('direct-forgot', 'custom'), registry),
    error => error instanceof BuilderContractError
      && error.builder === 'custom'
      && error.briefId === 'direct-forgot'
      && /missing portal-connectivity attestation/.test(error.message),
  );
});

test('speculative or reused attestation cannot sign off a different result or invocation', () => {
  const speculativeRegistry = {
    custom: brief => {
      const speculative = builtRegion(brief, [], []);
      attestPortalConnectivity(speculative);
      return builtRegion(brief, [wallElement('other', 40, 0, 40, 40)], []);
    },
  };
  assert.throws(
    () => buildRegion(makeBrief('speculative-mismatch', 'custom'), speculativeRegistry),
    error => error instanceof BuilderContractError && /does not match the final result/.test(error.message),
  );

  let cached;
  const reuseRegistry = {
    custom: brief => {
      if (!cached) {
        cached = attestPortalConnectivity(builtRegion(brief, [], []));
      }
      return cached;
    },
  };
  assert.ok(buildRegion(makeBrief('first-call', 'custom'), reuseRegistry));
  assert.throws(
    () => buildRegion(makeBrief('first-call', 'custom'), reuseRegistry),
    error => error instanceof BuilderContractError && /missing portal-connectivity attestation/.test(error.message),
  );
});

test('stale parent attestation after delegation is rejected', () => {
  const registry = {
    parent: {
      version: 'p-1',
      build(brief, context) {
        const preSplit = builtRegion(brief, [], []);
        context.attest(preSplit);
        context.delegate([{ key: 'east', type: 'open', cells: cells(8, 0, 4, 6) }]);
        // Forgot to re-attest for the post-split retained brief (which now has a paired crossing).
        return builtRegion(context.brief, [], []);
      },
    },
    open: { version: 'o-1', build: REGION_TYPES.open },
  };
  assert.throws(
    () => executeDelegation(makeBrief('stale-parent', 'parent'), registry),
    error => error instanceof BuilderContractError
      && error.builder === 'parent'
      && error.briefId === 'stale-parent'
      && /missing portal-connectivity attestation/.test(error.message),
  );
});

test('missing nested sign-off at depth 2 and in initial partitions is rejected', () => {
  const nestedRegistry = {
    parent: {
      version: 'p-1',
      build(_brief, context) {
        context.delegate([{ key: 'outer', type: 'child', cells: cells(8, 0, 6, 4) }]);
        return context.attest(builtRegion(context.brief, [], []));
      },
    },
    child: {
      version: 'c-1',
      build(_brief, context) {
        context.delegate([{ key: 'inner', type: 'leaf', cells: cells(10, 0, 4, 2) }]);
        return context.attest(builtRegion(context.brief, [], []));
      },
    },
    leaf: {
      version: 'l-1',
      build(brief) {
        return builtRegion(brief, [], []);
      },
    },
  };
  const nestedBrief = makeBrief('nested-root', 'parent', 16, 6);
  assert.throws(
    () => executeDelegation(nestedBrief, nestedRegistry),
    error => error instanceof BuilderContractError
      && error.builder === 'leaf'
      && error.briefId === 'nested-root/delegate/outer/delegate/inner'
      && /missing portal-connectivity attestation/.test(error.message),
  );

  const input = makeBrief('part-root', 'parent', 12, 6);
  const crossing = { id: 'mid', axis: 'v', x: 6, y: 2, length: 2 };
  const partition = [
    { ...makeBrief('part-root/left', 'leaf', 6, 6), cells: cells(0, 0, 6, 6), zones: [{ tier: 1, bonus: 0, cells: cells(0, 0, 6, 6) }], portals: [input.portals[0], crossing] },
    { ...makeBrief('part-root/right', 'leaf', 6, 6), cells: cells(6, 0, 6, 6), zones: [{ tier: 1, bonus: 0, cells: cells(6, 0, 6, 6) }], portals: [crossing, input.portals[1]] },
  ];
  assert.throws(
    () => dispatchDelegationPartition(input, partition, nestedRegistry),
    error => error instanceof BuilderContractError
      && error.builder === 'leaf'
      && error.briefId === 'part-root/left',
  );
});

test('builder-specific reasoning without SDK validation succeeds and false promises remain diagnosable across intermediate boundaries', () => {
  const honestRegistry = {
    custom: brief => {
      // Places obstacles only outside the middle y=[2,4) portal band by construction, without calling validatePortalReach.
      const topCrate = wallElement('top-crate', 200, 0, 40, 40);
      return attestPortalConnectivity(builtRegion(brief, [topCrate], []));
    },
  };
  const honest = buildRegion(makeBrief('honest', 'custom'), honestRegistry);
  assert.deepEqual(diagnoseRegion(honest), []);

  // A child falsely attests while blocking its own intermediate crossings, even though
  // the parent's retained bypass keeps the flattened region passable.
  const falsePromiseRegistry = {
    parent: {
      version: 'p-1',
      build(_brief, context) {
        const dispatch = context.delegate([
          { key: 'west-lot', type: 'liar', cells: cells(4, 0, 4, 3) },
          { key: 'east-lot', type: 'open', cells: cells(8, 0, 4, 3) },
        ]);
        assert.equal(dispatch.prepared.children.length, 2);
        return context.attest(builtRegion(context.brief, [], []));
      },
    },
    liar: {
      version: 'liar-1',
      build(brief, context) {
        // Blocks x=5..6 across y=0..3 inside liar's fill, severing its crossings at x=4 and x=8.
        const blocker = wallElement('seal', 200, 0, 40, 120);
        return context.attest(builtRegion(brief, [blocker], []));
      },
    },
    open: { version: 'o-1', build: REGION_TYPES.open },
  };
  const node = executeDelegation(makeBrief('false-root', 'parent', 16, 6), falsePromiseRegistry);
  const leaves = executionLeaves(node);
  assert.deepEqual(validateBriefPartition(node.input, leaves.map(r => r.brief)), []);
  assert.deepEqual(diagnoseRegion(flattenDelegationResult(node)), [], 'flattened region hides the broken intermediate child boundary');
  const leafErrors = leaves.flatMap(leaf => diagnoseRegion(leaf));
  assert.ok(leafErrors.length > 0, 'geometry diagnostics detect false promise on intermediate child boundary');

  // Snapshot recovery: full snapshot recovers without registry; omitted-result snapshot re-runs attestation.
  const full = saveDelegationSnapshot(node);
  assert.deepEqual(readDelegationSnapshot(full), node);
  const omitted = saveDelegationSnapshot(node, { omitResults: true });
  assert.deepEqual(readDelegationSnapshot(omitted, falsePromiseRegistry), node);
  const unattestedRegistry = {
    ...falsePromiseRegistry,
    liar: {
      version: 'liar-1',
      build(brief) {
        return builtRegion(brief, [wallElement('seal', 200, 0, 40, 120)], []);
      },
    },
  };
  assert.throws(
    () => readDelegationSnapshot(omitted, unattestedRegistry),
    error => error instanceof BuilderContractError && error.builder === 'liar',
  );
  assert.deepEqual(flattenDelegationResult(node).elements.length, 1);
});

test('post-attestation mutation, brief mutation and speculative preparation cannot sign off a result', () => {
  const mutatedResultRegistry = {
    custom: brief => {
      const res = attestPortalConnectivity(builtRegion(brief, [], []));
      res.elements.push(wallElement('sneaky', 200, 0, 40, 240));
      return res;
    },
  };
  assert.throws(
    () => buildRegion(makeBrief('mutated-result', 'custom'), mutatedResultRegistry),
    error => error instanceof BuilderContractError && /does not match the final result/.test(error.message),
  );

  const mutatedBriefRegistry = {
    custom: brief => {
      brief.portals = [];
      return attestPortalConnectivity(builtRegion(brief, [], []));
    },
  };
  assert.throws(
    () => buildRegion(makeBrief('mutated-brief', 'custom'), mutatedBriefRegistry),
    error => error instanceof BuilderContractError && /does not match the current retained brief/.test(error.message),
  );

  const speculativeReceiverRegistry = {
    parent: {
      version: 'p-1',
      build(brief, context) {
        context.prepareDelegation([{ key: 'east', type: 'probe', cells: cells(8, 0, 4, 6) }]);
        // Parent never attested itself; receiver's speculative attestation cannot sign off parent.
        return builtRegion(brief, [], []);
      },
    },
    probe: {
      version: 'pr-1',
      receiving: child => {
        attestPortalConnectivity(builtRegion(child, [], []));
        return 'rejected';
      },
      build: brief => attestPortalConnectivity(builtRegion(brief, [], [])),
    },
  };
  assert.throws(
    () => executeDelegation(makeBrief('spec-parent', 'parent', 16, 6), speculativeReceiverRegistry),
    error => error instanceof BuilderContractError && error.builder === 'parent' && /missing portal-connectivity attestation/.test(error.message),
  );
});

test('trivial open, explicit empty, depth fallback and builder-empty paths succeed', () => {
  assert.equal(buildRegion(makeBrief('open-1', 'open')).version, 'region-2');
  const explicitEmpty = executeDelegation(makeBrief('empty-1', 'empty'), {});
  assert.equal(explicitEmpty.actualBuilder, 'empty');
  assert.equal(explicitEmpty.fallbackKind, 'explicit-empty');

  const depthFallbackRegistry = {
    parent: {
      version: 'p-1',
      build(_brief, context) {
        context.delegate([{ key: 'lobe', type: 'unregistered', cells: cells(8, 0, 4, 4) }]);
        return context.attest(builtRegion(context.brief, [], []));
      },
    },
  };
  const bounded = executeDelegation(makeBrief('depth-1', 'parent', 16, 6), depthFallbackRegistry, { maxDepth: 0 });
  assert.equal(bounded.children[0].fallbackKind, 'depth-limit');
  assert.equal(bounded.children[0].actualBuilder, 'empty');

  // Unattested return with a mismatched brief reports missing attestation (not stale).
  const forgotWrongBrief = {
    custom: brief => builtRegion({ ...brief, portals: [] }, [], []),
  };
  assert.throws(
    () => buildRegion(makeBrief('forgot-wrong-brief', 'custom'), forgotWrongBrief),
    error => error instanceof BuilderContractError && /missing portal-connectivity attestation/.test(error.message),
  );
});

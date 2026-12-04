// Splits a directory of `node --cpu-prof` profiles by where the CPU went (#1535, 22560).
// Usage: node tools/perf/cpu-profile-split.mjs <dir of .cpuprofile files> [--focus=<function>] [--top=N]
//
// Each sample is credited to the deepest frame in a `map/` file, so time in `shared/` and libraries
// (Clipper, free-space, Delaunator) counts toward the map stage that called it. The tables are that
// owner by file and by function, and the leaf frame's file (self time).
//
// Function labels carry the line they start on. `--focus=discoverCordWitness` adds three tables for the samples under that function (its outermost
// frame on each stack): by its caller, by its direct callee, and by leaf function. Recursion counts once.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const dir = args.find(a => !a.startsWith('--'));
const focus = args.find(a => a.startsWith('--focus='))?.slice(8);
const top = Number(args.find(a => a.startsWith('--top='))?.slice(6) ?? 30);
if (!dir) throw new Error('Usage: node tools/perf/cpu-profile-split.mjs <dir> [--focus=<function>] [--top=N]');
// Paths relative to the repository, whichever checkout or worktree profiled.
const root = new URL('../..', import.meta.url).href.replace(/\/$/, '');
const rel = (url) => {
  if (url.startsWith(root)) return url.slice(root.length + 1);
  const i = url.search(/\/(map|shared|server|client|tools|tests|node_modules)\//);
  return i < 0 ? url : url.slice(i + 1);
};
const add = (m, k, us) => m.set(k, (m.get(k) ?? 0) + us);
const owner = new Map(), self = new Map(), fn = new Map(), callers = new Map(), callees = new Map(), leaves = new Map();
let total = 0, focused = 0, files = 0;
for (const name of readdirSync(dir).filter((f) => f.endsWith('.cpuprofile'))) {
  files++;
  const p = JSON.parse(readFileSync(join(dir, name), 'utf8'));
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  // Line numbers (1-based) tell a file's anonymous closures apart.
  const label = (n) => `${rel(n.callFrame.url) || '(native)'} ${n.callFrame.functionName || '(anonymous)'}${n.callFrame.url ? `:${n.callFrame.lineNumber + 1}` : ''}`;
  for (let i = 0; i < p.samples.length; i++) {
    const us = p.timeDeltas[i + 1] ?? 0;
    const stack = [];
    for (let id = p.samples[i]; id !== undefined; id = parent.get(id)) stack.push(byId.get(id));
    const leaf = stack[0];
    add(self, rel(leaf.callFrame.url) || leaf.callFrame.functionName, us);
    const own = stack.find((n) => /^map\//.test(rel(n.callFrame.url)));
    if (own) add(fn, label(own), us);
    add(owner, own ? rel(own.callFrame.url) : `(none) ${rel(leaf.callFrame.url) || leaf.callFrame.functionName}`, us);
    total += us;
    if (focus) {
      // Outermost frame of the focused function, so recursion and nested calls count once.
      let at = -1;
      for (let j = stack.length - 1; j >= 0; j--) if (stack[j].callFrame.functionName === focus) { at = j; break; }
      if (at >= 0) {
        focused += us;
        add(callers, stack[at + 1] ? label(stack[at + 1]) : '(root)', us);
        add(callees, at > 0 ? label(stack[at - 1]) : '(self)', us);
        add(leaves, label(leaf), us);
      }
    }
  }
}
const show = (title, m, n, of = total) => {
  console.log(`\n## ${title}`);
  for (const [k, v] of [...m].sort((a, b) => b[1] - a[1]).slice(0, n))
    console.log(`${(v / 1e6).toFixed(1).padStart(8)} s ${(100 * v / of).toFixed(1).padStart(5)}%  ${k}`);
};
console.log(`${files} profiles, ${(total / 1e6).toFixed(1)} s sampled`);
show('deepest map/ file', owner, top); show('deepest map/ function', fn, top); show('leaf file (self)', self, top);
if (focus) {
  console.log(`\n# Under ${focus}: ${(focused / 1e6).toFixed(1)} s, ${(100 * focused / total).toFixed(1)}% of sampled (shares below are of this)`);
  show(`${focus}: caller`, callers, top, focused); show(`${focus}: direct callee`, callees, top, focused); show(`${focus}: leaf function`, leaves, top, focused);
}

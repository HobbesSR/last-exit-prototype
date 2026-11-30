# Build a scratch copy whose core times the tick's stages (#1469, 42.85); never use its WASM for production.
# Run from the repository root, then in the scratch root run `node tools/build-core.mjs` and
# `node tools/perf/body-ceiling.mjs ...`, which reports the stage marks when the core provides them.
from pathlib import Path
from shutil import copy2
import subprocess


root = Path('test-results/1469-instrumented').resolve()
files = subprocess.check_output(['git', 'ls-files', '-z'], text=True, encoding='utf-8')
for name in files.split('\0'):
    source = Path(name)
    if not source.is_file():
        continue
    target = root / source
    target.parent.mkdir(parents=True, exist_ok=True)
    copy2(source, target)


def edit(relative, anchor, replacement):
    source = root / relative
    text = source.read_text(encoding='utf-8')
    if text.count(anchor) != 1:
        raise RuntimeError(f'{relative}: expected a single occurrence of {anchor!r}')
    source.write_text(text.replace(anchor, replacement), encoding='utf-8')


def wrap(relative, statement, mark, prefix='super::'):
    # Mark around one statement; a `let` keeps its binding.
    edit(relative, statement, f'{prefix}bench_mark({mark});\n{statement}\n{prefix}bench_mark({mark});')


mod = 'rust/core/src/tick/mod.rs'
edit(mod, 'mod apply;', '''mod apply;

#[link(wasm_import_module = "bench")]
unsafe extern "C" {
    fn tick_measure(id: u32);
}

pub(crate) fn bench_mark(id: u32) {
    unsafe { tick_measure(id) }
}
''')
# 0 bot planning, 1 the intake's before-solve snapshot, 2 the solve, 3 resolve, 4 apply (claims, placement,
# capture and the change list), 5 the output words and presentation (codec), 6 the whole core tick.
wrap(mod, '''        let generated =
            bot_rules.map_or_else(Vec::new, |rules| bots::collect(self, rules, tick, &inbound));''', 0, '')
wrap(mod, '''        apply::reward_kills(&mut self.state, &inbound, &mut intake_facts);
        let bodies = self.bodies.before_solve();''', 1, '')
wrap(mod, '        let solved = self.bodies.step(&writes.motors, &impulses, &writes.tethers);', 2, '')
edit(mod, '        let effects = mechanics.resolve(', '        bench_mark(3);\n        let effects = mechanics.resolve(')
edit(mod, '''        intake_facts.extend(writes.facts);
        let (mut changes, mut discontinuities) = self.apply(''', '''        bench_mark(3);
        intake_facts.extend(writes.facts);
        bench_mark(4);
        let (mut changes, mut discontinuities) = self.apply(''')
edit(mod, '''        for (body, request) in teleported {
            if let Some(pose) = self.bodies.pose(body) {''', '''        bench_mark(4);
        for (body, request) in teleported {
            if let Some(pose) = self.bodies.pose(body) {''')
codec = 'rust/core/src/tick/codec.rs'
edit(codec, '''        let Some(tick) = self.game.step_with_bots(&self.rules, Some(&self.rules)) else {
            return false;
        };''', '''        super::bench_mark(6);
        let Some(tick) = self.game.step_with_bots(&self.rules, Some(&self.rules)) else {
            super::bench_mark(6);
            return false;
        };
        super::bench_mark(5);''')
edit(codec, '''            self.rules.hazards.mine.blast,
        );
        put_effects(&mut self.output, made);''', '''            self.rules.hazards.mine.blast,
        );
        put_effects(&mut self.output, made);
        super::bench_mark(5);''')
edit(codec, '''                self.presented.learn(actor, self.game.memory(actor));
            }
        }
        true''', '''                self.presented.learn(actor, self.game.memory(actor));
            }
        }
        super::bench_mark(6);
        true''')
edit('shared/core.ts', '  const { instance } = await WebAssembly.instantiate(bytes, {});', '''  const marks = new Float64Array(8), open = new Float64Array(8).fill(-1);
  (globalThis as { __bodyMarks?: Float64Array }).__bodyMarks = marks;
  const { instance } = await WebAssembly.instantiate(bytes, { bench: { tick_measure(id: number) {
    const now = performance.now();
    if (open[id]! >= 0) { marks[id]! += now - open[id]!; open[id] = -1; } else open[id] = now;
  } } });''')
print(root)

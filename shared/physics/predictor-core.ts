import type { CoreExports } from '../core.ts';
import { getPredicted, putPredictionFrame, putPredictionInput, putPredictionMap } from '../simulation/tick-layout.generated.ts';
import type { Predicted, PredictionFrame, PredictionInput, PredictionMap } from '../simulation/tick-layout.generated.ts';
import { WordReader, WordWriter } from '../simulation/words.ts';

/** More words than a `Predicted` has. */
const ANSWER_WORDS = 16;
const live = new FinalizationRegistry<{ core: CoreExports; pointer: number }>(({ core, pointer }) => core.predictor_free(pointer));

export interface Predictor {
  /** The server's frame. Anything after it is replayed. */
  correct(frame: PredictionFrame): Predicted;
  /** An input as it is sent, or null before any frame. */
  input(input: PredictionInput): Predicted | null;
  dispose(): void;
}

/** The local player's prediction in the core (`rust/core/src/tick/prediction.rs`). */
export function createPredictor(core: CoreExports, map: PredictionMap): Predictor {
  const passing = (write: (w: WordWriter) => void, use: (pointer: number, length: number) => number): number => {
    const w = new WordWriter();
    write(w);
    const words = w.done(), buffer = core.core_alloc(words.byteLength) >>> 0;
    try {
      new Float64Array(core.memory.buffer, buffer, words.length).set(words);
      return use(buffer, words.length) >>> 0;
    } finally { core.core_free(buffer, words.byteLength); }
  };
  const answer = (at: number) => at ? getPredicted(new WordReader(new Float64Array(core.memory.buffer, at, ANSWER_WORDS))) : null;
  let pointer = passing(w => putPredictionMap(w, map), core.predictor_new);
  if (!pointer) throw new Error('the core rejected the prediction map');
  const open = () => { if (!pointer) throw new Error('the predictor is disposed'); return pointer; };
  const predictor: Predictor = {
    correct(frame) {
      const predicted = answer(passing(w => putPredictionFrame(w, frame), (at, length) => core.predictor_correct(open(), at, length)));
      if (!predicted) throw new Error('the core rejected a prediction frame');
      return predicted;
    },
    input: input => answer(passing(w => putPredictionInput(w, input), (at, length) => core.predictor_input(open(), at, length))),
    dispose() {
      if (!pointer) return;
      live.unregister(predictor);
      core.predictor_free(pointer);
      pointer = 0;
    },
  };
  live.register(predictor, { core, pointer }, predictor);
  return predictor;
}

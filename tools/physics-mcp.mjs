import { labOutput } from './lab-preview.mts';
import { PhysicsLab, sceneConfig } from '../public/dev/physics-lab-model.js';
import { stateFragment } from '../map/tools/tool-state.ts';
import { devOrigin } from '../map/tools/dev-origin.mts';

export const PHYSICS_TOOLS = [{ name: 'physics_run', description: 'Replay a physics state and describe the resulting frame.', inputSchema: { type: 'object', properties: { state: { type: 'object' }, scene: { type: 'string' }, seed: { type: 'integer' }, picture: { type: 'boolean' }, out: { type: 'string' } } } }];

export async function invokePhysicsTool(name, args = {}) {
  if (name !== 'physics_run') throw new Error(`Unknown physics tool ${name}`);
  if (args.state !== undefined && (args.scene !== undefined || args.seed !== undefined)) {
    throw new Error('Provide a physics state or a scene and seed');
  }
  const lab = new PhysicsLab();
  try {
    if (args.state !== undefined) await lab.loadState(args.state);
    else await lab.start(sceneConfig(args.scene, args.seed));
    const state = lab.getState();
    const link = new URL('/dev/physics', devOrigin());
    link.hash = await stateFragment(state);
    return labOutput({ state, description: lab.describe(), link: link.href }, args);
  } finally {
    lab.dispose();
  }
}

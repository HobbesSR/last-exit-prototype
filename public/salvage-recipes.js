// Face marks in the unturned obstacle's unit box. String colours use scene ink.
import { mix, U, L } from './palette.js';

const rust = mix(U.oxidizedMetal, L.weatheredCoral, .5);
const steel = mix(U.coolConcrete, L.motelTurquoise, .35);
const timber = mix(L.awningsYellow, U.coolConcrete, .45);
const patch = (color, alpha, ...points) => ({ color, alpha, points });
const disc = (color, x, y, radius) => ({ color, alpha: 1, x, y, radius });

const banks = [rust, steel, timber].map(top => [
  patch('outline', .46, [.04,.2], [.42,.37], [.61,.24], [.96,.41], [.91,.88], [.08,.73]),
  patch(top, .96, [.04,.2], [.38,.12], [.54,.28], [.9,.18], [.96,.52], [.5,.62], [.15,.49]),
  patch('outline', .56, [.21,.07], [.27,.07], [.3,.93], [.24,.93]),
  patch('outline', .56, [.73,.07], [.79,.07], [.76,.93], [.7,.93]),
]);

const appliance = [
  patch('outline', .66, [.13,.12], [.87,.12], [.87,.28], [.13,.28]),
  disc('outline', .5, .57, .25),
  disc(steel, .5, .57, .18),
  patch(rust, .92, [.21,.14], [.42,.14], [.42,.26], [.21,.26]),
];

const scraps = [
  patch('outline', .5, [.1,.47], [.48,.17], [.89,.34], [.82,.7], [.52,.9], [.16,.72]),
  patch(rust, .96, [.11,.37], [.43,.11], [.68,.31], [.56,.47], [.41,.42], [.25,.63]),
  patch(steel, 1, [.32,.65], [.61,.31], [.88,.5], [.67,.8], [.49,.74]),
];
const grille = [
  ...scraps,
  patch(U.coolConcrete, .95, [.28,.33], [.72,.22], [.8,.55], [.36,.66]),
  ...[.36, .49, .62].map(x => {
    const y = .37 - (x - .36) / 4;
    return patch('outline', .65, [x,y], [x+.06,y-.015], [x+.105,y+.18], [x+.045,y+.195]);
  }),
];
const tyre = [
  ...scraps,
  disc(U.structuralVoid, .58, .46, .27),
  disc(steel, .58, .46, .14),
  patch(rust, .92, [.28,.54], [.41,.56], [.54,.74], [.37,.7]),
];
const boards = [
  ...scraps,
  patch(timber, 1, [.14,.38], [.22,.3], [.69,.71], [.61,.79]),
  patch('outline', .5, [.26,.72], [.66,.17], [.71,.22], [.31,.77]),
  patch(timber, 1, [.28,.73], [.68,.18], [.78,.26], [.38,.81]),
];

const stack = [
  patch('outline', .82, [.06,.09], [.91,.06], [.96,.87], [.12,.94]),
  patch(rust, 1, [.08,.14], [.78,.06], [.94,.32], [.72,.53], [.13,.42]),
  patch(steel, 1, [.13,.54], [.5,.39], [.84,.49], [.91,.81], [.18,.88]),
  patch('outline', .56, [.23,.04], [.29,.04], [.38,.96], [.32,.96]),
  patch('outline', .56, [.66,.04], [.72,.04], [.8,.92], [.74,.92]),
  disc(U.structuralVoid, .55, .43, .22),
  disc(steel, .55, .43, .12),
];

const heaps = [grille, tyre, boards];
export const salvageRecipes = { bank: banks, heap: heaps, 'large-heap': heaps, tall: [appliance, appliance, stack] };

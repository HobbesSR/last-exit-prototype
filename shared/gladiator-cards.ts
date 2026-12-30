import type { Kit, MatchContent } from './types.ts';

type HunterKit = Extract<Kit, 'pyromaniac' | 'frost' | 'hook' | 'brawler'>;
type KitGuide = {
  weapon: string;
  skill: string;
  ultimate: string;
  weaponTip: string;
  skillTip: string;
  ultimateTip: string;
};

const kits: Record<HunterKit, KitGuide> = {
  pyromaniac: {
    weapon: 'Flamethrower', skill: 'Jet boost', ultimate: 'Afterburner',
    weaponTip: 'Hold to burn runners in the cone and cut their maximum health. Fuel is unlimited. Release to cool before the nozzle locks at 100%.',
    skillTip: 'Surge toward your aim. Steer through the turn and keep firing.',
    ultimateTip: 'Steer the fire ring into runners. You can only steer until the jets cut out.',
  },
  frost: {
    weapon: 'Rivet gun', skill: 'Shatter', ultimate: 'Cold front',
    weaponTip: 'Hold to fire rivets. Each hit slows a runner, up to three marks. Your shield recharges after a break in combat.',
    skillTip: 'Hit the first runner in your sights. Spend your marks on that runner for extra damage, ending their slow.',
    ultimateTip: 'Send a wide wave down your aim line. The moving edge applies all three frost marks.',
  },
  hook: {
    weapon: 'Breach gun', skill: 'Tow line', ultimate: 'Winch drum',
    weaponTip: 'Press once per barrel. Five pellets spread with distance. Empty barrels refill one at a time.',
    skillTip: 'Reel in the first exposed runner. Move to keep the line clear or press again to release.',
    ultimateTip: 'Ready your line. Each completed pull loads a barrel and readies the next cast after a short pause.',
  },
  brawler: {
    weapon: 'Piston gloves', skill: 'Sidestep', ultimate: 'Hammer run',
    weaponTip: 'Tap to jab or hold for an automatic heavy punch. Aim through a runner toward a wall to deal impact damage.',
    skillTip: 'Burst in your movement direction while aiming independently. Land a punch after stepping to refund half the cooldown.',
    ultimateTip: 'Prime three lunges. Press fire for each one. The first runner in reach takes a full-force punch.',
  },
};

export function kitGuide(kit: HunterKit): KitGuide {
  return kits[kit];
}

type Card = readonly [name: string, description: string];
const variants: Record<HunterKit, readonly Card[]> = {
  pyromaniac: [
    ['Air intake', 'Cool 28% faster per rank. Jet boost vents 30 heat as it starts.'],
    ['Second pass', 'Recharge boost 18% faster per rank. Release at 75–99% heat to cut another 1.25s. Cool below 35% to reset.'],
    ['Thrust vanes', 'Turn 23% faster per rank during either jet run. Turn even faster in the first 0.15s.'],
    ['Wide exhaust', 'Gain 12% fire ring radius per rank. Banking into an Afterburner turn adds another 20% of the base radius.'],
    ['Pilot ring', 'While firing during Jet boost, burn runners on all sides at close range.'],
    ['Blowdown', 'Release fire at 75–99% heat to unleash a burst all around you. Cool below 35% to prime it again.'],
  ],
  frost: [
    ['Insulated tips', 'Frost lasts 0.6s longer per rank. Open from long range to apply two marks with one rivet.'],
    ['Split seam', 'Deal 10% more damage per rank from spent marks. Breaking three marks sprays fragments behind the target.'],
    ['Cold return', 'Fire rivets 16% faster per rank. Landing Shatter readies the next rivet immediately.'],
    ['Packing snow', 'Raise the shield recharge limit by 6 per rank. Shatter restores 6 shield per mark spent.'],
    ['Snowball', 'Rivet a runner with two or more marks to spread a mark and half the hit to nearby runners.'],
    ['Snap thaw', 'Break three marks with Shatter to recover it within one second.'],
  ],
  hook: [
    ['Long spool', 'Reach 18% farther per rank. Start winding faster on a long catch.'],
    ['Feed pawl', 'Reload 22% faster per rank. Release a line by hand to refill one barrel.'],
    ['Choke sleeve', 'Narrow the pellet fan each rank. The first shot after release tightens the fan by another 35%.'],
    ['Brake shoes', 'Brake 40% harder per rank when you stop moving. Plant your feet to resist the returning pull.'],
    ['Breech cam', 'Complete a pull to ready the gun and load one barrel. Winch drum can load the other.'],
    ['Through shot', 'Pellets punch through the first runner and hit a second for half damage.'],
  ],
  brawler: [
    ['Return spring', 'Recover from a punch 16% faster per rank. Landing a jab primes the next punch with 40% charge.'],
    ['Cross step', 'Recharge Sidestep 18% faster per rank. A heavy hit readies an immediate short step.'],
    ['Shock mount', 'Take less impact damage. Slam a runner into a wall to gain 18 shield.'],
    ['Transfer plate', 'Add 20% launch force per rank. Nearby runners take 65% of the wall impact damage.'],
    ['Flywheel', 'Slam a runner into a wall to ready your next punch. During Hammer run, recover one lunge too.'],
    ['Scissor step', 'The first punch you land during or just after Sidestep launches up to two runners at 65% charge or more.'],
  ],
};

const shared: readonly Card[] = [
  ['Crash cage', 'Take less damage from hard wall impacts.'],
  ['Blood pump', 'Weapon and ability hits heal 10% per rank, up to 50%. Each hit counts up to the target’s current HP.'],
  ['Hot wiring', 'Charge your signature and ultimate 16% faster per rank.'],
  ['Running gear', 'Gain 6% movement speed per rank while walking.'],
];

/** The Rust draft table in tick/gladiators/drafts.rs uses this same deck order. */
export const KIT_CARD_COUNT = 6;

type Move = 'weapon' | 'skill' | 'ultimate';
const cardMoves: Record<HunterKit, readonly Move[]> = {
  pyromaniac: ['weapon', 'skill', 'skill', 'ultimate', 'skill', 'weapon'],
  frost: ['weapon', 'skill', 'weapon', 'skill', 'weapon', 'skill'],
  hook: ['skill', 'weapon', 'weapon', 'skill', 'ultimate', 'weapon'],
  brawler: ['weapon', 'skill', 'weapon', 'weapon', 'ultimate', 'skill'],
};

// Explain a play the two unlocks support. The individual card rules supply all bonuses.
type Pair = readonly [first: number, second: number, tactic: string];
const pairs: Record<HunterKit, readonly Pair[]> = {
  pyromaniac: [
    [1, 5, 'One release bursts and cuts the boost timer.'],
    [3, 4, 'The wider ring now covers your short boosts too.'],
    [0, 1, 'Vent on boost to reach the next cooling cycle sooner.'],
    [2, 3, 'Bank hard at ignition for a wide first pass.'],
  ],
  frost: [
    [0, 4, 'Open at range to spread frost on your second hit.'],
    [1, 5, 'Break three marks to spray fragments and reset Shatter quickly.'],
    [2, 3, 'Shatter to refill shield and start marking again at once.'],
    [0, 5, 'Two rivets from range can set up the quick reset.'],
  ],
  hook: [
    [1, 2, 'Cut the line by hand for a fresh, tight shot.'],
    [0, 3, 'Anchor a long catch by letting go of movement.'],
    [4, 5, 'Line up a second runner behind the catch and fire as the pull ends.'],
    [2, 5, 'Aim down a lane to send more pellets through both targets.'],
  ],
  brawler: [
    [1, 5, 'Step into a punch to earn another short step.'],
    [2, 4, 'Slam to gain shield and punch again immediately.'],
    [3, 4, 'Launch into a crowd by a wall, then chain a second strike.'],
    [0, 1, 'Follow a jab with a quick heavy hit to ready a short step.'],
  ],
};

export function cardGuide(kit: HunterKit, id: number, tuning?: MatchContent['gladiators'], owned: readonly number[] = []) {
  const [name, description] = (id < KIT_CARD_COUNT ? variants[kit]?.[id] : shared[id - KIT_CARD_COUNT]) ?? ['Unknown card', ''];
  const hp = tuning?.cardHealth[id], damage = tuning?.cardPower[id];
  const stat = [hp && `+${hp} HP`, damage && `+${Math.round(damage * 100)}% damage`].filter(Boolean).join(' · ');
  const slot = cardMoves[kit]?.[id];
  const partners = (pairs[kit] ?? []).filter(([a, b]) => id === a || id === b)
    .map(([a, b, tactic]) => {
      const other = id === a ? b : a;
      return { id: other, name: variants[kit][other][0], tactic };
    });
  const active = partners.find(partner => owned.includes(partner.id));
  const combo = active ? `With ${active.name} · ${active.tactic}` : '';
  return { name, description, stat, slot, combo, partners };
}

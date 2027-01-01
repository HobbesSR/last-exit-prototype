import { CardId } from './wire-schema.generated.ts';
import type { Kit, MatchContent } from './types.ts';

export { CardId };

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
    skillTip: 'Burst in your movement direction while aiming independently. Land a punch during or just after a full step to refund one quarter of its cooldown.',
    ultimateTip: 'Prime three lunges. Press fire for each one. The first runner in reach takes a full-force punch.',
  },
};

const freezeGuide: KitGuide = {
  weapon: 'Frost spray', skill: 'Ice spike', ultimate: 'Cold front',
  weaponTip: 'Hold to damage and slow everyone in the spray. Three marks freeze a runner for 1.2s. Your shield recharges out of combat.',
  skillTip: 'Fire a long-range spike. It spends your marks for extra damage and instantly shatters a runner you froze.',
  ultimateTip: 'Send a wave down your aim line. Its leading edge instantly freezes exposed runners. Follow up with Ice spike.',
};

export function kitGuide(kit: HunterKit, tuning?: MatchContent['gladiators']): KitGuide {
  if (tuning?.ice.tank && kit === 'frost') {
    const { capacity, sprayCost, spikeCost } = tuning.ice.tank;
    return { ...freezeGuide,
      weaponTip: `Each spray pulse costs ${100 * sprayCost / capacity}% coolant. Three marks freeze a runner for 1.2s. The tank refills after weapon recovery, even with a dry trigger held.`,
      skillTip: `Spend ${100 * spikeCost / capacity}% coolant on a long-range spike. It consumes marks for extra damage and instantly shatters a runner you froze.`,
    };
  }
  return kit === 'frost' && tuning?.ice.freeze ? freezeGuide : kits[kit];
}

type Move = 'weapon' | 'skill' | 'ultimate';
type Card = readonly [name: string, description: string, slot?: Move];
const variants: Record<HunterKit, Record<number, Card>> = {
  pyromaniac: {
    [CardId.AIR_INTAKE]: ['Air intake', 'Cool 28% faster per rank. Jet boost vents 30 heat as it starts.', 'weapon'],
    [CardId.SECOND_PASS]: ['Second pass', 'Recharge boost 18% faster per rank. Release at 75–99% heat to cut another 1.25s. Cool below 35% to reset.', 'skill'],
    [CardId.THRUST_VANES]: ['Thrust vanes', 'Turn 23% faster per rank during either jet run. Turn even faster in the first 0.15s.', 'skill'],
    [CardId.WIDE_EXHAUST]: ['Wide exhaust', 'Gain 12% fire ring radius per rank. Banking into an Afterburner turn adds another 20% of the base radius.', 'ultimate'],
    [CardId.PILOT_RING]: ['Pilot ring', 'While firing during Jet boost, burn runners on all sides at close range.', 'skill'],
    [CardId.BLOWDOWN]: ['Blowdown', 'Release fire at 75–99% heat to unleash a burst all around you. Cool below 35% to prime it again.', 'weapon'],
  },
  frost: {
    [CardId.INSULATED_TIPS]: ['Insulated tips', 'Unspent marks last 0.6s longer per rank. Open near maximum range to apply two marks at once.', 'weapon'],
    [CardId.SPLIT_SEAM]: ['Split seam', 'Deal 10% more damage per rank from spent marks. Breaking three marks sprays fragments behind the target.', 'skill'],
    [CardId.COLD_RETURN]: ['Cold return', 'Apply frost 16% faster per rank. Landing your skill readies the next shot immediately.', 'weapon'],
    [CardId.PACKING_SNOW]: ['Packing snow', 'Raise the shield recharge limit by 6 per rank. Restore 6 shield per mark spent.', 'skill'],
    [CardId.SNOWBALL]: ['Snowball', 'Fire on a runner with two or more marks to spread a mark and half the hit to nearby runners.', 'weapon'],
    [CardId.SNAP_THAW]: ['Snap thaw', 'Break three marks to recover your skill within one second.', 'skill'],
  },
  hook: {
    [CardId.LONG_SPOOL]: ['Long spool', 'Reach 18% farther per rank. Start winding faster on a long catch.', 'skill'],
    [CardId.FEED_PAWL]: ['Feed pawl', 'Reload 22% faster per rank. Release a line by hand to refill one barrel.', 'weapon'],
    [CardId.CHOKE_SLEEVE]: ['Choke sleeve', 'Narrow the pellet fan each rank. The first shot after release tightens the fan by another 35%.', 'weapon'],
    [CardId.BRAKE_SHOES]: ['Brake shoes', 'Brake 40% harder per rank when you stop moving. Plant your feet to resist the returning pull.', 'skill'],
    [CardId.BREECH_CAM]: ['Breech cam', 'Complete a pull to ready the gun and load one barrel. Winch drum can load the other.', 'ultimate'],
    [CardId.THROUGH_SHOT]: ['Through shot', 'Pellets punch through the first runner and hit a second for half damage.', 'weapon'],
  },
  brawler: {
    [CardId.RETURN_SPRING]: ['Return spring', 'Recover from a punch 16% faster per rank. Landing a jab primes the next punch with 40% charge.', 'weapon'],
    [CardId.CROSS_STEP]: ['Cross step', 'Recharge Sidestep 18% faster per rank. A heavy hit during or just after a full step grants one quick half-step during cooldown.', 'skill'],
    [CardId.SHOCK_MOUNT]: ['Shock mount', 'Take less impact damage. Slam a runner into a wall to gain 18 shield.', 'weapon'],
    [CardId.TRANSFER_PLATE]: ['Transfer plate', 'Add 20% launch force per rank. Nearby runners missed by the punch take 65% of the wall impact damage.', 'weapon'],
    [CardId.FLYWHEEL]: ['Flywheel', 'Slam a runner into a wall to ready your next punch. During Hammer run, restore at most one lunge per run instead.', 'ultimate'],
    [CardId.SCISSOR_STEP]: ['Scissor step', 'The first punch you land during or just after Sidestep launches up to two runners at 65% charge or more.', 'skill'],
  },
};

const shared: Record<number, Card> = {
  [CardId.CRASH_CAGE]: ['Crash cage', 'Take less damage from hard wall impacts.'],
  [CardId.BLOOD_PUMP]: ['Blood pump', 'Weapon and ability hits heal 10% per rank, up to 50%. Each hit counts up to the target’s current HP.'],
  [CardId.HOT_WIRING]: ['Hot wiring', 'Charge your signature and ultimate 16% faster per rank.'],
  [CardId.RUNNING_GEAR]: ['Running gear', 'Gain 6% movement speed per rank while walking.'],
};

/** Shared cards start at the same slot in every kit deck. */
export const KIT_CARD_COUNT = CardId.CRASH_CAGE;

// Explain a play the two unlocks support. The individual card rules supply all bonuses.
type Pair = readonly [first: number, second: number, tactic: string];
const pairs: Record<HunterKit, readonly Pair[]> = {
  pyromaniac: [
    [CardId.SECOND_PASS, CardId.BLOWDOWN, 'One release bursts and cuts the boost timer.'],
    [CardId.WIDE_EXHAUST, CardId.PILOT_RING, 'The wider ring now covers your short boosts too.'],
    [CardId.AIR_INTAKE, CardId.SECOND_PASS, 'Vent on boost to reach the next cooling cycle sooner.'],
    [CardId.THRUST_VANES, CardId.WIDE_EXHAUST, 'Bank hard at ignition for a wide first pass.'],
  ],
  frost: [
    [CardId.INSULATED_TIPS, CardId.SNOWBALL, 'Open at range to spread frost on your second hit.'],
    [CardId.SPLIT_SEAM, CardId.SNAP_THAW, 'Break three marks to spray fragments and reset your skill quickly.'],
    [CardId.COLD_RETURN, CardId.PACKING_SNOW, 'Spend marks to refill shield and start marking again at once.'],
    [CardId.INSULATED_TIPS, CardId.SNAP_THAW, 'Two hits from range can set up the quick reset.'],
  ],
  hook: [
    [CardId.FEED_PAWL, CardId.CHOKE_SLEEVE, 'Cut the line by hand for a fresh, tight shot.'],
    [CardId.LONG_SPOOL, CardId.BRAKE_SHOES, 'Anchor a long catch by letting go of movement.'],
    [CardId.BREECH_CAM, CardId.THROUGH_SHOT, 'Line up a second runner behind the catch and fire as the pull ends.'],
    [CardId.CHOKE_SLEEVE, CardId.THROUGH_SHOT, 'Aim down a lane to send more pellets through both targets.'],
  ],
  brawler: [
    [CardId.CROSS_STEP, CardId.SCISSOR_STEP, 'Step into a heavy punch to earn a short step.'],
    [CardId.SHOCK_MOUNT, CardId.FLYWHEEL, 'Slam to gain shield and set up another strike.'],
    [CardId.TRANSFER_PLATE, CardId.FLYWHEEL, 'Launch into a crowd by a wall, then chain a second strike.'],
    [CardId.RETURN_SPRING, CardId.CROSS_STEP, 'Use the charge from a jab to land a heavy hit after Sidestep.'],
  ],
};

export function cardGuide(kit: HunterKit, id: number, tuning?: MatchContent['gladiators'], owned: readonly number[] = []) {
  const [name, description, slot] = (id < KIT_CARD_COUNT ? variants[kit]?.[id] : shared[id]) ?? ['Unknown card', ''];
  const hp = tuning?.cardHealth[id], damage = tuning?.cardPower[id];
  const stat = [hp && `+${hp} HP`, damage && `+${Math.round(damage * 100)}% damage`].filter(Boolean).join(' · ');
  const partners = (pairs[kit] ?? []).filter(([a, b]) => id === a || id === b)
    .map(([a, b, tactic]) => {
      const other = id === a ? b : a;
      return { id: other, name: variants[kit][other][0], tactic };
    });
  const active = partners.find(partner => owned.includes(partner.id));
  const combo = active ? `With ${active.name} · ${active.tactic}` : '';
  return { name, description, stat, slot, combo, partners };
}

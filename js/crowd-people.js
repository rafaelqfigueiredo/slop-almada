import { PersonRig } from './pedestrians.js';
import { mulberry32 } from './random.js';

const KINDS = [
  { name: 'child', share: 0.09 },
  { name: 'elderly', share: 0.15 },
  { name: 'adult', share: 0.76 }
];

const BAG = { NONE: 0, SHOPPING: 1, BACKPACK: 2 };

function pickKind(roll) {
  let total = 0;
  for (const kind of KINDS) {
    total += kind.share;
    if (roll < total) return kind.name;
  }
  return 'adult';
}

const between = (random, lo, hi) => lo + (hi - lo) * random();

function profileFor(kind, random) {
  switch (kind) {
    case 'child':
      return { scale: between(random, 0.58, 0.76), girth: between(random, 0.8, 0.92), hair: between(random, 0.1, 0.9), armSwing: 1.15, stride: 0.82, speed: between(random, 1.05, 1.35), bags: [BAG.NONE, BAG.BACKPACK] };
    case 'elderly':
      return { scale: between(random, 0.9, 0.99), girth: between(random, 0.98, 1.15), hair: between(random, 0, 0.35), armSwing: 0.55, stride: 0.78, speed: between(random, 0.72, 0.95), bags: [BAG.NONE, BAG.SHOPPING, BAG.SHOPPING] };
    default:
      return { scale: between(random, 0.92, 1.07), girth: between(random, 0.92, 1.12), hair: random(), armSwing: between(random, 0.85, 1.15), stride: between(random, 0.92, 1.08), speed: between(random, 1.15, 1.5), bags: [BAG.NONE, BAG.NONE, BAG.SHOPPING, BAG.BACKPACK] };
  }
}

function createPerson(index) {
  const random = mulberry32(index * 7919 + 17);
  const kind = pickKind(random());
  const profile = profileFor(kind, random);
  const female = random() < 0.5;
  const rig = new PersonRig({
    seed: index * 13.37 + 1,
    scale: profile.scale,
    female,
    girth: profile.girth,
    hair: female ? Math.max(profile.hair, 0.35) : Math.min(profile.hair, 0.5),
    armSwing: profile.armSwing,
    stride: profile.stride
  });
  return {
    index,
    kind,
    rig,
    speed: profile.speed,
    bag: profile.bags[Math.floor(random() * profile.bags.length)],
    bagSide: random() < 0.5 ? 1 : -1,
    bagColor: Math.floor(random() * 6),
    lane: random() * 2 - 1,
    side: random() < 0.5 ? 1 : -1,
    sociability: random(),
    timeRank: random()
  };
}

export { createPerson, BAG };

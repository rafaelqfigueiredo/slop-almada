const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { loadModule } = require('./helpers/module.cjs');

const source = readFileSync(join(__dirname, '../js/controllers.js'), 'utf8');
const polygonCollision = loadModule(readFileSync(join(__dirname, '../js/building-collision.js'), 'utf8'));
const worldConfig = loadModule(readFileSync(join(__dirname, '../js/world-config.js'), 'utf8'));

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    dispatch(type, event = {}) {
      for (const listener of listeners.get(type) || []) listener(event);
    }
  };
}

function keyboardHarness() {
  const window = eventTarget();
  const document = { ...eventTarget(), hidden: false };
  const { PlayerController } = loadModule(source, {
    globals: { window, document },
    imports: {
      'three/webgpu': {},
      './world-config.js': worldConfig,
      './tsl-materials.js': {},
      './pedestrians.js': {},
      './building-collision.js': polygonCollision,
      './terrain.js': { groundHeight: () => 0, isWalkable: () => true, isDrivable: () => true, isWater: () => false },
      './player-car.js': {}
    }
  });
  // Exercise the production event handlers without constructing the scene's 3D models.
  const controller = Object.create(PlayerController.prototype);
  controller.keys = Object.fromEntries(['forward', 'backward', 'left', 'right', 'up'].map((action) => [action, false]));
  controller.bindKeyboard();
  return {
    controller,
    window,
    document,
    key(type, code, tagName = 'BODY') {
      window.dispatch(type, { code, target: { tagName } });
    }
  };
}

test('releasing a movement key after focusing search stops movement', () => {
  const { controller, key } = keyboardHarness();
  key('keydown', 'KeyW');
  assert.equal(controller.keys.forward, true);
  key('keyup', 'KeyW', 'INPUT');
  assert.equal(controller.keys.forward, false);

  key('keydown', 'KeyW', 'INPUT');
  assert.equal(controller.keys.forward, false, 'typing in search does not move the player');
});

test('releasing one movement binding preserves another held binding', () => {
  const { controller, key } = keyboardHarness();
  key('keydown', 'KeyW');
  key('keydown', 'ArrowUp');
  key('keyup', 'ArrowUp');
  assert.equal(controller.keys.forward, true);
  key('keyup', 'KeyW');
  assert.equal(controller.keys.forward, false);
});

test('keyboard and touch input remain active independently', () => {
  const { controller, key } = keyboardHarness();
  controller.setTouchInput('forward', 0.35);
  assert.equal(controller.keys.forward, 0.35);
  key('keydown', 'KeyW');
  assert.equal(controller.keys.forward, true);
  controller.setTouchInput('forward', 0.6);
  assert.equal(controller.keys.forward, true);
  key('keyup', 'KeyW');
  assert.equal(controller.keys.forward, 0.6);
  controller.setTouchInput('forward', 0);
  assert.equal(controller.keys.forward, false);
});

test('clearing touch input preserves held keyboard controls', () => {
  const { controller, key } = keyboardHarness();
  key('keydown', 'KeyW');
  controller.setTouchInput('forward', 0.4);
  controller.setTouchInput('left', 0.7);
  controller.setTouchInput('up', true);
  controller.clearTouchInput();
  assert.equal(controller.keys.forward, true);
  assert.equal(controller.keys.left, false);
  assert.equal(controller.keys.up, false);
  key('keyup', 'KeyW');
  assert.equal(controller.keys.forward, false);
});

test('touch strengths are clamped and unknown actions are ignored', () => {
  const { controller } = keyboardHarness();
  controller.setTouchInput('forward', 2);
  controller.setTouchInput('left', -0.5);
  controller.setTouchInput('up', true);
  controller.setTouchInput('unknown', 1);
  assert.equal(controller.keys.forward, 1);
  assert.equal(controller.keys.left, false);
  assert.equal(controller.keys.up, true);
  assert.equal(Object.hasOwn(controller.keys, 'unknown'), false);
});

for (const interruption of ['blur', 'hidden', 'reset']) {
  test(`${interruption} clears held controls and their physical key state`, () => {
    const { controller, window, document, key } = keyboardHarness();
    key('keydown', 'KeyW');
    key('keydown', 'KeyA');
    key('keydown', 'Space');
    key('keydown', 'KeyE');
    controller.setTouchInput('forward', 0.4);
    controller.setTouchInput('backward', 0.8);
    if (interruption === 'blur') {
      window.dispatch('blur');
    } else if (interruption === 'hidden') {
      document.hidden = true;
      document.dispatch('visibilitychange');
    } else {
      controller.resetInput();
    }
    assert.equal(Object.values(controller.keys).some(Boolean), false);

    // A fresh use of the alias must not revive the old key whose keyup was lost.
    key('keydown', 'ArrowUp');
    key('keyup', 'ArrowUp');
    assert.equal(controller.keys.forward, false);
  });
}


const points = (values) => values.map(([x, z]) => ({ x, z }));
const building = (outer, holes = []) => {
  const xs = outer.map(([x]) => x), zs = outer.map(([, z]) => z);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs), minY: 0, maxY: 20,
    polygon: { outer: points(outer), holes: holes.map(points) } };
};

function walkingHarness(colliders = [], position = { x: 0, y: 0, z: 0 }) {
  const harness = keyboardHarness();
  const { controller } = harness;
  const player = {
    position: { ...position }, heading: 0, speed: 0, verticalVel: 0, jumping: false, jumpPrep: 0,
    shadow: { position: { y: 0.02 }, scale: { x: 1, y: 1, z: 1, set(x, y, z) { Object.assign(this, { x, y, z }); } } },
    mesh: { visible: true, position: { copy() {} }, rotation: {} },
    rig: { reset() {}, update() {} },
    crowd: { begin() {}, add() {}, end() {} }
  };
  controller.colliders = colliders;
  controller.movingObstacles = [];
  controller.player = player;
  return { ...harness, player };
}

test('analog walking input proportionally scales movement and turning', () => {
  for (const reverse of [false, true]) {
    const run = (strength) => {
      const { controller, player } = walkingHarness();
      controller.setTouchInput(reverse ? 'backward' : 'forward', strength);
      controller.setTouchInput(reverse ? 'right' : 'left', strength);
      controller.updatePlayer(0.1);
      return player;
    };
    const full = run(1), partial = run(0.4);
    assert.ok(Math.abs(partial.speed - full.speed * 0.4) < 1e-10, 'movement should scale with joystick strength');
    assert.ok(Math.abs(partial.heading - full.heading * 0.4) < 1e-10, 'turning should scale with joystick strength');
  }
});

test('walking forward reaches full speed and moves along the heading', () => {
  const { controller, player, key } = walkingHarness();
  player.heading = Math.PI / 2;
  key('keydown', 'KeyW');
  for (let i = 0; i < 120; i++) controller.updatePlayer(1 / 60);
  assert.ok(Math.abs(player.speed - 8.2) < 1e-9);
  assert.ok(player.position.x > 10 && Math.abs(player.position.z) < 1e-6);
});

test('a wall stops the player without building up phantom speed, and backing away responds immediately', () => {
  const { controller, player, key } = walkingHarness([building([[-10, 0], [10, 0], [10, 10], [-10, 10]])], { x: 0, y: 0, z: -0.5 });
  key('keydown', 'KeyW');
  for (let i = 0; i < 120; i++) controller.updatePlayer(1 / 60);
  assert.ok(player.speed < 0.05, `wall-blocked player does not accumulate phantom speed (got ${player.speed})`);
  assert.ok(player.position.z <= -0.47);
  key('keyup', 'KeyW');
  key('keydown', 'KeyS');
  controller.updatePlayer(1 / 60);
  assert.ok(player.speed < 0 && player.position.z < -0.48);
});

test('a moving obstacle pushes the walking player out before the buildings are checked', () => {
  const { controller, player, key } = walkingHarness([], { x: 0, y: 0, z: 0 });
  controller.movingObstacles.push({ resolveCollision(position, radius) { position.z = Math.min(position.z, 2 - radius); } });
  key('keydown', 'KeyW');
  for (let i = 0; i < 120; i++) controller.updatePlayer(1 / 60);
  assert.ok(player.position.z <= 2 - 0.48 + 1e-9);
});

test('the player never ends up inside a building polygon with a courtyard', () => {
  const courtyard = building([[0, 0], [30, 0], [30, 30], [0, 30]], [[[5, 5], [25, 5], [25, 25], [5, 25]]]);
  const { controller, player } = walkingHarness([courtyard], { x: 15, y: 0, z: 15 });
  controller.resolveHorizontalCollision(player.position, 0.48);
  assert.deepEqual([player.position.x, player.position.z], [15, 15], 'the courtyard stays open');
  player.position.x = 5.1;
  controller.resolveHorizontalCollision(player.position, 0.48);
  assert.ok(player.position.x > 5.1, 'wall contact moves back into the courtyard');
});

test('the player cannot leave the world bounds', () => {
  const { controller, player } = walkingHarness([], { x: 5000, y: 0, z: -5000 });
  controller.resolveHorizontalCollision(player.position, 0.48);
  assert.equal(player.position.x, worldConfig.WORLD_BOUNDS.maxX);
  assert.equal(player.position.z, worldConfig.WORLD_BOUNDS.minZ);
});

test('teleports look for the nearest clear spot around a position inside a building', () => {
  const block = building([[-10, -10], [10, -10], [10, 10], [-10, 10]]);
  const { controller } = walkingHarness([block]);
  const clear = controller.findClearPosition(0, 0);
  assert.ok(clear, 'a clear spot exists beside the building');
  assert.equal(controller.isClear(clear.x, clear.z), true);
  assert.ok(Math.max(Math.abs(clear.x), Math.abs(clear.z)) > 10);
  assert.deepEqual({ ...controller.findClearPosition(30, 30) }, { x: 30, z: 30 }, 'a clear target is kept');
  assert.equal(controller.findClearPosition(NaN, 0), null);
});

test('jumps arc up and land back on the ground', () => {
  const { controller, player, key } = walkingHarness();
  key('keydown', 'Space');
  controller.updatePlayer(1 / 60);
  key('keyup', 'Space');
  let peak = 0;
  for (let i = 0; i < 90; i++) {
    controller.updatePlayer(1 / 60);
    peak = Math.max(peak, player.position.y);
  }
  assert.ok(peak > 0.5, 'a real jump lifts the player');
  assert.equal(player.position.y, 0);
  assert.equal(player.jumping, false);
});

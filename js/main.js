import * as THREE from 'three/webgpu';
import { pass, mrt, output, normalView, positionView, metalness, roughness, specularColorBlended, vec2, smoothstep } from 'three/tsl';
import { ssr } from 'three/addons/tsl/display/SSRNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { fsr1 } from 'three/addons/tsl/display/FSR1Node.js';
import { createPostProcessing } from './post-processing.js';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { isTypingInField, WORLD_BOUNDS } from './world-config.js';
import { STREETS } from './street-geodata.js';
import { TRAM_RAILS, TRAM_STOPS } from './tram-geodata.js';
import { TramSystem } from './tram.js';
import { REAL_BUILDINGS } from './building-geodata.js';
import { REAL_TREES } from './tree-geodata.js';
import { MAP_WATER, MAP_ISLANDS, MAP_GREEN, MAP_PLACES } from './map-geodata.js';
import { PLACES } from './places-geodata.js';
import { MapView } from './map-view.js';
import { resolveTravelTarget } from './map-travel.js';
import { buildGround } from './ground.js';
import { buildWater } from './water.js';
import { buildCityBlocks } from './buildings.js';
import { buildStreetTrees } from './street-trees.js';
import { PlayerController } from './controllers.js';
import { TouchControls } from './touch-controls.js';
import { GamepadControls } from './gamepad-controls.js';
import { CameraSystem, CAMERA_PRESETS } from './cameras.js';
import { LightingSystem } from './lighting.js';
import { parseSkyParams } from './sky-params.js';
import { setupSceneCulling, updateSceneCulling } from './scene-culling.js';
import { CityAudioSystem } from './audio-system.js';
import { createPigeons } from './pigeons.js';
import { createCrowd } from './crowd.js';
import { createTramCorridor } from './tram-corridor.js';
import { buildRoadNetwork } from './traffic-lanes.js';
import { createSignalPlan, buildSignalHeads } from './traffic-signals.js';
import { buildParkedCars } from './parked-cars.js';
import { buildStreetFurniture } from './street-furniture.js';
import { createTraffic } from './traffic.js';
import { createDriveGames } from './drive-games.js';
import { buildLandmarks } from './landmarks.js';
import { buildCitySigns, facadeSpots } from './city-signs.js';
import { planBusStops, buildBusStops } from './bus-stops.js';
import { buildCityFeatures, planLotSpots } from './city-features.js';
import { createFerries } from './ferries.js';
import { buildActivitySpots } from './crowd-activities.js';
import { hourDensity, setMarkets } from './crowd-zones.js';
import { createCityLife } from './city-life.js';
import { lisbonHour, fetchLiveWeather } from './live-sky.js';
import { hoursFor } from './opening-hours.js';
import { CITY } from './city-geodata.js';
import { BENCHES, GREEN_AREAS } from './amenity-geodata.js';
import { buildWalkNetwork } from './crowd-network.js';
import { pavementWidth } from './sidewalks.js';
import { planStreetProps, createStreetProps } from './street-props.js';
import { createClearanceField } from './pigeon-placement.js';
import { SHOPS } from './shop-geodata.js';
import { groundHeight, terrainHeight, isWater, isWalkable, SIDEWALKS, WATER_LEVEL } from './terrain.js';

// Application setup, shader warm-up and frame loop.

// The nearest of `streets` within `range` of (x, z), by distance to their centre lines.
function createStreetLookup(streets) {
  const CELL = 24, cells = new Map();
  const key = (cx, cz) => cx * 100003 + cz;
  for (const street of streets) {
    const pts = street.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const seg = { street, ax, az, bx, bz };
      for (let cx = Math.floor(Math.min(ax, bx) / CELL); cx <= Math.floor(Math.max(ax, bx) / CELL); cx++) {
        for (let cz = Math.floor(Math.min(az, bz) / CELL); cz <= Math.floor(Math.max(az, bz) / CELL); cz++) {
          const k = key(cx, cz);
          const list = cells.get(k);
          if (list) list.push(seg); else cells.set(k, [seg]);
        }
      }
    }
  }
  return (x, z, range) => {
    let best = null, bestDistance = range;
    const cx0 = Math.floor((x - range) / CELL), cx1 = Math.floor((x + range) / CELL);
    const cz0 = Math.floor((z - range) / CELL), cz1 = Math.floor((z + range) / CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        for (const s of cells.get(key(cx, cz)) || []) {
          const dx = s.bx - s.ax, dz = s.bz - s.az, lengthSq = dx * dx + dz * dz || 1;
          const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / lengthSq));
          const d = Math.hypot(s.ax + dx * t - x, s.az + dz * t - z) - s.street.width / 2;
          if (d < bestDistance) { bestDistance = d; best = s.street; }
        }
      }
    }
    return best;
  };
}

function ringContains(ring, x, z) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

async function initApp() {
  const container = document.getElementById('canvas-container');
  const loadingOverlay = document.getElementById('loading-overlay');
  const loadingStatus = document.getElementById('loading-status');
  const loadingFill = document.getElementById('loading-progress');

  // One progress bar for the whole start-up. Each stage fills a share of it sized after its typical duration (the
  // "[init]" timings logged below, on an M1 MacBook Air; `data` is fetching the code and data before this runs, which
  // the stylesheet animates). The fill glides through a stage as a compositor transition, so it keeps moving while the
  // stage's synchronous work blocks the main thread, at the pace the earlier stages ran at on this machine.
  const STAGE_MS = {
    data: 1500, renderer: 50, lighting: 60, ground: 100, blocks: 1200, trees: 300, controllers: 50, culling: 300,
    ui: 50, postFX: 60, compile: 2500, warmup: 1200, gpu: 300
  };
  const stageNames = Object.keys(STAGE_MS);
  const totalStageMs = stageNames.reduce((sum, name) => sum + STAGE_MS[name], 0);
  const loadingStartedAt = performance.now();
  let loadingStage = { from: 0, to: STAGE_MS.data / totalStageMs };

  const setLoadingProgress = (p, seconds = 0.3) => {
    if (!loadingFill) return;
    loadingFill.style.animation = 'none';
    loadingFill.style.transition = `transform ${seconds}s ${seconds > 0.3 ? 'linear' : 'ease'}`;
    loadingFill.style.transform = `scaleX(${Math.min(1, Math.max(0, p))})`;
  };
  // Progress through the current stage, for stages that can measure it
  const setStageProgress = (f) => setLoadingProgress(loadingStage.from + (loadingStage.to - loadingStage.from) * f);

  function beginLoadingStage(message, name, glide = true) {
    if (loadingStatus) loadingStatus.textContent = message;
    const index = stageNames.indexOf(name);
    const before = stageNames.slice(0, index).reduce((sum, n) => sum + STAGE_MS[n], 0);
    loadingStage = { from: before / totalStageMs, to: (before + STAGE_MS[name]) / totalStageMs };
    if (!glide) return setLoadingProgress(loadingStage.from);
    const ranMs = before - STAGE_MS.data;
    const pace = ranMs >= 1000 ? Math.min(4, Math.max(0.5, (performance.now() - loadingStartedAt) / ranMs)) : 1;
    setLoadingProgress(loadingStage.to, (STAGE_MS[name] * pace) / 1000);
  }

  async function showLoadingStage(message, name, glide) {
    beginLoadingStage(message, name, glide);
    if (document.hidden) return;
    // Let the label paint before synchronous work. The timeout also lets hidden tabs keep loading.
    await new Promise((resolve) => {
      const timeout = setTimeout(resolve, 100);
      requestAnimationFrame(() => {
        clearTimeout(timeout);
        setTimeout(resolve, 0);
      });
    });
  }

  await showLoadingStage('Initializing graphics...', 'renderer');

  // 1. Initialize Three.js WebGPURenderer with 32-bit float reversedDepthBuffer.
  // Firefox WebGL2 incurs a heavy renderbufferStorageMultisample + blitFramebuffer stall
  // on multisampled floating-point MRT post-processing render targets, so disable MSAA on Firefox.
  const isFirefox = typeof navigator !== 'undefined' && /Firefox\//.test(navigator.userAgent);
  const renderer = new THREE.WebGPURenderer({
    antialias: !isFirefox,
    powerPreference: 'high-performance',
    reversedDepthBuffer: true
  });
  renderer.setPixelRatio(1.0);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.lighting = new ClusteredLighting(256, 32, 28, 48);
  container.appendChild(renderer.domElement);

  // Start-up phase timings (logged once as "[init] ...") to keep load-time regressions traceable
  let initTimings = [];
  let initMark = performance.now();
  const markInit = (label) => {
    const now = performance.now();
    initTimings.push(`${label} ${Math.round(now - initMark)}ms`);
    initMark = now;
  };

  await renderer.init();
  // WebGPU only: on the WebGL2 fallback the city runs at a fraction of the frame rate and its people, whose poses are
  // read from a storage buffer, are not drawn
  if (!renderer.backend.isWebGPUBackend) {
    renderer.dispose();
    renderer.domElement.remove();
    if (loadingFill) loadingFill.parentElement.style.visibility = 'hidden';
    if (loadingStatus) loadingStatus.textContent = 'Almada needs WebGPU, which this browser does not have. Try a recent Chrome, Edge or Safari.';
    return;
  }
  markInit('renderer');

  // 2. Scene, atmosphere and lighting
  await showLoadingStage('Creating sky and environment lighting...', 'lighting');
  const scene = new THREE.Scene();
  const lightingSystem = new LightingSystem(scene, renderer);
  markInit('lighting');

  // 3. Build the ground, the buildings and the trees
  await showLoadingStage('Laying out streets...', 'ground');
  buildGround(scene);
  buildWater(scene);
  markInit('ground');
  await showLoadingStage('Generating building footprints and facades...', 'blocks');
  const cityBlocks = buildCityBlocks(scene);
  markInit('blocks');
  await showLoadingStage('Planting trees...', 'trees');
  const trees = buildStreetTrees(scene, cityBlocks.colliders);
  markInit('trees');
  const tramCorridor = createTramCorridor();
  const roadNetwork = buildRoadNetwork(STREETS, { carve: tramCorridor.carve });
  // The traffic lights OpenStreetMap maps: a cycle per junction that the traffic obeys.
  const signalPlan = createSignalPlan(roadNetwork, CITY.signals);
  const signalHeads = buildSignalHeads(scene, signalPlan, roadNetwork, { groundHeight });
  console.info(`[signals] ${signalPlan.nodes.length} signalled junctions, ${signalHeads.heads.length} signal heads`);
  const junctions = roadNetwork.nodes.filter((node) => node.edges.filter((edge) => !edge.escape).length >= 3);
  // The surface car parks OpenStreetMap maps: bays, most of them taken (city-features.js).
  const carParks = planLotSpots(CITY.parking);
  const parkedCars = buildParkedCars(scene, {
    streets: STREETS, colliders: cityBlocks.colliders, trees: REAL_TREES, carve: tramCorridor.carve, junctions, lotSpots: carParks.spots
  });
  cityBlocks.colliders.push(...parkedCars.colliders);
  const furniture = buildStreetFurniture(scene, { heightAt: groundHeight });
  cityBlocks.colliders.push(...furniture.colliders);
  const landmarks = buildLandmarks(scene, { heightAt: groundHeight, streets: STREETS, avoid: (x, z, r) => tramCorridor.contains(x, z, r) });
  cityBlocks.colliders.push(...landmarks.colliders);
  // The bus stops OpenStreetMap maps, with shelters where the pavement allows (bus-stops.js).
  const stopClearance = createClearanceField(cityBlocks.colliders);
  const busStops = buildBusStops(scene, planBusStops(CITY.busStops, SIDEWALKS.roads,
    (x, z, r) => isWalkable(x, z) && !SIDEWALKS.onRoad(x, z, r) && !tramCorridor.contains(x, z, r + 0.5) && stopClearance.clearance(x, z) >= r + 0.1), { groundHeight });
  cityBlocks.colliders.push(...busStops.colliders);
  // Pitches, playgrounds, artworks and memorials, drinking fountains and car park bays (city-features.js).
  const cityFeatures = buildCityFeatures(scene, {
    city: CITY, groundHeight, lotBays: carParks.bays,
    ok: (x, z, r) => isWalkable(x, z) && !SIDEWALKS.onRoad(x, z, r) && !tramCorridor.contains(x, z, r + 0.5) && stopClearance.clearance(x, z) >= r
  });
  cityBlocks.colliders.push(...cityFeatures.colliders);
  // The ferries from Cacilhas, on the route OpenStreetMap maps (ferries.js).
  const ferries = createFerries(scene, CITY.ferries, { bounds: WORLD_BOUNDS, waterLevel: WATER_LEVEL });
  // Real street-name plaques, door numbers and building names (OpenStreetMap only).
  buildCitySigns(scene, { streets: STREETS, buildings: REAL_BUILDINGS, city: CITY, groundHeight });
  markInit('parked');

  // 4. Initialize the player controller & camera system
  await showLoadingStage('Preparing player and controls...', 'controllers');
  const controllerManager = new PlayerController(scene, cityBlocks.colliders);
  const pigeons = createPigeons(scene, { streets: STREETS, colliders: cityBlocks.colliders, groundHeight, isWater, isWalkable });

  const cameraSystem = new CameraSystem(renderer.domElement, controllerManager);
  const touchControls = new TouchControls(controllerManager);
  const soundButton = document.getElementById('btn-sound');
  const audioSystem = new CityAudioSystem({ controllerManager, pigeonSounds: pigeons.sound }, {
    onStateChange: updateSoundButton
  });
  function updateSoundButton() {
    if (!soundButton) return;
    soundButton.disabled = !audioSystem.supported;
    soundButton.setAttribute('aria-pressed', String(audioSystem.enabled));
    soundButton.setAttribute('aria-label', audioSystem.enabled ? 'Mute sound' : 'Enable sound');
    soundButton.title = audioSystem.supported ? `${audioSystem.enabled ? 'Mute' : 'Enable'} sound [N]` : 'Web Audio is unavailable';
    soundButton.querySelector('use').setAttribute('href', audioSystem.enabled ? '#i-sound' : '#i-sound-off');
  }
  soundButton?.addEventListener('click', () => audioSystem.setEnabled(!audioSystem.enabled));
  updateSoundButton();
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) audioSystem.dispose();
  });
  const tram = new TramSystem({ scene, streets: STREETS, heightAt: terrainHeight, audio: audioSystem });
  controllerManager.movingObstacles.push(tram);
  const traffic = createTraffic(scene, {
    signals: signalPlan,
    busyness: () => 0.2 + 0.8 * hourDensity(lightingSystem.hour, new Date().getDay()),
    clock: () => lightingSystem.hour,
    hospitals: CITY.institutions.filter(([, , , kind]) => kind === 'hospital').map(([x, z]) => ({ x, z })),
    ecopontos: CITY.recycling.map(([x, z]) => ({ x, z })),
    busStops: busStops.stops,
    onBusStop: (id, bus) => onBusStop?.(id, bus),
    network: roadNetwork, tram, audio: audioSystem,
    displaced: (out) => parkedCars.displacedSpots(out)
  });
  controllerManager.movingObstacles.push(traffic);
  const drivenCarBox = { x: 0, z: 0, fx: 0, fz: 1, hl: 0, hw: 0, urgency: 0 };
  const crowd = createCrowd(scene, {
    streets: STREETS, colliders: cityBlocks.colliders, groundHeight, isWater, isWalkable,
    shops: SHOPS, places: PLACES, tram, traffic,
    clock: () => lightingSystem.hour,
    rain: () => lightingSystem.rainAmount,
    // Walkers cross at the mapped crossings; near a signalled junction only while the cars along the road have red.
    crossings: CITY.crossings,
    crossingClear: (x, z, dx, dz) => {
      const node = signalPlan.nodes.find((n) => Math.abs(n.x - x) < 30 && Math.abs(n.z - z) < 30);
      if (!node) return true;
      const along = signalPlan.arriving.get(node.signal.id).filter((e) => Math.abs(e.dx * dx + e.dz * dz) > 0.7);
      return along.every((e) => signalPlan.phase(e, signalPlan.time) === 'red');
    },
    avoid: (x, z) => tramCorridor.contains(x, z, 0.4),
    pavement: pavementWidth,
    knockdown: {
      car: () => (controllerManager.mode === 'drive' ? controllerManager.car : null),
      world: {
        ground: groundHeight,
        colliders: (x, z, r) => controllerManager.nearColliders(x, z, r),
        contact: (c, x, y, z, r, out) => controllerManager.sphereContact(c, x, y, z, r, out)
      },
      onHit: (walker, speed) => {
        const y = groundHeight(walker.x, walker.z) + 1;
        audioSystem.emit('crash', { x: walker.x, y, z: walker.z, seed: walker.x * 3.7, id: walker }, { range: 50, intensity: Math.min(0.7, 0.2 + speed * 0.04), severity: 0.15 });
      }
    },
    playerVehicle: () => {
      if (controllerManager.mode !== 'drive') return null;
      const car = controllerManager.car;
      const speed = Math.abs(car.speed);
      drivenCarBox.x = car.position.x;
      drivenCarBox.z = car.position.z;
      drivenCarBox.fx = Math.sin(car.heading);
      drivenCarBox.fz = Math.cos(car.heading);
      drivenCarBox.hl = car.body.halfLength + 1.4 + speed * 1.6;
      drivenCarBox.hw = car.body.halfWidth + 1.0;
      drivenCarBox.urgency = Math.min(8, speed * 0.5);
      return drivenCarBox;
    }
  });
  traffic.setCrowd(crowd);

  // Bins, ecopontos and waste containers along the pavements, knocked flying by the car; trees
  // stop it, or fall when hit hard (street-props.js).
  const propClearance = createClearanceField(cityBlocks.colliders);
  // Surveyed benches without a direction face the nearest path; the paths through parks and
  // gardens get benches of their own.
  const walkNetwork = buildWalkNetwork(STREETS);
  const faceNearestPath = (x, z) => {
    const hit = walkNetwork.nearestEdge(x, z, 25);
    if (!hit) return 0;
    const a = walkNetwork.nodes[hit.edge.from];
    return Math.atan2(a.x + hit.edge.dx * hit.s - x, a.z + hit.edge.dz * hit.s - z);
  };
  const parks = GREEN_AREAS.filter((g) => ['park', 'garden', 'lawn', 'playground'].includes(g.kind)).map((g) => {
    const xs = g.points.map((p) => p[0]), zs = g.points.map((p) => p[1]);
    return { ring: g.points, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
  });
  const inPark = ([x, z]) => parks.some((p) => x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ && ringContains(p.ring, x, z));
  const streetProps = createStreetProps(scene, {
    plan: planStreetProps({
      roads: SIDEWALKS.roads,
      recycling: CITY.recycling,
      esplanadas: facadeSpots(REAL_BUILDINGS, STREETS, CITY.esplanadas),
      pedestrianStreets: STREETS.filter((s) => s.pedestrian && !s.steps),
      parkPaths: STREETS.filter((s) => s.pedestrian && !s.steps && inPark(s.points[Math.floor(s.points.length / 2)])),
      benches: BENCHES.map(([x, z, heading]) => [x, z, heading ?? faceNearestPath(x, z)]),
      ok: (x, z, r) => isWalkable(x, z) && !SIDEWALKS.onRoad(x, z, r) && !tramCorridor.contains(x, z, r + 0.5) && propClearance.clearance(x, z) >= r + 0.2
    }),
    groundHeight,
    trees,
    walls: {
      colliders: (x, z, r) => controllerManager.nearColliders(x, z, r),
      contact: (c, x, y, z, r, out) => controllerManager.sphereContact(c, x, y, z, r, out)
    },
    onHit: (kind, speed, x, y, z) => {
      const heavy = kind === 'tree' || kind === 'trunk';
      audioSystem.emit('crash', { x, y, z, seed: x * 1.3 + z, id: kind + Math.round(x) }, {
        range: heavy ? 70 : 45, intensity: Math.min(heavy ? 1 : 0.6, 0.15 + speed * 0.04), severity: heavy ? Math.min(1, speed / 12) : 0.25
      });
      if (kind === 'trunk' && speed > 2) driveGames.crash(speed);
    }
  });

  // People using the places (crowd-activities.js): the esplanadas while the café is open, the benches, the bus,
  // tram and ferry stops, the playgrounds and pitches, the school gates, and the doors of the open shops.
  const esplanadaNames = CITY.esplanadas.filter(([, , name]) => name);
  const cafeHours = (x, z) => {
    const near = esplanadaNames.find(([ex, ez]) => Math.hypot(ex - x, ez - z) < 18);
    return near ? hoursFor(near[2], near[0], near[1]) : null;
  };
  const shopDoors = facadeSpots(REAL_BUILDINGS, STREETS, SHOPS).map((spot) => ({
    x: spot.x + spot.nx * 0.5, z: spot.z + spot.nz * 0.5, yaw: Math.atan2(spot.nx, spot.nz),
    hours: hoursFor(spot.of[2], spot.of[0], spot.of[1])
  }));
  const terminalPlace = PLACES.find((p) => p.name === 'Terminal Fluvial de Cacilhas');
  const ferryBerth = ferries.ferries[0]?.path.at(ferries.ferries[0].path.total);
  const ferryTerminal = terminalPlace && ferryBerth ? (() => {
    // On the quay between the terminal building and the berth, facing the boat.
    const hit = crowd.network.nearestEdge((terminalPlace.x + ferryBerth.x) / 2, (terminalPlace.z + ferryBerth.z) / 2, 60);
    if (!hit) return null;
    const a = crowd.network.nodes[hit.edge.from];
    const x = a.x + hit.edge.dx * hit.s, z = a.z + hit.edge.dz * hit.s;
    return { x, z, yaw: Math.atan2(ferryBerth.x - x, ferryBerth.z - z) };
  })() : null;
  crowd.setActivities(buildActivitySpots({
    props: streetProps.props, busStops: busStops.stops, tramStops: TRAM_STOPS, ferryTerminal, city: CITY, shopDoors, groundHeight, cafeHours
  }));
  // The small life: bells, gulls, boats, laundry in Almada Velha, cats and dogs (city-life.js).
  setMarkets(PLACES.filter((p) => p.kind === 'market'));
  const velhaPoints = [];
  for (let x = -560; x <= -40; x += 9) for (let z = -290; z <= 230; z += 9) if (Math.hypot(x + 300, z + 30) < 260) velhaPoints.push([x, z]);
  const cityLife = createCityLife(scene, {
    churches: PLACES.filter((p) => p.kind === 'church'), parks: PLACES.filter((p) => p.kind === 'park'),
    isWater, isWalkable, groundHeight, bounds: WORLD_BOUNDS, audio: audioSystem, waterLevel: WATER_LEVEL,
    // House fronts all over town (each building's centre and corners find their street-facing walls), more in Almada Velha.
    laundrySpots: facadeSpots(REAL_BUILDINGS, STREETS, [...velhaPoints, ...REAL_BUILDINGS.flatMap((b) => [[b.cx, b.cz], [b.minX + 1, b.minZ + 1], [b.maxX - 1, b.maxZ - 1]])])
  });
  // Boarding and getting off: buses at their stops, trams at the platforms, the ferry at Cacilhas.
  const onBusStop = (stopId, bus) => {
    const stop = busStops.stops[stopId];
    if (!stop) return;
    const doorX = bus.x + Math.sin(bus.heading) * 4, doorZ = bus.z + Math.cos(bus.heading) * 4;
    crowd.board(`bus:${stopId}`, doorX, doorZ);
    audioSystem.emit('airHiss', { x: doorX, y: groundHeight(doorX, doorZ) + 1, z: doorZ, seed: stopId }, { range: 45 });
    crowd.alight(stop.x, stop.z, Math.floor(Math.random() * 3), elapsed, stop.heading + Math.PI);
  };
  // Voices where people gather: talk at the café tables and the stops, children playing.
  let chatterTimer = 0;
  function placeChatter(dt) {
    if ((chatterTimer -= dt) > 0) return;
    chatterTimer = 0.6 + Math.random() * 0.9;
    const me = controllerManager.getActiveEntity().position;
    const near = crowd.walkers.filter((w) => w.active && w.activity && !w.fall && Math.abs(w.x - me.x) < 30 && Math.abs(w.z - me.z) < 30);
    if (!near.length) return;
    const w = near[Math.floor(Math.random() * near.length)];
    const child = w.person.kind === 'child';
    const cafe = w.activity.spot?.pose?.hands === 'table';
    if (!child && !cafe && Math.random() < 0.6) return;
    audioSystem.emit('talk', { x: w.x, y: groundHeight(w.x, w.z) + 1.4, z: w.z, seed: Math.random() * 1e4, id: w }, {
      range: 30, voiceSeed: w.person.seed ?? w.x, pitch: child ? 1.55 : 1, intensity: child ? 1.2 : 1
    });
  }
  const tramCalls = new Map();
  function updateStops() {
    for (const t of tram.trams) {
      const runner = t.runner;
      const at = runner.state === 'dwelling' && !runner.hidden ? runner.stop?.name : null;
      if (at && tramCalls.get(t) !== at) {
        const pose = t.vehicle.modules[1].pose;
        crowd.board(`tram:${at}`, pose.x, pose.z);
        const stop = TRAM_STOPS.find((s) => s.name === at);
        const platform = stop?.platforms?.flat().reduce((best, p) => (!best || Math.hypot(p[0] - pose.x, p[1] - pose.z) < Math.hypot(best[0] - pose.x, best[1] - pose.z) ? p : best), null);
        if (platform) crowd.alight(platform[0], platform[1], 1 + Math.floor(Math.random() * 4), elapsed);
      }
      tramCalls.set(t, at);
    }
    for (const f of ferries.ferries) {
      const berthed = f.state && !f.state.moving;
      if (!berthed && f.called) audioSystem.emit('shipHorn', { x: f.mesh.position.x, y: 8, z: f.mesh.position.z, seed: 1 }, { range: 1200 });
      if (berthed && !f.called && ferryTerminal) {
        crowd.board('ferry', f.state.x, f.state.z);
        f.alighting = 10;
      }
      f.called = berthed;
      if (f.alighting > 0 && ferryTerminal && Math.random() < 0.08) { crowd.alight(ferryTerminal.x, ferryTerminal.z, 1, elapsed); f.alighting--; }
    }
  }

  controllerManager.setDriving({
    parkedCars,
    traffic,
    onEvent: (kind, value, car) => {
      const at = { x: car.position.x, y: car.position.y + 0.6, z: car.position.z, seed: value * 13.7, id: car };
      if (kind === 'crash') {
        driveGames.crash(value);
        // A bad crash brings the police.
        if (value > 9) traffic.callPolice(car.position.x, car.position.z);
        if (value > 2) traffic.shake(car.position.x, car.position.z);
        audioSystem.emit('crash', at, { range: 60, intensity: Math.min(1, value / 10), severity: Math.min(1, value / 12) });
      } else if (kind === 'land') {
        audioSystem.emit('crash', at, { range: 40, intensity: Math.min(0.6, 0.15 + value * 0.03), severity: 0.2 });
      } else if (kind === 'splash') {
        audioSystem.splash();
        showToast('Into the Tejo! The ferry crew fishes you out...');
      } else if (kind === 'blocked-exit') {
        showToast('The doors will not open here - find a clearer spot');
      }
    },
    onModeChange: () => refreshControlHints(true)
  });
  markInit('controllers');

  // Static geometry: chunk & distance-cull the small props, shadow stand-ins for the big casters (scene-culling.js)
  await showLoadingStage('Preparing scene visibility and shadows...', 'culling');
  const cullingRoots = ['AlmadaGround', 'AlmadaBuildings', 'AlmadaTrees', 'AlmadaParkedCars']
    .map((name) => scene.getObjectByName(name))
    .filter(Boolean);
  setupSceneCulling(scene, cullingRoots, lightingSystem.sunLight.shadow);

  // Initialize static world matrices once, including the chunks and shadow proxies created above.
  // Tree and building-detail animation changes instance/pose buffers, not Object3D transforms.
  const dynamicRoots = [
    scene.getObjectByName('StoreClusteredLights'),
    controllerManager.player.mesh,
    controllerManager.car.mesh,
    tram.vehiclesGroup,
    traffic.group
  ];
  scene.updateMatrixWorld(true);
  scene.matrixWorldAutoUpdate = false;
  markInit('culling');

  // 5. TSL RenderPipeline with FSR 1 upscaling, Screen Space Reflections (SSRNode), Bloom & Filmic Toning
  //    SSR traces the glossy surfaces with metalness (the ones the materials make mirror their surroundings) and fades
  //    out with distance, so it spends its rays on visible reflections.
  await showLoadingStage('Setting up visual effects, map and interface...', 'ui');
  const scenePass = pass(scene, cameraSystem.camera);
  // The multisampled colour attachments (output, normal, ssrRough, specular) only need resolving, never storing:
  // discarding them spares the GPU writing 4 x 4 samples per pixel to memory every frame (transient, memoryless
  // attachments where the browser supports them). The multisampled depth stays stored: SSR reads it.
  scenePass.renderTarget.storeMultisampledColorBuffer = false;
  const ssrFade = smoothstep(360.0, 180.0, positionView.z.negate());
  const maxSSRRoughness = 0.75;
  const sceneMRT = mrt({
    output: output,
    normal: normalView,
    // Where SSR reflects (fading out with distance) and the roughness that blurs it
    ssrRough: vec2(metalness.greaterThan(0).and(roughness.lessThan(maxSSRRoughness)).select(ssrFade, 0), roughness),
    // The material's reflectance at normal incidence (F0): SSR weights its reflections with the same specular albedo
    // the material gives its environment reflection (tinted on metals, rising to a mirror at grazing angles)
    specular: specularColorBlended
  });
  // Transparent decals blend into these by their alpha, so the surface underneath keeps its own
  sceneMRT.setBlendMode('normal', new THREE.BlendMode(THREE.MaterialBlending));
  sceneMRT.setBlendMode('ssrRough', new THREE.BlendMode(THREE.MaterialBlending));
  sceneMRT.setBlendMode('specular', new THREE.BlendMode(THREE.MaterialBlending));
  scenePass.setMRT(sceneMRT);
  // 8 bits are plenty for these, which keeps the attachments at 24 bytes a sample
  scenePass.getTexture('ssrRough').type = THREE.UnsignedByteType;
  scenePass.getTexture('specular').type = THREE.UnsignedByteType;
  // The scene renders at 3/4 of the resolution (with MSAA) and FidelityFX Super Resolution 1 reconstructs the full
  // resolution, which cuts the GPU frame time by about a third.
  const RENDER_SCALE = 0.75;
  scenePass.setResolutionScale(RENDER_SCALE);

  const scenePassColor = scenePass.getTextureNode('output');
  const scenePassDepth = scenePass.getTextureNode('depth');
  const scenePassNormal = scenePass.getTextureNode('normal');
  const scenePassSSRRough = scenePass.getTextureNode('ssrRough');

  const ssrPass = ssr(scenePassColor, scenePassDepth, scenePassNormal, {
    metalnessNode: scenePassSSRRough.r, // only skips the pixels SSR doesn't reflect on, since F0 comes from specularNode
    roughnessNode: scenePassSSRRough.g,
    specularNode: scenePass.getTextureNode('specular'),
    camera: cameraSystem.camera
  });
  // Reflections at the scene's own resolution, which keeps them sharp (about 3 ms more than half of it on an M1)
  ssrPass.resolutionScale = RENDER_SCALE;
  ssrPass.blurQuality = 1;
  ssrPass.maxDistance.value = 42;
  ssrPass.thickness.value = 0.85;
  // Fewer coarse steps, then refine detected hits to keep reflection edges precise.
  ssrPass.quality.value = 0.25;
  ssrPass.binaryRefine = true;
  ssrPass.intensity.value = 0.50;
  ssrPass.screenEdgeFadeBlack = true;

  // Roughness mip blur must not spread reflections back onto matte or nonreflective surfaces; distant ones fade out.
  const reflectionMask = scenePassSSRRough.r.mul(smoothstep(maxSSRRoughness, 0.55, scenePassSSRRough.g));
  const reflections = ssrPass.mul(reflectionMask);

  // Ground Truth Ambient Occlusion from the same depth and normals: contact shading under cars and people and along
  // the foot of every wall. Without a depth pre-pass it can only darken the lit image, so it stays short-range.
  const aoPass = ao(scenePassDepth, scenePassNormal, cameraSystem.camera);
  aoPass.resolutionScale = 0.5 * RENDER_SCALE; // half of the scene's resolution: no sharper at more, and the cost doubles
  aoPass.radius.value = 2.0;
  // Edge-aware filter for GTAO's per-pixel noise pattern (no TRAA to resolve it over time)
  const occlusion = denoise(aoPass.getTextureNode(), { depth: scenePassDepth, normal: scenePassNormal, camera: cameraSystem.camera });
  const sceneColor = fsr1(scenePassColor).getTextureNode();
  const colorGrade = createPostProcessing(renderer, sceneColor, reflections, occlusion.r);
  const renderPipeline = new THREE.RenderPipeline(renderer, colorGrade.outputNode);

  // 6. Wire UI Controls (Strictly using safe DOM APIs: textContent, classList, addEventListener)
  const cameraButtons = document.querySelectorAll('[data-camera]');
  const timeButtons = document.querySelectorAll('[data-time]');
  const weatherButtons = document.querySelectorAll('[data-weather]');
  const hudToggleBtn = document.getElementById('btn-toggle-hud');

  const elFps = document.getElementById('hud-fps');
  const elCamera = document.getElementById('hud-active-camera');
  const elControlsHint = document.getElementById('hud-controls-hint');
  const gamepadControls = new GamepadControls(controllerManager, cameraSystem, { onCycleCamera: cycleCamera, onHorn: () => honk() });

  const CONTROL_HINTS = {
    walk: [[['W', 'S'], 'Walk / Run'], [['A', 'D'], 'Turn'], [['Space'], 'Jump'], [['Drag'], 'Orbit'], [['M'], 'Map'], [['T'], 'Travel']],
    nearCar: [[['F'], 'Take the car'], [['W', 'S'], 'Walk / Run'], [['A', 'D'], 'Turn'], [['Space'], 'Jump'], [['M'], 'Map']],
    drive: [[['W', 'S'], 'Throttle / Brake'], [['A', 'D'], 'Steer'], [['Space'], 'Handbrake'], [['F'], 'Get out'], [['R'], 'Back on the road'], [['M'], 'Map']]
  };
  const touchEnterBtn = document.getElementById('touch-enter');
  const touchUpBtn = document.getElementById('touch-up');
  let activeHints = null;

  function refreshControlHints(force = false) {
    const driving = controllerManager.mode === 'drive';
    const hints = driving ? CONTROL_HINTS.drive : controllerManager.nearSpot ? CONTROL_HINTS.nearCar : CONTROL_HINTS.walk;
    if (touchEnterBtn) touchEnterBtn.hidden = !driving && !controllerManager.nearSpot;
    if (hints === activeHints && !force) return;
    activeHints = hints;
    if (touchEnterBtn) {
      touchEnterBtn.querySelector('[data-touch-label="enter"]').textContent = driving ? 'Exit' : 'Drive';
      touchEnterBtn.setAttribute('aria-label', driving ? 'Get out of the car' : 'Take the car');
    }
    if (touchUpBtn) {
      touchUpBtn.querySelector('[data-touch-label="up"]').textContent = driving ? 'Drift' : 'Jump';
      touchUpBtn.setAttribute('aria-label', driving ? 'Handbrake' : 'Jump');
    }
    renderControlHints(hints);
  }

  function renderControlHints(controlHints = CONTROL_HINTS.walk) {
    if (!elControlsHint) return;
    const items = controlHints.map(([keys, action]) => {
      const item = document.createElement('span');
      item.className = 'hint';
      for (const key of keys) {
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        item.appendChild(kbd);
      }
      const label = document.createElement('span');
      label.className = 'hint-label';
      label.textContent = action;
      item.appendChild(label);
      return item;
    });
    elControlsHint.replaceChildren(...items);
  }

  function selectCamera(camId, snap = false) {
    cameraSystem.setCameraPreset(camId, snap);
    cameraButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-camera') === camId);
    });
    if (elCamera) elCamera.textContent = cameraSystem.getActivePreset().name;
  }

  // Steps through CAMERA_PRESETS (V / Shift+V, and the arrows either side of the camera name)
  function cycleCamera(step) {
    const n = CAMERA_PRESETS.length;
    const idx = CAMERA_PRESETS.findIndex((p) => p.id === cameraSystem.activePresetId);
    selectCamera(CAMERA_PRESETS[(idx + step + n) % n].id, true);
  }

  // Changes of time of day blend over a couple of seconds (`instant` for the first one)
  const TIME_TRANSITION = 2;
  // "Now": the hour on the Lisbon clock, kept up to date (followLisbonClock in the loop).
  let liveClock = false;
  function selectTime(timeId, instant = false) {
    liveClock = timeId === 'now';
    if (liveClock) {
      lightingSystem.setHour(lisbonHour());
      lightingSystem.refresh(true);
      timeButtons.forEach((btn) => btn.classList.toggle('active', btn.getAttribute('data-time') === 'now'));
      return;
    }
    if (instant) {
      lightingSystem.applyPreset(timeId);
      colorGrade.applyPreset(lightingSystem.activePresetId);
    } else if (timeId !== lightingSystem.activePresetId) {
      lightingSystem.transitionTo(timeId, TIME_TRANSITION);
      colorGrade.transitionTo(lightingSystem.activePresetId, TIME_TRANSITION);
    }
    timeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-time') === timeId);
    });
  }

  // "Live": today's sky and wind from IPMA's Lisboa forecast; anything else is the chosen sky with a light breeze.
  let liveWeather = false, liveWind = null;
  const liveButton = document.getElementById('weather-live');
  async function selectWeather(weatherId, instant = false) {
    liveWeather = weatherId === 'live';
    liveWind = null;
    if (liveWeather) {
      weatherButtons.forEach((btn) => btn.classList.toggle('active', btn === liveButton));
      const live = await fetchLiveWeather();
      if (!liveWeather) return;
      if (!live) {
        if (liveButton) liveButton.title = 'Live weather is unavailable right now (IPMA)';
        return;
      }
      lightingSystem.setWeather(live.weather, instant);
      liveWind = live.wind;
      if (liveButton) liveButton.title = `Live (IPMA, Lisboa, ${live.date}): ${live.weather}, ${live.tMin}–${live.tMax} °C`;
      return;
    }
    lightingSystem.setWeather(weatherId, instant);
    weatherButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-weather') === lightingSystem.weatherId);
    });
  }
  const windNow = () => liveWind ?? (lightingSystem.weatherId === 'rain' ? 0.6 : lightingSystem.weatherId === 'overcast' ? 0.4 : 0.25);
  let clockTimer = 0;
  function followLisbonClock(dt) {
    if (!liveClock || (clockTimer += dt) < 20) return;
    clockTimer = 0;
    lightingSystem.setHour(lisbonHour());
    lightingSystem.refresh(false);
  }

  // Popovers (native [popover]: light dismiss & Esc for free) open against the control that toggles them: data-anchor
  // names the element they sit above / below, data-align the one whose right edge they line up with
  const popovers = document.querySelectorAll('.popover[popover]');
  const supportsPopover = typeof HTMLElement.prototype.togglePopover === 'function';
  function closePopovers() {
    if (!supportsPopover) return;
    popovers.forEach((pop) => {
      if (pop.matches(':popover-open')) pop.hidePopover();
    });
  }
  popovers.forEach((pop) => {
    const invoker = document.querySelector(`[popovertarget="${pop.id}"]`);
    pop.addEventListener('beforetoggle', (e) => {
      const open = e.newState === 'open';
      if (invoker) invoker.classList.toggle('is-open', open);
      if (!open) return;
      const anchor = document.getElementById(pop.dataset.anchor) || invoker;
      const align = document.getElementById(pop.dataset.align) || invoker;
      if (!anchor || !align) return;
      const r = anchor.getBoundingClientRect();
      const spaceAbove = Math.max(0, r.top - 20);
      const spaceBelow = Math.max(0, window.innerHeight - r.bottom - 20);
      let above = pop.dataset.side === 'above';
      // The camera control moves to the top on touch screens; open toward the available space.
      if ((above ? spaceAbove : spaceBelow) < 160) above = spaceAbove > spaceBelow;
      pop.style.right = `${Math.max(8, window.innerWidth - align.getBoundingClientRect().right)}px`;
      if (above) {
        pop.style.top = 'auto';
        pop.style.bottom = `${window.innerHeight - r.top + 8}px`;
        pop.style.maxHeight = `${spaceAbove}px`;
      } else {
        pop.style.bottom = 'auto';
        pop.style.top = `${r.bottom + 8}px`;
        pop.style.maxHeight = `${spaceBelow}px`;
      }
    });
  });

  cameraButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectCamera(btn.getAttribute('data-camera'), true);
      closePopovers();
    });
  });

  const camPrevBtn = document.getElementById('cam-prev');
  const camNextBtn = document.getElementById('cam-next');
  if (camPrevBtn) camPrevBtn.addEventListener('click', () => cycleCamera(-1));
  if (camNextBtn) camNextBtn.addEventListener('click', () => cycleCamera(1));

  timeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectTime(btn.getAttribute('data-time'));
    });
  });

  weatherButtons.forEach((btn) => {
    btn.addEventListener('click', () => selectWeather(btn.getAttribute('data-weather')));
  });

  // A mouse click mustn't leave the focus on a HUD button, or Space (jump) and Enter would press it again
  document.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('button') : null;
    if (btn && e.detail > 0) btn.blur();
  });

  if (hudToggleBtn) {
    hudToggleBtn.addEventListener('click', () => {
      document.body.classList.toggle('hud-minimized');
      const isMin = document.body.classList.contains('hud-minimized');
      hudToggleBtn.setAttribute('aria-pressed', String(isMin));
      hudToggleBtn.setAttribute('aria-label', isMin ? 'Show HUD' : 'Hide HUD');
      hudToggleBtn.title = isMin ? 'Show the HUD [H]' : 'Clean view: hide the HUD [H]';
      if (isMin) closePopovers();
    });
  }

  const mapButton = document.getElementById('btn-map');
  const travelFade = document.getElementById('travel-fade');
  const travelToast = document.getElementById('travel-toast');
  const loadingDone = () => loadingOverlay?.classList.contains('hidden');
  const mapView = new MapView({
    bounds: WORLD_BOUNDS,
    streets: STREETS,
    buildings: REAL_BUILDINGS,
    trees: REAL_TREES,
    water: MAP_WATER,
    islands: MAP_ISLANDS,
    green: MAP_GREEN,
    places: MAP_PLACES.filter((place) => place.kind === 'district'),
    popularPlaces: PLACES,
    tram: { rails: TRAM_RAILS, stops: TRAM_STOPS, trams: () => tram.tramPositions() },
    player: () => controllerManager.getActiveEntity(),
    heightAt: (x, z) => controllerManager.getGroundHeight(x, z),
    onTravel: (waypoint) => travelTo(waypoint)
  });

  let toastTimer = 0;
  function showToast(message) {
    travelToast.textContent = message;
    travelToast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => travelToast.classList.remove('is-visible'), 3600);
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const nextFrames = (n) => new Promise((resolve) => {
    const step = () => (n-- > 0 ? requestAnimationFrame(step) : resolve());
    step();
  });

  let travelling = false;
  async function travelTo(waypoint) {
    if (travelling) return;
    const player = controllerManager.player;
    const target = resolveTravelTarget(waypoint, {
      bounds: WORLD_BOUNDS,
      streets: STREETS,
      water: MAP_WATER,
      isClear: (x, z) => controllerManager.isClear(x, z),
      currentHeading: player.heading
    });
    if (!target) {
      showToast('No safe place to land near that spot');
      return;
    }
    travelling = true;
    travelFade.classList.remove('is-slow');
    travelFade.classList.add('is-dark');
    await wait(300);
    mapView.close();
    controllerManager.resetInput();
    controllerManager.teleportTo(target.x, target.z, target.heading);
    cameraSystem.setCameraPreset(cameraSystem.activePresetId, true);
    mapView.setWaypoint(null);
    await nextFrames(3);
    travelFade.classList.add('is-slow');
    travelFade.classList.remove('is-dark');
    if (target.snapped) {
      const what = target.snapped.reason === 'water' ? 'That spot is in the water' : 'That spot is inside a building';
      showToast(`${what} - moved to the nearest ${target.snapped.to}`);
    }
    await wait(650);
    travelling = false;
  }

  function openMap() {
    if (!loadingDone() || travelling) return;
    controllerManager.resetInput();
    controllerManager.clearTouchInput();
    closePopovers();
    mapView.open();
  }

  mapButton?.addEventListener('click', () => (mapView.isOpen ? mapView.close() : openMap()));

  // Global keyboard shortcuts for cameras (V / 1-3), sound (N) and HUD (H)
  window.addEventListener('keydown', (e) => {
    if (isTypingInField(e)) return;
    switch (e.code) {
      case 'Digit1':
        selectCamera('chase', true);
        break;
      case 'Digit2':
        selectCamera('action', true);
        break;
      case 'Digit3':
        selectCamera('pov', true);
        break;
      case 'KeyV':
        cycleCamera(e.shiftKey ? -1 : 1);
        break;
      case 'KeyM':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) openMap();
        break;
      case 'KeyT':
        if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || !loadingDone()) break;
        if (mapView.waypoint) mapView.travel();
        else showToast('Open the map [M] and click to set a waypoint first');
        break;
      case 'KeyH':
        if (hudToggleBtn) hudToggleBtn.click();
        break;
      case 'KeyN':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) audioSystem.setEnabled(!audioSystem.enabled);
        break;
      case 'KeyG':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) honk();
        break;
      case 'KeyR':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && loadingDone()) recoverCar();
        break;
      case 'KeyJ':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && loadingDone()) toggleTaxi();
        break;
      case 'KeyK':
        if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && loadingDone()) toggleTrials();
        break;
      case 'Escape':
        if (driveTrials && !driveTrials.hidden) toggleTrials(false);
        break;
    }
  });

  window.addEventListener('resize', () => {
    cameraSystem.onResize(window.innerWidth, window.innerHeight);
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Driving games (drive-games.js): taxi jobs and time trials between the popular places, a drift
  // score and a speedometer, shown bottom-left while driving, with a beacon over the target.
  function snapToLane(x, z) {
    for (let radius = 0; radius <= 160; radius += 20) {
      const rays = radius ? 12 : 1;
      let best = null;
      for (let i = 0; i < rays; i++) {
        const a = (i / rays) * Math.PI * 2;
        const px = x + Math.cos(a) * radius, pz = z + Math.sin(a) * radius;
        const hit = roadNetwork.nearestEdge(px, pz, 40);
        if (!hit || hit.edge.escape) continue;
        const node = roadNetwork.nodes[hit.edge.from];
        const lx = node.x + hit.edge.dx * hit.s - hit.edge.dz * hit.edge.offset;
        const lz = node.z + hit.edge.dz * hit.s + hit.edge.dx * hit.edge.offset;
        const d = Math.hypot(lx - x, lz - z);
        if (!best || d < best.d) best = { x: lx, z: lz, heading: Math.atan2(hit.edge.dx, hit.edge.dz), d };
      }
      if (best) return best;
    }
    return null;
  }
  let storage = null;
  try { storage = window.localStorage; } catch { /* storage blocked: scores last for the visit */ }
  // Taxi fares run between the popular places and the schools, hospitals and clinics OpenStreetMap
  // names (each name once).
  const taxiPlaces = [...PLACES];
  const placeNames = new Set(PLACES.map((p) => p.name));
  for (const [x, z, name] of CITY.institutions) {
    if (placeNames.has(name)) continue;
    placeNames.add(name);
    taxiPlaces.push({ name, x, z });
  }
  const driveGames = createDriveGames({ places: taxiPlaces, snap: snapToLane, storage });

  // The street under the player: its OpenStreetMap name and, while driving, its speed limit.
  const streetChip = document.getElementById('street-chip');
  const streetNameEl = document.getElementById('street-name');
  const streetLimitEl = document.getElementById('street-limit');
  const namedStreets = createStreetLookup(STREETS.filter((s) => s.name || s.maxspeed));
  let streetCheck = 0;
  function updateStreetChip(dt) {
    streetCheck -= dt;
    if (streetCheck > 0) return;
    streetCheck = 0.3;
    const driving = controllerManager.mode === 'drive';
    const p = driving ? controllerManager.car.position : controllerManager.player.position;
    const street = namedStreets(p.x, p.z, driving ? 9 : 14);
    const name = street?.name ?? '';
    const limit = driving && street?.maxspeed ? String(street.maxspeed) : '';
    if (streetChip.hidden !== !name) streetChip.hidden = !name;
    setText(streetNameEl, name);
    if (streetLimitEl.hidden !== !limit) streetLimitEl.hidden = !limit;
    setText(streetLimitEl, limit);
  }

  const driveHud = document.getElementById('drive-hud');
  const driveSpeed = document.getElementById('drive-speed');
  const driveDrift = document.getElementById('drive-drift');
  const driveMission = document.getElementById('drive-mission');
  const driveArrow = document.getElementById('drive-arrow');
  const driveMissionTitle = document.getElementById('drive-mission-title');
  const driveMissionDetail = document.getElementById('drive-mission-detail');
  const driveMissionClock = document.getElementById('drive-mission-clock');
  const driveMissionDistance = document.getElementById('drive-mission-distance');
  const driveTrials = document.getElementById('drive-trials');
  const driveTrialsList = document.getElementById('drive-trials-list');
  const driveTaxiBtn = document.getElementById('drive-taxi');
  const driveTrialsBtn = document.getElementById('drive-trials-btn');

  // A tall glowing column over the target, seen over the rooftops; kept in the scene (far below
  // the ground when idle) so its shader compiles behind the loading screen.
  const BEACON_COLORS = { pickup: 0xffc21a, dropoff: 0x5ee08f, trial: 0xff5d8f };
  const beaconGeometry = new THREE.CylinderGeometry(4.5, 4.5, 70, 32, 1, true);
  beaconGeometry.translate(0, 35, 0);
  const beaconMaterial = new THREE.MeshBasicNodeMaterial({
    color: BEACON_COLORS.pickup, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide
  });
  const beacon = new THREE.Mesh(beaconGeometry, beaconMaterial);
  beacon.name = 'MissionBeacon';
  beacon.renderOrder = 997;
  beacon.frustumCulled = false; // moves around the map: keep it out of the static culling chunks
  beacon.position.set(0, -1000, 0);
  scene.add(beacon);
  beacon.updateMatrixWorld(); // the scene does not update matrices on its own (matrixWorldAutoUpdate)

  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const driving = () => controllerManager.mode === 'drive';

  function honk() {
    if (!driving() || !loadingDone()) return;
    const car = controllerManager.car;
    audioSystem.emit('horn', { x: car.position.x, y: car.position.y + 0.8, z: car.position.z, seed: 3.1, id: car }, { range: 80, intensity: 1 });
  }

  // Stuck on a kerb, a step or upside down in a corner: back onto the nearest lane, facing the
  // way the car pointed.
  function recoverCar() {
    if (!driving()) return;
    const car = controllerManager.car;
    const lane = snapToLane(car.position.x, car.position.z);
    if (!lane) return;
    const heading = Math.cos(lane.heading - car.heading) >= 0 ? lane.heading : lane.heading + Math.PI;
    controllerManager.placeCar(lane.x, lane.z, heading);
  }

  function toggleTaxi() {
    if (driveGames.mission?.kind === 'taxi') {
      driveGames.cancel();
      return;
    }
    if (!driving()) {
      showToast('Get in a car first: walk up to one and press F');
      return;
    }
    toggleTrials(false);
    const p = controllerManager.car.position;
    if (!driveGames.startTaxi(p.x, p.z)) showToast('No fares around right now');
  }

  function renderTrials() {
    driveTrialsList.replaceChildren(...driveGames.trials.map((trial) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'drive-trial';
      const name = document.createElement('span');
      name.textContent = trial.name;
      const best = document.createElement('span');
      best.className = 'drive-trial-best';
      best.textContent = trial.best ? `Best ${formatClock(trial.best)}` : 'No time yet';
      button.append(name, best);
      button.title = `${trial.from} to ${trial.to}`;
      button.addEventListener('click', () => startTrial(trial.id));
      return button;
    }));
    if (driveGames.mission?.kind === 'trial') {
      const quit = document.createElement('button');
      quit.type = 'button';
      quit.className = 'drive-trial';
      quit.textContent = 'Quit this trial';
      quit.addEventListener('click', () => { driveGames.cancel(); toggleTrials(false); });
      driveTrialsList.append(quit);
    }
  }

  function toggleTrials(open = driveTrials.hidden) {
    if (open && !driving()) {
      showToast('Get in a car first: walk up to one and press F');
      return;
    }
    if (open) renderTrials();
    driveTrials.hidden = !open;
    driveTrialsBtn.setAttribute('aria-expanded', String(open));
    if (open) driveTrialsList.querySelector('button')?.focus({ preventScroll: true });
    else if (driveTrials.contains(document.activeElement)) document.activeElement.blur();
  }

  async function startTrial(id) {
    toggleTrials(false);
    if (driveGames.mission?.kind === 'taxi') driveGames.cancel();
    const start = driveGames.startTrial(id);
    if (!start || travelling) return;
    travelling = true;
    travelFade.classList.remove('is-slow');
    travelFade.classList.add('is-dark');
    await wait(300);
    controllerManager.placeCar(start.x, start.z, start.heading);
    cameraSystem.setCameraPreset(cameraSystem.activePresetId, true);
    await nextFrames(3);
    travelFade.classList.add('is-slow');
    travelFade.classList.remove('is-dark');
    await wait(400);
    travelling = false;
  }

  function formatClock(seconds) {
    const m = Math.floor(seconds / 60), s = seconds - m * 60;
    return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
  }

  driveTaxiBtn.addEventListener('click', () => toggleTaxi());
  driveTrialsBtn.addEventListener('click', () => toggleTrials());

  const cameraDir = new THREE.Vector3();
  const driveState = { driving: false, x: 0, z: 0, speed: 0, slip: 0, grounded: true };
  let shownResult = null;
  let shownTarget = null;
  function updateDriveGames(dt) {
    const car = controllerManager.car;
    const isDriving = driving();
    const state = driveState;
    state.driving = isDriving;
    state.x = car.position.x;
    state.z = car.position.z;
    state.speed = car.speed;
    state.slip = car.slip;
    state.grounded = car.grounded;
    driveGames.update(dt, state);
    const hud = driveGames.hud(state);
    if (hud.result && hud.result !== shownResult) showToast(hud.result.detail ? `${hud.result.title} · ${hud.result.detail}` : hud.result.title);
    shownResult = hud.result;

    if (driveHud.hidden === isDriving) driveHud.hidden = !isDriving;
    if (!isDriving && !driveTrials.hidden) toggleTrials(false);

    const target = hud.mission?.target ?? null;
    if (target !== shownTarget) {
      shownTarget = target;
      if (target) {
        const kind = hud.mission.kind === 'trial' ? 'trial' : driveGames.mission.stage;
        beaconMaterial.color.setHex(BEACON_COLORS[kind]);
        driveArrow.style.fill = `#${BEACON_COLORS[kind].toString(16).padStart(6, '0')}`;
        beacon.position.set(target.x, groundHeight(target.x, target.z) - 1, target.z);
        mapView.setWaypoint(target);
      } else {
        beacon.position.y = -1000;
        mapView.setWaypoint(null);
      }
    }
    if (target) beacon.scale.set(1 + Math.sin(elapsed * 3) * 0.06, 1, 1 + Math.sin(elapsed * 3) * 0.06);
    beacon.updateMatrixWorld();
    if (!isDriving) return;

    setText(driveSpeed, String(hud.speedKmh));
    driveDrift.classList.toggle('is-live', !!hud.drift && !hud.drift.banked);
    driveDrift.classList.toggle('is-banked', !!hud.drift?.banked);
    setText(driveDrift, hud.drift ? `${hud.drift.banked ? '+' : 'Drift '}${hud.drift.combo}` : hud.driftBest ? `Best drift ${hud.driftBest}` : 'Space to drift');
    driveTaxiBtn.classList.toggle('is-active', hud.mission?.kind === 'taxi');
    driveTrialsBtn.classList.toggle('is-active', hud.mission?.kind === 'trial');
    driveTaxiBtn.firstChild.textContent = hud.mission?.kind === 'taxi' ? 'Quit job' : 'Taxi job';

    if (driveMission.hidden === !!hud.mission) driveMission.hidden = !hud.mission;
    if (!hud.mission) return;
    const m = hud.mission;
    setText(driveMissionTitle, m.title);
    setText(driveMissionDetail, m.best ? `${m.detail} · best ${m.best}` : m.detail);
    setText(driveMissionClock, m.clock ?? '');
    driveMissionClock.classList.toggle('is-urgent', m.urgent);
    setText(driveMissionDistance, m.distance >= 1000 ? `${(m.distance / 1000).toFixed(1)} km` : `${m.distance} m`);
    // Arrow: the target's bearing relative to where the camera looks.
    cameraSystem.camera.getWorldDirection(cameraDir);
    const bearing = Math.atan2(target.x - car.position.x, target.z - car.position.z) - Math.atan2(cameraDir.x, cameraDir.z);
    driveArrow.style.transform = `rotate(${(-bearing * 180) / Math.PI}deg)`;
  }

  // Read-only diagnostics for automated play-testing (position, speed, mode, pool sizes).
  globalThis.__almada = { cityLife, tram, scene, busStops, ferries, controllerManager, cameraSystem, lightingSystem, traffic, crowd, places: PLACES, driveGames, beacon, streetProps, trees };

  renderControlHints();
  selectCamera('chase', true);
  const skyParams = parseSkyParams(window.location.search);
  selectTime(skyParams.presetId || 'midday', true);
  if (skyParams.hour !== null && !skyParams.presetId) {
    lightingSystem.setHour(skyParams.hour);
    lightingSystem.refresh(true);
    timeButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-time') === lightingSystem.activePresetId);
    });
  }
  selectWeather(skyParams.weather || 'partly', true);
  lightingSystem.setDayLength(skyParams.cycleMinutes);
  if (skyParams.at) controllerManager.teleportTo(skyParams.at.x, skyParams.at.z, skyParams.at.heading);
  markInit('ui');

  // Compile shaders behind the loading screen. Overlapping compileAsync() jobs keep compilation moving
  // while individual jobs yield to the browser.
  const COMPILE_POOL = 16;
  const nextTask = () => (globalThis.scheduler?.yield ? globalThis.scheduler.yield() : new Promise((resolve) => setTimeout(resolve, 0)));
  async function precompileShaders() {
    await showLoadingStage('Preparing reflections and bloom...', 'postFX');
    // An empty frame first: it sets up the post-processing chain, which configures the scene pass's render target
    // (MSAA samples, depth format), so the pipelines compiled below are the very ones the scene pass asks for
    scene.visible = false;
    renderPipeline.render();
    scene.visible = true;
    markInit('postFX');

    // Every visible object with frustum culling off (like the warm-up frame, see the loop). Plain meshes that share
    // a material share its shader, so one job compiles them in turn (the first build serves the rest); every
    // instanced mesh gets a build of its own unless its chunks share a pipeline
    const culled = [];
    const jobs = [];
    const jobByMaterial = new Map();
    const pipelines = new Set();
    scene.traverseVisible((o) => {
      if (o.frustumCulled) {
        culled.push(o);
        o.frustumCulled = false;
      }
      if (!o.isMesh && !o.isLine && !o.isPoints && !o.isSprite) return;
      // Use the first visible chunk: the original representative may be in an inactive tree cell. Shadow stand-ins
      // only draw in the shadow maps (the warm-up frame compiles those).
      if (o.userData.shadowProxy) return;
      const pipeline = o.userData.sharesPipelineWith || o;
      if (pipelines.has(pipeline)) return;
      pipelines.add(pipeline);
      if (o.isInstancedMesh || Array.isArray(o.material)) {
        jobs.push([o]);
        return;
      }
      let job = jobByMaterial.get(o.material);
      if (!job) {
        job = [];
        jobByMaterial.set(o.material, job);
        jobs.push(job);
      }
      job.push(o);
    });

    await showLoadingStage(`Compiling scene shaders... 0 / ${jobs.length} batches`, 'compile', false);
    renderer.setRenderTarget(scenePass.renderTarget);
    renderer.setMRT(sceneMRT);
    const compile = async (object) => {
      // Each compile starts in a task of its own: compileAsync() keeps one precompilation state on the renderer,
      // which must not be mid-step for two of them in the same microtask checkpoint
      await nextTask();
      try {
        await renderer.compileAsync(object, cameraSystem.camera, scene);
      } catch (e) {
        console.warn('[compile]', e); // the warm-up frame compiles it instead
      }
    };
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        for (const object of job) await compile(object);
        done++;
        if (loadingStatus) loadingStatus.textContent = `Compiling scene shaders... ${done} / ${jobs.length} batches`;
        setStageProgress(done / jobs.length);
      }
    };
    await Promise.all(Array.from({ length: COMPILE_POOL }, worker));
    renderer.setMRT(null);
    renderer.setRenderTarget(null);
    for (const o of culled) o.frustumCulled = true;
  }

  await precompileShaders();
  markInit('compile');
  await showLoadingStage('Preparing shadows and the first frame...', 'warmup');

  // 6. Animation Loop
  let lastTime = performance.now();
  let elapsed = 0;
  let frameCount = 0;
  let fpsTimer = 0;
  let warmedUp = false; // see the first frame below

  if (elFps) elFps.textContent = '60';

  renderer.setAnimationLoop((now) => {
    const rawDt = (now - lastTime) * 0.001;
    lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    if (mapView.isOpen && warmedUp) return;
    elapsed += dt;

    gamepadControls.update(dt);
    tram.update(dt, cameraSystem.camera, controllerManager.getActiveEntity().position);
    ferries.update(dt);
    updateStops();
    followLisbonClock(dt);
    placeChatter(dt);
    cityLife.update(dt, lightingSystem.hour, controllerManager.getActiveEntity().position, windNow());
    signalPlan.tick(dt);
    signalHeads.update(signalPlan.time);
    traffic.update(dt, cameraSystem.camera, controllerManager.getActiveEntity().position, controllerManager.mode === 'drive');
    controllerManager.update(dt);
    if (controllerManager.mode === 'drive') streetProps.collideCar(controllerManager.car, dt);
    streetProps.update(dt);
    if (warmedUp) updateDriveGames(dt);
    if (warmedUp) updateStreetChip(dt);
    refreshControlHints();
    cameraSystem.update(dt, elapsed);
    cityBlocks.update(cameraSystem.currentPos.x, cameraSystem.currentPos.z);
    if (cityBlocks.updateLights) cityBlocks.updateLights(cameraSystem.camera);
    trees.update(cameraSystem.camera, dt);
    pigeons.update(dt, elapsed, cameraSystem.camera, controllerManager.getActiveEntity());
    crowd.update(dt, elapsed, cameraSystem.camera, controllerManager.getActiveEntity(), lightingSystem.activePresetId);
    lightingSystem.update(cameraSystem.currentPos, dt);
    colorGrade.update();
    const sky = lightingSystem.skyState();
    colorGrade.setWeather(sky);
    if (!lightingSystem.transition && !colorGrade.transitioning) colorGrade.lookBetween(sky.timeline.from.id, sky.timeline.to.id, sky.timeline.t);
    audioSystem.update(dt, elapsed, cameraSystem.camera, lightingSystem.night > 0.5, lightingSystem.rainAmount);
    if (warmedUp) updateSceneCulling(cameraSystem.camera.position); // the warm-up frame draws every chunk
    for (const root of dynamicRoots) root?.updateMatrixWorld();

    // Render frame via TSL RenderPipeline (SSR + Bloom)
    if (!warmedUp) {
      // First frame = pipeline warm-up behind the loading screen, for what precompileShaders() can't reach (the shadow
      // map passes): with frustum culling off, every visible material's pipelines compile now instead of stalling the
      // first time the camera turns towards it (one chunk / shadow stand-in per shared pipeline is enough)
      const culled = [];
      const pipelines = new Set();
      scene.traverseVisible((o) => {
        const pipeline = o.userData.sharesPipelineWith || o;
        if (pipelines.has(pipeline)) return;
        pipelines.add(pipeline);
        if (o.frustumCulled) {
          culled.push(o);
          o.frustumCulled = false;
        }
      });
      renderPipeline.render();
      for (const o of culled) o.frustumCulled = true;
      markInit('warmup');
    }
    renderPipeline.render();
    if (!warmedUp) {
      warmedUp = true;
      markInit('firstFrame');
      // The loading screen stays up until the GPU has got through the first frame (and the pipelines its warm-up
      // compiled), i.e. until the city is actually on screen
      const device = renderer.backend.device;
      beginLoadingStage('Waiting for graphics to finish the first frame...', 'gpu');
      Promise.resolve(device && device.queue.onSubmittedWorkDone()).catch(() => {}).then(() => {
        markInit('gpu');
        console.log(`[init] ${initTimings.join(', ')}`);
        initTimings = null;
        setLoadingProgress(1);
        if (loadingOverlay) loadingOverlay.classList.add('hidden');
        audioSystem.ready = true;
      });
    }

    // Telemetry uses wall time, not the clamped simulation step (updates DOM every 250ms).
    frameCount++;
    fpsTimer += Math.max(0, rawDt);
    if (fpsTimer >= 0.25) {
      const currentFps = Math.round(frameCount / fpsTimer);
      frameCount = 0;
      fpsTimer = 0;
      if (elFps) {
        elFps.textContent = String(currentFps);
        elFps.className = currentFps >= 50 ? 'fps-ok' : currentFps >= 30 ? 'fps-warn' : 'fps-bad';
      }
    }
  });
}

initApp();

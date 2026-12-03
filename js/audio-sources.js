const PEOPLE_RANGE = 45;

// Read at audio's control rate (10 Hz), after simulation updates. The snapshot stays valid until the next collect().
class CityAudioSources {
  constructor({ controllerManager }) {
    this.controllers = controllerManager;
    this.people = [{}];
    this.snapshot = { people: [], motion: 0, drive: null };
  }

  collect(listenerPosition) {
    const player = this.controllers.getPlayer();
    this.snapshot.people.length = 0;
    const drive = this.controllers.getDriveState ? this.controllers.getDriveState() : null;
    this.snapshot.drive = drive;
    // Behind the wheel the wind follows the car and the hidden walker makes no footsteps.
    this.snapshot.motion = drive ? drive.speed : player.rig.speed;
    if (drive) return this.snapshot;
    const { x, y, z } = player.position;
    const dx = x - listenerPosition.x, dy = y - listenerPosition.y, dz = z - listenerPosition.z;
    if (!Number.isFinite(dx + dy + dz) || dx * dx + dy * dy + dz * dz > PEOPLE_RANGE * PEOPLE_RANGE) return this.snapshot;
    const item = this.people[0];
    const rig = player.rig;
    item.id = player;
    item.x = x;
    item.y = y;
    item.z = z;
    item.speed = Number.isFinite(rig.speed) ? Math.abs(rig.speed) : 0;
    item.grounded = y <= 0.03 && Math.abs(player.verticalVel) < 0.1;
    item.seed = rig.seed;
    item.phase = rig.phase;
    const left = rig.feet[0], right = rig.feet[1];
    item.leftX = left.px; item.leftY = left.py; item.leftZ = left.pz;
    item.rightX = right.px; item.rightY = right.py; item.rightZ = right.pz;
    this.snapshot.people.push(item);
    return this.snapshot;
  }
}

export { CityAudioSources };

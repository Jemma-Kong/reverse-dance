// One gate per player. All times are in ms and distances in torso lengths.
// The first lift speaks immediately. Crossings keep shaping the current note
// until the wrist settles, even when a sweep crosses several pitch bands.
export class PitchGate {
  constructor() { this.reset(); }

  reset() {
    this.degree = null;
    this.pending = null;
    this.quietUntil = -Infinity;
    this.lastAttack = -Infinity;
  }

  articulate(action, time) {
    this.degree = action.degree;
    this.pending = null;
    this.lastAttack = time;
    this.quietUntil = time + ({wave:440, circle:510, flick:200})[action.type];
  }

  update({degree, x, y, occluded}, time) {
    if (occluded) {
      this.pending = null;
      return null;
    }
    if (this.degree === null) {
      this.lastAttack = time;
      this.degree = degree;
      return degree;
    }
    // Absorb the end of the gesture. A held wrist after a slide or echo must
    // not attack again just because a timer expired.
    if (time <= this.quietUntil) {
      this.degree = degree;
      return null;
    }
    if (degree === this.degree) {
      this.pending = null;
    } else {
      const p = this.pending;
      if (!p || p.degree !== degree || Math.hypot(x-p.x, y-p.y) > .115) {
        this.pending = {degree, x, y, since:time};
      } else if (time-p.since >= 130 && time-this.lastAttack >= 290) {
        this.pending = null;
        this.degree = degree;
        this.lastAttack = time;
        this.quietUntil = -Infinity;
      }
    }
    return this.quietUntil === -Infinity ? this.degree : null;
  }
}

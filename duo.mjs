import { describe, visible } from './motion.mjs';

// Both views extend slightly beyond the center so a shoulder can cross the seam.
export function duoRegion(width, side) {
  const size = Math.round(width * .565);
  return {x:side ? width-size : 0, width:size};
}

export function fromRegion(points, region, width) {
  const scale = region.width / width;
  return points.map(p => ({
    ...p, x:(region.x+p.x*region.width)/width, z:(p.z ?? 0)*scale,
    // A wrist inferred outside the crop must not trigger the neighboring player.
    ...(p.x < 0 || p.x > 1 ? {visibility:0} : {}),
  }));
}

function distinct(a,b) {
  const span = pose => Math.abs(pose.points[11].x-pose.points[12].x);
  const distance = Math.abs(a.shoulders.x-b.shoulders.x);
  if (distance < Math.max(.095, .6*Math.min(span(a),span(b)))) return false;
  const x = a.points[0], y = b.points[0];
  return !visible(x) || !visible(y) || Math.hypot(x.x-y.x,x.y-y.y) > .08;
}

function candidates(landmarks, aspect) {
  return landmarks.map(points => describe(points,aspect)).filter(Boolean);
}

// Keep full-frame coordinates for the existing motion tracker and mirrored stage.
export async function findDuo(full, width, height, scan, allowRecovery = true) {
  const aspect = width / height;
  const seen = candidates(full,aspect);
  if (seen.length === 2 && distinct(seen[0],seen[1])) return full;
  if (!allowRecovery) return seen.slice(0,1).map(p => p.points);
  const one = seen.length === 1 && seen[0];
  const pair = [];
  for (const side of [0,1]) {
    const x = one && one.shoulders.x;
    if (one && (side === 0 ? x < .41 : x > .59)) {
      pair[side] = one;
      continue;
    }
    const region = duoRegion(width,side);
    const cropped = await scan(region);
    const choices = candidates(cropped.map(p => fromRegion(p,region,width)),aspect)
      .filter(p => side === 0 ? p.shoulders.x < .5 : p.shoulders.x >= .5);
    const target = side === 0 ? .25 : .75;
    pair[side] = choices.sort((a,b) => Math.abs(a.shoulders.x-target)-Math.abs(b.shoulders.x-target))[0];
  }
  if (pair[0] && pair[1] && distinct(...pair)) return pair.map(p => p.points);
  const fallback = seen[0] || pair[0] || pair[1];
  return fallback ? [fallback.points] : [];
}

export function createDuoDetector(infer) {
  const frame = document.createElement('canvas');
  const crop = document.createElement('canvas');
  const context = frame.getContext('2d',{alpha:false});
  const region = crop.getContext('2d',{alpha:false});
  let scanAfter = 0;
  let preferRegionsUntil = 0;
  return async (video,time) => {
    const width = video.videoWidth || video.width;
    const height = video.videoHeight || video.height;
    if (frame.width !== width || frame.height !== height) {
      frame.width = width;
      frame.height = height;
      crop.width = duoRegion(width,0).width;
      crop.height = height;
    }
    // All inferences must use the same instant even when dancers are moving quickly.
    context.drawImage(video,0,0,width,height);
    const scans = new Map();
    const scan = box => {
      if (scans.has(box.x)) return scans.get(box.x);
      region.drawImage(frame,box.x,0,box.width,height,0,0,box.width,height);
      const result = infer(crop,time);
      scans.set(box.x,result);
      return result;
    };
    // While a close pair needs the side views, skip the redundant full pass.
    if (time < preferRegionsUntil) {
      const split = await findDuo([],width,height,scan);
      if (split.length === 2) return split;
      preferRegionsUntil = 0;
    }
    const full = await infer(frame,time);
    const results = await findDuo(full,width,height,scan,time >= scanAfter);
    // Avoid repeatedly running three passes over a single person or an empty room.
    if (results.length === 2) {
      scanAfter = 0;
      if (scans.size === 2 && results !== full) preferRegionsUntil = time + 1800;
    }
    else if (time >= scanAfter) scanAfter = time + 350;
    return results;
  };
}

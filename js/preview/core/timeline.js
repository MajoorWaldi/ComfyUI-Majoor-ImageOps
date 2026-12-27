function clampFrame(frame, count) {
  return Math.max(0, Math.min(count - 1, frame < 0 ? frame + count : frame));
}
function parseFrames(text, count) {
  const frames = [];
  for (const raw of text.split(/[,;\n]/)) {
    const part = raw.trim();
    if (!part) continue;
    const spread = /^~\s*([1-9]\d*)$/.exec(part);
    if (spread) {
      const kept = Math.min(Number(spread[1]), count);
      if (kept === 1) frames.push(Math.floor(count / 2));
      else for (let i = 0; i < kept; i++) frames.push(Math.floor((2 * i * (count - 1) + kept - 1) / (2 * (kept - 1))));
      continue;
    }
    const match = /^(-?\d+)(?:\s*-\s*(-?\d+))?(?:\s*:\s*([1-9]\d*))?$/.exec(part);
    if (!match) return null;
    const resolve = (value) => {
      const frame = Number(value);
      return Math.max(-count, Math.min(2 * count, frame < 0 ? frame + count : frame));
    };
    const first = resolve(match[1]);
    const last = resolve(match[2] ?? match[1]);
    const step = Number(match[3] ?? 1) * (first <= last ? 1 : -1);
    for (let frame = first; step > 0 ? frame <= last : frame >= last; frame += step) {
      if (frame >= 0 && frame < count) frames.push(frame);
    }
  }
  return frames;
}
function conformIndices(count, sourceFps, fps) {
  const ratio = sourceFps / fps;
  const length = Math.max(1, Math.floor(count / ratio + 0.5));
  return Array.from({ length }, (_, i) => Math.min(count - 1, Math.floor(i * ratio + 1e-6)));
}
function framePlan(count, sourceFps, fps, settings) {
  let pattern;
  if (settings.select === "frames") {
    pattern = parseFrames(settings.frames ?? "", count) ?? [];
  } else if (settings.select === "single_frame") {
    pattern = [clampFrame(settings.single_frame ?? 0, count)];
  } else {
    pattern = [];
    const last = clampFrame(settings.trim_end ?? -1, count);
    for (let frame = clampFrame(settings.trim_start ?? 0, count); frame <= last; frame += settings.step ?? 1) pattern.push(frame);
  }
  if (!pattern.length) return [];
  if (settings.direction === "reverse") pattern.reverse();
  else if (settings.direction === "bounce") pattern = [...pattern, ...pattern.slice(1, -1).reverse()];
  const played = conformIndices(pattern.length, sourceFps * (settings.speed ?? 1), fps).map((i) => pattern[i]);
  const body = [
    ...Array(settings.hold_start ?? 0).fill(played[0]),
    ...played,
    ...Array(settings.hold_end ?? 0).fill(played[played.length - 1])
  ];
  const total = settings.length_mode === "source" ? conformIndices(count, sourceFps, fps).length : settings.length_mode === "custom" ? settings.length ?? 1 : body.length;
  return Array.from({ length: total }, (_, i) => body[settings.fill === "hold" ? Math.min(i, body.length - 1) : i % body.length]);
}
function joinOverlaps(lengths, frames) {
  return lengths.slice(1).map((after, i) => Math.min(frames, Math.floor(lengths[i] / 2), Math.floor(after / 2)));
}
export {
  clampFrame,
  conformIndices,
  framePlan,
  joinOverlaps,
  parseFrames
};

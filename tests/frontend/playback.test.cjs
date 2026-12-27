const test = require("node:test");
const assert = require("node:assert/strict");

const listeners = {};
const captured = {};
globalThis.window = { addEventListener: (type, listener, capture = false) => { listeners[type] = listener; captured[type] = capture; } };

/** Grain and Blur nodes one after the other. */
function chain() {
  const nodes = {};
  const graph = { links: { 1: { id: 1, origin_id: 1, origin_slot: 0, target_id: 2, target_slot: 0 } }, getNodeById: (id) => nodes[id], _nodes: [] };
  const widgets = (values) => Object.entries(values).map(([name, value]) => ({ name, value }));
  nodes[1] = { id: 1, comfyClass: "ImageOpsGrain", graph, inputs: [], outputs: [{ links: [1] }], widgets: widgets({ animated: true, frame_length: 24, fps: 24 }) };
  nodes[2] = { id: 2, comfyClass: "ImageOpsBlur", graph, inputs: [{ name: "image", link: 1 }], outputs: [], widgets: widgets({ play: true }) };
  graph._nodes = Object.values(nodes);
  return [nodes[1], nodes[2]];
}

test("a preview follows the generator that animates it", async () => {
  const { animationTime, isPlaying, setPlaying, syncPlayback } = await import("../../js/preview/shared/playback.js");
  const [grain, blur] = chain();
  setPlaying(blur, false);
  assert.equal(isPlaying(grain), false);
  assert.equal(animationTime(grain), animationTime(grain));
  syncPlayback(blur);
  assert.equal(blur.widgets[0].value, false);
  setPlaying(grain, true);
  assert.equal(isPlaying(blur), true);
});

test("dragging a setting pauses the previews until the pointer is released", async () => {
  const { holdPlayback, isPlaying, setPlaying, trackPointer } = await import("../../js/preview/shared/playback.js");
  trackPointer();
  assert.equal(captured.blur, false, "an element losing the focus does not end the drag");
  const [grain, blur] = chain();
  holdPlayback(grain);
  assert.equal(isPlaying(blur), true, "a value typed in does not pause");
  listeners.pointerdown();
  holdPlayback(grain);
  assert.equal(isPlaying(blur), false);
  listeners.pointerup();
  assert.equal(isPlaying(blur), true);

  setPlaying(blur, false);
  listeners.pointerdown();
  holdPlayback(blur);
  listeners.pointerup();
  assert.equal(isPlaying(blur), false, "a paused preview stays paused");
});

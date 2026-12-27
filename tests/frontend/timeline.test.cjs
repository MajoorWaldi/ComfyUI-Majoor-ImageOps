const test = require("node:test");
const assert = require("node:assert/strict");
const { loadGolden } = require("./_golden.cjs");

const golden = loadGolden("timeline");

/** Append node fed by nodes that state their length in a widget. */
function appendNode(lengths, widgets = {}) {
  const graph = {
    links: {},
    getNodeById: (id) => id > 0 ? { id, comfyClass: "Batch", graph, outputs: [{ type: "IMAGE" }], inputs: [], widgets: [{ name: "frame_load_cap", value: lengths[id - 1] }] } : null,
  };
  const node = {
    id: 100, comfyClass: "ImageOpsAppend", graph, __imageops_state: {},
    widgets: Object.entries({ edit: '{"version":2,"clips":[]}', image_fps: 24, still_frames: 1, transition: "cut", transition_frames: 12, fps: 0, bypass: false, ...widgets }).map(([name, value]) => ({ name, value })),
  };
  plug(node, lengths.map((_, i) => i + 1));
  return node;
}

/** Put the links in the slots, in this order. */
function plug(node, links) {
  node.inputs = [...links, null].map((link, i) => ({ name: `clips.image_${i + 1}`, link }));
  for (const [i, link] of links.entries()) if (link) node.graph.links[link] = { id: link, origin_id: link, origin_slot: 0, target_id: node.id, target_slot: i };
}

const edit = (node) => JSON.parse(node.widgets.find((widget) => widget.name === "edit").value).clips;

test("frame plans match the backend", async () => {
  const { framePlan, joinOverlaps, parseFrames } = await import("../../js/preview/core/timeline.js");
  for (const { settings, indices } of golden.plans) {
    assert.deepEqual(framePlan(golden.count, golden.fps, settings.fps ?? golden.fps, settings), indices, JSON.stringify(settings));
  }
  for (const { lengths, frames, overlaps } of golden.overlaps) assert.deepEqual(joinOverlaps(lengths, frames), overlaps);
  assert.equal(parseFrames("1-a", 10), null);
});

test("Append lays the clips one after the other", async () => {
  const { readSequence, clipFrame, clipAt } = await import("../../js/preview/nodes/append.js");
  const layout = (sequence) => sequence.clips.map(({ slot, first, last, start, length }) => [slot, first, last, start, length]);
  const plain = readSequence(appendNode([10, 4]));
  assert.deepEqual(layout(plain), [["image_1", 0, 9, 0, 10], ["image_2", 0, 3, 10, 4]]);
  assert.equal(plain.total, 14);

  const edited = { edit: JSON.stringify({ version: 2, clips: [{ slot: "image_2", in: 1, out: -1 }, { slot: "image_1", in: 2, out: 8 }, { slot: "image_9", in: 0, out: 3 }, { slot: "image_2", in: 0, out: 1 }] }) };
  const cut = readSequence(appendNode([10, 4], edited));
  assert.deepEqual(layout(cut), [["image_2", 1, 3, 0, 3], ["image_1", 2, 8, 3, 7], ["image_2", 0, 1, 10, 2]]);
  assert.equal(clipAt(cut, 9), 1);
  assert.equal(clipFrame(cut.clips[1], 9, cut.fps), 8);

  const crossfade = readSequence(appendNode([10, 4], { transition: "crossfade", transition_frames: 3 }));
  assert.deepEqual([crossfade.overlaps, crossfade.clips[1].start, crossfade.total], [[2], 8, 12]);
});

test("the edit follows the slots ComfyUI renames", async () => {
  const { followLinks, writeEdit } = await import("../../js/preview/nodes/append.js");
  const node = appendNode([10, 4, 6]);
  followLinks(node);
  writeEdit(node, [{ slot: "image_3", in: 1, out: 2 }, { slot: "image_1", in: 0, out: -1 }, { slot: "image_2", in: 0, out: 1 }]);
  plug(node, [1, 3]);
  followLinks(node);
  assert.deepEqual(edit(node), [{ slot: "image_2", in: 1, out: 2 }, { slot: "image_1", in: 0, out: -1 }]);
  plug(node, [1, 3, 2]);
  followLinks(node);
  assert.deepEqual(edit(node).map((clip) => clip.slot), ["image_2", "image_1", "image_3"]);
});

test("an edit waits for the clips of a pasted node", async () => {
  const { followLinks } = await import("../../js/preview/nodes/append.js");
  const clips = [{ slot: "image_2", in: 1, out: 2 }, { slot: "image_1", in: 0, out: 5 }];
  const node = appendNode([10, 4], { edit: JSON.stringify({ version: 2, clips }) });
  for (const links of [[], [1], [1, 2]]) {
    plug(node, links);
    followLinks(node);
  }
  assert.deepEqual(edit(node), clips);
});

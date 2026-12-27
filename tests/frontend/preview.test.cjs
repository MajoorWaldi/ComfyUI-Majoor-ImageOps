const test = require("node:test");
const assert = require("node:assert/strict");
const { createCanvas, ImageData } = require("@napi-rs/canvas");
const { loadGolden, pixelsOf, decode, difference } = require("./_golden.cjs");

globalThis.ImageData ??= ImageData;
const { sources, view } = loadGolden("nodes");

const DEFAULTS = { view: "a", wipe_position: 0.5, channels: "rgb", exposure: 0, gamma: 1, format: "images", save_view: false };

function viewer(connected, widgets = {}) {
    return {
        id: 1,
        comfyClass: "ImageOpsPreview",
        widgets: Object.entries({ ...DEFAULTS, ...widgets }).map(([name, value]) => ({ name, value })),
        inputs: ["image", "image_b", "mask"].map((name, index) => ({ name, link: connected.includes(name) ? index + 1 : null })),
        graph: { links: { 1: { id: 1 }, 2: { id: 2 }, 3: { id: 3 } } },
    };
}

async function render(node, inputs, { outputSlot = null, tick = 0, isLive } = {}) {
    const { imageOpsAdapter } = await import("../../js/preview/adapters/imageops.js");
    return imageOpsAdapter().apply({ node, ctx: createCanvas(1, 1).getContext("2d"), canvasSize: 512, inputs, outputSlot, tick, isLive });
}

for (const { params, image } of view) {
    test(`the view matches the backend: ${JSON.stringify(params)}`, async () => {
        const inputs = [sources.image, sources.other, sources.mask].map(decode);
        const [largest, average] = difference(await render(viewer(["image", "image_b", "mask"], params), inputs), image);
        // Exposure multiplies the rounding of the 8-bit preview too.
        assert.ok(largest <= 6 * 2 ** Math.max(0, params.exposure) && average <= 1, `largest difference ${largest}, mean ${average}`);
    });
}

/** Pictures of a run: a flat color per file name. */
async function withRun(node, sent, body) {
    const { ensureState } = await import("../../js/preview/shared/state.js");
    const { storeViewRun } = await import("../../js/preview/nodes/preview.js");
    globalThis.Image = class {
        naturalWidth = 8;
        naturalHeight = 8;
        async decode() {}
    };
    const proto = Object.getPrototypeOf(createCanvas(1, 1).getContext("2d"));
    const { drawImage } = proto;
    proto.drawImage = function (source, ...rest) {
        if (!(source instanceof globalThis.Image)) return drawImage.call(this, source, ...rest);
        this.fillStyle = `#${/([0-9a-f]{6})\.png/.exec(source.src)[1]}`;
        this.fillRect(0, 0, 8, 8);
    };
    try {
        ensureState(node);
        storeViewRun(node, { apiURL: (url) => url }, sent);
        await body();
    } finally {
        proto.drawImage = drawImage;
    }
}

const saved = (...colors) => ({ count: colors.length, files: colors.map((color) => ({ filename: `${color}.png`, subfolder: "", type: "temp" })) });
const pixel = (canvas) => [...pixelsOf(canvas).slice(0, 3)];

test("a picture the browser cannot compute comes from the last run, frame by frame", async () => {
    const node = viewer(["image"]);
    const { viewedOf } = await import("../../js/preview/ops/viewer.js");
    const missing = await render(node, [createCanvas(1, 1)], { isLive: () => false });
    assert.equal(viewedOf(missing).source, "missing");
    await withRun(node, { fps: 24, width: 16, height: 16, a: saved("ff0000", "00ff00"), b: null, mask: null }, async () => {
        const second = await render(node, [createCanvas(1, 1)], { isLive: () => false, tick: 3 });
        assert.deepEqual(pixel(second), [0, 255, 0]);
        assert.equal(viewedOf(second).source, "run");
        const { proxyScale } = await import("../../js/preview/source.js");
        assert.equal(proxyScale(second), 0.5);
        assert.deepEqual(pixel(await render(node, [createCanvas(1, 1)], { isLive: () => false, outputSlot: 0 })), [255, 0, 0]);
    });
});

test("without Images/Video B, the last run is compared, until another node is connected", async () => {
    const node = viewer(["image"], { view: "b" });
    const live = decode(sources.image);
    const { viewedOf } = await import("../../js/preview/ops/viewer.js");
    assert.equal(viewedOf(await render(node, [live])).view, "a");
    await withRun(node, { fps: 24, width: 8, height: 8, a: saved("0000ff"), b: null, mask: null }, async () => {
        const shown = await render(node, [live]);
        assert.deepEqual([pixel(shown), viewedOf(shown).sourceB], [[0, 0, 255], "run"]);
        node.graph.links[1] = { id: 9 };
        assert.equal(viewedOf(await render(node, [live])).sourceB, "missing");
    });
});

test("the view is sent to the backend only when it is saved", async () => {
    const { attachPreviewControls } = await import("../../js/preview/nodes/preview.js");
    const node = viewer(["image"], { view: "wipe", exposure: 2 });
    node.constructor = { nodeData: { input: { required: Object.fromEntries(Object.entries(DEFAULTS).map(([name, value]) => [name, ["", { default: value }]])) } } };
    attachPreviewControls(node, {});
    const sent = (name) => node.widgets.find((widget) => widget.name === name).serializeValue();
    assert.deepEqual([sent("view"), sent("exposure")], ["a", 0]);
    node.widgets.find((widget) => widget.name === "save_view").value = true;
    assert.deepEqual([sent("view"), sent("exposure")], ["wipe", 2]);
});

test("the contact sheet has the size of the backend one", async () => {
    const { contactSheet } = await import("../../js/preview/ops/viewer.js");
    const sheet = contactSheet(Array.from({ length: 5 }, () => createCanvas(64, 32)));
    assert.deepEqual([sheet.width, sheet.height], [3 * 512 + 16, 2 * 256 + 8]);
});

test("the nodes after a Preview see the length of the clip, not of the saved images", async () => {
    const { getNodeVideoTiming } = await import("../../js/preview/core/video.js");
    const node = viewer(["image"]);
    node.imgs = Array(16).fill({});
    await withRun(node, { fps: 24, width: 8, height: 8, a: { ...saved("0000ff"), count: 90 }, b: null, mask: null }, async () => {
        const { frameCount, fps } = getNodeVideoTiming(node);
        assert.deepEqual([frameCount, fps], [90, 24]);
    });
});

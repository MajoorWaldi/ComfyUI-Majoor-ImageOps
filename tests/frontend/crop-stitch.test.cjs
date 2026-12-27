const test = require("node:test");
const assert = require("node:assert/strict");
const { createCanvas } = require("@napi-rs/canvas");
const { loadGolden, pixelsOf, decode, difference } = require("./_golden.cjs");

const { sources, stitch } = loadGolden("nodes");

const listed = (values) => Object.entries(values).map(([name, value]) => ({ name, value }));

/** A Crop and the Crop Stitch after it, linked the way the graph stores them. */
function pair({ crop_widgets, widgets, wires }) {
    const crop = { id: 1, comfyClass: "ImageOpsCrop", widgets: listed(crop_widgets), inputs: [{ name: "image", link: 9 }, { name: "mask", link: 8 }], outputs: [] };
    const target = { id: 2, comfyClass: "ImageOpsCropStitch", widgets: listed(widgets), inputs: ["original", "crop", "crop_mask", "crop_bbox", "bounding_box"].map((name) => ({ name, link: null })) };
    const links = { 1: { origin_id: 1, origin_slot: 0 }, 2: { origin_id: 1, origin_slot: 0 }, 3: { origin_id: 1, origin_slot: 1 }, 4: { origin_id: 1, origin_slot: 2 }, 5: { origin_id: 1, origin_slot: 3 } };
    links[7] = { origin_id: 1, origin_slot: 0 };
    for (const [id, link] of Object.entries(links)) link.id = Number(id);
    const graph = { links, _nodes: [crop, target], getNodeById: (id) => graph._nodes.find((node) => node.id === id) ?? null };
    crop.graph = target.graph = graph;
    target.inputs[0].link = 1;
    target.inputs[1].link = 2;
    if (wires.some((wire) => wire.endsWith("mask"))) target.inputs[2].link = 3;
    if (wires.includes("bbox")) target.inputs[3].link = 4;
    if (wires.includes("bounding_box")) target.inputs[4].link = 5;
    return { crop, target };
}

function inverted(source) {
    const canvas = createCanvas(source.width, source.height);
    const ctx = canvas.getContext("2d");
    const image = source.getContext("2d").getImageData(0, 0, source.width, source.height);
    for (let i = 0; i < image.data.length; i++) if ((i & 3) < 3) image.data[i] = 255 - image.data[i];
    ctx.putImageData(image, 0, 0);
    return canvas;
}

for (const [index, golden] of stitch.entries()) {
    test(`Crop then Crop Stitch preview matches the backend: ${index} ${golden.wires} ${JSON.stringify(golden.params)}`, async () => {
        const { imageOpsAdapter } = await import("../../js/preview/adapters/imageops.js");
        const adapter = imageOpsAdapter();
        const { crop, target } = pair(golden);
        const [image, mask] = [decode(sources.image), decode(sources.mask)];
        const cut = (outputSlot) => adapter.apply({ node: crop, ctx: image.getContext("2d"), canvasSize: 512, inputs: [image, mask], outputSlot, tick: 0 });
        const inputs = [image, inverted(await cut(0))];
        if (golden.wires.includes("mask")) inputs.push(await cut(1));
        if (golden.wires.includes("original_mask")) inputs.push(mask);
        for (const [slot, expected] of [[0, golden.image], [1, golden.mask]]) {
            const result = await adapter.apply({ node: target, ctx: image.getContext("2d"), canvasSize: 512, inputs, inputInfos: [], outputSlot: slot, tick: 0 });
            const [largest, average] = difference(result, expected);
            assert.ok(largest <= 8 && average <= 1, `output ${slot}: largest difference ${largest}, mean ${average}`);
        }
    });
}

/** The same pair, with a sampler between the two that the browser cannot run. */
async function afterSampler(run) {
    const { imageOpsAdapter } = await import("../../js/preview/adapters/imageops.js");
    const { crop, target } = pair(stitch[0]);
    const { storeStitchRun, getCropStitchInfoText } = await import("../../js/preview/nodes/crop-stitch.js");
    if (run) {
        globalThis.Image = class {
            naturalWidth = 12;
            naturalHeight = 12;
            async decode() {}
        };
        storeStitchRun(target, { apiURL: (url) => url }, run);
    }
    const image = decode(sources.image);
    const render = () => imageOpsAdapter().apply({ node: target, ctx: image.getContext("2d"), canvasSize: 512, inputs: [image, createCanvas(1, 1)], outputSlot: 0, tick: 0, isLive: (index) => index === 0 });
    return { crop, target, image, render, info: () => getCropStitchInfoText(target) };
}

test("without a run, an edited crop the browser cannot compute leaves the original", async () => {
    const { image, render, info } = await afterSampler(null);
    assert.deepEqual(pixelsOf(await render()), pixelsOf(image));
    assert.match(info(), /^Run the queue once/);
});

test("the crop of the last run stays where the run put it", async () => {
    const files = [{ filename: "a.png", subfolder: "", type: "temp" }];
    const { crop, target, render, info } = await afterSampler({ crop: { count: 1, files }, mask: null, boxes: [[12, 1, 10, 10]] });
    const drawImage = Object.getPrototypeOf(createCanvas(1, 1).getContext("2d")).drawImage;
    const proto = Object.getPrototypeOf(createCanvas(1, 1).getContext("2d"));
    proto.drawImage = function (source, ...rest) {
        if (source instanceof globalThis.Image) {
            this.fillStyle = "#ff0000";
            this.fillRect(0, 0, 12, 12);
        } else drawImage.call(this, source, ...rest);
    };
    try {
        assert.deepEqual([...(await render()).getContext("2d").getImageData(17, 7, 1, 1).data], [255, 0, 0, 255]);
        assert.match(info(), /^Crop of the last run, 10x10 at 12, 1$/);
        crop.widgets.find((widget) => widget.name === "crop_center_x").value = 0.2;
        assert.deepEqual([...(await render()).getContext("2d").getImageData(17, 7, 1, 1).data], [255, 0, 0, 255]);
        assert.match(info(), /has moved since/);
        target.inputs[1].link = 7;
        await render();
        assert.match(info(), /^Run the queue once/);
    } finally {
        proto.drawImage = drawImage;
    }
});

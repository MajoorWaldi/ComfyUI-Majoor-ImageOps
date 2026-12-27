const test = require("node:test");
const assert = require("node:assert/strict");
const { createCanvas } = require("@napi-rs/canvas");
const { loadGolden, decode, difference } = require("./_golden.cjs");

const { sources, cases } = loadGolden("nodes");

// Largest and mean difference allowed, out of 255. The preview mixes and filters 8-bit pixels,
// and it blurs wide radii on a reduced copy.
const LOOSE = {
    ImageOpsColorAjust: [5, 1],
    ImageOpsClamp: [6, 1],
    ImageOpsCameraShake: [4, 1],
    ImageOpsCornerPin: [8, 1],
    ImageOpsCrop: [4, 1.5],
    ImageOpsMerge: [9, 1],
    // The browser canvas and torch round the reduced picture differently.
    ImageOpsPadOut: [6, 1],
    // Values above white are clipped before the mask is mixed in.
    ImageOpsGrain: [10, 1],
    ImageOpsBloom: [15, 1.5],
};
const WARPS = /Transform|CameraShake|CornerPin|Distort|Spherize/;

for (const { node: comfyClass, params, widgets, inputs, image, mask } of cases) {
    test(`${comfyClass} preview matches the backend: ${JSON.stringify(params)}`, async () => {
        const { imageOpsAdapter } = await import("../../js/preview/adapters/imageops.js");
        const slots = comfyClass === "ImageOpsDefocus" ? ["image", "depth", "shape_texture", "mask"] : Object.keys(inputs);
        const node = {
            comfyClass,
            widgets: Object.entries(widgets).map(([name, value]) => ({ name, value })),
            inputs: slots.map((name) => ({ name, link: name in inputs ? 1 : null })),
        };
        const canvases = Object.values(inputs).map((name) => decode(sources[name]));
        const [allowed, mean] = LOOSE[comfyClass] ?? [4, 1];
        for (const [slot, expected] of [[0, image], [1, mask]]) {
            const base = canvases[0] ?? createCanvas(8, 8);
            const result = await imageOpsAdapter().apply({ node, ctx: base.getContext("2d"), canvasSize: 512, inputs: canvases, outputSlot: slot, tick: 0 });
            const [largest, average] = difference(result ?? base, expected, WARPS.test(comfyClass));
            assert.ok(largest <= allowed && average <= mean, `output ${slot}: largest difference ${largest}, mean ${average}`);
        }
    });
}

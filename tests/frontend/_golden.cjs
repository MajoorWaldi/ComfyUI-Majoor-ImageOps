const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createCanvas, Canvas } = require("@napi-rs/canvas");

globalThis.HTMLCanvasElement = Canvas;
globalThis.HTMLVideoElement ??= class {};
globalThis.HTMLImageElement ??= class {};
globalThis.document = { ...globalThis.document, createElement: () => createCanvas(1, 1) };

function loadGolden(name) {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "golden", `${name}.json`), "utf-8"));
}

function canvasFrom(rows) {
    const canvas = createCanvas(rows[0].length, rows.length);
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(canvas.width, canvas.height);
    image.data.set(rows.flat(2));
    ctx.putImageData(image, 0, 0);
    return canvas;
}

function pixelsOf(canvas) {
    return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
}

/** Compare premultiplied colors: the color of an invisible pixel means nothing. */
function assertMatches(canvas, expected, tolerance, label) {
    assert.equal(canvas.width, expected[0].length, `${label}: width`);
    assert.equal(canvas.height, expected.length, `${label}: height`);
    const actual = pixelsOf(canvas);
    expected.flat().forEach((pixel, i) => {
        const alpha = pixel[3] ?? 255;
        for (let c = 0; c < 4; c++) {
            const got = c === 3 ? actual[i * 4 + 3] : actual[i * 4 + c] * actual[i * 4 + 3] / 255;
            const want = c === 3 ? alpha : pixel[c] * alpha / 255;
            assert.ok(Math.abs(got - want) <= tolerance, `${label}: pixel ${i % canvas.width},${Math.floor(i / canvas.width)} channel ${c} is ${got}, backend gives ${want}`);
        }
    });
}

function decode({ size, channels, data }) {
    const canvas = createCanvas(...size);
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(...size);
    const bytes = Buffer.from(data, "base64");
    for (let i = 0; i < size[0] * size[1]; i++) {
        for (let c = 0; c < 4; c++) image.data[i * 4 + c] = channels === 1 ? (c < 3 ? 255 : bytes[i]) : c < channels ? bytes[i * channels + c] : 255;
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
}

function difference(canvas, expected, warp) {
    const target = decode(expected);
    assert.deepEqual([canvas.width, canvas.height], expected.size);
    const [actual, wanted] = [pixelsOf(canvas), pixelsOf(target)];
    let largest = 0;
    let total = 0;
    for (let i = 0; i < wanted.length; i++) {
        const premultiplied = (data) => ((i & 3) === 3 ? data[i] : data[i] * data[i | 3] / 255);
        // Without an alpha channel, the node leaves the pixels at the border of a warp unblended.
        if (warp && expected.channels === 3 && actual[i | 3] < 255) continue;
        const delta = Math.abs(premultiplied(actual) - premultiplied(wanted));
        largest = Math.max(largest, delta);
        total += delta;
    }
    return [largest, total / wanted.length];
}

module.exports = { loadGolden, canvasFrom, pixelsOf, assertMatches, decode, difference };

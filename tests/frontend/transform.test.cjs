const test = require("node:test");
const { loadGolden, canvasFrom, assertMatches } = require("./_golden.cjs");

test("Transform preview matches the backend", async () => {
    const { applyTransform } = await import("../../js/preview/ops/geometry/transform.js");
    const { input, cases } = loadGolden("transform");
    for (const { params, expected } of cases) assertMatches(applyTransform(canvasFrom(input), params), expected, 2, JSON.stringify(params));
});

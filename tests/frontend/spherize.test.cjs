const test = require("node:test");
const { loadGolden, canvasFrom, assertMatches } = require("./_golden.cjs");

test("Spherize preview matches the backend projections", async () => {
    const { applySpherize } = await import("../../js/preview/ops/geometry/spherize.js");
    const { input, cases } = loadGolden("spherize");
    for (const { params, expected } of cases) assertMatches(applySpherize(canvasFrom(input), { edge_mode: "border", ...params }), expected, 2, JSON.stringify(params));
});

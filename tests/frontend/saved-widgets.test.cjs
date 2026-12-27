const assert = require("node:assert/strict");
const test = require("node:test");

test("values saved for interface widgets are dropped", async () => {
    const { dropInterfaceWidgetValues } = await import("../../js/preview/shared/saved-widgets.js");
    const curve = { points: [[0, 0], [1, 1]] };
    const nodes = [
        { type: "ImageOpsMerge", widgets_values: ["", false, "over"] },
        { type: "ImageOpsMerge", widgets_values: [false, "over"] },
        { type: "ImageOpsColorAjust", widgets_values: ["", false, null, curve, 0] },
        { type: "CLIPTextEncode", widgets_values: [""] },
    ];
    const graph = { nodes: nodes.slice(0, 2), definitions: { subgraphs: [{ nodes: nodes.slice(2) }] } };
    dropInterfaceWidgetValues(graph);
    assert.deepEqual(nodes.map((node) => node.widgets_values), [[false, "over"], [false, "over"], [false, curve, 0], [""]]);
});

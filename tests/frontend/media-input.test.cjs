const assert = require("node:assert/strict");
const test = require("node:test");

test("the picture input is found behind the widget slots", async () => {
    const { mediaConnected, mediaInputIndex } = await import("../../js/preview/shared/video-edit.js");
    const node = (link) => ({ comfyClass: "ImageOpsCrop", inputs: [{ name: "bypass", link: null }, { name: "width", link: null }, { name: "image", link }] });
    assert.equal(mediaInputIndex(node(4)), 2);
    assert.equal(mediaConnected(node(4)), true);
    assert.equal(mediaConnected(node(null)), false);
});

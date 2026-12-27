import { isImageOpsClass } from "./classes.js";
function dropInterfaceWidgetValues(graph) {
  for (const node of graph.nodes ?? []) {
    const values = node.widgets_values;
    if (!isImageOpsClass(node.type) || !Array.isArray(values)) continue;
    if (values[0] === "") values.shift();
    if (node.type !== "ImageOpsColorAjust") continue;
    const toggle = values.findIndex((value, index) => value === null && typeof values[index + 1] === "object" && values[index + 1] !== null);
    if (toggle >= 0) values.splice(toggle, 1);
  }
  graph.definitions?.subgraphs?.forEach(dropInterfaceWidgetValues);
}
export {
  dropInterfaceWidgetValues
};

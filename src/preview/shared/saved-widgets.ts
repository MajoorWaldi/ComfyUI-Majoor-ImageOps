import { isImageOpsClass } from "./classes.js";

type SavedNode = { type?: string; widgets_values?: unknown };
type SavedGraph = { nodes?: SavedNode[]; definitions?: { subgraphs?: SavedGraph[] } };

/**
 * Drop the values that versions up to 0.6 saved for interface widgets: "" for the preview, null for the curve toggle.
 * No ImageOps node starts with a text widget, so a leading "" can only come from the preview.
 */
export function dropInterfaceWidgetValues(graph: SavedGraph): void {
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

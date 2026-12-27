export function setResampleMode(ctx: CanvasRenderingContext2D, filter: string): void {
    const mode = String(filter || "bilinear").toLowerCase();
    ctx.imageSmoothingEnabled = mode !== "nearest";
    if (ctx.imageSmoothingEnabled) {
    ctx.imageSmoothingQuality = mode === "bicubic" ? "high" : "medium";
    }
}

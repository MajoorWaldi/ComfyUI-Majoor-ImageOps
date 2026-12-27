function clampPreviewZoom(zoom) {
  return Math.max(0.35, Math.min(6, zoom));
}
function screenToWorld(x, y, zoom, panX, panY, canvasSize) {
  const half = canvasSize / 2;
  return {
    x: (x - panX - half) / zoom + half,
    y: (y - panY - half) / zoom + half
  };
}
function getFitPlacement(width, height, sourceWidth, sourceHeight) {
  const safeWidth = Math.max(1, sourceWidth);
  const safeHeight = Math.max(1, sourceHeight);
  const scale = Math.min(width / safeWidth, height / safeHeight);
  const drawWidth = Math.max(1, Math.floor(safeWidth * scale));
  const drawHeight = Math.max(1, Math.floor(safeHeight * scale));
  const dx = Math.floor((width - drawWidth) / 2);
  const dy = Math.floor((height - drawHeight) / 2);
  return { dx, dy, drawWidth, drawHeight };
}
function drawOutputBounds(ctx, fit) {
  ctx.save();
  ctx.strokeStyle = "rgba(251,191,36,0.55)";
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(fit.dx + 0.5, fit.dy + 0.5, fit.drawWidth, fit.drawHeight);
  ctx.setLineDash([]);
  ctx.restore();
}
function getPreviewPointer(st, event) {
  const rect = st.canvas.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return { x: 0, y: 0 };
  return {
    x: (event.clientX - rect.left) * st.previewSize / rect.width,
    y: (event.clientY - rect.top) * st.previewSize / rect.height
  };
}
function getPreviewWorldPoint(st, event) {
  const point = getPreviewPointer(st, event);
  return screenToWorld(point.x, point.y, st.previewZoom ?? 1, st.previewPanX ?? 0, st.previewPanY ?? 0, st.previewSize);
}
function getCanvasPointer(canvas, event) {
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return { x: 0, y: 0 };
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  return {
    x: (event.clientX - rect.left) * scaleX,
    y: (event.clientY - rect.top) * scaleY
  };
}
export {
  clampPreviewZoom,
  drawOutputBounds,
  getCanvasPointer,
  getFitPlacement,
  getPreviewPointer,
  getPreviewWorldPoint,
  screenToWorld
};

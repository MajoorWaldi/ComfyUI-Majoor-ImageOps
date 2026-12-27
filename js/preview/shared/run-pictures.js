import { makeCanvas } from "../renderer.js";
import { makeViewUrl } from "../source.js";
let version = 0;
function runVersion() {
  return version;
}
function loadRunPictures(api, { count, files }) {
  version += 1;
  return {
    count,
    images: files.map(({ filename, subfolder, type }) => {
      const image = new Image();
      image.src = makeViewUrl(api, `${subfolder ? `${subfolder}/` : ""}${filename} [${type}]`);
      return image;
    })
  };
}
async function runPicture({ count, images }, frame, largest = Infinity) {
  const image = images[Math.floor(Math.min(frame, count - 1) * images.length / count)];
  try {
    await image.decode();
  } catch {
    return null;
  }
  const shrink = Math.min(1, largest / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = makeCanvas(image.naturalWidth * shrink, image.naturalHeight * shrink);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
export {
  loadRunPictures,
  runPicture,
  runVersion
};

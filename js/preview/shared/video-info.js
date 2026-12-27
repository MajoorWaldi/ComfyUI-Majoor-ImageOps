import { api } from "../../../../scripts/api.js";
import { detectSource, findDependents } from "../core/graph.js";
import { parseAnnotated } from "../source.js";
function videoFileInfo(node) {
  const source = detectSource(node);
  if (source?.kind !== "video") return null;
  const media = node.__imageops_media ?? (node.__imageops_media = {});
  if (media.videoInfo?.file !== source.value) {
    const info = media.videoInfo = { file: source.value, frames: 0, fps: 0 };
    const { filename, subfolder, type } = parseAnnotated(source.value);
    void api.fetchApi(`/imageops/mediainfo?${new URLSearchParams({ filename: filename ?? "", subfolder, type })}`).then(async (response) => {
      if (!response.ok) return;
      Object.assign(info, await response.json());
      for (const dependent of findDependents(node, (other) => !!other.__imageops_state)) dependent.__imageops_state.nativeDirty = true;
    }).catch(() => {
    });
  }
  return media.videoInfo.frames > 0 ? media.videoInfo : null;
}
export {
  videoFileInfo
};

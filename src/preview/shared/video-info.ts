// @ts-ignore — resolved by ComfyUI's web server at runtime
import { api } from "../../../../scripts/api.js";
import type { ComfyNode } from "../../types.js";
import { detectSource, findDependents } from "../core/graph.js";
import { parseAnnotated } from "../source.js";

/** Frames and rate of the file a loader points to, as the backend reads them. Null until they arrive. */
export function videoFileInfo(node: ComfyNode): { frames: number; fps: number } | null {
  const source = detectSource(node);
  if (source?.kind !== "video") return null;
  const media = (node.__imageops_media ??= {});
  if (media.videoInfo?.file !== source.value) {
    const info: NonNullable<typeof media.videoInfo> = media.videoInfo = { file: source.value, frames: 0, fps: 0 };
    const { filename, subfolder, type } = parseAnnotated(source.value);
    void api.fetchApi(`/imageops/mediainfo?${new URLSearchParams({ filename: filename ?? "", subfolder, type })}`)
      .then(async (response: Response) => {
        if (!response.ok) return;
        Object.assign(info, await response.json());
        for (const dependent of findDependents(node, (other) => !!other.__imageops_state)) dependent.__imageops_state!.nativeDirty = true;
      })
      .catch(() => { /* the server is away: the next file asks again */ });
  }
  return media.videoInfo.frames > 0 ? media.videoInfo : null;
}

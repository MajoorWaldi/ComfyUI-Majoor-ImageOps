import { register } from "node:module";

register("./_stub-app-loader.mjs", import.meta.url);

globalThis.requestAnimationFrame ??= (callback) => setTimeout(callback, 0);

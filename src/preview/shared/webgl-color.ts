// Fragment shader version of gradePixel in grade.ts. Returns false when WebGL is not usable,
// and the caller runs the pixels through gradePixel.
import type { Grade } from "./grade.js";

interface GLState {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  uniform(name: string): WebGLUniformLocation | null;
}

let state: GLState | null = null;
let failed = false;

const VERTEX_SOURCE = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x + 1.0, 1.0 - a_pos.y) * 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAGMENT_SOURCE = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform bool u_encoded;
uniform float u_black, u_scale, u_lift, u_slope, u_exposure, u_hue;
// Global value, then shadows, midtones and highlights.
uniform vec4 u_brightness, u_temperature, u_tint, u_contrast, u_saturation, u_vibrance, u_gamma;
uniform vec3 u_shadows, u_midtones, u_highlights;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}

vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

vec3 rotateHue(vec3 c, float turns) {
  float high = max(c.r, max(c.g, c.b));
  float delta = high - min(c.r, min(c.g, c.b));
  if (delta <= 1e-6 || high <= 1e-6) return c;
  float hue = high == c.r ? (c.g - c.b) / delta : high == c.g ? 2.0 + (c.b - c.r) / delta : 4.0 + (c.r - c.g) / delta;
  vec3 k = mod(vec3(5.0, 3.0, 1.0) + hue + turns * 6.0, 6.0);
  return high - delta * clamp(min(k, 4.0 - k), 0.0, 1.0);
}

void main() {
  vec4 source = texture2D(u_tex, v_uv);
  vec3 c = u_encoded ? toLinear(source.rgb) : source.rgb;
  c = (c - u_black) * u_scale * u_slope + u_lift;

  float y = dot(c, LUMA);
  float shadows = clamp((0.5 - y) / 0.5, 0.0, 1.0);
  float highlights = clamp((y - 0.5) / 0.5, 0.0, 1.0);
  vec4 zones = vec4(1.0, shadows * shadows, 0.0, highlights * highlights);
  zones.z = 1.0 - zones.y - zones.w;

  float temperature = dot(u_temperature, zones);
  float tint = dot(u_tint, zones);
  float magenta = 1.0 + max(0.0, -tint) * 0.5;
  c *= u_exposure * (1.0 + dot(u_brightness, zones));
  c *= vec3(1.0 + max(0.0, temperature), 1.0 + max(0.0, temperature) * 0.4, 1.0 + max(0.0, -temperature));
  c *= vec3(magenta, 1.0 + max(0.0, tint), magenta);
  c = 0.18 + (c - 0.18) * (1.0 + dot(u_contrast, zones));
  c = mix(vec3(dot(c, LUMA)), c, 1.0 + dot(u_saturation, zones));
  float chroma = min(1.0, max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)));
  c = mix(vec3(dot(c, LUMA)), c, 1.0 + clamp(dot(u_vibrance, zones), -1.0, 1.0) * (1.0 - chroma));
  if (u_hue != 0.0) c = rotateHue(c, u_hue);
  c *= (1.0 + u_shadows * zones.y) * (1.0 + u_midtones * zones.z) * (1.0 + u_highlights * zones.w);
  float exponent = 1.0 / clamp(1.0 + dot(u_gamma, zones), 0.01, 10.0);
  c = mix(c, pow(max(c, 1e-9), vec3(exponent)), step(1e-9, c));

  gl_FragColor = vec4(clamp(u_encoded ? toSrgb(c) : c, 0.0, 1.0), source.a);
}`;

function compile(gl: WebGLRenderingContext, program: WebGLProgram, type: number, source: string): void {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "shader compilation failed");
  gl.attachShader(program, shader);
}

function ensureState(): GLState | null {
  if (failed) return null;
  if (state && !state.gl.isContextLost()) return state;
  state = null;
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl", { premultipliedAlpha: false, antialias: false }) as WebGLRenderingContext | null;
  if (!gl) {
    failed = true;
    return null;
  }
  const program = gl.createProgram()!;
  compile(gl, program, gl.VERTEX_SHADER, VERTEX_SOURCE);
  compile(gl, program, gl.FRAGMENT_SHADER, FRAGMENT_SOURCE);
  gl.bindAttribLocation(program, 0, "a_pos");
  gl.linkProgram(program);
  gl.useProgram(program);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  const locations = new Map<string, WebGLUniformLocation | null>();
  const uniform = (name: string) => {
    if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
    return locations.get(name)!;
  };
  state = { canvas, gl, uniform };
  return state;
}

/** Grade `image` into `target`. `encoded` is false when the pixels already hold linear values. */
export function gradeWithWebGL(target: CanvasRenderingContext2D, image: ImageData, grade: Grade, encoded: boolean): boolean {
  try {
    const current = ensureState();
    if (!current) return false;
    const { canvas, gl, uniform } = current;
    if (canvas.width !== image.width) canvas.width = image.width;
    if (canvas.height !== image.height) canvas.height = image.height;
    gl.viewport(0, 0, image.width, image.height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.uniform1i(uniform("u_encoded"), Number(encoded));
    for (const name of ["black", "scale", "lift", "slope", "exposure", "hue"] as const) gl.uniform1f(uniform(`u_${name}`), grade[name]);
    for (const name of ["brightness", "temperature", "tint", "contrast", "saturation", "vibrance", "gamma"] as const) gl.uniform4fv(uniform(`u_${name}`), grade[name]);
    ["shadows", "midtones", "highlights"].forEach((zone, index) => gl.uniform3fv(uniform(`u_${zone}`), grade.wheels[index]));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (gl.isContextLost()) return false;
    target.clearRect(0, 0, image.width, image.height);
    target.drawImage(canvas, 0, 0);
    return true;
  } catch (error) {
    console.warn("[ImageOps] WebGL color correction is unavailable, using the CPU.", error);
    failed = true;
    return false;
  }
}

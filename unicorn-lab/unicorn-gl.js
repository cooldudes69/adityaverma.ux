/* Plush unicorn renderer (WebGL 2, ray marched, supersampled).
   Shared by the lab (index.html) and the sprite sheet builder (atlas.html).
   The lights are symmetric left to right, so any frame can be mirrored for the opposite direction.
   With the default settings it draws exactly what ../unicorn-sprites.webp was made from. */
(function () {
  'use strict';

  const FS = `#version 300 es
precision highp float;
uniform vec2 R;      // size of the frame the camera fills, in pixels
uniform vec2 OFF;    // where that frame starts in the render target
uniform vec2 JIT;    // sub pixel offset for progressive passes
uniform vec2 ctr;
uniform float zoom, elev;
uniform float yaw, ph, run, blink, happy, tuck, lift;
uniform int SPP;
uniform float FUZZ, BUMP, FURS, SHEEN, GLIT, GROUND;
uniform float sHead, sEye, sEar, sHorn, sLeg, sChub;
uniform vec3 cBody, cMuzzle, cCheek, cEarIn, cNose, cSmile, cHoof, cHorn1, cHorn2;
uniform vec3 cMane[6];
out vec4 outColor;

float gHop, gPit, gF1, gF2, gB1, gB2, gCy, gSy, gPh, gSq, gScl, gNod;
float gLeg, gLift, gER, gHeadB, gManeB, gBR;
vec3 gHB, gET, gFL;
vec3 ro, uu, vv, ww;
const vec3 LIG = vec3(0.0, 0.882, 0.471);     // key light: above and in front (left/right symmetric)
const vec3 FIL = vec3(0.0, 0.389, 0.921);     // fill from the camera
const vec3 RIM = vec3(0.0, 0.371, -0.928);    // soft back light for the fuzzy edges
const vec3 HC = vec3(0.58, 1.46, 0.0);        // the head grows and shrinks about this point
const vec3 HA = vec3(0.64, 1.74, 0.0), HB = vec3(0.78, 2.14, 0.0);    // horn base and tip
const vec3 EB = vec3(0.42, 1.74, 0.19), ET = vec3(0.36, 2.00, 0.25);  // ear base and tip
const vec3 EC = vec3(0.69, 1.54, 0.225);     // eye centre
const vec3 FL = vec3(0.66, 1.76, 0.0);       // forelock between the ears

// ---------- noise
float hash1(vec3 p) { p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); vec3 u = f * f * (3.0 - 2.0 * f);
  float a = hash1(i), b = hash1(i + vec3(1, 0, 0)), c = hash1(i + vec3(0, 1, 0)), d = hash1(i + vec3(1, 1, 0));
  float e = hash1(i + vec3(0, 0, 1)), f1 = hash1(i + vec3(1, 0, 1)), g = hash1(i + vec3(0, 1, 1)), h = hash1(i + vec3(1, 1, 1));
  return mix(mix(mix(a, b, u.x), mix(c, d, u.x), u.y), mix(mix(e, f1, u.x), mix(g, h, u.x), u.y), u.z);
}

// ---------- shapes
float sdE(vec3 p, vec3 r) { float k0 = length(p / r); float k1 = length(p / (r * r)); return k0 * (k0 - 1.0) / k1; }
float sdRC(vec3 p, vec3 a, vec3 b, float r1, float r2) {
  vec3 ba = b - a; float l2 = dot(ba, ba); float rr = r1 - r2; float a2 = l2 - rr * rr; float il2 = 1.0 / l2;
  vec3 pa = p - a; float y = dot(pa, ba); float z = y - l2;
  vec3 xv = pa * l2 - ba * y; float x2 = dot(xv, xv); float y2 = y * y * l2; float z2 = z * z * l2;
  float k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
vec2 rot2(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x + s * v.y, -s * v.x + c * v.y); }

vec3 toLocal(vec3 w) {
  vec3 p = vec3(w.x * gCy + w.z * gSy, w.y - gHop - gLift, -w.x * gSy + w.z * gCy);
  p.xy = rot2(p.xy - vec2(0.0, 0.72), gPit) + vec2(0.0, 0.72);
  float sy = 1.0 + gSq, sx = inversesqrt(sy);
  return vec3(p.x / sx, p.y / sy, p.z / sx);
}
// the head nods about the top of the neck; w is how much a part follows it
vec3 nodded(vec3 p, float w) { return vec3(rot2(p.xy - vec2(0.30, 0.92), gNod * w) + vec2(0.30, 0.92), p.z); }
// head space: everything on the head is drawn here, so it all scales together
vec3 hs(vec3 h) { return sHead == 1.0 ? h : (h - HC) / sHead + HC; }

const vec3 HF1 = vec3(0.25, 0.56, 0.14), HF2 = vec3(0.25, 0.56, -0.14), HB1 = vec3(-0.27, 0.56, 0.14), HB2 = vec3(-0.27, 0.56, -0.14);
float torso(vec3 p) {
  float d = sdE(p - vec3(-0.02, 0.76, 0.0), vec3(0.44 * (0.5 + 0.5 * sChub), 0.29 * sChub, 0.27 * sChub));
  d = smin(d, sdE(p - vec3(-0.27, 0.78, 0.0), vec3(0.22, 0.25, 0.25) * sChub), 0.10);   // rump
  d = smin(d, sdE(p - vec3(0.22, 0.76, 0.0), vec3(0.22, 0.27, 0.25) * sChub), 0.10);    // chest
  return smin(d, sdRC(p, vec3(0.26, 0.88, 0.0), vec3(0.44, 1.24, 0.0), 0.19, 0.15), 0.12);   // a short sturdy neck
}
vec3 footAt(vec3 hip, float a) { return hip + vec3(sin(a), -cos(a), 0.0) * gLeg; }
float leg(vec3 p, vec3 hip, float a) {   // a soft bend at the knee: forward on the front legs, back on the hind legs
  vec3 f = footAt(hip, a), k = mix(hip, f, 0.5) + vec3(cos(a), sin(a), 0.0) * (hip.x > 0.0 ? 0.012 : -0.018);
  return smin(sdRC(p, hip, k, 0.112, 0.092), sdRC(p, k, f, 0.092, 0.088), 0.03);
}
float hoof(vec3 p, vec3 hip, float a) { vec3 q = p - footAt(hip, a); q.xy = rot2(q.xy, a); q.y -= 0.01; return sdRC(q, vec3(0.0, -0.045, 0.0), vec3(0.0, 0.05, 0.0), 0.106, 0.10); }
// height up the hoof of the nearest leg: the gold band sits at the top
float hoofY(vec3 p) {
  float d1 = hoof(p, HF1, gF1), d2 = hoof(p, HF2, gF2), d3 = hoof(p, HB1, gB1), d4 = hoof(p, HB2, gB2);
  float dl = min(min(d1, d2), min(d3, d4));
  vec3 hip = d1 == dl ? HF1 : d2 == dl ? HF2 : d3 == dl ? HB1 : HB2;
  float a = d1 == dl ? gF1 : d2 == dl ? gF2 : d3 == dl ? gB1 : gB2;
  vec3 q = p - footAt(hip, a); q.xy = rot2(q.xy, a); return q.y;
}
float dot2(vec2 v) { return dot(v, v); }
float sdHeart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.0) return sqrt(dot2(p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
  return sqrt(min(dot2(p - vec2(0.0, 1.0)), dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
float legsD(vec3 p) { return min(min(leg(p, HF1, gF1), leg(p, HF2, gF2)), min(leg(p, HB1, gB1), leg(p, HB2, gB2))); }
float hoofD(vec3 p) { return min(min(hoof(p, HF1, gF1), hoof(p, HF2, gF2)), min(hoof(p, HB1, gB1), hoof(p, HB2, gB2))); }
float earD(vec3 h) { vec3 q = vec3(h.x, h.y, abs(h.z)); return sdRC(q, EB, gET, 0.095 * gER, 0.03 * gER); }
float headD(vec3 h) {
  float d = sdE(h - vec3(0.52, 1.53, 0.0), vec3(0.31, 0.29, 0.27));                    // round crown
  d = smin(d, sdE(h - vec3(0.66, 1.37, 0.0), vec3(0.25, 0.19, 0.255)), 0.16);          // full cheeks
  d = smin(d, sdE(h - vec3(0.86, 1.33, 0.0), vec3(0.25, 0.185, 0.215)), 0.20);          // one soft, broad snout
  return smin(d, earD(h), 0.04);
}
float hornD(vec3 h) { return sdRC(h, HA, gHB, 0.085, 0.014); }
float eyeD(vec3 h) { vec3 q = vec3(h.x, h.y, abs(h.z)); return sdE(q - EC, vec3(0.09, 0.10 * (1.0 - 0.45 * blink), 0.045) * sEye); }
float maneW(float i) { return i < 0.5 ? 1.0 : i < 1.5 ? 0.7 : i < 2.5 ? 0.35 : 0.0; }
float maneR(float i) { return 0.20 - i * 0.012; }
vec3 maneC(float i) {
  vec2 b = i < 0.5 ? vec2(0.50, 1.82) : i < 1.5 ? vec2(0.30, 1.72) : i < 2.5 ? vec2(0.20, 1.50) : i < 3.5 ? vec2(0.16, 1.27) : i < 4.5 ? vec2(0.12, 1.06) : vec2(0.06, 0.92);
  b.y += 0.03 * run * sin(gPh * 2.0 - i * 0.7);
  b += tuck * vec2(-0.03, 0.04) * i / 5.0;
  vec3 c = vec3(b, 0.0);
  return sHead == 1.0 ? c : HC + (c - HC) * (1.0 + (sHead - 1.0) * maneW(i));   // the top of the mane stays on the head
}
float maneD(vec3 p) {
  float d = 1e5;
  for (int k = 0; k < 5; k++) { float i = float(k); vec3 q = nodded(p, maneW(i)); vec3 a = maneC(i), b = maneC(i + 1.0); q.z *= 0.72; d = smin(d, sdRC(q, a, b, maneR(i), maneR(i + 1.0)), 0.08); }
  vec3 fq = nodded(p, 1.0);   // the forelock swoops forward over the brow
  d = smin(d, sdRC(fq, gFL + vec3(-0.12, 0.06, 0.0), gFL + vec3(0.10, -0.08, 0.0), 0.12 * sHead, 0.07 * sHead), 0.06);
  return smin(d, length(nodded(p, 1.0) - gFL) - 0.13 * sHead, 0.05);
}
vec3 tailC(float i) {
  vec2 b = i < 0.5 ? vec2(-0.42, 0.92) : i < 1.5 ? vec2(-0.62, 0.96) : i < 2.5 ? vec2(-0.76, 0.82) : i < 3.5 ? vec2(-0.78, 0.60) : i < 4.5 ? vec2(-0.70, 0.42) : vec2(-0.84, 0.32);
  float k = i / 5.0;
  return vec3(b.x - tuck * 0.05 * k, b.y + 0.05 * run * sin(gPh - i * 0.6) * k + tuck * 0.16 * k, 0.07 * sin(gPh * 0.5 + i * 0.6) * k);
}
float tailR(float i) { return 0.12 + 0.06 * sin(i * 0.55) - 0.012 * i; }
float tailD(vec3 p) {
  float d = 1e5;
  for (int k = 0; k < 5; k++) { float i = float(k); d = smin(d, sdRC(p, tailC(i), tailC(i + 1.0), tailR(i), tailR(i + 1.0)), 0.06); }
  return d;
}
float mapL(vec3 p) {
  float d = torso(p);
  if (p.y < 0.75) d = smin(d, min(legsD(p), hoofD(p)), 0.06);
  vec3 h = hs(nodded(p, 1.0));
  if ((length(h - vec3(0.60, 1.62, 0.0)) - gHeadB) * sHead < d + 0.15) { d = smin(d, headD(h) * sHead, 0.12); d = min(d, hornD(h) * sHead); d = min(d, eyeD(h) * sHead); }
  if (length(p - vec3(0.26, 1.25, 0.0)) - gManeB < d + 0.1) d = smin(d, maneD(p), 0.035);
  if (length(p - vec3(-0.62, 0.64, 0.0)) - 0.60 < d + 0.1) d = smin(d, tailD(p), 0.05);
  return d;
}
float map(vec3 w) { return mapL(toLocal(w)) * gScl; }

// ---------- materials
const int M_FAB = 0, M_MANE = 1, M_TAIL = 2, M_HORN = 3, M_EYE = 4, M_HOOF = 5;
int partAt(vec3 p) {
  vec3 h = hs(nodded(p, 1.0));
  float dB = min(min(torso(p), headD(h) * sHead), legsD(p));
  float dM = maneD(p), dT = tailD(p), dH = hornD(h) * sHead, dE = eyeD(h) * sHead, dF = hoofD(p);
  float m = min(min(min(dM, dT), min(dH, dE)), min(dF, dB));
  if (m == dE) return M_EYE;
  if (m == dH) return M_HORN;
  if (m == dF) return M_HOOF;
  if (m == dM) return M_MANE;
  if (m == dT) return M_TAIL;
  return M_FAB;
}
// texture space that sticks to each part as it moves
vec3 fabricSpace(vec3 p) {
  vec3 h = nodded(p, 1.0);
  float dT = torso(p), dH = headD(hs(h)) * sHead;
  float d1 = leg(p, HF1, gF1), d2 = leg(p, HF2, gF2), d3 = leg(p, HB1, gB1), d4 = leg(p, HB2, gB2);
  float dl = min(min(d1, d2), min(d3, d4));
  if (dl < dT - 0.02 && dl < dH) {
    vec3 hip = d1 == dl ? HF1 : d2 == dl ? HF2 : d3 == dl ? HB1 : HB2;
    float a = d1 == dl ? gF1 : d2 == dl ? gF2 : d3 == dl ? gB1 : gB2;
    vec3 q = p - hip; q.xy = rot2(q.xy, a); return q + hip + vec3(3.7, 0.0, 0.0);
  }
  return dH < dT ? h : p;
}
// strands: x = position across strands, y = along the bundle, z = which segment
vec3 strandUV(vec3 p, bool mane) {
  float best = 1e5; vec3 res = vec3(0.0);
  for (int k = 0; k < 5; k++) {
    float i = float(k);
    vec3 a = mane ? maneC(i) : tailC(i), b = mane ? maneC(i + 1.0) : tailC(i + 1.0);
    vec3 q = mane ? nodded(p, maneW(i)) : p;
    vec3 ba = b - a; float t = clamp(dot(q - a, ba) / dot(ba, ba), 0.0, 1.0);
    vec3 r = q - (a + ba * t); float d = length(r);
    if (d < best) {
      best = d;
      vec3 dir = normalize(ba), u = normalize(cross(dir, vec3(0.0, 0.0, 1.0))), w = cross(u, dir);
      res = vec3(atan(dot(r, w), dot(r, u)), i + t, i);
    }
  }
  return res;
}
float strandH(vec3 s, float n) {   // rounded ridges, one per strand, with a slight twist
  float v = s.x / 6.2831853 * n + s.y * 0.15;
  float f = fract(v) * 2.0 - 1.0;
  return sqrt(max(0.0, 1.0 - f * f)) + 0.25 * vnoise(vec3(floor(v), s.y * 6.0, 0.0));
}
float heightAt(int m, vec3 w) {
  vec3 p = toLocal(w);
  if (m == M_FAB) { vec3 q = fabricSpace(p) / FURS; float c = vnoise(q * 24.0); return 0.75 * c * c + 0.25 * vnoise(q * 70.0 + 3.1); }
  if (m == M_MANE) return strandH(strandUV(p, true), 7.0);
  if (m == M_TAIL) return strandH(strandUV(p, false), 6.0);
  if (m == M_HORN) {
    vec3 h = hs(nodded(p, 1.0)); vec3 ax = normalize(gHB - HA); float t = dot(h - HA, ax);
    vec3 r = h - HA - ax * t; vec3 u = normalize(cross(ax, vec3(0.0, 0.0, 1.0)));
    float a = atan(r.z, dot(r, u));
    return 0.5 + 0.5 * sin((t * 9.5 + a / 6.2831853) * 6.2831853);
  }
  if (m == M_HOOF) return vnoise(p * 55.0);
  return 0.0;
}
float bumpK(int m) { return m == M_FAB ? 0.012 : m == M_MANE || m == M_TAIL ? 0.006 : m == M_HORN ? 0.010 : m == M_HOOF ? 0.004 : 0.0; }

vec3 rainbow(float i) { return cMane[int(i + 0.5)]; }
vec3 bundleCol(vec3 p, bool mane) {   // the colours run along the mane and the tail
  vec3 a = vec3(0.0); float ws = 0.0;
  for (int k = 0; k < 6; k++) {
    float i = float(k);
    vec3 c = mane ? maneC(i) : tailC(i); float r = mane ? maneR(i) : tailR(i);
    vec3 q = mane ? nodded(p, maneW(i)) : p;
    float w = exp(-28.0 * max(length(q - c) - r, 0.0)); a += rainbow(i) * w; ws += w;
  }
  if (mane) { float w = exp(-28.0 * max(length(nodded(p, 1.0) - gFL) - 0.092 * sHead, 0.0)); a += rainbow(0.0) * w; ws += w; }
  return a / ws;
}

// ---------- light
float shadowAt(vec3 ro, vec3 rd) {
  float res = 1.0, t = 0.02, ph = 1e10;
  for (int i = 0; i < 48; i++) {
    float h = map(ro + rd * t);
    float y = h * h / (2.0 * ph);
    float d = sqrt(max(h * h - y * y, 0.0));
    res = min(res, 7.0 * d / max(0.0001, t - y));
    ph = h;
    t += clamp(h, 0.02, 0.2);
    if (res < 0.002 || t > 3.0) break;
  }
  res = clamp(res, 0.0, 1.0);
  return res * res * (3.0 - 2.0 * res);
}
float aoAt(vec3 p, vec3 n) {
  float o = 0.0, s = 1.0;
  for (int i = 0; i < 7; i++) { float h = 0.015 + 0.05 * float(i); o += (h - map(p + n * h)) * s; s *= 0.78; }
  return clamp(1.0 - 2.0 * o, 0.0, 1.0);
}
vec3 normalAt(vec3 p) {
  vec2 e = vec2(0.0012, -0.0012);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}

vec3 shade(vec3 w, vec3 rd) {
  vec3 p = toLocal(w);
  int m = partAt(p);
  vec3 n0 = normalAt(w), n = n0;
  float h0 = heightAt(m, w);
  float k = bumpK(m) * BUMP;
  if (k > 0.0) {
    float e = 0.0015;
    vec3 g = vec3(heightAt(m, w + vec3(e, 0, 0)) - h0, heightAt(m, w + vec3(0, e, 0)) - h0, heightAt(m, w + vec3(0, 0, e)) - h0) / e;
    n = normalize(n0 - k * (g - dot(g, n0) * n0));
  }
  vec3 h = hs(nodded(p, 1.0));
  vec3 q = vec3(h.x, h.y, abs(h.z));
  vec3 alb; float rough = 1.0, spec = 0.0, groove = 1.0;
  if (m == M_EYE) {
    alb = vec3(0.06, 0.05, 0.09);
    if (blink > 0.5 || happy > 0.5) {   // closed eyes: a lid with a lash line (a smile-shaped arc when happy)
      float cv = happy > 0.5 ? 7.0 : -0.25;
      vec2 e = sEye == 1.0 ? h.xy : (h.xy - EC.xy) / sEye + EC.xy;
      float line = abs(e.y - 1.54 + cv * (e.x - 0.69) * (e.x - 0.69));
      alb = mix(cBody, vec3(0.16, 0.12, 0.2), 1.0 - smoothstep(0.013, 0.024, line));
    } else spec = 1.0;
  } else if (m == M_HORN) {
    alb = mix(cHorn1, cHorn2, smoothstep(0.35, 0.9, h0));
    spec = 0.55; rough = 0.35;
  } else if (m == M_HOOF) {
    float band = smoothstep(0.025, 0.035, hoofY(p)) * (1.0 - smoothstep(0.065, 0.075, hoofY(p)));
    alb = mix(cHoof, cHorn1, band);
    spec = 0.35 + 0.5 * band; rough = mix(0.45, 0.3, band);
  } else if (m == M_MANE || m == M_TAIL) {
    vec3 s = strandUV(p, m == M_MANE);
    float v = s.x / 6.2831853 * (m == M_MANE ? 7.0 : 6.0) + s.y * 0.15;
    alb = rainbow(mod(floor(v) + 6.0, 6.0)) * (0.96 + 0.06 * hash1(vec3(floor(v), s.z, 7.0)));   // each lock its own colour, running along the hair
    groove = 0.55 + 0.45 * smoothstep(0.0, 0.55, h0);
    spec = 0.35; rough = 0.6;
  } else {
    vec3 c = cBody;
    float dm = sdE(h - vec3(0.92, 1.33, 0.0), vec3(0.20, 0.165, 0.20));
    c = mix(c, cMuzzle, 1.0 - smoothstep(-0.02, 0.03, dm));                                                // muzzle
    c = mix(c, cCheek, (1.0 - smoothstep(0.035, 0.085, length(q - vec3(0.70, 1.40, 0.27)))) * 0.9);      // cheeks
    c = mix(c, cNose, 1.0 - smoothstep(0.012, 0.03, length(q - vec3(1.08, 1.39, 0.075))));                 // nostrils
    float sm = abs(h.y - 1.25 - 3.2 * h.z * h.z);
    if (h.x > 1.0 && abs(h.z) < 0.09) c = mix(c, cSmile, 1.0 - smoothstep(0.005, 0.012, sm));            // smile
    if (earD(h) * sHead < 0.012 && n0.y > -2.0) {
      vec3 nl = vec3(n0.x * gCy + n0.z * gSy, n0.y, -n0.x * gSy + n0.z * gCy);
      if (nl.x > 0.2) c = cEarIn;                                                                           // inner ears
    }
    c *= 0.955 + 0.09 * vnoise(fabricSpace(p) * 8.0);                                                       // the pile lies in patches
    alb = c;
    groove = 0.70 + 0.30 * smoothstep(0.05, 0.65, h0);
    if (abs(p.z) > 0.12 && p.y > 0.5 && p.y < 1.1) {
      float hd = sdHeart((vec2(p.x + 0.26, p.y - 0.74)) / 0.17);
      alb = mix(alb, cCheek * vec3(1.0, 0.85, 0.92), 1.0 - smoothstep(0.0, 0.08, hd));
    }
    spec = 0.4 * clamp(1.0 - BUMP, 0.0, 1.0); rough = 0.5;
  }
  vec3 albL = pow(alb, vec3(2.2));
  float nl = dot(n, LIG);
  float wrap = m == M_EYE || m == M_HORN ? 0.0 : 0.35;
  float dif = clamp((nl + wrap) / (1.0 + wrap), 0.0, 1.0);
  float sha = dif > 0.0 ? shadowAt(w + n0 * 0.006, LIG) : 0.0;
  float occ = aoAt(w, n0) * groove;
  float nv = clamp(dot(n, -rd), 0.0, 1.0);
  vec3 lin = vec3(1.0, 0.96, 0.92) * 1.18 * dif * mix(1.0, sha, 0.68)
           + vec3(1.0, 0.95, 0.96) * 0.42 * clamp(dot(n, FIL), 0.0, 1.0) * mix(1.0, occ, 0.6)
           + vec3(0.62, 0.62, 0.88) * 0.60 * (0.5 + 0.5 * n.y) * occ
           + vec3(0.86, 0.74, 0.72) * 0.22 * clamp(-n.y, 0.0, 1.0) * occ
           + vec3(0.95, 0.92, 1.0) * 0.30 * clamp(dot(n, RIM) + 0.2, 0.0, 1.0) * pow(1.0 - nv, 2.0) * occ;
  vec3 col = albL * lin;
  if (m == M_FAB || m == M_MANE || m == M_TAIL) col += vec3(0.95, 0.93, 1.0) * SHEEN * pow(1.0 - nv, 3.0) * (0.4 + 0.6 * dif) * occ * albL;   // velvet sheen
  if (spec > 0.0) {
    vec3 hv = normalize(LIG - rd);
    float sp = pow(clamp(dot(n, hv), 0.0, 1.0), mix(120.0, 18.0, rough));
    if (m == M_MANE || m == M_TAIL) sp = pow(clamp(dot(n, hv), 0.0, 1.0), 10.0) * 0.6;   // a soft sheen on the yarn
    col += vec3(1.0) * spec * sp * sha * 0.6;
  }
  if (m == M_HORN) {   // glitter
    vec3 c3 = floor(h * 55.0); vec3 fr = fract(h * 55.0) - 0.5;
    float r = hash1(c3 + 4.1);
    vec3 gp = vec3(hash1(c3 + 1.3), hash1(c3 + 2.7), hash1(c3 + 5.9)) - 0.5;
    float g = step(GLIT, r) * (1.0 - smoothstep(0.10, 0.22, length(fr - gp * 0.6)));
    vec3 gn = normalize(vec3(hash1(c3 + 9.1), hash1(c3 + 3.3), hash1(c3 + 6.6)) - 0.5);
    col += vec3(1.0, 0.97, 0.88) * g * pow(clamp(dot(normalize(n + gn * 0.8), normalize(LIG - rd)), 0.0, 1.0), 6.0) * 1.6;
  }
  if (m == M_EYE && spec > 0.0) {   // two catch-lights, placed the same on both sides so mirrored frames match
    col += vec3(1.0) * smoothstep(0.90, 0.95, dot(n, normalize(vec3(0.0, 0.62, 0.78))));
    col += vec3(1.0) * 0.8 * smoothstep(0.975, 0.99, dot(n, normalize(vec3(0.0, -0.25, 0.97))));
  }
  return pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
}

// ---------- ground (lab only): a soft contact shadow, like light from a cloudy sky
// x: how open the sky above a ground point is, y: how high the part that blocks it sits
vec2 skyOcc(vec3 g) {
  float res = 1.0, t = 0.02, tm = 0.0;
  for (int i = 0; i < 28; i++) {
    float h = map(g + vec3(0.0, t, 0.0));
    float s = 3.0 * h / t;
    if (s < res) { res = s; tm = t; }
    t += clamp(h, 0.03, 0.3);
    if (res < 0.01 || t > 2.4) break;
  }
  return vec2(clamp(res, 0.0, 1.0), tm);
}
vec4 groundPx(vec3 rd) {
  if (rd.y > -0.001) return vec4(0.0);
  vec3 g = ro + rd * (-ro.y / rd.y);
  float r = length(g.xz);
  if (r > 1.8) return vec4(0.0);
  vec2 so = skyOcc(g);
  float occ = 1.0 - so.x * so.x * (3.0 - 2.0 * so.x);
  float a = occ * mix(0.26, 0.05, smoothstep(0.2, 0.9, so.y));   // parts high above cast fainter shadows
  a *= 1.0 - smoothstep(1.4, 1.8, r);
  return vec4(vec3(0.106, 0.110, 0.157) * a, a);
}

vec2 sph(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c; float b = dot(oc, rd); float h = b * b - dot(oc, oc) + r * r;
  if (h < 0.0) return vec2(-1.0); h = sqrt(h); return vec2(-b - h, -b + h);
}
vec4 bodyPx(vec3 rd) {
  vec2 bs = sph(ro, rd, vec3(0.0, 1.05 + gHop + 0.5 * gLift, 0.0), gBR);
  if (bs.y < 0.0) return vec4(0.0);
  float t = max(bs.x, 0.0), mr = 1e5, tm = 0.0; bool hit = false;
  for (int i = 0; i < 200; i++) {
    float h = map(ro + rd * t);
    if (h < 0.0003 * t) { hit = true; break; }
    if (h / t < mr) { mr = h / t; tm = t; }
    t += h * 0.92;
    if (t > bs.y) break;
  }
  if (hit) return vec4(shade(ro + rd * t, rd), 1.0);
  float dc = mr * tm;
  if (FUZZ > 0.0 && dc < FUZZ) {   // rays that only just miss a soft part catch a few loose fibres
    vec3 pc = ro + rd * tm;
    vec3 pl = toLocal(pc);
    int m = partAt(pl);
    if (m == M_FAB || m == M_MANE || m == M_TAIL) {
      float fib = vnoise(pl * 140.0) * 0.6 + vnoise(pl * 300.0 + 1.7) * 0.4;
      float a = 1.0 - dc / FUZZ; a = a * a * smoothstep(0.25, 0.75, fib + 0.25 * a);
      return vec4(shade(pc, rd) * a, a);
    }
  }
  return vec4(0.0);
}
vec4 samplePx(vec2 fc) {
  vec2 uv = ((2.0 * fc - R) / R.y) / zoom + ctr;
  vec3 rd = normalize(uv.x * uu + uv.y * vv + 3.25 * ww);
  vec4 c = bodyPx(rd);
  if (GROUND > 0.5 && c.a < 0.999) c += groundPx(rd) * (1.0 - c.a);
  return c;
}
void main() {
  gCy = cos(yaw); gSy = sin(yaw); gPh = ph;
  float s = sin(ph);
  gHop = run * 0.11 * abs(s) + lift;
  gPit = run * 0.09 * sin(ph + 1.2) - tuck * 0.10;
  gSq = run * 0.05 * (abs(s) - 0.5) + tuck * 0.04;
  gScl = min(1.0 + gSq, inversesqrt(1.0 + gSq)) * 0.98;
  gNod = run * 0.07 * sin(ph * 2.0 + 0.8) + tuck * 0.10;
  float sw = 0.62 * run;
  gF1 = sw * s + tuck * 0.95; gF2 = sw * sin(ph + 0.45) + tuck * 0.80;
  gB1 = -sw * sin(ph + 0.25) - tuck * 0.95; gB2 = -sw * sin(ph + 0.7) - tuck * 0.80;

  gLeg = 0.48 * sLeg; gLift = gLeg - 0.40;   // longer legs lift the body so the hooves stay on the ground
  gHB = sHorn == 1.0 ? HB : HA + (HB - HA) * sHorn;
  gET = sEar == 1.0 ? ET : EB + (ET - EB) * sEar;
  gER = 0.5 + 0.5 * sEar;
  gFL = sHead == 1.0 ? FL : HC + (FL - HC) * sHead;
  gHeadB = 0.70 + 0.45 * max(0.0, sHorn - 1.0) + 0.3 * max(0.0, sEar - 1.0);
  gManeB = 0.90 + 0.5 * max(0.0, sHead - 1.0);
  gBR = 1.6 + 0.5 * abs(gLift) + 0.9 * max(0.0, sHead - 1.0) + 0.5 * max(0.0, sHorn - 1.0) + 0.4 * max(0.0, sChub - 1.0) + 0.3 * max(0.0, sEar - 1.0);

  vec3 ta = vec3(0.0, 1.10 + 0.5 * gLift, 0.0);
  ro = ta + vec3(0.0, sin(elev), cos(elev)) * 5.0;
  ww = normalize(ta - ro); uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0))); vv = cross(uu, ww);

  vec2 fc = gl_FragCoord.xy - OFF + JIT;
  vec4 acc = vec4(0.0);
  for (int j = 0; j < 8; j++) {
    if (j >= SPP) break;
    for (int i = 0; i < 8; i++) {
      if (i >= SPP) break;
      vec2 o = (vec2(float(i), float(j)) + 0.5) / float(SPP) - 0.5;
      acc += samplePx(fc + o);
    }
  }
  outColor = acc / float(SPP * SPP);
}`;

  const VS = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

  // copies a render target to the canvas; S maps canvas pixels to texture coordinates
  const BLIT = `#version 300 es
precision highp float;
uniform sampler2D T;
uniform vec2 S;
out vec4 o;
void main() { o = texture(T, gl_FragCoord.xy * S); }`;

  // ---------- looks
  // Each preset: [name, colour, ...extra colours]. Colours are 0..1 sRGB, as the shader takes them.
  const PRESETS = {
    body: {
      cloud: ['Cloud', [1.0, 0.972, 0.965]],
      blush: ['Blush', [1.0, 0.905, 0.93]],
      lilac: ['Lilac', [0.925, 0.89, 1.0]],
      mint: ['Mint', [0.875, 0.97, 0.925]],
      sky: ['Sky', [0.875, 0.93, 1.0]],
      butter: ['Butter', [1.0, 0.95, 0.8]],
      night: ['Night', [0.33, 0.33, 0.45]]
    },
    mane: {
      rainbow: ['Rainbow', [[1.0, 0.52, 0.76], [0.80, 0.60, 1.0], [1.0, 0.86, 0.48], [0.62, 0.72, 1.0], [1.0, 0.56, 0.78], [0.78, 0.58, 0.98]]],
      pastel: ['Pastel', [[1.0, 0.72, 0.85], [1.0, 0.82, 0.68], [1.0, 0.93, 0.66], [0.70, 0.93, 0.82], [0.68, 0.86, 1.0], [0.82, 0.74, 1.0]]],
      candy: ['Candy', [[1.0, 0.42, 0.68], [1.0, 0.58, 0.80], [0.96, 0.62, 1.0], [0.80, 0.58, 1.0], [0.66, 0.60, 1.0], [1.0, 0.72, 0.88]]],
      ocean: ['Ocean', [[0.40, 0.80, 1.0], [0.42, 0.90, 0.94], [0.50, 0.94, 0.82], [0.38, 0.72, 1.0], [0.52, 0.62, 1.0], [0.66, 0.84, 1.0]]],
      sunset: ['Sunset', [[1.0, 0.44, 0.48], [1.0, 0.56, 0.40], [1.0, 0.70, 0.36], [1.0, 0.84, 0.44], [1.0, 0.62, 0.58], [0.94, 0.48, 0.68]]],
      lavender: ['Lavender', [[0.80, 0.68, 1.0], [0.74, 0.62, 1.0], [0.84, 0.74, 1.0], [0.70, 0.60, 0.98], [0.78, 0.70, 1.0], [0.86, 0.78, 1.0]]]
    },
    horn: {
      gold: ['Gold', [1.0, 0.80, 0.36], [1.0, 0.92, 0.62]],
      silver: ['Silver', [0.76, 0.79, 0.86], [0.96, 0.97, 1.0]],
      rose: ['Rose gold', [1.0, 0.68, 0.62], [1.0, 0.86, 0.80]],
      pearl: ['Pearl', [0.93, 0.91, 0.97], [1.0, 1.0, 1.0]],
      lilac: ['Lilac', [0.76, 0.64, 1.0], [0.92, 0.86, 1.0]]
    },
    hoof: {
      lavender: ['Lavender', [0.70, 0.60, 0.94]],
      pink: ['Pink', [1.0, 0.62, 0.76]],
      gold: ['Gold', [1.0, 0.80, 0.40]],
      mint: ['Mint', [0.50, 0.85, 0.72]],
      sky: ['Sky', [0.50, 0.72, 1.0]],
      ink: ['Ink', [0.28, 0.28, 0.36]]
    },
    cheek: {   // [name, cheek, nostrils, smile]
      pink: ['Pink', [1.0, 0.66, 0.77], [0.86, 0.45, 0.58], [0.80, 0.42, 0.55]],
      coral: ['Coral', [1.0, 0.60, 0.52]],
      peach: ['Peach', [1.0, 0.75, 0.58]],
      lilac: ['Lilac', [0.80, 0.66, 1.0]]
    }
  };

  const SITE_HEIGHT = 23;   // degrees; the site's camera sits at 0.40 rad
  const DEFAULTS = Object.freeze({
    turn: 45, height: SITE_HEIGHT, zoom: 1,
    pose: 'stand', frame: 0, eyes: 'happy',
    body: 'cloud', mane: 'rainbow', horn: 'gold', hoof: 'pink', cheek: 'pink',
    head: 1.12, eyeSize: 1, ears: 1, hornLen: 1, legs: 1, chub: 1,
    fur: 0, furSize: 1, fuzz: 0, sheen: 0.5, glitter: 0,
    ground: true, backdrop: 'page'
  });

  const isHex = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const unhex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const hex = c => '#' + c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
  const mul = (a, b) => a.map((x, i) => x * b[i]);
  const colour = (group, v) => isHex(v) ? unhex(v) : (PRESETS[group][v] || PRESETS[group][DEFAULTS[group]])[1];

  // lab settings -> shader uniforms. view can override zoom, ctr and anything else.
  function paramsFrom(state, view) {
    const s = Object.assign({}, DEFAULTS, state);
    const body = colour('body', s.body), cheek = colour('cheek', s.cheek);
    const site = s.body === 'cloud' && s.cheek === 'pink';
    const ch = PRESETS.cheek[s.cheek];
    const hp = PRESETS.horn[s.horn];
    const h1 = hp ? hp[1] : colour('horn', s.horn), h2 = hp ? hp[2] : mix(h1, [1, 1, 1], 0.45);
    const mane = (PRESETS.mane[s.mane] || PRESETS.mane.rainbow)[1];
    const p = {
      yaw: (90 - s.turn) * Math.PI / 180,
      elev: s.height === SITE_HEIGHT ? 0.40 : s.height * Math.PI / 180,
      zoom: s.zoom, ctr: [0, 0],
      run: s.pose === 'gallop' ? 1 : 0, ph: s.pose === 'gallop' ? s.frame * Math.PI / 4 : 0,
      tuck: s.pose === 'jump' ? 1 : 0, lift: s.pose === 'jump' && s.ground ? 0.3 : 0,
      blink: s.eyes === 'blink' ? 1 : 0, happy: s.eyes === 'happy' ? 1 : 0,
      FUZZ: 0.03 * s.fuzz, BUMP: s.fur, FURS: s.furSize, SHEEN: 0.22 * s.sheen,
      GLIT: s.glitter === 1 ? 0.55 : 1 - 0.45 * s.glitter, GROUND: s.ground ? 1 : 0,
      sHead: s.head, sEye: s.eyeSize, sEar: s.ears, sHorn: s.hornLen, sLeg: s.legs, sChub: s.chub,
      cBody: body, cCheek: cheek,
      cMuzzle: site ? [1.0, 0.90, 0.94] : mix(body, cheek, 0.22),
      cEarIn: site ? [1.0, 0.72, 0.82] : mix(body, cheek, 0.8),
      cNose: ch && ch[2] ? ch[2] : mul(cheek, [0.86, 0.68, 0.75]),
      cSmile: ch && ch[3] ? ch[3] : mul(cheek, [0.80, 0.64, 0.71]),
      cHoof: colour('hoof', s.hoof), cHorn1: h1, cHorn2: h2,
      cMane: [].concat.apply([], mane)
    };
    return Object.assign(p, view || {});
  }

  const F1 = ['zoom', 'elev', 'yaw', 'ph', 'run', 'blink', 'happy', 'tuck', 'lift', 'FUZZ', 'BUMP', 'FURS', 'SHEEN', 'GLIT', 'GROUND', 'sHead', 'sEye', 'sEar', 'sHorn', 'sLeg', 'sChub'];
  const F3 = ['cBody', 'cMuzzle', 'cCheek', 'cEarIn', 'cNose', 'cSmile', 'cHoof', 'cHorn1', 'cHorn2'];

  // Returns a renderer, or null when WebGL 2 is not available. renderer.ready resolves once the shader is built.
  function create(canvas, opt) {
    opt = opt || {};
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: !!opt.preserve, powerPreference: 'high-performance' });
    if (!gl) return null;
    const par = gl.getExtension('KHR_parallel_shader_compile');
    const hdr = !!gl.getExtension('EXT_color_buffer_float');
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const program = fs => {
      const p = gl.createProgram(), v = shader(gl.VERTEX_SHADER, VS), f = shader(gl.FRAGMENT_SHADER, fs);
      gl.attachShader(p, v); gl.attachShader(p, f); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
      return { p, v, f };
    };
    const main = program(FS), blit = program(BLIT);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const U = {}, UB = {};
    const check = pr => {
      if (!gl.getProgramParameter(pr.p, gl.LINK_STATUS)) throw new Error((gl.getShaderInfoLog(pr.f) || '') + ' ' + (gl.getProgramInfoLog(pr.p) || 'link failed'));
    };
    const api = { gl, hdr, render, present, target, free, read, toImageData };
    api.ready = new Promise((resolve, reject) => {
      const done = () => {
        try {
          check(main); check(blit);
          for (const n of ['R', 'OFF', 'JIT', 'ctr', 'SPP', 'cMane'].concat(F1, F3)) U[n] = gl.getUniformLocation(main.p, n);
          UB.T = gl.getUniformLocation(blit.p, 'T'); UB.S = gl.getUniformLocation(blit.p, 'S');
          resolve(api);
        } catch (e) { reject(e); }
      };
      if (!par) { setTimeout(done, 30); return; }   // build without blocking the first paint where the browser allows it
      const poll = () => gl.getProgramParameter(main.p, par.COMPLETION_STATUS_KHR) && gl.getProgramParameter(blit.p, par.COMPLETION_STATUS_KHR) ? done() : setTimeout(poll, 30);
      poll();
    });

    function upload(P) {
      gl.useProgram(main.p);
      for (const k of F1) gl.uniform1f(U[k], P[k]);
      for (const k of F3) gl.uniform3fv(U[k], P[k]);
      gl.uniform3fv(U.cMane, P.cMane);
      gl.uniform2fv(U.ctr, P.ctr);
    }
    // o: { target, x, y, w, h, fw, fh, ox, oy, spp, jit, blend, scissor }
    function render(P, o) {
      const t = o.target || null, x = o.x || 0, y = o.y || 0;
      gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null);
      gl.viewport(x, y, o.w, o.h);
      if (o.scissor) { gl.enable(gl.SCISSOR_TEST); gl.scissor(o.scissor[0], o.scissor[1], o.scissor[2], o.scissor[3]); } else gl.disable(gl.SCISSOR_TEST);
      if (o.blend) { gl.enable(gl.BLEND); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); gl.blendColor(0, 0, 0, o.blend); } else gl.disable(gl.BLEND);
      upload(P);
      gl.uniform2f(U.R, o.fw || o.w, o.fh || o.h);
      gl.uniform2f(U.OFF, o.ox != null ? o.ox : x, o.oy != null ? o.oy : y);
      gl.uniform2f(U.JIT, o.jit ? o.jit[0] : 0, o.jit ? o.jit[1] : 0);
      gl.uniform1i(U.SPP, o.spp || 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
    }
    function present(src, S) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
      gl.useProgram(blit.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform1i(UB.T, 0); gl.uniform2f(UB.S, S[0], S[1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function target(w, h, float) {
      const make = f => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, f ? gl.RGBA16F : gl.RGBA8, w, h);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        if (!ok) { gl.deleteFramebuffer(fb); gl.deleteTexture(tex); return null; }
        return { fb, tex, w, h, float: f };
      };
      return (float && hdr && make(true)) || make(false);
    }
    function free(t) { if (t) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); } }
    // premultiplied RGBA, bottom row first (8 bit targets only)
    function read(t, x, y, w, h) {
      const px = new Uint8Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fb : null);
      gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return px;
    }
    return api;
  }

  // premultiplied bottom-up pixels -> ImageData (straight alpha, top row first)
  function toImageData(px, w, h) {
    const img = new ImageData(w, h), d = img.data;
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const s = (r * w + c) * 4, o = ((h - 1 - r) * w + c) * 4, a = px[s + 3], k = a ? 255 / a : 0;
      d[o] = Math.min(255, Math.round(px[s] * k)); d[o + 1] = Math.min(255, Math.round(px[s + 1] * k));
      d[o + 2] = Math.min(255, Math.round(px[s + 2] * k)); d[o + 3] = a;
    }
    return img;
  }

  window.Unicorn = { create, paramsFrom, toImageData, PRESETS, DEFAULTS, SITE_HEIGHT, hex, isHex };
})();

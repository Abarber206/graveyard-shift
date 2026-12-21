'use strict';
// ---------- math helpers ----------
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// a quintic from (p0, v0, a0) to (p1, v1, a1) over T seconds, at s seconds in: [position, velocity, acceleration].
// Its acceleration never jumps, so anything flown along it is pushed smoothly (no jolt at the joins)
function quintic(p0, v0, a0, p1, v1, a1, T, s) {
  const u = clamp(s / T, 0, 1), u2 = u * u, u3 = u2 * u, u4 = u3 * u, u5 = u4 * u, c1 = v0 * T, c2 = a0 * T * T, c4 = v1 * T, c5 = a1 * T * T;
  const p = p0 * (1 - 10 * u3 + 15 * u4 - 6 * u5) + c1 * (u - 6 * u3 + 8 * u4 - 3 * u5) + c2 * (0.5 * u2 - 1.5 * u3 + 1.5 * u4 - 0.5 * u5) + p1 * (10 * u3 - 15 * u4 + 6 * u5) + c4 * (-4 * u3 + 7 * u4 - 3 * u5) + c5 * (0.5 * u3 - u4 + 0.5 * u5);
  const v = p0 * (-30 * u2 + 60 * u3 - 30 * u4) + c1 * (1 - 18 * u2 + 32 * u3 - 15 * u4) + c2 * (u - 4.5 * u2 + 6 * u3 - 2.5 * u4) + p1 * (30 * u2 - 60 * u3 + 30 * u4) + c4 * (-12 * u2 + 28 * u3 - 15 * u4) + c5 * (1.5 * u2 - 4 * u3 + 2.5 * u4);
  const a = p0 * (-60 * u + 180 * u2 - 120 * u3) + c1 * (-36 * u + 96 * u2 - 60 * u3) + c2 * (1 - 9 * u + 18 * u2 - 10 * u3) + p1 * (60 * u - 180 * u2 + 120 * u3) + c4 * (-24 * u + 84 * u2 - 60 * u3) + c5 * (3 * u - 12 * u2 + 10 * u3);
  return [p, v / T, a / (T * T)];
}
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const dist2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// ---------- resting places ----------
// Where something let go of at hand height y over (x, z) comes to rest among tops { x0, x1, z0, z1, y, k }: the
// highest within reach (up to half a metre over the hand), or a lower one when the eye's line, at height aim there,
// passes in under an open shelf (k 'open') to it; the floor if it's over none. A top with k 'on' is clutter standing
// on the one at its y (a mug, a monitor, the stock on a shelf): that patch of it is taken (busy).
const NO_TOPS = [];
function restOn(list, x, z, y, aim, floor, h = 0) {
  const over = [];
  for (const t of list) if (t.k !== 'on' && x > t.x0 && x < t.x1 && z > t.z0 && z < t.z1 && t.y <= y + 0.5 && t.y > floor + 0.05) over.push(t);
  over.sort((p, q) => q.y - p.y);
  // (and only onto a shelf with room under the one above for something h tall)
  let i = 0; while (i < over.length - 1 && over[i].k === 'open' && aim < over[i].y - 0.12 && over[i].y - 0.05 - over[i + 1].y >= h) i++;
  const t = over[i];
  if (!t) return { y: floor, t: null, busy: false };
  // (cramped: the board over it, reachable or not, leaves no room for something h tall)
  let lid = Infinity; for (const u of list) if (u.k !== 'on' && u.y > t.y && u.y < lid && x > u.x0 && x < u.x1 && z > u.z0 && z < u.z1) lid = u.y;
  return { y: t.y, t, busy: busyOn(list, t, x, z), cramped: lid - 0.05 - t.y < h };
}
// whether clutter already stands on top t at (x, z), within the half-width (mx, mz) of what's being put down
function busyOn(list, t, x, z, mx = 0.09, mz = mx) {
  for (const c of list) if (c.k === 'on' && Math.abs(c.y - t.y) < 0.03 && x > c.x0 - mx && x < c.x1 + mx && z > c.z0 - mz && z < c.z1 + mz) return true;
  return false;
}

// ---------- the ship's hull, for shaders ----------
// In ship coordinates: its half-width along its length (shipHW), and whether a point is inside the hull itself
// (inShipHull: a rounded section, flat crown over the bay sweeping down to the nose), so the air, the mist and the motes
// stop at the skin, rather than at a box round it that shows in the fog
const SHIP_HULL_GLSL = `
  float shipHW(float x) {
    if (x < -16.2 || x > 12.6) return 0.0;
    if (x < -13.8) return mix(2.3, 3.6, (x + 16.2) / 2.4);
    if (x < -10.2) return mix(3.6, 4.42, (x + 13.8) / 3.6);
    if (x < -7.4) return mix(4.42, 4.56, (x + 10.2) / 2.8);
    if (x < 3.7) return 4.56;
    if (x < 6.2) return mix(4.54, 3.38, (x - 3.7) / 2.5);
    if (x < 10.6) return mix(3.38, 2.36, (x - 6.2) / 4.4);
    return mix(2.36, 0.6, (x - 10.6) / 2.0);
  }
  bool inShipHull(vec3 sl) {
    float hw = shipHW(sl.x) - 0.04; if (hw <= 0.0) return false;
    float ty = sl.x > 3.7 ? mix(4.5, 1.0, clamp((sl.x - 3.7) / 4.5, 0.0, 1.0)) : (sl.x < -13.8 ? mix(3.2, 4.0, (sl.x + 16.2) / 2.4) : 4.5);
    float by = -0.72, yc = (ty + by) * 0.5, hy = (ty - by) * 0.5;
    vec2 q = abs(vec2(sl.z / hw, (sl.y - yc) / hy)); q *= q;
    return dot(q, q) < 1.0;
  }
`;

// ---------- seeded RNG (mulberry32) ----------
class RNG {
  constructor(seed) { this.s = (seed >>> 0) || 0x9e3779b9; }
  next() {
    let t = (this.s = (this.s + 0x6D2B79F5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) { return a + (b - a) * this.next(); }
  int(a, b) { return a + Math.floor(this.next() * (b - a + 1)); }
  pick(arr) { return arr[Math.floor(this.next() * arr.length)]; }
  chance(p) { return this.next() < p; }
  shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(this.next() * (i + 1)); const t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
    return arr;
  }
  weighted(obj) {
    let total = 0; for (const k in obj) total += obj[k];
    let r = this.next() * total;
    for (const k in obj) { r -= obj[k]; if (r <= 0) return k; }
    return Object.keys(obj)[0];
  }
}
const randSeed = () => (Math.random() * 4294967296) >>> 0;
const R0 = new RNG(randSeed()); // unseeded, cosmetic randomness

// ---------- 2D gradient noise ----------
class Noise2D {
  constructor(seed) {
    const r = new RNG(seed);
    const perm = []; for (let i = 0; i < 256; i++) perm.push(i);
    r.shuffle(perm);
    this.p = new Uint8Array(512);
    for (let i = 0; i < 512; i++) this.p[i] = perm[i & 255];
  }
  static fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  static grad(h, x, y) {
    switch (h & 7) {
      case 0: return x + y; case 1: return -x + y; case 2: return x - y; case 3: return -x - y;
      case 4: return x; case 5: return -x; case 6: return y; default: return -y;
    }
  }
  noise(x, y) {
    const p = this.p;
    let X = Math.floor(x), Y = Math.floor(y);
    x -= X; y -= Y; X &= 255; Y &= 255;
    const u = Noise2D.fade(x), v = Noise2D.fade(y);
    const a = p[X] + Y, b = p[X + 1] + Y;
    return lerp(
      lerp(Noise2D.grad(p[a], x, y), Noise2D.grad(p[b], x - 1, y), u),
      lerp(Noise2D.grad(p[a + 1], x, y - 1), Noise2D.grad(p[b + 1], x - 1, y - 1), u), v) * 0.7;
  }
  fbm(x, y, oct = 4) {
    let a = 0.5, f = 1, s = 0, n = 0;
    for (let i = 0; i < oct; i++) { s += a * this.noise(x * f, y * f); n += a; a *= 0.5; f *= 2.03; }
    return s / n;
  }
  // (and in 3D, for things drawn round a sphere: a flat noise wrapped round one smears into streaks)
  static grad3(h, x, y, z) { const g = h & 15, u = g < 8 ? x : y, v = g < 4 ? y : g === 12 || g === 14 ? x : z; return (g & 1 ? -u : u) + (g & 2 ? -v : v); }
  noise3(x, y, z) {
    const p = this.p, gr = Noise2D.grad3;
    let X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    x -= X; y -= Y; z -= Z; X &= 255; Y &= 255; Z &= 255;
    const u = Noise2D.fade(x), v = Noise2D.fade(y), w = Noise2D.fade(z);
    const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z, B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
    return lerp(
      lerp(lerp(gr(p[AA], x, y, z), gr(p[BA], x - 1, y, z), u), lerp(gr(p[AB], x, y - 1, z), gr(p[BB], x - 1, y - 1, z), u), v),
      lerp(lerp(gr(p[AA + 1], x, y, z - 1), gr(p[BA + 1], x - 1, y, z - 1), u), lerp(gr(p[AB + 1], x, y - 1, z - 1), gr(p[BB + 1], x - 1, y - 1, z - 1), u), v), w) * 0.7;
  }
  fbm3(x, y, z, oct = 4) {
    let a = 0.5, f = 1, s = 0, n = 0;
    for (let i = 0; i < oct; i++) { s += a * this.noise3(x * f, y * f, z * f); n += a; a *= 0.5; f *= 2.03; }
    return s / n;
  }
}

// ---------- storage + settings ----------
const Store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* storage unavailable */ } },
};

const RES_LEVELS = [
  { label: 'RETRO', h: 240 },
  { label: 'LOW', h: 320 },
  { label: 'MEDIUM', h: 420 },
  { label: 'HIGH', h: 560 },
  { label: 'ULTRA', h: 760 },
];

// a phone or tablet: a finger is the main pointer and there are touch points
const TOUCH_DEVICE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && (navigator.maxTouchPoints > 0 || 'ontouchstart' in window);
const Settings = {
  sens: 1, volume: 0.8, fov: 72, res: 2, bright: 1, name: '', suit: 0, voice: false, ptt: false, invertY: false, shadows: true, touch: 0,
  // the air drawn as a real volume (mist, cloud, light shafts): 0 off, 1 low (a lighter version for phones), 2 high;
  // off to start with on a phone
  volumetric: TOUCH_DEVICE ? 0 : 2,
  // voice & mic: which microphone and speakers ('' the default), mic volume, the open-mic threshold (dB), the browser's
  // noise cleanup, and how loud everyone else's voices are
  micId: '', outId: '', micVol: 1, micGate: -40, micClean: true, voiceVol: 1,
  KEYS: ['sens', 'volume', 'fov', 'res', 'bright', 'name', 'suit', 'voice', 'ptt', 'invertY', 'shadows', 'volumetric', 'touch', 'micId', 'outId', 'micVol', 'micGate', 'micClean', 'voiceVol'],
  load() {
    const o = Store.get('gs_settings', null);
    // first time on a phone: a lighter picture to start with (it can be turned up in the settings)
    if (!o && TOUCH_DEVICE) { this.res = 1; this.shadows = false; this.fov = 78; }
    if (o) for (const k of this.KEYS) if (o[k] !== undefined) this[k] = o[k];
    // (saved as on/off before it had a low setting)
    if (typeof this.volumetric === 'boolean') this.volumetric = this.volumetric ? 2 : 0;
  },
  save() { const o = {}; for (const k of this.KEYS) o[k] = this[k]; Store.set('gs_settings', o); },
};

// ---------- misc ----------
const fmtTime = (mins) => {
  const h24 = Math.floor(mins / 60) % 24, m = Math.floor(mins % 60);
  const h12 = ((h24 + 11) % 12) + 1;
  return h12 + ':' + String(m).padStart(2, '0') + (h24 < 12 ? ' AM' : ' PM');
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (id) => document.getElementById(id);

// Geometry helper: merge a list of geometries (with optional per-entry matrix) into one non-indexed geometry.
function mergeGeoList(list) {
  const geos = [];
  for (const g of list) {
    let geo = g.geo || g;
    geo = geo.index ? geo.toNonIndexed() : geo.clone();
    if (g.matrix) geo.applyMatrix4(g.matrix);
    if (!geo.attributes.uv) {
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    }
    for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
    geos.push(geo);
  }
  if (!geos.length) return null;
  return BufferGeometryUtils.mergeGeometries(geos, false);
}

// An open shape (a bell, a pipe, a cone with no base) made solid from both sides: its own faces and the same faces
// turned inward, so looking into it you see its inside, not through it to whatever's behind
function twoSided(geo) {
  const out = geo.index ? geo.toNonIndexed() : geo.clone(), inner = out.clone();
  for (const k in inner.attributes) {
    const a = inner.attributes[k], s = a.itemSize, v = a.array;
    for (let t = 0; t + 2 < a.count; t += 3) for (let c = 0; c < s; c++) { const i = (t + 1) * s + c, j = (t + 2) * s + c, x = v[i]; v[i] = v[j]; v[j] = x; }
  }
  const n = inner.attributes.normal; if (n) for (let i = 0; i < n.array.length; i++) n.array[i] = -n.array[i];
  return mergeGeoList([out, inner]);
}

const _m4 = new THREE.Matrix4(), _q4 = new THREE.Quaternion(), _e4 = new THREE.Euler(), _s4 = new THREE.Vector3(), _p4 = new THREE.Vector3();
function mat(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e4.set(rx, ry, rz, 'YXZ');
  _q4.setFromEuler(_e4);
  _p4.set(x, y, z); _s4.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_p4, _q4, _s4);
}
// A menu, pause screen or report taller than the screen it's on (a phone on its side, say) first splits into two
// columns side by side, and if that's still too tall, shrinks until it fits: nobody has to scroll to reach START.
// room: the height it has (px).
// The size of the screen the game really has. An iPhone home-screen app turned to landscape can be told its window is
// shorter than it is (by about the height of the status bar it no longer has), and everything stops short of the
// bottom edge over a black strip; there, the screen's own height is taken instead, and every full-screen layer is
// stretched to it (--app-h). Only for an app installed on an iPhone or iPad (navigator.standalone), and only when the
// width is the screen's and the height a little short of it, never in a split view or a browser tab.
function appSize() {
  const w = innerWidth; let h = innerHeight;
  if (navigator.standalone && screen.width && screen.height) {
    const land = w > h, sw = land ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height), sh = land ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
    if (Math.abs(w - sw) <= 2 && h < sh - 2 && h > sh * 0.75) h = sh;
  }
  return { w, h };
}
function fitApp() { const { h } = appSize(); document.documentElement.style.setProperty('--app-h', h + 'px'); return h; }
fitApp();
addEventListener('resize', fitApp); addEventListener('orientationchange', () => { fitApp(); setTimeout(fitApp, 300); setTimeout(fitApp, 900); });
// ...and keeps to it. A phone can change the room it gives the game without saying so in time (the keyboard closing
// after chat, coming back to the game from another app, the browser's bars showing or hiding, a turn reported late),
// and the keyboard can leave the page nudged up off the top: either way the view stops short over a black strip along
// the bottom. So the size is checked again a few times a second and at each of those moments (any change refits
// everything, as a resize does), and the page is put back at the top, unless you're typing
let fitWH = '';
function keepFit() {
  const a = document.activeElement, typing = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA');
  if ((scrollX || scrollY) && !typing) scrollTo(0, 0);
  const { w, h } = appSize(), k = w + 'x' + h;
  if (k === fitWH) return;
  const first = !fitWH; fitWH = k;
  if (!first) dispatchEvent(new Event('resize'));
}
setInterval(keepFit, 250);
for (const e of ['focusout', 'pageshow']) addEventListener(e, () => { setTimeout(keepFit, 100); setTimeout(keepFit, 500); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { keepFit(); setTimeout(keepFit, 300); setTimeout(keepFit, 1000); } });
if (window.visualViewport) { visualViewport.addEventListener('resize', keepFit); visualViewport.addEventListener('scroll', keepFit); }
function fitToScreen(el, room) {
  if (!el || !el.isConnected || !el.getClientRects().length) return;
  el.classList.remove('cols'); el.style.zoom = ''; el.style.maxHeight = ''; el.style.overflowY = '';
  if (el.scrollHeight <= room) return;
  if (innerWidth > 560 && el.children.length > 2) el.classList.add('cols');
  const h = el.scrollHeight; if (h <= room) return;
  const z = Math.max(0.6, room / h);
  el.style.zoom = z.toFixed(3);
  // (past the smallest it should go, what's left scrolls)
  if (h * z > room + 1) { el.style.maxHeight = (room / z) + 'px'; el.style.overflowY = 'auto'; }
}

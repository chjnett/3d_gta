// Main battle tank for the police's worst day: modelled in code, written straight to a binary glTF (.glb).
// No libraries: the geometry helpers, the convex-hull track path and the glTF writer are all below.
//
//   clang++ -std=c++17 -O2 tools/tank/tank.cpp -o /tmp/tank && /tmp/tank src/public/models/tank.glb
//
// glTF space: metres, +Y up, front +Z, ground at Y = 0. Node layout the game drives (src/game/tank.js):
//   tank
//   ├─ hull                       body, deck, skirts, lights, engine grilles
//   ├─ track_l / track_r          the link belts (static)
//   ├─ wheel_l0..6 / wheel_r0..6  road wheels, origin on the axle (spin about X)
//   ├─ sprocket_l/r, idler_l/r    origin on the axle
//   └─ turret                     origin on the turret ring (yaw about Y)
//      └─ gun                     origin on the trunnions (pitch about X), barrel along +Z
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <map>
#include <string>
#include <vector>
#include <algorithm>

struct V3 { float x, y, z; };
static V3 operator+(V3 a, V3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static V3 operator-(V3 a, V3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static V3 operator*(V3 a, float s) { return {a.x * s, a.y * s, a.z * s}; }
static V3 cross(V3 a, V3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static float dot(V3 a, V3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static V3 norm(V3 a) { float l = std::sqrt(dot(a, a)); return l > 1e-9f ? a * (1.f / l) : V3{0, 1, 0}; }
static const float PI = 3.14159265358979f;

// ------------------------------------------------------------------ materials
struct Mat { const char *name; float r, g, b, metal, rough; float er = 0, eg = 0, eb = 0; float alpha = 1; };
enum { ARMOR, ARMOR_DARK, TRACK, RUBBER, METAL, GLASS, LAMP_WHITE, LAMP_RED, TRIM, CANVAS, NMAT };
static const Mat MATS[NMAT] = {
  {"armor", 0.27f, 0.29f, 0.19f, 0.25f, 0.72f},
  {"armor_dark", 0.17f, 0.18f, 0.12f, 0.3f, 0.7f},
  {"track", 0.13f, 0.12f, 0.11f, 0.7f, 0.55f},
  {"rubber", 0.045f, 0.045f, 0.045f, 0.0f, 0.9f},
  {"metal", 0.42f, 0.42f, 0.40f, 0.85f, 0.4f},
  {"glass", 0.10f, 0.22f, 0.55f, 0.3f, 0.08f},
  {"lamp_white", 0.9f, 0.9f, 0.85f, 0.0f, 0.2f, 0.6f, 0.6f, 0.55f},
  {"lamp_red", 0.6f, 0.05f, 0.04f, 0.0f, 0.3f, 0.25f, 0.0f, 0.0f},
  {"trim_black", 0.035f, 0.035f, 0.035f, 0.2f, 0.8f},
  {"canvas", 0.31f, 0.28f, 0.18f, 0.0f, 0.95f},
};

// ------------------------------------------------------------------ meshes
struct Prim { std::vector<V3> pos, nrm, col; std::vector<float> uv; std::vector<uint32_t> idx; };

// ------------------------------------------------------------------ digital camouflage
// A tiling 512² texture of 5 cm square "pixels" in four greens and browns, mapped by box projection (each face
// takes the two world axes it faces least), so the pattern runs continuously over the armour.
static const int CAMO = 512, CELL = 8;            // texture size, texels per camo pixel
static const float CAMO_TILE = 3.2f;              // metres per texture repeat
static float chash(int x, int y, int s) { uint32_t h = x * 374761393u + y * 668265263u + s * 2246822519u; h = (h ^ (h >> 13)) * 1274126177u; return (h ^ (h >> 16)) / 4294967296.f; }
// value noise on a lattice that repeats every `period` cells, so the texture tiles
static float pnoise(float x, float y, int period, int seed) {
  int ix = int(std::floor(x)), iy = int(std::floor(y)); float fx = x - ix, fy = y - iy;
  auto h = [&](int a, int b) { return chash(((a % period) + period) % period, ((b % period) + period) % period, seed); };
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  float a = h(ix, iy) + (h(ix + 1, iy) - h(ix, iy)) * fx, b = h(ix, iy + 1) + (h(ix + 1, iy + 1) - h(ix, iy + 1)) * fx;
  return a + (b - a) * fy;
}
static std::vector<uint8_t> camoRGB() {
  const int N = CAMO / CELL;                       // camo pixels across the tile
  std::vector<float> v(N * N);
  for (int y = 0; y < N; y++) for (int x = 0; x < N; x++) {
    // big blotches, medium breakup, and per-pixel jitter that makes the stepped digital edges
    v[y * N + x] = 0.58f * pnoise(x / 8.f, y / 8.f, N / 8, 1) + 0.28f * pnoise(x / 4.f, y / 4.f, N / 4, 2) + 0.14f * chash(x, y, 3);
  }
  std::vector<float> sorted = v; std::sort(sorted.begin(), sorted.end());
  auto q = [&](float f) { return sorted[int(f * (sorted.size() - 1))]; };
  float t0 = q(0.12f), t1 = q(0.36f), t2 = q(0.70f);   // 12% near-black, 24% dark green, 34% olive, 30% light
  const uint8_t pal[4][3] = {{46, 44, 34}, {64, 80, 50}, {110, 118, 80}, {150, 151, 116}};
  std::vector<uint8_t> img(CAMO * CAMO * 3);
  for (int y = 0; y < CAMO; y++) for (int x = 0; x < CAMO; x++) {
    float f = v[(y / CELL) * N + x / CELL];
    int k = f < t0 ? 0 : f < t1 ? 1 : f < t2 ? 2 : 3;
    for (int c = 0; c < 3; c++) img[(y * CAMO + x) * 3 + c] = pal[k][c];
  }
  return img;
}
// minimal PNG: RGB, deflate "stored" blocks (no compression library needed)
static uint32_t crc32(const uint8_t *d, size_t n, uint32_t c = 0xffffffffu) {
  for (size_t i = 0; i < n; i++) { c ^= d[i]; for (int k = 0; k < 8; k++) c = (c >> 1) ^ (0xedb88320u & (0u - (c & 1))); }
  return c;
}
static std::vector<uint8_t> png(const std::vector<uint8_t> &rgb, int w, int h) {
  std::vector<uint8_t> raw;
  for (int y = 0; y < h; y++) { raw.push_back(0); raw.insert(raw.end(), rgb.begin() + y * w * 3, rgb.begin() + (y + 1) * w * 3); }
  std::vector<uint8_t> z = {0x78, 0x01};
  for (size_t off = 0; off < raw.size(); off += 65535) {
    size_t n = std::min<size_t>(65535, raw.size() - off);
    z.push_back(off + n == raw.size()); z.push_back(n & 255); z.push_back(n >> 8); z.push_back(~n & 255); z.push_back((~n >> 8) & 255);
    z.insert(z.end(), raw.begin() + off, raw.begin() + off + n);
  }
  uint32_t a = 1, b = 0; for (uint8_t c : raw) { a = (a + c) % 65521; b = (b + a) % 65521; }
  uint32_t ad = (b << 16) | a; for (int i = 3; i >= 0; i--) z.push_back((ad >> (8 * i)) & 255);
  std::vector<uint8_t> out = {0x89, 'P', 'N', 'G', 13, 10, 26, 10};
  auto chunk = [&](const char *type, const std::vector<uint8_t> &data) {
    uint32_t n = data.size(); for (int i = 3; i >= 0; i--) out.push_back((n >> (8 * i)) & 255);
    std::vector<uint8_t> td(type, type + 4); td.insert(td.end(), data.begin(), data.end());
    out.insert(out.end(), td.begin(), td.end());
    uint32_t c = ~crc32(td.data(), td.size()); for (int i = 3; i >= 0; i--) out.push_back((c >> (8 * i)) & 255);
  };
  std::vector<uint8_t> ihdr = {uint8_t(w >> 24), uint8_t(w >> 16), uint8_t(w >> 8), uint8_t(w), uint8_t(h >> 24), uint8_t(h >> 16), uint8_t(h >> 8), uint8_t(h), 8, 2, 0, 0, 0};
  chunk("IHDR", ihdr); chunk("IDAT", z); chunk("IEND", {});
  return out;
}
// box-projected texture coordinate for a world point with normal n
static void camoUV(std::vector<float> &uv, V3 w, V3 n) {
  float ax = std::fabs(n.x), ay = std::fabs(n.y), az = std::fabs(n.z), u, v;
  if (ax >= ay && ax >= az) { u = w.z; v = w.y; } else if (ay >= az) { u = w.x; v = w.z; } else { u = w.x; v = w.y; }
  uv.push_back(u / CAMO_TILE); uv.push_back(v / CAMO_TILE);
}
struct Mesh {
  std::string name;
  Prim prim[NMAT];
  int tris() const { int n = 0; for (auto &p : prim) n += p.idx.size() / 3; return n; }
};

static float hash3(float x, float y, float z) {
  float h = std::sin(x * 12.9898f + y * 78.233f + z * 37.719f) * 43758.5453f;
  return h - std::floor(h);
}
static float vnoise(V3 p, float f) {
  // cheap value noise for weathering: a few octaves of trilinear hash
  float s = 0, a = 0.5f, tot = 0;
  for (int o = 0; o < 3; o++, f *= 2.3f, a *= 0.5f) {
    float x = p.x * f, y = p.y * f, z = p.z * f;
    float ix = std::floor(x), iy = std::floor(y), iz = std::floor(z);
    float fx = x - ix, fy = y - iy, fz = z - iz;
    auto h = [&](int dx, int dy, int dz) { return hash3(ix + dx, iy + dy, iz + dz); };
    auto L = [](float a, float b, float t) { t = t * t * (3 - 2 * t); return a + (b - a) * t; };
    float v = L(L(L(h(0,0,0), h(1,0,0), fx), L(h(0,1,0), h(1,1,0), fx), fy), L(L(h(0,0,1), h(1,0,1), fx), L(h(0,1,1), h(1,1,1), fx), fy), fz);
    s += v * a; tot += a;
  }
  return s / tot;
}

// Each piece is written in a local frame then placed by an affine transform (basis + origin).
struct Xf { V3 o{0, 0, 0}, ax{1, 0, 0}, ay{0, 1, 0}, az{0, 0, 1}; };
static V3 apply(const Xf &t, V3 p) { return t.o + t.ax * p.x + t.ay * p.y + t.az * p.z; }
static V3 applyN(const Xf &t, V3 n) { return norm(t.ax * n.x + t.ay * n.y + t.az * n.z); }
static Xf at(V3 o) { Xf t; t.o = o; return t; }
static Xf rotY(V3 o, float a) { Xf t; t.o = o; t.ax = {std::cos(a), 0, -std::sin(a)}; t.az = {std::sin(a), 0, std::cos(a)}; return t; }
static Xf rotX(V3 o, float a) { Xf t; t.o = o; t.ay = {0, std::cos(a), std::sin(a)}; t.az = {0, -std::sin(a), std::cos(a)}; return t; }
static Xf compose(const Xf &a, const Xf &b) { Xf t; t.o = apply(a, b.o); t.ax = a.ax * b.ax.x + a.ay * b.ax.y + a.az * b.ax.z; t.ay = a.ax * b.ay.x + a.ay * b.ay.y + a.az * b.ay.z; t.az = a.ax * b.az.x + a.ay * b.az.y + a.az * b.az.z; return t; }

struct Builder {
  Mesh *m; Xf t; V3 world{0, 0, 0};   // world offset of the node, for weathering noise only
  bool weather = true;
  V3 colorAt(V3 p, int mat) {
    if (!weather || (mat != ARMOR && mat != ARMOR_DARK && mat != CANVAS)) return {1, 1, 1};
    V3 w = p + world;
    float n = vnoise(w, 1.7f), fine = vnoise(w, 9.0f);
    float k = 0.86f + 0.14f * n - 0.06f * fine;                      // mottled paint
    float dust = std::max(0.f, std::min(1.f, (1.25f - w.y) / 1.0f)) * (0.55f + 0.45f * vnoise(w, 3.1f));
    return {std::min(1.f, k * (1 + 0.10f * dust)), std::min(1.f, k * (1 + 0.04f * dust)), std::min(1.f, k * (1 - 0.10f * dust))};
  }
  // flat polygon (convex or star-shaped from v[0]'s fan), vertices in order; normal from winding
  void poly(int mat, std::vector<V3> v) {
    Prim &p = m->prim[mat];
    for (auto &q : v) q = apply(t, q);
    V3 n{0, 0, 0};
    for (size_t i = 0; i < v.size(); i++) n = n + cross(v[i], v[(i + 1) % v.size()]);
    n = norm(n);
    uint32_t b = p.pos.size();
    for (auto &q : v) { p.pos.push_back(q); p.nrm.push_back(n); p.col.push_back(colorAt(q, mat)); camoUV(p.uv, q + world, n); }
    for (size_t i = 1; i + 1 < v.size(); i++) { p.idx.push_back(b); p.idx.push_back(b + i); p.idx.push_back(b + i + 1); }
  }
  void quad(int mat, V3 a, V3 b, V3 c, V3 d) { poly(mat, {a, b, c, d}); }
  // smooth quad strip vertex with its own normal (local space)
  uint32_t vert(int mat, V3 q, V3 n) {
    Prim &p = m->prim[mat];
    V3 w = apply(t, q);
    p.pos.push_back(w); p.nrm.push_back(applyN(t, n)); p.col.push_back(colorAt(w, mat)); camoUV(p.uv, w + world, p.nrm.back());
    return p.pos.size() - 1;
  }
  void tri(int mat, uint32_t a, uint32_t b, uint32_t c) { auto &i = m->prim[mat].idx; i.push_back(a); i.push_back(b); i.push_back(c); }

  void box(int mat, V3 c, V3 h) {
    V3 p[8];
    for (int i = 0; i < 8; i++) p[i] = {c.x + (i & 1 ? h.x : -h.x), c.y + (i & 2 ? h.y : -h.y), c.z + (i & 4 ? h.z : -h.z)};
    quad(mat, p[0], p[2], p[3], p[1]); quad(mat, p[4], p[5], p[7], p[6]);   // -z, +z
    quad(mat, p[0], p[1], p[5], p[4]); quad(mat, p[2], p[6], p[7], p[3]);   // -y, +y
    quad(mat, p[0], p[4], p[6], p[2]); quad(mat, p[1], p[3], p[7], p[5]);   // -x, +x
  }
  // box with chamfered vertical and top edges: a loft of two inset rectangles
  void cbox(int mat, V3 c, V3 h, float ch) {
    std::vector<V3> lo, hi;
    auto rect = [&](float y, float in) {
      float x = h.x - in, z = h.z - in, k = std::min(ch, std::min(x, z) * 0.5f);
      return std::vector<V3>{{c.x - x + k, y, c.z - z}, {c.x + x - k, y, c.z - z}, {c.x + x, y, c.z - z + k}, {c.x + x, y, c.z + z - k},
                             {c.x + x - k, y, c.z + z}, {c.x - x + k, y, c.z + z}, {c.x - x, y, c.z + z - k}, {c.x - x, y, c.z - z + k}};
    };
    auto ringUp = [&](float y, float in) { auto r = rect(y, in); std::reverse(r.begin(), r.end()); return r; };   // loft wants the turret's winding
    loft(mat, ringUp(c.y - h.y, 0), ringUp(c.y + h.y - ch, 0), true, false);
    loft(mat, ringUp(c.y + h.y - ch, 0), ringUp(c.y + h.y, ch), false, true);
  }
  // side walls between two rings (same count, CCW seen from +Y), optional caps
  void loft(int mat, const std::vector<V3> &a, const std::vector<V3> &b, bool capA, bool capB) {
    size_t n = a.size();
    for (size_t i = 0; i < n; i++) { size_t j = (i + 1) % n; quad(mat, a[i], a[j], b[j], b[i]); }
    if (capA) { std::vector<V3> r(a.rbegin(), a.rend()); poly(mat, r); }
    if (capB) poly(mat, b);
  }
  // extrude a polygon given in (z, y) across x from x0 to x1 (the side profile of a hull)
  void profileX(int mat, const std::vector<std::pair<float, float>> &zy, float x0, float x1) {
    size_t n = zy.size();
    std::vector<V3> L, R;
    for (auto &q : zy) { L.push_back({x0, q.second, q.first}); R.push_back({x1, q.second, q.first}); }
    // (z, y) is listed counter-clockwise (z to the right, y up): walls and caps wound to face out
    for (size_t i = 0; i < n; i++) { size_t j = (i + 1) % n; quad(mat, L[i], R[i], R[j], L[j]); }
    std::vector<V3> rr(R.rbegin(), R.rend());
    poly(mat, L); poly(mat, rr);
  }
  // cylinder along local +Z from z0 to z1 (radius r0 at z0, r1 at z1), smooth sides, flat caps
  void cyl(int mat, float z0, float z1, float r0, float r1, int seg, bool cap0 = true, bool cap1 = true, int capMat = -1) {
    if (capMat < 0) capMat = mat;
    float slope = (r0 - r1) / (z1 - z0);
    std::vector<uint32_t> A, B;
    for (int i = 0; i <= seg; i++) {
      float a = 2 * PI * i / seg, c = std::cos(a), s = std::sin(a);
      V3 n = norm({c, s, slope});
      A.push_back(vert(mat, {c * r0, s * r0, z0}, n));
      B.push_back(vert(mat, {c * r1, s * r1, z1}, n));
    }
    for (int i = 0; i < seg; i++) { tri(mat, A[i], A[i + 1], B[i + 1]); tri(mat, A[i], B[i + 1], B[i]); }
    std::vector<V3> c0, c1;
    for (int i = 0; i < seg; i++) { float a = 2 * PI * i / seg; c0.push_back({std::cos(a) * r0, std::sin(a) * r0, z0}); c1.push_back({std::cos(a) * r1, std::sin(a) * r1, z1}); }
    if (cap0 && r0 > 0) { std::reverse(c0.begin(), c0.end()); poly(capMat, c0); }
    if (cap1 && r1 > 0) poly(capMat, c1);
  }
  // a tube from point a to point b (thin bars, antennas, rails)
  void bar(int mat, V3 a, V3 b, float r, int seg = 6) {
    V3 d = b - a; float len = std::sqrt(dot(d, d)); V3 z = norm(d);
    V3 x = norm(cross(std::fabs(z.y) < 0.9f ? V3{0, 1, 0} : V3{1, 0, 0}, z)), y = cross(z, x);
    Xf keep = t; Xf l; l.o = a; l.ax = x; l.ay = y; l.az = z;
    t = compose(keep, l); cyl(mat, 0, len, r, r, seg); t = keep;
  }
  void push(const Xf &l, auto f) { Xf keep = t; t = compose(keep, l); f(); t = keep; }
};

// ------------------------------------------------------------------ the tank
static const float RING_Y = 1.62f, RING_Z = 0.05f;          // turret ring on the deck
static const float TRACK_X = 1.43f, TRACK_W = 0.64f;          // track centre line and width
static const float WHEEL_R = 0.33f, WHEEL_Y = 0.41f;
static const float WHEEL_Z[7] = {-2.46f, -1.64f, -0.82f, 0.0f, 0.82f, 1.64f, 2.46f};
static const V3 SPROCKET{0, 0.74f, -3.42f}; static const float SPROCKET_R = 0.37f;
static const V3 IDLER{0, 0.66f, 3.36f}; static const float IDLER_R = 0.32f;

static void hull(Builder &B) {
  // lower hull between the tracks
  B.profileX(ARMOR, {{3.30f, 0.48f}, {3.95f, 0.98f}, {3.95f, 1.10f}, {2.05f, 1.62f}, {-3.80f, 1.62f}, {-3.95f, 1.52f}, {-3.95f, 0.80f}, {-3.35f, 0.48f}}, -1.10f, 1.10f);
  // sponsons over the tracks, the same deck line
  for (int s = -1; s <= 1; s += 2) {
    float x0 = s < 0 ? -1.74f : 1.10f, x1 = s < 0 ? -1.10f : 1.74f;
    B.profileX(ARMOR, {{3.98f, 1.00f}, {3.98f, 1.10f}, {2.05f, 1.62f}, {-3.80f, 1.62f}, {-3.98f, 1.52f}, {-3.98f, 1.00f}}, x0, x1);
    // side skirts: seven panels, a sloped front panel, small gaps between
    float sx = s * 1.79f, th = 0.035f;
    float zs[8] = {-3.30f, -2.35f, -1.42f, -0.48f, 0.46f, 1.40f, 2.34f, 3.28f};
    for (int i = 0; i < 7; i++) {
      float za = zs[i] + 0.012f, zb = zs[i + 1] - 0.012f, bot = i == 6 ? 0.62f : 0.50f;
      B.cbox(ARMOR, {sx, (bot + 1.30f) * 0.5f, (za + zb) * 0.5f}, {th, (1.30f - bot) * 0.5f, (zb - za) * 0.5f}, 0.012f);
      B.box(TRIM, {sx + s * th, 1.08f, zb - 0.09f}, {0.012f, 0.012f, 0.03f});       // panel bolts
      B.box(TRIM, {sx + s * th, 0.70f, zb - 0.09f}, {0.012f, 0.012f, 0.03f});
    }
    // front skirt wedge over the idler
    B.quad(ARMOR, {sx, 1.30f, 3.28f}, {sx, 0.62f, 3.28f}, {sx, 0.92f, 3.95f}, {sx, 1.30f, 3.95f});
    B.quad(ARMOR, {sx, 1.30f, 3.95f}, {sx, 0.92f, 3.95f}, {sx, 0.62f, 3.28f}, {sx, 1.30f, 3.28f});
    // fender lip along the top of the skirts
    B.box(ARMOR_DARK, {s * 1.77f, 1.31f, 0.3f}, {0.05f, 0.02f, 3.62f});
    // headlight clusters on the front fenders, tail lamps on the rear
    B.cbox(ARMOR_DARK, {s * 1.45f, 1.30f, 3.80f}, {0.17f, 0.09f, 0.08f}, 0.02f);
    B.push(at({s * 1.37f, 1.30f, 3.885f}), [&] { B.cyl(LAMP_WHITE, 0, 0.01f, 0.055f, 0.055f, 12); });
    B.push(at({s * 1.53f, 1.30f, 3.885f}), [&] { B.cyl(LAMP_WHITE, 0, 0.01f, 0.045f, 0.045f, 12); });
    B.push(Xf{{s * 1.50f, 1.30f, -3.985f}, {-1, 0, 0}, {0, 1, 0}, {0, 0, -1}}, [&] { B.cyl(ARMOR_DARK, -0.03f, 0.0f, 0.12f, 0.12f, 16); B.cyl(LAMP_RED, 0.0f, 0.012f, 0.085f, 0.085f, 16); });
    // tow hooks, front and back
    for (float z : {4.0f, -4.0f}) B.cbox(METAL, {s * 0.75f, 0.86f, z}, {0.07f, 0.11f, 0.08f}, 0.02f);
    // track guard at the very front of the sponson
    B.box(ARMOR_DARK, {s * 1.43f, 1.04f, 3.99f}, {0.32f, 0.05f, 0.025f});
  }
  // glacis: a weld seam and the driver's hatch
  B.box(ARMOR_DARK, {0, 1.115f, 3.95f}, {1.72f, 0.012f, 0.012f});
  {
    // driver's hatch on the glacis top, three periscopes
    Xf d = rotX({0, 1.585f, 2.15f}, 0.0f);
    B.push(d, [&] {
      B.push(Xf{{0, 0, 0}, {1, 0, 0}, {0, 0, -1}, {0, 1, 0}}, [&] { B.cyl(ARMOR, 0.0f, 0.06f, 0.34f, 0.31f, 28); });
      for (int i = -1; i <= 1; i++) B.cbox(GLASS, {i * 0.16f, 0.06f, 0.28f}, {0.06f, 0.035f, 0.03f}, 0.005f);
    });
  }
  // engine deck: two grille bays of slats, an access panel between, lifting eyes
  for (int s = -1; s <= 1; s += 2) {
    float cx = s * 0.78f;
    B.box(TRIM, {cx, 1.625f, -2.85f}, {0.58f, 0.005f, 0.82f});
    for (int i = 0; i < 14; i++) {
      float z = -3.58f + i * 0.112f;
      B.push(rotX({cx, 1.65f, z}, 0.5f), [&] { B.box(ARMOR, {0, 0, 0}, {0.56f, 0.012f, 0.045f}); });
    }
    B.box(ARMOR, {cx, 1.64f, -2.85f}, {0.6f, 0.02f, 0.02f}); // frame bars
    B.box(ARMOR, {cx - s * 0.58f, 1.64f, -2.85f}, {0.02f, 0.02f, 0.84f});
    B.box(ARMOR, {cx + s * 0.58f, 1.64f, -2.85f}, {0.02f, 0.02f, 0.84f});
    // deck plates around the turret with hinge lines
    B.cbox(ARMOR, {s * 1.25f, 1.635f, -1.15f}, {0.42f, 0.015f, 0.55f}, 0.01f);
  }
  B.cbox(ARMOR_DARK, {0, 1.63f, -2.85f}, {0.17f, 0.012f, 0.82f}, 0.01f);
  // rear plate: two big louvred grilles, a jerry can, the tow pintle
  for (int s = -1; s <= 1; s += 2) {
    float cx = s * 0.6f;
    B.box(TRIM, {cx, 1.13f, -3.955f}, {0.52f, 0.30f, 0.01f});
    for (int i = 0; i < 9; i++) {
      float y = 0.88f + i * 0.062f;
      B.push(rotX({cx, y, -3.975f}, -0.6f), [&] { B.box(ARMOR, {0, 0, 0}, {0.5f, 0.01f, 0.03f}); });
    }
    B.box(ARMOR, {cx, 1.13f, -3.985f}, {0.012f, 0.31f, 0.02f});
  }
  B.cbox(ARMOR_DARK, {1.12f, 1.12f, -4.07f}, {0.16f, 0.23f, 0.08f}, 0.025f);   // jerry can
  B.box(METAL, {1.12f, 1.36f, -4.07f}, {0.06f, 0.02f, 0.02f});
  B.push(Xf{{0, 0.78f, -3.98f}, {1, 0, 0}, {0, 1, 0}, {0, 0, -1}}, [&] { B.cyl(METAL, 0, 0.16f, 0.07f, 0.06f, 12); });
  // turret ring collar
  B.push(Xf{{0, RING_Y - 0.02f, RING_Z}, {1, 0, 0}, {0, 0, -1}, {0, 1, 0}}, [&] { B.cyl(ARMOR_DARK, 0, 0.05f, 1.12f, 1.10f, 48, false, true); });
  // hull underside to hide the gap above the tracks
  B.box(ARMOR_DARK, {0, 0.98f, 0.3f}, {1.72f, 0.02f, 3.6f});
}

// road wheel: a dual wheel with rubber tyres, dished discs, a hub and bolts; local X is the axle (outward +X)
static void roadWheel(Builder &B, float r) {
  Xf ax{{0, 0, 0}, {0, 0, -1}, {0, 1, 0}, {1, 0, 0}};   // local +Z of the cylinder → +X
  for (float off : {-0.17f, 0.17f}) {
    B.push(compose(ax, at({0, 0, off})), [&] {
      B.cyl(RUBBER, -0.11f, 0.11f, r, r, 32, false, false);
      B.cyl(RUBBER, 0.11f, 0.115f, r, r - 0.04f, 32, false, false);
      B.cyl(RUBBER, -0.115f, -0.11f, r - 0.04f, r, 32, false, false);
      B.cyl(ARMOR, -0.10f, 0.10f, r - 0.04f, r - 0.04f, 28, true, true);
      B.cyl(ARMOR_DARK, 0.10f, 0.115f, r - 0.10f, r - 0.10f, 28, false, true);   // dished face
    });
  }
  B.push(compose(ax, at({0, 0, 0.29f})), [&] {
    B.cyl(METAL, 0, 0.06f, 0.10f, 0.085f, 16);
    for (int i = 0; i < 8; i++) { float a = 2 * PI * i / 8; B.push(at({std::cos(a) * 0.15f, std::sin(a) * 0.15f, -0.02f}), [&] { B.cyl(METAL, 0, 0.03f, 0.016f, 0.016f, 6); }); }
  });
  B.push(compose(ax, at({0, 0, -0.29f})), [&] { B.cyl(METAL, -0.04f, 0, 0.09f, 0.09f, 16); });
}

// drive sprocket: two toothed rings and a hub
static void sprocket(Builder &B) {
  Xf ax{{0, 0, 0}, {0, 0, -1}, {0, 1, 0}, {1, 0, 0}};
  const int T = 11;
  for (float off : {-0.2f, 0.2f}) {
    B.push(compose(ax, at({0, 0, off})), [&] {
      std::vector<V3> a, b;
      for (int i = 0; i < T * 4; i++) {
        float ang = 2 * PI * i / (T * 4), k = i % 4;
        float r = (k == 1 || k == 2) ? SPROCKET_R + 0.05f : SPROCKET_R - 0.02f;
        a.push_back({std::cos(ang) * r, std::sin(ang) * r, -0.05f}); b.push_back({std::cos(ang) * r, std::sin(ang) * r, 0.05f});
      }
      for (size_t i = 0; i < a.size(); i++) { size_t j = (i + 1) % a.size(); B.quad(METAL, a[i], a[j], b[j], b[i]); }
      std::vector<V3> ca = a; std::reverse(ca.begin(), ca.end());
      B.poly(METAL, ca); B.poly(METAL, b);
    });
  }
  B.push(ax, [&] { B.cyl(ARMOR, -0.2f, 0.2f, 0.24f, 0.24f, 24); B.cyl(ARMOR_DARK, 0.2f, 0.32f, 0.2f, 0.12f, 20); });
}

// the link belt round wheels, idler and sprocket: a convex hull of the circles, resampled at the link pitch
static void track(Builder &B, float side) {
  struct P2 { float z, y; };
  std::vector<P2> pts;
  auto circ = [&](float z, float y, float r) { for (int i = 0; i < 48; i++) { float a = 2 * PI * i / 48; pts.push_back({z + std::cos(a) * r, y + std::sin(a) * r}); } };
  const float TH = 0.045f;    // half thickness of a link: path runs through the link centre
  circ(WHEEL_Z[0], WHEEL_Y, WHEEL_R + TH); circ(WHEEL_Z[6], WHEEL_Y, WHEEL_R + TH);
  circ(SPROCKET.z, SPROCKET.y, SPROCKET_R + 0.03f + TH); circ(IDLER.z, IDLER.y, IDLER_R + TH);
  // top run sits on return rollers
  circ(-1.2f, 0.93f, 0.06f); circ(1.2f, 0.93f, 0.06f);
  // convex hull (monotone chain)
  std::sort(pts.begin(), pts.end(), [](P2 a, P2 b) { return a.z < b.z || (a.z == b.z && a.y < b.y); });
  auto cr = [](P2 o, P2 a, P2 b) { return (a.z - o.z) * (b.y - o.y) - (a.y - o.y) * (b.z - o.z); };
  std::vector<P2> h(2 * pts.size());
  int k = 0;
  for (size_t i = 0; i < pts.size(); i++) { while (k >= 2 && cr(h[k - 2], h[k - 1], pts[i]) <= 0) k--; h[k++] = pts[i]; }
  for (int i = pts.size() - 2, t = k + 1; i >= 0; i--) { while (k >= t && cr(h[k - 2], h[k - 1], pts[i]) <= 0) k--; h[k++] = pts[i]; }
  h.resize(k - 1);
  // walk the loop at the pitch
  std::vector<float> acc{0};
  for (size_t i = 0; i < h.size(); i++) { P2 a = h[i], b = h[(i + 1) % h.size()]; acc.push_back(acc.back() + std::hypot(b.z - a.z, b.y - a.y)); }
  float total = acc.back(); const float PITCH = 0.158f; int n = int(total / PITCH); float pitch = total / n;
  auto sample = [&](float s, P2 &p, P2 &d) {
    s = std::fmod(s + total, total);
    size_t i = std::upper_bound(acc.begin(), acc.end(), s) - acc.begin() - 1;
    P2 a = h[i], b = h[(i + 1) % h.size()]; float l = acc[i + 1] - acc[i], u = l > 0 ? (s - acc[i]) / l : 0;
    p = {a.z + (b.z - a.z) * u, a.y + (b.y - a.y) * u}; d = {(b.z - a.z) / l, (b.y - a.y) / l};
  };
  for (int i = 0; i < n; i++) {
    P2 p, d; sample(i * pitch + pitch * 0.5f, p, d);
    // the hull is walked counter-clockwise in (z, y): outward normal is (d.y, -d.z)
    V3 tz{0, d.y, d.z};
    Xf l; l.o = {side * TRACK_X, p.y, p.z}; l.az = tz; l.ax = {1, 0, 0}; l.ay = cross(l.az, l.ax);
    // make ay point outward: the loop's centre is near (y=0.6, z=0)
    V3 c{side * TRACK_X, 0.62f, -0.05f};
    if (dot(l.ay, l.o - c) < 0) { l.ay = l.ay * -1.f; l.ax = l.ax * -1.f; }
    B.push(l, [&] {
      B.box(TRACK, {0, 0, 0}, {TRACK_W * 0.5f, TH, pitch * 0.5f - 0.008f});
      B.box(RUBBER, {-0.17f, -TH - 0.012f, 0}, {0.13f, 0.012f, pitch * 0.5f - 0.03f});   // rubber pads on the inside run
      B.box(RUBBER, {0.17f, -TH - 0.012f, 0}, {0.13f, 0.012f, pitch * 0.5f - 0.03f});
      B.box(TRACK, {0, TH + 0.012f, -pitch * 0.2f}, {TRACK_W * 0.5f - 0.02f, 0.014f, 0.02f});  // grouser bar
      B.box(TRACK, {0, -TH - 0.05f, 0}, {0.03f, 0.05f, 0.035f});                             // guide horn
      B.box(METAL, {TRACK_W * 0.5f + 0.012f, 0, pitch * 0.5f}, {0.014f, 0.025f, 0.03f});   // end connectors
      B.box(METAL, {-TRACK_W * 0.5f - 0.012f, 0, pitch * 0.5f}, {0.014f, 0.025f, 0.03f});
    });
  }
  // return rollers behind the skirt
  for (float z : {-1.2f, 1.2f}) B.push(Xf{{side * (TRACK_X - 0.1f), 0.93f - 0.1f, z}, {0, 0, -1}, {0, 1, 0}, {1, 0, 0}}, [&] { B.cyl(METAL, -0.15f, 0.15f, 0.08f, 0.08f, 12); });
}

// turret, in its own frame (ring at the origin)
static void turret(Builder &B) {
  auto ring = [](float y, float in, float front) {
    // plan of the faceted turret: an arrowhead front with long cheeks, straight sides, a squared bustle
    std::vector<V3> p = {{0.78f, y, 2.30f - front}, {1.80f - in, y, 0.95f - front * 0.4f}, {1.84f - in, y, -1.95f + in}, {1.55f - in, y, -2.52f + in},
                         {-1.55f + in, y, -2.52f + in}, {-1.84f + in, y, -1.95f + in}, {-1.80f + in, y, 0.95f - front * 0.4f}, {-0.78f, y, 2.30f - front}};
    return p;   // this winding makes loft() face outwards
  };
  // lower band (vertical), then the sloped upper armour, then a thin roof chamfer
  B.loft(ARMOR, ring(0.0f, 0.10f, 0.14f), ring(0.24f, 0, 0), true, false);
  B.loft(ARMOR, ring(0.24f, 0, 0), ring(0.82f, 0.05f, 0.22f), false, false);
  B.loft(ARMOR, ring(0.82f, 0.05f, 0.22f), ring(0.88f, 0.11f, 0.30f), false, true);
  // cheek armour joints
  for (int s = -1; s <= 1; s += 2) B.box(ARMOR_DARK, {s * 1.83f, 0.50f, 0.2f}, {0.008f, 0.28f, 0.006f});
  // gun mantlet and the gun port
  B.cbox(ARMOR, {0, 0.46f, 2.12f}, {0.40f, 0.30f, 0.34f}, 0.05f);
  B.cbox(ARMOR_DARK, {0, 0.46f, 2.44f}, {0.27f, 0.22f, 0.04f}, 0.03f);
  B.cbox(ARMOR, {0.55f, 0.74f, 2.0f}, {0.12f, 0.08f, 0.22f}, 0.02f);   // coax MG housing
  B.push(at({0, 0.16f, 0}), [&] {   // everything on the roof
  // gunner's primary sight: an armoured doghouse with a blue window, on the right front
  B.cbox(ARMOR, {-0.92f, 0.86f, 1.00f}, {0.30f, 0.17f, 0.32f}, 0.04f);
  B.cbox(GLASS, {-0.92f, 0.86f, 1.325f}, {0.20f, 0.11f, 0.01f}, 0.01f);
  for (int s = -1; s <= 1; s += 2) B.box(ARMOR_DARK, {-0.92f + s * 0.27f, 1.04f, 1.0f}, {0.02f, 0.02f, 0.3f});
  // commander's independent viewer on the left: post and head
  B.push(Xf{{0.95f, 0.72f, 0.55f}, {1, 0, 0}, {0, 0, -1}, {0, 1, 0}}, [&] { B.cyl(ARMOR, 0, 0.30f, 0.17f, 0.15f, 18); });
  B.cbox(ARMOR, {0.95f, 1.10f, 0.55f}, {0.20f, 0.11f, 0.20f}, 0.04f);
  B.cbox(GLASS, {0.95f, 1.10f, 0.755f}, {0.13f, 0.065f, 0.01f}, 0.01f);
  // commander's cupola with vision blocks, hatch and a heavy machine gun on a mount
  B.push(Xf{{-0.62f, 0.72f, -0.35f}, {1, 0, 0}, {0, 0, -1}, {0, 1, 0}}, [&] {
    B.cyl(ARMOR, 0, 0.22f, 0.48f, 0.45f, 36);
    B.cyl(ARMOR_DARK, 0.22f, 0.27f, 0.40f, 0.38f, 30);
  });
  for (int i = 0; i < 6; i++) {
    float a = -PI * 0.15f + i * PI / 3.f;
    B.push(rotY({-0.62f + std::sin(a) * 0.46f, 0.84f, -0.35f + std::cos(a) * 0.46f}, a), [&] { B.cbox(GLASS, {0, 0, 0}, {0.07f, 0.035f, 0.02f}, 0.005f); });
  }
  {
    // M2-style heavy machine gun: receiver, barrel with cooling jacket, ammo box, cradle
    Xf mg = rotY({-0.62f, 1.10f, -0.10f}, 0.15f);
    B.push(mg, [&] {
      B.box(ARMOR_DARK, {0, -0.06f, 0}, {0.05f, 0.06f, 0.05f});
      B.cbox(TRIM, {0, 0.04f, 0.0f}, {0.07f, 0.07f, 0.26f}, 0.015f);
      B.push(at({0, 0.05f, 0.26f}), [&] { B.cyl(TRIM, 0, 0.32f, 0.045f, 0.045f, 12); B.cyl(TRIM, 0.32f, 1.12f, 0.022f, 0.02f, 10); B.cyl(TRIM, 1.12f, 1.2f, 0.03f, 0.03f, 10); });
      B.cbox(ARMOR_DARK, {0.15f, 0.0f, -0.02f}, {0.07f, 0.09f, 0.14f}, 0.01f);
      B.box(TRIM, {0, 0.03f, -0.32f}, {0.015f, 0.04f, 0.06f});
    });
  }
  // loader's hatch (flat, with hinge and handles) and a light machine gun on its skate rail
  B.push(Xf{{0.66f, 0.72f, -0.55f}, {1, 0, 0}, {0, 0, -1}, {0, 1, 0}}, [&] { B.cyl(ARMOR, 0, 0.05f, 0.40f, 0.38f, 30); B.cyl(ARMOR_DARK, 0.05f, 0.07f, 0.12f, 0.12f, 12); });
  B.bar(METAL, {0.42f, 0.79f, -0.4f}, {0.9f, 0.79f, -0.4f}, 0.015f);
  B.bar(METAL, {0.42f, 0.79f, -0.72f}, {0.9f, 0.79f, -0.72f}, 0.015f);
  B.push(rotY({1.0f, 0.95f, -0.2f}, -0.1f), [&] {
    B.cbox(TRIM, {0, 0, 0}, {0.04f, 0.05f, 0.2f}, 0.01f);
    B.push(at({0, 0.01f, 0.2f}), [&] { B.cyl(TRIM, 0, 0.6f, 0.016f, 0.014f, 8); });
    B.bar(METAL, {0, -0.04f, 0}, {0, -0.22f, -0.05f}, 0.02f);
  });
  });
  // smoke grenade launchers: six tubes a side on the cheeks, angled out and up
  for (int s = -1; s <= 1; s += 2) {
    B.cbox(ARMOR_DARK, {s * 1.74f, 0.60f, 0.95f}, {0.10f, 0.10f, 0.16f}, 0.02f);
    for (int r = 0; r < 2; r++) for (int c = 0; c < 3; c++) {
      V3 o{s * (1.78f + 0.02f * c), 0.55f + r * 0.11f, 0.86f + c * 0.09f};
      V3 d = norm({s * 0.8f, 0.45f, 0.5f});
      B.bar(TRIM, o, o + d * 0.26f, 0.042f, 10);
      B.bar(ARMOR, o + d * 0.2f, o + d * 0.27f, 0.046f, 10);
    }
  }
  // stowage boxes along the turret sides
  for (int s = -1; s <= 1; s += 2) {
    B.cbox(ARMOR, {s * 1.90f, 0.46f, -1.05f}, {0.09f, 0.24f, 0.72f}, 0.025f);
    B.box(ARMOR_DARK, {s * 2.0f, 0.42f, -1.05f}, {0.004f, 0.012f, 0.68f});
    for (float z : {-1.55f, -0.55f}) B.box(METAL, {s * 2.0f, 0.5f, z}, {0.006f, 0.04f, 0.05f});
  }
  // bustle rack: a cage of tubes on the rear, bags and boxes inside
  {
    float x = 1.55f, z0 = -2.52f, z1 = -3.30f, y0 = 0.14f, y1 = 0.74f;
    for (float y : {y0, 0.44f, y1}) {
      B.bar(METAL, {-x, y, z1}, {x, y, z1}, 0.022f);
      B.bar(METAL, {-x, y, z0}, {-x, y, z1}, 0.022f);
      B.bar(METAL, {x, y, z0}, {x, y, z1}, 0.022f);
    }
    for (int i = 0; i <= 8; i++) { float xx = -x + 2 * x * i / 8; B.bar(METAL, {xx, y0, z1}, {xx, y1, z1}, 0.016f); }
    for (float zz : {-2.78f, -3.04f}) for (int s = -1; s <= 1; s += 2) B.bar(METAL, {s * x, y0, zz}, {s * x, y1, zz}, 0.016f);
    B.box(METAL, {0, y0 - 0.01f, (z0 + z1) * 0.5f}, {x, 0.012f, (z0 - z1) * 0.5f});
    B.cbox(CANVAS, {-0.85f, 0.38f, -2.9f}, {0.55f, 0.22f, 0.32f}, 0.09f);
    B.cbox(CANVAS, {0.25f, 0.34f, -2.92f}, {0.42f, 0.18f, 0.30f}, 0.08f);
    B.cbox(ARMOR_DARK, {1.05f, 0.32f, -2.9f}, {0.36f, 0.16f, 0.30f}, 0.02f);
    B.push(Xf{{0.3f, 0.62f, -2.86f}, {0, 0, -1}, {0, 1, 0}, {1, 0, 0}}, [&] { B.cyl(CANVAS, -0.55f, 0.55f, 0.13f, 0.13f, 14); });   // rolled tarp
  }
  B.push(at({0, 0.16f, 0}), [&] {
  // antennas on the rear corners, the crosswind sensor mast in the middle
  for (int s = -1; s <= 1; s += 2) {
    B.push(Xf{{s * 1.35f, 0.72f, -2.25f}, {1, 0, 0}, {0, 0, -1}, {0, 1, 0}}, [&] { B.cyl(ARMOR_DARK, 0, 0.12f, 0.06f, 0.05f, 10); });
    B.bar(TRIM, {s * 1.35f, 0.84f, -2.25f}, {s * 1.35f, 2.95f, -2.28f}, 0.008f, 5);
  }
  B.bar(METAL, {0, 0.72f, -2.1f}, {0, 1.35f, -2.1f}, 0.02f);
  B.bar(TRIM, {0, 1.35f, -2.1f}, {0, 1.55f, -2.1f}, 0.008f);
  B.cbox(ARMOR_DARK, {0, 1.33f, -2.1f}, {0.05f, 0.03f, 0.08f}, 0.01f);
  // turret roof plates and lifting eyes
  for (int s = -1; s <= 1; s += 2) {
    B.box(ARMOR_DARK, {s * 1.2f, 0.725f, -1.6f}, {0.38f, 0.006f, 0.006f});
    B.bar(METAL, {s * 1.5f, 0.72f, 1.2f}, {s * 1.5f, 0.82f, 1.25f}, 0.02f);
    B.bar(METAL, {s * 1.5f, 0.82f, 1.25f}, {s * 1.5f, 0.72f, 1.3f}, 0.02f);
  }
  });
}

// the main gun, in the trunnion frame, pointing along +Z
static void gun(Builder &B) {
  B.cyl(ARMOR, 0.30f, 0.80f, 0.20f, 0.17f, 28);
  B.cyl(ARMOR_DARK, 0.80f, 2.50f, 0.105f, 0.10f, 24);                 // thermal sleeve
  for (float z : {1.25f, 1.80f}) B.cyl(ARMOR, z, z + 0.06f, 0.118f, 0.118f, 24);   // sleeve straps
  B.cyl(ARMOR, 2.50f, 2.68f, 0.10f, 0.155f, 24, false, false);       // bore evacuator
  B.cyl(ARMOR, 2.68f, 3.15f, 0.155f, 0.155f, 24, false, false);
  B.cyl(ARMOR, 3.15f, 3.30f, 0.155f, 0.095f, 24, false, false);
  B.cyl(ARMOR_DARK, 3.30f, 5.05f, 0.095f, 0.088f, 24);
  for (float z : {3.9f, 4.5f}) B.cyl(ARMOR, z, z + 0.05f, 0.1f, 0.1f, 24);
  B.cyl(ARMOR, 5.05f, 5.30f, 0.115f, 0.112f, 24, true, false);       // muzzle
  B.push(at({0, 0, 5.30f}), [&] { B.cyl(TRIM, -0.28f, 0.0f, 0.062f, 0.062f, 18, false, true); });   // the bore
  // muzzle reference sensor on top
  B.cbox(ARMOR_DARK, {0, 0.15f, 5.15f}, {0.04f, 0.035f, 0.06f}, 0.01f);
}

// ------------------------------------------------------------------ glTF writer
struct Node { std::string name; int mesh = -1; V3 t{0, 0, 0}; float q[4] = {0, 0, 0, 1}; std::vector<int> kids; };

int main(int argc, char **argv) {
  const char *out = argc > 1 ? argv[1] : "tank.glb";
  std::vector<Mesh> meshes;
  std::vector<Node> nodes;
  auto addMesh = [&](const char *name, V3 world, bool weather, auto build) {
    meshes.push_back(Mesh{name});
    Builder B{&meshes.back()}; B.world = world; B.weather = weather;
    build(B);
    return int(meshes.size() - 1);
  };
  int mHull = addMesh("hull", {0, 0, 0}, true, hull);
  int mTrackL = addMesh("track_l", {0, 0, 0}, false, [](Builder &B) { track(B, 1); });
  int mTrackR = addMesh("track_r", {0, 0, 0}, false, [](Builder &B) { track(B, -1); });
  int mWheel = addMesh("road_wheel", {0, WHEEL_Y, 0}, true, [](Builder &B) { roadWheel(B, WHEEL_R); });
  int mIdler = addMesh("idler", IDLER, true, [](Builder &B) { roadWheel(B, IDLER_R); });
  int mSprocket = addMesh("sprocket", SPROCKET, true, sprocket);
  int mTurret = addMesh("turret", {0, RING_Y, RING_Z}, true, turret);
  int mGun = addMesh("gun", {0, RING_Y + 0.46f, RING_Z + 2.12f}, true, gun);

  nodes.push_back({"tank"});
  auto child = [&](int parent, const char *name, int mesh, V3 t, bool flip = false) {
    Node n{name, mesh, t};
    if (flip) { n.q[1] = 1; n.q[3] = 0; }   // 180° about Y: the hub faces out on the other side
    nodes.push_back(n);
    nodes[parent].kids.push_back(nodes.size() - 1);
    return int(nodes.size() - 1);
  };
  child(0, "hull", mHull, {0, 0, 0});
  child(0, "track_l", mTrackL, {0, 0, 0});
  child(0, "track_r", mTrackR, {0, 0, 0});
  for (int s = 0; s < 2; s++) {
    float x = s == 0 ? TRACK_X : -TRACK_X; const char *sd = s == 0 ? "l" : "r";
    for (int i = 0; i < 7; i++) { static char nm[2][7][16]; snprintf(nm[s][i], 16, "wheel_%s%d", sd, i); child(0, nm[s][i], mWheel, {x, WHEEL_Y, WHEEL_Z[i]}, s == 1); }
    static char sp[2][16], id[2][16]; snprintf(sp[s], 16, "sprocket_%s", sd); snprintf(id[s], 16, "idler_%s", sd);
    child(0, sp[s], mSprocket, {x, SPROCKET.y, SPROCKET.z}, s == 1);
    child(0, id[s], mIdler, {x, IDLER.y, IDLER.z}, s == 1);
  }
  int tur = child(0, "turret", mTurret, {0, RING_Y, RING_Z});
  child(tur, "gun", mGun, {0, 0.46f, 2.12f});

  // binary buffer + JSON
  std::vector<uint8_t> bin;
  std::string bufferViews, accessors, meshJson;
  int nView = 0, nAcc = 0;
  auto align4 = [&] { while (bin.size() % 4) bin.push_back(0); };
  auto addView = [&](const void *data, size_t bytes, int target) {
    align4(); size_t off = bin.size();
    bin.insert(bin.end(), (const uint8_t *)data, (const uint8_t *)data + bytes);
    char b[160]; snprintf(b, sizeof b, "%s{\"buffer\":0,\"byteOffset\":%zu,\"byteLength\":%zu,\"target\":%d}", nView ? "," : "", off, bytes, target);
    bufferViews += b; return nView++;
  };
  auto addAcc = [&](int view, int comp, size_t count, const char *type, const std::string &extra) {
    char b[256]; snprintf(b, sizeof b, "%s{\"bufferView\":%d,\"componentType\":%d,\"count\":%zu,\"type\":\"%s\"%s}", nAcc ? "," : "", view, comp, count, type, extra.c_str());
    accessors += b; return nAcc++;
  };
  int totalTris = 0;
  for (size_t mi = 0; mi < meshes.size(); mi++) {
    Mesh &m = meshes[mi];
    totalTris += m.tris();
    std::string prims;
    for (int k = 0; k < NMAT; k++) {
      Prim &p = m.prim[k];
      if (p.idx.empty()) continue;
      V3 lo{1e9, 1e9, 1e9}, hi{-1e9, -1e9, -1e9};
      for (auto &v : p.pos) { lo = {std::min(lo.x, v.x), std::min(lo.y, v.y), std::min(lo.z, v.z)}; hi = {std::max(hi.x, v.x), std::max(hi.y, v.y), std::max(hi.z, v.z)}; }
      char mm[200]; snprintf(mm, sizeof mm, ",\"min\":[%g,%g,%g],\"max\":[%g,%g,%g]", lo.x, lo.y, lo.z, hi.x, hi.y, hi.z);
      int aP = addAcc(addView(p.pos.data(), p.pos.size() * 12, 34962), 5126, p.pos.size(), "VEC3", mm);
      int aN = addAcc(addView(p.nrm.data(), p.nrm.size() * 12, 34962), 5126, p.nrm.size(), "VEC3", "");
      int aC = addAcc(addView(p.col.data(), p.col.size() * 12, 34962), 5126, p.col.size(), "VEC3", "");
      int aU = addAcc(addView(p.uv.data(), p.uv.size() * 4, 34962), 5126, p.uv.size() / 2, "VEC2", "");
      int aI = addAcc(addView(p.idx.data(), p.idx.size() * 4, 34963), 5125, p.idx.size(), "SCALAR", "");
      char b[240]; snprintf(b, sizeof b, "%s{\"attributes\":{\"POSITION\":%d,\"NORMAL\":%d,\"COLOR_0\":%d,\"TEXCOORD_0\":%d},\"indices\":%d,\"material\":%d}", prims.empty() ? "" : ",", aP, aN, aC, aU, aI, k);
      prims += b;
    }
    meshJson += (mi ? "," : "") + std::string("{\"name\":\"") + m.name + "\",\"primitives\":[" + prims + "]}";
  }
  std::string mats;
  for (int k = 0; k < NMAT; k++) {
    const Mat &m = MATS[k]; char b[400];
    // the armour wears the digital camouflage (texture 0): its colour then comes from the texture
    bool camo = k == ARMOR;
    snprintf(b, sizeof b, "%s{\"name\":\"%s\",\"pbrMetallicRoughness\":{\"baseColorFactor\":[%g,%g,%g,%g],%s\"metallicFactor\":%g,\"roughnessFactor\":%g},\"emissiveFactor\":[%g,%g,%g]}",
             k ? "," : "", m.name, camo ? 1.f : m.r, camo ? 1.f : m.g, camo ? 1.f : m.b, m.alpha, camo ? "\"baseColorTexture\":{\"index\":0}," : "", m.metal, m.rough, m.er, m.eg, m.eb);
    mats += b;
  }
  // the camouflage image goes in the binary chunk too
  std::vector<uint8_t> camoPng = png(camoRGB(), CAMO, CAMO);
  align4(); size_t imgOff = bin.size(); bin.insert(bin.end(), camoPng.begin(), camoPng.end());
  { char b[160]; snprintf(b, sizeof b, ",{\"buffer\":0,\"byteOffset\":%zu,\"byteLength\":%zu}", imgOff, camoPng.size()); bufferViews += b; }
  int imgView = nView++;
  std::string nodeJson;
  for (size_t i = 0; i < nodes.size(); i++) {
    Node &n = nodes[i]; char b[300];
    snprintf(b, sizeof b, "%s{\"name\":\"%s\",\"translation\":[%g,%g,%g],\"rotation\":[%g,%g,%g,%g]", i ? "," : "", n.name.c_str(), n.t.x, n.t.y, n.t.z, n.q[0], n.q[1], n.q[2], n.q[3]);
    nodeJson += b;
    if (n.mesh >= 0) nodeJson += ",\"mesh\":" + std::to_string(n.mesh);
    if (!n.kids.empty()) { nodeJson += ",\"children\":["; for (size_t k = 0; k < n.kids.size(); k++) nodeJson += (k ? "," : "") + std::to_string(n.kids[k]); nodeJson += "]"; }
    nodeJson += "}";
  }
  align4();
  std::string json = "{\"asset\":{\"version\":\"2.0\",\"generator\":\"tools/tank/tank.cpp\"},\"scene\":0,\"scenes\":[{\"nodes\":[0]}],\"nodes\":[" + nodeJson +
                     "],\"meshes\":[" + meshJson + "],\"materials\":[" + mats + "],\"accessors\":[" + accessors + "],\"bufferViews\":[" + bufferViews +
                     "],\"images\":[{\"bufferView\":" + std::to_string(imgView) + ",\"mimeType\":\"image/png\"}],\"samplers\":[{\"magFilter\":9728,\"minFilter\":9987,\"wrapS\":10497,\"wrapT\":10497}]" +
                     ",\"textures\":[{\"source\":0,\"sampler\":0}],\"buffers\":[{\"byteLength\":" + std::to_string(bin.size()) + "}]}";
  while (json.size() % 4) json += ' ';
  FILE *f = fopen(out, "wb");
  if (!f) { perror(out); return 1; }
  uint32_t hdr[3] = {0x46546C67, 2, uint32_t(12 + 8 + json.size() + 8 + bin.size())};
  uint32_t jh[2] = {uint32_t(json.size()), 0x4E4F534A}, bh[2] = {uint32_t(bin.size()), 0x004E4942};
  fwrite(hdr, 4, 3, f); fwrite(jh, 4, 2, f); fwrite(json.data(), 1, json.size(), f); fwrite(bh, 4, 2, f); fwrite(bin.data(), 1, bin.size(), f);
  fclose(f);
  // a wheel mesh is drawn 14 times, idler/sprocket twice each
  int drawn = totalTris + meshes[mWheel].tris() * 13 + meshes[mIdler].tris() + meshes[mSprocket].tris();
  printf("wrote %s: %zu meshes, %d unique triangles, %d drawn, %zu KB\n", out, meshes.size(), totalTris, drawn, (json.size() + bin.size()) / 1024);
  for (auto &m : meshes) printf("  %-11s %6d tris\n", m.name.c_str(), m.tris());
}

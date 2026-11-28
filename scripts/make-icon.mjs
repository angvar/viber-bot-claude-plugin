// Draws the plugin icon (plugin/.claude-plugin/icon.png, 1024x1024) with no
// dependencies: signed-distance shapes, anti-aliased, written as a PNG with
// node:zlib. Original artwork; deliberately not Viber's logo.
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const N = 1024
const px = new Float64Array(N * N * 4) // premultiplied RGBA, 0..1

const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)

// Signed distance functions (negative inside).
const sdRoundRect = (x, y, cx, cy, hw, hh, r) => {
  const qx = Math.abs(x - cx) - hw + r
  const qy = Math.abs(y - cy) - hh + r
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}
const sdCircle = (x, y, cx, cy, r) => Math.hypot(x - cx, y - cy) - r
const sdSegment = (x, y, ax, ay, bx, by, r) => {
  const pax = x - ax, pay = y - ay, bax = bx - ax, bay = by - ay
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay))
  return Math.hypot(pax - bax * h, pay - bay * h) - r
}
const sdTriangle = (x, y, [ax, ay], [bx, by], [cx, cy]) => {
  const e = [[bx - ax, by - ay], [cx - bx, cy - by], [ax - cx, ay - cy]]
  const v = [[x - ax, y - ay], [x - bx, y - by], [x - cx, y - cy]]
  let d = Infinity
  let s = 0
  for (let i = 0; i < 3; i++) {
    const [ex, ey] = e[i]
    const [vx, vy] = v[i]
    const h = clamp((vx * ex + vy * ey) / (ex * ex + ey * ey))
    d = Math.min(d, Math.hypot(vx - ex * h, vy - ey * h))
    s += Math.sign(ex * vy - ey * vx)
  }
  return Math.abs(s) === 3 ? -d : d
}

// Paint a colour over the canvas where sdf < 0, anti-aliased over ~1px.
function paint(sdf, color) {
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const cov = clamp(0.5 - sdf(x + 0.5, y + 0.5))
      if (cov <= 0) continue
      const c = typeof color === 'function' ? color(x, y) : color
      const i = (y * N + x) * 4
      for (let k = 0; k < 3; k++) px[i + k] = c[k] * cov + px[i + k] * (1 - cov)
      px[i + 3] = cov + px[i + 3] * (1 - cov)
    }
  }
}

const VIOLET_A = hex('#8B5CF6')
const VIOLET_B = hex('#4C1D95')
const WHITE = [1, 1, 1]
const DOT = hex('#6D28D9')
const GREEN = hex('#10B981')

// Tile with a diagonal gradient.
paint((x, y) => sdRoundRect(x, y, 512, 512, 512, 512, 230), (x, y) => mix(VIOLET_A, VIOLET_B, clamp((x + y) / (2 * N))))
// Speech bubble with a tail.
const bubble = (x, y) => Math.min(sdRoundRect(x, y, 500, 455, 310, 225, 150), sdTriangle(x, y, [300, 600], [235, 805], [470, 660]) - 18)
paint(bubble, WHITE)
// Three dots: "typing".
for (const cx of [375, 500, 625]) paint((x, y) => sdCircle(x, y, cx, 455, 46), DOT)
// Badge: white ring, green disc, white check.
paint((x, y) => sdCircle(x, y, 770, 760, 150), WHITE)
paint((x, y) => sdCircle(x, y, 770, 760, 122), GREEN)
paint((x, y) => Math.min(sdSegment(x, y, 708, 762, 752, 806, 20), sdSegment(x, y, 752, 806, 838, 714, 20)), WHITE)

// Encode PNG (RGBA, 8-bit, straight alpha).
const raw = Buffer.alloc(N * (N * 4 + 1))
for (let y = 0; y < N; y++) {
  raw[y * (N * 4 + 1)] = 0
  for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4
    const a = px[i + 3]
    const o = y * (N * 4 + 1) + 1 + x * 4
    for (let k = 0; k < 3; k++) raw[o + k] = Math.round(clamp(a ? px[i + k] / a : 0) * 255)
    raw[o + 3] = Math.round(a * 255)
  }
}
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = buf => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(N, 0)
ihdr.writeUInt32BE(N, 4)
ihdr[8] = 8
ihdr[9] = 6
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
])
const out = process.argv[2] ?? 'plugin/.claude-plugin/icon.png'
writeFileSync(out, png)
console.log(`${out}: ${N}x${N}, ${(png.length / 1024).toFixed(1)} KiB`)

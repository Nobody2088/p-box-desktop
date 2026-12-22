type ArtPoint = [number, number]
export const GLOBE_W = 940
export const GLOBE_H = 660
export const GLOBE_R = 296
export const GLOBE_X = 505
export const GLOBE_Y = 361
export const GLOBE_DEG = Math.PI / 180
const LAND_RAW: readonly string[] = [
  "169 66 187 65 192 66 195 66 201 70 210 71 219 70 223 69 231 70 242 68 249 70 260 71 274 69 285 64 280 57 292 59 300 56 305 51 295 46 292 44 286 40 281 34 279 30 279 25 276 29 271 30 263 27 263 21 267 19 271 21 273 22 273 18 276 15 278 11 277 8 273 13 268 15 261 16 257 18 254 22 250 27 246 31 249 23 246 24 243 31 241 34 238 37 236 41 236 46 237 48 234 49 231 52 227 55 223 59 217 60 211 60 208 59 198 55 202 59 193 62 195 63 192 65",
  "-17 36 -9 36 -6 35 0 36 9 37 12 32 20 32 33 30 44 11 50 11 43 -1 40 -12 32 -22 27 -33 18 -34 12 -19 13 -10 8 -1 9 4 2 5 -5 4 -15 12 -17 22",
  "-9 37 -9 43 -2 44 -5 48 2 51 5 52 9 55 9 58 12 56 16 54 26 55 28 60 32 62 27 65 22 63 18 59 16 56 12 56 10 59 5 58 6 62 15 68 26 71 38 69 40 66 47 69 60 74 78 72 61 42 50 41 41 43 36 46 29 41 23 38 15 43 13 45 8 44 4 43 1 41 -1 38",
  "-5 50 -4 52 -6 56 -4 58 -2 57 0 53 1 51",
  "-10 51 -9 55 -6 55 -6 52",
  "9 45 13 45 17 41 16 38 12 42",
  "203 20 204 21 205 20 204 19",
  "0 72 60 75 75 72 85 74 105 78 115 74 125 74 131 71 146 72 155 70 162 69 171 70 181 68 191 67 188 64 180 65 171 60 164 60 163 56 159 52 156 51 156 57 162 62 155 60 149 59 142 59 139 56 137 55 137 53 141 54 141 49 138 46 135 44 132 43 131 42 129 41 129 40 127.5 39 129.4 37 129.5 35.5 127 34.5 126 35 126.4 37 125 38 125.6 39.6 124 39.8 122 39 121.2 38.6 121.9 40 120 40.9 119 39 117.6 39 119 37 121 37.6 122.8 37 120 35.7 119.2 34.7 121.2 32.5 121.8 31 120.3 30.4 122 30 121.7 28.6 120.3 27.4 119.7 26 118.4 24.5 116.5 23.3 114 22.5 112.3 21.6 110.4 21.2 110 20.1 109.5 21.4 108 21.6 106.4 20.7 105.9 19 108.2 16 109.4 13 109 11 105.4 8.7 104.8 10.1 102.8 11.4 100.6 13.5 99.2 11.9 100 7.2 103.8 2.5 103.8 1.3 101.5 2.7 98.4 8 98 13.6 96.7 16.7 94.3 15.9 93.6 19.7 92.4 21.5 88.5 22 85.2 19.6 80.3 15 80.2 10.5 77.6 8.3 75 12.5 72.5 19 71.4 21 68.3 22 66.9 25.1 58 25 55 27 49 30 47 28 52 24 56 25 58 22 55 18 50 15 44 12 39 21 35 31 23 32 19 35 28 39 25 43 14 45 10 53 4 55",
  "140 41.5 141.4 42.4 141.8 45.5 144 44 145 44.3 145.7 43.3 143.2 42.2 142.2 42.5 140.6 41.4",
  "140.4 41.2 141.6 41.4 141.9 39.6 141 38 140.8 36 140.9 35.6 139.7 35.2 139.5 34.7 138.8 35 138.2 34.6 136.9 34.6 136 33.4 135.1 33.5 135 34.5 133.3 34.4 131 34 130.8 34.5 132.6 35.6 135.5 35.6 136.7 36.9 137.1 37.5 137.4 36.7 138.5 37.2 139.6 38.1",
  "130.1 33.7 131.6 33.5 131.5 31.5 130.5 31.1 129.6 32.8",
  "132.3 33 133.4 34 134.7 34.3 134.9 33.7 133 32.8",
  "142 54 143 52 144.9 49 143.3 49.1 142.5 46.3 141.8 48",
  "120.1 23.6 121.6 25.4 122.1 25 121 22 120.4 22.2",
  "109 20.1 111 19.9 110.6 18.3 108.6 18.3",
  "120 18.5 122 18 122.5 16 121.7 14 124 13 122 13 121 14 120 15",
  "123 11 125 12 126 11 125 9 127 8 126 6 124 6 123 8 122 7 122 10",
  "95 5 98 5 105 -2 105 -6 101 -3",
  "105 -6 114 -7 115 -8.6 106 -7.5",
  "109 1 114 4.5 117 7.3 119 5 117 1 118 -3 114 -4 110 -3",
  "120 1 125 2 120 -1 122 -5 119 -5",
  "130 -1 134 -1 137 -2 143 -3 150 -6 148 -9 143 -7 138 -8 135 -4",
  "113 -22 116 -20 123 -16 127 -14 130 -12 136 -13 140 -17 142 -11 146 -17 152 -24 153 -29 150 -35 143 -39 132 -33 123 -34 115 -34",
  "79 9.7 81 8 81 6 80 6",
  "33 30 44 11 51 12 40 -2 34 -17 28 -23 21 -26 13 -8 8 8 8 32",
]


export function projectGlobe(lon:number,lat:number,centerLon:number,centerLat=29,roll=0):[number,number,number] {
  const a=(lon-centerLon)*GLOBE_DEG,b=lat*GLOBE_DEG,c=centerLat*GLOBE_DEG
  const x=Math.sin(a)*Math.cos(b)
  const y=Math.sin(c)*Math.cos(b)*Math.cos(a)-Math.cos(c)*Math.sin(b)
  const z=Math.sin(c)*Math.sin(b)+Math.cos(c)*Math.cos(b)*Math.cos(a)
  return [GLOBE_X+GLOBE_R*(x*Math.cos(roll)-y*Math.sin(roll)),GLOBE_Y+GLOBE_R*(x*Math.sin(roll)+y*Math.cos(roll)),z]
}

function parseLand(raw: string): ArtPoint[] {
  const pairs = raw.match(/-?[\d.]+ -?[\d.]+/g) ?? []
  return pairs.map((pair) => {
    const [lon, lat] = pair.split(' ').map(Number)
    return [lon, lat] as ArtPoint
  })
}

/** Schematic continent polygons from art.js, parsed once at module load. */
const LAND: ReadonlyArray<ReadonlyArray<ArtPoint>> = LAND_RAW.map(parseLand)

/**
 * Static night-side artwork, ported from the `type === 'b'` branch of
 * `illustrate()`: 650 seeded stars, atmospheric glow, gradient sphere, 15°
 * graticule, stippled landmasses, coast outlines and a bottom haze.
 * The 940×660 design is "contain"-fitted into the canvas backing store (the
 * overlay SVG uses the same `xMidYMid meet` mapping), so it lines up with it.
 */
export function paintGlobe(canvas: HTMLCanvasElement | OffscreenCanvas, centerLon: number, centerLat:number, roll:number): void {
  const maybeCtx = canvas.getContext('2d')
  if (!maybeCtx) return
  const ctx = maybeCtx as CanvasRenderingContext2D
  const w = GLOBE_W
  const h = GLOBE_H
  const bw = canvas.width
  const bh = canvas.height
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, bw, bh)
  const fit = Math.min(bw / w, bh / h)
  ctx.setTransform(fit, 0, 0, fit, (bw - w * fit) / 2, (bh - h * fit) / 2)

  let seed = 98
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const { sin, cos, PI } = Math
  const tau = 2 * PI
  const stops = (g: CanvasGradient, p: readonly string[]): CanvasGradient => {
    p.forEach((v, i) => g.addColorStop(i / (p.length - 1), v))
    return g
  }
  const vertical = (a: number, b: number, ...p: string[]): CanvasGradient =>
    stops(ctx.createLinearGradient(0, a, 0, b), p)
  const glow = (x: number, y: number, r: number, ...p: string[]): CanvasGradient =>
    stops(ctx.createRadialGradient(x, y, 0, x, y, r), p)
  function dot(x: number, y: number, r: number, c: string | CanvasGradient): void {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, tau)
    ctx.fillStyle = c
    ctx.fill()
  }
  function draw(ps: ReadonlyArray<readonly [number, number]>, c: string | CanvasGradient, t = 0): void {
    ctx.beginPath()
    for (const p of ps) ctx.lineTo(p[0], p[1])
    if (t) {
      ctx.strokeStyle = c
      ctx.lineWidth = t
      ctx.stroke()
    } else {
      ctx.fillStyle = c
      ctx.fill()
    }
  }
  function fill(c: string | CanvasGradient): void {
    ctx.fillStyle = c
    ctx.fillRect(0, 0, w, h)
  }

  const R = GLOBE_R
  const X = GLOBE_X
  const Y = GLOBE_Y
  const D = PI / 180
  const pr=(lon:number,lat:number)=>projectGlobe(lon,lat,centerLon,centerLat,roll)


  // Starfield, glow and sphere.
  for (let i = 0; i < 650; i++) {
    dot(rnd() * w, rnd() * h, rnd() ** 4 * 1.35 + 0.16, 'rgba(190,201,255,' + rnd() * 0.64 + ')')
  }
  dot(X, Y, R * 1.31, glow(X, Y, R * 1.31, '#2c44b4', '#243689', '#4051be87', '#16214500'))
  ctx.save()
  ctx.shadowColor = '#659bff'
  ctx.shadowBlur = 45
  dot(X, Y, R + 1.6, vertical(55, 640, '#b6edff', '#7187ef', '#151943'))
  ctx.restore()
  dot(
    X,
    Y,
    R,
    stops(ctx.createRadialGradient(X, Y, 0, X, Y, R), ['#293e84', '#1f346d', '#1d306d', '#203579', '#253e87', '#527ad2']),
  )
  ctx.save()
  ctx.clip()
  fill(stops(ctx.createLinearGradient(240, 120, 590, 500), ['#426dd74a', '#1a2f8100', '#070f378a']))

  // Graticule: meridians every 15° and parallels every 15° in front of the limb.
  const grid = (): ((x: number, y: number, z: number) => void) => {
    const line: ArtPoint[] = []
    return (x, y, z) => {
      if (z > 0) {
        line.push([x, y])
      } else {
        if (line.length > 1) draw(line, '#b3caff30', 0.58)
        line.length = 0
      }
    }
  }
  for (let a = -180; a < 180; a += 15) {
    const g = grid()
    for (let b = -90; b <= 90; b++) g(...pr(a, b))
    g(0, 0, -1)
  }
  for (let b = -75; b <= 75; b += 15) {
    const g = grid()
    for (let a = centerLon - 180; a <= centerLon + 180; a++) g(...pr(a, b))
    g(0, 0, -1)
  }

  // Stippled land + coastlines.
  function inside(a: number, b: number, ps: readonly ArtPoint[]): boolean {
    let yes = false
    for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) {
      const [u, v] = ps[i]
      const [x, y] = ps[j]
      if ((v > b) !== (y > b) && a < ((x - u) * (b - v)) / (y - v) + u) yes = !yes
    }
    return yes
  }
  // Skip coastline walks outside the polygon extent. This leaves the seeded
  // color sequence and all point-in-polygon decisions unchanged.
  const bounds=LAND.map(points=>{
    const xs=points.map(p=>p[0]),ys=points.map(p=>p[1])
    return {points,left:Math.min(...xs),right:Math.max(...xs),south:Math.min(...ys),north:Math.max(...ys)}
  })
  for (let b = -60; b < 84; b += 0.72) {
    const step = 0.72 / cos(b * D)
    for (let a = -18; a < 320; a += step) {
      const [x, y, z] = pr(a, b)
      if (z <= 0 || !bounds.some(p=>a>=p.left && a<=p.right && b>=p.south && b<=p.north && inside(a,b,p.points))) continue
      const alpha = (0.5 + rnd() * 0.45) * (0.8 + 0.2 * z)
      dot(x, y, 0.55 + z * 0.68, 'rgba(' + (x > 512 ? '154,159,255' : '122,184,255') + ',' + alpha + ')')
    }
  }
  for (const ps of LAND) {
    const points = ps.map((v) => pr(v[0], v[1]))
    if (points.every((p) => p[2] > 0)) {
      draw(points.concat([points[0]]).map(([x, y]) => [x, y] as ArtPoint), '#bacbff67', 0.65)
    }
  }
  ctx.restore()
  fill(vertical(385, 660, '#0d132600', '#0d13263b', '#0d1326'))
}


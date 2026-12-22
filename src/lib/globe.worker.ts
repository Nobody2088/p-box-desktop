import { GLOBE_H, GLOBE_W, paintGlobe } from './globe'

self.onmessage = ({data: [lon, lat, roll]}) => {
  const plane = new OffscreenCanvas(GLOBE_W * 2, GLOBE_H * 2)
  // Detach pixels, not a compositor texture tied to the worker's lifetime.
  const ctx = plane.getContext('2d', {willReadFrequently:true})!
  paintGlobe(plane, lon, lat, roll)
  const frame = ctx.getImageData(0,0,plane.width,plane.height)
  self.postMessage(frame, {transfer: [frame.data.buffer]})
}

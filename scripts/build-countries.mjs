// Convert the locked CSV snapshot into fixed-width, big-endian range tables.
// No lookup libraries or network calls are needed in the packaged application.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = path.join(root, 'node_modules/@ip-location-db/geo-whois-asn-country')
for (const family of [4, 6]) {
  const width = family === 4 ? 4 : 16
  const stride = width * 2 + 2
  const rows = fs.readFileSync(path.join(source, `geo-whois-asn-country-ipv${family}-num.csv`), 'utf8').trim().split('\n')
  const data = Buffer.alloc(rows.length * stride)
  let previous = -1n
  for (const [index, row] of rows.entries()) {
    const [start, end, country] = row.trim().split(',')
    const lo = BigInt(start), hi = BigInt(end)
    if (lo < previous || hi < lo || hi >= 1n << BigInt(8 * width) || !/^[A-Z]{2}$/.test(country)) {
      throw Error(`Invalid IPv${family} country range at row ${index + 1}`)
    }
    previous = lo
    const offset = index * stride
    data.write(lo.toString(16).padStart(width * 2, '0'), offset, 'hex')
    data.write(hi.toString(16).padStart(width * 2, '0'), offset + width, 'hex')
    data.write(country, offset + 2 * width, 'ascii')
  }
  fs.writeFileSync(path.join(root, 'electron', `countries-v${family}.bin`), data)
  console.log(`IPv${family}: ${rows.length} country ranges`)
}

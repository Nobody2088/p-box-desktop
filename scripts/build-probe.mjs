// Desktop and application-layer updates ship an ASAR without node_modules.
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'

const result = await build({
  stdin: {
    contents: "exports.SocksProxyAgent = require('socks-proxy-agent').SocksProxyAgent; exports.CookieJar = require('tough-cookie').CookieJar; exports.yaml = require('js-yaml')",
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'cjs',
  target: 'node20', minify: true, write: false, metafile: true,
})
const licenses = new Map()
for (const input of Object.keys(result.metafile.inputs)) {
  const dir = input.match(/^(.+?node_modules\/[^/]+|node_modules\/[^/]+)\//)?.[1]
  if (!dir || licenses.has(dir)) continue
  const license = fs.readdirSync(dir).find(f => /^licen[cs]e(\.md|\.txt)?$/i.test(f))
  if (!license) throw Error('No license for ' + dir)
  licenses.set(dir, fs.readFileSync(path.join(dir, license), 'utf8'))
}
const notices = [...licenses].map(([dir, text]) => dir.split('/').pop() + '\n' + text).join('\n')
fs.writeFileSync('electron/probe-socks.generated.cjs', result.outputFiles[0].text +
  '\n/*\n' + notices.replaceAll('*/', '* /') + '\n*/\n')

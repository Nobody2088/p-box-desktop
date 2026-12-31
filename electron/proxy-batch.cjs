'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { helper } = require('./native-binary.cjs')

function writer(dir) {
  if (process.platform !== 'darwin' || !dir || !fs.existsSync(path.join(__dirname, 'proxy-batch.bin'))) return
  return async changes => {
    // Older readers / journals identify services by name only.
    if (changes.some(c => !c.key.serviceId)) return false
    const input = JSON.stringify(changes)
    if (Buffer.byteLength(input) > 1024 * 1024) return false
    const file = helper(dir, 'proxy-batch')
    try {
      return await new Promise((resolve, reject) => {
        const child = execFile(file, [], {
          cwd: '/', env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }, timeout: 4000,
        }, err => {
          if (!err) return resolve(true)
          // Only this exit code guarantees that a transaction was unavailable
          // before any writes. A timeout or failed apply must not be replayed.
          if (err.code === 2) return resolve(false)
          reject(Error(err.code === 3 ? '系统代理被其他应用修改' : '系统代理批量提交失败，请检查网络服务与权限'))
        })
        child.stdin.on('error', () => {})
        child.stdin.end(input)
      })
    } finally {
      fs.rmSync(file, { force: true })
    }
  }
}
module.exports = { writer }

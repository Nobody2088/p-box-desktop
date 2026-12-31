'use strict'
// The bootstrap always lives in the installed, immutable application bundle.
const {app} = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const dir = process.env.PBOX_USER_DATA_DIR?.trim()
  ? path.resolve(process.env.PBOX_USER_DATA_DIR)
  : path.join(app.getPath('appData'),app.isPackaged?'PBox':'PBox-Dev')
fs.mkdirSync(dir,{recursive:true,mode:0o700})
app.setPath('userData',dir)
if(!app.requestSingleInstanceLock())app.quit()
else {
 const updates=require('./updates.cjs').create(dir,{app:app.getVersion(),core:fs.existsSync(path.join(app.isPackaged?process.resourcesPath:path.join(app.getAppPath(),'resources'),'cores',process.platform+'-'+process.arch,process.platform==='win32'?'sing-box.exe':'sing-box'))?(require('../package.json').pboxCoreVersion || '1.14.10+r2'):'0.0.0'})
 globalThis.pboxUpdates=updates
 updates.boot('app')
 updates.boot('core')
 try {
  const root=updates.paths.app||app.getAppPath()
  require(path.join(root,'electron','main.cjs'))
 } catch(e) {
  if(!updates.trials.length)throw e
  app.relaunch()
  app.exit(1)
 }
}

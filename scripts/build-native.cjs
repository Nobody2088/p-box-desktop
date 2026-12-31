const {execFileSync}=require('node:child_process')
const path=require('node:path')
const fs=require('node:fs')
const root=path.join(__dirname,'..')
function build(file,name,os,arch){
 const dest='electron/'+name+'.bin'
 execFileSync('go',['build','-trimpath','-buildvcs=false','-ldflags=-s -w -buildid=','-o',dest,...(Array.isArray(file)?file:[file])],{cwd:root,stdio:'inherit',env:{...process.env,GOOS:os,GOARCH:arch,CGO_ENABLED:'0'}})
}
build('native/wininet/main_windows.go','wininet','windows','amd64')
build(['native/replace/main.go','native/replace/priv_windows.go'],'replace-win32-x64','windows','amd64')
build('native/replace/main.go','replace-darwin-arm64','darwin','arm64')

// Reproducible helpers are from the matching p-box-core tag only.
const integrity=require('../electron/tun-integrity.json')
const source=process.env.PBOX_CORE_ROOT||path.resolve(root,'../p-box-core')
for(const [target,digest] of Object.entries(integrity)){
 const dest=path.join(root,'electron','tun-'+target+'.bin')
 const input=path.join(source,'out',target,'tun-agent.bin')
 const bytes=fs.readFileSync(fs.existsSync(input)?input:dest)
 if(require('node:crypto').createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('Wrong TUN binary for '+target)
 fs.writeFileSync(dest,bytes)
}
execFileSync('go',['build','-trimpath','-buildvcs=false','-ldflags=-s -w -buildid= -X main.expected='+integrity['win32-x64'],'-o','electron/tun-launcher.bin','native/tun/main_windows.go'],{cwd:root,stdio:'inherit',env:{...process.env,GOOS:'windows',GOARCH:'amd64',CGO_ENABLED:'0'}})
if(process.platform==='darwin'){
 for(const name of ['read','batch']){
  execFileSync('/usr/bin/clang',['-Os','-fobjc-arc','-fvisibility=hidden','-framework','Foundation','-framework','SystemConfiguration','-framework','Security','-target','arm64-apple-macos11',`native/proxy/${name}.m`,'-o',`electron/proxy-${name}.bin`],{cwd:root,stdio:'inherit'})
 }
}

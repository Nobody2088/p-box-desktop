// Run offline from the source root after verifying both packaged applications.
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const version=require('../package.json').version
const [source,keyfile,output]=process.argv.slice(2)
if(!source||!keyfile||!output)throw Error('Expected release directory, key file, output directory')
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
const key=crypto.createPrivateKey(fs.readFileSync(keyfile))
const pub=fs.readFileSync(path.join(__dirname,'..','release-public.pem'))
for(const [platform,archive,inner] of [['darwin-arm64','mac-arm64','mac-arm64/P-BOX.app/Contents/Resources/app.asar'],['win32-x64','win-x64','win-unpacked/resources/app.asar']]){
 const file='P-BOX-Full-'+version+'-'+platform+'.zip'
 const bytes=fs.readFileSync(path.join(source,'P-BOX-'+version+'-'+archive+'.zip'))
 const m={id:'com.pbox.desktop',target:platform,schema:1,version,file,size:bytes.length,sha256:sha(bytes),asar:sha(fs.readFileSync(path.join(source,inner)))}
 const payload=Buffer.from(JSON.stringify(m))
 const raw=Buffer.concat([Buffer.from('P-BOX-full-v1\0'),payload])
 const sig=crypto.sign(null,raw,key)
 if(!crypto.verify(null,raw,pub,sig))throw Error('Key mismatch')
 fs.writeFileSync(path.join(output,file),bytes,{flag:'wx'})
 fs.writeFileSync(path.join(output,'full-'+platform+'.json'),JSON.stringify({payload:payload.toString('base64'),signature:sig.toString('base64')})+'\n',{flag:'wx'})
}

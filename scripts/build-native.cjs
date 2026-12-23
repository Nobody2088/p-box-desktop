const {execFileSync}=require('node:child_process')
const path=require('node:path')
const fs=require('node:fs')
const root=path.join(__dirname,'..')
function build(file,name,os,arch){
 const dest='electron/'+name+'.bin'
 execFileSync('go',['build','-trimpath','-buildvcs=false','-ldflags=-s -w -buildid=','-o',dest,file],{cwd:root,stdio:'inherit',env:{...process.env,GOOS:os,GOARCH:arch,CGO_ENABLED:'0'}})
}
build('native/wininet/main_windows.go','wininet','windows','amd64')

import { useLayoutEffect, useRef } from 'react'

type State = { connected:boolean; up:number; down:number; still:boolean }
type Point = [number,number]
const { sin,cos,PI,pow,abs,min,max }=Math
const tau=PI*2
const shade=(r:number,g:number,b:number,a:number)=>'rgba('+r+','+g+','+b+','+a+')'
function colors(gradient:CanvasGradient,...stops:string[]){
  stops.forEach((color,i)=>gradient.addColorStop(i/(stops.length-1),color))
  return gradient
}

// The materials below share the same polar bell coordinates. Each tentacle
// starts on a moving scallop, with increasingly delayed movement at the tip.
function ocean(ctx:CanvasRenderingContext2D) {
  let seed=847
  const rand=()=>((seed=seed*16807%2147483647)/2147483647)
  const plankton=Array.from({length:410},()=>[rand(),rand(),rand()**3,rand()*tau])
  const facets=Array.from({length:1600},()=>[rand()*PI,rand(),rand()**3])
  const threads=Array.from({length:69},(_,i)=>[i/69*tau+rand()*.04,240+rand()*400,rand()*tau,.25+rand()**2*1.4])
  const glow=(x:number,y:number,r:number,...stops:string[])=>colors(ctx.createRadialGradient(x,y,0,x,y,r),...stops)
  const vertical=(a:number,b:number,...stops:string[])=>colors(ctx.createLinearGradient(0,a,0,b),...stops)
  function dot(x:number,y:number,r:number,ink:string|CanvasGradient){
    ctx.fillStyle=ink;ctx.beginPath();ctx.arc(x,y,r,0,tau);ctx.fill()
  }
  function stroke(width:number,color:string|CanvasGradient){
    ctx.lineWidth=width;ctx.strokeStyle=color;ctx.stroke()
  }
  function trace(n:number,point:(u:number)=>Point) {
    ctx.beginPath()
    for(let i=0;i<=n;i++){const p=point(i/n);ctx.lineTo(p[0],p[1])}
  }
  function flare(x:number,y:number,r:number,ink:string) {
    dot(x,y,r,glow(x,y,r,ink,'#389dff00'))
  }
  let t=0,active=0,energy=0,flow=0,dx=0,dy=0,rise=0
  return (w:number,h:number,dt:number,v:State,mx:number,my:number,low:boolean)=>{
    const ease=dt===0?1:1-Math.exp(-dt*2.4)
    const strength=(n:number)=>v.connected && n>0 ? min(1,Math.log2(1+n/32768)/10):0
    active+=((v.connected?1:0)-active)*ease
    energy+=(strength(v.down)-energy)*ease
    flow+=(strength(v.up)-flow)*ease
    dx+=(mx-dx)*ease;dy+=(my-dy)*ease
    t+=dt*(.88+.15*active+.16*energy)
    rise+=dt*(.012+flow*.029+energy*.011)
    const cycle=t*1.64+.2
    const impulse=pow((1+sin(cycle))*.5,2.4)
    const charge=active*(.45+.55*impulse)
    ctx.clearRect(0,0,w,h)
    ctx.save()
    ctx.globalCompositeOperation='lighter'
    for(const [u,v,d,p] of plankton){
      const x=((u+sin(p+t*.38)*.01+1)%1)*w+dx*d*30
      const y=((v-rise*(.26+d)+1000)%1)*h+dy*d*26
      const r=.38+d*d*1.9
      const fade=.17+.2*sin(p+t*.94)+d*.34
      if(fade<=0)continue
      dot(x,y,r,shade(125,222,250,fade*.65))
      if(d>.7)flare(x,y,r*4,'#4dbdff29')
    }
    const scale=min(w/1240,h/806)
    // The bell contracts before the upward pulse; the arms lag behind.
    ctx.translate(w*.669+dx*16+sin(t*.37)*14,h*.409+dy*11+scale*(sin(t*.72)*13+cos(cycle-.55)*11))
    ctx.scale(scale,scale)
    ctx.rotate(-.265+sin(t*.51)*.045+dx*.035)
    ctx.lineJoin='round'
    const light=.71+active*.22+charge*.07
    ctx.globalAlpha=light
    const W=264-impulse*29, H=199+impulse*24
    function surface(a:number,u:number):Point{
      const az=a+.025*sin(4*a+u*3+t)
      const lat=u*(1.71+.03*sin(az*4+t*.6))
      const frill=pow(u,8)
      const r=W*sin(lat)*(1+frill*(.025*sin(az*15+t)+.019*cos(az*24-2*t)))
      const x=r*cos(az)+sin(az*4)*5*u
      const y=-H*cos(lat)+54*sin(az)*sin(lat)+frill*(11*sin(az*15+t)+4*sin(az*29-t)+7*sin(6*az+cycle))
      return [x,y]
    }
    flare(0,-45,412,shade(36,121,248,.13+charge*.35))
    flare(32,68,300,shade(85,49,222,.15+energy*.20+charge*.14))
    // Long feeding filaments, projected from around the entire bell.
    const threadsBlue=vertical(-25,568,'#56d6f485','#50c9ed94','#4f91eb4c','#7766d400')
    const threadsViolet=vertical(20,538,'#ae8df987','#978afb81','#b167ed42','#5843ff00')
    for(let i=0;i<threads.length;i++){
      if(low&&i%3===0)continue
      const [a,length,phase,weight]=threads[i],[x,y]=surface(a,1)
      ctx.globalAlpha=(.41+.25*sin(a)**2+.16*active)*light
      trace(65,u=>{
        const l=t-u*3.55
        return [
          x*(1-.3*u)+u*u*(92*sin(phase)+43*sin(l*.69))+sin(u*13+phase+l)*u*24+u*58*sin(l*.85)+u*24*sin(2.8*u+phase)+sin(u*31+phase)*3*u,
          y+length*u+10*sin(u*11+phase+l)*u+11*u*sin(cycle-u*6)]
      })
      stroke(weight,i%3?threadsBlue:threadsViolet)
    }
    ctx.globalAlpha=light
    // Folded oral arms: adjacent longitudinal curves gather and open in fans.
    for(let k=0;k<6;k++){
      const phase=k*2.399
      const length=350+105*sin(phase*1.36)
      const x=(k-2.5)*35
      const ink=vertical(-40,length,k%2?'#9c81f688':'#53d5ee7d','#5783e65c','#875dca4a','#6a94fe00')
      const n=low?10:22
      // Each strand uses the same centerline and width at a given height.
      // Sample those once per arm rather than once per strand.
      const steps=low?68:104
      const arm=Array.from({length:steps+1},(_,i)=>{
          const u=i/steps
          const l=t-u*3.75
          const fold=u*(18+4*sin(phase))+l*.71+phase
          const radius=(26+8*sin(phase))*(1-u**1.45)
          const side=x+27*u*sin(phase*2)+(15+24*u)*sin(10*u+phase*.9+l*.63)+u*u*(51+49*sin(l))
          return {side,radius,y:-20+u*length+12*u*cos(cycle-u*5),fold,
            ca:cos(fold*.68),sa:sin(fold*.68)}
      })
      for(let j=0;j<=n;j++){
        const q=2*j/n-1
        ctx.beginPath()
        for(const {side,radius,y,fold,ca,sa} of arm){
          ctx.lineTo(side+radius*(q*ca+sin(fold*1.48+q*.88)*.34),
            y+radius*(.29*cos(fold*1.52+q*.93)+q*.49*sa))
        }
        ctx.globalAlpha=light*(j===0||j===n?.89:.17+.04*cos(phase+j))
        stroke(j===0||j===n?1.8:1.18,ink)
      }
    }
    ctx.globalAlpha=light
    // A translucent mantle, with counter-lit far rim and inner radial organs.
    trace(188,u=>surface(u*tau,1))
    ctx.fillStyle=vertical(-62,97,'#2849c42e','#555ae051','#5426be52');ctx.fill()
    stroke(2,'#939dfe69')
    trace(72,u=>surface(0,1-u))
    for(let i=0;i<=72;i++)ctx.lineTo(...surface(PI,i/72))
    for(let i=0;i<=192;i++)ctx.lineTo(...surface(PI-PI*i/192,1))
    ctx.closePath()
    ctx.fillStyle=vertical(-H,H*.48,'#4aefee65','#22a5ed3b','#255ee348','#6850ca73','#6439eb4a')
    ctx.fill();stroke(1.3,'#89e5ffb5')
    ctx.save();ctx.clip()
    flare(-70,-126,208,shade(44,183,247,.26+charge*.32))
    flare(111,11,130,shade(122,83,255,.27+energy*.28))
    if(active>0) {
      flare(-95,-84,140,shade(51,251,220,charge*.4))
      flare(70,-98,124,shade(25,193,255,charge*.3))
    }
    // Refracted highlights that travel through the shell.
    ctx.save();ctx.translate(-48,-125);ctx.scale(1,.43)
    const focus=sin(t*.85)*16
    flare(focus,-23,159,shade(85,240,230,.23+charge*.19))
    ctx.restore()
    for(let k=0;k<4;k++){
      const a=k*PI/2+.58
      const x=cos(a)*53,y=-55+sin(a)*35
      flare(x,y,68,shade(116,88,249,.23+charge*.20))
      for(let j=0;j<14;j++){
        const r=21+j*1.16+4*impulse
        trace(64,u=>{
          const q=u*tau,b=r*(1+.2*sin(3*q+phaseFor(k))+.16*cos(q))
          return [x+b*cos(q+a)*1.17,y+.66*b*sin(q+a)]
        })
        stroke(j%4===0?1.6:1,j%4===0?'#fdacf437':'#d38fff15')
      }
    }
    function phaseFor(k:number){return t*.42+k*1.83}
    const ribs=vertical(-H,95,'#9ffafe10','#a2ffff69','#79caff63','#ccb7ff76')
    for(let j=0;j<=32;j++){
      const a=j*PI/32
      for(let k=0;k<(low?3:6);k++){
        trace(34,v=>{
          let u=v*.96+.04
          return surface(a+.006*(k-2)+.032*sin(u*5+j*1.4+t*.49)+.009*sin(u*14+k*.55),u)
        })
        ctx.globalAlpha=light*(k===2?.61:.16)
        stroke(k===2?1.3:.64,ribs)
      }
    }
    ctx.globalAlpha=light
    for(let j=0;j<facets.length;j+=low?2:1){
      const [a,v,r]=facets[j],[x,y]=surface(a,Math.sqrt(v))
      if(r>.92)flare(x,y,4.8,'#a0e8ff56')
      dot(x,y,.31+r*1.03,shade(179,242,255,.22+r*.34+energy*.22))
    }
    // Bright, scalloped fringe. Thin lines trace the live surface instead of a bitmap.
    for(let j=0;j<28;j++){
      trace(180,u=>surface(PI*u,.818+j*.0066))
      stroke(j%7===0?1.6:.74,j%7===0?'#7ac5ff5b':'#9cbbff28')
    }
    ctx.restore()
    for(let j=0;j<4;j++){
      trace(228,u=>surface(PI*u,.995-j*.004))
      stroke([14,8,3,1][j],['#693df434','#7054fc4d','#6cafff76','#c9edffcf'][j])
    }
    for(let i=0;i<210;i++){
      const [x,y]=surface(i*PI/210,.988+.01*cos(i*2.38))
      dot(x,y,.72+.53*sin(i*1.2+t),'#baddffde')
    }
    for(let k=0;k<5;k++){
      if(!k)trace(128,v=>surface(v<.5?PI:0,abs(v-.5)*1.72+.01))
      stroke([23,12,6,2,1][k],['#3f8bfb0b','#3898fb15','#45daff2d','#6beeff7b','#cbffffaa'][k])
    }
    if(active>.001){
      ctx.globalAlpha=charge*.73*(1-Math.cos(cycle))*.5
      trace(140,v=>surface(v*PI,(cycle/tau)%1))
      stroke(7,'#47e3ff35');stroke(2,'#c3fff966')
    }
    ctx.restore()
  }
}

export function DeepSea(props:State) {
  const canvas=useRef<HTMLCanvasElement>(null)
  const model=useRef(props)
  model.current=props
  useLayoutEffect(()=>{
    const el=canvas.current,ctx=el?.getContext('2d')
    if(!el||!ctx)return
    const draw=ocean(ctx)
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)')
    let w=0,h=0,frame=0,prev=0,mx=0,my=0,slow=0
    let low=(navigator.hardwareConcurrency||4)<4
    const paint=(dt:number)=>draw(w,h,dt,model.current,mx,my,low)
    const resize=()=>{
      w=el.clientWidth;h=el.clientHeight
      const dpr=Math.min(low?1:1.5,devicePixelRatio,2100/Math.max(w,1),1500/Math.max(h,1))
      const width=Math.round(w*dpr),height=Math.round(h*dpr)
      if(el.width!==width)el.width=width
      if(el.height!==height)el.height=height
      ctx.setTransform(dpr,0,0,dpr,0,0)
    }
    // During the short rail translation, reuse the last complete frame
    // between samples. Never stop the simulation or switch detail levels.
    let slidingUntil=0
    const slide=()=>{slidingUntil=performance.now()+180}
    if(props.connected)window.addEventListener('pbox:rail-motion',slide)
    const tick=(now:number)=>{
      if(!prev||now-prev>=(now<slidingUntil?213:low?48:32)){
        const start=performance.now()
        paint(prev?min(.1,(now-prev)/1000):0);prev=now
        if(!low && performance.now()-start>27 && ++slow>8){low=true;resize();paint(0)}
      }
      frame=requestAnimationFrame(tick)
    }
    const refresh=()=>{
      cancelAnimationFrame(frame);prev=0
      window.removeEventListener('pointermove',move)
      if(document.hidden)return
      resize()
      if(!props.connected||motion.matches||props.still){
        mx=my=0
        paint(0)
      }else{
        window.addEventListener('pointermove',move)
        frame=requestAnimationFrame(tick)
      }
    }
    const move=(e:PointerEvent)=>{
      mx=e.clientX/window.innerWidth-.5;my=e.clientY/window.innerHeight-.5
    }
    const ro=new ResizeObserver(()=>{
      if(el.clientWidth!==w||el.clientHeight!==h)refresh()
    })
    ro.observe(el)
    motion.addEventListener('change',refresh)
    document.addEventListener('visibilitychange',refresh)
    refresh()
    return ()=>{
      cancelAnimationFrame(frame);ro.disconnect()
      window.removeEventListener('pbox:rail-motion',slide)
      window.removeEventListener('pointermove',move)
      motion.removeEventListener('change',refresh)
      document.removeEventListener('visibilitychange',refresh)
    }
  },[props.connected,props.still])
  return <div className="dive-viewport" aria-hidden="true"><canvas className="dive-art" ref={canvas}/></div>
}

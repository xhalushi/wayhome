import * as T from 'three'
import { SVGRenderer } from 'three/addons/renderers/SVGRenderer.js'
import { buildChair, buildHouse } from './model'
import { rooms, type Destination, type Point, type RoomId } from './home.ts'

const green = '#367455'
export class HomeScene {
  private scene = new T.Scene()
  private camera = new T.OrthographicCamera(-9,9,7,-7,.1,100)
  private renderer: T.WebGLRenderer | SVGRenderer
  private chair = buildChair()
  private overlays = new Map<RoomId,T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>>()
  private labels: {el:HTMLElement; point:T.Vector3}[] = []
  private routeGroup = new T.Group()
  private ring: T.Mesh
  private finishMarker: T.Mesh
  private choiceMarkers: T.Mesh[]
  private plan = false
  private dirty = true
  private raf = 0
  private last = 0
  private trip: {points:Point[]; index:number; target:Destination; done:()=>void} | null = null
  constructor(private host: HTMLElement, start:Destination) {
    try {
      const webgl = new T.WebGLRenderer({antialias:true,alpha:true})
      webgl.setPixelRatio(Math.min(window.devicePixelRatio,2))
      webgl.shadowMap.enabled=true
      webgl.shadowMap.type=T.PCFSoftShadowMap
      webgl.setClearColor(0,0)
      this.renderer=webgl
    } catch {
      this.renderer=new SVGRenderer()
      this.renderer.setQuality('low')
    }
    const surface=this.renderer.domElement
    surface.classList.add('render-surface')
    surface.setAttribute('role','img')
    surface.setAttribute('aria-label','Furnished four-room house and current wheelchair position')
    host.prepend(surface)
    this.scene.add(new T.HemisphereLight('#fff7e7','#b2b2a4',2.05))
    const sun=new T.DirectionalLight('#fff2d6',2.1)
    sun.position.set(-9,17,-7); sun.castShadow=true
    Object.assign(sun.shadow.camera,{left:-13,right:13,top:13,bottom:-13})
    sun.shadow.mapSize.set(2048,2048); sun.shadow.normalBias=.025; sun.shadow.bias=-.0002
    this.scene.add(sun)
    const house=new T.Group(); buildHouse(house); this.scene.add(house,this.chair,this.routeGroup)
    if(this.renderer instanceof T.WebGLRenderer) {
      const plane=new T.Mesh(new T.PlaneGeometry(65,65),new T.ShadowMaterial({opacity:.15}))
      plane.rotation.x=-Math.PI/2; plane.position.y=-.46; plane.receiveShadow=true; this.scene.add(plane)
    }
    for(const r of rooms) {
      const tile=new T.Mesh(new T.PlaneGeometry(6.86,4.44),new T.MeshBasicMaterial({color:'#75ae8b',transparent:true,opacity:.20,depthWrite:false}))
      tile.rotation.x=-Math.PI/2; tile.position.set(r.side==='left'?-3.52:3.52,.062,r.half==='upper'?-3.05:3.05)
      this.overlays.set(r.id,tile); this.scene.add(tile)
      const el=document.createElement('span'); el.className='room-tag'; el.textContent=r.name; host.append(el)
      this.labels.push({el,point:new T.Vector3(r.label[0],.16,r.label[1])})
    }
    this.ring=this.groundRing('#29755a',.5,.58)
    this.finishMarker=this.groundRing(green,.44,.54)
    this.finishMarker.visible=false
    this.choiceMarkers = [this.groundRing('#2879b7',.54,.65), this.groundRing('#d68929',.54,.65)]
    this.choiceMarkers.forEach(marker => marker.visible = false)
    const [x,z]=start.parking
    this.chair.position.set(x,.074,z); this.chair.rotation.y=start.heading
    new ResizeObserver(()=>this.resize()).observe(host)
    this.resize(); this.redraw()
  }
  private groundRing(color:string,inner:number,outer:number) {
    const ring=new T.Mesh(new T.RingGeometry(inner,outer,48),new T.MeshBasicMaterial({color,side:T.DoubleSide}))
    ring.rotation.x=-Math.PI/2; ring.position.y=.079; this.scene.add(ring); return ring
  }
  setPlan(plan:boolean) { this.plan=plan; this.resize() }
  private resize() {
    const w=this.host.clientWidth, h=this.host.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w,h)
    this.camera.up.set(0,1,0)
    if(this.plan) this.camera.position.set(0,23,.005)
    else this.camera.position.set(2.0,19,12.2)
    this.camera.lookAt(0,.12,0); this.camera.updateMatrixWorld()
    const width=Math.max(this.plan?15.55:16.75,(this.plan?12.3:12.75)*w/h)
    this.camera.left=-width/2; this.camera.right=width/2
    this.camera.top=width*h/w/2; this.camera.bottom=-this.camera.top
    this.camera.updateProjectionMatrix()
    for(const {el,point} of this.labels) {
      const p=point.clone().project(this.camera)
      el.style.left=((p.x+1)*50)+'%'; el.style.top=((1-p.y)*50)+'%'
    }
    this.redraw()
  }
  highlight(first: RoomId[], second: RoomId[], stops: Destination[] = []) {
    for (const [id,tile] of this.overlays) {
      tile.visible = first.includes(id) || second.includes(id)
      tile.material.color.set(first.includes(id) ? '#529cdb' : '#edac53')
      tile.material.opacity = .31
    }
    this.labels.forEach(({el},i) => {
      const id = rooms[i].id
      el.classList.toggle('first-choice', first.includes(id))
      el.classList.toggle('second-choice', second.includes(id))
    })
    this.choiceMarkers.forEach((marker,i) => {
      const stop = stops[i]
      marker.visible = !!stop
      if (stop) marker.position.set(stop.parking[0],.086,stop.parking[1])
    })
    this.redraw()
  }
  preview(points:Point[], target:Destination|null) {
    for(const old of [...this.routeGroup.children]) {
      this.routeGroup.remove(old)
      if(old instanceof T.Mesh) { old.geometry.dispose(); old.material.dispose() }
    }
    this.finishMarker.visible=!!target
    if(target) { const [x,z]=target.parking; this.finishMarker.position.set(x,.08,z) }
    for(let i=1;i<points.length;i++) {
      const [ax,az]=points[i-1], [bx,bz]=points[i]
      const line=new T.Mesh(new T.PlaneGeometry(.072,Math.hypot(bx-ax,bz-az)),new T.MeshBasicMaterial({color:green,side:T.DoubleSide}))
      line.rotation.order='YXZ'; line.rotation.x=-Math.PI/2; line.rotation.y=Math.atan2(bx-ax,bz-az)
      line.position.set((ax+bx)/2,.076,(az+bz)/2); this.routeGroup.add(line)
    }
    this.redraw()
  }
  drive(points:Point[],target:Destination,done:()=>void) {
    this.trip={points,index:1,target,done}; this.last=0; this.redraw()
  }
  private rotateTo(angle:number,dt:number) {
    const delta=Math.atan2(Math.sin(angle-this.chair.rotation.y),Math.cos(angle-this.chair.rotation.y))
    const step=3.8*dt
    this.chair.rotation.y+=T.MathUtils.clamp(delta,-step,step)
    return Math.abs(delta)<=step+.001
  }
  private advance(dt:number) {
    const trip=this.trip!
    if(trip.index>=trip.points.length) {
      if(this.rotateTo(trip.target.heading,dt)) { this.trip=null; trip.done() }
      return
    }
    const [x,z]=trip.points[trip.index], pos=this.chair.position, dx=x-pos.x,dz=z-pos.z
    const distance=Math.hypot(dx,dz)
    if(distance<.001) { trip.index++; return }
    if(!this.rotateTo(Math.atan2(dx,dz),dt)) return
    const fraction=Math.min(1,2.65*dt/distance)
    pos.x+=dx*fraction; pos.z+=dz*fraction
    if(fraction===1) trip.index++
  }
  private redraw() {
    this.dirty=true
    if(this.raf) return
    this.raf=requestAnimationFrame(this.frame)
  }
  private frame=(time:number)=>{
    this.raf=0
    if(this.trip) this.advance(this.last?Math.min(.09,(time-this.last)/1000):0)
    this.last=time
    this.ring.position.x=this.chair.position.x; this.ring.position.z=this.chair.position.z
    if(this.dirty || this.trip) this.renderer.render(this.scene,this.camera)
    this.dirty=false
    if(this.trip) this.redraw()
  }
}

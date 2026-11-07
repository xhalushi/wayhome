import test from 'node:test'
import assert from 'node:assert/strict'
import { Navigator, SelectionInput } from '../src/control.ts'
import { destinations, rooms, route } from '../src/home.ts'
import { Box3, Group } from 'three'
import { buildHouse } from '../src/model.ts'

function choose(nav, destination) {
  const room = rooms.find(r => r.id === destination.room)
  nav.select(room.half === 'upper' ? 0 : 1)
  nav.select(room.side === 'left' ? 0 : 1)
  const index = nav.options().findIndex(o => o.icon === destination.id)
  assert.ok(index >= 0)
  nav.select(index)
  assert.equal(nav.phase, 'confirm')
  assert.equal(nav.target, destination)
}

test('all eight destinations from all eight starting positions', () => {
  for (const from of destinations) for (const to of destinations) {
    const nav = new Navigator()
    nav.current = from
    choose(nav, to)
    nav.select(0)
    const points = route(from,to)
    if (from === to) {
      assert.equal(nav.phase, 'arrived')
      assert.deepEqual(points, [])
    } else {
      assert.equal(nav.phase, 'travel')
      assert.equal(nav.current, from)
      assert.deepEqual(points[0], from.parking)
      assert.deepEqual(points.at(-1), to.parking)
      assert.deepEqual(points, route(to,from).reverse())
      assert.ok(points.every(([x,z]) => x !== 0 || z !== 0))
      if (from.room===to.room) assert.equal(points.length,2)
      if (Math.sign(from.parking[0])===Math.sign(to.parking[0])) {
        assert.ok(points.every(([x])=>Math.sign(x)===Math.sign(from.parking[0])))
      }
      nav.arrive()
      assert.equal(nav.phase, 'arrived')
    }
    assert.equal(nav.current,to)
    nav.select(0)
    assert.equal(nav.phase,'half')
    assert.equal(nav.current,to)
    assert.equal(nav.target,null)
  }
})

test('a correction never moves the chair',()=>{
  const nav=new Navigator()
  choose(nav,destinations[5])
  nav.back(); assert.equal(nav.phase,'object')
  nav.back(); assert.equal(nav.phase,'side')
  nav.back(); assert.equal(nav.phase,'half')
  choose(nav,destinations[7]); nav.select(1)
  assert.equal(nav.phase,'half')
  assert.equal(nav.current.id,'tv')
})

test('each route leaves turning and travel clearance for the chair',()=>{
  const house = new Group()
  buildHouse(house)
  house.updateMatrixWorld(true)
  const obstacles = []
  house.traverse(mesh => {
    if (!mesh.isMesh) return
    const box = new Box3().setFromObject(mesh)
    if (box.max.y > .1) obstacles.push(box)
  })
  // The footplate extends furthest during a turn (radius just over 0.60).
  const radius = .605
  for (const from of destinations) for (const to of destinations) {
    const points = route(from,to)
    for (let i=1; i<points.length; i++) {
      const [ax,az] = points[i-1], [bx,bz] = points[i]
      const samples = Math.ceil(Math.hypot(bx-ax,bz-az)/.025)
      for (let j=0; j<=samples; j++) {
        const x=ax+(bx-ax)*j/samples, z=az+(bz-az)*j/samples
        for (const {min,max} of obstacles) {
          const dx=Math.max(min.x-x,0,x-max.x), dz=Math.max(min.z-z,0,z-max.z)
          assert.ok(dx*dx+dz*dz >= radius*radius, from.id+' to '+to.id+' near '+[x,z])
        }
      }
    }
  }
})

test('a tap or hold commits exactly once on release, including overlapping sources',()=>{
  const events=[]
  const input=new SelectionInput(index=>events.push(index))
  input.update('keyboard',true,0); input.update('keyboard',true,80)
  input.update('emotiv',true,120)
  assert.deepEqual(events,[])
  input.update('keyboard',false,170); input.update('emotiv',false,500)
  input.update('unicorn',true,600); input.update('unicorn',true,1100)
  input.update('unicorn',false,1250); input.update('unicorn',false,1251)
  assert.deepEqual(events,[0,1])
  input.update('emotiv',true,1300); input.disconnect('emotiv')
  input.update('emotiv',false,2400)
  input.update('keyboard',true,2500); input.cancelGesture()
  input.update('keyboard',false,2590)
  assert.deepEqual(events,[0,1])
})

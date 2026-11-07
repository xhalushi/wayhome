import './style.css'
import { Navigator, SelectionInput } from './control'
import { destinations as allStops, route, rooms, roomFor, type Destination } from './home'
import { HomeScene } from './scene'
import { icon } from './icons'
import { Headset } from './headset'
import { AlphaControl } from './alpha'

const app = document.querySelector<HTMLDivElement>('#app')!
app.innerHTML = `
  <header class="topbar"><div class="bar-inner">
    <div class="brand"><span class="logo">${icon('brand',25)}</span>Wayhome</div>
    <span class="brand-divider"></span><span class="brand-sub">Mobility simulator</span>
    <div class="bar-actions"><span class="input-badge" id="input-badge"><i></i>Alpha control</span>
    <button class="control-btn" id="headset-button">Headset</button>
    <button class="control-btn" id="controls">${icon('settings',16)} Controls</button></div>
  </div></header>
  <main><div class="page-heading"><div><h1>Home navigator</h1><p>Choose a destination and guide your wheelchair through the house.</p></div></div>
    <div class="workspace">
      <section class="panel house-panel" aria-labelledby="house-heading">
        <div class="panel-head"><h2 id="house-heading">${icon('house')}House overview</h2>
          <div class="view-switch" aria-label="Map view"><button id="doll" aria-pressed="true">${icon('cube',15)} 3D</button><button id="plan" aria-pressed="false">${icon('plan',15)} Plan</button></div>
        </div>
        <div id="scene"><span class="north" aria-label="Top of map">↑ <b>N</b></span></div>
        <div class="map-foot"><span><i class="legend-chair"></i>Wheelchair</span><span><i class="legend-first"></i>First choice</span><span><i class="legend-second"></i>Second choice</span></div>
      </section>
      <section class="panel chooser" aria-labelledby="dest-heading"><div class="panel-head"><h2 id="dest-heading">${icon('pin')}Destination</h2><button id="back" class="back" hidden>${icon('back',15)} Back</button></div>
        <div class="choose-body"><div class="step-label" id="step-label"></div><div class="step-track" aria-hidden="true"><i></i><i></i><i></i></div>
          <h3 id="prompt" aria-live="polite"></h3><p id="context"></p><div id="options"></div></div>
        <div id="headset-panel" hidden><div id="headset-status" role="status"></div><button id="enable-audio" class="back" hidden>Enable spoken cues</button></div>
        <div class="key-hint">${icon('keyboard',18)}<span id="key-text"></span></div>
      </section>
    </div>
    <section class="trip panel" aria-label="Trip overview"><div class="trip-title"><span class="trip-ico">${icon('route',22)}</span><h2>Trip overview</h2></div>
      <div class="stop"><small id="from-label">Current location</small><strong id="from"></strong></div>
      <span class="trip-line"></span><div class="stop"><small>Destination</small><strong id="to"></strong></div>
      <span id="trip-state" class="trip-state"></span></section>
  </main>
  <dialog id="headset-setup" aria-labelledby="headset-title"><div class="dialog-head"><h2 id="headset-title">Core-8 controls</h2></div>
    <label for="headset-method">Control method</label><select id="headset-method"><option value="alpha">Eyes closed · alpha switch</option><option value="gaze">Flashing gaze targets</option></select>
    <p id="alpha-guide">Keep the simulator’s EEG graph open and turn up the sound. Follow two rounds of eyes open (high tone) and closed (low tone). During navigation, close your eyes on the highlighted choice and reopen them for the next one.</p>
    <div id="gaze-guide" hidden>
    <p>Keep the EEG graph open. Follow the left, right and center prompts to measure your response, then repeat them to check the result.</p>
    <p><strong>Flashing lights can trigger seizures.</strong> Skip this mode if you have photosensitivity or a history of visually triggered seizures. Use a private display and press Esc to stop at any time.</p>
    <label for="gaze-rates">Pulse rates to calibrate</label><select id="gaze-rates"><option value="both">Compare 5 &amp; 7.5 Hz with 6 &amp; 8.5 Hz</option><option value="slow">Use only the slowest pair · 5 &amp; 7.5 Hz</option></select>
    <label for="gaze-channels">Electrodes to use</label><select id="gaze-channels"><option value="all">Full cap · use channels with usable signal</option><option value="rear">Rear three · PO7, POz, PO8</option></select>
    </div>
    <div class="setup-actions"><button id="cancel-headset" autofocus>Cancel</button><button id="start-headset">Start calibration</button></div></dialog>
  <dialog id="settings"><div class="dialog-head"><h2>Simulator controls</h2><button id="dismiss" aria-label="Close controls">${icon('close',18)}</button></div>
    <p>Tap <kbd>Space</kbd> for the blue choice. Hold it for the amber choice. Release to select, or click either choice directly.</p>
    <label for="hold-time">Hold time for the amber choice</label><select id="hold-time"><option value="400">0.4 seconds</option><option value="650" selected>0.65 seconds</option><option value="1000">1 second</option></select>
    <p>Use <kbd>Esc</kbd> to go back a step before travel.</p><button id="done">Done</button></dialog>`
const $ = <E extends HTMLElement=HTMLElement>(id:string) => document.getElementById(id) as E
const nav = new Navigator()
const scene = new HomeScene($('scene'),nav.current)
const dialog = $<HTMLDialogElement>('settings')
let paused=false, sameSpot=false
let lastPreview=''
let connecting=false
const headset = new Headset(()=>{
  connecting=false
  render()
}, index=>{
  $('input-badge').lastChild!.textContent='Core-8 input'
  select(index)
}, message=>{if ($('headset-status').textContent!==message) $('headset-status').textContent=message})
const alpha=new AlphaControl(render, index=>select(index,true), (message,index)=>{
  if($('headset-status').textContent!==message) $('headset-status').textContent=message
  $('options').querySelectorAll('.option').forEach((el,i)=>el.classList.toggle('alpha-current',i===index))
})
function stopHeadset(message='') {
  if(alpha.mode!=='off') alpha.stop(message)
  else headset.stop(message)
}

const prompts = {half:'Which half of the house?',side:'Which side?',object:'Where would you like to go?',confirm:'Ready to go?',travel:'On the way',arrived:'At your destination'}
function describe(d:Destination) { return rooms.find(r=>r.id===d.room)!.name+' · '+d.name }
function highlight() {
  if(nav.phase==='half') {
    const ids = (half: 'upper' | 'lower') => rooms.filter(r=>r.half===half).map(r=>r.id)
    scene.highlight(ids('upper'), ids('lower'))
  } else if(nav.phase==='side') scene.highlight([roomFor(nav.half,'left').id], [roomFor(nav.half,'right').id])
  else if(nav.phase==='object') scene.highlight([], [], allStops.filter(d=>d.room===roomFor(nav.half,nav.side).id))
  else scene.highlight([], [])
}
function render() {
  input.cancelGesture()
  const phase=nav.phase, selecting=['half','side','object'].includes(phase)
  const step=phase==='half'?1:phase==='side'?2:3
  $('step-label').textContent=selecting?'Step '+step+' of 3':({confirm:'Confirm trip',travel:'Trip in progress',arrived:'Trip complete'} as Record<string,string>)[phase]
  document.querySelectorAll('.step-track i').forEach((el,i)=>el.classList.toggle('filled',i<step))
  $('prompt').textContent=sameSpot && phase==='arrived'?'Already here':prompts[phase]
  const half=nav.half==='upper'?'Upper half':'Lower half'
  const side=nav.side==='left'?'left side':'right side'
  const contexts={
    half:'Choose the upper or lower pair of rooms.',side:half+' selected. Choose a room.',
    object:half+' · '+side+' · '+roomFor(nav.half,nav.side).name,
    confirm:nav.target?'Review your stop: '+describe(nav.target)+'.':'',
    travel:'Following the route to '+nav.target?.name+'.',
    arrived:sameSpot?'The wheelchair is already parked at this stop.':'Parked at '+nav.current.name+' in the '+rooms.find(r=>r.id===nav.current.room)!.name.toLowerCase()+'.'
  }
  $('context').textContent=contexts[phase]
  $('back').hidden=!['side','object','confirm'].includes(phase)
  const options=$('options'); options.replaceChildren()
  for(const [index,o] of nav.options().entries()) {
    const button=document.createElement('button'); button.className=index===0?'option first-choice':'option second-choice'
    button.innerHTML='<span class="option-icon">'+icon(o.icon,25)+'</span><span class="opt-copy"><strong>'+o.title+'</strong><small>'+o.detail+'</small></span><span class="gesture">'+(index===0?'Tap Space':'Hold Space')+'</span>'
    button.onclick=()=>select(index)
    if(phase==='arrived' && alpha.mode==='navigate') {
      button.disabled=true
      button.querySelector('small')!.textContent='Hold eyes closed for 4 seconds'
    }
    options.append(button)
  }
  if(phase==='travel') options.innerHTML='<div class="driving">'+icon('chair',42)+'<p>Moving to '+nav.target!.name+'</p></div>'
  const previewKey=phase+'-'+(nav.target?.id??'')
  if(lastPreview!==previewKey || phase==='half') {
    scene.preview(nav.target && (phase==='confirm'||phase==='travel')?route(nav.current,nav.target):[],nav.target)
    lastPreview=previewKey
  }
  highlight()
  $('from-label').textContent=phase==='travel'?'Departed from':'Current location'
  $('from').textContent=describe(nav.current); $('to').textContent=nav.target?describe(nav.target):'Choose a destination'
  $('to').classList.toggle('muted',!nav.target)
  const status=phase==='travel'?'Moving':phase==='confirm'?'Route preview':phase==='arrived'?'Arrived':'Parked'
  $('trip-state').innerHTML='<i></i>'+status
  $('key-text').textContent=phase==='arrived'?'Tap Space to choose another destination.':'Release Space to select. Hold for '+input.holdMs/1000+' s to choose amber.'
  document.querySelector<HTMLElement>('.key-hint')!.style.visibility=phase==='travel'?'hidden':'visible'
  const practice = headset.mode==='practice', results = headset.mode==='results'
  const active = headset.mode!=='off' || alpha.mode!=='off'
  document.querySelector('.workspace')!.classList.toggle('gaze-layout',headset.mode!=='off' && phase!=='travel')
  document.querySelector('.chooser')!.classList.toggle('alpha-mode',alpha.mode!=='off')
  if(practice || results) {
    const activity=headset.calibrating?'Calibration':'Validation'
    $('step-label').textContent=practice?activity+' · '+headset.pairLabel+' · '+(headset.trial+1)+' of 3':'Calibration results'
    $('prompt').textContent=practice?headset.prompt:headset.validated?'Gaze control is ready':'Calibration needs another try'
    const cueDetails=practice?'Keep your gaze in place until the instruction changes.':headset.hasProfile?'Selected '+headset.pairLabel+'. '+(headset.validated?'Both choices and rest passed.':'Repeat calibration or use Space.'):'The readings did not reliably separate the two targets from rest. Check contact, then retry or use Space.'
    $('context').textContent=cueDetails+' Using '+headset.channelLabel+'.'
    $('back').hidden=true
    options.replaceChildren()
    if(practice) {
      for(const [i,label] of ['Blue','Amber'].entries()) {
        const card=document.createElement('div')
        card.className='option '+(i===0?'first-choice':'second-choice')
        card.innerHTML='<span class="opt-copy"><strong>'+label+'</strong></span>'
        options.append(card)
      }
    } else {
      const list=document.createElement('ol')
      for(const [i,result] of headset.results.entries()) {
        const item=document.createElement('li')
        item.textContent=['Blue','Amber','Center rest'][i]+' — '+result
        list.append(item)
      }
      if(headset.results.length) options.append(list)
      const go=document.createElement('button'); go.className='control-btn'; go.textContent='Use gaze for navigation'
      if(headset.validated) { go.onclick=()=>headset.navigate(); options.append(go) }
      const retry=document.createElement('button'); retry.className='back'; retry.textContent='Repeat calibration'
      retry.onclick=openHeadset; options.append(retry)
    }
    $('key-text').textContent='Esc stops headset mode.'
  }
  const showingTargets=practice || (headset.mode==='navigate' && phase!=='travel')
  options.classList.toggle('gaze-options',showingTargets)
  if(showingTargets) options.querySelectorAll('.option').forEach(card=>{
    const marker=document.createElement('i'); marker.className='gaze-marker'
    marker.setAttribute('aria-hidden','true'); card.prepend(marker)
  })
  if(showingTargets) {
    const rest=document.createElement('span'); rest.className='gaze-rest'; rest.textContent='+'
    rest.setAttribute('aria-label','Center rest target'); options.append(rest)
  }
  if(alpha.mode==='learning'||alpha.mode==='connecting') {
    $('back').hidden=true; options.replaceChildren()
    $('step-label').textContent='Eyes-closed alpha switch'
    $('prompt').textContent=alpha.mode==='learning'?alpha.prompt:'Connecting to your headset'
    $('context').textContent='High tone means open. Low tone means closed.'
    $('key-text').textContent='Esc stops headset mode.'
  }
  $('headset-panel').hidden=!(active || connecting || headset.message || alpha.message)
  $('enable-audio').hidden=alpha.mode==='off' || !alpha.needsAudio
  $('headset-status').textContent=connecting?'Connecting to the local Core-8 reader…':alpha.message||headset.message
  $('headset-button').textContent=active || connecting?'Stop headset':'Headset'
  $<HTMLButtonElement>('headset-button').disabled=phase==='travel' && !active
  $('input-badge').lastChild!.textContent=alpha.mode!=='off'?'Alpha control':active?'Gaze control':'Keyboard input'
  headset.bindTargets()
  alpha.bind(nav.options().map(option=>option.title),phase==='arrived')
}
function select(index:number,fromAlpha=false) {
  if(nav.phase==='arrived' && alpha.mode==='navigate' && !fromAlpha) return
  if(paused || document.hidden || nav.phase==='travel' || headset.mode==='practice' || headset.mode==='results' || (alpha.mode!=='off' && alpha.mode!=='navigate')) return
  if(connecting) headset.stop()
  sameSpot=nav.phase==='confirm' && index===0 && nav.target?.id===nav.current.id
  nav.select(index); render()
  if((nav.phase as string)==='travel' && nav.target) {
    scene.drive(route(nav.current,nav.target),nav.target,()=>{nav.arrive(); render()})
  }
}
const input=new SelectionInput(index=>select(nav.phase==='arrived'?0:index))
type SwitchSource = 'emotiv'|'unicorn'
declare global { interface Window { wayhomeInput:{update:(source:SwitchSource,pressed:boolean)=>void; disconnect:(source:SwitchSource)=>void} } }
window.wayhomeInput={
  update(source,pressed) {
    if(!['emotiv','unicorn'].includes(source)||typeof pressed!=='boolean') return
    if(pressed && (paused || document.hidden || nav.phase==='travel')) return
    if(pressed) $('input-badge').lastChild!.textContent=source==='emotiv'?'Emotiv input':'Unicorn input'
    input.update(source,pressed)
  },
  disconnect(source) { input.disconnect(source); $('input-badge').lastChild!.textContent='Keyboard input' }
}
function goBack() { if(['side','object','confirm'].includes(nav.phase)) { nav.back(); render() } }
$('back').onclick=goBack
window.addEventListener('keydown',e=>{
  if(dialog.open || $<HTMLDialogElement>('headset-setup').open || e.altKey || e.ctrlKey || e.metaKey) return
  if(e.key==='Escape' && (headset.mode!=='off'||alpha.mode!=='off'||connecting)) { stopHeadset(); return }
  if(headset.mode==='practice'||headset.mode==='results'||(alpha.mode!=='off' && alpha.mode!=='navigate')) return
  if(e.code==='Space') {
    e.preventDefault()
    if(!e.repeat && nav.phase!=='travel') input.update('keyboard',true)
  }
  if(e.key==='Escape' && !e.repeat) goBack()
})
window.addEventListener('keyup',e=>{if(e.code==='Space') input.update('keyboard',false)})
function cancelPending() { input.cancelGesture(); input.disconnect('keyboard') }
function leaveScreen() {
  cancelPending()
  alpha.setAway(true)
  if(connecting || headset.mode!=='off') stopHeadset('Headset mode stopped. Open Headset to start again.')
}
window.addEventListener('blur',leaveScreen)
function resumeScreen() { if(!document.hidden && document.hasFocus() && !dialog.open) alpha.setAway(false) }
window.addEventListener('focus',resumeScreen)
document.addEventListener('visibilitychange',()=>{if(document.hidden) leaveScreen(); else resumeScreen()})
function setView(plan:boolean) {
  scene.setPlan(plan); $('doll').setAttribute('aria-pressed',String(!plan)); $('plan').setAttribute('aria-pressed',String(plan))
}
$('doll').onclick=()=>setView(false); $('plan').onclick=()=>setView(true)
$('controls').onclick=()=>{leaveScreen(); paused=true; dialog.showModal()}
$('done').onclick=$('dismiss').onclick=()=>dialog.close()
dialog.addEventListener('close',()=>{paused=false; resumeScreen()})
$<HTMLSelectElement>('hold-time').onchange=e=>{input.holdMs=Number((e.target as HTMLSelectElement).value); render()}
const setup=$<HTMLDialogElement>('headset-setup')
function openHeadset() {
  if(nav.phase==='travel') return
  alpha.message=''; stopHeadset(); cancelPending(); paused=true; setup.showModal()
}
$('headset-button').onclick=()=>{if(headset.mode!=='off'||alpha.mode!=='off'||connecting) stopHeadset(); else openHeadset()}
$('enable-audio').onclick=()=>alpha.enableAudio()
$('headset-method').onchange=()=>{
  const isAlpha=$<HTMLSelectElement>('headset-method').value==='alpha'
  $('alpha-guide').hidden=!isAlpha; $('gaze-guide').hidden=isAlpha
}
$('cancel-headset').onclick=()=>setup.close()
setup.addEventListener('close',()=>{paused=false})
$('start-headset').onclick=()=>{
  setup.close()
  if ($<HTMLSelectElement>('headset-method').value==='alpha') { void alpha.start(); return }
  connecting=true; render()
  void headset.connect($<HTMLSelectElement>('gaze-rates').value==='both', $<HTMLSelectElement>('gaze-channels').value==='all')
}
void alpha.start()

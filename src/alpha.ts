type Powers = Record<string, number>
type Profile = { channel: string; release: number; close: number }
const cues = ['Keep your eyes open', 'Close your eyes', 'Open your eyes again', 'Close your eyes again']

// Each block contains four non-overlapping one-second EEG measurements.
export function fitAlpha(blocks: Powers[][]): Profile | undefined {
  let best: Profile | undefined
  let bestGap = 0
  for (const channel of ['POz','PO7','PO8','Pz','Cz','C3','C4','Fz']) {
    if (blocks.length !== 4 || blocks.some(block => block.length < 4)) continue
    const values = blocks.map(block => block.map(sample => sample[channel]).sort((a,b)=>a-b))
    if (!values.every(block => block.every(Number.isFinite))) continue
    // Allow one unusually high open or low closed reading per block.
    const open = Math.max(values[0].at(-2)!, values[2].at(-2)!)
    const closed = Math.min(values[1][1], values[3][1])
    const gap = closed-open
    if (gap >= 3 && gap > bestGap) {
      best = {channel, release:open+gap*.3, close:open+gap*.7}
      bestGap = gap
    }
  }
  return best
}

export class AlphaControl {
  mode: 'off'|'connecting'|'learning'|'navigate' = 'off'
  message = ''
  private generation = 0
  private block = 0
  private blocks: Powers[][] = []
  private nextSample = 0
  private profile?: Profile
  private options: string[] = []
  private index = 0
  private armed = false
  private heldSince: number | null = null
  private switchAt = 0
  private acceptAfter = 0
  private audio?: AudioContext
  private recovering = false
  private cleanSince: number | null = null
  private away = false
  private arrived = false

  private redraw: ()=>void
  private choose: (index:number)=>void
  private show: (message:string, index:number)=>void
  constructor(redraw: ()=>void, choose: (index:number)=>void, show: (message:string, index:number)=>void) {
    this.redraw=redraw; this.choose=choose; this.show=show
  }
  get prompt() { return cues[this.block] }
  get channel() { return this.profile?.channel }
  get needsAudio() { return this.audio?.state==='suspended' }
  enableAudio() {
    if (this.audio) void this.audio.resume().then(()=>{
      if(this.mode==='learning') this.cue(this.prompt,this.block%2===0)
      this.redraw()
    }).catch(()=>{})
  }
  setAway(away: boolean) {
    this.away=away
    if(away && this.mode!=='off') {
      window.speechSynthesis?.cancel()
      this.pause('Input paused while the simulator is in the background.')
    }
  }
  private pause(reason:string) {
    this.recovering=true; this.cleanSince=null; this.armed=false; this.heldSince=null
    this.message=reason
    this.show(reason,-1)
  }

  private cue(words: string, high: boolean) {
    window.speechSynthesis?.cancel()
    if (this.audio?.state === 'running') {
      const tone=this.audio.createOscillator(), volume=this.audio.createGain()
      const now=this.audio.currentTime
      tone.frequency.value=high?660:330
      volume.gain.setValueAtTime(.06, now)
      volume.gain.exponentialRampToValueAtTime(.001,now+.15)
      tone.connect(volume); volume.connect(this.audio.destination)
      tone.start(now); tone.stop(now+.16)
    }
    if (window.speechSynthesis) window.speechSynthesis.speak(new SpeechSynthesisUtterance(words))
  }
  stop(message='') {
    this.generation++
    if (this.mode !== 'off') window.speechSynthesis?.cancel()
    if (this.audio) { void this.audio.close().catch(()=>{}); this.audio=undefined }
    this.mode='off'; this.message=message
    this.options=[]; this.profile=undefined
    this.redraw()
    if (message && !document.hidden && window.speechSynthesis)
      window.speechSynthesis.speak(new SpeechSynthesisUtterance('Alpha control stopped. Open your eyes.'))
  }
  start() {
    const session=++this.generation
    this.mode='connecting'; this.message='Connecting to the Core-8 reader…'
    this.blocks=cues.map(()=>[]); this.block=0; this.profile=undefined
    this.away=document.hidden; this.recovering=false; this.cleanSince=null
    if (window.AudioContext) {
      this.audio=new AudioContext()
      void this.audio.resume().catch(()=>{})
    }
    this.redraw()
    return this.poll(session)
  }
  private async poll(session:number) {
    let previous=-1, lastFresh=performance.now()
    while (session===this.generation) {
      try {
        const response=await fetch('http://127.0.0.1:8765/alpha',{cache:'no-store',signal:AbortSignal.timeout(1300)})
        if (!response.ok) throw Error('Restart the updated Core-8 reader to enable alpha control.')
        const data=await response.json()
        if (session!==this.generation) return
        const now=performance.now()
        const fresh=Number.isSafeInteger(data.sequence) && data.sequence!==previous
        const gap=data.sequence<previous || now-lastFresh>1200
        if(fresh) { previous=data.sequence; lastFresh=now }
        if (!this.away && !document.hidden) {
          if (data.state!=='ready' || gap || !data.powers ||
              (this.profile && !Number.isFinite(data.powers[this.profile.channel]))) {
            this.pause(data.state==='offline'?'Waiting for the Core-8 to send EEG…':'Waiting for a steady signal. Input will resume automatically.')
          } else if(fresh && this.recovering) {
            this.cleanSince??=now
            if(now-this.cleanSince>=1500) {
              this.recovering=false; this.message=''
              if(this.mode==='learning') { this.blocks[this.block]=[]; this.startBlock(data.sequence) }
              else if(this.mode==='navigate') this.bind(this.options,this.arrived)
              else this.observe(data.powers,data.sequence,now)
            }
          } else if(fresh) this.observe(data.powers,data.sequence,now)
        }
      } catch(error) {
        if(session!==this.generation) return
        this.pause(error instanceof Error && error.name==='Error'?error.message:'Waiting for the local Core-8 reader…')
      }
      await new Promise(resolve=>setTimeout(resolve,200))
    }
  }
  private startBlock(sequence:number) {
    this.mode='learning'
    this.nextSample=sequence+750 // Allow time to hear the cue, react and fill a fresh window.
    this.message='Round '+(this.block+1)+' of 4. Follow the cue until it changes.'
    this.redraw(); this.cue(this.prompt,this.block%2===0)
  }
  bind(options:string[],arrived:boolean) {
    this.arrived=arrived
    this.options=options; this.index=0
    if (this.mode!=='navigate') return
    this.armed=false; this.heldSince=null; this.acceptAfter=performance.now()+1000
    if(this.recovering || this.away) { this.show(this.message,-1); return }
    if (options.length) {
      const instruction=arrived?'Arrived. Open your eyes, then close them for four seconds to choose a new destination.':'Open your eyes for the next choice.'
      this.show(instruction,-1); this.cue(instruction,true)
    }
    else window.speechSynthesis?.cancel()
  }
  private offer(now:number) {
    this.armed=true; this.heldSince=null; this.acceptAfter=now+1000; this.switchAt=now+6500
    const instruction=this.arrived?'Hold eyes closed for 4 seconds for a new destination':this.options[this.index]
    this.show(this.arrived?instruction:'Close your eyes to select · '+instruction,this.index)
    this.cue(instruction,this.index===0)
  }
  private observe(powers:Powers, sequence:number, now:number) {
    if (this.mode==='connecting') { this.startBlock(sequence); return }
    if (this.mode==='learning') {
      if (sequence<this.nextSample) return
      this.blocks[this.block].push(powers); this.nextSample=sequence+250
      if (this.blocks[this.block].length<4) return
      if (++this.block<cues.length) { this.startBlock(sequence); return }
      this.profile=fitAlpha(this.blocks)
      if (!this.profile) {
        this.blocks=cues.map(()=>[]); this.block=0
        this.startBlock(sequence)
        this.message='Repeating calibration. Follow the cues and keep your head still.'
        this.show(this.message,-1)
        return
      }
      this.mode='navigate'; this.message='Measured on '+this.profile.channel+'.'
      this.redraw()
      return
    }
    if (this.mode!=='navigate' || !this.options.length || !this.profile) return
    const {channel, release, close}=this.profile
    const value=powers[channel]
    if (now<this.acceptAfter) return
    if (!this.armed) {
      this.heldSince=value<=release ? this.heldSince??now : null
      if (this.heldSince!==null && now-this.heldSince>=400) {
        this.offer(now)
      }
    } else {
      this.heldSince=value>=close ? this.heldSince??now : null
      if(this.arrived) {
        const remaining=this.heldSince===null?4:Math.max(0,Math.ceil((4000-now+this.heldSince)/1000))
        this.show('Hold eyes closed for a new destination · '+remaining+' s',this.index)
      }
      if (this.heldSince!==null && now-this.heldSince>=(this.arrived?4000:800)) {
        this.armed=false; this.heldSince=null
        this.choose(this.index)
        return
      }
    }
    if (!this.arrived && this.armed && now>=this.switchAt && this.heldSince===null && value<=release) {
      this.index=(this.index+1)%this.options.length; this.offer(now)
    }
  }
}

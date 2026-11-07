import { fitProfile, GazeGate, type CalibrationTrials, type Profile, type Scores } from './gaze'

type Mode = 'off' | 'practice' | 'results' | 'navigate'
const colors = ['Blue', 'Amber']
const trials = ['Look at the blue marker on the left', 'Look at the amber marker on the right', 'Rest your gaze on the center cross']
const pairs = {slow:[5,7.5], moderate:[6,8.5]} as const
type Pair = keyof typeof pairs
const reader = 'http://127.0.0.1:8765/scores'

export class Headset {
  mode: Mode = 'off'
  message = ''
  trial = 0
  results: string[] = []
  calibrating = false
  validated = false
  private pair: Pair = 'slow'
  private channels = 'rear'
  channelLabel = ''
  private candidates: Pair[] = []
  private best: {pair: Pair; profile: Profile} | null = null
  private samples: CalibrationTrials = [[],[],[]]
  private lastSample = 0
  private checks: boolean[] = []
  private gate = new GazeGate()
  private session = 0
  private epoch = 0
  private markers: HTMLElement[] = []
  private animation = 0
  private startTime = 0
  private lastFrame = 0
  private frameStart = 0
  private frameCount = 0
  private sequence = -1
  private lastFresh = 0
  private windowMs = 2000
  constructor(private draw: () => void, private choose: (index: number) => void,
              private status: (message: string) => void) {}

  get prompt() { return trials[this.trial] }
  get pairLabel() { return pairs[this.pair].join(' & ')+' Hz' }
  get hasProfile() { return this.best !== null }
  private async read() {
    const query = new URLSearchParams({pair: this.pair, channels: this.channels})
    const response = await fetch(reader+'?'+query, { cache: 'no-store', signal: AbortSignal.timeout(1200) })
    if (!response.ok) throw Error('Reader unavailable.')
    const packet = await response.json()
    if (packet.state !== 'ready') {
      if (packet.state === 'contact') {
        const issues = Array.isArray(packet.issues) ? packet.issues.join('; ') : ''
        throw Error('EEG is arriving. Check '+(issues || 'contact at PO7, POz and PO8')+'.')
      }
      throw Error(packet.state === 'offline'
        ? 'The reader is open but EEG is not arriving. Check the combined Core-8 graph.'
        : 'EEG is arriving. Wait two seconds for a full window, then try again.')
    }
    if (packet.windowMs !== 2000 || packet.frequencies?.join(',') !== pairs[this.pair].join(',') ||
        !Number.isSafeInteger(packet.sequence) || !Array.isArray(packet.scores) ||
        packet.scores.length !== 2 || !packet.scores.every((s: number)=>Number.isFinite(s) && s>=0 && s<=1.00001)) {
      throw Error('Unexpected reader data. Start the core8.py supplied with this simulator.')
    }
    if (!Array.isArray(packet.channels) || !packet.channels.length ||
        !packet.channels.every((label: string)=>['Fz','C3','Cz','C4','Pz','PO7','POz','PO8'].includes(label)) ||
        (this.channels !== 'auto' && this.channels !== 'rear' && packet.channels.join(',') !== this.channels)) {
      throw Error('Unexpected channel list. Restart the updated Core-8 reader.')
    }
    return packet as { sequence: number; scores: Scores; frequencies: number[]; windowMs: number; channels: string[] }
  }

  async connect(compareBoth: boolean, useFullCap: boolean) {
    this.pair = 'slow'
    this.channels = useFullCap ? 'auto' : 'rear'
    this.channelLabel = ''
    this.candidates = compareBoth ? ['moderate'] : []
    this.best = null
    this.calibrating = true
    this.validated = false
    this.samples = [[],[],[]]
    this.checks = []
    const session = ++this.session
    try {
      const data = await this.read()
      if (session !== this.session || document.hidden) return
      this.channels = data.channels.join(',')
      this.channelLabel = data.channels.join(', ')
      this.windowMs = data.windowMs
      this.sequence = data.sequence
      this.lastFresh = performance.now()
      this.mode = 'practice'
      this.results = []
      this.trial = 0
      this.message = ''
      this.draw()
      void this.poll(session)
    } catch (error) {
      if (session === this.session) this.stop(this.errorMessage(error))
    }
  }
  private errorMessage(error: unknown) {
    return error instanceof Error && error.name === 'Error' ? error.message
      : 'Core-8 reader unavailable. Start headset/core8.py on this computer and try again.'
  }
  stop(message = '') {
    this.session++
    this.mode = 'off'
    this.message = message
    this.draw()
  }
  navigate() {
    if (this.mode !== 'results' || !this.validated) return
    this.mode = 'navigate'
    this.draw()
  }
  // Called after every screen change, including a Space or pointer selection.
  bindTargets() {
    this.epoch++
    cancelAnimationFrame(this.animation)
    this.markers = []
    this.gate.reset(this.mode === 'navigate')
    if (this.mode !== 'practice' && this.mode !== 'navigate') return
    this.markers = Array.from(document.querySelectorAll<HTMLElement>('.gaze-marker'))
    if (!this.markers.length) return
    this.lastFrame = 0
    this.startTime = 0
    this.lastSample = 0
    this.frameStart = performance.now()
    this.frameCount = 0
    this.status('Checking display timing…')
    this.animation = requestAnimationFrame(this.frame)
  }
  private frame = (now: number) => {
    const elapsed = now - this.frameStart
    this.frameCount++
    if ((this.lastFrame && now-this.lastFrame > 200) || (elapsed >= 900 && this.frameCount*1000/elapsed < 48)) {
      this.stop('Display timing was interrupted. Use a 60 Hz or faster display and restart practice.')
      return
    }
    if (elapsed >= 900) {
      this.frameStart = now
      this.frameCount = 0
      if (!this.startTime) {
        this.startTime = now
        this.status(this.mode==='navigate'?'Rest your gaze on the center cross to arm the next choice.':'Reading the two visual responses…')
      }
    }
    this.lastFrame = now
    if (this.startTime) this.markers.forEach((marker,i) => {
      const phase = 2*Math.PI*pairs[this.pair][i]*(now-this.startTime)/1000
      marker.style.opacity = String(.65+.3*Math.cos(phase))
    })
    this.animation = requestAnimationFrame(this.frame)
  }

  private finishTrial(result: string, correct: boolean) {
    this.checks.push(correct)
    this.results.push(result)
    this.trial++
    if (this.trial === trials.length) {
      this.validated = this.checks.every(Boolean)
      this.mode = 'results'
    }
    this.draw()
  }
  private async poll(session: number) {
    while (session === this.session) {
      const epoch = this.epoch
      try {
        const data = await this.read()
        if (session !== this.session) return
        const now = performance.now()
        if (data.sequence < this.sequence || now-this.lastFresh > 950) throw Error('EEG stream interrupted. Reconnect to resume.')
        if (data.sequence !== this.sequence) {
          this.sequence = data.sequence
          this.lastFresh = now
          if (epoch === this.epoch && this.startTime && this.markers.length && now-this.startTime >= this.windowMs+250) {
            this.observe(data.scores, now, data.sequence)
          }
        }
      } catch (error) {
        if (session === this.session) this.stop(this.errorMessage(error))
        return
      }
      await new Promise(resolve=>setTimeout(resolve,200))
    }
  }
  private calibrate(scores: Scores, sequence: number) {
    if (this.lastSample && sequence-this.lastSample < 500) return
    this.lastSample = sequence
    const windows = this.samples[this.trial]
    windows.push(scores)
    this.status('Measuring your response · '+windows.length+' of 3 windows')
    if (windows.length < 3) return
    this.trial++
    if (this.trial === trials.length) {
      const profile = fitProfile(this.samples)
      if (profile && (!this.best || profile.quality > this.best.profile.quality)) {
        this.best = {pair:this.pair, profile}
      }
      this.trial = 0
      this.samples = [[],[],[]]
      const next = this.candidates.shift()
      if (next) this.pair = next
      else {
        this.calibrating = false
        if (this.best) {
          this.pair = this.best.pair
          this.gate.thresholds = this.best.profile.thresholds
          this.gate.release = this.best.profile.release
        } else this.mode = 'results'
      }
    }
    this.draw()
  }
  private observe(scores: Scores, now: number, sequence: number) {
    if (this.mode === 'practice' && this.calibrating) {
      this.calibrate(scores, sequence)
      return
    }
    const index = this.gate.observe(scores, now)
    const seconds = (now-this.startTime)/1000
    if (this.mode === 'practice') {
      this.status('Blue '+scores[0].toFixed(2)+' · Amber '+scores[1].toFixed(2)+' · '+Math.max(0,Math.ceil(8-seconds))+' s left')
      if (index !== null) {
        const correct = index===this.trial
        this.finishTrial((correct?'Correct':'Unexpected')+' · '+colors[index]+' at '+seconds.toFixed(1)+' s', correct)
      } else if (seconds >= 8) this.finishTrial(this.trial===2?'Correct · No selection':'Missed · No selection', this.trial===2)
    } else if (this.mode === 'navigate') {
      this.status(this.gate.waitingForRest?'Rest your gaze on the center cross to arm the next choice.':'Look at the marker beside your choice.')
      if (index !== null && index < this.markers.length) this.choose(index)
    }
  }
}

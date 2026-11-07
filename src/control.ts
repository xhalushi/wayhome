import { destinations, roomFor, type Half, type Side, type Destination } from './home.ts'

export type Phase = 'half' | 'side' | 'object' | 'confirm' | 'travel' | 'arrived'
export type Option = { title: string; detail: string; icon: string }
export class Navigator {
  phase: Phase = 'half'
  half: Half = 'upper'
  side: Side = 'left'
  current = destinations[0]
  target: Destination | null = null
  options(): Option[] {
    switch (this.phase) {
      case 'half': return [
        { title: 'Upper half', detail: 'Living room & kitchen', icon: 'upper' },
        { title: 'Lower half', detail: 'Bedroom & study', icon: 'lower' }
      ]
      case 'side': return (['left','right'] as const).map(side => ({
        title: side === 'left' ? 'Left side' : 'Right side', detail: roomFor(this.half,side).name, icon: side
      }))
      case 'object': return destinations.filter(d => d.room === roomFor(this.half,this.side).id)
        .map(d => ({ title: d.name, detail: roomFor(this.half,this.side).name, icon: d.id }))
      case 'confirm': return [
        { title: 'Go there', detail: this.target!.name, icon: 'go' },
        { title: 'Choose again', detail: 'Return to area selection', icon: 'reset' }
      ]
      case 'arrived': return [{ title: 'New destination', detail: 'Choose your next stop', icon: 'go' }]
      default: return []
    }
  }
  select(index: number) {
    if (index < 0 || index >= this.options().length) return
    switch (this.phase) {
      case 'half': this.half = index === 0 ? 'upper' : 'lower'; this.phase = 'side'; break
      case 'side': this.side = index === 0 ? 'left' : 'right'; this.phase = 'object'; break
      case 'object':
        this.target = destinations.filter(d => d.room === roomFor(this.half,this.side).id)[index]
        this.phase = 'confirm'; break
      case 'confirm':
        if (index === 1) this.restart()
        else this.phase = this.current.id === this.target!.id ? 'arrived' : 'travel'
        break
      case 'arrived': this.restart(); break
    }
  }
  arrive() {
    if (this.phase === 'travel' && this.target) {
      this.current = this.target
      this.phase = 'arrived'
    }
  }
  back() {
    if (this.phase === 'side') this.phase = 'half'
    else if (this.phase === 'object') this.phase = 'side'
    else if (this.phase === 'confirm') { this.target = null; this.phase = 'object' }
  }
  restart() { this.phase = 'half'; this.target = null }
}

// A headset adapter supplies the same press/neutral edges as a physical switch.
// Repeated active readings cannot advance through multiple choices.
export class SelectionInput {
  private held = new Set<string>()
  private gesture: { source: string; start: number } | null = null
  private onSelect: (index: number) => void
  holdMs = 650
  constructor(onSelect: (index: number) => void) { this.onSelect = onSelect }
  update(source: string, active: boolean, now = performance.now()) {
    if (active) {
      if (!this.held.size) this.gesture = { source, start: now }
      this.held.add(source)
      return
    }
    this.held.delete(source)
    if (this.gesture?.source !== source) return
    const index = now - this.gesture.start >= this.holdMs ? 1 : 0
    this.gesture = null
    this.onSelect(index)
  }
  cancelGesture() { this.gesture = null }
  disconnect(source: string) {
    this.held.delete(source)
    if (this.gesture?.source === source) this.cancelGesture()
  }
}

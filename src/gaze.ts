// Each observation comes from a new EEG window. Scores are correlations, not probabilities.
export type Scores = [number, number]
export type CalibrationTrials = [Scores[], Scores[], Scores[]]
export type Profile = { thresholds: Scores; release: Scores; quality: number }

// Compare the weakest intended response with the strongest off-target/rest response.
// Use independent two-second windows rather than treating overlapping polls as trials.
export function fitProfile([blue, amber, rest]: CalibrationTrials): Profile | null {
  if ([blue, amber, rest].some(trial => trial.length < 3)) return null
  const thresholds: Scores = [0, 0], release: Scores = [0, 0]
  let quality = 1
  for (const i of [0, 1]) {
    const [target, other] = i === 0 ? [blue, amber] : [amber, blue]
    const floor = Math.min(...target.map(scores=>scores[i]))
    const background = Math.max(...[...rest, ...other].map(scores=>scores[i]))
    const separation = floor - background
    const lead = Math.min(...target.map(scores=>scores[i]-scores[1-i]))
    if (separation < .08 || lead < .09) return null
    thresholds[i] = (floor+background)/2
    release[i] = Math.max(...rest.map(scores=>scores[i]))+.02
    quality = Math.min(quality, separation, lead)
  }
  return { thresholds, release, quality }
}
export class GazeGate {
  private armed = false
  private neutralSince: number | null = null
  private candidate: number | null = null
  private since = 0
  thresholds: Scores = [.38,.38]
  release: Scores = [.31,.31]

  reset(requireRelease = true) {
    this.armed = !requireRelease
    this.neutralSince = null
    this.candidate = null
  }
  get waitingForRest() { return !this.armed }
  observe(scores: Scores, now: number): number | null {
    const best = scores[0] >= scores[1] ? 0 : 1
    if (!this.armed) {
      if (scores.every((score,i)=>score < this.release[i])) {
        this.neutralSince ??= now
        if (now - this.neutralSince >= 450) this.armed = true
      } else this.neutralSince = null
      return null
    }
    if (scores[best] < this.thresholds[best] || scores[best] - scores[1-best] < .09) {
      this.candidate = null
      return null
    }
    if (this.candidate !== best) { this.candidate = best; this.since = now }
    if (now - this.since < 550) return null
    this.reset()
    return best
  }
}

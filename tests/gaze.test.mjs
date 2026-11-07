import test from 'node:test'
import assert from 'node:assert/strict'
import { fitProfile, GazeGate } from '../src/gaze.ts'

test('calibration learns different target thresholds and rejects indistinguishable signals', () => {
  const cues = [[[.5,.19],[.51,.18],[.55,.12]], [[.16,.71],[.19,.66],[.15,.75]], [[.2,.24],[.23,.21],[.24,.2]]]
  const profile=fitProfile(cues)
  assert.ok(profile)
  assert.ok(profile.thresholds[0]<profile.thresholds[1])
  assert.ok(profile.release[0]>.24 && profile.release[0]<profile.thresholds[0])
  assert.equal(fitProfile([cues[0],cues[1],cues[0]]),null)
  assert.equal(fitProfile([[],cues[1],cues[2]]),null)
})

test('one decision per sustained gaze, separated by rest on the new screen', () => {
  const gate = new GazeGate()
  const blue = [.65,.15], amber = [.18,.6], rest = [.18,.21]
  assert.equal(gate.observe(blue,0),null)
  gate.observe(rest,100); gate.observe(rest,600)
  assert.equal(gate.observe(blue,1000),null)
  assert.equal(gate.observe(blue,1550),0)
  assert.equal(gate.observe(amber,2250),null)
  gate.observe(rest,2550); gate.observe(rest,3100)
  gate.observe(amber,3400)
  assert.equal(gate.observe(amber,4100),1)
})

test('ambiguous windows and brief spikes cannot commit a choice', () => {
  const gate = new GazeGate()
  gate.reset(false)
  for(const [time,scores] of [[0,[.6,.2]],[550,[.59,.55]],[1200,[.2,.72]],[1400,[.1,.15]]]) {
    assert.equal(gate.observe(scores,time),null)
  }
})

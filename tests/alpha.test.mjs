import test from 'node:test'
import assert from 'node:assert/strict'
import { fitAlpha } from '../src/alpha.ts'

test('alpha calibration needs a repeatable rise on the same clean channel', () => {
  const block = value => Array.from({length:4},()=>({POz:value, Fz:20}))
  const good = [block(1),block(11),block(2),block(10)]
  const profile = fitAlpha(good)
  assert.equal(profile.channel,'POz')
  assert.ok(profile.release>2 && profile.release<profile.close && profile.close<10)
  assert.equal(fitAlpha([good[0],good[1],good[2],block(1)]),undefined)
  delete good[2][1].POz
  assert.equal(fitAlpha(good),undefined)
})

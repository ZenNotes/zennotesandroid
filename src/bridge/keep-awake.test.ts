import assert from 'node:assert/strict'
import { describe, it, type TestContext } from 'node:test'
import { loadMobileModule } from '../../tooling/load-mobile-module.ts'

const { createKeepAwake, keepAwakeDuringLongCloudWork, HOLD_AFTER_MS, MAX_HOLD_MS } =
  await loadMobileModule(['./src/bridge/keep-awake'])

function source(fails = false) {
  const calls: string[] = []
  return {
    calls,
    hold: async () => {
      calls.push('hold')
      if (fails) throw new Error('no plugin')
    },
    release: async () => {
      calls.push('release')
      if (fails) throw new Error('no plugin')
    }
  }
}

function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

function fakeTimers(t: TestContext): void {
  t.mock.timers.enable({ apis: ['setTimeout'] })
}

describe('keeping the screen on during a Cloud sync', () => {
  it('leaves a quick sync alone', async (t) => {
    fakeTimers(t)
    const native = source()
    const keep = createKeepAwake(native)
    assert.equal(await keep(async () => 'done'), 'done')
    t.mock.timers.tick(HOLD_AFTER_MS * 2)
    assert.deepEqual(native.calls, [])
  })

  it('holds the screen on once a sync runs a while, and lets go when it ends', async (t) => {
    fakeTimers(t)
    const native = source()
    const keep = createKeepAwake(native)
    const run = deferred()
    const syncing = keep(() => run.promise)
    t.mock.timers.tick(HOLD_AFTER_MS - 1)
    assert.deepEqual(native.calls, [])
    t.mock.timers.tick(1)
    assert.deepEqual(native.calls, ['hold'])
    run.resolve()
    await syncing
    assert.deepEqual(native.calls, ['hold', 'release'])
  })

  it('lets go when the sync fails, and passes the failure on', async (t) => {
    fakeTimers(t)
    const native = source()
    const keep = createKeepAwake(native)
    const run = deferred()
    const syncing = keep(() => run.promise)
    t.mock.timers.tick(HOLD_AFTER_MS)
    run.reject(new Error('offline'))
    await assert.rejects(syncing, /offline/)
    assert.deepEqual(native.calls, ['hold', 'release'])
  })

  it('shares one hold between overlapping runs, released after the last', async (t) => {
    fakeTimers(t)
    const native = source()
    const keep = createKeepAwake(native)
    const first = deferred()
    const second = deferred()
    const a = keep(() => first.promise)
    t.mock.timers.tick(HOLD_AFTER_MS)
    const b = keep(() => second.promise)
    t.mock.timers.tick(HOLD_AFTER_MS)
    first.resolve()
    await a
    assert.deepEqual(native.calls, ['hold'])
    second.resolve()
    await b
    assert.deepEqual(native.calls, ['hold', 'release'])
  })

  it('lets the screen sleep after the longest hold even if the sync never ends', async (t) => {
    fakeTimers(t)
    const native = source()
    const keep = createKeepAwake(native)
    const run = deferred()
    const syncing = keep(() => run.promise)
    t.mock.timers.tick(HOLD_AFTER_MS)
    t.mock.timers.tick(MAX_HOLD_MS)
    assert.deepEqual(native.calls, ['hold', 'release'])
    run.resolve()
    await syncing
    assert.deepEqual(native.calls, ['hold', 'release'])
  })

  it('still syncs when the plugin cannot answer', async (t) => {
    fakeTimers(t)
    const native = source(true)
    const keep = createKeepAwake(native)
    const run = deferred()
    const syncing = keep(() => run.promise)
    t.mock.timers.tick(HOLD_AFTER_MS)
    run.resolve()
    await syncing
    await settle()
    assert.deepEqual(native.calls, ['hold', 'release'])
  })
})

describe('the bridge wrapper', () => {
  it('runs sync and backup restore under the keep-awake and leaves the rest as they are', async () => {
    const kept: string[] = []
    const keep = <T>(work: () => Promise<T>): Promise<T> => {
      kept.push('run')
      return work()
    }
    const other = () => 'untouched'
    const bridge = keepAwakeDuringLongCloudWork({
      syncCloudVault: async () => ({ pulled: 3 }),
      restoreCloudBackup: async (id: string) => ({ restored: id }),
      other
    }, keep)
    assert.deepEqual(await bridge.syncCloudVault(), { pulled: 3 })
    assert.deepEqual(await bridge.restoreCloudBackup('b1'), { restored: 'b1' })
    assert.equal(bridge.other, other)
    assert.deepEqual(kept, ['run', 'run'])
  })
})

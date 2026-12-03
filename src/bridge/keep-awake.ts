/**
 * Keeps the screen on while a long Cloud sync runs (KeepAwakePlugin.java).
 *
 * The sync engine runs in this WebView. When the screen times out, the app
 * leaves the screen, background-sync.ts gives the run a few seconds to end,
 * and then Cloud requests stop: a first sync of a large vault stopped part
 * way, and people kept tapping the screen to keep it going. Holding the
 * screen on only while a sync runs keeps the run alive without asking
 * anyone to babysit it.
 *
 * Only syncs that last a while hold it: most runs end in well under a
 * second, and the shortest screen timeout Android offers is 15 seconds, so
 * waiting HOLD_AFTER_MS first changes nothing for them. A run that never
 * settles lets the screen sleep again after MAX_HOLD_MS, so a stuck request
 * cannot drain the battery. Best-effort: where the plugin cannot answer,
 * the sync runs exactly as it did before.
 */
import { registerPlugin } from '@capacitor/core'

export interface KeepAwakeSource {
  hold(): Promise<void>
  release(): Promise<void>
}

/** How long a sync runs before the screen is held on. */
export const HOLD_AFTER_MS = 2_000

/** The longest one hold lasts, whatever the sync is doing. */
export const MAX_HOLD_MS = 30 * 60_000

export type KeepAwakeWhile = <T>(work: () => Promise<T>) => Promise<T>

/** Runs work with the screen held on once it has run HOLD_AFTER_MS. Runs
 *  that overlap share one hold, released when the last one settles. */
export function createKeepAwake(source: KeepAwakeSource): KeepAwakeWhile {
  let running = 0
  let held = false
  let waiting: ReturnType<typeof setTimeout> | null = null
  let cap: ReturnType<typeof setTimeout> | null = null

  const hold = (): void => {
    waiting = null
    if (running === 0 || held) return
    held = true
    void source.hold().catch(() => {})
    cap = setTimeout(release, MAX_HOLD_MS)
  }

  const release = (): void => {
    if (waiting !== null) clearTimeout(waiting)
    if (cap !== null) clearTimeout(cap)
    waiting = null
    cap = null
    if (!held) return
    held = false
    void source.release().catch(() => {})
  }

  return async <T>(work: () => Promise<T>): Promise<T> => {
    running += 1
    if (!held && waiting === null && cap === null) waiting = setTimeout(hold, HOLD_AFTER_MS)
    try {
      return await work()
    } finally {
      running -= 1
      if (running === 0) release()
    }
  }
}

/** The Cloud operations that can run for minutes: a sync (a first one on a
 *  new device downloads the whole vault) and a backup restore (it writes
 *  the whole vault). The final sync on leaving the app runs through
 *  background-sync.ts, past this, since the screen is already off then. */
export interface LongCloudOperations {
  syncCloudVault(): Promise<unknown>
  restoreCloudBackup(backupId: string): Promise<unknown>
}

export function keepAwakeDuringLongCloudWork<B extends LongCloudOperations>(bridge: B, keep: KeepAwakeWhile): B {
  return {
    ...bridge,
    syncCloudVault: () => keep(() => bridge.syncCloudVault()),
    restoreCloudBackup: (backupId: string) => keep(() => bridge.restoreCloudBackup(backupId))
  }
}

export const nativeKeepAwake =registerPlugin<KeepAwakeSource>('KeepAwake')

/** The shell's one keep-awake, shared by every Cloud operation it wraps. */
export const whileKeepingAwake: KeepAwakeWhile = createKeepAwake(nativeKeepAwake)

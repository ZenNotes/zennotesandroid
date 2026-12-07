/**
 * The vault refresh sequence, shared between the app-foreground listener
 * (main.tsx) and the drawer's pull-to-refresh. Order matters: pull down
 * anything iCloud evicted/changed, offer shared captures (the share chooser
 * asks where each goes), then rescan so the UI catches up, then let cloud
 * sync run.
 */
import { requestCloudAutoSync } from '@zennotes/app-core/main'
import { activeVault } from '../bridge/mobile-bridge'
import { ensureDownloaded } from '../bridge/icloud'
import { noteVaultRefreshed } from './drawer-root-notice'
import { offerPendingShares } from './share-chooser'

export async function refreshVault(): Promise<void> {
  try {
    const v = activeVault()
    if (v.fs.isCloud && v.fs.rootUri) await ensureDownloaded(v.fs.rootUri, 15000)
  } catch {
    // no vault open yet
  }
  // Not awaited: it waits for the workspace, and the sheet's choices write
  // through app-core or rescan on their own.
  void offerPendingShares().catch(() => {})
  try {
    await activeVault().rescan()
  } catch {
    // no vault open yet
  }
  noteVaultRefreshed()
  // 'foreground' is an immediate-reason for the auto-sync engine — right for
  // both the app-foreground path and an explicit pull-to-refresh.
  requestCloudAutoSync('foreground')
}

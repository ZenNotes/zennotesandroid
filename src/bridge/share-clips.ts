/**
 * The bridge's `onClipRequested` channel, fed by the share chooser (#171).
 *
 * app-core already writes clips (`zennotes://daily`, `zennotes://new` with
 * append) in the window that shows the vault: into an open note through its
 * buffer, so a share landing in today's daily note while it is being edited
 * loses nothing, one clip at a time, with a toast that says where it went.
 * Desktop main feeds that from links; this shell feeds it from the share
 * sheet, so appending a share takes no shell-side copy of the daily-note
 * rules (folder, date format, template) or of the open-buffer handling.
 *
 * app-core subscribes once, when the app mounts, and holds a clip that
 * arrives before the workspace is restored until it is.
 */
import type { ClipApplyRequest } from '@zennotes/bridge-contract/clip'

type ClipListener = (request: ClipApplyRequest) => void

const listeners = new Set<ClipListener>()

export function onShareClipRequested(listener: ClipListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Hand a clip to app-core. False when nothing listens (the app is not mounted). */
export function sendShareClip(request: ClipApplyRequest): boolean {
  if (listeners.size === 0) return false
  for (const listener of listeners) listener(request)
  return true
}

/**
 * Where a share can go (#171), as app-core clip requests (bridge/share-clips.ts).
 *
 * An existing note is named the way a `zennotes://new?append` link names it:
 * its folder inside the notes area and its title, which app-core resolves
 * back to the note's file (ignoring case). Only notes in the notes area can
 * be named that way, so the picker offers those; Quick Notes, Archive and
 * Trash are not append targets.
 */
import type { ClipApplyRequest } from '@zennotes/bridge-contract/clip'
import type { ShellNote } from '@zennotes/app-core/shell'

/** Today's daily note, made from the vault's template when it is not there yet. */
export function dailyShareClip(text: string, vaultRoot: string | null): ClipApplyRequest {
  return { vaultRoot, action: 'daily', folder: '', name: null, text, position: 'append', silent: true }
}

/** The end of a note the picker offered. */
export function noteShareClip(
  note: Pick<ShellNote, 'directory' | 'title'>,
  text: string,
  vaultRoot: string | null
): ClipApplyRequest {
  return {
    vaultRoot,
    action: 'new',
    folder: note.directory,
    name: note.title,
    text,
    position: 'append',
    silent: true
  }
}

/** The notes a share can be added to, most recently changed first. */
export function shareTargetNotes(notes: readonly ShellNote[]): ShellNote[] {
  return notes
    .filter((note) => note.folder === 'inbox')
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

/** One line of the shared text for the sheet's header. */
export function sharePreview(body: string, max = 120): string {
  const line = (body.split('\n').find((l) => l.trim()) ?? '').trim()
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

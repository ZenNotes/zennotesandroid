/**
 * Where a share goes (#171). Text shared to ZenNotes from another app used
 * to become its own Quick Note, always; a link or a line that belongs in the
 * day's log then cluttered the notes list. Now the app asks: a new note (as
 * before), today's daily note, or the end of a note the user picks.
 *
 * MainActivity stashes each share natively (ShareInboxPlugin.java). This
 * drains the stash only once the workspace is up (vault open, store restored,
 * note index in), the same wait the widget links use, so the picker lists
 * the vault's notes and a capture is never taken out of the stash before
 * the sheet can show it. Appending goes through app-core's clip writer
 * (bridge/share-clips.ts), which owns the daily-note rules and the open
 * buffers and says where the text went in a toast.
 *
 * Dismissing the sheet without a choice (the backdrop, the handle, system
 * back) keeps the share as a new note, the behavior before #171: a share the
 * user meant to keep is never lost to a stray tap. Discard is the explicit
 * way to drop one.
 */
import React, { useEffect, useSyncExternalStore } from 'react'
import { Keyboard } from '@capacitor/keyboard'
import { getShellSnapshot, subscribeShell } from '@zennotes/app-core/shell'
import { getSettingsSnapshot } from '@zennotes/app-core/settings'
import { prompt } from '@zennotes/app-core/dialogs'
import {
  activeVault,
  drainPendingShares,
  isMobileNoteIndexReady,
  saveShareAsQuickNote
} from '../bridge/mobile-bridge'
import { sendShareClip } from '../bridge/share-clips'
import { closeNoteMenu } from './note-actions'
import { closeMobileSheet } from './sheet-state'
import { SheetHandle } from './SheetHandle'
import { reportActionError } from './workspace-context'
import { dailyShareClip, noteShareClip, sharePreview, shareTargetNotes } from './share-targets'

/** Past this a vault that never becomes ready (an abandoned onboarding) stops
 *  holding the shares back; the stash keeps them for the next foreground. */
const READY_TIMEOUT_MS = 20000
/** Let the shell's cold-launch landing settle before the sheet covers it. */
const LANDING_SETTLE_MS = 80

let queue: string[] = []
let offering = false
const subscribers = new Set<() => void>()

function notify(): void {
  for (const cb of subscribers) cb()
}

function useCurrentShare(): string | null {
  return useSyncExternalStore(
    (cb) => {
      subscribers.add(cb)
      return () => subscribers.delete(cb)
    },
    () => queue[0] ?? null
  )
}

function isReady(): boolean {
  const s = getShellSnapshot()
  return Boolean(s.vault) && s.workspaceRestored && isMobileNoteIndexReady()
}

function whenReady(): Promise<boolean> {
  if (isReady()) return Promise.resolve(true)
  return new Promise((resolve) => {
    const finish = (ready: boolean): void => {
      unsub()
      window.clearTimeout(deadline)
      resolve(ready)
    }
    const unsub = subscribeShell(() => {
      if (isReady()) finish(true)
    })
    const deadline = window.setTimeout(() => finish(false), READY_TIMEOUT_MS)
  })
}

/** Ask about every pending share, once the workspace can take them. Run at
 *  boot and on every foreground (refresh.ts). */
export async function offerPendingShares(): Promise<void> {
  if (offering) return
  offering = true
  try {
    if (!(await whenReady())) return
    const shares = await drainPendingShares()
    if (shares.length === 0) return
    await new Promise((resolve) => window.setTimeout(resolve, LANDING_SETTLE_MS))
    const wasIdle = queue.length === 0
    queue = [...queue, ...shares]
    if (wasIdle) showSheet()
    notify()
  } finally {
    offering = false
  }
}

function showSheet(): void {
  // Whatever chrome was up when the user left is in the way now, and the
  // keyboard would stay up under the sheet over a live editing session.
  closeMobileSheet()
  closeNoteMenu()
  ;(document.activeElement as HTMLElement | null)?.blur?.()
  void Keyboard.hide().catch(() => {})
}

function takeCurrent(): string | null {
  const body = queue[0] ?? null
  if (body === null) return null
  queue = queue.slice(1)
  notify()
  return body
}

/** Put a share back in front, after the note picker was cancelled. */
function returnToFront(body: string): void {
  queue = [body, ...queue]
  showSheet()
  notify()
}

const vaultRoot = (): string | null => getShellSnapshot().vault?.root ?? null

async function saveAsNewNote(body: string): Promise<void> {
  try {
    await saveShareAsQuickNote(body)
    // Written straight to the vault, beside app-core's own writes: rescan so
    // Quick Notes lists it now rather than on the next foreground.
    await activeVault().rescan()
  } catch (err) {
    reportActionError(err)
  }
}

function clipOrSave(body: string, request: Parameters<typeof sendShareClip>[0]): void {
  if (!sendShareClip(request)) void saveAsNewNote(body)
}

async function pickNoteFor(body: string): Promise<void> {
  const notes = shareTargetNotes(getShellSnapshot().notes)
  const byPath = new Map(notes.map((note) => [note.path, note]))
  const path = await prompt({
    title: 'Add to a note',
    placeholder: 'Search notes',
    okLabel: 'Add',
    autoHighlightFirst: true,
    suggestions: notes.map((note) => ({
      value: note.path,
      label: note.title,
      detail: note.directory || undefined
    })),
    validate: (value) => (byPath.has(value) ? null : 'Pick a note from the list.')
  })
  const note = path === null ? undefined : byPath.get(path)
  if (!note) {
    returnToFront(body)
    return
  }
  clipOrSave(body, noteShareClip(note, body, vaultRoot()))
}

interface ChoiceRow {
  label: string
  icon: string
  danger?: boolean
  run: (body: string) => void
}

const D = {
  note: 'M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8zM14 3v5h5M12 11v6M9 14h6',
  day: 'M8 3v3M16 3v3M4 8h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1zM8 12h3v3H8z',
  append: 'M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8zM14 3v5h5M9 13h6M9 17h4',
  discard: 'M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6'
}

function Icon({ d }: { d: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  )
}

function choiceRows(dailyNotesEnabled: boolean): ChoiceRow[] {
  const rows: ChoiceRow[] = [{ label: 'New note', icon: D.note, run: (body) => void saveAsNewNote(body) }]
  // With daily notes off there is no today's note to add to; app-core would
  // only answer the clip with an error toast, and the share would be gone.
  if (dailyNotesEnabled) {
    rows.push({
      label: "Today's daily note",
      icon: D.day,
      run: (body) => clipOrSave(body, dailyShareClip(body, vaultRoot()))
    })
  }
  rows.push(
    { label: 'Add to a note…', icon: D.append, run: (body) => void pickNoteFor(body) },
    { label: 'Discard', icon: D.discard, danger: true, run: () => {} }
  )
  return rows
}

function choose(row: ChoiceRow): void {
  const body = takeCurrent()
  if (body !== null) row.run(body)
}

/** Dismissed without a choice: keep the share as a new note (see the header). */
function dismiss(): void {
  const body = takeCurrent()
  if (body !== null) void saveAsNewNote(body)
}

/** Mounted once by the shell root; renders nothing until a share arrives. */
export function ShareChooserSheet(): React.JSX.Element | null {
  const body = useCurrentShare()
  useEffect(() => {
    if (body === null) return
    const onBack = (e: Event): void => {
      dismiss()
      e.preventDefault()
    }
    window.addEventListener('zn:android-back', onBack)
    return () => window.removeEventListener('zn:android-back', onBack)
  }, [body])
  if (body === null) return null
  const rows = choiceRows(getSettingsSnapshot().dailyNotesEnabled)
  return (
    <>
      <div className="zn-mobile-sheet-backdrop" onClick={dismiss} role="presentation" />
      {/* data-ctx-menu: app-core's overlay marker, as on the note sheet, so
          its focus heal and list shortcuts stay out from under this sheet. */}
      <div className="zn-mobile-sheet" role="menu" aria-label="Save shared text" data-ctx-menu="">
        <SheetHandle onDismiss={dismiss} />
        <div className="zn-mobile-sheet-title zn-truncate">{sharePreview(body)}</div>
        <div className="zn-mobile-sheet-scroll">
          <div className="zn-mobile-sheet-group">
            {rows.map((row) => (
              <button
                key={row.label}
                type="button"
                className={`zn-mobile-sheet-row${row.danger ? ' zn-danger' : ''}`}
                onClick={() => choose(row)}
              >
                <Icon d={row.icon} />
                {row.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}

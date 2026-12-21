/**
 * Mobile-only chrome layered over the shared app-core UI (spec 07): bottom
 * navigation (capture is the hero action), an iOS-style action sheet that
 * reuses the shared command registry, drawer behavior for the sidebar, and a
 * "mobilizer" that turns the desktop two-pane Settings dialog into a paged
 * full-screen flow. Rendered into its own React root so app-core stays
 * untouched; state is driven through the shared Zustand store.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { App as CapApp } from '@capacitor/app'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { Keyboard } from '@capacitor/keyboard'
import { Capacitor } from '@capacitor/core'
import { getShellSnapshot, useShellSnapshot, subscribeShell, getAdjacentNotePath,
  getTagPresenceSnapshot, subscribeTagPresence } from '@zennotes/app-core/shell'
import { getBrowseSnapshot, useBrowseSnapshot, requestCreateBrowseFolder, requestRenameBrowseDatabase,
  requestMoveBrowseDirectory, requestDeleteBrowseDirectory, type BrowseActionHost } from '@zennotes/app-core/browse'
import { getWorkspaceSnapshot, useWorkspaceSnapshot, subscribeWorkspace, readPersistedHomeState,
  configureWorkspacePresentation, pickLocalVault, openLocalVault, connectRemoteProfile, refreshRemoteProfiles } from '@zennotes/app-core/workspace'
import { getSettingsSnapshot, useSettingsSnapshot, subscribeSettings, setSettingsVisible, setEditorFontSize,
  showSettingsPage } from '@zennotes/app-core/settings'
import { DateCalendar } from '@zennotes/app-core/calendar'
import { CLOSE_CALENDAR_SHEET_EVENT, SHOW_CALENDAR_EVENT, requestCalendar, type CalendarRequest } from './calendar-request'
import { weekStep } from './calendar-week'
import { sendEscape } from './back-escape'
import { useEditorPresentation, setEditorMode, hasEditorSelection, runEditorCommand } from '@zennotes/app-core/editor'
import { getTasksSnapshot, moveTaskToColumn, type KanbanGroupBy } from '@zennotes/app-core/tasks'
import { runAppCommand, showCommandPalette, showSearch, showTemplates, showOutline } from '@zennotes/app-core/commands'
import { openAppPage, openNote, openWikilink, openTodayDailyNote } from '@zennotes/app-core/navigation'
import { requestTrashNote } from '@zennotes/app-core/notes'
import { MobileEditorToolbar } from './EditorToolbar'
import { captureMobileWorkspace, reportActionError } from './workspace-context'
import { MobileDrawer } from './MobileDrawer'
import { isDrawerOpen, setDrawerOpen, useDrawerOpen } from './drawer-state'
import { setLeftEdgeClaimed } from '../bridge/edge-swipe'
import { goHome } from './nav'
import { installNoteRowGestures, NOTE_ROW_SELECTOR } from './note-row-gestures'
import { NoteActionSheet } from './note-actions'
import { ShareChooserSheet } from './share-chooser'
import { installEditorKeyboardScroll } from './editor-keyboard-scroll'
import { installFieldKeyboardReveal } from './field-keyboard-reveal'
import { installEditorNativeTyping } from './editor-native-typing'
import { installWikilinkTouchNavigation } from './wikilink-touch'
import { SheetHandle } from './SheetHandle'
import { installImagePaste } from './image-paste'
import { createRestoreLanding, getStartScreen, setStartScreen, type StartScreen } from './start-screen'
import { useYouTubeLiteEmbeds } from './youtube-embed-shim'
import { VaultsSheet, promptNewVault } from './MobileDrawer'
import {
  activeVault,
  isMobileNoteIndexReady,
  listSwitchableVaults,
  type MobileVaultEntry
} from '../bridge/mobile-bridge'
import {
  closeMobileSheet,
  isMobileSheetOpen,
  openMobileSheet,
  useMobileSheet
} from './sheet-state'
import { useAtlasTouchGestures } from './atlas-touch-shim'
import { WELCOME_PENDING_KEY, FAB_HINT_KEY } from './Onboarding'
import { WELCOME_NOTE_PATH } from '@zennotes/portable-vault/welcome-note'
import ensoUrl from '../assets/enso.png'
import { getStoragePref } from '../bridge/icloud'
import { backgroundSyncEnabled, setBackgroundSyncEnabled } from '../bridge/background-sync'
import { getPinnedNotes, loadPins } from './pins'
import { holdLanding, installReadOpenGuard, openToRead } from './read-open'
import { LANDING_HOLD_CAP_MS } from './landing-hold'
import { installPaletteHiddenRowGuard } from './palette-hidden-rows'
import { pullMayStart, scrollChainOf } from './pull-down'
import { hideSettingsSearchResults, hideSettingsSectionRows, syncNoMatchesState } from './settings-sections'
import { placeVaultSettingsIsland, vaultSettingsAccessForLayout } from './vault-settings-access'
import { getLayoutMode, isPhoneViewport, setLayoutMode, type LayoutMode } from '../viewport'
import {
  applySystemBarsPreference,
  getSystemBarsMode,
  setSystemBarsMode,
  type SystemBarsMode
} from './fullscreen'
import {
  getGesturePrefs,
  setGesturePrefs,
  type GesturePrefs,
  type PullAction,
  type SwipeAction
} from './gestures'

/**
 * Phone-only behaviours gate on this. Smallest-side based, so rotating a phone
 * into landscape no longer disables the whole mobile shell (issue #12).
 */
function isPhoneWidth(): boolean {
  return isPhoneViewport()
}

/** Run a command from the shared registry by id (same path the palette uses). */
function runCommand(id: string): void {
  void runAppCommand(id).catch(reportActionError)
}

/** Back through history lands on a note that is already there, to be read:
 *  the keyboard stays down, as for the palette's Go Back (core 2.79). Both
 *  the header chevron and Android's system Back go this way. */
function goBackToRead(): void {
  void openToRead(() => runAppCommand('nav.back')).catch(reportActionError)
}

function Icon({ d, filled }: { d: string; filled?: boolean }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  )
}

const ICONS = {
  sidebar: 'M3 5.5h18M3 12h18M3 18.5h12',
  back: 'M14.5 5l-7 7 7 7',
  capture: 'M12 5v14M5 12h14',
  // The drawer's Quick Notes and Tasks faces, so a create reads as its home.
  quick: 'M13 2L4.5 12.5H11L10 22l8.5-10.5H12L13 2',
  oneLine: 'M7 4h10a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M9 12h6',
  task: 'M9 11l3 3L22 4M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11',
  search: 'M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z',
  more: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
  palette: 'M4 5h16M4 10h16M4 15h10M4 20h6',
  cloud: 'M17.5 19a4.5 4.5 0 001.03-8.88 6 6 0 00-11.77 1.13A3.75 3.75 0 007.25 19h10.25z',
  server:
    'M4 4h16a1 1 0 011 1v4a1 1 0 01-1 1H4a1 1 0 01-1-1V5a1 1 0 011-1zM4 14h16a1 1 0 011 1v4a1 1 0 01-1 1H4a1 1 0 01-1-1v-4a1 1 0 011-1zM7 7h.01M7 17h.01',
  folder: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7z',
  calendar:
    'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z',
  note: 'M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9l-6-6zM14 3v6h6',
  template: 'M4 4h16v16H4zM4 9h16M9 9v11',
  database: 'M12 8c4.97 0 9-1.34 9-3s-4.03-3-9-3-9 1.34-9 3 4.03 3 9 3zM3 5v14c0 1.66 4.03 3 9 3s9-1.34 9-3V5M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3',
  folderPlus: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V7zM12 11v6M9 14h6',
  tabs: 'M4 6h16M4 6v12h16V6M9 6v12',
  outline: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  rename: 'M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z',
  star: 'M12 3l2.7 6.2 6.8.6-5.1 4.5 1.5 6.7L12 17.5 6.1 21l1.5-6.7L2.5 9.8l6.8-.6z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7zM12 15a3 3 0 100-6 3 3 0 000 6z',
  move: 'M5 8V6a2 2 0 012-2h3l2 2h7a2 2 0 012 2v10a2 2 0 01-2 2H7a2 2 0 01-2-2v-4M2 13h9m0 0l-3-3m3 3l-3 3',
  link: 'M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71',
  archive: 'M21 8v13H3V8M1 3h22v5H1zM10 12h4',
  trash: 'M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6M10 11v6M14 11v6',
  settings:
    'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33h0a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51h0a1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82v0a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z',
  textSearch: 'M21 21l-4.35-4.35M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0zM8 9h5M8 12h3'
}

interface SheetRow {
  id: string
  label: string
  icon: string
  danger?: boolean
}

const RESTORE_ICON = 'M3 9l4-4m-4 4l4 4M3 9h13a5 5 0 015 5v0a5 5 0 01-5 5H9'

function noteRowsFor(folder: string | null, favorite: boolean): SheetRow[] {
  const base: SheetRow[] = [
    { id: 'nav.outline', label: 'Outline', icon: ICONS.outline },
    { id: 'note.rename', label: 'Rename', icon: ICONS.rename },
    { id: 'note.move', label: 'Move to…', icon: ICONS.move },
    { id: 'note.copy-wikilink', label: 'Copy wikilink', icon: ICONS.link }
  ]
  // Favorites are the vault's list (vault.json), the section Home and the
  // desktop sidebar show; the palette command behind this row refuses
  // trashed notes, so the row hides with it. (#810)
  if (folder !== 'trash') {
    base.push({
      id: 'note.favorite',
      label: favorite ? 'Remove from Favorites' : 'Add to Favorites',
      icon: ICONS.star
    })
  }
  if (folder === 'archive') {
    base.push({ id: 'note.unarchive', label: 'Unarchive', icon: RESTORE_ICON })
  } else if (folder === 'trash') {
    base.push({ id: 'note.restore', label: 'Restore', icon: RESTORE_ICON })
  } else {
    base.push({ id: 'note.archive', label: 'Archive', icon: ICONS.archive })
  }
  if (folder !== 'trash') {
    base.push({ id: 'note.trash', label: 'Delete', icon: ICONS.trash, danger: true })
  }
  return base
}

const APP_ROWS: SheetRow[] = [
  // Trimmed for mobile (Adib: "not all is needed"). Removed from here:
  //  - "Open notes" — app-core's buffer/tab switcher; a desktop tabs concept
  //    that dumped raw zen:// buffers, all flagged HIDDEN, on phones.
  //  - "Open folder as vault…" — a rare setup action, and it already lives in
  //    Settings → Vault → Location.
  // "All commands…" was trimmed too, then restored in 1.1 (Adib): it is the
  // only touch path to palette-only features (Assets view, Help, daily
  // rollover, connections/comments panels) and keeps future desktop-parity
  // commands reachable without redesigning this sheet each release.
  { id: 'nav.search-text', label: 'Search in all notes', icon: ICONS.textSearch },
  { id: 'zn.palette', label: 'All commands…', icon: ICONS.palette },
  // One vault entry (1.1): "iCloud Sync" and "Remote Vault" both folded into
  // the Vaults manager — per-vault Move to iCloud and the Remote section.
  { id: 'zn.vaults', label: 'Vaults', icon: ICONS.cloud },
  { id: 'app.settings', label: 'Settings', icon: ICONS.settings }
]

function ActionSheet({ onClose }: { onClose: () => void }): React.JSX.Element {
  const shell = useShellSnapshot()
  const { selectedPath, workspaceMode } = shell
  const hasNote = !!shell.selectedNote
  const noteFolder = shell.selectedNote?.folder ?? null
  const { calendarAvailable } = useSettingsSnapshot()
  const database = getBrowseSnapshot().databases.find(row => row.path === selectedPath)
  const dbFormDir = database?.directory ?? null
  const dbTitle = database?.title ?? null
  const title = shell.selectedNote?.title ?? 'ZenNotes'
  const workspace = useWorkspaceSnapshot()
  const host = useMemo(() => captureMobileWorkspace(), [shell.vault, workspaceMode, workspace.generation, workspace.transitioning])
  // The open database gets the same Rename / Move / Delete set as its Browse
  // row (#77): core keeps the .base suffix on rename and carries the open tab
  // along on a move, so the grid stays on screen under its new name or path.
  const runDatabaseAction = (
    action: (host: BrowseActionHost, directory: string) => Promise<unknown>
  ): void => {
    if (!dbFormDir) return
    onClose()
    window.setTimeout(() => {
      void action(host, dbFormDir).catch(reportActionError)
    }, 30)
  }

  const run = (id: string): void => {
    onClose()
    // Let the sheet unmount before the command opens palettes/prompts, so
    // focus lands in the right place.
    window.setTimeout(() => {
      if (id === 'zn.palette') {
        showCommandPalette()
        return
      }
      if (id === 'zn.vaults') {
        openMobileSheet('vaults')
        return
      }
      if (id === 'zn.pickfolder') {
        void pickLocalVault()
        return
      }
      if (!host.isCurrent()) return
      if (id === 'note.trash') {
        if (selectedPath) void requestTrashNote(host, selectedPath).catch(reportActionError)
        return
      }
      runCommand(id)
    }, 30)
  }

  return (
    <>
      <div className="zn-mobile-sheet-backdrop" onClick={onClose} role="presentation" />
      <div className="zn-mobile-sheet" role="menu" aria-label="Note actions">
        <SheetHandle onDismiss={onClose} />
        <div className="zn-mobile-sheet-title">{dbTitle ?? title}</div>
        {hasNote && (
          <div className="zn-mobile-seg" role="group" aria-label="View mode">
            <button type="button" onClick={() => run('view.mode.edit')}>
              Edit
            </button>
            <button type="button" onClick={() => run('view.mode.preview')}>
              Read
            </button>
          </div>
        )}
        <div className="zn-mobile-sheet-scroll">
          {hasNote && calendarAvailable && (
            <div className="zn-mobile-sheet-group">
              <button
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => {
                  onClose()
                  window.setTimeout(showCalendar, 30)
                }}
              >
                <Icon d={ICONS.calendar} />
                Calendar
              </button>
            </div>
          )}
          {dbFormDir && (
            <div className="zn-mobile-sheet-group">
              <button
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => runDatabaseAction(requestRenameBrowseDatabase)}
              >
                <Icon d={ICONS.rename} />
                Rename
              </button>
              <button
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => runDatabaseAction(requestMoveBrowseDirectory)}
              >
                <Icon d={ICONS.move} />
                Move to…
              </button>
              <button
                type="button"
                className="zn-mobile-sheet-row zn-danger"
                onClick={() => runDatabaseAction(requestDeleteBrowseDirectory)}
              >
                <Icon d={ICONS.trash} />
                Delete
              </button>
            </div>
          )}
          {hasNote && (
            <div className="zn-mobile-sheet-group">
              {noteRowsFor(noteFolder, !!selectedPath && shell.favorites.includes(selectedPath)).map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className={`zn-mobile-sheet-row${row.danger ? ' zn-danger' : ''}`}
                  onClick={() => run(row.id)}
                >
                  <Icon d={row.icon} />
                  {row.label}
                </button>
              ))}
            </div>
          )}
          <div className="zn-mobile-sheet-group">
            {APP_ROWS.map((row) => (
              <button
                key={row.id}
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => run(row.id)}
              >
                <Icon d={row.icon} />
                {row.label}
                {row.id === 'zn.vaults' && workspaceMode === 'remote' && (
                  <span className="zn-mobile-sheet-row-detail">Remote</span>
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}

/**
 * The ⊕ create sheet: desktop's create menu (New note / template / database
 * / Kanban / folder) minus drawing (view-only on phones), with quick capture
 * as the hero first row and New task beside New note (#101). Daily note
 * rides along when enabled: the home screen's quick-action chips are hidden
 * on phones, so this is its one-tap home.
 */
function CreateSheet({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { dailyNotesEnabled: dailyEnabled, oneLineEnabled } = useSettingsSnapshot()
  const run = (fn: () => unknown): void => {
    onClose()
    window.setTimeout(() => void fn(), 30)
  }

  const newFolder = async (): Promise<void> => {
    await requestCreateBrowseFolder(captureMobileWorkspace(), '').catch(reportActionError)
  }

  return (
    <>
      <div className="zn-mobile-sheet-backdrop" onClick={onClose} role="presentation" />
      <div className="zn-mobile-sheet" role="menu" aria-label="Create">
        <SheetHandle onDismiss={onClose} />
        <div className="zn-mobile-sheet-title">Create</div>
        <div className="zn-mobile-sheet-scroll">
          <div className="zn-mobile-sheet-group">
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => runCommand('note.new.quick'))}
            >
              <Icon d={ICONS.quick} />
              Quick note
            </button>
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => runCommand('note.new.inbox'))}
            >
              <Icon d={ICONS.note} />
              New note
            </button>
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => runCommand('task.new'))}
            >
              <Icon d={ICONS.task} />
              New task
            </button>
            {dailyEnabled && (
              <button
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => run(() => openTodayDailyNote())}
              >
                <Icon d={ICONS.calendar} />
                Daily note
              </button>
            )}
            {oneLineEnabled && (
              <button
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => run(() => openAppPage('one-line'))}
              >
                <Icon d={ICONS.oneLine} />
                New line
              </button>
            )}
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => showTemplates())}
            >
              <Icon d={ICONS.template} />
              New from template
            </button>
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => runCommand('database.new'))}
            >
              <Icon d={ICONS.database} />
              New database
            </button>
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => runCommand('database.new.kanban'))}
            >
              <Icon d={ICONS.tabs} />
              New Kanban
            </button>
            <button
              type="button"
              className="zn-mobile-sheet-row"
              onClick={() => run(() => newFolder())}
            >
              <Icon d={ICONS.folderPlus} />
              New folder
            </button>
          </div>
        </div>
      </div>
    </>
  )
}

/**
 * Open the Calendar. A phone has no room beside a note, and Home has no note
 * to sit beside, so there it is a sheet of its own (CalendarSheet). A tablet
 * keeps the desktop's panel beside the open note, which is the only place
 * its ••• row offers it.
 */
function showCalendar(): void {
  if (isPhoneWidth()) requestCalendar()
  else window.dispatchEvent(new Event('zen:toggle-calendar'))
}

/**
 * The Calendar (Discord, 2026-10-26: "I don't see anywhere to bring the
 * calendar up"). The only way in used to be a note's ••• sheet, and only
 * with daily or weekly notes on, so nobody on Home ever met it. This is
 * app-core's date calendar (month grid with writing dots and task marks,
 * the selected day's week of tasks below) as a sheet that needs no open
 * note, opened from the circle's Calendar row and from •••. A tap selects a
 * day and a tap on the selected day opens its daily note or offers to
 * create it (core); once a day or a task opens, the sheet closes so the note
 * is what shows. Done and system Back reach it as a right-hand panel.
 *
 * With daily and weekly notes both off there is nothing for it to open, so
 * the row says how to turn daily notes on instead of disappearing.
 */
function CalendarSheet({
  onClose,
  date,
  focusAdd
}: {
  onClose: () => void
  /** The widget's day; null opens on the calendar's own choice. */
  date: string | null
  focusAdd: boolean
}): React.JSX.Element {
  const { calendarAvailable } = useSettingsSnapshot()
  // Android raises no keyboard for a focus nobody tapped, and the widget's
  // "Add a task" asked for one. Core focuses the field on mount, but a link
  // that just brought the app back can land that focus before the WebView
  // has its window, so it is placed again right before the keyboard.
  useEffect(() => {
    if (!focusAdd || !calendarAvailable || Capacitor.getPlatform() !== 'android') return
    const timer = window.setTimeout(() => {
      document.querySelector<HTMLInputElement>('.zn-calendar-sheet [data-calendar-panel] form input')?.focus()
      void Keyboard.show().catch(() => {})
    }, 300)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    window.addEventListener('zen:close-right-panel', onClose)
    window.addEventListener(CLOSE_CALENDAR_SHEET_EVENT, onClose)
    return () => {
      window.removeEventListener('zen:close-right-panel', onClose)
      window.removeEventListener(CLOSE_CALENDAR_SHEET_EVENT, onClose)
    }
  }, [onClose])

  if (calendarAvailable) {
    return (
      <div className="zn-calendar-sheet">
        <DateCalendar onOpen={onClose} date={date ?? undefined} focusAdd={focusAdd} />
      </div>
    )
  }
  const turnOn = (): void => {
    onClose()
    window.setTimeout(() => showSettingsPage('periodic-notes'), 30)
  }
  return (
    <>
      <div className="zn-mobile-sheet-backdrop" onClick={onClose} role="presentation" />
      <div className="zn-mobile-sheet" role="dialog" aria-label="Calendar">
        <SheetHandle onDismiss={onClose} />
        <div className="zn-mobile-sheet-title">Calendar</div>
        <p className="zn-mobile-sheet-note">
          The calendar opens your daily notes: tap a day for its note, with that week's tasks
          below. Daily notes are off in this vault.
        </p>
        <div className="zn-mobile-sheet-group">
          <button type="button" className="zn-mobile-sheet-row" onClick={turnOn}>
            <Icon d={ICONS.settings} />
            Turn on daily notes…
          </button>
        </div>
      </div>
    </>
  )
}

function MobileNav(): React.JSX.Element | null {
  const shell = useShellSnapshot()
  const vault = shell.vault
  const { hasOpenNote, mode } = useEditorPresentation()
  // Two independent signals for "a note is open" (#76: after following a
  // link, Edit/Read once vanished from this menu until the app restarted,
  // not reproduced since). `hasOpenNote` is core's content cache holding the
  // selected path; `selectedNote` is the same path found in the note index,
  // which is what the ••• sheet already gates its Edit/Read on. Either one
  // shows the note entries, so a cache-side hiccup cannot take them away
  // while the note is plainly on screen.
  const noteOpen = hasOpenNote || !!shell.selectedNote
  const isPreview = mode === 'preview'
  const [sheetOpen, setSheetOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [fabOpen, setFabOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  // Which day the sheet opens on; the key remounts it when a widget link
  // asks for another day while it is already up.
  const [calendarAt, setCalendarAt] = useState({ date: null as string | null, add: false, key: 0 })
  const closeCalendar = useCallback(() => setCalendarOpen(false), [])
  // First-run coach mark: the unlabeled ensō reads as a loading spinner to
  // new users (real-user tested). Set by onboarding, cleared on first tap.
  const [fabHint, setFabHint] = useState(
    () => localStorage.getItem(FAB_HINT_KEY) === 'pending'
  )

  // System back closes whichever of this component's sheets is open before
  // the useSystemBackClose cascade falls through to app-level layers.
  useEffect(() => {
    const onBack = (e: Event): void => {
      if (createOpen) setCreateOpen(false)
      else if (sheetOpen) setSheetOpen(false)
      else if (fabOpen) setFabOpen(false)
      // The calendar itself closes at the right-panel step, after a confirm
      // or menu it raised; only its "daily notes are off" sheet closes here.
      else if (calendarOpen && !getSettingsSnapshot().calendarAvailable) setCalendarOpen(false)
      else return
      e.preventDefault()
    }
    window.addEventListener('zn:android-back', onBack)
    return () => window.removeEventListener('zn:android-back', onBack)
  }, [createOpen, sheetOpen, fabOpen, calendarOpen])

  // The pull-down quick action (usePullDownAction, #24) can be set to "New
  // note"; the sheet is this component's, so it is summoned by event. So is
  // the Calendar, which the ••• sheet opens too.
  useEffect(() => {
    const onCreate = (): void => setCreateOpen(true)
    const onCalendar = (e: Event): void => {
      const request = (e as CustomEvent<CalendarRequest | undefined>).detail
      // A tablet keeps the panel beside the open note and has no sheet;
      // the widget's day does not reach it there.
      if (request && !isPhoneWidth()) {
        if (!document.querySelector('[data-calendar-panel]')) window.dispatchEvent(new Event('zen:toggle-calendar'))
        return
      }
      setCalendarAt((prev) => ({ date: request?.date ?? null, add: request?.add ?? false, key: prev.key + 1 }))
      setCalendarOpen(true)
    }
    window.addEventListener('zn:quick-create', onCreate)
    window.addEventListener(SHOW_CALENDAR_EVENT, onCalendar)
    return () => {
      window.removeEventListener('zn:quick-create', onCreate)
      window.removeEventListener(SHOW_CALENDAR_EVENT, onCalendar)
    }
  }, [])

  if (!vault) return null

  const dismissHint = (): void => {
    if (!fabHint) return
    localStorage.removeItem(FAB_HINT_KEY)
    setFabHint(false)
  }

  const toggleFab = (): void => {
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
    dismissHint()
    setFabOpen((v) => !v)
  }

  // One floating circle bottom-right; tapping it fans out the nav actions
  // (Adib: "very minimal and clean" — no persistent bar eating the screen).
  // Order: thumb-nearest first. All entries are "do" verbs — Back is
  // navigation, not an action, and lives in the note header instead
  // (useHeaderBackButton): burying it in a modal dial felt off to Adib.
  const fabActions: Array<{ label: string; icon: string; run: () => void }> = [
    // Edit/Read is note-only: switch the open note between reading and editing
    // without digging into the ••• sheet (Adib's ask). Shows the mode you'd
    // switch TO.
    ...(noteOpen
      ? [
          {
            label: isPreview ? 'Edit' : 'Read',
            icon: isPreview ? ICONS.rename : ICONS.eye,
            run: () => setEditorMode(isPreview ? 'edit' : 'preview')
          },
          {
            label: 'Publish',
            icon: ICONS.link,
            run: () => runCommand('note.publish')
          }
        ]
      : []),
    { label: 'More', icon: ICONS.more, run: () => setSheetOpen(true) },
    // Always listed, daily notes on or off: off, it says how to turn them on.
    { label: 'Calendar', icon: ICONS.calendar, run: showCalendar },
    { label: 'Browse', icon: ICONS.sidebar, run: () => setDrawerOpen(true) },
    { label: 'Search', icon: ICONS.search, run: showSearch }
  ]

  // Creating sits on the bottom edge beside the ensō, one tap each (#101), so
  // the column above stays navigation and grows no taller for it. `+` is the
  // full Create sheet, in the spot the New pill held, so the tap that opened
  // Create still does, under the same name.
  const createActions: Array<{ label: string; caption: string; icon: string; run: () => void }> = [
    { label: 'Quick note', caption: 'Quick', icon: ICONS.quick, run: () => runCommand('note.new.quick') },
    { label: 'New note', caption: 'Note', icon: ICONS.note, run: () => runCommand('note.new.inbox') },
    { label: 'New task', caption: 'Task', icon: ICONS.task, run: () => runCommand('task.new') },
    { label: 'New', caption: 'New…', icon: ICONS.capture, run: () => setCreateOpen(true) }
  ]

  return (
    <>
      {fabOpen && (
        <>
          <div
            className="zn-mobile-fab-backdrop"
            role="presentation"
            onClick={() => setFabOpen(false)}
          />
          <div className="zn-mobile-fab-menu" role="menu" aria-label="Navigation">
            {fabActions.map((action) => (
              <button
                key={action.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setFabOpen(false)
                  action.run()
                }}
              >
                {action.label}
                <Icon d={action.icon} />
              </button>
            ))}
          </div>
          <div className="zn-mobile-fab-create" role="group" aria-label="Create">
            {createActions.map((action) => (
              <button
                key={action.label}
                type="button"
                aria-label={action.label}
                onClick={() => {
                  setFabOpen(false)
                  // After the dial closes, the way the Create sheet runs its rows.
                  window.setTimeout(action.run, 30)
                }}
              >
                <span className="zn-mobile-fab-create-face">
                  <Icon d={action.icon} />
                </span>
                {action.caption}
              </button>
            ))}
          </div>
        </>
      )}
      {fabHint && !fabOpen && (
        <button type="button" className="zn-mobile-fab-hint" onClick={toggleFab}>
          Everything starts here
          <span>notes · search · settings</span>
        </button>
      )}
      <button
        type="button"
        aria-label={fabOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={fabOpen}
        className={`zn-mobile-fab${fabOpen ? ' open' : ''}${fabHint ? ' hinting' : ''}`}
        onClick={toggleFab}
      >
        <img src={ensoUrl} alt="" aria-hidden="true" />
      </button>
      {sheetOpen && <ActionSheet onClose={() => setSheetOpen(false)} />}
      {createOpen && <CreateSheet onClose={() => setCreateOpen(false)} />}
      {calendarOpen && (
        <CalendarSheet
          key={calendarAt.key}
          date={calendarAt.date}
          focusAdd={calendarAt.add}
          onClose={closeCalendar}
        />
      )}
    </>
  )
}

/**
 * Phone-layout normalization, applied every time a workspace finishes
 * restoring — app launch AND vault switches/creates/connects (the restore
 * cycle flips workspaceRestored false→true on each). The desktop-sized
 * panels close on every edge; where the user LANDS depends on which edge
 * this is (#2):
 *
 * - Cold launch honors the restored workspace: the note (or virtual view)
 *   that was active when iOS killed the app shows again, and a null
 *   activeTab means the user left from Home, so Home renders. Backgrounding
 *   must not cost the user their place.
 * - Vault switches/creates/connects land on Home. The old vault's note tabs
 *   are gone, but vault-independent virtual tabs (zen://tasks…) survive a
 *   switch — without this, every new vault greeted the user with the
 *   previous vault's Tasks view.
 */
function usePhoneLayoutBoot(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let wasRestored = false
    const restoreLanding = createRestoreLanding()
    // The Home witness, captured BEFORE the store's restore runs. Mobile's
    // Home state persists as `activeTab: null` with tabs kept open behind it
    // — a state desktop can't reach, so the store's restore sanitizer
    // coerces that null to the first open tab and the restored store can't
    // tell "left from Home" apart from "left in a note". Only the raw
    // snapshot knows, and it must be read now: after restore, the first
    // persist rewrites it with the coerced tab. (Kill-during-debounce
    // caveat: the file trails the store's localStorage cache by up to
    // 1.5s of debounce, so a kill inside that window can land one launch
    // in the note the user had just left. Once, and recoverable — the
    // cache itself is keyed by a vault root the shell doesn't know yet.)
    let persistedHome: boolean | null = null
    void readPersistedHomeState().then(value => { persistedHome = value })
    const apply = (): void => {
      const restored = getWorkspaceSnapshot().restored
      const edge = restored && !wasRestored
      wasRestored = restored
      if (!edge) return
      // The landing is a note (or view) opened to read. Closing a restored
      // sidebar that held the keyboard focus hands it to the editor (core's
      // App, #353): after the Layout reload from the desktop layout, where the
      // sidebar was open and focused, that raised the keyboard over the
      // restored note with the caret before its raw "# Title". The hold lasts
      // until the landing is on screen, however slow the vault
      // (landing-hold.ts).
      void holdLanding(async () => {
        land()
        await landingOnScreen()
      }).catch(reportActionError)
    }
    const land = (): void => {
      // Panels close, and daily/weekly notes must not auto-summon the
      // calendar over a phone-sized editor (it's one tap away in •••).
      configureWorkspacePresentation({ sidebarVisible: false, noteListVisible: false, automaticCalendar: false })
      const landing = restoreLanding(activeVault())
      if (landing === 'preserve') return
      if (landing === 'home') {
        goHome()
        return
      }
      // Cold launch: land where the user left (#2). A persisted null
      // activeTab (or no snapshot, or an unreadable one) means Home;
      // anything else keeps the restored note/view on screen. `null` — the
      // witness read somehow still in flight — falls back to Home, the
      // pre-#2 behavior, rather than guessing a note. The Start screen
      // setting (start-screen.ts) overrides all of that with Home.
      if (persistedHome !== false || getStartScreen() === 'home') goHome()
      // First run only: land IN the seeded welcome note (reading mode — no
      // keyboard) instead of on a Home screen with nothing to do. Home stays
      // one Back tap away. The pane mode is set through the store before the
      // note opens so the pane never flashes edit mode.
      if (localStorage.getItem(WELCOME_PENDING_KEY)) {
        localStorage.removeItem(WELCOME_PENDING_KEY)
        void openNote(WELCOME_NOTE_PATH, { mode: 'preview' }).catch(reportActionError)
      }
    }
    const unsub = subscribeWorkspace(apply)
    apply()
    return () => unsub()
  }, [])
}

/** Resolves once the landing has nothing left to load: at once for Home or
 *  a view, and for a note once its editor is on screen (or at the cap). */
function landingOnScreen(): Promise<void> {
  if (getShellSnapshot().selectedPath === null) return Promise.resolve()
  return new Promise((resolve) => {
    const ready = (): boolean => document.querySelector('.zn-app-shell .cm-editor .cm-content') !== null
    if (ready()) {
      resolve()
      return
    }
    const observer = new MutationObserver(() => {
      if (!ready()) return
      observer.disconnect()
      resolve()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    window.setTimeout(() => {
      observer.disconnect()
      resolve()
    }, LANDING_HOLD_CAP_MS)
  })
}

/**
 * Mirror of the editor's `openWikilink` (cm-wikilink-render.ts, not exported)
 * built from the same shared helpers, minus the desktop editor-refocus (we
 * don't want the soft keyboard popping up after a navigation tap).
 */
function openWikilinkFromTouch(target: string): void {
  void openWikilink(target).catch(reportActionError)

}

/**
 * Tap-to-follow wikilinks in the editor. The shared extension follows links
 * on `mousedown`, but on iOS the preceding touch moves the CodeMirror
 * selection, which reveals the raw `[[...]]` source and removes the rendered
 * link before any mouse event fires. Remember the target at touchstart, but
 * follow only after a short, stationary tap ends (#50).
 */
function useWikilinkTapNavigation(): void {
  useEffect(() => {
    return installWikilinkTouchNavigation(document, {
      open: openWikilinkFromTouch,
      hasSelection: () => {
        const selection = window.getSelection()
        return Boolean((selection && !selection.isCollapsed) || hasEditorSelection())
      }
    })
  }, [])
}

/**
 * Breadcrumb navigation (phone): tapping a folder crumb runs the shared
 * `setView({ folder, subpath })` — invisible on a phone — so the shell opens
 * the mobile drawer as the visible response, SCOPED to the folder that was
 * tapped (reading the subpath setView just wrote to the store) rather than
 * always resetting to the vault root.
 */
function useBreadcrumbDrawerNav(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const onClick = (e: MouseEvent): void => {
      const crumb = (e.target as HTMLElement | null)?.closest?.('button[data-crumb-menu]')
      if (!crumb) return
      // Defer so app-core's own onClick (setView) has run; then the store's
      // view holds the tapped folder's subpath, which is exactly the drawer's
      // drill-down path (both are relative to the primary notes area).
      window.setTimeout(() => {
        const view = getWorkspaceSnapshot().folder
        const subpath = view?.kind === 'folder' ? view.subpath : ''
        setDrawerOpen(true, subpath)
      }, 0)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])
}

/**
 * Long-press → context menu. Desktop flows (folder/note actions, tag filters,
 * tab menus) hang off `onContextMenu`. Unlike iOS (where the iPhone shell must
 * synthesize the event from a 450ms press timer), the Android WebView fires a
 * real `contextmenu` on long-press, so React's handlers run on their own.
 * What Android still needs from the shim: a haptic tick on chrome surfaces,
 * swallowing the post-lift synthetic mousedown/mouseup/click burst —
 * ContextMenu closes on window mousedown, so without the suppression the
 * menu vanishes the instant the finger lifts — and keeping app-core's
 * editor menu OUT of the editor so text selection stays native (issue #8,
 * see the .cm-editor branch below).
 *
 * The task surfaces (list rows, kanban cards, calendar day cells) joined in
 * upstream 2.21: the shared task menu is where "Mark in progress" lives, so
 * without them a task state that desktop right-clicks into existence would be
 * unreachable on the phone. The calendar's per-task rows carry no stable
 * selector upstream; those tasks offer the same menu from the List view.
 */
const LONG_PRESS_SURFACES =
  'aside.glass-sidebar, header.glass-header, section.glass-column, [data-tab-menu-target], ' +
  '[data-task-row], [data-kanban-task-id], [data-cal-day]'

function useLongPressContextMenu(): void {
  useEffect(() => {
    let suppressNextClickUntil = 0

    const onContextMenu = (e: MouseEvent): void => {
      const t = e.target as HTMLElement | null
      if (!t || typeof t.closest !== 'function') return
      if (t.closest('.cm-editor')) {
        // The editor keeps NATIVE text-selection UI, as on iOS. Left
        // alone, the real contextmenu Android fires on long-press (and
        // again on selection-handle lifts and text-handle menu taps)
        // reaches app-core's editor menu, which preventDefaults
        // Chromium's selection action bar and opens at the finger —
        // directly over the selection (issue #8). Stopping propagation
        // keeps app-core out of the path WITHOUT preventDefault, so
        // Chromium shows its own action bar (positioned clear of the
        // selection, hidden while handles drag). No pointerType carve-out
        // for mice: Chromium reports handle-menu taps as 'mouse', so the
        // gate can't be trusted, and a real right-click falling back to
        // the native menu is fine.
        e.stopPropagation()
        return
      }
      if (t.closest('input, textarea')) return
      // Note rows have their own long-press (note-row-gestures.ts → the note
      // sheet, which also swallows this contextmenu); app-core's desktop
      // menu must not open on top of it.
      if (t.closest(NOTE_ROW_SELECTOR)) return
      if (!t.closest(LONG_PRESS_SURFACES)) return
      void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {})
      suppressNextClickUntil = Date.now() + 700
    }

    const suppressMouse = (e: MouseEvent): void => {
      if (Date.now() < suppressNextClickUntil) {
        e.preventDefault()
        e.stopPropagation()
        if (e.type === 'click') suppressNextClickUntil = 0
      }
    }

    // Chrome also starts an HTML5 drag from a long-press on draggable
    // elements (kanban cards, task rows carry draggable for desktop mouse
    // flows). The phantom drag drops in place over the editor and trips
    // EditorPane's file-drop error alert. Drag is not a phone gesture — the
    // context menu owns long-press there — so kill it at dragstart; tablets
    // (≥768px, desktop-like layout) keep native drag behavior.
    //
    // preventDefault alone stops the native drag but still lets the event
    // reach app-core's own dragstart handlers, which then wait for a dragend
    // that a cancelled drag never fires. A database Board card (core 2.81's
    // long-press card menu) stayed dimmed as "being dragged" for good. The
    // drag is not happening, so app-core does not hear of it either.
    const suppressDrag = (e: DragEvent): void => {
      if (!isPhoneWidth()) return
      e.preventDefault()
      e.stopPropagation()
    }

    document.addEventListener('contextmenu', onContextMenu, true)
    document.addEventListener('mousedown', suppressMouse, true)
    document.addEventListener('mouseup', suppressMouse, true)
    document.addEventListener('click', suppressMouse, true)
    document.addEventListener('dragstart', suppressDrag, true)
    return () => {
      document.removeEventListener('contextmenu', onContextMenu, true)
      document.removeEventListener('mousedown', suppressMouse, true)
      document.removeEventListener('mouseup', suppressMouse, true)
      document.removeEventListener('click', suppressMouse, true)
      document.removeEventListener('dragstart', suppressDrag, true)
    }
  }, [])
}

/**
 * Placeholders like "Filter…  /  to focus" carry a keyboard hint that just
 * truncates on a phone — trim them as the inputs mount.
 */
function usePlaceholderCleanup(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const clean = (root: ParentNode): void => {
      for (const input of root.querySelectorAll<HTMLInputElement>(
        'input[placeholder*="to focus"]'
      )) {
        input.placeholder = input.placeholder.split('/')[0]!.trim()
      }
    }
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node instanceof HTMLElement) clean(node)
        }
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    clean(document)
    return () => observer.disconnect()
  }, [])
}

/**
 * The Tags view's empty state ("Pick one or more tags above…") assumes tags
 * exist. On a vault with none it teaches nothing — a Discord report read it
 * as "tags can only be searched". App-core is consumed read-only, so patch
 * the copy in the DOM the way usePlaceholderCleanup patches placeholders;
 * if upstream ever rewords the string this quietly becomes a no-op.
 */
const TAGS_EMPTY_STOCK = 'Pick one or more tags above to see matching notes.'
const TAGS_EMPTY_TEACH =
  'No tags yet. Create one by typing # in any note, like #ideas. Every tag you write shows up here.'

function useTagsEmptyStateHint(): void {
  useEffect(() => {
    const current = (): 'loading' | 'tagless' | 'tagged' => {
      if (!isMobileNoteIndexReady() || !getShellSnapshot().workspaceRestored) return 'loading'
      return getTagPresenceSnapshot().hasTags ? 'tagged' : 'tagless'
    }
    let previous = current()
    const patch = (el: HTMLElement, from: string, to: string): void => {
      if (el.tagName === 'DIV' && el.childElementCount === 0 && el.textContent === from) {
        el.textContent = to
      }
    }
    const apply = (root: ParentNode): void => {
      const state = current()
      if (state === 'loading') return
      const [from, to] =
        state === 'tagless' ? [TAGS_EMPTY_STOCK, TAGS_EMPTY_TEACH] : [TAGS_EMPTY_TEACH, TAGS_EMPTY_STOCK]
      if (root instanceof HTMLElement) patch(root, from, to)
      for (const el of root.querySelectorAll<HTMLElement>('div')) {
        patch(el, from, to)
      }
    }
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          const element = node instanceof HTMLElement ? node : node.parentElement
          if (element) apply(element)
        }
        if (m.type === 'characterData' && m.target.parentElement) {
          apply(m.target.parentElement)
        }
      }
    })
    observer.observe(document.body, { childList: true, characterData: true, subtree: true })
    // Re-scan the document only when the derived tagged/tagless state changes;
    // unrelated store updates and ordinary keystrokes never query the DOM.
    const update = (): void => {
      const next = current()
      if (next !== previous) { previous = next; apply(document) }
    }
    const unsubTags = subscribeTagPresence(update)
    const unsubShell = subscribeShell(update)
    const unsub = (): void => { unsubTags(); unsubShell() }
    apply(document)
    return () => {
      observer.disconnect()
      unsub()
    }
  }, [])
}

/**
 * Edge-swipe drawer gestures (spec 07): swipe right from the left screen edge
 * to open the sidebar drawer; swipe left anywhere on the open drawer to close
 * it. Edge-start only, so editor text selection and horizontal scrollers
 * (kanban, toolbars) are never hijacked. (A swipe-to-go-back variant was
 * tried 2026-07-16 and reverted at Adib's request — back lives in the
 * header chevron.)
 *
 * Android gesture navigation takes every edge swipe as Back, so while the
 * drawer is closed the shell claims a mid-screen band of the left edge
 * (bridge/edge-swipe.ts). It is released while the drawer is open, so Back
 * from that edge still closes it.
 */
function useEdgeSwipeDrawer(): void {
  const drawerOpen = useDrawerOpen()
  useEffect(() => {
    if (!isPhoneWidth()) return
    setLeftEdgeClaimed(!drawerOpen)
    return () => setLeftEdgeClaimed(false)
  }, [drawerOpen])

  useEffect(() => {
    if (!isPhoneWidth()) return
    const EDGE = 28
    const TRIGGER = 55
    const SLOP = 40
    let tracking: 'open' | 'close' | null = null
    let startX = 0
    let startY = 0

    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 1) return
      const t = e.touches[0]!
      startX = t.clientX
      startY = t.clientY
      if (!isDrawerOpen() && t.clientX <= EDGE) {
        tracking = 'open'
      } else if (
        isDrawerOpen() &&
        (e.target as HTMLElement | null)?.closest?.('.zn-mobile-drawer') &&
        // Swipeable rows own their horizontal gestures (SwipeRow) — without
        // this carve-out a left row-swipe would also close the drawer.
        !(e.target as HTMLElement | null)?.closest?.('[data-zn-swipe]')
      ) {
        tracking = 'close'
      } else {
        tracking = null
      }
    }

    const onTouchMove = (e: TouchEvent): void => {
      if (!tracking) return
      const t = e.touches[0]!
      const dx = t.clientX - startX
      const dy = Math.abs(t.clientY - startY)
      if (dy > SLOP) {
        tracking = null
        return
      }
      if (tracking === 'open' && dx > TRIGGER) {
        tracking = null
        setDrawerOpen(true)
      } else if (tracking === 'close' && dx < -TRIGGER) {
        tracking = null
        setDrawerOpen(false)
      }
    }

    const onTouchEnd = (): void => {
      tracking = null
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true })
    document.addEventListener('touchmove', onTouchMove, { passive: true, capture: true })
    document.addEventListener('touchend', onTouchEnd, { passive: true, capture: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart, { capture: true } as never)
      document.removeEventListener('touchmove', onTouchMove, { capture: true } as never)
      document.removeEventListener('touchend', onTouchEnd, { capture: true } as never)
    }
  }, [])
}

/**
 * Where the flick and pull-down gestures answer (issue #75). They used to
 * take the note body only (`.cm-editor, .prose-zen`), which left them dead on
 * Home, Tasks, Quick Notes, Tags, Files, Archive and Trash. App-core renders
 * those pages inside the same pane section as the note, so the pane is the
 * surface, minus what already means something under a finger there: the tab
 * strip and headers (their buttons, the strip's horizontal scroll), the side
 * panels and their tucked rail, and text fields (a drag there selects). The
 * FAB, sheets, drawer and dialogs live outside the pane and stay excluded,
 * as before. The pinch stays note-only: it scales the editor font.
 */
const GESTURE_NOTE_SURFACE = '.cm-editor, .prose-zen'
const GESTURE_PANE_CHROME =
  'header, .glass-header, nav, input, textarea, select, [contenteditable], ' +
  '[data-connections-panel], [data-comments-panel], [data-outline-panel], [data-calendar-panel], ' +
  // A finger along the journal's timeline picks a day.
  '[data-one-line-year]'

function gestureSurfaceAt(target: EventTarget | null): 'note' | 'page' | null {
  const el = target as HTMLElement | null
  if (!el || typeof el.closest !== 'function') return null
  if (el.closest(GESTURE_NOTE_SURFACE)) return 'note'
  if (!el.closest('[data-pane-id]') || el.closest(GESTURE_PANE_CHROME)) return null
  return 'page'
}

/**
 * Horizontal flick over the note surface or a page. What it does is the
 * user's choice (Settings → Appearance → Swipe gestures, issue #24): by
 * default it opens the previous (swipe right) or next (swipe left) note, in
 * EXACTLY the order the Browse drawer shows for that folder (note-order.ts,
 * pinned first); either direction can instead open Browse or the note
 * outline (the Obsidian-style sidebar swipes), or do nothing. On a page
 * (Home, Trash, ...) there is no open note, so prev/next and the outline
 * (showOutline needs an active note) do nothing there; Browse opens (#75).
 *
 * Deliberately strict about what counts as a flick — everything horizontal
 * on this surface already means something else somewhere:
 * - starts near a screen edge belong to the drawer gesture (and future
 *   system back-gesture surfaces) — skipped;
 * - anything inside a horizontally scrollable element (tables, code blocks,
 *   kanban) that can still scroll in the flick direction is a scroll;
 * - the note rows on the pages own their horizontal swipe (reveal actions,
 *   pin: note-row-gestures.ts, SwipeRow), so a flick that starts on a row
 *   is theirs;
 * - an active text selection means the user is adjusting it — never navigate;
 * - slow drags are selections or hesitation, not flicks (max 400ms);
 * - two-finger touches belong to pinch-to-resize.
 *
 * (Swipe-to-go-BACK was tried 2026-07-16 and reverted at Adib's request —
 * this is prev/next within a folder, a different gesture, added with the
 * rest of the gesture pass on 2026-08-17.)
 */
function useNoteSwipeGestures(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const EDGE = 40
    const TRIGGER = 80
    const VSLOP = 44
    const MAX_MS = 400
    let start: { x: number; y: number; t: number; target: EventTarget | null; host: ReturnType<typeof captureMobileWorkspace> } | null = null

    const horizontallyScrollableAncestor = (
      el: HTMLElement | null,
      dir: -1 | 1
    ): boolean => {
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (n.scrollWidth > n.clientWidth + 1) {
          const canLeft = n.scrollLeft > 0
          const canRight = n.scrollLeft + n.clientWidth < n.scrollWidth - 1
          if ((dir === 1 && canLeft) || (dir === -1 && canRight)) return true
        }
      }
      return false
    }

    const onTouchStart = (e: TouchEvent): void => {
      start = null
      if (e.touches.length !== 1 || isDrawerOpen()) return
      const t = e.touches[0]!
      if (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE) return
      const target = e.target as HTMLElement | null
      const surface = gestureSurfaceAt(target)
      if (!surface) return
      if (surface === 'page' && target!.closest(`${NOTE_ROW_SELECTOR}, [data-zn-swipe]`)) return
      start = { x: t.clientX, y: t.clientY, t: Date.now(), target, host: captureMobileWorkspace() }
    }

    const onTouchEnd = (e: TouchEvent): void => {
      const s0 = start
      start = null
      if (!s0 || !s0.host.isCurrent() || e.changedTouches.length !== 1) return
      if (Date.now() - s0.t > MAX_MS) return
      const t = e.changedTouches[0]!
      const dx = t.clientX - s0.x
      const dy = Math.abs(t.clientY - s0.y)
      if (Math.abs(dx) < TRIGGER || dy > VSLOP || dy > Math.abs(dx) / 2) return
      const sel = window.getSelection()
      if ((sel && !sel.isCollapsed) || hasEditorSelection()) return
      const dir: -1 | 1 = dx < 0 ? -1 : 1
      if (horizontallyScrollableAncestor(s0.target as HTMLElement | null, dir)) return

      const prefs = getGesturePrefs()
      const action = dir === -1 ? prefs.swipeLeft : prefs.swipeRight
      if (action === 'off') return
      if (action === 'browse') {
        setDrawerOpen(true)
        return
      }
      if (action === 'outline') { showOutline(); return }
      const shell = getShellSnapshot()
      const activePath = shell.selectedNote?.path
      if (!activePath) return
      const next = getAdjacentNotePath(shell, activePath, dir === -1 ? 'next' : 'previous',
        getPinnedNotes(shell.vault?.root ?? null))
      if (next) void openNote(next)

    }

    const onTouchMove = (e: TouchEvent): void => {
      // A second finger arriving means pinch — abandon.
      if (e.touches.length > 1) start = null
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true })
    document.addEventListener('touchmove', onTouchMove, { passive: true, capture: true })
    document.addEventListener('touchend', onTouchEnd, { passive: true, capture: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart, { capture: true } as never)
      document.removeEventListener('touchmove', onTouchMove, { capture: true } as never)
      document.removeEventListener('touchend', onTouchEnd, { capture: true } as never)
    }
  }, [])
}

/**
 * Pull down for a quick action (issue #24, Obsidian's "pull-down quick
 * action"): with the note scrolled to the top, dragging down past the
 * threshold and releasing opens the command palette by default — or search,
 * or the new-note sheet, or nothing (Settings → Appearance → Swipe gestures).
 *
 * Deliberately strict, since an over-scroll at the top of a note is common:
 * the touch must START at scrollTop 0 (a flick that merely ends at the top
 * never qualifies), travel mostly vertically, and cross the threshold before
 * release; a floating hint shows what release will do and the threshold
 * crossing buzzes once. Text selection and second fingers abandon it. Note
 * surface and pages (gestureSurfaceAt, #75), including their note rows: a
 * pull is vertical, so it never competes with a row's horizontal swipe. The
 * drawer keeps its own pull-to-refresh. A pull inside a board column (Tasks
 * Kanban, database Board) or any scroller nested in the page is that
 * scroller's, never the palette's, even once it reaches its top
 * (pull-down.ts).
 */
function usePullDownAction(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const TRIGGER = 88
    const HSLOP = 40
    let start: { x: number; y: number } | null = null
    let armed = false
    let hint: HTMLDivElement | null = null

    const actionLabel = (): string => {
      const a = getGesturePrefs().pullDown
      return a === 'search' ? 'search' : a === 'new' ? 'a new note' : 'commands'
    }
    const showHint = (progress: number, ready: boolean): void => {
      if (!hint) {
        hint = document.createElement('div')
        hint.className = 'zn-pull-hint'
        document.body.appendChild(hint)
      }
      hint.textContent = `${ready ? 'Release' : 'Pull'} for ${actionLabel()}`
      hint.style.opacity = String(Math.min(1, progress))
      hint.classList.toggle('is-ready', ready)
    }
    const hideHint = (): void => {
      hint?.remove()
      hint = null
    }
    const reset = (): void => {
      start = null
      armed = false
      hideHint()
    }
    const scrollTopOf = (el: HTMLElement | null): number => {
      for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (n.scrollHeight > n.clientHeight + 1) return n.scrollTop
      }
      return 0
    }

    const onTouchStart = (e: TouchEvent): void => {
      reset()
      if (e.touches.length !== 1 || isDrawerOpen() || isMobileSheetOpen()) return
      if (getGesturePrefs().pullDown === 'off') return
      const t = e.touches[0]!
      const target = e.target as HTMLElement | null
      if (!gestureSurfaceAt(target)) return
      if (scrollTopOf(target) > 0) return
      // Not inside a board column or another scroller of its own (pull-down.ts).
      if (!pullMayStart(scrollChainOf(target))) return
      start = { x: t.clientX, y: t.clientY }
    }

    const onTouchMove = (e: TouchEvent): void => {
      if (!start) return
      if (e.touches.length > 1) {
        reset()
        return
      }
      const t = e.touches[0]!
      const dx = Math.abs(t.clientX - start.x)
      const dy = t.clientY - start.y
      if (dx > HSLOP && dx > dy) {
        reset()
        return
      }
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed) {
        reset()
        return
      }
      if (dy <= 0) {
        armed = false
        hideHint()
        return
      }
      const ready = dy >= TRIGGER
      if (ready && !armed) void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
      armed = ready
      showHint(dy / TRIGGER, ready)
    }

    const onTouchEnd = (): void => {
      const fire = armed && start !== null
      reset()
      if (!fire) return
      const action = getGesturePrefs().pullDown
      if (action === 'palette') showCommandPalette()
      else if (action === 'search') showSearch()
      else if (action === 'new') window.dispatchEvent(new Event('zn:quick-create'))
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true })
    document.addEventListener('touchmove', onTouchMove, { passive: true, capture: true })
    document.addEventListener('touchend', onTouchEnd, { passive: true, capture: true })
    document.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart, { capture: true } as never)
      document.removeEventListener('touchmove', onTouchMove, { capture: true } as never)
      document.removeEventListener('touchend', onTouchEnd, { capture: true } as never)
      document.removeEventListener('touchcancel', onTouchEnd, { capture: true } as never)
      hideHint()
    }
  }, [])
}

/**
 * Pinch to resize the editor font: two fingers over the note surface scale
 * app-core's `editorFontSize` pref (12–28px), which already persists and
 * applies to editor + preview. Steps are applied live during the pinch;
 * touchmove is non-passive so the page doesn't scroll under the gesture
 * (page zoom itself is off via user-scalable=no).
 */
function usePinchFontSize(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const MIN = 12
    const MAX = 28
    let base: { dist: number; size: number } | null = null

    const dist = (e: TouchEvent): number => {
      const a = e.touches[0]!
      const b = e.touches[1]!
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    }

    const overNote = (e: TouchEvent): boolean => {
      for (const t of [e.touches[0]!, e.touches[1]!]) {
        const el = document.elementFromPoint(t.clientX, t.clientY)
        if (!el?.closest?.('.cm-editor, .prose-zen')) return false
      }
      return true
    }

    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 2 || isDrawerOpen() || !overNote(e)) {
        base = null
        return
      }
      base = { dist: dist(e), size: getSettingsSnapshot().editorFontSize }
    }

    const onTouchMove = (e: TouchEvent): void => {
      if (!base || e.touches.length !== 2) return
      e.preventDefault()
      const next = Math.max(
        MIN,
        Math.min(MAX, Math.round(base.size * (dist(e) / base.dist)))
      )
      if (getSettingsSnapshot().editorFontSize !== next) setEditorFontSize(next, { persist: false })
    }

    const onTouchEnd = (e: TouchEvent): void => {
      if (e.touches.length < 2 && base) {
        setEditorFontSize(getSettingsSnapshot().editorFontSize)
        base = null
      }
    }

    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true })
    document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true })
    document.addEventListener('touchend', onTouchEnd, { passive: true, capture: true })
    document.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true })
    return () => {
      document.removeEventListener('touchstart', onTouchStart, { capture: true } as never)
      document.removeEventListener('touchmove', onTouchMove, { capture: true } as never)
      document.removeEventListener('touchend', onTouchEnd, { capture: true } as never)
      document.removeEventListener('touchcancel', onTouchEnd, { capture: true } as never)
    }
  }, [])
}

/**
 * Right-hand panels (calendar/outline/connections/comments) render as
 * full-screen sheets on phones (CSS) — this injects a floating Done button
 * that dispatches app-core's own `zen:close-right-panel` event, since the
 * panels' open state lives inside EditorPane.
 */
/**
 * Desktop-only commands that app-core registers without a runtime gate. None
 * of these can work on Android (Play owns updates; no app zoom, floating
 * windows, or PDF export pipeline), so their palette rows hide on any device
 * width. Matched by inclusion in each row's text. A hidden row never takes the
 * highlight or Return (palette-hidden-rows.ts).
 */
const DESKTOP_ONLY_COMMAND_TITLES = [
  'Open Help',
  'Check for Updates',
  'Zoom In',
  'Zoom Out',
  'Reset Zoom',
  'Open in Floating Window',
  'Export Note as PDF',
  'Show Onboarding Wizard',
  // 2.68.0 gates these desktop features itself: What's New on a desktop
  // host, and the agent edit review rows on bridge methods this shell leaves
  // out. Named here as well, so neither reaches the phone's palette if a later
  // core relaxes its gate (this shell reports runtime 'web' and inherits
  // whatever the web client is given).
  'What\u2019s New in ZenNotes',
  'Review Agent Changes',
  // 2.79.0's Unsplash covers: core shows both rows only to a host with the
  // Unsplash bridge methods, which this shell leaves out (no Unsplash tab on
  // Android). Named for the same reason as the two above.
  'Add Cover from Unsplash',
  'Set Unsplash Access Key',
  // 2.96.0's Connectors page (agent skills and the MCP installers) writes into
  // this machine's agent folders, and core shows its command to a desktop
  // runtime only. Named for the same reason as the rows above.
  'Open Connectors Settings',
  // PDF Embeds picks between a compact card and an inline viewer, and Android's
  // WebView has no PDF viewer to pick, on a phone or a tablet.
  'PDF Embeds: Inline Viewer',
  'PDF Embeds: Compact Card'
]

/** Additionally hidden in the phone LAYOUT: splits/panes, tabs and the
 *  (replaced) sidebar exist in the desktop-like layout but not in the phone
 *  one, and Focus Editor is a keyboard move with nothing to do on a touch
 *  screen. Both titles of a toggling command are named: which one shows
 *  depends on its state. Auto-Reveal scrolls a sidebar the phone does not
 *  have. */
const PHONE_LAYOUT_HIDDEN_COMMAND_TITLES = [
  'Customize Note Toolbar', // The phone uses the note action sheet instead.
  'Split Right',
  'Split Down',
  'Switch to Split Mode',
  'Focus Pane Left',
  'Focus Pane Below',
  'Focus Pane Above',
  'Focus Pane Right',
  'Focus Sidebar',
  'Toggle Sidebar',
  'Show Tags in Sidebar',
  'Hide Tags in Sidebar',
  'Toggle Note List Column',
  // The Timeline (core 2.79.0) is a right panel, so the phone draws it as a
  // full-screen sheet like the others. Ticking works there, but a tap on a
  // task opens its note behind the sheet with the keyboard raised, and the
  // sheet stays up until Done. A tablet in the desktop layout keeps it.
  'Toggle Timeline',
  'Close Tab',
  'Next Tab',
  'Previous Tab',
  'Pin Tab',
  'Unpin Tab',
  'Close Other Tabs in Pane',
  'Close Tabs to the Right',
  'Open Active Tab Menu',
  'Disable Tabs',
  'Enable Tabs',
  'Light Sidebar',
  'Dark Sidebar',
  'Focus Editor',
  'Enable Auto-Reveal Active Note',
  'Disable Auto-Reveal Active Note',
  // Drawings are view-only on phones — creating one opens an uneditable
  // canvas. ('New Drawing' also catches 'Embed New Drawing' via the
  // .includes row match; 'Embed Existing Drawing…' stays, embeds render.)
  'New Drawing',
  'Embed New Drawing'
]

function useDesktopCommandCleanup(): void {
  useEffect(() => {
    let raf = 0
    const titles = isPhoneWidth()
      ? [...DESKTOP_ONLY_COMMAND_TITLES, ...PHONE_LAYOUT_HIDDEN_COMMAND_TITLES]
      : DESKTOP_ONLY_COMMAND_TITLES
    const sweep = (): void => {
      const palette = document.querySelector('.z-palette')
      if (!palette) return
      // Only the command palette's rows. Every palette shares .z-palette, so
      // these short titles would hide a note named "Next Tab" from Search.
      for (const row of palette.querySelectorAll<HTMLElement>('button[data-cmd-idx]')) {
        // Row text is "<CATEGORY><Title><shortcut>", so match by inclusion.
        const text = row.textContent ?? ''
        if (titles.some((t) => text.includes(t))) {
          row.style.display = 'none'
        }
      }
    }
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(sweep)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    sweep()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [])
}

/**
 * Tasks calendar (phone): a 6-week month grid eats the whole screen, so the
 * shell adds a Week/Month scope. Week mode hides every `data-cal-day` cell
 * outside the week of the selected (or today's) cell — the grid is one flat
 * 42-cell list, so a week is a contiguous 7-cell run. A Week|Month segmented
 * control is injected next to the calendar's own Today button (a single
 * action-labeled pill read as a status chip, not a button — Adib's feedback).
 *
 * The arrows beside it are core's month arrows. In Week mode they move a
 * week (calendar-week.ts): a tap went a whole month on, from the week of
 * Oct 26 to the week of Nov 30, while the grid showed one week.
 */
const CAL_SCOPE_KEY = 'zn-mobile:cal-scope'
const CAL_PREV_ARROW = "[data-tasks-toolbar] button[title^='Previous month']"
const CAL_NEXT_ARROW = "[data-tasks-toolbar] button[title^='Next month']"

/** The Tasks calendar's day cells. The date calendar (a note's panel, or the
 *  Calendar sheet over Tasks) marks its days the same way; its grid keeps the
 *  whole month. */
function tasksCalendarCells(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-cal-day]')).filter(
    (cell) => !cell.closest('[data-calendar-panel]')
  )
}

/** The day whose week Week mode shows: the selected cell (accent ring) if
 *  present, else today, else the second row (the first is often entirely the
 *  previous month). */
function calendarWeekAnchor(cells: HTMLButtonElement[]): HTMLButtonElement | undefined {
  const now = new Date()
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  return (
    cells.find((c) => c.className.includes('ring-2')) ??
    cells.find((c) => c.dataset.calDay === todayIso) ??
    cells[7]
  )
}

function useCalendarWeekMode(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let control: HTMLDivElement | null = null
    let raf = 0
    // A week arrow whose day lies past the grid waits here while core's month
    // arrow brings that month in; `passMonthArrow` lets that one click through.
    let pendingDay: string | null = null
    let passMonthArrow = false

    const scope = (): 'week' | 'month' =>
      localStorage.getItem(CAL_SCOPE_KEY) === 'month' ? 'month' : 'week'

    const pickPendingDay = (cells: HTMLButtonElement[]): void => {
      const iso = pendingDay
      pendingDay = null
      cells.find((cell) => cell.dataset.calDay === iso)?.click()
    }

    const apply = (): void => {
      const cells = tasksCalendarCells()
      const todayBtn = document.querySelector<HTMLElement>("button[title='Today (gt)']")
      if (cells.length === 0 || !todayBtn) {
        control?.remove()
        control = null
        document.documentElement.classList.remove('zn-cal-week')
        return
      }
      if (!control || !control.isConnected) {
        control = document.createElement('div')
        control.className = 'zn-cal-scope'
        control.setAttribute('role', 'group')
        control.setAttribute('aria-label', 'Calendar scope')
        for (const s of ['week', 'month'] as const) {
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.dataset.scope = s
          btn.textContent = s === 'week' ? 'Week' : 'Month'
          btn.addEventListener('click', () => {
            localStorage.setItem(CAL_SCOPE_KEY, s)
            apply()
          })
          control.appendChild(btn)
        }
        todayBtn.insertAdjacentElement('afterend', control)
      }
      const week = scope() === 'week'
      for (const btn of control.querySelectorAll<HTMLButtonElement>('button')) {
        const active = btn.dataset.scope === (week ? 'week' : 'month')
        btn.classList.toggle('is-active', active)
        btn.setAttribute('aria-pressed', String(active))
      }
      // Core titles its arrows by the month; a screen reader hears the week.
      for (const [selector, label] of [
        [CAL_PREV_ARROW, 'Previous week'],
        [CAL_NEXT_ARROW, 'Next week']
      ] as const) {
        const arrow = document.querySelector<HTMLElement>(selector)
        if (week) arrow?.setAttribute('aria-label', label)
        else arrow?.removeAttribute('aria-label')
      }
      document.documentElement.classList.toggle('zn-cal-week', week)
      if (!week) {
        pendingDay = null
        for (const cell of cells) cell.style.display = ''
        return
      }
      if (pendingDay) {
        // The month a week arrow asked for is in: pick the day, which
        // reapplies on its click.
        pickPendingDay(cells)
        return
      }
      const anchor = calendarWeekAnchor(cells)
      const idx = Math.max(0, cells.indexOf(anchor ?? cells[0]))
      const start = Math.floor(idx / 7) * 7
      cells.forEach((cell, i) => {
        cell.style.display = i >= start && i < start + 7 ? '' : 'none'
      })
    }

    const schedule = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(apply)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    // Selection changes flip cell classes without adding nodes — reapply on
    // taps anywhere in the grid.
    const onClick = (e: MouseEvent): void => {
      if ((e.target as HTMLElement | null)?.closest?.('[data-cal-day], .zn-cal-scope')) schedule()
    }
    // Week mode's arrows: core never hears the tap, the day a week away is
    // picked instead (selection and month follow it, as for a tapped day).
    const onArrow = (e: MouseEvent): void => {
      if (passMonthArrow || scope() !== 'week') return
      const target = e.target as Element | null
      const arrow = target?.closest?.<HTMLButtonElement>(`${CAL_PREV_ARROW}, ${CAL_NEXT_ARROW}`)
      const cells = tasksCalendarCells()
      const from = calendarWeekAnchor(cells)?.dataset.calDay
      if (!arrow || !from) return
      e.preventDefault()
      e.stopPropagation()
      const direction = arrow.matches(CAL_PREV_ARROW) ? -1 : 1
      const step = weekStep(
        cells.map((cell) => cell.dataset.calDay ?? ''),
        from,
        direction
      )
      pendingDay = step.iso
      if (step.kind === 'month') {
        passMonthArrow = true
        try {
          arrow.click()
        } finally {
          passMonthArrow = false
        }
        // React may not have drawn the new month yet; the observer's next
        // pass picks the day then.
        if (!tasksCalendarCells().some((cell) => cell.dataset.calDay === step.iso)) return
      }
      pickPendingDay(tasksCalendarCells())
    }
    document.addEventListener('click', onArrow, true)
    document.addEventListener('click', onClick, true)
    schedule()
    return () => {
      observer.disconnect()
      document.removeEventListener('click', onArrow, true)
      document.removeEventListener('click', onClick, true)
      cancelAnimationFrame(raf)
      control?.remove()
      document.documentElement.classList.remove('zn-cal-week')
    }
  }, [])
}

const RIGHT_PANEL_SELECTOR =
  '[data-calendar-panel], [data-connections-panel], [data-comments-panel], .zn-app-shell section[class*="border-l"][class*="shrink-0"], .zn-app-shell aside[class*="border-l"][class*="shrink-0"], .zn-app-shell div[class*="border-l"][class*="shrink-0"][class*="flex-col"]'

/** The reference pane (a pinned note or PDF). It drew as a full-screen sheet
 *  like the other right panels, but it lives outside EditorPane and never
 *  hears `zen:close-right-panel`: Done and Back did nothing over it, and its
 *  header's back chevron left the note for Home, where reopening the note
 *  brought the sheet straight back (Dave, Discord, 2026-10-27). */
const REFERENCE_PANE_SELECTOR = '[data-pane-id="pinned-ref"]'

/**
 * Close the top-most right panel, the way its own close control would. The
 * reference pane renders after the editor panes, so it is the one on top; it
 * hides through core's Hide Reference Pane (the pane's own square button),
 * which keeps the pin, so the note's card brings it back with one tap.
 */
function closeRightPanel(): void {
  const reference = document.querySelector<HTMLElement>(REFERENCE_PANE_SELECTOR)
  if (reference && reference.style.display !== 'none') {
    runCommand('ref.toggle')
    return
  }
  window.dispatchEvent(new Event('zen:close-right-panel'))
}

function useRightPanelCloseButton(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let button: HTMLButtonElement | null = null
    let raf = 0
    const sync = (): void => {
      const open = document.querySelector(RIGHT_PANEL_SELECTOR) !== null
      if (open && !button) {
        // Panels are full-screen sheets — a keyboard left over from editing
        // (or a palette hand-off) would cover their lower half.
        ;(document.activeElement as HTMLElement | null)?.blur?.()
        void Keyboard.hide().catch(() => {})
        button = document.createElement('button')
        button.type = 'button'
        button.className = 'zn-panel-close'
        button.textContent = 'Done'
        button.addEventListener('click', closeRightPanel)
        document.body.appendChild(button)
      } else if (!open && button) {
        button.remove()
        button = null
      }
    }
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(sync)
    })
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
      button?.remove()
    }
  }, [])
}

/** Close the drawer whenever a note gets selected through any path (search,
 *  wikilinks, deep links) — at phone width it's navigation, not a pane. */
function useDrawerAutoClose(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let lastSelected = getShellSnapshot().selectedPath
    return subscribeShell(() => {
      const s = getShellSnapshot()
      if (s.selectedPath !== lastSelected) {
        lastSelected = s.selectedPath
        if (s.selectedPath) setDrawerOpen(false)
      }
    })
  }, [])
}

// ---------------------------------------------------------------------------
// Settings mobilizer — turns the desktop two-pane Settings dialog into a
// paged flow (section list → detail with a back button). The dialog is a CSS
// grid of <aside> (nav) + content; mobile.css shows one pane at a time based
// on data-zn-view, and this hook drives the attribute + injects the back
// button. Desktop-only sections (Connectors, CLI, Workflows) are hidden by label.
// ---------------------------------------------------------------------------

// Connectors/CLI set up other programs on a computer, and Workflows is not offered on
// mobile (the bridge stubs its methods, so the toggle would only reveal an
// empty read-only canvas): hidden at any width. Vim and Keymap are for a
// hardware keyboard, which tablets often have, so only phones hide those.
// Connectors was titled MCP until core 2.96.0 (agent skills joined the MCP
// server there); its id is still `mcp`. Rows are matched by their visible
// label, so the rename showed the desktop page on phones until it was named
// here (settings-sections.test.ts holds these labels against core's).
const HIDDEN_SETTINGS_SECTIONS = new Set(['Connectors', 'CLI', 'Workflows', 'Vim', 'Keymap'])
const TABLET_HIDDEN_SETTINGS_SECTIONS = new Set(['Connectors', 'CLI', 'Workflows'])

/** The same sections by the id app-core puts on each Settings search result
 *  (`data-settings-result-category`, core 2.69). */
const SETTINGS_SECTION_IDS: Record<string, string> = {
  Connectors: 'mcp', CLI: 'cli', Workflows: 'workflows', Vim: 'vim', Keymap: 'keymaps'
}

function hiddenSettingsSections(): Set<string> {
  return isPhoneWidth() ? HIDDEN_SETTINGS_SECTIONS : TABLET_HIDDEN_SETTINGS_SECTIONS
}

/** Sub-tabs that are desktop features: 'Search' (ripgrep/fzf binaries don't
 *  exist on Android) at any width, and 'Folders' (renaming system folders) on
 *  phones; tablets keep that one. */
function hiddenSubTabTitles(): Set<string> {
  return new Set(isPhoneWidth() ? ['Search', 'Folders'] : ['Search'])
}

/**
 * Content cleanups that must re-apply as the panel re-renders (switching
 * categories/sub-tabs): hide desktop-only sub-tabs (clicking a visible
 * sibling when the hidden one is active) and the custom-theme authoring
 * block (themes are ~/.config folders — a desktop workflow).
 */
function cleanSettingsContent(panel: HTMLElement): void {
  // Settings search lists the settings of every section and sub-tab, the
  // hidden ones too: "review" offered Review agent edits and a tap opened the
  // MCP page the section list hides; "key" offered the Vim settings
  // and Quick capture hotkey, which are hidden too. Hide every result that
  // opens a hidden section, sub-tab or row (settings-sections.ts).
  const phone = isPhoneWidth()
  const hiddenSections = hiddenSettingsSections()
  const hiddenSectionIds = new Set([...hiddenSections].map((label) => SETTINGS_SECTION_IDS[label]))
  hideSettingsSearchResults(panel, hiddenSectionIds, phone)
  // Core shows its empty state only when nothing matched; every match hidden
  // gets the same one (settings-sections.ts).
  const results = panel.querySelector('aside nav')
  if (results) syncNoMatchesState<HTMLDivElement>(results)
  // The section list too: core rebuilds it when the search empties, so a hide
  // done once at mount let MCP, CLI and Keymap back in after a clear
  // (settings-sections.ts).
  const aside = panel.querySelector('aside')
  if (aside) hideSettingsSectionRows(aside, hiddenSections)
  const hidden = hiddenSubTabTitles()
  const tabs = [...panel.querySelectorAll<HTMLElement>('[role="tab"]')]
  for (const tab of tabs) {
    const title = (tab.textContent ?? '').trim()
    if (!hidden.has(title)) continue
    tab.classList.add('zn-settings-hidden')
    if (tab.getAttribute('aria-selected') === 'true') {
      const fallback = tabs.find(
        (t) => t !== tab && !hidden.has((t.textContent ?? '').trim())
      )
      fallback?.click()
    }
  }
  for (const btn of panel.querySelectorAll<HTMLElement>('button')) {
    const label = (btn.textContent ?? '').trim()
    // Theme authoring and CSS override folders are desktop-filesystem
    // concepts — hide their whole blocks.
    if (label === 'New theme' || label === 'Open overrides folder') {
      const block = btn.closest<HTMLElement>('div.mb-2')?.parentElement
      block?.classList.add('zn-settings-hidden')
    }
    // "Learn how …" links open the Help view, which is hidden on mobile —
    // a dead end.
    if (label.startsWith('Learn how ')) btn.classList.add('zn-settings-hidden')
    // The desktop header's own Done would sit alongside the injected pill on
    // phones, in a different shape (Discord feedback: two Done styles). One
    // affordance: the pill, styled once, shown on both pages.
    if (
      isPhoneWidth() &&
      label === 'Done' &&
      !btn.classList.contains('zn-settings-done')
    ) {
      btn.classList.add('zn-settings-hidden')
    }
  }
}

function mobilizeSettingsPanel(panel: HTMLElement): void {
  if (panel.dataset.znSettings === 'true') return
  panel.dataset.znSettings = 'true'

  // Device-level cleanups (phone AND iPad), re-applied on every re-render.
  cleanSettingsContent(panel)
  let raf = 0
  const contentObserver = new MutationObserver(() => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => cleanSettingsContent(panel))
  })
  contentObserver.observe(panel, { childList: true, subtree: true })

  // Everything below is the phone-only paged treatment.
  if (!isPhoneWidth()) return
  // Opened for a page (Review on the Cloud status row asks for Cloud): start
  // on that page. The section list made people find the page a second time.
  panel.dataset.znView = panel.dataset.settingsTarget ? 'detail' : 'nav'

  const aside = panel.querySelector('aside')
  if (!aside) return

  // Desktop-only nav entries are hidden by cleanSettingsContent, on every
  // change, since core rebuilds this list when its search empties.

  // Any tap on a category row (or a search result) advances to the detail
  // page. Category rows live in `.space-y-0.5` groups; search results in nav.
  aside.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement
      if (target.closest('[class*="space-y-0.5"] button') || target.closest('nav button')) {
        panel.dataset.znView = 'detail'
      }
    },
    true
  )

  // Injected iOS-style back affordance for the detail page.
  const back = document.createElement('button')
  back.type = 'button'
  back.className = 'zn-settings-back'
  back.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 5l-7 7 7 7"/></svg>Settings'
  back.addEventListener('click', () => {
    panel.dataset.znView = 'nav'
  })
  panel.appendChild(back)

  // The desktop dialog closes via backdrop click; full-screen has no visible
  // backdrop, so the section list gets an explicit Done.
  const done = document.createElement('button')
  done.type = 'button'
  done.className = 'zn-settings-done'
  done.textContent = 'Done'
  done.addEventListener('click', () => {
    setSettingsVisible(false)
  })
  panel.appendChild(done)
}

function useSettingsMobilizer(): void {
  useEffect(() => {
    // Runs at every width: device-level cleanups apply on iPad too; the
    // paged-navigation treatment inside is phone-gated.
    let raf = 0
    const scan = (attempt: number): void => {
      // The Settings dialog is the only z-modal panel using a two-column grid;
      // it's portaled to document.body, so a global query finds it.
      const panel = document.querySelector<HTMLElement>('.z-modal > div[class*="grid-cols-"]')
      if (panel) {
        mobilizeSettingsPanel(panel)
        return
      }
      if (attempt < 30) raf = requestAnimationFrame(() => scan(attempt + 1))
    }
    const unsub = subscribeSettings(() => {
      if (getSettingsSnapshot().open) {
        cancelAnimationFrame(raf)
        scan(0)
      }
    })
    return () => {
      unsub()
      cancelAnimationFrame(raf)
    }
  }, [])
}

/**
 * Palettes (notes search / commands / templates) render full-screen on phones
 * (mobile.css) — with no visible backdrop left to tap, inject a Cancel button
 * next to the input. Escape is dispatched at window level, where every
 * ModalRoot binds its close handler.
 */
function useMobilePaletteCancel(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let raf = 0
    const apply = (): void => {
      for (const dialog of document.querySelectorAll<HTMLElement>('.z-palette [role="dialog"]')) {
        if (dialog.querySelector('.zn-palette-cancel')) continue
        const input = dialog.querySelector('input')
        if (!input) continue
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'zn-palette-cancel'
        btn.textContent = 'Cancel'
        btn.addEventListener('click', () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        })
        input.insertAdjacentElement('afterend', btn)
      }
    }
    const schedule = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(apply)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    schedule()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [])
}

/**
 * iOS-style back chevron at the START of the note/database header (the
 * breadcrumb row) on phones — one tap, where thumbs expect it, instead of
 * two taps deep in the FAB dial. Jump history when there is one, otherwise
 * pop "up" to Home (history isn't persisted across launches, so without the
 * fallback the button reads as broken after a cold start). Injected per
 * header (panes come and go), like the panel Done buttons.
 */
function useHeaderBackButton(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let raf = 0
    const goBack = (): void => {
      if (getShellSnapshot().canGoBack) goBackToRead()
      else goHome()
    }
    const apply = (): void => {
      for (const header of document.querySelectorAll<HTMLElement>(
        '.zn-app-shell header.glass-header'
      )) {
        if (header.querySelector('.zn-header-back')) continue
        // The reference sheet's chevron goes back to the note under it.
        const inReference = header.closest(REFERENCE_PANE_SELECTOR) !== null
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'zn-header-back'
        btn.setAttribute('aria-label', inReference ? 'Back to the note' : 'Go back')
        btn.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 5l-7 7 7 7"/></svg>'
        btn.addEventListener('click', inReference ? closeRightPanel : goBack)
        header.insertAdjacentElement('afterbegin', btn)
      }
    }
    const schedule = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(apply)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    schedule()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
      for (const btn of document.querySelectorAll('.zn-header-back')) btn.remove()
    }
  }, [])
}

/**
 * System back (gesture or button) closes the top-most layer instead of being
 * swallowed (Discord feedback, 2026-08-20). With no JS listener, Capacitor's
 * App plugin intercepts every back press and — since the SPA has no WebView
 * history — does nothing at all, so the gesture felt dead everywhere.
 *
 * The cascade mirrors what a tap on each layer's own affordance would do,
 * top-most first. Components whose open state is private (the FAB dial, the
 * kanban move sheet, the note sheet, the drawer's folder sheet and sort menu)
 * participate through the cancelable `zn:android-back` event rather than
 * lifting their state here.
 */
function useSystemBackClose(): void {
  useEffect(() => {
    // From inside the layer, bubbling out to the window (back-escape.ts).
    const escape = sendEscape
    const handle = (): void => {
      // 1. Self-managed sheets (FAB dial, create/action sheets, kanban move,
      //    note sheet, the drawer's folder sheet and sort menu).
      const consumed = !window.dispatchEvent(
        new CustomEvent('zn:android-back', { cancelable: true })
      )
      if (consumed) return
      // 2. Layers stacked above modals: nested editors, palettes, menus.
      //    Nested editors and palettes listen for Escape at the window; core's
      //    context menu listens on itself, so the Escape starts inside the
      //    top-most menu.
      const menus = document.querySelectorAll<HTMLElement>('div[role="menu"]')
      // A popover over the page (a database's Filter and Columns) closes on an
      // Escape that passes through the document. A menu opened above one goes
      // first, and sent to the window this Escape would never reach it.
      const popovers = document.querySelectorAll<HTMLElement>('div[role="dialog"].z-popover')
      if (menus.length === 0 && popovers.length > 0) {
        escape(popovers[popovers.length - 1])
        return
      }
      if (menus.length > 0 || document.querySelector('.z-nested, .z-palette')) {
        escape(menus[menus.length - 1])
        return
      }
      // 3. The vaults sheet (can be summoned from inside Settings).
      if (isMobileSheetOpen()) {
        closeMobileSheet()
        return
      }
      // 4. Settings: detail page pops to the section list first (the same
      //    step the injected back chevron performs); the list closes the way
      //    the Done pill does. Not via Escape — app-core's Esc path runs
      //    focusEditorNormalMode(), which pops the soft keyboard over
      //    whatever screen back just revealed.
      const settings = document.querySelector<HTMLElement>('[data-zn-settings]')
      if (settings) {
        if (settings.dataset.znView === 'detail') settings.dataset.znView = 'nav'
        else setSettingsVisible(false)
        return
      }
      // 5. Any remaining modal (prompts, confirms, dialogs). A dialog closes
      //    on an Escape at the window, a prompt on one in its field, so the
      //    Escape starts inside the top-most modal.
      const modals = document.querySelectorAll<HTMLElement>('.z-modal')
      if (modals.length > 0) {
        escape(modals[modals.length - 1])
        return
      }
      // 6. Full-screen right panels (calendar/outline/connections/comments,
      //    and the reference pane above them).
      if (document.querySelector(RIGHT_PANEL_SELECTOR)) {
        closeRightPanel()
        return
      }
      // 7. The drawer.
      if (isDrawerOpen()) {
        setDrawerOpen(false)
        return
      }
      // 8. The in-note search panel (toolbar's Find button).
      if (document.querySelector('.cm-panel.cm-search')) {
        if (runEditorCommand('close-search')) return
      }
      // 9. The journal's look back is a page within its page.
      const lookBack = document.querySelector<HTMLElement>('[data-one-line-look-back]')
      if (lookBack) {
        escape(lookBack)
        return
      }
      // 10. Phone navigation: jump history, then up to Home — the same
      //    fallback order as the header back chevron.
      if (isPhoneWidth()) {
        const s = getShellSnapshot()
        if (s.canGoBack) {
          goBackToRead()
          return
        }
        if (s.selectedPath !== null) {
          goHome()
          return
        }
      }
      // 11. Home with nothing open: hand back to Android.
      void CapApp.minimizeApp()
    }
    const sub = CapApp.addListener('backButton', handle)
    return () => {
      void sub.then((h) => h.remove())
    }
  }, [])
}

// --- Kanban card move (touch) ----------------------------------------------
// Desktop moves cards by drag or Shift+H/L; neither works on a phone. Each
// card gets a small move handle that opens a column picker, then edits the
// task's line so it lands in the chosen column. The per-column edits mirror
// app-core's TasksKanban.dropMutationsFor (kept in sync manually).

const KANBAN_NO_VALUE_COLUMN = '__none__'
const KANBAN_MOVE_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7l-4 5 4 5M16 7l4 5-4 5M4 12h16"/></svg>'

function kanbanColumnLabel(groupBy: string, id: string): string {
  const status: Record<string, string> = {
    today: 'Today',
    upcoming: 'Upcoming',
    waiting: 'Waiting',
    done: 'Done'
  }
  const priority: Record<string, string> = { high: 'High', med: 'Medium', low: 'Low', none: 'None' }
  if (groupBy === 'status') return status[id] ?? id
  if (groupBy === 'priority') return priority[id] ?? id
  if (id === KANBAN_NO_VALUE_COLUMN) return `No ${groupBy.replace('field:', '')}`
  return id
}

/** A column's title as its header shows it. Core's label covers what the id
 *  map above does not: the No due date and In progress columns (whose ids
 *  read "undated" and "in-progress") and any column the user renamed. The
 *  map is the fallback for a header that shows no title, mid-rename. */
function kanbanColumnHeaderTitle(id: string): string | null {
  for (const col of document.querySelectorAll<HTMLElement>('[data-kanban-column-id]')) {
    if (col.getAttribute('data-kanban-column-id') !== id) continue
    const title = col.querySelector('[data-kanban-column-header] .truncate')?.textContent?.trim()
    if (title) return title
  }
  return null
}

/** Inject a move handle into every Kanban card; on tap it dispatches the task
 *  id + current column so the shell's move sheet can offer the other columns.
 *  Skipped on folder boards (moving isn't defined there). */
function useKanbanMoveHandles(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let raf = 0
    const onHandle = (e: Event): void => {
      e.stopPropagation()
      e.preventDefault()
      const card = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-kanban-task-id]')
      const taskId = card?.getAttribute('data-kanban-task-id')
      if (!taskId) return
      const currentCol =
        card
          ?.closest<HTMLElement>('[data-kanban-column-id]')
          ?.getAttribute('data-kanban-column-id') ?? null
      window.dispatchEvent(new CustomEvent('zen:kanban-move', { detail: { taskId, currentCol } }))
    }
    const ensure = (): void => {
      if (getTasksSnapshot().groupBy === 'folder') {
        for (const b of document.querySelectorAll('.zn-kanban-move')) b.remove()
        return
      }
      for (const card of document.querySelectorAll<HTMLElement>('[data-kanban-task-id]')) {
        if (card.querySelector('.zn-kanban-move')) continue
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'zn-kanban-move'
        btn.setAttribute('aria-label', 'Move to column')
        btn.innerHTML = KANBAN_MOVE_SVG
        btn.addEventListener('click', onHandle)
        // Don't let the press start a card drag or open the note.
        btn.addEventListener('pointerdown', (ev) => ev.stopPropagation())
        card.appendChild(btn)
      }
    }
    const schedule = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(ensure)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    schedule()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
      for (const b of document.querySelectorAll('.zn-kanban-move')) b.remove()
    }
  }, [])
}

function kanbanApplyMove(taskId: string, columnId: string, host: ReturnType<typeof captureMobileWorkspace>, groupBy: KanbanGroupBy): void {
  void moveTaskToColumn(host, taskId, groupBy, columnId).catch(reportActionError)

}

/**
 * Long-press-and-drag to move a Kanban card between columns (the second,
 * gesture-based option alongside the ↔ handle). app-core's own card drag is
 * pointer-based but never engages on touch — any finger move becomes a native
 * scroll before the drag threshold is crossed. A ~350ms long-press
 * disambiguates: hold to lift the card (haptic + a floating ghost), then drag
 * over a column and release. Native scrolling is only suppressed once a drag
 * is actually underway, so the board still scrolls normally otherwise. Phone
 * only; on the card body we stop the pointerdown so app-core's (dead-on-touch)
 * drag doesn't also fire.
 */
function useKanbanCardDrag(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    let timer = 0
    let dragging = false
    let ghost: HTMLElement | null = null
    let card: HTMLElement | null = null
    let taskId: string | null = null
    let dragHost = captureMobileWorkspace()
    let dragGroup = getTasksSnapshot().groupBy
    let sourceCol: string | null = null
    let pointerId = -1
    let startX = 0
    let startY = 0
    let lastX = 0
    let lastY = 0
    let offsetX = 0
    let offsetY = 0
    let suppressClickUntil = 0
    let autoScrollRaf = 0

    const boardEl = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('[data-kanban-column-id]')?.parentElement ?? null

    const clearHighlight = (except?: Element | null): void => {
      for (const c of document.querySelectorAll('.zn-kanban-drop-target')) {
        if (c !== except) c.classList.remove('zn-kanban-drop-target')
      }
    }

    const reset = (): void => {
      if (timer) {
        window.clearTimeout(timer)
        timer = 0
      }
      cancelAnimationFrame(autoScrollRaf)
      ghost?.remove()
      ghost = null
      if (card) card.style.opacity = ''
      clearHighlight()
      dragging = false
      card = null
      taskId = null
      sourceCol = null
      pointerId = -1
    }

    const startDrag = (): void => {
      if (!card) return
      dragging = true
      void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {})
      // Clone before dimming the source, or the ghost inherits the dim.
      const clone = card.cloneNode(true) as HTMLElement
      clone.querySelector('.zn-kanban-move')?.remove()
      clone.classList.add('zn-kanban-ghost')
      clone.style.width = `${card.offsetWidth}px`
      clone.style.pointerEvents = 'none'
      document.body.appendChild(clone)
      ghost = clone
      card.style.opacity = '0.3'
      moveGhost(lastX, lastY)
      autoScrollRaf = requestAnimationFrame(autoScroll)
    }

    const moveGhost = (x: number, y: number): void => {
      if (!ghost) return
      ghost.style.left = `${x - offsetX}px`
      ghost.style.top = `${y - offsetY}px`
    }

    const columnUnder = (x: number, y: number): HTMLElement | null => {
      const el = document.elementFromPoint(x, y)
      return el instanceof HTMLElement ? el.closest<HTMLElement>('[data-kanban-column-id]') : null
    }

    const highlight = (x: number, y: number): void => {
      const col = columnUnder(x, y)
      const id = col?.getAttribute('data-kanban-column-id') ?? null
      if (col && id && id !== sourceCol) {
        clearHighlight(col)
        col.classList.add('zn-kanban-drop-target')
      } else {
        clearHighlight()
      }
    }

    const autoScroll = (): void => {
      if (!dragging) return
      const b = boardEl()
      if (b) {
        const r = b.getBoundingClientRect()
        const edge = 44
        if (lastX < r.left + edge) b.scrollLeft -= 14
        else if (lastX > r.right - edge) b.scrollLeft += 14
      }
      autoScrollRaf = requestAnimationFrame(autoScroll)
    }

    const onPointerDown = (e: PointerEvent): void => {
      if (dragging) return
      const target = e.target as HTMLElement | null
      if (!target || typeof target.closest !== 'function') return
      const c = target.closest<HTMLElement>('[data-kanban-task-id]')
      if (!c) return
      // Leave interactive controls (checkbox, ↔ handle, links) to their own taps.
      if (target.closest('button, a, input, [role="checkbox"]')) return
      // Own the gesture — app-core's card drag can't function on touch.
      e.stopPropagation()
      card = c
      taskId = c.getAttribute('data-kanban-task-id')
      dragHost = captureMobileWorkspace()
      dragGroup = getTasksSnapshot().groupBy
      sourceCol =
        c.closest<HTMLElement>('[data-kanban-column-id]')?.getAttribute('data-kanban-column-id') ??
        null
      pointerId = e.pointerId
      startX = lastX = e.clientX
      startY = lastY = e.clientY
      const rect = c.getBoundingClientRect()
      offsetX = e.clientX - rect.left
      offsetY = e.clientY - rect.top
      timer = window.setTimeout(() => {
        timer = 0
        startDrag()
      }, 350)
    }

    const onPointerMove = (e: PointerEvent): void => {
      if (pointerId !== -1 && e.pointerId !== pointerId) return
      lastX = e.clientX
      lastY = e.clientY
      if (!dragging) {
        // A move before the long-press fires means the user is scrolling.
        if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
          window.clearTimeout(timer)
          timer = 0
          card = null
          taskId = null
          pointerId = -1
        }
        return
      }
      moveGhost(e.clientX, e.clientY)
      highlight(e.clientX, e.clientY)
    }

    const onPointerUp = (e: PointerEvent): void => {
      if (pointerId !== -1 && e.pointerId !== pointerId) return
      // Drop at the release point (a pointerup can land slightly off the last
      // move).
      lastX = e.clientX
      lastY = e.clientY
      if (dragging) {
        const col = columnUnder(lastX, lastY)?.getAttribute('data-kanban-column-id') ?? null
        if (col && col !== sourceCol && taskId) kanbanApplyMove(taskId, col, dragHost, dragGroup)
        suppressClickUntil = Date.now() + 400
      }
      reset()
    }

    // Only block native scroll once a drag is actually underway.
    const onTouchMove = (e: TouchEvent): void => {
      if (dragging) e.preventDefault()
    }
    // Swallow the click that a finger-lift after a drag would synthesize (it
    // would otherwise open the note).
    const onClick = (e: MouseEvent): void => {
      if (Date.now() < suppressClickUntil) {
        e.preventDefault()
        e.stopPropagation()
      }
    }

    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointermove', onPointerMove, true)
    document.addEventListener('pointerup', onPointerUp, true)
    document.addEventListener('pointercancel', onPointerUp, true)
    document.addEventListener('touchmove', onTouchMove, { passive: false })
    document.addEventListener('click', onClick, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointermove', onPointerMove, true)
      document.removeEventListener('pointerup', onPointerUp, true)
      document.removeEventListener('pointercancel', onPointerUp, true)
      document.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('click', onClick, true)
      reset()
    }
  }, [])
}

interface KanbanMoveState {
  taskId: string
  groupBy: KanbanGroupBy
  host: ReturnType<typeof captureMobileWorkspace>
  targets: Array<{ id: string; label: string }>
}

function KanbanMoveSheet(): React.JSX.Element | null {
  const [state, setState] = useState<KanbanMoveState | null>(null)
  useEffect(() => {
    const onMove = (e: Event): void => {
      const detail = (e as CustomEvent<{ taskId?: string; currentCol?: string | null }>).detail
      const taskId = detail?.taskId
      if (!taskId) return
      const groupBy = getTasksSnapshot().groupBy
      if (groupBy === 'folder') return
      // With lanes on, each column is a header plus one cell per lane, all
      // carrying its id: offer each column once.
      const cols = [...document.querySelectorAll<HTMLElement>('[data-kanban-column-id]')]
        .map((el) => el.getAttribute('data-kanban-column-id'))
        .filter((id): id is string => !!id)
      const targets = [...new Set(cols)]
        .filter((id) => id !== detail?.currentCol)
        .map((id) => ({ id, label: kanbanColumnHeaderTitle(id) ?? kanbanColumnLabel(groupBy, id) }))
      if (targets.length === 0) return
      setState({ taskId, groupBy, targets, host: captureMobileWorkspace() })
    }
    window.addEventListener('zen:kanban-move', onMove)
    return () => window.removeEventListener('zen:kanban-move', onMove)
  }, [])

  // System back dismisses the picker (see useSystemBackClose).
  useEffect(() => {
    const onBack = (e: Event): void => {
      if (!state) return
      setState(null)
      e.preventDefault()
    }
    window.addEventListener('zn:android-back', onBack)
    return () => window.removeEventListener('zn:android-back', onBack)
  }, [state])

  if (!state) return null

  const pick = (columnId: string): void => {
    const id = state.taskId
    setState(null)
    kanbanApplyMove(id, columnId, state.host, state.groupBy)
  }

  return (
    <>
      <div
        className="zn-mobile-sheet-backdrop"
        onClick={() => setState(null)}
        role="presentation"
      />
      <div className="zn-mobile-sheet" role="menu" aria-label="Move task to column">
        <SheetHandle onDismiss={() => setState(null)} />
        <div className="zn-mobile-sheet-title">Move to…</div>
        <div className="zn-mobile-sheet-scroll">
          <div className="zn-mobile-sheet-group">
            {state.targets.map((t) => (
              <button
                key={t.id}
                type="button"
                className="zn-mobile-sheet-row"
                onClick={() => pick(t.id)}
              >
                <Icon d={ICONS.sidebar} />
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}

/** Context-menu entries with no meaning on iOS, stripped wherever a menu
 *  opens (device-wide): there are no floating windows on iPadOS/iOS. */
const DEVICE_HIDDEN_MENU_ITEMS = new Set(['Open in Floating Window'])

function useContextMenuCleanup(): void {
  useEffect(() => {
    let raf = 0
    const apply = (): void => {
      for (const menu of document.querySelectorAll<HTMLElement>('div[role="menu"]')) {
        for (const item of menu.querySelectorAll<HTMLElement>('button, [role="menuitem"]')) {
          if (DEVICE_HIDDEN_MENU_ITEMS.has((item.textContent ?? '').trim())) item.remove()
        }
      }
    }
    const schedule = (): void => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(apply)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    schedule()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [])
}

/**
 * Settings → Vault → Location grows the mobile vault features (the desktop
 * switcher and remote-workspace sections are runtime-gated off there): the
 * phone layout gets a quick-switch list of every reachable vault plus
 * "New Vault…" and "Manage…" actions; the wider tablet layout keeps a compact
 * "Manage…" entry point into the same canonical manager, which is where remote
 * (self-hosted) vaults are added. Both are React islands inside the location
 * card (mobilizer pattern, no app-core changes). Switching keeps Settings
 * open — the location card updates in place.
 */
const SETTINGS_VAULT_ACTION_CLASS =
  'shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800'

/** The manager is the one canonical surface — rename, move, delete, remote,
 *  external folders all live there. It replaces Settings rather than stacking
 *  under it. */
function openVaultManagerFromSettings(): void {
  setSettingsVisible(false)
  window.setTimeout(() => openMobileSheet('vaults'), 30)
}

function SettingsVaultManageButton(): React.JSX.Element {
  return (
    <button
      type="button"
      className={SETTINGS_VAULT_ACTION_CLASS}
      onClick={openVaultManagerFromSettings}
    >
      Manage…
    </button>
  )
}

function SettingsVaultQuickSwitch(): React.JSX.Element {
  const shell = useShellSnapshot()
  const currentName = shell.vault?.name ?? null
  const currentRoot = shell.vault?.root ?? ''
  const { mode: workspaceMode, remoteProfileId, remoteProfiles } = useWorkspaceSnapshot()
  const [entries, setEntries] = useState<MobileVaultEntry[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    void listSwitchableVaults()
      .then((v) => alive && setEntries(v))
      .catch(() => {})
    void refreshRemoteProfiles()
    return () => {
      alive = false
    }
  }, [currentRoot])

  // Storage pref tracks the open tier through every switch path — including
  // external Files-app folders, whose friendly root varies by provider.
  const currentTier = workspaceMode === 'remote' ? 'remote' : getStoragePref()

  const run = (key: string, fn: () => Promise<unknown>): void => {
    setBusy(key)
    setError('')
    void fn()
      .catch((err) => setError(String((err as Error)?.message ?? err)))
      .finally(() => setBusy(null))
  }

  const hostOf = (baseUrl: string): string => baseUrl.replace(/^https?:\/\//, '')

  // One quiet list: name left, location right, a check on the current row —
  // the whole row is the tap target (Adib: the buttons-everywhere first cut
  // was "too busy"). Listing order is stable — switching must not reorder
  // rows under the user's finger; only the check moves.
  type Row = {
    key: string
    name: string
    loc: string
    current: boolean
    switchTo: () => Promise<unknown>
  }
  const rows: Row[] = [
    ...entries.map((e) => ({
      key: e.root,
      name: e.name,
      loc: e.tier === 'icloud' ? 'iCloud Drive' : e.tier === 'external' ? 'Folder' : 'On this device',
      current: currentTier === e.tier && e.name === currentName,
      switchTo: () => openLocalVault(e.root)
    })),
    ...remoteProfiles.map((p) => {
      const host = hostOf(p.baseUrl)
      return {
        key: p.id,
        name: p.name.replace(` (${host})`, '').trim() || p.name,
        loc: host,
        current: workspaceMode === 'remote' && p.id === remoteProfileId,
        switchTo: () => connectRemoteProfile(p.id)
      }
    })
  ]

  return (
    <div className="zn-settings-vaults">
      {error && <div className="zn-settings-vaults-error">{error}</div>}
      {rows.length > 1 &&
        rows.map((row) => (
          <button
            key={row.key}
            type="button"
            className="zn-settings-vaults-row"
            disabled={row.current || busy !== null}
            onClick={() => run(row.key, row.switchTo)}
          >
            <span className="zn-truncate">{row.name}</span>
            <span className="zn-settings-vaults-loc">
              {busy === row.key ? 'Opening…' : row.loc}
            </span>
            <span className="zn-settings-vaults-check">{row.current ? '✓' : ''}</span>
          </button>
        ))}
      <div className="zn-settings-vaults-btns">
        <button
          type="button"
          className={SETTINGS_VAULT_ACTION_CLASS}
          disabled={busy !== null}
          onClick={() =>
            run('new', () => promptNewVault(currentTier === 'icloud' ? 'icloud' : 'local'))
          }
        >
          New Vault…
        </button>
        <button
          type="button"
          className={SETTINGS_VAULT_ACTION_CLASS}
          disabled={busy !== null}
          onClick={openVaultManagerFromSettings}
        >
          Manage…
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Home names the open vault, one tap from the switcher (zennotesandroid#143).
// The drawer's header does both, but only once the drawer is open, so someone
// who keeps a work and a personal vault could not tell which one they were in.
// A tablet keeps the sidebar's vault menu, so this is phone only.
// ---------------------------------------------------------------------------
function HomeVaultChip(): React.JSX.Element {
  const name = useBrowseSnapshot().vault?.name ?? 'ZenNotes'
  return (
    <button
      type="button"
      className="zn-home-vault-chip"
      aria-label={`Current vault: ${name}. Switch vault`}
      onClick={() => openMobileSheet('vaults')}
    >
      <span>{name}</span>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
  )
}

function useHomeVaultChip(): void {
  useEffect(() => {
    if (!isPhoneWidth()) return
    const container = document.createElement('div')
    container.className = 'zn-home-vault-host'
    const root = ReactDOM.createRoot(container)
    root.render(<HomeVaultChip />)
    const sync = (): void => {
      const header = document.querySelector('[data-home-nav] header')
      if (header && container.parentElement !== header) header.appendChild(container)
    }
    const observer = new MutationObserver(sync)
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      root.unmount()
      container.remove()
    }
  }, [])
}

function useVaultSettingsRows(): void {
  useEffect(() => {
    const access = vaultSettingsAccessForLayout(isPhoneWidth())
    let container: HTMLElement | null = null
    let root: ReturnType<typeof ReactDOM.createRoot> | null = null
    const sync = (): void => {
      const host = document.querySelector<HTMLElement>(
        '[data-settings-search-id="vault-location"]'
      )
      // Settings closed: keep the root alive but detached — remounting on
      // every open (or on every SettingsModal re-render that replaces the
      // host row, e.g. a vault switch) blanks and re-fetches the island,
      // which reads as the whole card blinking. Moving the same container
      // back in preserves the live React tree and its state.
      if (!host) return
      // contains, not parentElement: on a tablet the container lives in the
      // row's button group, and re-placing it on every mutation would fire
      // this observer again forever.
      if (container && host.contains(container)) return
      if (!container) {
        container = document.createElement('div')
        // The phone wrapper — not the list inside it — is the row's flex child,
        // so it is what has to claim the full line (see mobile.css). On a
        // tablet, display: contents makes the compact Manage button a peer of
        // the row's own Change… button.
        container.className =
          access === 'quick-switch'
            ? 'zn-settings-vaults-host'
            : 'zn-settings-vaults-manage-host'
        root = ReactDOM.createRoot(container)
        root.render(
          access === 'quick-switch' ? <SettingsVaultQuickSwitch /> : <SettingsVaultManageButton />
        )
      }
      placeVaultSettingsIsland(host, container, access)
    }
    const observer = new MutationObserver(() => sync())
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      root?.unmount()
      container?.remove()
    }
  }, [])
}

// ---------------------------------------------------------------------------
// Settings → Appearance → Layout (#652). viewport.ts decides phone vs desktop
// from the hardware, and cannot see the cases where that is wrong: a tablet
// whose short side reads as a phone, or a tablet in a keyboard case that just
// wants the desktop layout. This row lets the user overrule it. It is mounted
// as a React island at the top of the Appearance section in BOTH layouts, so
// a tablet pushed to desktop can always find its way back. Applying reloads
// the page: every mobile hook samples the layout once at mount, and a reload
// is the one path that re-evaluates all of them consistently.
// ---------------------------------------------------------------------------

const LAYOUT_CHOICES: { mode: LayoutMode; label: string }[] = [
  { mode: 'auto', label: 'Automatic' },
  { mode: 'phone', label: 'Phone' },
  { mode: 'desktop', label: 'Desktop' }
]

/** Assert the system-bars preference at boot and re-assert it on resume:
 *  Android brings the system bars back on some background→foreground paths,
 *  and re-applying visible bars is a no-op (#22, #42). */
function useFullscreenChrome(): void {
  useEffect(() => {
    void applySystemBarsPreference()
    const listener = CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void applySystemBarsPreference()
    })
    return () => {
      void listener.then((handle) => handle.remove())
    }
  }, [])
}

// Android's own bars. Core's Status bar switch (under Chrome, on the same
// page) is ZenNotes' bar along the bottom, so this row names the top one by
// where it is rather than calling it a status bar too.
const SYSTEM_BARS_CHOICES: { mode: SystemBarsMode; label: string }[] = [
  { mode: 'shown', label: 'Shown' },
  { mode: 'status-hidden', label: 'No top bar' },
  { mode: 'immersive', label: 'Immersive' }
]

function SettingsSystemBarsRow(): React.JSX.Element {
  const [mode, setMode] = useState<SystemBarsMode>(() => getSystemBarsMode())
  const choose = (next: SystemBarsMode): void => {
    if (next === mode) return
    setSystemBarsMode(next)
    setMode(next)
  }
  return (
    <div className="zn-settings-layout">
      <div className="zn-settings-layout-text">
        <div className="zn-settings-layout-title">System bars</div>
        <div className="zn-settings-layout-desc">
          Hide Android’s status bar along the top (the clock and icons) for
          more room, or go immersive to hide the navigation bar too. Swipe
          from a hidden bar’s edge to peek at it.
        </div>
      </div>
      <div className="zn-settings-layout-seg" role="radiogroup" aria-label="System bars">
        {SYSTEM_BARS_CHOICES.map((choice) => (
          <button
            key={choice.mode}
            type="button"
            role="radio"
            aria-checked={mode === choice.mode}
            className={mode === choice.mode ? 'is-active' : ''}
            onClick={() => choose(choice.mode)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Settings → Appearance → Swipe gestures (#24). Three slots — swipe left,
// swipe right, pull down — each mapped to one action. Phone layout only: the
// gesture hooks themselves are phone-gated.
// ---------------------------------------------------------------------------

const SWIPE_CHOICES: (dir: 'left' | 'right') => { value: SwipeAction; label: string }[] = (
  dir
) => [
  { value: 'note', label: dir === 'left' ? 'Next note' : 'Previous' },
  { value: 'browse', label: 'Browse' },
  { value: 'outline', label: 'Outline' },
  { value: 'off', label: 'Off' }
]

const PULL_CHOICES: { value: PullAction; label: string }[] = [
  { value: 'palette', label: 'Commands' },
  { value: 'search', label: 'Search' },
  { value: 'new', label: 'New note' },
  { value: 'off', label: 'Off' }
]

function GestureSeg<T extends string>({
  label,
  value,
  choices,
  onPick
}: {
  label: string
  value: T
  choices: { value: T; label: string }[]
  onPick: (next: T) => void
}): React.JSX.Element {
  return (
    <div className="zn-settings-gestures-row">
      <span>{label}</span>
      <div className="zn-settings-layout-seg" role="radiogroup" aria-label={label}>
        {choices.map((choice) => (
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={value === choice.value}
            className={value === choice.value ? 'is-active' : ''}
            onClick={() => onPick(choice.value)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function SettingsGesturesRow(): React.JSX.Element {
  const [prefs, setPrefs] = useState<GesturePrefs>(() => getGesturePrefs())
  const update = (patch: Partial<GesturePrefs>): void => {
    const next = { ...prefs, ...patch }
    setGesturePrefs(next)
    setPrefs(next)
  }
  return (
    <div className="zn-settings-layout zn-settings-gestures">
      <div className="zn-settings-layout-text">
        <div className="zn-settings-layout-title">Swipe gestures</div>
        <div className="zn-settings-layout-desc">
          One-handed shortcuts over a note or a page such as Home, Tasks or
          Trash. A quick flick left or right, or a pull down from the top.
          Swiping in from the middle of the left screen edge opens Browse; to
          open Browse or the outline from anywhere, set a flick to it here.
          Previous, next and the outline need an open note.
        </div>
      </div>
      <div className="zn-settings-gestures-rows">
        <GestureSeg
          label="Swipe left"
          value={prefs.swipeLeft}
          choices={SWIPE_CHOICES('left')}
          onPick={(swipeLeft) => update({ swipeLeft })}
        />
        <GestureSeg
          label="Swipe right"
          value={prefs.swipeRight}
          choices={SWIPE_CHOICES('right')}
          onPick={(swipeRight) => update({ swipeRight })}
        />
        <GestureSeg
          label="Pull down"
          value={prefs.pullDown}
          choices={PULL_CHOICES}
          onPick={(pullDown) => update({ pullDown })}
        />
      </div>
    </div>
  )
}

function SettingsLayoutRow(): React.JSX.Element {
  const [mode, setMode] = useState<LayoutMode>(() => getLayoutMode())
  const showing = isPhoneWidth() ? 'phone' : 'desktop'
  const choose = (next: LayoutMode): void => {
    if (next === mode) return
    setLayoutMode(next)
    setMode(next)
    // Let the pressed state paint before the page goes away.
    window.setTimeout(() => window.location.reload(), 150)
  }
  return (
    <div className="zn-settings-layout">
      <div className="zn-settings-layout-text">
        <div className="zn-settings-layout-title">Layout</div>
        <div className="zn-settings-layout-desc">
          {mode === 'auto'
            ? `Automatic picks the ${showing} layout for this screen. Choose Desktop for a tablet with a keyboard, or Phone for the one-handed shell. Changing it reloads the app.`
            : 'Automatic lets the screen size decide. Changing it reloads the app.'}
        </div>
      </div>
      <div className="zn-settings-layout-seg" role="radiogroup" aria-label="Layout">
        {LAYOUT_CHOICES.map((choice) => (
          <button
            key={choice.mode}
            type="button"
            role="radio"
            aria-checked={mode === choice.mode}
            className={mode === choice.mode ? 'is-active' : ''}
            onClick={() => choose(choice.mode)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  )
}

const START_SCREEN_CHOICES: Array<{ value: StartScreen; label: string }> = [
  { value: 'last', label: 'Where I left off' },
  { value: 'home', label: 'Home' }
]

/**
 * Settings → Appearance → Start screen (island beside Layout / Swipe
 * gestures, phones only — the landing logic is usePhoneLayoutBoot's). A
 * user asked for Home instead of the last note after quitting the app.
 */
function SettingsStartScreenRow(): React.JSX.Element {
  const [value, setValue] = useState<StartScreen>(() => getStartScreen())
  const choose = (next: StartScreen): void => {
    setStartScreen(next)
    setValue(next)
  }
  return (
    <div className="zn-settings-layout">
      <div className="zn-settings-layout-text">
        <div className="zn-settings-layout-title">Start screen</div>
        <div className="zn-settings-layout-desc">
          {value === 'home'
            ? 'Opening the app lands on Home. Switching to another app and back keeps your place.'
            : 'Opening the app returns to the note or view you left. Choose Home to start fresh every time.'}
        </div>
      </div>
      <div className="zn-settings-layout-seg" role="radiogroup" aria-label="Start screen">
        {START_SCREEN_CHOICES.map((choice) => (
          <button
            key={choice.value}
            type="button"
            role="radio"
            aria-checked={value === choice.value}
            className={value === choice.value ? 'is-active' : ''}
            onClick={() => choose(choice.value)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function useLayoutSettingsRow(): void {
  useEffect(() => {
    let container: HTMLElement | null = null
    let root: ReturnType<typeof ReactDOM.createRoot> | null = null
    const sync = (): void => {
      // Anchor on the Theme card (the block carrying the theme-family search
      // target, walked up to the Appearance content's direct child) so the
      // island sits above it as a card of its own. Same keep-alive discipline
      // as the vault island: the container moves, the React tree survives.
      const family = document.querySelector<HTMLElement>(
        '[data-settings-search-id="theme-family"]'
      )
      let anchor: HTMLElement | null = family
      while (
        anchor &&
        !(anchor.parentElement?.className ?? '').split(/\s+/).includes('space-y-6')
      ) {
        anchor = anchor.parentElement
      }
      const parent = anchor?.parentElement
      if (!anchor || !parent) {
        // Category switched away: the content column is reused across panes,
        // so a sibling island left in place bleeds into the next pane (seen
        // as the Layout card rendering inside About). Detach — the React
        // root stays alive on the detached container, same keep-alive
        // discipline as above.
        container?.remove()
        return
      }
      if (container?.parentElement === parent && container.nextElementSibling === anchor) return
      if (!container) {
        container = document.createElement('div')
        container.className = 'zn-settings-layout-host'
        root = ReactDOM.createRoot(container)
        root.render(
          <>
            <SettingsLayoutRow />
            <SettingsSystemBarsRow />
            {isPhoneWidth() && <SettingsStartScreenRow />}
            {isPhoneWidth() && <SettingsGesturesRow />}
          </>
        )
      }
      parent.insertBefore(container, anchor)
    }
    const observer = new MutationObserver(() => sync())
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      root?.unmount()
      container?.remove()
    }
  }, [])
}

/**
 * Settings → Cloud → Sync in the background (island under the linked-vault
 * card, on every width: a tablet leaves the app the same way). What the
 * setting does is bridge/background-sync.ts's.
 */
function SettingsBackgroundSyncRow(): React.JSX.Element {
  const [enabled, setEnabled] = useState(() => backgroundSyncEnabled())
  const choose = (next: boolean): void => {
    setBackgroundSyncEnabled(next)
    setEnabled(next)
  }
  return (
    <div className="zn-settings-layout">
      <div className="zn-settings-layout-text">
        <div className="zn-settings-layout-title">Sync in the background</div>
        <div className="zn-settings-layout-desc">
          {enabled
            ? 'When you leave ZenNotes, it keeps going for a few seconds to send your latest changes. Android pauses it after that, so changes from your other devices arrive when you open it again.'
            : 'Leaving ZenNotes stops syncing at once. Anything not sent yet goes up when you open it again.'}
        </div>
      </div>
      <div className="zn-settings-layout-seg" role="radiogroup" aria-label="Sync in the background">
        {BACKGROUND_SYNC_CHOICES.map((choice) => (
          <button
            key={choice.label}
            type="button"
            role="radio"
            aria-checked={enabled === choice.value}
            className={enabled === choice.value ? 'is-active' : ''}
            onClick={() => choose(choice.value)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  )
}

const BACKGROUND_SYNC_CHOICES: Array<{ value: boolean; label: string }> = [
  { value: true, label: 'On' },
  { value: false, label: 'Off' }
]

function useCloudSettingsRow(): void {
  useEffect(() => {
    let container: HTMLElement | null = null
    let root: ReturnType<typeof ReactDOM.createRoot> | null = null
    const sync = (): void => {
      // Anchor on the vault card (app-core's cloud-vault section, walked up
      // to the Cloud page's direct child) and sit right below it, with the
      // keep-alive discipline of the Layout island: the container moves or
      // detaches, the React tree survives.
      const vaultCard = document.querySelector<HTMLElement>(
        '[data-settings-search-id="cloud-vault"]'
      )
      let anchor: HTMLElement | null = vaultCard
      while (
        anchor &&
        !(anchor.parentElement?.className ?? '').split(/\s+/).includes('space-y-6')
      ) {
        anchor = anchor.parentElement
      }
      const parent = anchor?.parentElement
      if (!anchor || !parent) {
        container?.remove()
        return
      }
      if (container?.parentElement === parent && container.previousElementSibling === anchor) return
      if (!container) {
        container = document.createElement('div')
        container.className = 'zn-settings-layout-host'
        root = ReactDOM.createRoot(container)
        root.render(<SettingsBackgroundSyncRow />)
      }
      parent.insertBefore(container, anchor.nextSibling)
    }
    const observer = new MutationObserver(() => sync())
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      root?.unmount()
      container?.remove()
    }
  }, [])
}

// ---------------------------------------------------------------------------
// Settings → About → GitHub links (Discord feedback, 2026-08-20: "About
// section has no link to Github"). App-core's About pane links only to
// lumarylabs.com; the project repo and the Android issue tracker — where
// this shell's bug reports actually go — are nowhere to be found. Mounted
// as a React island above the "Built by" block, in both layouts. Capacitor
// opens external hosts in the system browser, same as the existing
// lumarylabs.com anchors.
// ---------------------------------------------------------------------------

function SettingsGitHubLinks(): React.JSX.Element {
  return (
    <div className="zn-settings-github">
      <span className="zn-settings-github-label">Open source</span>
      <a
        href="https://github.com/ZenNotes/zennotes"
        target="_blank"
        rel="noreferrer"
      >
        ZenNotes on GitHub
      </a>
      <a
        href="https://github.com/ZenNotes/zennotesandroid/issues"
        target="_blank"
        rel="noreferrer"
      >
        Report an Android issue
      </a>
    </div>
  )
}

function useAboutGitHubLinks(): void {
  useEffect(() => {
    let container: HTMLElement | null = null
    let root: ReturnType<typeof ReactDOM.createRoot> | null = null
    const sync = (): void => {
      // Anchor on the "Built by" block (the About pane's one search target);
      // same keep-alive discipline as the vault and layout islands.
      const builtBy = document.querySelector<HTMLElement>(
        '[data-settings-search-id="lumary-labs"]'
      )
      const parent = builtBy?.parentElement
      if (!builtBy || !parent) {
        // Detach when About isn't showing so the island can't bleed into
        // another pane (the content column is reused across categories).
        container?.remove()
        return
      }
      if (container?.parentElement === parent && container.nextElementSibling === builtBy) return
      if (!container) {
        container = document.createElement('div')
        container.className = 'zn-settings-github-host'
        root = ReactDOM.createRoot(container)
        root.render(<SettingsGitHubLinks />)
      }
      parent.insertBefore(container, builtBy)
    }
    const observer = new MutationObserver(() => sync())
    observer.observe(document.body, { childList: true, subtree: true })
    sync()
    return () => {
      observer.disconnect()
      root?.unmount()
      container?.remove()
    }
  }, [])
}

/**
 * Long-press, swipe-left actions and swipe-right pin on app-core's note rows
 * (Home, Quick Notes, Tags, Archive, Trash) — the drawer rows' gestures
 * everywhere a note is listed (note-row-gestures.ts).
 */
function useNoteRowGestures(): void {
  useEffect(() => installNoteRowGestures(), [])
}

/** Caret stays above the keyboard's formatting toolbar (editor-keyboard-scroll.ts). */
function useEditorKeyboardScroll(): void {
  useEffect(() => installEditorKeyboardScroll(), [])
}

/** A field outside the note shows above the keyboard (field-keyboard-reveal.ts). */
function useFieldKeyboardReveal(): void {
  useEffect(() => (isPhoneWidth() ? installFieldKeyboardReveal() : undefined), [])
}

/** The keyboard's autocorrect / suggestions in the note body (editor-native-typing.ts). */
function useEditorNativeTyping(): void {
  useEffect(() => installEditorNativeTyping(), [])
}

function MobileShellRoot(): React.JSX.Element {
  useEffect(() => installImagePaste(), [])
  usePhoneLayoutBoot()
  useDrawerAutoClose()
  useSettingsMobilizer()
  useWikilinkTapNavigation()
  useBreadcrumbDrawerNav()
  useLongPressContextMenu()
  useNoteRowGestures()
  useEditorKeyboardScroll()
  useFieldKeyboardReveal()
  useEditorNativeTyping()
  usePlaceholderCleanup()
  useTagsEmptyStateHint()
  useEdgeSwipeDrawer()
  useNoteSwipeGestures()
  usePullDownAction()
  usePinchFontSize()
  useRightPanelCloseButton()
  useCalendarWeekMode()
  useDesktopCommandCleanup()
  useMobilePaletteCancel()
  useHeaderBackButton()
  useContextMenuCleanup()
  useKanbanMoveHandles()
  useKanbanCardDrag()
  useYouTubeLiteEmbeds()
  useVaultSettingsRows()
  useHomeVaultChip()
  useLayoutSettingsRow()
  useCloudSettingsRow()
  useAboutGitHubLinks()
  useAtlasTouchGestures()
  useSystemBackClose()
  useFullscreenChrome()
  const sheet = useMobileSheet()
  return (
    <>
      <MobileNav />
      <MobileDrawer />
      <NoteActionSheet />
      {sheet === 'vaults' && <VaultsSheet onClose={closeMobileSheet} />}
      <MobileEditorToolbar />
      <KanbanMoveSheet />
      <ShareChooserSheet />
    </>
  )
}

export function mountMobileShell(): void {
  document.documentElement.classList.add('zn-mobile')
  installReadOpenGuard()
  installPaletteHiddenRowGuard()
  // Pin state loads async from native Preferences; the drawer re-renders via
  // the pins subscription when it lands.
  void loadPins()
  const host = document.createElement('div')
  host.id = 'zn-mobile-shell'
  document.body.appendChild(host)
  ReactDOM.createRoot(host).render(
    <React.StrictMode>
      <MobileShellRoot />
    </React.StrictMode>
  )
}

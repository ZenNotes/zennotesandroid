import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import type { ShellNote } from '@zennotes/app-core/shell'
import { dailyShareClip, noteShareClip, sharePreview, shareTargetNotes } from './share-targets.ts'

// app-core's own clip resolver, the code that turns a clip back into a note
// (read from the installed build, not the public API, to prove the round trip).
const clipPlan = (await import(
  new URL('../../node_modules/@zennotes/app-core/dist/lib/clip-plan.js', import.meta.url).href
)) as {
  clipNotePath(settings: unknown, folder: string, name: string): string
  findClipNote(notes: readonly { path: string }[], path: string): { path: string } | null
}

function note(path: string, title: string, directory: string, folder: ShellNote['folder'], updatedAt: number): ShellNote {
  return { path, title, folder, directory, createdAt: 0, updatedAt }
}

describe('share targets (#171)', () => {
  it("appends to today's daily note quietly, in the vault the share was offered in", () => {
    assert.deepEqual(dailyShareClip('https://example.com', 'zn://vaults/My Vault'), {
      vaultRoot: 'zn://vaults/My Vault',
      action: 'daily',
      folder: '',
      name: null,
      text: 'https://example.com',
      position: 'append',
      silent: true
    })
  })

  it('names a picked note so app-core finds that very note, in either vault layout', () => {
    const inboxVault = [note('inbox/Projects/Reading list.md', 'Reading list', 'Projects', 'inbox', 1)]
    const rootVault = [note('Projects/Reading list.md', 'Reading list', 'Projects', 'inbox', 1)]
    for (const [settings, notes] of [
      [{ primaryNotesLocation: 'inbox' }, inboxVault],
      [{ primaryNotesLocation: 'root' }, rootVault]
    ] as const) {
      const clip = noteShareClip(notes[0], 'a link', null)
      assert.equal(clip.action, 'new')
      assert.equal(clip.position, 'append')
      const found = clipPlan.findClipNote(notes, clipPlan.clipNotePath(settings, clip.folder, clip.name!))
      assert.equal(found?.path, notes[0].path)
    }
  })

  it('offers notes from the notes area only, most recently changed first', () => {
    const picked = shareTargetNotes([
      note('inbox/Old.md', 'Old', '', 'inbox', 1),
      note('quick/Scratch.md', 'Scratch', '', 'quick', 9),
      note('archive/Gone.md', 'Gone', '', 'archive', 8),
      note('inbox/New.md', 'New', '', 'inbox', 5)
    ])
    assert.deepEqual(picked.map((n) => n.title), ['New', 'Old'])
  })

  it("previews the share's first line, shortened", () => {
    assert.equal(sharePreview('\n\n  https://example.com/a  \nmore'), 'https://example.com/a')
    const long = sharePreview('x'.repeat(200), 20)
    assert.equal(long.length, 20)
    assert.ok(long.endsWith('…'))
  })
})

describe('the share chooser', () => {
  const chooser = readFileSync(new URL('./share-chooser.tsx', import.meta.url), 'utf8')
  const main = readFileSync(new URL('../main.tsx', import.meta.url), 'utf8')
  const bridge = readFileSync(new URL('../bridge/mobile-bridge.ts', import.meta.url), 'utf8')

  it('feeds app-core through the bridge clip channel', () => {
    assert.match(bridge, /onClipRequested: onShareClipRequested/)
  })

  it('drains the stash only once the workspace is ready, after the app mounts', () => {
    const offer = chooser.slice(chooser.indexOf('export async function offerPendingShares('))
    assert.ok(offer.indexOf('await whenReady()') < offer.indexOf('await drainPendingShares()'))
    assert.ok(main.indexOf('mountMobileShell()') < main.indexOf('void offerPendingShares()'))
  })

  it('keeps a share dismissed without a choice as a new note', () => {
    const dismiss = chooser.slice(chooser.indexOf('function dismiss('), chooser.indexOf('export function ShareChooserSheet('))
    assert.match(dismiss, /saveAsNewNote\(body\)/)
  })

  it("hides Today's daily note while daily notes are off", () => {
    assert.match(chooser, /if \(dailyNotesEnabled\) \{\n\s+rows\.push\(\{\n\s+label: "Today's daily note"/)
  })
})

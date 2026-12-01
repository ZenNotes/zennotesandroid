import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { pullMayStart, type ScrollBox } from './pull-down.ts'

const vertical = (scrollTop = 0): ScrollBox => ({ scrollsX: false, scrollsY: true, columnLike: true, scrollTop })
/** overflow-y auto with content that fits: a short column, or a page with room to spare. */
const roomy: ScrollBox = { scrollsX: false, scrollsY: false, columnLike: true, scrollTop: 0 }
const sideways: ScrollBox = { scrollsX: true, scrollsY: false, columnLike: false, scrollTop: 0 }
const both = (scrollTop = 0): ScrollBox => ({ scrollsX: true, scrollsY: true, columnLike: true, scrollTop })

describe('pullMayStart', () => {
  it('starts on a note or the Tasks list at its top, and not below it', () => {
    assert.equal(pullMayStart([vertical()]), true)
    assert.equal(pullMayStart([vertical(120)]), false)
    assert.equal(pullMayStart([]), true)
  })

  it('never starts in a board column, even one flicked back to its top (2.96.0 walk)', () => {
    // The Tasks Kanban and a database Board: a column scroller inside the board's sideways scroller.
    assert.equal(pullMayStart([vertical(0), sideways]), false)
    assert.equal(pullMayStart([vertical(482), sideways]), false)
    // A short column answers as a long one does: a board's columns are all columns.
    assert.equal(pullMayStart([roomy, sideways]), false)
    // Between the columns, on the board itself, the pull is the page's.
    assert.equal(pullMayStart([sideways]), true)
  })

  it('keeps the pull on a short Tasks list or a page that does not scroll yet', () => {
    assert.equal(pullMayStart([roomy]), true)
    assert.equal(pullMayStart([roomy, roomy]), true)
  })

  it('keeps the pull on a wide code block or table inside a note at its top', () => {
    assert.equal(pullMayStart([sideways, vertical()]), true)
    assert.equal(pullMayStart([sideways, vertical(40)]), false)
    // A block styled overflow: auto, which reads as both ways but scrolls sideways only.
    assert.equal(pullMayStart([{ scrollsX: true, scrollsY: false, columnLike: true, scrollTop: 0 }, vertical()]), true)
  })

  it('leaves a scrolling box inside the page to itself', () => {
    assert.equal(pullMayStart([vertical(), vertical()]), false)
  })

  it('treats a database Table, which scrolls both ways, as the view it is', () => {
    assert.equal(pullMayStart([both()]), true)
    assert.equal(pullMayStart([both(30)]), false)
  })
})

describe('the pull-down gesture', () => {
  const shell = readFileSync(new URL('./MobileShell.tsx', import.meta.url), 'utf8')
  const gesture = shell.slice(shell.indexOf('function usePullDownAction('), shell.indexOf('function usePinchFontSize('))

  it('asks pullMayStart at touch start', () => {
    assert.match(gesture, /if \(!pullMayStart\(scrollChainOf\(target\)\)\) return/)
  })
})

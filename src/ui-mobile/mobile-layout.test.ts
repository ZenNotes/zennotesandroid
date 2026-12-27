import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import postcss from 'postcss'

const css = postcss.parse(readFileSync(new URL('./mobile.css', import.meta.url), 'utf8'))
function declaration(selector: string, property: string): string | undefined {
  let result: string | undefined
  css.walkRules(selector, (rule) => {
    rule.walkDecls(property, (decl) => { result = decl.value })
  })
  return result
}

test('Cloud footer reserves a touch-sized row below the phone floating navigation (#48)', () => {
  assert.equal(declaration('.zn-phone:has([data-cloud-sync-status])', '--zn-cloud-footer-height'), '44px')
  assert.equal(declaration('.zn-phone .h-8:has([data-cloud-sync-status])', 'height'), 'var(--zn-cloud-footer-height)')
  assert.equal(declaration('.zn-phone [data-cloud-sync-action]', 'min-height'), '44px')
  for (const selector of ['.zn-mobile-fab', '.zn-mobile-fab-menu', '.zn-mobile-fab-create', '.zn-mobile-fab-hint']) {
    assert.ok(declaration(selector, 'bottom')?.includes('var(--zn-cloud-footer-height, 0px)'), selector)
  }
})

test('nothing hides the Cloud footer row, so Cancel shows while a sign-in is connecting', () => {
  // Core's footer offers Cancel only in the 'connecting' phase, and a phone has no
  // other way out of a sign-in the browser never returns from. The iPhone hides the
  // strip outside attention; this shell must not, by phase or at all.
  css.walkRules((rule) => {
    if (!/cloud-sync|h-8:has/.test(rule.selector)) return
    rule.walkDecls((decl) => {
      const hides =
        (decl.prop === 'display' && decl.value.startsWith('none')) ||
        (decl.prop === 'visibility' && decl.value === 'hidden') ||
        (decl.prop === 'height' && /^0(px)?$/.test(decl.value))
      assert.equal(hides, false, `${rule.selector} { ${decl.prop}: ${decl.value} }`)
    })
  })
})

test('a view header filter stays above the Cloud footer in landscape with the keyboard up', () => {
  // The viewport is about 122 px there and the footer keeps 44 px of it, so the
  // 170 px Tasks header ran under the footer and covered the field's right end.
  // While the header holds the focus, only its title, count and field stay.
  const header = ".zn-mobile.zn-phone.zn-kb-open .zn-app-shell div[class*='border-b'][class*='py-3']:has(> h1):focus-within"
  const hidden = new Map<string, string>()
  css.walkRules((rule) => {
    for (const raw of rule.selectors) {
      const selector = raw.replace(/\s+/g, ' ').trim()
      if (!selector.startsWith(header)) continue
      const media = rule.parent?.type === 'atrule' ? (rule.parent as postcss.AtRule).params : ''
      rule.walkDecls('display', (decl) => { hidden.set(selector.slice(header.length).trim(), `${decl.value} @ ${media}`) })
    }
  })
  for (const part of ["> div[class*='ml-2']", '> .ml-auto > button']) {
    assert.equal(hidden.get(part), 'none @ (max-height: 500px) and (orientation: landscape)', part)
  }
  // Never the field, nor the title and count it leaves in the row.
  for (const part of ['> .ml-auto', '> .ml-auto > input', '> h1', '> span']) assert.equal(hidden.get(part), undefined, part)
  // And Chrome may not scroll #root to the caret there (it lifted the field 47 px),
  // nor may the rows under the header paint into the footer's band.
  const clips = new Map<string, string>()
  css.walkRules((rule) => {
    const selector = rule.selector.replace(/\s+/g, ' ').trim()
    const media = rule.parent?.type === 'atrule' ? (rule.parent as postcss.AtRule).params : ''
    rule.walkDecls('overflow', (decl) => { clips.set(selector, `${decl.value} @ ${media}`) })
  })
  const focused = ":has(div[class*='border-b'][class*='py-3']:focus-within > h1)"
  for (const box of [`#root:has(.zn-app-shell div[class*='border-b'][class*='py-3']:focus-within > h1)`, `.zn-app-shell [data-pane-id]${focused}`]) {
    assert.equal(clips.get(`.zn-mobile.zn-phone.zn-kb-open ${box}`), 'clip @ (max-height: 500px) and (orientation: landscape)', box)
  }
  // Core still builds the Tasks header this way: a switcher div with ml-2 and the
  // field and its buttons in an ml-auto group.
  const tasksView = readFileSync(new URL('../../node_modules/@zennotes/app-core/dist/components/TasksView.js', import.meta.url), 'utf8')
  assert.match(tasksView, /"data-tasks-header": true/)
  assert.match(tasksView, /className: "ml-2 flex shrink-0 items-center/)
  assert.match(tasksView, /className: "ml-auto flex max-w-full items-center gap-2"/)
})

test('the Cloud footer takes no tap while the keyboard is up, where the toolbar draws', () => {
  assert.equal(declaration('.zn-mobile.zn-phone.zn-kb-open [data-cloud-sync-action]', 'pointer-events'), 'none')
})

/** Like `declaration`, but finds a selector inside a comma-grouped rule. */
function groupedDeclaration(selector: string, property: string): string | undefined {
  let result: string | undefined
  css.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return
    rule.walkDecls(property, (decl) => { result = decl.value })
  })
  return result
}

test('the create row comes and goes with the dial: phone layout only, hidden by the keyboard (#101)', () => {
  for (const part of ['.zn-mobile-fab', '.zn-mobile-fab-menu', '.zn-mobile-fab-create']) {
    assert.equal(declaration(part, 'display'), 'none', part)
    assert.equal(groupedDeclaration(`.zn-phone ${part}`, 'display'), 'flex', part)
    assert.equal(groupedDeclaration(`.zn-mobile.zn-kb-open ${part}`, 'display'), 'none', part)
  }
})

test('Android editor compositing surfaces always paint the active theme (#49)', () => {
  for (const selector of ['.zn-mobile body', '.zn-mobile #root', '.zn-mobile .cm-editor']) {
    assert.equal(declaration(selector, 'background'), 'rgb(var(--z-bg))', selector)
  }
})

test('the wikilink hover preview card is hidden on touch, where no mouseout ever dismisses it', () => {
  let parentQuery: string | undefined
  let important = false
  css.walkRules('.zn-mobile .note-hover-preview', (rule) => {
    parentQuery = rule.parent?.type === 'atrule' ? (rule.parent as postcss.AtRule).params : undefined
    rule.walkDecls('display', (decl) => { important = decl.important === true })
  })
  assert.equal(declaration('.zn-mobile .note-hover-preview', 'display'), 'none')
  assert.equal(important, true)
  assert.equal(parentQuery, '(pointer: coarse)')
})

// Editor viewport clearance is owned by app-core's public host registration.
// Its installed-package browser check verifies the physical editor/menu bounds.

test('toasts on a phone sit where the dial column starts, clear of the ensō (#101)', () => {
  assert.equal(groupedDeclaration('.zn-phone [data-toast-host]', 'bottom'), declaration('.zn-mobile-fab-menu', 'bottom'))
  assert.equal(groupedDeclaration('.zn-phone [data-toast-host]', 'align-items'), 'center')
})

// Since WebView 140 the page draws under the system bars, so nothing may
// paint into an inset: Review sync changes left its last lines under the
// 3-button navigation bar, and a landscape bar covered right-edge buttons.
test('dialog sheets keep their content out of the navigation bar', () => {
  const sheet = ".zn-mobile.zn-phone .z-modal[role='presentation'] > [role='dialog']"
  assert.equal(groupedDeclaration(sheet, 'padding-bottom'), 'env(safe-area-inset-bottom)')
  assert.equal(groupedDeclaration(sheet, 'padding-left'), 'env(safe-area-inset-left)')
  assert.equal(groupedDeclaration(sheet, 'padding-right'), 'env(safe-area-inset-right)')
  // overflow:hidden would clip at the padding edge and let overflow paint
  // into the inset; a scroll puts the padding at the end instead.
  assert.equal(groupedDeclaration(sheet, 'overflow-y'), 'auto')
  const block = `${sheet}:not(.flex):not(.grid)`
  assert.equal(groupedDeclaration(block, 'display'), 'flex')
  assert.equal(groupedDeclaration(block, 'flex-direction'), 'column')
  let scrollerShrinks = false
  css.walkRules((rule) => {
    if (rule.selector.includes(':not(.flex):not(.grid)') && rule.selector.includes('overflow-y-auto')) {
      rule.walkDecls('min-height', (decl) => { scrollerShrinks = decl.value === '0' })
    }
  })
  assert.ok(scrollerShrinks, 'a vh-capped scroller in a block panel must be able to shrink')
})

test('full-screen phone surfaces clear every system bar edge, landscape sides included', () => {
  for (const selector of [
    '.zn-mobile.zn-phone .zn-app-shell',
    '.zn-mobile.zn-phone .z-palette > [role=\'dialog\']',
    '.zn-mobile.zn-phone [data-zn-settings]'
  ]) {
    const padding = groupedDeclaration(selector, 'padding') ?? ''
    for (const edge of ['top', 'right', 'bottom', 'left']) {
      assert.ok(padding.includes(`env(safe-area-inset-${edge})`), `${selector} ${edge}`)
    }
  }
  for (const selector of ['.zn-mobile-sheet', '.zn-phone .zn-mobile-drawer', '.zn-onboard']) {
    assert.ok(groupedDeclaration(selector, 'padding')?.includes('env(safe-area-inset-left)'), selector)
  }
})

test('a select row stacked in a column keeps its height; one on a toolbar line still fills it', () => {
  assert.equal(declaration('.zn-mobile.zn-phone .zn-app-shell div:has(> select)', 'flex'), '1')
  assert.equal(declaration('.zn-mobile.zn-phone .zn-app-shell .flex-col > div:has(> select)', 'flex'), 'none')
})

test('the date calendar hides its key help on phones and keeps Today on the right', () => {
  const hint = '.zn-mobile.zn-phone [data-date-picker] div.justify-between > span:first-child:not([data-date-picker-month])'
  assert.equal(declaration(hint, 'display'), 'none')
  assert.equal(declaration(`${hint} + button`, 'margin-left'), 'auto')
})

test("the Calendar sheet is the date calendar's full-screen phone sheet, with finger-sized days", () => {
  const panel = '.zn-mobile.zn-phone .zn-calendar-sheet > [data-calendar-panel]'
  assert.equal(groupedDeclaration(panel, 'position'), 'fixed')
  assert.ok(groupedDeclaration(panel, 'width')?.includes('100vw'))
  assert.equal(groupedDeclaration('.zn-mobile.zn-phone .zn-calendar-sheet button[data-cal-day]', 'min-height'), '42px')
})

test('a palette sub-list\'s Back row ends before the shell\'s Cancel', () => {
  assert.equal(declaration(".zn-mobile.zn-phone .z-palette [role='dialog'] div:has(> button[aria-label='Back to commands'])", 'padding-right'), '5rem')
  // The caption wraps; "‹ Back" stays on one line beside it.
  assert.equal(declaration(".zn-mobile.zn-phone .z-palette button[aria-label='Back to commands']", 'white-space'), 'nowrap')
  assert.equal(declaration(".zn-mobile.zn-phone .z-palette button[aria-label='Back to commands']", 'flex-shrink'), '0')
  const palette = readFileSync(new URL('../../node_modules/@zennotes/app-core/dist/components/CommandPalette.js', import.meta.url), 'utf8')
  assert.match(palette, /"aria-label": "Back to commands"/)
})

test("a database's selection bar fits a phone: the count on its own line, the actions under it", () => {
  assert.equal(declaration('.zn-mobile.zn-phone [data-db-selection-bar]', 'flex-wrap'), 'wrap')
  assert.equal(declaration('.zn-mobile.zn-phone [data-db-selection-bar] > span:first-child', 'flex-basis'), '100%')
  // Both of core's bars (rows selected, and editing picks) open with the count's span.
  const table = readFileSync(new URL('../../node_modules/@zennotes/app-core/dist/components/DatabaseTableView.js', import.meta.url), 'utf8')
  assert.equal(table.match(/"data-db-selection-bar": true, className: "flex [^"]*", children: \[_jsxs\("span"/g)?.length, 2)
  assert.match(table, /children: "Clear"/)
})

test('the corner where two scrollbars meet stays clear, as on the lanes board (core 2.80)', () => {
  // Core styles ::-webkit-scrollbar but not its corner, which Chromium paints white.
  assert.equal(declaration('.zn-mobile ::-webkit-scrollbar-corner', 'background'), 'transparent')
})

test('the Tasks Keys button stays off phones, and its sheet lists one group to a row (core 2.80)', () => {
  const sheet = readFileSync(new URL('../../node_modules/@zennotes/app-core/dist/components/TasksToolbar.js', import.meta.url), 'utf8')
  // Core's markup these rules hold to: the button's and the sheet's markers,
  // the sheet's two-column grid, its chips as <kbd>.
  assert.match(sheet, /"data-tasks-keys": true/)
  assert.match(sheet, /"data-tasks-keys-popover": true/)
  assert.match(sheet, /className: "grid grid-cols-2 gap-x-5 gap-y-3"/)
  assert.match(sheet, /_jsx\("kbd", \{ className: "inline-flex min-w-5 justify-center whitespace-nowrap/)
  assert.equal(declaration('.zn-mobile.zn-phone [data-tasks-keys]', 'display'), 'none')
  assert.equal(declaration('.zn-mobile [data-tasks-keys-popover] > .grid', 'grid-template-columns'), 'minmax(0, 1fr)')
  assert.equal(declaration('.zn-mobile [data-tasks-keys-popover] kbd', 'flex-shrink'), '0')
})

test("a card's subtask bar ends before the phone's move handle (core 2.80)", () => {
  const kanban = readFileSync(new URL('../../node_modules/@zennotes/app-core/dist/components/TasksKanban.js', import.meta.url), 'utf8')
  // The bar is core's full-width button inside the card; the handle is the
  // shell's 30 px square 4 px from the card's bottom-right corner.
  assert.match(kanban, /"data-kanban-progress": true/)
  assert.match(kanban, /className: "group\/summary mt-1\.5 flex w-full items-center gap-2/)
  assert.equal(declaration('.zn-phone .zn-kanban-move', 'width'), '30px')
  assert.equal(declaration('.zn-phone .zn-kanban-move', 'right'), '4px')
  assert.equal(declaration('.zn-mobile.zn-phone [data-kanban-task-id] [data-kanban-progress]', 'padding-right'), '34px')
})

test('the keyboard never hides the header that holds the rename field, and never hides it in portrait (#151)', () => {
  // Core's rename field is the title crumb in the note's header. A rule that
  // hides the header while the keyboard is up takes the focused field with it:
  // the field blurs, the keyboard drops and the rename never happens. A phone
  // in portrait reaches max-height: 500px too once a tall keyboard is up
  // (360x800 less a keyboard with a number row), so only landscape may hide it,
  // and only while the focus is elsewhere.
  const editorPane = readFileSync(
    new URL('../../node_modules/@zennotes/app-core/dist/components/EditorPane.js', import.meta.url),
    'utf8'
  )
  assert.match(editorPane, /"data-note-title-input": ""/)
  let hidingRules = 0
  css.walkRules((rule) => {
    if (!rule.selectors.some((s) => s.includes('.zn-kb-open') && s.includes('header.glass-header'))) return
    rule.walkDecls('display', (decl) => {
      if (decl.value !== 'none') return
      hidingRules += 1
      const media = rule.parent?.type === 'atrule' ? (rule.parent as postcss.AtRule).params : ''
      assert.match(media, /\(orientation: landscape\)/, `${rule.selector} is hidden under @media ${media}`)
      // In landscape too, never the header that holds the focused field.
      assert.match(rule.selector, /header\.glass-header:not\(:focus-within\)/, rule.selector)
    })
  })
  assert.equal(hidingRules, 1)
})

test('a tablet has no title bar, and its frame reaches the screen edge unless navigation buttons are there', () => {
  assert.equal(declaration('.zn-mobile .glass-titlebar', 'display'), 'none')
  const shell = '.zn-mobile:not(.zn-phone) .zn-app-shell'
  assert.equal(declaration(shell, 'padding-bottom'), 'var(--zn-nav-buttons)')
  const clamp = declaration(shell, '--zn-nav-buttons')?.replace(/\s+/g, ' ')
  assert.match(clamp ?? '', /^clamp\( 0px, \(env\(safe-area-inset-bottom, 0px\) - 40px\) \* 1000, env\(safe-area-inset-bottom, 0px\) \)$/)
  // Views end with the clearance the frame no longer gives them.
  const spacer = groupedDeclaration(`${shell} > .flex-1 [data-preview-scroll]::after`, 'height')
  assert.equal(spacer, 'var(--zn-shell-bottom)')
  // A pane above the status bar, and anything above the keyboard, needs none.
  for (const above of [
    `${shell} :has(> div.h-8.shrink-0.justify-between.text-xs)`,
    '.zn-mobile.zn-kb-open:not(.zn-phone) .zn-app-shell > .flex-1'
  ]) {
    assert.equal(groupedDeclaration(above, '--zn-shell-bottom'), '0px', above)
  }
})

test('a Settings page scrolls to the screen edge on a phone, and its end clears the bar there', () => {
  const page = ".zn-mobile.zn-phone [data-zn-settings][data-zn-view='detail']"
  assert.equal(declaration(page, 'padding-bottom'), 'var(--zn-nav-buttons)')
  assert.equal(declaration(`${page} .overflow-y-auto.px-7.py-6::after`, 'height'), 'calc(env(safe-area-inset-bottom, 0px) - var(--zn-nav-buttons))')
})

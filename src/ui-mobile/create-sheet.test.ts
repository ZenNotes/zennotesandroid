import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

describe('The New… sheet', () => {
  const shell = readFileSync(new URL('./MobileShell.tsx', import.meta.url), 'utf8')
  const commands = readFileSync(
    new URL('../../node_modules/@zennotes/app-core/dist/lib/commands.js', import.meta.url),
    'utf8'
  )
  const sheet = shell.slice(shell.indexOf('function CreateSheet('), shell.indexOf('function showCalendar('))

  it('offers New Kanban right after New database, through core', () => {
    const database = sheet.indexOf("runCommand('database.new')")
    const kanban = sheet.indexOf("runCommand('database.new.kanban')")
    const folder = sheet.indexOf('newFolder())')
    assert.ok(database > 0, 'New database row')
    assert.ok(kanban > database, 'New Kanban comes after New database')
    assert.ok(folder > kanban, 'and before New folder')
    assert.match(sheet.slice(kanban), /^runCommand\('database\.new\.kanban'\)\)\}\n\s+>\n\s+<Icon d=\{ICONS\.\w+\} \/>\n\s+New Kanban\n/)
  })

  it('names a command the adopted core registers', () => {
    assert.match(commands, /id: 'database\.new\.kanban',\n\s+title: 'New Kanban'/)
  })
})

describe('The One line a day journal', () => {
  const shell = readFileSync(new URL('./MobileShell.tsx', import.meta.url), 'utf8')
  const drawer = readFileSync(new URL('./MobileDrawer.tsx', import.meta.url), 'utf8')
  const navigation = readFileSync(
    new URL('../../node_modules/@zennotes/app-core/dist/navigation.js', import.meta.url),
    'utf8'
  )

  it('opens a page the adopted core has', () => {
    assert.match(navigation, /case 'one-line':/)
  })

  it('is offered in the create sheet and the drawer, only while it is on', () => {
    for (const source of [shell, drawer]) {
      assert.match(source, /\{oneLineEnabled && \(\s*<button[^]*?openAppPage\('one-line'\)/)
    }
  })

  it('goes by the name this vault gives it in the drawer', () => {
    assert.match(drawer, /<Icon d=\{D\.oneLine\} \/>\s*<span className="zn-truncate">\{oneLineName\}<\/span>/)
  })
})

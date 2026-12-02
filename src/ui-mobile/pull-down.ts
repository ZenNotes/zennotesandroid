/**
 * Where the pull-down quick action may start (issue #24): only where a
 * downward drag has nothing else to scroll.
 *
 * The gesture used to look at the nearest scrollable element only and start
 * whenever it sat at its top. A board column (the Tasks Kanban, a database
 * Board) is a vertical scroller inside the board's sideways scroller, so a
 * column flicked back to its top read scrollTop 0, and the next downward
 * flick in it opened the command palette (2.96.0 candidate walk). A pull
 * inside a column must scroll the column or do nothing.
 *
 * So a pull starts only when every vertical scroller from the finger outwards
 * is at its top, the finger is not in a board column (a box that scrolls
 * vertically, long enough to or not, inside a sideways scroller: a short and a
 * long column of one board answer the same), and not in a scroller nested
 * inside another vertical scroller (a scrolling box within the page). The
 * view's own scroller (a note, the Tasks list, a database Table) keeps the
 * gesture. A sideways scroller INSIDE the view's scroller, such as
 * a wide code block or table in a note, is not a column: a pull that starts
 * on it still counts, as before.
 *
 * Kept apart from the DOM so node --test covers it; MobileShell builds the
 * chain from the touch target.
 */

/** One element from the touch target outwards, as the gesture sees it. */
export interface ScrollBox {
  /** It scrolls sideways: overflow-x auto/scroll and wider content. */
  readonly scrollsX: boolean
  /** It scrolls vertically: overflow-y auto/scroll and taller content. */
  readonly scrollsY: boolean
  /** overflow-y auto/scroll, whether or not its content is tall enough yet. */
  readonly columnLike: boolean
  readonly scrollTop: number
}

/** Whether a pull may start on a target whose ancestors are `chain`, nearest first. */
export function pullMayStart(chain: readonly ScrollBox[]): boolean {
  let insideVertical = false
  let insideColumnLike = false
  for (const box of chain) {
    // A column inside a board scrolls on its own: the pull is its scroll.
    if (box.scrollsX && insideColumnLike) return false
    if (box.scrollsY) {
      if (box.scrollTop > 0) return false
      // A vertical scroller inside another one: the inner one owns the drag.
      if (insideVertical) return false
      insideVertical = true
    }
    if (box.columnLike) insideColumnLike = true
  }
  return true
}

/** The chain for an element, nearest first, up to (not including) the body. */
export function scrollChainOf(el: Element | null): ScrollBox[] {
  const chain: ScrollBox[] = []
  for (let n = el as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
    const style = getComputedStyle(n)
    const scrollsX = /(auto|scroll)/.test(style.overflowX) && n.scrollWidth > n.clientWidth + 1
    const columnLike = /(auto|scroll)/.test(style.overflowY)
    const scrollsY = columnLike && n.scrollHeight > n.clientHeight + 1
    if (scrollsX || columnLike) chain.push({ scrollsX, scrollsY, columnLike, scrollTop: n.scrollTop })
  }
  return chain
}

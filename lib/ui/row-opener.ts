import type { KeyboardEvent } from "react";

/**
 * A table row that opens something when clicked, made usable from the
 * keyboard too (25 December 2026): it takes focus with Tab, and Enter or Space
 * opens it. Before, the rows answered a mouse click only.
 *
 * A key pressed on something inside the row (a link or a button in a cell)
 * is left to that control. Spread the result on the <tr>:
 *   <tr {...rowOpener(() => pickPerson(m.id))}>
 */
export function rowOpener(open: () => void) {
  return {
    tabIndex: 0,
    "data-clickable": "",
    onClick: () => open(),
    onKeyDown: (event: Pick<KeyboardEvent, "key" | "target" | "currentTarget" | "preventDefault">) => {
      if (event.target !== event.currentTarget) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      open();
    },
  };
}

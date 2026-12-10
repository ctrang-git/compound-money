// Whose key is Enter? The desktop Spending table and its transaction dialog
// both give Enter a meaning of their own (open the selected row, Next), and
// both have buttons that keep focus after a click.

/**
 * True when the event's target is a control the keyboard moved to (it wears the
 * focus ring): Enter is that control's to act on. A control that only has focus
 * because the pointer clicked it doesn't hold Enter: pressing it there means the
 * screen's own action, not "click that again".
 */
export function holdsEnter(target: EventTarget | null): boolean {
  const control = target instanceof Element ? target.closest('button, a, summary, [role="option"]') : null
  if (!control) return false
  try { return control.matches(':focus-visible') } catch { return true }
}

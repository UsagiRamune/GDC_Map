/**
 * True when keyboard input is going into a text field, so single-key shortcuts must stay out of
 * the way. Sliders, checkboxes and buttons don't take text, so shortcuts keep working while one
 * of those has focus.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  return target instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button'].includes(target.type)
}

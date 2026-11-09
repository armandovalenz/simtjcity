// Must fail: a string literal in aria-label.
export function IconButton() {
  return <button type="button" aria-label="Close" />;
}

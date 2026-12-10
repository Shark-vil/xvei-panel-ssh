export function terminalShortcut(event, hasSelection) {
  if (event.altKey || event.isComposing) return;
  const key = event.key.toLowerCase();
  if (key === 'insert' && event.shiftKey && !event.ctrlKey && !event.metaKey) return 'paste';
  if (!event.ctrlKey && !event.metaKey) return;
  // Physical codes also work when the active keyboard layout is Cyrillic.
  if (key === 'v' || event.code === 'KeyV') return 'paste';
  if (key === 'insert') return 'copy';
  if (key === 'c' || event.code === 'KeyC') {
    if (event.shiftKey || event.metaKey || hasSelection) return 'copy';
    return 'interrupt';
  }
  if (key === 'a' || event.code === 'KeyA') return event.shiftKey || event.metaKey ? 'select-all' : 'line-start';
}

export function terminalPaste(text) {
  return text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').replace(/\n+$/, '');
}

export const defaultShortcuts = { comment: 'Ctrl+K', uncomment: 'Ctrl+Shift+K', search: 'Ctrl+F', format: 'Ctrl+Shift+F', save: 'Ctrl+S' };
export const shortcutLabels = { comment: 'Закомментировать', uncomment: 'Раскомментировать', search: 'Поиск', format: 'Форматировать документ', save: 'Применить конфигурацию' };
const shortcutPattern = /^(?:(?:Ctrl|Meta|Alt|Shift)\+)+[A-Z0-9]+$/;

export function shortcutFromEvent(event) {
  if (event.isComposing || event.repeat || !(event.ctrlKey || event.metaKey || event.altKey)) return;
  const match = /^(?:Key([A-Z])|Digit([0-9])|(F(?:[1-9]|1[0-2])))$/.exec(event.code);
  if (!match) return;
  return [event.ctrlKey && 'Ctrl', event.metaKey && 'Meta', event.altKey && 'Alt', event.shiftKey && 'Shift', match[1] || match[2] || match[3]].filter(Boolean).join('+');
}

export function readShortcuts(value) {
  try {
    const saved = JSON.parse(value);
    const { save, ...result } = defaultShortcuts;
    for (const id of Object.keys(result)) {
      if (typeof saved?.[id] === 'string' && shortcutPattern.test(saved[id])) result[id] = saved[id];
    }
    const used = new Set(Object.values(result));
    result.save = typeof saved?.save === 'string' && shortcutPattern.test(saved.save)
      ? saved.save
      : [save, 'Ctrl+Shift+S', 'Ctrl+Alt+S', 'Alt+S', 'Ctrl+Alt+Shift+S'].find(key => !used.has(key));
    return new Set(Object.values(result)).size === Object.keys(result).length ? result : { ...defaultShortcuts };
  } catch { return { ...defaultShortcuts }; }
}

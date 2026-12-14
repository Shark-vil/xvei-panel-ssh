export function keepDrafts(previous, found, drafts) {
  const services = new Map(found.map(service => [service.id, service]));
  for (const old of previous) {
    if (!drafts.has(old.id)) continue;
    const current = services.get(old.id);
    if (current && current.file === old.file && current.format === old.format) continue;
    services.set(old.id, {
      ...old, stale: true, readOnly: true, controllable: false, state: 'missing',
      reason: 'Служба или путь к файлу изменились. Скопируйте черновик перед сбросом или обновите список после восстановления службы.'
    });
  }
  return [...services.values()];
}

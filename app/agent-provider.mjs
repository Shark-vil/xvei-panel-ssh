export const openRouter = 'https://openrouter.ai/api/v1';
export const fileLimit = 1024 * 1024;

export function apiBase(value) {
  const base = value.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  return /^https:\/\/openrouter\.ai(?::443)?(?:\/api(?:\/v1)?)?$/i.test(base) ? openRouter : base;
}

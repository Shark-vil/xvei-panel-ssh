const repository = 'Shark-vil/xvei-panel-ssh';
const releasePage = 'https://github.com/' + repository + '/releases';
const versionPattern = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function newerVersion(tag, installed) {
  const latest = versionPattern.exec(tag);
  const current = versionPattern.exec(installed);
  if (!latest || !current) return false;
  for (let part = 1; part <= 3; part++) {
    const difference = BigInt(latest[part]) - BigInt(current[part]);
    if (difference) return difference > 0;
  }
  return false;
}

export async function checkLatest(current, request = fetch) {
  const response = await request('https://api.github.com/repos/' + repository + '/releases/latest', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'XVEI-Panel-SSH/' + current },
    signal: AbortSignal.timeout(10000), redirect: 'error'
  });
  if (response.status === 404) return { current, latest: null, update: false };
  if (!response.ok) throw new Error('GitHub не ответил на проверку обновлений (HTTP ' + response.status + ').');
  const release = await response.json();
  if (release.draft || release.prerelease || !versionPattern.test(release.tag_name)) return { current, latest: null, update: false };
  return { current, latest: release.tag_name.replace(/^v/, ''), update: newerVersion(release.tag_name, current) };
}

export function updatePage(tag) {
  return typeof tag === 'string' && versionPattern.test(tag) ? releasePage + '/tag/v' + tag.replace(/^v/, '') : releasePage;
}

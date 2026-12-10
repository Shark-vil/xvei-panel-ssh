import React, { useEffect, useState } from 'react';
import { Play } from 'lucide-react';

const tests = {
  trace: 'IP, страна и TLS',
  http: 'HTTP · HTML',
  dns: 'DNS через HTTPS · JSON',
  download: 'Скачивание · 10 МБ',
  upload: 'Отдача · 5 МБ'
};
const defaults = { host: '127.0.0.1', port: '1080', version: 'socks5h', username: '', password: '' };
const number = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 });
const displayNames = new Intl.DisplayNames(['ru'], { type: 'region', fallback: 'none' });

function resultText(result) {
  if (result.error) return result.error;
  const details = [];
  if (result.ip) {
    const country = /^[A-Z]{2}$/.test(result.loc || '') ? displayNames.of(result.loc) || result.loc : '';
    details.push(result.ip, country, result.colo && `ЦОД Cloudflare ${result.colo}`, result.http, result.tls);
    if (result.warp && result.warp !== 'off') details.push(`WARP ${result.warp}`);
  }
  if (result.addresses) details.push(result.addresses.join(', '));
  if (result.mbps !== undefined) details.push(`${number.format(result.mbps)} Мбит/с`);
  details.push(`HTTP ${result.status}`, `первый байт ${result.ttfbMs} мс`, `всего ${result.durationMs} мс`);
  return details.filter(Boolean).join(' · ');
}

export function SocksTests({ id, revision }) {
  const [discovery, setDiscovery] = useState(null);
  const [selected, setSelected] = useState('');
  const [endpoint, setEndpoint] = useState(defaults);
  const [results, setResults] = useState({});
  const [running, setRunning] = useState('');

  useEffect(() => {
    let active = true;
    window.panel.socksEndpoints(id).then(
      data => { if (active) setDiscovery(data); },
      error => { if (active) setDiscovery({ endpoints: [], error: error.message }); }
    );
    return () => { active = false; };
  }, [id, revision]);

  function choose(key) {
    const entry = discovery?.endpoints.find(item => endpointKey(item) === key);
    setSelected(key);
    setEndpoint(entry ? { ...defaults, host: entry.host, port: entry.port } : defaults);
    setResults({});
  }

  function field(key) {
    return event => {
      setEndpoint(current => ({ ...current, [key]: event.target.value }));
      if (key === 'host' || key === 'port') setSelected('');
      setResults({});
    };
  }

  async function run(kinds) {
    setResults(current => Object.fromEntries(Object.entries(current).filter(([kind]) => !kinds.includes(kind))));
    for (const kind of kinds) {
      setRunning(kind);
      let result;
      try { result = await window.panel.socksTest(id, endpoint, kind); }
      catch (error) { result = { error: error.message }; }
      setResults(current => ({ ...current, [kind]: result }));
    }
    setRunning('');
  }

  const ready = endpoint.host.trim() && Number(endpoint.port) >= 1 && Number(endpoint.port) <= 65535;
  const preset = discovery?.endpoints.find(item => endpointKey(item) === selected);
  return <section className="service-view socks-tests">
    <div className="section-toolbar"><h2>Проверка SOCKS</h2></div>
    <p className="muted">Запросы выполняются с SSH-сервера через выбранный прокси. Тестовые сервисы: Cloudflare, Google Public DNS и example.com (IANA).</p>
    <form className="profile-form" onSubmit={event => { event.preventDefault(); if (!running && ready) void run(Object.keys(tests)); }}>
      <fieldset disabled={Boolean(running)}>
        <label>Прокси из конфигурации<select value={preset ? selected : ''} onChange={event => choose(event.target.value)} disabled={!discovery?.endpoints.length}>
          <option value="">{discovery ? 'Ввести адрес вручную' : 'Поиск SOCKS в конфигурациях…'}</option>
          {discovery?.endpoints.map((item, index) => <option key={index} value={endpointKey(item)}>{item.label} · {item.host}:{item.port}</option>)}
        </select></label>
        {discovery?.error && <p className="banner warning">{discovery.error}</p>}
        {Boolean(discovery?.unreadable?.length) && <p className="banner warning">Не удалось прочитать конфигурации: {discovery.unreadable.join(', ')}</p>}
        <div className="socks-fields">
          <label>Адрес<input required value={endpoint.host} onChange={field('host')} /></label>
          <label>Порт<input required type="number" min="1" max="65535" value={endpoint.port} onChange={field('port')} /></label>
          <label>Версия<select value={endpoint.version} onChange={event => {
            const version = event.target.value;
            setEndpoint(current => ({ ...current, version, password: version === 'socks4a' ? '' : current.password }));
            setResults({});
          }}><option value="socks5h">SOCKS5</option><option value="socks4a">SOCKS4a</option></select></label>
          <label>Логин<input autoComplete="off" value={endpoint.username} onChange={field('username')} required={preset?.auth} /></label>
          {endpoint.version === 'socks5h' && <label>Пароль<input type="password" autoComplete="off" value={endpoint.password} onChange={field('password')} /></label>}
        </div>
      </fieldset>
      <div className="inline"><button className="primary" type="submit" disabled={Boolean(running) || !ready}><Play size={15} />Проверить всё</button></div>
      <ul className="socks-results">
        {Object.entries(tests).map(([kind, label]) => <li key={kind}>
          <div><strong>{label}</strong>
            <p className={results[kind]?.error ? 'socks-error' : 'muted'} aria-live="polite">
              {running === kind ? 'Выполняется…' : results[kind] ? resultText(results[kind]) : 'Ожидает запуска'}
            </p>
          </div>
          <button type="button" disabled={Boolean(running) || !ready} onClick={event => {
            if (event.currentTarget.form.reportValidity()) void run([kind]);
          }} aria-label={`Проверить: ${label}`}>Проверить</button>
        </li>)}
      </ul>
    </form>
  </section>;
}

function endpointKey({ label, host, port }) {
  return JSON.stringify([label, host, port]);
}

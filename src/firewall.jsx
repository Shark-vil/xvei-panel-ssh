import React, { useEffect, useState } from 'react';

export function Firewall({ id, connected, markDirty, proposal, dismissProposal }) {
  const [state, setState] = useState(null);
  const [port, setPort] = useState('');
  const [protocol, setProtocol] = useState('tcp');
  const [action, setAction] = useState('allow');
  const [source, setSource] = useState('');
  const [changes, setChanges] = useState([]);
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState([]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(fn) {
    setBusy(true);
    setError('');
    try { await fn(); } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  function refresh() {
    setPreview(null);
    return run(async () => {
      setState(await window.panel.firewall(id, 'status'));
    });
  }
  useEffect(() => {
    setState(null);
    if (connected) void refresh();
  }, [id, connected]);
  useEffect(() => {
    markDirty(id, 'ufw', changes.length > 0);
    return () => markDirty(id, 'ufw', false);
  }, [id, markDirty, changes.length > 0]);

  function add(change) {
    setChanges(previous => [...previous, change]);
    setPreview(null);
  }
  const target = port + '/' + protocol;
  const needsConfirmation = preview?.some((item, index) => selected[index] && item.ssh);
  return <section className="service-view profile-form">
    <div className="section-toolbar"><h2>Правила UFW</h2>{busy && <span role="status">Выполняется…</span>}<button disabled={busy} onClick={refresh}>Обновить</button></div>
    {error && <p className="banner error" role="alert">{error}</p>}
    {state && <>
      <p>{!state.available ? 'UFW не установлен.' : state.active ? 'UFW активен.' : 'UFW выключен.'}
        {' '}Порты SSH: {state.ssh.join(', ') || 'не определены'}.
        {state.peer && <> Текущий клиент: <code>{state.peer}</code>.</>}</p>
      {proposal && <>
        <h3>Предложение AI · До → после</h3>
        {proposal.preview.map(({ before, after }, index) => <div key={index}><code>{before}</code> → <code>{after}</code></div>)}
        {changes.length > 0 && <p>Сначала примените или уберите локальные изменения UFW.</p>}
        <button disabled={busy || changes.length > 0} onClick={() => void run(async () => {
          setState(await window.panel.firewall(id, 'apply', {
            revision: proposal.revision, changes: proposal.changes, proposalId: proposal.id
          }));
          dismissProposal(proposal.id);
        })}>Применить предложение AI</button>
      </>}
      <h3>Правила на сервере</h3>
      {state.rules.map(item => <div className="data-row" key={item.text}>
        <span><code>{item.text}</code><small>{item.managed ? 'XVEI' : 'Ручное'}</small></span>
        {item.managed && <button disabled={busy || !state.active || changes.some(c => c.text === item.text)}
          onClick={() => add({ op: 'remove', text: item.text })}>Удалить</button>}
      </div>)}
      {!state.rules.length && <p>Правил пока нет.</p>}
      {state.suggestions?.length > 0 && <><h3>Порты служб XVEI</h3>
        {state.suggestions.map(target => <div className="data-row" key={target}><span>{target}</span>
          <button disabled={busy || changes.some(c => c.target === target)} onClick={() => add({ op: 'add', action: 'allow', target })}>Разрешить</button>
          <button disabled={busy || changes.some(c => c.target === target)} onClick={() => add({ op: 'exclude', target })}>Не предлагать</button>
        </div>)}</>}
      <form className="profile-form" onSubmit={event => {
        event.preventDefault();
        add(action === 'exclude' ? { op: action, target } : { op: 'add', target, action, source: source.trim() });
      }}>
        <div className="form-grid">
          <label>Действие<select value={action} onChange={event => setAction(event.target.value)}>
            <option value="allow">Разрешить входящие</option><option value="deny">Блокировать входящие</option>
            <option value="exclude">Не предлагать открытие</option>
          </select></label>
          <label>Порт<input type="number" min="1" max="65535" required value={port} onChange={event => setPort(event.target.value)} /></label>
          <label>Протокол<select value={protocol} onChange={event => setProtocol(event.target.value)}><option value="tcp">TCP</option><option value="udp">UDP</option></select></label>
          {action !== 'exclude' && <label>Источник<input placeholder="Любой IP или подсеть" value={source} onChange={event => setSource(event.target.value)} /></label>}
        </div>
        <button disabled={busy || action !== 'exclude' && !state.active}>Добавить в список изменений</button>
      </form>
      {state.excluded.length > 0 && <><h3>Не предлагать открытие</h3>
        {state.excluded.map(target => <div className="data-row" key={target}><span>{target}</span>
          <button disabled={busy} onClick={() => add({ op: 'include', target })}>Снова предлагать</button></div>)}</>}
      {changes.length > 0 && !preview && <>
        <h3>Изменения ({changes.length})</h3>
        {changes.map((change, index) => <div className="data-row" key={index}><span>
          {change.text || [change.target, { allow: 'разрешить', deny: 'блокировать', exclude: 'не предлагать', include: 'снова предлагать' }[change.action || change.op], change.source].filter(Boolean).join(' · ')}
        </span><button disabled={busy} onClick={() => setChanges(previous => previous.filter((_, i) => i !== index))}>Убрать</button></div>)}
        <button disabled={busy} onClick={() => void run(async () => {
          setPreview(await window.panel.firewall(id, 'preview', { revision: state.revision, changes }));
          setSelected(changes.map(() => true));
          setConfirmed(false);
        })}>Предпросмотр</button>
      </>}
      {preview && <><h3>До → после</h3>
        {preview.map(({ before, after }, index) => <label className="check data-row" key={index}>
          <input type="checkbox" checked={selected[index]} disabled={busy} onChange={event => {
            const checked = event.target.checked;
            setSelected(previous => previous.map((value, i) => i === index ? checked : value));
            setConfirmed(false);
          }} /><span><code>{before}</code> → <code>{after}</code></span>
        </label>)}
        {needsConfirmation && <label className="check"><input type="checkbox" checked={confirmed} disabled={busy}
          onChange={event => setConfirmed(event.target.checked)} />Подтверждаю изменение SSH. Перед удалением разрешения я проверил новый вход по SSH.</label>}
        <div className="dialog-actions">
          <button disabled={busy} onClick={() => setPreview(null)}>Назад</button>
          <button className="primary" disabled={busy || !selected.some(Boolean) || needsConfirmation && !confirmed}
            onClick={() => void run(async () => {
              const next = await window.panel.firewall(id, 'apply', {
                revision: state.revision, changes: changes.filter((_, index) => selected[index]), confirmSSH: confirmed
              });
              setState(next);
              setChanges(previous => previous.filter((_, index) => !selected[index]));
              setPreview(null);
            })}>Применить выбранное</button>
        </div>
      </>}
    </>}
  </section>;
}

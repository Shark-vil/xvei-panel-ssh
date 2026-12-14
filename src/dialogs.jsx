import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen, Plug, Save, Trash2, X } from 'lucide-react';

export const address = p => p.username + '@' + (p.host.includes(':') ? '[' + p.host + ']' : p.host) + ':' + p.port;

export function Modal({ title, children, onClose, wide = false }) {
  const element = useRef(null);
  useEffect(() => {
    const dialog = element.current;
    dialog.showModal();
    dialog.querySelector('[data-focus]')?.focus();
    return () => dialog.close();
  }, []);
  return <dialog ref={element} className={wide ? 'wide' : ''} aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="dialog-head"><h2>{title}</h2><button className="icon-button" aria-label="Закрыть" onClick={onClose}><X size={19} /></button></header>
    <div className="dialog-body">{children}</div>
  </dialog>;
}

const defaults = { label: '', host: '', port: 22, username: 'root', auth: 'password', keyPath: '', privilege: 'direct', persistent: true, remember: false };

export function ProfileDialog({ profile, available, disabled, onClose, onSave, onRemove }) {
  const inline = !onClose;
  const [form, setForm] = useState({ ...defaults, ...profile, secret: '', sudoSecret: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sameLogin = profile && profile.host === form.host.trim() && profile.port === Number(form.port) && profile.username === form.username.trim();
  const remember = available && form.persistent && form.remember;
  const stored = remember && sameLogin && profile.hasSecret && profile.auth === form.auth && (form.auth !== 'key' || profile.keyPath === form.keyPath);
  const storedSudo = remember && sameLogin && profile.hasSudoSecret;
  const field = (name, value) => setForm(previous => {
    const next = { ...previous, [name]: value };
    if (name === 'auth' || name === 'keyPath') next.secret = '';
    if (name === 'privilege') next.sudoSecret = '';
    return next;
  });
  const change = name => event => {
    setError('');
    field(name, event.target.type === 'checkbox' ? event.target.checked : event.target.value);
  };
  const submit = async event => {
    event.preventDefault();
    if (busy || disabled) return;
    const connect = event.nativeEvent.submitter?.value === 'connect';
    if (connect && form.auth === 'password' && !form.secret && !stored) {
      event.currentTarget.querySelector('input[type=password]').focus();
      setError('Введите пароль SSH или сохраните профиль без подключения.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave({ ...form, persistent: available && form.persistent, remember, connect });
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  };
  const fields = <form className="profile-form server-form" onSubmit={submit}>
      {disabled && <p className="banner warning">Для изменения профиля сначала закройте вкладку подключения.</p>}
      <fieldset disabled={disabled || busy}>
        <div className="form-grid address-grid">
          <label>IP или имя хоста<input required data-focus maxLength={253} value={form.host} placeholder="server.example.com" onChange={change('host')} /></label>
          <label>Порт<input required type="number" min="1" max="65535" value={form.port} onChange={change('port')} /></label>
        </div>
        <div className="form-grid">
          <label>SSH-логин<input required maxLength={128} value={form.username} onChange={change('username')} /></label>
          <label>Права управления<select value={form.privilege} onChange={change('privilege')}><option value="direct">Напрямую (root)</option><option value="sudo">Через sudo</option></select></label>
        </div>
        <label>Аутентификация<select value={form.auth} onChange={change('auth')}><option value="password">Пароль</option><option value="key">Ключ OpenSSH / PuTTY</option></select></label>
        {form.auth === 'key' && <label>Закрытый ключ<div className="input-action"><input required value={form.keyPath} onChange={change('keyPath')} placeholder="Путь к файлу" />
          <button type="button" title="Выбрать файл" aria-label="Выбрать файл" onClick={async () => {
            try { const file = await window.panel.keyFile(); if (file) field('keyPath', file); }
            catch (error) { setError(error.message); }
          }}><FolderOpen size={17} /></button></div></label>}
        <label>{form.auth === 'key' ? 'Ключевая фраза' : 'Пароль SSH'}
          <input type="password" autoComplete="new-password" value={form.secret} onChange={change('secret')} placeholder={stored ? 'Сохранён' : form.auth === 'key' ? 'При наличии' : 'Введите пароль'} /></label>
        {form.privilege === 'sudo' && <label>Пароль sudo<input type="password" autoComplete="new-password" value={form.sudoSecret} onChange={change('sudoSecret')} placeholder={storedSudo ? 'Сохранён' : 'Оставьте пустым для NOPASSWD'} /></label>}
        <label>Название профиля<input value={form.label} placeholder={form.host.trim() || 'По умолчанию — адрес сервера'} onChange={change('label')} maxLength={120} /></label>
        {available ? <>
          <label className="check"><input type="checkbox" checked={form.persistent} onChange={change('persistent')} />Сохранить профиль на этом компьютере</label>
          {form.persistent && <label className="check"><input type="checkbox" checked={remember} onChange={change('remember')} />Запомнить пароли и ключевую фразу</label>}
        </> : <p className="banner warning">Защищённое хранилище недоступно. Профиль будет удалён при выходе.</p>}
        {profile?.persistent && !form.persistent && <p className="banner warning">Сохранённый профиль будет удалён с диска.</p>}
        {!!error && <p role="alert" className="banner error" tabIndex={-1} ref={node => { node?.scrollIntoView({ block: 'nearest' }); }}>{error}</p>}
        <div className="dialog-actions">
          {profile && <button className="icon-button danger-text push" type="button" aria-label="Удалить профиль" title="Удалить профиль" onClick={() => onRemove(profile)}><Trash2 size={17} /></button>}
          <button type="submit" value="save"><Save size={16} />Только сохранить</button>
          <button className="primary" type="submit" value="connect"><Plug size={16} />{busy ? 'Сохранение…' : 'Подключиться'}</button>
        </div>
      </fieldset>
    </form>;
  if (inline) return fields;
  return <Modal title={profile ? 'Настройки сервера' : 'Добавить сервер'} onClose={() => { if (!busy) onClose(); }}>{fields}</Modal>;
}

export function ConnectDialog({ profile, error, onConnect, onEdit }) {
  const [secret, setSecret] = useState('');
  const [sudoSecret, setSudoSecret] = useState('');
  return <form className="credential-form" onSubmit={event => { event.preventDefault(); void onConnect({ secret, sudoSecret }); }}>
    {error && <p role="alert" className="banner error">{error}</p>}
    <label>{profile.auth === 'key' ? 'Ключевая фраза OpenSSH / PuTTY' : 'Пароль SSH'}
      <input type="password" required={profile.auth === 'password' && !profile.hasSecret} autoComplete="new-password" value={secret} onChange={event => setSecret(event.target.value)} placeholder={profile.hasSecret ? 'Сохранён' : undefined} /></label>
    {profile.privilege === 'sudo' && <label>Пароль sudo<input type="password" autoComplete="new-password" value={sudoSecret} onChange={event => setSudoSecret(event.target.value)} placeholder={profile.hasSudoSecret ? 'Сохранён' : 'Оставьте пустым для NOPASSWD'} /></label>}
    <div className="dialog-actions">
      <button type="button" onClick={onEdit}>Настройки сервера</button>
      <button className="primary" type="submit"><Plug size={17} />{error ? 'Повторить' : 'Подключиться'}</button>
    </div>
  </form>;
}

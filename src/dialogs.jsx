import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen, Plug, Save, Trash2, X } from 'lucide-react';

export function Modal({ title, children, onClose, wide = false }) {
  const element = useRef(null);
  useEffect(() => {
    const dialog = element.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={element} className={wide ? 'wide' : ''} aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="dialog-head"><h2>{title}</h2><button className="icon-button" aria-label="Закрыть" onClick={onClose}><X size={19} /></button></header>
    <div className="dialog-body">{children}</div>
  </dialog>;
}

const defaults = { label: '', host: '', port: 22, username: 'root', auth: 'password', keyPath: '', privilege: 'direct', persistent: true, remember: false };

export function ProfileDialog({ profile, available, disabled, onClose, onSave, onRemove }) {
  const [form, setForm] = useState({ ...defaults, ...profile, secret: '', sudoSecret: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const field = (name, value) => setForm(previous => ({ ...previous, [name]: value }));
  const change = name => event => field(name, event.target.type === 'checkbox' ? event.target.checked : event.target.value);
  const submit = async event => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSave({ ...form, persistent: available && form.persistent, connect: event.nativeEvent.submitter?.value === 'connect' });
    } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  };
  return <Modal title={profile ? 'Настройки сервера' : 'Добавить сервер'} onClose={onClose}>
    <form className="profile-form" onSubmit={submit}>
      {disabled && <p className="banner warning">Для изменения профиля сначала закройте подключение.</p>}
      <fieldset disabled={disabled || busy}>
        <label>Название<input value={form.label} placeholder="Например, VPS Франкфурт" onChange={change('label')} maxLength={120} /></label>
        <div className="form-grid address-grid">
          <label>IP или имя хоста<input required value={form.host} placeholder="server.example.com" onChange={change('host')} /></label>
          <label>Порт<input required type="number" min="1" max="65535" value={form.port} onChange={change('port')} /></label>
        </div>
        <div className="form-grid">
          <label>SSH-логин<input required value={form.username} onChange={change('username')} /></label>
          <label>Права управления<select value={form.privilege} onChange={change('privilege')}><option value="direct">Напрямую (root)</option><option value="sudo">Через sudo</option></select></label>
        </div>
        <label>Аутентификация<select value={form.auth} onChange={change('auth')}><option value="password">Пароль</option><option value="key">Ключ OpenSSH / PuTTY</option></select></label>
        {form.auth === 'key' && <label>Закрытый ключ<div className="input-action"><input required value={form.keyPath} onChange={change('keyPath')} placeholder="Путь к файлу" />
          <button type="button" title="Выбрать файл" aria-label="Выбрать файл" onClick={async () => {
            try { const file = await window.panel.keyFile(); if (file) field('keyPath', file); }
            catch (error) { setError(error.message); }
          }}><FolderOpen size={17} /></button></div></label>}
        <label>{form.auth === 'key' ? 'Ключевая фраза' : 'Пароль SSH'}
          <input type="password" autoComplete="new-password" value={form.secret} onChange={change('secret')} placeholder={profile?.hasSecret ? 'Сохранён' : form.auth === 'key' ? 'При наличии' : 'Введите пароль'} /></label>
        {form.privilege === 'sudo' && <label>Пароль sudo<input type="password" autoComplete="new-password" value={form.sudoSecret} onChange={change('sudoSecret')} placeholder={profile?.hasSudoSecret ? 'Сохранён' : 'Оставьте пустым для NOPASSWD'} /></label>}
        <label className="check"><input type="checkbox" disabled={!available} checked={available && form.persistent} onChange={change('persistent')} />Сохранить профиль на этом компьютере</label>
        <label className="check"><input type="checkbox" disabled={!available || !form.persistent} checked={available && form.persistent && form.remember} onChange={change('remember')} />Запомнить пароли и ключевую фразу</label>
        {!!error && <p role="alert" className="banner error">{error}</p>}
        <div className="dialog-actions">
          {profile && <button className="icon-button danger-text push" type="button" aria-label="Удалить профиль" title="Удалить профиль" onClick={() => onRemove(profile)}><Trash2 size={17} /></button>}
          <button type="submit" value="save"><Save size={16} />Сохранить</button>
          <button className="primary" type="submit" value="connect"><Plug size={16} />Подключить</button>
        </div>
      </fieldset>
    </form>
  </Modal>;
}

export function ConnectDialog({ profile, error, onConnect }) {
  const [secret, setSecret] = useState('');
  const [sudoSecret, setSudoSecret] = useState('');
  return <form className="credential-form" onSubmit={event => { event.preventDefault(); void onConnect({ secret, sudoSecret }); }}>
    {error && <p role="alert" className="banner error">{error}</p>}
    <label>{profile.auth === 'key' ? 'Ключевая фраза OpenSSH / PuTTY' : 'Пароль SSH'}
      <input type="password" required={profile.auth === 'password' && !profile.hasSecret} autoComplete="new-password" value={secret} onChange={event => setSecret(event.target.value)} placeholder={profile.hasSecret ? 'Сохранён' : undefined} /></label>
    {profile.privilege === 'sudo' && <label>Пароль sudo<input type="password" autoComplete="new-password" value={sudoSecret} onChange={event => setSudoSecret(event.target.value)} placeholder={profile.hasSudoSecret ? 'Сохранён' : 'Оставьте пустым для NOPASSWD'} /></label>}
    <button className="primary" type="submit"><Plug size={17} />Подключиться</button>
  </form>;
}

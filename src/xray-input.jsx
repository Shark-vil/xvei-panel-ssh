import React, { useEffect, useId, useRef, useState } from 'react';
import { suggestXrayValues, xrayPattern, xrayValues } from './xray-assist.mjs';
import { realityTarget } from '../app/reality.mjs';

export function RealityTarget({ value, onChange }) {
  const id = useId();
  let host, error;
  if (value) {
    try { host = realityTarget(value).host; }
    catch (e) { error = e.message; }
  }
  return <label>Сайт для REALITY (SNI)
    <input required value={value} onChange={onChange} placeholder="www.example.org или www.example.org:443"
      aria-invalid={Boolean(error)} aria-describedby={id} />
    <small id={id} role="status" className={error ? 'xray-regexp-error' : ''}>{error ||
      (host ? 'SNI — ' + host + '. ' : '') + 'Выберите внешний сайт с TLS 1.3 и HTTP/2. Клиент подключается к адресу вашего сервера и видит его. Ключи и Short ID создаются автоматически.'}</small>
  </label>;
}

export function XrayInput({ label, path, data, geo, value, onChange, multiline, required, password, placeholder }) {
  const id = useId();
  const input = useRef(null);
  const [caret, setCaret] = useState(value.length);
  const [suggestions, setSuggestions] = useState([]);
  const [error, setError] = useState('');
  const position = Math.min(caret, value.length);
  const start = value.slice(0, position).lastIndexOf('\n') + 1;
  const nextLine = value.indexOf('\n', position);
  const end = nextLine === -1 ? value.length : nextLine;
  const query = value.slice(start, position).trim();
  const pathKey = JSON.stringify(path);
  useEffect(() => {
    if (!multiline) return;
    let active = true;
    const timer = setTimeout(() => {
      void suggestXrayValues(path, data, geo, query).then(values => {
        if (active) setSuggestions(values);
      });
    }, 100);
    return () => { active = false; clearTimeout(timer); };
  }, [pathKey, data, geo, query, multiline]);
  useEffect(() => {
    if (!multiline || !window.panel?.regexpErrors) return;
    let active = true;
    const patterns = value.split(/\r?\n/).map(line => xrayPattern(path, line.trim(), data)).filter(pattern => pattern !== undefined);
    if (!patterns.length) { setError(''); return; }
    const timer = setTimeout(() => {
      void window.panel.regexpErrors(patterns).then(errors => {
        if (active) setError(errors.find(Boolean) || '');
      }).catch(() => { if (active) setError(''); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [pathKey, data, value, multiline]);

  if (!multiline) {
    const values = xrayValues(path, data);
    return <label>{label}<input type={password ? 'password' : 'text'} value={value}
      list={values.length ? id : undefined} onChange={event => onChange(event.target.value)} required={required} placeholder={placeholder} />
      {values.length > 0 && <datalist id={id}>{values.map(item => <option key={item} value={item} />)}</datalist>}
    </label>;
  }
  return <div className="xray-list-field">
    <label>{label}<textarea ref={input} value={value} required={required} placeholder={placeholder}
      aria-invalid={Boolean(error)} aria-describedby={error ? id : undefined}
      onSelect={event => setCaret(event.currentTarget.selectionStart)}
      onChange={event => { setCaret(event.currentTarget.selectionStart); onChange(event.target.value); }} /></label>
    {suggestions.length > 0 && <select aria-label={'Подсказки · ' + label} value="" onChange={event => {
      const choice = event.target.value;
      const anchor = start + choice.length;
      onChange(value.slice(0, start) + choice + value.slice(end));
      setCaret(anchor);
      requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(anchor, anchor); });
    }}>
      <option value="" disabled>Подсказки</option>
      {suggestions.map(item => <option key={item} value={item}>{item}</option>)}
    </select>}
    {error && <small className="xray-regexp-error" id={id} role="status">Некорректное регулярное выражение Xray. {error}</small>}
  </div>;
}

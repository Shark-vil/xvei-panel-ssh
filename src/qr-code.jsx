import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function QrCode({ text, report, copyText = true }) {
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(''), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  useEffect(() => {
    let current = true;
    setImage(''); setError('');
    if (text) QRCode.toDataURL(text, { width: 360, margin: 4, errorCorrectionLevel: 'M' })
      .then(value => { if (current) setImage(value); })
      .catch(error => { if (current) setError(error.message); });
    return () => { current = false; };
  }, [text]);
  return <div className="qr-code">
    {error && <p role="alert">{error}</p>}
    {image && <><img src={image} alt="QR-код подключения" width="280" height="280" />
      <div className="inline">{copyText && <button type="button" onClick={() => window.panel.copy(text).then(() => { setCopied('text'); report('Данные подключения скопированы', 'success'); }).catch(report)}>{copied === 'text' ? '✓ Скопировано' : 'Копировать текст'}</button>}
        <button type="button" onClick={() => window.panel.copyImage(image).then(() => { setCopied('image'); report('QR-код скопирован как изображение', 'success'); }).catch(report)}>{copied === 'image' ? '✓ Скопировано' : 'Копировать QR'}</button>
        <a href={image} download="connection-qr.png">Сохранить PNG</a></div></>}
  </div>;
}

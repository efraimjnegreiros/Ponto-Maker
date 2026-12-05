// pwa.jsx — botão "Instalar app" (Android/desktop) e dica para iPhone/iPad
import { useEffect, useState } from 'react';

let eventoInstalar = null;
const ouvintes = new Set();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); eventoInstalar = e; ouvintes.forEach((f) => f()); });
  window.addEventListener('appinstalled', () => { eventoInstalar = null; ouvintes.forEach((f) => f()); });
}
const instalado = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone;
const ehIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export default function BotaoInstalar() {
  const [, forcar] = useState(0);
  const [dica, setDica] = useState(false);
  useEffect(() => { const f = () => forcar((n) => n + 1); ouvintes.add(f); return () => ouvintes.delete(f); }, []);
  if (instalado()) return null;
  if (eventoInstalar) {
    return <button className="btn-instalar" onClick={async () => { eventoInstalar.prompt(); await eventoInstalar.userChoice; eventoInstalar = null; forcar((n) => n + 1); }}>⬇ Instalar app</button>;
  }
  if (!ehIOS()) return null;
  return (
    <>
      <button className="btn-instalar" onClick={() => setDica(!dica)}>⬇ Instalar app</button>
      {dica && <div className="dica-ios" onClick={() => setDica(false)}>No Safari, toque em <b>Compartilhar</b> (□↑) e depois em <b>Adicionar à Tela de Início</b>.</div>}
    </>
  );
}

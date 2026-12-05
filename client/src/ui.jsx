// ui.jsx — componentes de interface reutilizáveis
import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api } from './api';

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [msgs, setMsgs] = useState([]);
  const push = useCallback((texto, tipo = 'ok') => {
    const id = Math.random();
    setMsgs((m) => [...m, { id, texto, tipo }]);
    setTimeout(() => setMsgs((m) => m.filter((x) => x.id !== id)), 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {msgs.map((m) => <div key={m.id} className={`toast ${m.tipo}`}>{m.texto}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

// Carrega dados de uma rota da API, com recarga
export function useApi(url, deps = []) {
  const [data, setData] = useState(null);
  const [erro, setErro] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const carregar = useCallback(() => {
    if (!url) return;
    setCarregando(true);
    api.get(url).then((d) => { setData(d); setErro(null); }).catch((e) => setErro(e.message)).finally(() => setCarregando(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);
  useEffect(() => { carregar(); }, [carregar]);
  return { data, erro, carregando, recarregar: carregar, setData };
}

export function Modal({ titulo, onClose, children, largo }) {
  useEffect(() => {
    const f = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [onClose]);
  return (
    <div className="modal-fundo" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${largo ? 'largo' : ''}`} role="dialog" aria-label={titulo}>
        <div className="modal-topo">
          <h3>{titulo}</h3>
          <button className="btn-icone" onClick={onClose} aria-label="Fechar">✕</button>
        </div>
        <div className="modal-corpo">{children}</div>
      </div>
    </div>
  );
}

export function Campo({ label, children, dica, largura }) {
  return (
    <label className="campo" style={largura ? { gridColumn: `span ${largura}` } : undefined}>
      <span>{label}</span>
      {children}
      {dica && <small>{dica}</small>}
    </label>
  );
}

export const Carregando = () => <div className="vazio"><div className="spinner" /> Carregando…</div>;
export const Vazio = ({ children }) => <div className="vazio">{children}</div>;
export const Erro = ({ children }) => <div className="alerta erro">{children}</div>;

export function Cabecalho({ titulo, sub, children, voltar }) {
  return (
    <header className="cabecalho">
      <div>
        {voltar && <button className="link-voltar" onClick={voltar}>← Voltar</button>}
        <h1>{titulo}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div>
      <div className="acoes">{children}</div>
    </header>
  );
}

export function Abas({ abas, ativa, onChange }) {
  return (
    <div className="abas" role="tablist">
      {abas.map(([id, rotulo]) => (
        <button key={id} role="tab" aria-selected={ativa === id} className={ativa === id ? 'ativa' : ''} onClick={() => onChange(id)}>
          {rotulo}
        </button>
      ))}
    </div>
  );
}

export function SeloNota({ valor, corte = 6 }) {
  if (valor == null) return <span className="selo neutro">—</span>;
  return <span className={`selo ${valor >= corte ? 'bom' : 'ruim'}`}>{Number(valor).toFixed(1).replace('.', ',')}</span>;
}
export function SeloFreq({ valor, corte = 75 }) {
  if (valor == null) return <span className="selo neutro">—</span>;
  return <span className={`selo ${valor >= corte ? 'bom' : 'ruim'}`}>{String(valor).replace('.', ',')}%</span>;
}
export const STATUS = {
  presente: { rot: 'Presente', curto: 'P', cls: 'presente' },
  ausente: { rot: 'Falta', curto: 'F', cls: 'ausente' },
  justificada: { rot: 'Falta justificada', curto: 'J', cls: 'justificada' },
};

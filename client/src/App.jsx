import { useEffect, useState } from 'react';
import { api, setToken, getToken, PERFIS } from './api';
import { ToastProvider } from './ui';
import Login from './pages/Login';
import { Escolas, Usuarios } from './pages/Cadastros';
import Ponto from './pages/Ponto';
import BotaoInstalar from './pwa';

// Menu por perfil de acesso
const MENUS = {
  dono: [['ponto', 'Ponto eletrônico'], ['usuarios', 'Equipe'], ['escolas', 'Unidades']],
  admin: [['ponto', 'Ponto eletrônico'], ['usuarios', 'Equipe'], ['escolas', 'Unidades']],
  gestao: [['ponto', 'Ponto eletrônico'], ['usuarios', 'Equipe']],
  secretaria: [['ponto', 'Ponto eletrônico'], ['usuarios', 'Equipe']],
  professor: [['ponto', 'Ponto eletrônico']],
  funcionario: [['ponto', 'Ponto eletrônico']],
};

// Navegação via hash: #pagina/parametro
function lerHash() {
  const [pagina, param] = window.location.hash.replace('#', '').split('/');
  return { pagina: pagina || null, param: param || null };
}

export default function App() {
  const [usuario, setUsuario] = useState(null);
  const [verificando, setVerificando] = useState(!!getToken());
  const [rota, setRota] = useState(lerHash());
  const [menuAberto, setMenuAberto] = useState(false);

  useEffect(() => {
    const f = () => { setRota(lerHash()); setMenuAberto(false); };
    const sair = () => setUsuario(null);
    window.addEventListener('hashchange', f);
    window.addEventListener('sessao-expirada', sair);
    if (getToken()) api.get('/me').then(setUsuario).catch(() => {}).finally(() => setVerificando(false));
    return () => { window.removeEventListener('hashchange', f); window.removeEventListener('sessao-expirada', sair); };
  }, []);

  const ir = (pagina, param) => { window.location.hash = param ? `${pagina}/${param}` : pagina; };

  if (verificando) return null;
  if (!usuario) return <ToastProvider><Login onEntrar={(u, t) => { setToken(t); setUsuario(u); ir(MENUS[u.perfil][0][0]); }} /></ToastProvider>;

  const menu = MENUS[usuario.perfil] || MENUS.funcionario;
  const pagina = menu.some(([id]) => id === rota.pagina) ? rota.pagina : menu[0][0];
  const sair = async () => { await api.post('/logout').catch(() => {}); setToken(null); setUsuario(null); window.location.hash = ''; };

  let conteudo;
  switch (pagina) {
    case 'usuarios': conteudo = <Usuarios usuario={usuario} />; break;
    case 'escolas': conteudo = <Escolas usuario={usuario} />; break;
    case 'ponto': conteudo = <Ponto usuario={usuario} />; break;
    default: conteudo = null;
  }

  return (
    <ToastProvider>
      <div className="layout">
        <aside className={`lateral ${menuAberto ? 'aberta' : ''}`}>
          <div className="marca">
            <img className="marca-logo" src="/logo-maismaker.png" alt="+Maker" />
            <small>Ponto eletrônico{usuario.escola ? ` · ${usuario.escola}` : ''}</small>
          </div>
          <nav>
            {menu.map(([id, rot]) => (
              <a key={id} href={`#${id}`} className={pagina === id ? 'ativo' : ''}>{rot}</a>
            ))}
          </nav>
          <div className="usuario-box">
            <div className="avatar">{usuario.nome.split(' ').map((p) => p[0]).slice(0, 2).join('')}</div>
            <div className="usuario-info">
              <strong>{usuario.nome}</strong>
              <small>{PERFIS[usuario.perfil]}</small>
            </div>
            <button className="btn-sair" onClick={sair} title="Sair">Sair</button>
          </div>
          <div className="instalar-lateral"><BotaoInstalar /></div>
        </aside>
        <div className="principal">
          <div className="barra-mobile">
            <button className="btn-icone" onClick={() => setMenuAberto(!menuAberto)} aria-label="Menu">☰</button>
            <img className="marca-logo-mobile" src="/logo-maismaker.png" alt="+Maker" />
            <BotaoInstalar />
          </div>
          <main key={pagina + (rota.param || '')}>{conteudo}</main>
        </div>
        {menuAberto && <div className="sombra-menu" onClick={() => setMenuAberto(false)} />}
      </div>
    </ToastProvider>
  );
}

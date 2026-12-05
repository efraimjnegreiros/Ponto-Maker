import { useState } from 'react';
import { api } from '../api';

const DEMOS = [
  ['Administrador', 'admin@maismaker.com.br'],
  ['Gestão', 'gestao@maismaker.com.br'],
  ['Secretaria', 'secretaria@maismaker.com.br'],
  ['Professor', 'ricardo.neto@maismaker.com.br'],
  ['Funcionário (porteiro)', 'porteiro@maismaker.com.br'],
];

export default function Login({ onEntrar }) {
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);

  const entrar = async (e, em = email, se = senha) => {
    e?.preventDefault();
    setEnviando(true); setErro('');
    try {
      const r = await api.post('/login', { email: em, senha: se });
      onEntrar(r.usuario, r.token);
    } catch (err) { setErro(err.message); } finally { setEnviando(false); }
  };

  return (
    <div className="login-tela">
      <div className="login-lado">
        <img className="login-logo" src="/logo-maismaker.png" alt="+Maker" />
        <h2>Ponto eletrônico da equipe +Maker.</h2>
        <p>Entrada, almoço e saída com foto e localização. A gestão acompanha atrasos, faltas e o espelho de ponto de cada pessoa.</p>
      </div>
      <form className="login-card" onSubmit={entrar}>
        <h1>Entrar</h1>
        <label className="campo"><span>E-mail</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </label>
        <label className="campo"><span>Senha</span>
          <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} required />
        </label>
        {erro && <div className="alerta erro">{erro}</div>}
        <button className="btn primario largo" disabled={enviando}>{enviando ? 'Entrando…' : 'Entrar'}</button>
        <div className="demos">
          <p>Contas de demonstração <small>(senha 123456)</small></p>
          <div className="demos-grade">
            {DEMOS.map(([rot, em]) => (
              <button type="button" key={em} className="btn fantasma" onClick={() => { setEmail(em); setSenha('123456'); entrar(null, em, '123456'); }}>{rot}</button>
            ))}
          </div>
        </div>
      </form>
    </div>
  );
}

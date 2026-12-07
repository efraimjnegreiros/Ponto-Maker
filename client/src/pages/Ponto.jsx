// Ponto eletrônico — funcionários batem o ponto com foto e localização; gestão e secretaria acompanham.
// Alunos, pais e responsáveis não têm acesso (o menu não aparece e a API recusa).
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { api, fmtData, getToken, hoje, PERFIS } from '../api';
import { MASCARAS } from '../mascaras';
import { Abas, Cabecalho, Campo, Carregando, Erro, Modal, Vazio, useApi, useToast } from '../ui';

const BATEM = ['gestao', 'secretaria', 'professor', 'funcionario'];
const ACOMPANHAM = ['dono', 'admin', 'gestao', 'secretaria'];
const AJUSTAM = ['dono', 'admin', 'gestao'];
const TIPOS = {
  expediente_inicio: 'Início do expediente', expediente_fim: 'Fim do expediente',
  almoco_inicio: 'Saída para almoço', almoco_fim: 'Retorno do almoço',
  pausa_inicio: 'Início de pausa', pausa_fim: 'Fim de pausa',
  extra_inicio: 'Início de hora extra', extra_fim: 'Fim de hora extra',
};
const ESTADOS = { fora: 'Fora do expediente', expediente: 'Trabalhando', almoco: 'Em almoço', pausa: 'Em pausa', extra: 'Em hora extra' };
const DS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const base = (t) => t.split('_')[0];
const hora = (d) => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const hhmm = (min, sinal = false) => {
  const s = min < 0 ? '-' : sinal && min > 0 ? '+' : '';
  const m = Math.abs(Math.round(min || 0));
  return `${s}${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const mapa = (r) => `https://www.google.com/maps?q=${r.latitude},${r.longitude}`;
const primeiroDoMes = (d = hoje()) => d.slice(0, 8) + '01';
const ultimoDoMes = (d) => { const x = new Date(d.slice(0, 7) + '-01T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + 1); x.setUTCDate(0); return x.toISOString().slice(0, 10); };

// ---------------------------------------------------------------- câmera
// Pré-visualização da câmera frontal; sem câmera, permite tirar/escolher a foto pelo seletor de arquivo do celular.
// capture() devolve um JPEG reduzido (máx. 480 px) em data URL.
function reduzir(fonte, largura, altura, espelhar) {
  const esc = Math.min(1, 480 / Math.max(largura, altura));
  const c = document.createElement('canvas');
  c.width = Math.round(largura * esc); c.height = Math.round(altura * esc);
  const ctx = c.getContext('2d');
  if (espelhar) { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
  ctx.drawImage(fonte, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.75);
}
const Camera = forwardRef(function Camera(_p, ref) {
  const video = useRef(null);
  const arquivo = useRef(null);
  const [status, setStatus] = useState('abrindo'); // abrindo | ao_vivo | negada | indisponivel
  const [fotoArquivo, setFotoArquivo] = useState(null);

  useEffect(() => {
    let stream;
    if (!navigator.mediaDevices?.getUserMedia) { setStatus('indisponivel'); return undefined; }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
      .then((s) => { stream = s; if (video.current) { video.current.srcObject = s; video.current.play().catch(() => {}); } setStatus('ao_vivo'); })
      .catch(() => setStatus('negada'));
    return () => stream?.getTracks().forEach((t) => t.stop());
  }, []);

  useImperativeHandle(ref, () => ({
    async capturar() {
      const v = video.current;
      if (status === 'ao_vivo' && v?.videoWidth) return reduzir(v, v.videoWidth, v.videoHeight, true);
      if (fotoArquivo) return fotoArquivo;
      return null;
    },
    limpar() { setFotoArquivo(null); },
  }));

  const escolher = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => { setFotoArquivo(reduzir(img, img.naturalWidth, img.naturalHeight, false)); URL.revokeObjectURL(img.src); };
    img.src = URL.createObjectURL(f);
    e.target.value = '';
  };

  return (
    <div className="camera">
      <video ref={video} playsInline muted className={status === 'ao_vivo' ? '' : 'oculto'} />
      {status === 'ao_vivo' && <div className="camera-moldura" aria-hidden />}
      {status === 'abrindo' && <div className="camera-msg">Abrindo câmera…</div>}
      {(status === 'negada' || status === 'indisponivel') && (
        <div className="camera-msg">
          {fotoArquivo ? <img src={fotoArquivo} alt="Foto selecionada" /> : (
            <>
              <p>{status === 'negada' ? 'Acesso à câmera negado.' : 'Câmera indisponível neste navegador.'}</p>
              <p className="pequeno">Tire a foto pelo celular ou escolha um arquivo.</p>
            </>
          )}
          <input ref={arquivo} type="file" accept="image/*" capture="user" onChange={escolher} hidden />
          <button type="button" className="btn" onClick={() => arquivo.current?.click()}>{fotoArquivo ? 'Trocar foto' : 'Tirar / escolher foto'}</button>
        </div>
      )}
    </div>
  );
});

function useRelogio() {
  const [agora, setAgora] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setAgora(new Date()), 1000); return () => clearInterval(t); }, []);
  return agora;
}
function useLocalizacao() {
  const [loc, setLoc] = useState({ status: 'buscando' });
  const pedir = useCallback(() => {
    if (!navigator.geolocation) { setLoc({ status: 'indisponivel' }); return; }
    setLoc((l) => ({ ...l, status: l.lat ? 'ok' : 'buscando' }));
    navigator.geolocation.getCurrentPosition(
      (p) => setLoc({ status: 'ok', lat: p.coords.latitude, lng: p.coords.longitude, precisao: p.coords.accuracy }),
      () => setLoc({ status: 'negada' }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  }, []);
  useEffect(() => { pedir(); }, [pedir]);
  return [loc, pedir];
}

// Foto de uma batida (precisa do token, por isso é baixada via fetch)
function FotoPonto({ id, className, onClick }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let objeto, vivo = true;
    fetch(`/api/ponto/registros/${id}/foto`, { headers: { Authorization: `Bearer ${getToken()}` } })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => { if (b && vivo) { objeto = URL.createObjectURL(b); setUrl(objeto); } })
      .catch(() => {});
    return () => { vivo = false; if (objeto) URL.revokeObjectURL(objeto); };
  }, [id]);
  if (!url) return <span className={`foto-ponto vazia ${className || ''}`} aria-label="Carregando foto" />;
  return <img src={url} alt="Foto da batida" className={`foto-ponto ${className || ''}`} onClick={onClick} />;
}

// Situação em relação ao horário de hoje (painel da equipe)
function SeloSituacao({ u }) {
  const m = {
    atrasado: ['Atrasado', 'ruim'], faltou: ['Não veio', 'ruim'], aguardando: ['Aguardando horário', 'neutro'],
    no_horario: ['No horário', 'bom'], chegou_atrasado: [`Chegou ${u.atraso_min} min atrasado`, 'aviso'],
  }[u.situacao];
  return m ? <span className={`selo ${m[1]}`}>{m[0]}</span> : null;
}
const SeloEstado = ({ estado }) => <span className={`selo estado-${estado}`}>{ESTADOS[estado] || estado}</span>;

function Local({ r }) {
  if (r.origem === 'ajuste') return <span className="tag">ajuste{r.lancado_por_nome ? ` · ${r.lancado_por_nome.split(' ')[0]}` : ''}</span>;
  if (r.latitude == null) return <span className="mudo pequeno">sem localização</span>;
  return (
    <a className="pequeno" href={mapa(r)} target="_blank" rel="noreferrer">
      {r.distancia_m != null ? (r.distancia_m > 200 ? <span className="ruim-txt">{r.distancia_m} m da unidade</span> : 'na unidade') : 'ver no mapa'} ↗
    </a>
  );
}

// ---------------------------------------------------------------- bater ponto
function BaterPonto() {
  const toast = useToast();
  const agora = useRelogio();
  const [loc, pedirLoc] = useLocalizacao();
  const { data, erro, recarregar } = useApi('/ponto/hoje');
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState(null);
  const [ampliada, setAmpliada] = useState(null);
  const [escolaEscolhida, setEscolaEscolhida] = useState('');
  const camera = useRef(null);
  const escolaId = Number(escolaEscolhida) || data?.escola_sugerida;
  const escola = data?.escolas.find((e) => e.id === escolaId) || data?.escolas[0];

  const registrar = async (tipo) => {
    setMsg(null); setEnviando(true);
    try {
      const foto = await camera.current.capturar();
      if (!foto && escola?.exige_foto) throw new Error('Tire ou escolha uma foto para registrar o ponto');
      const corpo = { tipo, foto, escola_id: escola?.id };
      if (loc.status === 'ok') Object.assign(corpo, { latitude: loc.lat, longitude: loc.lng, precisao: loc.precisao });
      const r = await api.post('/ponto/registrar', corpo);
      setMsg({ tipo: r.aviso ? 'aviso' : 'ok', texto: r.aviso ? `${r.mensagem}. ${r.aviso}` : r.mensagem }); toast(r.mensagem);
      camera.current.limpar(); pedirLoc(); recarregar();
    } catch (e) { setMsg({ tipo: 'erro', texto: e.message }); } finally { setEnviando(false); }
  };

  if (erro) return <Erro>{erro}</Erro>;
  const textoLoc = {
    buscando: 'Obtendo localização…',
    ok: `Localização capturada (±${Math.round(loc.precisao || 0)} m)`,
    negada: escola?.exige_local ? 'Localização negada — permita o acesso para bater o ponto' : 'Localização negada — o ponto será registrado sem coordenadas',
    indisponivel: 'Localização indisponível neste navegador',
  }[loc.status];

  return (
    <div className="ponto-grade">
      <section className="cartao ponto-cartao">
        <div className="relogio">
          <div className="relogio-hora">{agora.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</div>
          <div className="relogio-data">{agora.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' })}</div>
          {data && <SeloEstado estado={data.estado} />}
        </div>
        {data && data.escolas.length > 1 && (
          <label className="campo">
            <span>Unidade onde você está</span>
            <select value={escola?.id || ''} onChange={(e) => setEscolaEscolhida(e.target.value)} disabled={data.estado !== 'fora'}>
              {data.escolas.map((e) => <option key={e.id} value={e.id}>{e.nome}{e.horario_hoje.length ? ` · ${e.horario_hoje.map((x) => `${x.entrada}–${x.saida}`).join(', ')}` : ''}</option>)}
            </select>
            {data.estado !== 'fora' && <small>Para trocar de unidade, encerre o expediente atual.</small>}
          </label>
        )}
        {escola && (
          <div className="horario-hoje">
            <span>Seu horário hoje{data.escolas.length > 1 ? ` na ${escola.nome}` : ''}:</span>
            {escola.horario_hoje.length ? escola.horario_hoje.map((x, i) => (
              <strong key={i}>{x.entrada}–{x.saida}{x.almoco_inicio ? ` · almoço ${x.almoco_inicio}–${x.almoco_fim}` : ''}</strong>
            )) : <strong className="mudo">sem horário definido</strong>}
          </div>
        )}
        <Camera ref={camera} />
        <div className={`loc loc-${loc.status}`}>
          <span className="ponto-status" /><span className="loc-texto">{textoLoc}</span>
          {loc.status !== 'ok' && loc.status !== 'indisponivel' && <button className="link-btn" onClick={pedirLoc}>tentar de novo</button>}
        </div>
        {msg && <p className={`alerta ${msg.tipo === 'ok' ? 'sucesso' : msg.tipo === 'aviso' ? 'aviso' : 'erro'}`}>{msg.texto}</p>}
        {!data ? <Carregando /> : (
          <div className="ponto-acoes">
            {data.permitidos.map((t) => (
              <button key={t} className={`btn grande acao-${base(t)} ${t.endsWith('_fim') ? 'fim' : ''}`} disabled={enviando} onClick={() => registrar(t)}>
                {enviando ? 'Registrando…' : TIPOS[t]}
              </button>
            ))}
          </div>
        )}
        {escola && <p className="mudo pequeno centro">{escola.nome}{escola.exige_foto ? ' · foto obrigatória' : ''}{escola.exige_local ? ' · localização obrigatória' : ''}</p>}
      </section>

      <section className="cartao">
        <h2>Registros de hoje</h2>
        {!data ? <Carregando /> : data.registros.length === 0 ? <p className="mudo">Nenhum registro hoje.</p> : (
          <ol className="linha-tempo">
            {data.registros.map((r) => (
              <li key={r.id} className={`lt-${base(r.tipo)}`}>
                {r.tem_foto ? <FotoPonto id={r.id} onClick={() => setAmpliada(r.id)} /> : <span className="foto-ponto vazia" />}
                <div><strong>{TIPOS[r.tipo]}</strong><Local r={r} /></div>
                <time>{hora(r.momento)}</time>
              </li>
            ))}
          </ol>
        )}
      </section>
      {ampliada && <Modal titulo="Foto da batida" onClose={() => setAmpliada(null)}><FotoPonto id={ampliada} className="ampliada" /></Modal>}
    </div>
  );
}

// ---------------------------------------------------------------- espelho de ponto
function Espelho({ equipe, escolaId }) {
  const toast = useToast();
  const [usuarioId, setUsuarioId] = useState('');
  const [de, setDe] = useState(primeiroDoMes());
  const [ate, setAte] = useState(ultimoDoMes(hoje()));
  const alvo = equipe ? usuarioId || equipe[0]?.id : null;
  const qs = new URLSearchParams({ de, ate, ...(alvo ? { usuario_id: alvo } : {}), ...(escolaId ? { escola_id: escolaId } : {}) }).toString();
  const { data, erro, recarregar } = useApi(equipe && !alvo ? null : `/ponto/espelho?${qs}`, [qs]);
  // Com a jornada em andamento, atualiza o espelho a cada minuto para as horas irem contando
  const andamento = !!data?.dias?.some((d) => d.em_andamento);
  useEffect(() => {
    if (!andamento) return;
    const t = setInterval(recarregar, 60000);
    return () => clearInterval(t);
  }, [andamento, recarregar]);

  const mudarMes = (n) => {
    const d = new Date(de + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n);
    const novo = d.toISOString().slice(0, 10);
    setDe(primeiroDoMes(novo)); setAte(ultimoDoMes(novo));
  };
  const csv = async () => {
    try {
      const r = await fetch(`/api/ponto/espelho.csv?${qs}`, { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || 'Erro ao exportar');
      const nome = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || 'espelho.csv';
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await r.blob()), download: nome });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) { toast(e.message, 'erro'); }
  };

  if (equipe && !equipe.length) return <Vazio>Nenhum funcionário cadastrado nesta unidade.</Vazio>;
  return (
    <div className="espelho">
      <div className="filtros nao-imprimir">
        {equipe && (
          <select value={alvo || ''} onChange={(e) => setUsuarioId(e.target.value)} aria-label="Funcionário">
            {equipe.map((u) => <option key={u.id} value={u.id}>{u.nome}{u.cargo ? ` – ${u.cargo}` : ''}</option>)}
          </select>
        )}
        <button className="btn" onClick={() => mudarMes(-1)} aria-label="Mês anterior">‹</button>
        <input type="date" value={de} onChange={(e) => setDe(e.target.value)} aria-label="De" />
        <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} aria-label="Até" />
        <button className="btn" onClick={() => mudarMes(1)} aria-label="Próximo mês">›</button>
        <button className="btn" disabled={!data} onClick={csv}>Exportar CSV</button>
        <button className="btn primario" disabled={!data} onClick={() => window.print()}>Imprimir / PDF</button>
      </div>
      {erro && <Erro>{erro}</Erro>}
      {!data ? (!erro && <Carregando />) : (
        <>
          <div className="so-imprimir espelho-topo">
            <h2>Espelho de ponto</h2>
            <p><strong>{data.funcionario.nome}</strong>{data.funcionario.cargo ? ` · ${data.funcionario.cargo}` : ''}{data.funcionario.cpf ? ` · CPF ${MASCARAS.cpf(data.funcionario.cpf)}` : ''} · {data.funcionario.escola}</p>
            <p>Período: {fmtData(data.de)} a {fmtData(data.ate)} · {data.usa_horarios ? 'Previsto conforme o horário de trabalho' : `Jornada diária: ${hhmm(data.funcionario.jornada_minutos)}`}</p>
          </div>
          <div className="kpis">
            <div className="kpi"><span>Trabalhado</span><strong>{hhmm(data.totais.trabalhado)}</strong></div>
            <div className="kpi"><span>Previsto</span><strong>{hhmm(data.totais.previsto)}</strong><small>{data.usa_horarios ? 'pelo horário de trabalho' : `jornada ${hhmm(data.funcionario.jornada_minutos)}/dia (sem horário definido)`}</small></div>
            <div className={`kpi ${data.totais.atrasos ? 'kpi-ruim' : ''}`}><span>Atrasos</span><strong>{data.totais.atrasos}</strong><small>{data.totais.minutos_atraso} min no total · tolerância {data.tolerancia} min{data.totais.saidas_antecipadas ? ` · ${data.totais.saidas_antecipadas} saída(s) antecipada(s)` : ''}</small></div>
            <div className="kpi"><span>Horas extras</span><strong>{hhmm(data.totais.extra)}</strong></div>
            <div className={`kpi ${data.totais.saldo < 0 ? 'kpi-ruim' : 'kpi-bom'}`}><span>Saldo</span><strong>{hhmm(data.totais.saldo, true)}</strong><small>{data.totais.faltas} falta(s)</small></div>
          </div>
          <section className="cartao sem-pad">
            <table className="tabela tabela-espelho">
              <thead><tr><th>Data</th><th>Horário</th><th>Registros</th><th className="num">Almoço</th><th className="num">Extra</th><th className="num">Trabalhado</th><th className="num">Saldo</th></tr></thead>
              <tbody>
                {data.dias.map((d) => {
                  const fds = d.dia_semana === 0 || d.dia_semana === 6;
                  if (fds && !d.registros.length && !d.escala.length) return null;
                  return (
                    <tr key={d.data} className={d.falta ? 'linha-falta' : ''}>
                      <td><strong>{fmtData(d.data).slice(0, 5)}</strong> <span className="mudo">{DS[d.dia_semana]}</span></td>
                      <td className="mudo pequeno">{d.escala.length ? d.escala.map((x) => `${x.entrada}–${x.saida}`).join(' / ') : '—'}</td>
                      <td>
                        {d.registros.length ? (
                          <span className="chips-ponto">
                            {d.registros.map((r) => <span key={r.id} className={`chip-ponto lt-${base(r.tipo)} ${r.origem === 'ajuste' ? 'ajuste' : ''}`} title={`${TIPOS[r.tipo]}${r.origem === 'ajuste' ? ` (ajuste: ${r.justificativa})` : ''}`}>{hora(r.momento)}</span>)}
                            {d.atraso > 0 && <span className="selo ruim">atraso {d.atraso} min</span>}
                            {d.saida_antecipada > 0 && <span className="selo aviso">saiu {d.saida_antecipada} min antes</span>}
                            {d.incompleto && <span className="selo aviso">incompleto</span>}{d.em_andamento && <span className="selo bom">em andamento</span>}
                          </span>
                        ) : d.falta ? <span className="selo ruim">Falta</span> : <span className="mudo">—</span>}
                      </td>
                      <td className="num">{d.almoco ? hhmm(d.almoco) : ''}</td>
                      <td className="num">{d.extra ? hhmm(d.extra) : ''}</td>
                      <td className="num">{d.trabalhado || d.previsto ? hhmm(d.trabalhado) : ''}</td>
                      <td className={`num ${d.saldo < 0 ? 'ruim-txt' : d.saldo > 0 ? 'bom-txt' : ''}`}>{d.trabalhado || d.previsto ? hhmm(d.saldo, true) : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <p className="legenda nao-imprimir">
            <span><i className="ponto lt-expediente" />Expediente</span><span><i className="ponto lt-almoco" />Almoço</span>
            <span><i className="ponto lt-pausa" />Pausa</span><span><i className="ponto lt-extra" />Hora extra</span>
            <span>Pausas curtas contam como tempo trabalhado. Horários sublinhados são ajustes da gestão.</span>
          </p>
          <div className="so-imprimir assinaturas">
            <div><span />Funcionário(a)</div><div><span />Gestão escolar</div>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- painel da equipe
function Painel({ escolaId }) {
  const { data, erro, recarregar } = useApi(`/ponto/equipe${escolaId ? `?escola_id=${escolaId}` : ''}`, [escolaId]);
  useEffect(() => { const t = setInterval(recarregar, 30000); return () => clearInterval(t); }, [recarregar]);
  if (erro) return <Erro>{erro}</Erro>;
  if (!data) return <Carregando />;
  const conta = (e) => data.equipe.filter((u) => u.estado === e).length;
  const sit = (...s) => data.equipe.filter((u) => s.includes(u.situacao)).length;
  const comEscala = data.equipe.filter((u) => u.situacao !== 'sem_escala').length;
  const semHorario = data.equipe.filter((u) => !u.tem_horarios);
  return (
    <>
      <div className="kpis">
        <div className="kpi kpi-bom"><span>Trabalhando</span><strong>{conta('expediente') + conta('extra')}</strong><small>{conta('almoco') + conta('pausa')} em almoço/pausa</small></div>
        <div className="kpi"><span>Escalados hoje</span><strong>{comEscala}</strong><small>{sit('no_horario', 'chegou_atrasado')} já chegaram</small></div>
        <div className={`kpi ${sit('atrasado', 'faltou') ? 'kpi-ruim' : ''}`}><span>Atrasados / faltas</span><strong>{sit('atrasado')} / {sit('faltou')}</strong><small>{sit('chegou_atrasado')} chegaram atrasados</small></div>
        <div className="kpi"><span>Bateram ponto hoje</span><strong>{data.equipe.filter((u) => u.registros_hoje).length}/{data.equipe.length}</strong></div>
      </div>
      {semHorario.length > 0 && (
        <p className="alerta aviso pequeno">{semHorario.length} pessoa(s) sem horário de trabalho definido nesta unidade ({semHorario.slice(0, 4).map((u) => u.nome.split(' ')[0]).join(', ')}{semHorario.length > 4 ? '…' : ''}). Defina na aba Horários para controlar atrasos e faltas.</p>
      )}
      {data.equipe.length === 0 ? <Vazio>Nenhum funcionário cadastrado nesta unidade.</Vazio> : (
        <div className="cards-equipe">
          {data.equipe.map((u) => (
            <div key={u.id} className={`card-equipe estado-borda-${u.estado}`}>
              <div className="avatar">{u.nome.split(' ').map((p) => p[0]).slice(0, 2).join('')}</div>
              <div className="ce-info">
                <strong>{u.nome}</strong>
                <small className="mudo">{u.cargo || PERFIS[u.perfil]}{!u.lotado_aqui && u.lotacao ? ` · lotado(a) em ${u.lotacao}` : ''}</small>
                <small>{u.horario_hoje ? <>Hoje: <strong>{u.horario_hoje}</strong></> : <span className="mudo">Sem escala hoje</span>}</small>
                <small className="mudo">{u.ultimo ? `${TIPOS[u.ultimo.tipo]} às ${hora(u.ultimo.momento)}${new Date(u.ultimo.momento).toDateString() !== new Date().toDateString() ? ` (${fmtData(String(u.ultimo.momento).slice(0, 10)).slice(0, 5)})` : ''}` : 'Sem registros recentes'}</small>
              </div>
              <div className="ce-selos"><SeloEstado estado={u.estado} /><SeloSituacao u={u} /></div>
            </div>
          ))}
        </div>
      )}
      <p className="mudo pequeno">Atualiza automaticamente a cada 30 segundos. A tolerância de atraso é definida em Configuração.</p>
    </>
  );
}

// ---------------------------------------------------------------- registros (com fotos e mapa)
function ModalAjuste({ equipe, escolaId, onClose, onSalvo }) {
  const toast = useToast();
  const [v, setV] = useState({ usuario_id: equipe[0]?.id || '', tipo: 'expediente_inicio', data: hoje(), hora: '07:00', justificativa: '' });
  const [salvando, setSalvando] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const salvar = async (e) => {
    e.preventDefault(); setSalvando(true);
    try { await api.post('/ponto/ajustes', { ...v, escola_id: escolaId }); toast('Ajuste lançado'); onSalvo(); }
    catch (err) { toast(err.message, 'erro'); } finally { setSalvando(false); }
  };
  return (
    <Modal titulo="Lançar ajuste de ponto" onClose={onClose}>
      <form className="form-grade" onSubmit={salvar}>
        <Campo label="Funcionário *" largura={2}>
          <select value={v.usuario_id} onChange={set('usuario_id')} required>{equipe.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}</select>
        </Campo>
        <Campo label="Registro *" largura={2}>
          <select value={v.tipo} onChange={set('tipo')}>{Object.entries(TIPOS).map(([k, r]) => <option key={k} value={k}>{r}</option>)}</select>
        </Campo>
        <Campo label="Data *"><input type="date" value={v.data} max={hoje()} onChange={set('data')} required /></Campo>
        <Campo label="Hora *"><input type="time" value={v.hora} onChange={set('hora')} required /></Campo>
        <Campo label="Justificativa *" largura={2}><input value={v.justificativa} onChange={set('justificativa')} placeholder="Ex.: esqueceu de bater a saída" required /></Campo>
        <p className="mudo pequeno" style={{ gridColumn: '1 / -1', margin: 0 }}>O ajuste fica identificado no espelho, com quem lançou e a justificativa.</p>
        <div className="form-acoes">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primario" disabled={salvando}>{salvando ? 'Salvando…' : 'Lançar ajuste'}</button>
        </div>
      </form>
    </Modal>
  );
}

function Registros({ equipe, escolaId, podeAjustar }) {
  const toast = useToast();
  const [de, setDe] = useState(hoje());
  const [ate, setAte] = useState(hoje());
  const [usuarioId, setUsuarioId] = useState('');
  const qs = new URLSearchParams({ de, ate, ...(usuarioId ? { usuario_id: usuarioId } : {}), ...(escolaId ? { escola_id: escolaId } : {}) }).toString();
  const { data, erro, recarregar } = useApi(`/ponto/registros?${qs}`, [qs]);
  const [foto, setFoto] = useState(null);
  const [ajuste, setAjuste] = useState(false);
  const apagar = async (r) => {
    if (!confirm(`Apagar o ajuste "${TIPOS[r.tipo]}" de ${r.nome}?`)) return;
    try { await api.del(`/ponto/registros/${r.id}`); recarregar(); } catch (e) { toast(e.message, 'erro'); }
  };
  return (
    <>
      <div className="filtros">
        <input type="date" value={de} onChange={(e) => setDe(e.target.value)} aria-label="De" />
        <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} aria-label="Até" />
        <select value={usuarioId} onChange={(e) => setUsuarioId(e.target.value)} aria-label="Funcionário">
          <option value="">Todos os funcionários</option>
          {equipe.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
        </select>
        {podeAjustar && <button className="btn primario" onClick={() => setAjuste(true)}>+ Lançar ajuste</button>}
      </div>
      {erro ? <Erro>{erro}</Erro> : !data ? <Carregando /> : data.length === 0 ? <Vazio>Nenhum registro no período.</Vazio> : (
        <section className="cartao sem-pad">
          <table className="tabela">
            <thead><tr><th>Funcionário</th><th>Registro</th><th>Data e hora</th><th>Local</th><th>Foto</th><th /></tr></thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.id}>
                  <td><strong>{r.nome}</strong><small className="mudo bloco">{r.cargo || PERFIS[r.perfil]}</small></td>
                  <td><span className={`chip-ponto lt-${base(r.tipo)}`}>{TIPOS[r.tipo]}</span>{r.justificativa && <small className="mudo bloco">{r.justificativa}</small>}</td>
                  <td>{new Date(r.momento).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' })}</td>
                  <td><Local r={r} /></td>
                  <td>{r.tem_foto ? <button className="btn pequeno" onClick={() => setFoto(r)}>Ver foto</button> : <span className="mudo">—</span>}</td>
                  <td className="acoes-linha">{podeAjustar && r.origem === 'ajuste' && <button className="btn pequeno perigo" onClick={() => apagar(r)}>Apagar</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {foto && (
        <Modal titulo={`${foto.nome} · ${TIPOS[foto.tipo]} · ${hora(foto.momento)}`} onClose={() => setFoto(null)}>
          <div className="pix-area"><FotoPonto id={foto.id} className="ampliada" /><Local r={foto} /></div>
        </Modal>
      )}
      {ajuste && <ModalAjuste equipe={equipe} escolaId={escolaId} onClose={() => setAjuste(false)} onSalvo={() => { setAjuste(false); recarregar(); }} />}
    </>
  );
}

// ---------------------------------------------------------------- horários de trabalho
const DIAS_LONGOS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const ORDEM_DIAS = [1, 2, 3, 4, 5, 6, 0];
const minutos = (t) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : 0);
const duracaoDia = (d) => minutos(d.saida) - minutos(d.entrada) - (d.almoco_inicio && d.almoco_fim ? minutos(d.almoco_fim) - minutos(d.almoco_inicio) : 0);
const GRUPOS = [['professor', 'Professores'], ['funcionario', 'Funcionários'], ['gestao,secretaria', 'Gestão e secretaria']];

function ModalHorario({ pessoa, escolaId, onClose, onSalvo }) {
  const toast = useToast();
  const inicial = Object.fromEntries(ORDEM_DIAS.map((d) => {
    const h = pessoa.horarios.find((x) => x.dia_semana === d);
    return [d, h ? { ativo: true, entrada: h.entrada, saida: h.saida, almoco_inicio: h.almoco_inicio || '', almoco_fim: h.almoco_fim || '' }
      : { ativo: false, entrada: '07:00', saida: '16:00', almoco_inicio: '', almoco_fim: '' }];
  }));
  const [dias, setDias] = useState(inicial);
  const [salvando, setSalvando] = useState(false);
  const set = (d, k, v) => setDias({ ...dias, [d]: { ...dias[d], [k]: v } });
  const copiarSegunda = () => setDias(Object.fromEntries(ORDEM_DIAS.map((d) => [d, d >= 1 && d <= 5 ? { ...dias[1] } : dias[d]])));
  const semanal = ORDEM_DIAS.reduce((s, d) => s + (dias[d].ativo && dias[d].entrada && dias[d].saida ? Math.max(0, duracaoDia(dias[d])) : 0), 0);
  const salvar = async (e) => {
    e.preventDefault(); setSalvando(true);
    try {
      const lista = ORDEM_DIAS.filter((d) => dias[d].ativo).map((d) => ({ dia_semana: d, entrada: dias[d].entrada, saida: dias[d].saida,
        almoco_inicio: dias[d].almoco_inicio || null, almoco_fim: dias[d].almoco_fim || null }));
      await api.put(`/ponto/horarios/${pessoa.id}`, { dias: lista, escola_id: escolaId });
      toast(`Horário de ${pessoa.nome.split(' ')[0]} salvo`); onSalvo();
    } catch (err) { toast(err.message, 'erro'); } finally { setSalvando(false); }
  };
  return (
    <Modal titulo={`Horário de trabalho – ${pessoa.nome}`} onClose={onClose} largo>
      <form onSubmit={salvar}>
        <div className="linha-botoes" style={{ marginBottom: 12 }}>
          <button type="button" className="btn pequeno" onClick={copiarSegunda}>Copiar segunda para ter–sex</button>
          <span className="mudo pequeno" style={{ marginLeft: 'auto' }}>Total semanal: <strong>{hhmm(semanal)}</strong></span>
        </div>
        <div className="grade-horario">
          <div className="gh-topo"><span>Dia</span><span>Entrada</span><span>Saída</span><span>Almoço/intervalo (opcional)</span><span className="num">Horas</span></div>
          {ORDEM_DIAS.map((d) => {
            const x = dias[d];
            return (
              <div key={d} className={`gh-linha ${x.ativo ? '' : 'inativo'}`}>
                <label className="check" style={{ margin: 0 }}><input type="checkbox" checked={x.ativo} onChange={(e) => set(d, 'ativo', e.target.checked)} /> {DIAS_LONGOS[d]}</label>
                <label className="gh-campo"><small>Entrada</small><input type="time" value={x.entrada} disabled={!x.ativo} onChange={(e) => set(d, 'entrada', e.target.value)} aria-label={`Entrada ${DIAS_LONGOS[d]}`} required={x.ativo} /></label>
                <label className="gh-campo"><small>Saída</small><input type="time" value={x.saida} disabled={!x.ativo} onChange={(e) => set(d, 'saida', e.target.value)} aria-label={`Saída ${DIAS_LONGOS[d]}`} required={x.ativo} /></label>
                <span className="gh-almoco">
                  <small className="gh-rotulo">Almoço</small>
                  <input type="time" value={x.almoco_inicio} disabled={!x.ativo} onChange={(e) => set(d, 'almoco_inicio', e.target.value)} aria-label={`Início do almoço ${DIAS_LONGOS[d]}`} />
                  <span className="mudo">às</span>
                  <input type="time" value={x.almoco_fim} disabled={!x.ativo} onChange={(e) => set(d, 'almoco_fim', e.target.value)} aria-label={`Fim do almoço ${DIAS_LONGOS[d]}`} />
                </span>
                <span className="num mudo">{x.ativo && x.entrada && x.saida ? hhmm(Math.max(0, duracaoDia(x))) : 'folga'}</span>
              </div>
            );
          })}
        </div>
        {pessoa.outras_escolas.length > 0 && (
          <p className="mudo pequeno">Em outras unidades: {pessoa.outras_escolas.map((o) => `${DIAS_LONGOS[o.dia_semana].slice(0, 3)} ${o.entrada}–${o.saida} (${o.escola})`).join(' · ')}. Horários que se sobrepõem são recusados.</p>
        )}
        <div className="form-acoes">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primario" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar horário'}</button>
        </div>
      </form>
    </Modal>
  );
}

function Horarios({ escolaId, podeEditar }) {
  const { data, erro, recarregar } = useApi(`/ponto/horarios${escolaId ? `?escola_id=${escolaId}` : ''}`, [escolaId]);
  const [editando, setEditando] = useState(null);
  const [busca, setBusca] = useState('');
  if (erro) return <Erro>{erro}</Erro>;
  if (!data) return <Carregando />;
  const filtrados = data.filter((u) => !busca || u.nome.toLowerCase().includes(busca.toLowerCase()));
  return (
    <>
      <div className="filtros">
        <input className="busca" placeholder="Buscar funcionário ou professor…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <span className="mudo pequeno">{data.filter((u) => !u.horarios.length).length} sem horário definido</span>
      </div>
      {GRUPOS.map(([perfis, titulo]) => {
        const lista = filtrados.filter((u) => perfis.split(',').includes(u.perfil));
        if (!lista.length) return null;
        return (
          <section key={perfis} className="bloco-escola">
            <h2 className="titulo-escola">{titulo} <small className="mudo">{lista.length}</small></h2>
            <div className="cartao sem-pad">
              <table className="tabela tabela-horarios">
                <thead><tr><th>Nome</th>{ORDEM_DIAS.slice(0, 6).map((d) => <th key={d}>{DIAS_LONGOS[d].slice(0, 3)}</th>)}<th className="num">Semana</th><th /></tr></thead>
                <tbody>
                  {lista.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <strong>{u.nome}</strong>
                        <small className="mudo bloco">{u.cargo || PERFIS[u.perfil]}{!u.lotado_aqui && u.lotacao ? ` · lotado(a) em ${u.lotacao}` : ''}</small>
                      </td>
                      {ORDEM_DIAS.slice(0, 6).map((d) => {
                        const h = u.horarios.find((x) => x.dia_semana === d);
                        return <td key={d} className="gh-celula">{h ? <>{h.entrada}<br />{h.saida}</> : <span className="mudo">—</span>}</td>;
                      })}
                      <td className="num">{u.horarios.length ? <strong>{hhmm(u.semanal_min)}</strong> : <span className="selo aviso">sem horário</span>}</td>
                      <td className="acoes-linha">{podeEditar && <button className="btn pequeno" onClick={() => setEditando(u)}>{u.horarios.length ? 'Editar' : 'Definir horário'}</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
      <p className="mudo pequeno">Professores aparecem em todas as escolas onde lecionam. O horário define o previsto do espelho, os atrasos e as faltas. Sem horário, vale a jornada diária do cadastro (seg a sex).</p>
      {editando && <ModalHorario pessoa={editando} escolaId={escolaId} onClose={() => setEditando(null)} onSalvo={() => { setEditando(null); recarregar(); }} />}
    </>
  );
}

// ---------------------------------------------------------------- configuração do ponto
function Config({ escolaId, podeEditar }) {
  const toast = useToast();
  const { data, erro, setData } = useApi(`/ponto/config${escolaId ? `?escola_id=${escolaId}` : ''}`, [escolaId]);
  const [salvando, setSalvando] = useState(false);
  const [buscando, setBuscando] = useState(false);
  if (erro) return <Erro>{erro}</Erro>;
  if (!data) return <Carregando />;
  const set = (k) => (e) => setData({ ...data, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const usarLocal = () => {
    if (!navigator.geolocation) { toast('Localização indisponível neste navegador', 'erro'); return; }
    setBuscando(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setData({ ...data, ponto_latitude: p.coords.latitude.toFixed(6), ponto_longitude: p.coords.longitude.toFixed(6) }); setBuscando(false); toast('Localização preenchida — salve para confirmar'); },
      () => { setBuscando(false); toast('Não foi possível obter a localização', 'erro'); },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };
  const salvar = async (e) => {
    e.preventDefault(); setSalvando(true);
    try { await api.put('/ponto/config', { ...data, escola_id: escolaId }); toast('Configuração do ponto salva'); }
    catch (err) { toast(err.message, 'erro'); } finally { setSalvando(false); }
  };
  return (
    <form onSubmit={salvar}>
      <fieldset className="sem-borda" disabled={!podeEditar}>
        <section className="cartao">
          <h2>Regras da batida</h2>
          <label className="check"><input type="checkbox" checked={!!data.ponto_exige_foto} onChange={set('ponto_exige_foto')} /> Foto obrigatória em cada batida</label>
          <label className="check"><input type="checkbox" checked={!!data.ponto_exige_local} onChange={set('ponto_exige_local')} /> Localização obrigatória</label>
          <label className="check"><input type="checkbox" checked={!!data.ponto_bloquear_fora} onChange={set('ponto_bloquear_fora')} /> Bloquear batidas fora do raio da unidade</label>
          <Campo label="Tolerância de atraso (minutos)" dica="Atrasos na entrada e saídas antecipadas até esse limite não são contados (CLT: até 5 min por marcação).">
            <input type="number" min="0" max="30" value={data.ponto_tolerancia_min ?? 5} onChange={set('ponto_tolerancia_min')} style={{ maxWidth: 120 }} />
          </Campo>
        </section>
        <section className="cartao">
          <h2>Local da unidade</h2>
          <p className="mudo pequeno">Usado para mostrar se a batida foi feita na unidade. Estando na unidade, toque em "Usar minha localização atual".</p>
          <div className="form-grade">
            <Campo label="Latitude"><input value={data.ponto_latitude ?? ''} onChange={set('ponto_latitude')} inputMode="decimal" /></Campo>
            <Campo label="Longitude"><input value={data.ponto_longitude ?? ''} onChange={set('ponto_longitude')} inputMode="decimal" /></Campo>
            <Campo label="Raio permitido (metros)"><input type="number" min="30" max="5000" value={data.ponto_raio_m} onChange={set('ponto_raio_m')} /></Campo>
            <div className="campo" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" disabled={buscando} onClick={usarLocal}>{buscando ? 'Obtendo…' : '📍 Usar minha localização atual'}</button>
            </div>
          </div>
          {data.ponto_latitude && <p className="pequeno"><a href={mapa({ latitude: data.ponto_latitude, longitude: data.ponto_longitude })} target="_blank" rel="noreferrer">Conferir no mapa ↗</a></p>}
        </section>
        {podeEditar ? <div className="form-acoes"><button className="btn primario" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</button></div>
          : <p className="mudo pequeno">Somente a gestão altera as regras do ponto.</p>}
      </fieldset>
      <p className="mudo pequeno">Os horários de cada pessoa ficam na aba Horários; o cargo, no cadastro em Usuários.</p>
    </form>
  );
}

// ---------------------------------------------------------------- página
export default function Ponto({ usuario }) {
  const bate = BATEM.includes(usuario.perfil);
  const acompanha = ACOMPANHAM.includes(usuario.perfil);
  const rede = ['dono', 'admin'].includes(usuario.perfil);
  const { data: escolas } = useApi(rede ? '/escolas' : null);
  const [escolaSel, setEscolaSel] = useState('');
  const escolaId = rede ? escolaSel || escolas?.[0]?.id : null;
  const { data: equipeData } = useApi(acompanha && (!rede || escolaId) ? `/ponto/equipe${escolaId ? `?escola_id=${escolaId}` : ''}` : null, [escolaId]);
  const equipe = equipeData?.equipe || [];

  const abas = [
    ...(bate ? [['bater', 'Bater ponto'], ['meu', 'Meu espelho']] : []),
    ...(acompanha ? [['painel', 'Equipe agora'], ['horarios', 'Horários'], ['registros', 'Registros'], ['espelhos', 'Espelho da equipe'], ['config', 'Configuração']] : []),
  ];
  const [aba, setAba] = useState(abas[0][0]);
  if (rede && !escolas) return <Carregando />;

  return (
    <>
      <Cabecalho titulo="Ponto eletrônico" sub={bate ? 'Registre entrada, almoço e saída com foto e localização' : 'Frequência da equipe'}>
        {rede && (
          <select value={escolaId || ''} onChange={(e) => setEscolaSel(e.target.value)} aria-label="Unidade">
            {(escolas || []).map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
          </select>
        )}
      </Cabecalho>
      {abas.length > 1 && <div className="nao-imprimir"><Abas abas={abas} ativa={aba} onChange={setAba} /></div>}
      {aba === 'bater' && <BaterPonto />}
      {aba === 'meu' && <Espelho />}
      {aba === 'painel' && <Painel escolaId={escolaId} />}
      {aba === 'registros' && <Registros equipe={equipe} escolaId={escolaId} podeAjustar={AJUSTAM.includes(usuario.perfil)} />}
      {aba === 'espelhos' && (equipeData ? <Espelho key={escolaId} equipe={equipe} escolaId={escolaId} /> : <Carregando />)}
      {aba === 'horarios' && <Horarios key={escolaId} escolaId={escolaId} podeEditar={AJUSTAM.includes(usuario.perfil)} />}
      {aba === 'config' && <Config key={escolaId} escolaId={escolaId} podeEditar={AJUSTAM.includes(usuario.perfil)} />}
    </>
  );
}

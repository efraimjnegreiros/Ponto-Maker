// ponto.js — ponto eletrônico dos funcionários da escola
//
// Quem bate ponto: gestão, secretaria, professores e funcionários (perfil "funcionario").
// Quem acompanha:  gestão e secretaria (só a própria escola) · dono/admin (rede toda).
// Alunos, pais e responsáveis não têm acesso a nada daqui.
//
// Cada funcionário tem um HORÁRIO por escola e dia da semana (entrada, saída e almoço). O previsto do espelho,
// os atrasos e as saídas antecipadas são calculados a partir dele. Professores entram na equipe de todas as
// escolas onde lecionam (não só na de lotação) e escolhem a escola ao bater o ponto.
//
// As fotos ficam no banco (BYTEA), porque o disco do servidor (Railway) é apagado a cada deploy.
const TZ = 'America/Sao_Paulo';

const TIPOS = {
  expediente_inicio: 'Início do expediente',
  expediente_fim: 'Fim do expediente',
  almoco_inicio: 'Saída para almoço',
  almoco_fim: 'Retorno do almoço',
  pausa_inicio: 'Início de pausa',
  pausa_fim: 'Fim de pausa',
  extra_inicio: 'Início de hora extra',
  extra_fim: 'Fim de hora extra',
};
const ESTADOS = { fora: 'Fora do expediente', expediente: 'Trabalhando', almoco: 'Em almoço', pausa: 'Em pausa', extra: 'Em hora extra' };

// Sequência permitida (máquina de estados com pilha: ex. expediente → pausa → volta ao expediente)
const PERMITIDOS = {
  fora: ['expediente_inicio', 'extra_inicio'],
  expediente: ['almoco_inicio', 'pausa_inicio', 'expediente_fim'],
  extra: ['pausa_inicio', 'extra_fim'],
  almoco: ['almoco_fim'],
  pausa: ['pausa_fim'],
};
const VENCIDO_MS = 16 * 3600 * 1000; // último registro com mais de 16 h → jornada anterior encerrada

const BATEM_PONTO = ['gestao', 'secretaria', 'professor', 'funcionario'];
const ACOMPANHAM = ['dono', 'admin', 'gestao', 'secretaria'];
const EDITAM = ['dono', 'admin', 'gestao'];
const PERFIS_SQL = "('gestao','secretaria','professor','funcionario')";

const tipoBase = (t) => t.split('_')[0]; // expediente | almoco | pausa | extra
const ms = (d) => new Date(d).getTime();
const dataBR = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(d));
const horaBR = (d) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(d));
const minutoBR = (d) => { const [h, m] = horaBR(d).split(':').map(Number); return h * 60 + m; }; // minutos desde 00:00 em Brasília
const somaDias = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const diaSemana = (d) => new Date(d + 'T12:00:00Z').getUTCDay();
const min = (t) => (t ? Number(String(t).slice(0, 2)) * 60 + Number(String(t).slice(3, 5)) : null); // 'HH:MM[:SS]' → minutos
const hm = (t) => (t ? String(t).slice(0, 5) : null);
const duracao = (h) => min(h.saida) - min(h.entrada) - (h.almoco_inicio && h.almoco_fim ? min(h.almoco_fim) - min(h.almoco_inicio) : 0);
const hhmm = (m, sinal = false) => {
  const s = m < 0 ? '-' : sinal && m > 0 ? '+' : '';
  const a = Math.abs(Math.round(m));
  return `${s}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
};

function calcularEstado(registros, agora = new Date()) {
  const pilha = [];
  let ultimo = null;
  for (const r of registros) {
    if (ultimo && ms(r.momento) - ms(ultimo.momento) > VENCIDO_MS) pilha.length = 0;
    const topo = pilha[pilha.length - 1] || 'fora';
    if (PERMITIDOS[topo].includes(r.tipo)) {
      if (r.tipo.endsWith('_inicio')) pilha.push(tipoBase(r.tipo)); else pilha.pop();
    }
    ultimo = r;
  }
  if (ultimo && ms(agora) - ms(ultimo.momento) > VENCIDO_MS) pilha.length = 0;
  const estado = pilha[pilha.length - 1] || 'fora';
  return { estado, permitidos: PERMITIDOS[estado], ultimo };
}

// Espelho de ponto. Por dia: trabalhado = (expediente − almoço) + hora extra (pausas contam como trabalho).
// Previsto = soma dos horários do dia da semana; sem horários cadastrados, usa a jornada diária de seg a sex.
// Atraso = 1ª entrada depois do horário de entrada + tolerância; saída antecipada = última saída antes do horário.
// Dia com previsto e sem registro (já passado) = falta. Cada intervalo conta no dia em que começou.
function montarEspelho(registros, { de, ate, horarios = [], jornada = 480, tolerancia = 5, agora = new Date(), hoje = dataBR(agora) }) {
  const porDia = {};
  for (const h of horarios) (porDia[h.dia_semana] ||= []).push(h);
  const usaHorarios = horarios.length > 0;
  const dias = new Map();
  for (let d = de; d <= ate; d = somaDias(d, 1)) {
    const ds = diaSemana(d);
    const escala = (porDia[ds] || []).sort((a, b) => min(a.entrada) - min(b.entrada));
    const previsto = usaHorarios ? escala.reduce((s, h) => s + duracao(h), 0) : (ds === 0 || ds === 6 ? 0 : jornada);
    dias.set(d, { data: d, dia_semana: ds, registros: [], expediente: 0, almoco: 0, pausas: 0, extra: 0, trabalhado: 0, previsto,
      escala: escala.map((h) => ({ escola_id: h.escola_id, escola: h.escola, entrada: hm(h.entrada), saida: hm(h.saida), almoco_inicio: hm(h.almoco_inicio), almoco_fim: hm(h.almoco_fim) })),
      atraso: 0, saida_antecipada: 0, incompleto: false });
  }
  const abertos = {};
  for (const r of [...registros].sort((a, b) => ms(a.momento) - ms(b.momento))) {
    const dia = dias.get(dataBR(r.momento));
    if (dia) dia.registros.push(r);
    const k = tipoBase(r.tipo);
    if (r.tipo.endsWith('_inicio')) abertos[k] = r;
    else if (abertos[k]) {
      const inicio = dias.get(dataBR(abertos[k].momento));
      const m = (ms(r.momento) - ms(abertos[k].momento)) / 60000;
      if (inicio && m > 0) inicio[{ expediente: 'expediente', almoco: 'almoco', pausa: 'pausas', extra: 'extra' }[k]] += m;
      delete abertos[k];
    }
  }
  // Intervalo ainda aberto: se é a jornada em curso (menos de 16 h), conta até agora.
  // Se ficou aberto (esqueceram de encerrar), conta até a última batida registrada depois dele e o dia fica incompleto.
  const BALDE = { expediente: 'expediente', almoco: 'almoco', pausa: 'pausas', extra: 'extra' };
  const ordenados = [...registros].sort((a, b) => ms(a.momento) - ms(b.momento));
  for (const [k, r] of Object.entries(abertos)) {
    const d = dias.get(dataBR(r.momento));
    if (!d) continue;
    const agoraM = (ms(agora) - ms(r.momento)) / 60000;
    if (agoraM > 0 && agoraM * 60000 < VENCIDO_MS) { d[BALDE[k]] += agoraM; d.em_andamento = true; continue; }
    const ultima = ordenados.filter((x) => ms(x.momento) > ms(r.momento) && ms(x.momento) - ms(r.momento) < VENCIDO_MS).pop();
    if (ultima) d[BALDE[k]] += (ms(ultima.momento) - ms(r.momento)) / 60000;
    d.incompleto = true;
  }

  const totais = { trabalhado: 0, previsto: 0, extra: 0, almoco: 0, pausas: 0, saldo: 0, faltas: 0, atrasos: 0, minutos_atraso: 0, saidas_antecipadas: 0 };
  const lista = [];
  for (const d of dias.values()) {
    d.trabalhado = Math.max(0, d.expediente - d.almoco) + d.extra;
    if (d.data > hoje) d.previsto = 0;
    d.saldo = d.trabalhado - d.previsto;
    d.falta = d.previsto > 0 && d.registros.length === 0 && d.data < hoje;
    if (d.escala.length && d.registros.length) {
      const entradas = d.registros.filter((r) => r.tipo === 'expediente_inicio');
      const saidas = d.registros.filter((r) => r.tipo === 'expediente_fim');
      if (entradas.length) {
        const atraso = minutoBR(entradas[0].momento) - min(d.escala[0].entrada);
        if (atraso > tolerancia) d.atraso = atraso;
      }
      const ultimaSaida = Math.max(...d.escala.map((h) => min(h.saida)));
      if (saidas.length && !abertos.expediente) {
        const antes = ultimaSaida - minutoBR(saidas[saidas.length - 1].momento);
        if (antes > tolerancia) d.saida_antecipada = antes;
      }
    }
    if (d.falta) totais.faltas++;
    if (d.atraso) { totais.atrasos++; totais.minutos_atraso += d.atraso; }
    if (d.saida_antecipada) totais.saidas_antecipadas++;
    for (const k of ['trabalhado', 'previsto', 'extra', 'almoco', 'pausas', 'saldo']) { d[k] = Math.round(d[k]); totais[k] += d[k]; }
    lista.push(d);
  }
  return { dias: lista, totais, usa_horarios: usaHorarios };
}

// Distância em metros entre dois pontos (haversine)
function distancia(lat1, lon1, lat2, lon2) {
  const R = 6371000, rad = (x) => (x * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lon2 - lon1) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

function validarDia(d) {
  const ok = (t) => /^\d{2}:\d{2}$/.test(t || '');
  if (!Number.isInteger(d.dia_semana) || d.dia_semana < 0 || d.dia_semana > 6) return 'Dia da semana inválido';
  if (!ok(d.entrada) || !ok(d.saida)) return 'Informe entrada e saída';
  if (min(d.saida) <= min(d.entrada)) return 'A saída deve ser depois da entrada';
  if (!!d.almoco_inicio !== !!d.almoco_fim) return 'Informe início e fim do almoço (ou deixe os dois em branco)';
  if (d.almoco_inicio) {
    if (!ok(d.almoco_inicio) || !ok(d.almoco_fim)) return 'Horário de almoço inválido';
    if (!(min(d.entrada) < min(d.almoco_inicio) && min(d.almoco_inicio) < min(d.almoco_fim) && min(d.almoco_fim) < min(d.saida))) {
      return 'O almoço deve ficar entre a entrada e a saída';
    }
  }
  return null;
}

module.exports = function ponto(app, h) {
  const { run, get, all, erro, wrap, permitir, escopo } = h;
  const bate = permitir(...BATEM_PONTO);
  const acompanha = permitir(...ACOMPANHAM);
  const edita = permitir(...EDITAM);
  const COLUNAS = 'id, usuario_id, escola_id, tipo, momento, latitude, longitude, precisao_m, distancia_m, origem, justificativa, lancado_por, (foto IS NOT NULL) AS tem_foto';

  const recentes = (usuarioId) => all(`SELECT ${COLUNAS} FROM ponto_registros WHERE usuario_id=? AND momento >= NOW() - INTERVAL '48 hours' ORDER BY momento`, [usuarioId]);
  const doDia = (usuarioId, data) => all(`SELECT ${COLUNAS} FROM ponto_registros
    WHERE usuario_id=? AND (momento AT TIME ZONE '${TZ}')::date = ?::date ORDER BY momento`, [usuarioId, data]);
  const horariosDe = (usuarioId, escolaId = null) => all(`SELECT h.*, e.nome AS escola FROM ponto_horarios h JOIN escolas e ON e.id = h.escola_id
    WHERE h.usuario_id = ? ${escolaId ? 'AND h.escola_id = ?' : ''} ORDER BY h.dia_semana, h.entrada`, escolaId ? [usuarioId, escolaId] : [usuarioId]);

  // Membros da equipe de uma unidade: lotados nela e quem tem horário lá
  const SQL_EQUIPE = `SELECT u.id, u.nome, u.perfil, u.cargo, u.jornada_minutos, u.escola_id AS lotacao_id, l.nome AS lotacao
    FROM usuarios u LEFT JOIN escolas l ON l.id = u.escola_id
    WHERE u.ativo = 1 AND u.perfil IN ${PERFIS_SQL} AND (
      u.escola_id = ?
      OR u.id IN (SELECT usuario_id FROM ponto_horarios WHERE escola_id = ?))`;
  const equipeDa = (escolaId) => all(`${SQL_EQUIPE} ORDER BY u.nome`, [escolaId, escolaId]);
  async function pertence(usuarioId, escolaId) {
    return !!(await get(`SELECT 1 FROM (${SQL_EQUIPE}) x WHERE x.id = ?`, [escolaId, escolaId, usuarioId]));
  }
  // Unidades onde o usuário trabalha: lotação + onde tem horário
  const escolasDo = (usuarioId) => all(`SELECT DISTINCT e.id, e.nome, e.ponto_latitude, e.ponto_longitude, e.ponto_raio_m, e.ponto_exige_foto,
      e.ponto_exige_local, e.ponto_bloquear_fora, e.ponto_tolerancia_min
    FROM escolas e WHERE e.id IN (
      SELECT escola_id FROM usuarios WHERE id = ? AND escola_id IS NOT NULL
      UNION SELECT escola_id FROM ponto_horarios WHERE usuario_id = ?) ORDER BY e.nome`, [usuarioId, usuarioId]);

  // Escola cujo ponto o usuário acompanha (gestão/secretaria: a própria; dono/admin: a escolhida)
  function escolaAcompanhada(req) {
    const e = escopo(req.user);
    if (e !== null) return e;
    const id = Number(req.query.escola_id || req.body?.escola_id);
    if (!id) throw erro(400, 'Selecione a escola');
    return id;
  }
  // Funcionário que bate ponto, conferindo se faz parte da equipe da escola acompanhada
  async function carregarFuncionario(req, id) {
    const u = await get(`SELECT id, nome, perfil, cargo, cpf, jornada_minutos, escola_id FROM usuarios WHERE id=? AND perfil IN ${PERFIS_SQL}`, [id]);
    if (!u) throw erro(404, 'Funcionário não encontrado');
    const e = escopo(req.user) ?? (Number(req.query.escola_id || req.body?.escola_id) || null);
    if (e !== null && !(await pertence(u.id, e))) throw erro(403, 'Funcionário de outra escola');
    return u;
  }
  const periodo = (q) => {
    const hoje = dataBR(new Date());
    const de = /^\d{4}-\d{2}-\d{2}$/.test(q.de || '') ? q.de : hoje.slice(0, 8) + '01';
    const ate = /^\d{4}-\d{2}-\d{2}$/.test(q.ate || '') ? q.ate : hoje;
    if (de > ate) throw erro(400, 'Período inválido');
    if ((Date.parse(ate) - Date.parse(de)) / 86400000 > 92) throw erro(400, 'Período máximo de 3 meses');
    return { de, ate };
  };

  // ---------------- funcionário: bater ponto ----------------
  app.get('/api/ponto/hoje', bate, wrap(async (req, res) => {
    const { estado, permitidos, ultimo } = calcularEstado(await recentes(req.user.id));
    const ds = diaSemana(dataBR(new Date()));
    const horarios = (await horariosDe(req.user.id)).filter((x) => x.dia_semana === ds);
    const agora = minutoBR(new Date());
    const escolas = (await escolasDo(req.user.id)).map((e) => ({
      id: e.id, nome: e.nome, local_cadastrado: e.ponto_latitude != null, latitude: e.ponto_latitude, longitude: e.ponto_longitude,
      raio_m: e.ponto_raio_m, exige_foto: !!e.ponto_exige_foto, exige_local: !!e.ponto_exige_local, bloquear_fora: !!e.ponto_bloquear_fora,
      horario_hoje: horarios.filter((x) => x.escola_id === e.id).map((x) => ({ entrada: hm(x.entrada), saida: hm(x.saida), almoco_inicio: hm(x.almoco_inicio), almoco_fim: hm(x.almoco_fim) })),
    }));
    // escola sugerida: a do último registro se ainda em expediente; senão a do horário mais próximo de agora; senão a lotação
    let sugerida = estado !== 'fora' && ultimo?.escola_id ? ultimo.escola_id : null;
    if (!sugerida && horarios.length) {
      sugerida = [...horarios].sort((a, b) => Math.abs(min(a.entrada) - agora) - Math.abs(min(b.entrada) - agora))[0].escola_id;
    }
    sugerida ||= req.user.escola_id || escolas[0]?.id || null;
    res.json({ estado, permitidos, registros: await doDia(req.user.id, dataBR(new Date())), tipos: TIPOS, estados: ESTADOS, escolas, escola_sugerida: sugerida });
  }));

  app.post('/api/ponto/registrar', bate, wrap(async (req, res) => {
    const { tipo, foto } = req.body;
    if (!TIPOS[tipo]) throw erro(400, 'Tipo de registro inválido');
    const escolas = await escolasDo(req.user.id);
    if (!escolas.length) throw erro(400, 'Seu usuário não está vinculado a nenhuma escola');
    const escolaId = Number(req.body.escola_id) || req.user.escola_id || escolas[0].id;
    const escola = escolas.find((e) => e.id === escolaId);
    if (!escola) throw erro(403, 'Você não trabalha nesta escola');

    let imagem = null;
    if (foto) {
      const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(foto));
      if (!m) throw erro(400, 'Foto em formato inválido');
      imagem = Buffer.from(m[2], 'base64');
      if (imagem.length > 1.5 * 1024 * 1024) throw erro(400, 'Foto muito grande');
    }
    if (escola.ponto_exige_foto && !imagem) throw erro(400, 'A foto é obrigatória para registrar o ponto');

    const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
    const lat = num(req.body.latitude), lng = num(req.body.longitude), prec = num(req.body.precisao);
    if ((lat !== null && (isNaN(lat) || lat < -90 || lat > 90)) || (lng !== null && (isNaN(lng) || lng < -180 || lng > 180))) throw erro(400, 'Coordenadas inválidas');
    if (escola.ponto_exige_local && (lat === null || lng === null)) throw erro(400, 'A localização é obrigatória para registrar o ponto. Permita o acesso à localização no navegador.');
    let dist = null;
    if (lat !== null && lng !== null && escola.ponto_latitude != null) {
      dist = distancia(lat, lng, escola.ponto_latitude, escola.ponto_longitude);
      if (escola.ponto_bloquear_fora && dist > escola.ponto_raio_m + Math.min(prec || 0, 100)) {
        throw erro(403, `Você está a ${dist} m da ${escola.nome}. O ponto só pode ser registrado a até ${escola.ponto_raio_m} m.`);
      }
    }

    const { permitidos } = calcularEstado(await recentes(req.user.id));
    if (!permitidos.includes(tipo)) throw erro(409, `Registro fora de sequência. Agora é possível: ${permitidos.map((t) => TIPOS[t]).join(', ')}.`);

    const r = await run(`INSERT INTO ponto_registros (usuario_id, escola_id, tipo, foto, latitude, longitude, precisao_m, distancia_m)
      VALUES (?,?,?,?,?,?,?,?)`, [req.user.id, escola.id, tipo, imagem, lat, lng, prec, dist]);
    const reg = await get(`SELECT ${COLUNAS} FROM ponto_registros WHERE id=?`, [r.id]);
    const novo = calcularEstado(await recentes(req.user.id));
    // aviso de atraso na entrada, conforme o horário da escola
    let aviso = null;
    if (tipo === 'expediente_inicio') {
      const hj = (await horariosDe(req.user.id, escola.id)).find((x) => x.dia_semana === diaSemana(dataBR(reg.momento)));
      const atraso = hj ? minutoBR(reg.momento) - min(hj.entrada) : 0;
      if (hj && atraso > escola.ponto_tolerancia_min) aviso = `Entrada registrada com ${atraso} min de atraso (horário: ${hm(hj.entrada)}).`;
    }
    res.status(201).json({ registro: reg, ...novo, aviso, mensagem: `${TIPOS[tipo]} registrado às ${horaBR(reg.momento)} · ${escola.nome}` });
  }));

  // Foto de uma batida: o próprio funcionário ou quem acompanha o ponto da escola
  app.get('/api/ponto/registros/:id/foto', wrap(async (req, res) => {
    const r = await get('SELECT usuario_id, escola_id, foto FROM ponto_registros WHERE id=?', [req.params.id]);
    if (!r || !r.foto) throw erro(404, 'Foto não encontrada');
    if (r.usuario_id !== req.user.id) {
      if (!ACOMPANHAM.includes(req.user.perfil)) throw erro(403, 'Sem acesso');
      const e = escopo(req.user);
      if (e !== null && Number(r.escola_id) !== Number(e)) throw erro(403, 'Sem acesso');
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(r.foto);
  }));

  // ---------------- espelho (próprio, em todas as escolas; ou, para quem acompanha, o de um funcionário na escola) ----------------
  async function espelho(req) {
    const proprio = !req.query.usuario_id || Number(req.query.usuario_id) === req.user.id;
    let func, escolaFiltro = null;
    if (proprio) {
      if (!BATEM_PONTO.includes(req.user.perfil)) throw erro(400, 'Selecione o funcionário');
      func = await get('SELECT id, nome, perfil, cargo, cpf, jornada_minutos, escola_id FROM usuarios WHERE id=?', [req.user.id]);
    } else {
      if (!ACOMPANHAM.includes(req.user.perfil)) throw erro(403, 'Sem permissão para ver o ponto de outros funcionários');
      func = await carregarFuncionario(req, req.query.usuario_id);
      escolaFiltro = escopo(req.user) ?? (Number(req.query.escola_id) || null); // gestão vê só o que é da sua escola
    }
    const { de, ate } = periodo(req.query);
    // folga de 1 dia para fechar intervalos que cruzam a meia-noite
    const regs = await all(`SELECT ${COLUNAS} FROM ponto_registros WHERE usuario_id=? ${escolaFiltro ? 'AND escola_id = ?' : ''}
      AND (momento AT TIME ZONE '${TZ}')::date BETWEEN ?::date - 1 AND ?::date + 1 ORDER BY momento`,
    escolaFiltro ? [func.id, escolaFiltro, de, ate] : [func.id, de, ate]);
    const horarios = await horariosDe(func.id, escolaFiltro);
    const escolas = await escolasDo(func.id);
    const tolerancia = Math.max(0, ...escolas.filter((e) => !escolaFiltro || e.id === escolaFiltro).map((e) => e.ponto_tolerancia_min ?? 5));
    const nomeEscola = escolaFiltro ? escolas.find((e) => e.id === escolaFiltro)?.nome : escolas.map((e) => e.nome).join(', ');
    return { funcionario: { ...func, escola: nomeEscola }, de, ate, tolerancia,
      ...montarEspelho(regs, { de, ate, horarios, jornada: func.jornada_minutos || 480, tolerancia }) };
  }
  const veEspelho = permitir(...new Set([...BATEM_PONTO, ...ACOMPANHAM]));
  app.get('/api/ponto/espelho', veEspelho, wrap(async (req, res) => res.json(await espelho(req))));
  app.get('/api/ponto/espelho.csv', veEspelho, wrap(async (req, res) => {
    const e = await espelho(req);
    const DS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
    const linhas = [['Data', 'Dia', 'Horário', 'Registros', 'Almoço', 'Pausas', 'Hora extra', 'Trabalhado', 'Previsto', 'Saldo', 'Atraso (min)', 'Saída antecipada (min)', 'Observação']];
    for (const d of e.dias) {
      linhas.push([d.data.split('-').reverse().join('/'), DS[d.dia_semana],
        d.escala.map((x) => `${x.entrada}-${x.saida}`).join(' / '),
        d.registros.map((r) => `${horaBR(r.momento)} ${TIPOS[r.tipo]}${r.origem === 'ajuste' ? ' (ajuste)' : ''}`).join(' | '),
        hhmm(d.almoco), hhmm(d.pausas), hhmm(d.extra), hhmm(d.trabalhado), hhmm(d.previsto), hhmm(d.saldo, true),
        d.atraso || '', d.saida_antecipada || '', d.falta ? 'Falta' : d.incompleto ? 'Incompleto' : '']);
    }
    linhas.push(['Total', '', '', '', hhmm(e.totais.almoco), hhmm(e.totais.pausas), hhmm(e.totais.extra), hhmm(e.totais.trabalhado), hhmm(e.totais.previsto),
      hhmm(e.totais.saldo, true), e.totais.minutos_atraso, e.totais.saidas_antecipadas, `${e.totais.faltas} falta(s), ${e.totais.atrasos} atraso(s)`]);
    const csv = '﻿' + linhas.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const nome = e.funcionario.nome.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="espelho-${nome}-${e.de}-a-${e.ate}.csv"`);
    res.send(csv);
  }));

  // ---------------- quem acompanha: equipe agora, registros ----------------
  app.get('/api/ponto/equipe', acompanha, wrap(async (req, res) => {
    const escolaId = escolaAcompanhada(req);
    const escola = await get('SELECT ponto_tolerancia_min FROM escolas WHERE id=?', [escolaId]);
    const hoje = dataBR(new Date()), ds = diaSemana(hoje), agora = minutoBR(new Date());
    const out = [];
    for (const u of await equipeDa(escolaId)) {
      const regs = await recentes(u.id);
      const { estado, ultimo } = calcularEstado(regs);
      const hojeRegs = regs.filter((r) => dataBR(r.momento) === hoje);
      const escala = (await horariosDe(u.id, escolaId)).filter((x) => x.dia_semana === ds);
      const entrada = hojeRegs.find((r) => r.tipo === 'expediente_inicio' && r.escola_id === escolaId);
      // situação em relação ao horário de hoje nesta escola
      let situacao = escala.length ? 'aguardando' : 'sem_escala';
      if (escala.length) {
        const e0 = min(escala[0].entrada), sFim = Math.max(...escala.map((x) => min(x.saida)));
        if (entrada) situacao = minutoBR(entrada.momento) - e0 > escola.ponto_tolerancia_min ? 'chegou_atrasado' : 'no_horario';
        else if (agora > sFim) situacao = 'faltou';
        else if (agora > e0 + escola.ponto_tolerancia_min) situacao = 'atrasado';
      }
      out.push({ ...u, estado, ultimo: ultimo || null, registros_hoje: hojeRegs.length, situacao, lotado_aqui: u.lotacao_id === escolaId,
        atraso_min: entrada && escala.length ? Math.max(0, minutoBR(entrada.momento) - min(escala[0].entrada)) : null,
        horario_hoje: escala.map((x) => `${hm(x.entrada)}–${hm(x.saida)}`).join(' · ') || null,
        tem_horarios: !!(await get('SELECT 1 FROM ponto_horarios WHERE usuario_id=? AND escola_id=? LIMIT 1', [u.id, escolaId])) });
    }
    res.json({ equipe: out, estados: ESTADOS, tipos: TIPOS });
  }));

  app.get('/api/ponto/registros', acompanha, wrap(async (req, res) => {
    const escolaId = escolaAcompanhada(req);
    const { de, ate } = periodo({ de: req.query.de || dataBR(new Date()), ate: req.query.ate || req.query.de || dataBR(new Date()) });
    const p = [escolaId, de, ate];
    let filtro = '';
    if (req.query.usuario_id) { filtro = ' AND r.usuario_id = ?'; p.push(req.query.usuario_id); }
    res.json(await all(`SELECT r.id, r.usuario_id, r.tipo, r.momento, r.latitude, r.longitude, r.precisao_m, r.distancia_m, r.origem, r.justificativa,
        (r.foto IS NOT NULL) AS tem_foto, u.nome, u.perfil, u.cargo, l.nome AS lancado_por_nome
      FROM ponto_registros r JOIN usuarios u ON u.id = r.usuario_id LEFT JOIN usuarios l ON l.id = r.lancado_por
      WHERE r.escola_id = ? AND (r.momento AT TIME ZONE '${TZ}')::date BETWEEN ?::date AND ?::date${filtro}
      ORDER BY r.momento DESC LIMIT 1000`, p));
  }));

  // Ajuste manual (esqueceu de bater, problema no celular…) — fica marcado como ajuste, com justificativa
  app.post('/api/ponto/ajustes', edita, wrap(async (req, res) => {
    const { usuario_id, tipo, data, hora, justificativa } = req.body;
    if (!TIPOS[tipo]) throw erro(400, 'Tipo de registro inválido');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data || '') || !/^\d{2}:\d{2}$/.test(hora || '')) throw erro(400, 'Informe data e hora');
    if (!String(justificativa || '').trim()) throw erro(400, 'Informe a justificativa do ajuste');
    const escolaId = escolaAcompanhada(req);
    const func = await carregarFuncionario(req, usuario_id);
    const r = await run(`INSERT INTO ponto_registros (usuario_id, escola_id, tipo, momento, origem, justificativa, lancado_por)
      VALUES (?,?,?, (?::timestamp AT TIME ZONE '${TZ}'), 'ajuste', ?, ?)`,
    [func.id, escolaId, tipo, `${data} ${hora}:00`, String(justificativa).trim(), req.user.id]);
    if ((await get('SELECT momento > NOW() AS futuro FROM ponto_registros WHERE id=?', [r.id])).futuro) {
      await run('DELETE FROM ponto_registros WHERE id=?', [r.id]);
      throw erro(400, 'O ajuste não pode ser no futuro');
    }
    res.status(201).json({ ok: true });
  }));
  app.delete('/api/ponto/registros/:id', edita, wrap(async (req, res) => {
    const r = await get('SELECT * FROM ponto_registros WHERE id=?', [req.params.id]);
    if (!r) throw erro(404, 'Registro não encontrado');
    const e = escopo(req.user);
    if (e !== null && Number(r.escola_id) !== Number(e)) throw erro(403, 'Registro de outra escola');
    if (r.origem !== 'ajuste') throw erro(400, 'Batidas feitas pelo funcionário não podem ser apagadas — lance um ajuste');
    await run('DELETE FROM ponto_registros WHERE id=?', [r.id]);
    res.json({ ok: true });
  }));

  // ---------------- horários de trabalho ----------------
  // Lista a equipe da escola com os horários de cada um nesta escola
  app.get('/api/ponto/horarios', acompanha, wrap(async (req, res) => {
    const escolaId = escolaAcompanhada(req);
    const out = [];
    for (const u of await equipeDa(escolaId)) {
      const hs = await horariosDe(u.id, escolaId);
      const outras = (await horariosDe(u.id)).filter((x) => x.escola_id !== escolaId);
      const turnos = [];
      out.push({ ...u, turnos, lotado_aqui: u.lotacao_id === escolaId,
        horarios: hs.map((x) => ({ dia_semana: x.dia_semana, entrada: hm(x.entrada), saida: hm(x.saida), almoco_inicio: hm(x.almoco_inicio), almoco_fim: hm(x.almoco_fim) })),
        semanal_min: hs.reduce((s, x) => s + duracao(x), 0),
        outras_escolas: outras.map((x) => ({ escola: x.escola, dia_semana: x.dia_semana, entrada: hm(x.entrada), saida: hm(x.saida) })) });
    }
    res.json(out);
  }));
  // Substitui os horários do funcionário nesta escola
  app.put('/api/ponto/horarios/:usuarioId', edita, wrap(async (req, res) => {
    const escolaId = escolaAcompanhada(req);
    const func = await carregarFuncionario(req, req.params.usuarioId);
    const dias = Array.isArray(req.body.dias) ? req.body.dias.map((d) => ({ ...d, dia_semana: Number(d.dia_semana),
      almoco_inicio: d.almoco_inicio || null, almoco_fim: d.almoco_fim || null })) : null;
    if (!dias) throw erro(400, 'Informe os dias');
    for (const d of dias) {
      const problema = validarDia(d);
      if (problema) throw erro(400, `${['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'][d.dia_semana] || 'Dia'}: ${problema}`);
    }
    if (new Set(dias.map((d) => d.dia_semana)).size !== dias.length) throw erro(400, 'Dia da semana repetido');
    // não pode sobrepor o horário em outra escola no mesmo dia
    const outras = (await horariosDe(func.id)).filter((x) => x.escola_id !== escolaId);
    for (const d of dias) {
      const choque = outras.find((x) => x.dia_semana === d.dia_semana && min(d.entrada) < min(x.saida) && min(x.entrada) < min(d.saida));
      if (choque) throw erro(409, `Conflito na ${['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][d.dia_semana]}: ${func.nome} já trabalha na ${choque.escola} das ${hm(choque.entrada)} às ${hm(choque.saida)}`);
    }
    await run('DELETE FROM ponto_horarios WHERE usuario_id=? AND escola_id=?', [func.id, escolaId]);
    for (const d of dias) {
      await run(`INSERT INTO ponto_horarios (usuario_id, escola_id, dia_semana, entrada, saida, almoco_inicio, almoco_fim) VALUES (?,?,?,?,?,?,?)`,
        [func.id, escolaId, d.dia_semana, d.entrada, d.saida, d.almoco_inicio, d.almoco_fim]);
    }
    res.json({ ok: true });
  }));

  // ---------------- configuração do ponto da escola ----------------
  app.get('/api/ponto/config', acompanha, wrap(async (req, res) => {
    const e = await get(`SELECT id, nome, ponto_latitude, ponto_longitude, ponto_raio_m, ponto_exige_foto, ponto_exige_local, ponto_bloquear_fora, ponto_tolerancia_min
      FROM escolas WHERE id=?`, [escolaAcompanhada(req)]);
    if (!e) throw erro(404, 'Escola não encontrada');
    res.json(e);
  }));
  app.put('/api/ponto/config', edita, wrap(async (req, res) => {
    const id = escolaAcompanhada(req);
    const b = req.body;
    const coord = (v, lim) => {
      if (v === '' || v == null) return null;
      if (!Number.isFinite(Number(v)) || Math.abs(Number(v)) > lim) throw erro(400, 'Coordenadas inválidas');
      return Number(v);
    };
    const lat = coord(b.ponto_latitude, 90), lng = coord(b.ponto_longitude, 180);
    if (b.ponto_bloquear_fora && (lat === null || lng === null)) throw erro(400, 'Cadastre o local da escola antes de bloquear batidas fora do raio');
    await run(`UPDATE escolas SET ponto_latitude=?, ponto_longitude=?, ponto_raio_m=?, ponto_exige_foto=?, ponto_exige_local=?, ponto_bloquear_fora=?, ponto_tolerancia_min=? WHERE id=?`,
      [lat, lng, Math.min(5000, Math.max(30, Number(b.ponto_raio_m) || 200)), b.ponto_exige_foto ? 1 : 0, b.ponto_exige_local ? 1 : 0, b.ponto_bloquear_fora ? 1 : 0,
        Math.min(30, Math.max(0, Number.isFinite(Number(b.ponto_tolerancia_min)) ? Number(b.ponto_tolerancia_min) : 5)), id]);
    res.json({ ok: true });
  }));
};

module.exports.calcularEstado = calcularEstado;
module.exports.montarEspelho = montarEspelho;
module.exports.TIPOS = TIPOS;
module.exports.BATEM_PONTO = BATEM_PONTO;

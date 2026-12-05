// seed.js — popula o banco com dados de exemplo do ponto eletrônico (+Maker)
// Uso: npm run seed   (recria as tabelas e os dados no banco de DATABASE_URL)
const { run, exec, init, hashSenha, close, all: all_ } = require('./db');

// gerador pseudoaleatório determinístico (mesmos dados a cada seed)
let s = 20260809;
const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
const somaDias = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

const SENHA = hashSenha('123456');
const HOJE = process.env.SEED_HOJE || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const fone = () => `(81) 9${Math.floor(8000 + rnd() * 1999)}-${Math.floor(1000 + rnd() * 8999)}`;

const ESCOLAS = [
  { nome: 'Unidade Graças', endereco: 'Rua do Futuro, 450 – Graças, Recife/PE', telefone: '(81) 3355-1020', cep: '52050-010' },
  { nome: 'Unidade Casa Amarela', endereco: 'Av. Norte Miguel Arraes, 3120 – Casa Amarela, Recife/PE', telefone: '(81) 3355-2040', cep: '52070-000' },
];

const PROFESSORES = [
  ['Patrícia Moura Lins', 'patricia.lins@maismaker.com.br'],
  ['Ricardo Albuquerque Neto', 'ricardo.neto@maismaker.com.br'],
  ['Fernanda Cavalcanti', 'fernanda.cavalcanti@maismaker.com.br'],
]; 

async function main() {
  await exec(`DROP TABLE IF EXISTS ponto_horarios, ponto_registros, sessoes, usuarios, escolas CASCADE`);
  await init();

  const escolaIds = [];
  for (const e of ESCOLAS) escolaIds.push((await run(`INSERT INTO escolas (nome, endereco, telefone, cep, cidade, uf)
    VALUES (?,?,?,?,'Recife','PE')`, [e.nome, e.endereco, e.telefone, e.cep])).id);

  const u = (nome, email, perfil, escola = null) => run(`INSERT INTO usuarios (nome, email, senha, perfil, telefone, escola_id) VALUES (?,?,?,?,?,?)`,
    [nome, email, SENHA, perfil, fone(), escola]);
  await u('Dono do Sistema', 'dono@maismaker.com.br', 'dono');
  await u('Administrador', 'admin@maismaker.com.br', 'admin');
  await u('Cláudia Vasconcelos (Diretora)', 'gestao@maismaker.com.br', 'gestao', escolaIds[0]);
  await u('Sandra Melo (Secretária)', 'secretaria@maismaker.com.br', 'secretaria', escolaIds[0]);
  await u('Márcia Nascimento (Diretora)', 'gestao.casaamarela@maismaker.com.br', 'gestao', escolaIds[1]);
  for (const [nome, email] of PROFESSORES) await u(nome, email, 'professor', escolaIds[0]);

  // ---------- Ponto eletrônico: funcionários e 3 semanas de batidas ----------
  const LOCAIS = [[-8.04256, -34.89931], [-8.02633, -34.91587]]; // posição aproximada de cada escola (Recife)
  for (const [i, id] of escolaIds.entries()) {
    await run('UPDATE escolas SET ponto_latitude=?, ponto_longitude=?, ponto_raio_m=200 WHERE id=?', [LOCAIS[i][0], LOCAIS[i][1], id]);
  }
  const FUNCIONARIOS = [
    ['José Carlos Pereira', 'porteiro@maismaker.com.br', 'Porteiro', 0, 480],
    ['Rita de Cássia Lima', 'merendeira@maismaker.com.br', 'Merendeira', 0, 480],
    ['Antônio Ferreira', 'servicos@maismaker.com.br', 'Auxiliar de serviços gerais', 0, 360],
    ['Gilvan Souza', 'porteiro.casaamarela@maismaker.com.br', 'Porteiro', 1, 480],
  ];
  for (const [nome, email, cargo, esc, jornada] of FUNCIONARIOS) {
    await run(`INSERT INTO usuarios (nome, email, senha, perfil, telefone, escola_id, cargo, jornada_minutos) VALUES (?,?,?,'funcionario',?,?,?,?)`,
      [nome, email, SENHA, fone(), escolaIds[esc], cargo, jornada]);
  }
  await run("UPDATE usuarios SET cargo='Professor(a)', jornada_minutos=240 WHERE perfil='professor'");
  await run("UPDATE usuarios SET cargo = CASE WHEN perfil='gestao' THEN 'Gestão' ELSE 'Secretaria' END WHERE perfil IN ('gestao','secretaria')");

  // Horários: funcionários 8h com almoço; serviços gerais 6h; professores de manhã na Graças e à tarde
  // alternando entre as duas escolas (seg/qua/sex Graças, ter/qui Casa Amarela)
  const DIAS_UTEIS = [1, 2, 3, 4, 5];
  const equipe = await all_(`SELECT u.id, u.perfil, u.jornada_minutos, u.escola_id FROM usuarios u
    WHERE u.perfil IN ('gestao','secretaria','professor','funcionario') AND u.escola_id IS NOT NULL ORDER BY u.id`);
  const horario = async (uid, esc, dias, entrada, saida, ai = null, af = null) => {
    for (const d of dias) await run(`INSERT INTO ponto_horarios (usuario_id, escola_id, dia_semana, entrada, saida, almoco_inicio, almoco_fim)
      VALUES (?,?,?,?,?,?,?)`, [uid, esc, d, entrada, saida, ai, af]);
  };
  for (const u of equipe.filter((x) => x.perfil !== 'professor')) {
    if (u.jornada_minutos <= 360) await horario(u.id, u.escola_id, DIAS_UTEIS, '07:00', '13:00');
    else await horario(u.id, u.escola_id, DIAS_UTEIS, '07:00', '16:00', '11:30', '12:30');
  }
  // Professores: um horário por escola e dia — manhã e tarde na Graças viram um período com intervalo
  for (const u of equipe.filter((x) => x.perfil === 'professor')) {
    await horario(u.id, escolaIds[0], [1, 3, 5], '07:00', '17:30', '11:30', '13:00');
    await horario(u.id, escolaIds[0], [2, 4], '07:00', '11:30');
    await horario(u.id, escolaIds[1], [2, 4], '13:00', '17:30');
  }

  const agoraBR = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  const minAgora = Number(agoraBR.slice(0, 2)) * 60 + Number(agoraBR.slice(3, 5));
  const horarios = await all_('SELECT * FROM ponto_horarios ORDER BY usuario_id, dia_semana, entrada');
  const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const batida = async (uid, esc, data, minutos, tipo) => {
    const [la, lo] = LOCAIS[escolaIds.indexOf(esc)];
    const lat = la + (rnd() - 0.5) * 0.0012, lng = lo + (rnd() - 0.5) * 0.0012;
    const hh = String(Math.floor(minutos / 60)).padStart(2, '0'), mm = String(minutos % 60).padStart(2, '0');
    await run(`INSERT INTO ponto_registros (usuario_id, escola_id, tipo, momento, latitude, longitude, precisao_m, distancia_m)
      VALUES (?,?,?, (?::timestamp AT TIME ZONE 'America/Sao_Paulo'), ?,?,?,?)`,
    [uid, esc, tipo, `${data} ${hh}:${mm}:00`, lat, lng, Math.round(8 + rnd() * 25), Math.round(rnd() * 70)]);
  };
  let batidas = 0;
  for (let k = 21; k >= 0; k--) {
    const data = somaDias(HOJE, -k);
    const wd = new Date(data + 'T12:00:00Z').getUTCDay();
    for (const u of equipe) {
      if (k > 0 && rnd() < 0.04) continue; // falta eventual
      for (const h of horarios.filter((x) => x.usuario_id === u.id && x.dia_semana === wd)) {
        const j = () => Math.floor(rnd() * 9) - 6; // chega/sai alguns minutos antes ou depois
        const atraso = rnd() < 0.08 ? 10 + Math.floor(rnd() * 20) : 0; // atraso eventual
        const plano = [[mins(h.entrada) + j() + atraso, 'expediente_inicio']];
        if (h.almoco_inicio) plano.push([mins(h.almoco_inicio) + j(), 'almoco_inicio'], [mins(h.almoco_fim) + j(), 'almoco_fim']);
        plano.push([mins(h.saida) + j() + (rnd() < 0.08 ? 35 : 0), 'expediente_fim']);
        for (const [m, tipo] of plano) {
          if (k === 0 && m > minAgora) break; // hoje: só o que já aconteceu
          await batida(u.id, h.escola_id, data, m, tipo); batidas++;
        }
      }
    }
  }
  console.log(`${batidas} batidas de ponto de exemplo geradas.`);

  console.log('Banco populado com sucesso. Senha de todos os usuários: 123456');
  console.log('  dono@maismaker.com.br | admin@maismaker.com.br | gestao@maismaker.com.br | secretaria@maismaker.com.br | ricardo.neto@maismaker.com.br (professor) | porteiro@maismaker.com.br (funcionário)');
  await close();
}

main().catch((e) => { console.error(e); process.exit(1); });

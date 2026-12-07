// server.js — API do Ponto +Maker (Express + PostgreSQL)
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { run, get, all, init, hashSenha, conferirSenha } = require('./db');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

const PORT = process.env.PORT || 3000;

// ---------- utilitários ----------
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const erro = (status, msg) => Object.assign(new Error(msg), { status });
const isAdm = (u) => ['dono', 'admin'].includes(u.perfil); // acesso de rede (sem restrição de escola)
// Escola a que o usuário está restrito (null = sem restrição, só para o admin)
function escopo(u) {
  if (isAdm(u)) return null;
  if (!u.escola_id) throw erro(403, 'Seu usuário não está vinculado a nenhuma escola. Procure o administrador.');
  return u.escola_id;
}
// Garante que o registro pertence à escola do usuário
function mesmaEscola(u, escolaId) {
  const e = escopo(u);
  if (e !== null && Number(escolaId) !== Number(e)) throw erro(403, 'Registro de outra escola');
}
// Monta "WHERE coluna = ?" quando há escopo
function filtroEscola(u, coluna) {
  const e = escopo(u);
  return e === null ? { sql: '', p: [] } : { sql: ` AND ${coluna} = ?`, p: [e] };
}

// ---------- autenticação ----------
const auth = wrap(async (req, res, next) => {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  if (!token) throw erro(401, 'Não autenticado');
  const u = await get(
    `SELECT u.id, u.nome, u.email, u.perfil, u.escola_id, e.nome AS escola FROM sessoes s
     JOIN usuarios u ON u.id = s.usuario_id LEFT JOIN escolas e ON e.id = u.escola_id
     WHERE s.token = ? AND u.ativo = 1`,
    [token]
  );
  if (!u) throw erro(401, 'Sessão expirada');
  req.user = u;
  next();
});
const permitir = (...perfis) => (req, res, next) =>
  perfis.includes(req.user.perfil) ? next() : next(erro(403, 'Sem permissão para esta ação'));

app.post('/api/login', wrap(async (req, res) => {
  const { email, senha } = req.body;
  const u = await get('SELECT * FROM usuarios WHERE email = ? AND ativo = 1', [String(email || '').trim().toLowerCase()]);
  if (!u || !conferirSenha(senha || '', u.senha)) throw erro(401, 'E-mail ou senha inválidos');
  const token = crypto.randomBytes(32).toString('hex');
  await run('INSERT INTO sessoes (token, usuario_id) VALUES (?, ?)', [token, u.id]);
  const escola = u.escola_id ? (await get('SELECT nome FROM escolas WHERE id=?', [u.escola_id]))?.nome : null;
  res.json({ token, usuario: { id: u.id, nome: u.nome, email: u.email, perfil: u.perfil, escola_id: u.escola_id, escola } });
}));

app.use('/api', auth);

app.get('/api/me', wrap(async (req, res) => res.json(req.user)));
app.post('/api/logout', wrap(async (req, res) => {
  await run('DELETE FROM sessoes WHERE token = ?', [(req.headers.authorization || '').replace('Bearer ', '')]);
  res.json({ ok: true });
}));

async function carregarUsuario(req, id) {
  const u = await get('SELECT * FROM usuarios WHERE id=?', [id]);
  if (!u) throw erro(404, 'Usuário não encontrado');
  if (!isAdm(req.user)) {
    if (['admin', 'dono'].includes(u.perfil)) throw erro(403, 'Sem permissão sobre este usuário');
    mesmaEscola(req.user, u.escola_id);
  }
  return u;
}

// =====================================================================
// CADASTROS
//   admin       → unidades e usuários de qualquer unidade (inclusive gestores)
//   gestão/secr → equipe da PRÓPRIA unidade
// =====================================================================
const equipe = permitir('dono', 'admin', 'gestao', 'secretaria');
const soAdmin = permitir('dono', 'admin');

// Escolas — só o administrador cadastra; os demais veem apenas a sua
app.get('/api/escolas', equipe, wrap(async (req, res) => {
  const f = filtroEscola(req.user, 'e.id');
  res.json(await all(`SELECT e.id, e.nome, e.endereco, e.telefone, e.cnpj, e.cep, e.cidade, e.uf,
    (SELECT COUNT(*) FROM usuarios u WHERE u.escola_id=e.id AND u.ativo=1) AS equipe,
    (SELECT string_agg(u.nome, ', ') FROM usuarios u WHERE u.escola_id=e.id AND u.perfil='gestao' AND u.ativo=1) AS gestores
    FROM escolas e WHERE 1=1${f.sql} ORDER BY nome`, f.p));
}));
app.post('/api/escolas', soAdmin, wrap(async (req, res) => {
  const { nome, endereco, telefone, cnpj, cep, cidade, uf } = req.body;
  if (!nome) throw erro(400, 'Informe o nome da unidade');
  res.status(201).json(await run(`INSERT INTO escolas (nome, endereco, telefone, cnpj, cep, cidade, uf) VALUES (?,?,?,?,?,?,?)`,
    [nome, endereco, telefone, cnpj || null, cep || null, cidade || null, uf || null]));
}));
app.put('/api/escolas/:id', soAdmin, wrap(async (req, res) => {
  const atual = await get('SELECT id FROM escolas WHERE id=?', [req.params.id]);
  if (!atual) throw erro(404, 'Unidade não encontrada');
  const { nome, endereco, telefone, cnpj, cep, cidade, uf } = req.body;
  await run(`UPDATE escolas SET nome=?, endereco=?, telefone=?, cnpj=?, cep=?, cidade=?, uf=? WHERE id=?`,
    [nome, endereco, telefone, cnpj || null, cep || null, cidade || null, uf || null, atual.id]);
  res.json({ ok: true });
}));
app.delete('/api/escolas/:id', soAdmin, wrap(async (req, res) => {
  await run('DELETE FROM escolas WHERE id=?', [req.params.id]);
  res.json({ ok: true });
}));

// Usuários
// Quem cada perfil pode criar/editar
const PODE_GERIR = {
  dono: ['dono', 'admin', 'gestao', 'secretaria', 'professor', 'funcionario'],
  admin: ['gestao', 'secretaria', 'professor', 'funcionario'], // só o dono cadastra/edita admin e dono
  gestao: ['secretaria', 'professor', 'funcionario'],
  secretaria: ['professor', 'funcionario'],
};
// Jornada diária do ponto, informada em horas no cadastro (ex.: 8 ou 6,5)
function jornadaMinutos(horas, atual = 480) {
  if (horas === undefined || horas === null || horas === '') return atual ?? 480;
  const h = Number(String(horas).replace(',', '.'));
  if (!(h > 0 && h <= 16)) throw erro(400, 'Jornada diária inválida (entre 0 e 16 horas)');
  return Math.round(h * 60);
}
function checarPerfilAlvo(req, perfil) {
  if (!PODE_GERIR[req.user.perfil]?.includes(perfil)) throw erro(403, 'Você não pode cadastrar usuários com este perfil');
}

app.get('/api/usuarios', equipe, wrap(async (req, res) => {
  const { perfil } = req.query;
  const e = escopo(req.user);
  const p = [];
  let filtro = '';
  if (e !== null) {
    filtro = ` AND u.perfil NOT IN ('admin','dono') AND (u.escola_id = ? OR u.id IN (SELECT usuario_id FROM ponto_horarios WHERE escola_id = ?))`;
    p.push(e, e);
  }
  if (perfil) { filtro += ' AND u.perfil = ?'; p.push(perfil); }
  res.json(await all(`
    SELECT u.id, u.nome, u.email, u.perfil, u.telefone, u.ativo, u.escola_id, e.nome AS escola,
      u.cargo, u.cpf, u.jornada_minutos, ROUND(u.jornada_minutos / 60.0, 2)::float AS jornada_horas
    FROM usuarios u LEFT JOIN escolas e ON e.id=u.escola_id
    WHERE 1=1${filtro} ORDER BY e.nome, u.perfil, u.nome`, p));
}));
app.post('/api/usuarios', equipe, wrap(async (req, res) => {
  const { nome, email, senha, perfil, telefone, cargo, cpf } = req.body;
  if (!nome || !email || !perfil) throw erro(400, 'Nome, e-mail e perfil são obrigatórios');
  checarPerfilAlvo(req, perfil);
  let escola_id = escopo(req.user) ?? (req.body.escola_id || null);
  if (['admin', 'dono'].includes(perfil)) escola_id = null;
  if (['gestao', 'secretaria', 'professor', 'funcionario'].includes(perfil) && !escola_id) throw erro(400, 'Informe a unidade do usuário');
  const r = await run('INSERT INTO usuarios (nome, email, senha, perfil, telefone, escola_id, cargo, cpf, jornada_minutos) VALUES (?,?,?,?,?,?,?,?,?)',
    [nome, email.toLowerCase(), hashSenha(senha || '123456'), perfil, telefone, escola_id, cargo || null, cpf || null, jornadaMinutos(req.body.jornada_horas)]);
  res.status(201).json(r);
}));
app.put('/api/usuarios/:id', equipe, wrap(async (req, res) => {
  const alvo = await carregarUsuario(req, req.params.id);
  const { nome, email, perfil, telefone, ativo, senha, cargo, cpf } = req.body;
  if (alvo.id !== req.user.id) { checarPerfilAlvo(req, alvo.perfil); checarPerfilAlvo(req, perfil); }
  else if (perfil !== alvo.perfil) throw erro(403, 'Você não pode alterar o próprio perfil');
  const escola_id = isAdm(req.user) ? (['admin', 'dono'].includes(perfil) ? null : req.body.escola_id || null) : alvo.escola_id;
  await run('UPDATE usuarios SET nome=?, email=?, perfil=?, telefone=?, ativo=?, escola_id=?, cargo=?, cpf=?, jornada_minutos=? WHERE id=?',
    [nome, email.toLowerCase(), perfil, telefone, ativo ? 1 : 0, escola_id, cargo || null, cpf || null, jornadaMinutos(req.body.jornada_horas, alvo.jornada_minutos), alvo.id]);
  if (senha) await run('UPDATE usuarios SET senha=? WHERE id=?', [hashSenha(senha), alvo.id]);
  res.json({ ok: true });
}));
app.delete('/api/usuarios/:id', permitir('dono', 'admin', 'gestao'), wrap(async (req, res) => {
  if (Number(req.params.id) === req.user.id) throw erro(400, 'Você não pode excluir o próprio usuário');
  const alvo = await carregarUsuario(req, req.params.id);
  checarPerfilAlvo(req, alvo.perfil);
  await run('DELETE FROM usuarios WHERE id=?', [alvo.id]);
  res.json({ ok: true });
}));
// =====================================================================
// PONTO ELETRÔNICO — ver ponto.js (funcionários batem ponto; gestão/secretaria acompanham)
// =====================================================================
require('./ponto')(app, { run, get, all, erro, wrap, permitir, escopo });

// ---------- front-end compilado (produção) ----------
const DIST = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.get(/^\/(?!api).*/, (req, res) => res.sendFile(path.join(DIST, 'index.html')));
}

// ---------- erros ----------
app.use((err, req, res, next) => {
  let status = err.status || 500;
  let msg = err.message;
  if (err.code === '23505' || /UNIQUE constraint/.test(msg)) { status = 409; msg = 'Registro duplicado (e-mail já cadastrado)'; }
  else if (err.code === '23503' || /FOREIGN KEY/.test(msg)) { status = 400; msg = 'Referência inválida'; }
  if (status === 500) console.error(err);
  res.status(status).json({ erro: msg });
});

// Primeiro acesso: com o banco vazio, cria o dono do sistema com senha aleatória (mostrada uma única vez no log)
async function criarPrimeiroAcesso() {
  if ((await get('SELECT COUNT(*)::int AS n FROM usuarios')).n > 0) return;
  const email = (process.env.ADMIN_EMAIL || 'admin@maismaker.com.br').toLowerCase();
  const senha = crypto.randomBytes(9).toString('base64url');
  await run("INSERT INTO usuarios (nome, email, senha, perfil) VALUES ('Administrador +Maker', ?, ?, 'dono')", [email, hashSenha(senha)]);
  console.log(`\n=== PRIMEIRO ACESSO ===\nE-mail: ${email}\nSenha:  ${senha}\nTroque a senha em Equipe → Editar após entrar.\n======================\n`);
}

init().then(criarPrimeiroAcesso).then(() => app.listen(PORT, () => {
  console.log(`API do Ponto +Maker em http://localhost:${PORT}`);
}));

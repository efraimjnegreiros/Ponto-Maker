// db.js — conexão PostgreSQL + helpers em Promise (mesma assinatura usada antes com sqlite3)
require('dotenv').config();
const { Pool } = require('pg');
const crypto = require('crypto');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'disable' ? false : { rejectUnauthorized: false },
});

// Tabelas com coluna serial "id" — usadas para devolver o id inserido (equivalente ao lastID do sqlite3)
const TABELAS_COM_ID = new Set([
  'escolas', 'usuarios', 'ponto_registros',
]);

function paraPostgres(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}
function tabelaDoInsert(sql) {
  const m = /insert\s+into\s+"?(\w+)"?/i.exec(sql);
  return m ? m[1].toLowerCase() : null;
}

async function run(sql, params = []) {
  let query = paraPostgres(sql);
  if (/^\s*insert/i.test(sql) && !/returning/i.test(query)) {
    const tabela = tabelaDoInsert(sql);
    if (tabela && TABELAS_COM_ID.has(tabela)) query += ' RETURNING id';
  }
  const res = await pool.query(query, params);
  return { id: res.rows[0]?.id, changes: res.rowCount };
}
async function get(sql, params = []) {
  const res = await pool.query(paraPostgres(sql), params);
  return res.rows[0];
}
async function all(sql, params = []) {
  const res = await pool.query(paraPostgres(sql), params);
  return res.rows;
}
async function exec(sql) {
  await pool.query(sql);
}
async function close() {
  await pool.end();
}

function hashSenha(senha, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(senha, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function conferirSenha(senha, armazenado) {
  const [salt, hash] = String(armazenado).split(':');
  const teste = crypto.scryptSync(senha, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(teste, 'hex'));
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS escolas (
  id SERIAL PRIMARY KEY,
  nome TEXT NOT NULL,
  endereco TEXT,
  telefone TEXT
);
ALTER TABLE escolas ADD COLUMN IF NOT EXISTS cnpj TEXT;
ALTER TABLE escolas ADD COLUMN IF NOT EXISTS cep TEXT;
ALTER TABLE escolas ADD COLUMN IF NOT EXISTS cidade TEXT;
ALTER TABLE escolas ADD COLUMN IF NOT EXISTS uf TEXT;

-- perfil: dono (proprietário do sistema) | admin (rede toda) | gestao | secretaria | professor | funcionario (só bate ponto)
CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  senha TEXT NOT NULL,
  perfil TEXT NOT NULL,
  telefone TEXT,
  escola_id INTEGER REFERENCES escolas(id) ON DELETE SET NULL,
  ativo INTEGER NOT NULL DEFAULT 1
);
ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_perfil_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_perfil_check
  CHECK (perfil IN ('dono','admin','gestao','secretaria','professor','funcionario'));

CREATE TABLE IF NOT EXISTS sessoes (
  token TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  criado_em TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ---------- Ponto eletrônico dos funcionários da escola ----------
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS cargo TEXT;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS cpf TEXT;
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS jornada_minutos INTEGER NOT NULL DEFAULT 480;  -- jornada diária (seg a sex)
ALTER TABLE escolas ADD COLUMN IF NOT EXISTS ponto_latitude DOUBLE PRECISION;
ALTER TABLE escolas ADD COLUMN IF NOT EXISTS ponto_longitude DOUBLE PRECISION;
ALTER TABLE escolas ADD COLUMN IF NOT EXISTS ponto_raio_m INTEGER NOT NULL DEFAULT 200;
ALTER TABLE escolas ADD COLUMN IF NOT EXISTS ponto_exige_foto INTEGER NOT NULL DEFAULT 1;
ALTER TABLE escolas ADD COLUMN IF NOT EXISTS ponto_exige_local INTEGER NOT NULL DEFAULT 0;
ALTER TABLE escolas ADD COLUMN IF NOT EXISTS ponto_bloquear_fora INTEGER NOT NULL DEFAULT 0;

-- tipo: expediente_inicio | expediente_fim | almoco_inicio | almoco_fim | pausa_inicio | pausa_fim | extra_inicio | extra_fim
-- origem: app (batida com foto/local) | ajuste (lançado pela gestão, com justificativa)
CREATE TABLE IF NOT EXISTS ponto_registros (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  escola_id INTEGER REFERENCES escolas(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL,
  momento TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  foto BYTEA,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  precisao_m DOUBLE PRECISION,
  distancia_m INTEGER,
  origem TEXT NOT NULL DEFAULT 'app',
  justificativa TEXT,
  lancado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ponto_usuario_momento ON ponto_registros (usuario_id, momento);
CREATE INDEX IF NOT EXISTS ponto_escola_momento ON ponto_registros (escola_id, momento);

-- Horário de trabalho de cada funcionário/professor, por escola e dia da semana (0 = domingo … 6 = sábado).
-- Um professor que leciona em duas escolas tem horários em cada uma.
CREATE TABLE IF NOT EXISTS ponto_horarios (
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  escola_id INTEGER NOT NULL REFERENCES escolas(id) ON DELETE CASCADE,
  dia_semana INTEGER NOT NULL CHECK (dia_semana BETWEEN 0 AND 6),
  entrada TIME NOT NULL,
  saida TIME NOT NULL,
  almoco_inicio TIME,
  almoco_fim TIME,
  PRIMARY KEY (usuario_id, escola_id, dia_semana),
  CHECK (saida > entrada)
);
-- tolerância (min) para atraso na entrada e saída antecipada — CLT art. 58 §1º: até 5 min por marcação
ALTER TABLE escolas ADD COLUMN IF NOT EXISTS ponto_tolerancia_min INTEGER NOT NULL DEFAULT 5;

`;

const init = () => exec(SCHEMA);

module.exports = { run, get, all, exec, init, close, hashSenha, conferirSenha };

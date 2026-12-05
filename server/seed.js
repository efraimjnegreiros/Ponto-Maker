// seed.js — recria as tabelas e cria só o administrador (+Maker)
// Uso: npm run seed   (APAGA todos os dados do banco de DATABASE_URL)
// Senha: variável ADMIN_SENHA, ou uma aleatória mostrada no terminal
const crypto = require('crypto');
const { run, exec, init, hashSenha, close } = require('./db');

async function main() {
  await exec('DROP TABLE IF EXISTS ponto_horarios, ponto_registros, sessoes, usuarios, escolas CASCADE');
  await init();
  const email = (process.env.ADMIN_EMAIL || 'admin@maismaker.com.br').toLowerCase();
  const senha = process.env.ADMIN_SENHA || crypto.randomBytes(9).toString('base64url');
  await run("INSERT INTO usuarios (nome, email, senha, perfil) VALUES ('Administrador +Maker', ?, ?, 'dono')", [email, hashSenha(senha)]);
  console.log(`Banco recriado. Administrador: ${email} | senha: ${senha}`);
  await close();
}

main().catch((e) => { console.error(e); process.exit(1); });

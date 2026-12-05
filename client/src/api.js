// api.js — cliente HTTP simples com token
let token = null;
try { token = localStorage.getItem('ponto_maker_token'); } catch { /* sem storage */ }

export function setToken(t) {
  token = t;
  try { t ? localStorage.setItem('ponto_maker_token', t) : localStorage.removeItem('ponto_maker_token'); } catch { /* ok */ }
}
export const getToken = () => token;

async function req(method, url, body) {
  const res = await fetch('/api' + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/login') { setToken(null); window.dispatchEvent(new Event('sessao-expirada')); }
  if (!res.ok) throw new Error(data.erro || 'Erro na requisição');
  return data;
}

export const api = {
  get: (u) => req('GET', u),
  post: (u, b) => req('POST', u, b || {}),
  put: (u, b) => req('PUT', u, b || {}),
  del: (u) => req('DELETE', u),
};

export const PERFIS = {
  dono: 'Dono do sistema',
  admin: 'Administrador',
  gestao: 'Gestão',
  secretaria: 'Secretaria',
  professor: 'Professor(a)',
  funcionario: 'Funcionário(a)',
};

export const fmtData = (d) => (d ? d.split('-').reverse().join('/') : '—');
export const hoje = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const diaSemana = (d) => ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][new Date(d + 'T12:00:00').getDay()];

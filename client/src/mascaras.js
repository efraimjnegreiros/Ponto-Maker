// mascaras.js — formatação de campos enquanto a pessoa digita (telefone, CPF, CNPJ, CEP, UF)
const digitos = (v) => String(v ?? '').replace(/\D/g, '');

// Aplica um padrão em que "0" é um dígito: aplicar('12345678', '00000-000') → '12345-678'
function aplicar(d, padrao) {
  let out = '', i = 0;
  for (const ch of padrao) {
    if (i >= d.length) break;
    out += ch === '0' ? d[i++] : ch;
  }
  return out;
}

export const MASCARAS = {
  // (81) 3355-1020 · (81) 99876-1001
  telefone: (v) => {
    const d = digitos(v).slice(0, 11);
    if (!d) return '';
    return aplicar(d, d.length > 10 ? '(00) 00000-0000' : '(00) 0000-0000');
  },
  cpf: (v) => aplicar(digitos(v).slice(0, 11), '000.000.000-00'),
  cnpj: (v) => aplicar(digitos(v).slice(0, 14), '00.000.000/0000-00'),
  cep: (v) => aplicar(digitos(v).slice(0, 8), '00000-000'),
  uf: (v) => String(v ?? '').replace(/[^a-z]/gi, '').slice(0, 2).toUpperCase(),
};

// Dígitos verificadores (mesmo cálculo da Receita)
function dvOk(d, pesos) {
  const soma = d.slice(0, pesos.length).split('').reduce((s, n, i) => s + Number(n) * pesos[i], 0);
  const r = soma % 11;
  return (r < 2 ? 0 : 11 - r) === Number(d[pesos.length]);
}
export function cpfValido(v) {
  const d = digitos(v);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  return dvOk(d, [10, 9, 8, 7, 6, 5, 4, 3, 2]) && dvOk(d, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
}
export function cnpjValido(v) {
  const d = digitos(v);
  if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
  return dvOk(d, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) && dvOk(d, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
}

// Mensagem de erro do campo (vazio = válido). Campos vazios são aceitos; "obrigatório" é tratado à parte.
export function erroMascara(tipo, v) {
  if (!v) return '';
  const n = digitos(v).length;
  if (tipo === 'telefone' && n < 10) return 'Telefone incompleto — informe DDD e número';
  if (tipo === 'cpf' && !cpfValido(v)) return 'CPF inválido';
  if (tipo === 'cnpj' && !cnpjValido(v)) return 'CNPJ inválido';
  if (tipo === 'cep' && n !== 8) return 'CEP deve ter 8 dígitos';
  if (tipo === 'uf' && String(v).length !== 2) return 'UF deve ter 2 letras';
  return '';
}

// Atributos do <input> para cada máscara (teclado numérico no celular, placeholder, tamanho)
export const ATRIBUTOS = {
  telefone: { inputMode: 'tel', placeholder: '(00) 00000-0000', maxLength: 15, autoComplete: 'tel-national' },
  cpf: { inputMode: 'numeric', placeholder: '000.000.000-00', maxLength: 14 },
  cnpj: { inputMode: 'numeric', placeholder: '00.000.000/0000-00', maxLength: 18 },
  cep: { inputMode: 'numeric', placeholder: '00000-000', maxLength: 9, autoComplete: 'postal-code' },
  uf: { placeholder: 'PE', maxLength: 2, autoCapitalize: 'characters' },
};

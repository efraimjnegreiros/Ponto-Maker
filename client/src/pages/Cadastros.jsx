// Cadastros: unidades e usuários (equipe que bate ponto)
import { useState } from 'react';
import { api, PERFIS } from '../api';
import { useApi, Cabecalho, Carregando, Erro, Modal, Campo, Vazio, useToast } from '../ui';
import { MASCARAS, ATRIBUTOS, erroMascara } from '../mascaras';

function Formulario({ campos, inicial, onSalvar, onCancelar }) {
  const [v, setV] = useState(inicial);
  const [salvando, setSalvando] = useState(false);
  const set = (k, val) => setV((x) => ({ ...x, [k]: val }));
  // Valores que vieram do banco sem formatação aparecem já com a máscara
  const valor = (c) => (c.mascara ? MASCARAS[c.mascara](v[c.nome]) : v[c.nome] ?? '');
  return (
    <form className="form-grade" onSubmit={async (e) => {
      e.preventDefault();
      const fmt = { ...v };
      for (const c of campos) if (c.mascara && !c.oculto?.(v)) fmt[c.nome] = MASCARAS[c.mascara](v[c.nome]) || null;
      setSalvando(true); try { await onSalvar(fmt); } finally { setSalvando(false); }
    }}>
      {campos.filter((c) => !c.oculto?.(v)).map((c) => (
        <Campo key={c.nome} label={c.rotulo + (c.obrigatorio ? ' *' : '')} dica={c.dica} largura={c.largura}>
          {c.tipo === 'select' ? (
            <select value={v[c.nome] ?? ''} onChange={(e) => set(c.nome, e.target.value)} required={c.obrigatorio}>
              <option value="">Selecione…</option>
              {c.opcoes.map(([val, rot]) => <option key={val} value={val}>{rot}</option>)}
            </select>
          ) : c.tipo === 'checkbox' ? (
            <input type="checkbox" checked={!!v[c.nome]} onChange={(e) => set(c.nome, e.target.checked)} />
          ) : (
            <input type={c.tipo || 'text'} step={c.tipo === 'number' ? 'any' : undefined} value={valor(c)} required={c.obrigatorio}
              {...(c.mascara ? ATRIBUTOS[c.mascara] : {})}
              onChange={(e) => {
                const val = c.mascara ? MASCARAS[c.mascara](e.target.value) : e.target.value;
                if (c.mascara) e.target.setCustomValidity(erroMascara(c.mascara, val));
                set(c.nome, val);
              }}
              onInvalid={c.mascara ? (e) => e.target.setCustomValidity(erroMascara(c.mascara, e.target.value) || (e.target.value ? '' : 'Preencha este campo')) : undefined} />
          )}
        </Campo>
      ))}
      <div className="form-acoes">
        <button type="button" className="btn" onClick={onCancelar}>Cancelar</button>
        <button className="btn primario" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar'}</button>
      </div>
    </form>
  );
}

function Crud({ titulo, sub, rota, rotaLista, colunas, campos, novo, podeExcluir = true, filtros, extraAcoes, rotuloNovo, podeEditar = () => true, podeCriar = true }) {
  const toast = useToast();
  const { data, erro, recarregar } = useApi(rotaLista || rota);
  const [editando, setEditando] = useState(null);
  const [busca, setBusca] = useState('');

  const salvar = async (v) => {
    try {
      if (v.id) await api.put(`${rota}/${v.id}`, v); else await api.post(rota, v);
      toast('Registro salvo'); setEditando(null); recarregar();
    } catch (e) { toast(e.message, 'erro'); }
  };
  const excluir = async (r) => {
    if (!confirm(`Excluir "${r.nome}"? Esta ação não pode ser desfeita.`)) return;
    try { await api.del(`${rota}/${r.id}`); toast('Registro excluído'); recarregar(); } catch (e) { toast(e.message, 'erro'); }
  };

  const linhas = (data || []).filter((r) => !busca || JSON.stringify(r).toLowerCase().includes(busca.toLowerCase()));

  return (
    <>
      <Cabecalho titulo={titulo} sub={sub}>
        <input className="busca" placeholder="Buscar…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        {podeCriar && <button className="btn primario" onClick={() => setEditando({ ...(novo || {}) })}>{rotuloNovo || '+ Novo'}</button>}
      </Cabecalho>
      {filtros}
      {erro && <Erro>{erro}</Erro>}
      {!data ? <Carregando /> : linhas.length === 0 ? <Vazio>Nenhum registro encontrado.</Vazio> : (
        <section className="cartao sem-pad">
          <table className="tabela">
            <thead><tr>{colunas.map(([k, r]) => <th key={k}>{r}</th>)}<th /></tr></thead>
            <tbody>
              {linhas.map((r) => (
                <tr key={r.id}>
                  {colunas.map(([k, , fn]) => <td key={k}>{fn ? fn(r) : r[k] ?? '—'}</td>)}
                  <td className="acoes-linha">
                    {extraAcoes?.(r, recarregar)}
                    {podeEditar(r) && <button className="btn pequeno" onClick={() => setEditando({ ...r })}>Editar</button>}
                    {podeExcluir && podeEditar(r) && <button className="btn pequeno perigo" onClick={() => excluir(r)}>Excluir</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {editando && (
        <Modal titulo={editando.id ? `Editar ${titulo.toLowerCase().replace(/s$/, '')}` : `Novo cadastro – ${titulo}`} onClose={() => setEditando(null)}>
          <Formulario campos={typeof campos === 'function' ? campos(editando) : campos} inicial={editando} onSalvar={salvar} onCancelar={() => setEditando(null)} />
        </Modal>
      )}
    </>
  );
}

export function Escolas({ usuario }) {
  return (
    <Crud titulo="Unidades" sub="Unidades onde a equipe bate o ponto — cadastro exclusivo do administrador" rota="/escolas" podeExcluir={['dono', 'admin'].includes(usuario.perfil)}
      colunas={[['nome', 'Unidade', (r) => <strong>{r.nome}</strong>], ['endereco', 'Endereço'], ['telefone', 'Telefone', (r) => MASCARAS.telefone(r.telefone) || '—'],
        ['equipe', 'Equipe'], ['gestores', 'Gestão', (r) => <span className="mudo pequeno">{r.gestores || <span className="selo ruim">sem gestor</span>}</span>]]}
      campos={[
        { nome: 'nome', rotulo: 'Nome', obrigatorio: true, largura: 2 },
        { nome: 'telefone', rotulo: 'Telefone', mascara: 'telefone' }, { nome: 'cnpj', rotulo: 'CNPJ', mascara: 'cnpj' },
        { nome: 'endereco', rotulo: 'Endereço', largura: 2 },
        { nome: 'cep', rotulo: 'CEP', mascara: 'cep' }, { nome: 'cidade', rotulo: 'Cidade' }, { nome: 'uf', rotulo: 'UF', mascara: 'uf' },
      ]} />
  );
}

// Perfis que batem ponto (precisam de escola, cargo e jornada)
const EQUIPE_PONTO = ['gestao', 'secretaria', 'professor', 'funcionario'];

export function Usuarios({ usuario }) {
  const [perfil, setPerfil] = useState('');
  const { data: escolas } = useApi('/escolas');
  const PODE = {
    dono: ['dono', 'admin', 'gestao', 'secretaria', 'professor', 'funcionario', 'funcionario'],
    admin: ['gestao', 'secretaria', 'professor', 'funcionario'], // só o dono cadastra/edita admin e dono
    gestao: ['secretaria', 'professor', 'funcionario'],
    secretaria: ['professor', 'funcionario'],
  };
  const perfis = Object.entries(PERFIS).filter(([k]) => PODE[usuario.perfil].includes(k));
  const souDono = usuario.perfil === 'dono';
  const adm = ['dono', 'admin'].includes(usuario.perfil);
  return (
    <>
      <Crud titulo="Equipe" sub={adm ? 'Todas as pessoas da rede — o administrador cadastra a gestão de cada unidade' : `Equipe de ${usuario.escola}`} rota="/usuarios"
        rotaLista={`/usuarios${perfil ? `?perfil=${perfil}` : ''}`} novo={{ perfil: PODE[usuario.perfil].includes(perfil) ? perfil : 'professor', ativo: true }}
        podeExcluir={['dono', 'admin', 'gestao'].includes(usuario.perfil)}
        podeEditar={(r) => r.id === usuario.id || (PODE[usuario.perfil].includes(r.perfil) && (adm || !r.escola_id || r.escola_id === usuario.escola_id))}
        filtros={(
          <div className="filtros chips">
            {[['', 'Todos'], ...Object.entries(PERFIS).filter(([k]) => (souDono || k !== 'dono') && (adm || k !== 'admin'))].map(([k, r]) => (
              <button key={k} className={`chip ${perfil === k ? 'ativo' : ''}`} onClick={() => setPerfil(k)}>{r}</button>
            ))}
          </div>
        )}
        colunas={[
          ['nome', 'Nome', (r) => <><strong>{r.nome}</strong>{!r.ativo && <span className="selo neutro">inativo</span>}</>],
          ['perfil', 'Perfil', (r) => <span className={`tag perfil-${r.perfil}`}>{PERFIS[r.perfil]}</span>],
          ['email', 'E-mail'], ['telefone', 'Telefone', (r) => MASCARAS.telefone(r.telefone) || '—'],
          ['escola', 'Escola', (r) => <span className="pequeno mudo">{r.escola || '—'}{!adm && r.escola_id && r.escola_id !== usuario.escola_id ? ' (lotação principal)' : ''}</span>],
          ['vinculo', 'Vínculos', (r) => <span className="mudo pequeno">{r.cargo || '—'}</span>],
        ]}
        campos={(v) => [
          { nome: 'nome', rotulo: 'Nome', obrigatorio: true, largura: 2 },
          { nome: 'email', rotulo: 'E-mail', tipo: 'email', obrigatorio: true },
          { nome: 'telefone', rotulo: 'Telefone', mascara: 'telefone' },
          { nome: 'cpf', rotulo: 'CPF', mascara: 'cpf', dica: 'Aparece no espelho de ponto' },
          { nome: 'perfil', rotulo: 'Perfil de acesso', tipo: 'select', obrigatorio: true, opcoes: perfis },
          { nome: 'cargo', rotulo: 'Cargo / função', dica: 'Ex.: Porteiro, Merendeira, Coordenadora', oculto: (x) => !EQUIPE_PONTO.includes(x.perfil) },
          { nome: 'jornada_horas', rotulo: 'Jornada diária (horas)', tipo: 'number', dica: 'Usada no espelho só enquanto não houver horário definido em Ponto → Horários. Padrão: 8', oculto: (x) => !EQUIPE_PONTO.includes(x.perfil) },
          { nome: 'escola_id', rotulo: 'Escola', tipo: 'select', obrigatorio: EQUIPE_PONTO.includes(v.perfil),
            opcoes: (escolas || []).map((e) => [e.id, e.nome]), oculto: (x) => !adm || ['dono', 'admin'].includes(x.perfil) },
          { nome: 'senha', rotulo: v.id ? 'Nova senha (deixe em branco para manter)' : 'Senha inicial', dica: v.id ? '' : 'Padrão: 123456' },
          ...(v.id ? [{ nome: 'ativo', rotulo: 'Usuário ativo', tipo: 'checkbox' }] : []),
        ]} />
    </>
  );
}

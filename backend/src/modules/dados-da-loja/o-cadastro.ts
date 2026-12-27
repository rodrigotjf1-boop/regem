import { sql } from 'drizzle-orm';
import { telefoneCadastro } from '../../common/telefone-chave';
import { semAcento } from '../whatsapp/conversa-na-tela';
import { PorQuem, chaveDePessoa, sqlMesmoTelefone } from './a-pessoa';
import { UUID, linhas, type Executor } from './dados.comum';
import type { Quem } from './dados.regras';
import type { PedidoLido } from './pedido-lido';

// O CADASTRO A QUE O PEDIDO SE LIGA (CD-4): por ele se sabe para onde o código vai e o que a loja tem da pessoa. O pedido guarda UM vínculo só; o
// resto (a ficha de vaga de quem é cliente, o cadastro repetido) sai do telefone dele, no `acharAPessoa`. O telefone que alguém escreveu agora
// serve só para ACHAR: o código vai ao telefone que JÁ estava no cadastro, e nenhuma resposta leva o número inteiro.

export interface Vinculo {
  clienteId: string | null;
  candidatoId: string | null;
  colaboradorId: string | null;
}
const VAZIO: Vinculo = { clienteId: null, candidatoId: null, colaboradorId: null };

const umDaTabela = async (ex: Executor, tenantId: string, tabela: 'cliente' | 'candidato', chave: string, lojaId: string | null): Promise<string | null> => {
  // Do mesmo telefone, na ficha de vaga: a da loja do pedido primeiro, e a mais nova.
  const daLoja = tabela === 'candidato' && lojaId ? sql`(unidade_id = ${lojaId}::uuid) desc,` : sql``;
  const novo = tabela === 'candidato' ? sql`recebido_em desc nulls last,` : sql``;
  const [l] = linhas(
    await ex.execute(sql`
      select id::text as id from ${sql.raw(tabela)}
       where tenant_id = ${tenantId}::uuid and ${sqlMesmoTelefone(sql`telefone`, chave)} order by ${daLoja} ${novo} id limit 1`),
  );
  return l?.id ?? null;
};

/**
 * Acha o cadastro de quem pediu. O cliente e o candidato, pelo telefone (escrito de qualquer jeito), o do próprio tipo primeiro. Quem trabalha ou
 * trabalhou na loja, pela pessoa escolhida na lista ou pelo telefone, quando só ela tem aquele número. Nada achado: `null`.
 */
export async function acharCadastro(
  ex: Executor, tenantId: string, q: { quem: Quem; telefone?: string | null; colaboradorId?: string | null; lojaId?: string | null },
): Promise<Vinculo | null> {
  if (q.quem === 'outra') return null;
  const chave = q.telefone ? chaveDePessoa(telefoneCadastro(q.telefone)) : null;
  if (q.quem === 'equipe') {
    if (!q.colaboradorId && !chave) return null;
    if (q.colaboradorId && !UUID.test(q.colaboradorId)) return null;
    const achados = linhas(
      await ex.execute(sql`
        select id::text as id from colaborador
         where tenant_id = ${tenantId}::uuid and ${q.colaboradorId ? sql`id = ${q.colaboradorId}::uuid` : sqlMesmoTelefone(sql`telefone`, chave as string)} limit 2`),
    );
    return achados.length === 1 ? { ...VAZIO, colaboradorId: achados[0].id } : null;
  }
  if (!chave) return null;
  const cliente = () => umDaTabela(ex, tenantId, 'cliente', chave, null);
  const candidato = () => umDaTabela(ex, tenantId, 'candidato', chave, q.lojaId ?? null);
  const [clienteId, candidatoId] = q.quem === 'cliente' ? [await cliente(), null] : [null, await candidato()];
  if (clienteId || candidatoId) return { ...VAZIO, clienteId, candidatoId };
  const outro = q.quem === 'cliente' ? { ...VAZIO, candidatoId: await candidato() } : { ...VAZIO, clienteId: await cliente() };
  return outro.clienteId || outro.candidatoId ? outro : null;
}

/** Por onde o `acharAPessoa` começa. Quem trabalha na loja não entra: nada dela sai a pedido. */
export const porQuem = (p: Pick<PedidoLido, 'clienteId' | 'candidatoId'>): PorQuem | null =>
  p.clienteId ? { clienteId: p.clienteId } : p.candidatoId ? { candidatoId: p.candidatoId } : null;

export interface CadastroDoPedido {
  nome: string | null;
  /** O celular como o cadastro guarda (sem o 55); `null` quando não há um para onde o código possa ir. */
  celular: string | null;
  telefone: string | null;
}

/** O nome e o telefone do cadastro ligado a cada pedido, numa leitura só. Só para o servidor: a tela recebe o número mascarado. */
export async function cadastrosDosPedidos(ex: Executor, tenantId: string, ids: readonly string[]): Promise<Map<string, CadastroDoPedido>> {
  const m = new Map<string, CadastroDoPedido>();
  if (!ids.length) return m;
  const r = linhas(
    await ex.execute(sql`
      select p.id::text as id, coalesce(c.nome, k.nome, e.nome) as nome, coalesce(c.telefone, k.telefone, e.telefone) as telefone
        from dados_pedido p
        left join cliente c on c.id = p.cliente_id and c.tenant_id = p.tenant_id
        left join candidato k on k.id = p.candidato_id and k.tenant_id = p.tenant_id
        left join colaborador e on e.id = p.colaborador_id and e.tenant_id = p.tenant_id
       where p.tenant_id = ${tenantId}::uuid and p.id = any(${`{${ids.join(',')}}`}::uuid[])
         and num_nonnulls(c.id, k.id, e.id) > 0`),
  );
  for (const l of r) {
    const telefone = telefoneCadastro(l.telefone) || null;
    m.set(l.id, { nome: l.nome ?? null, telefone, celular: telefone && /^[1-9][0-9]9[0-9]{8}$/.test(telefone) ? telefone : null });
  }
  return m;
}

const primeiro = (nome: string | null | undefined): string => semAcento(nome).trim().split(/\s+/)[0] ?? '';
/** O cadastro achado pelo telefone está no nome de outra pessoa? (O número muda de dono, e a família divide.) */
export const nomeDiferente = (doPedido: string | null, doCadastro: string | null): boolean => !!primeiro(doPedido) && !!primeiro(doCadastro) && primeiro(doPedido) !== primeiro(doCadastro);

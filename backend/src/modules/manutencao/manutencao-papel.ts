import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { ehServidorLocal } from '../../common/modo';
import { diaInteiro } from '../cozinha/cozinha-textos';
import { gerenteVe } from '../vencimentos/vencimentos.regras';
import type { ServicoLido } from './manutencao-dados';
import type { PapelNaTela } from './manutencao-tela';
import { type Executor, linhas, podeMudar } from './manutencao.comum';

// O PAPEL QUE O SERVIÇO DEIXA (MT-2): o laudo do duto, o plano do ar-condicionado e o certificado do termômetro moram em Vencimentos, e a
// agenda só aponta para lá. `vencimento_papel` é só da nuvem: o servidor da loja diz onde o papel está, sem procurar.

export interface PapelDoServico {
  papel: PapelNaTela | null;
  /** Só com dois ou mais do mesmo tipo: a pessoa diz qual é o deste serviço. */
  papeis: { id: string; nome: string }[];
  /** O que alguém escolheu, como ele está hoje (o renovado vale no lugar do antigo). Nulo: ninguém escolheu, ou esta pessoa não o abre. */
  escolhido: string | null;
}
const NENHUM: PapelDoServico = { papel: null, papeis: [], escolhido: null };

/** Os papéis guardados deste tipo na loja, do que vence por último ao que vence antes. */
async function guardados(ex: Executor, tenantId: string, s: Pick<ServicoLido, 'lojaId' | 'papelTipo'>) {
  return linhas(
    await ex.execute(sql`
      select id::text as id, nome, vence_em::text as "venceEm", categoria, quem_abre as "quemAbre" from vencimento_papel
       where tenant_id = ${tenantId}::uuid and unidade_id = ${s.lojaId}::uuid and tipo = ${s.papelTipo} and situacao = 'guardado' and apagado_em is null and substituido_em is null
       order by vence_em desc nulls last, criado_em desc, id limit 50`),
  ) as { id: string; nome: string; venceEm: string | null; categoria: string; quemAbre: string }[];
}

/** O papel escolhido pode ter sido renovado: a renovação é uma linha nova que aponta a de antes. */
async function renovacoesDe(ex: Executor, tenantId: string, papelId: string): Promise<string[]> {
  return linhas(
    await ex.execute(sql`
      with recursive fila as (
        select id from vencimento_papel where id = ${papelId}::uuid and tenant_id = ${tenantId}::uuid
        union
        select p.id from vencimento_papel p join fila f on p.substitui_id = f.id where p.tenant_id = ${tenantId}::uuid)
      select id::text as id from fila`),
  ).map((l) => String(l.id));
}

export async function papelDoServico(ex: Executor, u: Pick<AuthUser, 'tenantId' | 'categoria'>, s: Pick<ServicoLido, 'lojaId' | 'papelTipo' | 'papelId'>): Promise<PapelDoServico> {
  if (!s.papelTipo || !podeMudar(u)) return NENHUM;
  if (ehServidorLocal()) return { ...NENHUM, papel: { texto: 'O papel fica em Vencimentos, na nuvem', detalhe: null, abrir: null, botao: null } };
  const todos = await guardados(ex, u.tenantId, s);
  if (!todos.length) return { ...NENHUM, papel: { texto: 'Ainda não está em Vencimentos', detalhe: 'Sem ele, o fiscal não tem o que ver', abrir: '/vencimentos', botao: 'Guardar em Vencimentos' } };
  // O que só o presidente abre não aparece para o gerente, nem como "falta".
  const abre = u.categoria === 'presidente' ? todos : todos.filter(gerenteVe);
  if (!abre.length) return NENHUM;
  const dele = s.papelId ? (abre.find((p) => p.id === s.papelId) ?? (await renovacoesDe(ex, u.tenantId, s.papelId).then((ids) => abre.find((p) => ids.includes(p.id))))) : undefined;
  const papel = dele ?? abre[0];
  return {
    papel: {
      texto: 'Está em Vencimentos',
      detalhe: papel.venceEm ? `Vale até ${diaInteiro(papel.venceEm)}` : 'Sem a data de validade',
      abrir: `/vencimentos?papel=${papel.id}`,
      botao: 'Abrir o papel',
    },
    papeis: abre.length > 1 ? abre.map((p) => ({ id: p.id, nome: p.venceEm ? `${p.nome}, até ${diaInteiro(p.venceEm)}` : p.nome })) : [],
    escolhido: dele?.id ?? null,
  };
}

/** O papel que a pessoa escolheu é um dos que ela vê, deste tipo e desta loja? */
export async function papelServe(ex: Executor, u: Pick<AuthUser, 'tenantId' | 'categoria'>, s: Pick<ServicoLido, 'lojaId' | 'papelTipo'>, papelId: string): Promise<boolean> {
  if (!s.papelTipo || ehServidorLocal()) return false;
  const p = (await guardados(ex, u.tenantId, s)).find((x) => x.id === papelId);
  return !!p && (u.categoria === 'presidente' || gerenteVe(p));
}

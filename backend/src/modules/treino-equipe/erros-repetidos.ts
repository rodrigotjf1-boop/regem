import { sql } from 'drizzle-orm';
import { regrasDoSalaoDisponivel } from '../../common/regras-do-salao';
import { oQueAconteceuNoCaso, type LinhaDoCaso } from '../atendimento/numeros';
import type { LojaNoSalao } from '../regras-do-salao/base-do-salao.service';
import { lerCobrancas } from '../regras-do-salao/cobrancas.leitura';
import type { Cobranca, TipoDeCobranca } from '../regras-do-salao/contas-do-salao';
import { linhas, type Executor } from '../regras-do-salao/salao.comum';
import type { Erro } from './contas-do-treino';

// O MESMO ERRO SE REPETIU: contado nos 30 dias até hoje, de onde o Regem já o vê, e sem dizer de quem foi. As cobranças vêm da parte Salão (com
// ela ligada), e o item que faltou, dos casos do Atendimento que a equipe ou o aplicativo marcaram assim.

const DA_COBRANCA: Partial<Record<TipoDeCobranca, Erro>> = { balcao: 'taxa_no_balcao', sem_pedir: 'sem_pedir', multa: 'comanda_perdida' };
const DIAS = 30;

/** "Não era erro" não conta; o que já foi resolvido, conta: aconteceu. */
export function errosDasCobrancas(cobrancas: readonly Pick<Cobranca, 'tipo' | 'situacao' | 'contas'>[]): Map<Erro, number> {
  const quantos = new Map<Erro, number>();
  for (const c of cobrancas) {
    const erro = DA_COBRANCA[c.tipo];
    if (erro && c.situacao !== 'naoera' && c.contas.length) quantos.set(erro, (quantos.get(erro) ?? 0) + c.contas.length);
  }
  return quantos;
}

/** De cada loja, quantas vezes cada erro aconteceu. */
export async function contarErros(ex: Executor, tenantId: string, lojas: readonly LojaNoSalao[], agora: number): Promise<Map<string, Map<Erro, number>>> {
  const saida = new Map<string, Map<Erro, number>>(lojas.map((l) => [l.id, new Map()]));
  if (!lojas.length) return saida;
  if (regrasDoSalaoDisponivel()) for (const x of await lerCobrancas(ex, tenantId, lojas)) saida.set(x.loja.id, errosDasCobrancas(x.cobrancas));
  const casos = linhas(
    await ex.execute(sql`
      select c.unidade_id::text as loja, c.tipo, c.detalhe->'classificacao' as classificacao,
             case when c.detalhe ? 'disputa' then jsonb_build_object('acao', c.detalhe->'disputa'->'acao', 'tipo', c.detalhe->'disputa'->'tipo', 'itens', c.detalhe->'disputa'->'itens') end as disputa
        from atendimento_chamado c
       where c.tenant_id = ${tenantId}::uuid and c.criado_em >= ${new Date(agora - DIAS * 86_400_000).toISOString()}::timestamptz and c.criado_em <= ${new Date(agora).toISOString()}::timestamptz
         and c.unidade_id is not null and (c.detalhe->'classificacao'->>'motivo' = 'faltou' or (c.tipo = 'disputa' and c.detalhe->'classificacao' is null))`),
  );
  for (const c of casos) {
    const dela = saida.get(String(c.loja));
    if (dela && oQueAconteceuNoCaso({ tipo: c.tipo, classificacao: c.classificacao, disputa: c.disputa } as LinhaDoCaso).motivo === 'faltou') dela.set('faltou_item', (dela.get('faltou_item') ?? 0) + 1);
  }
  return saida;
}

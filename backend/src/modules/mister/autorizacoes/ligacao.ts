import { sql, type SQL } from 'drizzle-orm';
import { documentosNaInstalacao } from '../../../common/documento-por-foto';
import { entregadorDeForaLigado } from '../../../common/entregador-de-fora';
import { lojasNosAplicativosLigado } from '../../../common/lojas-nos-aplicativos';
import { TEM_SERVICO_DE_FORA } from '../../entregador-de-fora/para-a-frase';
import { CLIENTE_DA_TV } from '../../integracao-api/catalogo-integracao';
import { pedidoDePlanoLigado } from '../mister-pedido-plano';
import { lojasLiberadasParaOPlano } from '../mister-pedido-plano.service';
import type { Tipo } from './catalogo';
import { linhas, listaPg, type Executor, type Loja } from './comum';

// A LIGAÇÃO de que cada autorização depende (SQ-8): o aplicativo ligado, o Liame liberado, o computador da impressora respondendo, a
// impressora no cadastro, o certificado valendo. Sem ela, a autorização não se dá; e a que já valia para sozinha.

/** O computador da loja que não aparece há uma semana não está "fora do ar": saiu. A queda de uma noite só faz o Mister perguntar. */
export const DIAS_SEM_O_COMPUTADOR = 7;

/** A parte do Regem que faz isto está no ar? Desligada pela distribuição, a autorização só espera: não é a ligação que caiu. */
export function tipoNoAr(tipo: Tipo): boolean {
  switch (tipo) {
    case 'plano': return pedidoDePlanoLigado();
    case 'religar': return lojasNosAplicativosLigado();
    case 'boleto': return documentosNaInstalacao();
    case 'de_fora': return entregadorDeForaLigado();
    default: return true;
  }
}

/** Falta a ligação para começar: o que a pessoa precisa ter antes. (`cai` é o que se diz de quem já tinha e perdeu.) */
export const PRECISA: Readonly<Record<Tipo, string>> = {
  religar: 'Precisa de um aplicativo de entrega, do totem ou da TV ligados ao Regem.', plano: 'Precisa do Liame ligado, com o pedido de plano liberado.', impressao: 'Precisa do computador do Regem na loja ligado.',
  teste: 'Precisa de uma impressora no cadastro.', nota: 'Precisa do cupom fiscal ligado, com o certificado valendo.',
  boleto: 'Precisa do boleto por foto ligado, sem perguntar toda vez, em Mister › Avisos e relatórios.',
  de_fora: 'Precisa de um serviço de entrega ligado, em Delivery › Configurações › Entregador de fora.',
};

/** As lojas em que aquilo de que o tipo depende está ligado agora. */
export async function lojasLigadas(tipo: Tipo, ex: Executor, tenantId: string, lojas: readonly Loja[]): Promise<Loja[]> {
  if (!lojas.length || !tipoNoAr(tipo)) return [];
  if (tipo === 'plano') {
    const liberadas = await lojasLiberadasParaOPlano(ex, tenantId, lojas.map((l) => l.id));
    return lojas.filter((l) => liberadas.has(l.id));
  }
  const r = linhas(
    await ex.execute(sql`
      select u.id::text as id from unidade u
       where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null and u.id = any(${listaPg(lojas.map((l) => l.id))}::uuid[]) and (${LIGADA[tipo]})`),
  );
  const vale = new Set(r.map((l) => l.id));
  return lojas.filter((l) => vale.has(l.id));
}

const daLoja = (t: string): SQL => sql.raw(`${t}.tenant_id = u.tenant_id and (${t}.unidade_id = u.id or ${t}.unidade_id is null)`);
const LIGADA: Readonly<Record<Exclude<Tipo, 'plano'>, SQL>> = {
  // A mesma régua de quem compara a loja com os aplicativos (`aplicativos.rotina.ts`).
  religar: sql`
    exists (select 1 from orzuni_ligacao l where l.tenant_id = u.tenant_id and l.unidade_id = u.id and l.revogada_em is null)
    or exists (select 1 from integracao i where ${daLoja('i')} and i.canal = '99food' and i.ativo)
    or exists (select 1 from integracao_token_loja t where ${daLoja('t')} and t.cliente in ('gogem', ${CLIENTE_DA_TV}) and t.revogado_em is null)`,
  impressao: sql`
    exists (select 1 from edge_status s join equipamento q on q.id = s.equipamento_id and q.tenant_id = s.tenant_id and q.ativo
             where ${daLoja('s')} and s.recebido_em > now() - make_interval(days => ${DIAS_SEM_O_COMPUTADOR}::int))`,
  teste: sql`exists (select 1 from equipamento q where ${daLoja('q')} and q.tipo = 'impressora' and q.ativo)`,
  // A configuração e o certificado da loja, senão os da rede: a mesma ordem de quem pergunta à SEFAZ.
  nota: sql`
    coalesce((select c.ativo from fiscal_config c where ${daLoja('c')} order by c.unidade_id is null limit 1), false)
    and coalesce((select k.cert_valido_ate > now() from fiscal_credencial k where ${daLoja('k')} order by k.unidade_id is null limit 1), false)`,
  // O ajuste da empresa: "perguntar sempre" vence a frase. Sem a linha, vale o de fábrica.
  boleto: sql`coalesce((select c.documentos_ligado and c.documentos_modo = 'sozinho' from mister_conversa_config c where c.tenant_id = u.tenant_id), true)`,
  de_fora: TEM_SERVICO_DE_FORA,
};

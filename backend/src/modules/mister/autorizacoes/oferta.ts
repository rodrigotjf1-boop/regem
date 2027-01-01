import { sql } from 'drizzle-orm';
import { respostasDoDeFora } from '../../entregador-de-fora/para-a-frase';
import type { AjustesDasAutorizacoes } from './ajustes';
import { CATALOGO, TIPOS, type Tipo } from './catalogo';
import { hojeNa, linhas, listaPg, sqlInstante, type Executor, type Loja } from './comum';
import { estaViva, seguidas } from './contas';
import { lojasDela, type Autorizacao } from './leitura';
import { lojasLigadas, tipoNoAr } from './ligacao';
import { lerPortao } from './portao';

// A OFERTA (SQ-6): a pessoa aprovou a mesma coisa várias vezes seguidas, e nenhuma deu errado. E o pedido do gerente, que quem assina é o
// presidente. Aqui só se lê: quem responde é `autorizacoes.service.ts`.

/** Uma resposta que a pessoa deu, no lugar do Mister. */
export interface RespostaDada {
  tipo: Tipo;
  lojaId: string;
  oQue: string;
  em: string;
  sim: boolean;
}
export interface Oferta {
  tipo: Tipo;
  loja: Loja;
  respostas: RespostaDada[];
}
export interface PedidoDoGerente {
  id: string;
  tipo: Tipo;
  loja: Loja;
  quem: string;
  quemId: string;
  porque: string | null;
  em: string;
}

const DIAS_DAS_RESPOSTAS = 90;

/** O que esta pessoa respondeu nas propostas que uma autorização resolveria, da mais nova para a mais velha. A da frase não conta. */
export async function respostasDe(ex: Executor, tenantId: string, quem: string, lojas: readonly Loja[], agora: Date): Promise<RespostaDada[]> {
  const de = new Date(agora.getTime() - DIAS_DAS_RESPOSTAS * 864e5), desde = de.toISOString();
  // As do entregador de fora estão nas corridas e nos recados dele: a pessoa também chama pela tela.
  const doDeFora = tipoNoAr('de_fora') ? await respostasDoDeFora(ex, tenantId, quem, lojas, de) : [];
  const lidas = linhas(
    await ex.execute(sql`
      select p.procedimento, p.unidade_id::text as loja, p.situacao, ${sqlInstante(sql`p.respondida_em`)} as em,
             case when p.procedimento = 'consultar_nota' then (select 'Nota ' || n.numero from nota_fiscal n where n.id::text = p.parametros ->> 'notaId' and n.tenant_id = p.tenant_id)
                  when p.procedimento = 'aplicativo_arrumar' then (select max(pr.nome) from aplicativo_achado a join produto pr on pr.id = a.produto_id
                                                                    where a.tenant_id = p.tenant_id and p.parametros -> 'ditado' -> 'ids' ? a.id::text)
                  else (select q.nome from equipamento q where q.id::text = p.parametros ->> 'impressoraId' and q.tenant_id = p.tenant_id) end as "oQue"
        from mister_proposta p
       where p.tenant_id = ${tenantId}::uuid and p.autorizada_por = ${quem}::uuid and p.respondida_em >= ${desde}::timestamptz and not p.parametros ? 'autorizacaoId'
         and p.situacao in ('feita', 'nao_deu', 'recusada')
         and (p.procedimento in ('consultar_nota', 'reiniciar_impressao', 'imprimir_teste')
              or (p.procedimento = 'aplicativo_arrumar' and p.parametros -> 'ditado' ->> 'oQue' = 'arrumar'
                  and exists (select 1 from aplicativo_achado a where a.tenant_id = p.tenant_id and a.assunto = 'voltou' and p.parametros -> 'ditado' -> 'ids' ? a.id::text)))
       order by p.respondida_em desc, p.id limit 500`),
  );
  const dasPropostas = lidas.flatMap((l): RespostaDada[] => {
    const tipo = TIPOS.find((t) => CATALOGO[t].porta === l.procedimento);
    const lojaId = l.loja ?? (lojas.length === 1 && lojas[0].sozinha ? lojas[0].id : null);
    return tipo && lojaId ? [{ tipo, lojaId, oQue: String(l.oQue ?? '') || CATALOGO[tipo].nome, em: l.em, sim: l.situacao === 'feita' }] : [];
  });
  return [...dasPropostas, ...doDeFora];
}

/** O que oferecer a esta pessoa agora. `autorizacoes`: todas as da empresa, também as que acabaram. */
export async function ofertasPara(
  ex: Executor, tenantId: string, quem: string, lojas: readonly Loja[], autorizacoes: readonly Autorizacao[], ajustes: AjustesDasAutorizacoes, agora: Date,
): Promise<Oferta[]> {
  if (!ajustes.oferecer || !lojas.length) return [];
  const respostas = await respostasDe(ex, tenantId, quem, lojas, agora);
  if (respostas.length < ajustes.oferecerVezes) return [];
  const disse = linhas(
    await ex.execute(sql`
      select distinct on (o.tipo, o.unidade_id) o.tipo, o.unidade_id::text as loja, o.situacao, to_char(o.volta_em, 'YYYY-MM-DD') as volta
        from mister_autorizacao_oferta o where o.tenant_id = ${tenantId}::uuid and o.de = 'mister' order by o.tipo, o.unidade_id, o.criado_em desc`),
  );
  const saida: Oferta[] = [];
  for (const tipo of TIPOS) {
    const delas = respostas.filter((r) => r.tipo === tipo);
    if (delas.length < ajustes.oferecerVezes || (CATALOGO[tipo].soDepoisDaProva && !(await lerPortao(ex, tenantId, agora)).aberto)) continue;
    const mesmas = autorizacoes.filter((a) => a.tipo === tipo);
    for (const loja of await lojasLigadas(tipo, ex, tenantId, lojas)) {
      if (mesmas.some((a) => estaViva(a.situacao) && lojasDela(a).some((l) => l.id === loja.id))) continue;
      const nao = disse.find((d) => d.tipo === tipo && d.loja === loja.id);
      if (nao && (nao.situacao === 'nunca' || (nao.volta && nao.volta > hojeNa(loja, agora)))) continue;
      // Já houve uma autorização destas aqui: só conta o que a pessoa respondeu depois dela.
      const desde = mesmas.filter((a) => a.lojas.some((l) => l.id === loja.id)).reduce((m, a) => (a.assinadaEm > m ? a.assinadaEm : m), '');
      const dali = delas.filter((r) => r.lojaId === loja.id && r.em > desde);
      const n = seguidas(dali);
      if (n >= ajustes.oferecerVezes) saida.push({ tipo, loja, respostas: dali.slice(0, n) });
    }
  }
  return saida;
}

/** Os pedidos dos gerentes que ainda esperam o presidente. `so`: os desta pessoa. */
export async function pedidosAbertos(ex: Executor, tenantId: string, lojas: readonly Loja[], so: string | null = null): Promise<PedidoDoGerente[]> {
  if (!lojas.length) return [];
  return linhas(
    await ex.execute(sql`
      select o.id::text as id, o.tipo, o.unidade_id::text as loja, o.pedida_por::text as "quemId", c.nome as quem, o.porque, ${sqlInstante(sql`o.criado_em`)} as em
        from mister_autorizacao_oferta o left join colaborador c on c.id = o.pedida_por and c.tenant_id = o.tenant_id
       where o.tenant_id = ${tenantId}::uuid and o.de = 'gerente' and o.situacao = 'aberta' and o.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[])
         ${so ? sql`and o.pedida_por = ${so}::uuid` : sql``}
       order by o.criado_em, o.id`),
  ).flatMap((l) => {
    const loja = lojas.find((x) => x.id === l.loja);
    return loja && TIPOS.includes(l.tipo) ? [{ ...l, loja, quem: String(l.quem ?? '') } as PedidoDoGerente] : [];
  });
}

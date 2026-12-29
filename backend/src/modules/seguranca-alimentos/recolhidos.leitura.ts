import { sql } from 'drizzle-orm';
import { relogioDaLoja, type RelogioDaLoja } from '../cozinha/cozinha-contas';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { emMs, linhas, versaoDoQueViu, type Executor, type LojaDaCozinha } from './alimentos.comum';
import { LENDO_ATE_MIN } from './anvisa.rotina';
import { lerProdutosNaLoja } from './compras-da-loja.leitura';
import {
  comprasDoRecolhido, conferenciaVale, MESES_DE_COMPRA, outraVez, situacaoDoRecolhido, sobraDaCompra, SITUACOES_DO_RECOLHIDO, type CompraDoProduto, type ConferenciaDoLote, type Leitura,
  type RecolhidoNaLoja,
} from './recolhidos-contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS RECOLHIDOS DE UMA LOJA, com o que ela comprou e o que resta AGORA: o aviso gravado diz só qual produto e qual processo, e a situação se
// refaz a cada leitura. A mesma leitura serve à lista, à gaveta, ao aviso e ao Mister.

export interface ConferenciaLida extends ConferenciaDoLote {
  id: string;
  em: number;
  fotoRef: string | null;
}
export interface RecolhidoLido {
  id: string;
  itemId: string;
  processo: string;
  /** Como a Anvisa escreveu cada produto do processo que bate com o da loja, o mais novo primeiro. */
  textos: string[];
  empresa: string | null;
  medida: string;
  risco: string | null;
  publicadoEm: string;
  compras: CompraDoProduto[];
  /** Da mais nova à mais antiga. */
  conferencias: ConferenciaLida[];
  naLoja: RecolhidoNaLoja;
  /** O que a pessoa viu: publicou de novo, chegou mais ou alguém conferiu, e a gravação volta com o de agora. */
  versao: string;
}
export interface RecolhidosDaLoja {
  hoje: string;
  relogio: RelogioDaLoja;
  recolhidos: RecolhidoLido[];
  leitura: Leitura;
}

/** O que já se resolveu sai da lista depois deste tempo; o registro fica guardado. */
const MESES_NA_LISTA = 12;

/** `so`: um aviso, para a gaveta. Ele aparece mesmo resolvido há muito tempo. */
export async function lerRecolhidosDaLoja(ex: Executor, tenantId: string, loja: LojaDaCozinha, agora: number, so?: string): Promise<RecolhidosDaLoja> {
  const relogio = relogioDaLoja(loja.fuso);
  const hoje = relogio.dia(agora);
  const [s] = linhas(
    await ex.execute(sql`
      select coalesce(c.ler_anvisa, true) as le, ${emMs(sql`l.tentou_em`)} as tentou, ${emMs(sql`l.leu_em`)} as leu, l.erro is not null as falhou, ${emMs(sql`x.lista_em`)} as comparada,
             l.leu_em is not null and x.lista_em is distinct from l.leu_em as por_comparar,
             (select count(*) from unidade u where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null) = 1 as sozinha
        from (select 1) um
        left join alimentos_config c on c.tenant_id = ${tenantId}::uuid and c.unidade_id = ${loja.id}::uuid
        left join anvisa_leitura l on l.id = 1
        left join alimentos_cruzamento x on x.tenant_id = ${tenantId}::uuid`),
  );
  const numero = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  const [tentou, leu, comparada] = [numero(s.tentou), numero(s.leu), numero(s.comparada)];
  const quando = (ms: number | null) => (ms === null ? null : { dia: relogio.dia(ms), hora: relogio.hora(ms) });
  const leitura: Leitura = {
    leuEm: quando(comparada), tentouEm: quando(tentou), falhou: s.falhou === true, desligada: s.le === false, porComparar: s.por_comparar === true,
    lendo: s.falhou !== true && tentou !== null && (leu === null || leu < tentou) && agora - tentou < LENDO_ATE_MIN * 60_000,
  };

  const guardados = linhas(
    await ex.execute(sql`
      select r.id::text as id, r.item_id::text as item, r.processo, r.marca, r.textos, r.empresa, r.medida, r.risco, to_char(r.publicado_em, 'YYYY-MM-DD') as publicado_em,
             ${emMs(sql`r.achado_em`)} as achado,
             coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'resposta', c.resposta, 'lote', c.lote, 'quem', c.conferido_por_nome, 'dia', c.dia, 'publicadoEm', c.publicado_em,
                                                          'em', ${emMs(sql`c.conferido_em`)}, 'fotoRef', c.foto_ref) order by c.ordem desc)
                         from alimentos_lote c where c.recolhido_id = r.id and c.tenant_id = r.tenant_id), '[]'::jsonb) as conferencias
        from alimentos_recolhido r
       where r.tenant_id = ${tenantId}::uuid and r.unidade_id = ${loja.id}::uuid ${so ? sql`and r.id = ${so}::uuid` : sql``}`),
  ).map((r) => ({ ...r, achadoEm: relogio.dia(Number(r.achado)) }));
  if (!guardados.length) return { hoje, relogio, recolhidos: [], leitura };

  const desde = somarMeses(guardados.map((r) => r.achadoEm).sort()[0], -MESES_DE_COMPRA);
  const produtos = await lerProdutosNaLoja(ex, tenantId, { id: loja.id, sozinha: s.sozinha === true }, [...new Set(guardados.map((r) => String(r.item)))], desde);
  const recolhidos = guardados.flatMap((r): RecolhidoLido[] => {
    const produto = produtos.get(r.item);
    if (!produto) return [];
    const conferencias: ConferenciaLida[] = (r.conferencias as any[]).map((c) => ({ ...c, quem: c.quem ?? 'alguém da loja', em: Number(c.em) }));
    const { textos, empresa, publicado_em: publicadoEm } = r as { textos: string[]; empresa: string | null; publicado_em: string };
    const compras = produto.vivo ? comprasDoRecolhido({ textos, empresa, publicadoEm }, produto, produto.compras, r.achadoEm) : [];
    // Nenhuma compra bate mais (a marca foi corrigida, a entrada foi desfeita, o produto saiu do cadastro): era só uma suspeita. Quem já
    // conferiu continua vendo o que conferiu.
    if (!compras.length && !conferencias.length && !so) return [];
    const ultima = conferencias[0] ?? null;
    const sobra = sobraDaCompra(compras, produto.saldo);
    const situacao = situacaoDoRecolhido({ conferencia: ultima, publicadoEm, compras, sobra });
    const aberto = situacao === 'confira' || (situacao === 'separado' && sobra.quanto !== 0);
    if (!so && !aberto && r.achadoEm < somarMeses(hoje, -MESES_NA_LISTA)) return [];
    return [{
      id: r.id, itemId: r.item, processo: r.processo, textos, empresa: empresa ?? null, medida: r.medida, risco: r.risco ?? null, publicadoEm, compras, conferencias,
      naLoja: {
        nome: produto.nome, marca: r.marca ?? '', unidade: produto.unidade, situacao, sobra, conferencia: conferenciaVale(ultima, publicadoEm, compras) ? ultima : null,
        outraVez: outraVez(ultima, publicadoEm, compras),
      },
      versao: versaoDoQueViu([r.id, publicadoEm, ultima?.id ?? null, compras.length, compras[compras.length - 1]?.dia ?? null]),
    }];
  });
  const vez = (r: RecolhidoLido): number => SITUACOES_DO_RECOLHIDO.indexOf(r.naLoja.situacao);
  recolhidos.sort((a, b) => vez(a) - vez(b) || (a.publicadoEm === b.publicadoEm ? a.naLoja.nome.localeCompare(b.naLoja.nome, 'pt-BR') || (a.id < b.id ? -1 : 1) : a.publicadoEm > b.publicadoEm ? -1 : 1));
  return { hoje, relogio, recolhidos, leitura };
}

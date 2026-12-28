import { sql, type SQL } from 'drizzle-orm';
import { sqlUnidade } from '../../common/filtro-unidade';
import { chaveDoNome, GRUPO_DOS_ENTREGADORES, juntarTipoDaSangria } from '../../common/tipo-de-sangria';
import { paraCentavos } from '../../util/dinheiro';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE SAIU DO CAIXA, POR GRUPO E POR TIPO (Financeiro › Sangrias e gastos; protótipo `mockups/regem-sangrias-e-gastos.html`, mig 640).
// Uma leitura só para a tela e para o Mister: as sangrias do período e o "Pagar entregador" do Delivery, que já sai como gasto. O dia é o
// da LOJA, gravado no lançamento — a mesma coluna do resultado do mês, para os dois darem o mesmo número.

/** O "Pagar entregador" na lista: não é um tipo cadastrado e não se corrige aqui (o acerto dele fica no Delivery). */
export const PAGAR_ENTREGADOR = 'Pagar entregador';

export type SituacaoDaSangria = 'gasto' | 'guardado' | 'sem_tipo';

export interface Retirada {
  id: string;
  /** O instante da retirada. */
  em: string;
  centavos: number;
  situacao: SituacaoDaSangria;
  tipoId: string | null;
  /** `null` = sem tipo. */
  tipo: string | null;
  grupo: string | null;
  /** O que a pessoa escreveu no caixa. */
  texto: string | null;
  caixa: 'Balcão' | 'Delivery' | null;
  loja: string | null;
  quem: string | null;
  /** O tipo se diz ou se muda aqui? Só na sangria. */
  corrigivel: boolean;
  /** A correção como a tela a viu: volta no próximo "Mudar o tipo" (0 = nenhuma ainda). */
  versao: number;
}

export interface SomaDaRetirada {
  centavos: number;
  n: number;
}
export interface GrupoDeGastos extends SomaDaRetirada {
  grupo: string;
  tipos: (SomaDaRetirada & { tipoId: string | null; nome: string })[];
}
export interface ResumoDasRetiradas {
  gastos: SomaDaRetirada;
  guardado: SomaDaRetirada;
  semTipo: SomaDaRetirada;
  grupos: GrupoDeGastos[];
}

type Executor = { execute: (q: SQL) => Promise<any> };

export interface RecorteDasRetiradas {
  tenantId: string;
  /** Dias da loja, AAAA-MM-DD, as duas pontas inclusive. */
  inicio: string;
  fim: string;
  unidade: string | null;
}

/** As retiradas do período, da mais nova para a mais antiga. Fora o estorno e o que foi estornado. */
export const lerRetiradas = (ex: Executor, r: RecorteDasRetiradas): Promise<Retirada[]> =>
  ler(ex, r.tenantId, sql`and l.data between ${r.inicio}::date and ${r.fim}::date ${sqlUnidade('l.unidade_id', r.unidade)}`);

/** Uma sangria só, dentro da loja de quem pergunta. */
export const lerUmaRetirada = async (ex: Executor, tenantId: string, id: string, unidade: string | null): Promise<Retirada | null> =>
  (await ler(ex, tenantId, sql`and l.id = ${id}::uuid ${sqlUnidade('l.unidade_id', unidade)}`))[0] ?? null;

async function ler(ex: Executor, tenantId: string, onde: SQL): Promise<Retirada[]> {
  const r = await ex.execute(sql`
    select l.id::text as id, l.created_at as em, l.valor, l.categoria, l.descricao, s.origem, u.nome as loja, quem.nome as quem,
           ts.id::text as tipo_id, ts.nome as tipo, ts.grupo, ts.conta_como_gasto, coalesce(sc.versao, 0) as versao
      from lancamento_caixa l ${juntarTipoDaSangria('l')}
      left join caixa_sessao s on s.id = l.sessao_id and s.tenant_id = l.tenant_id
      left join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id
      left join colaborador quem on quem.id = l.criado_por_id and quem.tenant_id = l.tenant_id
     where l.tenant_id = ${tenantId}::uuid and l.tipo = 'saida' and l.categoria in ('sangria', 'pagamento_entregador') and l.estorno_de is null
       and not exists (select 1 from lancamento_caixa e where e.tenant_id = l.tenant_id and e.estorno_de = l.id) ${onde}
     order by l.created_at desc, l.id`);
  return ((r.rows ?? r) as any[]).map((x) => {
    const entregador = x.categoria === 'pagamento_entregador';
    const gasto = entregador || x.conta_como_gasto === true;
    return {
      id: x.id,
      em: new Date(x.em).toISOString(),
      centavos: paraCentavos(x.valor),
      situacao: gasto ? 'gasto' : x.tipo_id ? 'guardado' : 'sem_tipo',
      tipoId: x.tipo_id ?? null,
      tipo: entregador ? PAGAR_ENTREGADOR : (x.tipo ?? null),
      grupo: entregador ? GRUPO_DOS_ENTREGADORES : gasto ? x.grupo : null,
      texto: String(x.descricao ?? '').trim() || null,
      caixa: x.origem === 'delivery' ? 'Delivery' : x.origem ? 'Balcão' : null,
      loja: x.loja ?? null,
      quem: x.quem ?? null,
      corrigivel: !entregador,
      versao: Number(x.versao),
    };
  });
}

/** Somado por grupo e por tipo, do maior para o menor. Sem ver valores, a ordem é a da quantidade: a do dinheiro contaria quem é maior. */
export function resumirRetiradas(retiradas: readonly Retirada[], verValores: boolean): ResumoDasRetiradas {
  const soma = (s: SituacaoDaSangria): SomaDaRetirada => {
    const dela = retiradas.filter((x) => x.situacao === s);
    return { centavos: dela.reduce((t, x) => t + x.centavos, 0), n: dela.length };
  };
  const grupos = new Map<string, GrupoDeGastos>();
  for (const x of retiradas) {
    if (x.situacao !== 'gasto') continue;
    const chave = chaveDoNome(x.grupo ?? '');
    const g = grupos.get(chave) ?? { grupo: x.grupo ?? '', centavos: 0, n: 0, tipos: [] };
    let t = g.tipos.find((k) => k.tipoId === x.tipoId);
    if (!t) g.tipos.push((t = { tipoId: x.tipoId, nome: x.tipo ?? '', centavos: 0, n: 0 }));
    for (const parte of [g, t]) {
      parte.centavos += x.centavos;
      parte.n++;
    }
    grupos.set(chave, g);
  }
  const maior = (nome: (x: any) => string) => (a: SomaDaRetirada, b: SomaDaRetirada) =>
    (verValores ? b.centavos - a.centavos : 0) || b.n - a.n || (nome(a) < nome(b) ? -1 : 1);
  const lista = [...grupos.values()].sort(maior((g) => g.grupo));
  for (const g of lista) g.tipos.sort(maior((t) => t.nome));
  return { gastos: soma('gasto'), guardado: soma('guardado'), semTipo: soma('sem_tipo'), grupos: lista };
}

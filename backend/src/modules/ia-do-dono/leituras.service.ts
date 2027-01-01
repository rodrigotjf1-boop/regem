import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { sqlUnidade } from '../../common/filtro-unidade';
import { noFuso, noPeriodoDeDias } from '../../common/fuso-sql';
import { diaCurto } from '../../common/horario-da-data';
import { SALDO_DEVIDO } from '../../common/saldo-do-titulo';
import { vendasQueContam } from '../../common/vendas-que-contam';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { categoriaDe, soDoPresidente } from '../contas-a-pagar/contas.regras';
import { EstoqueService } from '../estoque/estoque.service';
import type { Alcance } from './acesso';
import { linhas } from './comum';
import {
  canalDoPedido, CANAIS, diaPorExtenso, emNumero, emReais, FORA, LINHAS_NO_REGISTRO, NOME_DO_CANAL, PLATAFORMAS_DO_REGEM, somarCentavos, tituloDasContas, tituloDasVendas, tituloDoEstoque,
  tituloDosPedidos, TOTAL_DOS_SEUS_CANAIS, type Canal, type DeFora, type LinhaQueSaiu,
} from './consulta.contas';
import { deFora, ehDaEquipe, foraEmOrdem, limpo, LINHAS_NA_RESPOSTA, nomesDasLojas, type Consulta } from './ferramentas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS QUATRO LEITURAS DA PORTA (fase VI3). Cada uma busca só as colunas que podem sair, e a resposta é montada campo por campo com elas: o que é de
// cliente, da equipe ou escrito por alguém nem chega a ser lido. As contas são as do Regem (`vendas-que-contam`, `listItens`, `SALDO_DEVIDO`): o número
// daqui é o da tela, menos o que a resposta diz que ficou de fora.
//
// A loja vai em toda consulta. Com uma loja só na empresa, não: o registro antigo, sem loja, é dela (V4).

export interface Lido {
  /** O que vai para a IA. */
  dados: Record<string, unknown>;
  /** O que fica no registro "O que ela leu". */
  saiu: LinhaQueSaiu[];
  /** Quantas linhas foram, com as que não couberam no registro. */
  linhas: number;
  fora: DeFora[];
  titulo: string;
}
export interface ComoLer { hoje: string; venda99: boolean; presidente: boolean }

const SEM_LOJA = 'Sem loja definida';
const MAIS_VENDIDOS = 20;
const duas = (n: number): string => String(n).padStart(2, '0');
const plural = (n: number, um: string, varios: string): string => `${n} ${n === 1 ? um : varios}`;
type Parte = { nome: string; centavos: number; vendas: number };

@Injectable()
export class LeiturasDaIaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly estoque: EstoqueService,
  ) {}

  async ler(tenantId: string, alcance: Alcance, consulta: Consulta, como: ComoLer): Promise<Lido> {
    switch (consulta.assunto) {
      case 'vendas': return this.vendas(tenantId, alcance, consulta, como);
      case 'pedidos': return this.pedidos(tenantId, alcance, consulta, como);
      case 'estoque': return this.doEstoque(tenantId, alcance, consulta);
      case 'contas': return this.contas(tenantId, alcance, consulta, como);
    }
  }

  // ── vendas ──

  private async vendas(tenantId: string, alcance: Alcance, c: Extract<Consulta, { assunto: 'vendas' }>, { hoje, venda99 }: ComoLer): Promise<Lido> {
    const { partes, fora } = await this.porCanal(tenantId, alcance, c, venda99, c.por);
    const nomes = new Map([...nomesDasLojas(alcance.lojas)].map(([nome, l]) => [l.id, nome]));
    const juntas = new Map<string, Parte>();
    const somar = (chave: string, nome: string, p?: { centavos: number; vendas: number }): void => {
      const tem = juntas.get(chave) ?? { nome, centavos: 0, vendas: 0 };
      juntas.set(chave, { nome, centavos: tem.centavos + (p?.centavos ?? 0), vendas: tem.vendas + (p?.vendas ?? 0) });
    };
    // Na ordem em que se lê: todos os dias do período, também os sem venda; as lojas pelo nome; os canais na ordem da casa.
    if (c.por === 'dia') for (let d = c.de; d <= c.ate; d = somarDias(d, 1)) somar(d, d);
    if (c.por === 'loja') for (const l of c.loja ? [c.loja] : alcance.lojas) somar(l.id, nomes.get(l.id) ?? SEM_LOJA);
    const naOrdem = [...partes].sort((a, b) => CANAIS.indexOf(a.canal) - CANAIS.indexOf(b.canal));
    for (const p of naOrdem) {
      if (c.por === 'canal') somar(p.canal, NOME_DO_CANAL[p.canal], p);
      else if (c.por === 'dia') somar(p.chave, p.chave, p);
      else if (alcance.lojaUnica) somar(alcance.lojas[0].id, nomes.get(alcance.lojas[0].id) ?? SEM_LOJA, p);
      else somar(nomes.has(p.chave) ? p.chave : '', nomes.get(p.chave) ?? SEM_LOJA, p);
    }
    const L = [...juntas.values()], total = somarCentavos(L.map((x) => x.centavos)), vendas = L.reduce((s, x) => s + x.vendas, 0);
    return {
      dados: {
        de: c.de, ate: c.ate, ...this.deLoja(c.loja, alcance), por: c.por,
        linhas: L.map((x) => ({ nome: x.nome, reais: x.centavos / 100, vendas: x.vendas })),
        total_reais: total / 100, total_vendas: vendas, ficou_de_fora: deFora(fora),
      },
      saiu: [...L.map((x): LinhaQueSaiu => [c.por === 'dia' ? comecoGrande(diaPorExtenso(x.nome, hoje)) : x.nome, emReais(x.centavos)]).slice(0, LINHAS_NO_REGISTRO - 1), [TOTAL_DOS_SEUS_CANAIS, emReais(total)]],
      linhas: L.length + 1, fora,
      titulo: tituloDasVendas({ de: c.de, ate: c.ate, por: c.por, loja: this.nomeDa(c.loja, alcance), hoje }),
    };
  }

  /** As vendas que contam, já separadas em canais que saem e no que fica de fora. `chave`: o dia, a loja ou a hora. */
  private async porCanal(
    tenantId: string, alcance: Alcance, c: { loja: { id: string } | null; de: string; ate: string }, venda99: boolean, por: 'canal' | 'dia' | 'loja' | 'hora',
  ): Promise<{ partes: { chave: string; canal: Canal; centavos: number; vendas: number }[]; fora: DeFora[] }> {
    const chave: Record<typeof por, SQL> = {
      canal: sql`''::text`,
      dia: sql`to_char(${noFuso('v.quando')}, 'YYYY-MM-DD')`,
      hora: sql`to_char(${noFuso('v.quando')}, 'HH24')`,
      loja: sql`coalesce(case when v.origem = 'canal' then pl.unidade_id else cl.unidade_id end::text, '')`,
    };
    const daLoja = por === 'loja' ? sql`left join pedido_externo pl on pl.id = v.pedido_id and pl.tenant_id = ${tenantId}::uuid left join comanda cl on cl.id = v.comanda_id and cl.tenant_id = ${tenantId}::uuid` : sql``;
    const lidas = linhas(
      await this.db.execute(sql`
        select ${chave[por]} as chave, v.origem, v.canal, v.plataforma, count(*)::int as vendas, round(coalesce(sum(v.fat), 0) * 100)::bigint::text as centavos
          from (${this.contam(tenantId, alcance, c)}) v ${daLoja}
         group by 1, 2, 3, 4`),
    );
    const fora = new Set<DeFora>(), partes: { chave: string; canal: Canal; centavos: number; vendas: number }[] = [];
    for (const l of lidas) {
      const canal = l.origem === 'loja' ? (l.canal === 'mesa' ? 'mesas' : 'balcao') : canalDoPedido(l.plataforma);
      if (canal in FORA && !(canal === 'food99' && venda99)) fora.add(canal as DeFora);
      else partes.push({ chave: String(l.chave), canal: canal as Canal, centavos: Number(l.centavos), vendas: Number(l.vendas) });
    }
    return { partes, fora: foraEmOrdem(fora) };
  }

  private contam(tenantId: string, alcance: Alcance, c: { loja: { id: string } | null; de: string; ate: string }): SQL {
    return vendasQueContam({ tenantId, unidade: this.unidade(alcance, c.loja), periodo: (coluna) => noPeriodoDeDias(sql.raw(coluna), c.de, c.ate) });
  }

  // ── pedidos ──

  private async pedidos(tenantId: string, alcance: Alcance, c: Extract<Consulta, { assunto: 'pedidos' }>, { hoje, venda99 }: ComoLer): Promise<Lido> {
    const comum = { de: c.de, ate: c.ate, ...this.deLoja(c.loja, alcance), ver: c.ver };
    const titulo = tituloDosPedidos({ de: c.de, ate: c.ate, ver: c.ver, loja: this.nomeDa(c.loja, alcance), hoje });
    const { partes, fora } = await this.porCanal(tenantId, alcance, c, venda99, c.ver === 'por_hora' ? 'hora' : 'canal');
    const total = partes.reduce((s, p) => s + p.vendas, 0);

    if (c.ver === 'mais_vendidos') {
      const todos = await this.maisVendidos(tenantId, alcance, c, venda99);
      const L = todos.slice(0, MAIS_VENDIDOS);
      return {
        dados: { ...comum, linhas: L, total_pedidos: total, ha_mais: todos.length > L.length, ficou_de_fora: deFora(fora) },
        saiu: L.map((x) => [x.nome, emNumero(x.quantidade)]), linhas: L.length, fora, titulo,
      };
    }
    const juntas = new Map<string, number>();
    const naOrdem = [...partes].sort((a, b) => (a.chave < b.chave ? -1 : a.chave > b.chave ? 1 : CANAIS.indexOf(a.canal) - CANAIS.indexOf(b.canal)));
    for (const p of naOrdem) {
      const nome = c.ver === 'por_hora' ? `Das ${p.chave}:00 às ${duas((Number(p.chave) + 1) % 24)}:00` : NOME_DO_CANAL[p.canal];
      juntas.set(nome, (juntas.get(nome) ?? 0) + p.vendas);
    }
    const L = [...juntas].map(([nome, pedidos]) => ({ nome, pedidos }));
    return {
      dados: { ...comum, linhas: L, total_pedidos: total, ficou_de_fora: deFora(fora) },
      saiu: [...L.map((x): LinhaQueSaiu => [x.nome, plural(x.pedidos, 'pedido', 'pedidos')]), ['No total', plural(total, 'pedido', 'pedidos')]],
      linhas: L.length + 1, fora, titulo,
    };
  }

  /** O nome é o do CADASTRO, nunca o que foi escrito na linha da venda. A venda que também é de um aplicativo de fora não entra. */
  private async maisVendidos(tenantId: string, alcance: Alcance, c: { loja: { id: string } | null; de: string; ate: string }, venda99: boolean): Promise<{ nome: string; quantidade: number }[]> {
    const podem = [...PLATAFORMAS_DO_REGEM, ...(venda99 ? ['99food', 'food99'] : [])];
    return linhas(
      await this.db.execute(sql`
        with podem as (
          select v.comanda_id from (${this.contam(tenantId, alcance, c)}) v
           where v.comanda_id is not null
           group by v.comanda_id
          having bool_and(v.origem = 'loja' or lower(trim(coalesce(v.plataforma, ''))) in (${sql.join(podem.map((p) => sql`${p}`), sql`, `)})))
        select p.nome, sum(ci.quantidade)::float8 as quantidade
          from podem x
          join comanda_item ci on ci.comanda_id = x.comanda_id and ci.tenant_id = ${tenantId}::uuid
          join produto p on p.id = ci.produto_id and p.tenant_id = ci.tenant_id
         group by p.id, p.nome
        having sum(ci.quantidade) > 0
         order by 2 desc, p.nome collate "C", p.id
         limit ${MAIS_VENDIDOS + 1}`),
    ).map((l) => ({ nome: limpo(l.nome), quantidade: Math.round(Number(l.quantidade) * 1000) / 1000 }));
  }

  // ── estoque ──

  private async doEstoque(tenantId: string, alcance: Alcance, c: Extract<Consulta, { assunto: 'estoque' }>): Promise<Lido> {
    const nomes = new Map([...nomesDasLojas(alcance.lojas)].map(([nome, l]) => [l.id, nome]));
    const onde = alcance.lojaUnica ? [null] : (c.loja ? [c.loja] : alcance.lojas);
    const varias = onde.length > 1, procura = c.nome === null ? null : semAcento(c.nome);
    const achados: { nome: string; loja?: string; saldo: number; minimo: number; unidade: string }[] = [];
    // Uma loja de cada vez, com a conta da tela do estoque: o saldo e o mínimo são de cada loja.
    for (const l of onde) {
      for (const i of await this.estoque.listItens(tenantId, false, l?.id ?? null)) {
        if (c.ver === 'abaixo_do_minimo' ? i.abaixoMinimo !== true : procura !== null && !semAcento(i.nome).includes(procura)) continue;
        achados.push({ nome: limpo(i.nome), ...(varias && l ? { loja: nomes.get(l.id) } : {}), saldo: tresCasas(i.saldo), minimo: tresCasas(i.estoqueMinimo), unidade: limpo(i.unidadeMedida) });
      }
    }
    const L = achados.slice(0, LINHAS_NA_RESPOSTA), produtos = new Set(achados.map((x) => x.nome));
    return {
      dados: { ...this.deLoja(c.loja, alcance), ver: c.ver, linhas: L, quantos: achados.length, ha_mais: achados.length > L.length, ficou_de_fora: [] },
      saiu: L.slice(0, LINHAS_NO_REGISTRO).map((x) => [x.loja ? `${x.nome} (${x.loja})` : x.nome, `${emNumero(x.saldo)}${x.unidade ? ` ${x.unidade}` : ''}, e o mínimo é ${emNumero(x.minimo)}`]),
      linhas: L.length, fora: [],
      // O nome que vai para o registro é o do cadastro, e só quando é um: o que ela digitou nunca é gravado.
      titulo: tituloDoEstoque({ ver: c.ver, item: produtos.size === 1 ? [...produtos][0] : null, quantos: achados.length, loja: this.nomeDa(c.loja, alcance) }),
    };
  }

  // ── contas a pagar ──

  private async contas(tenantId: string, alcance: Alcance, c: Extract<Consulta, { assunto: 'contas' }>, { hoje, presidente }: ComoLer): Promise<Lido> {
    const ate = somarDias(hoje, c.ver === 'proximos_30_dias' ? 29 : 6);
    const quando = c.ver === 'vencidas' ? sql`t.vencimento < ${hoje}::date` : sql`t.vencimento between ${hoje}::date and ${ate}::date`;
    // A descrição e a categoria são lidas só para saber o que NÃO sai (o pagamento da equipe e as que são só do presidente). Elas não vão em lugar nenhum.
    const lidas = linhas(
      await this.db.execute(sql`
        select t.vencimento::text as vence, round(${SALDO_DEVIDO} * 100)::bigint::text as centavos, t.unidade_id::text as "lojaId", t.descricao, t.categoria
          from titulo_financeiro t
         where t.tenant_id = ${tenantId}::uuid and t.tipo = 'pagar' and t.status = 'aberto' and ${quando} ${sqlUnidade('t.unidade_id', this.unidade(alcance, c.loja))}
         order by t.vencimento, t.id`),
    ).filter((l) => Number(l.centavos) > 0);
    const fora: DeFora[] = [];
    const nomes = new Map([...nomesDasLojas(alcance.lojas)].map(([nome, l]) => [l.id, nome]));
    const varias = !alcance.lojaUnica && !c.loja && alcance.lojas.length > 1;
    const saem = lidas.filter((l) => {
      const de: DeFora | null = ehDaEquipe(l.descricao, l.categoria) ? 'equipe' : !presidente && soDoPresidente(categoriaDe(l.categoria)) ? 'presidente' : null;
      if (de) fora.push(de);
      return !de;
    });
    if (saem.length) fora.unshift('quem');
    const total = somarCentavos(saem.map((l) => Number(l.centavos)));
    const L = saem.slice(0, LINHAS_NA_RESPOSTA);
    const doDia = (dia: string): string => `${c.ver === 'vencidas' ? 'Venceu' : 'Vence'} em ${diaCurto(dia)}${dia.slice(0, 4) === hoje.slice(0, 4) ? '' : `/${dia.slice(0, 4)}`}`;
    return {
      dados: {
        ...this.deLoja(c.loja, alcance), ver: c.ver,
        linhas: L.map((l) => ({ reais: Number(l.centavos) / 100, vence_em: l.vence, situacao: c.ver === 'vencidas' ? 'vencida' : 'a_vencer', ...(varias ? { loja: nomes.get(l.lojaId) ?? SEM_LOJA } : {}) })),
        total_reais: total / 100, quantas: saem.length, ha_mais: saem.length > L.length, ficou_de_fora: deFora(fora),
      },
      saiu: [...L.slice(0, LINHAS_NO_REGISTRO - 1).map((l): LinhaQueSaiu => [doDia(l.vence), emReais(Number(l.centavos))]), [c.ver === 'vencidas' ? 'Vencidas' : 'A vencer', saem.length ? emReais(total) : 'Nenhuma']],
      linhas: L.length + 1, fora: foraEmOrdem(fora),
      titulo: tituloDasContas({ ver: c.ver, loja: this.nomeDa(c.loja, alcance) }),
    };
  }

  // ── a loja ──

  /** Uma loja só na empresa: não filtra, para não esconder o registro antigo sem loja. */
  private unidade(alcance: Alcance, loja: { id: string } | null): string | null {
    return alcance.lojaUnica ? null : (loja?.id ?? null);
  }
  private nomeDa(loja: { id: string } | null, alcance: Alcance): string | null {
    if (!loja || alcance.lojaUnica) return null;
    return [...nomesDasLojas(alcance.lojas)].find(([, l]) => l.id === loja.id)?.[0] ?? null;
  }
  private deLoja(loja: { id: string } | null, alcance: Alcance): { loja: string } {
    return { loja: this.nomeDa(loja, alcance) ?? (alcance.lojas.length === 1 ? [...nomesDasLojas(alcance.lojas).keys()][0] : 'Todas') };
  }
}

const tresCasas = (v: unknown): number => Math.round((Number(v) || 0) * 1000) / 1000;
const comecoGrande = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const semAcento = (v: unknown): string => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

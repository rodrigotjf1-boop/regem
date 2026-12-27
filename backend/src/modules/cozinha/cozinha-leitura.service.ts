import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { type Medida, planilhaDoMes, type PlanilhaDoMes, pontasDoMes, relogioDaLoja, type SituacaoDoEquipamento } from './cozinha-contas';
import {
  type Esfriamento,
  lerAmostras,
  lerAmostrasGuardadas,
  lerDecisoes,
  lerEquipe,
  lerEsfriamentos,
  lerEsfriamentosAbertos,
  lerMeses,
  lerOleo,
  lerOleoDoPeriodo,
  lerPedidoAberto,
  lerRetrato,
  type RetratoDaCozinha,
} from './cozinha-dados';
import type { AlvoDaCozinha } from './cozinha-pedidos';
import {
  amostraNaPlanilha,
  amostraNaTela,
  avisoDaRotina,
  comPedidoAberto,
  type EquipamentoComEstado,
  equipamentoNaTela,
  emOrdemDeAtencao,
  equipeNaTela,
  esfriamentoNaPlanilha,
  esfriamentoNaTela,
  faixaDaCozinha,
  gavetaDoEquipamento,
  oleoNaPlanilha,
  oleoNaTela,
  ORDEM_DAS_SITUACOES,
  planilhaNaTela,
  resumoDaPlanilha,
} from './cozinha-tela';
import { amostraDaRegra, mesDito, NOME_DA_SITUACAO, textoDaNormaQueVem } from './cozinha-textos';
import {
  instante,
  linhas,
  type LojaDaCozinha,
  lojaDaTela,
  lojasComARotina,
  lojasVisiveis,
  naoAchei,
  podeMudar,
  type QuemPede,
  recusar,
  TEXTOS,
} from './cozinha.comum';
import type { LojaDto, PlanilhaDto } from './dto/cozinha.dto';

const DIA = 24 * 60 * 60_000;
const naoAcheiAComida = () => naoAchei('Esta comida saiu da lista.', 'ESFRIAMENTO_NAO_ENCONTRADO');
const naoAcheiOEquipamento = () => naoAchei(TEXTOS.naoAcheiEquipamento, 'EQUIPAMENTO_NAO_ENCONTRADO');
/** A loja como a tela a conhece: o fuso dela dá a hora do que ainda está guardado no aparelho. */
const lojaNaTela = (r: Pick<RetratoDaCozinha, 'loja' | 'relogio'>) => ({ id: r.loja.id, nome: r.loja.nome, fuso: r.relogio.fuso });
/** Quem está com a tela aberta: a medida que espera a rede vai com o nome de quem mediu, mesmo que outra pessoa entre depois. */
const quemUsa = (u: AuthUser) => ({ id: u.colaboradorId, nome: u.nome ?? null });

/** As linhas de Tarefas e do KDS: o que pede alguém agora. */
const PEDE_ALGUEM: readonly SituacaoDoEquipamento[] = ['fora', 'faltou', 'agora'];

/** Quem pode corrigir uma medida: quem leu o visor, o gerente da loja e o presidente. */
export const podeCorrigir = (u: Pick<AuthUser, 'categoria' | 'colaboradorId'>) => (m: Pick<Medida, 'quemId' | 'antes'>): boolean =>
  podeMudar(u) || (m.antes[0]?.quemId ?? m.quemId) === u.colaboradorId;

/**
 * A LEITURA DA COZINHA: a aba, a gaveta do equipamento, a planilha do mês e o bloco de Tarefas. Só lê, na nuvem e no servidor da loja. As
 * contas são puras (`cozinha-contas.ts`) e as frases são de `cozinha-tela.ts`; aqui fica quem vê o quê e o que se busca para cada tela.
 */
@Injectable()
export class CozinhaLeituraService {
  private readonly log = new Logger(CozinhaLeituraService.name);

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** Checklist & registros › Cozinha, uma loja por vez. Com a rotina desligada, só a planilha do que já foi medido. */
  async aba(u: AuthUser, unidade: string | null, q: LojaDto, agora = Date.now()) {
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const loja = lojaDaTela(lojas, q.lojaId);
    const r = await lerRetrato(this.db, u.tenantId, loja, agora);
    const meses = await lerMeses(this.db, u.tenantId, loja.id, r.relogio, agora);
    const itens = r.ajustes.ligada ? emOrdemDeAtencao(r) : [];
    const esfriando = r.ajustes.ligada ? await lerEsfriamentosAbertos(this.db, u.tenantId, loja.id, agora) : [];
    const quantos = (s: SituacaoDoEquipamento) => itens.filter((x) => x.estado.situacao === s).length;
    return {
      agora,
      hoje: r.hoje,
      eu: quemUsa(u),
      loja: lojaNaTela(r),
      lojas: lojas.map(({ id, nome }) => ({ id, nome })),
      ligada: r.ajustes.ligada,
      podeMudar: podeMudar(u),
      deNovoMinutos: r.ajustes.deNovoMinutos,
      aviso: textoDaNormaQueVem(r.uf, r.hoje),
      avisoDaRotina: avisoDaRotina(r),
      faixa: r.ajustes.ligada ? faixaDaCozinha(itens, esfriando, r) : null,
      situacoes: [
        { id: 'todos' as const, nome: 'Todos', quantos: itens.length },
        ...ORDEM_DAS_SITUACOES.filter((s) => quantos(s) > 0).map((s) => ({ id: s, nome: NOME_DA_SITUACAO[s], quantos: quantos(s) })),
      ],
      equipamentos: itens.map((x) => equipamentoNaTela(x.equipamento, r, x.estado)),
      naCozinha: r.ajustes.ligada ? await this.naCozinha(u, r, esfriando) : null,
      planilha: meses.length ? resumoDaPlanilha(this.planilhaDe(r, r.hoje.slice(0, 7)), r) : null,
    };
  }

  /** As lojas de quem está na porta (`fixa` = a do cadastro da pessoa ou do KDS; sem ela, só o presidente vê mais de uma). */
  async lojas(u: QuemPede, fixa: string | null, agora = Date.now()) {
    return { agora, lojas: (await lojasVisiveis(this.db, u, fixa)).map((l) => l.id) };
  }

  private naLista(u: AuthUser, r: RetratoDaCozinha, esfriando: readonly Esfriamento[]) {
    return esfriando.map((x) => esfriamentoNaTela(x, r, podeMudar(u) || x.porId === u.colaboradorId));
  }

  private async naCozinha(u: AuthUser, r: RetratoDaCozinha, esfriando: readonly Esfriamento[]) {
    const [t, l] = [u.tenantId, r.loja.id];
    const oleo = await lerOleo(this.db, t, l, r.ajustes, r.agora);
    const amostras = await lerAmostrasGuardadas(this.db, t, l, r.agora);
    return {
      esfriando: this.naLista(u, r, esfriando),
      oleo: oleo ? oleoNaTela(oleo, r) : null,
      amostras: amostras.map((a) => amostraNaTela(a, r)),
      /** A loja serve por quilo e a regra do estado pede a amostra: as gramas e as horas dela. */
      amostra: r.ajustes.amostra ? amostraDaRegra(r.uf, r.hoje) : null,
    };
  }

  private planilhaDe(r: RetratoDaCozinha, mes: string): PlanilhaDoMes {
    return planilhaDoMes({ mes, agora: r.agora, relogio: r.relogio, dias: r.dias, equipamentos: r.equipamentos });
  }

  /** A gaveta de um equipamento. */
  async equipamento(u: AuthUser, unidade: string | null, id: string, agora = Date.now()) {
    const loja = await this.lojaDono(u, unidade, 'aparelho', id);
    const r = await lerRetrato(this.db, u.tenantId, loja, agora);
    const e = r.equipamentos.find((x) => x.id === id);
    if (!e) throw naoAcheiOEquipamento();
    const decisoes = await lerDecisoes(this.db, u.tenantId, loja.id, r.de, sql`and d.aparelho_id = ${id}::uuid`);
    const gaveta = gavetaDoEquipamento(e, r, decisoes, podeCorrigir(u));
    const desde = gaveta.conserto && (await this.pedidoAberto(u.tenantId, loja.id, e));
    return {
      ...gaveta,
      conserto: gaveta.conserto && desde ? comPedidoAberto(gaveta.conserto, desde, r) : gaveta.conserto,
      agora,
      fuso: r.relogio.fuso,
      ligada: r.ajustes.ligada,
      emUso: e.emUso,
      podeMudar: podeMudar(u),
      deNovoMinutos: r.ajustes.deNovoMinutos,
    };
  }

  /** O conserto já foi pedido? A leitura que falha não tira o botão da gaveta, nem a derruba. */
  private async pedidoAberto(tenantId: string, lojaId: string, e: { id: string; nome: string }): Promise<number | null> {
    try {
      return await lerPedidoAberto(this.db, tenantId, lojaId, e);
    } catch (e) {
      const causa: any = (e as any)?.cause ?? e;
      this.log.warn(`gaveta da cozinha: não li os pedidos de manutenção (${causa?.code ?? causa?.name})`);
      return null;
    }
  }

  /**
   * O que o KDS abre no "Anotar" e no "Abrir": o equipamento, ou a comida que esfria, e a equipe da loja. A tela é de todos: quem mede diz
   * quem é. `eu` é quem entrou na tela, quando está na lista; o aparelho que entra só com o código dele não tem ninguém.
   */
  async painel(u: QuemPede, unidade: string | null, alvo: AlvoDaCozinha, id: string, agora = Date.now()) {
    const loja = await this.lojaDono(u, unidade, alvo, id);
    const r = await lerRetrato(this.db, u.tenantId, loja, agora);
    const equipe = equipeNaTela(await lerEquipe(this.db, u.tenantId, loja.id, r.relogio.turno(agora)));
    const comum = {
      agora,
      loja: lojaNaTela(r),
      ligada: r.ajustes.ligada,
      deNovoMinutos: r.ajustes.deNovoMinutos,
      equipe,
      eu: equipe.find((p) => p.id === u.colaboradorId)?.id ?? null,
    };
    if (alvo === 'esfriamento') {
      const [x] = await lerEsfriamentos(this.db, u.tenantId, loja.id, 0, agora + 1, id);
      if (!x) throw naoAcheiAComida();
      return { ...comum, alvo: 'esfriamento' as const, esfriamento: esfriamentoNaTela(x, r) };
    }
    const e = r.equipamentos.find((x) => x.id === id);
    if (!e) throw naoAcheiOEquipamento();
    const decisoes = await lerDecisoes(this.db, u.tenantId, loja.id, r.de, sql`and d.aparelho_id = ${id}::uuid`);
    const { equipamento, topo, conferir, comida } = gavetaDoEquipamento(e, r, decisoes, () => false);
    return { ...comum, alvo: 'aparelho' as const, emUso: e.emUso, equipamento, topo, conferir, comida };
  }

  /** A loja do equipamento (ou da comida), entre as que a pessoa vê. O de outra loja volta como o que não existe. */
  private async lojaDono(u: QuemPede, unidade: string | null, alvo: AlvoDaCozinha, id: string): Promise<LojaDaCozinha> {
    const lojas = await lojasVisiveis(this.db, u, unidade);
    const tabela = alvo === 'aparelho' ? sql`aparelho` : sql`cozinha_esfriamento`;
    const [l] = linhas(await this.db.execute(sql`select unidade_id::text as loja from ${tabela} where id = ${id}::uuid and tenant_id = ${u.tenantId}::uuid`));
    const loja = l && lojas.find((x) => x.id === l.loja);
    if (!loja) throw alvo === 'aparelho' ? naoAcheiOEquipamento() : naoAcheiAComida();
    return loja;
  }

  /** A planilha de um mês: os brancos, o que saiu da faixa e o que mais se anotou. */
  async planilha(u: AuthUser, unidade: string | null, q: PlanilhaDto, agora = Date.now()) {
    const { r, p, ...resto } = await this.mes(u, unidade, q, agora);
    return { ...planilhaNaTela(p, r, resto.decisoes), hoje: r.hoje, lojaId: r.loja.id, meses: resto.meses, registros: resto.registros };
  }

  /** O mês lido inteiro, para a gaveta e para o PDF. */
  async mes(u: AuthUser, unidade: string | null, q: PlanilhaDto, agora = Date.now()) {
    const loja = lojaDaTela(await lojasVisiveis(this.db, u, unidade), q.lojaId);
    const relogio = relogioDaLoja(loja.fuso);
    const mesDeAgora = relogio.dia(agora).slice(0, 7);
    const mes = q.mes ?? mesDeAgora;
    if (mes > mesDeAgora) recusar('Este mês ainda não começou.', 'MES_INVALIDO');
    const { de, ate } = pontasDoMes(mes, relogio);
    const r = await lerRetrato(this.db, u.tenantId, loja, agora, { de: de - DIA, ate: ate + DIA });
    const decisoes = await lerDecisoes(this.db, u.tenantId, loja.id, de);
    const esfriaram = await lerEsfriamentos(this.db, u.tenantId, loja.id, de, ate);
    const oleo = await lerOleoDoPeriodo(this.db, u.tenantId, loja.id, de, ate);
    const amostras = await lerAmostras(this.db, u.tenantId, loja.id, sql`and a.colhida_em >= ${instante(de)} and a.colhida_em < ${instante(ate)}`);
    const meses = await lerMeses(this.db, u.tenantId, loja.id, r.relogio, agora);
    return {
      r,
      p: this.planilhaDe(r, mes),
      decisoes,
      registros: {
        esfriaram: [...esfriaram].reverse().map((x) => esfriamentoNaPlanilha(x, r)),
        oleo: oleo.map((o) => oleoNaPlanilha(o, r)),
        amostras: amostras.map((a) => amostraNaPlanilha(a, r)),
      },
      meses: meses.map((m) => ({ id: m, nome: mesDito(m, r.hoje) })),
    };
  }

  /**
   * O bloco de Tarefas: o que pede alguém agora na loja em uso. Rotina desligada = `{ ligada: false }`, e a tela fica como sempre foi. Quem
   * olha todas as lojas vê o bloco quando só uma delas mede; com duas, escolhe a loja no alto.
   */
  async turno(u: AuthUser, unidade: string | null, agora = Date.now()) {
    const ligadas = await lojasComARotina(this.db, u.tenantId, await lojasVisiveis(this.db, u, unidade));
    if (!ligadas.length) return { ligada: false as const };
    if (ligadas.length > 1) return { ligada: true as const, escolhaALoja: true as const, lojas: ligadas.map((l) => l.nome) };
    const r = await lerRetrato(this.db, u.tenantId, ligadas[0], agora);
    const itens = emOrdemDeAtencao(r);
    const pedem = itens.filter((x) => PEDE_ALGUEM.includes(x.estado.situacao));
    const esfriando = await lerEsfriamentosAbertos(this.db, u.tenantId, r.loja.id, agora);
    return {
      ligada: true as const,
      escolhaALoja: false as const,
      agora,
      eu: quemUsa(u),
      loja: lojaNaTela(r),
      deNovoMinutos: r.ajustes.deNovoMinutos,
      equipamentos: pedem.map((x: EquipamentoComEstado) => equipamentoNaTela(x.equipamento, r, x.estado)),
      esfriando: this.naLista(u, r, esfriando),
      /** Quando nada pede ninguém: "Tudo na faixa", "A próxima rodada é às 17:00". */
      faixa: pedem.length || esfriando.length ? null : faixaDaCozinha(itens, esfriando, r),
    };
  }
}

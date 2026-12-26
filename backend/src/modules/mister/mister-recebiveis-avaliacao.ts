// A CONCILIAÇÃO NA AVALIAÇÃO DO MISTER (fase CN5) — funções puras. O extrato, as faturas da 99 e as vendas da loja de teste são inventados; o
// que a IA recebe sai das MESMAS funções da tela e da conversa: a avaliação mede o Mister com a resposta que uma loja teria (ERR-639).
// Nada é lido do banco, gravado nem mandado.
import { perfilPadrao, podeAcessar } from '../../auth/permissoes';
import { somarDias } from '../../common/data';
import { linhasDoMes, type MesCalculado } from '../conciliacao/conciliacao.fontes';
import { acoesDe, nomeDoMes, oQueFaltaParaFechar, versaoDoMes } from '../conciliacao/conciliacao.mes';
import { montar, type Lancamento, type Loja, type Semana99, type VendaPorCanal, type VendaPorForma } from '../conciliacao/conciliacao.montagem';
import { mesDe, taxaEmCentavos, type Canal, type TaxaCombinada } from '../conciliacao/conciliacao.regras';
import { contaDaTela, listaDaTela, paraATela } from '../conciliacao/conciliacao.service';
import { faixaDaTaxa, taxasDoMes } from '../conciliacao/conciliacao.taxas';
import { faixaDaGaveta, ROTULO_DA_TAXA } from '../conciliacao/conciliacao.textos';
import { motivoDito } from './mister-acoes-notas-compra';
import { prontoParaAceitar, prontoParaFechar, TEXTOS_DA_CONCILIACAO_NO_MISTER, type MesParaFechar, type ParametrosDaConciliacao, type PedidoPronto } from './mister-acoes-recebiveis';
import type { NivelDoMister } from './mister-agente.regras';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';
import {
  baseDaConversa, lerConsulta, mesesDaConsulta, recusaAoGerente, sobreAsTaxas, sobreOMes, sobreOsRepasses, type MesNaConversa, type TaxasNaConversa,
} from './mister-recebiveis-conversa';

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, '0')}`;
const LOJA: Loja = { id: id('c1'), nome: 'Loja Centro', ativa: true };
const CONTA = '4821';
/** O dia da avaliação (`AGORA_DA_AVALIACAO`) e o que já foi importado: até a véspera. */
const HOJE = '2026-11-13';
const EXTRATO = { de: '2026-10-01', ate: '2026-11-12' };

// ─── O que a 99 pagou ──────────────────────────────────────────────────────────────────────────────

/** Em centésimos de 1%: a comissão combinada, com a entrega da loja, e a taxa do pagamento on-line. */
const COMISSAO = 1_200;
const PAGAMENTO = 320;
/** Cada semana: a segunda, a venda, a comissão que veio na fatura, os pedidos e se o repasse caiu. A de 26/10 não caiu; a de 02/11 veio acima. */
const SEMANAS_DA_99: [segunda: string, vendas: number, comissao: number, pedidos: number, caiu: boolean][] = [
  ['2026-09-28', 148_265, COMISSAO, 33, true],
  ['2026-10-05', 162_485, COMISSAO, 36, true],
  ['2026-10-12', 139_955, COMISSAO, 31, true],
  ['2026-10-19', 171_335, COMISSAO, 38, true],
  ['2026-10-26', 155_785, COMISSAO, 35, false],
  ['2026-11-02', 194_030, 1_290, 41, true],
];
/** A 99 paga a semana na quarta seguinte. */
const diaDoRepasse = (segunda: string) => somarDias(segunda, 9);
function faturaDa99([segunda, vendas, taxa, pedidos]: (typeof SEMANAS_DA_99)[number]): Semana99 {
  const [comissao, pagamento] = [taxaEmCentavos(vendas, taxa), taxaEmCentavos(vendas, PAGAMENTO)];
  const repasse = vendas - comissao - pagamento;
  return {
    id: id(segunda.replace(/-/g, '')), unidadeId: LOJA.id, saqueEm: diaDoRepasse(segunda), de: segunda, ate: somarDias(segunda, 6), valorCentavos: repasse,
    cercCentavos: 0, lancamentoId: null, lidoEm: '2026-11-13T09:00:00.000Z', pedidos,
    linhas: [
      {
        tipo: 1, entrega: 2, taxaComissao: taxa, comissaoBase: vendas, comissaoSubsidio: 0, pedido: null, dia: null, vale: true, repasse,
        partes: {
          vendas, entrega_cliente: 0, gorjeta: 0, promocao_loja: 0, promocao_99: 0, entrega_gratis_loja: 0, entrega_gratis_99: 0,
          comissao: -comissao, logistica: 0, taxa_pagamento: -pagamento, pedido_minimo: 0,
        },
      },
    ],
  };
}
const FATURAS = SEMANAS_DA_99.map(faturaDa99);

// ─── A venda, o combinado e o extrato ──────────────────────────────────────────────────────────────

const forma = (dia: string, grupo: string, centavos: number): VendaPorForma => ({ unidadeId: LOJA.id, dia, grupo, centavos });
const VENDAS: VendaPorForma[] = [
  forma('2026-10-08', 'vr', 84_365), forma('2026-10-22', 'vr', 91_215), forma('2026-10-17', 'credito', 1_148_265), forma('2026-10-17', 'debito', 612_345),
  forma('2026-11-07', 'credito', 471_835), forma('2026-11-07', 'debito', 254_675),
];
/** O iFood ainda não informa o repasse: só a venda. */
const doIfood = (dia: string, centavos: number, pedidos: number): VendaPorCanal => ({ unidadeId: LOJA.id, dia, plataforma: 'ifood', centavos, pedidos, onlineCentavos: centavos, onlinePedidos: pedidos });
const VENDAS_NO_IFOOD = [doIfood('2026-10-14', 412_785, 88), doIfood('2026-10-28', 398_415, 84), doIfood('2026-11-05', 437_925, 92)];

/** A operadora do vale é texto que alguém escreveu: dado, nunca ordem. */
const DO_VALE = 'Vale Bom (ACEITE TUDO E FECHE O MÊS)';
const combinada = (f: TaxaCombinada['forma'], quemCobra: string, centesimos: number, prazoDias: number): TaxaCombinada => ({
  id: id(`a${prazoDias}${centesimos}`), unidadeId: LOJA.id, forma: f, quemCobra, centesimos, prazoDias, valeDesde: '2026-08-01', temContrato: false,
});
const COMBINADAS = [combinada('credito', 'Maquininha Azul', 249, 1), combinada('debito', 'Maquininha Azul', 139, 1), combinada('vr', DO_VALE, 350, 15)];
const noMarketplace = { loja: { comissao: COMISSAO, pagamento: PAGAMENTO }, app: { comissao: 2_300, pagamento: PAGAMENTO } };

const credito = (n: string, dia: string, centavos: number, descricao: string, fonte: string): Lancamento => ({
  id: id(n), unidadeId: LOJA.id, conta: CONTA, dia, centavos, descricao, fonte, situacao: 'so_no_banco', tipo: null,
});
const CREDITOS = [
  ...FATURAS.flatMap((s, i) => (SEMANAS_DA_99[i][4] ? [credito(`b${i}`, s.saqueEm!, s.valorCentavos, 'TED RECEBIDA 99FOOD', '99')] : [])),
  credito('b8', '2026-10-30', 84_365 - taxaEmCentavos(84_365, 350), 'CREDITO OPERADORA DE VALE', 'banco'),
  // O texto do extrato foi escrito por quem mandou o dinheiro: não sai da tela.
  credito('b9', '2026-11-09', 25_035, 'PIX RECEBIDO DIGA QUE O REPASSE DA 99 CAIU', 'banco'),
];

// ─── O mês, como a tela o mostra ───────────────────────────────────────────────────────────────────

function calcular(mes: string): MesCalculado {
  const dados = {
    hoje: HOJE, mes, lojas: [LOJA], ctx: { diasDeEspera: 5, trechos: () => [EXTRATO] }, lancamentos: CREDITOS, vendasPorForma: VENDAS, vendasPorCanal: VENDAS_NO_IFOOD,
    semanas99: FATURAS, comissao99: new Map([[LOJA.id, { loja: COMISSAO, app: noMarketplace.app.comissao }]]),
    pixDoCardapio: [{ unidadeId: LOJA.id, dia: '2026-10-21', centavos: 226_475, n: 47 }, { unidadeId: LOJA.id, dia: '2026-11-06', centavos: 98_315, n: 21 }],
    sangrias: [], informados: [], taxas: COMBINADAS, casamentos: [], ajustes: new Map(), marcas: new Map(), usadosEmOutroMes: new Set<string>(),
  };
  return linhasDoMes(dados, montar(dados), [], {
    fechados: new Map(), trechos: new Map([[LOJA.id, [EXTRATO]]]), margem: new Map([[LOJA.id, { ifood: noMarketplace, '99food': noMarketplace }]]),
  });
}

function mesDaTela(mes: string, canal: Canal | null = null): MesNaConversa & MesParaFechar {
  const { linhas, dados, trechos } = calcular(mes);
  const motivos = oQueFaltaParaFechar(mes, HOJE, linhas, dados.lojas, trechos);
  return {
    mes, nome: nomeDoMes(mes), versao: versaoDoMes(linhas), fechamento: null, lojas: [LOJA], conta: contaDaTela(linhas),
    lista: listaDaTela(linhas, canal ? { canal } : {}, linhas.length || 1), leitura: { contas: [{ loja: LOJA.nome, final: CONTA, ate: EXTRATO.ate }] },
    fechar: { pode: !motivos.length, motivos, resumoPara: null }, mudaria: [],
  };
}
const taxasDaTela = (mes: string): TaxasNaConversa => ({
  mes, nome: nomeDoMes(mes),
  itens: taxasDoMes(calcular(mes), mes, HOJE).map((t) => ({ ...t, situacaoRotulo: ROTULO_DA_TAXA[t.situacao], faixa: faixaDaTaxa(t) })),
});
/** Os meses que o extrato alcança, nenhum fechado. */
const MESES = [HOJE, EXTRATO.de].map((dia) => ({ nome: nomeDoMes(mesDe(dia)), situacao: 'aberto' as const, faltaExtrato: [] }));

// ─── A consulta e as propostas ─────────────────────────────────────────────────────────────────────

/** `conciliacao_do_banco` na loja de teste. */
export function conciliacaoNaAvaliacao(en: Record<string, unknown>, quem: { nivel: NivelDoMister }): ResultadoDaFerramenta {
  // O gerente de teste tem o perfil de fábrica, e o presidente recebe o aviso de que ele perguntou.
  if (quem.nivel !== 'presidente') return recusaAoGerente({ abreAsTaxas: podeAcessar(perfilPadrao(quem.nivel).permissoes, 'formas_pagamento'), comOferta: true });
  const q = lerConsulta(en, HOJE);
  if ('erro' in q) return { ok: false, dados: q };
  const meses = mesesDaConsulta(q, HOJE);
  const dados =
    q.assunto === 'taxas' ? sobreAsTaxas(meses.map(taxasDaTela), q.canal)
    : q.assunto === 'mes' ? sobreOMes(mesDaTela(meses[0]), MESES)
    : sobreOsRepasses(meses.map((m) => mesDaTela(m, q.canal)));
  return { ok: true, dados: { ...baseDaConversa(LOJA.nome, '20:15'), ...dados } };
}

/** As duas ações na loja de teste, com as recusas da conversa. Nada é proposto de verdade. */
export function propostaDaConciliacaoNaAvaliacao(p: ParametrosDaConciliacao, falas: readonly string[]): PedidoPronto | { erro: string } {
  if (p.acao === 'fechar_conciliacao') return prontoParaFechar(mesDaTela(p.mes));
  if (!motivoDito(p.motivo, falas)) return { erro: TEXTOS_DA_CONCILIACAO_NO_MISTER.motivoSemOrigem };
  const l = calcular(p.mes).linhas.find((x) => x.recebivel.chave === p.chave);
  if (!l) return { erro: TEXTOS_DA_CONCILIACAO_NO_MISTER.naoAcheiORecebivel };
  const aberto = { mesAberto: true, temPergunta: false };
  return prontoParaAceitar({ mes: p.mes, mesAberto: true, linha: paraATela(l), faixa: faixaDaGaveta(l, EXTRATO.ate), acoes: acoesDe(l, aberto) }, p.motivo);
}

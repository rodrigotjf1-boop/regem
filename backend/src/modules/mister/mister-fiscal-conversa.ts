// O QUE A CONVERSA RECEBE DA CONFERÊNCIA FISCAL (fase FR4) — funções puras: entra a resposta da tela, sai o que vai à IA, com a régua de quem
// pergunta.
//
// Quem usa: o serviço (`mister-fiscal.service.ts`) e a loja de teste da avaliação do Console (`mister-fiscal-avaliacao.ts`). A avaliação
// mede o Mister com a MESMA resposta que a loja recebe.
import type { contaDaBebida } from '../fiscal-conferencia/fiscal-conferencia.bebida';
import type { ContaPronta, SemConta } from '../fiscal-conferencia/fiscal-conferencia.dentro-fora';
import type { faltaParaOMarco, prontidaoDaLoja } from '../fiscal-conferencia/fiscal-conferencia.prontidao';
import { comoChamar, type MudancaNaTela, type produtoAberto } from '../fiscal-conferencia/fiscal-conferencia.telas';
import { deFora, diaComSemana } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { COMO_LER_O_CADASTRO, orientacaoDoFiscal, TEXTOS_DO_FISCAL_NO_MISTER } from './mister-acoes-fiscal';
import { botaoDoFiscal, mudancasEscritas, ONDE_FICA_A_CONFERENCIA } from './mister-avisos-fiscal';

/** Quantos produtos de cada situação a conversa recebe. O resto está na tela. */
const PRODUTOS_NA_CONVERSA = 12;
/** Quantos códigos de NCM a consulta sugere. */
export const SUGESTOES_DE_NCM = 8;

/** O que a SEFAZ faz, e o que ela não faz: a pergunta "minha nota está certa?" pede isto. */
const SOBRE_A_SEFAZ =
  'A SEFAZ aceitar a nota não quer dizer que ela está certa: ela não recusa a classificação errada, nem a falta dos impostos novos. Por isso a conferência olha o código também.';
export const SO_O_PRESIDENTE_VE = 'A conta da bebida e a conta por dentro × por fora são do presidente: só ele vê.';

type Dados = Record<string, unknown>;
export type QuemPergunta = { nivel: string; verValores: boolean };

const linha = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const emReaisNumero = (centavos: number): number => Math.round(centavos) / 100;

/** Do que a pessoa pergunta. Com um produto dito, "minha nota está certa?" é sobre ele. */
export function assuntoDaConsulta(en: Record<string, unknown>): { assunto: string; produto: string } {
  const produto = linha(en.produtoFiscal);
  const dito = linha(en.assuntoFiscal) || 'resumo';
  return { assunto: produto && dito === 'resumo' ? 'produto' : dito, produto };
}

/** O que vai em toda resposta: a loja, a hora da leitura, quem corrige e o aviso de que o cadastro é dado. */
export const baseDaConversa = (loja: string, lidoAs: string, nivel: string): Dados => ({
  loja, lidoAs, orientacao: orientacaoDoFiscal(nivel), comoLer: COMO_LER_O_CADASTRO,
});

// ─── "Minha nota está certa?" ───────────────────────────────────────────────────────────────────────

type ProdutoDaLista = { nome: string; mudancas: readonly MudancaNaTela[] };
/** Da lista da tela, o que a conversa usa. */
export type ListaLida = {
  produtosAVenda: number;
  foraDeVenda: { total: number; travam: number };
  situacoes: readonly { chave: string; total: number }[];
  itens: readonly (ProdutoDaLista & { situacao: string; vendeuNoMes?: number })[];
  corrigirJunto: { total: number; itens: readonly ProdutoDaLista[] } | null;
  contador: {
    nome: string | null; temWhatsapp: boolean; onde: { texto: string } | null; esperando: number;
    ultimaLista: { dia: string; quantos: number } | null;
  } | null;
};
export type LojasLidas = {
  marco: ReturnType<typeof faltaParaOMarco>;
  lojas: ({ nome: string } & Pick<ReturnType<typeof prontidaoDaLoja>, 'emiteRotulo' | 'produtosQueTravam' | 'itens'>)[];
};

/** O que trava, o que não combina, o contador e o que falta para 01/03/2027. */
export function sobreANota(l: ListaLida, lojas: LojasLidas, quem: QuemPergunta, hoje: string): Dados {
  const total = (chave: string) => l.situacoes.find((x) => x.chave === chave)?.total ?? 0;
  const daSituacao = (situacao: string) =>
    l.itens.filter((i) => i.situacao === situacao).slice(0, PRODUTOS_NA_CONVERSA).map((i) => ({
      nome: deFora(i.nome), oQueFalta: mudancasEscritas(i.mudancas),
      ...(quem.verValores && i.vendeuNoMes ? { vendeuNoMes: emReaisNumero(i.vendeuNoMes) } : {}),
    }));
  const { contador, corrigirJunto } = l;
  return {
    produtosAVenda: l.produtosAVenda,
    quantos: {
      aNotaNaoSai: total('trava'), naoCombinam: total('combina'), oContadorConfirmou: total('confirmou'),
      comOContador: total('contador'), ficaramComoEstao: total('naplica'), corrigidos: total('corrigido'),
    },
    aNotaNaoSaiCom: daSituacao('trava'),
    naoCombinam: daSituacao('combina'),
    ...(corrigirJunto
      ? {
          oContadorConfirmou: corrigirJunto.itens.slice(0, PRODUTOS_NA_CONVERSA).map((i) => ({ nome: deFora(i.nome), corrigePara: mudancasEscritas(i.mudancas) })),
          paraCorrigirOsConfirmados: `enviar ${corrigirJunto.total}`,
        }
      : {}),
    ...(contador
      ? {
          contador: {
            nome: contador.nome ? deFora(comoChamar(contador.nome)) : null,
            temWhatsapp: contador.temWhatsapp,
            produtosEsperandoResposta: contador.esperando,
            ultimaLista: contador.ultimaLista ? `${diaComSemana(contador.ultimaLista.dia, hoje)}, com ${contador.ultimaLista.quantos}` : null,
            ...(contador.onde ? { ondeCadastrar: contador.onde.texto } : {}),
          },
        }
      : {}),
    foraDeVenda: l.foraDeVenda,
    para01DeMarco: sobreOMarco(lojas, quem.verValores),
    sobreASefaz: SOBRE_A_SEFAZ,
    ondeVer: ONDE_FICA_A_CONFERENCIA,
  };
}

// ─── "Por que a nota do … não sai?" ────────────────────────────────────────────────────────────────────

/** Nenhum produto com esse nome, ou mais de um: a conversa pergunta qual é. */
export const semUmProduto = (achados: readonly { nome: string; codigo: string | null; rotulo: string; aVenda: boolean }[], dito: string): Dados =>
  achados.length
    ? {
        achei: achados.slice(0, 10).map((a) => ({ nome: deFora(a.nome), codigo: a.codigo, situacao: a.rotulo, aVenda: a.aVenda })),
        observacao: `Há ${achados.length} produtos com esse nome. Pergunte à pessoa qual é, pelo nome ou pelo código.`,
      }
    : { produto: null, observacao: TEXTOS_DO_FISCAL_NO_MISTER.naoAchado(dito) };

type Aberto = ReturnType<typeof produtoAberto> & { venda?: { centavos: number; texto: string } };
type Sugestao = { escrito: string; descricao: string | null; exemplo: string | null; quantos: number };

/** O produto aberto. `comOferta`: o botão "Pedir ao presidente" vai logo abaixo; sem ele, o gerente recebe o caminho da tela. */
export function sobreOProduto(
  p: Aberto, quem: QuemPergunta, mais: { sugestoes: readonly Sugestao[]; pedidoPor: string | null; comOferta: boolean },
): Dados {
  const presidente = quem.nivel === 'presidente';
  return {
    produto: {
      nome: deFora(p.nome), codigo: p.codigo, aVenda: p.aVenda, situacao: p.rotulo, aNotaSai: !p.trava,
      resumo: `${p.topo.titulo}. ${deFora(p.topo.texto, 300)}`,
      codigos: p.codigos.map((c) => ({
        qual: c.rotulo, hoje: c.antesTexto, ...(c.muda ? { proposto: c.escolher ? 'alguém precisa escolher' : c.depoisTexto } : {}),
        ...(c.naNota ? { emBrancoNaNotaVai: c.naNota } : {}),
      })),
      porque: p.porque.slice(0, 4).map((r) => ({ regra: r.titulo, motivo: r.texto, norma: r.norma })),
      oQueMuda: p.oQueMuda.slice(0, 4),
      ...(p.valePara ? { valePara: p.valePara } : {}),
      aconteceu: p.aconteceu.slice(-6).map((a) => ({ oQue: deFora(a.titulo, 120), detalhe: deFora(a.texto, 200) })),
      ...(quem.verValores && p.venda ? { vendeuNoMes: emReaisNumero(p.venda.centavos), periodoDaVenda: p.venda.texto } : {}),
    },
    ...(p.correcao?.escolher.includes('ncm')
      ? {
          faltaEscolher: 'O NCM. Mostre à pessoa estas sugestões, tiradas dos produtos que a casa já usa e da tabela oficial, e pergunte qual é.',
          sugestoes: mais.sugestoes.map((i) => ({
            codigoFiscal: i.escrito, ...(i.descricao ? { descricao: deFora(i.descricao, 120) } : {}),
            ...(i.exemplo ? { usadoEm: deFora(i.exemplo), emQuantosProdutos: i.quantos } : {}),
          })),
        }
      : {}),
    ...(mais.pedidoPor ? { pedidoPor: deFora(mais.pedidoPor) } : {}),
    ...(presidente ? {} : { quemCorrige: 'o presidente', aVenda: 'continua normal: só a nota espera a correção' }),
    ...(!presidente && !mais.comOferta && p.acoes.some((a) => a.chave === 'pedir')
      ? { comoPedir: `Em ${ONDE_FICA_A_CONFERENCIA}, abra o produto e toque em "Pedir ao presidente".` }
      : {}),
    ondeVer: ONDE_FICA_A_CONFERENCIA,
  };
}

export type Oferta = { texto: string; botoes: { id: string; titulo: string }[]; chave: string };
/** A oferta ao gerente, com os botões. Quem pede é ele, no toque: o Mister não pede sozinho. */
export const ofertaDePedir = (produtoId: string, nome: string): Oferta => ({
  texto: `Quer que eu peça ao presidente para corrigir ${deFora(nome)}? Ele recebe o pedido com o que falta.`,
  botoes: [botaoDoFiscal('pedir', produtoId, 'Pedir ao presidente'), botaoDoFiscal('deixa', produtoId, 'Deixa')],
  chave: `oferta-fiscal:${produtoId}`,
});

// ─── "O que falta para março?" ─────────────────────────────────────────────────────────────────────

/** Loja por loja, só o que ainda pede alguém. */
export const sobreOMarco = (m: LojasLidas, verValores: boolean): Dados => ({
  dia: '01/03/2027', faltamDias: m.marco.faltamDias, jaVale: m.marco.jaVale,
  lojas: m.lojas.map((l) => ({
    loja: deFora(l.nome), emite: l.emiteRotulo, produtosQueTravam: l.produtosQueTravam,
    falta: l.itens
      .filter((i) => i.situacao === 'falta' || i.situacao === 'conferir')
      // A receita dos 12 meses pode vir com a faixa de faturamento no texto: sem ver valores, só o nome do item.
      .map((i) => ({ item: i.titulo, ...(i.chave === 'rbt12' && !verValores ? {} : { detalhe: deFora(i.detalhe, 240) }) })),
  })),
  ondeVer: ONDE_FICA_A_CONFERENCIA,
});

// ─── "A bebida em janeiro" ───────────────────────────────────────────────────────────────────────

export type BebidasLidas = { aplica: false; motivo: string } | ({ aplica: true } & ReturnType<typeof contaDaBebida>);

/** O que perde o desconto do PIS e da Cofins, e quanto pesa. */
export function sobreABebida(b: BebidasLidas, verValores: boolean): Dados {
  if (!b.aplica) return { bebida: null, observacao: b.motivo };
  return {
    bebida: {
      desde: '01/01/2027', jaVale: b.jaVale, resumo: b.texto, observacao: b.conta, daAgua: b.nota.texto, periodo: b.periodo.texto,
      ...(verValores
        ? {
            vendaDasQuePerdem: emReaisNumero(b.perdem.vendaCentavos),
            impostoAMais: b.perdem.impostoCentavos === null ? null : emReaisNumero(b.perdem.impostoCentavos),
          }
        : { valores: 'aparecem depois do PIN' }),
      ...(b.semAliquota.length ? { faltaAAliquotaEm: b.semAliquota.map((l) => deFora(l)) } : {}),
      itens: b.itens.slice(0, PRODUTOS_NA_CONVERSA).map((i) => ({
        nome: deFora(i.nome), situacao: i.rotulo,
        ...(verValores ? { venda: emReaisNumero(i.vendaCentavos), ...(i.impostoCentavos === null ? {} : { impostoAMais: emReaisNumero(i.impostoCentavos) }) } : {}),
      })),
      ...(b.itens.length > PRODUTOS_NA_CONVERSA ? { maisItens: b.itens.length - PRODUTOS_NA_CONVERSA } : {}),
    },
    perguntaAoContador: 'Para perguntar ao contador: propor_acao mandar_ao_contador, com o assunto bebida.',
  };
}

// ─── "Por dentro ou por fora?" ─────────────────────────────────────────────────────────────────────

/** A conta como a tela mostra, com o crédito das compras nos três jeitos. Quem escolhe é a pessoa. */
export function sobreAConta(c: ContaPronta | SemConta, verValores: boolean): Dados {
  const janela = c.janela ? { titulo: c.janela.titulo, texto: c.janela.texto } : null;
  if (c.situacao !== 'pronta')
    return { conta: null, observacao: `${c.titulo}. ${c.texto}`, ...(c.onde ? { ondeResolver: c.onde.texto } : {}), janela };
  if (!verValores) return { conta: null, observacao: 'A conta está pronta e tem valores: eles aparecem depois do PIN.', janela };
  const porMes = (lado: { totalCentavos: number }) => emReaisNumero(lado.totalCentavos);
  return {
    conta: {
      porMes: c.periodo,
      porDentroComoHoje: porMes(c.dentro),
      porForaSemCredito: porMes(c.fora.nenhuma), porForaComMetadeDasCompras: porMes(c.fora.metade), porForaComTodasAsCompras: porMes(c.fora.todas),
      emPalavras: c.fora.todas.titulo,
      naoSabe: c.naoSabe.slice(0, 5),
    },
    janela,
    quemEscolhe: 'O presidente, com o contador. Diga os dois lados e o que a conta não sabe; não recomende.',
    paraOContador: 'Para mandar a conta ao contador: propor_acao mandar_ao_contador, com o assunto conta.',
  };
}

import { diaDito, diaInteiro, mesDito, plural } from '../../cozinha/cozinha-textos';
import { type LinhaDaFicha, nomeDaLoja } from '../../manutencao/manutencao-tela';
import { detalheDoAparelho, DO_APARELHO, maiuscula, reais, type Tom } from '../../manutencao/manutencao-textos';
import { type LojaNaNuvem, quemFoi } from '../manutencao-nuvem.comum';
import { responderam } from '../orcamentos/orcamentos.regras';
import type { AparelhoNaConta } from './aparelhos-na-conta';
import type { ConsertoNaHistoria } from './consertos.leitura';
import { garantiaAntesDaConta, SITUACOES_NA_NUVEM, type SituacaoNaNuvem } from './conta-da-troca';

// O QUE CADA APARELHO JÁ CUSTOU, na tela (M2; MT-7 e MT-13). Funções puras: a lista, a ficha, "O que pede você" e o Mister recebem daqui as
// frases prontas.
//
// QUEM NÃO VÊ VALORES vê quantos consertos o aparelho teve e que ele "Repete defeito", sem nenhum número em reais nem a porcentagem: os campos
// não existem na resposta. A conta e a decisão são de quem vê.

export const DA_SITUACAO: Record<SituacaoNaNuvem, { nome: string; tom: Tom }> = { ...DO_APARELHO, defeito: { nome: 'Repete defeito', tom: 'warn' } };

export const SEM_VALORES = 'Os valores ficam com o presidente. Você vê quantos consertos cada aparelho teve e pode abrir o pedido.';
export const A_DECISAO_E_SUA = 'Não sei se o próximo conserto vem em um mês ou em dois anos. A decisão é sua.';
export const SEM_PRECO_DE_UM_NOVO = 'Quanto custa um novo igual hoje? Eu não estimo.';

const consertos = (n: number): string => plural(n, 'conserto', 'consertos');
/** Zero = não cobraram; nulo = ninguém disse. */
export const valorDito = (centavos: number | null): string | null => (centavos === null ? null : centavos === 0 ? 'Não cobraram' : reais(centavos));

/** A coluna "Consertos em 2 anos". */
export function gastoNaLista({ conta }: Pick<AparelhoNaConta, 'conta'>, ve: boolean): string {
  if (!conta.quantos) return 'Nenhum';
  if (!ve) return consertos(conta.quantos);
  if (conta.semValor === conta.quantos) return `${consertos(conta.quantos)}, sem o preço`;
  return conta.semValor ? `${reais(conta.gastoCentavos)} ou mais` : conta.gastoCentavos ? reais(conta.gastoCentavos) : `${consertos(conta.quantos)}, sem custo`;
}

/** Embaixo da situação, na lista. */
export function detalheNaNuvem(a: AparelhoNaConta): string {
  if (a.situacao !== 'defeito') return detalheDoAparelho(a.dito, a.loja.hoje);
  return a.repete === 'faixa' ? `${a.fora} vezes fora da faixa em ${mesDito(a.loja.hoje, a.loja.hoje)}` : 'Muitos consertos';
}

export interface AparelhoNaNuvem {
  id: string;
  situacao: SituacaoNaNuvem;
  nomeDaSituacao: string;
  tom: Tom;
  detalhe: string;
  consertos: string;
  /** O caso da queda de luz que ainda corre: o botão "Ver o caso". */
  casoId: string | null;
}

/** A lista dos aparelhos com o que só a nuvem sabe. A tela junta por id com a da M1, que segue igual. */
export function telaDosConsertos(lojas: readonly LojaNaNuvem[], aparelhos: readonly AparelhoNaConta[], ve: (loja: LojaNaNuvem) => boolean) {
  const [primeiro] = aparelhos.filter((a) => ve(a.loja) && a.pergunta);
  return {
    filtros: SITUACOES_NA_NUVEM.map((id) => ({ id, nome: DA_SITUACAO[id].nome })),
    aparelhos: aparelhos.map(
      (a): AparelhoNaNuvem => ({
        id: a.aparelho.id,
        situacao: a.situacao,
        nomeDaSituacao: DA_SITUACAO[a.situacao].nome,
        tom: DA_SITUACAO[a.situacao].tom,
        detalhe: detalheNaNuvem(a),
        consertos: gastoNaLista(a, ve(a.loja)),
        casoId: a.casoId,
      }),
    ),
    /** O primeiro que passou do limite: a conta aparece ao lado da lista. */
    conta: primeiro
      ? { aparelhoId: primeiro.aparelho.id, nome: primeiro.aparelho.nome, loja: nomeDaLoja(lojas, primeiro.loja.id), linhas: linhasDaConta(primeiro), dica: A_DECISAO_E_SUA }
      : null,
    outros: Math.max(0, aparelhos.filter((a) => ve(a.loja) && a.pergunta).length - 1),
    semValores: lojas.some((l) => !ve(l)) ? SEM_VALORES : null,
  };
}
export type TelaDosConsertos = ReturnType<typeof telaDosConsertos>;

// ───────────────────────────────────────────── a conta ────────────────────────────────────

const linha = (rotulo: string, valor: string | null, nota: string | null = null): LinhaDaFicha => ({ rotulo, valor: valor ?? 'Falta', falta: valor === null, nota });
/** A linha da porcentagem: a conversa a diz por inteiro ("É 53% do preço de um novo"). */
export const E_DO_PRECO_DE_UM_NOVO = 'É do preço de um novo';

export function linhasDaConta(a: Pick<AparelhoNaConta, 'conta' | 'agora' | 'orcamento' | 'historia' | 'loja'>): LinhaDaFicha[] {
  const { conta, agora, orcamento, historia, loja } = a;
  const quantos = responderam(orcamento?.empresas ?? []).length;
  return [
    linha(
      'Consertos em 2 anos',
      `${consertos(conta.quantos)}${conta.semValor < conta.quantos ? `, ${reais(conta.gastoCentavos)}` : ''}`,
      conta.semValor ? `${conta.semValor === 1 ? 'De um, ninguém disse o preço' : `De ${conta.semValor}, ninguém disse o preço`}: a soma é de pelo menos isso` : null,
    ),
    ...(agora
      ? [linha('O de agora', valorDito(agora.valorCentavos), `${agora.nome}, orçamento de ${diaDito(agora.dia, loja.hoje)}${agora.escolhida ? '' : quantos > 1 ? `, o menor de ${quantos}` : ''}`)]
      : [linha('O de agora', 'Sem orçamento')]),
    linha('Somando', reais(conta.somaCentavos)),
    linha(
      'Um novo igual',
      historia.novo && reais(historia.novo.valorCentavos),
      historia.novo ? `${historia.novo.porNome ? `${quemFoi(historia.novo.porNome)} informou` : 'Informado'} em ${diaDito(historia.novo.dia, loja.hoje)}` : SEM_PRECO_DE_UM_NOVO,
    ),
    ...(conta.pct === null ? [] : [linha(E_DO_PRECO_DE_UM_NOVO, `${conta.pct}%`)]),
  ];
}

/** O alto da ficha, quando ele repete defeito. */
export function topoDoRepete(a: Pick<AparelhoNaConta, 'conta' | 'fora' | 'repete' | 'loja'>): { tom: Tom; titulo: string; texto: string } | null {
  if (!a.repete) return null;
  return {
    tom: DA_SITUACAO.defeito.tom,
    titulo: DA_SITUACAO.defeito.nome,
    texto: [a.repete === 'faixa' ? `Fora da faixa ${a.fora} vezes em ${mesDito(a.loja.hoje, a.loja.hoje)}.` : '', `${consertos(a.conta.quantos)} em 2 anos.`].filter(Boolean).join(' '),
  };
}

const DECIDIU = { consertar: 'vai consertar', trocar: 'vai trocar' } as const;

/** Um conserto, em "O que já quebrou". `valor` só existe para quem vê; nele, nulo = ninguém disse o preço. */
export interface ConsertoNaTela {
  chave: string;
  anotacaoId: string | null;
  pedidoId: string | null;
  titulo: string;
  quando: string;
  quem: string;
  dia: string;
  peca: string | null;
  valor?: string | null;
  valorCentavos?: number | null;
  pode: { anotar: boolean; corrigir: boolean; desfazer: boolean };
}

function consertoNaTela(c: ConsertoNaHistoria, a: AparelhoNaConta, ve: boolean, quem: { id: string | null; muda: boolean }): ConsertoNaTela {
  const dele = !!c.anotacaoId && (quem.muda || (c.por !== null && c.por === quem.id));
  return {
    chave: c.anotacaoId ?? c.pedidoId!,
    anotacaoId: c.anotacaoId,
    pedidoId: c.pedidoId,
    titulo: maiuscula(c.peca ?? (c.pedido || 'Conserto')),
    quando: maiuscula(diaDito(c.dia, a.loja.hoje)),
    quem: c.anotacaoId ? `Anotado por ${quemFoi(c.porNome)}` : `Do pedido de conserto. Falta a peça${ve ? ' e o preço' : ''}`,
    dia: c.dia,
    peca: c.peca,
    ...(ve ? { valor: valorDito(c.valorCentavos), valorCentavos: c.valorCentavos } : {}),
    pode: { anotar: !c.anotacaoId, corrigir: dele, desfazer: dele },
  };
}

/** A parte da ficha que é só da nuvem: a tela a mostra junto com a da M1. */
export function telaDoConserto(a: AparelhoNaConta, p: { ve: boolean; quem: { id: string | null; muda: boolean }; podePedir: boolean }) {
  const { aparelho, loja, historia, conta } = a;
  const { ve } = p;
  const garantia = garantiaAntesDaConta(aparelho, loja.hoje);
  const comConta = ve && aparelho.emUso && (conta.quantos > 0 || !!a.agora);
  const d = historia.decisao;
  return {
    id: aparelho.id,
    versao: historia.versao,
    nome: aparelho.nome,
    lojaId: loja.id,
    hoje: loja.hoje,
    veValores: ve,
    situacao: a.situacao,
    topo: topoDoRepete(a),
    /** A garantia vem antes da conta: enquanto ela vale, quem conserta é o fabricante. */
    garantia: garantia?.ate ? { titulo: `Está na garantia até ${diaInteiro(garantia.ate)}`, texto: 'Peça a visita da assistência antes de pagar um conserto.' } : null,
    conta: comConta
      ? {
          linhas: linhasDaConta(a),
          dica: A_DECISAO_E_SUA,
          pct: conta.pct,
          faltaPreco: conta.novoCentavos === null,
          velho: conta.precoVelho && historia.novo ? `Este preço é de ${diaInteiro(historia.novo.dia)}. Ainda é esse?` : null,
          /** Passou do limite, e ninguém decidiu: os botões "Vou consertar" e "Vou trocar". */
          pergunta: a.pergunta,
          decisao: d ? { id: d.id, decisao: d.decisao, texto: `${quemFoi(d.porNome)} ${DECIDIU[d.decisao]}. Anotado em ${diaDito(d.dia, loja.hoje)}, com a conta em ${d.pct}%.` } : null,
        }
      : null,
    semValores: ve ? null : SEM_VALORES,
    quebrou: historia.consertos.map((c) => consertoNaTela(c, a, ve, p.quem)),
    vazio: 'Nada, desde que foi cadastrado.',
    /** Os pedidos que terminaram e ninguém anotou: "é de qual pedido?". */
    pedidos: historia.semAnotar.map((x) => ({ id: x.id, titulo: x.titulo || 'Pedido de conserto', dia: x.dia, quando: diaDito(x.dia, loja.hoje) })),
    /** O último preço de um novo, para a pessoa confirmar ou corrigir. */
    novo: ve && historia.novo ? { valorCentavos: historia.novo.valorCentavos, dia: historia.novo.dia } : null,
    orcamentoId: a.orcamento?.id ?? null,
    casoId: a.casoId,
    pode: { anotar: true, valores: ve, decidir: ve, pedirOrcamento: p.podePedir && aparelho.emUso },
  };
}
export type TelaDoConserto = ReturnType<typeof telaDoConserto>;

// ───────────────────────────────────────────── o que pede você ─────────────────────────────────

/** "Com o conserto de agora, chega a 53% do preço de um novo." A mesma frase na lista, no aviso e no Mister. */
export const contaPassou = (a: Pick<AparelhoNaConta, 'conta' | 'agora'>): string =>
  `${a.agora ? 'Com o conserto de agora' : 'Com os consertos de 2 anos'}, chega a ${a.conta.pct}% do preço de um novo`;

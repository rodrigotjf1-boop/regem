import { somarDias } from '../../common/data';
import type { RelogioDaLoja } from '../cozinha/cozinha-contas';
import { ehTipoDeEquipamento, minuscula } from '../cozinha/cozinha-contas';
import { comPonto, diaDito, diaInteiro, plural, quandoDito, textoDoPedidoAberto } from '../cozinha/cozinha-textos';
import { nomeCurto } from '../etiqueta-validade/etiqueta-conteudo';
import {
  baseDoRecipiente,
  type EstadoDoServico,
  estadoDoServico,
  type FichaDoAparelho,
  FOLGA_DA_EMPRESA,
  FOLGA_DA_EQUIPE,
  FOLGA_MAXIMA,
  garantiaDe,
  naOrdemDaAgenda,
  oQueFalta,
  prazoQueNaoDa,
  type PrazoQueNaoDa,
  registrosQueValem,
  type ServicoDaAgenda,
  SITUACOES_DO_APARELHO,
  SITUACOES_DO_SERVICO,
  type SituacaoDoAparelho,
  type SituacaoDoServico,
  situacaoDoAparelho,
  somaDoAr,
} from './manutencao-contas';
import type { AjustesDaManutencao, AparelhoLido, ParadaLida, RegistroLido, ServicoLido, ServicoParaAConta, UltimaTarefa } from './manutencao-dados';
import { DIAS_DA_MEDIA, DIAS_DA_TAREFA } from './manutencao-dados';
import { prazosOferecidos, type RegrasDaLoja } from './manutencao-prazos.service';
import {
  A_REGRA_DA_SOMA,
  type AparelhoDito,
  btuDito,
  cadaDito,
  detalheDoAparelho,
  detalheDoServico,
  DO_APARELHO,
  DO_SERVICO,
  faltaDita,
  folgaDita,
  garantiaDita,
  litros,
  maiuscula,
  origemCurta,
  PORQUE_SEM_DATA,
  prazoDito,
  previaDoPrazo,
  reais,
  somaDita,
  textoQueNaoDa,
  type Tom,
  type Topo,
  topoDoAparelho,
  topoDoServico,
} from './manutencao-textos';
import type { Loja } from './manutencao.comum';
import { NOME_DO_TIPO, pedePotencia, serveAoAparelho, servicoDaChave, SERVICOS, TIPOS_DE_APARELHO } from './prazos-sugeridos';

// DOS DADOS PARA A TELA: a agenda, os aparelhos, as gavetas e Tarefas recebem daqui as frases prontas e só desenham. Funções puras: o que cada
// lugar diz da mesma manutenção é sempre a mesma coisa.
//
// O QUE CUSTOU (MT-13): só entra na resposta de quem vê (`veValor`). Para os outros o campo não existe — nem vazio, nem com aviso.

/** A loja vista de agora: o dia é o dela, e os ajustes também. */
export interface LojaDeAgora extends Loja {
  agora: number;
  hoje: string;
  relogio: RelogioDaLoja;
  ajustes: AjustesDaManutencao;
}
/** O nome da loja só aparece para quem vê mais de uma. */
export const nomeDaLoja = (lojas: readonly LojaDeAgora[], id: string): string | null => (lojas.length > 1 ? (lojas.find((l) => l.id === id)?.nome ?? null) : null);

const quemFoi = (nome: string | null): string => nomeCurto(nome) || 'Alguém da equipe';

/** Uma linha da ficha. O que ninguém disse aparece como "Falta", nunca em branco. */
export interface LinhaDaFicha {
  rotulo: string;
  valor: string;
  falta: boolean;
  nota: string | null;
}
const linha = (rotulo: string, valor: string | null, nota: string | null = null): LinhaDaFicha => ({ rotulo, valor: valor ?? 'Falta', falta: valor === null, nota });

// ───────────────────────────────────────────── os aparelhos ─────────────────────────────────

export const fichaDe = (a: AparelhoLido): FichaDoAparelho => ({
  marcaModelo: a.marcaModelo,
  compradoEm: a.compradoEm,
  garantiaMeses: a.garantiaMeses,
  paradoDesde: a.ultimaParada?.tipo === 'parou' ? a.ultimaParada.dia : null,
  pedePotencia: pedePotencia(a.tipo),
  btu: a.btu,
});

export function ditoDe(a: AparelhoLido, hoje: string): AparelhoDito {
  const f = fichaDe(a);
  return { situacao: situacaoDoAparelho(f, hoje), garantia: garantiaDe(f, hoje), falta: oQueFalta(f), paradoDesde: f.paradoDesde };
}

export interface AparelhoNaLista {
  id: string;
  nome: string;
  marca: string;
  loja: string | null;
  lojaId: string;
  garantia: string;
  situacao: SituacaoDoAparelho;
  nomeDaSituacao: string;
  tom: Tom;
  detalhe: string;
}

export function aparelhoNaLista(a: AparelhoLido, loja: LojaDeAgora, lojas: readonly LojaDeAgora[]): AparelhoNaLista {
  const d = ditoDe(a, loja.hoje);
  return {
    id: a.id,
    nome: a.nome,
    marca: a.marcaModelo ?? 'Sem marca',
    loja: nomeDaLoja(lojas, loja.id),
    lojaId: loja.id,
    garantia: garantiaDita(d.garantia),
    situacao: d.situacao,
    nomeDaSituacao: DO_APARELHO[d.situacao].nome,
    tom: DO_APARELHO[d.situacao].tom,
    detalhe: detalheDoAparelho(d, loja.hoje),
  };
}

/** Os tipos que o cadastro oferece. `naCozinha`: os quatro que a cozinha mede. */
export const TIPOS_NA_TELA = TIPOS_DE_APARELHO.map((id) => ({ id, nome: NOME_DO_TIPO[id], pedePotencia: pedePotencia(id), naCozinha: ehTipoDeEquipamento(id) }));

/** Cadastrar aqui um aparelho dos quatro da cozinha, com a rotina das medidas ligada, faz a cozinha passar a medi-lo. A pessoa sabe antes. */
export const ENTRA_NAS_MEDIDAS =
  'A cozinha desta loja mede a temperatura: este aparelho entra nas medidas, e as horas dele ficam em Configurações › Cozinha e alimentos. Se ele não guarda comida, escolha "Outro aparelho".';

const porNome = <T extends { nome: string; id: string }>(l: readonly T[]): T[] => [...l].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || (a.id < b.id ? -1 : 1));

export function telaDosAparelhos(p: { lojas: readonly LojaDeAgora[]; aparelhos: readonly AparelhoLido[]; podeMudar: boolean; comAsMedidas: readonly string[] }) {
  const { lojas, podeMudar } = p;
  const daLoja = (id: string) => lojas.find((l) => l.id === id)!;
  const aparelhos = porNome(p.aparelhos);
  const emUso = aparelhos.filter((a) => a.emUso);
  const noEstado = (s: SituacaoDoAparelho) => SITUACOES_DO_APARELHO.indexOf(s);
  const lista = emUso.map((a) => aparelhoNaLista(a, daLoja(a.lojaId), lojas)).sort((a, b) => noEstado(a.situacao) - noEstado(b.situacao));
  return {
    lojas: lojas.map(({ id, nome }) => ({ id, nome })),
    podeMudar,
    primeiraVez: !aparelhos.length,
    filtros: SITUACOES_DO_APARELHO.map((id) => ({ id, nome: DO_APARELHO[id].nome })),
    aparelhos: lista,
    parados: lista
      .filter((a) => a.situacao === 'parado')
      .map((a) => ({ id: a.id, titulo: `${a.nome} está sem funcionar`, texto: comPonto([a.detalhe, a.loja].filter(Boolean).join(', ')) })),
    foraDeUso: aparelhos.filter((a) => !a.emUso).map((a) => ({ id: a.id, nome: a.nome, loja: nomeDaLoja(lojas, a.lojaId), versao: a.versao })),
    soma: lojas.flatMap((loja) => {
      const doAr = emUso.filter((a) => a.lojaId === loja.id && a.tipo === 'ar');
      const s = somaDoAr(doAr);
      if (!s) return [];
      return [
        {
          lojaId: loja.id,
          titulo: `${loja.nome}: ${s.total ? btuDito(s.total) : 'sem a potência'}`,
          aparelhos: doAr.map((a) => ({ id: a.id, nome: a.nome, potencia: a.btu === null ? 'Falta a potência' : btuDito(a.btu) })),
          ...somaDita(s),
        },
      ];
    }),
    regraDaSoma: A_REGRA_DA_SOMA,
    tipos: TIPOS_NA_TELA,
    /** Só as lojas que medem a temperatura: o aviso aparece antes de cadastrar um aparelho dos quatro da cozinha. */
    entraNasMedidas: p.comAsMedidas.map((lojaId) => ({ lojaId, texto: ENTRA_NAS_MEDIDAS })),
  };
}
export type TelaDosAparelhos = ReturnType<typeof telaDosAparelhos>;

/** O serviço é deste aparelho, ou serve a ele sem dizer qual é (a limpeza geral de todos os ares da loja)? */
export const serveDe = (s: Pick<ServicoLido, 'chave' | 'aparelhoId'>, a: Pick<AparelhoLido, 'id' | 'tipo'>): boolean => {
  if (s.aparelhoId !== null) return s.aparelhoId === a.id;
  const c = servicoDaChave(s.chave);
  return !!c.tipos?.length && serveAoAparelho(c, a.tipo);
};

const FORA_DE_USO: Topo = { tom: 'info', titulo: 'Fora de uso', texto: 'As manutenções dele saíram da agenda, e voltam quando ele voltar. O que foi anotado continua guardado.' };

export function telaDoAparelho(p: {
  loja: LojaDeAgora;
  /** As lojas da empresa, para o presidente escolher a de destino. */
  lojas: readonly { id: string; nome: string }[];
  aparelho: AparelhoLido;
  /** Os que são dele (`serveDe`). */
  servicos: readonly ServicoNaConta[];
  paradas: readonly ParadaLida[];
  /** Desde quando há um pedido de conserto aberto. */
  pedidoDesde: number | null;
  temMedidas: boolean;
  comAsMedidas: boolean;
  podeMudar: boolean;
  presidente: boolean;
}) {
  const { loja, aparelho: a, podeMudar } = p;
  const d = ditoDe(a, loja.hoje);
  const aConserto = [
    d.paradoDesde ? `Sem funcionar desde ${diaDito(d.paradoDesde, loja.hoje)}.` : '',
    a.marcaModelo ? comPonto(`Marca e modelo: ${a.marcaModelo}${a.serie ? `, número de série ${a.serie}` : ''}`) : '',
    d.garantia.ate && d.garantia.situacao !== 'acabou' ? `Na garantia até ${diaInteiro(d.garantia.ate)}: peça a visita da assistência antes de pagar o conserto.` : '',
  ];
  return {
    id: a.id,
    versao: a.versao,
    nome: a.nome,
    tipo: a.tipo,
    nomeDoTipo: NOME_DO_TIPO[a.tipo],
    loja: { id: loja.id, nome: loja.nome },
    emUso: a.emUso,
    /** O dia da loja: "parou" e "voltou" valem até ele. */
    hoje: loja.hoje,
    situacao: d.situacao,
    topo: a.emUso ? topoDoAparelho(d, loja.hoje) : FORA_DE_USO,
    ficha: [
      linha('Marca e modelo', a.marcaModelo),
      ...(a.serie ? [linha('Número de série', a.serie)] : []),
      linha('Comprado em', a.compradoEm && diaInteiro(a.compradoEm)),
      a.compradoEm && a.garantiaMeses === null
        ? linha('Garantia', null, 'Quantos meses? Está na nota ou no manual.')
        : linha('Garantia', garantiaDita(d.garantia), a.garantiaMeses ? plural(a.garantiaMeses, 'mês', 'meses') : null),
      ...(pedePotencia(a.tipo) ? [linha('Potência', a.btu === null ? null : btuDito(a.btu))] : []),
    ],
    etiqueta: a.etiquetaRef,
    oQueVem: naOrdemDaAgenda(p.servicos.map(({ servico: s, estado: e }) => ({ s, e, id: s.id, nome: s.que, proxima: e.proxima }))).map(({ s, e }) => ({
      id: s.id,
      que: s.que,
      proxima: e.proxima ? maiuscula(diaDito(e.proxima, loja.hoje)) : 'Sem data',
      nomeDaSituacao: DO_SERVICO[e.situacao].nome,
      tom: DO_SERVICO[e.situacao].tom,
    })),
    parado: d.paradoDesde !== null,
    paradas: p.paradas.map((x) => ({
      id: x.id,
      titulo: x.tipo === 'parou' ? 'Parou' : 'Voltou a funcionar',
      quando: maiuscula(diaDito(x.dia, loja.hoje)),
      texto: [comPonto(`Anotado por ${quemFoi(x.porNome)}, ${quandoDito(x.em, loja.agora, loja.relogio)}`), x.nota ? comPonto(x.nota) : ''].filter(Boolean).join(' '),
    })),
    conserto: {
      aberto: p.pedidoDesde === null ? null : textoDoPedidoAberto(p.pedidoDesde, loja.agora, loja.relogio),
      pedido: {
        titulo: d.paradoDesde ? `${a.nome}: parou de funcionar` : '',
        descricao: aConserto.filter(Boolean).join('\n'),
        equipamentoRef: a.nome,
        aparelhoId: a.id,
        prioridade: d.paradoDesde ? 'alta' : 'normal',
      },
    },
    pode: { mudar: podeMudar, mudarDeLoja: p.presidente && a.emUso && p.lojas.some((l) => l.id !== loja.id) },
    outrasLojas: p.presidente ? p.lojas.filter((l) => l.id !== loja.id).map(({ id, nome }) => ({ id, nome })) : [],
    /** Só para quem muda: o que a gaveta abre para editar. */
    edicao: podeMudar
      ? {
          nome: a.nome,
          tipo: a.tipo,
          marcaModelo: a.marcaModelo,
          serie: a.serie,
          compradoEm: a.compradoEm,
          garantiaMeses: a.garantiaMeses,
          btu: a.btu,
          etiquetaRef: a.etiquetaRef,
          tipoFixo: p.temMedidas ? 'Este aparelho já tem medidas anotadas na cozinha: o tipo não muda. Se ele virou outra coisa, tire de uso e cadastre outro.' : null,
          entraNasMedidas: p.comAsMedidas ? ENTRA_NAS_MEDIDAS : null,
          tipos: TIPOS_NA_TELA,
        }
      : null,
  };
}
export type TelaDoAparelho = ReturnType<typeof telaDoAparelho>;

// ───────────────────────────────────────────── a agenda ───────────────────────────────────

/** Um serviço com as anotações dele e a conta feita. */
export interface ServicoNaConta {
  servico: ServicoLido;
  registros: readonly RegistroLido[];
  estado: EstadoDoServico<RegistroLido>;
  naoDa: PrazoQueNaoDa | null;
  /** Quanto entra por dia pela venda de fritura; nulo quando não se sabe ou não é o caso. */
  pelaVenda: number | null;
}

type FolgaDaEquipe = Pick<AjustesDaManutencao, 'folgaEquipe'>;
const folgaEscolhida = (s: ServicoParaAConta, ajustes: FolgaDaEquipe): number => (s.empresa ? (s.folga ?? FOLGA_DA_EMPRESA) : ajustes.folgaEquipe || FOLGA_DA_EQUIPE);

/** A mesma para a tela e para o aviso do Mister (`manutencao-para-avisar.service.ts`). */
export const paraAConta = (s: ServicoParaAConta, ajustes: FolgaDaEquipe, pelaVenda: number | null): ServicoDaAgenda => ({
  prazo: s.prazo,
  recipiente: s.quandoEncher ? { cabe: s.cabe, tem: s.tem, temNoDia: s.temNoDia, temEm: s.temEm, porDia: s.porDia ?? pelaVenda } : null,
  ultimaInformada: s.ultimaInformada,
  folga: folgaEscolhida(s, ajustes),
});

export function contar(servico: ServicoLido, registros: readonly RegistroLido[], loja: LojaDeAgora, pelaVenda: number | null): ServicoNaConta {
  const s = paraAConta(servico, loja.ajustes, pelaVenda);
  return { servico, registros, pelaVenda, estado: estadoDoServico(s, registros, loja.hoje), naoDa: prazoQueNaoDa(registrosQueValem(registros), s) };
}

export interface ServicoNaLista {
  id: string;
  nome: string;
  que: string;
  loja: string | null;
  lojaId: string;
  situacao: SituacaoDoServico;
  nomeDaSituacao: string;
  tom: Tom;
  /** "A cada 90 dias", "Quando encher". */
  cada: string;
  origem: string;
  /** "Terça, 02/02"; nula = "Sem data". */
  proxima: string | null;
  /** "Última: 24/10/2026", "Deve encher". */
  ultima: string;
  /** "Faltam 5 dias. Empresa". */
  detalhe: string;
}

export const origemNaLista = (s: ServicoParaAConta, pelaVenda: number | null): string => {
  if (s.quandoEncher) return s.porDia !== null ? 'Pelo que a loja informou' : pelaVenda !== null ? 'Pela venda de fritura' : 'Falta quanto entra por dia';
  return s.origemTexto && s.prazo ? origemCurta(s.origemTexto) : 'Falta dizer o prazo';
};

export function servicoNaLista({ servico: s, estado: e, pelaVenda }: ServicoNaConta, loja: LojaDeAgora, lojas: readonly LojaDeAgora[]): ServicoNaLista {
  return {
    id: s.id,
    nome: s.nome,
    que: s.que,
    loja: nomeDaLoja(lojas, loja.id),
    lojaId: loja.id,
    situacao: e.situacao,
    nomeDaSituacao: DO_SERVICO[e.situacao].nome,
    tom: DO_SERVICO[e.situacao].tom,
    cada: cadaDito(s),
    origem: origemNaLista(s, pelaVenda),
    proxima: e.proxima && maiuscula(diaDito(e.proxima, loja.hoje)),
    ultima: s.quandoEncher && e.proxima ? 'Quando deve encher' : e.ultima ? `Última: ${diaInteiro(e.ultima.dia)}` : 'Ninguém informou a última vez',
    detalhe: detalheDoServico(e, s.empresa),
  };
}

export interface ItemQuePede {
  chave: string;
  titulo: string;
  loja: string | null;
  texto: string;
  /** O que abre: a gaveta da manutenção ou a do aparelho. */
  abre: { que: 'servico' | 'aparelho'; id: string };
}

/** Quantos "O que pede você" mostra antes de "e mais N". */
const PEDEM_ATE = 5;

const quemEh = (s: ServicoLido): string => (s.que ? `${s.nome}: ${minuscula(s.que)}` : s.nome);

/**
 * O que pede alguém, na ordem: o que passou da data, o prazo que não dá, a hora de chamar a empresa, a garantia no fim e o que está sem data.
 * Quem não muda os prazos vê só o que dá para fazer: o que passou da data e o que é da equipe.
 */
export function oQuePede(p: {
  lojas: readonly LojaDeAgora[];
  contas: readonly { conta: ServicoNaConta; loja: LojaDeAgora }[];
  aparelhos: readonly { aparelho: AparelhoLido; loja: LojaDeAgora }[];
  podeMudar: boolean;
}): ItemQuePede[] {
  const contas = naOrdemDaAgenda(p.contas.map((x) => ({ ...x, id: x.conta.servico.id, nome: x.conta.servico.nome, proxima: x.conta.estado.proxima })));
  const item = (c: (typeof contas)[number], texto: string): ItemQuePede => ({ chave: `s-${c.id}`, titulo: quemEh(c.conta.servico), loja: nomeDaLoja(p.lojas, c.loja.id), texto, abre: { que: 'servico', id: c.id } });
  const naoEstaDando = ({ conta }: (typeof contas)[number]) => (conta.naoDa && conta.servico.prazo ? `O prazo de ${minuscula(prazoDito(conta.servico.prazo)).replace(/^a cada /, '')} não está dando.` : '');
  const atrasadas = contas.filter((c) => c.conta.estado.situacao === 'atrasada');
  const pede = atrasadas.map((c) => item(c, [`Era em ${diaDito(c.conta.estado.proxima!, c.loja.hoje)}.`, p.podeMudar ? naoEstaDando(c) : ''].filter(Boolean).join(' ')));
  if (p.podeMudar) pede.push(...contas.filter((c) => c.conta.naoDa && c.conta.estado.situacao !== 'atrasada').map((c) => item(c, naoEstaDando(c))));
  const jaPede = new Set(pede.map((i) => i.abre.id));
  pede.push(
    ...contas
      .filter((c) => c.conta.estado.situacao === 'hora' && !jaPede.has(c.id) && (p.podeMudar || !c.conta.servico.empresa))
      .map((c) => item(c, `${maiuscula(diaDito(c.conta.estado.proxima!, c.loja.hoje))}. ${c.conta.servico.empresa ? 'A empresa leva dias para marcar.' : 'A equipe faz.'}`)),
  );
  if (!p.podeMudar) return pede;
  for (const { aparelho: a, loja } of p.aparelhos) {
    const d = ditoDe(a, loja.hoje);
    if (d.situacao === 'garantia' && d.garantia.ate)
      pede.push({
        chave: `a-${a.id}`,
        titulo: `${a.nome}: a garantia acaba em ${diaDito(d.garantia.ate, loja.hoje)}`,
        loja: nomeDaLoja(p.lojas, loja.id),
        texto: 'Se algo está estranho, peça a visita antes.',
        abre: { que: 'aparelho', id: a.id },
      });
  }
  pede.push(...contas.filter((c) => c.conta.estado.situacao === 'sem' && !jaPede.has(c.id)).map((c) => item(c, PORQUE_SEM_DATA[c.conta.estado.motivo ?? 'sem_prazo'])));
  return pede;
}

/** O alto da agenda, em uma frase. Toda loja tem a sua caixa de gordura: para quem vê mais de uma, o nome vem com a loja. */
export function faixaDaAgenda(contas: readonly { conta: ServicoNaConta; loja: LojaDeAgora }[], lojas: readonly LojaDeAgora[]): Topo {
  const em = (s: SituacaoDoServico) => contas.filter((c) => c.conta.estado.situacao === s);
  const atrasadas = naOrdemDaAgenda(em('atrasada').map((c) => ({ ...c, id: c.conta.servico.id, nome: c.conta.servico.nome, proxima: c.conta.estado.proxima })));
  const naHora = em('hora').length;
  if (atrasadas.length) {
    const nomes = atrasadas.slice(0, 3).map((c) => {
      const loja = nomeDaLoja(lojas, c.loja.id);
      return `${c.nome}${loja ? ` (${loja})` : ''}, ${faltaDita(c.conta.estado.faltam!)}`;
    });
    const mais = atrasadas.length - nomes.length;
    return {
      tom: 'crit',
      titulo: `${plural(atrasadas.length, 'manutenção atrasada', 'manutenções atrasadas')}${naHora ? `, e chegou a hora de mais ${naHora}` : ''}`,
      texto: comPonto(mais ? `${nomes.join('; ')}; e mais ${mais}` : nomes.join('; ')),
    };
  }
  if (naHora) return { tom: 'warn', titulo: `Chegou a hora de ${plural(naHora, 'manutenção', 'manutenções')}`, texto: 'Nada atrasado.' };
  if (contas.length && em('sem').length === contas.length) return { tom: 'info', titulo: 'Nenhuma manutenção com data ainda', texto: 'Falta dizer o prazo ou a última vez.' };
  return { tom: 'ok', titulo: 'Nada atrasado', texto: '' };
}

/** "Todo dia": a última vez que cada tarefa marcada pela loja foi feita. O registro continua em Tarefas. */
export function todoDiaNaTela(feitas: readonly UltimaTarefa[], loja: LojaDeAgora, lojas: readonly LojaDeAgora[]) {
  return feitas.map((t) => {
    const feito = t.em !== null && loja.relogio.dia(t.em) >= somarDias(loja.hoje, -1);
    const quando = t.em === null ? null : `${loja.relogio.dia(t.em) === loja.hoje ? 'hoje, ' : ''}${quandoDito(t.em, loja.agora, loja.relogio)}, por ${quemFoi(t.por)}`;
    return {
      chave: `${loja.id}:${t.nome}`,
      nome: t.nome,
      loja: nomeDaLoja(lojas, loja.id),
      feito,
      nomeDaSituacao: feito ? 'Feito' : 'Não foi feito',
      tom: (feito ? 'ok' : 'warn') as Tom,
      texto: comPonto(quando === null ? `Ninguém marcou como feita nos últimos ${DIAS_DA_TAREFA} dias` : feito ? maiuscula(quando) : `A última vez foi ${quando}`),
    };
  });
}

export function telaDaAgenda(p: {
  lojas: readonly LojaDeAgora[];
  contas: readonly ServicoNaConta[];
  aparelhos: readonly AparelhoLido[];
  /** O que alguém tirou da agenda; vazio para quem não traz de volta. */
  tirados: readonly ServicoLido[];
  todoDia: ReturnType<typeof todoDiaNaTela>;
  podeMudar: boolean;
}) {
  const daLoja = (id: string) => p.lojas.find((l) => l.id === id)!;
  const contas = p.contas.map((conta) => ({ conta, loja: daLoja(conta.servico.lojaId) }));
  const emUso = p.aparelhos.filter((a) => a.emUso).map((aparelho) => ({ aparelho, loja: daLoja(aparelho.lojaId) }));
  const pede = oQuePede({ lojas: p.lojas, contas, aparelhos: emUso, podeMudar: p.podeMudar });
  return {
    lojas: p.lojas.map(({ id, nome }) => ({ id, nome })),
    podeMudar: p.podeMudar,
    /** Nada cadastrado: a tela mostra por onde começar. */
    primeiraVez: !contas.length && !p.aparelhos.length && !p.tirados.length,
    faixa: contas.length ? faixaDaAgenda(contas, p.lojas) : null,
    pede: pede.slice(0, PEDEM_ATE),
    mais: Math.max(0, pede.length - PEDEM_ATE),
    todoDia: p.todoDia,
    filtros: SITUACOES_DO_SERVICO.map((id) => ({ id, nome: DO_SERVICO[id].filtro })),
    servicos: naOrdemDaAgenda(contas.map((c) => ({ ...c, id: c.conta.servico.id, nome: c.conta.servico.nome, proxima: c.conta.estado.proxima }))).map((c) => servicoNaLista(c.conta, c.loja, p.lojas)),
    foraDaAgenda: porNome(p.tirados).map((s) => ({ id: s.id, nome: s.nome, que: s.que, loja: nomeDaLoja(p.lojas, s.lojaId) })),
  };
}
export type TelaDaAgenda = ReturnType<typeof telaDaAgenda>;

// ───────────────────────────────────────────── a gaveta da manutenção ─────────────────────────────

/** O papel que este serviço deixa em Vencimentos. `abrir` nulo = esta pessoa, ou este servidor, não abre de lá. */
export interface PapelNaTela {
  texto: string;
  detalhe: string | null;
  abrir: string | null;
  botao: string | null;
}

/** Até quantos dias atrás a tela já sabe dizer a próxima data. */
const DIAS_NO_DIALOGO = 60;

/** O que o diálogo "Já foi feito?" diz de cada dia que a pessoa pode escolher: quem conta é o servidor, a tela só mostra. */
export function proximaSeFeito(c: ServicoNaConta, loja: LojaDeAgora): Record<string, string> {
  const s = paraAConta(c.servico, loja.ajustes, c.pelaVenda);
  const deAntes = c.estado.ultima;
  const frases: Record<string, string> = {};
  for (let atras = 0; atras < DIAS_NO_DIALOGO; atras++) {
    const dia = somarDias(loja.hoje, -atras);
    if (deAntes && dia < deAntes.dia) {
      frases[dia] = `A data da agenda não muda: a última vez anotada é de ${diaDito(deAntes.dia, loja.hoje)}.`;
      continue;
    }
    const e = estadoDoServico({ ...s, ultimaInformada: null }, [{ id: 'esta', tipo: 'feito', dia, em: loja.agora, desfazId: null }], loja.hoje);
    frases[dia] = e.proxima ? `A próxima fica para ${diaDito(e.proxima, loja.hoje)}.` : `A próxima fica sem data. ${PORQUE_SEM_DATA[e.motivo ?? 'sem_prazo']}`;
  }
  return frases;
}

const NAO_E_LEI = 'É referência, não lei.';

/** O que tem data mas não está na agenda, e o que traz de volta. */
function foraDaAgenda(s: ServicoLido): Topo | null {
  if (!s.emUso) return { tom: 'info', titulo: 'Fora da agenda', texto: 'Não aparece na lista e ninguém é avisado. O que foi anotado continua guardado.' };
  return s.aparelhoEmUso ? null : { tom: 'info', titulo: 'O aparelho está fora de uso', texto: 'Esta manutenção volta para a agenda quando ele voltar.' };
}

export function telaDoServico(p: {
  conta: ServicoNaConta;
  loja: LojaDeAgora;
  papel: PapelNaTela | null;
  /** Os papéis do mesmo tipo, quando a loja guarda mais de um: a pessoa diz qual é o deste serviço. */
  papeis: readonly { id: string; nome: string }[];
  escolhido: string | null;
  pessoa: { id: string | null; nome: string | null };
  podeMudar: boolean;
  veValor: boolean;
}) {
  const { conta, loja, podeMudar, veValor } = p;
  const { servico: s, estado: e, registros } = conta;
  const { hoje } = loja;
  const fora = foraDaAgenda(s);
  const doCatalogo = servicoDaChave(s.chave);
  const falha = doCatalogo.falha;
  const valem = registrosQueValem(registros);
  const custo = (r: RegistroLido): { custou?: string } => (veValor && r.valorCentavos !== null ? { custou: reais(r.valorCentavos) } : {});
  const anotado = (r: RegistroLido): string => `${quemFoi(r.porNome)}, ${quandoDito(r.em, loja.agora, loja.relogio)}`;
  const naoDa = s.prazo && conta.naoDa && falha ? conta.naoDa : null;
  const ultimoPago = veValor ? (valem.filter((r) => r.tipo === 'feito' && r.valorCentavos).sort((a, b) => b.dia.localeCompare(a.dia) || b.em - a.em)[0]?.valorCentavos ?? null) : null;
  const ultima = e.ultima;
  const previa = naoDa?.novo ? previaDoPrazo({ de: s.prazo!, para: naoDa.novo, ultima: ultima?.dia ?? null, ultimoValor: ultimoPago, vez: doCatalogo.vez, hoje }) : null;

  return {
    id: s.id,
    versao: s.versao,
    nome: s.nome,
    que: s.que,
    loja: { id: loja.id, nome: loja.nome },
    aparelhoId: s.aparelhoId,
    /** Fora da agenda, nada se anota: primeiro ela volta (`pode.voltar`). */
    naAgenda: fora === null,
    situacao: e.situacao,
    topo: fora ?? topoDoServico(e, s.empresa, hoje),
    /** MT-4: com duas vezes antes da hora, ele propõe. Quem muda é a pessoa; o ajuste pode deixar em "Só avisar". */
    naoDa: naoDa && !fora
      ? {
          titulo: 'O prazo não está dando',
          texto: textoQueNaoDa(naoDa.dias, falha!),
          novo:
            podeMudar && naoDa.novo && loja.ajustes.prazoCurto === 'propor'
              ? {
                  prazoN: naoDa.novo.n,
                  prazoUnidade: naoDa.novo.u,
                  botao: `Mudar para ${plural(naoDa.novo.n, 'dia', 'dias')}`,
                  previa: { titulo: previa!.titulo, hoje: previa!.hoje, fica: previa!.fica, proxima: previa!.proxima, ...(veValor ? { aMais: previa!.aMais } : {}) },
                }
              : null,
        }
      : null,
    quantoTem: s.quandoEncher ? { linhas: linhasDoRecipiente(conta, loja), dica: doCatalogo.dica } : null,
    prazo: {
      cada: cadaDito(s),
      origem: s.quandoEncher ? origemNaLista(s, conta.pelaVenda) : (s.origemTexto ?? 'Ninguém disse ainda'),
      url: s.origemUrl,
      nota: s.origem === 'referencia' ? NAO_E_LEI : null,
      aviso: folgaDita(e.folga, folgaEscolhida(s, loja.ajustes), s),
    },
    ultima: ultima
      ? {
          quando: maiuscula(diaDito(ultima.dia, hoje)),
          quem: ultima.registro ? (ultima.registro.quemFez ?? quemFoi(ultima.registro.porNome)) : 'Dito no cadastro, sem anotação',
          foto: ultima.registro?.fotoRef ?? null,
          ...(ultima.registro ? custo(ultima.registro) : {}),
        }
      : null,
    papel: p.papel,
    antes: registros
      .filter((r) => r.tipo !== 'desfez')
      .map((r) => {
        const desfez = registros.find((x) => x.tipo === 'desfez' && x.desfazId === r.id);
        return {
          id: r.id,
          titulo: r.tipo === 'feito' ? 'Feito' : maiuscula(falha ?? 'deu problema'),
          quando: maiuscula(diaDito(r.dia, hoje)),
          texto: [r.quemFez && r.quemFez !== r.porNome ? comPonto(r.quemFez) : '', r.nota ? comPonto(r.nota) : '', comPonto(`Anotado por ${anotado(r)}`)].filter(Boolean).join(' '),
          foto: r.fotoRef,
          ...custo(r),
          desfeita: desfez ? comPonto(`Desfeita por ${anotado(desfez)}${desfez.nota ? `: ${desfez.nota}` : ''}`) : null,
          podeDesfazer: !desfez && !fora && (podeMudar || (r.por !== null && r.por === p.pessoa.id)),
        };
      }),
    pode: { mudar: podeMudar && !fora, voltar: podeMudar && !s.emUso && s.aparelhoEmUso },
    falha: falha && !s.quandoEncher ? { botao: `${maiuscula(falha)} antes da hora`, titulo: `${maiuscula(falha)} antes da hora?`, max: hoje } : null,
    feito: {
      /** Em dia, o botão deixa de ser o principal. */
      principal: e.situacao !== 'dia',
      max: hoje,
      foto: doCatalogo.foto,
      papel: s.papelTipo ? 'O papel se guarda em Vencimentos. Sem ele, a agenda anda, mas o fiscal não tem o que ver.' : null,
      quem: s.empresa ? s.empresaNome : p.pessoa.nome,
      /** Quem marca pode escrever quanto custou, mesmo sem ver depois. A equipe da casa não cobra. */
      custa: s.empresa,
      frases: proximaSeFeito(conta, loja),
    },
    /** Só para quem muda: o que o formulário abre para editar. */
    edicao: podeMudar
      ? {
          lojaId: loja.id,
          chave: s.chave,
          aparelhoId: s.aparelhoId,
          nome: s.nome,
          que: s.que,
          origem: s.origem,
          prazoN: s.prazo?.n ?? null,
          prazoUnidade: s.prazo?.u ?? null,
          empresa: s.empresa,
          empresaNome: s.empresaNome,
          folga: s.folga,
          ultimaEm: s.ultimaInformada,
          quandoEncher: s.quandoEncher,
          cabe: s.cabe,
          tem: s.tem,
          porDia: s.porDia,
          papelId: p.escolhido,
          papeis: p.papeis,
        }
      : null,
  };
}
export type TelaDoServico = ReturnType<typeof telaDoServico>;

function linhasDoRecipiente({ servico: s, estado: e, pelaVenda }: ServicoNaConta, loja: LojaDeAgora): LinhaDaFicha[] {
  const base = baseDoRecipiente(
    { cabe: s.cabe, tem: s.tem, temNoDia: s.temNoDia, temEm: s.temEm, porDia: null },
    e.ultima ? { dia: e.ultima.dia, em: e.ultima.registro?.em ?? 0 } : null,
  );
  const tem = !base ? null : s.cabe === null ? litros(base.tem) : `${litros(base.tem).replace(/ litros?$/, '')} de ${litros(s.cabe)}`;
  const visto = base && `${base.coleta ? 'Esvaziado' : 'Visto'} em ${diaDito(base.dia, loja.hoje)}`;
  const porDia = s.porDia ?? pelaVenda;
  return [
    linha('Guardado', tem, visto),
    linha('Entra por dia', porDia === null ? null : litros(porDia), porDia === null ? null : s.porDia !== null ? 'Informado pela loja' : `Pela venda de fritura dos últimos ${DIAS_DA_MEDIA} dias`),
    ...(e.proxima && e.faltam !== null ? [linha('Deve encher', maiuscula(diaDito(e.proxima, loja.hoje)), maiuscula(faltaDita(e.faltam)))] : []),
  ];
}

// ───────────────────────────────────────────── o formulário ────────────────────────────────

/** O que o formulário oferece: onde (a loja ou um aparelho), o serviço, e os prazos sugeridos para ele, cada um com a origem. */
export function telaDasOpcoes(p: { loja: LojaDeAgora; lojas: readonly LojaDeAgora[]; aparelhos: readonly AparelhoLido[]; servicos: readonly ServicoLido[]; regras: RegrasDaLoja; pelaVenda: number | null }) {
  const jaTem = (aparelhoId: string, chave: string) => chave !== 'outro' && p.servicos.some((s) => s.aparelhoId === aparelhoId && s.chave === chave);
  return {
    loja: { id: p.loja.id, nome: p.loja.nome },
    lojas: p.lojas.map(({ id, nome }) => ({ id, nome })),
    hoje: p.loja.hoje,
    onde: [
      { aparelhoId: null as string | null, nome: 'Da loja, sem um aparelho da lista', servicos: SERVICOS.filter((c) => serveAoAparelho(c, null)).map((c) => c.chave) },
      ...porNome(p.aparelhos.filter((a) => a.emUso)).map((a) => ({
        aparelhoId: a.id as string | null,
        nome: a.nome,
        servicos: SERVICOS.filter((c) => serveAoAparelho(c, a.tipo) && !jaTem(a.id, c.chave)).map((c) => c.chave),
      })),
    ],
    servicos: SERVICOS.map((c) => ({
      chave: c.chave,
      que: c.que || 'Outro serviço',
      /** O nome na agenda quando não é de um aparelho; a pessoa pode mudar. */
      nome: c.nome ?? '',
      /** O serviço que não está na lista: a pessoa escreve o que é. */
      escreve: !c.que,
      empresa: c.empresa,
      folga: c.folga ?? FOLGA_DA_EMPRESA,
      quandoEncher: c.quandoEncher,
      dica: c.dica,
      prazos: prazosOferecidos(c, p.regras).map((o) => ({
        origem: o.origem,
        prazoN: o.prazo.n,
        prazoUnidade: o.prazo.u,
        nome: prazoDito(o.prazo),
        texto: o.texto,
        url: o.url,
        nota: o.origem === 'referencia' ? NAO_E_LEI : null,
      })),
      semRegra: c.regra ? p.regras(c.regra).porque : null,
    })),
    folgaDaEquipe: p.loja.ajustes.folgaEquipe,
    folgaMaxima: FOLGA_MAXIMA,
    /** Quanto entra por dia pela venda de fritura; nulo = a loja não marcou os produtos, e a pessoa diz. */
    porDiaPelaVenda: p.pelaVenda === null ? null : litros(p.pelaVenda),
  };
}
export type TelaDasOpcoes = ReturnType<typeof telaDasOpcoes>;

// ───────────────────────────────────────────── em Tarefas ──────────────────────────────────

/** O que a equipe vê em Tarefas: só o que chegou a hora ou passou dela, na loja que ligou o lembrete. */
export function telaDoTurno(lojas: readonly LojaDeAgora[], contas: readonly ServicoNaConta[]) {
  const daLoja = (id: string) => lojas.find((l) => l.id === id)!;
  const pedem = contas.filter((c) => (c.estado.situacao === 'atrasada' || c.estado.situacao === 'hora') && daLoja(c.servico.lojaId).ajustes.lembrar);
  return {
    itens: naOrdemDaAgenda(pedem.map((c) => ({ c, id: c.servico.id, nome: c.servico.nome, proxima: c.estado.proxima }))).map(({ c }) => servicoNaLista(c, daLoja(c.servico.lojaId), lojas)),
  };
}
export type TelaDoTurno = ReturnType<typeof telaDoTurno>;

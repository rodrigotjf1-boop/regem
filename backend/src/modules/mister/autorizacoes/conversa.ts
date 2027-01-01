import { ehDia } from '../../../common/regras-escala';
import { ditoNaFerramenta } from '../../cardapio/robo-pedido';
import { diaBr } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import { daPessoa, deFora } from '../../governo/governo.textos';
import { limpo } from '../../manutencao-nuvem/mister/na-conversa';
import { ASSUNTOS_DAS_AUTORIZACOES, ATOS_DA_AUTORIZACAO, type AssuntoDasAutorizacoes, type AtoDaAutorizacao } from '../mister-autorizacoes-ferramentas';
import type { TipoDasAutorizacoes } from './aviso';
import { CATALOGO, DIAS, ehDias, ehTipo, emReais, oLimite as limiteEscrito, ondeVale, POR_DITO, type LojaDita, type Tipo, tiposDaInstalacao } from './catalogo';
import { diaDito, diasEntre, estaViva, PORQUES, type Porque } from './contas';
import { lojasDela, type Autorizacao } from './leitura';
import type { LinhaSozinha } from './sozinho';
import type { TelaDoSozinho } from './sozinho.service';
import type { GavetaDaAutorizacao, LinhaDaLista, UsoNaTela } from './tela';
import type { ItemQuePede, TelaDasAutorizacoes, TelaDeDar } from './tela.service';
import { linhaDoUso, ONDE_FICAM } from './toques';

// AS AUTORIZAÇÕES NA CONVERSA (AG12, fase SQ3): o que a IA perguntou, e o que ela recebe. Funções puras, sobre o que a tela já diz: quem lê e faz é
// `conversa.service.ts`, e a avaliação usa as mesmas com dados inventados. Campo vazio é "não disse" (V134).

type Dados = Record<string, unknown>;

export const TEXTOS_DA_CONVERSA = {
  indisponivel: 'As autorizações ainda não estão disponíveis neste servidor.',
  naoLi: 'Não consegui ler as autorizações agora. Nada mudou nelas.',
  naoConfirmado: `Não consegui confirmar se isto foi feito. Confira em ${ONDE_FICAM}: por lá também dá para parar.`,
  soPresidente: 'Quem autoriza é o presidente.',
  daEmpresa: 'Esta é da empresa inteira, e quem cuida dela é o presidente.',
  nenhumaDessas: 'Não há nenhuma dessas nas lojas desta pessoa. Você pergunta toda vez.',
  nadaNoDia: 'Nada foi feito sem perguntar nesse dia.',
  faltaPin: 'Falta criar o PIN de aprovação, em Mister › Pessoas: sem ele, ninguém assina.',
  semCodigo: 'Falta dizer qual delas não era para fazer. Veja em ver_autorizacoes (fez) e mande o código.',
  codigoErrado: 'Não achei esse uso nos últimos 30 dias. Veja de novo em ver_autorizacoes (fez).',
  semProxima: 'Essa não tem uma próxima vez marcada: ela só age quando o fato acontece. O que dá é parar.',
  semOferta: 'Não há oferta sua nem pedido de gerente esperando resposta. Nada mudou.',
  enquantoIsso: 'Enquanto isso, a cada pedido sem quem leve a tempo, você manda a proposta com o preço e a hora, e a pessoa aprova com o PIN. Não anote isto como se já valesse.',
  aindaNaoVale: 'A frase inteira e o link da página do PIN vão logo depois da sua resposta. Ainda não vale: só depois do PIN.',
  voltaAPerguntar: 'Daqui para a frente, você pergunta antes de cada uma. Para valer de novo, só com o PIN do presidente.',
  ajustesOnde: `${ONDE_FICAM}, em "O que já sai sozinho"`,
  avisosContinuam: 'Os avisos continuam chegando. Para calar os avisos, a pessoa escreve PARAR AVISOS.',
} as const;

// ── o que a pessoa pediu ──

const asOpcoes = (tipos: readonly Tipo[]): string => tipos.map((t) => `"${CATALOGO[t].nome}"`).join(', ');
export const faltaDizerQual = (tipos: readonly Tipo[]): string => `Falta dizer qual: ${asOpcoes(tipos)}.`;
const tipoErrado = (): string => `Isto não se autoriza. Só existem: ${asOpcoes(tiposDaInstalacao())}.`;
const aQual = (dito: string): Tipo | null => tiposDaInstalacao().find((t) => t === dito) ?? null;
/** "3, 5 ou 10". */
const emLista = (ns: readonly (string | number)[]): string => (ns.length === 1 ? String(ns[0]) : `${ns.slice(0, -1).join(', ')} ou ${ns[ns.length - 1]}`);

export interface PerguntaDasAutorizacoes {
  sobre: AssuntoDasAutorizacoes;
  tipo: Tipo | null;
  dia: string | null;
}
/** O dia dito é sempre sobre o que ele fez. */
export function lerPergunta(en: Dados): PerguntaDasAutorizacoes | { erro: string } {
  const dia = ditoNaFerramenta(en.diaDoUso);
  const sobre = dia ? 'fez' : ditoNaFerramenta(en.sobreAutorizacoes) || 'valendo';
  const dito = ditoNaFerramenta(en.qualAutorizacao), tipo = aQual(dito);
  if (!(ASSUNTOS_DAS_AUTORIZACOES as readonly string[]).includes(sobre)) return { erro: `Escolha um destes: ${ASSUNTOS_DAS_AUTORIZACOES.join(', ')}.` };
  if (dito && !tipo) return { erro: tipoErrado() };
  if (dia && !ehDia(dia)) return { erro: 'Diga o dia em AAAA-MM-DD.' };
  return { sobre: sobre as AssuntoDasAutorizacoes, tipo, dia: dia || null };
}

export interface AtoPedido {
  ato: AtoDaAutorizacao;
  tipo: Tipo | null;
  limite?: number;
  /** Em centavos. */
  valor?: number;
  dias?: number;
  /** As primeiras letras do uso. */
  uso: string | null;
  porque: Porque | null;
  motivo: string | null;
}
/** Nulo: não dá para ler. Indefinido: a pessoa não disse (a IA preenche com vazio ou zero). */
function numeroDito(v: unknown): number | null | undefined {
  const t = ditoNaFerramenta(v);
  const n = Number(t);
  if (!t || n === 0) return undefined;
  return Number.isFinite(n) && n > 0 ? n : null;
}
export function lerAto(en: Dados): AtoPedido | { erro: string } {
  const ato = ditoNaFerramenta(en.atoDaAutorizacao);
  const dito = ditoNaFerramenta(en.qualAutorizacao), tipo = aQual(dito);
  const porque = ditoNaFerramenta(en.porqueNao);
  const uso = ditoNaFerramenta(en.qualUso).toLowerCase();
  const [limite, reais, dias] = [numeroDito(en.vezes), numeroDito(en.valorDeCada), numeroDito(en.porDias)];
  if (!(ATOS_DA_AUTORIZACAO as readonly string[]).includes(ato)) return { erro: `Escolha um destes: ${ATOS_DA_AUTORIZACAO.join(', ')}.` };
  if (dito && !tipo) return { erro: tipoErrado() };
  if (porque && !PORQUES.includes(porque as Porque)) return { erro: `O porquê é um destes: ${PORQUES.join(', ')}.` };
  if (uso && !/^[0-9a-f]{8}$/.test(uso)) return { erro: TEXTOS_DA_CONVERSA.codigoErrado };
  if (limite === null || reais === null || dias === null) return { erro: 'Diga as vezes, o valor e os dias em número.' };
  return {
    ato: ato as AtoDaAutorizacao, tipo, limite, valor: reais === undefined ? undefined : Math.round(reais * 100), dias, uso: uso || null,
    porque: (porque || null) as Porque | null, motivo: daPessoa(ditoNaFerramenta(en.motivo), 300) || null,
  };
}

/** O que a pessoa disse e não está entre as opções: a recusa traz as opções, e ela escolhe. */
export function foraDaLista(tipo: Tipo, p: Pick<AtoPedido, 'limite' | 'valor' | 'dias'>): string | null {
  const t = CATALOGO[tipo];
  if (p.limite !== undefined && !t.limites.includes(p.limite)) return `O limite de "${t.nome}" é ${emLista(t.limites.map((n) => limiteEscrito(tipo, n)))} por ${POR_DITO[t.por]}.`;
  if (p.valor !== undefined && !t.valores) return `"${t.nome}" não tem valor em reais: o limite é só de quantas vezes.`;
  if (p.valor !== undefined && !t.valores!.includes(p.valor)) return `Cada um pode ir até ${emLista(t.valores!.map(emReais))}.`;
  if (p.dias !== undefined && !ehDias(p.dias)) return `Uma autorização vale por ${emLista(DIAS)} dias.`;
  return null;
}

// ── o que volta para a IA ──

const CODIGO = 8;
export const codigoDoUso = (usoId: string): string => usoId.slice(0, CODIGO);
const usoNaConversa = (u: UsoNaTela): Dados => ({ codigo: codigoDoUso(u.usoId), oQue: linhaDoUso(u), como: u.dito, daParaMarcarQueNaoEra: u.podeNaoEra });

const oLimite = (x: Pick<LinhaDaLista, 'limite' | 'cada'>): string => `${x.limite}${x.cada ? `, ${x.cada.charAt(0).toLowerCase()}${x.cada.slice(1)}` : ''}`;
const linhaNaConversa = (x: LinhaDaLista): Dados => ({ autorizacao: x.tipo, nome: x.nome, onde: x.onde, limite: oLimite(x), usou: x.usou, quando: `${x.ate.titulo}, ${x.ate.dia}`, situacao: x.situacaoDita });

/** O que a pessoa pode responder a cada item, pelo nome do ato. O do gerente não tem resposta: está com o presidente. */
const COMO_RESPONDER: Readonly<Record<ItemQuePede['qual'], string>> = {
  sozinha: 'autorizar, com o PIN, para voltar', proxima: 'nao_desta_vez, ou parar', acaba: 'renovar, com o PIN', pedido: 'autorizar, com o PIN, ou agora_nao', oferta: 'autorizar, com o PIN; agora_nao ou nao_oferecer_mais',
};
const esperando = (x: ItemQuePede): Dados => limpo({ oQue: x.nome, texto: x.texto, autorizacao: x.tipo, resposta: x.acao ? COMO_RESPONDER[x.qual] : null });
const LINHAS = 15;

export function oQueVale(t: Pick<TelaDasAutorizacoes, 'nivel' | 'lista' | 'pede' | 'fez' | 'semPin' | 'pedir'>): Dados {
  const vivas = t.lista.filter((x) => estaViva(x.situacao));
  return limpo({
    quantasValem: vivas.length, valendo: vivas.slice(0, LINHAS).map(linhaNaConversa), naoValemMais: t.lista.filter((x) => !estaViva(x.situacao)).slice(0, LINHAS).map(linhaNaConversa),
    esperandoResposta: t.pede.slice(0, LINHAS).map(esperando), hoje: t.fez.linhas.length, antes: t.fez.resumo, podePedirAoPresidente: t.pedir.map((p) => `${p.nome}, ${ondeVale(p.lojas)}`),
    nota: vivas.length ? null : 'Nenhuma está valendo: você pergunta toda vez.', faltaPin: t.semPin ? TEXTOS_DA_CONVERSA.faltaPin : null,
  });
}
/** Uma só, com a frase que foi assinada. */
export const aGavetaNaConversa = (g: GavetaDaAutorizacao): Dados =>
  limpo({
    ...linhaNaConversa(g), comoEsta: `${g.topo.titulo}. ${g.topo.texto}`, aconteceu: g.aconteceu?.texto, fraseAssinada: g.assinou.frase, continuaComAPessoa: g.assinou.fica, quemAssinou: g.assinou.quem,
    quantas: g.usos.map((u) => `${u.rotulo}: ${u.valor}`), proximaVez: g.proxima?.texto, repare: g.repare?.texto, naoEraParaFazer: g.naoEra ? `${g.naoEra.texto} ${g.naoEra.dica}` : null, parouEm: g.parouEm,
    oQueConfereAntes: g.confere, ultimasVezes: g.ultimas.map(usoNaConversa),
  });

const DIAS_PARA_TRAS = 90;
export function oQueFez(usos: readonly UsoNaTela[], dia: string, hoje: string, tipo: Tipo | null, resumo: string | null): Dados {
  const dele = tipo ? usos.filter((u) => u.tipo === tipo) : usos;
  const longe = diasEntre(dia, hoje) > DIAS_PARA_TRAS;
  return limpo({
    dia: `${diaDito(dia, hoje)}, ${diaBr(dia)}`, quantas: longe ? null : dele.length, fez: dele.slice(0, LINHAS).map(usoNaConversa), mais: dele.length > LINHAS ? `E mais ${dele.length - LINHAS}, em ${ONDE_FICAM}.` : null,
    outrosDias: dia === hoje ? resumo : null, nota: longe ? `Por aqui dá para ver até ${DIAS_PARA_TRAS} dias atrás.` : dele.length ? null : TEXTOS_DA_CONVERSA.nadaNoDia,
  });
}

const ajusteNaConversa = (x: LinhaSozinha): Dados =>
  limpo({
    nome: x.nome, faz: x.faz, limite: x.regra, ligado: x.ligado, noMes: x.conta === 'contado' ? x.mes : x.conta === 'nao' ? 'ninguém registra quantas' : 'não deu para contar agora', hoje: x.hoje,
    limiteDeHoje: x.de, limiteChegou: x.cheio ? `${x.cheio.titulo}. ${x.cheio.texto}` : null, voltouAosClientesReais: x.centavos === null ? null : x.centavos / 100, ondeMuda: x.onde,
  });
export const oQueSaiPorAjuste = (t: Pick<TelaDoSozinho, 'linhas' | 'mes' | 'boleto'>): Dados =>
  limpo({
    mes: t.mes, saiPorAjusteDaLoja: t.linhas.map(ajusteNaConversa), boletosPelaFrase: t.boleto ? { vezes: t.boleto.vezes, reais: t.boleto.centavos / 100 } : null,
    nota: 'Isto é ajuste da loja, não autorização: "para tudo" não mexe aqui. Cada um muda na tela dele.',
  });

const SITUACAO_DA_OPCAO = { livre: 'dá para autorizar', ja_vale: 'já vale', sem_ligacao: 'falta a ligação' } as const;
export function oQueDaParaAutorizar(d: TelaDeDar, tipo: Tipo | null): Dados {
  const quais = tipo ? d.opcoes.filter((o) => o.tipo === tipo) : d.opcoes;
  return limpo({
    daParaAutorizar: quais.map((o) =>
      limpo({
        autorizacao: o.tipo, nome: o.nome, situacao: SITUACAO_DA_OPCAO[o.situacao], nota: o.nota, onde: o.lojas.map((l) => l.nome), limites: `${emLista(o.limites.map((n) => limiteEscrito(o.tipo, n)))} por ${o.por}`,
        ateQuantoCadaUmReais: o.valores.map((v) => v / 100), sePessoaNaoDisser: `até ${limiteEscrito(o.tipo, o.deInicio.limite)} por ${o.por}${o.deInicio.valor ? `, de até ${emReais(o.deInicio.valor)} cada` : ''}, por ${o.deInicio.dias} dias`,
        seErrar: o.volta, ...(tipo ? { confereAntes: o.confere, paraSozinha: o.paraSozinha, avisaAntes: o.avisaAntes } : {}),
      }),
    ),
    porDias: emLista(d.dias), quemAssina: d.nivel === 'presidente' ? 'a própria pessoa, com o PIN, na página do Regem' : 'o presidente; o gerente só pede', contaDepois: d.contaDepois,
    // A que ainda espera o portão não é opção: ela está entre as que ainda não dão.
    ...(tipo && (quais.length || !CATALOGO[tipo].soDepoisDaProva) ? {} : { aindaNao: `${d.aindaNao.linhas.map((x) => `${x.nome} (${x.como.charAt(0).toLowerCase()}${x.como.slice(1)})`).join('; ')}. ${d.aindaNao.texto} ${d.aindaNao.dica}`, ninguemAutoriza: d.nunca }),
    faltaPin: d.semPin ? TEXTOS_DA_CONVERSA.faltaPin : null,
  });
}

/** "Religar o produto que voltou, na Loja Centro", com as lojas que esta pessoa vê. */
export function nomeEOnde(a: Pick<Autorizacao, 'tipo' | 'lojas' | 'fora'>, minhas: readonly LojaDita[]): string {
  const dela = (ls: readonly LojaDita[]) => ls.filter((l) => minhas.some((m) => m.id === l.id));
  const valem = dela(lojasDela(a));
  return `${CATALOGO[a.tipo].nome}, ${ondeVale(valem.length ? valem : dela(a.lojas))}`;
}

/** Depois do "para tudo". `continuam` nula: não deu para ler os ajustes, e ele não chuta. */
export const depoisDeParar = (parou: readonly string[] | null, continuam: readonly string[] | null, aindaValem: readonly string[] = []): Dados =>
  limpo({
    parou, quantas: parou?.length, daquiParaAFrente: parou?.length ? TEXTOS_DA_CONVERSA.voltaAPerguntar : 'Nada estava valendo: você já pergunta toda vez.', continuamValendoNasOutrasLojas: aindaValem,
    continuamPorSeremAjusteDaLoja: continuam, seNaoLeuOsAjustes: continuam ? null : 'Não deu para ler os ajustes agora: diga só que eles continuam.', ondeEstaoOsAjustes: TEXTOS_DA_CONVERSA.ajustesOnde,
    avisos: TEXTOS_DA_CONVERSA.avisosContinuam,
  });

// ── o aviso que a pessoa acabou de receber ──

const COMO_SE_RESOLVE: Readonly<Record<TipoDasAutorizacoes, string>> = {
  autorizacao_oferta: 'Se ela quer, mexer_na_autorizacao com autorizar; se não quer, agora_nao, ou nao_oferecer_mais.',
  autorizacao_vespera: 'Se ela não quer desta vez, mexer_na_autorizacao com nao_desta_vez; se está certo, não há nada a fazer.',
  autorizacao_acabando: 'Se ela quer, mexer_na_autorizacao com renovar; para deixar acabar, não há nada a fazer.',
  autorizacao_pedido: 'Se ela concorda, mexer_na_autorizacao com autorizar; se não, agora_nao.',
  autorizacao_parou: 'Para voltar, só com o PIN: mexer_na_autorizacao com autorizar. Senão, não há nada a fazer.',
  autorizacao_recado: 'Não há nada a fazer: só vale o registro do Regem.',
};
/** Ele não conseguiu avisar antes: escrever "pode" não libera. */
const SO_PELO_BOTAO = 'Por escrito não libera: diga para tocar em "Pode pedir", na mensagem ou em Mister › Para você. Se ela não quer, mexer_na_autorizacao com nao_desta_vez.';
export const linhaDaAutorizacao = (a: { tipo: string; titulo: string; dados?: { fase?: unknown; tipo?: unknown } | null }): string =>
  `Aviso que você mandou a esta pessoa e continua aberto no Regem: "${deFora(a.titulo, 160)}". ${
    a.tipo === 'autorizacao_vespera' && a.dados?.fase === 'pergunta' ? SO_PELO_BOTAO : `${COMO_SE_RESOLVE[a.tipo as TipoDasAutorizacoes] ?? ''}${ehTipo(a.dados?.tipo) ? ` qualAutorizacao: ${a.dados!.tipo}.` : ''}`
  }`;

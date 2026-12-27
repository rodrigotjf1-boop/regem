// O MÊS DEPOIS DO ENVIO, EM PALAVRAS: as faixas do alto, o topo da gaveta de cada parte, o link de cada pessoa e o que pede alguém. Funções puras, sobre a
// conta de `pacote.recebimento.ts`. O nome de quem recebe não diz se é "a" ou "o": as frases não precisam disso.
import { dataNoFuso } from '../../common/data';
import type { RecadoGuardado } from './pacote-recados.service';
import { porque, type Faixa } from './pacote.composicao';
import type { Falta } from './pacote.fatos';
import { PARTES, type ParteId, type Situacao } from './pacote.partes';
import { textoDaCobranca } from './pacote.recados';
import { situacaoDoLink, type Envio, type Mudou, type QuemRecebeu, type SituacaoDoLink } from './pacote.recebimento';
import { comoChamarCada, diaEscrito, mesEscrito, noMeio, nomes, quandoFoi, soONome } from './pacote.textos';

export const noDia = (em: Date, hoje: string): string => diaEscrito(dataNoFuso(em), hoje);

// ─── O que mudou ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const MUDOU: Readonly<Record<ParteId, string>> = {
  emitidas: 'As notas emitidas mudaram', compra: 'As notas de compra mudaram', vendas: 'As vendas mudaram', bebida: 'A bebida de revenda mudou', estoque: 'A contagem mudou',
  areceber: 'O vendido e não recebido mudou', extrato: 'O extrato mudou', ponto: 'O ponto mudou', gorjeta: 'A gorjeta mudou', equipe: 'A lista da equipe mudou',
  jornada: 'A jornada nova mudou',
};

/** Uma linha da tabela "O que mudou". Na contagem, o gerente vê o item, sem o antes e o depois: eles são valores. */
export type MudancaNaTela = { parte: ParteId; oQue: string; antes: string | null; depois: string | null; efeito: string | null; em: string };
export function mudancaNaTela(m: Mudou, valores: boolean): MudancaNaTela {
  const ve = valores || m.parte !== 'estoque';
  return {
    parte: m.parte, oQue: m.quem ? `${m.quem}, ${m.oQue}` : m.oQue, antes: ve ? m.antes : null, depois: ve ? m.depois : null, efeito: ve ? m.efeito : null, em: m.vistaEm.toISOString(),
  };
}
/** A tabela de uma correção que já foi, na página do escritório e na gaveta do mês. */
export type LinhaDaCorrecao = Pick<MudancaNaTela, 'oQue' | 'antes' | 'depois' | 'efeito'>;
export const linhasDaCorrecao = (L: readonly Mudou[]): LinhaDaCorrecao[] => L.map((m) => mudancaNaTela(m, true)).map(({ oQue, antes, depois, efeito }) => ({ oQue, antes, depois, efeito }));
const umaLinha = (m: MudancaNaTela): string => `${m.oQue}${m.efeito ? `: ${m.efeito}` : ''}.`;

/** O que a lista diz de uma parte que mudou: a linha ou quantas são. */
export const oQueMudouNaParte = (L: readonly MudancaNaTela[]): string => (L.length === 1 ? L[0].oQue : `${L.length} linhas`);

/** "O ponto mudou depois do envio", "2 partes mudaram depois do envio". */
export const mudouDepoisDoEnvio = (partes: readonly ParteId[]): string => `${partes.length === 1 ? MUDOU[partes[0]] : `${partes.length} partes mudaram`} depois do envio`;

function faixaDoQueMudou(L: readonly MudancaNaTela[], gerente: boolean): Faixa {
  const partes = PARTES.filter((p) => L.some((m) => m.parte === p));
  const depois = gerente ? 'O presidente manda a correção.' : L.length === 1 ? 'Vai só essa linha.' : 'Vão só elas, com o antes e o depois.';
  return {
    tom: 'aviso', titulo: mudouDepoisDoEnvio(partes), lista: [],
    texto: `${L.length === 1 ? umaLinha(L[0]) : `São ${L.length} linhas.`} ${depois}`,
  };
}

// ─── O recibo ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "Paulo confirmou em quarta, 06/01. Rita abriu em terça, 05/01, e ainda não confirmou." */
export function emQuePeEsta(quem: readonly QuemRecebeu[], hoje: string): string {
  const chamar = comoChamarCada(quem);
  const frase = (q: QuemRecebeu): string => {
    const n = chamar(q.id);
    if (q.confirmouEm) return `${n} confirmou em ${noDia(q.confirmouEm, hoje)}${q.espera === 'correcao' ? ', e ainda não confirmou a correção' : ''}.`;
    if (!q.naLista) return `${n} saiu da lista sem confirmar.`;
    return q.abriuEm ? `${n} abriu em ${noDia(q.abriuEm, hoje)}, e ainda não confirmou.` : `${n} ainda não abriu.`;
  };
  return [...quem].sort((a, b) => Number(!!b.confirmouEm) - Number(!!a.confirmouEm)).map(frase).join(' ');
}

/** As faixas do alto. `mudou`: só o que ainda não foi mandado e, para o gerente, só o da loja dele. */
export function faixasDoMandado(d: { mes: string; hoje: string; mandadoEm: Date; quem: readonly QuemRecebeu[]; mudou: readonly MudancaNaTela[]; gerente: boolean }): Faixa[] {
  const L = d.mudou.length ? [faixaDoQueMudou(d.mudou, d.gerente)] : [];
  if (!d.gerente) return [...L, { tom: 'info', titulo: `Mandado em ${quandoFoi(d.mandadoEm, d.hoje)}`, texto: emQuePeEsta(d.quem, d.hoje) || null, lista: [] }];
  return L.length ? L : [{ tom: 'info', titulo: `O pacote de ${mesEscrito(d.mes)} já foi`, texto: 'Se alguma coisa da sua loja mudar, ela aparece aqui.', lista: [] }];
}

// ─── A cobrança do recibo (PC-10) ────────────────────────────────────────────────────────────────────────────────────────

export type NaoCobra = { code: 'CONTATO_NAO_CONFERIDO' | 'NADA_A_COBRAR' | 'LINK_PARADO' | 'JA_COBROU_HOJE'; frase: string };
/** Por que não dá para cobrar esta pessoa agora; nulo, dá. A tela, o toque e a rotina perguntam aqui. */
export function naoCobra(q: QuemRecebeu, d: { conferida: boolean; cobradaHoje: boolean }): NaoCobra | null {
  const n = soONome(q.nome);
  if (!d.conferida) return { code: 'CONTATO_NAO_CONFERIDO', frase: `O contato de ${n} não está conferido.` };
  if (!q.espera) return { code: 'NADA_A_COBRAR', frase: q.confirmouEm ? `${n} já confirmou.` : `${n} não tem o que confirmar agora.` };
  if (q.envio.parado) return { code: 'LINK_PARADO', frase: `O link de ${n} parou. Mande outro antes de cobrar.` };
  return d.cobradaHoje ? { code: 'JA_COBROU_HOJE', frase: 'A cobrança de hoje já foi.' } : null;
}
/** Uma por dia para cada pessoa, venha ela da tela ou da rotina. A que não teve como sair não conta. */
export const cobradaNoDia = (recados: readonly Pick<RecadoGuardado, 'tipo' | 'pessoaId' | 'situacao' | 'em'>[], pessoaId: string, dia: string): boolean =>
  recados.some((r) => r.tipo === 'cobranca' && r.pessoaId === pessoaId && r.situacao !== 'desistiu' && dataNoFuso(r.em) === dia);
/** O que a cobrança diz, do mês ou da correção que ela ainda não confirmou. */
export function cobrancaPara(q: QuemRecebeu, mes: string): string {
  const correcao = q.espera === 'correcao' ? q.correcoes.find((c) => !c.confirmouEm) : undefined;
  return textoDaCobranca({ nome: q.nome, mes, desde: dataNoFuso(correcao?.em ?? q.desde), correcao: !!correcao });
}

/** Depois de responder a pergunta do escritório: quem perguntou ainda tem como ler? */
export function fraseDaResposta(q: QuemRecebeu | null, hoje: string): string {
  if (!q?.naLista) return 'Respondido. Quem perguntou saiu da lista e não abre mais a página.';
  const n = soONome(q.nome);
  return situacaoDoLink(q.envio) === 'vale'
    ? `Respondido. ${n} lê na página, até ${diaEscrito(q.envio.valeAte, hoje)}.`
    : `Respondido. O link de ${n} não abre mais: mande outro para a resposta chegar.`;
}

// ─── A gaveta de uma parte ───────────────────────────────────────────────────────────────────────────────────────────────

export type Topo = Pick<Faixa, 'tom' | 'titulo' | 'texto'>;
export type ParaOTopo = {
  parte: ParteId;
  situacao: Situacao;
  /** O mês já foi: a parte que não foi junto não tinha quem a recebesse. */
  mandado: boolean;
  faltas: readonly Falta[];
  /** Por que ela ainda não está ligada. */
  naoLigada: string | null;
  quem: readonly QuemRecebeu[];
  mudou: readonly MudancaNaTela[];
  hoje: string;
  gerente: boolean;
};

export function topoDaParte(d: ParaOTopo): Topo {
  const { situacao, hoje, gerente, mudou } = d;
  const quem = d.quem.filter((q) => q.recebeu.includes(d.parte));
  if (situacao === 'mudou')
    return {
      tom: 'aviso', titulo: `Mudou em ${noDia(new Date(mudou.reduce((m, x) => (x.em > m ? x.em : m), '')), hoje)}`,
      texto: mudou.length === 1 ? umaLinha(mudou[0]) : `${mudou.length} linhas mudaram. A tabela mostra o antes e o depois.`,
    };
  if (situacao === 'recebida') {
    if (gerente) return { tom: 'ok', titulo: 'Recebida', texto: 'O escritório já confirmou.' };
    const [chamar, sim] = [comoChamarCada(quem), quem.filter((q) => q.confirmouEm)];
    const ultima = sim.reduce((m, q) => (q.confirmouEm! > m ? q.confirmouEm! : m), sim[0].confirmouEm!);
    return { tom: 'ok', titulo: `${nomes(sim.map((q) => chamar(q.id)), 5)} ${sim.length === 1 ? 'confirmou' : 'confirmaram'}`, texto: `Em ${quandoFoi(ultima, hoje)}.` };
  }
  if (situacao === 'mandada') {
    const desde = quem.reduce((m, q) => (q.desde < m ? q.desde : m), quem[0].desde);
    return { tom: 'info', titulo: `Mandada em ${noDia(desde, hoje)}`, texto: gerente ? 'O escritório ainda não confirmou.' : emQuePeEsta(quem, hoje) };
  }
  if (situacao === 'desligada') return { tom: 'info', titulo: 'Ainda não ligada', texto: d.naoLigada ? `${d.naoLigada}.` : null };
  if (d.mandado) return { tom: 'aviso', titulo: 'Esta parte não foi', texto: 'Ninguém do escritório a recebe.' };
  if (situacao === 'falta') return { tom: 'ouro', titulo: porque(d.faltas)!, texto: 'O pacote pode ir assim. A página do contador diz o que falta.' };
  return { tom: 'ok', titulo: 'Pronta', texto: 'Nada falta nesta parte.' };
}

// ─── O que saiu ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type LinkMandado = { pessoaId: string; nome: string; recado: string | null };
/** Depois de mandar. `saiu`: a frase de quando todos os e-mails foram. Senão, a quem foi e a quem ainda não foi, sem prometer o que não aconteceu. */
export function fraseDoQueSaiu(saiu: string, links: readonly LinkMandado[]): string {
  const recados = [...new Set(links.flatMap((l) => l.recado ?? []))];
  if (!recados.length) return saiu;
  const chamar = comoChamarCada(links.map((l) => ({ id: l.pessoaId, nome: l.nome })));
  const quais = (recado: string | null) => nomes(links.filter((l) => l.recado === recado).map((l) => chamar(l.pessoaId)), 5);
  return [...(quais(null) ? [`Mandado a ${quais(null)}.`] : []), ...recados.map((r) => `${quais(r)}: ${noMeio(r)}`)].join(' ');
}

// ─── O link de cada pessoa ───────────────────────────────────────────────────────────────────────────────────────────────

/** Em que pé está o último link, como a loja lê. */
export function linkNaTela(e: Envio, hoje: string): { situacao: SituacaoDoLink; valeAte: string; frase: string } {
  const situacao = situacaoDoLink(e);
  const frase = {
    vale: `Vale até ${diaEscrito(e.valeAte, hoje)}`, venceu: `Venceu em ${diaEscrito(e.valeAte, hoje)}`, esgotou: 'Já foi aberto 10 vezes, e não abre mais',
    parou: 'Parou: o código foi errado 5 vezes', trocado: 'Não abre mais: o contato ou o que a pessoa cuida mudou',
  }[situacao];
  return { situacao, valeAte: e.valeAte, frase };
}

export type Aviso = { pessoaId: string; tom: 'erro' | 'aviso'; titulo: string; texto: string };
/** O que pede alguém depois do envio, uma linha por pessoa: o link que parou, o que ela pediu e o que venceu sem o recibo. */
export function avisosDoMandado(quem: readonly QuemRecebeu[], hoje: string): Aviso[] {
  const chamar = comoChamarCada(quem);
  return quem.filter((q) => q.naLista).flatMap((q): Aviso[] => {
    const [e, n] = [q.envio, chamar(q.id)];
    const pediu = e.pediuOutroEm ? `${n} pediu outro em ${quandoFoi(e.pediuOutroEm, hoje)}.` : '';
    const situacao = situacaoDoLink(e);
    if (situacao === 'parou')
      return [{ pessoaId: q.id, tom: 'erro', titulo: `O link de ${n} parou`, texto: [`O código foi errado 5 vezes, em ${quandoFoi(e.paradoEm!, hoje)}. Fale com ${n} antes de mandar outro.`, pediu].filter(Boolean).join(' ') }];
    // O pedido dela vale por si: o link que já mandou códigos demais ainda não venceu, e ela não consegue abrir.
    if (!pediu && (situacao === 'vale' || !q.espera)) return [];
    const { frase } = linkNaTela(e, hoje);
    return [{ pessoaId: q.id, tom: 'aviso', titulo: pediu ? `${n} pediu outro link` : `O link de ${n} não abre mais`, texto: [`${frase.replace(/^Venceu/, 'O de antes venceu')}.`, pediu].filter(Boolean).join(' ') }];
  });
}

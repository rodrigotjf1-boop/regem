// OS MESES MANDADOS, EM PALAVRAS: a lista, a gaveta de um mês e o que aconteceu com ele. É a prova de que o pacote chegou: quem abriu, quem confirmou e o que
// mudou depois. Funções puras, sobre a conta de `pacote.recebimento.ts`.
import type { RecadoGuardado } from './pacote-recados.service';
import type { AcaoDoMes, LinhaDaTrilha } from './pacote.comum';
import { folhaNoGoverno, partesNaFrase, type Faixa } from './pacote.composicao';
import type { ArquivoGuardado, MesGuardado, ResumoDaParte } from './pacote.guardado';
import { emQuePeEsta, linhasDaCorrecao, mudouDepoisDoEnvio, noDia, type LinhaDaCorrecao, type Topo } from './pacote.mandado';
import { PARTE, PARTES, type Cuida, type ParteId } from './pacote.partes';
import { aMandar, quemRecebeu, situacaoDoMes, type Correcao, type Historico, type QuemRecebeu, type SituacaoDoMes } from './pacote.recebimento';
import { comMaiuscula, comoChamarCada, mesComAno, mesEscrito, nomes, quandoFoi, quantos } from './pacote.textos';

// ─── A lista ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "Com correção" não é uma situação: o mês corrigido também está entre os recebidos ou os que esperam. */
export const FILTROS_DOS_MESES = ['todos', 'a_mandar', 'esperando', 'recebido', 'com_correcao'] as const;
export type FiltroDosMeses = (typeof FILTROS_DOS_MESES)[number];

export type MesNaLista = {
  mes: string; nome: string; situacao: SituacaoDoMes; comCorrecao: boolean;
  /** O recibo: "A mandar", "Falta Rita confirmar", "Os dois confirmaram". */
  rotulo: string;
  mandadoEm: string | null;
  /** O que mudou depois do envio: "1 correção, em segunda, 07/12", "Nada". Nulo: o mês ainda não foi. */
  mudou: string | null;
};

export function mesNaLista(m: Pick<MesGuardado, 'mes' | 'mandadoEm'>, h: Historico, hoje: string): MesNaLista {
  const situacao = situacaoDoMes(!!m.mandadoEm, h);
  return {
    mes: m.mes, nome: mesComAno(m.mes), situacao, comCorrecao: h.correcoes.length > 0, rotulo: oRecibo(situacao, quemRecebeu(h)), mandadoEm: m.mandadoEm?.toISOString() ?? null,
    mudou: m.mandadoEm ? oQueMudouDepois(h, hoje) : null,
  };
}

function oRecibo(situacao: SituacaoDoMes, quem: readonly QuemRecebeu[]): string {
  if (situacao === 'a_mandar') return 'A mandar';
  const chamar = comoChamarCada(quem);
  const [faltam, sim] = [quem.filter((q) => q.espera), quem.filter((q) => q.confirmouEm)];
  const aCorrecao = faltam.every((q) => q.espera === 'correcao') ? ' a correção' : '';
  if (faltam.length) return `${faltam.length === 1 ? `Falta ${chamar(faltam[0].id)}` : `Faltam ${faltam.length}`} confirmar${aCorrecao}`;
  if (!sim.length) return 'Ninguém confirmou';
  if (sim.length === 1) return `${chamar(sim[0].id)} confirmou`;
  if (sim.length < quem.length) return `${nomes(sim.map((q) => chamar(q.id)), 5)} confirmaram`;
  return sim.length === 2 ? 'Os dois confirmaram' : 'Todos confirmaram';
}

function oQueMudouDepois(h: Historico, hoje: string): string {
  const [n, porMandar, ultima] = [h.correcoes.length, aMandar(h).length, h.correcoes.at(-1)];
  const foram = !ultima ? '' : n === 1 ? `1 correção, em ${noDia(ultima.em, hoje)}` : `${n} correções, a última em ${noDia(ultima.em, hoje)}`;
  return [foram, porMandar ? `${quantos(porMandar, 'linha', 'linhas')} por mandar` : ''].filter(Boolean).join('. ') || 'Nada';
}

const CABE: Readonly<Record<FiltroDosMeses, (m: MesNaLista) => boolean>> = {
  todos: () => true, a_mandar: (m) => m.situacao === 'a_mandar', esperando: (m) => m.situacao === 'esperando', recebido: (m) => m.situacao === 'recebido', com_correcao: (m) => m.comCorrecao,
};
/** As contagens são sempre da lista inteira: o filtro escolhe o que se vê, e não o que existe. */
export const filtrarMeses = (L: readonly MesNaLista[], filtro: FiltroDosMeses): { meses: MesNaLista[]; contagens: Record<FiltroDosMeses, number> } => ({
  meses: L.filter(CABE[filtro]), contagens: Object.fromEntries(FILTROS_DOS_MESES.map((f) => [f, L.filter(CABE[f]).length])) as Record<FiltroDosMeses, number>,
});

/** O último mês que fechou e ainda não foi. O que faltava é da leitura da manhã, e a frase diz a hora: a conta de agora está em "O pacote do mês". */
export function faixaDoQueNaoFoi(m: Pick<MesGuardado, 'mes' | 'faltas' | 'lidoEm'>, hoje: string): Faixa {
  const faltava = m.faltas ? `${m.faltas === 1 ? 'Faltava' : 'Faltavam'} ${quantos(m.faltas, 'coisa', 'coisas')}` : 'Estava completo';
  const texto = [m.lidoEm ? `${faltava} em ${quandoFoi(m.lidoEm, hoje)}.` : '', folhaNoGoverno(m.mes, hoje)].filter(Boolean).join(' ');
  return { tom: 'info', titulo: `${comMaiuscula(mesEscrito(m.mes))} ainda não foi`, texto: texto || null, lista: [] };
}

export type NenhumMes = { mes: string; titulo: string; texto: string };
export const nenhumMes = (mes: string): NenhumMes => ({
  mes, titulo: 'Nenhum mês mandado por aqui',
  texto: `O primeiro pacote é o de ${mesEscrito(mes)}. O ponto que já foi pelo WhatsApp continua em Pessoas › Gerenciamento de ponto.`,
});

// ─── A gaveta de um mês ──────────────────────────────────────────────────────────────────────────────────────────────────

export type QuemNoMes = {
  id: string; nome: string; cuida: Cuida; naLista: boolean; recebeu: string; confirmou: boolean;
  /** "Abriu 3 vezes. Confirmou em quinta, 03/12, às 15:20." */
  frase: string;
  /** "Rita confirmou depois de uma cobrança, em domingo, 04/10." */
  dica: string | null;
};
export type MesPorDentro = {
  mes: string; nome: string; sub: string; situacao: SituacaoDoMes; topo: Topo;
  quem: QuemNoMes[];
  correcoes: { numero: number; em: string; linhas: LinhaDaCorrecao[]; frase: string }[];
  /** O que foi, como estava no dia do envio. */
  partes: { id: ParteId; nome: string; vai: readonly string[] }[];
  /** "Baixar a cópia". `tem`: sobrou algum arquivo. `semArquivo`: o que já não está nela. */
  copia: { tem: boolean; semArquivo: string | null };
  /** O que aconteceu, do mais novo para o mais antigo. */
  trilha: { em: string; frase: string }[];
};
export type ParaOMes = {
  m: MesGuardado; h: Historico; resumos: readonly ResumoDaParte[]; arquivos: readonly Pick<ArquivoGuardado, 'parte' | 'apagado'>[];
  recados: readonly Pick<RecadoGuardado, 'tipo' | 'pessoaId' | 'situacao' | 'em'>[]; trilha: readonly LinhaDaTrilha[]; hoje: string;
};

export function mesPorDentro({ m, h, resumos, arquivos, recados, trilha, hoje }: ParaOMes): MesPorDentro {
  const [quem, situacao] = [quemRecebeu(h), situacaoDoMes(true, h)];
  const chamar = comoChamarCada(quem);
  return {
    mes: m.mes, nome: mesComAno(m.mes), sub: `Mandado em ${quandoFoi(m.mandadoEm!, hoje)}`, situacao, topo: topoDoMes(h, quem, situacao, hoje),
    quem: quem.map((q) => ({
      id: q.id, nome: q.nome, cuida: q.cuida, naLista: q.naLista, recebeu: partesNaFrase(q.recebeu), confirmou: !!q.confirmouEm, frase: oQueFez(q, hoje),
      dica: depoisDaCobranca(q, chamar(q.id), recados, hoje),
    })),
    correcoes: h.correcoes.map((c) => ({
      numero: c.numero, em: c.em.toISOString(), linhas: linhasDaCorrecao(h.mudancas.filter((x) => x.correcaoId === c.id)),
      frase: [`Mandada em ${noDia(c.em, hoje)}.`, ...quem.flatMap((q) => oReciboDaCorrecao(q, c, chamar(q.id), hoje))].join(' '),
    })),
    partes: resumos.filter((r) => quem.some((q) => q.recebeu.includes(r.parte))).map((r) => ({ id: r.parte, nome: PARTE[r.parte].nome, vai: r.vai })),
    copia: { tem: arquivos.some((a) => !a.apagado), semArquivo: seApagaram(arquivos) }, trilha: trilha.map((l) => ({ em: l.em.toISOString(), frase: emPalavras(l) })),
  };
}

function topoDoMes(h: Historico, quem: readonly QuemRecebeu[], situacao: SituacaoDoMes, hoje: string): Topo {
  const porMandar = aMandar(h);
  if (porMandar.length)
    return {
      tom: 'aviso', titulo: mudouDepoisDoEnvio(PARTES.filter((p) => porMandar.some((x) => x.parte === p))),
      texto: `${quantos(porMandar.length, 'linha ainda não foi', 'linhas ainda não foram')} ao escritório.`,
    };
  if (situacao !== 'recebido') return { tom: 'info', titulo: oRecibo(situacao, quem), texto: emQuePeEsta(quem, hoje) };
  const semRecibo = h.correcoes.filter((c) => !quem.some((q) => q.correcoes.some((x) => x.id === c.id && x.confirmouEm)));
  const depois = !h.correcoes.length ? 'Nada mudou depois.' : semRecibo.length ? 'Houve correção que ninguém confirmou.' : h.correcoes.length === 1 ? 'E a correção também.' : 'E as correções também.';
  return { tom: 'ok', titulo: oRecibo(situacao, quem), texto: depois };
}

function oQueFez(q: QuemRecebeu, hoje: string): string {
  const vezes = quantos(q.aberturas, 'vez', 'vezes');
  if (q.confirmouEm) return `Abriu ${vezes}. Confirmou em ${quandoFoi(q.confirmouEm, hoje)}.`;
  if (!q.abriuEm) return q.naLista ? 'Ainda não abriu.' : 'Saiu da lista sem abrir.';
  const abriu = q.aberturas === 1 ? `Abriu em ${quandoFoi(q.abriuEm, hoje)}.` : `Abriu ${vezes}, a última em ${quandoFoi(q.abriuEm, hoje)}.`;
  return `${abriu} ${q.naLista ? 'Ainda não confirmou.' : 'Saiu da lista sem confirmar.'}`;
}

/** Só a cobrança que saiu e veio antes do recibo do mês. */
function depoisDaCobranca(q: QuemRecebeu, nome: string, recados: ParaOMes['recados'], hoje: string): string | null {
  const L = recados.filter((r) => r.tipo === 'cobranca' && r.pessoaId === q.id && r.situacao === 'mandado' && !!q.confirmouEm && r.em < q.confirmouEm);
  if (!L.length) return null;
  const quando = noDia(L.at(-1)!.em, hoje);
  return `${nome} confirmou depois de ${L.length === 1 ? `uma cobrança, em ${quando}` : `${L.length} cobranças, a última em ${quando}`}.`;
}

/** Só de quem recebeu esta correção. */
function oReciboDaCorrecao(q: QuemRecebeu, c: Correcao, nome: string, hoje: string): string[] {
  const dela = q.correcoes.find((x) => x.id === c.id);
  if (!dela) return [];
  return [dela.confirmouEm ? `${nome} confirmou em ${noDia(dela.confirmouEm, hoje)}.` : q.naLista ? `${nome} ainda não confirmou.` : `${nome} saiu da lista sem confirmar.`];
}

/** O arquivo com dado da equipe não fica guardado depois que os links vencem. A gaveta e o texto que vai dentro do zip dizem o mesmo. */
export function seApagaram(arquivos: ParaOMes['arquivos']): string | null {
  const partes = PARTES.filter((p) => arquivos.some((a) => a.parte === p && a.apagado));
  return partes.length ? `${comMaiuscula(partesNaFrase(partes))}: ${partes.length === 1 ? 'o arquivo se apagou' : 'os arquivos se apagaram'} quando os links venceram.` : null;
}

// ─── O que aconteceu ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** `d`: o que o acontecimento guardou. Quem o escreve é o próprio pacote (`anotar`). */
type Dito = { quem: string; pessoa: string; d: Record<string, any> };
const coisas = (n: number): string => quantos(n, 'coisa', 'coisas');
const asVoltas = (d: Record<string, any>): string =>
  [d.guia ? quantos(d.guia, 'arquivo de guia', 'arquivos de guia') : '', d.contracheques ? quantos(d.contracheques, 'arquivo de contracheques', 'arquivos de contracheques') : ''].filter(Boolean).join(' e ');
const FRASES: Readonly<Record<AcaoDoMes, (x: Dito) => string>> = {
  montado: ({ d }) => (d.faltas ? `O Regem montou o pacote, com ${coisas(d.faltas)} por resolver.` : 'O Regem montou o pacote, completo.'),
  mandado: ({ quem, d }) => `${quem} mandou o pacote a ${nomes(d.pessoas, 5)}: ${quantos(d.partes, 'parte', 'partes')}${d.faltas ? `, com ${coisas(d.faltas)} faltando` : ''}.`,
  outro_link: ({ quem, pessoa, d }) => `${quem} mandou outro link a ${pessoa}${d.novas ? `, com ${quantos(d.novas, 'parte', 'partes')} pela primeira vez` : ''}.`,
  cobrada: ({ quem, pessoa, d }) => `${quem} cobrou de ${pessoa} o recibo${d.de === 'correcao' ? ' da correção' : ''}.`,
  pedido: ({ quem, d }) => `${quem} pediu ${coisas(d.coisas)} a ${nomes(d.para, 5)}.`,
  respondida: ({ quem, pessoa }) => `${quem} respondeu a pergunta de ${pessoa}.`,
  mudou: ({ d }) => `${quantos(d.linhas, 'linha mudou', 'linhas mudaram')} depois do envio: ${partesNaFrase(d.partes)}.`,
  correcao: ({ quem, d }) => `${quem} mandou a correção ${d.numero} a ${nomes(d.pessoas, 5)}, com ${quantos(d.linhas, 'linha', 'linhas')}.`,
  arquivos_apagados: ({ d }) => `Os links venceram, e os arquivos com dado da equipe se apagaram: ${partesNaFrase(d.partes)}.`,
  ponto_resumido: () => 'A comparação deste mês acabou: do ponto, o Regem guardou só o total de cada pessoa.',
  abriu: ({ pessoa, d }) => `${pessoa} abriu o link${d.vez > 1 ? ` pela ${d.vez}ª vez` : ''}.`,
  recebido: ({ pessoa, d }) => `${pessoa} confirmou ${[...(d.mes ? ['o pacote'] : []), ...(d.correcoes ? [d.correcoes === 1 ? 'a correção' : `${d.correcoes} correções`] : [])].join(' e ')}.`,
  pergunta: ({ pessoa }) => `${pessoa} avisou que falta uma coisa.`,
  link_parou: ({ pessoa }) => `O link de ${pessoa} parou: o código foi errado 5 vezes.`,
  pediu_outro_link: ({ pessoa }) => `${pessoa} pediu outro link.`,
  volta_chegou: ({ pessoa, d }) => `${pessoa} mandou de volta ${asVoltas(d)}.`,
  volta_conferida: ({ quem, pessoa }) => `${quem} conferiu a guia que ${pessoa} mandou, e ela foi para Impostos e obrigações.`,
  volta_devolvida: ({ quem, pessoa, d }) =>
    d.saude ? `Um arquivo de ${pessoa} parecia papel de saúde, e o Regem o apagou.` : `${quem} devolveu ${d.tipo === 'contracheques' ? 'os contracheques' : 'a guia'} que ${pessoa} mandou.`,
  volta_reaberta: ({ quem, pessoa }) => `${quem} pôs de volta para conferir o que ${pessoa} mandou.`,
  volta_da_folha: ({ quem, pessoa }) => `${quem} guardou com os contracheques um arquivo que ${pessoa} mandou como guia.`,
  volta_apagada: ({ d }) =>
    [d.contracheques ? `O link venceu, e ${d.contracheques === 1 ? 'o arquivo dos contracheques se apagou' : 'os arquivos dos contracheques se apagaram'}.` : '',
      d.guia ? `${quantos(d.guia, 'guia que ninguém conferiu se apagou', 'guias que ninguém conferiu se apagaram')} depois de 30 dias.` : ''].filter(Boolean).join(' '),
};
export const emPalavras = (l: LinhaDaTrilha): string => comMaiuscula(FRASES[l.acao]({ quem: l.quem ?? 'O Regem', pessoa: l.pessoa ?? 'alguém do escritório', d: l.detalhe }));

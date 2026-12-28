import { cnpjComMascara } from '../../common/cnpj';
import { semMarcas } from '../../common/texto-de-fora';
import { CasoComConta, PassosFeitos, naHoraDaLoja, oQueTem } from './caso-lido';
import {
  FALTA_O_PASSO, FEZ_O_PASSO, NOME_DO_APARELHO, aHoraOuODia, ateQuando, emQue, naqueleDia, oQueAconteceu, quantos, quemEQuantos, quemSao, tituloDoCaso,
} from './caso.frases';
import { LinhaDeDados, diaComSemana, junta, maiuscula, mil } from './dados.frases';
import { Alcance, PassoId, passosDoCaso, quantasPessoas } from './vazamento.regras';

// OS TEXTOS QUE SAEM DA LOJA num caso de vazamento (CD3): ao advogado, às pessoas, à ANPD e à DMS. Funções puras, só com os FATOS do caso — e o
// que o Regem não sabe vai entre colchetes, para quem responde pela empresa completar. Nenhum leva nome, telefone ou conversa de ninguém.
//
// O REGEM NÃO MANDA às pessoas nem à ANPD (CD-12): o presidente copia, confere e manda. O que cada aviso precisa dizer é da Resolução CD/ANPD
// 15/2024, art. 9º, lida em 27/12/2026: que dado, o que a loja fez, o que pode acontecer, quando ela soube, por que demorou (se demorou) e com quem falar.

/** Quem fala pela loja, em cada texto. */
export interface DeQuemFala {
  /** O nome que o cliente conhece (o do cardápio). */
  marca: string;
  empresa: string | null;
  cnpj: string | null;
  /** O nome de quem responde pela empresa. */
  pessoa: string | null;
}
type Publico = 'clientes' | 'equipe' | 'candidatos' | 'pessoas';
export interface Rascunho { id: Publico | 'anpd'; para: string; texto: string }

const tem = (a: Alcance, ...g: Alcance['grupos']): boolean => a.grupos.some((x) => g.includes(x));
/** Quem se avisa: um texto para cada um, porque o dado de cada um é outro. Sem saber que dado era, um texto só, com o espaço para completar. */
function osPublicos(a: Alcance): Publico[] {
  const l: Publico[] = [];
  if (tem(a, 'clientes', 'conversas', 'notas')) l.push('clientes');
  if (tem(a, 'equipe')) l.push('equipe');
  if (tem(a, 'candidatos')) l.push('candidatos');
  return l.length ? l : ['pessoas'];
}
const PARA: Record<Publico, string> = { clientes: 'Para os clientes', equipe: 'Para a equipe', candidatos: 'Para os candidatos', pessoas: 'Para as pessoas' };

/** O que dava para ver de quem lê: "o seu nome, o seu telefone e o seu endereço". O que só vale para alguns vai em frase à parte. */
function oSeuDado(a: Alcance, p: Publico): { dado: string; mais: string } {
  if (p === 'equipe') return { dado: 'o seu nome, o seu telefone e os dados do seu cadastro', mais: '' };
  if (p === 'candidatos') return { dado: 'o seu nome, o seu telefone e as respostas da sua ficha', mais: '' };
  if (p === 'pessoas') return { dado: '[que dado da pessoa]', mais: '' };
  if (tem(a, 'clientes')) {
    const mais = `${tem(a, 'conversas') ? ' Se você falou com a loja pelo WhatsApp, a conversa também.' : ''}${tem(a, 'notas') ? ' Se pediu CPF na nota, o CPF também.' : ''}`;
    return { dado: 'o seu nome, o seu telefone e o seu endereço', mais };
  }
  if (tem(a, 'conversas')) return { dado: 'o seu nome, o seu telefone e a sua conversa com a loja', mais: tem(a, 'notas') ? ' Se pediu CPF na nota, o CPF também.' : '' };
  return { dado: 'o seu nome e o seu CPF', mais: '' };
}

/** Quando foi e quando a loja soube: "Na terça, 18/05, às 21:50" e "A loja soube às 22:05". */
function quando(c: CasoComConta): { foi: string | null; soube: string } {
  const soube = naHoraDaLoja(c, c.soubeEm);
  if (!c.foiEm) return { foi: null, soube: `A loja soube ${naqueleDia(soube, c.hoje)}.` };
  const foi = naHoraDaLoja(c, c.foiEm);
  return { foi: naqueleDia(foi, c.hoje), soube: `A loja soube ${aHoraOuODia(soube, foi.dia, c.hoje)}.` };
}
/** A frase com o dia na frente, quando se sabe: "Na terça, 18/05, às 21:50, o celular da loja foi furtado." */
const comODia = (foi: string | null, frase: string): string => (foi ? `${maiuscula(foi)}, ${frase}` : maiuscula(frase));

/** O que a loja já fez, dito a quem lê. Vazio: ela ainda não marcou nada que sirva. */
function oQueFizemos(c: CasoComConta, feitos: PassosFeitos): string[] {
  const base = naHoraDaLoja(c, c.foiEm ?? c.soubeEm).dia;
  const diz = (id: PassoId, frase: string): string[] => {
    const f = feitos[id];
    if (!f || f.ja) return [];
    const q = naHoraDaLoja(c, f.em);
    // "Às 22:12 tiramos…" no mesmo dia; "Na quarta, 19/05, às 09:40, tiramos…" nos outros.
    return [q.dia === base ? `Às ${q.hora} ${frase}.` : `${maiuscula(naqueleDia(q, c.hoje))}, ${frase}.`];
  };
  switch (c.oQue) {
    case 'aparelho': return feitos.sessoes ? diz('sessoes', 'tiramos o nosso sistema do aparelho') : diz('aparelho', 'desligamos o aparelho do nosso sistema');
    case 'whatsapp': return [...diz('aparelhos_ligados', 'tiramos os outros aparelhos da conta'), ...diz('duas_etapas', 'ligamos a confirmação em duas etapas')];
    case 'pessoa_errada': return [...diz('pedir_apagar', 'pedimos para a pessoa apagar'), ...diz('tirar_acesso', 'tiramos o acesso ao que foi mandado')];
    case 'outro': return diz('parar', 'fechamos o que estava aberto');
  }
}

function asPessoas(c: CasoComConta, feitos: PassosFeitos, q: DeQuemFala, p: Publico): string {
  const { foi, soube } = quando(c);
  const { dado, mais } = oSeuDado(c.alcance, p);
  const oQueFoi = {
    aparelho: `${comODia(foi, `o ${NOME_DO_APARELHO[c.aparelho ?? 'celular']} da loja foi ${c.como}`)}. ${soube} Nele dava para ver ${dado}.${mais}`,
    whatsapp: `${comODia(foi, 'alguém passou a usar o WhatsApp da loja sem autorização')}. ${soube} Essa pessoa pode ter visto ${dado}.${mais}`,
    pessoa_errada: `${comODia(foi, `${dado} foram parar com a pessoa errada`)}. ${soube}${mais}`,
    outro: `${comODia(foi, `${dado} ficaram à vista de quem não devia`)}. ${soube}${mais}`,
  }[c.oQue];
  const fizemos = oQueFizemos(c, feitos);
  const golpe = p === 'equipe' || p === 'candidatos' ? 'alguém usar os seus dados para fingir ser você, ou ligar fingindo ser a loja' : c.oQue === 'whatsapp' ? 'alguém escrever pelo nosso número, ou fingindo ser a loja' : 'alguém ligar ou escrever fingindo ser a loja';
  return [
    `Oi! Aqui é ${[q.marca, c.loja && c.loja !== q.marca ? c.loja : ''].filter(Boolean).join(', ')}.`,
    oQueFoi,
    fizemos.length ? fizemos.join(' ') : '[O que a loja já fez]',
    `O que pode acontecer: ${golpe}. Não passe código nem senha, e não pague nada por mensagem.`,
    ...(c.prazos.ultimo < c.hoje ? ['Demoramos a avisar porque [conte o motivo].'] : []),
    'Dúvidas? Responda aqui.',
  ].join('\n\n');
}

const HOUVE = (c: CasoComConta): string =>
  c.oQue === 'aparelho'
    ? `${c.como === 'furtado' ? 'furto' : 'perda'} do ${NOME_DO_APARELHO[c.aparelho ?? 'celular']} da loja`
    : { whatsapp: 'WhatsApp da loja usado por outra pessoa', pessoa_errada: 'dado que foi parar com a pessoa errada. [Conte como foi]', outro: 'dado à vista de quem não devia. [Conte como foi]' }[c.oQue];

/** Que dado, sem dizer de quem: "nome, telefone e endereço; 318 conversas do WhatsApp, e 3 falam de alergia". */
function queDados(a: Alcance): string {
  const l: string[] = [];
  if (tem(a, 'clientes')) l.push('nome, telefone e endereço');
  if (tem(a, 'conversas')) {
    const alergia = a.saude ? `, e ${a.saude === 1 ? '1 fala' : `${mil(a.saude)} falam`} de alergia` : '';
    l.push(`${a.conversas ? quantos(a.conversas, 'conversa', 'conversas') : 'conversas'} do WhatsApp${alergia}`);
  }
  if (tem(a, 'notas')) l.push(`${a.notas ? quantos(a.notas, 'nota', 'notas') : 'notas'} com CPF`);
  if (tem(a, 'equipe')) l.push(`o cadastro de ${a.equipe ? quantos(a.equipe, 'pessoa', 'pessoas') : 'quem trabalha'} da equipe`);
  if (tem(a, 'candidatos')) l.push(`a ficha de ${a.candidatos ? quantos(a.candidatos, 'candidato', 'candidatos') : 'candidatos'}`);
  return l.length ? l.join('; ') : '[que dados]';
}

function aAnpd(c: CasoComConta, feitos: PassosFeitos, q: DeQuemFala): string {
  const soube = naHoraDaLoja(c, c.soubeEm);
  const foi = c.foiEm ? naHoraDaLoja(c, c.foiEm) : null;
  const n = quantasPessoas(c.alcance);
  const fez = osFeitosDitos(c, feitos);
  return [
    `Quem: ${q.empresa ?? '[nome da empresa]'}, CNPJ ${q.cnpj ? cnpjComMascara(q.cnpj) : '[número]'}. Fala por ela: ${q.pessoa ?? '[nome]'}.`,
    `O que houve: ${HOUVE(c)}${foi ? `, ${naqueleDia(foi, c.hoje)}` : ''}.`,
    `Quando soubemos: ${foi?.dia === soube.dia ? `às ${soube.hora} do mesmo dia` : naqueleDia(soube, c.hoje)}.`,
    `Que dados: ${queDados(c.alcance)}.`,
    `Quantas pessoas: ${n === null ? '[quantas]' : mil(n)}.`,
    `O que pode acontecer: ${tem(c.alcance, 'clientes', 'conversas', 'notas') || !c.alcance.grupos.length ? 'golpe em nome da loja' : 'golpe com o nome e os dados da pessoa'}.`,
    `O que fizemos: ${fez.length ? junta(fez).replace(/^o Regem /, 'o sistema ') : '[o que a loja já fez]'}.`,
    `As pessoas foram avisadas em: ${c.avisouPessoasDia ? diaComSemana(c.avisouPessoasDia, c.hoje) : '[data]'}.`,
    ...(c.prazos.ultimo < c.hoje && !c.avisouAnpdDia ? ['Por que demoramos: [conte o motivo].'] : []),
  ].join('\n');
}

/** Cada passo feito, com a hora: "o Regem saiu do aparelho às 22:12". */
function osFeitosDitos(c: CasoComConta, feitos: PassosFeitos): string[] {
  const base = naHoraDaLoja(c, c.foiEm ?? c.soubeEm).dia;
  return passosDoCaso(oQueTem(c)).flatMap((p) => {
    const f = feitos[p.id];
    return f && !f.ja ? [`${FEZ_O_PASSO[p.id]} ${aHoraOuODia(naHoraDaLoja(c, f.em), base, c.hoje)}`] : [];
  });
}

/** Os rascunhos: um para cada público e o da ANPD, por último. */
export const osRascunhos = (c: CasoComConta, feitos: PassosFeitos, q: DeQuemFala): Rascunho[] => [
  ...osPublicos(c.alcance).map((p) => ({ id: p, para: PARA[p], texto: asPessoas(c, feitos, q, p) })),
  { id: 'anpd', para: 'Para a ANPD', texto: aAnpd(c, feitos, q) },
];

/** O pedido de ajuda ao advogado, que o presidente confere e muda antes de mandar. */
export function aoAdvogado(c: CasoComConta, feitos: PassosFeitos, nome: string | null, rascunhos: number): string {
  const { hoje, prazos: p, alcance: a } = c;
  const { foi, soube } = quando(c);
  const ate = [p.seguro, p.ultimo].find((d) => d >= hoje);
  const viu = [
    ...(tem(a, 'clientes') ? [`nome, telefone e endereço de ${a.clientes === null ? 'clientes' : quantos(a.clientes, 'cliente', 'clientes')}`] : []),
    ...(tem(a, 'conversas') ? [`${a.conversas === null ? 'conversas' : quantos(a.conversas, 'conversa', 'conversas')} do WhatsApp${a.saude ? `, e ${a.saude === 1 ? '1 fala' : `${mil(a.saude)} falam`} de alergia` : ''}`] : []),
    ...(tem(a, 'notas') ? [`${a.notas === null ? 'notas' : quantos(a.notas, 'nota', 'notas')} com CPF`] : []),
    ...(tem(a, 'equipe') ? [`o cadastro de ${a.equipe === null ? 'quem trabalha na loja' : `${quantos(a.equipe, 'pessoa', 'pessoas')} da equipe`}`] : []),
    ...(tem(a, 'candidatos') ? [`a ficha de ${a.candidatos === null ? 'candidatos' : quantos(a.candidatos, 'candidato', 'candidatos')}`] : []),
    ...(a.dito === null ? [] : [`são ${quantos(a.dito, 'pessoa', 'pessoas')}, na conta de quem abriu o caso`]),
  ];
  const fez = osFeitosDitos(c, feitos);
  const falta = passosDoCaso(oQueTem(c)).filter((x) => !feitos[x.id]).map((x) => FALTA_O_PASSO[x.id]);
  const lista = (l: readonly string[]): string => l.map((x) => `- ${x}`).join('\n');
  const precisa = c.avisouPessoasDia || c.avisouAnpdDia ? null : `Precisamos avisar ${quemSao(a)[1] === 'pessoas' || quemSao(a)[1] === 'pessoas da equipe' ? 'as' : 'os'} ${quemSao(a)[1]} e a ANPD?`;
  const perguntas = [
    ...(precisa ? [precisa] : []),
    ...(p.dobro >= hoje && precisa ? [`O prazo é ${diaComSemana(p.ultimo, hoje)}, ou a nossa empresa tem até ${diaComSemana(p.dobro, hoje)}?`] : []),
    `Os ${rascunhos === 2 ? 'dois ' : ''}rascunhos estão bons?`,
  ];
  return [
    `${nome ? `${nome}, preciso` : 'Preciso'} da sua ajuda ${ate ? ateQuando(ate, hoje) : 'hoje'}.`,
    `${oQueAconteceu(c)}${foi ? ` ${foi}` : ''}. ${soube}`,
    ...(c.descricao && c.oQue !== 'aparelho' ? [`Quem abriu o caso escreveu: ${c.descricao}`] : []),
    ...(viu.length ? [`Dava para ver:\n${lista(viu)}`] : []),
    ...(fez.length ? [`O que fizemos:\n${lista(fez)}`] : []),
    ...(falta.length ? [`Ainda falta: ${junta(falta)}.`] : []),
    `Perguntas:\n${perguntas.map((x, i) => `${i + 1}. ${x}`).join('\n')}`,
  ].join('\n\n');
}
/** O texto que o presidente escreveu: as linhas dele ficam, e sai o que não se vê. */
export const comoEleEscreveu = (texto: string): string =>
  texto.replace(/\r\n?/g, '\n').split('\n').map((l) => semMarcas(l, 3000)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
/** O que vai mesmo: o texto que o presidente conferiu e, embaixo, os rascunhos de agora. */
export const comOsRascunhos = (texto: string, rascunhos: readonly Rascunho[]): string => [texto.trim(), ...rascunhos.map((r) => `${r.para.toUpperCase()}\n\n${r.texto}`)].join('\n\n\n');

/** O que vai à DMS, inteiro: o que a tela mostra é o que sai. Nenhum nome de cliente. */
export function oQueVaiADms(c: CasoComConta, q: Pick<DeQuemFala, 'marca'>): LinhaDeDados[] {
  return [
    { rotulo: 'Loja', valor: [q.marca, c.loja && c.loja !== q.marca ? c.loja : ''].filter(Boolean).join(', ') },
    { rotulo: 'O que houve', valor: tituloDoCaso(c) },
    { rotulo: 'Quando', valor: c.foiEm ? emQue(naHoraDaLoja(c, c.foiEm), c.hoje) : 'Ainda não se sabe' },
    { rotulo: 'A loja soube', valor: emQue(naHoraDaLoja(c, c.soubeEm), c.hoje) },
    { rotulo: 'Quantos clientes', valor: quemEQuantos({ ...c.alcance, equipe: null, candidatos: null }) ?? 'Ainda não se sabe' },
  ];
}

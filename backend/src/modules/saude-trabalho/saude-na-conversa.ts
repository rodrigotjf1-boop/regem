import { deFora } from '../governo/governo.textos';
import { foiAtendida, USAVA, type CasoNaTela, type LinhaNoCaso } from './acidente-na-tela';
import { oQueFaltaNaFicha } from './contas-do-acidente';
import type { AcidenteDitado, ItemPerguntado, RespostasDitadas } from './ditado-do-acidente';
import { diaBr, minuscula, nomes, ONDE_FICA, plural, quandoFoi, type Faixa } from './frases-da-saude';
import type { ItemNaTela, LinhaDaLoja, LojaNaTela, ParteDaGaveta } from './loja-na-tela';
import type { DadoDaGaveta, GavetaDaPessoa, LinhaDaGaveta, Selo } from './pessoa-na-tela';
import { PARTES_DO_CORPO, PALAVRAS_DO_TREINO } from './regras-da-saude';
import type { ListaDosAcidentes } from './saude-acidentes.service';
import type { ListaDaEquipe } from './saude-trabalho.service';
import type { Maquina } from './no-titulo';

// A SAÚDE E SEGURANÇA NA CONVERSA COM O MISTER (fase SS4): o que a tela daquela pessoa mostra, no tamanho de uma conversa, e as mensagens das três ações.
// Funções puras: as contas e as frases são as da tela, já escritas (V74).
//
// Do acidente, a IA recebe só o que serve para lembrar do prazo: em que pé está, o que falta responder e quantas horas a pessoa já tinha trabalhado. O que
// ela fazia, a parte do corpo e onde foi atendida ficam na ficha.

type Dados = Record<string, unknown>;

/** Quantas pessoas, tarefas, casos e lojas cabem numa resposta. */
export const NA_CONVERSA = { pessoas: 20, pede: 8, casos: 12, tarefas: 10, lojas: 6 } as const;
export const COMO_FALAR = {
  equipe:
    'O Regem não tem resultado de exame, atestado nem motivo de afastamento: se perguntarem, diga "Não sei e não guardo. Tenho só o dia em que saiu e o dia em que volta". Se alguém pode ou não trabalhar, quem diz é o médico, no papel dele.',
  loja: 'Você cobra a data e cada ação. Quem avalia o risco é um técnico, olhando a cozinha: você não faz o programa de riscos.',
  acidentes:
    'Não dê orientação médica, não diga que não foi acidente de trabalho nem de quem foi a culpa, e nunca diga "foi comunicado" sem o número da comunicação. O que aconteceu, a parte do corpo e onde a pessoa foi atendida estão na ficha, na tela.',
  maquina: 'Só passe a tarefa a quem está em quemPodeReceber. Quem está em treinaramForaDoTurno tem o treino e não está no turno: diga isso antes de propor.',
} as const;

const daTela = (t: string | null | undefined, max = 260): string => deFora(t ?? '', max);
const semPonto = (t: string): string => t.replace(/[.\s]+$/, '');
/** "Luva de aço: entregue em 02/02/2027 (Falta confirmar)". */
const escrita = (l: { titulo: string; texto: string; selo?: Selo | null }): string => `${daTela(l.titulo, 120)}${l.texto ? `: ${semPonto(daTela(l.texto))}` : ''}${l.selo ? ` (${l.selo.texto})` : ''}`;
const oDado = (d: DadoDaGaveta): string => `${d.rotulo}: ${daTela(d.valor)}${d.sub ? ` (${daTela(d.sub)})` : ''}`;
const aFaixa = (f: Faixa): string => `${semPonto(f.titulo)}. ${f.texto}`.trim();
/** Os primeiros, e quantos ficaram na tela. */
const osPrimeiros = <T>(l: readonly T[], max: number, oQue: string): { [k: string]: unknown } => ({ [oQue]: l.slice(0, max), ...(l.length > max ? { mais: `Há mais ${l.length - max} na tela.` } : {}) });

// ─── A equipe ────────────────────────────────────────────────────────────────

/** Quem não está em dia, na ordem da tela, e o que pede alguém. */
export function equipeNaConversa(l: ListaDaEquipe): Dados {
  const pedem = l.linhas.filter((x) => x.situacao !== 'ok');
  const c = l.contagem;
  return {
    ...(l.faixa ? { resumo: aFaixa(l.faixa) } : {}),
    oQuePedeAPessoa: l.pede.slice(0, NA_CONVERSA.pede).map(escrita),
    quantas: { pessoas: c.todos, exameAntes: c.antes, venceLogo: c.vence, faltaAlgo: c.falta, emDia: c.ok },
    ...osPrimeiros(
      pedem.map((x) => ({ nome: daTela(x.nome, 80), funcao: daTela(x.funcao, 60), loja: x.loja, situacao: x.selo.texto, porQue: x.frase, exame: x.exame.vale, treinos: x.treinos, equipamento: x.equipamento })),
      NA_CONVERSA.pessoas, 'naoEstaoEmDia',
    ),
    oQueCadaFuncaoPede: l.cadaFuncao.map((g) => `${g.nome}: ${minuscula(g.selo)}${g.maquinas.length ? `; treino antes de usar ${nomes(g.maquinas.map(minuscula))}` : ''}`),
    comoFalar: COMO_FALAR.equipe,
  };
}

const daGaveta = (l: LinhaDaGaveta): string => escrita(l);
export const pessoaNaConversa = (g: GavetaDaPessoa): Dados => ({
  nome: daTela(g.nome, 80), funcao: daTela(g.funcao, 60), loja: g.loja, situacao: aFaixa(g.topo),
  exame: [...g.exame.dados.map(oDado), ...(g.exame.mudanca ? [daGaveta(g.exame.mudanca)] : [])],
  treinos: g.treinos.map(daGaveta), equipamento: g.equipamento.map(daGaveta),
  ...(g.esperando ? { faltaElaConfirmar: g.esperando.texto } : {}),
  ...(g.soLe ? { soLeitura: g.soLe } : {}),
  comoFalar: COMO_FALAR.equipe,
});

// ─── A loja ──────────────────────────────────────────────────────────────────

const daLoja = (l: LinhaDaLoja): string => escrita(l);
const aParte = (p: ParteDaGaveta): Dados => ({
  titulo: p.titulo,
  ...(p.frase ? { escrito: `"${daTela(p.frase.texto)}" (${daTela(p.frase.sub, 120)})` } : {}),
  linhas: [...p.dados.map(oDado), ...p.linhas.map(daLoja), ...p.pontos.map((x) => daTela(x))],
  ...(p.dica ? { saiba: p.dica } : {}),
});
/** Cada máquina é um item: "maquina:moedor". */
const ehOItem = (i: ItemNaTela, item: ItemPerguntado): boolean => i.chave === item || i.chave.startsWith(`${item}:`);
const emUmaLinha = (i: ItemNaTela): string => `${daTela(i.nome, 80)}: ${semPonto(daTela(i.sub))} (${i.selo})`;
const doItem = (i: ItemNaTela): Dados => ({ nome: daTela(i.nome, 80), situacao: i.selo, resumo: aFaixa(i.gaveta.topo), partes: i.gaveta.partes.map(aParte) });

export function lojaNaConversa(l: LojaNaTela, item: ItemPerguntado | null): Dados {
  const base = { loja: l.loja.nome, resumo: aFaixa(l.faixa), comoFalar: COMO_FALAR.loja };
  if (item) {
    const achados = l.itens.filter((i) => ehOItem(i, item));
    const texto = item === 'programa' ? l.dialogos?.escrever : null;
    return {
      ...base,
      ...(achados.length ? { itens: achados.map(doItem) } : { naoTem: 'Esta loja não tem esse item na tela dela.' }),
      ...(texto ? { textoParaQuemFezOPrograma: texto.texto } : {}),
    };
  }
  return {
    ...base,
    itens: l.itens.map(emUmaLinha),
    acoesDoPrograma: { quantas: l.acoes.conta, quais: l.acoes.linhas.map(daLoja) },
    quandoAEquipeCrescer: [l.cresce.texto, ...l.cresce.linhas.map(daLoja)],
  };
}

/** O presidente que não disse a loja: o que pede atenção em cada uma ou, com o item, como ele está em cada uma. */
export const lojasNaConversa = (l: readonly LojaNaTela[], item: ItemPerguntado | null, quantas: number): Dados => ({
  lojas: l.map((x) => ({ loja: x.loja.nome, resumo: aFaixa(x.faixa), itens: x.itens.filter((i) => (item ? ehOItem(i, item) : i.tom === 'crit' || i.tom === 'warn')).map(emUmaLinha) })),
  ...(quantas > l.length ? { mais: `Há mais ${plural(quantas - l.length, 'loja', 'lojas')} na tela.` } : {}),
  paraVerUmaInteira: 'Consulte de novo com o nome em loja.', comoFalar: COMO_FALAR.loja,
});

// ─── Os acidentes ────────────────────────────────────────────────────────────

export const acidentesNaConversa = (l: ListaDosAcidentes): Dados => ({
  quantos: { faltaComunicar: l.contagem.comunicar, comOContador: l.contagem.com_contador, comunicados: l.contagem.comunicado },
  ...osPrimeiros(l.linhas.map((x) => ({ quem: daTela(x.nome, 80), sub: daTela(x.sub, 120), quando: x.quando, situacao: x.selo.texto, falta: x.frase })), NA_CONVERSA.casos, 'casos'),
  comoFalar: COMO_FALAR.acidentes,
});

/** O que ainda falta na ficha, com as palavras da tela. */
export const oQueFalta = (r: CasoNaTela['respostas']): string[] => [
  ...oQueFaltaNaFicha(r), ...(r.parte === null ? ['a parte do corpo'] : []), ...(r.atendida === null ? ['se a pessoa foi atendida'] : []),
  ...(r.equipamento === null ? ['se estava com o equipamento de proteção'] : []),
];
const JA_TINHA = 'Já tinha trabalhado';
const noCaso = (l: LinhaNoCaso): string => escrita(l);
/** Um caso, sem o que aconteceu: em que pé está, os prazos, o que fazer agora e o que falta responder. */
export function casoNaConversa(c: CasoNaTela): Dados {
  const horas = c.ficha.dados.find((d) => d.rotulo === JA_TINHA);
  const falta = oQueFalta(c.respostas);
  return {
    quem: daTela(c.nome, 80), sub: daTela(c.sub, 120), situacao: aFaixa(c.faixa),
    oQueFazerAgora: c.fazer.map(noCaso), prazos: c.prazos.linhas.map(noCaso), sobreOsPrazos: c.prazos.dica,
    ...(horas ? { jaTinhaTrabalhado: `${horas.valor}${horas.sub ? ` (${horas.sub})` : ''}` } : {}),
    ...(falta.length ? { faltaResponder: falta } : { fichaCompleta: true }),
    fotosDoLugar: c.ficha.fotos.length, comoFalar: COMO_FALAR.acidentes,
  };
}

// ─── A máquina ───────────────────────────────────────────────────────────────

/** A tarefa de hoje de uma máquina que está sem dono, ou com quem não tem o treino. */
export interface TarefaSemTreino {
  id: string;
  titulo: string;
  horario: string | null;
  loja: { id: string; nome: string };
  dono: { id: string; nome: string } | null;
  maquina: Maquina;
  porque: string;
  treinaram: Array<{ id: string; nome: string }>;
  quem: Array<{ id: string; nome: string }>;
}
export const nomeDaTarefa = (t: Pick<TarefaSemTreino, 'titulo' | 'horario'>): string => `"${daTela(t.titulo, 120)}"${t.horario ? `, às ${t.horario}` : ''}`;
export function maquinaNaConversa(l: LojaNaTela, tarefas: readonly TarefaSemTreino[]): Dados {
  const maquinas = l.itens.filter((i) => i.chave.startsWith('maquina:'));
  return {
    loja: l.loja.nome,
    ...(maquinas.length ? { maquinas: maquinas.map(doItem) } : { nenhumaMaquina: 'Esta loja não tem moedor, serra nem amaciador anotado, nem tarefa que fale deles.' }),
    tarefasDeHojeSemTreino: tarefas.slice(0, NA_CONVERSA.tarefas).map((t) => ({
      tarefa: daTela(t.titulo, 120), ...(t.horario ? { as: t.horario } : {}), estaCom: t.dono ? daTela(t.dono.nome, 80) : 'ninguém', porQue: t.porque,
      quemPodeReceber: t.quem.map((p) => daTela(p.nome, 80)), treinaramForaDoTurno: t.treinaram.filter((p) => !t.quem.some((q) => q.id === p.id)).map((p) => daTela(p.nome, 80)),
    })),
    comoFalar: COMO_FALAR.maquina,
  };
}

// ─── O canal para reclamar ───────────────────────────────────────────────────

/** O que vai no mural: só o canal, sem dizer por que ele está sendo lembrado. */
export const cartazDoCanal = (canal: string): string => `Precisa falar de algo que não está certo no trabalho? Existe um canal para isso, e ninguém precisa dizer o nome: ${canal}. Vale para toda a equipe.`;
const NAO_ANOTE = 'Não anote o assunto nem o nome de ninguém, e não pergunte o que houve: a reclamação tem um caminho próprio, que protege quem fala.';
export const canalNaConversa = (canal: string | null, presidente: boolean): Dados =>
  canal
    ? { canal, comoFalar: `${NAO_ANOTE} Passe este canal. Se a pessoa quiser lembrar o canal à equipe toda, proponha o texto do cartaz com escrever_recado, sem dizer por quê.`, textoDoCartaz: cartazDoCanal(canal) }
    : {
        canal: null,
        comoFalar: `${NAO_ANOTE} A empresa ainda não cadastrou o canal. ${presidente ? 'Ele se cadastra' : 'Quem cadastra é o presidente,'} em ${ONDE_FICA.ajustes.texto}, em "O canal para reclamar sem dar o nome".`,
      };

// ─── As três ações: o que a mensagem mostra ──────────────────────────────────

/** `linhas`: como vai na mensagem com os botões. `semNome`: para a IA, a memória e a auditoria. */
export interface VouFazer {
  titulo: string;
  linhas: string[];
  semNome: string[];
}

const diaEHora = (dia: string, hora: string | null | undefined, hoje: string): string => `${quandoFoi(dia, hoje)}${hora ? `, às ${hora}` : ''}`;
/** O que se respondeu, com os nomes da ficha da tela. */
export function linhasDaFicha(r: RespostasDitadas): string[] {
  const atendida = foiAtendida(r);
  return [
    ...(r.onde ? [`Onde: ${r.onde}`] : []), ...(r.fazia ? [`O que fazia: ${r.fazia}`] : []), ...(r.parte ? [`Parte do corpo: ${minuscula(PARTES_DO_CORPO[r.parte])}`] : []),
    ...(r.viu ? [`Quem viu: ${r.viu}`] : []), ...(atendida ? [`Foi atendida: ${minuscula(atendida)}`] : []), ...(r.equipamento ? [`Equipamento de proteção: ${minuscula(USAVA[r.equipamento])}`] : []),
  ];
}
const quantasRespostas = (n: number): string[] => (n ? [`${plural(n, 'resposta', 'respostas')} da ficha`] : []);

/** `funcao`: a do cadastro. É por ela que se vê, antes do toque, se a Bia é a certa. */
export function vouAbrir(a: AcidenteDitado, loja: string, hoje: string, funcao: string | null): VouFazer {
  const respostas = linhasDaFicha(a.respostas);
  return {
    titulo: 'Abrir a ficha de quem se machucou',
    linhas: [`Quem: ${a.pessoa.nome}${funcao ? `, ${minuscula(funcao)}` : ''}`, `Loja: ${loja}`, `Quando: ${diaEHora(a.dia, a.hora, hoje)}${a.hora ? '' : ' (falta a hora)'}`, ...respostas],
    semNome: [`Loja: ${loja}`, `Quando: ${diaEHora(a.dia, null, hoje)}`, ...quantasRespostas(respostas.length)],
  };
}
export function vouAnotar(c: Pick<CasoNaTela, 'nome' | 'loja' | 'hoje' | 'respostas'>, r: RespostasDitadas): VouFazer {
  const quando = r.dia || r.hora ? [`Quando: ${diaEHora(r.dia ?? c.respostas.dia, r.hora ?? c.respostas.hora, c.hoje)}`] : [];
  const linhas = [...quando, ...linhasDaFicha(r)];
  return {
    titulo: 'Guardar na ficha do acidente', linhas: [`De quem: ${c.nome}, ${quandoFoi(c.respostas.dia, c.hoje)}`, ...linhas], semNome: [`Loja: ${c.loja.nome}`, ...quantasRespostas(linhas.length)],
  };
}
export function vouPassar(t: TarefaSemTreino, para: { id: string; nome: string }): VouFazer {
  const { de } = PALAVRAS_DO_TREINO[t.maquina];
  const noTurno = t.quem.some((p) => p.id === para.id);
  const linhas = [
    `Tarefa: ${nomeDaTarefa(t)}, de hoje`, `Loja: ${t.loja.nome}`, t.dono ? `Está com: ${t.dono.nome}` : 'Está sem dono', `Vai para: ${para.nome}`,
    `${para.nome} tem o treino ${de}${noTurno ? ' e está no turno' : ', e não está no turno'}`,
  ];
  return { titulo: 'Passar a tarefa da máquina', linhas, semNome: linhas };
}

// ─── Depois do toque ─────────────────────────────────────────────────────────

const PEDE_A_FOTO = 'Se der, mande aqui uma foto do lugar, sem a pessoa na foto. O papel do médico não precisa vir para cá: ele vai dela direto ao contador.';
const aindaFalta = (falta: readonly string[]): string[] => (falta.length ? [`Ainda falta saber: ${nomes([...falta])}. Pode me responder aqui.`] : []);

export interface Aberto {
  /** A frase do servidor, com o prazo. */
  feito: string;
  repetido: boolean;
  /** A ficha como ficou. Nula: não deu para ler de novo. */
  caso: CasoNaTela | null;
  /** Ficou de fora: por que as respostas não entraram junto. */
  semRespostas: string | null;
  /** O presidente recebe o aviso do prazo? Nulo: quem abriu é ele. */
  avisa: boolean | null;
  aqui: string;
}
export function abriu({ feito, repetido, caso, semRespostas, avisa, aqui }: Aberto): string {
  const primeira = repetido ? 'Esta ficha já estava aberta.' : `${feito} Vale mesmo que a pessoa não fique fora.${avisa ? ' O presidente recebe o meu aviso em alguns minutos.' : ''}`;
  return [
    primeira, ...(semRespostas ? [`O que você me contou ainda não entrou na ficha: ${semRespostas}`] : []), ...(caso?.ficha.fotos.length ? [] : [PEDE_A_FOTO]),
    ...aindaFalta(caso ? oQueFalta(caso.respostas) : []), `A ficha: ${aqui}`,
  ].join('\n\n');
}
/** Guardou uma resposta. Com a ficha pronta, o próximo passo é da tela: mandar ao contador, com o PIN. */
export function anotou(feito: string, caso: CasoNaTela | null, aqui: string): string {
  const pronta = caso?.momento === 'comunicar';
  return [feito, ...aindaFalta(caso ? oQueFalta(caso.respostas) : []), pronta ? `Para ver e mandar ao contador: ${aqui}` : `A ficha: ${aqui}`].join('\n\n');
}
export function passou(t: Pick<TarefaSemTreino, 'titulo' | 'dono' | 'maquina'>, para: string): string {
  const { de } = PALAVRAS_DO_TREINO[t.maquina];
  return `Passei "${daTela(t.titulo, 120)}" para ${para}.${t.dono ? ` Enquanto ${t.dono.nome} não treinar, a tarefa ${de} não cai para essa pessoa.` : ''}`;
}

/** "Bia, ontem": como a mensagem lembra de qual caso se fala. */
export const qualCaso = (c: Pick<CasoNaTela, 'nome' | 'respostas' | 'hoje'>): string => `${c.nome}, ${c.respostas.dia === c.hoje ? 'hoje' : diaBr(c.respostas.dia)}`;

import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { QUEM_RECEBE } from '../pacote-contador/pacote.avulso';
import type { PapelMandado } from '../pacote-contador/pacote-avulso.service';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import type { CasoLido, OCaso } from './acidentes.leitura';
import { contaDasAcoes, situacaoDaAcao, subDaAcao } from './contas-da-loja';
import {
  deOndeSairamAsHoras, faixaDoCaso, horasEscritas, linhasDosPrazos, momentoDoCaso, oQueFaltaNaFicha, perguntasQueFaltam, recadoAoSindicato, recadoDaCopia, recadoDoPapel, seloDoPrazo,
  situacaoDoCaso, textoParaOContador, tituloParaOContador, HORA_DA_PERGUNTA, type Momento, type SituacaoDoCaso,
} from './contas-do-acidente';
import { porQueRever } from './contas-da-loja';
import { comMaiuscula, diaBr, diaComSemana, horaNaTela, minuscula, noDia, nomes, plural, quandoFoi, type Faixa, type PedeVoce } from './frases-da-saude';
import { textoAQuemFez, type ParteDaGaveta } from './loja-na-tela';
import type { DadoDaGaveta, Selo } from './pessoa-na-tela';
import { COM_O_EQUIPAMENTO, FONTES, PARTES_DO_CORPO, type ComOEquipamento } from './regras-da-saude';

// UM ACIDENTE NA TELA: a linha da lista, o que fazer agora em cada momento, os prazos, a ficha e o que cada diálogo já abre escrito. Sem
// banco. A tela só desenha o que vem daqui, e a prova são os quatro momentos do script do protótipo (`acidente-na-tela.spec.ts`).
//
// Nada aqui diz o que a pessoa teve nem de quem foi a culpa, e "comunicado" só com o número da comunicação.

export type FazerNoCaso =
  /** A ficha e o que se responde nela. */
  | 'ficha' | 'equipamento' | 'foto' | 'ver_foto' | 'tirar_foto' | 'afastamento'
  /** O contador: o texto com o PIN, a cópia do que foi (o alvo é o papel) e o número. */
  | 'mandar' | 'ver_papel' | 'numero'
  /** Os textos prontos. O alvo é qual deles. */
  | 'recado'
  /** Depois: por que aconteceu, e a ação já escrita (o alvo é o texto dela). */
  | 'causa' | 'acao_nova'
  /** O que se resolve em outra tela. */
  | 'abrir_ponto' | 'abrir_loja'
  | 'desfazer';
export interface BotaoDoCaso {
  fazer: FazerNoCaso;
  rotulo: string;
  alvo: string | null;
  destaque: boolean;
}
export interface LinhaNoCaso {
  chave: string;
  titulo: string;
  texto: string;
  selo: Selo | null;
  botoes: BotaoDoCaso[];
}
export type Recado = 'papel' | 'copia' | 'sindicato' | 'programa';

export interface CasoNaLista {
  id: string;
  nome: string;
  /** "Auxiliar de cozinha · Loja Centro". */
  sub: string;
  quando: string;
  situacao: SituacaoDoCaso | 'desfeito';
  selo: Selo;
  frase: string;
}
export interface DialogosDoCaso {
  ficha: { de: string; ate: string; partes: Array<{ valor: string; texto: string }> };
  equipamento: { titulo: string; opcoes: Array<{ valor: ComOEquipamento; titulo: string; sub: string }>; dica: string };
  /** Nulo: já há o número. `impede`: por que não dá para mandar por aqui, e onde se resolve. O texto continua lá, para copiar. */
  mandar: { titulo: string; texto: string; pessoas: Array<{ id: string; nome: string }>; impede: { frase: string; onde: { texto: string; rota: string } | null } | null } | null;
  numero: { de: string; ate: string };
  afastamento: Array<{ id: string; texto: string }>;
  recados: Partial<Record<Recado, { titulo: string; texto: string }>>;
  /** O que falhou e o que muda: a equipe da loja e até quando se marca uma ação. Nulo: a loja fechou, ou ainda não é a hora. */
  causa: { de: string; ate: string; pessoas: Array<{ id: string; nome: string }> } | null;
}
export interface CasoNaTela {
  id: string;
  versao: string;
  hoje: string;
  presidente: boolean;
  podeGravar: boolean;
  momento: Momento;
  nome: string;
  sub: string;
  loja: { id: string; nome: string };
  faixa: Faixa;
  fazer: LinhaNoCaso[];
  prazos: { linhas: LinhaNoCaso[]; dica: string; fontes: Array<NonNullable<ParteDaGaveta['fonte']>> };
  ficha: { dados: DadoDaGaveta[]; fotos: Array<{ id: string; sub: string }>; botoes: BotaoDoCaso[] };
  papeis: LinhaNoCaso[];
  acoes: { conta: string; linhas: LinhaNoCaso[] };
  /** As respostas como estão, para o diálogo abrir preenchido. */
  respostas: {
    dia: string; hora: string | null; onde: string | null; fazia: string | null; viu: string | null; parte: string | null; atendida: boolean | null; atendidaOnde: string | null; atendidaHora: string | null;
    equipamento: ComOEquipamento | null; afastamento: string | null; numero: string | null; numeroEm: string | null; oQueFalhou: string | null;
  };
  dialogos: DialogosDoCaso;
}
export interface QuemOlha {
  presidente: boolean;
  /** Falso para quem só lê. */
  grava: boolean;
  /** O instante em que o caso foi lido. */
  agora: Date;
}

/** Quantas fotos do lugar cabem. */
export const FOTOS_DO_CASO = 5;
/** Até quando se marca uma ação, como em `saude-acoes.service.ts`. */
const MESES_DA_ACAO = 24;

const botao = (fazer: FazerNoCaso, rotulo: string, alvo: string | null = null, destaque = false): BotaoDoCaso => ({ fazer, rotulo, alvo, destaque });
const linha = (chave: string, titulo: string, texto: string, botoes: BotaoDoCaso[] = [], selo: Selo | null = null): LinhaNoCaso => ({ chave, titulo, texto, selo, botoes });
const dado = (rotulo: string, valor: string, sub: string | null = null): DadoDaGaveta => ({ rotulo, valor, sub });
const fonte = (f: keyof typeof FONTES) => ({ nome: FONTES[f].nome, url: FONTES[f].url, lidaEm: FONTES[f].lidaEm });

const semPonto = (t: string): string => t.replace(/\.$/, '');
const subDe = (x: CasoLido): string => [x.pessoa.funcao, x.loja.nome].filter(Boolean).join(' · ');
const quandoFoiOCaso = (x: CasoLido): string => `${diaComSemana(x.caso.dia, x.loja.hoje)}${x.caso.hora ? `, às ${x.caso.hora}` : ''}`;
/** Um instante no relógio da loja: "às 10:20", "ontem, às 10:20", "na segunda, 22/02, às 10:20". */
export function quandoEm(x: Pick<CasoLido, 'loja'>, em: Date): string {
  const dia = dataNoFusoDaLoja(em, x.loja.fuso);
  const hora = `às ${horaNaTela(em, x.loja.fuso)}`;
  return dia === x.loja.hoje ? hora : `${quandoFoi(dia, x.loja.hoje)}, ${hora}`;
}

// ─── A lista ─────────────────────────────────────────────────────────────────

export function casoNaLista(x: CasoLido): CasoNaLista {
  const { hoje } = x.loja;
  const base = { id: x.id, nome: x.pessoa.nome, sub: subDe(x), quando: comMaiuscula(quandoFoiOCaso(x)) };
  if (x.desfeito)
    return { ...base, situacao: 'desfeito', selo: { tom: 'neu', texto: 'Aberto por engano' }, frase: `Saiu da lista em ${diaBr(dataNoFusoDaLoja(x.desfeito.em, x.loja.fuso))}` };
  const situacao = situacaoDoCaso(x.caso);
  const faltam = perguntasQueFaltam(x.caso).length;
  const frase =
    situacao === 'comunicado' ? `Comunicado em ${diaComSemana(x.caso.numeroEm!, hoje)}`
      : situacao === 'com_contador' ? 'Falta o número da comunicação'
        : `Comunicar até ${diaComSemana(x.prazos.comunicar, hoje)}${faltam ? `. ${faltam === 1 ? 'Falta 1 resposta' : `Faltam ${faltam} respostas`}` : ''}`;
  return { ...base, situacao, selo: seloDoPrazo(x.caso, x.prazos.comunicar, hoje), frase };
}

/** No alto da Equipe, antes de tudo: até quando comunicar, ou o número que falta. Só para quem vê os acidentes. */
export function oAcidentePede(x: CasoLido): PedeVoce {
  const { hoje, id: loja } = x.loja;
  const { comunicar } = x.prazos;
  const passou = comunicar < hoje;
  const [titulo, texto] =
    situacaoDoCaso(x.caso) === 'com_contador'
      ? [`Falta o número da comunicação de ${x.pessoa.nome}`, passou ? `O prazo passou ${noDia(comunicar, hoje)}. Cobre o contador` : 'O contador já recebeu. Só acaba com o número']
      : [
          `${x.pessoa.nome} se machucou ${quandoFoi(x.caso.dia, hoje)}`,
          passou ? `O prazo para comunicar passou ${noDia(comunicar, hoje)}. Comunique hoje` : `Comunicar até ${diaComSemana(comunicar, hoje)}${comunicar === hoje ? ', que é hoje' : ''}`,
        ];
  return { chave: `acidente:${x.id}`, titulo, texto, fazer: 'acidente', pessoas: [], loja, caso: x.id };
}

// ─── O que fazer agora ───────────────────────────────────────────────────────

const PERGUNTAS = ['', 'uma pergunta', 'duas perguntas', 'três perguntas'];
/** O papel mais novo de cada pessoa do escritório. */
const osDeAgora = (papeis: readonly PapelMandado[]): PapelMandado[] => papeis.filter((p, i) => papeis.findIndex((o) => (o.pessoaId ?? o.nome) === (p.pessoaId ?? p.nome)) === i);

function daPeca(o: OCaso): string {
  return o.peca?.comArtigo ?? 'o equipamento de proteção';
}
function doEquipamento(o: OCaso): LinhaNoCaso[] {
  const { caso } = o.x;
  if (caso.equipamento === 'estava' || caso.equipamento === 'sem') return [];
  const soEla = momentoDoCaso(caso) === 'comunicar' && caso.parte !== null && caso.atendida !== null && caso.equipamento === null;
  const texto = caso.equipamento === 'nao_sei' ? 'Ninguém sabia dizer. Se alguém lembrar, responda' : soEla ? 'É a única resposta que falta. Não é para achar culpado' : 'Ainda falta responder';
  return [linha('equipamento', `Estava com ${daPeca(o)}?`, texto, [botao('equipamento', 'Responder')])];
}
function doResto(o: OCaso): LinhaNoCaso[] {
  const { parte, atendida } = o.x.caso;
  const faltam = [...(parte === null ? ['a parte do corpo'] : []), ...(atendida === null ? ['se a pessoa foi atendida'] : [])];
  return faltam.length ? [linha('completar', 'Completar a ficha', `Falta ${nomes(faltam)}`, [botao('ficha', 'Responder')])] : [];
}
const daFoto = (o: OCaso): LinhaNoCaso[] => (o.fotos.length ? [] : [linha('foto', 'Uma foto do lugar', 'Sem a pessoa na foto', [botao('foto', 'Mandar')])]);
const doPapelDoMedico = (o: OCaso): LinhaNoCaso[] =>
  o.x.caso.atendida === false ? [] : [linha('papel', 'O papel do médico', 'Peça à pessoa que mande direto ao contador', [botao('recado', 'Ver o recado', 'papel')])];

/** Mandar ao contador, com o que aconteceu com o último envio. `assim`: ainda faltam respostas, e o prazo não espera. */
function doEnvio(o: OCaso, assim: boolean): LinhaNoCaso {
  const { impede } = o.quemRecebe;
  const agora = osDeAgora(o.x.papeis).filter((p) => p.parado === null);
  const naoSaiu = agora.find((p) => p.situacao === 'nao_saiu');
  const saindo = agora.filter((p) => p.situacao === 'saindo');
  const titulo = assim ? 'Mandar ao contador assim mesmo' : 'Mandar ao contador';
  if (impede) return linha('mandar', titulo, impede.frase, [botao('mandar', 'Ver o texto', null, true)]);
  if (naoSaiu) return linha('mandar', titulo, naoSaiu.frase ?? 'O último envio não saiu', [botao('mandar', 'Mandar de novo', null, true)], { tom: 'crit', texto: 'Não saiu' });
  if (saindo.length) return linha('mandar', titulo, `Para ${nomes(saindo.map((p) => p.nome))}: ${minuscula(semPonto(saindo[0].frase ?? 'O e-mail está saindo'))}`, [botao('mandar', 'Mandar de novo')], { tom: 'info', texto: 'Saindo' });
  const texto = assim ? `O prazo ${o.x.prazos.comunicar < o.x.loja.hoje ? 'passou' : 'é hoje'}. O que falta vai como "não sei"` : 'Ele envia a comunicação. Sai com o seu PIN';
  return linha('mandar', titulo, texto, [botao('mandar', 'Ver e mandar', null, !assim)]);
}
const doNumero = (destaque: boolean): LinhaNoCaso => linha('numero', 'Guardar o número da comunicação', 'O contador manda', [botao('numero', 'Anotar', null, destaque)]);
/** Sem quem receba por aqui, o texto vai por fora, e o número volta por fora. */
const doNumeroPorFora = (o: OCaso): LinhaNoCaso[] => (o.quemRecebe.impede ? [doNumero(false)] : []);

function naFicha(o: OCaso): LinhaNoCaso[] {
  const { caso, prazos, loja } = o.x;
  const faltam = perguntasQueFaltam(caso);
  const quais = faltam.map((p) => (p === 'hora' ? 'a hora' : p === 'viu' ? 'quem viu' : caso.fazia ? 'onde foi' : 'o que a pessoa fazia'));
  const urgente = prazos.comunicar <= loja.hoje;
  return [
    linha('cuidar', 'Cuidar da pessoa', 'Eu não dou orientação médica'),
    linha('perguntas', `Responder ${PERGUNTAS[faltam.length]}`, comMaiuscula(nomes(quais)), [botao('ficha', 'Responder', null, true)]),
    ...daFoto(o),
    linha('maquina', 'Parar a máquina?', 'Quem decide é quem está na loja. Eu não desligo máquina'),
    ...(urgente ? [doEnvio(o, true), ...doNumeroPorFora(o)] : []),
  ];
}
const paraComunicar = (o: OCaso): LinhaNoCaso[] => [doEnvio(o, false), ...doEquipamento(o), ...doPapelDoMedico(o), ...doResto(o), ...daFoto(o), ...doNumeroPorFora(o)];

/** O que o contador tem está velho, ou o link dele não abre mais. */
function paraMandarDeNovo(o: OCaso): LinhaNoCaso[] {
  const novo = o.x.papeis[0];
  const pediu = osDeAgora(o.x.papeis).find((p) => p.pediuOutroEm !== null && !p.vale);
  const mudou = !novo || o.x.mudouEm > new Date(novo.em);
  if (!mudou && novo.situacao !== 'mandado')
    return [linha('de_novo', 'A ficha corrigida ainda não chegou', novo.frase ?? (novo.situacao === 'saindo' ? 'Está saindo. Abra de novo em alguns minutos' : 'O envio não saiu'), [botao('mandar', 'Mandar de novo')])];
  if (mudou) return [linha('de_novo', 'Mandar a ficha corrigida', 'Ela mudou depois que foi ao contador', [botao('mandar', 'Ver e mandar')])];
  return pediu ? [linha('de_novo', `${pediu.nome} pediu outro link`, 'O de antes não abre mais', [botao('mandar', 'Ver e mandar')])] : [];
}
const comOContador = (o: OCaso): LinhaNoCaso[] => [
  doNumero(true),
  linha('copias', 'As cópias', 'Uma para a pessoa e uma para o sindicato, depois do número'),
  ...doEquipamento(o), ...paraMandarDeNovo(o), ...doResto(o),
];

function depois(o: OCaso): LinhaNoCaso[] {
  const { caso, loja } = o.x;
  const l = o.loja;
  const p = l?.programa ?? null;
  const novos = (l?.conta.mudou ?? []).filter((m) => m.tipo === 'aparelho').map((m) => m.texto.replace(/^aparelho novo: /, ''));
  const cozinha = (l?.pessoas ?? []).filter((x) => x.p.grupo === 'cozinha').length;
  const aberto = o.x.aberto.em;
  const jaTreina = (l?.acoes ?? []).some((a) => a.em >= aberto && /trein/i.test(a.oQue));
  return [
    ...(caso.oQueFalhou ? [] : [linha('causa', 'Entender por que aconteceu', 'A norma pede por escrito', [botao('causa', 'Escrever', null, true)])]),
    ...(l && !p ? [linha('programa', 'O programa de riscos', `${loja.nome} ainda não anotou o dela. Depois de um acidente, ele é revisto`, [botao('abrir_loja', 'Abrir')])] : []),
    ...(p && p.feitoEm <= caso.dia ? [linha('programa', 'Avisar quem fez o programa de riscos', 'Depois de um acidente, ele é revisto', [botao('recado', 'Ver o texto', 'programa')])] : []),
    ...(novos.length && cozinha && !jaTreina
      ? [linha('treinar', novos.length === 1 ? 'Treinar a cozinha no aparelho novo' : 'Treinar a cozinha nos aparelhos novos', `${plural(cozinha, 'pessoa', 'pessoas')}. ${comMaiuscula(nomes(novos))}`, [
          botao('acao_nova', 'Marcar', `Treinar a cozinha: ${nomes(novos)}`.slice(0, 160)),
        ])]
      : []),
    linha('copias', 'As cópias', 'Uma para a pessoa e uma para o sindicato', [botao('recado', 'Para a pessoa', 'copia'), botao('recado', 'Para o sindicato', 'sindicato')]),
    ...doEquipamento(o),
  ];
}

const O_QUE_FAZER: Record<Momento, (o: OCaso) => LinhaNoCaso[]> = { ficha: naFicha, comunicar: paraComunicar, com_contador: comOContador, comunicado: depois };
/** O que quem só lê também pode abrir. */
const SO_LER = new Set<FazerNoCaso>(['ver_foto', 'ver_papel', 'recado', 'abrir_ponto', 'abrir_loja']);
const soOsDela = (linhas: LinhaNoCaso[], q: QuemOlha): LinhaNoCaso[] => (q.grava ? linhas : linhas.map((l) => ({ ...l, botoes: l.botoes.filter((b) => SO_LER.has(b.fazer)) })));

// ─── Os prazos e a ficha ─────────────────────────────────────────────────────

const fraseDoAfastamento = (a: { primeiroDia: string; dias: number }, hoje: string): string => `${plural(a.dias, 'dia', 'dias')}, desde ${diaComSemana(a.primeiroDia, hoje)}`;

function osPrazos(o: OCaso): LinhaNoCaso[] {
  const { x } = o;
  const doPonto = x.afastamento ? botao('afastamento', 'Mudar') : o.afastamentos.length ? botao('afastamento', 'Dizer quais') : botao('abrir_ponto', 'Anotar no ponto');
  return linhasDosPrazos(x.caso, x.prazos, x.afastamento?.dias ?? null, x.loja.hoje).map((p) => linha(p.chave, p.nome, p.texto, p.chave === 'dias_parados' ? [doPonto] : [], p.selo));
}

export const USAVA: Record<ComOEquipamento, string> = { estava: 'Estava usando', sem: 'Não estava usando', nao_sei: 'Ninguém sabe se estava usando' };
/** "Sim, UPA, às 22:10". Nulo: ninguém respondeu. */
export const foiAtendida = (c: { atendida?: boolean | null; atendidaOnde?: string | null; atendidaHora?: string | null }): string | null =>
  c.atendida === null || c.atendida === undefined ? null : !c.atendida ? 'Não' : `Sim${c.atendidaOnde ? `, ${c.atendidaOnde}` : ''}${c.atendidaHora ? `, às ${c.atendidaHora}` : ''}`;
function aFicha(o: OCaso, momento: Momento): DadoDaGaveta[] {
  const { caso: c, pessoa, loja, afastamento, numeroAnotado } = o.x;
  const falta = oQueFaltaNaFicha(c);
  const usava = c.equipamento ? USAVA[c.equipamento] : 'Falta saber se estava usando';
  const naHora = momento === 'ficha';
  const atendida = foiAtendida(c);
  return [
    dado('Quem', pessoa.nome, pessoa.funcao), dado('Quando', comMaiuscula(quandoFoiOCaso(o.x))),
    ...(falta.length ? [dado('O que falta', comMaiuscula(nomes(falta)))] : []),
    ...(naHora ? [] : [dado('Já tinha trabalhado', o.horas.sabe ? horasEscritas(o.horas.minutos) : 'Não sei', deOndeSairamAsHoras(o.horas, (i) => horaNaTela(new Date(i), loja.fuso)))]),
    ...(c.onde ? [dado('Onde', c.onde)] : []), ...(c.fazia ? [dado('O que fazia', c.fazia)] : []),
    ...(c.parte ? [dado('Parte do corpo', PARTES_DO_CORPO[c.parte])] : []), ...(c.viu ? [dado('Quem viu', c.viu)] : []),
    ...(atendida ? [dado('Foi atendida', atendida)] : []),
    ...(naHora && !c.equipamento
      ? []
      : o.peca
        ? [dado(o.peca.nome, o.peca.entregueEm ? `Entregue em ${diaBr(o.peca.entregueEm)}` : 'Sem entrega anotada', usava)]
        : [dado('Equipamento de proteção', usava)]),
    ...(o.fotos.length ? [dado('Foto do lugar', plural(o.fotos.length, 'foto', 'fotos'))] : []),
    ...(afastamento ? [dado('Ficou fora', fraseDoAfastamento(afastamento, loja.hoje), 'Pelo que está no ponto')] : []),
    ...(c.numero ? [dado('Número da comunicação', c.numero, `Saiu ${noDia(c.numeroEm!, loja.hoje)}${numeroAnotado?.por ? `. Anotado por ${numeroAnotado.por}` : ''}`)] : []),
    ...(c.oQueFalhou ? [dado('O que falhou', c.oQueFalhou)] : []),
  ];
}

const SELO_DO_PAPEL = (p: PapelMandado): Selo =>
  p.recebeuEm ? { tom: 'ok', texto: 'Recebeu' }
    : p.situacao === 'nao_saiu' ? { tom: 'crit', texto: 'Não saiu' }
      : p.situacao === 'saindo' ? { tom: 'neu', texto: 'Saindo' }
        : p.abriuEm ? { tom: 'info', texto: 'Abriu' } : { tom: 'info', texto: 'Chegou' };
function doPapel(x: CasoLido, p: PapelMandado): LinhaNoCaso {
  const em = (iso: string): string => quandoEm(x, new Date(iso));
  const partes = [
    p.situacao === 'mandado' ? `Chegou ${em(p.mandadoEm!)}` : (p.frase ?? `Mandado ${em(p.em)}`),
    ...(p.abriuEm ? [`Abriu ${em(p.abriuEm)}`] : []), ...(p.recebeuEm ? [`Confirmou que recebeu ${em(p.recebeuEm)}`] : []),
    ...(p.parado === 'outro' ? ['Trocado por outro'] : p.parado === 'erros' ? ['O link parou: o código foi errado 5 vezes'] : p.parado === 'desfeito' ? ['Cancelado'] : []),
  ];
  return linha(p.id, `Para ${p.nome}`, partes.map(semPonto).join('. '), [botao('ver_papel', 'Ver a cópia', p.id)], SELO_DO_PAPEL(p));
}

// ─── O caso inteiro ──────────────────────────────────────────────────────────

function osDialogos(o: OCaso, q: QuemOlha): DialogosDoCaso {
  const { x, loja: l } = o;
  const { caso, pessoa, loja, prazos } = x;
  const { hoje } = loja;
  const texto = textoParaOContador(caso, { nome: pessoa.nome, funcao: pessoa.funcao, loja: loja.nome }, prazos.comunicar, o.horas, hoje);
  const { impede } = o.quemRecebe;
  const peca = daPeca(o);
  return {
    ficha: { de: somarMeses(hoje, -12), ate: hoje, partes: Object.entries(PARTES_DO_CORPO).map(([valor, t]) => ({ valor, texto: t })) },
    equipamento: {
      titulo: `Estava com ${peca}?`,
      opcoes: [
        { valor: 'estava', titulo: `Estava com ${peca}`, sub: '' }, { valor: 'sem', titulo: COM_O_EQUIPAMENTO.sem, sub: 'Não estava à mão, ou atrapalhava?' },
        { valor: 'nao_sei', titulo: COM_O_EQUIPAMENTO.nao_sei, sub: 'A pergunta continua na ficha' },
      ],
      dica: 'Serve para mudar o que falhou. Não vai para o mural nem para o ranking.',
    },
    mandar: caso.numero
      ? null
      : {
          titulo: tituloParaOContador(prazos.comunicar), texto, pessoas: o.quemRecebe.pessoas,
          impede: impede ? { frase: impede.frase, onde: q.presidente && impede.code !== 'PACOTE_INDISPONIVEL' ? { ...QUEM_RECEBE } : null } : null,
        },
    numero: { de: caso.dia, ate: hoje },
    afastamento: o.afastamentos.map((a) => ({ id: a.id, texto: comMaiuscula(fraseDoAfastamento(a, hoje)) })),
    recados: {
      papel: { titulo: 'O recado para quem se machucou', texto: recadoDoPapel(pessoa.nome, o.telefoneDoContador) },
      ...(caso.numero
        ? {
            copia: { titulo: 'A cópia da comunicação', texto: recadoDaCopia(pessoa.nome, caso.dia, hoje) },
            sindicato: { titulo: 'A cópia do sindicato', texto: recadoAoSindicato(loja.nome, caso.dia, caso.numero) },
          }
        : {}),
      ...(l?.programa ? { programa: { titulo: 'A quem fez o programa de riscos', texto: textoAQuemFez(loja.nome, l.programa.feitoEm, porQueRever(l.programa, l.conta.mudou, hoje), hoje) } } : {}),
    },
    causa: l ? { de: hoje, ate: somarMeses(hoje, MESES_DA_ACAO), pessoas: l.pessoas.map((y) => ({ id: y.p.id, nome: y.p.nome })) } : null,
  };
}

function aFaixa(x: CasoLido, q: QuemOlha): Faixa {
  if (x.desfeito)
    return {
      tom: 'warn', titulo: 'Este caso foi aberto por engano',
      texto: `${x.desfeito.por ?? 'Alguém'} tirou da lista em ${diaBr(dataNoFusoDaLoja(x.desfeito.em, x.loja.fuso))}. Só você vê.`,
    };
  const p = x.pergunto && q.agora < x.pergunto.em ? x.pergunto : null;
  const quando = p && (p.dia === x.loja.hoje ? '' : p.dia === somarDias(x.loja.hoje, 1) ? 'amanhã, ' : `${noDia(p.dia, x.loja.hoje)}, `);
  return faixaDoCaso(x.caso, x.prazos, x.loja.hoje, (i) => quandoEm(x, new Date(i)), p ? `Pergunto a ele ${quando}às ${HORA_DA_PERGUNTA}.` : null);
}

export function casoNaTela(o: OCaso, q: QuemOlha): CasoNaTela {
  const { x } = o;
  const { caso, loja } = x;
  const momento = momentoDoCaso(caso);
  const vivo = x.desfeito === null;
  const hoje = loja.hoje;
  return {
    id: x.id, versao: x.versao, hoje, presidente: q.presidente, podeGravar: q.grava && vivo, momento, nome: x.pessoa.nome, sub: subDe(x), loja: { id: loja.id, nome: loja.nome },
    faixa: aFaixa(x, q),
    fazer: vivo ? soOsDela(O_QUE_FAZER[momento](o), q) : [],
    prazos: {
      linhas: soOsDela(vivo ? osPrazos(o) : osPrazos(o).map((l) => ({ ...l, botoes: [] })), q), dica: 'Em caso de morte, a comunicação é na hora.',
      fontes: [fonte('comunicar'), fonte('diasParados'), fonte('emprego'), fonte('exameDaVolta')],
    },
    ficha: {
      dados: aFicha(o, momento),
      fotos: o.fotos.map((f) => ({ id: f.id, sub: `${f.por ? `${f.por}, ` : ''}${quandoEm(x, f.em)}` })),
      botoes: vivo && q.grava
        ? [botao('ficha', 'Mudar a ficha'), ...(o.fotos.length < FOTOS_DO_CASO ? [botao('foto', 'Mandar uma foto')] : []), ...(caso.numero ? [botao('numero', 'Mudar o número')] : [botao('numero', 'Já tenho o número'), botao('desfazer', 'Abri errado')]),
           ...(caso.oQueFalhou && o.loja ? [botao('causa', 'Mudar o que falhou')] : [])]
        : [],
    },
    papeis: x.papeis.map((p) => doPapel(x, p)),
    acoes: {
      conta: contaDasAcoes(o.acoes),
      linhas: o.acoes.map((a) => {
        const s = situacaoDaAcao(a, hoje);
        return linha(a.id, a.oQue, subDaAcao(a, hoje), [], s === 'feita' ? { tom: 'ok', texto: 'Feita' } : s === 'atrasada' ? { tom: 'crit', texto: 'Atrasada' } : { tom: 'neu', texto: 'Aberta' });
      }),
    },
    respostas: {
      dia: caso.dia, hora: caso.hora, onde: caso.onde, fazia: caso.fazia, viu: caso.viu, parte: caso.parte, atendida: caso.atendida, atendidaOnde: caso.atendidaOnde, atendidaHora: caso.atendidaHora,
      equipamento: caso.equipamento, afastamento: x.afastamento?.id ?? null, numero: caso.numero, numeroEm: caso.numeroEm, oQueFalhou: caso.oQueFalhou,
    },
    dialogos: osDialogos(o, q),
  };
}

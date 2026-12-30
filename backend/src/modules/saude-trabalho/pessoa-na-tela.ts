import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { diasEntre } from '../../common/regras-escala';
import type { Uniforme } from '../contrato/uniforme';
import { diaDaVolta } from '../ponto/afastamento';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { ausencias, exameDeSaida, mesmaPeca, mesesDoExame, pecasQueFaltam, refazerAte, treinosQuePede, ultimoExame, type OQueVale, type Situacao } from './contas-da-saude';
import {
  comMaiuscula, deOndeVemOPrazo, diaBr, diaComSemana, diaCurto, fraseDaSituacao, noDia, plural, quantoFalta, seloDaPessoa, textoDoEquipamento, textoDosTreinos, topoDaGaveta,
  type Faixa, type Tom,
} from './frases-da-saude';
import {
  deQuantoEmQuanto, diasDeAviso, ehMaquina, EXAME, GRUPOS, LICAO_DE_HOJE, LICOES, MOTIVOS_DA_TROCA, NOME_DO_EXAME, PALAVRAS_DO_TREINO, PECAS_DE_ALGUNS, TREINOS,
  type AjustesDaSaude, type ComoConfirma, type MotivoDaTroca, type TipoDeExame, type Treino,
} from './regras-da-saude';
import type { EntregaLida, ExameLido, FuncaoLida, MarcacaoLida, NomeadaLida, PessoaLida, QuemSaiu, TreinoLido } from './saude-trabalho.leitura';

// UMA PESSOA NA TELA: a linha da lista, a gaveta e o que cada diálogo oferece, a partir da leitura. Sem banco. A tela só desenha o que vem
// daqui: a frase, o selo, os botões que valem agora e o que cada um abre já escolhido.

// ─── A linha da lista ────────────────────────────────────────────────────────

export interface LinhaDaPessoa {
  id: string;
  nome: string;
  funcao: string;
  loja: string;
  situacao: Situacao;
  selo: Selo;
  /** Embaixo do selo. Em dia, vazia. */
  frase: string;
  /** `data`: `vale` é um dia, e não o que falta para saber dele. */
  exame: { vale: string; data: boolean; ultimo: string };
  treinos: string;
  equipamento: string;
}
export interface Selo {
  tom: Tom | 'info' | 'neu';
  texto: string;
}

export const SEM_FUNCAO = 'Sem função no cadastro';
const SEM_GRUPO = 'Falta o grupo da função';

export function linhaDaPessoa(x: PessoaLida, v: OQueVale): LinhaDaPessoa {
  const { p, conta, loja } = x;
  const vale = conta.exame?.valeAte ?? null;
  return {
    id: p.id, nome: p.nome, funcao: p.funcao || SEM_FUNCAO, loja: loja.nome, situacao: conta.situacao, selo: seloDaPessoa(conta, loja.hoje), frase: fraseDaSituacao(conta, loja.hoje),
    exame: { vale: vale ? diaBr(vale) : conta.exame ? SEM_GRUPO : 'Falta a data', data: vale !== null, ultimo: conta.exame ? `Último: ${diaBr(conta.exame.dia)}` : '' },
    treinos: textoDosTreinos(p, v), equipamento: textoDoEquipamento(p, v),
  };
}

// ─── A gaveta ────────────────────────────────────────────────────────────────

export type Fazer =
  /** `marcar`: a mensagem à clínica. `extintor`: mandar o texto. `pedir`: a confirmação da pessoa. O resto abre o diálogo do nome dele. */
  'marcar' | 'exame' | 'mudanca' | 'treino' | 'extintor' | 'pedir' | 'entrega' | 'trocar' | 'nao_trocar' | 'desfazer' | 'ver_papel' | 'mandar_papel';
export interface Botao {
  fazer: Fazer;
  rotulo: string;
  /** O que o diálogo já abre escolhido: o treino, a peça, ou de qual anotação se fala ("exame/<id>"). */
  alvo: string | null;
  /** O que a linha pede. Os outros são menores, embaixo do texto. */
  destaque: boolean;
}
export interface LinhaDaGaveta {
  chave: string;
  titulo: string;
  texto: string;
  selo: Selo | null;
  botoes: Botao[];
}
export interface DadoDaGaveta {
  rotulo: string;
  valor: string;
  sub: string | null;
}
export interface DialogosDaPessoa {
  /** Como a pessoa confirma o treino e o equipamento, pelo ajuste da empresa: no celular dela ou no papel assinado, com foto. */
  confirma: ComoConfirma;
  exame: { de: string; ate: string; tipos: Array<{ tipo: TipoDeExame; nome: string; meses: number | null }> };
  mudanca: { de: string; ate: string; dia: string | null; funcaoId: string | null; funcoes: Array<{ id: string; nome: string; grupo: string | null }> };
  treino: { de: string; ate: string; treinos: Array<{ treino: Treino; nome: string }> };
  entrega: { de: string; ate: string; pecas: PecaParaEntregar[]; motivos: Array<{ motivo: MotivoDaTroca; nome: string }> };
  extintor: { linhas: readonly string[] };
}
export interface PecaParaEntregar {
  nome: string;
  /** Equipamento de proteção: a etiqueta traz o CA. A camisa do uniforme não tem. */
  protecao: boolean;
  /** A que ela tem precisa de outra no lugar, e por quê. */
  trocar: MotivoDaTroca | null;
  /** O dia da última entrega desta peça à pessoa. Nulo: ela ainda não tem. */
  ultima: string | null;
}
export interface GavetaDaPessoa {
  id: string;
  nome: string;
  funcao: string;
  loja: string;
  versao: string;
  topo: Faixa;
  /** Quem pede só lê esta pessoa: por quê. */
  soLe: string | null;
  exame: { dados: DadoDaGaveta[]; mudanca: LinhaDaGaveta | null; anotados: LinhaDaGaveta[] };
  treinos: LinhaDaGaveta[];
  equipamento: LinhaDaGaveta[];
  /** O que só a pessoa pode confirmar. Nulo: nada espera por ela. */
  esperando: { quantos: number; texto: string; botao: Botao | null } | null;
  pe: Botao[];
  /** Nulo para quem só lê. */
  dialogos: DialogosDaPessoa | null;
}

/** O que a gaveta precisa além da pessoa. */
export interface OQueAGavetaUsa {
  v: OQueVale;
  ajustes: Pick<AjustesDaSaude, 'confirma'>;
  funcoes: ReadonlyMap<string, FuncaoLida>;
  uniforme: Pick<Uniforme, 'pecas'> | null;
  soLe: string | null;
  /** O exame de saída é anotado na rescisão, em Prazos e sindicato, quando aquela tela existe. */
  saidaNaRescisao: boolean;
}

const botao = (fazer: Fazer, rotulo: string, alvo: string | null = null, destaque = false): Botao => ({ fazer, rotulo, alvo, destaque });
const dado = (rotulo: string, valor: string, sub: string | null = null): DadoDaGaveta => ({ rotulo, valor, sub });
const desfazer = (que: QueSeDesfaz, id: string): Botao => botao('desfazer', que === 'mudanca' ? 'Não vai mais mudar' : 'Desfazer', `${que}/${id}`);
export type QueSeDesfaz = 'exame' | 'mudanca' | 'treino' | 'entrega';

// ─── O exame ─────────────────────────────────────────────────────────────────

const doPapel = (pode: boolean | null): string => (pode === null ? 'Ninguém anotou' : pode ? 'Pode trabalhar na função' : 'Não pode trabalhar na função');
const nomeDoExame = (tipo: TipoDeExame | null): string => (tipo ? `Exame ${NOME_DO_EXAME[tipo]}` : 'Exame');

function quemAnotou(e: Pick<ExameLido, 'deOnde' | 'por' | 'em'>, fuso: string): string {
  if (e.deOnde === 'contratacao') return 'Veio da Contratação';
  const onde = e.deOnde === 'rescisao' ? 'Anotado na rescisão' : 'Anotado';
  return `${onde}${e.por ? ` por ${e.por}` : ''}${e.em ? ` em ${diaBr(dataNoFusoDaLoja(e.em, fuso))}` : ''}`;
}
function linhaDoExame(e: ExameLido, hoje: string, fuso: string): LinhaDaGaveta {
  const papel = e.pode === null ? '' : ` O papel diz que ${e.pode ? 'pode' : 'não pode'} trabalhar na função.`;
  return {
    chave: `exame:${e.id ?? `${e.deOnde}:${e.dia}`}`, titulo: nomeDoExame(e.tipo), selo: null, texto: `${comMaiuscula(diaComSemana(e.dia, hoje))}.${papel} ${quemAnotou(e, fuso)}.`,
    botoes: e.id ? [desfazer('exame', e.id)] : [],
  };
}
/** Do mais novo ao mais velho, na ordem das contas. */
const doMaisNovo = <T extends { dia: string | null; ordem: number }>(lista: readonly T[]): T[] =>
  [...lista].sort((a, b) => (a.dia === b.dia ? b.ordem - a.ordem : (a.dia ?? '9999') < (b.dia ?? '9999') ? 1 : -1));

/** O último pedido à clínica, se ninguém anotou o exame que ele pediu. O dia pode já ter passado. */
export function pedidoSemExame(x: Pick<PessoaLida, 'p' | 'fuso' | 'marcacao'>): MarcacaoLida | null {
  const m = x.marcacao;
  const ultimo = ultimoExame(x.p);
  return m && !(ultimo && ultimo.dia > dataNoFusoDaLoja(m.em, x.fuso)) ? m : null;
}
/** O que ainda vale: o dia dele não passou. */
export function pedidoQueVale(x: Pick<PessoaLida, 'p' | 'loja' | 'fuso' | 'marcacao'>): MarcacaoLida | null {
  const m = pedidoSemExame(x);
  return m && m.paraODia >= x.loja.hoje ? m : null;
}

function dadosDoExame(x: PessoaLida, v: OQueVale): DadoDaGaveta[] {
  const { p, conta, loja } = x;
  const { hoje } = loja;
  const ultimo = ultimoExame(p);
  const vale = conta.exame?.valeAte ?? null;
  const meses = p.grupo ? mesesDoExame(p.grupo, v) : null;
  const r = [
    dado('O último', ultimo ? comMaiuscula(diaComSemana(ultimo.dia, hoje)) : 'Falta a data', ultimo ? nomeDoExame(ultimo.tipo) : null),
    dado('Vale até', vale ? comMaiuscula(diaComSemana(vale, hoje)) : ultimo ? 'Falta dizer o grupo da função' : 'Falta a data do último'),
    dado('De quanto em quanto tempo', meses ? comMaiuscula(deQuantoEmQuanto(meses)) : 'Falta dizer o grupo da função', p.grupo ? deOndeVemOPrazo(v.pede[p.grupo], v.ajuste) : null),
  ];
  if (ultimo) r.push(dado('O papel diz', doPapel(ultimo.pode)));
  const ausencia = ausencias(p.afastamentos).filter((a) => a.primeiroDia <= hoje).pop();
  if (ausencia && (diaDaVolta(ausencia) > hoje || conta.antes?.porque === 'voltar')) {
    const volta = diaDaVolta(ausencia);
    r.push(dado('Fora desde', comMaiuscula(diaComSemana(ausencia.primeiroDia, hoje)), `${volta > hoje ? 'Volta' : 'Voltou'} ${noDia(volta, hoje)}. O motivo não fica aqui`));
  }
  if (x.sai) r.push(dado('Último dia de trabalho', comMaiuscula(diaComSemana(x.sai, hoje))));
  const pedido = pedidoQueVale(x);
  if (pedido) r.push(dado('Pedido à clínica', `Para ${diaComSemana(pedido.paraODia, hoje)}`, `${pedido.clinica}, em ${diaBr(dataNoFusoDaLoja(pedido.em, x.fuso))}`));
  return r;
}

function linhaDaMudanca(x: PessoaLida, soLe: boolean): LinhaDaGaveta | null {
  const { mudanca, p, loja } = x;
  if (!mudanca || !p.mudanca) return null;
  return {
    chave: `mudanca:${mudanca.id}`, titulo: `Vai para ${p.mudanca.para}`, selo: null,
    texto: `${comMaiuscula(noDia(mudanca.dia, loja.hoje))}. ${p.mudanca.grupo === null ? 'Falta dizer o grupo da função nova.' : p.grupo === p.mudanca.grupo ? 'O risco é o mesmo: não pede exame antes.' : 'O exame é antes.'}`,
    botoes: soLe ? [] : [botao('mudanca', 'Mudar o dia'), desfazer('mudanca', mudanca.id)],
  };
}

// ─── Os treinos ──────────────────────────────────────────────────────────────

/** O último de cada um, com o id dele, e a leitura que ainda espera a pessoa. */
export function osDeAgora(treinos: readonly TreinoLido[], t: Treino): { feito: TreinoLido | null; aLer: TreinoLido | null } {
  const dele = doMaisNovo(treinos.filter((x) => x.treino === t));
  return { feito: dele.find((x) => x.dia !== null) ?? null, aLer: dele.find((x) => x.dia === null) ?? null };
}
const confirmouEm = (x: Pick<TreinoLido | EntregaLida, 'confirmadoEm' | 'confirmadoComo'>, fuso: string): string =>
  x.confirmadoEm ? `Confirmou ${x.confirmadoComo === 'papel' ? 'no papel, ' : ''}em ${diaBr(dataNoFusoDaLoja(x.confirmadoEm, fuso))}` : '';

/** O que confirma cada coisa: a pessoa no celular dela ou, no ajuste "no papel", a foto do que ela assinou. */
const paraConfirmar = (que: 'treino' | 'entrega', id: string, confirma: ComoConfirma, rotulo: string): Botao =>
  confirma === 'celular' ? botao('pedir', rotulo, null, true) : botao('mandar_papel', 'Mandar a foto do papel', `${que}/${id}`, true);

/**
 * A foto da lista assinada de um treino que alguém ensinou: ver a que está guardada, ou guardar uma. No ajuste "no papel", enquanto ninguém
 * confirmou, quem a pede é o botão de confirmar.
 */
function fotoDaLista(feito: TreinoLido, confirma: ComoConfirma): Botao[] {
  if (feito.papel) return [botao('ver_papel', 'Ver a foto da lista', feito.papel)];
  const pedida = confirma === 'papel' && !feito.confirmadoEm;
  return feito.como === 'pratica' && !pedida ? [botao('mandar_papel', 'Guardar a foto da lista', `treino/${feito.id}`)] : [];
}

function linhaDoTreino(t: Treino, x: PessoaLida, u: OQueAGavetaUsa): LinhaDaGaveta | null {
  const { p, loja, fuso } = x;
  const { hoje } = loja;
  const { feito, aLer } = osDeAgora(x.treinos, t);
  const { nome } = PALAVRAS_DO_TREINO[t];
  const usou = p.usou?.treino === t && !feito ? p.usou.dia : null;
  const base = { chave: `treino:${t}`, titulo: nome };
  const registrar = (destaque: boolean): Botao => botao('treino', 'Registrar', t, destaque);
  if (!feito) {
    if (usou) return { ...base, texto: `Usou ${noDia(usou, hoje)}, sem o treino.`, selo: null, botoes: [registrar(true)] };
    if (!treinosQuePede(p, u.v).includes(t)) return null;
    if (ehMaquina(t)) return { ...base, texto: 'Falta fazer. É antes de usar.', selo: null, botoes: [registrar(true)] };
    if (!aLer) return { ...base, texto: 'Ainda não leu.', selo: null, botoes: [botao('extintor', 'Mandar', null, true), botao('treino', 'Alguém ensinou', t)] };
    return {
      ...base, texto: `Para ler desde ${diaBr(dataNoFusoDaLoja(aLer.em, fuso))}. Ainda não leu.`, selo: null, botoes: [botao('pedir', 'Mandar de novo', null, true), botao('treino', 'Alguém ensinou', t)],
    };
  }
  const ate = refazerAte({ treino: t, dia: feito.dia!, confirmado: feito.confirmadoEm !== null, ordem: feito.ordem }, u.v.ajuste);
  const chegou = ate !== null && diasEntre(hoje, ate) <= diasDeAviso(u.v.ajuste.avisar);
  const texto = [
    feito.como === 'leitura' ? `Leu e confirmou em ${diaBr(feito.dia!)}` : `Feito em ${diaBr(feito.dia!)}, com ${feito.ensinou}`, ate ? `Refazer até ${diaBr(ate)}` : '',
    feito.como === 'pratica' ? confirmouEm(feito, fuso) || `Falta ${p.nome} confirmar` : '', aLer ? 'Está de novo para ler, e ainda não leu' : '',
  ].filter(Boolean);
  const selo: Selo = chegou
    ? { tom: ate! < hoje ? 'crit' : 'warn', texto: comMaiuscula(quantoFalta(ate!, hoje)) }
    : feito.confirmadoEm ? { tom: 'ok', texto: 'Feito' } : { tom: 'warn', texto: 'Falta confirmar' };
  return {
    ...base, texto: `${texto.join('. ')}.`, selo,
    botoes: [
      ...(feito.confirmadoEm ? [] : [paraConfirmar('treino', feito.id, u.ajustes.confirma, 'Pedir a confirmação')]),
      ...(ehMaquina(t) ? [registrar(chegou && feito.confirmadoEm !== null)] : [botao('extintor', 'Mandar de novo')]),
      ...fotoDaLista(feito, u.ajustes.confirma),
      desfazer('treino', feito.id),
    ],
  };
}

// ─── O equipamento ───────────────────────────────────────────────────────────

function linhaDaEntrega(e: EntregaLida, x: PessoaLida, u: OQueAGavetaUsa): LinhaDaGaveta {
  const { hoje } = x.loja;
  const trocar = e.trocar ? `${MOTIVOS_DA_TROCA[e.trocar.motivo]}${e.trocar.motivo === 'tamanho' ? ', visto' : ''} em ${e.trocar.desde.slice(0, 4) === hoje.slice(0, 4) ? diaCurto(e.trocar.desde) : diaBr(e.trocar.desde)}` : '';
  const texto = [
    `Entregue em ${diaBr(e.dia)}${e.quantidade > 1 ? `, ${e.quantidade} unidades` : ''}`, e.ca ? `CA ${e.ca}` : e.protecao ? 'Sem o CA anotado' : '', trocar,
    e.confirmadoEm ? '' : `Falta ${x.p.nome} confirmar`,
  ].filter(Boolean);
  return {
    chave: `peca:${e.chave}`, titulo: e.peca, texto: `${texto.join('. ')}.`,
    selo: e.trocar ? { tom: 'warn', texto: 'Trocar' } : e.confirmadoEm ? { tom: 'ok', texto: 'Confirmou' } : { tom: 'warn', texto: 'Falta confirmar' },
    botoes: [
      ...(e.trocar ? [botao('entrega', 'Entregar a nova', e.peca, true)] : e.confirmadoEm ? [] : [paraConfirmar('entrega', e.id, u.ajustes.confirma, 'Pedir a confirmação')]),
      e.trocar ? botao('nao_trocar', 'Não precisa mais', e.id) : botao('trocar', 'Precisa trocar', e.id),
      ...(e.papel ? [botao('ver_papel', 'Ver a foto do papel', e.papel)] : []),
      desfazer('entrega', e.id),
    ],
  };
}

function linhasDoEquipamento(x: PessoaLida, u: OQueAGavetaUsa): LinhaDaGaveta[] {
  const doGrupo = x.p.grupo ? u.v.pede[x.p.grupo].equipamento.map(mesmaPeca) : [];
  const lugar = (chave: string): number => (doGrupo.includes(chave) ? doGrupo.indexOf(chave) : doGrupo.length);
  const tem = [...x.entregas].sort((a, b) => lugar(a.chave) - lugar(b.chave) || (a.chave < b.chave ? -1 : 1));
  return [
    ...tem.map((e) => linhaDaEntrega(e, x, u)),
    ...pecasQueFaltam(x.p, u.v).map((peca): LinhaDaGaveta => ({ chave: `peca:${mesmaPeca(peca)}`, titulo: peca, texto: 'Falta entregar.', selo: null, botoes: [botao('entrega', 'Entregar', peca, true)] })),
  ];
}

/**
 * O que dá para entregar, na ordem em que a pessoa procura: a que precisa de outra, a que falta, as do grupo dela, as de quem corta carne ou
 * entra na câmara fria, as dos outros grupos e as do uniforme. O nome gravado sai sempre desta lista: ninguém digita uma peça.
 */
export function pecasParaEntregar(x: Pick<PessoaLida, 'p' | 'entregas'>, u: Pick<OQueAGavetaUsa, 'v' | 'uniforme'>): PecaParaEntregar[] {
  const { p, entregas } = x;
  const protecao = new Set([...GRUPOS.flatMap((g) => u.v.pede[g].equipamento), ...PECAS_DE_ALGUNS].map(mesmaPeca));
  const nomes = [
    ...entregas.filter((e) => e.trocar).map((e) => e.peca), ...pecasQueFaltam(p, u.v), ...(p.grupo ? u.v.pede[p.grupo].equipamento : []), ...PECAS_DE_ALGUNS,
    ...GRUPOS.flatMap((g) => u.v.pede[g].equipamento), ...(u.uniforme?.pecas ?? []).map((y) => y.nome), ...entregas.map((e) => e.peca),
  ];
  const vistas = new Set<string>();
  return nomes.flatMap((nome) => {
    const chave = mesmaPeca(nome);
    if (!chave || vistas.has(chave)) return [];
    vistas.add(chave);
    const tem = entregas.find((e) => e.chave === chave);
    return [{ nome, protecao: protecao.has(chave) || (tem?.protecao ?? false), trocar: tem?.trocar?.motivo ?? null, ultima: tem?.dia ?? null }];
  });
}

// ─── O que cada diálogo aceita ───────────────────────────────────────────────

/** Até onde se anota para trás: o que passa disso não muda conta nenhuma. */
const ANOS_PARA_TRAS = 10;
/** Até quando se marca uma mudança de função. */
const DIAS_DA_MUDANCA = 365;

/** De quando a quando um dia vale: até hoje na loja e, para quem saiu e voltou, só depois da saída. */
export function diasQueValem(x: Pick<PessoaLida, 'loja' | 'voltouDe'>): { de: string; ate: string } {
  const dezAnos = somarMeses(x.loja.hoje, -12 * ANOS_PARA_TRAS);
  const depois = x.voltouDe ? somarDias(x.voltouDe, 1) : dezAnos;
  return { de: depois > dezAnos ? depois : dezAnos, ate: x.loja.hoje };
}
/** De hoje em diante e, para quem vai sair, até o último dia. */
export function diasDaMudanca({ loja: { hoje }, sai }: Pick<PessoaLida, 'loja' | 'sai'>): { de: string; ate: string } {
  const ate = somarDias(hoje, DIAS_DA_MUDANCA);
  return { de: hoje, ate: sai && sai < ate ? sai : ate };
}

/** O exame de saída só conta se for de menos de 135 dias antes do último dia. */
export const diasDaSaida = (saiuEm: string, hoje: string): { de: string; ate: string } => ({ de: somarDias(saiuEm, 1 - EXAME.diasQueDispensamODeSaida), ate: hoje });

/** Os exames que se anotam aqui, o mais provável primeiro. O de entrada que veio da Contratação é acertado lá. */
export function tiposDeExame(x: Pick<PessoaLida, 'conta' | 'exames' | 'sai'>, saidaNaRescisao: boolean): TipoDeExame[] {
  const provavel: TipoDeExame = x.conta.antes?.porque === 'voltar' ? 'volta' : x.conta.antes?.porque === 'mudar' || x.conta.antes?.porque === 'mudou' ? 'mudanca' : 'rotina';
  const comEntrada = !x.exames.some((e) => e.deOnde === 'contratacao');
  const todos: TipoDeExame[] = ['rotina', 'volta', 'mudanca', ...(comEntrada ? (['entrada'] as const) : []), ...(x.sai && !saidaNaRescisao ? (['saida'] as const) : [])];
  return [provavel, ...todos.filter((t) => t !== provavel)];
}

/** De quantos em quantos meses vale o exame que se está anotando: o de mudança é da função nova. Nulo: falta dizer o grupo, ou é o de saída. */
function mesesDoTipo(tipo: TipoDeExame, x: PessoaLida, v: OQueVale): number | null {
  if (tipo === 'saida') return null;
  const grupo = tipo === 'mudanca' && x.p.mudanca ? x.p.mudanca.grupo : x.p.grupo;
  return grupo ? mesesDoExame(grupo, v) : null;
}

function dialogosDa(x: PessoaLida, u: OQueAGavetaUsa): DialogosDaPessoa {
  const dias = diasQueValem(x);
  const pede = treinosQuePede(x.p, u.v);
  const doMaisPerto = [...TREINOS].sort((a, b) => Number(pede.includes(b) && ehMaquina(b)) - Number(pede.includes(a) && ehMaquina(a)));
  const funcoes = [...u.funcoes.values()].filter((f) => !f.excluida && f.id !== x.funcaoId);
  return {
    confirma: u.ajustes.confirma,
    exame: { ...dias, tipos: tiposDeExame(x, u.saidaNaRescisao).map((tipo) => ({ tipo, nome: comMaiuscula(NOME_DO_EXAME[tipo]), meses: mesesDoTipo(tipo, x, u.v) })) },
    mudanca: {
      ...diasDaMudanca(x), dia: x.mudanca?.dia ?? null, funcaoId: x.mudanca?.funcaoId ?? null, funcoes: funcoes.map((f) => ({ id: f.id, nome: f.nome, grupo: f.grupo ? u.v.pede[f.grupo].nome : null })),
    },
    treino: { ...dias, treinos: doMaisPerto.map((treino) => ({ treino, nome: PALAVRAS_DO_TREINO[treino].nome })) },
    entrega: { ...dias, pecas: pecasParaEntregar(x, u), motivos: (Object.keys(MOTIVOS_DA_TROCA) as MotivoDaTroca[]).map((motivo) => ({ motivo, nome: MOTIVOS_DA_TROCA[motivo] })) },
    extintor: { linhas: LICOES[LICAO_DE_HOJE] },
  };
}

// ─── O que espera a pessoa ───────────────────────────────────────────────────

/** O que só ela pode confirmar, no celular: tudo o que está sem confirmar ou, no ajuste "no papel", só o que é de ler: o texto do extintor e a nomeação. */
export function esperaPorEla(
  x: Pick<PessoaLida, 'treinos' | 'entregas' | 'nomeada'>, confirma: ComoConfirma,
): { treinos: TreinoLido[]; entregas: EntregaLida[]; nomeada: NomeadaLida | null } {
  const treinos = TREINOS.flatMap((t) => {
    const { feito, aLer } = osDeAgora(x.treinos, t);
    return [...(aLer ? [aLer] : []), ...(feito && !feito.confirmadoEm && confirma === 'celular' ? [feito] : [])];
  });
  return { treinos, entregas: confirma === 'celular' ? x.entregas.filter((e) => !e.confirmadoEm) : [], nomeada: x.nomeada && !x.nomeada.confirmadoEm ? x.nomeada : null };
}

function oQueEspera(x: PessoaLida, u: OQueAGavetaUsa): GavetaDaPessoa['esperando'] {
  const { treinos, entregas, nomeada } = esperaPorEla(x, u.ajustes.confirma);
  const quantos = treinos.length + entregas.length + (nomeada ? 1 : 0);
  if (!quantos) return null;
  return {
    quantos, texto: `${plural(quantos, 'coisa espera', 'coisas esperam')} ${x.p.nome} confirmar no celular.`, botao: u.soLe ? null : botao('pedir', 'Mandar para o celular', null, true),
  };
}

// ─── A gaveta inteira ────────────────────────────────────────────────────────

function pe(x: PessoaLida): Botao[] {
  const { conta, entregas } = x;
  const marcar = conta.antes !== null || conta.exameVence;
  const treino = !marcar && conta.treinosVencem.length ? conta.treinosVencem[0].treino : null;
  const trocar = entregas.find((e) => e.trocar);
  const semExame = !conta.exame;
  return [
    ...(marcar ? [botao('marcar', 'Marcar o exame', null, true)] : []), ...(treino ? [botao('treino', 'Registrar o treino', treino, true)] : []),
    botao('exame', 'Anotar o exame', null, !marcar && !treino && semExame), ...(semExame && !marcar ? [botao('marcar', 'Marcar o exame')] : []),
    botao('entrega', trocar ? 'Entregar a nova' : 'Entregar equipamento', trocar?.peca ?? null, !marcar && !treino && !semExame && !!trocar),
    ...(x.mudanca ? [] : [botao('mudanca', 'Vai mudar de função')]),
  ];
}

export function gavetaDaPessoa(x: PessoaLida, u: OQueAGavetaUsa): GavetaDaPessoa {
  const { p, conta, loja } = x;
  const soLe = u.soLe !== null;
  const lidas = (l: LinhaDaGaveta): LinhaDaGaveta => (soLe ? { ...l, botoes: l.botoes.filter((b) => b.fazer === 'ver_papel') } : l);
  return {
    id: p.id, nome: p.nome, funcao: p.funcao || SEM_FUNCAO, loja: loja.nome, versao: x.versao, topo: topoDaGaveta(conta, loja.hoje), soLe: u.soLe,
    exame: { dados: dadosDoExame(x, u.v), mudanca: linhaDaMudanca(x, soLe), anotados: doMaisNovo(x.exames).map((e) => lidas(linhaDoExame(e, loja.hoje, x.fuso))) },
    treinos: TREINOS.flatMap((t) => linhaDoTreino(t, x, u) ?? []).map(lidas),
    equipamento: linhasDoEquipamento(x, u).map(lidas),
    esperando: oQueEspera(x, u), pe: soLe ? [] : pe(x), dialogos: soLe ? null : dialogosDa(x, u),
  };
}

/** Quem saiu há pouco: a gaveta só tem o exame de saída. */
export function gavetaDeQuemSaiu(s: QuemSaiu, soLe: string | null, naRescisao: boolean): GavetaDaPessoa {
  const { hoje } = s.loja;
  const { ate, situacao } = exameDeSaida(s.exames, s.saiuEm);
  const passou = ate < hoje;
  const topo: Faixa =
    situacao === 'feito' ? { tom: 'ok', titulo: 'O exame de saída está anotado', texto: `Saiu ${noDia(s.saiuEm, hoje)}.` }
    : situacao === 'dispensado' ? { tom: 'ok', titulo: 'Não precisa do exame de saída', texto: `Saiu ${noDia(s.saiuEm, hoje)}, e o último exame tem menos de ${EXAME.diasQueDispensamODeSaida} dias.` }
    : { tom: passou ? 'crit' : 'warn', titulo: `Exame de saída até ${diaComSemana(ate, hoje)}`, texto: `Saiu ${noDia(s.saiuEm, hoje)}.${naRescisao ? ' Anote na rescisão, em Pessoas › Prazos e sindicato.' : ''}` };
  const pode = soLe === null && !naRescisao && situacao === 'falta';
  const anotados = doMaisNovo(s.exames).map((e) => linhaDoExame(e, hoje, s.fuso));
  return {
    id: s.id, nome: s.nome, funcao: '', loja: s.loja.nome, versao: s.versao, topo, soLe, exame: { dados: [], mudanca: null, anotados: soLe === null ? anotados : anotados.map((l) => ({ ...l, botoes: [] })) },
    treinos: [], equipamento: [], esperando: null, pe: pode ? [botao('exame', 'Anotar o exame de saída', null, true)] : [],
    dialogos: pode
      ? {
          confirma: 'celular',
          exame: { ...diasDaSaida(s.saiuEm, hoje), tipos: [{ tipo: 'saida', nome: comMaiuscula(NOME_DO_EXAME.saida), meses: null }] },
          mudanca: { de: hoje, ate: hoje, dia: null, funcaoId: null, funcoes: [] }, treino: { de: hoje, ate: hoje, treinos: [] }, entrega: { de: hoje, ate: hoje, pecas: [], motivos: [] },
          extintor: { linhas: LICOES[LICAO_DE_HOJE] },
        }
      : null,
  };
}

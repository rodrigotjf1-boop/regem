// O SALÃO NA TELA (fases ST1, ST2 e ST5; protótipo `mockups/regem-salao-e-treino.html`; mig 649, só nuvem, desligado de fábrica). Os tipos do que o
// servidor manda e as frases que a tela junta. A regra, a conta e a situação de cada placa e de cada cobrança são sempre do servidor.
import { diaBr, diaCurto, diaInteiro, emReais } from './conciliacao';
import type { RecadoDado, SomNaTela, TrocaNaTela } from './curso-e-recados';

/** A chave de `/modulos/meus`: só a nuvem a liga, para o presidente e o gerente. */
export const CHAVE_DO_SALAO = 'regras_do_salao';
/** Onde se imprime a lista de preços e o braile, e onde se tira um item da venda. */
export const CAMINHO_DO_CARDAPIO = 'Cadastros › Cardápio';

// ─── O que o servidor manda ──────────────────────────────────────────────────

export type SituacaoDaPlaca = 'falta' | 'trocar' | 'foto' | 'conferindo' | 'ok';
export type Faz = 'bebida' | 'musica' | 'varanda' | 'quilo' | 'ingresso';
export interface Respostas {
  bebida: boolean;
  musica: boolean;
  varanda: boolean;
  quilo: boolean;
  ingresso: boolean;
}
export interface LojaNoSalao {
  id: string;
  nome: string;
  /** Nulo: o cadastro da loja não diz a cidade. */
  onde: string | null;
  hoje: string;
  contou: boolean;
  respostas: Respostas | null;
  lotacao: number | null;
  reformaEm: string | null;
  versao: number;
}
export interface PlacaNaTela {
  placa: string;
  lojaId: string;
  loja: string;
  nome: string;
  onde: string;
  situacao: SituacaoDaPlaca;
  /** As duas frases da coluna "A foto". */
  linhas: string[];
  foto: { id: string; dia: string; proxima: string } | null;
}
export interface FaltaNaNoite {
  tipo: 'couvert' | 'curso' | 'porta';
  nome: string;
  porque: string;
}
export interface NoiteNaAba {
  id: string;
  lojaId: string;
  loja: string;
  dia: string;
  tocaDe: string;
  tocaAte: string;
  abre: string;
  fecha: string;
  /** Em centavos, por pessoa. Nulo: sem couvert. */
  couvert: number | null;
  lotacao: number | null;
  /** Chegou a hora de conferir o que falta. */
  chegando: boolean;
  faltam: FaltaNaNoite[];
}
export interface AbaDoSalao {
  presidente: boolean;
  podeGravar: boolean;
  lojas: LojaNoSalao[];
  semCidade: string | null;
  placas: PlacaNaTela[];
  naoVale: { placa: string; nome: string; porque: string }[];
  noites: NoiteNaAba[];
  outrasNoites: number;
  passadas: { id: string; lojaId: string; loja: string; dia: string; naoTeve: boolean }[];
  /** As reclamações do som dos últimos 30 dias, da mais nova à mais velha. */
  sons: SomNaTela[];
}

export interface FotoNaGaveta {
  id: string;
  /** Nulo: a foto foi tirada daqui. */
  ref: string | null;
  dia: string;
  porNome: string | null;
  velhaMotivo: string | null;
  tirada: boolean;
  /** É a que conta agora. */
  vale: boolean;
}
export interface GavetaDaPlaca extends PlacaNaTela {
  podeGravar: boolean;
  meses: number;
  /** Nula: a DMS está conferindo. */
  regra: { lei: string; norma: string; normaUrl: string | null; conferidaEm: string } | null;
  arte: { linhas: string[] | null; falta: 'lotacao' | 'show' | null; dica: string | null } | null;
  /** O papel que sai do Cardápio de papel. */
  folha: 'porta' | 'braile' | null;
  fotos: FotoNaGaveta[];
}

export interface GavetaDaNoite {
  id: string;
  lojaId: string;
  loja: string;
  dia: string;
  hoje: string;
  passou: boolean;
  podeGravar: boolean;
  versao: number;
  tocaDe: string;
  tocaAte: string;
  abre: string;
  fecha: string;
  couvert: number | null;
  lotacao: number | null;
  faltam: FaltaNaNoite[];
  naPorta: { id: string; nome: string } | null;
  podem: { id: string; nome: string; naNoite: boolean }[];
  turnos: { horas: string; quem: { id: string; nome: string; comOCurso: boolean; vence: string | null }[] }[];
  troca: TrocaNaTela | null;
  /** Nulo: o lugar da loja não pede o curso. */
  curso: { lei: string; norma: string; normaUrl: string | null } | 'conferindo' | null;
  baixarSom: string;
  varanda: { recolher: string; lei: string | null } | null;
  /** A última lista desta noite que alguém mandou. */
  lista: RecadoDado | null;
}

export type SituacaoDoCurso = 'nunca' | 'vencido' | 'perto' | 'ok';
export interface PessoaDoSalao {
  id: string;
  nome: string;
  funcao: string;
  /** `foto`: o endereço da foto do certificado, quando ela foi guardada. */
  curso: { id: string; dia: string; vence: string; foto: string | null; porNome: string | null } | null;
  situacao: SituacaoDoCurso;
  podeGravar: boolean;
}

export type SituacaoDaCobranca = 'conferir' | 'perguntar' | 'resolvida' | 'naoera';
export type TipoDeCobranca = 'minima' | 'couvert' | 'balcao' | 'multa' | 'precos' | 'sem_pedir';
export type MarcaDoItem = 'couvert' | 'minima' | 'multa' | 'nada';
export interface CobrancaNaTela {
  id: string;
  lojaId: string;
  loja: string;
  tipo: TipoDeCobranca;
  chave: string;
  situacao: SituacaoDaCobranca;
  nome: string;
  dia: string;
  quantas: string;
  totalDeContas: number;
  contas: { id: string; dia: string; hora: string; mesa: string | null }[];
  /** Em centavos, e só para o presidente. */
  aMais: number | null;
  precos: { porta: number; conta: number } | null;
  oque: string;
  faz: string;
  item: { id: string; nome: string; aVenda: boolean } | null;
  /** O instante da última conta que a lista mostrou: volta igual na decisão. */
  ate: string | null;
  decisao: { motivo: string | null; em: string; porNome: string | null } | null;
  regra: { lei: string; norma: string; normaUrl: string | null } | null;
  /** A pergunta pronta, sem o nome de quem recebe. */
  pergunta: string;
  perguntada: RecadoDado | null;
}
export interface LojaNasCobrancas {
  id: string;
  nome: string;
  contou: boolean;
  onde: string | null;
  versao: number;
  itens: { id: string; nome: string; tipo: MarcaDoItem }[];
  parecem: { id: string; nome: string; parece: 'couvert' | 'minima' | 'multa' }[];
  resumo: { casos: number; contas: number; aMais: number | null };
  /** Quem pode receber a pergunta e a lista das cobranças. */
  equipe: { id: string; nome: string; funcao: string }[];
  /** A última lista das cobranças que alguém mandou nesta semana. */
  mandadas: RecadoDado | null;
}
export interface AbaDasCobrancas {
  presidente: boolean;
  podeGravar: boolean;
  lojas: LojaNasCobrancas[];
  cobrancas: CobrancaNaTela[];
}

export interface AjustesDoSalao {
  loja: { id: string; nome: string };
  lojas: { id: string; nome: string }[];
  podeMudar: boolean;
  temVaranda: boolean;
  /** A versão do servidor da loja que falta para o aviso aparecer lá. Nula: já aparece. */
  lojaSemAviso: string | null;
  fotoMeses: 3 | 6;
  avisarPreco: boolean;
  avisarNaComanda: boolean;
  listaDaNoite: 'vespera' | 'dois_dias';
  baixarSom: string;
  recolherVaranda: string;
  /** Quando o Mister conta as cobranças para conferir. */
  avisarCobrancas: 'dia' | 'semana' | 'tela';
  /** Quantos dias antes de vencer o Mister avisa do curso. */
  cursoDias: 60 | 30 | 15;
  conferirEscala: boolean;
  versao: number;
}

// ─── As palavras ─────────────────────────────────────────────────────────────

type TomDoSelo = 'critico' | 'aviso' | 'info' | 'ok' | 'neutro';
export interface FaixaNaTela {
  tom: TomDoSelo;
  titulo: string;
  texto: string;
}

export const plural = (n: number, um: string, varios: string): string => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;
const EM_PALAVRAS = ['nenhuma', 'uma', 'duas', 'três'];
/** "a", "a e b", "a, b e c". */
export const emLista = (l: readonly string[]): string => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);
const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

const diasDepois = (de: string, ate: string): number => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000);
const semana = (dia: string): string => new Date(`${dia}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' }).replace('-feira', '');
/** "Sexta, 26/02", com o ano quando não é o de hoje. */
export const comSemana = (dia: string, hoje: string): string => `${maiuscula(semana(dia))}, ${diaBr(dia, hoje)}`;
/** "Hoje", "Amanhã", ou o dia da semana com a data. */
export function quando(dia: string, hoje: string): string {
  const faltam = diasDepois(hoje, dia);
  return faltam === 0 ? 'Hoje' : faltam === 1 ? 'Amanhã' : comSemana(dia, hoje);
}
/** "Amanhã, 07/03" e "Sexta, 12/03". */
export function quandoComData(dia: string, hoje: string): string {
  const q = quando(dia, hoje);
  return q.includes(',') ? q : `${q}, ${diaBr(dia, hoje)}`;
}
/** "das 22:00 à 01:00": à uma, e às outras. */
export const dasAs = (de: string, ate: string): string => `das ${de} ${ate.startsWith('01:') ? 'à' : 'às'} ${ate}`;

export const O_QUE_FAZ: readonly { id: Faz; nome: string }[] = [
  { id: 'bebida', nome: 'Vende bebida alcoólica' },
  { id: 'musica', nome: 'Tem música ao vivo' },
  { id: 'varanda', nome: 'Tem varanda ou mesa na calçada' },
  { id: 'quilo', nome: 'Vende comida a quilo' },
  { id: 'ingresso', nome: 'Vende ingresso' },
];

export const DA_PLACA: Record<SituacaoDaPlaca, { tom: TomDoSelo; rotulo: string }> = {
  falta: { tom: 'critico', rotulo: 'Falta' },
  trocar: { tom: 'aviso', rotulo: 'Trocar' },
  foto: { tom: 'info', rotulo: 'Pedir foto nova' },
  conferindo: { tom: 'neutro', rotulo: 'A DMS está conferindo' },
  ok: { tom: 'ok', rotulo: 'Em dia' },
};
export const SITUACOES_DA_PLACA: readonly SituacaoDaPlaca[] = ['falta', 'trocar', 'foto', 'conferindo', 'ok'];
export const DA_COBRANCA: Record<SituacaoDaCobranca, { tom: TomDoSelo; rotulo: string; aba: string }> = {
  conferir: { tom: 'aviso', rotulo: 'Para conferir', aba: 'Para conferir' },
  perguntar: { tom: 'info', rotulo: 'Perguntar à equipe', aba: 'Perguntar à equipe' },
  resolvida: { tom: 'ok', rotulo: 'Resolvida', aba: 'Resolvidas' },
  naoera: { tom: 'neutro', rotulo: 'Não era erro', aba: 'Não era erro' },
};
export const SITUACOES_DA_COBRANCA: readonly SituacaoDaCobranca[] = ['conferir', 'perguntar', 'resolvida', 'naoera'];
export const DO_CURSO: Record<SituacaoDoCurso, { tom: TomDoSelo; rotulo: string }> = {
  nunca: { tom: 'critico', rotulo: 'Nunca fez' },
  vencido: { tom: 'critico', rotulo: 'Venceu' },
  perto: { tom: 'aviso', rotulo: 'Vence logo' },
  ok: { tom: 'ok', rotulo: 'Em dia' },
};
/** O que um item do cardápio pode ser. */
export const O_QUE_O_ITEM_E: readonly { v: MarcaDoItem; rotulo: string }[] = [
  { v: 'couvert', rotulo: 'Couvert artístico' },
  { v: 'minima', rotulo: 'Consumação mínima' },
  { v: 'multa', rotulo: 'Multa de comanda' },
  { v: 'nada', rotulo: 'Nada disso' },
];

// ─── A aba das placas ────────────────────────────────────────────────────────

const quantasNa = (l: readonly PlacaNaTela[], s: SituacaoDaPlaca): number => l.filter((p) => p.situacao === s).length;
/** " na Loja X" quando é uma só; ", em 2 lojas" quando são várias; nada quando a empresa só tem uma. */
function emQuaisLojas(aba: AbaDoSalao, l: readonly PlacaNaTela[]): string {
  const nomes = [...new Set(l.map((p) => p.loja))];
  return aba.lojas.length < 2 ? '' : nomes.length === 1 ? `, na ${nomes[0]}` : `, em ${nomes.length} lojas`;
}
const daNoite = (n: NoiteNaAba, aba: AbaDoSalao): string => (aba.lojas.length > 1 ? ` na ${n.loja}` : '');
export const hojeDaLoja = (aba: Pick<AbaDoSalao, 'lojas'>, lojaId: string): string => aba.lojas.find((l) => l.id === lojaId)?.hoje ?? '';

/** O que a tela diz primeiro: o show que está chegando, depois o que falta, o que ficou velho e a foto por refazer. */
export function faixaDoSalao(aba: AbaDoSalao): FaixaNaTela | null {
  const show = aba.noites.find((n) => n.chegando && n.faltam.length > 0);
  if (show) {
    const n = show.faltam.length;
    const dia = quando(show.dia, hojeDaLoja(aba, show.lojaId));
    return {
      tom: 'critico',
      titulo: `${dia}${dia.includes(',') ? ',' : ''} tem show${daNoite(show, aba)}, e ${n === 1 ? 'falta uma coisa' : `faltam ${EM_PALAVRAS[n] ?? n} coisas`}`,
      texto: `${maiuscula(show.faltam.map((f) => minuscula(f.nome)).join('; '))}.`,
    };
  }
  const [falta, trocar, foto] = (['falta', 'trocar', 'foto'] as const).map((s) => aba.placas.filter((p) => p.situacao === s));
  const velhos = trocar.length ? plural(trocar.length, 'papel está velho', 'papéis estão velhos') : '';
  if (falta.length)
    return {
      tom: 'critico',
      titulo: `${falta.length === 1 ? 'Falta' : 'Faltam'} ${plural(falta.length, 'aviso', 'avisos')}${emQuaisLojas(aba, falta)}`,
      texto: velhos ? `E ${velhos}${emQuaisLojas(aba, trocar)}.` : 'Imprima a arte, cole no lugar e mande a foto.',
    };
  if (trocar.length) return { tom: 'aviso', titulo: `${velhos}${emQuaisLojas(aba, trocar)}`, texto: 'Troque o papel e mande a foto nova.' };
  if (foto.length) return { tom: 'info', titulo: `${plural(foto.length, 'foto', 'fotos')} para refazer${emQuaisLojas(aba, foto)}`, texto: 'O papel pode estar certo. A ronda confere se ele ainda está no lugar.' };
  if (aba.placas.length && quantasNa(aba.placas, 'ok') === aba.placas.length) return { tom: 'ok', titulo: 'Tudo no lugar', texto: 'Cada placa tem a foto em dia.' };
  return null;
}

/** As primeiras placas que pedem alguma coisa. A lista toda vem embaixo. */
export const PEDIDOS_NO_QUADRO = 5;
export const placasQuePedem = (aba: AbaDoSalao): PlacaNaTela[] =>
  (['falta', 'trocar', 'foto'] as const).flatMap((s) => aba.placas.filter((p) => p.situacao === s)).slice(0, PEDIDOS_NO_QUADRO);
export const lojasSemResposta = (aba: Pick<AbaDoSalao, 'lojas'>): LojaNoSalao[] => aba.lojas.filter((l) => !l.contou);
/** O lugar de cada loja, para o alto da tela: "São Paulo, capital · Loja Norte". */
export function ondeEstao(lojas: readonly Pick<LojaNoSalao, 'nome' | 'onde'>[]): string {
  if (lojas.length === 1) return [lojas[0].onde, lojas[0].nome].filter(Boolean).join(' · ');
  const lugares = [...new Set(lojas.map((l) => l.onde).filter((x): x is string => !!x))];
  return [emLista(lugares), plural(lojas.length, 'loja', 'lojas')].filter(Boolean).join(' · ');
}

/** O alto da gaveta de uma placa. */
export function topoDaPlaca(p: GavetaDaPlaca): FaixaNaTela {
  const [frase, apoio] = p.linhas;
  if (p.situacao === 'conferindo') return { tom: 'neutro', titulo: 'A DMS está conferindo a regra', texto: 'Enquanto isso, esta placa não conta como falta.' };
  if (p.situacao === 'falta') return { tom: 'critico', titulo: 'Falta', texto: `${frase}.` };
  if (p.situacao === 'trocar') return { tom: 'aviso', titulo: 'Está velha', texto: `${frase}.` };
  if (p.situacao === 'foto') return { tom: 'info', titulo: 'Mande uma foto nova', texto: `A última é de ${diaInteiro(p.foto!.dia)}. A ronda é a cada ${p.meses} meses.` };
  return { tom: 'ok', titulo: 'Em dia', texto: `${apoio || frase}.` };
}
export const quandoRefazer = (p: Pick<GavetaDaPlaca, 'meses' | 'folha'>): string =>
  `A cada ${p.meses} meses, e depois de pintura ou reforma.${p.folha ? ' E toda vez que um preço mudar.' : ''}`;
/** A linha de cada foto guardada. */
export const fraseDaFotoGuardada = (f: FotoNaGaveta): string =>
  f.tirada ? 'Esta foto foi tirada daqui.' : f.velhaMotivo ? `Ficou velha: ${f.velhaMotivo}` : f.vale ? 'É a que conta agora.' : 'Já tem outra mais nova.';

/** O que impede a arte de sair, com o lugar onde se resolve. */
export const FALTA_NA_ARTE: Record<'lotacao' | 'show', string> = {
  lotacao: 'Diga primeiro quantas pessoas a licença permite, em "O que a loja faz".',
  show: 'Marque primeiro o show, com o valor do couvert.',
};

// ─── As respostas da loja ────────────────────────────────────────────────────

export interface FormularioDasRespostas extends Respostas {
  lotacao: string;
  reformaEm: string;
}
export const formularioDasRespostas = (l: Pick<LojaNoSalao, 'respostas' | 'lotacao' | 'reformaEm'>): FormularioDasRespostas => ({
  bebida: false, musica: false, varanda: false, quilo: false, ingresso: false, ...l.respostas, lotacao: l.lotacao === null ? '' : String(l.lotacao), reformaEm: l.reformaEm ?? '',
});
/** A lotação digitada: 1 a 50.000, em branco, ou o que não serve (`undefined`). */
export function lotacaoEscrita(t: string): number | null | undefined {
  const s = t.trim();
  if (!s) return null;
  const n = /^\d{1,5}$/.test(s) ? Number(s) : 0;
  return n >= 1 && n <= 50_000 ? n : undefined;
}
export const corpoDasRespostas = (f: FormularioDasRespostas) => ({
  bebida: f.bebida, musica: f.musica, varanda: f.varanda, quilo: f.quilo, ingresso: f.ingresso, lotacao: lotacaoEscrita(f.lotacao) ?? null, reformaEm: f.reformaEm || null,
});

// ─── O show ──────────────────────────────────────────────────────────────────

export interface FormularioDaNoite {
  dia: string;
  tocaDe: string;
  tocaAte: string;
  abre: string;
  fecha: string;
  comCouvert: boolean;
  /** Em reais, como o campo de dinheiro devolve: "15.00". */
  couvert: string;
}
export const NOITE_EM_BRANCO: FormularioDaNoite = { dia: '', tocaDe: '', tocaAte: '', abre: '', fecha: '', comCouvert: true, couvert: '' };
export const formularioDaNoite = (n: Pick<GavetaDaNoite, 'dia' | 'tocaDe' | 'tocaAte' | 'abre' | 'fecha' | 'couvert'>): FormularioDaNoite => ({
  dia: n.dia, tocaDe: n.tocaDe, tocaAte: n.tocaAte, abre: n.abre, fecha: n.fecha, comCouvert: n.couvert !== null, couvert: n.couvert === null ? '' : (n.couvert / 100).toFixed(2),
});
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
export const centavosDe = (reais: string): number => Math.round(Number(reais || 0) * 100);
export const noitePronta = (f: FormularioDaNoite): boolean =>
  !!f.dia && [f.tocaDe, f.tocaAte, f.abre, f.fecha].every((h) => HORA.test(h)) && (!f.comCouvert || (centavosDe(f.couvert) >= 1 && centavosDe(f.couvert) <= 1_000_000));
export const horasDaNoite = (f: FormularioDaNoite) => ({
  tocaDe: f.tocaDe, tocaAte: f.tocaAte, abre: f.abre, fecha: f.fecha, couvert: f.comCouvert ? centavosDe(f.couvert) : null,
});
export const fraseDoCouvert = (centavos: number | null): string => (centavos === null ? 'Sem couvert' : `${emReais(centavos)} por pessoa`);

/** O alto da gaveta da noite. */
export function topoDaNoite(g: Pick<GavetaDaNoite, 'faltam' | 'passou' | 'dia' | 'hoje'>): FaixaNaTela {
  if (g.passou) return { tom: 'neutro', titulo: 'Esta noite já passou', texto: 'Se a banda não veio, diga aqui: o couvert dessa noite entra na lista das cobranças.' };
  const n = g.faltam.length;
  if (!n) return { tom: 'ok', titulo: 'Está tudo pronto', texto: 'A placa, o curso e quem conta na porta.' };
  return {
    tom: diasDepois(g.hoje, g.dia) <= 1 ? 'critico' : 'aviso',
    titulo: n === 1 ? 'Falta uma coisa' : `Faltam ${EM_PALAVRAS[n] ?? n} coisas`,
    texto: g.dia > g.hoje ? 'Dá tempo de resolver hoje.' : 'O show é hoje.',
  };
}
export const tituloDaNoite = (dia: string, hoje: string): string => {
  const q = quando(dia, hoje);
  return q === 'Hoje' || q === 'Amanhã' ? `O show de ${q.toLowerCase()}` : `O show de ${diaBr(dia, hoje)}`;
};

// ─── As cobranças ────────────────────────────────────────────────────────────

export function aMaisNaTela(c: Pick<CobrancaNaTela, 'aMais' | 'situacao'>, presidente: boolean): string {
  if (!presidente) return 'Só o presidente vê';
  return c.aMais ? emReais(c.aMais) : c.situacao === 'perguntar' ? 'Depende da resposta' : 'Nada';
}
export function faixaDasCobrancas(aba: AbaDasCobrancas): FaixaNaTela | null {
  const comCaso = aba.lojas.filter((l) => l.resumo.casos > 0);
  if (!comCaso.length) return null;
  const casos = comCaso.reduce((s, l) => s + l.resumo.casos, 0);
  const contas = comCaso.reduce((s, l) => s + l.resumo.contas, 0);
  const aMais = comCaso.reduce((s, l) => s + (l.resumo.aMais ?? 0), 0);
  const umaSo = comCaso.length === 1 && aba.lojas.length > 1 ? ` na ${comCaso[0].nome}` : !aba.presidente && aba.lojas.length === 1 ? ` na ${aba.lojas[0].nome}` : '';
  const emContas = contas ? `Em ${plural(contas, 'conta', 'contas')}.` : 'Ainda não foi cobrado de ninguém.';
  if (!aba.presidente) return { tom: 'aviso', titulo: `${plural(casos, 'cobrança', 'cobranças')} para conferir${umaSo}`, texto: `${emContas} O valor quem vê é o presidente.` };
  if (!aMais) return { tom: 'aviso', titulo: `${plural(casos, 'cobrança', 'cobranças')} para conferir${umaSo}`, texto: emContas };
  const porLoja = comCaso.length > 1 ? ` ${comCaso.map((l) => `${l.nome}: ${emReais(l.resumo.aMais ?? 0)}`).join('. ')}.` : '';
  return { tom: 'aviso', titulo: `${emReais(aMais)} cobrados sem a regra deixar${umaSo}`, texto: `${emContas}${porLoja} Se o cliente reclamar, pode voltar em dobro.` };
}
export const NO_QUADRO_DAS_COBRANCAS = 4;
export function topoDaCobranca(c: CobrancaNaTela): FaixaNaTela {
  const lei = c.regra?.lei ?? 'A DMS está conferindo a regra.';
  if (c.situacao === 'conferir') return { tom: 'aviso', titulo: 'A regra não deixa', texto: lei };
  if (c.situacao === 'perguntar') return { tom: 'info', titulo: 'Pode ser que esteja certo', texto: lei };
  return { tom: c.situacao === 'resolvida' ? 'ok' : 'neutro', titulo: DA_COBRANCA[c.situacao].rotulo, texto: lei };
}
/** Os itens que a loja ainda pode dizer o que são: os que já disse e os que o nome lembra. */
export function itensParaDizer(l: Pick<LojaNasCobrancas, 'itens' | 'parecem'>): { id: string; nome: string; tipo: MarcaDoItem | ''; parece: MarcaDoItem | null }[] {
  return [
    ...l.parecem.map((i) => ({ id: i.id, nome: i.nome, tipo: '' as const, parece: i.parece })),
    ...l.itens.map((i) => ({ id: i.id, nome: i.nome, tipo: i.tipo, parece: null })),
  ];
}
/** Só o que mudou vai à porta (V16). */
export const itensMudados = (antes: readonly { id: string; tipo: MarcaDoItem | '' }[], agora: Readonly<Record<string, MarcaDoItem | ''>>): { id: string; tipo: MarcaDoItem | null }[] =>
  antes.filter((i) => (agora[i.id] ?? i.tipo) !== i.tipo).map((i) => ({ id: i.id, tipo: agora[i.id] || null }));

// ─── Os ajustes ──────────────────────────────────────────────────────────────

const DOS_AJUSTES = ['fotoMeses', 'avisarPreco', 'avisarNaComanda', 'listaDaNoite', 'baixarSom', 'recolherVaranda', 'avisarCobrancas', 'cursoDias', 'conferirEscala'] as const;
const EM_NUMERO: readonly string[] = ['fotoMeses', 'cursoDias'];
export type ValoresDosAjustes = Pick<AjustesDoSalao, (typeof DOS_AJUSTES)[number]>;
export const ajustesNaTela = (a: AjustesDoSalao): Record<string, string | boolean> => ({
  fotoMeses: String(a.fotoMeses), avisarPreco: a.avisarPreco, avisarNaComanda: a.avisarNaComanda, listaDaNoite: a.listaDaNoite, baixarSom: a.baixarSom, recolherVaranda: a.recolherVaranda,
  avisarCobrancas: a.avisarCobrancas, cursoDias: String(a.cursoDias), conferirEscala: a.conferirEscala,
});
/** Só o que mudou vai à porta (V16): dois presidentes na tela não desfazem um o do outro. As chaves da outra porta ficam de fora. */
export const corpoDosAjustes = (valores: Record<string, unknown>, mudaram: readonly string[]): Partial<ValoresDosAjustes> =>
  Object.fromEntries(DOS_AJUSTES.filter((k) => mudaram.includes(k)).map((chave) => [chave, EM_NUMERO.includes(chave) ? Number(valores[chave]) : valores[chave]]));

export { diaBr, diaCurto, diaInteiro, emReais };

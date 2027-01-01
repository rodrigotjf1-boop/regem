import { somarDias } from '../../../common/data';
import { comMaiuscula, mesEscrito, noDia } from '../../fiscal-conferencia/fiscal-conferencia.textos';
import { ROTA_DAS_CORRIDAS } from '../../entregador-de-fora/entregador.nomes';
import { CATALOGO, CONFERE_O_LIMITE, emReais, lojasDitas, naLoja, ondeVale, quandoAcabaDito, type Tipo, TIPOS } from './catalogo';
import { hojeNa, horaNa, type Loja } from './comum';
import {
  ateQuando, cadaDito, diaDito, diasEntre, estaViva, faltaDito, gastoDe, gastoDito, limiteDito, naoEraQueContam, noDiaDe, noMes, ORDEM_DA_SITUACAO, quantasDito, SITUACAO_DITA, teima, tetoDe, vezes, type Fim, type Situacao, type SituacaoDoUso,
} from './contas';
import { lojasDela, type Autorizacao, type Fora, type Uso } from './leitura';

// O QUE A TELA DIZ (AG12, fase SQ2; `mockups/regem-mister-autorizacoes.html`): a lista, a gaveta e o que ele fez hoje, com as palavras já
// prontas. Funções puras: quem lê o banco é `tela.service.ts`. O gerente recebe só o que aconteceu na loja dele, e a autorização que alguém
// parou ali está parada para ele, ainda que siga valendo nas outras.

export type Tom = 'ok' | 'warn' | 'crit' | 'info' | 'neu';
export const TOM_DA_SITUACAO: Readonly<Record<Situacao, Tom>> = { sozinha: 'crit', acaba: 'warn', valendo: 'ok', parada: 'neu', venceu: 'neu' };

/** Quem olha. */
export interface Visao {
  presidente: boolean;
  quem: string;
  /** As lojas desta pessoa. */
  lojas: readonly Loja[];
  agora: Date;
  nomes: ReadonlyMap<string, { nome: string; nivel: string | null }>;
}
/** Uma autorização como esta pessoa a vê. */
export interface Vista {
  a: Autorizacao;
  /** As da frase que são desta pessoa. Para quem vê todas, as em que ela ainda vale. */
  lojas: Loja[];
  situacao: Situacao;
  /** Quando e por que parou, também se foi só na loja desta pessoa. */
  parou: { dia: string; hora: string; por: string | null; motivo: string | null; fim: Fim } | null;
  hoje: string;
  /** Os usos nas lojas desta pessoa, do mais novo ao mais velho. */
  usos: Uso[];
}

export function verComo(a: Autorizacao, v: Visao, usos: readonly Uso[], foras: readonly Fora[]): Vista {
  const minhas = a.lojas.filter((l) => v.lojas.some((x) => x.id === l.id));
  const valem = lojasDela(a).filter((l) => minhas.some((x) => x.id === l.id));
  const relogio = valem[0] ?? minhas[0] ?? { fuso: null };
  const hoje = hojeNa(relogio, v.agora);
  const quando = (em: string) => ({ dia: hojeNa(relogio, new Date(em)), hora: horaNa(relogio, new Date(em)) });
  // Parada em todas as lojas desta pessoa: para ela, parou, com quem parou ali.
  const aqui = estaViva(a.situacao) && !valem.length ? foras.find((f) => f.autorizacaoId === a.id && minhas.some((l) => l.id === f.unidadeId)) : undefined;
  return {
    a, lojas: valem.length ? valem : minhas, situacao: aqui ? 'parada' : a.situacao, hoje, usos: usos.filter((u) => u.raizId === a.raizId && v.lojas.some((l) => l.id === u.unidadeId)),
    parou: aqui ? { ...quando(aqui.em), por: aqui.por, motivo: aqui.motivo, fim: 'parou' } : a.fim && a.fimEm ? { ...quando(a.fimEm), por: a.fimPor, motivo: a.fimMotivo, fim: a.fim } : null,
  };
}

// ── as palavras ──

const semPonto = (t: string) => t.replace(/\.$/, '');
const minuscula = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
/** "com duas falhas seguidas", depois de "Parou sozinha na segunda, 17/05,". */
export function porqueParou(fim: Fim, tipo: Tipo): string {
  switch (fim) {
    case 'falhas':
      return 'com duas falhas seguidas';
    case 'nao_era':
      return 'com dois "não era para fazer" em 30 dias';
    case 'acesso':
      return 'porque quem assinou não é mais presidente';
    case 'ligacao':
      return `porque ${minuscula(semPonto(CATALOGO[tipo].cai))}`;
    case 'porta':
      return 'porque esta ação mudou no Regem';
    default:
      return '';
  }
}
/** "Você", "O presidente", "Paulo, gerente,": quem fez, para quem olha. */
export function quemDito(v: Visao, id: string | null): string {
  if (id && id === v.quem) return 'Você';
  const p = id ? v.nomes.get(id) : undefined;
  if (p?.nivel === 'presidente' && !v.presidente) return 'O presidente';
  if (!p?.nome) return 'Alguém';
  const nivel = p.nivel === 'gerente' ? 'gerente' : p.nivel === 'presidente' ? 'presidente' : null;
  return nivel ? `${p.nome}, ${nivel},` : p.nome;
}
/** O nome, com a loja quando ela não vale em todas as que a pessoa vê. */
export const nomeComLoja = (x: Vista, v: Visao): string => {
  const { nome } = CATALOGO[x.a.tipo];
  return x.lojas.length === v.lojas.length ? nome : `${nome}, ${lojasDitas(x.lojas)}`;
};
export const quandoFoi = (dia: string, hora: string, hoje: string): string => {
  const n = diasEntre(dia, hoje);
  return `${n === 0 ? 'Hoje' : n === 1 ? 'Ontem' : comMaiuscula(noDia(dia, hoje).replace(/^n[ao] /, ''))}, às ${hora}`;
};

const DO_USO: Readonly<Record<SituacaoDoUso, { tom: Tom; dito: string }>> = {
  reservado: { tom: 'info', dito: 'Fazendo' }, saindo: { tom: 'info', dito: 'Fazendo' }, feito: { tom: 'ok', dito: 'Deu certo' }, falhou: { tom: 'crit', dito: 'Falhou' },
  sem_resposta: { tom: 'warn', dito: 'Sem confirmação' }, nao_saiu: { tom: 'neu', dito: 'Não saiu' }, nao_desta_vez: { tom: 'neu', dito: 'Não desta vez' },
};
export interface UsoNaTela {
  usoId: string;
  autorizacaoId: string;
  tipo: Tipo;
  oQue: string;
  texto: string;
  tom: Tom;
  dito: string;
  /** Dá para dizer "não era para fazer"? */
  podeNaoEra: boolean;
  /** Dizer agora para a autorização? */
  naoEraPara: boolean;
}
const resultadoDe = (u: Uso): string => (u.resultado ? ` ${emFrase(u.resultado)}` : '');
/** O desfecho como a porta o devolveu, em frase: com a maiúscula e o ponto. */
export const emFrase = (t: string): string => `${comMaiuscula(t)}${/[.!?]$/.test(t) ? '' : '.'}`;

function usoNaTela(u: Uso, x: Vista, texto: string): UsoNaTela {
  const d = u.naoEra ? { tom: 'warn' as const, dito: 'Não era para fazer' } : DO_USO[u.situacao];
  const daMesma = x.usos.filter((y) => y.autorizacaoId === u.autorizacaoId);
  return {
    usoId: u.id, autorizacaoId: x.a.id, tipo: u.tipo, oQue: u.oQue, texto, tom: d.tom, dito: d.dito, podeNaoEra: !u.naoEra && (u.situacao === 'feito' || u.situacao === 'sem_resposta'),
    naoEraPara: estaViva(x.situacao) && u.autorizacaoId === x.a.id && naoEraQueContam(daMesma, x.hoje).length > 0,
  };
}
/** "Religou às 09:12, na Loja Norte. À venda nos dois aplicativos." */
export function usoDeHoje(u: Uso, x: Vista, v: Visao): UsoNaTela {
  const loja = v.lojas.find((l) => l.id === u.unidadeId);
  const onde = v.lojas.length > 1 && loja ? `, ${naLoja(loja.nome)}` : '';
  const as = `às ${horaNa(loja ?? { fuso: null }, new Date(u.em))}${onde}.`;
  return usoNaTela(u, x, `${u.situacao === 'nao_saiu' ? comMaiuscula(as) : `${CATALOGO[u.tipo].fez} ${as}`}${resultadoDe(u)}`);
}
const usoDeAntes = (u: Uso, x: Vista, v: Visao): UsoNaTela => {
  const loja = v.lojas.find((l) => l.id === u.unidadeId) ?? { fuso: null };
  return usoNaTela(u, x, `${quandoFoi(u.dia, horaNa(loja, new Date(u.em)), x.hoje)}.${resultadoDe(u)}`);
};

// ── a lista ──

export interface LinhaDaLista {
  id: string;
  versao: number;
  tipo: Tipo;
  nome: string;
  onde: string;
  limite: string;
  /** "De até R$ 2.000,00 cada", nos que têm valor. */
  cada: string | null;
  usou: string;
  /** Para a barra: só a que vale. */
  gasto: number | null;
  teto: number;
  ate: { titulo: string; dia: string };
  situacao: Situacao;
  situacaoDita: string;
  tom: Tom;
}
/** O limite é um só para todas as lojas da frase: quem vê só uma delas precisa saber disso. */
export const limiteDe = (x: Vista): string =>
  `${limiteDito(x.a.tipo, x.a.limite)}${x.lojas.length < lojasDela(x.a).length ? `, somando ${lojasDitas(lojasDela(x.a)).toLowerCase()}` : ''}`;
export function linhaDaLista(x: Vista): LinhaDaLista {
  const viva = estaViva(x.situacao);
  return {
    id: x.a.id, versao: x.a.versao, tipo: x.a.tipo, nome: CATALOGO[x.a.tipo].nome, onde: lojasDitas(x.lojas), limite: limiteDe(x), cada: cadaDito(x.a.valorCentavos), usou: quantasDito(x.a.tipo, x.a.limite, x.usos, x.situacao, x.hoje),
    gasto: viva ? gastoDe(x.a.tipo, x.usos, x.hoje) : null, teto: tetoDe(x.a.tipo, x.a.limite),
    ate: ateQuando({ ate: x.a.ate, fim: x.parou?.fim ?? null, fimEm: x.parou?.dia ?? null }, x.situacao, x.hoje), situacao: x.situacao, situacaoDita: SITUACAO_DITA[x.situacao], tom: TOM_DA_SITUACAO[x.situacao],
  };
}
const entre = (p: string, q: string): number => (p < q ? -1 : p > q ? 1 : 0);
/** Empatou em tudo: pela loja e por quando foi assinada, nunca pelo id, que é sorteado e muda quando ela se renova. */
export const naOrdem = (p: Vista, q: Vista): number =>
  ORDEM_DA_SITUACAO[p.situacao] - ORDEM_DA_SITUACAO[q.situacao] || entre(p.a.ate, q.a.ate) || TIPOS.indexOf(p.a.tipo) - TIPOS.indexOf(q.a.tipo) ||
  entre(p.lojas.map((l) => l.nome).join(), q.lojas.map((l) => l.nome).join()) || entre(p.a.assinadaEm, q.a.assinadaEm) || entre(p.a.id, q.a.id);

/** "Ontem foram 2. Em maio, 23." */
export function resumoDosUsos(vistas: readonly Vista[]): string {
  const ontem = vistas.reduce((n, x) => n + noDiaDe(x.usos, somarDias(x.hoje, -1)), 0);
  const mes = vistas.reduce((n, x) => n + noMes(x.usos, x.hoje), 0);
  const hoje = vistas[0]?.hoje;
  if (!hoje) return '';
  return `${ontem === 0 ? 'Ontem, nenhuma' : ontem === 1 ? 'Ontem foi 1' : `Ontem foram ${ontem}`}. Em ${mesEscrito(hoje)}, ${mes || 'nenhuma'}.`;
}

// ── a gaveta ──

export interface ProximaVez {
  dia: string;
  hora: string;
  /** O dia em que o de agora acaba. */
  acaba: string;
  /** A hora chegou, e o aviso não tinha chegado a quem assinou: ele espera um "está certo". */
  espera: boolean;
}
export interface GavetaDaAutorizacao extends LinhaDaLista {
  topo: { tom: Tom; titulo: string; texto: string };
  aconteceu: { texto: string; abrir: { texto: string; rota: string } | null } | null;
  proxima: { texto: string; desta: string } | null;
  repare: { texto: string; abrir: { texto: string; rota: string } } | null;
  assinou: { titulo: string; frase: string; fica: string; quem: string };
  /** `barra`: quanto do limite. */
  usos: { rotulo: string; valor: string; barra: { gasto: number; teto: number } | null }[];
  naoEra: { texto: string; dica: string } | null;
  ultimas: UsoNaTela[];
  confere: string[];
  /** Em qual loja alguém já parou, quando ela segue em outras. */
  parouEm: string | null;
  pode: { parar: string | null; naLoja: string; continuaEm: string | null; desta: boolean; renovar: boolean; mudar: boolean; voltar: boolean; pedir: boolean };
  /** Para mudar o limite, ou fazer valer de novo. `valor`: até quanto cada um, nos que têm valor. */
  escolhas: { limites: number[]; por: string; limite: number; valores: number[]; valor: number | null; dias: number };
}
/** O último que passou do limite: o que ele perguntou em vez de fazer. */
export interface Passou {
  quem: string;
  centavos: number;
  dia: string;
}
export interface MaisDaGaveta {
  passou?: Passou | null;
  /** A frase vale, mas um ajuste da empresa manda perguntar. */
  repare?: GavetaDaAutorizacao['repare'];
}

export function gavetaDe(x: Vista, v: Visao, foras: readonly Fora[], proxima: ProximaVez | null, podeParar: boolean, mais: MaisDaGaveta = {}): GavetaDaAutorizacao {
  const { a, situacao: s, hoje } = x;
  const t = CATALOGO[a.tipo];
  const viva = estaViva(s);
  const assinou = quemDito(v, a.assinadaPor);
  const quemAssinou = !v.presidente ? 'O presidente' : assinou;
  const teimosa = teima(a.tipo, x.usos, hoje);
  const nao = naoEraQueContam(x.usos.filter((u) => u.autorizacaoId === a.id), hoje);
  const continuam = lojasDela(a).filter((l) => !v.lojas.some((m) => m.id === l.id));
  const fora = viva ? foras.filter((f) => f.autorizacaoId === a.id) : [];
  const relogio = x.lojas[0] ?? { fuso: null };
  return {
    ...linhaDaLista(x),
    topo: topoDe(x, v),
    aconteceu: s === 'sozinha' && x.parou?.fim === 'falhas' ? asFalhas(x, v) : null,
    proxima: proxima && viva
      ? {
        texto: proxima.espera
          ? `Ele não conseguiu avisar você antes, e espera a sua resposta em Mister › Para você. O plano de agora acaba ${noDia(proxima.acaba, hoje)}.`
          : `${comMaiuscula(faltaDito(proxima.dia, hoje))}, às ${proxima.hora}. O plano de agora acaba ${noDia(proxima.acaba, hoje)}.`,
        desta: `${proxima.espera ? 'Desta vez' : comMaiuscula(faltaDito(proxima.dia, hoje))} ele não pede o plano. O de agora acaba ${noDia(proxima.acaba, hoje)}.`,
      }
      : null,
    repare: teimosa && viva
      ? {
        texto: `${comMaiuscula(teimosa.oQue)} parou ${vezes(teimosa.vezes)} em ${mesEscrito(hoje)}. Reiniciar resolve na hora, mas não conserta.`,
        abrir: { texto: 'Pedir a manutenção', rota: '/manutencao' },
      }
      : ((viva && mais.repare) || null),
    assinou: {
      titulo: `O que ${minuscula(semVirgula(quemAssinou))} assinou`, frase: a.frase, fica: a.fica,
      quem: `${quemAssinou} assinou ${diaDito(a.de, hoje)}, às ${horaNa(relogio, new Date(a.assinadaEm))}, com o PIN.`,
    },
    usos: [
      ...(viva ? [{ rotulo: t.por === 'mes' ? 'Este mês' : 'Hoje', valor: gastoDito(a.tipo, x.usos, a.limite, hoje), barra: { gasto: gastoDe(a.tipo, x.usos, hoje), teto: tetoDe(a.tipo, a.limite) } }] : []),
      ...(t.por === 'dia' ? [{ rotulo: `Em ${mesEscrito(hoje)}`, valor: vezes(noMes(x.usos, hoje)), barra: null }] : []),
      ...(v.presidente ? [{ rotulo: `Desde que ${minuscula(semVirgula(quemAssinou))} assinou`, valor: vezes(x.usos.filter((u) => u.autorizacaoId === a.id && noDiaDe([u], u.dia)).length), barra: null }] : []),
      ...(mais.passou ? [{ rotulo: 'Passou do limite', valor: `${mais.passou.quem}, ${emReais(mais.passou.centavos)}. ${comMaiuscula(noDia(mais.passou.dia, hoje))}, ele perguntou a você.`, barra: null }] : []),
    ],
    naoEra: nao.length
      ? {
        texto: `${nao.length === 1 ? 'Um' : nao.length} nos últimos 30 dias: ${nao.map((u) => `${u.oQue}, ${diaDito(u.dia, hoje)}`).join('; ')}. ${PORQUE_DITO[nao[0].naoEraPorque ?? 'outro'] ?? ''}`.trim(),
        dica: viva ? 'No segundo, ela para sozinha.' : 'Com dois em 30 dias, ela para sozinha.',
      }
      : null,
    ultimas: x.usos.slice(0, 5).map((u) => usoDeAntes(u, x, v)),
    confere: [...t.confere, CONFERE_O_LIMITE],
    parouEm: fora.length && v.presidente ? `Parada ${ondeVale(a.lojas.filter((l) => fora.some((f) => f.unidadeId === l.id)))}. Nas outras, continua valendo.` : null,
    pode: {
      parar: viva && podeParar ? (continuam.length ? `Parar ${ondeVale(x.lojas)}` : 'Parar') : null, naLoja: ondeVale(x.lojas), continuaEm: continuam.length ? comMaiuscula(ondeVale(continuam)) : null,
      desta: v.presidente && viva && !!proxima, renovar: v.presidente && s === 'acaba', mudar: v.presidente && viva, voltar: v.presidente && !viva && a.ultima, pedir: !v.presidente && !viva && !t.soPresidente,
    },
    escolhas: { limites: [...t.limites], ...(t.limiteEmReais ? { emReais: true as const } : {}), por: t.por === 'mes' ? 'mês' : 'dia', limite: a.limite, valores: [...(t.valores ?? [])], valor: a.valorCentavos, dias: a.dias },
  };
}
const semVirgula = (t: string) => t.replace(/,$/, '').replace(/, (gerente|presidente)$/, '');
const PORQUE_DITO: Record<string, string> = { estoque_errado: 'O estoque estava errado.', nao_queria: 'Não era para vender naquele dia.' };

function topoDe(x: Vista, v: Visao): GavetaDaAutorizacao['topo'] {
  const { a, situacao: s, hoje, parou } = x;
  const tom = s === 'parada' || s === 'venceu' ? 'info' : TOM_DA_SITUACAO[s];
  if (s === 'sozinha' && parou) return { tom, titulo: SITUACAO_DITA[s], texto: `Parou ${diaDito(parou.dia, hoje)}, às ${parou.hora}, ${porqueParou(parou.fim, a.tipo)}. Desde então, ele pergunta.` };
  if (s === 'parada' && parou) return { tom, titulo: SITUACAO_DITA[s], texto: `${quemDito(v, parou.por)} parou ${diaDito(parou.dia, hoje)}, às ${parou.hora}.${parou.motivo ? ` O motivo: "${parou.motivo}"` : ''}` };
  if (s === 'venceu') return { tom, titulo: SITUACAO_DITA[s], texto: `Acabou ${diaDito(a.ate, hoje)}, e ninguém renovou. Desde então, ele pergunta.` };
  if (s === 'acaba') return { tom, titulo: `Acaba ${faltaDito(a.ate, hoje)}`, texto: `${comMaiuscula(noDia(a.ate, hoje))}, quando o turno fechar. Depois disso, ele volta a perguntar.` };
  return { tom, titulo: SITUACAO_DITA[s], texto: quandoAcabaDito(a.ate, hoje) };
}
const ONDE_OLHAR: Partial<Record<Tipo, { texto: string; rota: string }>> = {
  nota: { texto: 'Ver as notas', rota: '/notas' }, impressao: { texto: 'Ver as impressoras', rota: '/impressao' }, teste: { texto: 'Ver as impressoras', rota: '/impressao' },
  religar: { texto: 'Ver a Gestão do catálogo', rota: '/catalogo' }, de_fora: { texto: 'Ver as corridas', rota: ROTA_DAS_CORRIDAS },
};
function asFalhas(x: Vista, v: Visao): GavetaDaAutorizacao['aconteceu'] {
  const falhas = x.usos.filter((u) => u.autorizacaoId === x.a.id && u.situacao === 'falhou').slice(0, 2);
  if (!falhas.length) return null;
  return { texto: falhas.map((u) => `${u.oQue}: ${minuscula(usoDeAntes(u, x, v).texto)}`).join(' '), abrir: ONDE_OLHAR[x.a.tipo] ?? null };
}

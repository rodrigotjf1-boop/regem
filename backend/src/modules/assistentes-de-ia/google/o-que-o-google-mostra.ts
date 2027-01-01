import { createHash } from 'node:crypto';
import { diaCurto, somarDias } from '../../../common/horario-da-data';
import { horarioDaSemana, telefoneDaPagina, telefoneEscrito } from '../fatos-da-vitrine';
import type { Fato } from '../vitrine.contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O GOOGLE MOSTRA DE UMA LOJA, AO LADO DO CADASTRO (fase VI2; `mockups/regem-ia-do-dono.html`). Funções puras: nem rede, nem banco, nem relógio.
//
// O que entra é a resposta do Perfil da Empresa (`locations/…:getGoogleUpdated`), e só três coisas dela são lidas: o horário, os feriados e o telefone.
// Nenhum texto que outra pessoa escreveu lá passa daqui: hora vira "HH:MM", data vira "AAAA-MM-DD" e telefone vira dígitos.
//
// Três detalhes dele que enganam: a hora zero vem OMITIDA (`openTime: {}` é meia-noite, e não "sem informação"); quem fecha depois da meia-noite fecha no dia
// SEGUINTE; e o fim do dia pode vir como 24:00.

/** Os itens do cartão que o Google também mostra. O resto não se compara, e a tela diz. */
export const ITENS_DO_GOOGLE = ['horario', 'feriado', 'telefone'] as const;
export type ItemDoGoogle = (typeof ITENS_DO_GOOGLE)[number];
export const ehItemDoGoogle = (v: unknown): v is ItemDoGoogle => (ITENS_DO_GOOGLE as readonly unknown[]).includes(v);
/** Os que podem estar certos dos dois lados: no Google vai a hora do balcão, e no cadastro, a da entrega. O telefone é um só. */
export const DEIXA_ASSIM = ['horario', 'feriado'] as const;
export type ItemQueSeDeixa = (typeof DEIXA_ASSIM)[number];
export const seDeixaAssim = (v: unknown): v is ItemQueSeDeixa => (DEIXA_ASSIM as readonly unknown[]).includes(v);

/** Uma abertura como o cadastro a guarda: `dia` de 0 (domingo) a 6, e `fecha <= abre` passa da meia-noite. */
export type Aberta = { abre: string; fecha: string };
export type DaSemana = Aberta & { dia: number };

/** O que se guarda de uma leitura, já com as palavras daqui. Sai em 30 dias, pela regra do Google. */
export type VistoNoGoogle = {
  /** `null` = em branco lá. */
  horarios: DaSemana[] | null;
  /** As datas com horário próprio: a lista vazia é "fechada". */
  feriados: Record<string, Aberta[]>;
  telefone: string | null;
  outros: string[];
  /** O que o próprio Google trocou no que a loja pôs. */
  mudou: ItemDoGoogle[];
  /** O que a loja mudou e ele ainda não publicou. */
  pendente: ItemDoGoogle[];
};
/** O que precisa voltar como estava quando se muda uma coisa só: nunca é guardado. */
export type ComoEstava = { especiais: any[]; adicionais: string[] };

/** O lado do Regem: o mesmo que a página pública mostra, que é o horário da entrega. */
export type DoRegem = { horarios: DaSemana[]; feriado: { data: string; dias: string[]; aberturas: Aberta[] } | null; telefone: string | null };

const DIAS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const DIA = 1440;
const SEMANA = 7 * DIA;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
/** O dia especial que dura mais do que isto não é um feriado: só o começo dele vai. */
const DIAS_DE_UM_FERIADO = 31;
const lista = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const dois = (n: number): string => String(n).padStart(2, '0');
const hhmm = (min: number): string => `${dois(Math.floor((min % DIA) / 60))}:${dois(min % 60)}`;
const minutos = (h: string): number => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

// ── ler ──

/** A hora do Google em minutos: o que não veio é zero, e 24:00 é o fim do dia. `null` = não é uma hora. */
function horaDele(t: any): number | null {
  if (t !== undefined && t !== null && typeof t !== 'object') return null;
  const [h, m] = [t?.hours ?? 0, t?.minutes ?? 0];
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 24 || m < 0 || m > 59 || (h === 24 && m > 0)) return null;
  return h * 60 + m;
}
function dataDele(d: any): string | null {
  const [a, m, x] = [d?.year, d?.month, d?.day];
  if (![a, m, x].every(Number.isInteger) || a < 2000 || a > 2100 || m < 1 || m > 12 || x < 1 || x > 31) return null;
  const iso = `${a}-${dois(m)}-${dois(x)}`;
  return new Date(Date.UTC(a, m - 1, x)).toISOString().slice(0, 10) === iso ? iso : null;
}

/** As aberturas da semana. O período que dura mais de um dia vira um por dia: "aberto sem parar" também se compara. */
function semanaDele(periodos: unknown): DaSemana[] {
  const saida: DaSemana[] = [];
  for (const p of lista(periodos)) {
    const [de, ate] = [DIAS.indexOf(p?.openDay), DIAS.indexOf(p?.closeDay ?? p?.openDay)];
    const [abre, fecha] = [horaDele(p?.openTime), horaDele(p?.closeTime)];
    if (de < 0 || ate < 0 || abre === null || fecha === null) continue;
    const dura = ((ate - de + 7) % 7) * DIA + fecha - abre;
    if (dura <= 0) continue; // fecha antes de abrir, no mesmo dia: não é um horário
    for (let feito = 0; feito < dura; ) {
      const inicio = de * DIA + abre + feito;
      const passo = dura - feito <= DIA ? dura - feito : DIA - (inicio % DIA);
      saida.push({ dia: Math.floor(inicio / DIA) % 7, abre: hhmm(inicio % DIA), fecha: hhmm((inicio + passo) % DIA) });
      feito += passo;
    }
  }
  return saida;
}

function feriadosDele(periodos: unknown): Record<string, Aberta[]> {
  const saida: Record<string, Aberta[]> = {};
  for (const p of lista(periodos)) {
    const data = dataDele(p?.startDate);
    if (!data) continue;
    if (p.closed === true) {
      saida[data] ??= [];
      continue;
    }
    // Aberta sem nenhuma das duas horas não diz quando: fica de fora, e a data segue em branco.
    if (!p.openTime && !p.closeTime) continue;
    const [abre, fecha] = [horaDele(p.openTime), horaDele(p.closeTime)];
    if (abre === null || fecha === null) continue;
    const fim = p.endDate ? dataDele(p.endDate) : data;
    const dura = fim === data ? fecha - abre : fim === somarDias(data, 1) ? DIA + fecha - abre : 0;
    if (dura <= 0 || dura > DIA) continue;
    (saida[data] ??= []).push({ abre: hhmm(abre), fecha: hhmm((abre + dura) % DIA) });
  }
  return saida;
}

const digitos = (t: unknown): string => (typeof t === 'string' ? t.slice(0, 40).replace(/\D/g, '') : '');
/** O número daqui sem o 55, para comparar o "+55 21 …" com o "(21) …". */
const semOPais = (t: unknown): string => digitos(t).replace(/^55(?=\d{10,11}$)/, '');
const numero = (t: unknown): string | null => (/^\d{8,15}$/.test(semOPais(t)) ? semOPais(t) : null);

const DO_CAMPO: Readonly<Record<string, ItemDoGoogle>> = { regularHours: 'horario', specialHours: 'feriado', phoneNumbers: 'telefone' };
function daMascara(m: unknown): ItemDoGoogle[] {
  const campos = (typeof m === 'string' ? m.slice(0, 4000) : '').split(',').map((c) => DO_CAMPO[c.trim().split('.')[0]]);
  return ITENS_DO_GOOGLE.filter((i) => campos.includes(i));
}

/** A resposta do Google em palavras daqui, e o que tem de voltar como estava numa mudança. `null` = não veio perfil nenhum. */
export function lerOVisto(corpo: any): { visto: VistoNoGoogle; antes: ComoEstava } | null {
  const l = corpo?.location;
  if (!l || typeof l !== 'object') return null;
  const semana = semanaDele(l.regularHours?.periods);
  return {
    visto: {
      horarios: semana.length ? semana : null, feriados: feriadosDele(l.specialHours?.specialHourPeriods),
      telefone: numero(l.phoneNumbers?.primaryPhone), outros: lista(l.phoneNumbers?.additionalPhones).map(numero).filter((t): t is string => !!t),
      mudou: daMascara(corpo.diffMask), pendente: daMascara(corpo.pendingMask),
    },
    antes: { especiais: lista(l.specialHours?.specialHourPeriods).filter((p) => dataDele(p?.startDate)), adicionais: lista(l.phoneNumbers?.additionalPhones).filter((t) => typeof t === 'string') },
  };
}

// ── o lado do Regem ──

/** O que o cardápio público diz, na forma em que se compara. `feriado` é a data que o cartão mostra, e só quando a loja já respondeu. */
export function doRegem(menu: any, feriado: { data: string; regem: string | null } | null, hoje: string): DoRegem {
  const horarios = lista(menu?.horarios)
    .filter((h) => h?.ativo !== false && Number.isInteger(h?.dia) && h.dia >= 0 && h.dia <= 6 && HORA.test(h?.abre ?? '') && HORA.test(h?.fecha ?? ''))
    .map((h) => ({ dia: h.dia, abre: h.abre, fecha: h.fecha }));
  const dito = feriado?.regem ? lista(menu?.diasEspeciais?.proximos).find((d) => d?.data === feriado.data && d?.conjunto !== 'retirada' && ['fechada', 'horario'].includes(d?.funcionamento)) : null;
  const dias: string[] = [];
  if (dito) {
    const fim = DATA.test(dito.dataFim ?? '') ? dito.dataFim : dito.data;
    for (let d = dito.data > hoje ? dito.data : hoje; d <= fim && dias.length < DIAS_DE_UM_FERIADO; d = somarDias(d, 1)) dias.push(d);
  }
  const fone = telefoneDaPagina(menu?.loja);
  return {
    horarios,
    feriado: dito && dias.length ? { data: dito.data, dias, aberturas: dito.funcionamento === 'fechada' ? [] : [{ abre: dito.abre, fecha: dito.fecha }] } : null,
    // O número de outro país não se compara: sem o código dele, o Google leria outro número.
    telefone: fone && !/^\+(?!55)/.test(fone) ? semOPais(fone) : null,
  };
}

// ── comparar ──

/** Os minutos em que a loja está aberta. Quem escreve 23:59 quer dizer o fim do dia, e o que foi partido na meia-noite é o mesmo horário. */
function abertaEm(aberturas: readonly DaSemana[], tamanho: number): string {
  const marcas = new Uint8Array(tamanho);
  for (const { dia, abre, fecha } of aberturas) {
    const fim = fecha === '23:59' ? '00:00' : fecha;
    const inicio = dia * DIA + minutos(abre);
    const dura = fim <= abre ? DIA - minutos(abre) + minutos(fim) : minutos(fim) - minutos(abre);
    for (let m = 0; m < dura; m++) marcas[(inicio + m) % tamanho] = 1;
  }
  return marcas.join('');
}
const mesmaSemana = (a: readonly DaSemana[], b: readonly DaSemana[]): boolean => abertaEm(a, SEMANA) === abertaEm(b, SEMANA);
const mesmoDia = (a: readonly Aberta[], b: readonly Aberta[]): boolean => abertaEm(a.map((x) => ({ ...x, dia: 0 })), 2 * DIA) === abertaEm(b.map((x) => ({ ...x, dia: 0 })), 2 * DIA);

const umDia = (aberturas: readonly Aberta[] | undefined): string | null =>
  aberturas === undefined ? null : aberturas.length ? `Das ${[...aberturas].sort((a, b) => (a.abre < b.abre ? -1 : 1)).map((a) => `${a.abre} às ${a.fecha}`).join(' e das ')}` : 'Fechada';

/** O que o cadastro diz de um item, como o cartão escreve. */
export function textoDoRegem(item: ItemDoGoogle, r: DoRegem): string | null {
  if (item === 'horario') return horarioDaSemana(r.horarios) || null;
  if (item === 'telefone') return r.telefone ? telefoneEscrito(r.telefone) : null;
  return r.feriado ? umDia(r.feriado.aberturas) : null;
}

/** O Google diz o mesmo que o cadastro? Sem o lado do Regem, não há o que comparar. */
export function igual(item: ItemDoGoogle, r: DoRegem, g: VistoNoGoogle): boolean {
  if (item === 'horario') return !!r.horarios.length && !!g.horarios && mesmaSemana(r.horarios, g.horarios);
  if (item === 'telefone') return !!r.telefone && r.telefone === g.telefone;
  return !!r.feriado && r.feriado.dias.every((d) => g.feriados[d] !== undefined && mesmoDia(r.feriado!.aberturas, g.feriados[d]));
}

/** O que o Google mostra de um item, como o cartão escreve. `null` = em branco. O que é igual sai com as palavras do cadastro. */
export function textoDoGoogle(item: ItemDoGoogle, r: DoRegem, g: VistoNoGoogle): string | null {
  if (igual(item, r, g)) return textoDoRegem(item, r);
  if (item === 'horario') return g.horarios ? horarioDaSemana(g.horarios) || null : null;
  if (item === 'telefone') return g.telefone ? telefoneEscrito(g.telefone) : null;
  const dias = r.feriado?.dias ?? [];
  const textos = dias.map((d) => umDia(g.feriados[d]));
  if (textos.every((t) => t === textos[0])) return textos[0] ?? null;
  return dias.map((d, i) => `${diaCurto(d)}: ${textos[i] ? textos[i]!.charAt(0).toLowerCase() + textos[i]!.slice(1) : 'em branco'}`).join('; ');
}

/**
 * A marca de uma diferença: os dois lados, sem dizer o que são. Serve para saber se a que a pessoa deixou como está ainda é a mesma: mudou um dos dois,
 * muda a marca. `null` = não há diferença para deixar (é igual, está em branco, ou o cadastro não diz).
 */
export function marcaDosDois(perfil: string, item: ItemQueSeDeixa, r: DoRegem, g: VistoNoGoogle): string | null {
  if (igual(item, r, g) || textoDoRegem(item, r) === null || textoDoGoogle(item, r, g) === null) return null;
  const noDia = (aberturas: readonly Aberta[] | undefined): string => (aberturas ? abertaEm(aberturas.map((x) => ({ ...x, dia: 0 })), 2 * DIA) : 'em branco');
  const lados =
    item === 'horario'
      ? [abertaEm(r.horarios, SEMANA), abertaEm(g.horarios!, SEMANA)]
      // Num feriado de vários dias, os que já passaram saem da lista, e a diferença é a mesma.
      : [r.feriado!.data, noDia(r.feriado!.aberturas), ...[...new Set(r.feriado!.dias.map((d) => noDia(g.feriados[d])))].sort()];
  return createHash('sha256').update(JSON.stringify([perfil, item, ...lados])).digest('hex').slice(0, 32);
}

/** O cartão com o lado do Google. O item que o Google não mostra, ou que o cadastro ainda não diz, fica como estava. */
export function comOGoogle(fatos: readonly Fato[], r: DoRegem, g: VistoNoGoogle): Fato[] {
  return fatos.map((f) => {
    if (!ehItemDoGoogle(f.item) || f.regem === null || textoDoRegem(f.item, r) === null) return f;
    const google = textoDoGoogle(f.item, r, g);
    // O texto do cadastro já é o do cartão: igual é igual, letra por letra.
    const certo = igual(f.item, r, g);
    const nota =
      certo ? f.nota
      : f.item === 'telefone' && r.telefone && g.outros.includes(r.telefone) ? 'O número do seu cadastro está no Google, mas como o segundo.'
      : g.pendente.includes(f.item) ? 'O Google ainda não publicou a última mudança feita no perfil.'
      : g.mudou.includes(f.item) ? 'Foi o Google que trocou. Ele aceita sugestão de qualquer pessoa, e também muda depois de uma ligação.'
      : f.nota;
    return { ...f, google: certo ? f.regem : google, ...(nota ? { nota } : {}) };
  });
}

// ── mudar lá ──

export type MudancaNoGoogle = { mascara: 'regularHours' | 'specialHours' | 'phoneNumbers'; corpo: Record<string, unknown> };
/** `sem_horario`: o Google só aceita um feriado em quem já tem o horário da semana. `telefone`: o do cadastro não é um número inteiro. */
export type NaoDaParaMudar = 'sem_cadastro' | 'sem_horario' | 'telefone';

const paraEle = (min: number): { hours: number; minutes: number } => ({ hours: Math.floor(min / 60), minutes: min % 60 });
const dataParaEle = (iso: string): { year: number; month: number; day: number } => ({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)), day: Number(iso.slice(8, 10)) });
/** A hora de fechar e quantos dias depois. Meia-noite em ponto é o fim do mesmo dia (24:00). */
function fechaPara({ abre, fecha }: Aberta): { hora: { hours: number; minutes: number }; depois: 0 | 1 } {
  if (fecha === '00:00') return { hora: { hours: 24, minutes: 0 }, depois: 0 };
  return { hora: paraEle(minutos(fecha)), depois: fecha <= abre ? 1 : 0 };
}
const SO_ISTO = ['startDate', 'openTime', 'endDate', 'closeTime', 'closed'];
const comoVeio = (p: any): Record<string, unknown> => Object.fromEntries(SO_ISTO.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));

/** "+5521…": como o Google pede. */
function inteiro(t: string): string | null {
  const d = semOPais(t);
  return /^\d{10,11}$/.test(d) ? `+55${d}` : /^\d{12,14}$/.test(d) ? `+${d}` : null;
}

/** O pedido que deixa UM item igual ao cadastro. O resto do mesmo campo volta como estava: o Google troca o campo inteiro. */
export function mudancaDe(item: ItemDoGoogle, r: DoRegem, g: VistoNoGoogle, antes: ComoEstava): MudancaNoGoogle | NaoDaParaMudar {
  if (textoDoRegem(item, r) === null) return 'sem_cadastro';
  if (item === 'telefone') {
    const novo = inteiro(r.telefone!);
    if (!novo) return 'telefone';
    return { mascara: 'phoneNumbers', corpo: { phoneNumbers: { primaryPhone: novo, additionalPhones: antes.adicionais.filter((t) => semOPais(t) !== r.telefone) } } };
  }
  if (item === 'horario') {
    const periods = r.horarios.map((h) => {
      const f = fechaPara(h);
      return { openDay: DIAS[h.dia], openTime: paraEle(minutos(h.abre)), closeDay: DIAS[(h.dia + f.depois) % 7], closeTime: f.hora };
    });
    return { mascara: 'regularHours', corpo: { regularHours: { periods } } };
  }
  if (!g.horarios) return 'sem_horario';
  const { dias, aberturas } = r.feriado!;
  const novos = dias.flatMap((d): Record<string, unknown>[] =>
    aberturas.length
      ? aberturas.map((a) => {
          const f = fechaPara(a);
          return { startDate: dataParaEle(d), openTime: paraEle(minutos(a.abre)), endDate: dataParaEle(somarDias(d, f.depois)), closeTime: f.hora };
        })
      : [{ startDate: dataParaEle(d), closed: true }],
  );
  const outros = antes.especiais.filter((p) => !dias.includes(dataDele(p.startDate)!)).map(comoVeio);
  return { mascara: 'specialHours', corpo: { specialHours: { specialHourPeriods: [...outros, ...novos] } } };
}

// ── quando ler ──

/** O Google deixa guardar o que se leu dele por 30 dias. */
export const DIAS_DE_GUARDA = 30;
/** Depois de corrigir, a leitura de cada dia seguinte confere, até o Google publicar. Passou disto, a correção não pegou. */
export const DIAS_CONFERINDO = 7;
const ANTES_DO_FERIADO = 7;

/**
 * O dia da próxima leitura: o começo do mês que vem, uma semana antes do próximo feriado, ou o dia seguinte ao de uma correção. Nunca depois dos 29 dias:
 * a leitura de antes some com 30, e a tela ficaria sem comparação.
 */
export function proximaLeitura(lida: string, feriado: string | null, corrigida: string | null): { dia: string; porque: 'mes' | 'feriado' | 'correcao' } {
  const limite = somarDias(lida, DIAS_DE_GUARDA - 1);
  const virada = `${somarDias(`${lida.slice(0, 8)}01`, 31).slice(0, 8)}01`;
  // A virada colada na leitura não serve: seriam duas em poucos dias.
  const mes = virada >= somarDias(lida, 7) && virada <= limite ? virada : limite;
  const antes = feriado ? somarDias(feriado, -ANTES_DO_FERIADO) : null;
  const opcoes: { dia: string; porque: 'mes' | 'feriado' | 'correcao' }[] = [{ dia: mes, porque: 'mes' }];
  if (antes && antes > lida) opcoes.push({ dia: antes, porque: 'feriado' });
  // A leitura do mesmo dia da correção não prova nada: o Google leva horas para publicar.
  if (corrigida) opcoes.push({ dia: somarDias(corrigida > lida ? corrigida : lida, 1), porque: 'correcao' });
  return opcoes.sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0))[0];
}


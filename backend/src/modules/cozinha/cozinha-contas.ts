import { FUSO_OPERACAO, somarDias } from '../../common/data';
import { fusoValido, instanteDoRelogio } from '../../common/relogio-no-fuso';
import { type AssuntoDaRegra, type NumeroDaRegra, numeroOuReferencia } from './regras-da-cozinha';

// AS CONTAS DAS MEDIDAS DA COZINHA (fase S1 da "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`).
// Funções puras, sem banco: a mesma conta na lista, na gaveta, na planilha, no PDF, em Tarefas e no pedido que vai ao KDS.
//
// AS REGRAS QUE MORAM AQUI:
//  • "EM BRANCO" É A AUSÊNCIA DA MEDIDA (SA-5). Nada é criado antes: o que era para medir sai das horas de cada equipamento, na
//    versão que valia NAQUELA hora. Mudou a hora no meio do mês, o que passou fica como era.
//  • A MEDIDA VALE COM A HORA DELA. Conta para as 10:00 a medida feita de 09:30 a 10:29. A das 10:40 entra com a hora de verdade, e
//    as 10:00 continuam em branco.
//  • FORA DA FAIXA dura até uma medida na faixa. As medidas fora seguidas são UMA ocorrência (a "terceira vez" conta ocorrências).
//  • CORRIGIR é uma medida nova que aponta a de antes: vale a última, na hora da primeira, e a de antes continua à vista.
//  • O PRÓPRIO NÚMERO DO LIMITE segue a letra da norma: "inferior a 5" deixa 5,0 de fora; "máximo 4" deixa 4,0 dentro. O que a loja
//    aperta é "até 4 °C", com o número dentro.
//  • O DIA DO TURNO começa às 05:00: a medida das 00:30 é do turno da véspera, e a loja que fechou na véspera não deve essa hora.

/** Os tipos de equipamento que a cozinha mede. O cadastro (`aparelho.tipo`) é aberto: a Manutenção guarda outros nele. */
export const TIPOS_DE_EQUIPAMENTO = ['frio', 'gelo', 'quente', 'balcao_frio'] as const;
export type TipoDeEquipamento = (typeof TIPOS_DE_EQUIPAMENTO)[number];
export const ehTipoDeEquipamento = (v: unknown): v is TipoDeEquipamento => (TIPOS_DE_EQUIPAMENTO as readonly unknown[]).includes(v);

/** Comida exposta (balcão, estufa): mede do começo ao fim do serviço, e o que ficou fora ontem não segue valendo hoje. */
export const ehExposto = (tipo: TipoDeEquipamento): boolean => tipo === 'quente' || tipo === 'balcao_frio';

const MINUTO = 60_000;
/** A medida conta para a hora de 30 minutos antes até 30 minutos depois dela. */
export const JANELA_DA_HORA_MS = 30 * MINUTO;
/** O turno vai das 05:00 às 05:00: a loja que fecha às 02:00 mede a da 00:30 no turno da véspera. */
export const VIRADA_DO_TURNO_MIN = 5 * 60;
/** O que o visor de um equipamento de cozinha pode marcar. */
export const GRAU_MINIMO = -60;
export const GRAU_MAXIMO = 300;

// ───────────────────────────────────────────── o número do visor ─────────────────────────────────────────────

/** Compara graus em décimos: 4,1 + 0,9 não vira 5,000000001 (V157). */
const decimos = (v: number): number => Math.round(v * 10);

/** "3,8 °C", "−18 °C" (com o sinal de menos de verdade, que não quebra a linha). */
export function grau(v: number): string {
  const n = Math.abs(decimos(v)) / 10;
  return `${decimos(v) < 0 ? '−' : ''}${String(n).replace('.', ',')} °C`;
}

/** O número que a pessoa digitou, falou ou a foto trouxe: vírgula ou ponto, uma casa, com ou sem "°C". `null` = não é um número. */
export function lerGrau(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v * 10 - decimos(v)) < 1e-6 ? decimos(v) / 10 : null;
  if (typeof v !== 'string') return null;
  const t = v
    .trim()
    .replace(/\s*(°|º)?\s*c$/i, '')
    .replace(/[−–—]/g, '-')
    .replace(/^\+/, '')
    .replace(/\s+/g, '')
    .replace(',', '.');
  if (!/^-?\d{1,3}(\.\d)?$/.test(t)) return null;
  const n = Number(t);
  return n === 0 ? 0 : n;
}

export type RecusaDoGrau = {
  code: 'GRAU_INVALIDO' | 'GRAU_IMPOSSIVEL' | 'GRAU_SEM_SINAL' | 'GRAU_ESTRANHO';
  message: string;
  /** A pessoa pode responder "é isso mesmo" (o freezer que parou marca 18 °C de verdade). */
  confirmavel: boolean;
};

/**
 * O número pode ser gravado? O que não é número e o que visor nenhum marca não entram. O que parece engano (o sinal de menos
 * esquecido no freezer, a vírgula esquecida na geladeira) volta com a pergunta, e só entra se a pessoa confirmar (`confirmado`).
 * `tipo` nulo = a comida que está esfriando: sem palpite de sinal nem de vírgula.
 */
export function conferirGrau(tipo: TipoDeEquipamento | null, v: unknown, confirmado = false): { valor: number } | { recusa: RecusaDoGrau } {
  const valor = lerGrau(v);
  if (valor === null)
    return { recusa: { code: 'GRAU_INVALIDO', message: 'Escreva só o número que está no visor, com até uma casa. Exemplo: 3,8.', confirmavel: false } };
  if (valor < GRAU_MINIMO || valor > GRAU_MAXIMO)
    return {
      recusa: { code: 'GRAU_IMPOSSIVEL', message: `Confira o número: o visor marca entre ${grau(GRAU_MINIMO)} e ${grau(GRAU_MAXIMO)}.`, confirmavel: false },
    };
  if (confirmado || !tipo) return { valor };
  if (tipo === 'gelo' && valor > 0)
    return { recusa: { code: 'GRAU_SEM_SINAL', message: `Faltou o sinal de menos? Você escreveu ${grau(valor)}. No freezer, o visor costuma marcar ${grau(-valor)}.`, confirmavel: true } };
  if (tipo === 'quente' && valor < 0)
    return { recusa: { code: 'GRAU_ESTRANHO', message: `O sinal de menos está certo? Você escreveu ${grau(valor)}.`, confirmavel: true } };
  if ((tipo === 'frio' || tipo === 'balcao_frio') && valor >= 30)
    return { recusa: { code: 'GRAU_ESTRANHO', message: `Faltou a vírgula? Você escreveu ${grau(valor)}.`, confirmavel: true } };
  return { valor };
}

// ───────────────────────────────────────────── a faixa ─────────────────────────────────────────────

const ASSUNTO_DO_LIMITE: Record<TipoDeEquipamento, AssuntoDaRegra> = {
  frio: 'frio_max',
  gelo: 'gelo_max',
  quente: 'quente_min',
  balcao_frio: 'balcao_frio_max',
};
/** O limite de uma medida. `exclui` = o próprio número já está fora ("inferior a 5", "superior a 60"). */
export interface Limite {
  valor: number;
  exclui: boolean;
}

/** Até onde a loja pode apertar (°C): mais que isso é engano de digitação, e não cuidado. */
const APERTO_MAXIMO: Record<TipoDeEquipamento, number> = { frio: 0, gelo: -40, quente: 90, balcao_frio: 0 };

/** O limite da regra do lugar no dia. `referencia` = nenhuma norma dali dá o número, e o Regem usa o de São Paulo (a tela diz). */
export const limiteDaRegra = (tipo: TipoDeEquipamento, uf: string | null, dia: string): NumeroDaRegra & { referencia: boolean } =>
  numeroOuReferencia(ASSUNTO_DO_LIMITE[tipo], uf, dia);

/** O que a loja escolhe é sempre "até 4 °C" (ou "65 °C ou mais"): o número está dentro. */
const escolhaDaLoja = (valor: number): Limite => ({ valor, exclui: false });

/** O mais apertado dos dois; no mesmo número, o que o deixa de fora. */
function maisApertado(tipo: TipoDeEquipamento, a: Limite, b: Limite): Limite {
  const d = decimos(a.valor) - decimos(b.valor);
  if (d === 0) return a.exclui ? a : b;
  return (tipo === 'quente' ? d > 0 : d < 0) ? a : b;
}

/** O limite que vale no dia: o mais apertado entre a regra e o que a loja escolheu. */
export function limiteDoDia(tipo: TipoDeEquipamento, uf: string | null, dia: string, daLoja: number | null | undefined): Limite {
  const { valor, exclui } = limiteDaRegra(tipo, uf, dia);
  const regra: Limite = { valor, exclui };
  return daLoja === null || daLoja === undefined ? regra : maisApertado(tipo, regra, escolhaDaLoja(daLoja));
}

/** A faixa que a loja quer é aceita? A regra só se APERTA: a mais frouxa volta com o motivo. `null` = aceita. */
export function recusaDaFaixa(tipo: TipoDeEquipamento, uf: string | null, dia: string, daLoja: number): string | null {
  const regra = limiteDoDia(tipo, uf, dia, null);
  const loja = escolhaDaLoja(daLoja);
  if (maisApertado(tipo, regra, loja) !== loja) return `A regra pede ${minuscula(temDeFicar(tipo, regra))}. Você pode apertar, e não afrouxar.`;
  const teto = decimos(APERTO_MAXIMO[tipo]);
  if (tipo === 'quente' ? decimos(daLoja) > teto : decimos(daLoja) < teto)
    return `Confira a faixa: ${minuscula(temDeFicar(tipo, loja))} é mais do que este equipamento precisa.`;
  return null;
}

export function foraDaFaixa(tipo: TipoDeEquipamento, limite: Limite, valor: number): boolean {
  const d = decimos(valor) - decimos(limite.valor);
  if (d === 0) return limite.exclui;
  return tipo === 'quente' ? d < 0 : d > 0;
}

/** "Abaixo de 5 °C", "Até 4 °C", "−18 °C ou menos", "Acima de 60 °C", "60 °C ou mais". */
export function temDeFicar(tipo: TipoDeEquipamento, limite: Limite): string {
  const g = grau(limite.valor);
  if (tipo === 'quente') return limite.exclui ? `Acima de ${g}` : `${g} ou mais`;
  if (limite.exclui) return `Abaixo de ${g}`;
  return tipo === 'gelo' ? `${g} ou menos` : `Até ${g}`;
}

export const minuscula = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);

// ───────────────────────────────────────────── o relógio da loja ─────────────────────────────────────────────

export const ehHora = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
export const ehDia = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && somarDias(v, 0) === v;
};
export const minutosDe = (h: string): number => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const p2 = (n: number): string => String(n).padStart(2, '0');
export const horaDe = (min: number): string => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;
};
const diaDaSemana = (dia: string): number => new Date(`${dia}T12:00:00Z`).getUTCDay();

/** O relógio da loja (o fuso GRAVADO dela): o dia e a hora de um instante, e o instante de uma hora do dia. */
export interface RelogioDaLoja {
  fuso: string;
  dia(ms: number): string;
  hora(ms: number): string;
  instante(dia: string, hora: string): number;
  /** O dia do turno (das 05:00 às 05:00) a que o instante pertence. */
  turno(ms: number): string;
}

export function relogioDaLoja(fusoDaLoja?: string | null): RelogioDaLoja {
  const fuso = fusoValido(fusoDaLoja) ? fusoDaLoja : FUSO_OPERACAO;
  const formato = new Intl.DateTimeFormat('en-CA', {
    timeZone: fuso,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const partes = (ms: number): Record<string, string> => {
    const p: Record<string, string> = {};
    for (const x of formato.formatToParts(new Date(ms))) p[x.type] = x.value;
    return p;
  };
  // O começo de cada dia, guardado: a planilha do mês pergunta centenas de horas. Dia com mudança de horário de verão (não há no
  // Brasil desde 2019, mas o fuso é o que a loja gravou) é perguntado hora a hora.
  const dias = new Map<string, number | null>();
  const dia = (ms: number): string => {
    const p = partes(ms);
    return `${p.year}-${p.month}-${p.day}`;
  };
  return {
    fuso,
    dia,
    hora: (ms) => {
      const p = partes(ms);
      return `${p.hour}:${p.minute}`;
    },
    instante: (d, hora) => {
      let inicio = dias.get(d);
      if (inicio === undefined) {
        const a = instanteDoRelogio(`${d}T00:00`, fuso)!.getTime();
        const b = instanteDoRelogio(`${d}T23:59`, fuso)!.getTime();
        inicio = b - a === 1439 * MINUTO ? a : null;
        dias.set(d, inicio);
      }
      return inicio === null ? instanteDoRelogio(`${d}T${hora}`, fuso)!.getTime() : inicio + minutosDe(hora) * MINUTO;
    },
    turno: (ms) => dia(ms - VIRADA_DO_TURNO_MIN * MINUTO),
  };
}

// ───────────────────────────────────────────── as horas de medir ─────────────────────────────────────────────

/** As horas de medir a geladeira e o freezer que o desenho oferece, por quantidade de vezes. A loja pode trocar cada uma. */
export const HORAS_SUGERIDAS: Record<1 | 2 | 3, readonly string[]> = { 1: ['10:00'], 2: ['10:00', '17:00'], 3: ['10:00', '15:00', '20:00'] };

/** Do começo ao fim do serviço, de tanto em tanto ("no início e a cada 2 horas até o término"). O serviço pode virar a meia-noite. */
export function horasDoServico(de: string, ate: string, intervaloMin: number): string[] {
  const inicio = minutosDe(de);
  const dura = (minutosDe(ate) - inicio + 1440) % 1440;
  const horas: string[] = [];
  for (let m = 0; m <= dura && horas.length < 24; m += Math.max(15, intervaloMin)) horas.push(horaDe(inicio + m));
  return horas;
}

/** As horas na ordem do turno (as da madrugada depois das da noite). */
export const naOrdemDoTurno = (horas: readonly string[]): string[] =>
  [...horas].sort((a, b) => ((minutosDe(a) - VIRADA_DO_TURNO_MIN + 1440) % 1440) - ((minutosDe(b) - VIRADA_DO_TURNO_MIN + 1440) % 1440));

/** Uma versão da rotina de um equipamento: vale de `desde` até a versão seguinte. Só se acrescenta; nada se muda para trás. */
export interface VersaoDaRotina {
  id: string;
  /** O instante (ms) em que começa a valer. */
  desde: number;
  /** As horas em que se mede, "HH:MM". Vazia = não se mede (rotina desligada, equipamento fora de uso). */
  horas: readonly string[];
  /** A faixa que a loja escolheu (°C, com o número dentro), mais apertada que a regra; nula = a da regra. */
  limite: number | null;
  /** Os dias da semana em que a loja não abre (0 = domingo), como estavam nesta versão. */
  folgas: readonly number[];
}

/** Os dias que fogem da semana: `fechada` (feriado, férias coletivas) ou `aberta` (a loja abriu num dia de folga). */
export type DiasDiferentes = ReadonlyMap<string, 'fechada' | 'aberta'>;

/** As versões na ordem em que passam a valer; no empate, a do id maior por último (a mesma escolha na nuvem e na loja). */
export const versoesEmOrdem = (versoes: readonly VersaoDaRotina[]): VersaoDaRotina[] =>
  [...versoes].sort((a, b) => a.desde - b.desde || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** A versão que vale no instante (`versoes` já em ordem); nula antes da primeira. */
export function versaoEm(versoes: readonly VersaoDaRotina[], em: number): VersaoDaRotina | null {
  let v: VersaoDaRotina | null = null;
  for (const x of versoes) if (x.desde <= em) v = x;
  return v;
}

/** Uma hora em que era para medir. */
export interface HoraDeMedir {
  dia: string;
  hora: string;
  em: number;
  /** O dia do turno a que ela pertence. */
  turno: string;
}

const lojaFechada = (turno: string, folgas: readonly number[], dias: DiasDiferentes): boolean => {
  const d = dias.get(turno);
  return d === 'fechada' || (d !== 'aberta' && folgas.includes(diaDaSemana(turno)));
};

/** As horas em que era para medir de `de` (inclusive) a `ate` (exclusive), cada uma pela versão que valia nela. */
export function horasDeMedir(versoes: readonly VersaoDaRotina[], de: number, ate: number, relogio: RelogioDaLoja, dias: DiasDiferentes): HoraDeMedir[] {
  const emOrdem = versoesEmOrdem(versoes);
  const todas = [...new Set(emOrdem.flatMap((v) => [...v.horas]))].sort();
  if (!todas.length || ate <= de) return [];
  const saida: HoraDeMedir[] = [];
  const fim = relogio.dia(ate);
  for (let dia = relogio.dia(de), n = 0; dia <= fim && n < 400; dia = somarDias(dia, 1), n++) {
    for (const hora of todas) {
      const em = relogio.instante(dia, hora);
      if (em < de || em >= ate) continue;
      const v = versaoEm(emOrdem, em);
      if (!v || !v.horas.includes(hora)) continue;
      const turno = minutosDe(hora) < VIRADA_DO_TURNO_MIN ? somarDias(dia, -1) : dia;
      if (lojaFechada(turno, v.folgas, dias)) continue;
      saida.push({ dia, hora, em, turno });
    }
  }
  return saida;
}

/** A próxima hora de medir depois de `agora`, olhando até três semanas à frente. */
export function proximaHora(versoes: readonly VersaoDaRotina[], agora: number, relogio: RelogioDaLoja, dias: DiasDiferentes): HoraDeMedir | null {
  for (const alcance of [2, 21]) {
    const [h] = horasDeMedir(versoes, agora + 1, agora + alcance * 1440 * MINUTO, relogio, dias);
    if (h) return h;
  }
  return null;
}

// ───────────────────────────────────────────── as medidas ─────────────────────────────────────────────

/** Uma linha gravada. */
export interface LinhaDaMedida {
  id: string;
  /** Quando foi medido (ms). */
  em: number;
  /** Quando entrou no Regem (ms): decide qual correção é a última. */
  gravadaEm: number;
  valor: number;
  /** O limite que valia na hora. */
  limite: Limite | null;
  fora: boolean;
  quemId?: string | null;
  quem: string | null;
  origem?: string | null;
  foto?: string | null;
  /** O número que a leitura da foto propôs. */
  lido?: number | null;
  corrigeId: string | null;
  /** O motivo da correção. */
  motivo: string | null;
  /** A hora veio do aparelho, sem o servidor para conferir. */
  horaDoAparelho?: boolean;
}

/** A medida que vale: a última correção, na hora da primeira. `antes` = o que foi corrigido, do mais velho para o mais novo. */
export interface Medida extends LinhaDaMedida {
  antes: LinhaDaMedida[];
}

/** As medidas que valem, por hora. As correções de uma medida viram uma só; a correção de uma que ainda não chegou vale sozinha. */
export function medidasQueValem(linhas: readonly LinhaDaMedida[]): Medida[] {
  const porId = new Map(linhas.map((l) => [l.id, l]));
  const grupos = new Map<string, LinhaDaMedida[]>();
  for (const l of linhas) {
    let raiz = l.id;
    let atual: LinhaDaMedida | undefined = l;
    for (let i = 0; i < 50 && atual?.corrigeId; i++) {
      raiz = atual.corrigeId;
      atual = porId.get(raiz);
    }
    const g = grupos.get(raiz);
    if (g) g.push(l);
    else grupos.set(raiz, [l]);
  }
  const saida: Medida[] = [];
  for (const [raiz, g] of grupos) {
    const ordem = [...g].sort((a, b) => Number(a.id !== raiz) - Number(b.id !== raiz) || a.gravadaEm - b.gravadaEm || (a.id < b.id ? -1 : 1));
    const ultima = ordem[ordem.length - 1];
    const antes = ordem.slice(0, -1);
    // A correção não repete a foto: ela continua sendo a da medida de antes.
    const foto = ultima.foto ?? [...antes].reverse().find((l) => l.foto)?.foto;
    saida.push({ ...ultima, ...(foto ? { foto } : {}), em: ordem[0].em, antes });
  }
  return saida.sort((a, b) => a.em - b.em || a.gravadaEm - b.gravadaEm || (a.id < b.id ? -1 : 1));
}

/** Que medida serve a cada hora: cada medida vai para a hora mais perto, dentro da janela. Chave = o instante da hora. */
export function casarComAsHoras(horas: readonly HoraDeMedir[], medidas: readonly Medida[]): Map<number, Medida[]> {
  const casadas = new Map<number, Medida[]>();
  let i = 0;
  for (const m of medidas) {
    while (i < horas.length && horas[i].em + JANELA_DA_HORA_MS <= m.em) i++;
    let melhor: HoraDeMedir | null = null;
    for (let k = i; k < horas.length && horas[k].em - JANELA_DA_HORA_MS <= m.em; k++)
      if (!melhor || Math.abs(horas[k].em - m.em) < Math.abs(melhor.em - m.em)) melhor = horas[k];
    if (!melhor) continue;
    const g = casadas.get(melhor.em);
    if (g) g.push(m);
    else casadas.set(melhor.em, [m]);
  }
  return casadas;
}

// ───────────────────────────────────────────── a situação de cada equipamento ─────────────────────────────────────────────

/** `agora` = a hora chegou e ainda dá para medir dentro dela. As outras são as quatro do desenho. */
export type SituacaoDoEquipamento = 'fora' | 'faltou' | 'agora' | 'ok' | 'tarde';

/** Uma vez em que saiu da faixa: a primeira medida fora, as seguintes que continuaram fora e a que voltou. */
export interface VezForaDaFaixa {
  medidas: Medida[];
  /** A medida que voltou à faixa; nula enquanto não voltou (ou, na comida exposta, se o serviço acabou assim). */
  depois: Medida | null;
}

/** As vezes em que saiu da faixa, em ordem. Na comida exposta, o que sobrou de ontem não continua hoje. */
export function vezesForaDaFaixa(medidas: readonly Medida[], exposto: boolean, relogio: RelogioDaLoja): VezForaDaFaixa[] {
  const vezes: VezForaDaFaixa[] = [];
  let aberta: VezForaDaFaixa | null = null;
  let turno = '';
  for (const m of medidas) {
    const doDia = exposto ? relogio.turno(m.em) : '';
    if (aberta && exposto && doDia !== turno) aberta = null;
    turno = doDia;
    if (m.fora) {
      if (aberta) aberta.medidas.push(m);
      else vezes.push((aberta = { medidas: [m], depois: null }));
    } else if (aberta) {
      aberta.depois = m;
      aberta = null;
    }
  }
  return vezes;
}

export interface EstadoDoEquipamento {
  situacao: SituacaoDoEquipamento;
  /** A última medida que ainda diz como o equipamento está; nula = ninguém mediu neste turno. */
  ultima: Medida | null;
  /** A vez aberta, quando está fora da faixa. */
  vez: VezForaDaFaixa | null;
  /** Quando medir de novo (fora da faixa). */
  deNovoEm: number | null;
  /** A hora que chegou e ninguém mediu: ainda dá para medir dentro dela, ou ficou em branco. Vem também em quem está fora da faixa. */
  hora: HoraDeMedir | null;
  proxima: HoraDeMedir | null;
}

export function estadoDoEquipamento(p: {
  tipo: TipoDeEquipamento;
  versoes: readonly VersaoDaRotina[];
  /** As que valem, em ordem (as do turno e, para trás, pelo menos até a última que estava na faixa). */
  medidas: readonly Medida[];
  agora: number;
  relogio: RelogioDaLoja;
  dias: DiasDiferentes;
  /** Saiu da faixa, medir de novo em tantos minutos. */
  deNovoMin: number;
}): EstadoDoEquipamento {
  const { relogio, agora } = p;
  const exposto = ehExposto(p.tipo);
  const inicio = relogio.instante(relogio.turno(agora), horaDe(VIRADA_DO_TURNO_MIN));
  const ate = p.medidas.filter((m) => m.em <= agora);
  const doTurno = ate.filter((m) => m.em >= inicio);
  const vivas = exposto ? doTurno : ate;
  const ultima = vivas[vivas.length - 1] ?? null;
  const proxima = proximaHora(p.versoes, agora, relogio, p.dias);
  const passadas = horasDeMedir(p.versoes, inicio, agora + 1, relogio, p.dias);
  const chegou = passadas[passadas.length - 1];
  // Quem mediu depois da hora também respondeu a ela (fora da janela, a hora fica em branco, mas ninguém pede de novo).
  const hora = chegou && !casarComAsHoras(passadas, doTurno).has(chegou.em) && !doTurno.some((m) => m.em >= chegou.em) ? chegou : null;
  const base = { ultima: ultima && (ultima.fora || ultima.em >= inicio) ? ultima : null, vez: null, deNovoEm: null, hora, proxima };
  if (ultima?.fora) {
    const vez = vezesForaDaFaixa(vivas, exposto, relogio).pop() ?? null;
    return { ...base, situacao: 'fora', vez, deNovoEm: ultima.em + p.deNovoMin * MINUTO };
  }
  if (hora) return { ...base, situacao: agora < hora.em + JANELA_DA_HORA_MS ? 'agora' : 'faltou' };
  return { ...base, situacao: doTurno.length ? 'ok' : 'tarde' };
}

// ───────────────────────────────────────────── a planilha do mês ─────────────────────────────────────────────

export interface EquipamentoNaPlanilha {
  id: string;
  nome: string;
  tipo: TipoDeEquipamento;
  versoes: readonly VersaoDaRotina[];
  medidas: readonly Medida[];
}

export interface BrancoDaPlanilha {
  equipamentoId: string;
  nome: string;
  dia: string;
  hora: string;
  em: number;
}

export interface ForaDaPlanilha {
  equipamentoId: string;
  nome: string;
  vez: VezForaDaFaixa;
}

/** Um dia de um equipamento: o que se mediu em cada hora (vazio = em branco), e o que se mediu fora de hora. */
export interface DiaDaPlanilha {
  dia: string;
  horas: { hora: string; situacao: 'medida' | 'branco' | 'espera'; medidas: Medida[] }[];
  foraDeHora: Medida[];
}

export interface PlanilhaDoMes {
  mes: string;
  /** Quantas vezes era para medir, até agora. */
  pedidas: number;
  feitas: number;
  brancos: BrancoDaPlanilha[];
  foras: ForaDaPlanilha[];
  equipamentos: { id: string; nome: string; tipo: TipoDeEquipamento; dias: DiaDaPlanilha[] }[];
}

export const ehMes = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
export const mesSeguinte = (mes: string): string => somarDias(`${mes}-28`, 7).slice(0, 7);

/** Do primeiro instante do mês ao primeiro do mês seguinte, no relógio da loja. */
export function pontasDoMes(mes: string, relogio: RelogioDaLoja): { de: number; ate: number } {
  return { de: relogio.instante(`${mes}-01`, '00:00'), ate: relogio.instante(`${mesSeguinte(mes)}-01`, '00:00') };
}

/**
 * O mês inteiro: o que era para medir, o que foi medido, os brancos e o que saiu da faixa. A hora entra na conta quando foi medida
 * ou quando passou o tempo dela: a das 10:00, às 10:15 e sem medida, ainda não é um branco.
 * `medidas` de cada equipamento: as do mês e as das 24 horas dos dois lados (a hora perto da meia-noite, a volta à faixa).
 */
export function planilhaDoMes(p: { mes: string; agora: number; relogio: RelogioDaLoja; dias: DiasDiferentes; equipamentos: readonly EquipamentoNaPlanilha[] }): PlanilhaDoMes {
  const { de, ate } = pontasDoMes(p.mes, p.relogio);
  const fim = Math.min(ate, p.agora + 1);
  const saida: PlanilhaDoMes = { mes: p.mes, pedidas: 0, feitas: 0, brancos: [], foras: [], equipamentos: [] };
  for (const e of p.equipamentos) {
    const horas = horasDeMedir(e.versoes, de, fim, p.relogio, p.dias);
    const casadas = casarComAsHoras(horas, e.medidas);
    const usadas = new Set([...casadas.values()].flat().map((m) => m.id));
    const dias = new Map<string, DiaDaPlanilha>();
    const doDia = (dia: string): DiaDaPlanilha => {
      let d = dias.get(dia);
      if (!d) dias.set(dia, (d = { dia, horas: [], foraDeHora: [] }));
      return d;
    };
    for (const h of horas) {
      const medidas = casadas.get(h.em) ?? [];
      const branco = !medidas.length && h.em + JANELA_DA_HORA_MS <= p.agora;
      if (medidas.length) saida.feitas++;
      if (medidas.length || branco) saida.pedidas++;
      if (branco) saida.brancos.push({ equipamentoId: e.id, nome: e.nome, dia: h.dia, hora: h.hora, em: h.em });
      doDia(h.dia).horas.push({ hora: h.hora, situacao: medidas.length ? 'medida' : branco ? 'branco' : 'espera', medidas });
    }
    for (const m of e.medidas) if (m.em >= de && m.em < fim && !usadas.has(m.id)) doDia(p.relogio.dia(m.em)).foraDeHora.push(m);
    for (const vez of vezesForaDaFaixa(e.medidas, ehExposto(e.tipo), p.relogio))
      if (vez.medidas[0].em >= de && vez.medidas[0].em < fim) saida.foras.push({ equipamentoId: e.id, nome: e.nome, vez });
    if (dias.size) saida.equipamentos.push({ id: e.id, nome: e.nome, tipo: e.tipo, dias: [...dias.values()].sort((a, b) => (a.dia < b.dia ? -1 : 1)) });
  }
  const maisNova = (a: number, b: number, na: string, nb: string) => b - a || na.localeCompare(nb, 'pt-BR');
  saida.brancos.sort((a, b) => maisNova(a.em, b.em, a.nome, b.nome));
  saida.foras.sort((a, b) => maisNova(a.vez.medidas[0].em, b.vez.medidas[0].em, a.nome, b.nome));
  return saida;
}

// ───────────────────────────────────────────── o óleo, o que esfria e a amostra ─────────────────────────────────────────────

/** De quantas em quantas porções a loja costuma trocar o óleo: a média das últimas trocas. Nulo = ainda não dá para saber. */
export function costumeDoOleo(porcoesDasTrocas: readonly number[]): number | null {
  const ultimas = porcoesDasTrocas.filter((n) => Number.isFinite(n) && n > 0).slice(-5);
  return ultimas.length ? Math.round(ultimas.reduce((s, n) => s + n, 0) / ultimas.length) : null;
}

export type SituacaoDoEsfriamento = 'esfriando' | 'chegou' | 'passou';

/** O esfriamento: até quando tem de chegar, e se chegou a tempo. `medidas` em ordem de hora. */
export function esfriamento(saiuEm: number, minutos: number, alvo: number, medidas: readonly { em: number; valor: number }[], agora: number): {
  ate: number;
  situacao: SituacaoDoEsfriamento;
  /** Quando chegou (a primeira medida no alvo); nulo enquanto não chegou. */
  chegouEm: number | null;
} {
  const ate = saiuEm + minutos * MINUTO;
  const chegou = medidas.find((m) => decimos(m.valor) <= decimos(alvo));
  if (chegou) return { ate, situacao: chegou.em <= ate ? 'chegou' : 'passou', chegouEm: chegou.em };
  return { ate, situacao: agora > ate ? 'passou' : 'esfriando', chegouEm: null };
}

/** "40 min", "1h05", "2h". */
export function dura(minutos: number): string {
  const m = Math.max(0, Math.round(minutos));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? p2(m % 60) : ''}`;
}

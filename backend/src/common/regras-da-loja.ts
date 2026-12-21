// AS REGRAS DA ESCALA DE CADA LOJA (fase E1 de `docs/plano-escala-pela-conversa.md`, aprovado pelo dono em 21/12/2026 com as
// recomendadas, EC-1 a EC-11; protótipo `mockups/regem-escala-pela-conversa.html`, aba "Regras da escala").
//
// A lei (`regras-escala.ts`) vale para toda escala; estas são as regras que a LOJA dita: quem nunca folga junto, o mínimo de
// gente em cada dia, os dias sem folga, o domingo que emenda com a segunda… Doze tipos FECHADOS: a tela (e, na E4, a IA)
// só escolhe entre eles, e o serviço confere cada campo aqui antes de gravar (`lerRegraDaLoja`). A conferência do período
// (`conferirRegrasDaLoja`) roda sobre a escala gravada e devolve, por regra, os dias e as pessoas em que ela não foi cumprida.
// O mesmo arquivo dá o texto "O Regem entendeu" (`resumoDaRegra`), para a lista e a conferência dizerem a mesma coisa.
//
// Tudo puro (sem banco): o serviço lê e passa os dados; os testes conferem as regras sem Postgres.
import { ehDia, segundaDaSemana, TIPOS_DE_ESCALA } from './regras-escala';
import { somarDias } from './data';

export const TIPOS_DE_REGRA_DA_LOJA = [
  'horario',
  'tipo_escala',
  'folga_dias_proibidos',
  'folga_domingo_emenda',
  'domingo_rodizio',
  'nunca_juntas',
  'minimo_do_dia',
  'quem_cobre',
  'pausas',
  'dia_fechado',
  'fato',
  'preferencia',
] as const;
export type TipoDeRegraDaLoja = (typeof TIPOS_DE_REGRA_DA_LOJA)[number];

export const FORCAS_DA_REGRA = ['obrigatoria', 'preferencia'] as const;
export type ForcaDaRegra = (typeof FORCAS_DA_REGRA)[number];
export const SITUACOES_DA_REGRA = ['valendo', 'pausada'] as const;
export type SituacaoDaRegra = (typeof SITUACOES_DA_REGRA)[number];
export const ORIGENS_DA_REGRA = ['formulario', 'conversa', 'mister', 'sugestao'] as const;
export type OrigemDaRegra = (typeof ORIGENS_DA_REGRA)[number];

/** Quantas regras uma loja guarda (as excluídas não contam). */
export const MAX_REGRAS_POR_LOJA = 200;
/** O período mais longo que a conferência lê de uma vez. */
export const MAX_DIAS_DA_CONFERENCIA = 100;
/** Ocorrências guardadas por regra na resposta (o total vem à parte). */
export const MAX_OCORRENCIAS_POR_REGRA = 60;
/** A frase de quem disse, no máximo. */
export const MAX_LETRAS_DA_FRASE = 400;

export const NOMES_DOS_TIPOS: Record<TipoDeRegraDaLoja, string> = {
  horario: 'Horário',
  tipo_escala: 'Tipo de escala',
  folga_dias_proibidos: 'Folga: dias sem folga',
  folga_domingo_emenda: 'Folga: domingo emenda com a segunda',
  domingo_rodizio: 'Rodízio do domingo',
  nunca_juntas: 'Nunca juntas',
  minimo_do_dia: 'Mínimo do dia',
  quem_cobre: 'Quem cobre quem',
  pausas: 'Pausas',
  dia_fechado: 'Dia fechado',
  fato: 'Fato',
  preferencia: 'Preferência',
};

/** Os tipos que valem sempre como obrigatória (o fato e o dia fechado) e o que é sempre preferência. */
const FORCA_FIXA: Partial<Record<TipoDeRegraDaLoja, ForcaDaRegra>> = {
  dia_fechado: 'obrigatoria',
  fato: 'obrigatoria',
  preferencia: 'preferencia',
};
export function forcaDoTipo(tipo: TipoDeRegraDaLoja, pedida: ForcaDaRegra): ForcaDaRegra {
  return FORCA_FIXA[tipo] ?? pedida;
}

/** As regras da lei que valem em toda escala (a tela mostra com o cadeado; a conferência usa `regras-escala.ts`). */
export const REGRAS_DA_LEI: string[] = [
  '2 folgas por semana (desde 16/12/2026)',
  'Até 42 horas por semana',
  '11 horas entre um turno e outro, e a folga de 24 horas de verdade',
  'No máximo 6 dias seguidos de trabalho',
  'Domingo de folga a cada 2 semanas para as mulheres, a cada 3 para os demais',
  'Menor de 18 fora do horário das 22h às 5h',
  'Pausa de 1 a 2 horas em turno de mais de 6 horas',
  'Teto de horas do dia',
];

const NOMES_DOS_DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const TIPOS_DE_FATO = ['trabalhou', 'folgou', 'ferias', 'afastamento'] as const;
type TipoDeFato = (typeof TIPOS_DE_FATO)[number];
const PREFERENCIAS = ['folgar_em', 'evitar_domingos_de_folga_seguidos'] as const;
/** Os tipos de escala que o "tipo de escala" confere semana a semana (ou dia sim, dia não na 12x36). */
export const DIAS_DE_TRABALHO_DO_TIPO: Record<string, number> = { '5x2': 5, '6x1': 6, '4x3': 4 };

// ===== Os campos de cada tipo =====

/** "todas" = as pessoas da escala da loja no período; ou a lista de pessoas. */
export type Escopo = 'todas' | string[];

export type ParamsDaRegra =
  | { funcaoIds: string[]; turnoId: string } // horario
  | { pessoas: Escopo; tipo: string } // tipo_escala
  | { pessoas: Escopo; dias: number[] } // folga_dias_proibidos
  | { pessoas: Escopo } // folga_domingo_emenda
  | { pessoas: Escopo; aCadaSemanas: number; desde: string | null } // domingo_rodizio
  | { pessoas: string[]; quando: 'folga' | 'trabalho' } // nunca_juntas
  | { funcaoIds: string[]; quantidade: number; dias: number[]; nome: string | null } // minimo_do_dia
  | { cobre: string; coberta: string; aPartirDe: number } // quem_cobre
  | { funcaoIds: string[]; maximo: number } // pausas
  | { de: string; ate: string | null } // dia_fechado
  | { colaboradorId: string; de: string; ate: string | null; oQue: TipoDeFato } // fato
  | { colaboradorId: string; oQue: (typeof PREFERENCIAS)[number]; dias: number[] }; // preferencia

/** Os ids que valem nesta loja (o serviço lê do banco): sem eles, o id do corpo não entra (V130). */
export type IdsDaLoja = { pessoas: Set<string>; funcoes: Set<string>; turnos: Set<string> };

export type LeituraDaRegra = { ok: true; params: ParamsDaRegra } | { ok: false; motivo: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class Recusa extends Error {}
function recusar(motivo: string): never {
  throw new Recusa(motivo);
}

function soEstes(p: Record<string, unknown>, campos: string[]): void {
  const sobra = Object.keys(p).filter((k) => !campos.includes(k));
  if (sobra.length) recusar(`Campo que esta regra não tem: ${sobra.join(', ')}.`);
}

function lerIds(valor: unknown, validos: Set<string>, oQue: string, min: number, max: number): string[] {
  if (!Array.isArray(valor)) recusar(`Escolha ${oQue}.`);
  const nome = oQue.replace(/^(os|as) /, '');
  const ids = [...new Set(valor.map((v) => String(v ?? '').trim().toLowerCase()))];
  if (ids.some((id) => !UUID.test(id))) recusar(`Há ${nome} que o Regem não reconhece.`);
  if (ids.length < min) recusar(min === 1 ? `Escolha ${oQue}.` : `Escolha pelo menos ${min} ${nome}.`);
  if (ids.length > max) recusar(`No máximo ${max} ${nome}.`);
  const fora = ids.filter((id) => !validos.has(id));
  if (fora.length) recusar(`Há ${nome} que não são desta loja.`);
  return ids;
}

function lerId(valor: unknown, validos: Set<string>, oQue: string): string {
  const id = String(valor ?? '').trim().toLowerCase();
  if (!UUID.test(id)) recusar(`Escolha ${oQue}.`);
  if (!validos.has(id)) recusar(`${oQue.charAt(0).toUpperCase()}${oQue.slice(1)} não é desta loja.`);
  return id;
}

function lerEscopo(valor: unknown, ids: IdsDaLoja): Escopo {
  if (valor === 'todas') return 'todas';
  return lerIds(valor, ids.pessoas, 'as pessoas', 1, 100);
}

function lerDias(valor: unknown, oQue: string): number[] {
  if (!Array.isArray(valor) || !valor.length) recusar(`Escolha ${oQue}.`);
  // O número exato: `Number(null)` é 0, e o vazio viraria domingo (V158).
  if (valor.some((v) => typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 6)) recusar('Escolha os dias da semana pela lista.');
  const dias = [...new Set(valor as number[])];
  return dias.sort((a, b) => a - b);
}

function lerInteiro(valor: unknown, min: number, max: number, oQue: string): number {
  if (typeof valor !== 'number' || !Number.isInteger(valor) || valor < min || valor > max) recusar(`${oQue} vai de ${min} a ${max}.`);
  return valor;
}

function lerData(valor: unknown, oQue: string, opcional: boolean): string | null {
  if (opcional && (valor === null || valor === undefined || valor === '')) return null;
  if (!ehDia(valor)) recusar(`${oQue}: escolha uma data.`);
  if (valor < '2020-01-01' || valor > '2099-12-31') recusar(`${oQue}: a data está fora da faixa.`);
  return valor;
}

function lerTexto(valor: unknown, max: number): string | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor !== 'string') recusar('Texto inválido.');
  const t = valor.trim();
  if (!t) return null;
  if (t.length > max) recusar(`No máximo ${max} letras.`);
  return t;
}

/**
 * Confere os campos de uma regra do tipo `tipo` e devolve os campos limpos — ou o motivo da recusa (para o 400). Só os campos
 * que o tipo tem (o resto recusa, V158); cada id tem de ser desta loja (`ids`).
 */
export function lerRegraDaLoja(tipo: unknown, params: unknown, ids: IdsDaLoja): LeituraDaRegra {
  try {
    if (!TIPOS_DE_REGRA_DA_LOJA.includes(tipo as TipoDeRegraDaLoja)) recusar('Escolha o tipo da regra.');
    if (!params || typeof params !== 'object' || Array.isArray(params)) recusar('Faltam os campos da regra.');
    const p = params as Record<string, unknown>;
    switch (tipo as TipoDeRegraDaLoja) {
      case 'horario':
        soEstes(p, ['funcaoIds', 'turnoId']);
        return {
          ok: true,
          params: { funcaoIds: lerIds(p.funcaoIds, ids.funcoes, 'as funções', 1, 30), turnoId: lerId(p.turnoId, ids.turnos, 'o turno') },
        };
      case 'tipo_escala': {
        soEstes(p, ['pessoas', 'tipo']);
        const t = String(p.tipo ?? '');
        if (!TIPOS_DE_ESCALA.includes(t) || t === 'outro' || t === 'horista') recusar('Escolha o tipo de escala (5x2, 6x1, 5x1, 4x3 ou 12x36).');
        return { ok: true, params: { pessoas: lerEscopo(p.pessoas, ids), tipo: t } };
      }
      case 'folga_dias_proibidos': {
        soEstes(p, ['pessoas', 'dias']);
        const dias = lerDias(p.dias, 'os dias sem folga');
        if (dias.length > 5) recusar('Deixe pelo menos 2 dias da semana para as folgas.');
        return { ok: true, params: { pessoas: lerEscopo(p.pessoas, ids), dias } };
      }
      case 'folga_domingo_emenda':
        soEstes(p, ['pessoas']);
        return { ok: true, params: { pessoas: lerEscopo(p.pessoas, ids) } };
      case 'domingo_rodizio':
        soEstes(p, ['pessoas', 'aCadaSemanas', 'desde']);
        return {
          ok: true,
          params: {
            pessoas: lerEscopo(p.pessoas, ids),
            aCadaSemanas: lerInteiro(p.aCadaSemanas, 2, 6, 'O intervalo do domingo de folga, em semanas,'),
            desde: lerData(p.desde, 'A partir de', true),
          },
        };
      case 'nunca_juntas': {
        soEstes(p, ['pessoas', 'quando']);
        const quando = p.quando === undefined ? 'folga' : p.quando;
        if (quando !== 'folga' && quando !== 'trabalho') recusar('Escolha se é nunca de folga juntas ou nunca trabalhando juntas.');
        return { ok: true, params: { pessoas: lerIds(p.pessoas, ids.pessoas, 'as pessoas', 2, 20), quando } };
      }
      case 'minimo_do_dia':
        soEstes(p, ['funcaoIds', 'quantidade', 'dias', 'nome']);
        return {
          ok: true,
          params: {
            funcaoIds: lerIds(p.funcaoIds, ids.funcoes, 'as funções', 1, 30),
            quantidade: lerInteiro(p.quantidade, 1, 50, 'A quantidade'),
            dias: p.dias === undefined ? [0, 1, 2, 3, 4, 5, 6] : lerDias(p.dias, 'os dias'),
            nome: lerTexto(p.nome, 40),
          },
        };
      case 'quem_cobre': {
        soEstes(p, ['cobre', 'coberta', 'aPartirDe']);
        const cobre = lerId(p.cobre, ids.funcoes, 'a função que cobre');
        const coberta = lerId(p.coberta, ids.funcoes, 'a função coberta');
        if (cobre === coberta) recusar('Escolha duas funções diferentes.');
        return { ok: true, params: { cobre, coberta, aPartirDe: p.aPartirDe === undefined ? 2 : lerInteiro(p.aPartirDe, 1, 10, 'O "a partir de quantas"') } };
      }
      case 'pausas':
        soEstes(p, ['funcaoIds', 'maximo']);
        return {
          ok: true,
          params: { funcaoIds: lerIds(p.funcaoIds, ids.funcoes, 'as funções', 1, 30), maximo: lerInteiro(p.maximo, 1, 20, 'O máximo em pausa') },
        };
      case 'dia_fechado': {
        soEstes(p, ['de', 'ate']);
        const de = lerData(p.de, 'O dia', false) as string;
        const ate = lerData(p.ate, 'Até', true);
        if (ate && ate < de) recusar('O fim vem antes do começo.');
        if (ate && ate > somarDias(de, 92)) recusar('Um período fechado vai até 3 meses.');
        return { ok: true, params: { de, ate: ate === de ? null : ate } };
      }
      case 'fato': {
        soEstes(p, ['colaboradorId', 'de', 'ate', 'oQue']);
        const oQue = String(p.oQue ?? '');
        if (!TIPOS_DE_FATO.includes(oQue as TipoDeFato)) recusar('Escolha o que aconteceu.');
        const de = lerData(p.de, 'O dia', false) as string;
        const ate = lerData(p.ate, 'Até', true);
        if (ate && ate < de) recusar('O fim vem antes do começo.');
        if (ate && ate > somarDias(de, 120)) recusar('Um período vai até 4 meses.');
        return {
          ok: true,
          params: { colaboradorId: lerId(p.colaboradorId, ids.pessoas, 'a pessoa'), de, ate: ate === de ? null : ate, oQue: oQue as TipoDeFato },
        };
      }
      case 'preferencia': {
        soEstes(p, ['colaboradorId', 'oQue', 'dias']);
        const oQue = String(p.oQue ?? '');
        if (!PREFERENCIAS.includes(oQue as (typeof PREFERENCIAS)[number])) recusar('Escolha a preferência.');
        const dias = oQue === 'folgar_em' ? lerDias(p.dias, 'os dias preferidos') : [];
        if (oQue !== 'folgar_em' && p.dias !== undefined && !(Array.isArray(p.dias) && !p.dias.length)) recusar('Esta preferência não tem dias.');
        return {
          ok: true,
          params: { colaboradorId: lerId(p.colaboradorId, ids.pessoas, 'a pessoa'), oQue: oQue as (typeof PREFERENCIAS)[number], dias },
        };
      }
    }
    return recusar('Escolha o tipo da regra.');
  } catch (e) {
    if (e instanceof Recusa) return { ok: false, motivo: e.message };
    throw e;
  }
}

// ===== O texto "O Regem entendeu" =====

export type NomesDaLoja = {
  pessoas: Map<string, string>;
  funcoes: Map<string, string>;
  turnos: Map<string, { nome: string; horaInicio: string; horaFim: string }>;
};

function dataCurta(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}
function dataLonga(iso: string): string {
  return `${dataCurta(iso)}/${iso.slice(0, 4)}`;
}
function hora(h: string | null | undefined): string {
  return String(h ?? '').slice(0, 5);
}
function juntar(itens: string[]): string {
  if (itens.length <= 1) return itens.join('');
  return `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
}
function nomesDe(ids: string[], mapa: Map<string, string>): string {
  return juntar(ids.map((id) => mapa.get(id) ?? '(fora do cadastro)'));
}
function quem(escopo: Escopo, nomes: NomesDaLoja): string {
  return escopo === 'todas' ? 'todas as pessoas' : nomesDe(escopo, nomes.pessoas);
}
function nomesDosDias(dias: number[]): string {
  if (dias.length === 7) return 'todos os dias';
  return juntar(dias.map((d) => NOMES_DOS_DIAS[d]));
}
function periodo(de: string, ate: string | null): string {
  return ate ? `de ${dataCurta(de)} a ${dataLonga(ate)}` : `em ${dataLonga(de)}`;
}
const TEXTO_DO_FATO: Record<TipoDeFato, string> = {
  trabalhou: 'trabalhou',
  folgou: 'folgou',
  ferias: 'de férias',
  afastamento: 'em afastamento',
};

/** O que o Regem entendeu da regra, numa linha (a lista e a conferência mostram o mesmo texto). */
export function resumoDaRegra(tipo: TipoDeRegraDaLoja, params: ParamsDaRegra, nomes: NomesDaLoja): string {
  const p = params as any;
  switch (tipo) {
    case 'horario': {
      const t = nomes.turnos.get(p.turnoId);
      return `${nomesDe(p.funcaoIds, nomes.funcoes)} · ${t ? `${t.nome} (${hora(t.horaInicio)} às ${hora(t.horaFim)})` : 'turno fora do cadastro'}`;
    }
    case 'tipo_escala':
      return `${quem(p.pessoas, nomes)} · ${p.tipo}`;
    case 'folga_dias_proibidos':
      return `Sem folga ${p.dias.length === 1 ? 'no dia' : 'nos dias'}: ${nomesDosDias(p.dias)} · ${quem(p.pessoas, nomes)}`;
    case 'folga_domingo_emenda':
      return `Quem folga no domingo folga também na segunda seguinte · ${quem(p.pessoas, nomes)}`;
    case 'domingo_rodizio':
      return `Folga num domingo a cada ${p.aCadaSemanas} semanas${p.desde ? `, a partir de ${dataLonga(p.desde)}` : ''} · ${quem(p.pessoas, nomes)}`;
    case 'nunca_juntas':
      return `${nomesDe(p.pessoas, nomes.pessoas)} · ${p.quando === 'trabalho' ? 'nunca trabalham no mesmo dia' : 'nenhum dia de folga em comum'}`;
    case 'minimo_do_dia':
      return `${p.nome ? `${p.nome}: ` : ''}pelo menos ${p.quantidade} (${nomesDe(p.funcaoIds, nomes.funcoes)}) · ${nomesDosDias(p.dias)}`;
    case 'quem_cobre':
      return `${nomes.funcoes.get(p.cobre) ?? '(fora do cadastro)'} conta como ${nomes.funcoes.get(p.coberta) ?? '(fora do cadastro)'} · ${
        p.aPartirDe <= 1 ? 'sempre' : `quando houver ${p.aPartirDe} ou mais no dia`
      }`;
    case 'pausas':
      return `No máximo ${p.maximo} em pausa ao mesmo tempo · ${nomesDe(p.funcaoIds, nomes.funcoes)}`;
    case 'dia_fechado':
      return `Loja fechada ${periodo(p.de, p.ate)} · ninguém na escala`;
    case 'fato':
      return `${nomes.pessoas.get(p.colaboradorId) ?? '(fora do cadastro)'} ${TEXTO_DO_FATO[p.oQue as TipoDeFato]} ${periodo(p.de, p.ate)}`;
    case 'preferencia':
      return `${nomes.pessoas.get(p.colaboradorId) ?? '(fora do cadastro)'} · ${
        p.oQue === 'folgar_em' ? `folga de preferência ${p.dias.length === 1 ? 'na' : 'em'} ${nomesDosDias(p.dias)}` : 'evitar 2 domingos de folga seguidos'
      }`;
  }
  return NOMES_DOS_TIPOS[tipo];
}

// ===== A conferência do período =====

/** Um dia de trabalho de uma pessoa (de qualquer loja da empresa — `daLoja` diz se é desta). O horário é o EFETIVO do dia. */
export type DiaNaConferencia = {
  colaboradorId: string;
  data: string;
  daLoja: boolean;
  funcaoId: string | null;
  turnoId: string | null;
  horaInicio: string;
  horaFim: string;
  pausaInicio: string | null;
  pausaFim: string | null;
};

export type RegraNaConferencia = {
  id: string;
  tipo: TipoDeRegraDaLoja;
  params: ParamsDaRegra;
  forca: ForcaDaRegra;
  valeDe: string | null;
  valeAte: string | null;
  situacao: SituacaoDaRegra;
};

export type EntradaDaConferencia = {
  de: string;
  ate: string;
  /** A faixa lida em volta do período (os domingos e as semanas de antes e de depois): `dias` cobre toda ela. */
  janelaDe: string;
  janelaAte: string;
  dias: DiaNaConferencia[];
  regras: RegraNaConferencia[];
  nomes: NomesDaLoja;
  /** Os dias em que a loja não abre (os dias especiais "fechada" da loja), além das regras `dia_fechado`. */
  fechados: Set<string>;
  /** O dia de hoje na loja. Até ele, "folgou" e "trabalhou" já aconteceram: vencem a escala escrita (`comOsFatos`), não a contradizem. */
  hoje?: string;
};

/** `faltam`: só no mínimo do dia, quantas pessoas faltam naquele dia. */
export type OcorrenciaDaRegra = { data: string | null; pessoas: string[]; msg: string; faltam?: number };

export type ResultadoDaRegra = {
  regraId: string;
  tipo: TipoDeRegraDaLoja;
  forca: ForcaDaRegra;
  /** O tipo não tem conferência própria (o "quem cobre" entra no mínimo do dia). */
  semConferencia: boolean;
  cumprida: boolean;
  total: number;
  ocorrencias: OcorrenciaDaRegra[];
};

export function diaDaSemana(iso: string): number {
  return new Date(`${iso}T12:00:00Z`).getUTCDay();
}
export function diaComNome(iso: string): string {
  return `${NOMES_DOS_DIAS[diaDaSemana(iso)]} ${dataCurta(iso)}`;
}
export function minutos(h: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(h ?? ''));
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  return hh <= 23 && mm <= 59 ? hh * 60 + mm : null;
}
export function horaDosMinutos(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Os dias de [de, ate] (por contagem, com trava — ERR-1785). */
export function diasDe(de: string, ate: string): string[] {
  const out: string[] = [];
  let d = de;
  for (let i = 0; i <= MAX_DIAS_DA_CONFERENCIA + 120 && d <= ate; i++, d = somarDias(d, 1)) out.push(d);
  return out;
}

/**
 * O que já aconteceu vence a escala escrita: até `hoje`, "a Rosa folgou" tira o turno dela daquele dia e "a Rosa trabalhou" põe o
 * turno que ela mais faz nesta loja (sem nenhum na faixa lida, não há o que pôr). A escala guardada não muda; muda a conta das folgas,
 * dos domingos e dos dias seguidos daqui para a frente. O combinado para depois de hoje continua sendo uma regra a cumprir.
 */
export function comOsFatos(dias: DiaNaConferencia[], regras: RegraNaConferencia[], hoje: string): DiaNaConferencia[] {
  const folgou = new Set<string>();
  const trabalhou: { p: string; d: string }[] = [];
  for (const r of regras) {
    const p = r.params as { colaboradorId: string; de: string; ate: string | null; oQue: TipoDeFato };
    if (r.tipo !== 'fato' || r.situacao !== 'valendo' || (p.oQue !== 'folgou' && p.oQue !== 'trabalhou')) continue;
    for (const d of diasDe(p.de, p.ate ?? p.de)) {
      if (d > hoje) break;
      if (p.oQue === 'folgou') folgou.add(`${p.colaboradorId}|${d}`);
      else trabalhou.push({ p: p.colaboradorId, d });
    }
  }
  if (!folgou.size && !trabalhou.length) return dias;
  const out = dias.filter((d) => !folgou.has(`${d.colaboradorId}|${d.data}`));
  const tem = new Set(out.map((d) => `${d.colaboradorId}|${d.data}`));
  for (const { p, d } of trabalhou) {
    if (tem.has(`${p}|${d}`)) continue;
    const usos = new Map<string, { n: number; dia: DiaNaConferencia }>();
    for (const z of dias) {
      if (z.colaboradorId !== p || !z.daLoja) continue;
      const k = `${z.turnoId}|${z.funcaoId}|${z.horaInicio}|${z.horaFim}`;
      const u = usos.get(k);
      if (u) u.n++;
      else usos.set(k, { n: 1, dia: z });
    }
    const [maisFaz] = [...usos.values()].sort((a, b) => b.n - a.n);
    if (!maisFaz) continue;
    out.push({ ...maisFaz.dia, data: d });
    tem.add(`${p}|${d}`);
  }
  return out;
}

/** As regras que valem em algum dia do período. */
export function regrasDoPeriodo(regras: RegraNaConferencia[], de: string, ate: string): RegraNaConferencia[] {
  return regras.filter((r) => r.situacao === 'valendo' && (!r.valeAte || r.valeAte >= de) && (!r.valeDe || r.valeDe <= ate));
}

/**
 * Quem trabalha, quem folga e quem está fora em cada dia da faixa lida: a mesma conta para a conferência das regras e para a
 * consulta do período. `regras`: as do período (`regrasDoPeriodo`).
 */
export function quadroDaEscala(e: Pick<EntradaDaConferencia, 'de' | 'ate' | 'dias' | 'fechados'>, regras: RegraNaConferencia[]) {
  // Os dias fechados: os dias especiais e as regras "dia fechado".
  const fechados = new Set(e.fechados);
  for (const r of regras) {
    if (r.tipo !== 'dia_fechado') continue;
    const p = r.params as { de: string; ate: string | null };
    for (const d of diasDe(p.de, p.ate ?? p.de)) fechados.add(d);
  }
  // As ausências (férias, afastamento) de cada pessoa.
  const ausencias = new Map<string, 'ferias' | 'afastamento'>(); // `${pessoa}|${dia}`
  for (const r of regras) {
    if (r.tipo !== 'fato') continue;
    const p = r.params as { colaboradorId: string; de: string; ate: string | null; oQue: TipoDeFato };
    if (p.oQue !== 'ferias' && p.oQue !== 'afastamento') continue;
    for (const d of diasDe(p.de, p.ate ?? p.de)) ausencias.set(`${p.colaboradorId}|${d}`, p.oQue);
  }

  // Os turnos de cada pessoa por dia (qualquer loja) e os desta loja.
  const trabalhaEm = new Set<string>();
  const daLojaNoDia = new Map<string, DiaNaConferencia[]>();
  const limites = new Map<string, { primeiro: string; ultimo: string }>();
  const naLoja = new Set<string>(); // quem tem turno nesta loja no período
  for (const d of e.dias) {
    if (!ehDia(d.data)) continue;
    trabalhaEm.add(`${d.colaboradorId}|${d.data}`);
    const l = limites.get(d.colaboradorId);
    if (!l) limites.set(d.colaboradorId, { primeiro: d.data, ultimo: d.data });
    else {
      if (d.data < l.primeiro) l.primeiro = d.data;
      if (d.data > l.ultimo) l.ultimo = d.data;
    }
    if (d.daLoja) {
      daLojaNoDia.set(d.data, [...(daLojaNoDia.get(d.data) ?? []), d]);
      if (d.data >= e.de && d.data <= e.ate) naLoja.add(d.colaboradorId);
    }
  }
  const trabalha = (p: string, d: string) => trabalhaEm.has(`${p}|${d}`);
  const naEscala = (p: string, d: string) => {
    const l = limites.get(p);
    return !!l && d >= l.primeiro && d <= l.ultimo;
  };
  const ausencia = (p: string, d: string) => ausencias.get(`${p}|${d}`) ?? null;
  const estaAusente = (p: string, d: string) => ausencias.has(`${p}|${d}`);
  /** Folga de verdade: está na escala, não trabalha, a loja abre e não é férias/afastamento. */
  const folga = (p: string, d: string) => naEscala(p, d) && !trabalha(p, d) && !fechados.has(d) && !estaAusente(p, d);
  return { fechados, daLojaNoDia, limites, naLoja, trabalha, naEscala, ausencia, estaAusente, folga };
}

/**
 * Confere as regras da loja (só as que valem) no período [de, ate] e devolve, por regra, o que não foi cumprido.
 * Uma pessoa "folga" num dia quando não tem turno em loja nenhuma dentro do trecho em que está na escala (do primeiro ao último
 * turno dela na janela lida — antes de entrar e depois de sair não é folga). Dia em que a loja não abre não conta como folga,
 * e o dia de férias ou afastamento (o fato) também não. A cobertura (mínimo do dia e pausas) conta só os turnos desta loja.
 */
export function conferirRegrasDaLoja(e: EntradaDaConferencia): ResultadoDaRegra[] {
  const { de, ate } = e;
  if (!ehDia(de) || !ehDia(ate) || ate < de) return [];
  const regras = regrasDoPeriodo(e.regras, de, ate);
  const { fechados, daLojaNoDia, limites, naLoja, trabalha, naEscala, estaAusente, folga } = quadroDaEscala(e, regras);
  const nome = (p: string) => e.nomes.pessoas.get(p) ?? '(fora do cadastro)';
  const pessoasDo = (escopo: Escopo) =>
    (escopo === 'todas' ? [...naLoja] : escopo.filter((p) => limites.has(p))).sort((a, b) => nome(a).localeCompare(nome(b), 'pt-BR') || (a < b ? -1 : 1));
  const funcoes = (ids: string[]) => nomesDe(ids, e.nomes.funcoes);

  const quemCobre = regras.filter((r) => r.tipo === 'quem_cobre');
  const out: ResultadoDaRegra[] = [];

  for (const r of regras) {
    const ini = r.valeDe && r.valeDe > de ? r.valeDe : de;
    const fim = r.valeAte && r.valeAte < ate ? r.valeAte : ate;
    const dias = diasDe(ini, fim);
    const ocorrencias: OcorrenciaDaRegra[] = [];
    const anotar = (data: string | null, pessoas: string[], msg: string) => ocorrencias.push({ data, pessoas, msg });
    const p = r.params as any;
    let semConferencia = false;

    switch (r.tipo) {
      case 'folga_dias_proibidos':
        for (const pessoa of pessoasDo(p.pessoas))
          for (const d of dias)
            if (p.dias.includes(diaDaSemana(d)) && folga(pessoa, d)) anotar(d, [pessoa], `${nome(pessoa)} folga ${diaComNome(d)}.`);
        break;

      case 'folga_domingo_emenda':
        for (const pessoa of pessoasDo(p.pessoas))
          for (const d of dias) {
            if (diaDaSemana(d) !== 0 || !folga(pessoa, d)) continue;
            const seg = somarDias(d, 1);
            if (naEscala(pessoa, seg) && trabalha(pessoa, seg) && !estaAusente(pessoa, seg))
              anotar(d, [pessoa], `${nome(pessoa)} folga no domingo ${dataCurta(d)} e trabalha na segunda ${dataCurta(seg)}.`);
          }
        break;

      case 'domingo_rodizio': {
        const n = p.aCadaSemanas as number;
        const desde: string | null = p.desde;
        for (const pessoa of pessoasDo(p.pessoas)) {
          const l = limites.get(pessoa)!;
          let dom = somarDias(segundaDaSemana(e.janelaDe), 6);
          let seguidos: string[] = [];
          const fechar = () => {
            if (seguidos.length >= n && seguidos.some((x) => x >= ini && x <= fim))
              anotar(seguidos[0], [pessoa], `${nome(pessoa)}: ${seguidos.length} domingos seguidos sem folga (${juntar(seguidos.map(dataCurta))}). A regra pede folga num domingo a cada ${n} semanas.`);
            seguidos = [];
          };
          for (let volta = 0; dom <= e.janelaAte && volta < 80; volta++, dom = somarDias(dom, 7)) {
            if (dom < l.primeiro || dom > l.ultimo || (desde && dom < desde)) {
              fechar();
              continue;
            }
            if (trabalha(pessoa, dom) && !fechados.has(dom) && !estaAusente(pessoa, dom)) seguidos.push(dom);
            else fechar();
          }
          fechar();
        }
        break;
      }

      case 'nunca_juntas': {
        const pessoas: string[] = (p.pessoas as string[]).filter((x) => limites.has(x));
        for (const d of dias) {
          if (fechados.has(d)) continue;
          const juntas =
            p.quando === 'trabalho'
              ? pessoas.filter((x) => (daLojaNoDia.get(d) ?? []).some((z) => z.colaboradorId === x))
              : pessoas.filter((x) => folga(x, d));
          if (juntas.length >= 2)
            anotar(d, juntas, `${diaComNome(d)}: ${p.quando === 'trabalho' ? 'trabalham juntas' : 'folgam juntas'} ${juntar(juntas.map(nome))}.`);
        }
        break;
      }

      case 'minimo_do_dia': {
        const grupo = new Set<string>(p.funcaoIds);
        const coberturas = quemCobre
          .map((c) => ({ ...(c.params as { cobre: string; coberta: string; aPartirDe: number }), valeDe: c.valeDe, valeAte: c.valeAte }))
          .filter((c) => grupo.has(c.coberta) && !grupo.has(c.cobre));
        const rotulo = p.nome ? `${p.nome} (${funcoes(p.funcaoIds)})` : funcoes(p.funcaoIds);
        for (const d of dias) {
          if (fechados.has(d) || !p.dias.includes(diaDaSemana(d))) continue;
          const doDia = (daLojaNoDia.get(d) ?? []).filter((z) => !estaAusente(z.colaboradorId, d));
          const noGrupo = new Set(doDia.filter((z) => z.funcaoId && grupo.has(z.funcaoId)).map((z) => z.colaboradorId));
          let extras = 0;
          for (const c of coberturas) {
            if ((c.valeDe && d < c.valeDe) || (c.valeAte && d > c.valeAte)) continue;
            const cobrem = new Set(doDia.filter((z) => z.funcaoId === c.cobre && !noGrupo.has(z.colaboradorId)).map((z) => z.colaboradorId));
            extras += Math.max(0, cobrem.size - (c.aPartirDe - 1));
          }
          const conta = noGrupo.size + extras;
          if (conta < p.quantidade)
            ocorrencias.push({ data: d, pessoas: [], msg: `${diaComNome(d)}: ${conta} de ${p.quantidade} em ${rotulo}.`, faltam: p.quantidade - conta });
        }
        break;
      }

      case 'quem_cobre':
        semConferencia = true;
        break;

      case 'pausas': {
        const grupo = new Set<string>(p.funcaoIds);
        for (const d of dias) {
          const marcos: { t: number; delta: number; pessoa: string }[] = [];
          for (const z of daLojaNoDia.get(d) ?? []) {
            if (!z.funcaoId || !grupo.has(z.funcaoId)) continue;
            const entra = minutos(z.horaInicio);
            let pi = minutos(z.pausaInicio);
            let pf = minutos(z.pausaFim);
            if (entra === null || pi === null || pf === null) continue;
            if (pi < entra) pi += 1440;
            if (pf < entra) pf += 1440;
            if (pf <= pi) pf += 1440;
            marcos.push({ t: pi, delta: 1, pessoa: z.colaboradorId }, { t: pf, delta: -1, pessoa: z.colaboradorId });
          }
          // A pausa que termina às 01:00 e a que começa às 01:00 não se cruzam: a saída conta antes da entrada.
          marcos.sort((a, b) => a.t - b.t || a.delta - b.delta);
          const agora = new Set<string>();
          let pior: { t: number; quem: string[] } | null = null;
          for (const m of marcos) {
            if (m.delta > 0) agora.add(m.pessoa);
            else agora.delete(m.pessoa);
            if (agora.size > p.maximo && (!pior || agora.size > pior.quem.length)) pior = { t: m.t, quem: [...agora] };
          }
          if (pior)
            anotar(d, pior.quem, `${diaComNome(d)}: ${pior.quem.length} em pausa ao mesmo tempo às ${horaDosMinutos(pior.t)} (${juntar(pior.quem.map(nome))}); o máximo é ${p.maximo}.`);
        }
        break;
      }

      case 'horario': {
        const t = e.nomes.turnos.get(p.turnoId);
        if (!t) {
          anotar(null, [], 'O turno da regra saiu do cadastro.');
          break;
        }
        const grupo = new Set<string>(p.funcaoIds);
        for (const d of dias)
          for (const z of daLojaNoDia.get(d) ?? []) {
            if (!z.funcaoId || !grupo.has(z.funcaoId)) continue;
            if (hora(z.horaInicio) !== hora(t.horaInicio) || hora(z.horaFim) !== hora(t.horaFim))
              anotar(d, [z.colaboradorId], `${nome(z.colaboradorId)}, ${diaComNome(d)}: ${hora(z.horaInicio)} às ${hora(z.horaFim)}, fora do horário ${hora(t.horaInicio)} às ${hora(t.horaFim)}.`);
          }
        break;
      }

      case 'tipo_escala':
        for (const pessoa of pessoasDo(p.pessoas)) {
          if (p.tipo === '12x36') {
            for (const d of dias) {
              const ontem = somarDias(d, -1);
              if (trabalha(pessoa, d) && trabalha(pessoa, ontem) && naEscala(pessoa, ontem))
                anotar(d, [pessoa], `${nome(pessoa)} trabalha ${dataCurta(ontem)} e ${dataCurta(d)} seguidos; a 12x36 é dia sim, dia não.`);
            }
            continue;
          }
          const esperado = DIAS_DE_TRABALHO_DO_TIPO[p.tipo];
          if (!esperado) continue;
          for (let seg = segundaDaSemana(ini), volta = 0; seg <= fim && volta < 30; seg = somarDias(seg, 7), volta++) {
            const semana = Array.from({ length: 7 }, (_, i) => somarDias(seg, i));
            // Só a semana inteira dentro do período e do trecho da pessoa, sem dia fechado nem ausência.
            if (semana[0] < ini || semana[6] > fim) continue;
            if (semana.some((d) => !naEscala(pessoa, d) || fechados.has(d) || estaAusente(pessoa, d))) continue;
            const n = semana.filter((d) => trabalha(pessoa, d)).length;
            if (n !== esperado)
              anotar(seg, [pessoa], `${nome(pessoa)}: na semana de ${dataCurta(seg)}, ${n} ${n === 1 ? 'dia' : 'dias'} de trabalho; a ${p.tipo} pede ${esperado}.`);
          }
        }
        break;

      case 'dia_fechado':
        for (const d of diasDe(p.de, p.ate ?? p.de)) {
          if (d < ini || d > fim) continue;
          const la = [...new Set((daLojaNoDia.get(d) ?? []).map((z) => z.colaboradorId))];
          if (la.length) anotar(d, la, `${diaComNome(d)}: a loja não abre, mas ${juntar(la.map(nome))} ${la.length === 1 ? 'está' : 'estão'} na escala.`);
        }
        break;

      case 'fato': {
        const pessoa = p.colaboradorId as string;
        for (const d of diasDe(p.de, p.ate ?? p.de)) {
          if (d < ini || d > fim) continue;
          if (e.hoje && d <= e.hoje && (p.oQue === 'trabalhou' || p.oQue === 'folgou')) continue; // já aconteceu: está na conta
          if (p.oQue === 'trabalhou') {
            if (!trabalha(pessoa, d)) anotar(d, [pessoa], `A escala não tem ${nome(pessoa)} em ${dataCurta(d)}, mas trabalhou.`);
          } else if (trabalha(pessoa, d)) {
            anotar(d, [pessoa], `${nome(pessoa)} está na escala em ${dataCurta(d)}, mas ${p.oQue === 'folgou' ? 'folgou' : `está ${TEXTO_DO_FATO[p.oQue as TipoDeFato]}`}.`);
          }
        }
        break;
      }

      case 'preferencia': {
        const pessoa = p.colaboradorId as string;
        if (!limites.has(pessoa)) break;
        if (p.oQue === 'folgar_em') {
          for (let seg = segundaDaSemana(ini), volta = 0; seg <= fim && volta < 30; seg = somarDias(seg, 7), volta++) {
            const semana = Array.from({ length: 7 }, (_, i) => somarDias(seg, i));
            if (semana[0] < ini || semana[6] > fim) continue;
            if (semana.some((d) => !naEscala(pessoa, d) || fechados.has(d) || estaAusente(pessoa, d))) continue;
            const folgas = semana.filter((d) => folga(pessoa, d));
            if (folgas.length && !folgas.some((d) => p.dias.includes(diaDaSemana(d))))
              anotar(seg, [pessoa], `${nome(pessoa)}: na semana de ${dataCurta(seg)} as folgas caem em ${juntar(folgas.map((d) => NOMES_DOS_DIAS[diaDaSemana(d)]))}, nenhuma em ${nomesDosDias(p.dias)}.`);
          }
        } else {
          for (const d of dias) {
            if (diaDaSemana(d) !== 0) continue;
            const antes = somarDias(d, -7);
            const deFolga = (x: string) => naEscala(pessoa, x) && !trabalha(pessoa, x) && !estaAusente(pessoa, x);
            if (deFolga(d) && deFolga(antes)) anotar(d, [pessoa], `${nome(pessoa)} folga nos domingos ${dataCurta(antes)} e ${dataCurta(d)} seguidos.`);
          }
        }
        break;
      }
    }

    ocorrencias.sort((a, b) => (a.data ?? '').localeCompare(b.data ?? ''));
    out.push({
      regraId: r.id,
      tipo: r.tipo,
      forca: r.forca,
      semConferencia,
      cumprida: ocorrencias.length === 0,
      total: ocorrencias.length,
      ocorrencias: ocorrencias.slice(0, MAX_OCORRENCIAS_POR_REGRA),
    });
  }
  return out;
}

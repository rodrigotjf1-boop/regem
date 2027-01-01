// A conferência da vaga CLT (frente 1 da contratação, fase 2; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Vaga CLT"). Função PURA: recebe o que a gerente escolheu na gaveta e o que o servidor leu do banco (o piso da
// função e o acordo coletivo da loja) e devolve a lista "O que o Regem confere", as contas da gaveta e se a vaga pode
// ser publicada. A tela NÃO calcula: a prévia (`POST /vagas-clt/conferir`) e a publicação (`POST /vagas-clt`) chamam
// esta mesma função — a publicação de novo, com o banco lido na transação (V74).
//
// As regras (as decisões CI do `docs/plano-contratacao-intermitente.md`):
//  - Regras da Escala — `conferirDias` de `common/regras-escala.ts`, o mesmo que a Escala usa (sem o teto do dia e os
//    domingos, que têm item próprio aqui);
//  - CI-6: na 5x2, turno de até 8 h por dia (a Constituição, art. 7º, XIII; as 8 h 24 min só com acordo de compensação);
//  - CI-8: domingo de folga — na 5x2 o domingo está nas folgas; na 12x36 (dia sim, dia não) cai a cada 2 semanas;
//  - CI-4: a hora pelo divisor da data (`divisorDaHora`: 210 desde 16/12/2026, 200 desde 16/12/2027);
//  - o piso da função: o MAIOR piso vigente na data (lido pelo servidor); sem piso, ou com ele abaixo, o salário mínimo da data;
//  - CI-7: a 12x36 só com convenção ou acordo coletivo que a permita, vigente e com o arquivo assinado;
//  - a média do mês da 12x36: o mês de 31 dias com 16 turnos contra o teto da média da semana (42 h → 186 h).
// Dinheiro em CENTAVOS do começo ao fim; a hora arredonda a centavo UMA vez (V157).
import {
  conferirDias,
  divisorDaHora,
  horasEntre,
  regraDaSemana,
  segundaDaSemana,
  ehDia,
  INICIO_40H,
  INICIO_42H,
  DATA_INICIO_40H,
  DATA_INICIO_42H,
  type DiaDeTrabalho,
  type TurnoInfo,
  type Violacao,
} from '../../common/regras-escala';
import { somarDias } from '../../common/data';
import { salarioMinimoNaData } from '../../common/salario-minimo';

export const DIAS_DA_SEMANA = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'] as const;
export type DiaDaSemana = (typeof DIAS_DA_SEMANA)[number];
const ABREV: Record<DiaDaSemana, string> = {
  seg: 'seg.',
  ter: 'ter.',
  qua: 'qua.',
  qui: 'qui.',
  sex: 'sex.',
  sab: 'sáb.',
  dom: 'dom.',
};
// "no dom." / "na seg." — a frase do conserto ("Folgas no dom. e na seg.").
const COM_ARTIGO: Record<DiaDaSemana, string> = {
  seg: 'na seg.',
  ter: 'na ter.',
  qua: 'na qua.',
  qui: 'na qui.',
  sex: 'na sex.',
  sab: 'no sáb.',
  dom: 'no dom.',
};

export const ESCALAS_DA_VAGA = ['5x2', '12x36'] as const;
export type EscalaDaVaga = (typeof ESCALAS_DA_VAGA)[number];
// Os intervalos que a gaveta oferece (minutos). 5x2: 1 h, 1 h 30 min ou 2 h; 12x36: 1 h (tirado ou pago).
export const INTERVALOS_5X2 = [60, 90, 120] as const;
export const INTERVALO_12X36 = 60;
// O teto do salário que a vaga aceita (um número que ninguém digita sem querer): R$ 100.000,00.
export const SALARIO_MAXIMO_CENTAVOS = 10_000_000;

export type EntradaDaVaga = {
  escala: EscalaDaVaga;
  dias: DiaDaSemana[]; // 5x2: os dias de trabalho; 12x36: []
  primeiroDia: string | null; // 12x36: o 1º dia de trabalho; 5x2: null
  entrada: string; // "HH:MM"
  saida: string; // "HH:MM"
  intervaloMin: number;
  intervaloPago: boolean; // só na 12x36: o intervalo pago no lugar do descanso
  salarioCentavos: number | null;
};

export type ContextoDaVaga = {
  data: string; // o dia da conferência (hojeISO): vale a regra e o divisor desta data
  piso: { centavos: number } | null; // o maior piso vigente da função (da loja ou da empresa toda)
  acordo: { tipo: 'convencao' | 'acordo'; enviadoEm: string } | null; // vigente, que permite a 12x36
};

export type ItemDaConferencia = {
  codigo: string;
  ok: boolean;
  tipo: 'regra' | 'aviso' | 'info';
  titulo: string;
  detalhe: string;
  motivo?: string; // a frase da faixa "A vaga não é publicada" quando a regra não passa
  conserto?: { rotulo: string; muda: Partial<EntradaDaVaga> };
};

export type ConferenciaDaVaga = {
  itens: ItemDaConferencia[];
  contas: { trabalho: string; linhas: { rotulo: string; valor: string }[] };
  publicavel: boolean;
  motivos: string[];
  rodape: string;
  divisor: number;
  horaCentavos: number | null;
  pisoCentavos: number | null;
  semanaHoras: number | null; // 5x2: as horas da semana; 12x36: null (vale a média do mês)
};

// ───────────────────────── formatos ─────────────────────────

export function reais(centavos: number): string {
  const negativo = centavos < 0;
  const c = Math.abs(Math.round(centavos));
  const inteiro = Math.floor(c / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}R$ ${inteiro},${String(c % 100).padStart(2, '0')}`;
}

// 8 → "8 h"; 8,4 → "8 h 24 min"; 0,5 → "30 min"; 176 → "176 h".
export function horasPorExtenso(horas: number): string {
  const total = Math.round(horas * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// "10:00" → "10h"; "10:30" → "10h30".
export function horaCurta(hhmm: string): string {
  const [h, m] = hhmm.split(':');
  return `${Number(h)}h${m && m !== '00' ? m : ''}`;
}

function minutos(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function hhmm(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function dataLonga(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

// Os dias na ordem da semana. Seguidos (contando a volta de dom. para seg.): "ter. a sáb."; soltos: "seg., ter. e sex.".
export function textoDosDias(dias: readonly string[]): string {
  const set = new Set(dias);
  const lista = DIAS_DA_SEMANA.filter((d) => set.has(d));
  if (!lista.length) return '';
  if (lista.length === 1) return ABREV[lista[0]];
  if (lista.length < 7) {
    // O começo da sequência: o dia marcado cujo anterior (na volta da semana) não está marcado.
    const idx = DIAS_DA_SEMANA.findIndex((d, i) => set.has(d) && !set.has(DIAS_DA_SEMANA[(i + 6) % 7]));
    const seguidos = Array.from({ length: lista.length }, (_, k) => DIAS_DA_SEMANA[(idx + k) % 7]).every((d) => set.has(d));
    if (seguidos && lista.length >= 3) return `${ABREV[DIAS_DA_SEMANA[idx]]} a ${ABREV[DIAS_DA_SEMANA[(idx + lista.length - 1) % 7]]}`;
    if (seguidos) {
      const a = DIAS_DA_SEMANA[idx];
      const b = DIAS_DA_SEMANA[(idx + 1) % 7];
      return `${ABREV[a]} e ${ABREV[b]}`;
    }
  }
  const abrev = lista.map((d) => ABREV[d]);
  return `${abrev.slice(0, -1).join(', ')} e ${abrev[abrev.length - 1]}`;
}

// As folgas da 5x2 na ordem em que chegam depois do último dia de trabalho: ter. a sáb. → "dom." e "seg.".
export function folgasDosDias(dias: readonly string[]): DiaDaSemana[] {
  const set = new Set(dias);
  const folgas = DIAS_DA_SEMANA.filter((d) => !set.has(d));
  if (!folgas.length || folgas.length === 7) return folgas;
  const inicio = DIAS_DA_SEMANA.findIndex((d, i) => !set.has(d) && set.has(DIAS_DA_SEMANA[(i + 6) % 7]));
  const ordem: DiaDaSemana[] = [];
  for (let k = 0; k < 7; k++) {
    const d = DIAS_DA_SEMANA[(inicio + k) % 7];
    if (!set.has(d)) ordem.push(d);
  }
  return ordem;
}

function textoDasFolgas(folgas: DiaDaSemana[]): string {
  if (!folgas.length) return 'nenhuma';
  const a = folgas.map((d) => ABREV[d]);
  return a.length === 1 ? a[0] : `${a.slice(0, -1).join(', ')} e ${a[a.length - 1]}`;
}

// ───────────────────────── a entrada ─────────────────────────

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

// O que torna a entrada impossível de conferir (formato) — 400 nas duas rotas. O que é regra (5 dias, o 1º dia, o
// salário que falta) vira item da lista, para a gaveta mostrar com o conserto.
/**
 * O dia que EXISTE no calendário, de 2000 a 2099. O `ehDia` da escala só confere o formato: o `Date.parse` do Node
 * aceita "2027-02-30" (vira 02/03), e o Postgres recusa o `::date` — seria um 500 no lugar do 400.
 */
export function diaQueExiste(iso: unknown): iso is string {
  return (
    ehDia(iso) && iso >= '2000-01-01' && iso <= '2099-12-31' && new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso
  );
}

export function problemaDaEntrada(e: EntradaDaVaga): string | null {
  if (!ESCALAS_DA_VAGA.includes(e.escala)) return 'A escala da vaga é 5x2 ou 12x36.';
  if (!HORA.test(e.entrada) || !HORA.test(e.saida)) return 'A entrada e a saída vão no formato HH:MM.';
  if (e.entrada === e.saida) return 'A entrada e a saída não podem ser a mesma hora.';
  if (!Array.isArray(e.dias) || e.dias.some((d) => !DIAS_DA_SEMANA.includes(d))) return 'Os dias vão como seg, ter, qua, qui, sex, sab ou dom.';
  if (new Set(e.dias).size !== e.dias.length) return 'Um dia de trabalho veio repetido.';
  if (typeof e.intervaloPago !== 'boolean') return 'O intervalo pago vai como sim ou não.';
  if (e.escala === '5x2') {
    if (!(INTERVALOS_5X2 as readonly number[]).includes(e.intervaloMin)) return 'Na 5x2, o intervalo é de 1 h, 1 h 30 min ou 2 h.';
    if (e.intervaloPago) return 'Na 5x2, o intervalo é tirado, não pago.';
    if (e.primeiroDia !== null) return 'Na 5x2, a vaga vai pelos dias da semana, sem o primeiro dia.';
  } else {
    if (e.intervaloMin !== INTERVALO_12X36) return 'Na 12x36, o intervalo é de 1 h.';
    if (e.dias.length) return 'Na 12x36, a vaga vai pelo primeiro dia, sem os dias da semana.';
    if (e.primeiroDia !== null && !diaQueExiste(e.primeiroDia)) return 'O primeiro dia vai no formato AAAA-MM-DD, num dia que existe.';
  }
  if (e.salarioCentavos !== null) {
    if (!Number.isInteger(e.salarioCentavos) || e.salarioCentavos <= 0) return 'O salário do mês vai em número, maior que zero.';
    if (e.salarioCentavos > SALARIO_MAXIMO_CENTAVOS) return `O salário do mês passa de ${reais(SALARIO_MAXIMO_CENTAVOS)}.`;
  }
  const bruto = horasEntre(e.entrada, e.saida);
  if (e.intervaloMin / 60 >= bruto) return 'O intervalo é maior que o turno.';
  return null;
}

// O turno com o intervalo no meio (a pausa que a Escala confere). Pago no lugar do descanso: sem pausa.
function turnoDaVaga(e: EntradaDaVaga): TurnoInfo {
  if (e.intervaloPago || e.intervaloMin <= 0) return { horaInicio: e.entrada, horaFim: e.saida };
  const ini = minutos(e.entrada);
  const bruto = horasEntre(e.entrada, e.saida) * 60;
  const pausaIni = ini + Math.round((bruto - e.intervaloMin) / 2);
  return { horaInicio: e.entrada, horaFim: e.saida, pausaInicio: hhmm(pausaIni), pausaFim: hhmm(pausaIni + e.intervaloMin) };
}

// As horas de trabalho de um turno da vaga: o turno inteiro menos o intervalo tirado (o pago conta como trabalho).
export function trabalhoDoTurno(e: Pick<EntradaDaVaga, 'entrada' | 'saida' | 'intervaloMin' | 'intervaloPago'>): number {
  const bruto = horasEntre(e.entrada, e.saida);
  return e.intervaloPago ? bruto : bruto - e.intervaloMin / 60;
}

// A parte do turno entre 22h e 5h (a hora noturna, CLT art. 73): os trechos em minutos do dia, na ordem.
function trechosNoturnos(entrada: string, saida: string): { ini: number; fim: number }[] {
  const s = minutos(entrada);
  let f = minutos(saida);
  if (f <= s) f += 1440;
  const janelas = [
    [-120, 300],
    [1320, 1740],
    [2760, 3180],
  ];
  const out: { ini: number; fim: number }[] = [];
  for (const [a, b] of janelas) {
    const ini = Math.max(s, a);
    const fim = Math.min(f, b);
    if (fim > ini) out.push({ ini, fim });
  }
  return out;
}

// Os dias de trabalho da vaga em ~6 semanas, a partir da segunda que vem (5x2) ou do 1º dia (12x36): a amostra que a
// Escala confere com as regras de sempre.
function diasDaAmostra(e: EntradaDaVaga, data: string): { dias: DiaDeTrabalho[]; de: string; ate: string } {
  const turno = turnoDaVaga(e);
  if (e.escala === '5x2') {
    const de = segundaDaSemana(somarDias(data, 7));
    const ate = somarDias(de, 41);
    const dias: DiaDeTrabalho[] = [];
    for (let semana = 0; semana < 6; semana++) {
      for (const d of e.dias) dias.push({ data: somarDias(de, semana * 7 + DIAS_DA_SEMANA.indexOf(d)), turno });
    }
    dias.sort((a, b) => (a.data < b.data ? -1 : 1));
    return { dias, de, ate };
  }
  const de = e.primeiroDia && ehDia(e.primeiroDia) ? e.primeiroDia : data;
  const ate = somarDias(de, 41);
  const dias: DiaDeTrabalho[] = [];
  for (let k = 0; k <= 41; k += 2) dias.push({ data: somarDias(de, k), turno });
  return { dias, de, ate };
}

// ───────────────────────── a conferência ─────────────────────────

export function conferirVagaClt(e: EntradaDaVaga, ctx: ContextoDaVaga): ConferenciaDaVaga {
  const data = ctx.data;
  const divisor = divisorDaHora(data);
  const { horasSemana } = regraDaSemana(data);
  const itens: ItemDaConferencia[] = [];
  const linhas: { rotulo: string; valor: string }[] = [];
  const trabalho = trabalhoDoTurno(e);
  const bruto = horasEntre(e.entrada, e.saida);
  const intervaloTexto = horasPorExtenso(e.intervaloMin / 60);
  let semanaHoras: number | null = null;
  let textoTrabalho: string;

  // 1) O formato dos dias (5x2: 5 dias) e o primeiro dia (12x36).
  let amostraValida = true;
  if (e.escala === '5x2' && e.dias.length !== 5) {
    amostraValida = false;
    itens.push({
      codigo: 'dias',
      ok: false,
      tipo: 'regra',
      titulo: 'Dias de trabalho',
      detalhe: `Na 5x2 são 5 dias de trabalho e 2 de folga: ${e.dias.length === 1 ? 'há 1 dia escolhido' : `há ${e.dias.length} dias escolhidos`}.`,
      motivo: 'A 5x2 pede 5 dias de trabalho.',
    });
  }
  if (e.escala === '12x36' && (!e.primeiroDia || !ehDia(e.primeiroDia) || e.primeiroDia < data)) {
    amostraValida = amostraValida && !!e.primeiroDia && ehDia(e.primeiroDia);
    itens.push({
      codigo: 'primeiro_dia',
      ok: false,
      tipo: 'regra',
      titulo: 'Primeiro dia',
      detalhe: e.primeiroDia ? 'O primeiro dia de trabalho é hoje ou depois.' : 'Escolha o primeiro dia de trabalho.',
      motivo: 'Falta o primeiro dia de trabalho.',
    });
  }

  // 2) As regras da Escala (as mesmas da tela da Escala), sem o teto do dia e os domingos — que têm item próprio —,
  //    e, na 12x36, sem a média do mês (conta própria abaixo) e com o intervalo pago no lugar do descanso.
  const amostra = diasDaAmostra(e, data);
  const fora = new Set(['carga_horaria', 'domingo', 'media_do_mes', 'tipo_de_escala']);
  if (e.escala === '12x36' && e.intervaloPago) fora.add('intrajornada');
  const violacoes: Violacao[] = amostraValida
    ? conferirDias({ jornadaTipo: e.escala, novos: amostra.dias, outras: [], de: amostra.de, ate: amostra.ate }).filter((v) => !fora.has(v.regra))
    : [];
  // O teto do turno da 12x36 (12 h, CLT art. 59-A) continua da Escala.
  if (e.escala === '12x36' && bruto > 12 + 1e-9) {
    violacoes.push({ regra: 'carga_horaria', nivel: 'bloqueio', msg: `${horasPorExtenso(bruto)} de turno: na 12x36, o turno vai até 12 h.` });
  }

  if (e.escala === '5x2') {
    const folgas = folgasDosDias(e.dias);
    semanaHoras = trabalho * e.dias.length;
    textoTrabalho =
      `Trabalho por dia: ${horasPorExtenso(trabalho)} (${horasPorExtenso(bruto)} na loja, com ${intervaloTexto} de intervalo) · ` +
      `na semana: ${horasPorExtenso(semanaHoras)}`;
    if (amostraValida) {
      itens.push(
        violacoes.length
          ? {
              codigo: 'regras_escala',
              ok: false,
              tipo: 'regra',
              titulo: 'Regras da Escala',
              detalhe: violacoes.map((v) => v.msg).join(' '),
              motivo: 'A escala não passa nas regras da Escala.',
            }
          : {
              codigo: 'regras_escala',
              ok: true,
              tipo: 'regra',
              titulo: 'Regras da Escala',
              detalhe: `${horasPorExtenso(semanaHoras)} na semana, ${folgas.length} repousos (${textoDasFolgas(folgas)}) e nenhum trecho de 7 dias seguidos.`,
            },
      );
    }

    // CI-6: até 8 h por dia na 5x2.
    const ate8 = trabalho <= 8 + 1e-9;
    const saida8 = hhmm(minutos(e.entrada) + 8 * 60 + e.intervaloMin);
    itens.push(
      ate8
        ? {
            codigo: 'turno_8h',
            ok: true,
            tipo: 'regra',
            titulo: 'Turno de até 8 h na 5x2',
            detalhe: `${horasPorExtenso(trabalho)} por dia, das ${horaCurta(e.entrada)} às ${horaCurta(e.saida)}, com ${intervaloTexto} de intervalo.`,
          }
        : {
            codigo: 'turno_8h',
            ok: false,
            tipo: 'regra',
            titulo: 'Turno de até 8 h na 5x2',
            detalhe:
              `${horasPorExtenso(trabalho)} por dia. A Constituição fixa 8 h por dia, e a loja escolheu até 8 h na 5x2. ` +
              `As ${horasPorExtenso(trabalho)} só com acordo de compensação de horas.`,
            motivo: 'O turno passa de 8 h por dia na 5x2.',
            conserto: { rotulo: `Saída às ${horaCurta(saida8)}`, muda: { saida: saida8 } },
          },
    );

    // CI-8: o domingo nas folgas.
    if (e.dias.length === 5) {
      const domingoDeFolga = folgas.includes('dom');
      const novasFolgas: DiaDaSemana[] = ['dom', folgas.find((d) => d !== 'dom') ?? 'seg'];
      const novosDias = DIAS_DA_SEMANA.filter((d) => !novasFolgas.includes(d));
      itens.push(
        domingoDeFolga
          ? { codigo: 'domingo', ok: true, tipo: 'regra', titulo: 'Domingo de folga', detalhe: 'A folga cai no domingo toda semana.' }
          : {
              codigo: 'domingo',
              ok: false,
              tipo: 'regra',
              titulo: 'Domingo de folga',
              detalhe:
                `Com folgas ${folgas.map((d) => COM_ARTIGO[d]).join(' e ')}, nenhum domingo é de folga. No comércio, a folga cai num ` +
                'domingo ao menos a cada 3 semanas; para as mulheres, a cada 2.',
              motivo: 'A escala não tem nenhum domingo de folga.',
              conserto: { rotulo: `Folgas ${novasFolgas.map((d) => COM_ARTIGO[d]).join(' e ')}`, muda: { dias: novosDias } },
            },
      );
    }
  } else {
    textoTrabalho = e.intervaloPago
      ? `Dia sim, dia não. Trabalho por turno: ${horasPorExtenso(trabalho)} (o intervalo de ${intervaloTexto} é pago no lugar do descanso).`
      : `Dia sim, dia não. Trabalho por turno: ${horasPorExtenso(trabalho)} (${horasPorExtenso(bruto)} na loja, com ${intervaloTexto} de intervalo).`;

    // CI-7: só com convenção ou acordo coletivo.
    itens.push(
      ctx.acordo
        ? {
            codigo: 'acordo_12x36',
            ok: true,
            tipo: 'regra',
            titulo: 'Convenção ou acordo coletivo da 12x36',
            detalhe:
              ctx.acordo.tipo === 'acordo'
                ? `Acordo coletivo cadastrado em ${dataLonga(ctx.acordo.enviadoEm)}, com o arquivo assinado.`
                : `Convenção coletiva cadastrada em ${dataLonga(ctx.acordo.enviadoEm)}, com o arquivo assinado.`,
          }
        : {
            codigo: 'acordo_12x36',
            ok: false,
            tipo: 'regra',
            titulo: 'Convenção ou acordo coletivo da 12x36',
            detalhe:
              'Nenhum cadastrado na loja. O Ministério do Trabalho orienta a 12x36 só com convenção ou acordo coletivo, e o ' +
              'acordo individual deixa de valer no que contraria a Emenda 141. Se a convenção da loja permite a 12x36: a ' +
              'confirmar com a contabilidade.',
            motivo: 'A loja não tem convenção nem acordo coletivo que permita a 12x36.',
            conserto: {
              rotulo: 'Usar a 5x2',
              muda: { escala: '5x2', dias: ['ter', 'qua', 'qui', 'sex', 'sab'], primeiroDia: null, intervaloMin: 60, intervaloPago: false },
            },
          },
    );

    // A média do mês: o mês de 31 dias com 16 turnos contra o teto (a média da semana × 31 ÷ 7).
    const teto = (horasSemana * 31) / 7;
    const noMes = 16 * trabalho;
    const comPago = 16 * bruto;
    linhas.push({ rotulo: `31 dias: 16 turnos × ${horasPorExtenso(trabalho)}`, valor: horasPorExtenso(noMes) });
    linhas.push({ rotulo: `Teto: média de ${horasSemana} h`, valor: horasPorExtenso(teto) });
    const passa = noMes <= teto + 1e-9;
    itens.push(
      passa
        ? {
            codigo: 'media_mes',
            ok: true,
            tipo: 'regra',
            titulo: 'Média do mês (regra da Escala)',
            detalhe:
              `${horasPorExtenso(noMes)} num mês de 31 dias, abaixo do teto de ${horasPorExtenso(teto)}.` +
              (!e.intervaloPago && comPago > teto + 1e-9
                ? ` Com o intervalo pago no lugar do descanso, seriam ${horasPorExtenso(comPago)}, e a vaga não seria publicada.`
                : ''),
          }
        : {
            codigo: 'media_mes',
            ok: false,
            tipo: 'regra',
            titulo: 'Média do mês (regra da Escala)',
            detalhe: `${horasPorExtenso(noMes)} num mês de 31 dias, acima do teto de ${horasPorExtenso(teto)} (a média de ${horasSemana} h por semana).`,
            motivo: 'A média do mês passa do teto da 12x36.',
            ...(e.intervaloPago ? { conserto: { rotulo: `Intervalo de ${intervaloTexto}`, muda: { intervaloPago: false } } } : {}),
          },
    );
    if (violacoes.length) {
      itens.push({
        codigo: 'regras_escala',
        ok: false,
        tipo: 'regra',
        titulo: 'Regras da Escala',
        detalhe: violacoes.map((v) => v.msg).join(' '),
        motivo: 'A escala não passa nas regras da Escala.',
      });
    }
    itens.push({
      codigo: 'domingo',
      ok: true,
      tipo: 'regra',
      titulo: 'Domingo de folga',
      detalhe: 'Dia sim, dia não: a folga cai num domingo a cada 2 semanas.',
    });
  }

  // 3) O salário: a hora pelo divisor (CI-4) e o piso da função.
  let horaCentavos: number | null = null;
  // O salário nunca fica abaixo do mínimo da data. O piso cadastrado só manda quando alcança o mínimo: em janeiro o mínimo
  // sobe antes da convenção, e o piso do ano anterior fica para trás (em 2027, R$ 1.637,21 contra R$ 1.743,00).
  const minimo = salarioMinimoNaData(data);
  const pisoCadastrado = ctx.piso?.centavos ?? null;
  const pisoCentavos = pisoCadastrado !== null && pisoCadastrado >= minimo.centavos ? pisoCadastrado : null;
  if (e.salarioCentavos === null) {
    itens.push({
      codigo: 'salario',
      ok: false,
      tipo: 'regra',
      titulo: 'Salário do mês',
      detalhe: 'Informe o salário do mês, em número: é com ele que o Regem confere o piso e a hora.',
      motivo: 'Falta o salário do mês.',
    });
  } else {
    horaCentavos = Math.round(e.salarioCentavos / divisor);
    const conta = `${reais(e.salarioCentavos)} ÷ ${divisor}`;
    linhas.unshift({ rotulo: `Hora: ${conta}`, valor: reais(horaCentavos) });
    const proximo =
      data < INICIO_40H && data >= INICIO_42H
        ? ` O divisor é ${divisor} desde ${DATA_INICIO_42H} e passa a ${divisorDaHora(INICIO_40H)} em ${DATA_INICIO_40H}.`
        : '';
    itens.push({
      codigo: 'hora_divisor',
      ok: true,
      tipo: 'regra',
      titulo: 'A hora pelo divisor da data',
      detalhe: `${conta} = ${reais(horaCentavos)} a hora.${proximo}`,
    });

    if (pisoCentavos !== null) {
      const pisoHora = Math.round(pisoCentavos / divisor);
      if (e.escala === '5x2') {
        linhas.push({ rotulo: 'Piso no mês', valor: reais(pisoCentavos) });
        linhas.push({ rotulo: `Piso na hora (÷ ${divisor})`, valor: reais(pisoHora) });
      }
      itens.push(
        e.salarioCentavos >= pisoCentavos
          ? {
              codigo: 'piso',
              ok: true,
              tipo: 'regra',
              titulo: 'Piso da função',
              detalhe: `${reais(e.salarioCentavos)} por mês, ${e.salarioCentavos === pisoCentavos ? 'igual ao' : 'acima do'} piso de ${reais(pisoCentavos)}.`,
            }
          : {
              codigo: 'piso',
              ok: false,
              tipo: 'regra',
              titulo: 'Piso da função',
              detalhe:
                `${reais(e.salarioCentavos)} fica abaixo do piso de ${reais(pisoCentavos)} (na hora, ${reais(horaCentavos)} contra ` +
                `${reais(pisoHora)}). Passar do salário mínimo (${reais(minimo.centavos)}) não basta: vale o maior piso da função.`,
              motivo: 'O salário fica abaixo do piso da função.',
              conserto: { rotulo: `Salário de ${reais(pisoCentavos)}`, muda: { salarioCentavos: pisoCentavos } },
            },
      );
    } else {
      if (e.escala === '5x2') linhas.push({ rotulo: 'Salário mínimo no mês', valor: reais(minimo.centavos) });
      itens.push(
        e.salarioCentavos >= minimo.centavos
          ? {
              codigo: 'piso',
              ok: true,
              tipo: 'regra',
              titulo: 'Piso da função',
              detalhe: `${reais(e.salarioCentavos)} por mês, ${e.salarioCentavos === minimo.centavos ? 'igual ao' : 'acima do'} salário mínimo (${reais(minimo.centavos)}).`,
            }
          : {
              codigo: 'piso',
              ok: false,
              tipo: 'regra',
              titulo: 'Piso da função',
              detalhe: `${reais(e.salarioCentavos)} fica abaixo do salário mínimo (${reais(minimo.centavos)}).`,
              motivo: 'O salário fica abaixo do salário mínimo.',
              conserto: { rotulo: `Salário de ${reais(minimo.centavos)}`, muda: { salarioCentavos: minimo.centavos } },
            },
      );
      itens.push(
        pisoCadastrado !== null
          ? {
              codigo: 'piso_abaixo_do_minimo',
              ok: true,
              tipo: 'aviso',
              titulo: 'O piso cadastrado ficou abaixo do salário mínimo',
              detalhe:
                `O piso de ${reais(pisoCadastrado)} é menor que o salário mínimo de ${reais(minimo.centavos)}: vale o mínimo. Quando a ` +
                'convenção nova sair, cadastre o piso em Pessoas › Contratação › Ajustes.',
            }
          : {
              codigo: 'sem_piso',
              ok: true,
              tipo: 'aviso',
              titulo: 'Nenhum piso cadastrado para a função',
              detalhe:
                'Passar do salário mínimo não basta: vale o maior piso da função na convenção da loja. O piso se cadastra em ' +
                'Pessoas › Contratação › Ajustes.',
            },
      );
    }
    if (!minimo.doAno)
      itens.push({
        codigo: 'minimo_do_ano',
        ok: true,
        tipo: 'aviso',
        titulo: `O salário mínimo de ${data.slice(0, 4)} ainda não está no Regem`,
        detalhe: `A conta usou o último que o Regem tem, ${reais(minimo.centavos)}. Confirme o valor com a contabilidade.`,
      });
  }

  // 4) Os avisos (não barram): a hora noturna e a semana de 40 h que vem.
  const noturnos = trechosNoturnos(e.entrada, e.saida);
  if (noturnos.length) {
    const trechos = noturnos.map((t) => `${horaCurta(hhmm(t.ini))} às ${horaCurta(hhmm(t.fim))}`);
    const quando = trechos.length === 1 ? `Das ${trechos[0]}` : `Das ${trechos.join(' e das ')}`;
    itens.push({
      codigo: 'hora_noturna',
      ok: true,
      tipo: 'aviso',
      titulo: e.escala === '12x36' ? 'Hora noturna na média' : 'Hora noturna',
      detalhe:
        e.escala === '12x36'
          ? `${quando}, a hora conta 52 min 30 s. Se isso entra na média do mês: a confirmar com a contabilidade.`
          : `${quando}, a hora conta 52 min 30 s. Se isso entra nas horas da semana: a confirmar com a contabilidade.`,
    });
  }
  // A média da 12x36 pelo turno inteiro (12 h × 3,5 turnos = 42 h por semana) contra as 40 h que vêm: avisa antes.
  const mediaDaEscala = (bruto * 7) / 2;
  if (e.escala === '12x36' && data < INICIO_40H && mediaDaEscala > 40 + 1e-9) {
    itens.push({
      codigo: 'semana_40h',
      ok: true,
      tipo: 'aviso',
      titulo: `Em ${DATA_INICIO_40H}, a semana cai para 40 h`,
      detalhe: `A média de ${horasPorExtenso(mediaDaEscala)} da 12x36 passa do novo limite, e a escala pode precisar de ajuste.`,
    });
  }
  if (e.escala === '5x2') {
    itens.push({
      codigo: 'qual_convencao',
      ok: true,
      tipo: 'info',
      titulo: 'Qual convenção vale para a loja',
      detalhe: 'A confirmar com a contabilidade. Até lá, o Regem usa o maior piso cadastrado para a função.',
    });
  }

  // 5) O resultado: publicável só com toda regra passando.
  const falhas = itens.filter((i) => i.tipo === 'regra' && !i.ok);
  const avisos = itens.filter((i) => i.tipo === 'aviso').length;
  const motivos = falhas.map((i) => i.motivo ?? i.titulo);
  let rodape: string;
  if (!falhas.length) {
    rodape = avisos
      ? `Tudo conferido, com ${avisos === 1 ? '1 ponto' : `${avisos} pontos`} a confirmar com a contabilidade.`
      : 'Tudo conferido. A vaga vai para Pessoas › Candidatos e entra na pré-entrevista do WhatsApp.';
  } else if (e.escala === '12x36' && falhas.some((i) => i.codigo === 'acordo_12x36')) {
    rodape = 'Sem convenção ou acordo coletivo, a 12x36 não é publicada.';
  } else {
    rodape = falhas.length === 1 ? 'Uma regra não passa: corrija para publicar.' : `${falhas.length} regras não passam: corrija para publicar.`;
  }

  return {
    itens,
    contas: { trabalho: textoTrabalho, linhas },
    publicavel: falhas.length === 0,
    motivos,
    rodape,
    divisor,
    horaCentavos,
    pisoCentavos,
    semanaHoras,
  };
}

// Regras trabalhistas da escala — funções PURAS, as mesmas no servidor e na tela.
// O servidor usa backend/src/common/regras-escala.ts; a tela usa a CÓPIA frontend/src/lib/regras-escala.ts
// só para a prévia do "Gerar escala" (o servidor é a fonte da verdade). Os dois arquivos são IGUAIS: o
// `npm run check:escala` do frontend compara os dois e roda os mesmos casos. Mudou um, copie para o outro.
// Fontes: CLT, arts. 59, 59-A, 66, 67, 71 e 386; Emenda Constitucional 141/2026; Portaria MTE 2.041/2026
// (texto compilado em 11/12/2026), arts. 2º, 3º, 4º, 5º, 8º, 12 e 16; Lei 10.101/2000, art. 6º.

export type Violacao = { regra: string; nivel: 'bloqueio' | 'aviso'; msg: string };

export type TurnoInfo = {
  horaInicio: string;
  horaFim: string;
  pausaInicio?: string | null;
  pausaFim?: string | null;
};
// Um dia de trabalho de uma pessoa (a mesma data pode vir duas vezes: dois turnos no dia).
export type DiaDeTrabalho = { data: string; turno: TurnoInfo };

// ===== Horas =====

// "HH:MM" | "HH:MM:SS" → minutos desde 00:00.
function toMin(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
}

// Duração de um turno em horas decimais (cruza a meia-noite se fim <= início).
export function horasEntre(inicio: string, fim: string): number {
  let d = toMin(fim) - toMin(inicio);
  if (d <= 0) d += 24 * 60;
  return d / 60;
}

// Duração da pausa em horas (0 se não definida).
export function pausaHoras(ini?: string | null, fim?: string | null): number {
  if (!ini || !fim) return 0;
  let d = toMin(fim) - toMin(ini);
  if (d < 0) d += 24 * 60;
  return d / 60;
}

// Horas TRABALHADAS do turno: o horário inteiro menos a pausa — o intervalo não conta na jornada
// (CLT, art. 71, § 2º). É o que se soma na semana, o que escolhe o intervalo mínimo e o que se compara
// com o teto do dia.
export function horasTrabalhadas(t: TurnoInfo): number {
  return Math.max(0, horasEntre(t.horaInicio, t.horaFim) - pausaHoras(t.pausaInicio, t.pausaFim));
}

// 8.4 → "8h24"; 42 → "42h"; 7.333… → "7h20".
export function formatarHoras(horas: number): string {
  const total = Math.round(horas * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
}

// Intervalo intrajornada mínimo (horas) pelas horas de TRABALHO (art. 71: mais de 6 horas → 1 hora;
// mais de 4 → 15 minutos; o intervalo não conta na duração, § 2º).
export function intervaloMinimoHoras(horasDeTrabalho: number): number {
  if (horasDeTrabalho > 6) return 1;
  if (horasDeTrabalho > 4) return 0.25;
  return 0;
}

// ===== Datas (texto AAAA-MM-DD; as contas em UTC só para andar no calendário, sem fuso) =====

// Dia válido no formato da escala. Data fora do formato (campo vazio na tela, ano de 5 dígitos) não entra
// nas contas: as funções de período devolvem nada em vez de quebrar ou girar sem fim.
// O dia tem de EXISTIR: o `Date.parse` sozinho aceita "2027-02-30" (vira 02/03), e o banco recusava no `::date` com 500
// (a fabricação da etiqueta, o piso da contratação). A data lida tem de voltar igual ao texto.
export function ehDia(iso: unknown): iso is string {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const t = Date.parse(`${iso}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === iso;
}
function somarDias(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// Dia da semana (0 = domingo … 6 = sábado).
function diaSemana(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}
export function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}
// Segunda-feira da semana da data. A semana vai de segunda a domingo (Portaria MTE 2.041/2026, art. 12, § 4º).
export function segundaDaSemana(iso: string): string {
  const dow = diaSemana(iso);
  return somarDias(iso, dow === 0 ? -6 : 1 - dow);
}
// "2026-12" → 31.
function diasNoMes(mes: string): number {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
}
function proximoMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
}
// "2026-12-21" → "21/12"; dataLonga → "21/12/2026".
function dataCurta(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}
function dataLonga(iso: string): string {
  return `${dataCurta(iso)}/${iso.slice(0, 4)}`;
}
const MESES = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];
// "2026-12" → "Dezembro de 2026".
function nomeDoMes(mes: string): string {
  const nome = MESES[Number(mes.slice(5, 7)) - 1];
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${mes.slice(0, 4)}`;
}
// Travas das contas por período: nenhuma volta passa disso, venha a data que vier.
const MAX_SEMANAS = 260; // ~5 anos
const MAX_MESES = 60;

// ===== A regra da semana, pela data =====
// Emenda Constitucional 141/2026 e Portaria MTE 2.041/2026, art. 16: de 16/12/2026 a 15/12/2027, até 42
// horas e 2 dias de repouso por semana (cada um de 24 horas seguidas); a partir de 16/12/2027, até 40 horas
// e os mesmos 2 dias. Até 15/12/2026, 44 horas e 1 repouso. As DATAS moram só aqui (e na cópia da tela): o
// STF julga as ações contra a emenda até 15/12/2026 — se a data mudar, muda aqui (os textos usam as
// constantes abaixo, nunca a data escrita à mão).
export const INICIO_42H = '2026-12-16';
export const INICIO_40H = '2027-12-16';
// "16/12/2026" e "15/12/2026" (o último dia das 44 horas) — para os textos da tela e do servidor.
export const DATA_INICIO_42H = dataLonga(INICIO_42H);
export const DATA_FIM_44H = dataLonga(somarDias(INICIO_42H, -1));

export type RegraDaSemana = { horasSemana: number; folgasSemana: number; desde: string | null };

export function regraDaSemana(dataISO: string): RegraDaSemana {
  if (dataISO >= INICIO_40H) return { horasSemana: 40, folgasSemana: 2, desde: INICIO_40H };
  if (dataISO >= INICIO_42H) return { horasSemana: 42, folgasSemana: 2, desde: INICIO_42H };
  return { horasSemana: 44, folgasSemana: 1, desde: null };
}

// "42 horas por semana desde 16/12/2026" / "44 horas por semana".
function textoDaRegra(r: RegraDaSemana): string {
  return `${r.horasSemana} horas por semana${r.desde ? ` desde ${dataLonga(r.desde)}` : ''}`;
}

// O limite de UMA semana (segunda a domingo), dia a dia: cada dia vale a sua regra (art. 13, § 5º: as horas
// a partir de 16/12/2026 seguem o limite de cada período). Na semana da mudança (14 a 20/12/2026) dá 42h34;
// nas outras, o limite da regra. As folgas pedidas na semana da mudança são as da regra nova (2).
export function limiteDaSemana(seg: string): { horas: number; folgas: number; texto: string } {
  const regras = Array.from({ length: 7 }, (_, i) => regraDaSemana(somarDias(seg, i)));
  const horas = regras.reduce((s, r) => s + r.horasSemana, 0) / 7;
  const folgas = Math.ceil(regras.reduce((s, r) => s + r.folgasSemana, 0) / 7 - 1e-9);
  const primeira = regras[0];
  const ultima = regras[6];
  // "A semana da mudança" só quando a regra do fim da semana começou DENTRO dela (tem data de início).
  const mudou = primeira.horasSemana !== ultima.horasSemana && ultima.desde !== null;
  const texto = !mudou
    ? `O limite é ${textoDaRegra(ultima)}`
    : `Na semana da mudança, o limite é ${formatarHoras(horas)} (${primeira.horasSemana} horas por semana até ` +
      `${dataLonga(somarDias(ultima.desde as string, -1))} e ${ultima.horasSemana} desde ${dataLonga(ultima.desde as string)}, dia a dia)`;
  return { horas, folgas, texto };
}

// O limite de horas do mês-calendário, dia a dia (art. 3º): Σ horas da semana de cada dia ÷ 7.
// Dezembro de 2026: 15 dias × 44 ÷ 7 + 16 dias × 42 ÷ 7 = 190h17.
export function limiteDoMes(mes: string): number {
  let soma = 0;
  const n = diasNoMes(mes);
  for (let d = 1; d <= n; d++) soma += regraDaSemana(`${mes}-${String(d).padStart(2, '0')}`).horasSemana;
  return soma / 7;
}

// "16/12/2027" — o dia em que a semana cai para 40 horas (para os textos, nunca a data escrita à mão).
export const DATA_INICIO_40H = dataLonga(INICIO_40H);

// ===== A hora do salário do mês, pelo divisor da data (CI-4 do plano da contratação) =====
// O divisor é a jornada da semana × 5 (as horas da semana ÷ 6 dias × 30 dias): 220 com 44 horas (até 15/12/2026),
// 210 com 42 horas (desde 16/12/2026) e 200 com 40 horas (desde 16/12/2027). Vale a data em que o salário vale.
export function divisorDaHora(dataISO: string): number {
  return regraDaSemana(dataISO).horasSemana * 5;
}

// A hora de um salário do mês pelo divisor da data, em reais, arredondada a centavo UMA vez (o salário em centavos ÷
// o divisor): R$ 2.100,00 ÷ 210 = R$ 10,00; R$ 1.637,21 ÷ 210 = R$ 7,80. null para salário ou data que não servem.
export function horaPeloDivisor(salarioMes: number, dataISO: string): number | null {
  if (typeof salarioMes !== 'number' || !Number.isFinite(salarioMes) || salarioMes <= 0 || !ehDia(dataISO)) return null;
  return Math.round(Math.round(salarioMes * 100) / divisorDaHora(dataISO)) / 100;
}

// ===== Tipos de escala =====

// Os tipos que o cadastro e a geração aceitam.
export const TIPOS_DE_ESCALA: string[] = ['5x2', '6x1', '5x1', '12x36', '4x3', 'horista', 'outro'];

// 6x1 (1 folga fixa por semana) e 5x1 (1 folga a cada 6 dias) não dão as 2 folgas por semana. Nem com
// convenção ou acordo coletivo elas fecham a conta: no regime compensado, o mês precisa de folgas iguais ao
// dobro dos dias do mês dividido por 7, arredondado para cima, e a folga vem em até 6 dias de trabalho
// (Portaria MTE 2.041/2026, art. 4º, §§ 3º e 4º) — a 6x1 dá 4 ou 5 folgas no mês. Só valem até 15/12/2026.
export const TIPOS_DE_UMA_FOLGA: string[] = ['6x1', '5x1'];

export function tipoValeNaData(jornadaTipo: string, dataISO: string): boolean {
  return !TIPOS_DE_UMA_FOLGA.includes(jornadaTipo) || regraDaSemana(dataISO).folgasSemana < 2;
}

// Por que o tipo não vale mais (a recusa do servidor, a nota da tela e a resposta ao Mister). A frase da 12x36 é a
// orientação do Ministério do Trabalho: "A escala 12x36 deve estar prevista em convenção ou acordo coletivo"
// (gov.br, perguntas frequentes da escala 5x2, "Como ficam os plantões 12x36?").
export function motivoDoTipoQueNaoVale(jornadaTipo: string): string {
  return (
    `A escala ${jornadaTipo} não vale a partir de ${DATA_INICIO_42H}: são 2 folgas por semana ` +
    '(Emenda Constitucional 141/2026), e nem com convenção ou acordo coletivo ela fecha as folgas do mês. ' +
    'Use a 5x2, a 4x3 ou a 12x36 (esta, o Ministério do Trabalho orienta prever em convenção ou acordo coletivo).'
  );
}

// Folgas mínimas no mês quando a convenção compensa as folgas dentro do mês (Portaria MTE 2.041/2026, art.
// 4º, § 4º): o dobro dos dias do mês dividido por 7, arredondado para cima — 9 em 29, 30 e 31 dias; 8 em 28.
export function folgasMinimasNoMes(diasDoMes: number): number {
  return Math.ceil((2 * diasDoMes) / 7);
}

// ===== O teto do dia =====
// Jornada MÁXIMA por dia do tipo de escala, na data — base do aviso de carga horária. Compara as horas
// TRABALHADAS (sem a pausa), menos na 12x36, em que o teto é o turno inteiro de 12 horas (CLT, art. 59-A).
// null = sem teto pelo tipo (horista, outro, e a 6x1/5x1 depois de 15/12/2026 — que ganha o aviso do tipo):
// a semana ainda é conferida.
//  - 5x2: as horas da semana ÷ 5 → 8h48 (44 h), 8h24 (42 h — a decisão do STF de 12/11/2026 aceita as 5
//    jornadas de até 8h24 sem hora extra) e 8 h (40 h);
//  - 6x1 e 5x1 (só até 15/12/2026): ÷ 6 → 7h20 (44 h);
//  - 4x3: 10 h — com compensação, nunca mais de 10 horas no dia (CLT, art. 59, § 2º);
//  - 12x36: 12 h.
export function jornadaMaximaHoras(jornadaTipo: string, dataISO: string): number | null {
  const { horasSemana } = regraDaSemana(dataISO);
  switch (jornadaTipo) {
    case '12x36':
      return 12;
    case '4x3':
      return 10;
    case '5x2':
      return horasSemana / 5;
    case '6x1':
    case '5x1':
      return tipoValeNaData(jornadaTipo, dataISO) ? horasSemana / 6 : null;
    default:
      return null;
  }
}

// O que se compara com o teto: o turno inteiro na 12x36; as horas trabalhadas nos outros tipos.
export function horasParaOTeto(jornadaTipo: string, t: TurnoInfo): number {
  return jornadaTipo === '12x36' ? horasEntre(t.horaInicio, t.horaFim) : horasTrabalhadas(t);
}

function explicarTeto(jornadaTipo: string, dataISO: string, teto: number): string {
  if (jornadaTipo === '12x36') return 'na 12x36, o turno vai até 12h';
  if (jornadaTipo === '4x3') return 'na 4x3, o máximo é 10h por dia (com compensação, nunca mais de 10 horas no dia)';
  return `na ${jornadaTipo}, o máximo é ${formatarHoras(teto)} por dia (${textoDaRegra(regraDaSemana(dataISO))})`;
}

// ===== O dia sozinho: o tipo na data, o intervalo (art. 71) e o teto do tipo =====
export function validarDia(jornadaTipo: string | null | undefined, data: string, turno: TurnoInfo): Violacao[] {
  const v: Violacao[] = [];
  const tipo = jornadaTipo ?? '';
  if (!tipoValeNaData(tipo, data)) {
    v.push({ regra: 'tipo_de_escala', nivel: 'aviso', msg: `${motivoDoTipoQueNaoVale(tipo)} Troque o tipo no cadastro da pessoa.` });
  }

  const bruta = horasEntre(turno.horaInicio, turno.horaFim);
  const pausa = pausaHoras(turno.pausaInicio, turno.pausaFim);
  const trabalho = horasTrabalhadas(turno);
  const minimo = intervaloMinimoHoras(trabalho);
  if (bruta > 6 && pausa <= 0) {
    v.push({
      regra: 'intrajornada',
      nivel: 'bloqueio',
      msg: `Jornada de ${formatarHoras(bruta)} sem intervalo — a CLT exige no mínimo 1h.`,
    });
  } else if (pausa + 1e-9 < minimo) {
    v.push({
      regra: 'intrajornada',
      nivel: 'aviso',
      msg: `Intervalo de ${Math.round(pausa * 60)}min abaixo do mínimo (${Math.round(
        minimo * 60,
      )}min) para ${formatarHoras(trabalho)} de trabalho.`,
    });
  }

  const teto = jornadaMaximaHoras(tipo, data);
  const horas = horasParaOTeto(tipo, turno);
  if (teto != null && horas > teto + 0.02) {
    v.push({
      regra: 'carga_horaria',
      nivel: 'aviso',
      msg: `${formatarHoras(horas)} ${tipo === '12x36' ? 'de turno' : 'de trabalho'} por dia: ${explicarTeto(tipo, data, teto)}.`,
    });
  }
  return v;
}

// ===== Entre dois turnos (art. 66: 11 horas entre jornadas; art. 71: intervalo de até 2 horas no dia) =====

// Limites absolutos (ms UTC) de um turno num dia (fim no dia seguinte se cruza).
function limites(dataISO: string, t: TurnoInfo): { ini: number; fim: number } {
  const base = Date.parse(`${dataISO}T00:00:00Z`);
  const ini = base + toMin(t.horaInicio) * 60000;
  let fim = base + toMin(t.horaFim) * 60000;
  if (fim <= ini) fim += 24 * 3600 * 1000;
  return { ini, fim };
}

// Dois turnos em dias VIZINHOS: o descanso entre jornadas, que precisa de 11 horas (art. 66), e cruzar a meia-noite
// por cima do outro é a pessoa em dois turnos ao mesmo tempo. Os dois barram. null = nada a dizer. A frase cita o
// dia de `b` (o OUTRO turno — numa alocação, o que já está na escala e conflita).
function entreDias(a: DiaDeTrabalho, b: DiaDeTrabalho): Violacao | null {
  if (Math.abs(diasEntre(a.data, b.data)) !== 1) return null;
  const la = limites(a.data, a.turno);
  const lb = limites(b.data, b.turno);
  const [antes, depois] = la.ini <= lb.ini ? [la, lb] : [lb, la];
  const horas = (depois.ini - antes.fim) / 3600000;
  if (horas < 0) {
    return { regra: 'sobreposicao', nivel: 'bloqueio', msg: `Turnos que se cruzam com o do dia ${dataCurta(b.data)}: a pessoa estaria em dois ao mesmo tempo.` };
  }
  if (horas < 11) {
    return { regra: 'interjornada', nivel: 'bloqueio', msg: `Descanso de ${formatarHoras(horas)} entre turnos (dia ${dataCurta(b.data)}) — mínimo 11h.` };
  }
  return null;
}

// Os turnos de UMA data (almoço e jantar, manhã e tarde): com menos de 11 horas entre um e outro, são UMA jornada
// (o vão é intervalo, art. 71); com 11 horas ou mais, são duas jornadas (art. 66) e não se somam. Numa jornada:
//  - turnos que se cruzam barram (a pessoa em dois ao mesmo tempo);
//  - sem intervalo nenhum e mais de 6 horas de trabalho barra, como o turno único sem pausa;
//  - intervalo menor que o mínimo pelas horas somadas avisa;
//  - vão acima de 2 horas avisa (só com acordo escrito ou convenção coletiva);
//  - as horas da jornada somam contra o teto do dia do tipo.
function conferirODia(jornadaTipo: string, data: string, turnos: TurnoInfo[]): Violacao[] {
  if (turnos.length < 2) return [];
  const dia = dataCurta(data);
  const blocos = turnos.map((t) => ({ t, ...limites(data, t) })).sort((a, b) => a.ini - b.ini);
  for (let i = 0; i + 1 < blocos.length; i++) {
    if (blocos[i + 1].ini < blocos[i].fim) {
      // Com turnos cruzados, as outras contas do dia não fazem sentido: só esta.
      return [{ regra: 'sobreposicao', nivel: 'bloqueio', msg: `Turnos que se cruzam no dia ${dia}: a pessoa estaria em dois ao mesmo tempo.` }];
    }
  }
  const jornadas: (typeof blocos)[] = [];
  for (const b of blocos) {
    const atual = jornadas[jornadas.length - 1];
    if (atual && (b.ini - atual[atual.length - 1].fim) / 3600000 < 11) atual.push(b);
    else jornadas.push([b]);
  }
  const v: Violacao[] = [];
  const teto = jornadaTipo === '12x36' ? null : jornadaMaximaHoras(jornadaTipo, data);
  for (const j of jornadas) {
    if (j.length < 2) continue;
    const trabalho = j.reduce((s, b) => s + horasTrabalhadas(b.t), 0);
    const vaos = j.slice(1).map((b, i) => (b.ini - j[i].fim) / 3600000);
    const maiorIntervalo = Math.max(0, ...vaos, ...j.map((b) => pausaHoras(b.t.pausaInicio, b.t.pausaFim)));
    const minimo = intervaloMinimoHoras(trabalho);
    if (trabalho > 6 && maiorIntervalo <= 0) {
      v.push({
        regra: 'intrajornada',
        nivel: 'bloqueio',
        msg: `Os turnos do dia ${dia} somam ${formatarHoras(trabalho)} de trabalho sem intervalo — a CLT exige no mínimo 1h.`,
      });
    } else if (maiorIntervalo + 1e-9 < minimo) {
      v.push({
        regra: 'intrajornada',
        nivel: 'aviso',
        msg: `Os turnos do dia ${dia} somam ${formatarHoras(trabalho)} de trabalho sem o intervalo mínimo de ${Math.round(minimo * 60)}min (CLT, art. 71).`,
      });
    }
    const longo = Math.max(...vaos);
    if (longo > 2 + 1e-9) {
      v.push({
        regra: 'intervalo_longo',
        nivel: 'aviso',
        msg: `Intervalo de ${formatarHoras(longo)} entre os turnos do dia ${dia}: acima de 2 horas, só com acordo escrito ou convenção coletiva (CLT, art. 71).`,
      });
    }
    if (teto != null && trabalho > teto + 0.02) {
      v.push({
        regra: 'carga_horaria',
        nivel: 'aviso',
        msg: `Dia ${dia}: ${formatarHoras(trabalho)} de trabalho somando os turnos — ${explicarTeto(jornadaTipo, data, teto)}.`,
      });
    }
  }
  return v;
}

// ===== A pessoa no período: a semana, as folgas, os dias seguidos, os domingos, a média do mês =====
// Avisos de UMA pessoa sobre os dias de trabalho dela (`dias`: todos os que se conhecem, perto do trecho).
// Só avisa o que TOCA o trecho [de, ate]: a semana com um dia dele, a sequência que passa por ele. Dia fora
// do que se leu conta como folga — o que falta de leitura só pode esconder um aviso, nunca inventar um.
// `domingoQuinzenal` (padrão falso): a pessoa tem a folga num domingo pelo menos 1 vez a cada 2 semanas (CLT, art. 386 — o
// sinal que a nuvem grava em `colaborador_regra_trabalho` pelo sexo informado; `common/domingo-quinzenal.ts` no servidor).
export function avisosDaPessoa(params: {
  jornadaTipo?: string | null;
  dias: DiaDeTrabalho[];
  de: string;
  ate: string;
  domingoQuinzenal?: boolean;
}): Violacao[] {
  const { de, ate } = params;
  if (!ehDia(de) || !ehDia(ate) || ate < de) return [];
  const tipo = params.jornadaTipo ?? '';
  const horasDoDia = new Map<string, number>();
  const turnosDoDia = new Map<string, TurnoInfo[]>();
  for (const d of params.dias) {
    if (!ehDia(d.data)) continue;
    horasDoDia.set(d.data, (horasDoDia.get(d.data) ?? 0) + horasTrabalhadas(d.turno));
    turnosDoDia.set(d.data, [...(turnosDoDia.get(d.data) ?? []), d.turno]);
  }
  const datas = [...horasDoDia.keys()].sort();
  const toca = (ini: string, fim: string) => ini <= ate && fim >= de;
  const v: Violacao[] = [];

  // 1) A semana (segunda a domingo): horas e folgas, com o limite dia a dia (limiteDaSemana). Na 12x36, as
  //    horas se conferem pela média do mês (item 5), não semana a semana. Semanas com o mesmo limite viram
  //    UM aviso (com a contagem); limites diferentes (antes e depois de 16/12/2026), um aviso para cada.
  const acimaDasHoras = new Map<string, { seg: string; horas: number; n: number }>();
  const poucasFolgas = new Map<number, { seg: string; folgas: number; n: number }>();
  let seg = segundaDaSemana(de);
  for (let volta = 0; ehDia(seg) && ehDia(somarDias(seg, 6)) && seg <= ate && volta < MAX_SEMANAS; volta++, seg = somarDias(seg, 7)) {
    const limite = limiteDaSemana(seg);
    let horas = 0;
    let trabalhados = 0;
    for (let i = 0; i < 7; i++) {
      const h = horasDoDia.get(somarDias(seg, i));
      if (h === undefined) continue;
      horas += h;
      trabalhados++;
    }
    if (tipo !== '12x36' && horas > limite.horas + 0.02) {
      const g = acimaDasHoras.get(limite.texto);
      if (g) g.n++;
      else acimaDasHoras.set(limite.texto, { seg, horas, n: 1 });
    }
    if (7 - trabalhados < limite.folgas) {
      const g = poucasFolgas.get(limite.folgas);
      if (g) g.n++;
      else poucasFolgas.set(limite.folgas, { seg, folgas: 7 - trabalhados, n: 1 });
    }
  }
  for (const [texto, p] of acimaDasHoras) {
    const resto = `${texto}; acima disso é hora extra, a não ser que um acordo de compensação feche a média no mesmo mês.`;
    v.push({
      regra: 'horas_semana',
      nivel: 'aviso',
      msg:
        p.n === 1
          ? `Semana de ${dataCurta(p.seg)}: ${formatarHoras(p.horas)} de trabalho. ${resto}`
          : `${p.n} semanas acima do limite (a primeira, a de ${dataCurta(p.seg)}, com ${formatarHoras(p.horas)} de trabalho). ${resto}`,
    });
  }
  for (const [exigidas, p] of poucasFolgas) {
    const quantas = p.folgas <= 0 ? 'nenhuma folga' : p.folgas === 1 ? '1 folga' : `${p.folgas} folgas`;
    const lei =
      exigidas >= 2
        ? `Desde ${DATA_INICIO_42H} são 2 folgas por semana. Semana com 1 folga só com convenção ou acordo coletivo ` +
          'de trabalho (acordo individual não vale), e o mês tem de fechar ao menos 9 folgas (8 num fevereiro de 28 dias).'
        : 'A lei pede ao menos 1 folga por semana.';
    const varias =
      exigidas >= 2
        ? `${p.n} semanas com menos de 2 folgas (a primeira, a de ${dataCurta(p.seg)}, com ${quantas}).`
        : `${p.n} semanas sem folga (a primeira, a de ${dataCurta(p.seg)}).`;
    v.push({
      regra: 'folgas',
      nivel: 'aviso',
      msg: p.n === 1 ? `Semana de ${dataCurta(p.seg)}: ${quantas}. ${lei}` : `${varias} ${lei}`,
    });
  }

  // 2) O repouso de verdade: cada repouso semanal é de 24 horas seguidas, e as 11 horas entre os turnos ficam
  //    além delas (Portaria MTE 2.041/2026, art. 4º, caput e § 2º). Entre o fim do último turno antes dos dias sem
  //    turno e o começo do primeiro depois, pedem-se 24 horas por repouso que a semana dá — no máximo 1 até
  //    15/12/2026 e 2 depois — mais as 11: 35h (1 repouso) ou 59h (2). Dia sem turno além dos repousos (a folga
  //    a mais da 4x3, as férias) não pede 24 horas.
  const curtas: { ini: string; fim: string; horas: number; minimo: number }[] = [];
  for (let i = 0; i + 1 < datas.length; i++) {
    const a = datas[i];
    const b = datas[i + 1];
    const k = diasEntre(a, b) - 1;
    if (k < 1 || !toca(a, b)) continue;
    const fim = Math.max(...(turnosDoDia.get(a) ?? []).map((t) => limites(a, t).fim));
    const ini = Math.min(...(turnosDoDia.get(b) ?? []).map((t) => limites(b, t).ini));
    const horas = (ini - fim) / 3600000;
    const repousos = Math.min(k, regraDaSemana(somarDias(a, 1)).folgasSemana);
    const minimo = 24 * repousos + 11;
    if (horas + 1e-9 < minimo) curtas.push({ ini: somarDias(a, 1), fim: somarDias(b, -1), horas: Math.max(0, horas), minimo });
  }
  if (curtas.length) {
    const p = curtas[0];
    const qual = p.ini === p.fim ? `de ${dataCurta(p.ini)}` : `de ${dataCurta(p.ini)} a ${dataCurta(p.fim)}`;
    const regra = 'Cada repouso semanal é de 24 horas seguidas, além das 11 horas entre os turnos.';
    v.push({
      regra: 'folga_curta',
      nivel: 'aviso',
      msg:
        curtas.length === 1
          ? `Folga ${qual} com ${formatarHoras(p.horas)} de descanso entre os turnos — o mínimo é ${formatarHoras(p.minimo)}. ${regra}`
          : `${curtas.length} folgas mais curtas que o mínimo (a primeira, ${qual}, com ${formatarHoras(p.horas)} de ` +
            `descanso; o mínimo era ${formatarHoras(p.minimo)}). ${regra}`,
    });
  }

  // 3) Dias seguidos: a folga vem em até 6 dias de trabalho (CLT, art. 67; Portaria MTE 2.041/2026,
  //    art. 4º, § 3º).
  const seguidos: { ini: string; fim: string; n: number }[] = [];
  let ini = '';
  let fim = '';
  let n = 0;
  const fecharSeguidos = () => {
    if (n >= 7 && toca(ini, fim)) seguidos.push({ ini, fim, n });
  };
  for (const d of datas) {
    if (n && somarDias(fim, 1) === d) {
      fim = d;
      n++;
      continue;
    }
    fecharSeguidos();
    ini = d;
    fim = d;
    n = 1;
  }
  fecharSeguidos();
  if (seguidos.length) {
    const p = seguidos[0];
    const mais = seguidos.length - 1;
    v.push({
      regra: 'dias_seguidos',
      nivel: 'aviso',
      msg:
        `${p.n} dias seguidos sem folga (de ${dataCurta(p.ini)} a ${dataCurta(p.fim)}). A folga tem de vir em até 6 ` +
        `dias de trabalho.${mais ? ` E mais ${mais} ${mais === 1 ? 'vez' : 'vezes'} no período.` : ''}`,
    });
  }

  // 4) Domingos: no comércio, a folga cai no domingo pelo menos 1 vez a cada 3 semanas (Lei 10.101/2000, art.
  //    6º; Portaria MTE 2.041/2026, art. 5º, § 4º): avisa a 3ª semana seguida, antes de a pessoa passar o mês inteiro sem
  //    domingo. Para as empregadas, a cada 2 (CLT, art. 386; Portaria, art. 5º, § 3º): com `domingoQuinzenal`, avisa já o 2º
  //    domingo seguido. Sem o sinal (o sexo não informado no cadastro), a regra do comércio — a frase lembra a das mulheres.
  const quinzenal = params.domingoQuinzenal === true;
  const minimoDeDomingos = quinzenal ? 2 : 3;
  const domingos: { ini: string; fim: string; n: number }[] = [];
  let dIni = '';
  let dFim = '';
  let dN = 0;
  let dToca = false;
  const fecharDomingos = () => {
    if (dN >= minimoDeDomingos && dToca) domingos.push({ ini: dIni, fim: dFim, n: dN });
  };
  for (const d of datas) {
    if (diaSemana(d) !== 0) continue;
    const tocaAqui = d >= de && d <= ate;
    if (dN && somarDias(dFim, 7) === d) {
      dFim = d;
      dN++;
      dToca = dToca || tocaAqui;
      continue;
    }
    fecharDomingos();
    dIni = d;
    dFim = d;
    dN = 1;
    dToca = tocaAqui;
  }
  fecharDomingos();
  if (domingos.length) {
    const p = domingos[0];
    const quais =
      p.n === 2
        ? `${dataCurta(p.ini)} e ${dataCurta(p.fim)}`
        : p.n === 3
          ? `${dataCurta(p.ini)}, ${dataCurta(somarDias(p.ini, 7))} e ${dataCurta(p.fim)}`
          : `de ${dataCurta(p.ini)} a ${dataCurta(p.fim)}`;
    const mais = domingos.length - 1;
    const lei = quinzenal
      ? 'Para as empregadas, a folga cai num domingo pelo menos 1 vez a cada 2 semanas (CLT, art. 386; Portaria ' +
        '2.041/2026, art. 5º, § 3º).'
      : 'No comércio, a folga cai num domingo pelo menos 1 vez a cada 3 semanas (para as mulheres, a cada 2).';
    v.push({
      regra: 'domingo',
      nivel: 'aviso',
      msg: `${p.n} domingos seguidos sem folga (${quais}). ${lei}${mais ? ` E mais ${mais} ${mais === 1 ? 'vez' : 'vezes'} no período.` : ''}`,
    });
  }

  // 5) 12x36: a média do mês-calendário (Portaria MTE 2.041/2026, arts. 3º e 8º), com o limite do mês dia a dia
  //    (limiteDoMes): 190h17 em dezembro de 2026.
  if (tipo === '12x36') {
    const acima: { mes: string; horas: number; limite: number }[] = [];
    let mes = de.slice(0, 7);
    for (let volta = 0; mes <= ate.slice(0, 7) && volta < MAX_MESES; volta++, mes = proximoMes(mes)) {
      const limite = limiteDoMes(mes);
      let horas = 0;
      for (const [d, h] of horasDoDia) if (d.startsWith(mes)) horas += h;
      if (horas > limite + 0.02) acima.push({ mes, horas, limite });
    }
    if (acima.length) {
      const p = acima[0];
      const mais = acima.length - 1;
      v.push({
        regra: 'media_do_mes',
        nivel: 'aviso',
        msg:
          `${nomeDoMes(p.mes)}: ${formatarHoras(p.horas)} de trabalho na 12x36, acima do limite do mês ` +
          `(${formatarHoras(p.limite)}, a média das horas da semana de cada dia). A convenção ou o acordo coletivo ` +
          `diz como compensar ou pagar as horas a mais.${mais ? ` E mais ${mais} ${mais === 1 ? 'mês' : 'meses'}.` : ''}`,
      });
    }
  }
  return v;
}

// ===== Os sinais da admissão (frente 2 da contratação, mig 582) =====
// A nuvem grava em `colaborador_regra_trabalho` (desce à loja): `menor18` — a pessoa tem menos de 18 anos pela data de
// nascimento que veio no link da admissão (a loja recebe só a marca, nunca a data) — e `admissaoPendente` — a admissão pelo
// Regem ainda não terminou (falta o contrato assinado, o ASO "apto" ou o recibo do eSocial).
export const MSG_MENOR_NOITE =
  'Menor de 18: o turno passa das 22h. A lei proíbe trabalho noturno, das 22h às 5h, antes dos 18 ' +
  '(Constituição Federal, art. 7º, XXXIII; CLT, art. 404).';
export const MSG_ADMISSAO_PENDENTE = 'Ainda em admissão: a lista do que falta está em Pessoas › Contratação › Admissões.';

// O turno toca a noite (22h às 5h)? Qualquer parte dele: o que passa da meia-noite, o que começa antes das 5h e o que
// termina depois das 22h. A saída igual ou antes da entrada passa da meia-noite (as noites que um turno de até 24 h pode
// tocar: a de antes, 0h–5h; a do dia, 22h–5h; e a do dia seguinte). Horário que não se lê: não presume (falso).
export function turnoTocaANoite(t: Pick<TurnoInfo, 'horaInicio' | 'horaFim'>): boolean {
  const ler = (h: string): number | null => {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(h ?? ''));
    if (!m) return null;
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    return hh <= 23 && mm <= 59 ? hh * 60 + mm : null;
  };
  const ini = ler(t.horaInicio);
  let fim = ler(t.horaFim);
  if (ini === null || fim === null) return false;
  if (fim <= ini) fim += 1440;
  for (const [a, b] of [
    [-120, 300],
    [1320, 1740],
    [2760, 3180],
  ])
    if (ini < b && fim > a) return true;
  return false;
}

// ===== Os dias de uma pessoa: o que se cria ou muda (`novos`) com o que ela já tem (`outras`) =====
// A conferência inteira, numa passada só (custo pela quantidade de dias, não pelo quadrado): cada dia novo sozinho
// (o tipo, o intervalo e o teto), a jornada da data de cada dia novo com os outros turnos da mesma data, o descanso
// de 11 horas com os dias vizinhos, e a pessoa no período (avisosDaPessoa). A mesma regra repetida em vários dias
// vira UM aviso com a contagem. Bloqueio continua bloqueio — quem chama decide se barra (a alocação avulsa, a troca
// de pessoa e a troca de horário barram; a geração só avisa). `domingoQuinzenal`: o sinal da pessoa (avisosDaPessoa).
// `menor18` e `admissaoPendente` (os sinais da admissão, padrão falso): o menor não entra em turno que toca as 22h às 5h
// e quem está em admissão não entra em turno nenhum — os dois barram (a geração os devolve como aviso).
export function conferirDias(params: {
  jornadaTipo?: string | null;
  novos: DiaDeTrabalho[];
  outras: DiaDeTrabalho[];
  de: string;
  ate: string;
  domingoQuinzenal?: boolean;
  menor18?: boolean;
  admissaoPendente?: boolean;
}): Violacao[] {
  const { de, ate } = params;
  if (!ehDia(de) || !ehDia(ate) || ate < de) return [];
  const tipo = params.jornadaTipo ?? '';
  const novos = params.novos.filter((d) => ehDia(d.data));
  const outras = params.outras.filter((d) => ehDia(d.data));
  const porDia = new Map<string, { d: DiaDeTrabalho; novo: boolean }[]>();
  for (const d of novos) porDia.set(d.data, [...(porDia.get(d.data) ?? []), { d, novo: true }]);
  for (const d of outras) porDia.set(d.data, [...(porDia.get(d.data) ?? []), { d, novo: false }]);

  const v: Violacao[] = [];
  // 0) Os sinais da admissão: uma frase cada, por mais dias que o pedido tenha.
  if (params.admissaoPendente === true && novos.length) {
    v.push({ regra: 'admissao_pendente', nivel: 'bloqueio', msg: MSG_ADMISSAO_PENDENTE });
  }
  if (params.menor18 === true && novos.some((n) => turnoTocaANoite(n.turno))) {
    v.push({ regra: 'menor_noite', nivel: 'bloqueio', msg: MSG_MENOR_NOITE });
  }
  // 1) Cada dia novo sozinho. Frases iguais uma vez só (o teto muda de texto com a regra da data).
  const frases = new Set<string>();
  for (const n of novos) {
    for (const x of validarDia(tipo, n.data, n.turno)) {
      if (frases.has(x.msg)) continue;
      frases.add(x.msg);
      v.push(x);
    }
  }
  // 2) e 3) A jornada da data com os outros turnos dela e o descanso com os dias vizinhos (cada par uma vez).
  const porRegra = new Map<string, { x: Violacao; n: number }>();
  const juntar = (x: Violacao) => {
    const chave = `${x.nivel}|${x.regra}`;
    const g = porRegra.get(chave);
    if (g) g.n++;
    else porRegra.set(chave, { x, n: 1 });
  };
  for (const data of new Set(novos.map((n) => n.data))) {
    const doDia = porDia.get(data) ?? [];
    if (doDia.length >= 2) for (const x of conferirODia(tipo, data, doDia.map((z) => z.d.turno))) juntar(x);
  }
  for (const n of novos) {
    for (const vizinho of [somarDias(n.data, -1), somarDias(n.data, 1)]) {
      for (const o of porDia.get(vizinho) ?? []) {
        if (o.novo && o.d.data < n.data) continue; // o par de dois dias novos conta uma vez (pelo mais cedo)
        const x = entreDias(n, o.d);
        if (x) juntar(x);
      }
    }
  }
  for (const { x, n } of porRegra.values()) {
    v.push(n === 1 ? x : { ...x, msg: `${x.msg} E mais ${n - 1} ${n - 1 === 1 ? 'vez' : 'vezes'} no período.` });
  }
  // 4) A pessoa no período: a semana, os repousos, os dias seguidos, os domingos, a média do mês.
  v.push(...avisosDaPessoa({ jornadaTipo: tipo, dias: [...novos, ...outras], de, ate, domingoQuinzenal: params.domingoQuinzenal }));
  return v;
}

// ===== Uma alocação (criar ou trocar a pessoa) =====
// Valida a alocação de UM colaborador num dia, com as OUTRAS alocações dele perto da data (`outras`, sem a
// que se cria ou altera). Bloqueio = ilegal (o serviço recusa); aviso = volta na resposta. `domingoQuinzenal`: o sinal da
// pessoa (avisosDaPessoa). `menor18` e `admissaoPendente`: os sinais da admissão (conferirDias).
export function validarAlocacao(params: {
  jornadaTipo?: string | null;
  data: string;
  turno: TurnoInfo;
  outras: DiaDeTrabalho[];
  domingoQuinzenal?: boolean;
  menor18?: boolean;
  admissaoPendente?: boolean;
}): Violacao[] {
  const { jornadaTipo, data, turno, outras, domingoQuinzenal, menor18, admissaoPendente } = params;
  if (!ehDia(data)) return validarDia(jornadaTipo, data, turno);
  const v = conferirDias({
    jornadaTipo,
    novos: [{ data, turno }],
    outras,
    de: data,
    ate: data,
    domingoQuinzenal,
    menor18,
    admissaoPendente,
  });

  // --- O padrão do tipo (aviso): 5x2 = 5 dias, 4x3 = 4 dias na semana — quando a lei não avisou já ---
  const seg = segundaDaSemana(data);
  const dom = somarDias(seg, 6);
  const naSemana = new Set<string>([data]);
  for (const o of outras) if (o.data >= seg && o.data <= dom) naSemana.add(o.data);
  const jaAvisouFolgas = v.some((x) => x.regra === 'folgas');
  if (jornadaTipo === '5x2' && naSemana.size > 5 && !jaAvisouFolgas) {
    v.push({
      regra: 'folgas',
      nivel: 'aviso',
      msg: `5x2 exige 2 folgas semanais — já são ${naSemana.size} dias de trabalho nesta semana.`,
    });
  } else if (jornadaTipo === '4x3' && naSemana.size > 4 && !jaAvisouFolgas) {
    v.push({
      regra: 'folgas',
      nivel: 'aviso',
      msg: `4x3 prevê 4 dias de trabalho — já são ${naSemana.size} nesta semana.`,
    });
  }
  return v;
}

export function bloqueios(vs: Violacao[]): Violacao[] {
  return vs.filter((x) => x.nivel === 'bloqueio');
}

// ===== Geração recorrente da escala =====

// Minutos desde 00:00 → "HH:MM" (envolve em 24h se passar da meia-noite).
function fromMin(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// Escalas por CICLO (a folga "anda" sozinha, não cabe em dia fixo): 12x36 (dia sim/não) e 5x1 (5 dias de
// trabalho e 1 de folga; só até 15/12/2026). As que somam 7 (5x2, 6x1, 4x3) são POR DIA DA SEMANA — quem
// monta escolhe os dias de folga.
const CICLOS: Record<string, { on: number; off: number }> = {
  '12x36': { on: 1, off: 1 }, // 12h trabalho / 36h descanso = 1 dia sim, 1 não
  '5x1': { on: 5, off: 1 }, // 5 dias / 1 folga (revezamento, 6 dias)
};

// Precisa perguntar dias de folga no "Gerar escala"? Só os tipos por dia da semana.
export function precisaPerguntarFolga(jornadaTipo: string): boolean {
  return !CICLOS[jornadaTipo];
}

// Nº EXATO de folgas semanais do tipo (o padrão dele). Vale para os tipos por dia da semana (soma 7):
// 5x2 = 2, 6x1 = 1 (só até 15/12/2026), 4x3 = 3. null = ciclo/livre — horista e outro escolhem; menos
// folgas que a lei pede viram aviso (avisosDaPessoa), como na decisão de que os avisos não barram.
export function folgasSemanais(jornadaTipo: string): number | null {
  if (jornadaTipo === '5x2') return 2;
  if (jornadaTipo === '6x1') return 1;
  if (jornadaTipo === '4x3') return 3;
  return null;
}

// O período mais longo que a geração aceita (~2 anos): o servidor recusa o maior, a tela não oferece.
export const MAX_DIAS_GERACAO = 800;

export type RegraGeracao = {
  jornadaTipo: string;
  dataInicio: string; // YYYY-MM-DD (data-base do ciclo / 1º dia)
  dataFim: string; // YYYY-MM-DD (inclusive)
  folgasSemana?: number[]; // 0..6 — dias de folga (tipos por dia da semana)
  feriados?: string[]; // datas a PULAR quando "fechar nos feriados"
};

// Expande a regra nas DATAS de trabalho (YYYY-MM-DD). Puro e determinístico.
export function gerarDiasTrabalho(regra: RegraGeracao): string[] {
  const { jornadaTipo, dataInicio, dataFim } = regra;
  if (!ehDia(dataInicio) || !ehDia(dataFim) || dataFim < dataInicio) return [];
  const feriados = new Set(regra.feriados ?? []);
  const folgaDow = new Set(regra.folgasSemana ?? []);
  const ciclo = CICLOS[jornadaTipo];
  const dias: string[] = [];
  let dia = dataInicio;
  let guarda = 0;
  while (ehDia(dia) && dia <= dataFim && guarda++ < MAX_DIAS_GERACAO) {
    let trabalha: boolean;
    if (ciclo) {
      const periodo = ciclo.on + ciclo.off;
      const pos = ((diasEntre(dataInicio, dia) % periodo) + periodo) % periodo;
      trabalha = pos < ciclo.on;
    } else {
      trabalha = !folgaDow.has(diaSemana(dia));
    }
    if (trabalha && !feriados.has(dia)) dias.push(dia);
    dia = somarDias(dia, 1);
  }
  return dias;
}

// Avisos da geração recorrente (não barram: a escala sai e os avisos voltam na resposta): a conferência única
// (conferirDias) dos dias que a geração GRAVOU (`dias`), com o que a pessoa JÁ tem na escala (`outras`). O que seria
// bloqueio numa alocação avulsa volta como aviso. `domingoQuinzenal`, `menor18` e `admissaoPendente`: os sinais da pessoa
// (avisosDaPessoa e conferirDias) — o servidor lê de `colaborador_regra_trabalho`; a tela, da rota `escala/regras-das-pessoas`
// (a mesma regra dos dois lados).
export function avisosDaGeracao(params: {
  jornadaTipo: string;
  turno: TurnoInfo;
  dias: string[];
  outras: DiaDeTrabalho[];
  de: string;
  ate: string;
  domingoQuinzenal?: boolean;
  menor18?: boolean;
  admissaoPendente?: boolean;
}): Violacao[] {
  const { jornadaTipo, turno, de, ate, domingoQuinzenal, menor18, admissaoPendente } = params;
  return conferirDias({
    jornadaTipo,
    novos: params.dias.map((data) => ({ data, turno })),
    outras: params.outras,
    de,
    ate,
    domingoQuinzenal,
    menor18,
    admissaoPendente,
  }).map((x) => ({ ...x, nivel: 'aviso' as const }));
}

// Pausa (intervalo intrajornada) SUGERIDA pela CLT, centralizada no meio da
// jornada. Jornada ≤ 4h → sem pausa; 4–6h → 15min; > 6h → 1h. Editável depois.
export function pausaSugerida(
  entrada: string,
  saida: string,
): { pausaInicio: string | null; pausaFim: string | null } {
  const jornadaMin = Math.round(horasEntre(entrada, saida) * 60);
  const durMin = Math.round(intervaloMinimoHoras(jornadaMin / 60) * 60);
  if (durMin <= 0) return { pausaInicio: null, pausaFim: null };
  const iniMin = toMin(entrada) + Math.round(jornadaMin / 2 - durMin / 2);
  return { pausaInicio: fromMin(iniMin), pausaFim: fromMin(iniMin + durMin) };
}

import type { DiaDiferente } from './achado';

// O HORÁRIO DA SEMANA da loja contra o do iFood. O iFood quebra à meia-noite o turno que vira o dia (19:00–23:59 e 00:00–02:00): os dois
// lados viram minutos da semana, os pedaços que se encostam se juntam, e só então se compara. Funções puras.

const DIA = 1440;
const SEMANA = 7 * DIA;
/** O iFood fecha 23:59 onde a loja escreve 00:00. */
const FOLGA_MIN = 1;
const DIAS_DO_IFOOD = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export const nomeDoDia = (dia: number): string => DIAS[dia];

/** Do minuto da semana em que abre ao em que fecha; o fim passa de `SEMANA` quando o sábado vira o domingo. */
type Faixa = { de: number; ate: number };

const HORA = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/;
const minutosDe = (h: unknown): number | null => {
  const m = HORA.exec(String(h ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const relogio = (min: number): string => {
  const m = ((min % DIA) + DIA) % DIA;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

function juntar(faixas: Faixa[]): Faixa[] {
  const juntas: Faixa[] = [];
  for (const f of [...faixas].sort((a, b) => a.de - b.de || a.ate - b.ate)) {
    const ultima = juntas[juntas.length - 1];
    if (ultima && f.de <= ultima.ate + FOLGA_MIN) ultima.ate = Math.max(ultima.ate, f.ate);
    else juntas.push({ ...f });
  }
  // O sábado que vira o domingo: o pedaço do começo da semana é o resto do último.
  const [primeira] = juntas;
  const ultima = juntas[juntas.length - 1];
  if (juntas.length > 1 && primeira.de <= FOLGA_MIN && ultima.ate >= SEMANA - FOLGA_MIN) {
    ultima.ate = Math.max(ultima.ate, primeira.ate + SEMANA);
    juntas.shift();
  }
  return juntas;
}

/** A semana do cadastro (`cardapio_config.horarios`). Nulo: a loja não tem horário cadastrado, e não há o que comparar. */
export function semanaDaLoja(horarios: unknown): Faixa[] | null {
  if (!Array.isArray(horarios) || !horarios.length) return null;
  const faixas = horarios.flatMap((h): Faixa[] => {
    const [abre, fecha, dia] = [minutosDe(h?.abre), minutosDe(h?.fecha), Number(h?.dia)];
    if (h?.ativo === false || abre === null || fecha === null || !Number.isInteger(dia) || dia < 0 || dia > 6) return [];
    const de = dia * DIA + abre;
    return [{ de, ate: dia * DIA + fecha + (fecha <= abre ? DIA : 0) }];
  });
  return juntar(faixas);
}

/** Os turnos do iFood (`loja_horarios_ler`: o dia em inglês, o começo e a duração em minutos). Nulo: a resposta não é a do contrato. */
export function semanaDoIfood(lido: unknown): Faixa[] | null {
  const turnos = (lido as { shifts?: unknown } | null)?.shifts;
  if (!Array.isArray(turnos)) return null;
  const faixas: Faixa[] = [];
  for (const t of turnos) {
    const [dia, inicio, duracao] = [DIAS_DO_IFOOD.indexOf(String(t?.dia ?? t?.dayOfWeek ?? '')), minutosDe(t?.inicio ?? t?.start), Number(t?.duracao ?? t?.duration)];
    // Um turno que não se entende deixa a leitura inteira sem valor: comparar só o resto acusaria uma diferença que não existe.
    if (dia < 0 || inicio === null || !Number.isFinite(duracao) || duracao <= 0 || duracao > DIA) return null;
    faixas.push({ de: dia * DIA + inicio, ate: dia * DIA + inicio + duracao });
  }
  return juntar(faixas);
}

const doDia = (faixas: readonly Faixa[], dia: number): Faixa[] => faixas.filter((f) => Math.floor(f.de / DIA) === dia);
const perto = (a: number, b: number): boolean => Math.abs(a - b) <= FOLGA_MIN;
const iguais = (a: readonly Faixa[], b: readonly Faixa[]): boolean => a.length === b.length && a.every((f, i) => perto(f.de, b[i].de) && perto(f.ate, b[i].ate));
const emPalavras = (faixas: readonly Faixa[]): string | null =>
  faixas.length ? faixas.map((f) => (f.ate - f.de >= DIA - FOLGA_MIN ? 'o dia inteiro' : `${relogio(f.de)} às ${relogio(f.ate)}`)).join(' e ') : null;

export function quantoTempo(min: number): string {
  const [h, m] = [Math.floor(min / 60), min % 60];
  const horas = h ? `${h} ${h === 1 ? 'hora' : 'horas'}` : '';
  const minutos = m ? `${m} ${m === 1 ? 'minuto' : 'minutos'}` : '';
  return horas && minutos ? `${horas} e ${minutos}` : horas || minutos;
}

export type Comparado = { igual: true } | { igual: false; frase: string; dias: DiaDiferente[] };

/** A diferença em uma frase, do lado do aplicativo ("Fecha 30 minutos depois da loja"), e a faixa de cada dia que não bate. */
export function compararHorarios(loja: readonly Faixa[], app: readonly Faixa[]): Comparado {
  const dias: (DiaDiferente & { daLoja: Faixa[]; doApp: Faixa[] })[] = [];
  for (let dia = 0; dia < 7; dia++) {
    const [daLoja, doApp] = [doDia(loja, dia), doDia(app, dia)];
    if (!iguais(daLoja, doApp)) dias.push({ dia, loja: emPalavras(daLoja), app: emPalavras(doApp), daLoja, doApp });
  }
  if (!dias.length) return { igual: true };

  const pontas = dias.map(({ daLoja: [l, ...outrasDaLoja], doApp: [a, ...outrasDoApp] }) =>
    l && a && !outrasDaLoja.length && !outrasDoApp.length ? { abre: a.de - l.de, fecha: a.ate - l.ate } : null,
  );
  const [p] = pontas;
  const todas = !!p && pontas.every((x) => x && perto(x.abre, p.abre) && perto(x.fecha, p.fecha));
  const quanto = (d: number): string => `${quantoTempo(Math.abs(d))} ${d > 0 ? 'depois' : 'antes'} da loja`;
  let frase: string;
  if (todas && perto(p.abre, 0)) frase = `Fecha ${quanto(p.fecha)}`;
  else if (todas && perto(p.fecha, 0)) frase = `Abre ${quanto(p.abre)}`;
  else if (dias.every((d) => !d.app)) frase = dias.length === 1 ? `Não abre ${noDia(dias[0].dia)}` : `Não abre em ${dias.length} dias em que a loja abre`;
  else if (dias.every((d) => !d.loja)) frase = dias.length === 1 ? `Abre ${noDia(dias[0].dia)}, e a loja não` : `Abre em ${dias.length} dias em que a loja não abre`;
  else frase = dias.length === 1 ? `O horário é outro ${noDia(dias[0].dia)}` : `O horário é outro em ${dias.length} dias`;
  return { igual: false, frase, dias: dias.map(({ dia, loja: l, app: a }) => ({ dia, loja: l, app: a })) };
}

const noDia = (dia: number): string => `${dia === 0 || dia === 6 ? 'no' : 'na'} ${DIAS[dia]}`;

/** "segunda a sábado", "terça e quinta", "todos os dias": os dias que se seguem viram um trecho, com a semana começando na segunda. */
export function diasEmPalavras(dias: readonly number[]): string {
  const ordem = [...new Set(dias)].map((d) => (d + 6) % 7).sort((a, b) => a - b);
  if (ordem.length === 7) return 'todos os dias';
  const trechos: string[] = [];
  for (let i = 0; i < ordem.length; ) {
    let f = i;
    while (f + 1 < ordem.length && ordem[f + 1] === ordem[f] + 1) f++;
    const nome = (o: number): string => DIAS[(o + 1) % 7];
    if (f - i >= 2) trechos.push(`${nome(ordem[i])} a ${nome(ordem[f])}`);
    else for (let k = i; k <= f; k++) trechos.push(nome(ordem[k]));
    i = f + 1;
  }
  return trechos.length < 2 ? trechos.join('') : `${trechos.slice(0, -1).join(', ')} e ${trechos[trechos.length - 1]}`;
}

/** Os dias com a mesma faixa juntos: é a prévia ("11:00 às 23:30", "segunda a sábado"). */
export function faixasIguais(dias: readonly DiaDiferente[], lado: 'loja' | 'app'): { faixa: string; dias: string }[] {
  const por = new Map<string, number[]>();
  for (const d of dias) por.set(d[lado] ?? 'Fechada', [...(por.get(d[lado] ?? 'Fechada') ?? []), d.dia]);
  return [...por].map(([faixa, quais]) => ({ faixa, dias: diasEmPalavras(quais) }));
}

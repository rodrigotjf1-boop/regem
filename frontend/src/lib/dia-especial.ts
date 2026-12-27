// O dia especial do horário na tela (H1b, mig 512): os textos e as regras puras que aparecem em mais de um lugar — a faixa
// do cardápio (`components/loja/cardapio/vitrines.tsx`), o "Para quando?" (`agendado-janelas.tsx`) e a prévia da gaveta em
// Delivery › Configurações › Horários (`components/delivery/dias-especiais.tsx`). Um lugar só para a prévia dizer
// exatamente o que o cliente vai ler (V39). A regra de verdade mora no servidor (`backend/src/common/horario-da-data.ts`);
// as daqui são a mesma conta, e o `npm run check:dias-especiais` compara as duas (V74).

/* eslint-disable @typescript-eslint/no-explicit-any */

// ── datas (sempre texto AAAA-MM-DD, contadas ao meio-dia em UTC: nada de fuso no meio da conta) ──────────────────────
export const NOME_DO_DIA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const NOME_CURTO = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const meioDia = (d: string) => new Date(`${d}T12:00:00Z`);
export const diaDaSemana = (d: string) => meioDia(d).getUTCDay();
export const curto = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
export const porExtenso = (d: string) => `${NOME_DO_DIA[diaDaSemana(d)]}, ${curto(d)}`;
export const minusculo = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
export const dataValida = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(meioDia(v).getTime());
export function somarDias(d: string, n: number): string {
  const x = meioDia(d);
  x.setUTCDate(x.getUTCDate() + n);
  const p = (v: number) => String(v).padStart(2, '0');
  return `${x.getUTCFullYear()}-${p(x.getUTCMonth() + 1)}-${p(x.getUTCDate())}`;
}
/** Quantos dias de `de` a `ate`, contando os dois (12/01 a 14/01 = 3). */
export const diasEntre = (de: string, ate: string) => Math.round((meioDia(ate).getTime() - meioDia(de).getTime()) / 86_400_000) + 1;

// ── "mudou": a faixa do topo e a lista de Horários releem quando uma das duas grava ───────────────────────────────
// A faixa (no Shell) e a lista (em Configurações) são peças separadas na mesma tela: responder numa e a outra ficar com o
// feriado velho confunde. Quem grava avisa; quem mostra relê.
export const EVENTO_DIAS_ESPECIAIS = 'regem:dias-especiais-mudou';
export function avisarQueMudou(): void {
  try {
    window.dispatchEvent(new Event(EVENTO_DIAS_ESPECIAIS));
  } catch {
    /* fora do navegador */
  }
}

// ── os textos ────────────────────────────────────────────────────────────────────────────────────────────────────
/** "das 18:00 às 21:00" — com a virada da meia-noite; a mesma frase do servidor (`faixaDeHoras`). */
export const faixaDeHoras = (abre: string, fecha: string) => `das ${abre} às ${fecha}${fecha <= abre ? ' do dia seguinte' : ''}`;

/** "às 18:00" ou "sáb às 18:00": a próxima abertura do servidor ("18:00", "sáb 18:00", "15/01 18:00") no meio da frase. */
export const quandoAbre = (v: string) => (v.includes(' ') ? v.replace(' ', ' às ') : `às ${v}`);

/**
 * "Voltamos sáb às 18:00." a partir da próxima abertura que o servidor manda (`proximaAberturaDaData`: "18:00", "sáb 18:00"
 * ou "15/01 18:00").
 */
export const fraseDaVolta = (volta: string) => `Voltamos ${quandoAbre(volta)}.`;

/** A quem o dia especial vale: a loja toda, só o delivery (a entrega) ou só a retirada (e o consumo no local). */
export type ConjuntoDoDia = 'todos' | 'entrega' | 'retirada';
export type DiaDeHoje = { nome: string; funcionamento: string; abre?: string | null; fecha?: string | null };

/**
 * A faixa do dia de outro horário: o título e a linha de apoio. O dia especial só de um dos dois horários diz qual: "Hoje
 * abrimos das 19:00 às 22:00" num dia especial só do delivery mandava embora quem ia retirar mais tarde (ERR-1981). `retirada`
 * = o dia especial próprio da retirada na mesma data, quando a loja salvou um para cada.
 */
export function textosDoOutroHorario(nome: string, abre: string, fecha: string, conjunto: ConjuntoDoDia = 'todos', retirada: DiaDeHoje | null = null) {
  const faixa = faixaDeHoras(abre, fecha);
  const daRetirada = !retirada ? '' : retirada.funcionamento === 'fechada' ? 'Hoje sem retirada. ' : `A retirada é ${faixaDeHoras(String(retirada.abre), String(retirada.fecha))}. `;
  return {
    titulo: conjunto === 'entrega' ? `Hoje entregamos ${faixa}` : conjunto === 'retirada' ? `Hoje a retirada é ${faixa}` : `Hoje abrimos ${faixa}`,
    texto: `${daRetirada}Horário especial de ${nome}.`,
  };
}

/**
 * A faixa do dia fechado. Com só a entrega (ou só a retirada) fechada, a loja abre para a outra: nada de "Fechado hoje" — diz
 * o que não tem e quando cada uma abre. `voltas` = a próxima abertura de cada tipo, no formato do servidor.
 */
export function textosDoDiaFechado(nome: string, conjunto: ConjuntoDoDia, voltas: { entrega?: string | null; retirada?: string | null }) {
  if (conjunto === 'todos') {
    const volta = voltas.entrega ?? voltas.retirada;
    return { titulo: `Fechado hoje · ${nome}`, texto: volta ? fraseDaVolta(volta) : '' };
  }
  const daEntrega = conjunto === 'entrega';
  const abre = daEntrega ? voltas.retirada : voltas.entrega;
  const volta = daEntrega ? voltas.entrega : voltas.retirada;
  return {
    titulo: `Hoje sem ${conjunto} · ${nome}`,
    texto: [abre && `${daEntrega ? 'A retirada' : 'A entrega'} abre ${quandoAbre(abre)}.`, volta && `A ${conjunto} volta ${quandoAbre(volta)}.`].filter(Boolean).join(' '),
  };
}

// ── as regras ────────────────────────────────────────────────────────────────────────────────────────────────────
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
export type Abertura = { abre: string; fecha: string };

/**
 * As aberturas de um dia pela semana — a mesma conta do `daSemana` do servidor: `ativo` ausente conta como ligado, as duas
 * horas válidas, na ordem da hora de abrir.
 */
function daSemana(semana: readonly any[] | null | undefined, d: string): Abertura[] {
  return (Array.isArray(semana) ? semana : [])
    .filter((x) => x && x.ativo !== false && Number(x.dia) === diaDaSemana(d) && HORA.test(String(x.abre)) && HORA.test(String(x.fecha)))
    .map((x) => ({ abre: String(x.abre), fecha: String(x.fecha) }))
    .sort((a, b) => a.abre.localeCompare(b.abre));
}

/** O horário da semana de um dia: a primeira abertura, ou `null` (fechada nesse dia da semana). */
export const normalDoDia = (semana: readonly any[] | null | undefined, d: string): Abertura | null => daSemana(semana, d)[0] ?? null;

/** As aberturas do dia pela semana, ou o dia inteiro (sem horário cadastrado), como o `aberturasDoDia` do servidor. */
export const aberturasDaSemana = (semana: readonly any[] | null | undefined, d: string): Abertura[] | 'dia_inteiro' =>
  !Array.isArray(semana) || !semana.length ? 'dia_inteiro' : daSemana(semana, d);

// ── os dois horários da loja ─────────────────────────────────────────────────────────────────────────────────────
// Com "Mesmo horário para delivery e retirada" desmarcado, a loja tem um horário para cada um, e o dia especial que vale para os
// dois troca os DOIS. A tela dizia só o normal do delivery: o feriado salvo com o horário dele cortava a retirada, que ia até
// mais tarde, sem ninguém ver (ERR-1980). Estas contas dizem os dois e o que o dia especial encurta.
export type SemanaDaLoja = { horarios?: any[]; horariosRetirada?: any[]; horarioUnico?: boolean };

/** A lista de horários de cada conjunto — a mesma escolha do servidor (`horariosDoTipo`): sem horário separado, a única. */
export const semanaDe = (s: SemanaDaLoja, conjunto: ConjuntoDoDia) => (s.horarioUnico !== false || conjunto !== 'retirada' ? s.horarios : s.horariosRetirada);

const fechado = (a: Abertura[] | 'dia_inteiro') => a !== 'dia_inteiro' && !a.length;
const emTexto = (a: Abertura[] | 'dia_inteiro', semVirada = false) =>
  a === 'dia_inteiro' ? 'o dia inteiro' : a.length ? a.map((x) => (semVirada ? `das ${x.abre} às ${x.fecha}` : faixaDeHoras(x.abre, x.fecha))).join(' e ') : 'fechada';

/**
 * O horário normal de um dia para quem o dia especial vale: um só, ou os dois quando são diferentes ("das 19:00 às 23:00 no
 * delivery e das 19:00 às 01:00 na retirada").
 */
export function textoDoNormal(s: SemanaDaLoja, conjunto: ConjuntoDoDia, d: string): string {
  const entrega = aberturasDaSemana(s.horarios, d);
  const retirada = aberturasDaSemana(semanaDe(s, 'retirada'), d);
  if (conjunto !== 'todos') return emTexto(conjunto === 'retirada' ? retirada : entrega);
  if (emTexto(entrega) === emTexto(retirada)) return emTexto(entrega);
  if (fechado(retirada)) return `${emTexto(entrega, true)} no delivery, sem retirada`;
  if (fechado(entrega)) return `${emTexto(retirada, true)} na retirada, sem delivery`;
  return `${emTexto(entrega, true)} no delivery e ${emTexto(retirada, true)} na retirada`;
}

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
/** O fim da abertura em minutos desde a meia-noite do dia em que ela começa (a que vira a meia-noite passa de 1440). */
const fimDe = (a: Abertura) => (a.fecha <= a.abre ? minutos(a.fecha) + 1440 : minutos(a.fecha));

type Efeito = { encurta: boolean; frase: string };
/** O que um "outro horário" faz com o normal de um dia: a frase do que muda (vazia = nada) e se tira hora de quem compra. */
function efeitoNo(normal: Abertura[] | 'dia_inteiro', e: Abertura): Efeito {
  const doNormal = normal !== 'dia_inteiro' && normal.length === 1 ? normal[0] : null;
  if (doNormal) {
    const [abre, fecha] = [e.abre !== doNormal.abre, e.fecha !== doNormal.fecha];
    const encurta = minutos(e.abre) > minutos(doNormal.abre) || fimDe(e) < fimDe(doNormal);
    if (!abre && !fecha) return { encurta: false, frase: '' };
    if (!abre) return { encurta, frase: `fecha às ${e.fecha} (o normal é ${doNormal.fecha})` };
    if (!fecha) return { encurta, frase: `abre às ${e.abre} (o normal é ${doNormal.abre})` };
  }
  const faixa = `das ${e.abre} às ${e.fecha}`;
  if (fechado(normal)) return { encurta: false, frase: `abre ${faixa} (o normal é não abrir)` };
  const encurta = normal === 'dia_inteiro' || normal.some((a) => minutos(a.abre) < minutos(e.abre) || fimDe(a) > fimDe(e));
  return { encurta, frase: `fica ${faixa} (o normal é ${emTexto(normal, true)})` };
}

/**
 * As horas com que o "outro horário" começa, para cada um: as que a loja já tem cadastradas para aquele dia da semana. Quem não
 * abre nesse dia começa pelas do outro (a pessoa ajusta, ou escolhe "Só o delivery" / "Só a retirada").
 */
export function horasDeSempre(s: SemanaDaLoja, d: string): { entrega: Abertura; retirada: Abertura } {
  const de = (c: 'entrega' | 'retirada') => (dataValida(d) ? normalDoDia(semanaDe(s, c), d) : null);
  const [entrega, retirada] = [de('entrega'), de('retirada')];
  const padrao = { abre: '18:00', fecha: '22:00' };
  return { entrega: entrega ?? retirada ?? padrao, retirada: retirada ?? entrega ?? padrao };
}

export type AvisoDosDoisHorarios = { encurta: ('entrega' | 'retirada')[]; texto: string; dica: string };
/**
 * O aviso da gaveta: a loja tem dois horários e o "outro horário" vale para os dois. Diz o que muda em cada um e, quando o outro
 * fica como sempre, a saída ("Horário normal"). `retirada` = a hora própria dela (26/12/2026: uma para cada na mesma caixa); sem ela,
 * a mesma dos dois. `encurta` = os que perdem hora (o selo da lista). `null` = nada a avisar: um horário só, nada muda, os dois
 * iguais no dia (com uma hora só), ou a pessoa já escolheu um dos dois.
 */
export function avisoDosDoisHorarios(
  s: SemanaDaLoja,
  p: { data: string; dataFim?: string | null; abre?: string | null; fecha?: string | null; conjunto: ConjuntoDoDia; retirada?: { abre: string; fecha: string } | null },
): AvisoDosDoisHorarios | null {
  const especial = { abre: String(p.abre), fecha: String(p.fecha) };
  const daRetirada = p.retirada ?? especial;
  const horas = [especial.abre, especial.fecha, daRetirada.abre, daRetirada.fecha];
  if (s.horarioUnico !== false || p.conjunto !== 'todos' || !dataValida(p.data) || horas.some((h) => !HORA.test(h))) return null;
  const umaParaCada = daRetirada.abre !== especial.abre || daRetirada.fecha !== especial.fecha;
  const fim = p.dataFim && dataValida(p.dataFim) && p.dataFim > p.data ? p.dataFim : p.data;
  const dias: { data: string; iguais: boolean; entrega: Efeito; retirada: Efeito }[] = [];
  for (let d = p.data; d <= fim && dias.length < 62; d = somarDias(d, 1)) {
    const entrega = aberturasDaSemana(s.horarios, d);
    const retirada = aberturasDaSemana(s.horariosRetirada, d);
    dias.push({ data: d, iguais: emTexto(entrega) === emTexto(retirada), entrega: efeitoNo(entrega, especial), retirada: efeitoNo(retirada, daRetirada) });
  }
  const comAviso = dias.filter((x) => (umaParaCada ? !!x.entrega.frase || !!x.retirada.frase : !x.iguais));
  if (!comAviso.length) return null;
  const x = comAviso[0];
  const quando = fim === p.data ? 'Nesse dia' : `${[0, 6].includes(diaDaSemana(x.data)) ? 'No' : 'Na'} ${minusculo(porExtenso(x.data))}`;
  const mais = comAviso.length - 1;
  const oQue = [x.entrega.frase && `o delivery ${x.entrega.frase}`, x.retirada.frase && `a retirada ${x.retirada.frase}`].filter(Boolean).join(', e ');
  const texto = `${quando}, ${oQue}.${mais > 0 ? ` Muda em mais ${mais === 1 ? '1 dia' : `${mais} dias`} do período.` : ''}`;
  const encurta = (['entrega', 'retirada'] as const).filter((c) => x[c].encurta);
  const fica = dias.every((y) => !y.entrega.frase) ? 'O delivery' : dias.every((y) => !y.retirada.frase) ? 'A retirada' : '';
  return { encurta, texto, dica: fica && `${fica} não muda. Se a loja abre como sempre, marque "Horário normal".` };
}

/**
 * A próxima abertura pela semana depois do último dia fechado, no formato do servidor (`proximaAberturaDaData`) visto no
 * primeiro dia fechado: "sáb 18:00" nos próximos 6 dias, "15/01 18:00" mais longe. Olha até 21 dias, como ele; a loja
 * sem horário da semana abre o dia inteiro ("00:00").
 */
export function proximaAberturaDepois(primeiro: string, ultimo: string, semana: readonly any[] | null | undefined): string | null {
  const semHorario = !Array.isArray(semana) || !semana.length;
  for (let d = diasEntre(primeiro, ultimo); d < 21; d++) {
    const data = somarDias(primeiro, d);
    const abre = semHorario ? '00:00' : normalDoDia(semana, data)?.abre;
    if (abre) return d < 7 ? `${NOME_CURTO[diaDaSemana(data)]} ${abre}` : `${curto(data)} ${abre}`;
  }
  return null;
}

export type EspecialDoMenu = { data: string; dataFim: string | null; nome: string; funcionamento: string; abre: string | null; fecha: string | null; conjunto: string };

/**
 * O dia especial que vale num dia para o tipo do pedido — a mesma escolha do servidor (`especiaisDoTipo` +
 * `especialDaData`): os da loja toda e os do tipo; dois cobrindo o dia, o de início mais recente (o servidor recusa os que
 * se cruzam, então é o caso raro). Com o mesmo início (o par que nasce da loja e da nuvem, ERR-640), o primeiro da lista:
 * o servidor manda o alterado por último na frente e a ordenação é estável. Os próximos 30 dias vêm no menu
 * (`diasEspeciais.proximos`).
 */
export function especialDoDia(proximos: unknown, dia: string, tipo: 'entrega' | 'retirada'): EspecialDoMenu | null {
  const lista = (Array.isArray(proximos) ? proximos : []) as EspecialDoMenu[];
  const cobrem = lista.filter((e) => e && (e.conjunto === 'todos' || e.conjunto === tipo) && e.data <= dia && (e.dataFim ?? e.data) >= dia);
  return cobrem.sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : 0))[0] ?? null;
}

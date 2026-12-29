import { somarDias } from './contas-dos-prazos';
import type { DialogoDaAcao } from './dialogos-da-gaveta';
import {
  cedoParaComecar, datasDasFerias, diasEmDobro, diasQueServem, porqueAParteNaoCabe, porqueNao, proximoDiaQueServe, ultimosDias, valorDasFerias, type Impedimentos,
} from './ferias';
import { diasDas, type FeriasEmAberto } from './ferias-em-aberto';
import { datasDasFeriasNaTela, impedimentosDe, type DataDaGaveta, type Tom, type Topo } from './gaveta-do-prazo';
import { feriasDaPessoa, oQueFalta, type LojaDosPrazos, type PessoaDosPrazos } from './linhas-dos-prazos';
import { FERIAS } from './regras-dos-prazos';
import { comMaiuscula, diaBr, diaComSemana, diaCurto, emReais, nomes, ONDE, plural, primeiroNome, SEMANA } from './textos';

// ESCOLHER A DATA das férias: os dias que servem, por que um dia não serve e o que acontece com o escolhido. A tela mostra o que sai daqui, e
// quem grava confere pela MESMA função (V74). Sem banco e sem relógio. Nada é combinado sem a conversa com a pessoa: quem diz é a loja.

/** Até tantos dias à frente se escolhe uma data. Os feriados da loja são lidos até 70 dias depois disso. */
const ATE_QUANDO = 730;
const DIAS_NA_TELA = 6;
/** Umas férias inteiras no caminho escondem no máximo tantos dias que serviriam. */
const OLHA_ATE = 60;

// ─── Quem não tem o que escolher ──────────────────────────────────────────────

export interface SemEscolha {
  titulo: string;
  texto: string;
  onde: { texto: string; rota: string } | null;
}

/** Os jeitos de tirar os dias que faltam: inteiros, ou em partes que a lei aceita. */
export interface JeitoDasFerias {
  dias: number;
  nome: string;
}
const EM_PARTES = [20, 15, 14, 10] as const;
export function jeitosDeTirar(f: Pick<FeriasEmAberto, 'semData' | 'partes'>): JeitoDasFerias[] {
  const combinadas = f.partes.map(diasDas);
  return [f.semData, ...EM_PARTES.filter((n) => n < f.semData)]
    .filter((dias) => porqueAParteNaoCabe(combinadas, dias) === null)
    .map((dias) => {
      const inteiras = combinadas.length ? `Os ${dias} dias que faltam` : `${dias} dias de uma vez`;
      return { dias, nome: dias === f.semData ? inteiras : `${dias} agora e ${f.semData - dias} depois` };
    });
}

/** Por que não há data para escolher agora. Nulo: há. */
export function semEscolha(p: PessoaDosPrazos, loja: LojaDosPrazos): SemEscolha | null {
  const { hoje } = loja;
  const nome = primeiroNome(p.nome);
  const nao = (titulo: string, texto: string, onde: SemEscolha['onde'] = null): SemEscolha => ({ titulo, texto, onde });
  if (p.saiuEm) return nao(`${nome} já saiu`, 'As férias que faltavam entram na conta da rescisão.');
  if (p.contrato === 'intermitente') return nao('Não há data para escolher aqui', 'Quem é intermitente recebe as férias em cada dia trabalhado.');
  const f = feriasDaPessoa(p, hoje);
  if (!f) return nao(`Falta o dia da admissão de ${nome}`, 'Com ele, o Regem conta o período e o limite das férias.');
  if (oQueFalta(p, false, hoje).includes('ultimas_ferias'))
    return nao(`Falta o dia das últimas férias de ${nome}`, 'Sem ele, não dá para saber qual período está em aberto.');
  if (!f.completo) return nao(`${nome} não tem férias para marcar agora`, `Os 12 meses deste período se completam em ${diaComSemana(f.fim, hoje)}.`);
  if (!p.folgas) return nao('Falta a folga na Escala', `Férias não começam na folga nem nos 2 dias antes. Marque a folga de ${nome} na Escala e volte aqui.`, ONDE.escala);
  if (!jeitosDeTirar(f).length)
    return nao(
      `Faltam ${plural(f.semData, 'dia', 'dias')}, e eles não cabem na divisão da lei`,
      `São no máximo ${FERIAS.partes} partes, uma de ${FERIAS.umaDasPartes} dias ou mais, nenhuma menor que ${FERIAS.menorParte}. A contabilidade diz como fechar.`,
    );
  return null;
}

// ─── A escolha ───────────────────────────────────────────────────────────────

export interface QuemEscolhe {
  comValores: boolean;
  ehPresidente: boolean;
  /** Pode mexer nos prazos desta pessoa. */
  mexe: boolean;
}

export interface EscolhaDasFerias {
  f: FeriasEmAberto;
  jeitos: JeitoDasFerias[];
  /** O jeito que está valendo: o pedido, ou o primeiro que cabe. */
  dias: number;
  /** Entre quais dias o campo da data aceita. */
  campo: { min: string; max: string };
  /** O primeiro dia possível e o último para começar: os meses que cabem. O último nunca é antes do primeiro. */
  cabem: { de: string; ate: string };
  servem: Array<{ dia: string; nome: string }>;
  sobreOsDias: string;
  comeca: string | null;
  resultado: Topo;
  datas: DataDaGaveta[];
  emDobro: number;
  /** Quem está olhando pode combinar esta data. */
  pode: boolean;
}

const DIVIDIR = 'Dividir precisa do acordo da pessoa: uma parte de 14 dias ou mais, nenhuma menor que 5.';
/** O que a tela mostra da escolha. Quem chama acrescenta de quem é, quem mais está fora e o diálogo que confirma. */
export const escolhaNaTela = ({ f, jeitos, dias, campo, servem, sobreOsDias, comeca, resultado, datas }: EscolhaDasFerias) => ({
  periodo: { inicio: f.inicio, fim: f.fim, limite: f.limite, semData: f.semData, partes: f.partes.map((m) => ({ dias: diasDas(m), de: m.comeca, ate: m.termina })) },
  jeitos, dias, sobreDividir: jeitos.length > 1 ? DIVIDIR : null, campo, servem, sobreOsDias, comeca, resultado, datas,
});

const juntas = (a: { comeca: string; termina: string }, b: { comeca: string; termina: string }): boolean => a.comeca <= b.termina && b.comeca <= a.termina;

/** Quem chama já conferiu `semEscolha`: há período completo, folga na Escala e ao menos um jeito. */
export function escolherAsFerias(p: PessoaDosPrazos, loja: LojaDosPrazos, dito: { comeca: string | null; dias: number | null }, quem: QuemEscolhe): EscolhaDasFerias {
  const { hoje } = loja;
  const f = feriasDaPessoa(p, hoje)!;
  const i = impedimentosDe(p, loja)!;
  const jeitos = jeitosDeTirar(f);
  const { dias } = jeitos.find((j) => j.dias === dito.dias) ?? jeitos[0];
  const cedo = cedoParaComecar(hoje);
  const campo = { min: cedo, max: somarDias(hoje, ATE_QUANDO) };

  const outras = (comeca: string) => p.naEscala.find((m) => juntas(m, { comeca, termina: somarDias(comeca, dias - 1) }));
  /** O primeiro dia que serve daqui em diante, fora das férias que ela já tem. */
  const proximo = (dia: string): string => {
    let d = proximoDiaQueServe(dia < cedo ? cedo : dia, i);
    for (let m = d && outras(d); d && m; m = d && outras(d)) d = proximoDiaQueServe(somarDias(m.termina, 1), i);
    return d ?? cedo;
  };
  const primeiro = proximo(cedo);
  const ate = ultimosDias(f.limite, dias, i)?.comecar ?? f.limite;
  const servem = diasQueServem(hoje, ate, i, OLHA_ATE + DIAS_NA_TELA).filter((d) => !outras(d)).slice(0, DIAS_NA_TELA);
  const comum = {
    f, jeitos, dias, campo, cabem: { de: primeiro, ate: ate > primeiro ? ate : primeiro },
    servem: servem.map((dia) => ({ dia, nome: `${SEMANA[new Date(`${dia}T12:00:00Z`).getUTCDay()]}, ${diaCurto(dia)}` })),
    sobreOsDias: servem.length
      ? `O papel sai ${FERIAS.papelAntes} dias antes, por isso o primeiro dia possível é ${diaComSemana(servem[0], hoje)}.`
      : `O papel tem de sair ${FERIAS.papelAntes} dias antes. O primeiro dia possível é ${diaComSemana(primeiro, hoje)}, e uma parte já passa do limite.`,
    comeca: dito.comeca,
  };
  const dizer = (tom: Tom, titulo: string, texto: string): EscolhaDasFerias => ({ ...comum, resultado: { tom, titulo, texto }, datas: [], emDobro: 0, pode: false });

  const { comeca } = dito;
  if (!comeca) return dizer('info', 'Escolha o dia', servem.length ? 'Toque em um dos dias que servem.' : 'Nenhum dia cabe no limite. Escolha no calendário quando elas começam.');
  const porque = porqueNao(comeca, i);
  if (porque) return dizer('crit', `${comMaiuscula(diaComSemana(comeca, hoje))}, não pode`, `Nesse dia, ${porque}. O próximo que serve é ${diaComSemana(proximo(comeca), hoje)}.`);
  if (comeca < cedo) return dizer('crit', 'Não dá tempo do aviso', `O papel é entregue ${FERIAS.papelAntes} dias antes. O primeiro dia possível é ${diaComSemana(primeiro, hoje)}.`);
  if (comeca > campo.max) return dizer('crit', 'Esse dia está longe demais', `Escolha um dia até ${diaBr(campo.max)}.`);
  const ja = outras(comeca);
  if (ja)
    return dizer(
      'crit', `${primeiroNome(p.nome)} já tem férias nesses dias`,
      `De ${diaBr(ja.comeca)} a ${diaBr(ja.termina)}, elas já estão na Escala. O próximo dia que serve é ${diaComSemana(proximo(comeca), hoje)}.`,
    );

  const d = datasDasFerias(comeca, dias, loja.feriadosDaCidade);
  const emDobro = diasEmDobro(f.limite, comeca, dias);
  const custa = (n: number): number | null => (quem.comValores && p.salario !== null ? valorDasFerias(p.salario, n) : null);
  const valor = custa(dias) === null ? null : custa(dias)! + custa(emDobro)!;
  const combina = { ...comum, datas: datasDasFeriasNaTela(d, hoje, { valor }), emDobro };
  if (emDobro) {
    const aMais = custa(emDobro) === null ? '' : `: cerca de ${emReais(custa(emDobro)!)} a mais`;
    return {
      ...combina, pode: quem.mexe && quem.ehPresidente,
      resultado: {
        tom: 'warn', titulo: `${plural(emDobro, 'dia passa', 'dias passam')} do limite`,
        texto: `Eles são pagos em dobro${aMais}. O limite ${f.limite < hoje ? 'era' : 'é'} ${diaBr(f.limite)}.${quem.ehPresidente ? '' : ' Com dia em dobro, quem combina é o presidente.'}`,
      },
    };
  }
  const sobra = f.semData - dias;
  const cabemDepois = somarDias(d.termina, sobra) <= f.limite;
  const cabemAntes = somarDias(primeiro, sobra) <= comeca;
  return {
    ...combina, pode: quem.mexe,
    resultado: {
      tom: sobra && !cabemDepois && !cabemAntes ? 'warn' : 'ok', titulo: 'Pode começar neste dia',
      texto: !sobra
        ? `Os ${dias} dias cabem no limite, que é ${diaBr(f.limite)}.`
        : cabemDepois || cabemAntes
          ? `Os outros ${sobra} dias também têm de terminar até ${diaBr(f.limite)}.`
          : `Os outros ${sobra} dias já não cabem inteiros até ${diaBr(f.limite)}: uma parte sai em dobro.`,
    },
  };
}

// ─── Quem mais está fora, e o que vai acontecer ──────────────────────────────

/** Quem mais da loja está de férias nesses dias, quando passa do que a loja escolheu nos ajustes. Avisa antes de marcar, e não impede. */
export function avisoDeFeriasJuntas(comeca: string, dias: number, outras: ReadonlyArray<{ nome: string; comeca: string; termina: string }>, maximo: number): string | null {
  if (!maximo) return null;
  let juntos: string[] = [];
  for (let n = 0; n < dias; n++) {
    const dia = somarDias(comeca, n);
    const nesse = outras.filter((o) => o.comeca <= dia && o.termina >= dia).map((o) => o.nome);
    if (nesse.length > juntos.length) juntos = nesse;
  }
  if (juntos.length < maximo) return null;
  return `Nesses dias, ${nomes(juntos)} também ${juntos.length === 1 ? 'está' : 'estão'} de férias. Nos ajustes, a loja deixa ${plural(maximo, 'pessoa', 'pessoas')} por vez.`;
}

/** Antes de combinar: as datas, o que sai da Escala e quem mais está fora. */
export function dialogoDeCombinar(p: PessoaDosPrazos, loja: LojaDosPrazos, e: EscolhaDasFerias, turnos: number, aviso: string | null): DialogoDaAcao {
  const nome = primeiroNome(p.nome);
  const d = datasDasFerias(e.comeca!, e.dias, loja.feriadosDaCidade);
  const par = (rotulo: string, valor: string): DialogoDaAcao['pares'][number] => ({ nome: rotulo, valor, nota: null });
  return {
    titulo: `Já combinou com ${nome}?`, confirmar: `Combinei com ${nome}`, dia: null,
    pares: [
      par('Primeiro dia', diaComSemana(d.comeca, loja.hoje)), par('Último dia', diaComSemana(d.termina, loja.hoje)), par('Do período', `${diaBr(e.f.inicio)} a ${diaBr(e.f.fim)}`),
      par('Entregar o papel até', diaComSemana(d.papel, loja.hoje)), par('Pagar até', diaComSemana(d.pagar, loja.hoje)),
    ],
    textos: [
      `${nome} sai da Escala nesses dias. ${turnos ? `${plural(turnos, 'turno já marcado fica', 'turnos já marcados ficam')} sem gente.` : 'Ainda não há turno marcado neles.'}`,
      'O papel do aviso fica pronto aqui para imprimir, em duas vias. Depois, avise a contabilidade.',
      ...(aviso ? [aviso] : []),
    ],
  };
}

import { diaDaSemana, feriadosNacionais, pascoa, somarDias } from '../perfil-cliente/calendario-regra';

// O DIA SEM BANCO, para o que a loja paga até um dia: a rescisão, as férias e o salário corrigido.
//
// A agenda de impostos (fase O1) traz esta mesma régua para `perfil-cliente/calendario-regra.ts`, com os MESMOS nomes, os mesmos parâmetros
// e a mesma resposta. Quando ela entrar na `main`, este arquivo inteiro vira uma linha, e ninguém que o usa muda:
//
//   export { anteciparAoBanco, quintoDiaUtil, semBanco } from '../perfil-cliente/calendario-regra';
//
// Fonte: Resolução CMN 4.880/2020, art. 6º (não são dias úteis: sábado, domingo, feriado nacional, segunda e terça de Carnaval e Corpus
// Christi), art. 3º (sem atendimento no último dia útil do ano) e art. 2º, § 1º (a Quarta-feira de Cinzas abre ao meio-dia).

const fimDeSemana = (dia: string): boolean => diaDaSemana(dia) === 0 || diaDaSemana(dia) === 6;
const daPascoa = (ano: number, dias: number): string => somarDias(pascoa(ano), dias);

const guardados = new Map<number, ReadonlySet<string>>();
/** Os dias de semana sem banco de um ano: a conta é sempre a mesma, por isso fica guardada. */
function diasSemBanco(ano: number): ReadonlySet<string> {
  const ja = guardados.get(ano);
  if (ja) return ja;
  const fecha = new Set([...feriadosNacionais(ano).map((f) => f.dia), daPascoa(ano, -48), daPascoa(ano, -47), daPascoa(ano, 60)]);
  let ultimo = `${ano}-12-31`;
  while (fimDeSemana(ultimo) || fecha.has(ultimo)) ultimo = somarDias(ultimo, -1);
  fecha.add(ultimo);
  guardados.set(ano, fecha);
  return fecha;
}

/** O dia não tem banco no país inteiro. */
export const semBanco = (dia: string): boolean => fimDeSemana(dia) || diasSemBanco(Number(dia.slice(0, 4))).has(dia);

const cinzas = (dia: string): boolean => daPascoa(Number(dia.slice(0, 4)), -46) === dia;

/**
 * O último dia com banco ATÉ `dia` (ele mesmo, se tiver). Na dúvida, a data mais cedo: a Quarta-feira de Cinzas e os `feriadosDaCidade`,
 * para o que a loja paga no banco dela, também não servem.
 */
export function anteciparAoBanco(dia: string, feriadosDaCidade: readonly string[] = []): string {
  let d = dia;
  while (semBanco(d) || cinzas(d) || feriadosDaCidade.includes(d)) d = somarDias(d, -1);
  return d;
}

/** O 5º dia útil do mês, o do salário: o sábado conta (CLT, art. 459, § 1º; IN SRT 1/1989); domingo e feriado, inclusive o da cidade, não. */
export function quintoDiaUtil(ano: number, mes: number, feriadosDaCidade: readonly string[] = []): string {
  const feriados = new Set([...feriadosNacionais(ano).map((f) => f.dia), ...feriadosDaCidade]);
  let dia = `${ano}-${String(mes).padStart(2, '0')}-01`;
  for (let conta = 0; ; dia = somarDias(dia, 1)) {
    if (diaDaSemana(dia) !== 0 && !feriados.has(dia)) conta++;
    if (conta === 5) return dia;
  }
}

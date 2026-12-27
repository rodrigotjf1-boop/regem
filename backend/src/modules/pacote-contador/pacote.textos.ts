// AS PALAVRAS DO PACOTE DO CONTADOR que dependem de um dia, de um número ou de uma lista: funções puras. A tela, a página do
// escritório, os arquivos e os e-mails mostram o que sai daqui; ninguém monta a frase de novo (V74).
import { MESES } from '../../common/aniversario';
import { dataNoFuso, horaNoFuso } from '../../common/data';
import { diaCurto, diaDaSemanaDe } from '../../common/horario-da-data';
import { comMaiuscula, nomes } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { diaBr, diaEscrito } from '../governo/governo.textos';

export { comMaiuscula, emReais, ncmComPontos, nomes, type OndeFica } from '../fiscal-conferencia/fiscal-conferencia.textos';
export { daPessoa, deFora, diaBr, diaEscrito, noMeio } from '../governo/governo.textos';
export { horasEscritas } from '../mister/mister-ponto-do-mes';

export const DIAS_DA_SEMANA: readonly string[] = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** "8.403". */
export const milhar = (n: number): string => Math.round(n).toLocaleString('pt-BR');
/** "8.403 autorizadas", "1 autorizada". */
export const quantos = (n: number, um: string, varios: string): string => `${milhar(n)} ${n === 1 ? um : varios}`;

/** "dezembro", de "2026-12" ou de um dia. */
export const mesEscrito = (mes: string): string => MESES[Number(mes.slice(5, 7)) - 1] ?? '';
/** "Dezembro de 2026". */
export const mesComAno = (mes: string): string => `${comMaiuscula(mesEscrito(mes))} de ${mes.slice(0, 4)}`;

/** "segunda, 21/12": um dia do próprio mês do pacote, sem o ano. */
export const diaDoMes = (dia: string): string => `${DIAS_DA_SEMANA[diaDaSemanaDe(dia)]}, ${diaCurto(dia)}`;
/** "terça, 05/01, às 11:21". */
export const quandoFoi = (em: Date, hoje: string): string => `${diaEscrito(dataNoFuso(em), hoje)}, às ${horaNoFuso(em)}`;

/** "30 e 31/12" no mesmo mês, "31/12 e 01/01" em meses diferentes. Lista comprida: os primeiros e "mais N dias". */
export function diasJuntos(dias: readonly string[], ate = 4): string {
  const L = [...new Set(dias)].sort();
  const mostra = L.length > ate ? L.slice(0, ate - 1) : L;
  const umMesSo = new Set(L.map((d) => d.slice(0, 7))).size === 1;
  // No mesmo mês, a barra do mês vai só no último dia escrito.
  const partes = mostra.map((d, i) => (umMesSo && i < mostra.length - 1 ? d.slice(8, 10) : diaCurto(d)));
  return nomes(L.length > ate ? [...partes, `mais ${L.length - mostra.length} dias`] : partes, ate + 1);
}

/** "em sábado, 02/01" quando foi num dia só; "de 02/01 a 03/01" quando foi em mais de um. */
export function emQueDias(dias: readonly string[], hoje: string): string {
  const L = [...new Set(dias)].sort();
  if (L.length < 2) return L.length ? `em ${diaEscrito(L[0], hoje)}` : '';
  const [de, ate] = [L[0], L[L.length - 1]];
  return `de ${diaCurto(de)} a ${ate.slice(0, 4) === hoje.slice(0, 4) ? diaCurto(ate) : diaBr(ate)}`;
}

/** O nome como se fala com a pessoa: "Rita", de "Rita Moraes". */
export const soONome = (nome: string): string => nome.trim().split(/\s+/)[0] ?? '';

/**
 * Como chamar cada pessoa numa frase curta: o primeiro nome; o nome inteiro, quando outra pessoa da lista tem o mesmo primeiro nome.
 */
export function comoChamarCada<P extends { id: string; nome: string }>(pessoas: readonly P[]): (id: string) => string {
  const quantas = new Map<string, Set<string>>();
  const chave = (nome: string): string => soONome(nome).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  for (const p of pessoas) quantas.set(chave(p.nome), (quantas.get(chave(p.nome)) ?? new Set()).add(p.id));
  const porId = new Map(pessoas.map((p) => [p.id, (quantas.get(chave(p.nome))?.size ?? 0) > 1 ? p.nome.trim() : soONome(p.nome)]));
  return (id) => porId.get(id) ?? 'uma pessoa da equipe';
}

/** Os nomes que o Windows guarda para si: uma pasta "con" ou "aux" não abre lá. */
const DO_WINDOWS = /^(con|prn|aux|nul|com\d|lpt\d)$/;

/**
 * O pedaço do nome de cada loja que entra no nome do arquivo ("notas-emitidas-centro.zip") e é a pasta dela no "Baixar tudo": só letras,
 * números e hífen, sem o "loja" da frente. Nada que vire caminho (barra, dois-pontos, ponto) passa. Duas lojas que dariam o mesmo pedaço ganham
 * um número: dois arquivos com o mesmo nome num zip são um só para quem abre.
 */
export function nomesDeArquivo(lojas: readonly { id: string; nome: string }[]): Map<string, string> {
  const usados = new Set<string>();
  const saida = new Map<string, string>();
  for (const l of lojas) {
    const tudo = l.nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const curto = (tudo.replace(/^(loja|unidade|filial)-/, '') || 'loja').slice(0, 40).replace(/-+$/, '');
    const base = DO_WINDOWS.test(curto) ? `loja-${curto}` : curto;
    let nome = base;
    for (let i = 2; usados.has(nome); i++) nome = `${base}-${i}`;
    usados.add(nome);
    saida.set(l.id, nome);
  }
  return saida;
}

/** "31-12", de "2026-12-31": o dia no nome de um arquivo. */
export const diaNoArquivo = (dia: string): string => `${dia.slice(8, 10)}-${dia.slice(5, 7)}`;
/** "dezembro" sem acento, para o nome do arquivo ("vendas-de-marco.xlsx"). */
export const mesNoArquivo = (mes: string): string => mesEscrito(mes).normalize('NFD').replace(/[\u0300-\u036f]/g, '');

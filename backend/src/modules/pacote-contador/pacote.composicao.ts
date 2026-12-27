// O MÊS INTEIRO: junta as partes, diz o que falta, a faixa do alto da tela, o que vai para cada pessoa do escritório e os avisos da página
// dela. Funções puras: a tela, a página e os e-mails leem daqui (V74).
import type {
  Composta, Contexto, Falta, FatosAReceber, FatosBebida, FatosCompra, FatosEmitidas, FatosEquipe, FatosEstoque, FatosExtrato, FatosGorjeta, FatosJornada, FatosPonto, FatosVendas,
  NaoLigada,
} from './pacote.fatos';
import { areceber, bebida, compra, emitidas, estoque, extrato, vendas } from './pacote.fiscal';
import { equipe, gorjeta, jornada, ponto } from './pacote.folha';
import { cuidaDe, PARTE, PARTES, type Cuida, type ParteId } from './pacote.partes';
import { folhaFecha } from './pacote.prazos';
import { aSoma, somar, type ASoma } from './pacote.soma';
import { comMaiuscula, diaEscrito, emQueDias, emReais, mesEscrito, nomes, quantos, type OndeFica } from './pacote.textos';

/** Cada parte: os fatos dela, ou o porquê de ainda não estar ligada. */
export type DaParte<F> = { ligada: true; fatos: F } | ({ ligada: false } & NaoLigada);
export type Fatos = {
  emitidas: DaParte<FatosEmitidas>;
  compra: DaParte<FatosCompra>;
  vendas: DaParte<FatosVendas>;
  bebida: DaParte<FatosBebida>;
  estoque: DaParte<FatosEstoque>;
  areceber: DaParte<FatosAReceber>;
  extrato: DaParte<FatosExtrato>;
  ponto: DaParte<FatosPonto>;
  gorjeta: DaParte<FatosGorjeta & { onde: OndeFica | null }>;
  equipe: DaParte<FatosEquipe>;
  jornada: DaParte<FatosJornada>;
};

const COMPOR: { [P in ParteId]: (f: Extract<Fatos[P], { ligada: true }>['fatos'], c: Contexto) => Composta } = {
  emitidas, compra, vendas, bebida, estoque, areceber, extrato, ponto, equipe, jornada,
  gorjeta: (f, c) => gorjeta(f, c, f.onde),
};

/** A parte que ainda não tem de onde sair: o pacote vai sem ela, e diz isso ao contador. */
const semLigar = (id: ParteId, n: NaoLigada): Composta => ({
  id, ligada: false,
  vai: ['Ainda não ligada', n.porque],
  faltas: [],
  secoes: [{ titulo: 'Ainda não ligada', texto: `${n.porque}. O resto do pacote vai do mesmo jeito, e a página do contador diz que esta parte não foi.`, linhas: [] }],
  arquivos: [],
  acao: n.onde ? { texto: 'Abrir onde se liga', onde: n.onde } : null,
  linhas: [],
});

export function comporParte<P extends ParteId>(id: P, f: Fatos[P], c: Contexto): Composta {
  if (!f.ligada) return semLigar(id, f);
  return (COMPOR[id] as (f: unknown, c: Contexto) => Composta)(f.fatos, c);
}
export const comporMes = (partes: readonly ParteId[], f: Partial<Fatos>, c: Contexto): Composta[] =>
  PARTES.filter((p) => partes.includes(p) && f[p]).map((p) => comporParte(p, f[p] as Fatos[typeof p], c));

/** A soma do alto da tela, dos mesmos fatos das partes. Nula sem as vendas: o gerente não a recebe. */
export function somaDoMes(f: Partial<Fatos>): ASoma | null {
  if (!f.vendas?.ligada) return null;
  const { porLoja, canais } = f.vendas.fatos;
  const nf = f.emitidas?.ligada ? f.emitidas.fatos : null;
  return aSoma({
    venda: somar(porLoja.map((l) => l.venda)), canais, formas: porLoja.flatMap((l) => l.formas), taxaDeServico: porLoja.reduce((s, l) => s + l.taxaDeServico, 0),
    notas: nf && { autorizadas: somar(nf.porLoja.map((l) => l.autorizadas)), semNota: nf.semNota },
  });
}

// ─── O que falta ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** O que falta numa parte, numa linha: a primeira falta e quantas mais. */
export const porque = (faltas: readonly Falta[]): string | null =>
  !faltas.length ? null : faltas.length === 1 ? faltas[0].texto : `${faltas[0].texto}, e mais ${quantos(faltas.length - 1, 'coisa', 'coisas')}`;
/** Quem resolve cada falta: a da parte que a gerência vê é dela; o resto é com o presidente. */
export const daGerencia = (id: ParteId): boolean => PARTE[id].gerente;
export const quantasFaltam = (L: readonly Composta[]): number => L.reduce((s, p) => s + p.faltas.length, 0);
/** "Faltam 4 coisas", "Falta 1 coisa". */
export const faltamCoisas = (n: number): string => `${n === 1 ? 'Falta' : 'Faltam'} ${quantos(n, 'coisa', 'coisas')}`;
/** A lista da faixa: uma linha por parte em que falta alguma coisa. */
export const listaDoQueFalta = (L: readonly Composta[]): { parte: ParteId; nome: string; texto: string }[] =>
  L.filter((p) => p.faltas.length).map((p) => ({ parte: p.id, nome: PARTE[p.id].nome, texto: porque(p.faltas)! }));

export type FaltaDaGerencia = Falta & { parte: ParteId };
/** O que o "Pedir à gerência" leva: só o que é das partes que a gerência vê, loja por loja. */
export const paraAGerencia = (L: readonly Composta[], lojaId: string): FaltaDaGerencia[] =>
  L.filter((p) => daGerencia(p.id)).flatMap((p) => p.faltas.filter((f) => f.lojaId === lojaId).map((f) => ({ ...f, parte: p.id })));

// ─── A faixa do alto ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type Faixa = { tom: 'ok' | 'ouro' | 'aviso' | 'info'; titulo: string; texto: string | null; lista: { parte: ParteId; nome: string; texto: string }[] };

/** Antes de mandar: o que falta ou "está completo". Para o gerente, só a loja dele, e o envio é do presidente. */
export function faixaAntesDeMandar(L: readonly Composta[], c: Pick<Contexto, 'mes' | 'hoje' | 'lojas'>, gerente: boolean): Faixa {
  const n = quantasFaltam(L);
  const loja = nomes(c.lojas.map((l) => l.nome));
  const doMes = mesEscrito(c.mes);
  const semLigar = gerente ? '' : semLigarNaFrase(L);
  if (n) return { tom: 'ouro', titulo: gerente ? `${faltamCoisas(n)} da ${loja}` : `${faltamCoisas(n)} para ${doMes} fechar`, texto: semLigar || null, lista: listaDoQueFalta(L) };
  if (gerente) return { tom: 'ok', titulo: `A ${loja} está em dia`, texto: 'O envio é do presidente.', lista: [] };
  return {
    tom: 'ok', titulo: `${comMaiuscula(doMes)} está completo`, lista: [], texto: ['Confira a soma e mande com o PIN.', folhaNoGoverno(c.mes, c.hoje), semLigar].filter(Boolean).join(' '),
  };
}

/** Até quando o pacote ainda serve para a folha. Passado o dia, não se diz nada. */
export function folhaNoGoverno(mes: string, hoje: string): string {
  const fecha = folhaFecha(mes);
  return fecha >= hoje ? `A folha fecha no governo em ${diaEscrito(fecha, hoje)}.` : '';
}

/** As partes que ainda não têm de onde sair: a tela, o e-mail e a página dizem o mesmo, para ninguém esperar por elas. */
export function semLigarNaFrase(L: readonly Pick<Composta, 'id' | 'ligada'>[]): string {
  const sem = L.filter((p) => !p.ligada).map((p) => p.id);
  return sem.length ? `Ainda não vai pelo Regem: ${partesNaFrase(sem)}.` : '';
}

// ─── Para cada pessoa do escritório ──────────────────────────────────────────────────────────────────────────────────────

/** "notas emitidas, vendas do mês e extrato do banco": as partes de uma pessoa, na confirmação do envio e no e-mail. */
export const partesNaFrase = (partes: readonly ParteId[]): string => nomes(partes.map((p) => PARTE[p].nome.charAt(0).toLowerCase() + PARTE[p].nome.slice(1)), PARTES.length);

/**
 * Os avisos da página do escritório: o que quem recebe precisa saber antes de abrir os arquivos. Só do lado que a pessoa cuida; do
 * afastamento, só as datas.
 */
export function avisosDaPagina(f: Partial<Fatos>, cuida: Cuida, c: Pick<Contexto, 'mes' | 'hoje'>): string[] {
  const L: string[] = [];
  const fatosDe = <P extends ParteId>(id: P): Extract<Fatos[P], { ligada: true }>['fatos'] | null => {
    const x = f[id];
    return cuidaDe(cuida, id) && x?.ligada ? (x.fatos as Extract<Fatos[P], { ligada: true }>['fatos']) : null;
  };
  const nf = fatosDe('emitidas');
  if (nf) {
    const sem = somar(nf.semNota.map((s) => ({ centavos: s.centavos, quantos: s.vendas })));
    if (sem.quantos) L.push(`${quantos(sem.quantos, 'venda ficou', 'vendas ficaram')} sem nota, ${emReais(sem.centavos)}. ${sem.quantos === 1 ? 'Está' : 'Estão'} na relação das notas.`);
  }
  const compras = fatosDe('compra');
  if (compras?.cupons.quantos) L.push(`${quantos(compras.cupons.quantos, 'compra do atacarejo é cupom', 'compras do atacarejo são cupom')}, por foto.`);
  const cont = fatosDe('estoque');
  const dias = cont ? cont.porLoja.flatMap((l) => l.itens.map((i) => i.dia)) : [];
  if (dias.length) L.push(`A contagem foi feita ${emQueDias(dias, c.hoje)}, e já desconta o que entrou e saiu depois da virada.`);
  if (fatosDe('areceber')) L.push('O que não caiu até 31/12 só interessa no regime de caixa.');
  const mudou = fatosDe('equipe');
  for (const m of mudou?.mudancas ?? []) {
    const nome = m.nome.trim().split(/\s+/)[0];
    if (m.tipo === 'afastou') L.push(`${nome}: ${m.texto.charAt(0).toLowerCase()}${m.texto.slice(1)}${m.detalhe ? `. ${m.detalhe}` : ''}. O motivo não passa por aqui.`);
    if (m.tipo === 'saiu') L.push(`${nome}: ${m.texto.charAt(0).toLowerCase()}${m.texto.slice(1)}${m.detalhe ? `. ${m.detalhe}` : ''}.`);
  }
  if (mudou || fatosDe('ponto')) L.push('Empréstimo consignado: confira no portal do governo quem tem.');
  return L;
}

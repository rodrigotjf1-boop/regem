import { horaCurta } from '@/components/convocacao/situacao';
import type { Tom } from '@/components/ui/lista';
import type { SexoDaPessoa } from '@/lib/api-conta-do-dia';
import type { EntregadorNaLista, ItemDaPasta, PastaDoMotofrete, SituacaoDaNfse, Veiculo, VinculoDoEntregador } from '@/lib/api-entregadores';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';

// AS PALAVRAS DAS TELAS DO ENTREGADOR (frente 5 da contratação; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Entregadores"): os nomes, as datas, o km e as poucas frases que a TELA monta com o que o servidor manda. Nenhuma regra mora aqui.

export const NOME_DO_VINCULO: Record<VinculoDoEntregador, string> = {
  intermitente: 'Intermitente',
  mei: 'MEI prestador',
  clt: 'CLT',
  horista: 'Horista',
  diarista: 'Diarista',
  pj: 'Prestador de serviço',
  autonomo: 'Autônomo',
};
/** O vínculo escrito no "Quem leva?" e no relatório (o servidor antigo não manda). */
export const nomeDoVinculo = (v: string | null | undefined): string => NOME_DO_VINCULO[v as VinculoDoEntregador] ?? '';

export const VEICULOS: { v: Veiculo; rotulo: string }[] = [
  { v: 'moto', rotulo: 'Moto' },
  { v: 'bicicleta', rotulo: 'Bicicleta' },
  { v: 'carro', rotulo: 'Carro' },
  { v: 'a_pe', rotulo: 'A pé' },
];
export const nomeDoVeiculo = (v: Veiculo): string => VEICULOS.find((x) => x.v === v)?.rotulo ?? 'Moto';

/** O modelo de pagamento pelo código (o texto do servidor, quando já vem escrito, fica como está). */
const MODELO: Record<string, string> = {
  diaria_taxas: 'Diária + taxa por entrega',
  so_diaria: 'Somente diária',
  so_taxas: 'Somente taxa por entrega',
  so_taxa_fixa: 'Somente valor fixo (por dia)',
  diaria_taxas_fixas: 'Diária + taxa fixa por entrega',
};
export const nomeDoModelo = (m: string): string => MODELO[m] ?? m;

/** O primeiro nome, como a loja chama ("Diego Alves" → "Diego"). */
export const primeiroNome = (nome: string | null | undefined): string => String(nome ?? '').trim().split(/\s+/)[0] || 'este entregador';

/** "o Diego" / "a Ana" / "Elias" (sem o sexo na ficha, o Regem não adivinha). */
export const quem = (nome: string | null | undefined, sexo?: SexoDaPessoa): string =>
  `${sexo === 'F' ? 'a ' : sexo === 'M' ? 'o ' : ''}${primeiroNome(nome)}`;
/** O mesmo, no começo da frase. */
export const quemNoComeco = (nome: string | null | undefined, sexo?: SexoDaPessoa): string => {
  const q = quem(nome, sexo);
  return q.charAt(0).toUpperCase() + q.slice(1);
};

// ── as datas ────────────────────────────────────────────────────────────────────────────────────────────────────────
const DIAS = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const soODia = (dia: string | null | undefined) => String(dia ?? '').slice(0, 10);

/** "2027-01-23" → "23/01". */
export const diaCurto = (dia: string): string => `${soODia(dia).slice(8, 10)}/${soODia(dia).slice(5, 7)}`;
/** "2027-01-23" → "23/01/2027". */
export const diaInteiro = (dia: string): string => `${diaCurto(dia)}/${soODia(dia).slice(0, 4)}`;
const semana = (dia: string): string => DIAS[new Date(`${soODia(dia)}T12:00:00Z`).getUTCDay()] ?? '';
/** "sáb., 23/01". */
export const comASemana = (dia: string): string => `${semana(dia)}, ${diaCurto(dia)}`;
/** "sáb., 23/01/2027". */
export const comASemanaEOAno = (dia: string): string => `${semana(dia)}, ${diaInteiro(dia)}`;
/** "2027-01" → "janeiro". */
export const nomeDoMes = (mes: string): string => MESES[Number(mes.slice(5, 7)) - 1] ?? '';
/** "2027-01" → "janeiro de 2027". */
export const mesEAno = (mes: string): string => `${nomeDoMes(mes)} de ${mes.slice(0, 4)}`;
/** O dia de um instante, no relógio da loja: "18/01/2027". */
export const diaDoInstante = (instante: string): string =>
  /^\d{4}-\d{2}-\d{2}$/.test(instante) ? diaInteiro(instante) : dataHoraNaLoja(instante, { day: '2-digit', month: '2-digit', year: 'numeric' });
/** "18h32", do instante (no relógio da loja) ou da hora já escrita ("18:32"). */
export function horaEscrita(v: string | null | undefined): string {
  if (!v) return '';
  return horaCurta(/^\d{2}:\d{2}/.test(v) ? v.slice(0, 5) : dataHoraNaLoja(v, { hour: '2-digit', minute: '2-digit' }));
}

/** "09/01, 16/01 e 23/01". */
export const listaComE = (itens: string[]): string =>
  itens.length < 2 ? (itens[0] ?? '') : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
export const diasPorExtenso = (dias: string[]): string => listaComE(dias.map(diaCurto));
/** "3 em janeiro: 09/01, 16/01 e 23/01". */
export const diasDoMes = (d: { mes: string; dias: string[] }): string =>
  d.dias.length ? `${d.dias.length} em ${nomeDoMes(d.mes)}: ${diasPorExtenso(d.dias)}` : `nenhum em ${nomeDoMes(d.mes)}`;
/** "sáb., 23/01" ou "18/01 a 24/01". */
export const periodoEscrito = (p: { inicio: string; fim: string }): string =>
  soODia(p.inicio) === soODia(p.fim) ? comASemana(p.inicio) : `${diaCurto(p.inicio)} a ${diaCurto(p.fim)}`;

// ── o km ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** "6,4 km"; abaixo de 100 m, em metros: a saída curta nunca aparece como "0,0 km". */
export const km = (metros: number): string =>
  metros > 0 && metros < 100 ? `${Math.round(metros)} m` : `${(metros / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;
const um = (n: number, singular: string, plural: string) => `${n} ${n === 1 ? singular : plural}`;
export const paradas = (n: number): string => um(n, 'parada', 'paradas');
export const saidas = (n: number): string => um(n, 'saída', 'saídas');
export const entregas = (n: number): string => um(n, 'entrega', 'entregas');

// ── a linha da lista ────────────────────────────────────────────────────────────────────────────────────────────────
const reaisDe = (centavos: number) => (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');

/** "Intermitente · moto · hora de R$ 50,00 e periculosidade de 30%". Sem "Ver valores em R$", sem a hora. */
export function linhaDoVinculo(e: EntregadorNaLista): string {
  if (e.vinculo === 'mei') return 'MEI prestador · reforço · somente taxa por entrega';
  const conta = [
    e.horaDiaCentavos != null ? `hora de ${reaisDe(e.horaDiaCentavos)}` : '',
    e.periculosidadePct > 0 ? `periculosidade de ${e.periculosidadePct}%` : '',
  ].filter(Boolean);
  return [NOME_DO_VINCULO[e.vinculo] ?? e.vinculo, nomeDoVeiculo(e.veiculo).toLowerCase(), conta.join(' e ')].filter(Boolean).join(' · ');
}

/** "Último turno: sáb., 23/01/2027, 18h às 23h · 4 saídas, 24,5 km". */
export function linhaDoUltimoTurno(e: EntregadorNaLista): string {
  if (e.vinculo === 'mei') return 'Fora da Escala e do ponto · aceita ou recusa cada pedido oferecido';
  if (e.kmMedido === false) return 'O km das saídas não é medido: Contratação desligada';
  const t = e.ultimoTurno;
  if (!t) return 'Nenhuma saída medida ainda';
  const horario = t.inicio && t.fim ? `, ${horaEscrita(t.inicio)} às ${horaEscrita(t.fim)}` : '';
  const medida = t.metros != null ? `, ${km(t.metros)}` : '';
  const falta = t.pendentes > 0 ? ` · ${saidas(t.pendentes)} sem o km ainda` : '';
  return `Último turno: ${comASemanaEOAno(t.data)}${horario} · ${saidas(t.saidas)}${medida}${falta}`;
}

// ── a pasta do motofrete ────────────────────────────────────────────────────────────────────────────────────────────
/** O item escrito no selo ("Inspeção vencida"), na falta ("a inspeção da moto") e no que se pede de novo ("a inspeção nova"). */
export const NO_ITEM: Record<ItemDaPasta, { curto: string; vencido: string; nome: string; novo: string; titulo: string }> = {
  idade: { curto: 'Idade', vencido: 'Idade a conferir', nome: 'a idade (21 anos ou mais)', novo: 'a prova da idade', titulo: 'A prova da idade' },
  cnh: { curto: 'CNH', vencido: 'CNH vencida', nome: 'a CNH da moto', novo: 'a CNH nova', titulo: 'A CNH' },
  curso: { curto: 'Curso', vencido: 'Curso vencido', nome: 'o curso especializado', novo: 'o curso novo', titulo: 'O curso especializado' },
  colete: { curto: 'Colete', vencido: 'Colete vencido', nome: 'o colete com faixas refletivas', novo: 'o colete novo', titulo: 'O colete' },
  moto: { curto: 'Autorização da moto', vencido: 'Autorização da moto vencida', nome: 'os itens da moto', novo: 'a autorização nova', titulo: 'A autorização da moto' },
  inspecao: { curto: 'Inspeção', vencido: 'Inspeção vencida', nome: 'a inspeção da moto', novo: 'a inspeção nova', titulo: 'A inspeção da moto' },
};

export type SeloEscrito = { tom: Tom; texto: string };
/** Os selos da pasta: o que já venceu e o que falta, e, sem nada disso, o que vence logo ou "Pasta em dia". */
export function selosDaPasta(p: EntregadorNaLista['pasta'] | Pick<PastaDoMotofrete, 'situacao' | 'itens'>): SeloEscrito[] {
  if (p.situacao === 'nao_se_aplica') return [];
  const vencidos = p.itens.filter((i) => i.situacao === 'vencido');
  const faltam = p.itens.filter((i) => i.situacao === 'falta');
  const selos: SeloEscrito[] = [];
  if (vencidos.length) selos.push({ tom: 'critico', texto: vencidos.length === 1 ? NO_ITEM[vencidos[0].item].vencido : `${vencidos.length} documentos vencidos` });
  if (faltam.length) selos.push({ tom: 'critico', texto: faltam.length === 1 ? `Falta ${NO_ITEM[faltam[0].item].nome}` : `Faltam ${faltam.length} itens na pasta` });
  if (selos.length) return selos;
  const primeiro = p.itens
    .filter((i) => i.situacao === 'vencendo' && i.venceEm)
    .sort((a, b) => String(a.venceEm).localeCompare(String(b.venceEm)))[0];
  if (primeiro?.venceEm) return [{ tom: 'aviso', texto: `${NO_ITEM[primeiro.item].curto} vence em ${diaCurto(primeiro.venceEm)}` }];
  return p.situacao === 'em_dia' ? [{ tom: 'ok', texto: 'Pasta em dia' }] : [{ tom: 'critico', texto: 'Pasta a conferir' }];
}

/** O selo da NFS-e do MEI (do período em aberto). */
export const SELO_DA_NFSE: Record<SituacaoDaNfse, SeloEscrito | null> = {
  nao_se_aplica: null,
  nada_a_pagar: { tom: 'neutro', texto: 'Nada a pagar' },
  falta: { tom: 'aviso', texto: 'Falta a NFS-e' },
  anexada: { tom: 'neutro', texto: 'NFS-e anexada · a pagar' },
};

/** O que a nota anexada não cobre: "Mais 2 entregas depois desta nota, R$ 16,00: ficam para a próxima NFS-e." */
export const depoisDaNota = (d: { entregas: number; centavos: number | null }): string =>
  `Mais ${entregas(d.entregas)} depois desta nota${d.centavos == null ? '' : `, ${reaisDe(d.centavos)}`}: ${d.entregas === 1 ? 'fica' : 'ficam'} para a próxima NFS-e.`;

/** Os selos da linha: no MEI, a nota primeiro e a pasta só quando ela pede algo; nos outros, a pasta. */
export function selosDaLinha(e: EntregadorNaLista): SeloEscrito[] {
  const pasta = selosDaPasta(e.pasta);
  if (e.vinculo !== 'mei') return pasta;
  const nota = SELO_DA_NFSE[e.nfse];
  return [...(nota ? [nota] : []), ...pasta.filter((s) => s.tom !== 'ok')];
}

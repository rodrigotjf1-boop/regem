// O DESEMPENHO DO ATENDENTE VIRTUAL na tela (fase D1; protótipo `mockups/regem-desempenho-atendente.html`, versão 2 APROVADA
// pelo dono em 01/12/2026). Os tipos da resposta de `GET /atendimento/numeros/atendente`, a conferência do "Personalizar" (a
// MESMA do servidor — `lerPeriodoDoAtendente`, V74) e os textos.

export type PeriodoAtalho = '7' | '30' | 'mes' | 'ant';
/** O "Personalizar" (DS-7): o início e o fim na hora da loja, "AAAA-MM-DDTHH:MM". */
export type Personalizado = { de: string; ate: string };
/** O período do personalizado vai até 13 meses (o mesmo teto do servidor). */
export const MAX_DIAS_DO_PERIODO = 400;

export type NegocioDoAtendente = {
  pedidos: { quantos: number; centavos: number };
  mudancas: { total: number; itens: number; troco: number; endereco: number; observacao: number; tipo: number };
  cancelamentos: number;
  funil: { enviadas: number; confirmadas: number; desistiu: number; venceu: number; liberadas: number };
};
export type EquipeDoAtendente = {
  total: number;
  porTipo: { tipo: string; casos: number }[];
  porNivel: { nivel: 1 | 2 | 3 | 4 | 5 | null; casos: number }[];
  pegouEmSegMediana: number | null;
  gerenteAvisado: number;
  porDia: { dia: string; casos: number }[];
};
export type ConversasDoAtendente = {
  conversas: number;
  clientes: number;
  passaram: number;
  comAcao: number;
  porDia: { dia: string; conversas: number; passaram: number }[];
  pico: { diaDaSemana: number; hora: number; conversas: number } | null;
};
export type Desempenho = {
  periodo: { tipo: string; de: string; ate: string };
  conversasSoDe30Dias: boolean;
  negocio: NegocioDoAtendente | null;
  equipe: EquipeDoAtendente | null;
  conversas: ConversasDoAtendente | null;
  respostas: { respondidas: number; falhas: number; segMediana: number | null; seg90: number | null; audiosRecebidos: number; emAudio: number | null } | null;
  carrinhos: { comecados: number; registrados: number; abandonados: number } | null;
  fotos: number | null;
  custo: { usd: number; chamadas: number; origens: string[] } | null;
  /** O papo fora do assunto (mig 575): as despedidas, as mensagens que ficaram sem resposta e em quantas conversas (30 dias). */
  papo: { despedidas: number; caladas: number; conversas: number } | null;
  naoMedido: string[];
};
export type QualLista = 'equipe' | 'mudancas' | 'pedidos';
export type ItemDaLista =
  | { tipo: 'caso'; id: string; cliente: string | null; pedidoNumero: string | null; tipoDoCaso: string; nivel: number | null; criadoEm: string; pegoEm: string | null; status: string; quem: string | null }
  | { tipo: 'mudanca'; id: string; pedidoNumero: string | null; mudanca: unknown; em: string }
  | { tipo: 'cancelamento'; id: string; pedidoNumero: string | null; em: string }
  | { tipo: 'pedido'; id: string; pedidoNumero: string | null; centavos: number; entrega: string | null; pagamento: string | null; em: string; status: string };

/** A resposta do servidor, conferida campo a campo (o que falta vira "não medido", nunca zero — V37). */
export function lerDesempenho(r: any): Desempenho {
  const obj = (v: unknown) => (v && typeof v === 'object' ? (v as any) : null);
  return {
    periodo: { tipo: String(r?.periodo?.tipo ?? ''), de: String(r?.periodo?.de ?? ''), ate: String(r?.periodo?.ate ?? '') },
    conversasSoDe30Dias: !!r?.conversasSoDe30Dias,
    negocio: obj(r?.negocio),
    equipe: obj(r?.equipe),
    conversas: obj(r?.conversas),
    respostas: obj(r?.respostas),
    carrinhos: obj(r?.carrinhos),
    fotos: typeof r?.fotos === 'number' ? r.fotos : null,
    custo: obj(r?.custo),
    papo: obj(r?.papo),
    naoMedido: Array.isArray(r?.naoMedido) ? r.naoMedido.map(String) : [],
  };
}

const DIA_E_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const msDe = (s: string) => Date.parse(`${s}:00Z`);
const valeComoData = (s: string) => DIA_E_HORA.test(s) && Number.isFinite(msDe(s)) && new Date(msDe(s)).toISOString().slice(0, 16) === s;

/**
 * O "Personalizar" pelos quatro campos nativos (dia e hora do início e do fim): a MESMA regra do servidor — os quatro
 * preenchidos, o fim depois do início e até 400 dias. O fim pode ser no dia seguinte (o turno que passa da meia-noite).
 */
export function conferirPersonalizado(c: { iniDia: string; iniHora: string; fimDia: string; fimHora: string }): Personalizado | { erro: string } {
  const de = `${c.iniDia}T${c.iniHora.slice(0, 5)}`;
  const ate = `${c.fimDia}T${c.fimHora.slice(0, 5)}`;
  if (!valeComoData(de) || !valeComoData(ate)) return { erro: 'Escolha o dia e a hora de início e de fim.' };
  const a = msDe(de);
  const b = msDe(ate);
  if (b <= a) return { erro: 'O fim tem de ser depois do início.' };
  if (b - a > MAX_DIAS_DO_PERIODO * 86_400_000) return { erro: `O período vai até ${MAX_DIAS_DO_PERIODO} dias.` };
  return { de, ate };
}

const DIA_CURTO = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const DIA_LONGO = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
/** O dia da semana de "AAAA-MM-DD" (pelo meio-dia em UTC: nenhum fuso vira o dia). */
const diaDaSemana = (dia: string) => new Date(`${dia.slice(0, 10)}T12:00:00Z`).getUTCDay();

/** "dom 29/11, 19:00" de "2026-11-29T19:00". */
export function diaEHora(s: string): string {
  const [dia, hora] = s.split('T');
  return `${DIA_CURTO[diaDaSemana(dia)]} ${dia.slice(8, 10)}/${dia.slice(5, 7)}, ${hora}`;
}

/** "7 h", "1 h 30 min", "45 min", "3 dias e 2 h". */
export function duracao(minutos: number): string {
  const m = Math.max(0, Math.round(minutos));
  const dias = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  if (dias) return `${dias} ${dias === 1 ? 'dia' : 'dias'}${h ? ` e ${h} h` : ''}`;
  if (h) return `${h} h${min ? ` ${min} min` : ''}`;
  return `${min} min`;
}

/** "De dom 29/11, 19:00 até seg 30/11, 02:00 (7 h)." */
export function resumoDoPersonalizado(p: Personalizado): string {
  return `De ${diaEHora(p.de)} até ${diaEHora(p.ate)} (${duracao((msDe(p.ate) - msDe(p.de)) / 60_000)}).`;
}

/** "qua 25" de "2026-11-25". */
export const diaCurto = (dia: string) => `${DIA_CURTO[diaDaSemana(dia)]} ${Number(dia.slice(8, 10))}`;

/** "domingo, entre 20h e 21h". */
export const textoDoPico = (p: { diaDaSemana: number; hora: number }) => `${DIA_LONGO[p.diaDaSemana] ?? '—'}, entre ${p.hora}h e ${(p.hora + 1) % 24}h`;

/** A porcentagem inteira, ou null sem base. */
export const pct = (parte: number, todo: number) => (todo > 0 ? Math.round((parte / todo) * 100) : null);

/** "US$ 4,12"; com `casas` = 3, "US$ 0,010". */
export const usd = (v: number, casas = 2) => `US$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })}`;

/** De quem foi a chave da IA no período (a origem que o medidor grava: "lojista" = a da empresa; "distribuicao" = a incluída). */
export function textoDaChave(origens: string[]): string {
  const propria = origens.includes('lojista');
  const incluida = origens.includes('distribuicao');
  if (propria && incluida) return 'pela chave de IA da empresa e pela IA incluída';
  if (propria) return 'pela chave de IA da empresa';
  if (incluida) return 'pela IA incluída no Regem';
  return 'sem uso de IA no período';
}

/** "2 min 40 s", "1 h 20 min", "45 s"; sem medida, "—" (nunca zero). */
export function tempoDe(seg: number | null | undefined): string {
  if (seg == null || !Number.isFinite(seg)) return '—';
  const s = Math.max(0, Math.round(seg));
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')} min`;
  if (s >= 60) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
  return `${s} s`;
}

/** O nome de cada bloco que o servidor não conseguiu ler (`naoMedido`), para a frase "Não deu para ler agora: …". */
export const NOME_DO_BLOCO: Record<string, string> = {
  negocio: 'os pedidos e as mudanças',
  equipe: 'o que passou à equipe',
  conversas: 'as conversas',
  respostas: 'os tempos de resposta',
  emAudio: 'as respostas em áudio',
  carrinhos: 'os carrinhos',
  fotos: 'as fotos lidas',
  custo: 'o custo da IA',
  papo: 'o papo fora do assunto',
};

const ENTREGA: Record<string, string> = { entrega: 'entrega', delivery: 'entrega', retirada: 'retirada', balcao: 'retirada', mesa: 'mesa' };
const PAGAMENTO: Record<string, string> = { pix: 'Pix', dinheiro: 'dinheiro', cartao: 'cartão', credito: 'cartão de crédito', debito: 'cartão de débito' };
export const textoDaEntrega = (t: string | null) => (t ? ENTREGA[t] ?? t : null);
export const textoDoPagamento = (t: string | null) => (t ? PAGAMENTO[t.toLowerCase()] ?? t : null);

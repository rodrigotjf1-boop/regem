// VENCIMENTOS — as partes que a lista, as gavetas e o diálogo dividem (fase V1; protótipo `mockups/regem-vencimentos.html`).
// As datas são as do PAPEL (dia civil, "aaaa-mm-dd"): a conta de dias é aritmética sobre o calendário, sem relógio — o
// "hoje" vem do servidor, no fuso da loja do papel (V46), e nunca do `new Date()` desta máquina.
import { handleApiError } from '@/lib/api';
import type { SituacaoDoPapel } from '@/lib/api-vencimentos';
import type { Tom } from '@/components/ui/lista';

/** As situações na ordem das fichas que filtram (a do protótipo). */
export const SITUACOES_DA_LISTA: { id: SituacaoDoPapel; rotulo: string; tom?: 'aviso' | 'critico' }[] = [
  { id: 'vencido', rotulo: 'Vencidos', tom: 'critico' },
  { id: 'passou', rotulo: 'Passaram do dia seguro', tom: 'aviso' },
  { id: 'chegando', rotulo: 'Chegando', tom: 'aviso' },
  { id: 'andamento', rotulo: 'Em andamento' },
  { id: 'faltando', rotulo: 'Faltando' },
  { id: 'em_dia', rotulo: 'Em dia' },
];

/** Com o leitor de documentos ligado, mais duas: o papel com algo para conferir e o que ainda não foi lido por inteiro. */
export const SITUACOES_COM_O_LEITOR: typeof SITUACOES_DA_LISTA = [
  { id: 'vencido', rotulo: 'Vencidos', tom: 'critico' },
  { id: 'passou', rotulo: 'Passou do dia seguro', tom: 'aviso' },
  { id: 'chegando', rotulo: 'Chegando', tom: 'aviso' },
  { id: 'para_conferir', rotulo: 'Para conferir', tom: 'aviso' },
  { id: 'andamento', rotulo: 'Em andamento' },
  { id: 'faltando', rotulo: 'Faltando' },
  { id: 'sem_ler', rotulo: 'Ainda sem ler' },
  { id: 'em_dia', rotulo: 'Em dia' },
];

/** O selo de cada situação (um papel). */
export const SELO_DA_SITUACAO: Record<SituacaoDoPapel, { rotulo: string; tom: Tom }> = {
  vencido: { rotulo: 'Vencido', tom: 'critico' },
  passou: { rotulo: 'Passou do dia seguro', tom: 'aviso' },
  chegando: { rotulo: 'Chegando', tom: 'info' },
  andamento: { rotulo: 'Em andamento', tom: 'neutro' },
  faltando: { rotulo: 'Faltando', tom: 'neutro' },
  em_dia: { rotulo: 'Em dia', tom: 'ok' },
  para_conferir: { rotulo: 'Para conferir', tom: 'aviso' },
  sem_ler: { rotulo: 'Ainda sem ler', tom: 'neutro' },
};

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "2027-04-18" → "18/04/2027". Fora do formato, "—". */
export function dataCheia(iso: string | null | undefined): string {
  const m = ISO.exec(String(iso ?? '').slice(0, 10));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}

function diaDoCalendario(iso: string): number {
  const m = ISO.exec(iso.slice(0, 10));
  if (!m) return Number.NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000;
}

/** Quantos dias de `de` até `ate` (negativo = já passou). */
export function diasEntre(de: string, ate: string): number {
  return Math.round(diaDoCalendario(ate) - diaDoCalendario(de));
}

/** O dia `n` dias depois (ou antes, com `n` negativo) — a mesma conta do servidor (`diaSeguro`). */
export function somarDias(iso: string, n: number): string {
  const d = new Date((diaDoCalendario(iso) + n) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** O último dia seguro: o vencimento menos a folga. Sem vencimento, `null`. */
export function ultimoDiaSeguro(venceEm: string | null | undefined, folga: number): string | null {
  if (!venceEm || !ISO.test(venceEm)) return null;
  return somarDias(venceEm, -Math.max(0, folga || 0));
}

/** "faltam 12 dias", "amanhã", "hoje", "passou há 3 dias" — contados do "hoje" da loja. */
export function quantoFalta(iso: string | null | undefined, hoje: string): string {
  if (!iso || !ISO.test(iso) || !ISO.test(hoje)) return '';
  const n = diasEntre(hoje, iso);
  if (n === 0) return 'hoje';
  if (n === 1) return 'amanhã';
  if (n > 1) return `faltam ${n} dias`;
  if (n === -1) return 'passou ontem';
  return `passou há ${-n} dias`;
}

/** O tamanho do arquivo para a pessoa ler. */
export function tamanhoDoArquivo(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
}

/** "R$ 5.284,30". */
export const reais = (v: number): string => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** A mensagem do erro da API, ou a frase de reserva. */
export const mensagemDoErro = (e: unknown, reserva: string): string => handleApiError(e, reserva);

export const ehId = (v: string | null): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
/** O id que o endereço pede para abrir (`/vencimentos?papel=<id>`, o "Ver" do Mister). O que não tem forma de id é ignorado. */
export function idDoEndereco(nome: string): string | null {
  const id = new URLSearchParams(window.location.search).get(nome);
  return ehId(id) ? id : null;
}

/** Os tipos de arquivo que o servidor aceita (a conferência de verdade é pelos bytes, no servidor). */
export const ACEITA_O_ARQUIVO = 'image/jpeg,image/png,image/webp,application/pdf';

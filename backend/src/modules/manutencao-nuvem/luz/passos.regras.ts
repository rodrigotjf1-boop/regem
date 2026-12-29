import { diaDito } from '../../cozinha/cozinha-textos';
import type { EstadoDoCaso, PassoLido, TipoDoPasso } from './casos.leitura';
import { podeConsertar } from './prazos-da-distribuidora';

// O QUE SE ANOTA NUM CASO DE LUZ, E QUANDO CABE (Manutenção, M3). Funções puras: a tela, a gravação e a conversa com o Mister usam as mesmas.
//
// O caso anda pelos dias que a pessoa anota. Por isso o que não cabe é recusado com o motivo: um dia antes da queda ou do pedido faria a conta
// dos prazos sair errada, e a loja consertaria cedo ou tarde demais.

export type CampoDoPasso = 'hora' | 'numero' | 'como' | 'valorCentavos' | 'nota' | 'fotoRef';
interface Forma {
  aceita: readonly CampoDoPasso[];
  pede: readonly CampoDoPasso[];
  /** As opções de `como`. */
  como?: readonly string[];
}
/** O que cada passo leva além do dia: a mesma forma que o banco confere (mig 641). */
export const FORMA_DO_PASSO: Record<TipoDoPasso, Forma> = {
  pedido: { aceita: ['hora', 'numero'], pede: [] },
  protocolo: { aceita: ['numero'], pede: ['numero'] },
  vistoria: { aceita: ['como', 'fotoRef'], pede: ['como'], como: ['com_papel', 'sem_papel'] },
  ninguem_veio: { aceita: [], pede: [] },
  conserto_antes: { aceita: [], pede: [] },
  pediram_papel: { aceita: ['nota'], pede: ['nota'] },
  entreguei_papel: { aceita: [], pede: [] },
  resposta: { aceita: ['como', 'nota', 'fotoRef'], pede: ['como'], como: ['sim', 'nao'] },
  pago: { aceita: ['como', 'valorCentavos'], pede: ['como'], como: ['consertaram', 'trocaram', 'pagaram'] },
  ouvidoria: { aceita: ['numero'], pede: [] },
  aneel: { aceita: ['numero'], pede: [] },
  foto: { aceita: ['como', 'fotoRef'], pede: ['como', 'fotoRef'], como: ['etiqueta', 'visor', 'comida', 'papel', 'outra'] },
  fim: { aceita: ['como'], pede: ['como'], como: ['resolvido', 'desisti', 'engano'] },
};

/** O que decide o fim do caso, ou mexe com dinheiro, é do gerente e do presidente. O resto, de quem está na loja. */
export const SO_QUEM_MUDA: readonly TipoDoPasso[] = ['resposta', 'pago', 'fim'];

export type PassoNoCorpo = { tipo: TipoDoPasso; dia: string } & { [C in CampoDoPasso]?: string | number };
export interface PorQueNao {
  status: 400 | 409;
  code: string;
  texto: string;
}

const PORQUE_PEDE: Record<CampoDoPasso, string> = {
  hora: 'Informe a hora.',
  numero: 'Informe o número.',
  como: 'Escolha uma das opções.',
  valorCentavos: 'Informe o valor.',
  nota: 'Escreva o que eles pediram.',
  fotoRef: 'Mande a foto.',
};

/** O corpo tem a forma deste passo? O campo que ele não leva é recusado, para nada se perder calado. */
export function formaErrada(p: PassoNoCorpo): PorQueNao | null {
  const forma = FORMA_DO_PASSO[p.tipo];
  const veio = (c: CampoDoPasso): boolean => p[c] !== undefined;
  const demais = (Object.keys(PORQUE_PEDE) as CampoDoPasso[]).find((c) => veio(c) && !forma.aceita.includes(c));
  if (demais) return { status: 400, code: 'PASSO_INVALIDO', texto: `${demais}: este passo não leva este campo.` };
  const falta = forma.pede.find((c) => !veio(c));
  if (falta) return { status: 400, code: 'PASSO_INVALIDO', texto: PORQUE_PEDE[falta] };
  if (p.como !== undefined && !forma.como?.includes(String(p.como))) return { status: 400, code: 'PASSO_INVALIDO', texto: `como: ${forma.como?.join(', ')}.` };
  return null;
}

/** Não dependem do pedido à distribuidora. */
const SEM_O_PEDIDO: readonly TipoDoPasso[] = ['pedido', 'conserto_antes', 'foto', 'fim'];
const jaAnotado = (texto: string): PorQueNao => ({ status: 409, code: 'JA_ANOTADO', texto });

/** O papel que é da loja e ainda falta entregar: desde quando. */
export const papelEmAberto = (e: Pick<EstadoDoCaso, 'conta'>): string | null => e.conta.pausas?.find((p) => p.ate === null)?.de ?? null;

/** Por que este passo não cabe agora; nulo = cabe. */
export function porQueNaoCabe(p: PassoNoCorpo, e: EstadoDoCaso, hoje: string): PorQueNao | null {
  const { conta, prazos, ultimo } = e;
  if (p.dia > hoje) return { status: 400, code: 'DIA_NO_FUTURO', texto: 'Escolha um dia que já passou, ou hoje.' };
  if (p.dia < conta.caiu) return { status: 400, code: 'ANTES_DA_QUEDA', texto: `Este dia é antes da queda, que foi em ${diaDito(conta.caiu, hoje)}. Confira.` };
  if ((conta.fim || conta.pago) && p.tipo !== 'foto') return { status: 409, code: 'CASO_ENCERRADO', texto: 'Este caso já acabou. Para continuar, desfaça o último passo.' };
  if (!SEM_O_PEDIDO.includes(p.tipo)) {
    if (!conta.pedido) return { status: 409, code: 'FALTA_O_PEDIDO', texto: 'Anote primeiro o dia do pedido à distribuidora: é dele que os prazos contam.' };
    if (p.dia < conta.pedido) return { status: 400, code: 'ANTES_DO_PEDIDO', texto: `Este dia é antes do pedido, que foi em ${diaDito(conta.pedido, hoje)}. Confira.` };
  }
  const aberto = papelEmAberto(e);
  switch (p.tipo) {
    case 'pedido':
      return conta.pedido ? jaAnotado('O pedido já está anotado. Para mudar o dia, desfaça o último passo.') : null;
    case 'vistoria':
      return conta.vistoria ? jaAnotado(`Já está anotado que vieram olhar em ${diaDito(conta.vistoria, hoje)}.`) : null;
    case 'ninguem_veio':
      if (conta.vistoria) return jaAnotado(`Já está anotado que vieram olhar em ${diaDito(conta.vistoria, hoje)}.`);
      return ultimo('ninguem_veio')?.dia === p.dia ? jaAnotado('Já está anotado que ninguém veio neste dia.') : null;
    case 'conserto_antes':
      if (ultimo('conserto_antes')) return jaAnotado('Já está anotado que a loja vai consertar antes da vistoria.');
      return podeConsertar(conta, prazos, hoje) ? { status: 409, code: 'JA_PODE_CONSERTAR', texto: 'A loja já pode consertar, sem pedir autorização. Não precisa anotar.' } : null;
    case 'pediram_papel':
      return aberto ? jaAnotado(`Já falta entregar um papel desde ${diaDito(aberto, hoje)}. Entregue aquele primeiro.`) : null;
    case 'entreguei_papel':
      if (!aberto) return { status: 409, code: 'NADA_A_ENTREGAR', texto: 'Nenhum papel pedido está em aberto.' };
      return p.dia < aberto ? { status: 400, code: 'ANTES_DO_PAPEL', texto: `Eles pediram o papel em ${diaDito(aberto, hoje)}. Confira o dia da entrega.` } : null;
    case 'resposta':
      // Depois de um "não" pode vir outra resposta: a da Ouvidoria ou a de uma nova análise.
      if (conta.resposta?.disse === 'sim') return jaAnotado('A resposta deles já está anotada.');
      return conta.resposta && p.dia < conta.resposta.dia ? { status: 400, code: 'ANTES_DA_RESPOSTA', texto: `A última resposta é de ${diaDito(conta.resposta.dia, hoje)}. Confira o dia.` } : null;
    default:
      return null;
  }
}

// ───────────────────────────────────────────── como cada um aparece ────────────────────────

const DO_PASSO: Record<TipoDoPasso, string | Record<string, string>> = {
  pedido: 'Pedido à distribuidora',
  protocolo: 'Protocolo',
  vistoria: { com_papel: 'Vieram olhar e deixaram o papel', sem_papel: 'Vieram olhar e não deixaram o papel' },
  ninguem_veio: 'Ninguém veio',
  conserto_antes: 'Conserto antes da vistoria',
  pediram_papel: 'Pediram um papel',
  entreguei_papel: 'Papel entregue',
  resposta: { sim: 'Disseram sim', nao: 'Disseram não' },
  pago: { consertaram: 'Consertaram', trocaram: 'Trocaram', pagaram: 'Pagaram' },
  ouvidoria: 'Reclamação na Ouvidoria',
  aneel: 'Reclamação na ANEEL',
  foto: { etiqueta: 'Foto da etiqueta', visor: 'Foto do visor', comida: 'Foto da comida', papel: 'Foto de um papel', outra: 'Foto' },
  fim: { resolvido: 'Caso encerrado: resolvido', desisti: 'Caso encerrado: a loja desistiu', engano: 'Caso encerrado: foi aberto por engano' },
};

/** "Vieram olhar e deixaram o papel", na história do caso. */
export function tituloDoPasso(p: Pick<PassoLido, 'tipo' | 'como'>): string {
  if (p.tipo === 'desfez') return 'Desfeito';
  const t = DO_PASSO[p.tipo];
  return typeof t === 'string' ? t : (t[p.como ?? ''] ?? 'Anotado');
}

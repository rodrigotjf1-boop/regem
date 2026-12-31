import { algarismosDaBusca, casaPeloNumero } from '@/lib/busca-de-conversa';
import { semAcento } from '@/components/ui/lista';
import {
  ROTULO_DO_TIPO,
  nomeDaOrigem,
  numeroDoPedidoDoCaso,
  origemDoCaso,
  tituloDaConversa,
  tituloDoCaso,
  type CasoDaFila,
  type ConversaAgora,
} from '@/lib/atendimento';
import { NOME_DO_NIVEL, nivelDoCaso, passouDoAlvo, type Nivel } from '@/lib/triagem';

/** O que a região da fila está mostrando (o menu do título). */
export type VistaDaFila = 'fila' | 'conversas' | 'abertura' | 'responsavel' | 'resolvidos';
export type AbaDaFila = 'abertos' | 'comigo' | 'aguardando';

export type FiltrosDaFila = {
  nivel: Nivel | null;
  passou: boolean;
  /** De onde veio o pedido; sem pedido, por onde a pessoa escreveu — o mesmo que a linha mostra. */
  canal: string;
  tipo: string;
  /** O id de quem está com o caso; `-` = ninguém ainda. */
  quem: string;
};
export const SEM_FILTRO: FiltrosDaFila = { nivel: null, passou: false, canal: '', tipo: '', quem: '' };

/** Só o que vale na vista de agora: o nível é da fila aberta, e a conversa sem caso só tem canal. O resto espera a pessoa voltar. */
export function filtrosQueValem(f: FiltrosDaFila, vista: VistaDaFila): FiltrosDaFila {
  if (vista === 'conversas') return { ...SEM_FILTRO, canal: f.canal };
  return vista === 'fila' ? f : { ...f, nivel: null, passou: false };
}

export function passaNoFiltro(c: CasoDaFila, f: FiltrosDaFila, agora: number | null): boolean {
  if (f.nivel && nivelDoCaso(c) !== f.nivel) return false;
  if (f.passou && !(agora !== null && passouDoAlvo(c, agora))) return false;
  if (f.canal && origemDoCaso(c) !== f.canal) return false;
  if (f.tipo && c.tipo !== f.tipo) return false;
  if (f.quem === '-') return !c.responsavelId;
  return !f.quem || c.responsavelId === f.quem;
}

export function passaNaAba(c: CasoDaFila, aba: AbaDaFila, eu: string | null): boolean {
  if (aba === 'comigo') return !!eu && c.responsavelId === eu;
  return aba === 'abertos' || c.situacao === 'aguardando';
}

/** Quem procura "4521" ou "#4521" acha o número da plataforma e o da loja; o telefone casa pelos algarismos. */
export function casoCasaComABusca(c: CasoDaFila, busca: string): boolean {
  const q = semAcento(busca);
  if (!q) return true;
  const texto = `${tituloDoCaso(c)} ${c.telefone ?? ''} ${c.pedidoNumero ?? ''} ${c.pedidoNaPlataforma ?? ''} ${numeroDoPedidoDoCaso(c) ?? ''} ${nomeDaOrigem(origemDoCaso(c))}`;
  return semAcento(texto).includes(q) || casaPeloNumero(c.telefone, algarismosDaBusca(busca));
}

export function conversaCasaComABusca(c: ConversaAgora, busca: string): boolean {
  const q = semAcento(busca);
  return !q || semAcento(`${tituloDaConversa(c)} ${c.telefone ?? ''}`).includes(q) || casaPeloNumero(c.telefone, algarismosDaBusca(busca));
}

export type EtiquetaDoFiltro = { chave: keyof FiltrosDaFila; rotulo: string };
/** Cada filtro ligado, com o nome que a pessoa escolheu — vira etiqueta debaixo da busca. */
export function etiquetasDosFiltros(f: FiltrosDaFila, nomeDe: (id: string) => string): EtiquetaDoFiltro[] {
  const e: EtiquetaDoFiltro[] = [];
  if (f.nivel) e.push({ chave: 'nivel', rotulo: NOME_DO_NIVEL[f.nivel] });
  if (f.passou) e.push({ chave: 'passou', rotulo: 'Passou do alvo' });
  if (f.canal) e.push({ chave: 'canal', rotulo: nomeDaOrigem(f.canal) });
  if (f.tipo) e.push({ chave: 'tipo', rotulo: ROTULO_DO_TIPO[f.tipo] ?? f.tipo });
  if (f.quem) e.push({ chave: 'quem', rotulo: f.quem === '-' ? 'Ninguém ainda' : `Com ${nomeDe(f.quem)}` });
  return e;
}

export const conversasVisiveis = (conversas: ConversaAgora[], busca: string, canal: string) =>
  conversas.filter((c) => (!canal || c.canal === canal) && conversaCasaComABusca(c, busca));


// CLIENTE DA API DO AFASTAMENTO (LD-9; protótipo `mockups/regem-leitor-de-documentos.html`, aba "Exame e atestado"; mig 617): quem, o
// primeiro dia e quantos dias. O papel, a foto e o motivo não têm campo. As datas, a soma dos 60 dias e o que o ponto abona são contas
// do servidor; a tela mostra. Só nuvem: no servidor da loja as rotas não existem.
import { pedir } from './api-vencimentos';

export type QuemDaLoja = { id: string; nome: string; funcao: string | null; loja: string | null };

export type PedidoDeAfastamento = { colaboradorId: string; primeiroDia: string; dias: number };

export type ContaDoAfastamento = PedidoDeAfastamento & {
  nome: string;
  ultimoDia: string;
  volta: string;
  soma60: number;
  passaDe15: boolean;
  titulo: string;
  texto: string;
  ponto: { escalados: string[]; abonar: string[]; jaAbonados: string[]; comMarcacao: string[]; naSecullum: boolean; texto: string };
};
/** `motivo` = por que não dá para anotar (outro afastamento em cima dos mesmos dias). */
export type PreviaDoAfastamento = ContaDoAfastamento & { podeAnotar: boolean; motivo: string | null; jaAnotado: boolean };
export type AfastamentoAnotado = ContaDoAfastamento & { id: string; jaAnotado: boolean; abonados: number; aviso: string };

export type AfastamentoDaLista = PedidoDeAfastamento & {
  id: string;
  nome: string;
  loja: string | null;
  ultimoDia: string;
  volta: string;
  situacao: 'ainda_vai' | 'fora' | 'ja_voltou';
  diasAbonados: number;
  anotadoPor: string | null;
  anotadoEm: string;
};
export type ListaDeAfastamentos = { de: string; ate: string | null; quantos: number; itens: AfastamentoDaLista[] };

/** De quantos dias pode ser um afastamento (o mesmo teto do servidor). */
export const MAIOR_AFASTAMENTO = 180;

/** Quantos dias, como a pessoa digitou: um inteiro de 1 a 180. O resto ainda não é uma quantidade. */
export function quantosDias(texto: string): number | null {
  const t = texto.trim();
  if (!/^\d{1,3}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= MAIOR_AFASTAMENTO ? n : null;
}

export const apiAfastamento = {
  /** O que terminou nos últimos 60 dias em diante. */
  listar: () => pedir('/ponto/afastamentos') as Promise<ListaDeAfastamentos>,
  pessoas: () => pedir('/ponto/afastamentos/pessoas') as Promise<{ pessoas: QuemDaLoja[] }>,
  previa: (p: PedidoDeAfastamento) => {
    const q = new URLSearchParams({ colaboradorId: p.colaboradorId, primeiroDia: p.primeiroDia, dias: String(p.dias) });
    return pedir(`/ponto/afastamentos/previa?${q.toString()}`) as Promise<PreviaDoAfastamento>;
  },
  /** O mesmo pedido de novo não cria outro: devolve o que está anotado. */
  anotar: (p: PedidoDeAfastamento) =>
    pedir('/ponto/afastamentos', {
      method: 'POST',
      body: JSON.stringify({ colaboradorId: p.colaboradorId, primeiroDia: p.primeiroDia, dias: p.dias }),
    }) as Promise<AfastamentoAnotado>,
};

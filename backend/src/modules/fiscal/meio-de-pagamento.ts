// O MEIO DE PAGAMENTO NA NFC-e (`detPag`: `tPag` e `xPag`) — 25/12/2026.
//
// A venda guarda a forma pelo NOME que a loja e o cliente veem ("Dinheiro", "Pix", "Cartão de crédito", "Pago online", "A combinar") ou
// pelo código curto do balcão ("credito"). O montador só conhecia o código curto: todo nome caía no 99 (Outros) SEM a descrição dele,
// que a SEFAZ recusa (rejeição 441) — nenhuma nota de delivery sairia, nem a paga em dinheiro. E o pedido que o prêmio da fidelidade
// cobriu inteiro fica "A combinar", porque não tem forma nenhuma.
//
// O que a SEFAZ aceita:
//  • `xPag` só no 99, e nele é obrigatório (NT 2020.006: 441 sem a descrição, 442 com a descrição em outro meio); de 2 a 60 letras,
//    entre o `tPag` e o `vPag` (XSD oficial, `xsd/leiauteNFe_v4.00.xsd`);
//  • o 90 ("sem pagamento") não vale na NFC-e (899): a nota de R$ 0,00 sai como dinheiro, com o `vPag` zerado;
//  • cartão e Pix levam o grupo `card` (391), que nos outros meios é recusado (963) — quem monta é o `nfce-xml.builder.ts`.
//
// Falta (docs/cupom-fiscal.md): a venda dividida em várias formas ("multiplo") sai como 99, com a descrição, e não uma linha por forma.
import { normalizarFormaPagamento, type TipoForma } from '../../common/formas-pagamento-normaliza';

export interface MeioNaNota {
  tPag: string;
  /** A descrição do meio: só no 99. */
  xPag?: string;
}

const TPAG: Partial<Record<TipoForma, string>> = { dinheiro: '01', credito: '03', debito: '04', vr: '11', pix: '17' };

/** O texto como o esquema da nota aceita: sem emoji nem quebra de linha, sem espaço nas pontas, até 60 letras. */
function textoDaNota(v: unknown): string {
  return String(v ?? '')
    .replace(/_+/g, ' ')
    .replace(/[^\u0020-\u007e\u00a1-\u00ff]+/g, ' ')
    .replace(/ +/g, ' ')
    .trim()
    .slice(0, 60)
    .trim();
}

/** O meio de pagamento da nota a partir da forma gravada na venda. `total`: o valor da nota (`vNF`), em reais. */
export function meioDePagamentoNaNota(forma: unknown, total: number): MeioNaNota {
  if (!(Math.round((Number(total) || 0) * 100) > 0)) return { tPag: '01' };
  const nome = textoDaNota(forma);
  if (!nome) return { tPag: '01' }; // a venda sem forma gravada sai como dinheiro, como sempre foi
  const n = nome.toLowerCase();
  // Mais de uma forma na mesma venda: nenhuma das partes responde pelo total.
  if (n === 'multiplo' || n.includes('+')) return { tPag: '99', xPag: 'Mais de uma forma de pagamento' };
  if (/alimenta[cç][aã]o|food.?voucher|\bva\b/.test(n)) return { tPag: '10' }; // vale-alimentação
  if (/transfer/.test(n)) return { tPag: '18' }; // transferência bancária
  const { tipo, label } = normalizarFormaPagamento(nome);
  const tPag = TPAG[tipo];
  if (tPag) return { tPag };
  const descricao = tipo === 'online' ? label : nome.charAt(0).toUpperCase() + nome.slice(1);
  return { tPag: '99', xPag: descricao.length >= 2 ? descricao : 'Outros' };
}

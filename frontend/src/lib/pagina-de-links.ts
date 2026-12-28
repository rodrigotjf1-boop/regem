// A página de links da loja (a que fica na bio do Instagram, no lugar do Linktree): `/l/<codigo>`, e a raiz do endereço
// próprio da loja (`DOMINIOS_DE_LINKS`, no `next.config.mjs`). Pedido do dono de 28/12/2026, protótipo
// `mockups/regem-pagina-de-links.html`.
//
// Cada página tem a ARTE da loja (um componente feito para ela), e por isso o cadastro mora aqui, no código. O que muda
// sozinho vem do Regem, pelos mesmos endereços públicos que o cardápio e a página de vagas já leem: aberta ou fechada, até
// que horas, a pausa, o dia especial e as funções abertas.
//
// Funções PURAS (sem import): o `check:pagina-de-links` as confere.

export type PaginaDeLinks = {
  codigo: string;
  nome: string;
  /** O endereço que vai na bio (o canônico, o da prévia do link). */
  endereco: string;
  titulo: string;
  descricao: string;
  /** O link do cardápio digital da loja (`/c/<token>`) e o código da página de vagas (`/v/<codigo>`): os dois são públicos. */
  cardapio: string;
  vagas: string;
  whatsapp: string;
  ifood: string;
  noventaENove: string;
  mapa: string;
  avaliar: string;
  site: string;
};

const PAGINAS: readonly PaginaDeLinks[] = [
  {
    codigo: 'mister-burguer',
    nome: 'Mister Burguer',
    endereco: 'https://links.misterburguer.com.br',
    titulo: 'Mister Burguer: peça direto da loja',
    descricao: 'Hambúrguer artesanal na Penha, RJ. Peça pelo cardápio da loja, chame no WhatsApp ou venha trabalhar com a gente.',
    cardapio: '525ad7a2c822',
    vagas: 'mister-burguer-steakhouse',
    whatsapp: '5521969724431',
    ifood: 'https://www.ifood.com.br/delivery/rio-de-janeiro-rj/mister-burguer-steakhouse-penha/55baf034-141e-4c7a-9371-1b9bc26c8fdf',
    noventaENove: 'https://oia.99app.com/dlp9/kkrnVF',
    mapa: 'https://g.page/r/CW3OMaT82a27EAE',
    avaliar: 'https://g.page/r/CW3OMaT82a27EAE/review',
    site: 'https://misterburguer.com.br',
  },
];

export const paginaDeLinks = (codigo: string): PaginaDeLinks | null => PAGINAS.find((p) => p.codigo === codigo) ?? null;

type PorTipo<T> = { entrega?: T; retirada?: T } | null | undefined;
/** Do `GET /publico/cardapio/:token`, só o que a linha do horário usa. */
export type CardapioDaLoja = {
  abertoPorTipo?: PorTipo<boolean>;
  fechaAs?: PorTipo<string | null>;
  /** "19:00" (hoje), "sex 19:00", "15/01 19:00" ou null (fechada à mão, sem horário). */
  proximaAbertura?: PorTipo<string | null>;
  pausa?: { volta?: { hora?: string; amanha?: boolean } | null } | null;
  diasEspeciais?: { hoje?: unknown } | null;
  tipos?: { delivery?: boolean; retirada?: boolean } | null;
};
export type Situacao = { texto: string; aberta: boolean };

const DIAS: Record<string, string> = { dom: 'domingo', seg: 'segunda', ter: 'terça', qua: 'quarta', qui: 'quinta', sex: 'sexta', sáb: 'sábado' };

/** "19:00" → "19h"; "00:30" → "00h30"; "00:00" → "meia-noite". */
function hora(h: string): string {
  if (h === '00:00') return 'meia-noite';
  const [a, b] = h.split(':');
  return b === '00' ? `${Number(a)}h` : `${a}h${b}`;
}
const as = (h: string) => `${h === '00:00' || h.startsWith('01:') ? 'à' : 'às'} ${hora(h)}`;
const ate = (h: string) => (h === '00:00' ? 'até meia-noite' : `até ${hora(h)}`);
/** "sex 19:00" → "sexta às 19h"; "15/01 19:00" → "em 15/01 às 19h". */
function outroDia(quando: string): string {
  const [dia, h] = quando.split(' ');
  return `${DIAS[dia] ?? `em ${dia}`} ${as(h)}`;
}

/** A linha embaixo do lanche. `null` = não dá para dizer (a página mostra a frase fixa). */
export function situacaoDaLoja(m: CardapioDaLoja | null | undefined): Situacao | null {
  if (!m?.abertoPorTipo) return null;
  const entrega = m.tipos?.delivery !== false;
  const retirada = m.tipos?.retirada !== false;
  if (entrega && m.abertoPorTipo.entrega) {
    const fecha = m.fechaAs?.entrega;
    return { texto: fecha ? `Aberto agora, entrega ${ate(fecha)}` : 'Aberto agora', aberta: true };
  }
  if (retirada && m.abertoPorTipo.retirada) {
    const fecha = m.fechaAs?.retirada;
    return { texto: fecha ? `Retirada na loja ${ate(fecha)}` : 'Aberto agora para retirada', aberta: true };
  }
  const volta = m.pausa?.volta;
  if (volta?.hora) return { texto: `Pedidos pausados, voltamos ${volta.amanha ? 'amanhã ' : ''}${as(volta.hora)}`, aberta: false };

  const deEntrega = (entrega && m.proximaAbertura?.entrega) || null;
  const deRetirada = (retirada && m.proximaAbertura?.retirada) || null;
  if (deEntrega && !deEntrega.includes(' ')) return { texto: `Abre hoje ${as(deEntrega)}`, aberta: false };
  if (deRetirada && !deRetirada.includes(' ')) return { texto: `Hoje só retirada, abre ${as(deRetirada)}`, aberta: false };
  const proxima = deEntrega ?? deRetirada;
  if (!proxima) return { texto: 'Loja fechada agora', aberta: false };
  // Nada hoje, com um dia especial valendo (feriado, fim de ano): a loja fechou por escolha, e a volta é o que interessa.
  return { texto: m.diasEspeciais?.hoje ? `Hoje não abrimos, voltamos ${outroDia(proxima)}` : `Abre ${outroDia(proxima)}`, aberta: false };
}

export type VagasDaLoja = { pagina?: { funcoes?: { nome?: string }[] } | null };

/** As funções abertas, em uma linha: "Chapeiro(a), auxiliar de cozinha, atendimento e mais 3 funções". */
export function textoDasVagas(v: VagasDaLoja | null | undefined): string {
  const nomes = (v?.pagina?.funcoes ?? []).map((f) => String(f?.nome ?? '').trim()).filter(Boolean);
  if (!nomes.length) return 'Deixe sua ficha com a gente';
  const [primeira, ...outras] = nomes.slice(0, 3);
  // "Auxiliar" no meio da frase é "auxiliar"; sigla ("SAC") fica como está.
  const mostradas = [primeira, ...outras.map((n) => (/^\p{Lu}\p{Ll}/u.test(n) ? n[0].toLowerCase() + n.slice(1) : n))];
  const resto = nomes.length - mostradas.length;
  const fim = resto ? `mais ${resto} ${resto === 1 ? 'função' : 'funções'}` : mostradas.length > 1 ? mostradas.pop() : null;
  return fim ? `${mostradas.join(', ')} e ${fim}` : mostradas[0];
}

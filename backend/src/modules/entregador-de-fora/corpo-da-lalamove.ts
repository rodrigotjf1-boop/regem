import { createHmac } from 'node:crypto';
import { telefoneEmPartes, type Cotacao, type Destino, type Recusa } from './corpo-do-ifood';
import { primeiroNome, type Passo } from './eventos-do-ifood';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE SAI E O QUE VOLTA DA PORTA DA LALAMOVE (V20), irmão de `corpo-do-ifood.ts`. Campos copiados da documentação oficial da versão 3
// (developers.lalamove.com), lida em 31/12/2026 e em 01/01/2027. Funções puras: quem chama a rede é `porta-da-lalamove.service.ts`.
//
// Vai só o que ela precisa para entregar (EF-8): o primeiro nome, o telefone e o endereço do cliente; da loja, o nome, o telefone e o endereço.
// O pedido, o preço dele e o sobrenome nunca vão.
//
// Duas diferenças do iFood mandam no resto: ela NÃO diz a hora de chegar (quem faz a conta é o Regem, e a tela diz "estimada pelo Regem"), e a
// documentação NÃO fala de chamado repetido. A resposta que se perdeu vira dúvida, e da dúvida nunca sai outro chamado: o código da corrida vai
// em `metadata`, para a pessoa achar no painel dela.

export type Ambiente = 'producao' | 'teste';
export const ENDERECO_DA_LALAMOVE: Readonly<Record<Ambiente, string>> = { producao: 'https://rest.lalamove.com', teste: 'https://rest.sandbox.lalamove.com' };
export type CredencialDaLalamove = { chave: string; segredo: string; ambiente: Ambiente };
const MERCADO = 'BR';

// ── a assinatura ────────────────────────────────────────────────────────────────────────

/** HMAC-SHA256, em hexadecimal, da hora, do método, do caminho (com `/v3`) e do corpo. Num GET e num DELETE, o corpo é vazio. */
export const assinatura = (segredo: string, ms: number, metodo: string, caminho: string, corpo = ''): string =>
  createHmac('sha256', segredo).update(`${ms}\r\n${metodo}\r\n${caminho}\r\n\r\n${corpo}`, 'utf8').digest('hex');

export const cabecalhos = (c: CredencialDaLalamove, ms: number, metodo: string, caminho: string, corpo: string, pedido: string): Record<string, string> => ({
  'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json', Market: MERCADO, 'Request-ID': pedido,
  Authorization: `hmac ${c.chave}:${ms}:${assinatura(c.segredo, ms, metodo, caminho, corpo)}`,
});

// ── os caminhos ─────────────────────────────────────────────────────────────────────────

export const CAMINHO_DAS_CIDADES = '/v3/cities';
export const CAMINHO_DA_COTACAO = '/v3/quotations';
export const CAMINHO_DO_CHAMADO = '/v3/orders';
export const caminhoDaCorrida = (id: string): string => `/v3/orders/${encodeURIComponent(id)}`;
export const caminhoDoEntregador = (id: string, entregador: string): string => `${caminhoDaCorrida(id)}/drivers/${encodeURIComponent(entregador)}`;

// ── as cidades e o serviço de moto ──────────────────────────────────────────────────────

/** Uma cidade que ela atende. `moto`: o nome do serviço de moto ali, que só ela sabe; nulo quando não há. */
export type Cidade = { nome: string; moto: string | null };

const texto = (v: unknown, n: number): string | null => {
  const t = typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim() : '';
  return t ? t.slice(0, n) : null;
};
export const semAcento = (v: unknown): string => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const quilos = (s: any): number => {
  const n = Number(s?.load?.value);
  return Number.isFinite(n) && n > 0 ? n : Number.MAX_SAFE_INTEGER;
};

/** As cidades da resposta de `GET /v3/cities`. Com mais de um serviço de moto, o da menor carga: o pedido é uma sacola. */
export function lerCidades(corpo: unknown): Cidade[] {
  const lidas = (corpo as any)?.data;
  return (Array.isArray(lidas) ? lidas : []).flatMap((c: any): Cidade[] => {
    const nome = texto(c?.name, 80);
    if (!nome) return [];
    const motos = (Array.isArray(c.services) ? c.services : [])
      .filter((s: any) => texto(s?.key, 80) && /\bmoto|motorc/i.test(`${semAcento(s.key)} ${semAcento(s.description)}`))
      .sort((a: any, b: any) => quilos(a) - quilos(b) || (String(a.key) < String(b.key) ? -1 : 1));
    return [{ nome, moto: motos.length ? String(motos[0].key).trim() : null }];
  });
}
export const acharCidade = (cidades: readonly Cidade[], nome: string | null): Cidade | null => {
  const quer = semAcento(nome);
  return quer ? cidades.find((c) => semAcento(c.nome) === quer) ?? null : null;
};

// ── o preço ─────────────────────────────────────────────────────────────────────────────

/** Um ponto da corrida: a loja primeiro, e cada porta na ordem em que o entregador passa. */
export type Parada = { lat: number; lng: number; endereco: string };
/** A coordenada vai em TEXTO, como na documentação. */
const coordenada = (n: number): string => n.toFixed(7);

/** O endereço numa linha, com o que houver. O complemento e a referência vão no recado ao entregador. */
export function enderecoEmTexto(d: Pick<Destino, 'rua' | 'numero' | 'bairro' | 'cidade' | 'uf' | 'cep'>): string {
  const rua = [texto(d.rua, 80), texto(d.numero, 20)].filter(Boolean).join(', ');
  const cidade = [texto(d.cidade, 50), texto(d.uf, 2)?.toUpperCase()].filter(Boolean).join(' - ');
  return [rua, texto(d.bairro, 50), cidade, texto(d.cep, 10)].filter(Boolean).join(', ').slice(0, 250);
}

/**
 * A loja e cada porta, com o endereço escrito: na Lalamove é ele, da COTAÇÃO, que o entregador segue. Nulo: falta a rua ou o ponto de um cliente, e
 * o Regem recusa em vez de mandar o entregador a outro lugar.
 */
export function pontosDaCorrida(loja: Parada, destinos: readonly Destino[]): Parada[] | null {
  const portas = destinos.flatMap((d): Parada[] => (texto(d.rua, 80) && d.lat != null && d.lng != null ? [{ lat: d.lat, lng: d.lng, endereco: enderecoEmTexto(d) }] : []));
  return portas.length && portas.length === destinos.length ? [{ lat: loja.lat, lng: loja.lng, endereco: loja.endereco }, ...portas] : null;
}

/** O corpo de `POST /v3/quotations`. A ordem das portas é a nossa (`isRouteOptimized: false`): a hora de cada cliente sai dela. */
export const corpoDaCotacao = (servico: string, paradas: readonly Parada[]): Record<string, unknown> => ({
  data: {
    serviceType: servico, language: 'pt_BR', isRouteOptimized: false,
    stops: paradas.map((p) => ({ coordinates: { lat: coordenada(p.lat), lng: coordenada(p.lng) }, address: p.endereco })),
  },
});

/** A cotação lida. `paradas`: o número que ela deu a cada ponto, na ordem em que foram mandados. */
export type CotacaoDaLalamove = Pick<Cotacao, 'cotacaoId' | 'centavos' | 'valeAte'> & { paradas: string[] };

/** O preço da corrida, em centavos: só `total` e `currency` (os outros campos do preço mudam no Brasil em 19/01/2027). */
export function totalEmCentavos(preco: unknown): number | null {
  const p = preco as any;
  const v = typeof p?.total === 'string' || typeof p?.total === 'number' ? Number(p.total) : NaN;
  return String(p?.currency ?? '').toUpperCase() === 'BRL' && p.total !== '' && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
}

/** Nulo: veio sem o que decide (o número, o preço em reais, a validade ou as paradas), e o Regem não completa com palpite. */
export function lerCotacaoDaLalamove(corpo: unknown, pontos: number): CotacaoDaLalamove | null {
  const d = (corpo as any)?.data;
  const cotacaoId = texto(d?.quotationId, 80);
  const centavos = totalEmCentavos(d?.priceBreakdown);
  const valeAte = new Date(String(d?.expiresAt ?? ''));
  const paradas = (Array.isArray(d?.stops) ? d.stops : []).map((s: any) => texto(s?.stopId, 80)).filter((s: string | null): s is string => !!s);
  if (!cotacaoId || centavos == null || !Number.isFinite(valeAte.getTime()) || paradas.length !== pontos) return null;
  return { cotacaoId, centavos, valeAte, paradas };
}

// ── o chamado ───────────────────────────────────────────────────────────────────────────

/** O telefone do Brasil como ela pede: com `+` e sem espaço. Nulo: não é um telefone do Brasil com DDD. */
export const telefoneE164 = (v: unknown): string | null => {
  const t = telefoneEmPartes(v);
  return t ? `+${t.countryCode}${t.areaCode}${t.number}` : null;
};

/** O corpo de `POST /v3/orders`. Só com a loja e cada destino inteiros, e um número de parada para cada um. */
export function corpoDoChamado(loja: { nome: string; telefone: string }, destinos: readonly Destino[], x: { cotacaoId: string; paradas: readonly string[]; corridaId: string }): Record<string, unknown> {
  return {
    data: {
      quotationId: x.cotacaoId,
      sender: { stopId: x.paradas[0], name: texto(loja.nome, 60), phone: telefoneE164(loja.telefone) },
      recipients: destinos.map((d, i) => {
        const recado = [texto(d.complemento, 80), texto(d.referencia, 120)].filter(Boolean).join('. ');
        return { stopId: x.paradas[i + 1], name: primeiroNome(d.nome), phone: telefoneE164(d.telefone), ...(recado ? { remarks: recado } : {}) };
      }),
      isPODEnabled: false,
      metadata: { corrida: x.corridaId },
    },
  };
}

// ── a corrida ───────────────────────────────────────────────────────────────────────────

/** O que cada situação dela quer dizer na corrida do Regem. A situação que não está aqui é guardada, e não muda nada. */
export const PASSO_DA_SITUACAO: Readonly<Record<string, { passo: Passo; porFalta?: true; motivo?: string } | undefined>> = {
  ASSIGNING_DRIVER: { passo: 'registrada' },
  ON_GOING: { passo: 'aceitou' },
  PICKED_UP: { passo: 'pegou' },
  COMPLETED: { passo: 'entregou' },
  CANCELED: { passo: 'cancelou', motivo: 'A corrida foi cancelada na Lalamove.' },
  // "Recusada por dois entregadores seguidos" e "ninguém aceitou a tempo": nos dois, ninguém leva.
  REJECTED: { passo: 'cancelou', porFalta: true, motivo: 'Os entregadores da Lalamove recusaram esta corrida.' },
  EXPIRED: { passo: 'cancelou', porFalta: true, motivo: 'Nenhum entregador da Lalamove aceitou a tempo.' },
};

/** A corrida como ela a tem agora. `centavos`: o total de agora, que pode ter mudado no caminho. */
export type CorridaNaLalamove = { id: string; situacao: string; entregadorId: string | null; centavos: number | null; rastreioUrl: string | null };

/** A página dela, que o cliente abre. Só endereço `https`, sem espaço nem aspas. */
const pagina = (v: unknown): string | null => {
  const t = typeof v === 'string' ? v.trim() : '';
  return /^https:\/\/[^\s"<>]{4,400}$/.test(t) ? t : null;
};

export function lerCorridaDaLalamove(corpo: unknown): CorridaNaLalamove | null {
  const d = (corpo as any)?.data;
  const id = texto(d?.orderId, 120);
  if (!id) return null;
  // O número já prova que ela tem a corrida: sem a situação, a leitura seguinte a traz.
  return { id, situacao: texto(d.status, 40)?.toUpperCase() ?? 'SEM_SITUACAO', entregadorId: texto(d.driverId, 80), centavos: totalEmCentavos(d.priceBreakdown), rastreioUrl: pagina(d.shareLink) };
}
/** Do entregador dela, só o primeiro nome. O telefone, a placa, a foto e a posição não entram no Regem. */
export const nomeDoEntregador = (corpo: unknown): string | null => primeiroNome((corpo as any)?.data?.name);

// ── as recusas ──────────────────────────────────────────────────────────────────────────

const RECUSAS: Readonly<Record<string, readonly ['loja' | 'pedido', string]>> = {
  ERR_INSUFFICIENT_CREDIT: ['loja', 'Acabou o crédito desta loja na Lalamove. Recarregue a carteira no painel da Lalamove.'],
  ERR_OUT_OF_SERVICE_AREA: ['pedido', 'A Lalamove não entrega neste endereço.'],
  ERR_REVERSE_GEOCODE_FAILURE: ['pedido', 'A Lalamove não achou este endereço no mapa.'],
  ERR_INVALID_QUOTATION_ID: ['pedido', 'O preço da Lalamove venceu. Peça outro.'],
  ERR_INVALID_PHONE_NUMBER: ['pedido', 'A Lalamove não aceitou o telefone do cliente ou o da loja.'],
  ERR_INVALID_SERVICE_TYPE: ['loja', 'A Lalamove não tem moto nesta cidade agora.'],
  ERR_INVALID_MARKET: ['loja', 'A conta desta loja na Lalamove não é do Brasil. Fale com o suporte do Regem.'],
  ERR_RATE_LIMIT_EXCEEDED: ['loja', 'A Lalamove pediu para esperar um pouco. Tente daqui a um minuto.'],
};
export const RECUSAS_DA_LALAMOVE = Object.keys(RECUSAS);

/** O código na resposta: a documentação mostra `{"errors":[{"id":"ERR_…"}]}` e, no cancelamento, `{"message":"ERR_…"}`. */
export function erroDaLalamove(corpo: unknown): string | null {
  const x = corpo as any;
  for (const v of [x?.errors?.[0]?.id, x?.errors?.[0]?.message, x?.message, x?.id]) if (typeof v === 'string' && /^ERR_[A-Z_]{2,60}$/.test(v.trim())) return v.trim();
  return null;
}

/** A recusa de uma resposta 4xx, numa frase que a loja entende. O 402 é sempre a carteira, mesmo sem o código. */
export function recusaDaLalamove(status: number, corpo: unknown): Recusa {
  const codigo = erroDaLalamove(corpo) ?? (status === 402 ? 'ERR_INSUFFICIENT_CREDIT' : status === 429 ? 'ERR_RATE_LIMIT_EXCEEDED' : null);
  const conhecida = codigo ? RECUSAS[codigo] : undefined;
  if (conhecida) return { codigo: codigo!, da: conhecida[0], frase: conhecida[1] };
  if (status === 401 || status === 403) return { codigo: `HTTP_${status}`, da: 'loja', frase: 'A Lalamove não aceitou a chave desta loja. Fale com o suporte do Regem.' };
  return { codigo: codigo ?? `HTTP_${status}`, da: 'pedido', frase: 'A Lalamove não aceitou os dados desta entrega.' };
}
/** Estas recusas dizem que a loja não tem o serviço: a tela avisa, e não pede mais preço sozinha. */
export const semALalamove = (r: Pick<Recusa, 'codigo'>): boolean =>
  ['SEM_CHAVE', 'CIDADE_FORA', 'SEM_MOTO', 'HTTP_401', 'HTTP_403', 'ERR_INVALID_MARKET', 'ERR_INVALID_SERVICE_TYPE'].includes(r.codigo);

// O cartão "Endereço na rede" (Configurações › Servidor local; mockups/regem-conexao-servidor.html peça 1) — a parte pura,
// conferida por `npm run check:endereco-na-rede`. Auditoria do edge, PDF 345cb252 (07/12/2026), frente I:
//   EDGE-R1-125 — sem o IPv4 medido, o cartão descartava a resposta inteira e mandava copiar "https://regem.local:3001" fixo,
//                 com o app instalado na 3443 e a 3443 na resposta. Agora o nome e as portas que a resposta traz valem com ou
//                 sem o IP; só sem nada do endereço na resposta (servidor antigo) vale o padrão do instalador.
//   EDGE-R1-112 — as datas do cartão (a medição e a troca de IP) saíam no fuso do NAVEGADOR: a loja de Manaus vista de um PC em
//                 UTC lia "06/12 às 03h20" para a medição das 23h20 de 05/12. Agora no fuso da LOJA que a resposta traz, com o
//                 nome dele na tela (V46 — as mesmas funções do cartão da saúde, `lib/servidor-local.ts`).
//   EDGE-R1-109 — com a página aberta, o cartão lia UMA vez: 11 min sem batida nova e ele ainda dizia "3 PCs conectados agora".
//                 Agora relê de minuto em minuto com a aba visível (V102) e conta a idade da leitura até o instante ATUAL; a
//                 leitura velha deixa de ser "agora" e o servidor sem sinal mostra desde quando (a régua do cartão da saúde).
import { desdeNaLoja, fusoDaTela, horaNaLoja, LEITURA_DA_SAUDE_VALE_MS, nomeDoFuso } from './servidor-local';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type RedeNaTela = {
  nome: string;
  maquina: string | null;
  ip: string | null;
  interface: string | null;
  mac: string | null;
  gateway: string | null;
  outros: Array<{ ip: string; interface: string }>;
  portas: { app: number; api: number };
  desde: string | null;
  anterior: string | null;
  medidoEm: string | null;
};

/** O nome que o instalador põe no atalho dos PCs e as portas que ele usa quando ninguém escolhe outra. */
export const NOME_PADRAO = 'regem.local';
export const PORTAS_PADRAO = { app: 3001, api: 3002 } as const;

const texto = (v: unknown, max = 120): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const porta = (v: unknown): number | null => {
  const n = Number(v);
  return v !== null && v !== '' && Number.isInteger(n) && n > 0 && n < 65536 ? n : null;
};

/**
 * EDGE-R1-125: o endereço que a resposta trouxe (`/edge/rede` no servidor da loja; `rede` de `minha-loja/servidor` na nuvem). O nome
 * e as portas valem SEM o IPv4 medido (placa sem rede naquele instante); null só quando a resposta não traz nada do endereço.
 */
export function redeDaResposta(bruto: unknown): RedeNaTela | null {
  if (!bruto || typeof bruto !== 'object') return null;
  const b = bruto as Record<string, any>;
  const ip = texto(b.ip, 64);
  const nome = texto(b.nome, 253);
  const app = porta(b.portas?.app);
  const api = porta(b.portas?.api);
  if (!ip && !nome && app === null) return null;
  return {
    nome: nome ?? NOME_PADRAO,
    maquina: texto(b.maquina),
    ip,
    interface: texto(b.interface),
    mac: texto(b.mac, 32),
    gateway: texto(b.gateway, 64),
    outros: (Array.isArray(b.outros) ? b.outros : [])
      .map((o: any) => ({ ip: texto(o?.ip, 64), interface: texto(o?.interface) ?? '' }))
      .filter((o: { ip: string | null }) => !!o.ip)
      .slice(0, 8) as Array<{ ip: string; interface: string }>,
    portas: { app: app ?? PORTAS_PADRAO.app, api: api ?? PORTAS_PADRAO.api },
    desde: texto(b.desde, 40),
    anterior: texto(b.anterior, 64),
    medidoEm: texto(b.medidoEm, 40),
  };
}

/** O endereço que os PCs usam: o nome e a porta do app da resposta; sem resposta, o padrão do instalador. */
export function enderecoDosPcs(rede: Pick<RedeNaTela, 'nome' | 'portas'> | null): string {
  return `https://${rede?.nome ?? NOME_PADRAO}:${rede?.portas.app ?? PORTAS_PADRAO.app}`;
}

/** As datas do cartão como a loja as lê: "hoje às 23:20", "ontem às 23:20" ou "05/12 às 23:20", e o nome do fuso. */
export type DatasDoCartao = { fuso: string; nomeDoFuso: string; medidoTxt: string | null; desdeTxt: string | null };

/**
 * EDGE-R1-112: a medição do endereço e a troca de IP no fuso da LOJA — o `fuso` que a resposta traz (`/edge/rede` no servidor da
 * loja; `minha-loja/servidor` na nuvem). Sem o campo (servidor antigo) ou com um fuso que o navegador não conhece: São Paulo.
 * `agoraMs` = o instante de agora, para o "hoje"/"ontem" (nunca o relógio do primeiro render — V35).
 */
export function datasDoCartao(rede: Pick<RedeNaTela, 'medidoEm' | 'desde'> | null, fusoDaResposta: unknown, agoraMs: number): DatasDoCartao {
  const fuso = fusoDaTela(fusoDaResposta);
  return {
    fuso,
    nomeDoFuso: nomeDoFuso(fuso),
    medidoTxt: rede ? desdeNaLoja(rede.medidoEm, fuso, agoraMs) : null,
    desdeTxt: rede ? desdeNaLoja(rede.desde, fuso, agoraMs) : null,
  };
}

/** O selo do topo do cartão: o servidor respondeu (no próprio servidor), informou (na nuvem), está sem sinal ou a leitura ficou velha. */
export type SeloDaRede = 'respondendo' | 'informado' | 'sem_sinal' | 'sem_leitura_recente';

/** O que o cartão diz da conexão — da última leitura, de quando ela chegou e do instante ATUAL (EDGE-R1-109). */
export type ConexaoDoCartao = {
  /** A leitura ainda vale como "agora": chegou há até `LEITURA_DA_SAUDE_VALE_MS` (a régua do cartão da saúde). */
  recente: boolean;
  selo: SeloDaRede;
  /** Na nuvem, a última leitura disse que o servidor não manda sinal: a faixa fica no lugar dos PCs (protótipo, peça 1). */
  semSinal: boolean;
  /** A linha dos PCs: "agora" só com a leitura recente; com ela velha, "na leitura de …"; sem sinal, nenhuma (null). */
  pcs: string | null;
  /** A hora da leitura que está na tela, no fuso da loja ("08/12, 08:00") — o aviso quando a releitura falha. */
  lidaTxt: string | null;
  /** Desde quando o servidor não manda sinal (a última medição dele), no fuso da loja; null sem sinal conhecido. */
  ultimoSinalTxt: string | null;
};

/**
 * EDGE-R1-109: a conexão que o cartão mostra. `lidoEmMs` = quando a leitura na tela chegou; `agoraMs` = o instante atual (o
 * relógio da releitura o renova a cada volta). `ultimoSinal` = a última medição que o servidor mandou à nuvem (`medicao.em`).
 */
export function conexaoDoCartao(
  l: { noEdge: boolean; online: boolean; pcs: number; fuso: unknown; ultimoSinal?: unknown },
  lidoEmMs: number,
  agoraMs: number,
): ConexaoDoCartao {
  const fuso = fusoDaTela(l.fuso);
  const lida = Number.isFinite(lidoEmMs) && lidoEmMs > 0;
  const agora = Math.max(Number.isFinite(agoraMs) ? agoraMs : 0, lida ? lidoEmMs : 0);
  const recente = lida && agora - lidoEmMs <= LEITURA_DA_SAUDE_VALE_MS;
  const semSinal = !l.noEdge && !l.online;
  const lidaTxt = lida ? horaNaLoja(new Date(lidoEmMs).toISOString(), fuso) : null;
  const n = Number.isFinite(l.pcs) && l.pcs > 0 ? Math.floor(l.pcs) : 0;
  return {
    recente,
    // O "sem sinal" que o servidor disse fica mesmo com a leitura velha (o mesmo do selo do cartão da saúde).
    selo: semSinal ? 'sem_sinal' : !recente ? 'sem_leitura_recente' : l.noEdge ? 'respondendo' : 'informado',
    semSinal,
    pcs: semSinal ? null : recente ? `PCs conectados agora: ${n}` : lidaTxt ? `PCs conectados na leitura de ${lidaTxt} (${nomeDoFuso(fuso)}): ${n}` : null,
    lidaTxt,
    ultimoSinalTxt: semSinal ? desdeNaLoja(l.ultimoSinal, fuso, agora) : null,
  };
}

import { dataNoFusoDaLoja } from '../../common/data';
import { linkDoLiame } from '../integracao-api/marketing-resumo.regras';
import { HORA_DOS_LEMBRETES, MOTIVOS_DO_NAO_DEU, type FormatoPedido } from '../integracao-api/marketing-pedido-plano.regras';
import { diaDoPlano } from './mister-marketing';
import type { CartaoParaVoce, NivelDoBotao, SituacaoDoCartao } from './mister-para-voce';

// O PEDIDO DE PLANO pelo Mister (P55, mig 603; `docs/plano-mister-marketing.md` § P55) — as regras sem banco: a marca que liga,
// os botões, as frases da conversa e o cartão de "Para você". Quem lê e grava é `mister-pedido-plano.service.ts`.
//
// FASE SEGUINTE (não entra agora, por decisão do plano): a conversa livre — "igual, mas com mais vídeo e só até 28/02" → os
// campos pela IA, com "Pedir assim / Mudar mais / Desistir" (o "Mudar antes" do protótipo), o formato desligado no Liame
// ("Pedir sem Story") e o teto de custo antes de pedir ("Pedir com as minhas fotos"). O ponto de entrada fica marcado em
// `MisterPedidoPlanoService.pedir` (o `campos` já aceita um pedido que não seja o "igual").

/** A marca que liga o pedido pelo Mister (nasce desligada, como `MISTER_MARKETING`). */
export const pedidoDePlanoLigado = (): boolean => process.env.MISTER_PEDIDO_DE_PLANO === '1';

/** Os botões do pedido de plano (o dono do prefixo é `MisterPedidoPlanoService`). */
export const PREFIXO_DO_PEDIDO_DE_PLANO = 'pla:';
export type AcaoDoBotaoDoPlano = 'igual' | 'de_novo' | 'lembrar' | 'deixar';
const LETRA: Record<AcaoDoBotaoDoPlano, string> = { igual: 'i', de_novo: 'n', lembrar: 'l', deixar: 'nao' };
const DA_LETRA: Record<string, AcaoDoBotaoDoPlano> = { i: 'igual', n: 'de_novo', l: 'lembrar', nao: 'deixar' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O id do botão: `pla:<letra>:<uuid>` (o aviso no "igual"; o pedido nos outros). O "deixar" é `nao`: "Para você" o conta como recusa. */
export const idDoBotaoDoPlano = (acao: AcaoDoBotaoDoPlano, alvo: string): string => `${PREFIXO_DO_PEDIDO_DE_PLANO}${LETRA[acao]}:${alvo}`;

export function lerBotaoDoPlano(botaoId: unknown): { acao: AcaoDoBotaoDoPlano; alvo: string } | null {
  const m = /^pla:(i|n|l|nao):(.+)$/.exec(String(botaoId ?? ''));
  if (!m || !UUID.test(m[2])) return null;
  return { acao: DA_LETRA[m[1]], alvo: m[2].toLowerCase() };
}

/** "Pedir um igual" no aviso do plano acabando: só o presidente (D-PC-97) e só com a marca ligada. */
export function botoesDoPlanoAcabando(avisoId: unknown, nivel: string, ligado: boolean = pedidoDePlanoLigado()): { id: string; titulo: string }[] {
  if (!ligado || nivel !== 'presidente' || typeof avisoId !== 'string' || !UUID.test(avisoId)) return [];
  return [{ id: idDoBotaoDoPlano('igual', avisoId), titulo: 'Pedir um igual' }];
}

/** Os botões do desfecho que pede uma resposta: o "não deu" e o vencido (Pedir de novo, Lembrar amanhã, Deixar para lá). */
export function botoesDoDesfecho(situacao: string, pedidoId: string, comLembrar = true): { id: string; titulo: string }[] {
  if (situacao !== 'nao_deu' && situacao !== 'vencido') return [];
  return [
    { id: idDoBotaoDoPlano('de_novo', pedidoId), titulo: 'Pedir de novo' },
    ...(comLembrar ? [{ id: idDoBotaoDoPlano('lembrar', pedidoId), titulo: 'Lembrar amanhã' }] : []),
    { id: idDoBotaoDoPlano('deixar', pedidoId), titulo: 'Deixar para lá' },
  ];
}

// ───────────────────────────── as frases ─────────────────────────────

const NOME_DO_FORMATO: Record<string, [string, string]> = {
  foto: ['foto', 'fotos'],
  carrossel: ['carrossel', 'carrosséis'],
  reels: ['Reels', 'Reels'],
  stories: ['Story', 'Stories'],
  video: ['vídeo', 'vídeos'],
};
/** "11/02" de "2026-02-11". */
export const diaMes = (dia: string): string => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
/** "12 postagens, 4 em vídeo" — o total e o formato que mais aparece depois da foto (o protótipo: "12 postagens, 4 delas em vídeo"). */
export function resumoDosFormatos(formatos: readonly FormatoPedido[]): string {
  const total = formatos.reduce((s, f) => s + f.quantidade, 0);
  const partes = formatos
    .filter((f) => f.quantidade > 0)
    .map((f) => `${f.quantidade} ${f.quantidade === 1 ? (NOME_DO_FORMATO[f.formato]?.[0] ?? f.formato) : (NOME_DO_FORMATO[f.formato]?.[1] ?? f.formato)}`);
  const cabeca = `${total} ${total === 1 ? 'postagem' : 'postagens'}`;
  return partes.length > 1 ? `${cabeca} (${partes.join(', ')})` : cabeca;
}

const comMaiuscula = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const custo = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? `US$ ${v.toFixed(2).replace('.', ',')}` : null);

export const TEXTOS_DO_PEDIDO_DE_PLANO = {
  pedi: (periodoDe: string, periodoAte: string, formatos: readonly FormatoPedido[]) =>
    `Pedi um igual ao Liame: de ${diaMes(periodoDe)} a ${diaMes(periodoAte)}, ${resumoDosFormatos(formatos)}. O Liame está montando, e eu aviso quando ficar pronto. Nada é publicado sem você aprovar lá.`,
  emAndamento: (nome: string, hora: string, periodoDe: string, periodoAte: string) =>
    `Já há um pedido de plano em andamento: ${nome} pediu às ${hora}, de ${diaMes(periodoDe)} a ${diaMes(periodoAte)}. Eu aviso quando ficar pronto.\n\nNão pedi outro.`,
  soPresidente: 'Só o presidente pede o próximo plano pelo Mister. Fale com ele, ou peça no Liame.',
  desligado: 'Pedir o plano pelo Mister está desligado. Peça o próximo plano no Liame.',
  naoLiberado:
    'Para eu pedir o plano ao Liame, a loja precisa liberar a permissão "Buscar os pedidos de plano que você faz ao Mister" — o Liame mostra o pedido de mais uma permissão quando você abre a ligação. Enquanto isso, peça o próximo plano no Liame.',
  semPlano: 'Não achei o plano de agora no último resumo do Liame, então não sei o que é "um igual". Peça o próximo plano no Liame.',
  avisoFechou: 'Esse aviso já fechou: o próximo plano já foi pedido ou o plano acabou.',
  naoAchei: 'Esse pedido de plano não está mais esperando por você.',
  deixado: 'Combinado: não pedi outro. Quando quiser, peça o próximo plano no Liame.',
  lembroAmanha: (dia: string) => `Combinado: eu lembro amanhã, ${dia}, às 9h.`,
  pronto: (r: { postagens: number | null; inicio: string | null; fim: string | null; custoUsd: number | null; fotosFaltando: number | null; link: string | null }) => {
    const quantas = r.postagens !== null ? `${r.postagens} ${r.postagens === 1 ? 'postagem' : 'postagens'}` : null;
    const quando = r.inicio && r.fim ? `de ${diaMes(r.inicio)} a ${diaMes(r.fim)}` : null;
    const cabeca = [quantas, quando].filter(Boolean).join(', ');
    const custou = custo(r.custoUsd);
    const fotos = r.fotosFaltando && r.fotosFaltando > 0 ? `${r.fotosFaltando === 1 ? 'Falta 1 foto' : `Faltam ${r.fotosFaltando} fotos`}. ` : '';
    return `O plano novo está pronto${cabeca ? `: ${cabeca}` : ''}.${custou ? ` Custou ${custou}.` : ''}\n\n${fotos}Você vê e aprova no Liame${r.link ? `: ${r.link}` : '.'}`;
  },
  naoDeu: (motivo: string | null) =>
    `O plano não ficou pronto: ${MOTIVOS_DO_NAO_DEU[motivo ?? ''] ?? MOTIVOS_DO_NAO_DEU.outro}. Nada mudou nas postagens de hoje.\n\nDá para pedir de novo agora. Se preferir, eu lembro amanhã.`,
  jaHavia: (r: { quemPediu: string | null; pedidoEm: string | null; inicio: string | null; fim: string | null; link: string | null }) => {
    const quem = r.quemPediu ? `${r.quemPediu} pediu${r.pedidoEm ? ` ${r.pedidoEm}` : ''}` : null;
    const quando = r.inicio && r.fim ? `de ${diaMes(r.inicio)} a ${diaMes(r.fim)}` : null;
    const meio = [quem, quando].filter(Boolean).join(', ');
    return `Já há um plano esperando aprovação no Liame.${meio ? ` ${comMaiuscula(meio)}.` : ''}\n\nNão pedi outro.${r.link ? ` Veja no Liame: ${r.link}` : ''}`;
  },
  vencido: (decidirAte: string | null) =>
    `O Liame não respondeu na última hora, e eu cancelei o pedido do plano para ele não sair fora de hora.${decidirAte ? `\n\nVocê tem até ${diaDoPlano(decidirAte)} para decidir com folga.` : ''}`,
  lembrar: (situacao: string) =>
    situacao === 'vencido'
      ? 'Ontem o pedido do plano venceu sem resposta do Liame. Quer pedir de novo?'
      : 'Ontem o plano novo não ficou pronto. Quer pedir de novo?',
  diaDeDecidir: (inicio: string | null, fim: string | null, link: string | null) =>
    `Hoje é o dia de decidir o plano novo${inicio && fim ? ` (de ${diaMes(inicio)} a ${diaMes(fim)})` : ''}: ele ainda espera a sua aprovação no Liame. Sem aprovação, nada é publicado.${link ? `\n\n${link}` : ''}`,
};

/** O link do Liame da resposta guardada, só se for do Liame (a porta já conferiu; aqui de novo, V130). */
export const linkDaResposta = (resposta: any): string | null => {
  const l = resposta?.plano?.link;
  return typeof l === 'string' && linkDoLiame(l) ? l : null;
};

/** A hora em que o "Lembrar amanhã" volta: a dos lembretes (9h) do dia seguinte, no fuso da loja (o instante sai do banco, `make_timestamptz`) — a MESMA do lembrete do dia de decidir. */
export const HORA_DO_LEMBRETE = HORA_DOS_LEMBRETES;

// ───────────────────────────── o cartão de "Para você" ─────────────────────────────

export interface PedidoDaPessoa {
  id: string;
  unidadeId: string;
  situacao: string;
  criadoEm: string;
  respondidoEm: string | null;
  fechadoEm: string | null;
  encerradoEm: string | null;
  periodoDe: string;
  periodoAte: string;
  formatos: FormatoPedido[];
  motivo: string | null;
  resposta: any;
  fuso: string | null;
}

/** Depois disto, o desfecho que pede resposta e não teve vai para "Sem resposta" (e o pronto sem dia de decidir, para "Feitas"). */
export const DIAS_DO_CARTAO = 7;
const DIA_MS = 86_400_000;

/**
 * O cartão de um pedido de plano para quem pediu (D-PC-102: só ela vê o desfecho). As situações:
 *  • aguardando e buscado → "Em andamento" (o Liame está montando);
 *  • pronto → "Esperando você" até o dia de decidir passar (sem o dia, 7 dias), com o link "Abrir no Liame" e "Agora não";
 *  • não deu e vencido → "Esperando você" com "Pedir de novo" e "Deixar para lá"; 7 dias sem resposta → "Sem resposta";
 *  • já havia, e o que ela deixou para lá → "Feitas".
 */
export function cartaoDoPedido(p: PedidoDaPessoa, agora: Date, hora: (d: Date) => string): Omit<CartaoParaVoce, 'loja'> {
  const quando = p.respondidoEm ?? p.fechadoEm ?? p.criadoEm;
  const idade = agora.getTime() - Date.parse(quando);
  const hoje = dataNoFusoDaLoja(agora, p.fuso);
  const r = p.resposta ?? {};
  const link = linkDaResposta(r);
  const base = {
    id: `plano:${p.id}`,
    fonte: 'plano' as const,
    tipo: 'marketing_pedido_plano',
    area: 'Marketing' as const,
    unidadeId: p.unidadeId,
    obrigatorio: false,
    desde: p.criadoEm,
    nota: null,
    podeCiente: false,
    podeAgoraNao: false,
    podeCalar: false,
    podeRefazer: false,
    perguntaSeFezFalta: false,
  };
  const botoes = (lista: { id: string; titulo: string }[]) => lista.map((b) => ({ ...b, nivel: 'toque' as NivelDoBotao }));
  const periodo = `de ${diaMes(p.periodoDe)} a ${diaMes(p.periodoAte)}`;
  let situacao: SituacaoDoCartao;
  let titulo: string;
  let porque: string | null;
  let lista: { id: string; titulo: string }[] = [];
  let ate: string | null = null;
  let semResposta: string | null = null;
  let comLink: { titulo: string; url: string } | null = null;
  switch (p.situacao) {
    case 'aguardando':
    case 'buscado':
      situacao = 'andamento';
      titulo = 'Plano de postagens: o Liame está montando';
      porque = `Você pediu às ${hora(new Date(p.criadoEm))}, ${periodo}. O Mister avisa quando ficar pronto.`;
      break;
    case 'pronto': {
      const decidir = typeof r?.plano?.decidir_ate === 'string' ? String(r.plano.decidir_ate) : null;
      const passou = decidir ? hoje > decidir : idade > DIAS_DO_CARTAO * DIA_MS;
      situacao = p.encerradoEm || passou ? 'feita' : 'espera';
      titulo = 'O plano novo está pronto para aprovar';
      const postagens = typeof r?.plano?.postagens === 'number' ? `${r.plano.postagens} ${r.plano.postagens === 1 ? 'postagem' : 'postagens'}, ` : '';
      const inicio = typeof r?.plano?.inicio === 'string' ? r.plano.inicio : p.periodoDe;
      const fim = typeof r?.plano?.fim === 'string' ? r.plano.fim : p.periodoAte;
      const fotos = typeof r?.plano?.fotos_faltando === 'number' && r.plano.fotos_faltando > 0 ? ` ${r.plano.fotos_faltando === 1 ? 'Falta 1 foto' : `Faltam ${r.plano.fotos_faltando} fotos`}.` : '';
      porque = `${postagens}de ${diaMes(inicio)} a ${diaMes(fim)}.${fotos} A aprovação é no Liame.`;
      ate = decidir;
      semResposta = 'nada é publicado sem a sua aprovação';
      comLink = link ? { titulo: 'Abrir no Liame', url: link } : null;
      if (situacao === 'espera') lista = [{ id: idDoBotaoDoPlano('deixar', p.id), titulo: 'Agora não' }];
      break;
    }
    case 'nao_deu':
    case 'vencido':
      situacao = p.encerradoEm ? 'feita' : idade > DIAS_DO_CARTAO * DIA_MS ? 'vencida' : 'espera';
      titulo = p.situacao === 'vencido' ? 'O pedido do plano venceu' : 'O plano novo não ficou pronto';
      porque =
        p.situacao === 'vencido'
          ? 'O Liame não respondeu a tempo, e o Mister cancelou o pedido para o plano não sair fora de hora.'
          : `${comMaiuscula(MOTIVOS_DO_NAO_DEU[p.motivo ?? ''] ?? MOTIVOS_DO_NAO_DEU.outro)}. Nada mudou nas postagens de hoje.`;
      semResposta = 'o plano de agora acaba sem o próximo';
      if (situacao === 'espera') lista = botoesDoDesfecho(p.situacao, p.id, false);
      break;
    default:
      situacao = 'feita';
      titulo = 'Já havia um plano esperando aprovação';
      porque = 'O Mister não pediu outro. A aprovação é no Liame.';
      comLink = link ? { titulo: 'Abrir no Liame', url: link } : null;
  }
  return { ...base, situacao, titulo, porque, ate, semResposta, botoes: botoes(lista), ...(comLink ? { link: comLink } : {}) };
}

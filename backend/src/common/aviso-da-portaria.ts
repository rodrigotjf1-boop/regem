import { sql } from 'drizzle-orm';
import { ehServidorLocal } from './modo';
import { chaveTelefone, sqlChaveTelefone } from './telefone-chave';
import { SEM_LOGISTICA_DO_CANAL } from '../modules/entregador/modo-entrega';
import { centavosDevidosNaPorta, pedidoSemCusto, type PedidoNaPorta } from '../modules/delivery/valor-na-porta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O AVISO DA PORTARIA (Q5 do `docs/plano-atendente-qualidade.md`, mig 527; pedido do dono em 29/11/2026: "aviso personalizado
// quando o entregador estiver próximo e a entrega for em apartamento — geralmente fica nos complementos; isso agiliza a
// entrega… avisar que está chegando, se pode aguardar na portaria"). O aviso de chegada de sempre sai a 20–70 m do endereço
// (`raio_chegada_m`): para quem mora em prédio é tarde — não dá tempo de descer. Aqui:
//  • o endereço é de PRÉDIO pelo complemento e pela referência (`ehEnderecoDePredio`);
//  • o aviso sai quando faltam N minutos (2, 3 ou 5 — `aviso_portaria_min`; 0 = desligado), pelo tempo da rota do OSRM a
//    partir da posição do app do entregador; sem o OSRM, pela distância em linha reta (METROS_POR_MINUTO);
//  • pergunta se o cliente pode aguardar na portaria; a resposta (o botão ou o que ele escrever logo depois) vai ao app do
//    entregador como "Resposta ao aviso da portaria" — o aviso ao entregador da mig 391, origem `robo`, motivo `outro` (que o
//    robô não usava), com o texto ACRESCENTADO ao recado aberto (o cliente toca no botão e depois manda o número do
//    apartamento: as duas coisas chegam).
//  • OS BOTÕES (o dono, 30/11/2026: "hoje entregador não é obrigado a subir em prédios… não consegue descer não vai adiantar, a
//    não ser que seja para entregador deixar na portaria caso já esteja pago"): "Aguardo na portaria" sempre; "Deixe na
//    portaria" SÓ com o pedido JÁ PAGO (`pedidoJaPago`) — e conferido de novo quando a resposta chega (o texto digitado igual
//    ao botão num pedido a pagar não vale). O recado "deixe na portaria" leva ao entregador o código de entrega: com o código
//    ligado na loja, o app só conclui com ele, e quem deixa na portaria não encontra o cliente — a autorização do cliente,
//    pelo próprio WhatsApp dele, faz as vezes de dizer o código na porta.
// Só o entregador da LOJA e os pedidos do próprio Regem (cardápio, WhatsApp): iFood e 99 avisam pelo app deles.

/** Os minutos que a loja escolhe (0 = desligado). */
export const MINUTOS_DA_PORTARIA = [0, 2, 3, 5] as const;

/**
 * Sem a rota do OSRM, a distância em linha reta que vale um minuto. Uma moto na cidade anda uns 20 km/h contando sinal e
 * curva (~330 m/min); em linha reta o caminho real é maior — 300 m por minuto fica do lado de avisar um pouco antes.
 * ESTIMATIVA (não medida na loja): o OSRM é o caminho principal; isto só vale quando ele não responde.
 */
export const METROS_POR_MINUTO = 300;

/** Até esta distância em linha reta o tempo da rota é consultado (mais longe, ainda não é hora de avisar ninguém). */
export const METROS_PARA_CONSULTAR_A_ROTA = 3000;

/** Por quanto tempo depois do aviso a mensagem do cliente ainda é resposta a ele (e vai ao entregador). */
export const MINUTOS_DA_RESPOSTA = 30;

/** Os botões do aviso (o título de botão do WhatsApp tem no máximo 20 letras). O segundo só no pedido já pago. */
export const BOTOES_DA_PORTARIA = [
  { id: 'portaria_aguardo', titulo: 'Aguardo na portaria' },
  { id: 'portaria_deixar', titulo: 'Deixe na portaria' },
] as const;

/** Os botões que o aviso leva: "Deixe na portaria" só com o pedido JÁ PAGO (quem paga na entrega precisa encontrar o entregador). */
export function botoesDaPortaria(pago: boolean): { id: string; titulo: string }[] {
  return (pago ? BOTOES_DA_PORTARIA : BOTOES_DA_PORTARIA.slice(0, 1)).map((b) => ({ id: b.id, titulo: b.titulo }));
}

/**
 * O pedido já está PAGO (nada a receber na porta)? O Pix do cardápio confirmado marca `pago` (`cardapio.service`); a parte paga
 * antes no canal fica nas parcelas pré-pagas — o que sobra é o que o entregador recebe (`centavosDevidosNaPorta`, a mesma conta
 * do recebimento). O pedido que saiu de graça (o prêmio do plano, o cupom ou o cashback cobriu tudo) também não tem nada a receber.
 * Total zerado sem desconto que o explique, ou ilegível: não conta como pago (o lado seguro — o cliente desce).
 */
export function pedidoJaPago(p: NonNullable<PedidoNaPorta>): boolean {
  if (p?.pago === true || pedidoSemCusto(p)) return true;
  const total = Number(p?.total);
  if (!Number.isFinite(total) || total <= 0) return false;
  return centavosDevidosNaPorta(p.total, p.pagamentos, p as any) === 0;
}

/** O minuto escolhido na tela (o que não for um dos de `MINUTOS_DA_PORTARIA` é recusado por quem salva). */
export function lerMinutosDaPortaria(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return (MINUTOS_DA_PORTARIA as readonly number[]).includes(n) ? n : NaN;
}

const normalizar = (v: unknown): string =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Palavras que só aparecem em endereço de prédio — uma basta. */
const PALAVRAS_DE_PREDIO = new Set(['apartamento', 'apto', 'apt', 'bloco', 'torre', 'condominio', 'edificio', 'predio', 'residencial', 'portaria', 'andar', 'cobertura']);

/**
 * O endereço é de PRÉDIO (apartamento, bloco, torre, condomínio)? Pelo complemento e pela referência que o cliente deu — nunca
 * pelo nome da rua ("Rua Torres Homem" não é prédio). Abreviações: "ap 302", "ap302", "apto 12", "bl 2", "bl b", "cond."
 */
export function ehEnderecoDePredio(...textos: unknown[]): boolean {
  const palavras = textos.map(normalizar).join(' ').split(' ').filter(Boolean);
  for (let i = 0; i < palavras.length; i++) {
    const p = palavras[i];
    const prox = palavras[i + 1] ?? '';
    if (PALAVRAS_DE_PREDIO.has(p)) return true;
    if (p === 'cond') return true;
    // "ap 302", "ap302", "apto302", "apt12"
    if (/^ap(to|t)?\d/.test(p) || (p === 'ap' && /^\d/.test(prox))) return true;
    // "bl 2", "bl b", "bl2"
    if (/^bl\d/.test(p) || (p === 'bl' && /^(\d|[a-z]$)/.test(prox))) return true;
  }
  return false;
}

/** O botão (ou o texto igual a ele) que o cliente tocou — ou null. */
export function respostaDaPortaria(texto: unknown, opcaoId?: unknown): 'aguardo' | 'deixar' | null {
  const id = String(opcaoId ?? '').trim();
  if (id === 'portaria_aguardo') return 'aguardo';
  if (id === 'portaria_deixar') return 'deixar';
  const t = normalizar(texto);
  if (t === normalizar(BOTOES_DA_PORTARIA[0].titulo)) return 'aguardo';
  if (t === normalizar(BOTOES_DA_PORTARIA[1].titulo)) return 'deixar';
  return null;
}

/** O que o cliente recebe depois de tocar num dos botões (`deixar_a_pagar` = pediu para deixar, mas o pedido não está pago). */
export const RESPOSTA_AO_CLIENTE: Record<'aguardo' | 'deixar' | 'deixar_a_pagar', string> = {
  aguardo: 'Combinado! Já avisei o entregador que você vai esperar na portaria. 👍',
  deixar: 'Combinado! Avisei o entregador para deixar o seu pedido na portaria. 👍',
  deixar_a_pagar:
    'Este pedido é pago na entrega, então o entregador precisa te encontrar para receber. Você consegue descer até a portaria? Se não, me diga aqui como ele te encontra que eu passo para ele.',
};

/** O que o entregador lê no app. */
export function textoAoEntregador(r: 'aguardo' | 'deixar' | 'deixar_a_pagar', codigo?: string | null): string {
  if (r === 'aguardo') return 'O cliente vai aguardar na portaria.';
  if (r === 'deixar_a_pagar') return 'O cliente pediu para deixar na portaria, mas o pedido NÃO está pago: receba antes de entregar.';
  const cod = String(codigo ?? '').trim();
  return `O cliente pediu para DEIXAR NA PORTARIA (o pedido já está pago).${cod ? ` Código de entrega para concluir: ${cod}.` : ''}`;
}

export interface ResultadoDaPortaria {
  /** true = era o botão do aviso: o Regem responde e a mensagem NÃO vai ao robô. */
  tratou: boolean;
  /** O texto para mandar ao cliente (só quando `tratou`). */
  responder?: string;
  /** O pedido cujo entregador recebeu a resposta (ou null, se nenhum). */
  pedidoId: string | null;
}

/**
 * A mensagem do cliente que chega pelo WhatsApp da loja é resposta ao aviso da portaria? O pedido A CAMINHO deste telefone
 * (pela chave do telefone, como o aviso ao entregador), com o aviso da portaria nos últimos `MINUTOS_DA_RESPOSTA`: o botão
 * vira recado ao entregador e o Regem responde (`tratou`); o texto livre também vai ao entregador, mas segue ao robô.
 * Nunca rejeita (V3): falhou = `{ tratou: false }` e a mensagem segue o caminho de sempre.
 */
export async function portaoDaPortaria(
  db: any,
  d: { tenantId: string; telefone: string; texto: unknown; opcaoId?: unknown },
): Promise<ResultadoDaPortaria> {
  const nada: ResultadoDaPortaria = { tratou: false, pedidoId: null };
  try {
    if (ehServidorLocal()) return nada;
    const texto = String(d.texto ?? '').trim();
    if (!texto && !d.opcaoId) return nada;
    const k = chaveTelefone(d.telefone);
    if (!k) return nada;
    const r: any = await db.execute(sql`
      select pe.id, pe.pago, pe.total, pe.desconto, pe.descontos, pe.pagamentos, pe.sinal_valor, pe.sinal_status, pe.codigo_entrega from pedido_externo pe
        join entregador_chegada ec on ec.pedido_id = pe.id and ec.tenant_id = pe.tenant_id
       where pe.tenant_id = ${d.tenantId}::uuid and pe.status = 'despachado' and pe.tipo <> 'retirada'
         and pe.entregador_id is not null
         and ec.portaria_avisada_em > now() - make_interval(mins => ${MINUTOS_DA_RESPOSTA})
         and ${sqlChaveTelefone(sql`pe.cliente_telefone`)} = ${k}
       order by ec.portaria_avisada_em desc
       limit 1`);
    const ped = (r?.rows ?? r ?? [])[0];
    const pedidoId = ped?.id ? String(ped.id) : null;
    if (!pedidoId) return nada;
    const botao = respostaDaPortaria(texto, d.opcaoId);
    // "Deixe na portaria" só vale com o pedido pago AGORA (o botão só vai ao pedido pago, mas o texto igual a ele pode vir de
    // qualquer um — e o pagamento é conferido na hora da resposta, não na do aviso).
    const resposta = botao === 'deixar' && !pedidoJaPago(ped) ? 'deixar_a_pagar' : botao;
    const recado = resposta ? textoAoEntregador(resposta, ped.codigo_entrega) : `O cliente escreveu: "${texto.slice(0, 300)}"`;
    await recadoDaPortaria(db, d.tenantId, pedidoId, recado);
    return resposta ? { tratou: true, responder: RESPOSTA_AO_CLIENTE[resposta], pedidoId } : { tratou: false, pedidoId };
  } catch {
    return nada;
  }
}

/**
 * O recado ao entregador (o aviso da mig 391, origem `robo`, motivo `outro`). Um aberto por pedido: o que o cliente manda
 * depois é ACRESCENTADO ao mesmo recado e ele volta a "não visto" — o app mostra de novo.
 */
async function recadoDaPortaria(db: any, tenantId: string, pedidoId: string, recado: string): Promise<void> {
  await db.execute(sql`
    insert into entregador_aviso (tenant_id, pedido_id, colaborador_id, origem, motivo, texto)
    select pe.tenant_id, pe.id, pe.entregador_id, 'robo', 'outro', ${recado}
      from pedido_externo pe
     where pe.tenant_id = ${tenantId}::uuid and pe.id = ${pedidoId}::uuid
       and pe.entregador_id is not null and pe.tipo <> 'retirada' and pe.status = 'despachado'
       and ${SEM_LOGISTICA_DO_CANAL}
    on conflict (pedido_id, motivo) where origem = 'robo' and respondido_em is null
    do update set texto = right(coalesce(entregador_aviso.texto || E'\n', '') || excluded.texto, 500), visto_em = null`);
  // `right`: passando de 500 letras, sai o mais VELHO — a resposta mais nova (o "deixe na portaria") é a que o entregador precisa.
}

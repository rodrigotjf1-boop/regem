/* eslint-disable @typescript-eslint/no-explicit-any */
import { sql } from 'drizzle-orm';
import { ehEmpresaDeAvaliacao } from './avaliacao-do-atendente';
import { ehEnderecoDePredio } from './aviso-da-portaria';
import { canalAvisaPeloWhatsapp } from './grupo-do-canal';

// O ATENDENTE SABE SE O CLIENTE VAI RECEBER O AVISO "CHEGANDO" (F6 da 10ª rodada da avaliação, 03/12/2026 — o dono: "o ideal é
// detectar quando um pedido está com um entregador; se não estiver ligado, então não tem aviso; estiver ligado e em rota, pela
// lógica o app está em uso… alguma forma do atendimento ter esse entendimento para disparar o aviso, que já é automático").
// O aviso de chegada sai SOZINHO do app do entregador (`EntregadorService.checarChegada`, a cada posição que o app manda):
// a ~70 m do endereço (`raio_chegada_m`), ou — endereço de prédio com o aviso da portaria ligado — quando faltam N minutos
// (`aviso_portaria_min`, mig 527). Ele só acontece se TUDO isto vale, e é o que esta regra confere, com as mesmas condições:
//  • o pedido saiu (`despachado`) com um entregador DA LOJA (`entregador_id`) e o app dele está mandando a posição — a
//    "posição ao vivo" é a dos últimos 10 minutos, a mesma da previsão de chegada e da página de rastreio;
//  • o endereço do cliente tem coordenadas (`entregador_chegada` com lat/lng — o app grava no primeiro ping depois da saída;
//    sem coordenada, a cerca nunca dispara);
//  • o pedido é do canal do Regem (iFood e 99 avisam pelo app deles) e a loja tem por onde mandar: a API oficial ou o n8n
//    (a mesma escolha do `ClienteService.resolverWebhook`; a empresa de avaliação não tem n8n — lá nunca sai).
// Antes de sair, o atendente só diz o que costuma acontecer se a loja USA o app do entregador (alguma posição nos últimos 7
// dias, da loja ou sem loja): "quando ele sair e estiver chegando, você recebe um aviso aqui". Sem isso, nunca promete.

/** A posição "ao vivo" do entregador: a dos últimos N minutos (a mesma da previsão de chegada e do rastreio). */
export const MINUTOS_DO_GPS_AO_VIVO = 10;
/** A loja "usa o app do entregador" se algum entregador dela mandou posição nestes últimos dias. */
export const DIAS_DO_APP_EM_USO = 7;

export type AvisoDeChegada = {
  /**
   * jaAvisado — o aviso de chegada deste pedido já saiu (o entregador está chegando ou chegou);
   * vaiAvisar — saiu com o entregador da loja, o app dele está ligado e o endereço tem coordenadas: o aviso sai sozinho;
   * quandoSair — ainda não saiu, e a loja usa o app do entregador: o aviso costuma sair quando ele estiver chegando;
   * semAviso — nada garante o aviso (o app desligado, saiu sem entregador no app, a loja não usa o app, sem por onde mandar).
   */
  situacao: 'jaAvisado' | 'vaiAvisar' | 'quandoSair' | 'semAviso';
  /** Prédio com o aviso da portaria ligado: o aviso sai quando faltarem N minutos (no lugar do aviso a ~70 m). */
  minutosAntes: number | null;
};

export type PedidoDoAviso = {
  id?: unknown;
  status?: unknown;
  tipo?: unknown;
  canal?: unknown;
  entregadorId?: unknown;
  unidadeId?: unknown;
  endereco?: unknown;
  enderecoReferencia?: unknown;
};

const ENCERRADOS = new Set(['entregue', 'concluido', 'cancelado']);

const uuid = (v: unknown): string | null => {
  const s = String(v ?? '').trim();
  return /^[0-9a-f-]{36}$/i.test(s) ? s : null;
};

const linhas = (r: any): any[] => r?.rows ?? r ?? [];

/**
 * A loja tem POR ONDE mandar o aviso no WhatsApp: a API oficial (`DeliveryService.avisarChegada`) ou o n8n da loja (ou o
 * global, `OTP_WEBHOOK_URL`) — a mesma escolha do `ClienteService.resolverWebhook`, que devolve nada na empresa de avaliação.
 */
export async function lojaTemPorOndeAvisar(db: any, tenantId: string): Promise<boolean> {
  const r = linhas(
    await db.execute(sql`
      select coalesce((select provedor from cardapio_config where tenant_id = ${tenantId}::uuid limit 1), 'evolution') as provedor,
             exists(select 1 from integracao where tenant_id = ${tenantId}::uuid and canal = 'n8n' and ativo
                     and coalesce(merchant_id, '') <> '') as n8n`),
  )[0];
  if (String(r?.provedor ?? '') === 'cloud') return true;
  if (ehEmpresaDeAvaliacao(tenantId)) return false;
  return r?.n8n === true || !!process.env.OTP_WEBHOOK_URL;
}

/** Os minutos do aviso da portaria (0 = desligado) — `entregador_config.aviso_portaria_min`, como o `configPagamento`. */
async function minutosDaPortaria(db: any, tenantId: string): Promise<number> {
  try {
    const r = linhas(await db.execute(sql`select aviso_portaria_min from entregador_config where tenant_id = ${tenantId}::uuid`))[0];
    const n = Number(r?.aviso_portaria_min ?? 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch (e: any) {
    // A loja que nunca configurou os entregadores (sem a tabela/coluna — só da nuvem): o padrão do `configPagamento`, desligado.
    if (e?.code === '42P01' || e?.code === '42703') return 0;
    throw e;
  }
}

/**
 * A loja USA o app do entregador: algum entregador mandou posição nos últimos `DIAS_DO_APP_EM_USO` dias — o da loja OU o sem
 * loja (V4). Sem a loja, a empresa toda.
 */
export async function lojaUsaOAppDoEntregador(db: any, tenantId: string, unidadeId?: unknown): Promise<boolean> {
  const u = uuid(unidadeId);
  const r = linhas(
    await db.execute(sql`
      select exists(
        select 1 from entregador_posicao pos
          join colaborador c on c.id = pos.colaborador_id and c.tenant_id = pos.tenant_id
         where pos.tenant_id = ${tenantId}::uuid
           and pos.atualizado_em >= now() - make_interval(days => ${DIAS_DO_APP_EM_USO})
           ${u ? sql`and (c.unidade_id is null or c.unidade_id = ${u}::uuid)` : sql``}) as usa`),
  )[0];
  return r?.usa === true;
}

/**
 * O aviso de chegada de cada pedido EM ANDAMENTO da lista (encerrado, cancelado ou de outro canal: fora do mapa). Quem chama
 * decide se é a entrega da loja (`acompanharPedido` só leva na entrega da loja). Poucas consultas para a lista toda; as
 * tabelas do entregador são só da nuvem — sem elas (servidor da loja) ou com falha na leitura, NADA (o atendente não promete
 * o que não sabe). Nunca rejeita.
 */
export async function avisoDeChegadaDosPedidos(
  db: any,
  tenantId: string,
  pedidos: readonly PedidoDoAviso[],
): Promise<Map<string, AvisoDeChegada>> {
  const saida = new Map<string, AvisoDeChegada>();
  const vivos = pedidos.filter(
    (p) => uuid(p.id) && !ENCERRADOS.has(String(p.status ?? '')) && String(p.tipo ?? '') !== 'retirada' && canalAvisaPeloWhatsapp(p.canal),
  );
  if (!vivos.length || !uuid(tenantId)) return saida;
  try {
    const semAviso = (): AvisoDeChegada => ({ situacao: 'semAviso', minutosAntes: null });
    if (!(await lojaTemPorOndeAvisar(db, tenantId))) {
      for (const p of vivos) saida.set(String(p.id), semAviso());
      return saida;
    }
    const portaria = await minutosDaPortaria(db, tenantId);
    // O prédio pelo MESMO texto que o app confere (`checarChegada`: a referência, ou o endereço quando não há referência).
    const minutosAntes = (p: PedidoDoAviso) => (portaria > 0 && ehEnderecoDePredio(p.enderecoReferencia || p.endereco) ? portaria : null);
    const sairam = vivos.filter((p) => String(p.status) === 'despachado');
    const naRua = new Map<string, { avisada: boolean; temDestino: boolean; aoVivo: boolean }>();
    if (sairam.length) {
      // O entregador de AGORA do pedido (se trocou de mão, vale o novo) e a posição dele; a cerca do endereço do pedido.
      const r = linhas(
        await db.execute(sql`
          select pe.id::text as id,
                 coalesce(ch.avisada, false) as avisada,
                 (ch.lat is not null and ch.lng is not null) as tem_destino,
                 exists(select 1 from entregador_posicao pos
                         where pos.colaborador_id = pe.entregador_id and pos.tenant_id = pe.tenant_id
                           and pos.atualizado_em >= now() - make_interval(mins => ${MINUTOS_DO_GPS_AO_VIVO})) as ao_vivo
            from pedido_externo pe
            left join entregador_chegada ch on ch.pedido_id = pe.id
           where pe.tenant_id = ${tenantId}::uuid
             and pe.id = any(string_to_array(${sairam.map((p) => uuid(p.id)).join(',')}, ',')::uuid[])
             and pe.entregador_id is not null`),
      );
      for (const x of r) naRua.set(String(x.id), { avisada: x.avisada === true, temDestino: x.tem_destino === true, aoVivo: x.ao_vivo === true });
    }
    const usaPorLoja = new Map<string, boolean>();
    for (const p of vivos.filter((x) => String(x.status) !== 'despachado')) {
      const chave = uuid(p.unidadeId) ?? '';
      if (!usaPorLoja.has(chave)) usaPorLoja.set(chave, await lojaUsaOAppDoEntregador(db, tenantId, chave || null));
    }
    for (const p of vivos) {
      const id = String(p.id);
      if (String(p.status) === 'despachado') {
        const n = naRua.get(id);
        if (n?.avisada) saida.set(id, { situacao: 'jaAvisado', minutosAntes: null });
        else if (n?.aoVivo && n.temDestino) saida.set(id, { situacao: 'vaiAvisar', minutosAntes: minutosAntes(p) });
        else saida.set(id, semAviso());
      } else if (usaPorLoja.get(uuid(p.unidadeId) ?? '')) saida.set(id, { situacao: 'quandoSair', minutosAntes: minutosAntes(p) });
      else saida.set(id, semAviso());
    }
    return saida;
  } catch {
    // Sem as tabelas do entregador (servidor da loja — só da nuvem) ou falha na leitura: nada — o atendente não promete.
    return new Map();
  }
}

/**
 * Para a pergunta ANTES do pedido ("vou ser avisado quando chegar?", `consultar_loja`): a loja usa o app do entregador e tem
 * por onde mandar → o aviso costuma sair; prédio com o aviso da portaria ligado, N minutos antes. Falha: nada (não promete).
 */
export async function avisoDeChegadaDaLoja(
  db: any,
  tenantId: string,
  unidadeId?: unknown,
): Promise<{ lojaAvisaQuandoChega: boolean; minutosAntesNoPredio: number | null } | null> {
  try {
    if (!uuid(tenantId)) return null;
    const avisa = (await lojaTemPorOndeAvisar(db, tenantId)) && (await lojaUsaOAppDoEntregador(db, tenantId, unidadeId));
    const portaria = avisa ? await minutosDaPortaria(db, tenantId) : 0;
    return { lojaAvisaQuandoChega: avisa, minutosAntesNoPredio: portaria > 0 ? portaria : null };
  } catch {
    return null;
  }
}

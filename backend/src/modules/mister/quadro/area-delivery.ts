import { sql } from 'drizzle-orm';
import { sqlUnidadeOuRede } from '../../../common/filtro-unidade';
import { DeliveryService } from '../../delivery/delivery.service';
import { PausaDoCanalService } from '../../delivery/pausa-do-canal.service';
import { PREPARO_DA_ENCOMENDA_MIN } from '../mister-agente.regras';
import { PEDIDO_PARADO_JANELA_H, situacaoDa99SemLogin, situacaoDoIfoodSemResposta } from '../mister-avisos.regras';
import { TEMPO_PADRAO_DO_PEDIDO_MIN } from '../mister-padroes';
import { horaNoFuso } from '../../../common/data';
import { completar, diaDe, linhas, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/delivery';
const VAZIO = completar('Nenhum aplicativo nem cardápio digital ligado', 'Ligar um aplicativo', '/delivery/configuracoes?aba=integracoes');

const juntarNomes = (nomes: readonly string[]): string => (nomes.length < 2 ? nomes.join('') : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`);

/** O Painel do Delivery: os canais que a loja tem, os pausados e quando a pausa acaba. */
async function dosCanais(c: ContextoDoQuadro): Promise<Parte> {
  const { canais } = await c.achar(PausaDoCanalService).estado(c.tenantId, c.unidade, c.agora);
  // O canal que não respondeu não é um canal desligado.
  if (canais.some((x) => x.naoLido)) throw new Error('um canal não respondeu');
  const tem = canais.filter((x) => x.disponivel);
  if (!tem.length) return { falta: VAZIO };
  const abertos = tem.filter((x) => !x.pausa).map((x) => x.nome);
  const pausados = tem.filter((x) => x.pausa);
  return {
    fatos: [
      ...se(abertos.length, `${juntarNomes(abertos)}: sem pausa`),
      ...pausados.map((x) => `${x.nome}: pausado até ${horaNoFuso(new Date(x.pausa!.ate))}`),
    ],
    datas: pausados.map((x) => ({ dia: diaDe(x.pausa!.ate), texto: `${horaNoFuso(new Date(x.pausa!.ate))} · fim da pausa do ${x.nome}` })),
  };
}

/** O aplicativo que caiu: a mesma régua do aviso "canal desconectado". */
async function dosCaidos(c: ContextoDoQuadro): Promise<Parte> {
  const canais = linhas(
    await c.db.execute(sql`
      select i.id::text as id, i.canal, i.config ->> 'semRespostaDesde' as desde, i.config ->> 'lastAuthErrno' as errno
        from integracao i
       where i.tenant_id = ${c.tenantId}::uuid and i.ativo and i.canal in ('ifood', '99food') ${sqlUnidadeOuRede('i.unidade_id', c.unidade)}`),
  );
  const pede: string[] = [];
  for (const i of canais) {
    const base = { tenantId: c.tenantId, unidadeId: null, integracaoId: i.id };
    if (i.canal === 'ifood' && i.desde && situacaoDoIfoodSemResposta({ ...base, desde: new Date(i.desde), motivo: null }, '', c.agora)) pede.push('O iFood parou de responder ao Regem');
    if (i.canal === '99food' && situacaoDa99SemLogin({ ...base, errno: Number(i.errno) }, '')) pede.push('A 99 recusou o login do Regem');
  }
  return { pede: [...new Set(pede)] };
}

/** Desde quando o pedido está na etapa em que está, como o aviso do pedido parado conta. */
export function naEtapaDesde(p: { status: string; tipo?: string | null; criadoEm: any; confirmadoEm?: any; prontoEm?: any; agendamento?: any }): number | null {
  const ms = (v: any) => (v ? new Date(v).getTime() : null);
  const criado = ms(p.criadoEm) ?? 0;
  const etapa =
    p.status === 'novo' ? criado
    : p.status === 'confirmado' ? (ms(p.confirmadoEm) ?? criado)
    : p.status === 'pronto' && p.tipo === 'entrega' ? (ms(p.prontoEm) ?? ms(p.confirmadoEm) ?? criado)
    : null;
  if (etapa === null) return null;
  const marcado = ms(p.agendamento);
  return marcado === null ? etapa : Math.max(etapa, marcado - PREPARO_DA_ENCOMENDA_MIN * 60_000);
}

/** O pedido parado no quadro do Delivery, pelo tempo que a loja escolheu no aviso (sem escolha, o de fábrica). */
async function dosParados(c: ContextoDoQuadro): Promise<Parte> {
  const [regra] = linhas(await c.db.execute(sql`select parametro from mister_aviso_regra where tenant_id = ${c.tenantId}::uuid and tipo = 'pedido_parado'`));
  const tempo = (Number(regra?.parametro) || TEMPO_PADRAO_DO_PEDIDO_MIN) * 60_000;
  const agora = c.agora.getTime();
  const pedidos: any[] = await c.achar(DeliveryService).listar(c.tenantId, c.unidade, { paraOPainel: true });
  const n = pedidos.filter((p) => {
    const desde = naEtapaDesde(p);
    return desde !== null && agora - desde > tempo && agora - new Date(p.criadoEm).getTime() < PEDIDO_PARADO_JANELA_H * 3_600_000;
  }).length;
  return { pede: se(n, `${plural(n, 'pedido parado', 'pedidos parados')} há mais de ${tempo / 60_000} minutos`) };
}

export const DELIVERY: LeitorDaArea = {
  area: 'Delivery e aplicativos', href: TELA, vazio: VAZIO,
  fontes: [{ chave: 'delivery', ler: dosCanais }, { chave: 'delivery', ler: dosCaidos }, { chave: 'delivery', ler: dosParados }],
};

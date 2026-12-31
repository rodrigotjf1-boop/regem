import { sql } from 'drizzle-orm';
import { avaliacoesComResposta } from '../../../common/avaliacoes-com-resposta';
import { sqlUnidadeOuRede } from '../../../common/filtro-unidade';
import { NotaDoPedidoService } from '../../avaliacao-pedido/nota-do-pedido.service';
import { AvaliacoesService } from '../../avaliacoes-resposta/avaliacoes.service';
import { completar, linhas, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/delivery/avaliacoes';
const AJUSTE = '/delivery/configuracoes?aba=robo';
const DIAS = '30';

/** Delivery › Avaliações: a nota média dos últimos 30 dias e quantas avaliações. */
async function dasNotas(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(NotaDoPedidoService).listaNaNuvem(c.tenantId, c.unidade, DIAS);
  const n = Number(r.kpis.avaliacoes);
  if (!r.ajustes.ativa && !n) return { falta: completar('O pedido de nota depois da entrega está desligado', 'Ligar o pedido de nota', AJUSTE) };
  if (!n || r.kpis.media === null) return { falta: { texto: `Nenhuma avaliação nos últimos ${DIAS} dias`, completar: null } };
  return { fatos: [`Nota ${Number(r.kpis.media).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} em ${DIAS} dias, de ${plural(n, 'avaliação', 'avaliações')}`] };
}

/** Atendimento: a nota baixa que virou caso e ninguém resolveu. */
async function dosCasos(c: ContextoDoQuadro): Promise<Parte> {
  const [r] = linhas(
    await c.db.execute(sql`
      select count(*)::int as n from atendimento_chamado c
       where c.tenant_id = ${c.tenantId}::uuid and c.status = 'aberto' and c.tipo = 'avaliacao' ${sqlUnidadeOuRede('c.unidade_id', c.unidade)}`),
  );
  const n = Number(r?.n ?? 0);
  return { pede: se(n, `${plural(n, 'nota baixa espera', 'notas baixas esperam')} resposta no Atendimento`) };
}

/** As avaliações do cardápio, do iFood e do Google que ainda aceitam resposta. */
async function dasRespostas(c: ContextoDoQuadro): Promise<Parte> {
  const r = await c.achar(AvaliacoesService).tela(c.user, c.unidade, {});
  const n = Number(r.contagem.responder ?? 0);
  return { pede: se(n, `${plural(n, 'avaliação', 'avaliações')} por responder`) };
}

export const REPUTACAO: LeitorDaArea = {
  area: 'Reputação e clientes', href: TELA,
  vazio: { texto: `Nenhuma avaliação nos últimos ${DIAS} dias`, completar: null },
  fontes: [
    { chave: 'delivery', ler: dasNotas },
    { chave: 'pedidos', ler: dosCasos },
    { chave: 'delivery', ligada: () => avaliacoesComResposta(), ler: dasRespostas },
  ],
};

import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { colaborador, contador, integracao } from '../../db/schema';
import { EscalaService } from '../escala/escala.service';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { AuthUser } from '../../auth/auth-user';
import { ehIdDeColaborador } from '../colaborador/dados-pessoais';
import { exigirAcimaDaPessoa } from '../colaborador/nivel-do-colaborador';

import { agendaObrigacoesLigada, exigirContatoComPin } from '../../common/agenda-obrigacoes';
import { hojeISO } from '../../common/data';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { fetchNoIpConferido, urlPublicaSegura } from '../../common/ssrf-guard';
import { encerraNoRegistro, lerDesligamento, mudaOContato, type PedidoDeDesligamento } from './desligamento.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O que o desligamento devolve da pessoa: só o que a tela mostra (o resumo da senha e o do PIN nunca saem da API).
const COLUNAS = {
  id: colaborador.id,
  nome: colaborador.nome,
  unidadeId: colaborador.unidadeId,
  status: colaborador.status,
  desligamentoTipo: colaborador.desligamentoTipo,
  desligamentoMotivo: colaborador.desligamentoMotivo,
  desligamentoData: colaborador.desligamentoData,
  avisoInicio: colaborador.avisoInicio,
  avisoOpcao: colaborador.avisoOpcao,
  avisoFim: colaborador.avisoFim,
  desligadoEm: colaborador.desligadoEm,
  pontoEnviadoEm: colaborador.pontoEnviadoEm,
};

/** O registro que a pessoa já tem é este mesmo (o toque repetido, a rede que tentou de novo)? O motivo fica de fora. */
function mesmoDesligamento(atual: any, p: PedidoDeDesligamento): boolean {
  return (
    atual.desligamentoTipo === p.tipo &&
    atual.desligamentoData === p.ultimoDia &&
    (atual.avisoInicio ?? null) === (p.aviso?.inicio ?? null) &&
    (atual.avisoFim ?? null) === (p.aviso?.fim ?? null) &&
    (atual.avisoOpcao ?? null) === (p.aviso?.opcao ?? null)
  );
}

@Injectable()
export class DesligamentoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ===== Contador (destino do relatório de ponto) =====
  listarContadores(tenantId: string) {
    return this.db
      .select()
      .from(contador)
      .where(eq(contador.tenantId, tenantId))
      .orderBy(desc(contador.createdAt));
  }

  async salvarContador(tenantId: string, atorId: string | null, dto: any) {
    const nome = (dto?.nome ?? '').trim();
    const whatsapp = (dto?.whatsapp ?? '').trim();
    if (!nome || !whatsapp)
      throw new BadRequestException('Informe nome e WhatsApp do contador.');
    if (dto?.id) {
      const dele = and(eq(contador.id, dto.id), eq(contador.tenantId, tenantId));
      const contato = { whatsapp, email: dto.email ?? null, ativo: dto.ativo !== false };
      if (agendaObrigacoesLigada()) {
        const [antes] = await this.db.select({ whatsapp: contador.whatsapp, email: contador.email, ativo: contador.ativo }).from(contador).where(dele);
        exigirContatoComPin(!!antes && mudaOContato(antes, contato));
      }
      const [row] = await this.db
        .update(contador)
        .set({ nome, ...contato, updatedAt: new Date() })
        .where(dele)
        .returning();
      return row;
    }
    // O mais novo é o que vale: outro cadastro é outro contato.
    exigirContatoComPin(true);
    const [row] = await this.db
      .insert(contador)
      .values({ tenantId, nome, whatsapp, email: dto.email ?? null, cadastradoPorId: atorId ?? null })
      .returning();
    return row;
  }

  async removerContador(tenantId: string, id: string) {
    await this.db
      .update(contador)
      .set({ ativo: false, updatedAt: new Date() })
      .where(and(eq(contador.id, id), eq(contador.tenantId, tenantId)));
    return { ok: true };
  }

  // ===== Desligamento =====

  /**
   * A pessoa a desligar: da empresa do token, não excluída e, com a loja em uso, dessa loja; e pela régua de quem tira o acesso
   * de alguém (`exigirAcimaDaPessoa`). A linha fica presa até o fim da transação: dois toques não aplicam o aviso duas vezes.
   */
  private async alvo(tx: any, ator: AuthUser, loja: string | null, id: string) {
    if (!ehIdDeColaborador(id)) throw new NotFoundException('Colaborador não encontrado.');
    const [c] = await tx
      .select({ ...COLUNAS, perfilAcessoId: colaborador.perfilAcessoId, funcaoId: colaborador.funcaoId })
      .from(colaborador)
      .where(
        and(
          eq(colaborador.id, id),
          eq(colaborador.tenantId, ator.tenantId),
          isNull(colaborador.deletedAt),
          ...(loja ? [eq(colaborador.unidadeId, loja)] : []),
        ),
      )
      .for('no key update');
    if (!c) throw new NotFoundException('Colaborador não encontrado.');
    await exigirAcimaDaPessoa(tx, ator, c, { aSiMesmo: 'Você não pode registrar o seu próprio desligamento.', oQue: 'desligar' });
    return c;
  }

  /**
   * Registra o desligamento: ajusta a escala, grava a data e diz até quando vale o acesso (`desligamento.regras.ts`). Toda
   * recusa vem antes da primeira gravação; a escala, a pessoa e a trilha entram juntas ou nenhuma entra. O ponto vai ao
   * contador só depois do commit: a rede nunca fica dentro da transação (V167).
   */
  async desligar(ator: AuthUser, loja: string | null, colaboradorId: string, corpo: unknown) {
    const { tenantId } = ator;
    const hoje = hojeISO();
    const pedido = lerDesligamento(corpo, hoje);
    const destino = pedido.enviarPonto ? await this.contadorDoPedido(tenantId, pedido.contadorId) : null;

    const { linha, jaRegistrado } = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const atual = await this.alvo(tx, ator, loja, colaboradorId);
        const mesmo = mesmoDesligamento(atual, pedido);
        if (mesmo && (atual.desligamentoMotivo ?? null) === pedido.motivo) return { linha: atual, jaRegistrado: true };

        // A escala é a de sempre (`EscalaService`), pela conexão desta transação. Só o motivo mudou: ela já está certa.
        if (!mesmo) {
          const escala = new EscalaService(tx);
          if (pedido.aviso) await escala.aplicarAvisoPrevio(tenantId, colaboradorId, pedido.aviso.inicio, pedido.aviso.fim, pedido.aviso.opcao);
          else await escala.encerrarEscala(tenantId, colaboradorId, pedido.ultimoDia);
        }

        const agora = new Date();
        const encerra = encerraNoRegistro(pedido, hoje);
        const [row] = await tx
          .update(colaborador)
          .set({
            desligamentoTipo: pedido.tipo,
            desligamentoMotivo: pedido.motivo,
            desligamentoPorId: ator.colaboradorId ?? null,
            desligamentoData: pedido.ultimoDia,
            avisoInicio: pedido.aviso?.inicio ?? null,
            avisoOpcao: pedido.aviso?.opcao ?? null,
            avisoFim: pedido.aviso?.fim ?? null,
            // Com o último dia por vir, a pessoa continua entrando e batendo o ponto; a rotina encerra depois dele. O
            // `desligadoEm` de uma saída antiga (a pessoa voltou) sai, para a rotina enxergar esta.
            ...(encerra ? { status: 'bloqueado', desligadoEm: agora } : { desligadoEm: null }),
            updatedAt: agora,
          })
          .where(and(eq(colaborador.id, colaboradorId), eq(colaborador.tenantId, tenantId)))
          .returning(COLUNAS);

        await this.auditoria.registrarNaTransacao(tx, {
          tenantId,
          atorId: ator.colaboradorId,
          atorPerfil: ator.categoria,
          tipo: 'colaborador',
          acao: 'desligou_colaborador',
          entidadeTipo: 'colaborador',
          entidadeId: colaboradorId,
          detalhe: {
            tipo: pedido.tipo,
            avisoOpcao: pedido.aviso?.opcao ?? null,
            desligamentoData: pedido.ultimoDia,
            acesso: encerra ? 'encerrado' : 'ate_o_ultimo_dia',
          },
        });
        return { linha: row, jaRegistrado: false };
      }),
    );

    // O relatório de ponto ao contador (WhatsApp/n8n). O registro repetido não manda o mesmo ponto de novo.
    let avisoContador: string | null = null;
    if (destino && !(jaRegistrado && linha.pontoEnviadoEm)) {
      const enviado = await this.enviarPontoContador(tenantId, destino, linha, pedido.pontoInicio, pedido.pontoFim);
      if (enviado)
        await this.db
          .update(colaborador)
          .set({ pontoEnviadoEm: new Date(), pontoEnviadoContadorId: destino.id, updatedAt: new Date() })
          .where(and(eq(colaborador.id, colaboradorId), eq(colaborador.tenantId, tenantId)));
      avisoContador = enviado
        ? `Relatório de ponto enviado ao contador ${destino.nome}.`
        : `Sem robô (n8n) ativo: cadastre a integração para enviar ao contador ${destino.nome}.`;
    }

    return {
      ok: true,
      colaborador: Object.fromEntries(Object.keys(COLUNAS).map((c) => [c, linha[c]])), // nem o perfil nem a função, que a trava leu
      ultimoDia: pedido.ultimoDia,
      acesso: linha.status === 'bloqueado' ? 'encerrado' : 'ate_o_ultimo_dia',
      jaRegistrado,
      avisoContador,
    };
  }

  /** O contador da empresa que vai receber o ponto; sem ele, a recusa vem antes de mexer na escala ou na pessoa. */
  private async contadorDoPedido(tenantId: string, id: string | null) {
    const [ct] = ehIdDeColaborador(id)
      ? await this.db.select().from(contador).where(and(eq(contador.id, id), eq(contador.tenantId, tenantId)))
      : [];
    if (!ct) throw new NotFoundException('Contador não encontrado.');
    return ct;
  }

  // Dispara o relatório de ponto (link do espelho) ao WhatsApp do contador via n8n.
  // Sem PDF no servidor: mandamos o LINK do espelho (retenção 5 anos — Portaria 671).
  private async enviarPontoContador(
    tenantId: string,
    ct: any,
    colab: any,
    inicio: string,
    fim: string,
  ): Promise<boolean> {
    const [row] = await this.db
      .select()
      .from(integracao)
      .where(and(eq(integracao.tenantId, tenantId), eq(integracao.canal, 'n8n')));
    const url = row?.merchantId;
    if (!row?.ativo || !url) return false;
    // Anti-SSRF: a URL do n8n é digitada pela loja — a mesma trava do aviso de pedido e do OTP.
    if (!(await urlPublicaSegura(url))) return false;
    const base = process.env.APP_URL || process.env.CARDAPIO_BASE_URL || '';
    const link = `${base}/espelho-ponto?colaboradorId=${colab.id}&inicio=${inicio}&fim=${fim}`;
    const payload = {
      evento: 'ponto_contador',
      telefone: ct.whatsapp,
      contadorNome: ct.nome,
      colaboradorNome: colab.nome,
      periodoInicio: inicio,
      periodoFim: fim,
      link,
      tenantId,
      em: new Date().toISOString(),
    };
    try {
      const body = JSON.stringify(payload);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (row.clientSecret) {
        const { createHmac } = await import('node:crypto');
        headers['X-Regem-Signature'] = createHmac('sha256', row.clientSecret).update(body).digest('hex');
      }
      // `redirect: 'manual'`: a trava confere só o endereço cadastrado, não o destino de um redirecionamento.
      const r = await fetchNoIpConferido(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(8000) });
      return r.ok;
    } catch {
      return false;
    }
  }
}

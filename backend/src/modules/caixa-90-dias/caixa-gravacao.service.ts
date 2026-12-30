import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { transacaoComDepois, type Depois } from '../../common/transacao-com-depois';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService, SO_O_PRESIDENTE_LE } from '../auditoria/auditoria.service';
import { conflito, cortar, exigirPresidente, linhas, naoAchei, quemFaz, recusar, repetiuChave, UUID, type QuemFaz } from '../contas-a-pagar/contas.comum';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { governoDisponivel } from '../governo/governo.comum';
import { BaseDoCaixaService } from './base-do-caixa.service';
import { exigirCaixa, lerAjuste, lerCombinadas, lerODito, pegarAVez, TEXTOS_DO_CAIXA } from './caixa-90-dias.comum';
import { AjustesDoCaixaDto, LembreteDto, MudancaDto, PropostaDto, RetiradaDto, SaldoDto } from './dto/caixa-90-dias.dto';
import { lerSocios } from './dinheiro.leitura';
import { oQueResolve, prever } from './e-se';
import { seMuda } from './tela-do-caixa';

/** Mais propostas que isto ninguém compara numa tela. */
const TETO_DE_PROPOSTAS = 12;
export type Gravado = { ok: true; /** O mesmo pedido outra vez: nada foi feito de novo. */ repetido?: true };
const gravado = (repetido: boolean): Gravado => ({ ok: true, ...(repetido ? { repetido: true as const } : {}) });

/**
 * O QUE A PESSOA DIZ AO CAIXA: o saldo, a data que combinou, a proposta que recebeu, o que foi cada retirada e os ajustes. Toda gravação na mesma
 * ordem: a chave e o papel; o corpo pela porta; a transação, uma por vez na empresa; já está assim? devolve o que está feito (V149); dá para
 * fazer?; e só então grava. NADA daqui paga, transfere, antecipa, contrata nem manda mensagem: só muda o que este caixa prevê e mostra.
 */
@Injectable()
export class CaixaGravacaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly base: BaseDoCaixaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O saldo de hoje, da empresa inteira. Vale até o próximo extrato, que sempre vale mais. */
  async dizerSaldo(user: AuthUser, corpo: unknown): Promise<Gravado> {
    const quem = this.presidente(user);
    const { id, centavos } = lerPelaPorta(SaldoDto, corpo);
    const hoje = await this.base.hojeDe(quem.tenantId);
    return this.naVez(quem, async (tx, depois) => {
      const novo = linhas(
        await tx.execute(sql`
          insert into caixa_dias_saldo (id, tenant_id, centavos, dia, por, por_nome)
          values (${id}::uuid, ${quem.tenantId}::uuid, ${centavos}, ${hoje}::date, ${quem.colaboradorId}::uuid, ${quem.nome}) on conflict (id) do nothing returning 1 as novo`),
      ).length > 0;
      if (!novo) {
        const [antes] = linhas(await tx.execute(sql`select centavos from caixa_dias_saldo where id = ${id}::uuid and tenant_id = ${quem.tenantId}::uuid`));
        if (!antes || Number(antes.centavos) !== centavos) throw this.outraCoisa();
        return true;
      }
      depois(() => this.auditar(quem, 'saldo_dito'));
      return false;
    });
  }

  // ─── A data combinada ────────────────────────────────────────────────────────────────────

  /**
   * Muda a data de uma saída SÓ na previsão deste caixa: a conta em Contas a pagar continua com a data dela. O servidor refaz a conta e só aceita a
   * saída que ele mesmo ofereceria agora: o imposto, a folha e o que já mudou não passam por aqui.
   */
  async mudarData(user: AuthUser, corpo: unknown): Promise<Gravado> {
    const quem = this.presidente(user);
    const d = lerPelaPorta(MudancaDto, corpo);
    const { tenantId } = quem;
    const jaFeita = async (ex: Pick<DrizzleDB, 'execute'>): Promise<boolean> => {
      const [l] = linhas(await ex.execute(sql`select tenant_id::text as t, chave, para::text as para, centavos from caixa_dias_data where id = ${d.id}::uuid`));
      if (!l) return false;
      if (l.t !== tenantId || l.chave !== d.chave || l.para !== d.para || Number(l.centavos) !== d.centavos) throw this.outraCoisa();
      return true;
    };
    if (await jaFeita(this.db)) return gravado(true);

    const dito = await lerODito(this.db, tenantId);
    const { base } = await this.base.ler(tenantId, dito);
    const opcao = base && oQueResolve(base, prever(base), {})?.opcoes.find((o) => o.chave === d.opcao);
    const m = opcao && seMuda(opcao) ? opcao.mudancas[0] : null;
    if (!m || m.chave !== d.chave || m.para !== d.para || m.centavos !== d.centavos) throw conflito(TEXTOS_DO_CAIXA.mudou, 'CAIXA_MUDOU');

    return this.naVez(quem, async (tx, depois) => {
      if (await jaFeita(tx)) return true;
      // Entre a conta e a vez, alguém combinou outra data ou mudou o que o caixa conta: a saída pode não ser mais esta.
      const agora = await lerCombinadas(tx, tenantId);
      const { ajuste } = await lerAjuste(tx, tenantId);
      if (agora.map((c) => c.id).join() !== dito.combinadas.map((c) => c.id).join() || ajuste.costume !== dito.ajuste.costume) throw conflito(TEXTOS_DO_CAIXA.mudou, 'CAIXA_MUDOU');
      const { alvo } = m;
      try {
        await tx.execute(sql`
          insert into caixa_dias_data (id, tenant_id, unidade_id, chave, de_onde, nome, fornecedor_id, de, para, centavos, total_centavos, criado_por, criado_por_nome)
          values (${d.id}::uuid, ${tenantId}::uuid, ${alvo.lojaId}::uuid, ${alvo.chave}, ${alvo.deOnde}, ${cortar(alvo.nome, 200)}, ${alvo.fornecedorId}::uuid, ${alvo.dia}::date, ${m.para}::date,
                  ${m.centavos}, ${alvo.centavos}, ${quem.colaboradorId}::uuid, ${quem.nome})`);
      } catch (e) {
        throw repetiuChave(e) ? conflito(TEXTOS_DO_CAIXA.mudou, 'CAIXA_MUDOU') : e;
      }
      depois(() => this.auditar(quem, 'data_combinada', { de: alvo.dia, para: m.para, deOnde: alvo.deOnde }, d.id));
      return false;
    });
  }

  /** A saída volta para o dia dela. */
  async desfazerData(user: AuthUser, id: string): Promise<Gravado> {
    const quem = this.presidente(user);
    return this.encerrar(quem, id, {
      feito: (tx) => tx.execute(sql`
        update caixa_dias_data set desfeita_em = clock_timestamp(), desfeita_por = ${quem.colaboradorId}::uuid, desfeita_por_nome = ${quem.nome}
         where id = ${id}::uuid and tenant_id = ${quem.tenantId}::uuid and desfeita_em is null returning id::text as id`),
      existe: (tx) => tx.execute(sql`select 1 as existe from caixa_dias_data where id = ${id}::uuid and tenant_id = ${quem.tenantId}::uuid`),
      acao: 'data_desfeita', naoAchou: 'Essa data combinada não está mais aqui.',
    });
  }

  // ─── As propostas ──────────────────────────────────────────────────────────────────────

  /** A proposta que a pessoa recebeu, para comparar. Fica só aqui: nenhuma vai a banco nenhum (CX-8). */
  async porProposta(user: AuthUser, corpo: unknown): Promise<Gravado> {
    const quem = this.presidente(user);
    const d = lerPelaPorta(PropostaDto, corpo);
    const deQuem = cortar(d.deQuem, 60);
    if (!deQuem) recusar('Diga de quem é a proposta.', 'CORPO_INVALIDO');
    return this.naVez(quem, async (tx, depois) => {
      const [antes] = linhas(
        await tx.execute(sql`
          select tenant_id::text as t, de_quem as q, valor_centavos as v, vezes as n, juro_mes_milesimos as j, seguro_centavos as s, tarifa_centavos as f, imposto_centavos as i
            from caixa_dias_proposta where id = ${d.id}::uuid`),
      );
      if (antes) {
        const igual = antes.t === quem.tenantId && antes.q === deQuem &&
          [[antes.v, d.valorCentavos], [antes.n, d.vezes], [antes.j, d.juroMesMilesimos], [antes.s, d.seguroCentavos], [antes.f, d.tarifaCentavos], [antes.i, d.impostoCentavos]]
            .every(([a, b]) => (a === null ? b === null : b !== null && Number(a) === b));
        if (!igual) throw this.outraCoisa();
        return true;
      }
      const [{ n }] = linhas(await tx.execute(sql`select count(*)::int as n from caixa_dias_proposta where tenant_id = ${quem.tenantId}::uuid and tirada_em is null`));
      if (Number(n) >= TETO_DE_PROPOSTAS) throw conflito(`Já são ${TETO_DE_PROPOSTAS} propostas na comparação. Tire uma antes de pôr outra.`, 'PROPOSTAS_DEMAIS');
      await tx.execute(sql`
        insert into caixa_dias_proposta (id, tenant_id, de_quem, valor_centavos, vezes, juro_mes_milesimos, seguro_centavos, tarifa_centavos, imposto_centavos, criado_por, criado_por_nome)
        values (${d.id}::uuid, ${quem.tenantId}::uuid, ${deQuem}, ${d.valorCentavos}, ${d.vezes}, ${d.juroMesMilesimos}, ${d.seguroCentavos}, ${d.tarifaCentavos}, ${d.impostoCentavos},
                ${quem.colaboradorId}::uuid, ${quem.nome})`);
      depois(() => this.auditar(quem, 'proposta_posta', {}, d.id));
      return false;
    });
  }

  async tirarProposta(user: AuthUser, id: string): Promise<Gravado> {
    const quem = this.presidente(user);
    return this.encerrar(quem, id, {
      feito: (tx) => tx.execute(sql`
        update caixa_dias_proposta set tirada_em = clock_timestamp(), tirada_por = ${quem.colaboradorId}::uuid, tirada_por_nome = ${quem.nome}
         where id = ${id}::uuid and tenant_id = ${quem.tenantId}::uuid and tirada_em is null returning id::text as id`),
      existe: (tx) => tx.execute(sql`select 1 as existe from caixa_dias_proposta where id = ${id}::uuid and tenant_id = ${quem.tenantId}::uuid`),
      acao: 'proposta_tirada', naoAchou: 'Essa proposta não está mais aqui.',
    });
  }

  // ─── As retiradas dos sócios ─────────────────────────────────────────────────────────────────

  /** O que foi aquela saída do extrato, e de quem (CX-9). Só anota: não muda o extrato, e não diz se paga imposto. */
  async dizerRetirada(user: AuthUser, id: string, corpo: unknown): Promise<Gravado> {
    const quem = this.presidente(user);
    const d = lerPelaPorta(RetiradaDto, corpo);
    this.exigirId(id, 'Essa retirada não está mais no extrato.');
    return this.naVez(quem, async (tx, depois) => {
      const [l] = linhas(
        await tx.execute(sql`
          select r.o_que_e as "oQueE", r.quem_id::text as "quemId", r.quem, coalesce(r.versao, 0) as versao
            from banco_lancamento l left join caixa_dias_retirada r on r.lancamento_id = l.id and r.tenant_id = l.tenant_id
           where l.id = ${id}::uuid and l.tenant_id = ${quem.tenantId}::uuid and l.tipo = 'retirada_dono' and l.valor_centavos < 0 and l.retificado_em is null`),
      );
      if (!l) throw naoAchei('Essa retirada não está mais no extrato.', 'RETIRADA_NAO_ENCONTRADA');
      const socio = d.quemId ? (await lerSocios(tx, quem.tenantId)).find((s) => s.id === d.quemId) : null;
      if (d.quemId && !socio) recusar('quemId: um presidente da empresa, ou escreva o nome do sócio.', 'CORPO_INVALIDO');
      const nome = cortar(socio?.nome ?? d.quem, 80);
      if (!nome) return recusar('Diga de quem é a retirada.', 'CORPO_INVALIDO');
      const [quemId, versao] = [socio?.id ?? null, Number(l.versao)];
      if (versao > 0 && l.oQueE === d.oQueE && (l.quemId ?? null) === quemId && l.quem === nome) return true;
      if (versao !== d.versao) throw conflito('Outra pessoa já disse o que é esta retirada. Veja como ficou e tente de novo.', 'RETIRADA_MUDOU');
      await tx.execute(sql`
        insert into caixa_dias_retirada (lancamento_id, tenant_id, o_que_e, quem_id, quem, por, por_nome)
        values (${id}::uuid, ${quem.tenantId}::uuid, ${d.oQueE}, ${quemId}::uuid, ${nome}, ${quem.colaboradorId}::uuid, ${quem.nome})
        on conflict (lancamento_id) do update set o_que_e = excluded.o_que_e, quem_id = excluded.quem_id, quem = excluded.quem, por = excluded.por, por_nome = excluded.por_nome,
               versao = caixa_dias_retirada.versao + 1, updated_at = clock_timestamp()`);
      depois(() => this.auditar(quem, 'retirada_dita', { oQueE: d.oQueE }, id));
      return false;
    });
  }

  // ─── Os lembretes e os ajustes ───────────────────────────────────────────────────────────────

  /** "Já olhei" o Registrato e "Já liguei" o BC Protege+: só a data, para lembrar da próxima vez. Com as caixas do governo ligadas, é lá que se marca. */
  async lembrete(user: AuthUser, corpo: unknown): Promise<Gravado> {
    const quem = this.presidente(user);
    const { qual } = lerPelaPorta(LembreteDto, corpo);
    if (governoDisponivel()) throw conflito('Isto agora se marca em Vencimentos › Caixas do governo, no relatório do Banco Central.', 'VAI_PELO_GOVERNO');
    const hoje = await this.base.hojeDe(quem.tenantId);
    return this.naVez(quem, async (tx, depois) => {
      const antes = await lerAjuste(tx, quem.tenantId);
      if ((qual === 'registrato' ? antes.registratoEm : antes.protegeEm) === hoje) return true;
      await this.garantirAjuste(tx, quem);
      await tx.execute(
        qual === 'registrato'
          ? sql`update caixa_dias_ajuste set registrato_em = ${hoje}::date, registrato_por = ${quem.colaboradorId}::uuid, registrato_por_nome = ${quem.nome}, updated_at = clock_timestamp() where tenant_id = ${quem.tenantId}::uuid`
          : sql`update caixa_dias_ajuste set protege_em = ${hoje}::date, protege_por = ${quem.colaboradorId}::uuid, protege_por_nome = ${quem.nome}, updated_at = clock_timestamp() where tenant_id = ${quem.tenantId}::uuid`,
      );
      depois(() => this.auditar(quem, qual === 'registrato' ? 'registrato_olhado' : 'protege_ligado'));
      return false;
    });
  }

  /** Só o que veio muda; o resto fica como está. */
  async mudarAjustes(user: AuthUser, corpo: unknown): Promise<Gravado & { versao: number }> {
    const quem = this.presidente(user);
    const { versao, ...veio } = lerPelaPorta(AjustesDoCaixaDto, corpo);
    const pedido = Object.entries(veio).filter(([, v]) => v != null);
    if (!pedido.length) recusar('Diga qual ajuste mudou.', 'CORPO_INVALIDO');
    let agora = 0;
    const r = await this.naVez(quem, async (tx, depois) => {
      const antes = await lerAjuste(tx, quem.tenantId);
      agora = antes.versao;
      const mudou = pedido.filter(([k, v]) => (antes.ajuste as Record<string, unknown>)[k] !== v).map(([k]) => k);
      if (!mudou.length) return true;
      if (antes.versao !== versao) throw conflito(TEXTOS_DO_CAIXA.ajustesMudaram, 'AJUSTES_MUDARAM');
      await this.garantirAjuste(tx, quem);
      const novo = { ...antes.ajuste, ...Object.fromEntries(pedido) };
      const [l] = linhas(
        await tx.execute(sql`
          update caixa_dias_ajuste set dias = ${novo.dias}, avisar_antes = ${novo.avisarAntes}, minimo_centavos = ${novo.minimoCentavos}, so_se_faltar_centavos = ${novo.soSeFaltarCentavos},
                 costume = ${novo.costume}, perguntar_retirada = ${novo.perguntarRetirada}, avisar_juro = ${novo.avisarJuro}, lembrar_registrato = ${novo.lembrarRegistrato},
                 versao = versao + 1, mudado_por = ${quem.colaboradorId}::uuid, mudado_por_nome = ${quem.nome}, updated_at = clock_timestamp()
           where tenant_id = ${quem.tenantId}::uuid returning versao`),
      );
      agora = Number(l.versao);
      // Quais mudaram, sem o valor.
      depois(() => this.auditar(quem, 'ajustes', { mudou }));
      return false;
    });
    return { ...r, versao: agora };
  }

  // ─── O que todas dividem ─────────────────────────────────────────────────────────────────────

  private presidente(user: AuthUser): QuemFaz {
    exigirCaixa();
    exigirPresidente(user);
    return quemFaz(user);
  }
  private exigirId(id: string, message: string): void {
    if (!UUID.test(id)) throw naoAchei(message, 'NAO_ENCONTRADO');
  }
  private outraCoisa() {
    return conflito('Este pedido já foi feito com outros dados. Feche, abra de novo e confira.', 'CHAVE_USADA');
  }

  private async naVez(quem: QuemFaz, fn: (tx: DrizzleDB, depois: Depois) => Promise<boolean>): Promise<Gravado> {
    return gravado(await transacaoComDepois(this.db, async (tx, depois) => {
      await pegarAVez(tx, quem.tenantId);
      return fn(tx, depois);
    }));
  }

  /** Um segundo toque não desfaz nada: o que já saiu continua fora. */
  private encerrar(quem: QuemFaz, id: string, o: { feito: (tx: DrizzleDB) => Promise<unknown>; existe: (tx: DrizzleDB) => Promise<unknown>; acao: string; naoAchou: string }): Promise<Gravado> {
    this.exigirId(id, o.naoAchou);
    return this.naVez(quem, async (tx, depois) => {
      if (linhas(await o.feito(tx)).length) {
        depois(() => this.auditar(quem, o.acao, {}, id));
        return false;
      }
      if (!linhas(await o.existe(tx)).length) throw naoAchei(o.naoAchou, 'NAO_ENCONTRADO');
      return true;
    });
  }

  private async garantirAjuste(tx: DrizzleDB, quem: QuemFaz): Promise<void> {
    await tx.execute(sql`insert into caixa_dias_ajuste (tenant_id, mudado_por, mudado_por_nome) values (${quem.tenantId}::uuid, ${quem.colaboradorId}::uuid, ${quem.nome}) on conflict (tenant_id) do nothing`);
  }

  /** Quem fez o quê, sem nenhum valor. A gerência também lê a trilha, e o empréstimo e a retirada não são dela: a ação leva o começo que só o presidente recebe. */
  private auditar(quem: QuemFaz, acao: string, detalhe: Record<string, unknown> = {}, entidadeId?: string): Promise<unknown> {
    return this.auditoria.registrar({
      tenantId: quem.tenantId, atorId: quem.colaboradorId, atorPerfil: quem.categoria, tipo: 'financeiro', acao: `${SO_O_PRESIDENTE_LE}caixa_${acao}`, detalhe, ...(entidadeId ? { entidadeTipo: 'caixa_90_dias', entidadeId } : {}),
    });
  }
}

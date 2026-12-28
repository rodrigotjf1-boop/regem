import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { ehDia } from '../../common/regras-escala';
import { chaveTelefone } from '../../common/telefone-chave';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { telefoneParaWhatsapp } from '../compras/pedido-texto';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { ComprasPinService, faltaPin } from './compras-pin.service';
import {
  conflito, exigirLigada, exigirPresidente, linhas, listaPg, naAuditoria, naoAchei, naVezDaEmpresa, recusa, sqlInstante, UUID, type Executor,
} from './compras-prontas.comum';
import { AjustesDasComprasDto, EntregaDoFornecedorDto } from './dto/compras-prontas.dto';
import { AceiteDto } from './dto/envio.dto';
import type { Regua } from './preco-do-insumo';

export type Ajuste = Required<Omit<AjustesDasComprasDto, 'pin'>>;

/** Sem a linha da empresa, valem os de fábrica: os mesmos `default` das migs 623 e 635. */
export const DE_FABRICA: Readonly<Ajuste> = {
  deixarPronto: true, janelaSemanas: 4, contarEventos: true, avisarAcimaPontos: 5, altasSeguidas: 3,
  tetoDiaCentavos: 0, gerenteManda: true, mandarPor: 'email', responderEm: '4h', cotarCom: 3, cobrarDeCentavos: 2_000, pedirLicenca: true,
};

/** O que vale agora para a empresa. A conta, a lista dos preços, o envio e a rotina leem por aqui. */
export async function lerAjuste(ex: Executor, tenantId: string): Promise<Ajuste> {
  const [l] = linhas(await ex.execute(sql`
    select deixar_pronto, janela_semanas, contar_eventos, avisar_acima_pontos, altas_seguidas, teto_dia_centavos, gerente_manda, mandar_por, responder_em, cotar_com,
           cobrar_de_centavos, pedir_licenca
      from compra_ajuste where tenant_id = ${tenantId}::uuid`));
  if (!l) return { ...DE_FABRICA };
  return {
    deixarPronto: l.deixar_pronto, janelaSemanas: l.janela_semanas, contarEventos: l.contar_eventos, avisarAcimaPontos: l.avisar_acima_pontos,
    altasSeguidas: l.altas_seguidas, tetoDiaCentavos: Number(l.teto_dia_centavos) as Ajuste['tetoDiaCentavos'], gerenteManda: l.gerente_manda,
    mandarPor: l.mandar_por, responderEm: l.responder_em, cotarCom: l.cotar_com, cobrarDeCentavos: Number(l.cobrar_de_centavos) as Ajuste['cobrarDeCentavos'],
    pedirLicenca: l.pedir_licenca,
  };
}
export const reguaDe = (a: Ajuste): Regua => ({ pontosAcima: a.avisarAcimaPontos, altasSeguidas: a.altasSeguidas });

/**
 * A conta de cada loja da empresa se refaz na próxima volta da rotina, ou na próxima vez que alguém abrir a lista. Vem ANTES da mudança,
 * na mesma transação: a conta que está sendo feita agora trava a mesma linha primeiro, e as duas pegam as travas na mesma ordem.
 */
export async function adiantarAConta(ex: Executor, tenantId: string, agora: Date): Promise<void> {
  await ex.execute(sql`
    insert into compra_rascunho_loja as r (unidade_id, tenant_id, proxima_em)
    select u.id, u.tenant_id, ${agora.toISOString()}::timestamptz from unidade u where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null
    on conflict (unidade_id) do update set proxima_em = least(r.proxima_em, excluded.proxima_em), falhas = 0`);
}

/** O que mexe na conta do pedido. Os do preço só mudam a leitura da aba Preços, e os do envio, quem manda e por onde. */
const MEXEM_NA_CONTA: readonly (keyof Ajuste)[] = ['deixarPronto', 'janelaSemanas', 'contarEventos'];

const TETO_PEDE_O_PIN = 'Mudar o teto pede o seu PIN de aprovação.';

/** O aceite de um fornecedor: ele disse que aceita receber pelo WhatsApp da loja. `vale`: o telefone do cadastro ainda é aquele. */
type AceiteNaTela = { em: string; quem: string | null; vale: boolean };

/** CONFIGURAÇÕES › COMPRAS (só o presidente); "Quando entrega" e "Aceitou receber" no cadastro do fornecedor (quem edita o cadastro). */
@Injectable()
export class ComprasAjustesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly pin: ComprasPinService,
  ) {}

  async ler(u: AuthUser) {
    exigirLigada();
    exigirPresidente(u);
    return { valores: await lerAjuste(this.db, u.tenantId), deFabrica: { ...DE_FABRICA } };
  }

  /**
   * Só o que veio muda (V16): dois presidentes com a tela aberta não desfazem um o do outro. Igual ao que já valia, nada é gravado, e
   * nenhum PIN se pede. O teto que muda pede o de aprovação (CF-4), conferido antes de gravar qualquer coisa.
   */
  async salvar(u: AuthUser, corpo: unknown, agora = new Date()) {
    exigirLigada();
    exigirPresidente(u);
    const { pin, ...campos } = lerPelaPorta(AjustesDasComprasDto, corpo);
    const pedidos = Object.entries(campos).filter(([, v]) => v !== undefined && v !== null) as [keyof Ajuste, never][];
    if (!pedidos.length) throw recusa('Diga ao menos um ajuste.', 'CORPO_INVALIDO');

    const teto = campos.tetoDiaCentavos ?? null;
    const comPin = teto !== null && teto !== (await lerAjuste(this.db, u.tenantId)).tetoDiaCentavos;
    if (comPin) {
      if (!pin) throw faltaPin(TETO_PEDE_O_PIN);
      await this.pin.conferir(u, 'teto', pin, ['presidente']);
    }

    const { valem, de, para } = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const antes = await lerAjuste(tx, u.tenantId);
      const mudou = pedidos.filter(([chave, v]) => antes[chave] !== v);
      if (!mudou.length) return { valem: antes, de: {}, para: {} };
      // Outra pessoa mudou o teto agora mesmo, e o que era igual passou a ser mudança.
      if (!comPin && mudou.some(([chave]) => chave === 'tetoDiaCentavos')) throw faltaPin(TETO_PEDE_O_PIN);
      const a: Ajuste = { ...antes, ...Object.fromEntries(mudou) };
      if (mudou.some(([chave]) => MEXEM_NA_CONTA.includes(chave))) await adiantarAConta(tx, u.tenantId, agora);
      await tx.execute(sql`
        insert into compra_ajuste as x
               (tenant_id, deixar_pronto, janela_semanas, contar_eventos, avisar_acima_pontos, altas_seguidas, teto_dia_centavos, gerente_manda, mandar_por,
                responder_em, cotar_com, cobrar_de_centavos, pedir_licenca, versao, quem_id, quem_nome, updated_at)
        values (${u.tenantId}::uuid, ${a.deixarPronto}, ${a.janelaSemanas}::smallint, ${a.contarEventos}, ${a.avisarAcimaPontos}::smallint,
                ${a.altasSeguidas}::smallint, ${a.tetoDiaCentavos}::bigint, ${a.gerenteManda}, ${a.mandarPor}, ${a.responderEm}, ${a.cotarCom}::smallint,
                ${a.cobrarDeCentavos}::bigint, ${a.pedirLicenca}, 1, ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}, ${agora.toISOString()}::timestamptz)
        on conflict (tenant_id) do update
           set deixar_pronto = excluded.deixar_pronto, janela_semanas = excluded.janela_semanas, contar_eventos = excluded.contar_eventos,
               avisar_acima_pontos = excluded.avisar_acima_pontos, altas_seguidas = excluded.altas_seguidas, teto_dia_centavos = excluded.teto_dia_centavos,
               gerente_manda = excluded.gerente_manda, mandar_por = excluded.mandar_por, responder_em = excluded.responder_em, cotar_com = excluded.cotar_com,
               cobrar_de_centavos = excluded.cobrar_de_centavos, pedir_licenca = excluded.pedir_licenca,
               versao = x.versao + 1, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = excluded.updated_at`);
      return { valem: a, de: Object.fromEntries(mudou.map(([chave]) => [chave, antes[chave]])), para: Object.fromEntries(mudou) };
    });
    if (Object.keys(para).length) await this.auditoria.registrar(naAuditoria(u, 'mudou_ajustes_de_compras', { de, para }));
    return { valores: valem, deFabrica: { ...DE_FABRICA } };
  }

  // ── No cadastro do fornecedor: "Quando entrega" e "Aceitou receber pelo WhatsApp" ──

  async lerEntrega(u: AuthUser, fornecedorId: string) {
    exigirLigada();
    return this.entregaNaTela(this.db, u.tenantId, fornecedorId);
  }

  async salvarEntrega(u: AuthUser, fornecedorId: string, corpo: unknown, agora = new Date()) {
    exigirLigada();
    const d = lerPelaPorta(EntregaDoFornecedorDto, corpo);
    const novo = { dias: [...d.dias].sort((a, b) => a - b), entregaAs: d.entregaAs, pedeAte: d.pedeAte };
    // Hora sem dia não diz nada, e a tela mostraria "entrega às 08:00" de um fornecedor que nunca entra na conta.
    if (!novo.dias.length && (novo.entregaAs || novo.pedeAte)) throw recusa('Marque ao menos um dia da semana.', 'SEM_DIA_DE_ENTREGA');

    const antes = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const agoraVale = await this.entregaNaTela(tx, u.tenantId, fornecedorId);
      const igual = JSON.stringify([agoraVale.dias, agoraVale.entregaAs, agoraVale.pedeAte]) === JSON.stringify([novo.dias, novo.entregaAs, novo.pedeAte]);
      if (igual) return null;
      if (agoraVale.versao !== d.versao)
        throw conflito('Os dias de entrega mudaram enquanto você olhava. Confira os de agora e salve de novo.', 'ENTREGA_MUDOU', { entrega: agoraVale });
      await adiantarAConta(tx, u.tenantId, agora);
      // A hora que muda não mede as entregas de antes dela. A primeira que alguém diz é a que já estava combinada por fora.
      await tx.execute(sql`
        insert into compra_fornecedor as x (fornecedor_id, tenant_id, dias, entrega_as, pede_ate, versao, quem_id, quem_nome, updated_at)
        values (${fornecedorId}::uuid, ${u.tenantId}::uuid, ${listaPg(novo.dias.map(String))}::smallint[], ${novo.entregaAs}::time, ${novo.pedeAte}::time, 1,
                ${u.colaboradorId ?? null}::uuid, ${u.nome ?? null}, ${agora.toISOString()}::timestamptz)
        on conflict (fornecedor_id) do update
           set dias = excluded.dias, entrega_as = excluded.entrega_as, pede_ate = excluded.pede_ate, versao = x.versao + 1,
               entrega_as_desde = case when x.entrega_as is distinct from excluded.entrega_as and x.entrega_as is not null
                                       then excluded.updated_at else x.entrega_as_desde end,
               quem_id = excluded.quem_id, quem_nome = excluded.quem_nome, updated_at = excluded.updated_at`);
      return agoraVale;
    });
    if (antes)
      await this.auditoria.registrar(
        naAuditoria(u, 'mudou_dias_de_entrega', { de: { dias: antes.dias, entregaAs: antes.entregaAs, pedeAte: antes.pedeAte }, para: novo }, 'fornecedor', fornecedorId),
      );
    return this.entregaNaTela(this.db, u.tenantId, fornecedorId);
  }

  /**
   * O dia em que o fornecedor disse que aceita receber pelo WhatsApp da loja, no número do cadastro; `em` nulo desfaz. Sem o aceite, o
   * Regem não escreve a ele por ali. O telefone que muda depois não herda o sim: o aceite guarda de qual número foi.
   */
  async salvarAceite(u: AuthUser, fornecedorId: string, corpo: unknown, agora = new Date()) {
    exigirLigada();
    const d = lerPelaPorta(AceiteDto, corpo);
    if (d.em !== null && (!ehDia(d.em) || d.em > dataNoFuso(agora))) throw recusa('Diga o dia em que ele aceitou: hoje ou antes.', 'DIA_INVALIDO');

    const mudou = await naVezDaEmpresa(this.db, u.tenantId, async (tx) => {
      const antes = await this.entregaNaTela(tx, u.tenantId, fornecedorId);
      const chave = d.em === null ? null : chaveTelefone(telefoneParaWhatsapp(antes.telefone));
      if (d.em !== null) {
        if (!chave) throw recusa('Falta o telefone dele no cadastro.', 'SEM_TELEFONE');
        if (chaveTelefone(d.telefone) !== chave)
          throw conflito('O telefone dele mudou enquanto você olhava. Confira o de agora.', 'TELEFONE_MUDOU', { entrega: antes });
      }
      if (d.em === null ? !antes.aceite : antes.aceite?.vale && antes.aceite.em === d.em) return false;
      const por = d.em === null ? null : (u.colaboradorId ?? null);
      const porNome = d.em === null ? null : (u.nome ?? null);
      // Só o aceite: os dias de entrega têm a versão e o autor deles.
      await tx.execute(sql`
        insert into compra_fornecedor as x (fornecedor_id, tenant_id, dias, versao, aceite_em, aceite_chave, aceite_por, aceite_por_nome)
        values (${fornecedorId}::uuid, ${u.tenantId}::uuid, '{}'::smallint[], 0, ${d.em}::date, ${chave}::text, ${por}::uuid, ${porNome}::text)
        on conflict (fornecedor_id) do update
           set aceite_em = excluded.aceite_em, aceite_chave = excluded.aceite_chave, aceite_por = excluded.aceite_por, aceite_por_nome = excluded.aceite_por_nome`);
      return true;
    });
    if (mudou) await this.auditoria.registrar(naAuditoria(u, 'anotou_aceite_do_whatsapp', { em: d.em }, 'fornecedor', fornecedorId));
    return this.entregaNaTela(this.db, u.tenantId, fornecedorId);
  }

  private async entregaNaTela(ex: Executor, tenantId: string, fornecedorId: string) {
    const [l] = UUID.test(fornecedorId)
      ? linhas(await ex.execute(sql`
          select f.nome, f.telefone, coalesce(c.versao, 0) as versao, coalesce(c.dias, '{}'::smallint[]) as dias, to_char(c.entrega_as, 'HH24:MI') as entrega_as,
                 to_char(c.pede_ate, 'HH24:MI') as pede_ate, c.quem_nome, ${sqlInstante(sql`c.updated_at`)} as em,
                 to_char(c.aceite_em, 'YYYY-MM-DD') as aceite_em, c.aceite_chave, c.aceite_por_nome
            from fornecedor f left join compra_fornecedor c on c.fornecedor_id = f.id and c.tenant_id = f.tenant_id
           where f.id = ${fornecedorId}::uuid and f.tenant_id = ${tenantId}::uuid and f.deleted_at is null`))
      : [];
    if (!l) throw naoAchei('Fornecedor não encontrado.', 'FORNECEDOR_NAO_ENCONTRADO');
    const versao = Number(l.versao);
    const aceite: AceiteNaTela | null = l.aceite_em
      ? { em: l.aceite_em, quem: l.aceite_por_nome ?? null, vale: l.aceite_chave === chaveTelefone(telefoneParaWhatsapp(l.telefone)) }
      : null;
    return {
      versao, dias: (l.dias as unknown[]).map(Number), entregaAs: (l.entrega_as ?? null) as string | null, pedeAte: (l.pede_ate ?? null) as string | null,
      // A linha que nasceu só do aceite ainda não tem quem disse os dias.
      quem: (versao ? (l.quem_nome ?? null) : null) as string | null, em: (versao ? (l.em ?? null) : null) as string | null,
      telefone: (l.telefone ?? null) as string | null, aceite,
    };
  }
}

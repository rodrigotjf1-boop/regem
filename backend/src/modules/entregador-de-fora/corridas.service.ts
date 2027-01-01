import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { fusoValido } from '../../common/dia-util';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { lerCorrida, lerCorridas, type Corrida } from './banco';
import { conflito, exigirGestao, exigirLigado, exigirLojas, linhas, naAuditoria, naoAchei, NOME_DO_SERVICO, recusa, UUID, uuids, veValores, type Loja } from './comum';
import { acabou, HORAS_SEM_FIM } from './corrida';
import { CancelarDto, ConferirDto, CorridasDto } from './dto/entregador-de-fora.dto';
import { PassosDaCorridaService } from './passos.service';
import { PortaDoIfoodService } from './porta.service';

/** A tela mostra as mais novas: com o teto do dia, uma loja não passa disto no período maior. */
const NO_MAXIMO = 500;
/** O segundo toque em "Cancelar" só vale depois disto. */
const ENTRE_CANCELAMENTOS_S = 60;

export const velha = (c: Pick<Corrida, 'carimbos' | 'situacao'>, agora: Date): boolean => !acabou(c.situacao) && agora.getTime() - c.carimbos.pediu.getTime() > HORAS_SEM_FIM * 3600_000;
/** A resposta se perdeu: o chamado avisou, ou já passou muito do tempo de ele responder. Antes disso, ele ainda está sendo feito. */
const perdeuAResposta = (c: Corrida, agora: Date): boolean => c.situacao === 'a_conferir' && (!!c.carimbos.semResposta || agora.getTime() - c.carimbos.pediu.getTime() > 2 * 60_000);
/** O que dá para dizer de uma corrida, e quando. */
export const podeConferir = (c: Corrida, agora: Date): 'recebeu' | 'acabou' | null => (velha(c, agora) ? 'acabou' : perdeuAResposta(c, agora) ? 'recebeu' : null);
export const podeCancelar = (c: Corrida): boolean => !acabou(c.situacao) && !c.carimbos.pegou && !!c.externoId;

/** Os recados que a pessoa precisa ver, calculados na hora: o que mudou no pedido conta. */
export function recadosDa(c: Corrida, agora: Date): string[] {
  const r: string[] = [];
  const viva = !acabou(c.situacao);
  if (viva && !c.carimbos.pegou) {
    if (c.pedidos.some((p) => p.status === 'cancelado')) r.push('O pedido foi cancelado. Cancele a corrida.');
    else if (c.pedidos.some((p) => p.entregador && ['despachado', 'entregue', 'concluido'].includes(p.status))) r.push('Alguém da casa já levou o pedido. Cancele a corrida.');
  }
  if (velha(c, agora)) r.push('Esta corrida não teve fim. Confira no Portal do Parceiro e diga aqui o que houve.');
  else if (perdeuAResposta(c, agora)) r.push('A resposta do iFood se perdeu. Confira no Portal do Parceiro se a corrida está lá. Não chamo outra sozinho.');
  if (c.cobranca === 'a_conferir') r.push('Foi cancelada depois de um entregador aceitar. Confira no Portal do Parceiro se houve taxa.');
  if (c.atencao) r.push(c.atencao);
  return r;
}

/** DELIVERY › ENTREGADORES › DE FORA (EF2): cada corrida do chamado até a porta. */
@Injectable()
export class CorridasDeForaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly porta: PortaDoIfoodService,
    private readonly passos: PassosDaCorridaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async lista(u: AuthUser, unidade: string | null, consulta: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const dias = Number(lerPelaPorta(CorridasDto, consulta ?? {}).dias ?? 30);
    const lojas = await exigirLojas(this.db, u, unidade);
    const desde = new Date(agora.getTime() - dias * 86_400_000);
    const filtro = sql`c.tenant_id = ${u.tenantId}::uuid and c.unidade_id in (${uuids(lojas.map((l) => l.id))}) and (c.pediu_em >= ${desde.toISOString()}::timestamptz or c.fim_em is null)`;
    const [corridas, [conta]] = await Promise.all([
      lerCorridas(this.db, filtro, NO_MAXIMO),
      this.db.execute(sql`select count(*)::int as n from entrega_fora_corrida c where ${filtro}`).then(linhas),
    ]);
    return { agora: agora.toISOString(), dias, valores: veValores(u), total: Number(conta?.n ?? 0), corridas: corridas.map((c) => this.naTela(u, c, lojas, agora)) };
  }

  private naTela(u: AuthUser, c: Corrida, lojas: readonly Loja[], agora: Date) {
    const reais = (v: number): number | null => (veValores(u) ? v : null);
    const t = (d: Date | null): string | null => d?.toISOString() ?? null;
    const p = c.carimbos;
    const loja = lojas.find((l) => l.id === c.lojaId);
    return {
      id: c.id, lojaId: c.lojaId, loja: loja?.nome ?? '', fuso: fusoValido(loja?.fuso), servico: NOME_DO_SERVICO[c.servico], situacao: c.situacao,
      cancelando: !acabou(c.situacao) && !!p.cancelando,
      pedidos: c.pedidos.map((x) => ({ id: x.id, numero: x.numero, bairro: x.bairro, status: x.status, rastreio: x.rastreioUrl })),
      prometido: t(c.prometidoEm), previsto: t(c.prevChegaEm),
      horas: { pediu: t(p.pediu), aceitou: t(p.aceitou), naLoja: t(p.naLoja), pegou: t(p.pegou), noCliente: t(p.noCliente), entregou: t(p.entregou), voltou: t(p.voltou), cancelou: t(p.cancelou ?? p.ninguem) },
      atrasoMin: p.entregou && c.prometidoEm ? Math.max(0, Math.floor((p.entregou.getTime() - c.prometidoEm.getTime()) / 60_000)) : 0,
      entregador: c.entregador, veiculo: c.veiculo, codigoDaVolta: acabou(c.situacao) ? null : c.codigoVolta,
      centavos: reais(c.centavos), taxa: reais(c.pedidos.reduce((s, x) => s + x.taxaCentavos, 0)), cobranca: c.cobranca,
      quem: c.quem, pedidaPor: c.pedidaPor, cancelouPor: c.cancelouPor, motivo: c.motivo, recados: recadosDa(c, agora),
      podeCancelar: podeCancelar(c), conferir: podeConferir(c, agora),
    };
  }

  private async achar(u: AuthUser, unidade: string | null, id: string): Promise<{ c: Corrida; lojas: Loja[] }> {
    exigirLigado();
    exigirGestao(u);
    if (!UUID.test(String(id))) throw naoAchei('Corrida não encontrada.', 'CORRIDA_NAO_ENCONTRADA');
    const lojas = await exigirLojas(this.db, u, unidade);
    const c = await lerCorrida(this.db, u.tenantId, id);
    if (!c || !lojas.some((l) => l.id === c.lojaId)) throw naoAchei('Corrida não encontrada.', 'CORRIDA_NAO_ENCONTRADA');
    return { c, lojas };
  }

  /** O que o iFood aceita como motivo agora. Vem dele, nunca do código. */
  async motivos(u: AuthUser, unidade: string | null, id: string) {
    const { c } = await this.achar(u, unidade, id);
    return { motivos: await this.motivosDe(c), jaAceitou: !!c.carimbos.aceitou };
  }

  private async motivosDe(c: Corrida): Promise<{ id: number; descricao: string }[]> {
    if (acabou(c.situacao)) throw conflito('Esta corrida já acabou.', 'JA_ACABOU');
    if (c.carimbos.pegou) throw conflito('O entregador já está com o pedido. Fale com o iFood pelo Portal do Parceiro.', 'JA_ESTA_COM_O_PEDIDO');
    if (!c.externoId) throw conflito('Ainda não sei se o iFood recebeu esta corrida. Confira no Portal do Parceiro.', 'NAO_SEI_SE_FOI');
    const m = await this.porta.motivos(c.tenantId, c.lojaId, c.externoId);
    if (m === 'nao_pode') throw conflito('O iFood não deixa mais cancelar esta corrida. Fale com ele pelo Portal do Parceiro.', 'NAO_CANCELA_MAIS');
    if (!m) throw conflito('O iFood não respondeu. Tente de novo daqui a pouco.', 'SEM_RESPOSTA');
    return m;
  }

  /** Pede o cancelamento ao iFood. Quem diz se cancelou é o aviso dele: até lá, a corrida fica "Cancelando". */
  async cancelar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(CancelarDto, corpo);
    const { c, lojas } = await this.achar(u, unidade, id);
    const motivo = (await this.motivosDe(c)).find((m) => m.id === p.motivoId);
    if (!motivo) throw recusa('Este motivo não vale mais. Escolha outro.', 'MOTIVO_INVALIDO');
    // Um pedido de cada vez, e só enquanto o entregador não saiu com ele.
    const vez = linhas(
      await this.db.execute(sql`
        update entrega_fora_corrida set cancelar_em = ${agora.toISOString()}::timestamptz, cancelou_por_nome = ${u.nome ?? null}, motivo = ${p.porque}, por_falta = false, updated_at = clock_timestamp()
         where id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid and fim_em is null and pegou_em is null
           and (cancelar_em is null or cancelar_em < ${agora.toISOString()}::timestamptz - make_interval(secs => ${ENTRE_CANCELAMENTOS_S}::int))
        returning id`),
    );
    if (!vez.length) throw conflito('O cancelamento já foi pedido. Espere a resposta do iFood.', 'JA_PEDIU');
    const r = await this.porta.cancelar(c.tenantId, c.lojaId, c.externoId!, motivo);
    if (r.foi === 'nao') {
      await this.db.execute(sql`
        update entrega_fora_corrida set cancelar_em = null, cancelou_por_nome = null, motivo = null, updated_at = clock_timestamp()
         where id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid and fim_em is null and cancelando_em is null`);
      throw conflito(r.frase, 'NAO_CANCELOU');
    }
    await this.passos.guardar(u.tenantId, c.id, { passo: 'cancelando', em: agora, nome: 'PEDIU_CANCELAR' }, agora, null);
    await this.auditoria.registrar(naAuditoria(u, 'cancelou_entregador_de_fora', { corrida: c.id, porque: p.porque, motivo: motivo.descricao }, c.lojaId, c.pedidos[0]?.id ?? null));
    return { corrida: this.naTela(u, (await lerCorrida(this.db, u.tenantId, c.id))!, lojas, agora) };
  }

  /**
   * A pessoa olhou no Portal do Parceiro e diz o que houve. Com a resposta perdida: a corrida está lá (`sim`) ou não está (`nao`). Com a corrida
   * que nunca teve fim: foi entregue, ou foi cancelada.
   */
  async conferir(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const { foi } = lerPelaPorta(ConferirDto, corpo);
    const { c, lojas } = await this.achar(u, unidade, id);
    const pergunta = podeConferir(c, agora);
    const serve = pergunta === 'recebeu' ? ['sim', 'nao'] : pergunta === 'acabou' ? ['entregue', 'cancelada'] : [];
    if (!serve.includes(foi)) throw conflito('Esta corrida já foi resolvida. Atualize a tela.', 'NADA_A_CONFERIR');
    if (foi === 'nao') {
      const fechou = linhas(
        await this.db.execute(sql`
          update entrega_fora_corrida set recusou_em = clock_timestamp(), fim_em = clock_timestamp(), cobranca = 'nada', motivo = 'Conferido no Portal: o iFood não recebeu.', updated_at = clock_timestamp()
           where id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid and fim_em is null and registrada_em is null and externo_id is null returning id`),
      );
      // Um aviso do iFood chegou no meio: ele recebeu, e vale o que ele diz.
      if (!fechou.length) throw conflito('O iFood acabou de responder: a corrida está com ele.', 'O_IFOOD_RESPONDEU');
      await this.db.execute(sql`update entrega_fora_corrida_pedido set viva = false where corrida_id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid`);
    } else {
      const passo = foi === 'sim' ? 'registrada' : foi === 'entregue' ? 'entregou' : 'cancelou';
      await this.passos.guardar(u.tenantId, c.id, { passo, em: agora, nome: 'CONFERIDA_NO_PORTAL' }, agora, null);
      await this.passos.fazer(u.tenantId, c.id);
    }
    await this.auditoria.registrar(naAuditoria(u, 'conferiu_entregador_de_fora', { corrida: c.id, foi }, c.lojaId, c.pedidos[0]?.id ?? null));
    return { corrida: this.naTela(u, (await lerCorrida(this.db, u.tenantId, c.id))!, lojas, agora) };
  }
}

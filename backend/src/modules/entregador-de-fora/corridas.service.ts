import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { fusoValido } from '../../common/dia-util';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { AcompanharLalamoveService } from './acompanhar.service';
import { lerCorrida, lerCorridas, type Corrida } from './banco';
import { conflito, exigirGestao, exigirLigado, exigirLojas, fala, linhas, naAuditoria, naoAchei, NOME_DO_SERVICO, recusa, UUID, uuids, veValores, type Loja } from './comum';
import { acabou, HORAS_SEM_FIM } from './corrida';
import { CancelarDto, ConferirDto, CorridasDto } from './dto/entregador-de-fora.dto';
import { PassosDaCorridaService } from './passos.service';
import { PortasDeEntregaService } from './portas.service';

/** A tela mostra as mais novas: com o teto do dia, uma loja não passa disto no período maior. */
const NO_MAXIMO = 500;
/** O segundo toque em "Cancelar" só vale depois disto. */
const ENTRE_CANCELAMENTOS_S = 60;
/** A Lalamove só deixa cancelar até 5 minutos depois do aceite. */
const CANCELA_DEPOIS_DO_ACEITE_MS = 5 * 60_000;

export const velha = (c: Pick<Corrida, 'carimbos' | 'situacao'>, agora: Date): boolean => !acabou(c.situacao) && agora.getTime() - c.carimbos.pediu.getTime() > HORAS_SEM_FIM * 3600_000;
/** A resposta se perdeu: o chamado avisou, ou já passou muito do tempo de ele responder. Antes disso, ele ainda está sendo feito. */
const perdeuAResposta = (c: Corrida, agora: Date): boolean => c.situacao === 'a_conferir' && (!!c.carimbos.semResposta || agora.getTime() - c.carimbos.pediu.getTime() > 2 * 60_000);
/** Ela tem a corrida, e o Regem não sabe o número: a Lalamove não manda aviso, e sem o número não há como ler. Quem diz o fim é a pessoa. */
const semComoSeguir = (c: Corrida): boolean => c.servico === 'lalamove' && !acabou(c.situacao) && !!c.carimbos.registrada && !c.externoId;
/** O que dá para dizer de uma corrida, e quando. */
export const podeConferir = (c: Corrida, agora: Date): 'recebeu' | 'acabou' | null => (velha(c, agora) || semComoSeguir(c) ? 'acabou' : perdeuAResposta(c, agora) ? 'recebeu' : null);
export const podeCancelar = (c: Corrida, agora: Date): boolean =>
  !acabou(c.situacao) && !c.carimbos.pegou && !!c.externoId
  && (c.servico !== 'lalamove' || !c.carimbos.aceitou || !!c.desistiu || agora.getTime() - c.carimbos.aceitou.getTime() < CANCELA_DEPOIS_DO_ACEITE_MS);

/** Os recados que a pessoa precisa ver, calculados na hora: o que mudou no pedido conta. */
export function recadosDa(c: Corrida, agora: Date): string[] {
  const r: string[] = [];
  const f = fala(c.servico);
  const viva = !acabou(c.situacao);
  if (viva && !c.carimbos.pegou) {
    const cancelados = c.pedidos.filter((p) => p.status === 'cancelado');
    const levados = c.pedidos.filter((p) => p.entregador && ['despachado', 'entregue', 'concluido'].includes(p.status));
    // Com dois na corrida, o Regem nunca a cancela por causa de um: o outro cliente ainda espera o dele.
    if (c.pedidos.length > 1 && cancelados.length + levados.length === 1)
      r.push(`${cancelados.length ? 'Um dos dois pedidos foi cancelado' : 'Alguém da casa já levou um dos dois pedidos'}: o ${(cancelados[0] ?? levados[0]).numero ?? 'sem número'}. Confira. Cancelar a corrida deixa o outro sem entregador.`);
    else if (cancelados.length) r.push(c.pedidos.length > 1 ? 'Os dois pedidos não precisam mais desta corrida. Cancele a corrida.' : 'O pedido foi cancelado. Cancele a corrida.');
    else if (levados.length) r.push(`Alguém da casa já levou ${c.pedidos.length > 1 ? 'os dois pedidos' : 'o pedido'}. Cancele a corrida.`);
  }
  if (velha(c, agora)) r.push(`Esta corrida não teve fim. Confira ${f.onde} e diga aqui o que houve.`);
  else if (semComoSeguir(c)) r.push(`Não consigo acompanhar esta corrida. Veja ${f.onde} e diga aqui quando ela acabar.`);
  else if (perdeuAResposta(c, agora)) r.push(`A resposta ${f.do} se perdeu. Confira ${f.onde} se a corrida está lá. Não chamo outra sozinho.`);
  if (viva && c.desistiu && !c.carimbos.pegou) r.push(`O entregador desistiu. ${f.O} procura outro.`);
  if (c.taxaCentavos > 0) r.push(`${f.O} cobrou mais do que o preço aprovado. Confira ${f.onde}.`);
  if (c.cobranca === 'a_conferir') r.push(`Foi cancelada depois de um entregador aceitar. Confira ${f.onde} se houve taxa.`);
  if (c.atencao) r.push(c.atencao);
  return r;
}

/** DELIVERY › ENTREGADORES › DE FORA (EF2): cada corrida do chamado até a porta. */
@Injectable()
export class CorridasDeForaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly portas: PortasDeEntregaService,
    private readonly passos: PassosDaCorridaService,
    private readonly acompanhar: AcompanharLalamoveService,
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
      // O que o serviço cobrou: o preço aprovado, e o que ele somou no caminho.
      centavos: reais(c.centavos + c.taxaCentavos), taxa: reais(c.pedidos.reduce((s, x) => s + x.taxaCentavos, 0)), cobranca: c.cobranca,
      quem: c.quem, pedidaPor: c.pedidaPor, cancelouPor: c.cancelouPor, motivo: c.motivo, recados: recadosDa(c, agora),
      podeCancelar: podeCancelar(c, agora), conferir: podeConferir(c, agora),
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

  /** O que o iFood aceita como motivo agora. Vem dele, nunca do código. Vazia: o serviço não pede motivo. */
  async motivos(u: AuthUser, unidade: string | null, id: string, agora = new Date()) {
    const { c } = await this.achar(u, unidade, id);
    return { motivos: await this.motivosDe(c, agora), jaAceitou: !!c.carimbos.aceitou };
  }

  private async motivosDe(c: Corrida, agora: Date): Promise<{ id: number; descricao: string }[]> {
    const f = fala(c.servico);
    if (acabou(c.situacao)) throw conflito('Esta corrida já acabou.', 'JA_ACABOU');
    if (c.carimbos.pegou) throw conflito(`O entregador já está com o pedido. ${f.fale}`, 'JA_ESTA_COM_O_PEDIDO');
    if (!c.externoId) throw conflito(`Ainda não sei se ${f.o} recebeu esta corrida. Confira ${f.onde}.`, 'NAO_SEI_SE_FOI');
    if (!podeCancelar(c, agora)) throw conflito(`${f.O} só deixa cancelar até 5 minutos depois de um entregador aceitar. ${f.fale}`, 'NAO_CANCELA_MAIS');
    if (!this.portas.pedeMotivo(c.servico)) return [];
    const m = await this.portas.motivos(c.tenantId, c.lojaId, c.externoId);
    if (m === 'nao_pode') throw conflito('O iFood não deixa mais cancelar esta corrida. Fale com ele pelo Portal do Parceiro.', 'NAO_CANCELA_MAIS');
    if (!m) throw conflito('O iFood não respondeu. Tente de novo daqui a pouco.', 'SEM_RESPOSTA');
    return m;
  }

  /** Pede o cancelamento. Quem diz se cancelou é o serviço (o aviso do iFood, ou a leitura da Lalamove logo em seguida): até lá, a corrida fica "Cancelando". */
  async cancelar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const p = lerPelaPorta(CancelarDto, corpo);
    const { c, lojas } = await this.achar(u, unidade, id);
    const f = fala(c.servico);
    const motivo = (await this.motivosDe(c, agora)).find((m) => m.id === p.motivoId) ?? null;
    if (!motivo && this.portas.pedeMotivo(c.servico)) throw recusa('Este motivo não vale mais. Escolha outro.', 'MOTIVO_INVALIDO');
    // Um pedido de cada vez, e só enquanto o entregador não saiu com ele.
    const vez = linhas(
      await this.db.execute(sql`
        update entrega_fora_corrida set cancelar_em = ${agora.toISOString()}::timestamptz, cancelou_por_nome = ${u.nome ?? null}, motivo = ${p.porque}, por_falta = false, updated_at = clock_timestamp()
         where id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid and fim_em is null and pegou_em is null
           and (cancelar_em is null or cancelar_em < ${agora.toISOString()}::timestamptz - make_interval(secs => ${ENTRE_CANCELAMENTOS_S}::int))
        returning id`),
    );
    if (!vez.length) throw conflito(`O cancelamento já foi pedido. Espere a resposta ${f.do}.`, 'JA_PEDIU');
    const r = await this.portas.cancelar(c.servico, c.tenantId, c.lojaId, c.externoId!, motivo);
    if (r.foi === 'nao') {
      await this.db.execute(sql`
        update entrega_fora_corrida set cancelar_em = null, cancelou_por_nome = null, motivo = null, updated_at = clock_timestamp()
         where id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid and fim_em is null and cancelando_em is null`);
      throw conflito(r.frase, 'NAO_CANCELOU');
    }
    await this.passos.guardar(u.tenantId, c.id, { passo: 'cancelando', em: agora, nome: 'PEDIU_CANCELAR' }, agora, null);
    await this.acompanhar.olhar(u.tenantId, c.id, agora);
    await this.auditoria.registrar(naAuditoria(u, 'cancelou_entregador_de_fora', { corrida: c.id, porque: p.porque, motivo: motivo?.descricao ?? null }, c.lojaId, c.pedidos[0]?.id ?? null));
    return { corrida: this.naTela(u, (await lerCorrida(this.db, u.tenantId, c.id))!, lojas, agora) };
  }

  /**
   * A pessoa olhou onde o serviço mostra as corridas e diz o que houve. Com a resposta perdida: a corrida está lá (`sim`) ou não está (`nao`). Com
   * a corrida que nunca teve fim: foi entregue, ou foi cancelada.
   */
  async conferir(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()) {
    exigirLigado();
    exigirGestao(u);
    const { foi } = lerPelaPorta(ConferirDto, corpo);
    const { c, lojas } = await this.achar(u, unidade, id);
    const f = fala(c.servico);
    const pergunta = podeConferir(c, agora);
    const serve = pergunta === 'recebeu' ? ['sim', 'nao'] : pergunta === 'acabou' ? ['entregue', 'cancelada'] : [];
    if (!serve.includes(foi)) throw conflito('Esta corrida já foi resolvida. Atualize a tela.', 'NADA_A_CONFERIR');
    if (foi === 'nao') {
      const fechou = linhas(
        await this.db.execute(sql`
          update entrega_fora_corrida set recusou_em = clock_timestamp(), fim_em = clock_timestamp(), cobranca = 'nada', updated_at = clock_timestamp(),
                 motivo = ${c.servico === 'ifood' ? 'Conferido no Portal: o iFood não recebeu.' : 'Conferido no painel: a Lalamove não recebeu.'}
           where id = ${c.id}::uuid and tenant_id = ${u.tenantId}::uuid and fim_em is null and registrada_em is null and externo_id is null returning id`),
      );
      // A resposta do serviço chegou no meio: ele recebeu, e vale o que ele diz.
      if (!fechou.length) throw conflito(`${f.O} acabou de responder: a corrida está com ${c.servico === 'ifood' ? 'ele' : 'ela'}.`, 'O_IFOOD_RESPONDEU');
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

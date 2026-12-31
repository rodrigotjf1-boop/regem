import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { ehGestor } from '../../../auth/niveis';
import { lojasNosAplicativosLigado } from '../../../common/lojas-nos-aplicativos';
import { ehDia } from '../../../common/regras-escala';
import { DRIZZLE, type DrizzleDB } from '../../../db/drizzle.module';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import { lerPelaPorta } from '../../convocacao/dto/oferta.dto';
import { lerAcordo } from '../ajustes.service';
import { conflito, ehPresidente, exigirLigado, exigirLojas, naAuditoria, naoAchei, naVezDoPedido, recusa, UUID, type Executor, type Loja } from '../comum';
import { ContesteiDto, MotivoDto, RespondeuDto, SoAVersaoDto, VoltouDto } from './cancelamentos.dto';
import { diaDe, motivoDe, pedeAlguem, prazoDe, situacaoDe, type Fatos, type Marca } from './contestar';
import { desdeQuando, lerCancelados, lerMarcas, lerUm } from './fatos-do-cancelamento';
import { gavetaDe, quadroDos, type GavetaDoCancelamento, type QuadroDosCancelamentos } from './linha-do-cancelamento';

/** Sem linha guardada: ninguém tinha dito nada deste pedido. */
const NADA: Marca = { versao: 0, motivoDito: null, largadoEm: null, contestadoEm: null, protocolo: null, resposta: null, respostaMotivo: null, respondidoEm: null, voltouEm: null, centavos: null };
export type Feito = { frase: string; gaveta: GavetaDoCancelamento };
type Decisao = { acao: string; frase: string; marca: Marca; detalhe?: Record<string, unknown> };

/**
 * OS CANCELAMENTOS PARA CONTESTAR (AP3; mig 661): a lista, a gaveta e o que a pessoa diz de cada um. O Regem não contesta e não entra no Portal do
 * iFood nem da 99: guarda, conta o prazo, mostra a prova e escreve o texto. O presidente e o gerente fazem o mesmo; o gerente, só da loja dele e
 * sem valor em reais.
 */
@Injectable()
export class CancelamentosService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O que o Atendimento pergunta antes de mostrar a parte, e antes do botão de aceitar um acordo. Desligada, nem abre o banco. */
  async disponivel(u: AuthUser, unidade: string | null, agora = new Date()): Promise<{ ligado: boolean; acordo: boolean; pedem: number }> {
    if (!lojasNosAplicativosLigado()) return { ligado: false, acordo: false, pedem: 0 };
    const acordo = await lerAcordo(this.db, u.tenantId);
    if (!ehGestor(u.categoria)) return { ligado: false, acordo, pedem: 0 };
    // Quem não tem loja ligada ao acesso não vê a lista: só essa recusa vira zero. Banco que falha sobe: "não li" não é "nenhum" (V37).
    const lojas = await exigirLojas(this.db, u, unidade).catch((e: unknown): Loja[] => {
      if (e instanceof ForbiddenException) return [];
      throw e;
    });
    const fatos = lojas.length ? await lerCancelados(this.db, u.tenantId, lojas, desdeQuando(agora)) : [];
    return { ligado: true, acordo, pedem: fatos.filter((f) => pedeAlguem(f, agora)).length };
  }

  async ler(u: AuthUser, unidade: string | null, agora = new Date()): Promise<QuadroDosCancelamentos> {
    exigirLigado();
    const lojas = await exigirLojas(this.db, u, unidade);
    const desde = desdeQuando(agora);
    const fatos = await lerCancelados(this.db, u.tenantId, lojas, desde);
    const dia = diaDe(desde, lojas[0].fuso);
    const marcas = await lerMarcas(this.db, u.tenantId, lojas, dia);
    return quadroDos(fatos, marcas, dia, agora, ehPresidente(u), lojas.length > 1);
  }

  async abrir(u: AuthUser, unidade: string | null, id: string, agora = new Date()): Promise<GavetaDoCancelamento> {
    exigirLigado();
    const lojas = await exigirLojas(this.db, u, unidade);
    return gavetaDe(await this.pegar(this.db, u, lojas, id, agora, true), agora, ehPresidente(u));
  }

  /** "Já contestei": o dia é o que a pessoa diz, entre o cancelamento e hoje, e dentro do prazo do aplicativo. */
  contestei(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    exigirLigado();
    const { versao, dia, protocolo } = lerPelaPorta(ContesteiDto, corpo);
    const numero = protocolo?.trim() || null;
    return this.dar(u, unidade, id, versao, agora, (f, m) => {
      if (m.contestadoEm === dia && m.protocolo === numero) return null;
      if (m.contestadoEm) throw conflito('Este pedido já está como contestado.', 'JA_CONTESTADO');
      this.diaCerto(dia, diaDe(f.canceladoEm, f.fuso), diaDe(agora, f.fuso));
      if (dia > diaDe(prazoDe(f), f.fuso)) throw recusa('Neste dia o prazo já tinha acabado.', 'PRAZO_VENCIDO');
      const marca: Marca = { ...m, contestadoEm: dia, protocolo: numero, largadoEm: null, centavos: f.centavos };
      return { acao: 'contestou_no_aplicativo', frase: 'Guardado. O pedido passou para "Em análise".', marca, detalhe: { dia, ...(numero ? { protocolo: numero } : {}) } };
    });
  }

  respondeu(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    exigirLigado();
    const { versao, resposta, motivo } = lerPelaPorta(RespondeuDto, corpo);
    // O motivo só serve para a recusa: escrito junto do "aceitou", ele ficaria guardado sem ninguém ver.
    const porque = resposta === 'nao_aceitou' ? motivo?.trim() || null : null;
    return this.dar(u, unidade, id, versao, agora, (f, m) => {
      if (m.resposta === resposta && m.respostaMotivo === porque) return null;
      if (!m.contestadoEm) throw conflito('Diga antes que contestou este pedido.', 'NAO_CONTESTADO');
      if (m.voltouEm) throw conflito('O dinheiro deste pedido já voltou.', 'JA_VOLTOU');
      const marca: Marca = { ...m, resposta, respostaMotivo: porque, respondidoEm: agora.toISOString() };
      return { acao: 'resposta_da_contestacao', frase: resposta === 'aceitou' ? 'Guardado. Eu pergunto depois se o dinheiro voltou.' : 'Guardado. O motivo fica para as próximas.', marca, detalhe: { resposta } };
    });
  }

  voltou(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    exigirLigado();
    const { versao, dia } = lerPelaPorta(VoltouDto, corpo);
    return this.dar(u, unidade, id, versao, agora, (f, m) => {
      if (m.voltouEm === dia) return null;
      if (!m.contestadoEm) throw conflito('Diga antes que contestou este pedido.', 'NAO_CONTESTADO');
      if (m.resposta === 'nao_aceitou') throw conflito('O aplicativo não aceitou esta contestação. Desfaça a resposta antes.', 'NAO_ACEITOU');
      this.diaCerto(dia, m.contestadoEm, diaDe(agora, f.fuso));
      const marca: Marca = { ...m, voltouEm: dia, resposta: 'aceitou', respondidoEm: m.respondidoEm ?? agora.toISOString() };
      return { acao: 'dinheiro_da_contestacao_voltou', frase: 'Guardado. Entrou na conta dos 90 dias.', marca, detalhe: { dia } };
    });
  }

  largar(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    exigirLigado();
    const { versao } = lerPelaPorta(SoAVersaoDto, corpo);
    return this.dar(u, unidade, id, versao, agora, (f, m) => {
      if (m.largadoEm) return null;
      if (!['da', 'ver'].includes(situacaoDe(f, agora))) throw conflito('Este pedido já não pede nada de você.', 'NADA_A_LARGAR');
      return { acao: 'deixou_a_contestacao', frase: 'Combinado.', marca: { ...m, largadoEm: agora.toISOString() } };
    });
  }

  /** O que ela leu no aplicativo. Acordo aceito e pedido não confirmado o Regem já sabe: ninguém os muda por aqui. */
  motivo(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    exigirLigado();
    const { versao, motivo } = lerPelaPorta(MotivoDto, corpo);
    return this.dar(u, unidade, id, versao, agora, (f, m) => {
      if (m.motivoDito === motivo) return null;
      if (m.contestadoEm) throw conflito('Este pedido já está como contestado.', 'JA_CONTESTADO');
      const marca: Marca = { ...m, motivoDito: motivo, largadoEm: null };
      if (motivoDe({ ...f, marca }) !== motivo) throw conflito('O motivo deste pedido o Regem já tem gravado.', 'MOTIVO_JA_SABIDO');
      const frase = situacaoDe({ ...f, marca }, agora) === 'da' ? 'Anotado. Dá para contestar: o texto está pronto.' : 'Anotado. Tirei do que pede você.';
      return { acao: 'disse_o_motivo_do_cancelamento', frase, marca, detalhe: { motivo } };
    });
  }

  /** Volta um passo: o dinheiro, a resposta, a contestação, o "deixar para lá", o motivo. */
  desfazer(u: AuthUser, unidade: string | null, id: string, corpo: unknown, agora = new Date()): Promise<Feito> {
    exigirLigado();
    const { versao } = lerPelaPorta(SoAVersaoDto, corpo);
    return this.dar(u, unidade, id, versao, agora, (_f, m) => {
      const [oQue, marca] = umPassoAtras(m);
      if (!marca) throw conflito('Não há o que desfazer neste pedido.', 'NADA_A_DESFAZER');
      return { acao: 'desfez_na_contestacao', frase: 'Desfeito.', marca, detalhe: { oQue } };
    });
  }

  /**
   * Um passo da pessoa num pedido: relê o pedido dentro da transação, confere a versão que ela viu, grava e só depois audita. `decide` devolve nulo
   * quando já está como ela pediu: o segundo toque responde igual ao primeiro, sem gravar de novo.
   */
  private async dar(u: AuthUser, unidade: string | null, id: string, versao: number, agora: Date, decide: (f: Fatos, m: Marca) => Decisao | null): Promise<Feito> {
    const lojas = await exigirLojas(this.db, u, unidade);
    if (!UUID.test(id)) throw NAO_ACHEI();
    const { f, passo } = await naVezDoPedido(this.db, id, async (tx) => {
      const lido = await this.pegar(tx, u, lojas, id, agora, false);
      const m = lido.marca ?? NADA;
      const oPasso = decide(lido, m);
      if (!oPasso) return { f: lido, passo: null };
      if (m.versao !== versao) throw conflito('Alguém mexeu neste pedido agora. Confira como ele está e tente de novo.', 'MUDOU_NO_MEIO');
      await gravar(tx, u, lido, oPasso.marca);
      return { f: lido, passo: oPasso };
    });
    if (passo) await this.auditoria.registrar(naAuditoria(u, passo.acao, { pedido: f.numero, canal: f.canal, ...passo.detalhe }, f.lojaId, 'pedido_externo', f.pedidoId));
    return { frase: passo?.frase ?? 'Já estava guardado.', gaveta: gavetaDe(await this.pegar(this.db, u, lojas, id, agora, true), agora, ehPresidente(u)) };
  }

  private async pegar(ex: Executor, u: AuthUser, lojas: readonly Loja[], id: string, agora: Date, inteiro: boolean): Promise<Fatos> {
    if (!UUID.test(id)) throw NAO_ACHEI();
    const desde = desdeQuando(agora);
    const f = inteiro ? await lerUm(ex, u.tenantId, lojas, id, desde) : (await lerCancelados(ex, u.tenantId, lojas, desde, id))[0];
    if (!f) throw NAO_ACHEI();
    return f;
  }

  private diaCerto(dia: string, de: string, ate: string): void {
    if (!ehDia(dia) || dia < de || dia > ate) throw recusa(`Diga um dia de ${de.split('-').reverse().join('/')} até hoje.`, 'DIA_ERRADO');
  }
}

const NAO_ACHEI = () => naoAchei('Não encontrei este cancelamento na sua lista.', 'CANCELAMENTO_NAO_ENCONTRADO');

function umPassoAtras(m: Marca): [oQue: string, marca: Marca | null] {
  if (m.voltouEm) return ['voltou', { ...m, voltouEm: null }];
  if (m.resposta) return ['resposta', { ...m, resposta: null, respostaMotivo: null, respondidoEm: null }];
  if (m.contestadoEm) return ['contestei', { ...m, contestadoEm: null, protocolo: null, centavos: null }];
  if (m.largadoEm) return ['largar', { ...m, largadoEm: null }];
  if (m.motivoDito) return ['motivo', { ...m, motivoDito: null }];
  return ['nada', null];
}

async function gravar(tx: Executor, u: AuthUser, f: Fatos, m: Marca): Promise<void> {
  const quem = [u.colaboradorId ?? null, u.nome ?? null] as const;
  await tx.execute(sql`
    insert into aplicativo_contestacao as x (pedido_id, tenant_id, unidade_id, motivo_dito, largado_em, contestado_em, protocolo, valor_centavos, resposta, resposta_motivo, respondido_em, voltou_em, versao, quem_id, quem_nome)
    values (${f.pedidoId}::uuid, ${u.tenantId}::uuid, ${f.lojaId}::uuid, ${m.motivoDito}, ${m.largadoEm}::timestamptz, ${m.contestadoEm}::date, ${m.protocolo}, ${m.centavos}::integer, ${m.resposta}, ${m.respostaMotivo},
            ${m.respondidoEm}::timestamptz, ${m.voltouEm}::date, 1, ${quem[0]}::uuid, ${quem[1]})
    on conflict (pedido_id) do update
       set motivo_dito = excluded.motivo_dito, largado_em = excluded.largado_em, contestado_em = excluded.contestado_em, protocolo = excluded.protocolo, valor_centavos = excluded.valor_centavos, resposta = excluded.resposta,
           resposta_motivo = excluded.resposta_motivo, respondido_em = excluded.respondido_em, voltou_em = excluded.voltou_em, versao = x.versao + 1, quem_id = excluded.quem_id, quem_nome = excluded.quem_nome,
           updated_at = clock_timestamp()
     where x.tenant_id = excluded.tenant_id`);
}

import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { linkVencido, linkVivoPeloCodigo, type LinkVivo } from '../convocacao/link-do-trabalhador';
import { dataEHoraNaLoja, diaCurto, horaNoFusoDaLoja } from '../convocacao/textos';
import { exigirCorpoVazio } from './acesso-da-conta';
import { lerEmpregador } from './conta-do-dia.service';
import { estaPaga, gravarEvento, iso, lancamentoQueVale, lerConta, lerEventos, linhas, travarConta, UUID, type ContaLida } from './conta-lida';
import { naPagina } from './contas-do-trabalhador';
import { DuvidaDto } from './dto/conta-do-dia.dto';
import { linhasDoRecibo } from './linhas-do-recibo';
import { reciboGuardado } from './pagamento-da-conta.service';
import {
  eventoConfirmou,
  JA_MANDOU_AS_DUVIDAS,
  MAX_DUVIDAS_POR_CONTA,
  quandoPagou,
  RECIBO_AINDA_NAO,
  RECIBO_VEM_DEPOIS,
} from './textos-da-conta';
import { contaDoRecibo, duvidasDaConta } from './vista-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "SUAS CONTAS" NA PÁGINA DO TRABALHADOR (frente 3 da contratação, fase 8; protótipo A:282–285 e C:266–290; a página `/t/<código>`).
// Sem login: a prova é o código do link (só o sha256 no banco; 7 dias). A pessoa vê SÓ as contas dela (V79): a conta se acha com o
// id, a empresa, a pessoa — e a loja do link, quando há — juntos, e qualquer outra resposta é a mesma do link vencido. Ela vê as
// parcelas, baixa o PDF, confirma que recebeu (uma vez: a 2ª devolve a hora da 1ª — V141) e manda até 3 dúvidas por conta.

const NAO_SAIU = { message: RECIBO_AINDA_NAO, code: 'CONTA_SEM_RECIBO' };

@Injectable()
export class ContaDoTrabalhadorService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O link e a conta da pessoa dele; qualquer coisa fora disso é "Este link venceu" (404), sem dizer por quê. */
  private async daPessoa(exec: any, codigo: unknown, id: unknown): Promise<{ link: LinkVivo; c: ContaLida & { id: string } }> {
    const link = await linkVivoPeloCodigo(exec, codigo);
    if (!link || typeof id !== 'string' || !UUID.test(id)) throw linkVencido();
    return { link, c: await this.contaDoLink(exec, link, id.toLowerCase()) };
  }

  private async contaDoLink(exec: any, link: LinkVivo, id: string): Promise<ContaLida & { id: string }> {
    const c = await lerConta(exec, link.tenantId, id);
    if (!c?.id || c.colaboradorId !== link.colaboradorId || (link.unidadeId && c.unidadeId !== link.unidadeId) || c.situacao === 'esperando_ponto')
      throw linkVencido();
    return c as ContaLida & { id: string };
  }

  /** GET /publico/trabalhador/:codigo/contas/:id — a conta da pessoa (C:266–290). */
  async ver(codigo: unknown, id: unknown) {
    const { c } = await this.daPessoa(this.db, codigo, id);
    return this.vista(this.db, c);
  }

  private async vista(exec: any, c: ContaLida & { id: string }) {
    const situacao = naPagina(c.situacao);
    const paga = estaPaga(c.situacao);
    const dia = diaCurto(c.data);
    const l = paga ? await lancamentoQueVale(exec, c.tenantId, c.id) : null;
    const eventos = paga ? await lerEventos(exec, c.tenantId, c.id) : [];
    const duvidas = duvidasDaConta(eventos, c.fuso);
    const confirmadaEm = c.situacao === 'recibo_confirmado' ? c.reciboConfirmadoEm : null;
    if (!l)
      return {
        dia,
        situacao: 'conferindo' as const,
        titulo: `Conta de ${dia}`,
        detalhe: RECIBO_VEM_DEPOIS,
        bruto: null,
        inss: null,
        liquido: null,
        pagoTexto: null,
        parcelas: null,
        confirmadaEm: null,
        duvidas: [],
        podeConfirmar: false,
        podeDuvidar: false,
      };
    const empregador = await lerEmpregador(exec, c.tenantId, c.unidadeId);
    const doc = contaDoRecibo(c, { ...empregador, inssCentavos: c.inssCentavos ?? 0, liquidoCentavos: l.valorCentavos });
    return {
      dia,
      situacao,
      titulo: `Recibo de ${dia}`,
      detalhe: c.tipo === 'multa' ? 'A multa do turno desmarcado pela loja.' : null,
      // Em centavos; o INSS vem positivo (a tela põe o sinal).
      bruto: c.brutoCentavos ?? 0,
      inss: c.inssCentavos ?? 0,
      liquido: l.valorCentavos,
      pagoTexto: `pago no Pix ${quandoPagou(l.pagoEm, l.lancadoEm, c.fuso)}`,
      parcelas: linhasDoRecibo(doc, { pagoEm: l.pagoEm, chavePixMascarada: l.chavePixMascarada }, confirmadaEm),
      confirmadaEm: confirmadaEm ? dataEHoraNaLoja(confirmadaEm, c.fuso) : null,
      duvidas: duvidas.map((d, i) => ({
        texto: d.texto,
        em: horaDaDuvida(eventos, i, c.fuso),
        resposta: d.resposta?.texto ?? null,
      })),
      podeConfirmar: c.situacao === 'paga',
      podeDuvidar: duvidas.length < MAX_DUVIDAS_POR_CONTA,
    };
  }

  /** GET /publico/trabalhador/:codigo/contas/:id/recibo — o mesmo PDF guardado que foi ao WhatsApp. */
  async recibo(codigo: unknown, id: unknown): Promise<{ arquivo: string; mime: string; bytes: Buffer }> {
    const { c } = await this.daPessoa(this.db, codigo, id);
    const r = await reciboGuardado(this.db, c);
    if (!r) throw new NotFoundException(NAO_SAIU);
    return r;
  }

  /** POST /publico/trabalhador/:codigo/contas/:id/confirmar — "Confirmo que recebi" (C:276). A 2ª vez devolve a hora da 1ª. */
  async confirmar(codigo: unknown, id: unknown, corpo: unknown) {
    const { link, c: c0 } = await this.daPessoa(this.db, codigo, id);
    exigirCorpoVazio(corpo);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const [g] = linhas(
          await tx.execute(sql`
            update conta_do_dia set situacao = 'recibo_confirmado', recibo_confirmado_em = clock_timestamp()
             where convocacao_id = ${c0.convocacaoId}::uuid and tenant_id = ${link.tenantId}::uuid
               and colaborador_id = ${link.colaboradorId}::uuid and situacao = 'paga'
            returning id`),
        );
        const c = await this.contaDoLink(tx, link, c0.convocacaoId);
        if (!g && c.situacao !== 'recibo_confirmado') throw new ConflictException(NAO_SAIU);
        if (g) {
          await gravarEvento(tx, { tenantId: c.tenantId, contaId: c.id, tipo: 'recibo_confirmado', detalhe: eventoConfirmou(c.nome, c.sexo) });
          await this.auditar(tx, c, 'conta_do_dia.recibo_confirmar', { convocacaoId: c.convocacaoId });
        }
        return { situacao: 'confirmada' as const, confirmadaEm: c.reciboConfirmadoEm ? dataEHoraNaLoja(c.reciboConfirmadoEm, c.fuso) : null, repetida: !g };
      }),
    );
  }

  /**
   * POST /publico/trabalhador/:codigo/contas/:id/duvida — "Tenho uma dúvida" (C:280–282). Só com a conta paga; até 3 por conta,
   * contadas na MESMA instrução que grava, com a linha da conta travada (V98). A auditoria leva só o tamanho do texto.
   */
  async duvidar(codigo: unknown, id: unknown, corpo: unknown) {
    const { link, c: c0 } = await this.daPessoa(this.db, codigo, id);
    const texto = lerPelaPorta(DuvidaDto, corpo).texto.trim();
    if (texto.length < 3) throw new BadRequestException({ message: 'texto: escreva a dúvida (3 a 500 letras).', code: 'CORPO_INVALIDO' });
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await travarConta(tx, link.tenantId, c0.convocacaoId);
        const c = await this.contaDoLink(tx, link, c0.convocacaoId);
        if (!estaPaga(c.situacao)) throw new ConflictException(NAO_SAIU);
        const [e] = linhas(
          await tx.execute(sql`
            insert into conta_do_dia_evento (tenant_id, conta_id, tipo, detalhe)
            select ${c.tenantId}::uuid, ${c.id}::uuid, 'duvida', ${texto}
             where (select count(*) from conta_do_dia_evento where conta_id = ${c.id}::uuid and tipo = 'duvida') < ${MAX_DUVIDAS_POR_CONTA}::int
            returning ${iso('criado_em')} as em`),
        );
        if (!e) throw new ConflictException({ message: JA_MANDOU_AS_DUVIDAS, code: 'CONTA_DUVIDAS_DEMAIS' });
        await tx.execute(sql`
          update conta_do_dia set duvida_aberta_em = clock_timestamp() where id = ${c.id}::uuid and tenant_id = ${c.tenantId}::uuid`);
        await this.auditar(tx, c, 'conta_do_dia.duvida', { convocacaoId: c.convocacaoId, letras: texto.length });
        return { texto, em: horaNoFusoDaLoja(new Date(String(e.em)), c.fuso) };
      }),
    );
  }

  private async auditar(tx: any, c: ContaLida, acao: string, detalhe: Record<string, unknown>): Promise<void> {
    await this.auditoria.registrarNaTransacao(tx, {
      tenantId: c.tenantId,
      unidadeId: c.unidadeId,
      atorId: c.colaboradorId,
      atorPerfil: null,
      atorTipo: 'colaborador',
      tipo: 'pessoas',
      acao,
      entidadeTipo: 'conta_do_dia',
      entidadeId: c.id,
      detalhe,
      origem: 'pagina',
    });
  }
}

/** "20/01, 10h52" da i-ésima dúvida. */
function horaDaDuvida(eventos: Array<{ tipo: string; em: Date }>, i: number, fuso: string | null): string {
  const e = eventos.filter((x) => x.tipo === 'duvida')[i];
  return e ? dataEHoraNaLoja(e.em, fuso) : '';
}

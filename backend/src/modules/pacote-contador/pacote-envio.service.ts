import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { conflito, exigirPresidente, linhas, mudou, quemFaz, type Executor } from '../governo/governo.comum';
import { MandarDto } from './dto/pacote.dto';
import { lerAjustes } from './pacote-ajustes.service';
import { PacoteMesService } from './pacote-mes.service';
import { fraseDoRecado, PacotePessoasService, type PessoaNaTela } from './pacote-pessoas.service';
import { PacotePinService } from './pacote-pin.service';
import { PacoteRecadosService } from './pacote-recados.service';
import { quantasFaltam } from './pacote.composicao';
import { anotar, auditar, exigirDisponivel, naVezDaEmpresa, origemDe } from './pacote.comum';
import { asQueVao, conferidas, conferirOEnviar, semQuemRecebaEmPalavras, versaoDoMes } from './pacote.envio';
import { gravarArquivos, gravarLeitura, gravarRetratos, lerMeses, mesPara, soEstasPartes, type MesGuardado } from './pacote.guardado';
import { mandarLink } from './pacote.links';
import { fraseDoQueSaiu, type LinkMandado } from './pacote.mandado';
import { partesDe, partesDoMes } from './pacote.partes';
import { retratar } from './pacote.retrato';
import { comMaiuscula, mesEscrito, quandoFoi } from './pacote.textos';

// O ENVIO (PC-5 a PC-7): o mês vira um link para cada pessoa do escritório, com as partes que ela cuida. Quem manda é o presidente, com o PIN de aprovação.
//
//  • O que vai é o que a tela mostrou: na hora de mandar, o mês é lido de novo e, se uma linha mudou, a tela mostra o de agora e nada sai.
//  • O retrato, os arquivos, os links e os e-mails da fila entram numa transação só; a rede fica para depois dela (V167).
//  • O mesmo toque duas vezes manda um, e a repetição responde o que a primeira fez, lido do banco (V149).

/** `links`: a quem foi. `recado`: por que o e-mail ainda não saiu; nulo, saiu. */
export type Mandado = { mes: string; frase: string; links: LinkMandado[] };

const FOI = 'Mandado. Esta tela mostra quando cada um confirmar.';

@Injectable()
export class PacoteEnvioService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly mes: PacoteMesService,
    private readonly pessoas: PacotePessoasService,
    private readonly pin: PacotePinService,
    private readonly recados: PacoteRecadosService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /** O envio do mês. O primeiro da empresa pede também "enviar" e o número de partes. */
  async mandar(u: AuthUser, mesPedido: string, corpo: unknown): Promise<Mandado> {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(MandarDto, corpo);
    const { tenantId } = u;
    const { mes, guardado } = await this.mes.oMes(tenantId, mesPedido);
    if (guardado?.mandadoEm) return this.jaFoi(tenantId, guardado, d.chave);

    const [ajustes, pessoas, meses] = await Promise.all([lerAjustes(this.db, tenantId), this.pessoas.lista(tenantId), lerMeses(this.db, tenantId)]);
    const vao = conferidas(pessoas);
    if (!vao.length) throw conflito(semQuemRecebaEmPalavras(pessoas.length), 'SEM_QUEM_RECEBA');
    await this.pessoas.exigirCanais(tenantId);
    const { lido, compostas, soma } = await this.mes.aoVivo({ tenantId, mes, partes: partesDoMes(mes, ajustes), comArquivos: true });
    if (versaoDoMes({ mes, validade: ajustes.validade, compostas, pessoas }) !== d.versao) throw mudou(await this.mes.ver(u, null, { mes }));
    const saem = asQueVao(compostas, vao);
    if (!meses.some((m) => m.mandadoEm)) conferirOEnviar(d.confirmacao, saem.length);
    await this.pin.conferir(u, 'envio', d.pin);
    const arquivos = await this.mes.escrever(lido, compostas.filter((c) => saem.includes(c.id)));

    const quem = quemFaz(u);
    const feito = await naVezDaEmpresa(this.db, tenantId, async (tx) => {
      const m = await mesPara(tx, tenantId, mes);
      if (m.mandadoEm) return { ja: m };
      if (!(await osMesmos(tx, tenantId, vao, ajustes.versao))) return { mudou: true };
      await soEstasPartes(tx, tenantId, m.id, compostas.map((c) => c.id));
      // As linhas, que são o que se compara depois, só das partes que alguém recebe.
      await gravarRetratos(tx, tenantId, m.id, compostas.map((c) => retratar(c, lido, saem.includes(c.id))), lido.lidoEm);
      await gravarArquivos(tx, tenantId, m.id, saem, arquivos);
      await gravarLeitura(tx, tenantId, m.id, { em: lido.lidoEm, dia: null, faltas: quantasFaltam(compostas), soma, empresa: lido.detalhes.empresa });
      await tx.execute(sql`
        update pacote_mes
           set mandado_em = clock_timestamp(), mandado_por = ${quem.id}::uuid, mandado_por_nome = ${quem.nome}, chave = ${d.chave}::uuid, versao = versao + 1, atualizado_em = clock_timestamp()
         where id = ${m.id}::uuid and tenant_id = ${tenantId}::uuid`);
      const recados: string[] = [];
      for (const p of vao)
        recados.push(await mandarLink(tx, this.recados, { tenantId, mesId: m.id, pessoa: p, tipo: 'mes', partes: partesDe(p.cuida, saem), validade: ajustes.validade, chave: d.chave, quem }));
      await anotar(tx, tenantId, quem, { acao: 'mandado', mesId: m.id, detalhe: { partes: saem.length, pessoas: vao.map((p) => p.nome), faltas: quantasFaltam(compostas), valeDias: ajustes.validade } });
      return { mesId: m.id, recados };
    });
    if (feito.ja) return this.jaFoi(tenantId, feito.ja, d.chave);
    if (feito.mudou) throw mudou(await this.mes.ver(u, null, { mes }));
    await this.recados.levarJa(feito.recados!);
    await auditar(this.auditoria, tenantId, quem, 'envio', feito.mesId, { mes }, origemDe(u));
    return this.oQueSaiu(tenantId, { id: feito.mesId!, mes }, d.chave);
  }

  /** O mês já foi: ao mesmo toque, a resposta do primeiro; a outro, quando foi e por quem. */
  private async jaFoi(tenantId: string, m: MesGuardado, chave: string): Promise<Mandado> {
    if (m.chave === chave) return this.oQueSaiu(tenantId, m, chave);
    const quando = quandoFoi(m.mandadoEm!, hojeISO());
    throw conflito(`${comMaiuscula(mesEscrito(m.mes))} já foi mandado em ${quando}${m.mandadoPor ? `, por ${m.mandadoPor}` : ''}.`, 'JA_MANDADO', { em: m.mandadoEm!.toISOString(), por: m.mandadoPor });
  }

  /** Os links de um toque e em que pé está o e-mail de cada um. */
  private async oQueSaiu(tenantId: string, m: { id: string; mes: string }, chave: string): Promise<Mandado> {
    const envios = linhas(await this.db.execute(sql`
      select x.id::text as id, x.pessoa_id::text as "pessoaId", p.nome from pacote_envio x join pacote_pessoa p on p.id = x.pessoa_id and p.tenant_id = x.tenant_id
       where x.mes_id = ${m.id}::uuid and x.tenant_id = ${tenantId}::uuid and x.chave = ${chave}::uuid order by x.criado_em, x.id`));
    const recados = (await this.recados.situacoes(this.db, tenantId, 'envio_id', envios.map((e) => e.id))).filter((r) => r.tipo === 'link');
    const links = envios.map(({ id, pessoaId, nome }): LinkMandado => {
      const r = recados.find((x) => x.de === id);
      return { pessoaId, nome, recado: r ? fraseDoRecado(r) : null };
    });
    return { mes: m.mes, frase: fraseDoQueSaiu(FOI, links), links };
  }
}

/** Quem recebe e os ajustes ainda são os da conta que a tela mostrou. Na vez da empresa, ninguém mais mexe neles. */
async function osMesmos(tx: Executor, tenantId: string, vao: readonly PessoaNaTela[], versaoDosAjustes: number): Promise<boolean> {
  const agora = linhas(await tx.execute(sql`select id::text as id, versao from pacote_pessoa where tenant_id = ${tenantId}::uuid and removida_em is null and confirmado_em is not null`));
  const marca = (L: readonly { id: string; versao: unknown }[]): string => L.map((p) => `${p.id}:${Number(p.versao)}`).sort().join();
  return marca(agora as PessoaNaTela[]) === marca(vao) && (await lerAjustes(tx, tenantId)).versao === versaoDosAjustes;
}

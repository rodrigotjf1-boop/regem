import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { dataNoFuso, hojeISO } from '../../common/data';
import { mandarEmail } from '../../common/mailer';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { codigoDoErro, lerAdvogado, linhas, listaPg, type Executor } from '../governo/governo.comum';
import { PacoteWhatsappService } from './pacote-whatsapp.service';
import { partesNaFrase } from './pacote.composicao';
import { cuidaDoPapel } from './pacote.avulso';
import { EM_DIA } from './pacote.guardado';
import { codigoDoContato, contatoDoAdvogado, enderecoDe, urlDoPacote } from './pacote.link';
import { PARTES, partesDe, type Cuida, type ParteId } from './pacote.partes';
import {
  avisoDaTroca, emailDaCobranca, emailDaCorrecao, emailDeOutroLink, emailDoContato, emailDoLembrete, emailDoMes, emailDoPapel, emailDoPapelCancelado, whatsappDoContato, type Email,
} from './pacote.recados';

// A FILA DO QUE O REGEM ESCREVE AO ESCRITÓRIO. O recado entra na transação da mudança que o pede: sem ela ele não existe, e com ela ele não se perde.
// Quem manda reserva a vez no banco antes da rede, fora de transação (V167), e grava o desfecho depois.
//
//  • Na fila não ficam o endereço nem o código: o texto se monta na hora, com o que o banco diz naquele momento. O que deixou de valer (o contato que
//    mudou, o link trocado, o recibo que chegou) fecha sem mandar.
//  • "Não sei se foi": o e-mail repete com a mesma chave, e o Resend não entrega duas vezes em 24 horas; o WhatsApp não tem essa chave, então
//    fecha dito como "não se sabe" e só sai de novo se a pessoa mandar.
//  • Quem não é do escritório do contador (o advogado, com o papel avulso) tem a fila dele (mig 644): só e-mail, com a mesma vez, as mesmas esperas e o mesmo desfecho.

export type Canal = 'email' | 'whatsapp';
export type NovoRecado = {
  canal: Canal; tipo: 'contato' | 'contato_mudou' | 'link' | 'cobranca'; pessoaId: string; contatoId?: string; envioId?: string;
  /** O papel avulso de que ele fala: o `link` leva o endereço, e a `cobranca` lembra ou avisa que a loja o cancelou. */
  avulsoId?: string;
  /** Só no aviso da troca: o endereço que deixou de valer. Sai do banco quando o recado fecha. */
  para?: string;
  /** A cobrança, como a pessoa a escreveu; no aviso da troca, o nome de antes. */
  texto?: string;
  chave: string;
};
export type SituacaoDoRecado = 'na_fila' | 'mandando' | 'mandado' | 'nao_se_sabe' | 'desistiu';
/** `pessoaId` nulo: foi a quem não é do escritório. */
export type Levado = { id: string; canal: Canal; pessoaId: string | null; situacao: SituacaoDoRecado; porque: string | null };
/** `de`: o contato ou o envio de que ele fala. */
export type RecadoGuardado = Levado & { de: string; tipo: NovoRecado['tipo']; em: Date };

type Fila = 'pacote_recado' | 'pacote_recado_de_fora';
type DaFila = Omit<NovoRecado, 'chave' | 'pessoaId'> & { fila: Fila; id: string; tenantId: string; pessoaId: string | null; tentativas: number; pegoEm: string; criadoEm: Date };
type Desfecho = { situacao: 'mandado' } | { situacao: 'recusado' | 'nao_sei'; porque: string };
type Pronto = { para: string; email?: Email; whatsapp?: string };

/** Quanto se espera depois de cada tentativa: a última sai umas 7 horas depois da primeira, dentro das 24 em que a chave do e-mail vale. */
const ESPERAS_MIN = [2, 10, 60, 360];
const TENTATIVAS = ESPERAS_MIN.length + 1;
/** Quem reservou e não voltou caiu no meio: o prazo da rede é bem menor que isto. */
const CAIU_DEPOIS_DE_MIN = 10;
const SEM_JEITO = new Set(['sem_whatsapp', 'numero']);
/** Até quantas vezes o mesmo recado sai, contando as que a pessoa pede. */
const VEZES_NO_MAXIMO = 15;
/** Entre um que saiu e o seguinte. O que não saiu não faz esperar: quem mandou o "oi" pede de novo na hora. */
const SEGUNDOS_ENTRE_UM_E_OUTRO = 60;

@Injectable()
export class PacoteRecadosService {
  private readonly log = new Logger('PacoteDoContador');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly whatsapp: PacoteWhatsappService,
  ) {}

  /** A mesma chave é um recado só: devolve o id dele, novo ou de antes. */
  async porNaFila(tx: Executor, tenantId: string, r: NovoRecado): Promise<string> {
    const [novo] = linhas(await tx.execute(sql`
      insert into pacote_recado (tenant_id, canal, tipo, pessoa_id, contato_id, envio_id, avulso_id, para, texto, chave)
      values (${tenantId}::uuid, ${r.canal}, ${r.tipo}, ${r.pessoaId}::uuid, ${r.contatoId ?? null}::uuid, ${r.envioId ?? null}::uuid, ${r.avulsoId ?? null}::uuid, ${r.para ?? null},
              ${r.texto ?? null}, ${r.chave})
      on conflict (tenant_id, chave) do nothing returning id::text as id`));
    if (novo) return novo.id;
    const [ja] = linhas(await tx.execute(sql`select id::text as id from pacote_recado where tenant_id = ${tenantId}::uuid and chave = ${r.chave}`));
    return ja.id;
  }

  /** O mesmo, para quem não é do escritório. */
  async porNaFilaDeFora(tx: Executor, tenantId: string, r: { tipo: 'link' | 'cobranca'; avulsoId: string; chave: string }): Promise<string> {
    const [novo] = linhas(await tx.execute(sql`
      insert into pacote_recado_de_fora (tenant_id, avulso_id, tipo, chave) values (${tenantId}::uuid, ${r.avulsoId}::uuid, ${r.tipo}, ${r.chave})
      on conflict (tenant_id, chave) do nothing returning id::text as id`));
    if (novo) return novo.id;
    const [ja] = linhas(await tx.execute(sql`select id::text as id from pacote_recado_de_fora where tenant_id = ${tenantId}::uuid and chave = ${r.chave}`));
    return ja.id;
  }

  /** O mesmo recado de novo, a pedido de quem o espera: ele volta para a vez, e `levarJa` o leva. */
  async outraVez(tenantId: string, chave: string): Promise<{ id: string } | 'acabou_de_sair' | 'vezes_demais'> {
    const [r] = linhas(await this.db.execute(sql`
      update pacote_recado set situacao = 'na_fila', proxima_em = clock_timestamp(), fechado_em = null
       where tenant_id = ${tenantId}::uuid and chave = ${chave} and tentativas < ${VEZES_NO_MAXIMO} and situacao <> 'mandando'
         and (situacao <> 'mandado' or pego_em < clock_timestamp() - make_interval(secs => ${SEGUNDOS_ENTRE_UM_E_OUTRO}::int))
      returning id::text as id`));
    if (r) return { id: r.id };
    const [foi] = linhas(await this.db.execute(sql`select tentativas from pacote_recado where tenant_id = ${tenantId}::uuid and chave = ${chave}`));
    return Number(foi?.tentativas ?? 0) >= VEZES_NO_MAXIMO ? 'vezes_demais' : 'acabou_de_sair';
  }

  /** Logo depois do commit: estes recados, de qualquer das filas, ao mesmo tempo, com quem pediu esperando a resposta. */
  async levarJa(ids: readonly string[]): Promise<Levado[]> {
    const um = async (id: string) => (await this.levarUm('pacote_recado', sql`r.id = ${id}::uuid`)) ?? this.levarUm('pacote_recado_de_fora', sql`r.id = ${id}::uuid`);
    return (await Promise.all(ids.map(um))).filter((x): x is Levado => !!x);
  }

  /** O que ficou para depois, de todas as empresas, um de cada vez. A falha de um não para os outros (V84). */
  async levarOsQueFicaram(ate = 100, soDaEmpresa?: string): Promise<number> {
    const dela = soDaEmpresa ? sql`and r.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    await this.fecharOsQueCairam(dela);
    let levados = 0;
    // Cada fila com o seu teto: uma cheia não segura a outra (V84).
    for (const fila of ['pacote_recado', 'pacote_recado_de_fora'] as const) {
      let desta = 0;
      while (desta < ate && (await this.levarUm(fila, sql`true ${dela}`))) desta++;
      levados += desta;
    }
    return levados;
  }

  /** Reserva o próximo que está na vez e o leva até o fim. Nulo: nenhum. */
  private async levarUm(fila: Fila, quais: ReturnType<typeof sql>): Promise<Levado | null> {
    const tabela = sql.raw(fila);
    const soDoPacote =
      fila === 'pacote_recado'
        ? sql`x.pessoa_id::text as "pessoaId", x.contato_id::text as "contatoId", x.envio_id::text as "envioId", x.para, x.texto`
        : sql`null as "pessoaId", null as "contatoId", null as "envioId", null as para, null as texto`;
    const [r] = linhas(await this.db.execute(sql`
      update ${tabela} x set situacao = 'mandando', pego_em = clock_timestamp(), tentativas = x.tentativas + 1
       where x.id = (
         select r.id from ${tabela} r
          where ${quais}
            and ((r.situacao = 'na_fila' and r.proxima_em <= clock_timestamp())
              or (r.situacao = 'mandando' and r.canal = 'email' and r.pego_em < clock_timestamp() - make_interval(mins => ${CAIU_DEPOIS_DE_MIN}::int)))
          order by r.proxima_em, r.id limit 1 for update skip locked)
      returning x.id::text as id, x.tenant_id::text as "tenantId", x.canal, x.tipo, ${soDoPacote},
                x.avulso_id::text as "avulsoId", x.tentativas, x.pego_em::text as "pegoEm", x.criado_em as "criadoEm"`));
    if (!r) return null;
    const recado = { ...r, fila, criadoEm: new Date(r.criadoEm) } as DaFila;
    let desfecho: Desfecho | null;
    try {
      const pronto = await this.montar(recado);
      desfecho = pronto ? await this.mandar(recado, pronto) : null;
    } catch (e) {
      this.log.warn(`Recado ${recado.id} do pacote do contador não foi montado: ${codigoDoErro(e)}`);
      desfecho = { situacao: 'recusado', porque: 'recusado' };
    }
    return this.fechar(recado, desfecho);
  }

  private async mandar(r: DaFila, p: Pronto): Promise<Desfecho> {
    if (p.whatsapp) return this.whatsapp.mandar(r.tenantId, p.para, p.whatsapp);
    const d = await mandarEmail({ para: p.para, ...p.email!, chave: `pacote-do-contador-${r.id}` });
    return d.situacao === 'mandado' ? d : { situacao: d.situacao, porque: d.situacao === 'nao_sei' ? 'nao_respondeu' : 'recusado' };
  }

  /** O desfecho só se grava em quem ainda é a mesma reserva: a volta que demorou demais não escreve por cima da seguinte (V141). */
  private async fechar(r: DaFila, d: Desfecho | null): Promise<Levado> {
    const acabou = r.tentativas >= TENTATIVAS;
    let situacao: SituacaoDoRecado = 'mandado';
    const porque = d === null ? 'nao_precisa' : d.situacao === 'mandado' ? null : d.porque;
    if (d === null) situacao = 'desistiu';
    else if (d.situacao === 'nao_sei') situacao = r.canal === 'whatsapp' || acabou ? 'nao_se_sabe' : 'na_fila';
    else if (d.situacao === 'recusado') situacao = acabou || SEM_JEITO.has(d.porque) ? 'desistiu' : 'na_fila';
    const espera = ESPERAS_MIN[r.tentativas - 1] ?? 0;
    try {
      await this.db.execute(sql`
        update ${sql.raw(r.fila)}
           set situacao = ${situacao}, erro = ${porque},
               ${situacao === 'na_fila' ? sql`proxima_em = clock_timestamp() + make_interval(mins => ${espera}::int)` : sql`fechado_em = clock_timestamp()${r.fila === 'pacote_recado' ? sql`, para = null` : sql``}`}
         where id = ${r.id}::uuid and situacao = 'mandando' and pego_em = ${r.pegoEm}::timestamptz`);
    } catch (e) {
      // Ficou "mandando": o e-mail volta pela mesma chave, e o WhatsApp fecha como "não se sabe".
      this.log.error(`Recado ${r.id} do pacote do contador saiu como "${situacao}" e não ficou gravado: ${codigoDoErro(e)}`);
    }
    return { id: r.id, canal: r.canal, pessoaId: r.pessoaId, situacao, porque };
  }

  /** O WhatsApp de quem caiu no meio: pode ter saído, e não se manda outro sozinho. */
  private async fecharOsQueCairam(dela: ReturnType<typeof sql>): Promise<void> {
    await this.db.execute(sql`
      update pacote_recado r set situacao = 'nao_se_sabe', erro = 'nao_respondeu', fechado_em = clock_timestamp(), para = null
       where r.situacao = 'mandando' and r.canal = 'whatsapp' and r.pego_em < clock_timestamp() - make_interval(mins => ${CAIU_DEPOIS_DE_MIN}::int) ${dela}`);
  }

  // ─── O texto, com o que o banco diz agora ──────────────────────────────────────────────────────────────────────────────

  /** Nulo: isto deixou de valer, e nada sai. */
  private async montar(r: DaFila): Promise<Pronto | null> {
    if (r.avulsoId) return this.doPapel(r);
    if (r.tipo === 'contato') return this.doContato(r);
    if (r.tipo === 'contato_mudou') return this.daTroca(r);
    return this.doEnvio(r);
  }

  private async doContato(r: DaFila): Promise<Pronto | null> {
    const [c] = linhas(await this.db.execute(sql`
      select p.nome, p.cuida, p.email, p.whatsapp, c.vence_em as "venceEm", e.nome as empresa
        from pacote_contato c
        join pacote_pessoa p on p.id = c.pessoa_id and p.tenant_id = c.tenant_id and p.removida_em is null and p.contato_versao = c.contato_versao
        join empresa e on e.id = c.tenant_id and e.deleted_at is null
       where c.id = ${r.contatoId}::uuid and c.tenant_id = ${r.tenantId}::uuid and c.usado_em is null and c.parado_em is null and c.vence_em > now()`));
    if (!c) return null;
    const d = { nome: c.nome, empresa: c.empresa, codigo: codigoDoContato(r.contatoId!, r.canal) };
    if (r.canal === 'whatsapp') return { para: c.whatsapp, whatsapp: whatsappDoContato(d) };
    return {
      para: c.email,
      email: emailDoContato({
        ...d, recebe: partesNaFrase(partesDe(c.cuida as Cuida, PARTES_DE_TODO_MES)), final: String(c.whatsapp).slice(-2), url: urlDoPacote(enderecoDe(r.contatoId!)),
        valeAte: dataNoFuso(new Date(c.venceEm)), hoje: hojeISO(),
      }),
    };
  }

  private async daTroca(r: DaFila): Promise<Pronto | null> {
    const [e] = linhas(await this.db.execute(sql`
      select e.nome, p.removida_em is not null as saiu from pacote_pessoa p join empresa e on e.id = p.tenant_id and e.deleted_at is null
       where p.id = ${r.pessoaId}::uuid and p.tenant_id = ${r.tenantId}::uuid`));
    if (!e || !r.para) return null;
    const { whatsapp, ...email } = avisoDaTroca({ nome: r.texto ?? '', empresa: e.nome, saiu: e.saiu, em: r.criadoEm, hoje: hojeISO() });
    return r.canal === 'whatsapp' ? { para: r.para, whatsapp } : { para: r.para, email };
  }

  /** O link do mês, o da correção, o outro link e a cobrança. */
  private async doEnvio(r: DaFila): Promise<Pronto | null> {
    const cobranca = r.tipo === 'cobranca';
    const [v] = linhas(await this.db.execute(sql`
      select v.nome, v.cuida, v.tipo, v.partes, to_char(v.vale_ate, 'YYYY-MM-DD') as "valeAte", v.vence_em > now() as vale, m.mes, p.email, right(p.whatsapp, 2) as final, e.nome as empresa,
             (select count(*)::int from pacote_mudanca x where x.correcao_id = v.correcao_id and x.parte = any(v.partes)) as linhas,
             (select array_agg(q.parte) from pacote_parte q where q.mes_id = v.mes_id and not q.ligada) as "semLigar", ${EM_DIA} as "emDia"
        from pacote_envio v
        join pacote_mes m on m.id = v.mes_id and m.tenant_id = v.tenant_id
        join pacote_pessoa p on p.id = v.pessoa_id and p.tenant_id = v.tenant_id and p.removida_em is null and p.confirmado_em is not null
        join empresa e on e.id = v.tenant_id and e.deleted_at is null
       where v.id = ${r.envioId}::uuid and v.tenant_id = ${r.tenantId}::uuid and v.parado_em is null`));
    if (!v || (cobranca ? v.emDia : !v.vale)) return null;
    const url = urlDoPacote(enderecoDe(r.envioId!));
    const d = { nome: v.nome, empresa: v.empresa, mes: v.mes, url, final: v.final, valeAte: v.valeAte, hoje: hojeISO() };
    if (cobranca) return { para: v.email, email: emailDaCobranca({ ...d, texto: r.texto ?? '', vale: v.vale }) };
    if (v.tipo === 'outro') return { para: v.email, email: emailDeOutroLink(d) };
    if (v.tipo === 'correcao') return { para: v.email, email: emailDaCorrecao({ ...d, linhas: Number(v.linhas) }) };
    const naOrdem = (L: readonly ParteId[]) => PARTES.filter((p) => L.includes(p));
    const semLigar = partesDe(v.cuida as Cuida, naOrdem(v.semLigar ?? []));
    return { para: v.email, email: emailDoMes({ ...d, partes: partesNaFrase(naOrdem(v.partes)), semLigar: semLigar.length ? partesNaFrase(semLigar) : null }) };
  }

  /** O papel avulso: o link, o lembrete e o aviso de que a loja o cancelou. Só vai a quem ainda recebe, com o contato que valia no dia em que ele foi. */
  private async doPapel(r: DaFila): Promise<Pronto | null> {
    const [v] = linhas(await this.db.execute(sql`
      select v.que, v.para, v.contato_hash as contato, v.nome as "noDia", v.tenant_id::text as "tenantId", to_char(v.ate, 'YYYY-MM-DD') as ate, to_char(v.vale_ate, 'YYYY-MM-DD') as "valeAte", v.vence_em > now() as vale, v.parado_porque as parado, v.criado_em as "mandadoEm",
             p.nome, p.cuida, p.email, right(p.whatsapp, 2) as final, e.nome as empresa,
             exists (select 1 from pacote_avulso a
                      where a.tenant_id = v.tenant_id and a.que = v.que and a.de_id = v.de_id and a.para = v.para and a.pessoa_id is not distinct from v.pessoa_id and a.id <> v.id
                        and a.criado_em <= v.criado_em) as outro
        from pacote_avulso v
        left join pacote_pessoa p on p.id = v.pessoa_id and p.tenant_id = v.tenant_id and p.removida_em is null and p.confirmado_em <= v.criado_em
        join empresa e on e.id = v.tenant_id and e.deleted_at is null
       where v.id = ${r.avulsoId}::uuid and v.tenant_id = ${r.tenantId}::uuid`));
    if (!v) return null;
    let tratamento: string | undefined;
    if (v.para === 'advogado') {
      const a = await lerAdvogado(this.db, r.tenantId);
      if (!a?.email || !a.whatsapp || contatoDoAdvogado(a) !== v.contato) return null;
      Object.assign(v, { nome: a.escritorio ?? v.noDia, email: a.email, final: a.whatsapp.slice(-2) });
      tratamento = v.nome; // pode ser o nome de um escritório: vai inteiro
    } else if (!v.nome || !cuidaDoPapel(v.cuida, v.que)) return null;
    const [url, hoje, mandadoEm] = [urlDoPacote(enderecoDe(r.avulsoId!)), hojeISO(), new Date(v.mandadoEm)];
    if (r.tipo === 'cobranca') {
      if (v.parado === 'desfeito') return { para: v.email, email: emailDoPapelCancelado({ nome: v.nome, tratamento, empresa: v.empresa, hoje, mandadoEm }) };
      return v.parado ? null : { para: v.email, email: emailDoLembrete({ ...v, tratamento, url, hoje, mandadoEm }) };
    }
    return v.parado || !v.vale ? null : { para: v.email, email: emailDoPapel({ ...v, tratamento, url, hoje }) };
  }

  /** Em que pé está cada recado de um contato ou de um envio, para a tela. */
  async situacoes(ex: Executor, tenantId: string, de: 'contato_id' | 'envio_id', ids: readonly string[]): Promise<RecadoGuardado[]> {
    if (!ids.length) return [];
    const coluna = sql.raw(de);
    const r = linhas(await ex.execute(sql`
      select id::text as id, ${coluna}::text as de, tipo, canal, pessoa_id::text as "pessoaId", situacao, erro as porque, criado_em as em from pacote_recado
       where tenant_id = ${tenantId}::uuid and ${coluna} = any(${listaPg(ids)}::uuid[]) order by criado_em, id`));
    return r.map((x) => ({ ...x, em: new Date(x.em) }));
  }
}

/** O que cada um recebe todo mês, para o convite: as partes que só existem em dezembro ficam de fora. */
const PARTES_DE_TODO_MES = PARTES.filter((p) => !['bebida', 'estoque', 'areceber', 'jornada'].includes(p));

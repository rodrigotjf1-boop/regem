import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { noPeriodoDeDias } from '../../common/fuso-sql';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { conflito, exigirPresidente, linhas, mudou, naoAchei, quemFaz, recusa, type Executor, type QuemFaz } from '../governo/governo.comum';
import { CobrarDto, MandarDto, OutroLinkDto } from './dto/pacote.dto';
import { lerAjustes } from './pacote-ajustes.service';
import { PacoteComparacaoService, type Refeitos } from './pacote-comparacao.service';
import { PacoteMesService } from './pacote-mes.service';
import { fraseDoRecado, PacotePessoasService, type PessoaNaTela } from './pacote-pessoas.service';
import { PacotePinService } from './pacote-pin.service';
import { PacoteRecadosService } from './pacote-recados.service';
import { partesNaFrase, quantasFaltam } from './pacote.composicao';
import { anotar, auditar, exigirDisponivel, naVezDaEmpresa, O_REGEM, origemDe } from './pacote.comum';
import { asQueVao, conferidas, conferirOEnviar, semQuemRecebaEmPalavras, versaoDoMes } from './pacote.envio';
import {
  gravarArquivos, gravarLeitura, gravarRetratos, gravarSoma, historicoDe, lerArquivos, lerMes, lerMeses, mesPara, resumosDasPartes, soEstasPartes, type MesGuardado,
} from './pacote.guardado';
import { mandarLink } from './pacote.links';
import { cobradaNoDia, cobrancaPara, fraseDoQueSaiu, mudouDepoisDoEnvio, naoCobra, type LinkMandado, type NaoCobra } from './pacote.mandado';
import { PARTES, partesDe, partesDoMes, type ParteId } from './pacote.partes';
import { partesDoLink, quemRecebeu, type Envio, type PartesDoLink, type QuemRecebeu } from './pacote.recebimento';
import { retratar } from './pacote.retrato';
import { comMaiuscula, daPessoa, mesEscrito, quandoFoi, soONome } from './pacote.textos';

// O ENVIO (PC-5 a PC-7): o mês vira um link para cada pessoa do escritório, com as partes que ela cuida. Quem manda é o presidente, com o PIN de aprovação.
//
//  • O que vai é o que a tela mostrou: na hora de mandar, o mês é lido de novo e, se uma linha mudou, a tela mostra o de agora e nada sai.
//  • O retrato, os arquivos, os links e os e-mails da fila entram numa transação só; a rede fica para depois dela (V167).
//  • O mesmo toque duas vezes manda um, e a repetição responde o que a primeira fez, lido do banco (V149).
//  • Depois do envio, "mandar outro" e "cobrar" fazem parte do que já foi aprovado. O PIN volta quando alguém vai receber uma parte que ainda não recebeu.

/** `links`: a quem foi. `recado`: por que o e-mail ainda não saiu; nulo, saiu. */
export type Mandado = { mes: string; frase: string; links: LinkMandado[] };

/** A cobrança de uma pessoa. `recado`: por que o e-mail ainda não saiu; nulo, saiu. */
export type Cobrada = { mes: string; frase: string; recado: string | null };

/** A mesma pessoa não recebe mais do que isto num dia: a caixa dela não é lugar de teste. */
const LINKS_POR_DIA = 5;
const asMesmas = (a: readonly string[], b: readonly string[]): boolean => [...new Set(a)].sort().join() === [...new Set(b)].sort().join();
export const chaveUsada = () => conflito('Este toque já foi usado para outra coisa. Abra de novo e repita.', 'CHAVE_USADA');

@Injectable()
export class PacoteEnvioService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly mes: PacoteMesService,
    private readonly comparacao: PacoteComparacaoService,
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
    return this.mandarOMes(u, mesPedido, d, async (primeiro, quantas) => {
      if (primeiro) conferirOEnviar(d.confirmacao, quantas);
      await this.pin.conferir(u, 'envio', d.pin);
    });
  }

  /** O mesmo envio, pela conversa com o Mister: o PIN já foi conferido na página dele (V125). O primeiro da empresa não sai por aqui, porque a confirmação dele é na tela. */
  async mandarAutorizado(u: AuthUser, mesPedido: string, d: { chave: string; versao: string }): Promise<Mandado> {
    exigirDisponivel();
    exigirPresidente(u);
    return this.mandarOMes(u, mesPedido, d, async (primeiro) => {
      if (primeiro) throw conflito('O primeiro envio da empresa é na tela, onde você confere quem recebe e digita a confirmação.', 'PRIMEIRO_ENVIO');
    });
  }

  /** `autorizar`: chamado depois de tudo o que pode impedir, e antes de gravar. */
  private async mandarOMes(u: AuthUser, mesPedido: string, d: { chave: string; versao: string }, autorizar: (primeiro: boolean, quantas: number) => Promise<void>): Promise<Mandado> {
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
    await autorizar(!meses.some((m) => m.mandadoEm), saem.length);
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
    return this.oQueSaiu(tenantId, { id: feito.mesId!, mes, chave: d.chave }, d.chave);
  }

  /**
   * "Mandar outro" (PC-4): o link novo de uma pessoa, com o que ela cuida hoje. O anterior para, e os arquivos são os do dia do envio; os da equipe, que já se
   * apagaram, saem de novo se nada mudou neles. A parte que ainda não tinha ido a ninguém é lida e guardada agora: o que estava guardado dela nunca saiu daqui.
   */
  async outroLink(u: AuthUser, mesPedido: string, corpo: unknown): Promise<Mandado> {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(OutroLinkDto, corpo);
    const { tenantId } = u;
    const m = await this.oMandado(tenantId, mesPedido);
    if (await this.jaSaiu(this.db, tenantId, m, d)) return this.oQueSaiu(tenantId, m, d.chave);

    const pessoa = (await this.pessoas.lista(tenantId)).find((p) => p.id === d.pessoaId);
    if (!pessoa) throw naoAchei('Esta pessoa não está na lista de quem recebe.', 'PESSOA_NAO_ENCONTRADA');
    if (!conferidas([pessoa]).length) throw conflito(`${soONome(pessoa.nome)} ainda não confirmou o contato.`, 'CONTATO_NAO_CONFERIDO');
    const { link, tinha } = await this.paraOutro(this.db, tenantId, m.id, pessoa);
    if (!asMesmas(link.partes, d.partes)) throw mudou(await this.mes.ver(u, null, { mes: m.mes }));
    await this.pessoas.exigirCanais(tenantId);
    await this.cabeOutro(this.db, tenantId, pessoa);
    const jaForam = link.partes.filter((p) => !link.nunca.includes(p));
    const refeitos = await this.refazerOsApagados(u, m, jaForam);
    if (link.novas.length) await this.pin.conferir(u, 'envio', d.pin ?? '');
    const agora = link.nunca.length ? await this.lerAgora(tenantId, m.mes, link.nunca) : null;

    const quem = quemFaz(u);
    const feito = await naVezDaEmpresa(this.db, tenantId, async (tx) => {
      if (await this.jaSaiu(tx, tenantId, m, d)) return {};
      // Enquanto esta esperava a vez, podem ter mudado o contato, o que a pessoa cuida ou o que já foi a alguém.
      const nesta = await this.paraOutro(tx, tenantId, m.id, pessoa);
      if (!(await aMesma(tx, tenantId, pessoa)) || JSON.stringify(nesta.link) !== JSON.stringify(link)) return { mudou: true };
      // Uma correção no meio do caminho já refez os arquivos com o que mudou, e a rotina pode ter acabado de apagar os que ainda estavam aqui.
      const osMesmos = asMesmas(await this.comparacao.apagadas(tx, tenantId, m.id, jaForam), refeitos?.apagadas ?? []);
      if (!osMesmos || (refeitos && (await lerMes(tx, tenantId, m.mes, true))?.versao !== m.versao)) return { mudou: true };
      await this.cabeOutro(tx, tenantId, pessoa);
      if (refeitos?.partes.length) await gravarArquivos(tx, tenantId, m.id, refeitos.partes, refeitos.arquivos);
      if (agora) {
        await gravarRetratos(tx, tenantId, m.id, agora.compostas.map((c) => retratar(c, agora.lido, c.ligada)), agora.lido.lidoEm);
        await gravarArquivos(tx, tenantId, m.id, link.nunca, agora.arquivos);
        if (agora.soma) await gravarSoma(tx, tenantId, m.id, agora.soma);
      }
      const { validade } = await lerAjustes(tx, tenantId);
      const partes = link.partes.filter((p) => agora?.compostas.find((c) => c.id === p)?.ligada !== false);
      const recado = await mandarLink(tx, this.recados, { tenantId, mesId: m.id, pessoa, tipo: tinha ? 'outro' : 'mes', partes, validade, chave: d.chave, quem });
      await anotar(tx, tenantId, quem, { acao: 'outro_link', mesId: m.id, pessoaId: pessoa.id, detalhe: { partes: partes.length, novas: link.novas.length, valeDias: validade } });
      return { recado };
    });
    if (feito.mudou) throw mudou(await this.mes.ver(u, null, { mes: m.mes }));
    if (feito.recado) {
      await this.recados.levarJa([feito.recado]);
      await auditar(this.auditoria, tenantId, quem, 'link', m.id, { mes: m.mes }, origemDe(u));
    }
    return this.oQueSaiu(tenantId, m, d.chave);
  }

  // ─── A cobrança do recibo (PC-10) ─────────────────────────────────────────────────────────────────────────

  /** "Cobrar": o recibo que falta, por e-mail, uma vez por dia. Já faz parte do envio que o presidente aprovou, e não pede o PIN. */
  async cobrar(u: AuthUser, mesPedido: string, corpo: unknown): Promise<Cobrada> {
    exigirDisponivel();
    exigirPresidente(u);
    const d = lerPelaPorta(CobrarDto, corpo);
    const texto = daPessoa(d.texto, 600);
    if (!texto) throw recusa('Escreva a mensagem.', 'SEM_TEXTO');
    const { tenantId } = u;
    const m = await this.oMandado(tenantId, mesPedido);
    await this.pessoas.exigirCanais(tenantId);

    const quem = quemFaz(u);
    const chave = `cobranca:mao:${d.chave}`;
    const feito = await naVezDaEmpresa(this.db, tenantId, async (tx) => {
      const [ja] = linhas(await tx.execute(sql`
        select r.id::text as id, r.pessoa_id::text as "pessoaId", r.envio_id::text as "envioId", r.texto, v.mes_id::text as mes
          from pacote_recado r join pacote_envio v on v.id = r.envio_id where r.tenant_id = ${tenantId}::uuid and r.chave = ${chave}`));
      if (ja) {
        if (ja.mes !== m.id || ja.pessoaId !== d.pessoaId || ja.texto !== texto) throw chaveUsada();
        return { recado: ja.id as string, envioId: ja.envioId as string, nova: false };
      }
      const r = await this.quemSeCobra(tx, tenantId, m.id, d.pessoaId);
      if (!r) throw naoAchei('O pacote deste mês não foi a esta pessoa.', 'PESSOA_NAO_ENCONTRADA');
      if (r.nao) throw conflito(r.nao.frase, r.nao.code);
      return { recado: await this.porACobranca(tx, tenantId, m.id, r.q, { quem, texto, chave }), envioId: r.q.envio.id, nova: true };
    });
    await this.recados.levarJa([feito.recado]);
    if (feito.nova) await auditar(this.auditoria, tenantId, quem, 'cobranca', m.id, { mes: m.mes }, origemDe(u));
    const r = (await this.recados.situacoes(this.db, tenantId, 'envio_id', [feito.envioId])).find((x) => x.id === feito.recado)!;
    const [p] = linhas(await this.db.execute(sql`select nome from pacote_pessoa where id = ${d.pessoaId}::uuid and tenant_id = ${tenantId}::uuid`));
    const recado = fraseDoRecado(r);
    return { mes: m.mes, frase: fraseDoQueSaiu(`Cobrança mandada a ${soONome(p.nome)}.`, [{ pessoaId: d.pessoaId, nome: p.nome, recado }]), recado };
  }

  /** A do dia certo, pela rotina: `dias` depois deste link. Falso: enquanto ela esperava a vez, deixou de ser preciso. */
  async cobrarNoDia(tenantId: string, c: { mesId: string; mes: string; pessoaId: string; envioId: string; dias: number }): Promise<boolean> {
    const recado = await naVezDaEmpresa(this.db, tenantId, async (tx) => {
      const r = await this.quemSeCobra(tx, tenantId, c.mesId, c.pessoaId);
      if (!r || r.nao || r.q.envio.id !== c.envioId) return null;
      return this.porACobranca(tx, tenantId, c.mesId, r.q, { quem: O_REGEM, texto: cobrancaPara(r.q, c.mes), chave: `cobranca:${c.envioId}:${c.dias}` });
    });
    if (recado) await this.recados.levarJa([recado]);
    return !!recado;
  }

  /** Em que pé esta pessoa está agora, e por que não se cobra dela. Nulo: o pacote deste mês não foi a ela. */
  private async quemSeCobra(tx: Executor, tenantId: string, mesId: string, pessoaId: string): Promise<{ q: QuemRecebeu; nao: NaoCobra | null } | null> {
    const h = (await historicoDe(tx, tenantId, [mesId])).get(mesId)!;
    const q = quemRecebeu(h).find((x) => x.id === pessoaId);
    if (!q) return null;
    const recados = await this.recados.situacoes(tx, tenantId, 'envio_id', h.envios.map((e) => e.id));
    return { q, nao: naoCobra(q, { conferida: await aMesma(tx, tenantId, { id: q.id }), cobradaHoje: cobradaNoDia(recados, q.id, hojeISO()) }) };
  }

  private async porACobranca(tx: Executor, tenantId: string, mesId: string, q: QuemRecebeu, c: { quem: QuemFaz; texto: string; chave: string }): Promise<string> {
    const recado = await this.recados.porNaFila(tx, tenantId, { canal: 'email', tipo: 'cobranca', pessoaId: q.id, envioId: q.envio.id, texto: c.texto, chave: c.chave });
    await anotar(tx, tenantId, c.quem, { acao: 'cobrada', mesId, pessoaId: q.id, detalhe: { de: q.espera } });
    return recado;
  }

  // ─── As conferências ───────────────────────────────────────────────────────────────────────────────────────────────────

  /** O mês que já foi. Antes do envio não há link para trocar, recibo para cobrar nem correção para mandar. */
  async oMandado(tenantId: string, pedido: string): Promise<MesGuardado> {
    const { mes, guardado } = await this.mes.oMes(tenantId, pedido);
    if (!guardado?.mandadoEm) throw conflito(`${comMaiuscula(mesEscrito(mes))} ainda não foi mandado.`, 'AINDA_NAO_FOI');
    return guardado;
  }

  /** Este toque já mandou um link? A mesma chave para outra pessoa, ou com outras partes, não é o mesmo toque. */
  private async jaSaiu(ex: Executor, tenantId: string, m: MesGuardado, d: OutroLinkDto): Promise<boolean> {
    const [foi] = linhas(await ex.execute(sql`
      select v.pessoa_id::text as "pessoaId", v.partes, exists (select 1 from pacote_correcao c where c.mes_id = v.mes_id and c.tenant_id = v.tenant_id and c.chave = v.chave) as correcao
        from pacote_envio v where v.mes_id = ${m.id}::uuid and v.tenant_id = ${tenantId}::uuid and v.chave = ${d.chave}::uuid`));
    if (!foi) return false;
    // A parte que deixou de ter de onde sair no meio do caminho pode ter ficado de fora do que foi.
    if (m.chave === d.chave || foi.correcao || foi.pessoaId !== d.pessoaId || !(foi.partes as ParteId[]).every((p) => d.partes.includes(p))) throw chaveUsada();
    return true;
  }

  /** Os arquivos da equipe se apagam quando os links vencem. Com diferença desde o envio, eles só voltam pela correção: por aqui, a mudança entraria calada. */
  private async refazerOsApagados(u: AuthUser, m: MesGuardado, partes: readonly ParteId[]): Promise<(Refeitos & { apagadas: ParteId[] }) | null> {
    const { tenantId } = u;
    const apagadas = await this.comparacao.apagadas(this.db, tenantId, m.id, partes);
    if (!apagadas.length) return null;
    const c = await this.comparacao.comparar(tenantId, m, { partes: apagadas, comArquivos: true });
    const mudaram = c.partes.filter((p) => p.mudancas.length).map((p) => p.id);
    if (mudaram.length) {
      await this.comparacao.gravar(tenantId, c);
      throw conflito(`${mudouDepoisDoEnvio(mudaram)}. Mande a correção antes, com o antes e o depois.`, 'MUDOU_DEPOIS', { agora: await this.mes.ver(u, null, { mes: m.mes }) });
    }
    return { ...(await this.comparacao.refazer(c, apagadas)), apagadas };
  }

  private async paraOutro(ex: Executor, tenantId: string, mesId: string, pessoa: PessoaNaTela): Promise<{ link: PartesDoLink; tinha: boolean }> {
    const h = (await historicoDe(ex, tenantId, [mesId])).get(mesId)!;
    const ligadas = (await resumosDasPartes(ex, tenantId, mesId)).filter((r) => r.ligada).map((r) => r.parte);
    return { link: partesDoLink(h, ligadas, pessoa), tinha: h.envios.some((e) => e.pessoaId === pessoa.id) };
  }

  private async cabeOutro(ex: Executor, tenantId: string, pessoa: PessoaNaTela): Promise<void> {
    const hoje = hojeISO();
    const [{ n }] = linhas(await ex.execute(sql`
      select count(*)::int as n from pacote_envio where tenant_id = ${tenantId}::uuid and pessoa_id = ${pessoa.id}::uuid and ${noPeriodoDeDias(sql`criado_em`, hoje, hoje)}`));
    if (Number(n) >= LINKS_POR_DIA) throw conflito(`Já foram ${LINKS_POR_DIA} links a ${soONome(pessoa.nome)} hoje. Mande outro amanhã.`, 'MUITOS_LINKS');
  }

  /** As partes que vão ao escritório pela primeira vez, como estão agora, com os arquivos prontos para guardar. */
  private async lerAgora(tenantId: string, mes: string, partes: readonly ParteId[]) {
    const vivo = await this.mes.aoVivo({ tenantId, mes, partes, comArquivos: true });
    return { ...vivo, arquivos: await this.mes.escrever(vivo.lido, vivo.compostas.filter((c) => c.ligada)) };
  }

  // ─── A resposta ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** O mês já foi: ao mesmo toque, a resposta do primeiro; a outro, quando foi e por quem. */
  private async jaFoi(tenantId: string, m: MesGuardado, chave: string): Promise<Mandado> {
    if (m.chave === chave) return this.oQueSaiu(tenantId, m, chave);
    const quando = quandoFoi(m.mandadoEm!, hojeISO());
    throw conflito(`${comMaiuscula(mesEscrito(m.mes))} já foi mandado em ${quando}${m.mandadoPor ? `, por ${m.mandadoPor}` : ''}.`, 'JA_MANDADO', { em: m.mandadoEm!.toISOString(), por: m.mandadoPor });
  }

  /** Os links de um toque e em que pé está o e-mail de cada um. `saiu`: a frase de quando todos foram, quando ela não é a do envio nem a do link de uma pessoa. */
  async oQueSaiu(tenantId: string, m: Pick<MesGuardado, 'id' | 'mes' | 'chave'>, chave: string, saiu?: string): Promise<Mandado> {
    const envios = linhas(await this.db.execute(sql`
      select x.id::text as id, x.pessoa_id::text as "pessoaId", x.tipo, x.partes, x.vence_em > now() as vale, p.nome
        from pacote_envio x join pacote_pessoa p on p.id = x.pessoa_id and p.tenant_id = x.tenant_id
       where x.mes_id = ${m.id}::uuid and x.tenant_id = ${tenantId}::uuid and x.chave = ${chave}::uuid order by x.criado_em, x.id`));
    const recados = (await this.recados.situacoes(this.db, tenantId, 'envio_id', envios.map((e) => e.id))).filter((r) => r.tipo === 'link');
    const links = envios.map(({ id, pessoaId, nome }): LinkMandado => {
      const r = recados.find((x) => x.de === id);
      return { pessoaId, nome, recado: r ? fraseDoRecado(r) : null };
    });
    const foi = saiu ?? (m.chave === chave ? 'Mandado. Esta tela mostra quando cada um confirmar.' : FOI_A_UM[envios[0].tipo as 'mes' | 'outro'](soONome(envios[0].nome)));
    // Com o link valendo, nenhum arquivo se apaga: o que falta aqui já faltava, e não deu para refazer.
    const semArquivo = await this.comparacao.apagadas(this.db, tenantId, m.id, PARTES.filter((p) => envios.some((e) => e.vale && e.partes.includes(p))));
    const falta = semArquivo.length ? ` O arquivo se apagou, e agora não deu para fazer de novo: ${partesNaFrase(semArquivo)}.` : '';
    return { mes: m.mes, frase: fraseDoQueSaiu(foi, links) + falta, links };
  }
}

const FOI_A_UM: Readonly<Record<Exclude<Envio['tipo'], 'correcao'>, (nome: string) => string>> = {
  mes: (nome) => `Mandado a ${nome}.`, outro: (nome) => `Link novo mandado a ${nome}. O anterior não abre mais.`,
};

/** Esta pessoa está na lista, com o contato conferido e, se a tela disse a versão, como a tela a mostrou. */
export async function aMesma(tx: Executor, tenantId: string, p: { id: string; versao?: number }): Promise<boolean> {
  const [r] = linhas(await tx.execute(sql`
    select versao from pacote_pessoa where id = ${p.id}::uuid and tenant_id = ${tenantId}::uuid and removida_em is null and confirmado_em is not null`));
  return !!r && (p.versao === undefined || Number(r.versao) === p.versao);
}

/** Quem recebe e os ajustes ainda são os da conta que a tela mostrou. Na vez da empresa, ninguém mais mexe neles. */
async function osMesmos(tx: Executor, tenantId: string, vao: readonly PessoaNaTela[], versaoDosAjustes: number): Promise<boolean> {
  const agora = linhas(await tx.execute(sql`select id::text as id, versao from pacote_pessoa where tenant_id = ${tenantId}::uuid and removida_em is null and confirmado_em is not null`));
  const marca = (L: readonly { id: string; versao: unknown }[]): string => L.map((p) => `${p.id}:${Number(p.versao)}`).sort().join();
  return marca(agora as PessoaNaTela[]) === marca(vao) && (await lerAjustes(tx, tenantId)).versao === versaoDosAjustes;
}

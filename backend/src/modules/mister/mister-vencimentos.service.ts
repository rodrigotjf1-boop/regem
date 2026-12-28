import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import type { AuthUser } from '../../auth/auth-user';
import { dataNoFuso } from '../../common/data';
import { fiscalizacaoLigada } from '../../common/fiscalizacao-ligada';
import { uuidDeChave } from '../../common/id-deterministico';
import { mimeDoPapel, nomeDoArquivoDoPapel, sha256 } from '../vencimentos/arquivo-do-papel';
import { ajustesDoLeitor } from '../vencimentos/leitor/ajustes-do-leitor';
import { CaixaDoPresidenteService } from '../vencimentos/leitor/caixa.service';
import { encerramentoNaTela, sqlEncerramento } from '../vencimentos/leitor/encerramento';
import { leitorLigado, semPapelNovo } from '../vencimentos/leitor/leitor.regras';
import { VencimentoLeituraService } from '../vencimentos/vencimento-leitura.service';
import { VencimentosService } from '../vencimentos/vencimentos.service';
import { dataNaTela, ehReservada, tipoDePapel } from '../vencimentos/vencimentos.regras';
import { enderecoDoApp } from './link-de-conferencia';
import {
  NOTA_DO_PAPEL_RESERVADO,
  PRAZO_DO_PAPEL_LIDO_MIN,
  PREFIXO_DO_VENCIMENTO,
  TEXTOS_DO_VENCIMENTO,
  type PapelDaFoto,
  type ParametrosDoPapel,
  datasDitas,
  lerBotaoDoVencimento,
  mesmoPapelJaGuardado,
  notaDoPapelJaGuardado,
  notaDoPapelLido,
  notaDoPapelMandado,
  notaDoPapelNaoLido,
  numerosDitos,
  resumoDoPapel,
  soOPapel,
} from './mister-acoes-vencimentos';
import { MisterEntradaService, QuemMandou, QuemTocou } from './mister-entrada.service';
import { EscopoDoMister, MisterFerramentasService } from './mister-ferramentas.service';
import { lerPapelNaConversa } from './mister-leitor';
import { FERRAMENTA_DO_PAPEL } from './mister-leitor-ferramentas';
import { MisterLeitorService } from './mister-leitor.service';
import { MisterNumeroService } from './mister-numero.service';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// VENCIMENTOS PELA CONVERSA (fase V2; protótipo `mockups/regem-vencimentos.html`, "No celular"; VD-1 a VD-9). O Mister
// guarda o papel pela foto, consulta os papéis, marca "Estou resolvendo" e dá baixa com o papel novo — sempre pelo MESMO
// serviço da tela (`VencimentosService`), com a régua do que cada pessoa vê (VD-2) conferida lá, e com a origem "whatsapp".
//  • A foto: o leitor de fotos (`MisterMidiaService`) chama `daFoto`; a leitura do papel é a mesma da tela
//    (`VencimentoLeituraService`). O papel de saúde para tudo (VD-9). O papel lido vira a PROPOSTA `guardar_papel` (botão de
//    quem mandou, 72 horas): nada é guardado antes do "Guardar" (V110). A foto fica no WhatsApp; no "Guardar", o Regem a
//    baixa de novo e confere o resumo dela (sha-256) antes de gravar.
//  • A IA conduz a conversa (o dono, 14/12): recebe o que foi lido como dado e chama `propor_acao` — a correção de data ou de
//    folga só vale com o que a PESSOA disse (V132).
//  • Os botões do aviso do último dia seguro: "Estou resolvendo", "Já renovei" (marca "em andamento" e pede a foto — VD-3:
//    a baixa só com o papel novo) e "Ver o papel" (o link da tela).
//  • Com o leitor de documentos ligado (LD3), a foto do papel é com o `MisterLeitorService`: ele lê, responde e guarda. A proposta é a
//    mesma `guardar_papel`, com o papel em `lido`, e a execução dela passa por lá.

/** A pessoa como o serviço da tela a vê, com a origem da conversa (a auditoria anota "whatsapp"). */
type PessoaDoPapel = AuthUser & { porOnde: 'whatsapp' };

/** O que a foto do papel deu para o leitor de fotos: saúde (ele recusa), a nota para a IA, ou nada (segue como foto comum). */
export type PapelNaFoto = { saude: true } | { nota: string; reservado?: true } | null;

const linhas = (r: any): any[] => r?.rows ?? r ?? [];

@Injectable()
export class MisterVencimentosService implements OnModuleInit {
  private readonly logger = new Logger(MisterVencimentosService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly propostas: MisterPropostasService,
    private readonly numero: MisterNumeroService,
    @Optional() private readonly vencimentos?: VencimentosService,
    @Optional() private readonly leitura?: VencimentoLeituraService,
    @Optional() private readonly entrada?: MisterEntradaService,
    @Optional() private readonly caixa?: CaixaDoPresidenteService,
    @Optional() private readonly leitor?: MisterLeitorService,
  ) {}

  onModuleInit(): void {
    this.entrada?.registrarBotao(PREFIXO_DO_VENCIMENTO, (id, quem) => this.tocou(id, quem));
    this.ferramentas.registrarPapeis((e, loja) => this.papeisParaAConversa(e, loja));
  }

  private pessoa(e: EscopoDoMister): PessoaDoPapel {
    return { tenantId: e.tenantId, colaboradorId: e.colaboradorId, categoria: e.nivel, unidadeId: e.presa ?? null, nome: e.nome ?? null, porOnde: 'whatsapp' } as PessoaDoPapel;
  }

  // ───────────────────────────── a foto ─────────────────────────────

  /**
   * A foto que o leitor do Mister classificou como papel da loja: lê os campos (a mesma leitura da tela), recusa o de saúde,
   * esconde o reservado de quem não é presidente e grava a PROPOSTA de guardar (ou de dar baixa no mesmo papel da loja).
   * Devolve a nota para a pergunta à IA. Nunca lança: o que falha vira "não li" ou nada (a foto segue como foto comum).
   */
  async daFoto(quem: QuemMandou, buffer: Buffer, midiaId: string): Promise<PapelNaFoto> {
    if (!this.vencimentos || !this.leitura) return null;
    try {
      const e = await this.ferramentas.escopoDaTela(quem.tenantId, quem.colaboradorId);
      if (!e || (e.nivel !== 'presidente' && e.nivel !== 'gerente')) return null;
      // O teto das leituras do dia de novo (V129): a foto já gastou uma, e esta é outra.
      const r = await this.leitura.ler({ tenantId: quem.tenantId, unidadeId: quem.unidadeId ?? null }, buffer, { conferirTeto: true });
      if (r.especie === 'saude') return { saude: true };
      if (r.especie === 'outro') return null;
      if (r.especie === 'sem_leitura') return { nota: notaDoPapelNaoLido(r.motivo) };
      const user = this.pessoa(e);
      if (e.nivel !== 'presidente' && ehReservada(tipoDePapel(r.tipo)?.categoria)) return { nota: await this.aoPresidente(user, e, r.tipo, buffer), reservado: true };
      const loja = await this.lojaDoPapel(user, e, null, r.tipo);
      if ('fora' in loja) return null;
      const existente = loja.lojaId && r.tipo !== 'outro' ? await this.papelDoTipo(user, e, loja.lojaId, r.tipo) : null;
      const p: PapelDaFoto = {
        midiaId,
        hash: sha256(buffer),
        tipo: r.tipo,
        numero: r.numero,
        orgao: r.orgao,
        venceEm: r.venceEm,
        dataEscrita: r.dataEscrita,
        ondeLeu: r.ondeLeu,
        lojaId: loja.lojaId,
        loja: loja.loja,
        folgaDias: existente ? existente.folgaDias : loja.folgaDias,
        papelId: existente?.id ?? null,
        papelNome: existente?.nome ?? null,
        papelVenceEm: existente?.venceEm ?? null,
        papelFolga: existente?.folgaDias ?? null,
      };
      if (mesmoPapelJaGuardado(p)) return { nota: notaDoPapelJaGuardado(p) };
      await this.propostas.gravarDaConversa(
        e.tenantId,
        null,
        this.chaveDaFoto(e, midiaId),
        'guardar_papel',
        'botao',
        { acao: 'guardar_papel', colaboradorId: e.colaboradorId, nivel: e.nivel, ...p, resumoDaAcao: resumoDoPapel(p) },
        PRAZO_DO_PAPEL_LIDO_MIN,
      );
      return { nota: notaDoPapelLido(p, loja.folgaDias) };
    } catch (err: any) {
      this.logger.error(`o papel da foto não foi lido para Vencimentos — ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      return null;
    }
  }

  /**
   * LD-5: com o leitor de documentos ligado, o papel reservado que o gerente fotografou vai para a caixa do presidente, a mesma
   * da tela, e ele recebe só "mandado". O que não dá (o ajuste desligado, a loja que falta dizer, a caixa cheia) volta à nota de
   * sempre, com o motivo no log: o papel nunca segue como foto comum, que levaria o texto dele à conversa.
   */
  private async aoPresidente(user: PessoaDoPapel, e: EscopoDoMister, tipo: string, buffer: Buffer): Promise<string> {
    if (!leitorLigado() || !this.caixa) return NOTA_DO_PAPEL_RESERVADO;
    try {
      const mime = mimeDoPapel(buffer);
      const { gerenteManda } = await ajustesDoLeitor(this.db, e.tenantId);
      const loja = await this.lojaDoPapel(user, e, null, tipo);
      if (!mime || !gerenteManda || 'fora' in loja || !loja.lojaId) return NOTA_DO_PAPEL_RESERVADO;
      const arquivo = { bytes: buffer, mime, nome: nomeDoArquivoDoPapel('papel-pelo-mister', mime), hash: sha256(buffer) };
      const { repetido } = await this.caixa.guardarNaCaixa(user, loja.lojaId, arquivo, tipo, 'whatsapp');
      return notaDoPapelMandado(repetido);
    } catch (err: any) {
      this.logger.warn(`o papel do gerente não foi para a caixa do presidente — ${String(err?.response?.code ?? err?.message ?? err).slice(0, 200)}`);
      return NOTA_DO_PAPEL_RESERVADO;
    }
  }

  /** O "aviso" da proposta da foto: o mesmo id que `propor_acao` usa para a ação e o alvo (`foto:<mídia>`, sem loja). */
  private chaveDaFoto(e: { tenantId: string; colaboradorId: string }, midiaId: string): string {
    return uuidDeChave('mister:acao:', e.tenantId, ':', e.colaboradorId, ':', 'guardar_papel', ':', `foto:${midiaId}:empresa`);
  }

  /** A loja do papel pela régua da tela (`lojaDaEscrita`): a dita, a do gerente, a única — ou `null` (perguntar). */
  private async lojaDoPapel(
    user: PessoaDoPapel,
    e: EscopoDoMister,
    lojaId: string | null,
    tipo: string,
  ): Promise<{ lojaId: string | null; loja: string | null; folgaDias: number | null } | { fora: true }> {
    try {
      const r = await this.vencimentos!.lojaEFolga(user, e.presa ?? null, lojaId, tipo);
      return { lojaId: r.lojaId, loja: r.loja, folgaDias: r.folgaDias };
    } catch (err: any) {
      const code = err?.response?.code;
      if (code === 'VENCIMENTO_ESCOLHA_A_LOJA') return { lojaId: null, loja: null, folgaDias: tipoDePapel(tipo)?.folga ?? null };
      if (code === 'VENCIMENTO_LOJA') return { fora: true };
      throw err;
    }
  }

  /** O papel deste tipo já guardado na loja (o "Guardar" vira a baixa dele), pela régua da tela (VD-2). */
  private papelDoTipo(user: PessoaDoPapel, e: EscopoDoMister, lojaId: string, tipo: string) {
    return this.vencimentos!.guardadoDoTipo(user, e.presa ?? null, lojaId, tipo);
  }

  // ───────────────────────────── propor (pela porta `propor_acao`) ─────────────────────────────

  /**
   * A conferência das duas ações, sem gravar nada. `guardar_papel`: a foto lida mais recente desta pessoa (72 horas), com a
   * correção que ela DISSE (a data e a folga conferidas contra a fala — V132) e a loja da conversa. `papel_resolvendo`: o
   * papel pelo nome, entre os que esta pessoa vê.
   */
  async preparar(
    e: EscopoDoMister,
    c: ParametrosDoPapel,
    loja: { atual: string | null; nome: string },
    falas: string[],
  ): Promise<{ unidadeId: string | null; parametros: Record<string, unknown>; resumo: string; alvo: string } | { erro: string }> {
    if (!this.vencimentos) return { erro: 'Os vencimentos ainda não estão disponíveis neste servidor.' };
    const user = this.pessoa(e);
    if (c.acao === 'papel_resolvendo') {
      const r: any = await this.vencimentos.listar(user, e.presa ?? null, { busca: c.papel, limite: 20, ...(loja.atual ? { unidadeId: loja.atual } : {}) });
      const achados = (r.itens as any[]).filter((i) => i.situacao !== 'faltando' && i.venceEm);
      if (!achados.length) return { erro: `Não achei "${c.papel}" entre os papéis que esta pessoa vê em Vencimentos. Pergunte o nome como está na lista.` };
      if (achados.length > 1) return { erro: `Há mais de um papel com esse nome: ${achados.slice(0, 5).map((i) => `${i.nome} (${i.loja})`).join('; ')}. Pergunte qual.` };
      const x = achados[0];
      if (x.emAndamento) return { erro: `${x.nome} (${x.loja}) já está em andamento. Nada a marcar.` };
      return {
        unidadeId: x.unidadeId,
        parametros: { papelId: x.id, nome: x.nome, loja: x.loja },
        resumo: `Marcar "${x.nome}" da ${x.loja} como em andamento ("Estou resolvendo"). Vence em ${dataNaTela(x.venceEm)}.`,
        alvo: `papel:${x.id}`,
      };
    }
    const [lida] = linhas(
      await this.db.execute(sql`
        select parametros, situacao from mister_proposta
         where tenant_id = ${e.tenantId}::uuid and procedimento = 'guardar_papel'
           and parametros ->> 'colaboradorId' = ${e.colaboradorId}
           and criada_em > clock_timestamp() - make_interval(mins => ${PRAZO_DO_PAPEL_LIDO_MIN}::int)
           and resultado is distinct from 'substituída por um pedido novo'
         order by criada_em desc, id desc limit 1`),
    );
    if (!lida) return { erro: 'Não tenho papel lido para guardar nas últimas 72 horas: peça a foto do papel.' };
    if (lida.situacao === 'feita') return { erro: 'Esse papel já foi guardado. Para outro, peça a foto dele.' };
    if (lida.situacao === 'autorizada' || lida.situacao === 'executando') return { erro: 'Esse papel está sendo guardado agora; o resultado chega na conversa.' };
    if (lerPapelNaConversa(lida.parametros)) return { erro: `Esse papel já tem o cartão com os botões na conversa. Para mandar o cartão de novo, corrigir um campo ou dizer a loja, use ${FERRAMENTA_DO_PAPEL}.` };
    const ant = soOPapel(lida.parametros ?? {});
    // A data e a folga que já estão na proposta não são correção (a IA repetiu o que leu).
    const novaData = c.venceEm && c.venceEm !== ant.venceEm ? c.venceEm : null;
    const novaFolga = c.folgaDias !== null && c.folgaDias !== ant.folgaDias ? c.folgaDias : null;
    // A correção só com o que a pessoa disse (V132): a data e a folga escritas por ela nesta conversa.
    if (novaData && !datasDitas(falas).has(novaData)) return { erro: 'A data nova tem de ser a que a pessoa escreveu (dia, mês e ano). Pergunte a data a ela.' };
    if (novaFolga !== null && !numerosDitos(falas).has(novaFolga)) return { erro: 'A folga nova tem de ser a que a pessoa disse (quantos dias antes). Pergunte a ela.' };
    const venceEm = c.semData ? null : (novaData ?? ant.venceEm);
    // A loja: a da conversa (dita), senão a que a foto achou.
    const ondeAntes = ant.lojaId;
    let p: PapelDaFoto = { ...ant, venceEm, dataEscrita: venceEm === ant.venceEm ? ant.dataEscrita : null, ondeLeu: venceEm === ant.venceEm ? ant.ondeLeu : null };
    if (loja.atual && loja.atual !== ondeAntes) {
      const l = await this.lojaDoPapel(user, e, loja.atual, p.tipo);
      if ('fora' in l || !l.lojaId) return { erro: 'Esta pessoa não guarda papel nessa loja.' };
      const existente = p.tipo !== 'outro' ? await this.papelDoTipo(user, e, l.lojaId, p.tipo) : null;
      p = {
        ...p,
        lojaId: l.lojaId,
        loja: l.loja,
        folgaDias: existente ? existente.folgaDias : l.folgaDias,
        papelId: existente?.id ?? null,
        papelNome: existente?.nome ?? null,
        papelVenceEm: existente?.venceEm ?? null,
        papelFolga: existente?.folgaDias ?? null,
      };
    }
    if (!p.lojaId) return { erro: 'A empresa tem mais de uma loja: pergunte de qual loja é o papel e proponha de novo com a loja.' };
    if (novaFolga !== null) {
      if (p.papelId) return { erro: 'Na baixa de um papel que a loja já tem, a folga é a dele (muda na tela de Vencimentos).' };
      p.folgaDias = novaFolga;
    }
    if (p.papelId && !p.venceEm) return { erro: 'A loja já tem este papel com data: para dar baixa, falta a data do papel novo. Pergunte a ela.' };
    if (mesmoPapelJaGuardado(p)) return { erro: `A ${p.loja} já tem este papel guardado, que vence em ${dataNaTela(p.papelVenceEm!)}: com essa data, não há baixa a dar. Nada foi guardado.` };
    return { unidadeId: null, parametros: { ...p }, resumo: resumoDoPapel(p), alvo: `foto:${p.midiaId}` };
  }

  // ───────────────────────────── fazer (depois do "Guardar") ─────────────────────────────

  /** A execução depois do toque de quem pediu: pelo serviço da tela, com o efeito conferido no banco antes do "feito". */
  async executar(p: { id: string; tenantId: string; procedimento: string; parametros: any }, e: EscopoDoMister): Promise<{ feita: boolean; texto: string }> {
    if (!this.vencimentos) return { feita: false, texto: 'os vencimentos não estão disponíveis agora. Nada foi feito.' };
    if (p.procedimento === 'guardar_papel' && p.parametros?.lido) return this.leitor ? this.leitor.executar(p, e) : { feita: false, texto: 'a leitura de papéis não está disponível agora. Nada foi guardado.' };
    const user = this.pessoa(e);
    const unidade = e.presa ?? null;
    const par = p.parametros ?? {};
    const motivo = (err: any) => {
      const m = String(err?.response?.message ?? err?.message ?? 'o serviço recusou').replace(/[.\s]+$/, '').slice(0, 240);
      return m.charAt(0).toLowerCase() + m.slice(1);
    };
    try {
      if (p.procedimento === 'papel_resolvendo') {
        const r: any = await this.vencimentos.resolvendo(user, unidade, String(par.papelId ?? ''), {});
        return { feita: true, texto: r.jaEstava ? `${par.nome} da ${par.loja} já estava em andamento.` : `${par.nome} da ${par.loja} está em andamento ("Estou resolvendo").` };
      }
      if (!par.lojaId) return { feita: false, texto: 'faltou dizer de que loja é o papel. Nada foi guardado.' };
      if (e.nivel !== 'presidente' && ehReservada(tipoDePapel(par.tipo)?.categoria)) return { feita: false, texto: 'esse papel fica só com o presidente e o C&O. Nada foi guardado.' };
      const arq = await this.fotoDeNovo(String(par.midiaId ?? ''), String(par.hash ?? ''));
      if (!arq) return { feita: false, texto: 'não consegui pegar a foto de novo no WhatsApp. Mande a foto do papel outra vez. Nada foi guardado.' };
      if (par.papelId) {
        const r: any = await this.vencimentos.renovar(user, unidade, String(par.papelId), { venceEm: par.venceEm }, arq);
        if (!(await this.gravado(p.tenantId, r.id, par.hash, r.venceEm))) return { feita: false, texto: 'não consegui conferir a baixa no Regem. Confira em Vencimentos antes de mandar de novo.' };
        return {
          feita: true,
          texto: `Baixa dada em "${par.papelNome ?? 'o papel'}" da ${par.loja}: o papel novo vence em ${dataNaTela(r.venceEm)}${r.diaSeguro ? ` e o último dia seguro é ${dataNaTela(r.diaSeguro)}` : ''}. A foto ficou como comprovante.`,
        };
      }
      const dto: Record<string, string> = { unidadeId: String(par.lojaId), tipo: String(par.tipo) };
      if (par.numero) dto.numero = String(par.numero);
      if (par.orgao) dto.orgao = String(par.orgao);
      if (par.venceEm) dto.venceEm = String(par.venceEm);
      if (par.folgaDias !== null && par.folgaDias !== undefined) dto.folgaDias = String(par.folgaDias);
      const r: any = await this.vencimentos.guardar(user, unidade, dto, arq);
      if (!(await this.gravado(p.tenantId, r.id, par.hash, r.venceEm ?? null))) return { feita: false, texto: 'não consegui conferir o papel no Regem. Confira em Vencimentos antes de mandar de novo.' };
      // Com o leitor ligado, o mesmo arquivo não vira outro papel: já estava lá (guardado pela tela, ou por esta mesma foto).
      if (r.jaGuardado) return { feita: true, texto: `Esse papel já estava em Vencimentos: "${r.nome}" da ${par.loja}${r.venceEm ? `, que vence em ${dataNaTela(r.venceEm)}` : ''}. Nada mudou.` };
      return {
        feita: true,
        texto: `Guardado em Vencimentos: "${r.nome}" da ${par.loja}${
          r.venceEm ? `, que vence em ${dataNaTela(r.venceEm)}${r.avisoEm ? `. Se ninguém resolver, o aviso sai em ${dataNaTela(r.avisoEm)}` : ''}` : ', sem data de vencimento (fica guardado, sem aviso)'
        }. A foto ficou junto.`,
      };
    } catch (err: any) {
      this.logger.warn(`a ação ${p.procedimento} da proposta ${p.id} não deu — ${motivo(err)}`);
      return { feita: false, texto: `${motivo(err)}. Nada foi ${p.procedimento === 'papel_resolvendo' ? 'marcado' : 'guardado'}.` };
    }
  }

  /** A foto de novo, do WhatsApp, só se for a MESMA que foi lida (o resumo sha-256 da proposta). */
  private async fotoDeNovo(midiaId: string, hash: string): Promise<{ buffer: Buffer; originalname: string } | null> {
    if (!midiaId || !/^[0-9a-f]{64}$/.test(hash)) return null;
    const a = await this.numero.baixarMidia(midiaId).catch(() => null);
    if (!a?.buffer?.length || sha256(a.buffer) !== hash) return null;
    return { buffer: a.buffer, originalname: 'papel-pelo-mister' };
  }

  /** O efeito no banco: o papel novo com a foto lida e a data proposta (o "feito" só com isso — V43). */
  private async gravado(tenantId: string, id: string, hash: string, venceEm: string | null): Promise<boolean> {
    const [l] = linhas(
      await this.db.execute(sql`
        select 1 as ok from vencimento_papel
         where id = ${id}::uuid and tenant_id = ${tenantId}::uuid and arquivo_sha256 = ${hash} and apagado_em is null
           and vence_em is not distinct from ${venceEm}::date`),
    );
    return !!l;
  }

  // ───────────────────────────── os botões do aviso ─────────────────────────────

  /**
   * "Estou resolvendo", "Já renovei" e "Ver o papel" (o aviso do último dia seguro, no WhatsApp e no "Para você"). Quem toca é
   * conferido AGORA: o vínculo da empresa do papel, o perfil de hoje e a régua do papel (VD-2, 404 = não achado).
   */
  async tocou(botaoId: string, quem: QuemTocou): Promise<boolean> {
    const b = lerBotaoDoVencimento(botaoId);
    const empresas = quem.vinculos.map((v) => v.tenantId);
    if (!b || !empresas.length || !this.vencimentos) return false;
    let papel: any;
    try {
      [papel] = linhas(
        await this.db.execute(sql`
          select tenant_id::text as "tenantId" from vencimento_papel
           where id = ${b.papelId}::uuid and tenant_id in (${sql.join(empresas.map((t) => sql`${t}::uuid`), sql`, `)})`),
      );
    } catch (err: any) {
      if (err?.code === '42P01') return false;
      throw err;
    }
    if (!papel) return false;
    const v = quem.vinculos.find((x) => x.tenantId === papel.tenantId)!;
    const e = await this.ferramentas.escopoDaTela(v.tenantId, v.colaboradorId);
    if (!e || (e.nivel !== 'presidente' && e.nivel !== 'gerente')) {
      await this.falar(quem.telefone, TEXTOS_DO_VENCIMENTO.soGestao);
      return true;
    }
    const user = this.pessoa(e);
    const unidade = e.presa ?? null;
    try {
      const d: any = await this.vencimentos.detalhe(user, unidade, b.papelId);
      const nome = `${d.nome} · ${d.loja}`;
      const doFiscal = await this.ehDoFiscal(b.papelId, d.tipo);
      if (b.acao === 'ver') {
        const texto = doFiscal
          ? TEXTOS_DO_VENCIMENTO.ver(nome, `${enderecoDoApp()}/vencimentos?parte=fiscalizacao&abrir=${b.papelId}`, 'Vencimentos › Fiscalização')
          : TEXTOS_DO_VENCIMENTO.ver(nome, `${enderecoDoApp()}/vencimentos?papel=${b.papelId}`);
        await this.falar(quem.telefone, texto);
        return true;
      }
      const jaResolvido = await this.encerrado(v.tenantId, b.papelId, d.hoje);
      if (jaResolvido) {
        await this.falar(quem.telefone, TEXTOS_DO_VENCIMENTO.jaResolvido(nome, jaResolvido));
        return true;
      }
      const r: any = await this.vencimentos.resolvendo(user, unidade, b.papelId, {});
      const desde = r.andamentoDesde ? dataNaTela(dataNoFuso(new Date(r.andamentoDesde))) : null;
      const semNovo = doFiscal || (leitorLigado() && semPapelNovo(d.tipo));
      const andando = r.jaEstava ? TEXTOS_DO_VENCIMENTO.jaEstava(nome, desde, semNovo) : TEXTOS_DO_VENCIMENTO.resolvendo(nome, desde ?? 'hoje', semNovo);
      if (doFiscal) await this.falar(quem.telefone, `${andando} ${TEXTOS_DO_VENCIMENTO.prazoDoFiscal}`);
      else await this.falar(quem.telefone, b.acao === 'renovei' ? TEXTOS_DO_VENCIMENTO.renovei : andando);
      return true;
    } catch (err: any) {
      const code = err?.response?.code;
      const texto = code === 'VENCIMENTO_NAO_ENCONTRADO' ? TEXTOS_DO_VENCIMENTO.naoAchado : code === 'VENCIMENTO_SEM_PRAZO' ? TEXTOS_DO_VENCIMENTO.semPrazo : TEXTOS_DO_VENCIMENTO.falhou;
      if (!code) this.logger.error(`o botão do vencimento não foi tratado — ${String(err?.message ?? err).slice(0, 200)}`, err?.stack);
      await this.falar(quem.telefone, texto);
      return true;
    }
  }

  /** O papel do fiscal com a Fiscalização ligada: é lá que ele se resolve. O suspeito, que pede Pix para uma pessoa, não é de fiscal nenhum, e fica em Vencimentos. */
  private async ehDoFiscal(papelId: string, tipo: unknown): Promise<boolean> {
    if (tipo !== 'auto_infracao' || !fiscalizacaoLigada()) return false;
    return !linhas(await this.db.execute(sql`select 1 from vencimento_ficha f where f.papel_id = ${papelId}::uuid and f.suspeito`)).length;
  }

  /** "Defesa entregue em 14/01, protocolo 123", do auto já resolvido na gaveta. Com o leitor e a Fiscalização desligados, nada da mig 617 é lido. */
  private async encerrado(tenantId: string, papelId: string, hoje: string): Promise<string | null> {
    if (!leitorLigado() && !fiscalizacaoLigada()) return null;
    const [l] = linhas(await this.db.execute(sql`select ${sqlEncerramento} as e from vencimento_papel p where p.id = ${papelId}::uuid and p.tenant_id = ${tenantId}::uuid`));
    return encerramentoNaTela(l?.e, hoje)?.frase ?? null;
  }

  // ───────────────────────────── a consulta ─────────────────────────────

  /**
   * Os papéis da loja para a consulta `vencimentos_e_versoes`: a lista da tela (VD-2 — o gerente nem recebe o reservado),
   * sem nome de pessoa (quem cuida e a pessoa do papel de saúde ficam fora: o mapa marca a lista como `pessoal`).
   */
  async papeisParaAConversa(e: EscopoDoMister, loja: { atual: string | null; nome: string }): Promise<{ dados: Record<string, unknown>; atencao: string[] } | null> {
    if (!this.vencimentos || (e.nivel !== 'presidente' && e.nivel !== 'gerente')) return null;
    const r: any = await this.vencimentos.listar(this.pessoa(e), e.presa ?? null, { limite: 40, ...(loja.atual ? { unidadeId: loja.atual } : {}) });
    const NOME: Record<string, string> = {
      vencido: 'vencido',
      passou: 'passou do último dia seguro',
      chegando: 'chegando',
      andamento: 'em andamento',
      faltando: 'faltando (a loja precisa ter e ninguém guardou)',
      em_dia: 'em dia',
      // As duas do leitor de documentos (LD1).
      para_conferir: 'tem o que conferir no papel',
      sem_ler: 'guardado, ainda sem ler os campos',
    };
    const itens = (r.itens as any[]).map((i) => ({
      papel: i.nome,
      loja: i.loja,
      venceEm: i.venceEm ? dataNaTela(i.venceEm) : null,
      ultimoDiaSeguro: i.diaSeguro ? dataNaTela(i.diaSeguro) : null,
      // O papel com várias datas (leitor ligado): o que a próxima é — a janela da renovação não é o fim do contrato.
      ...(i.proximaData ? { proximaData: `${i.proximaData.nome}: ${dataNaTela(i.proximaData.dia)}` } : {}),
      situacao: i.encerrado ? `resolvido: ${i.encerrado.frase}` : (NOME[i.situacao] ?? i.situacao),
      ...(i.emAndamento ? { emAndamento: true } : {}),
    }));
    const semNovo = (i: any): boolean => semPapelNovo(i.tipo) && (leitorLigado() || (i.tipo === 'auto_infracao' && fiscalizacaoLigada()));
    const atencao = (r.itens as any[])
      .filter((i) => i.situacao === 'vencido' || i.situacao === 'passou')
      .slice(0, 8)
      .map((i) =>
        i.situacao === 'vencido'
          ? semNovo(i)
            ? `${i.nome} (${i.loja}): o prazo acabou em ${dataNaTela(i.venceEm)}. Confira em Vencimentos.`
            : `${i.nome} (${i.loja}) venceu em ${dataNaTela(i.venceEm)}: dê baixa com o papel novo em Vencimentos.`
          : `${i.nome} (${i.loja}) passou do último dia seguro (${dataNaTela(i.diaSeguro)}); vence em ${dataNaTela(i.venceEm)}.`,
      );
    return {
      dados: {
        quantos: r.contagens,
        papeis: itens,
        ...(r.total > itens.length ? { observacao: `São ${r.total} papéis: aqui vão os ${itens.length} com o último dia seguro mais perto.` } : {}),
        ...(e.nivel !== 'presidente' ? { reservados: 'Contrato, seguro, auto de infração e papel de sócio ficam só com o presidente e o C&O: não aparecem aqui.' } : {}),
      },
      atencao,
    };
  }

  private async falar(telefone: string, texto: string): Promise<void> {
    try {
      await this.numero.enviar(telefone, { texto });
    } catch (err: any) {
      this.logger.warn(`a resposta do vencimento não saiu para ***${telefone.slice(-4)} — ${err?.message ?? err}`);
    }
  }
}

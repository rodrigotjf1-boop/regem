import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { podeAcessar } from '../../auth/permissoes';
import { contasConferidasLigada } from '../../common/contas-conferidas';
import { dataNoFuso, hojeISO, horaNoFuso, somarDias } from '../../common/data';
import { instanteDe } from '../../common/fuso-sql';
import { FRASE_DO_MISTER_PARADO } from '../agentes/agentes.regras';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { dolarGuardado } from '../ia/dolar-do-banco-central';
import { IaEmpresaService } from '../ia/ia-empresa.service';
import { Area, areaDoAviso } from './mister-areas';
import {
  AvisoLido,
  CartaoParaVoce,
  FAZ_PELOS_AVISOS,
  FAZ_PELOS_RELATORIOS,
  FonteDoCartao,
  NOTA_DO_SEGURADO,
  NivelDoBotao,
  OBRIGATORIOS_DAS_CONTAS,
  OBRIGATORIOS_NA_TELA,
  OBRIGATORIO_DAS_NOTAS,
  OBRIGATORIO_DA_CONCILIACAO,
  OBRIGATORIO_DA_AGENDA,
  SituacaoDaProposta,
  areaDaProposta,
  areasDe,
  contaDoMes,
  contar,
  ehSituacao,
  filtrar,
  segurouPara,
  ordenar,
  partesDoTexto,
  situacaoDaProposta,
  situacaoDoAviso,
} from './mister-para-voce';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { contaPodeIrA, contaSoNaConversa, ehAvisoDasContas, ehDeUmaConta, paraEstaPessoa, prazoDoAvisoDaConta, seNinguemResponderAConta } from './mister-avisos-contas';
import { dadosPodeIrA, ehDosDados, prazoDoAvisoDosDados, semRespostaNosDados } from './mister-avisos-dados-da-loja';
import { ehAvisoDaSaude, prazoDoAvisoDaSaude, saudePodeIrA, semRespostaNaSaude, soDaConversaNaSaude } from './mister-avisos-saude';
import { prazoDosPrazos, prazosPodeIrA, semRespostaNosPrazos, soDaConversaNosPrazos } from './mister-avisos-prazos';
import { pacotePodeIrA, prazoDoPacote, semRespostaNoPacote, soDaConversaNoPacote } from './mister-avisos-pacote';
import { prazoDasTaxas, semRespostaNasTaxas, soDaConversaNasTaxas, taxasPodeIrA } from './mister-avisos-taxas';
import { aplicativoPodeIrA, ehAvisoDosAplicativos, prazoDosAplicativos, semRespostaNosAplicativos, soDaConversaNosAplicativos } from './mister-avisos-aplicativos';
import { ehAvisoDaReputacao, prazoDaReputacao, reputacaoPodeIrA, semRespostaNaReputacao, soDaConversaNaReputacao } from './mister-avisos-reputacao';
import { ehAvisoDoLeitor, leitorPodeIrA, prazoDoAvisoDoLeitor, semRespostaDoLeitor } from './mister-avisos-leitor';
import { agendaObrigacoesLigada } from '../../common/agenda-obrigacoes';
import { agendaPodeIrA, ehAvisoDaAgenda, jaNoObrigatorio, prazoDoAvisoDaAgenda, seNinguemResponderDaAgenda } from './mister-avisos-agenda';
import { recebeOAvisoDoMarketing } from './mister-avisos-marketing';
import { adiarAteODiaSeguro, botaoSoDaConversa, ehAvisoDeNotaDeCompra, notaPodeIrA, notasDoAviso } from './mister-avisos-notas-compra';
import { ehAvisoDeVencimento, semRespostaDasDatas, vencimentoPodeIrA } from './mister-avisos-vencimentos';
import { fiscalizacaoPodeIrA, semRespostaNaFiscalizacao } from './mister-avisos-fiscalizacao';
import { notasSefazDisponivel } from '../notas-compra/notas-compra.regras';
import { ehAvisoDoFiscal, fiscalPodeIrA, prazoDoFiscal, semRespostaNoFiscal, soDaConversaNoFiscal } from './mister-avisos-fiscal';
import { conciliacaoPodeIrA, prazoDaConciliacao, semRespostaNaConciliacao, soDaConversaNaConciliacao } from './mister-avisos-recebiveis';
import { conciliacaoDisponivel } from '../conciliacao/conciliacao.regras';
import { governoPodeIrA, prazoDoGoverno, semRespostaNoGoverno, soDaConversaNoGoverno } from './mister-avisos-governo';
import { ehAvisoDaManutencao, TEXTOS_DO_AVISO_DA_MANUTENCAO } from './mister-avisos-manutencao';
import { cozinhaPodeIrA, ehAvisoDaCozinha, prazoNaCozinha, seNinguemResponderNaCozinha } from './mister-avisos-cozinha';
import { caixaPodeIrA, ehAvisoDoCaixa, prazoDoAvisoDoCaixa, semRespostaDoCaixa } from './mister-avisos-caixa';
import { contratoPodeIrA, ehAvisoDoContrato, prazoDoAvisoDoContrato, semRespostaDoContrato } from './mister-avisos-contratos';
import { ehAvisoDoSalao, prazoDoAvisoDoSalao, salaoPodeIrA, semRespostaDoSalao } from './mister-avisos-salao';
import { campanhasPodeIrA, prazoDasCampanhas, semRespostaDasCampanhas } from './mister-avisos-campanhas';
import { prazoDasVagas, semRespostaDasVagas, vagasPodeIrA } from './mister-avisos-vagas';
import { soDaConversaNasCampanhasEVagas } from './mister-toques-campanhas-vagas';
import { autorizacoesPodeIrA, semRespostaDasAutorizacoes } from './autorizacoes/aviso';
import { ehAvisoDaPeca, pecaPodeIrA } from './pecas/pecas';
import { prazoDaPeca, semRespostaDaPeca, soDaConversaNasPecas } from './pecas/pecas-avisos';
import { ehAvisoDaManutencaoNaNuvem, manutencaoPodeIrA, semRespostaNaManutencao } from './mister-avisos-manutencao-nuvem';
import { manutencaoSemPergunta } from './mister-toques-da-manutencao';
import { botoesDasCompras, comprasPodeIrA, corpoDasCompras, ehAvisoDasCompras, leitorDoEscopo, prazoDasCompras, semRespostaNasCompras } from './mister-avisos-compras';
import { dataNaTela } from '../vencimentos/vencimentos.regras';
import { trilhaDoAviso } from './mister-avisos-historico.service';
import { NOME_DO_DESTINO, RegraDoAviso, TIPOS_DA_DISTRIBUICAO, TipoDeAviso, ehAvisoDeSeguranca, ehAvisoDoMarketing, ehTipoDeAviso, tipoDoAviso } from './mister-avisos.regras';
import { Entrega, MisterAvisosService, PERMISSAO_DO_AVISO } from './mister-avisos.service';
import { podeNasContas } from './mister-contas';
import { casoJaNoPedido, casosNoPedido, ehAvisoDaCentral, nivelNoCartao, prazoDoCaso, semRespostaNoCaso } from './mister-avisos-da-central';
import { avisoJaNoPedido, cartaoDaConta, CONTAS_NA_TELA, contasNoPedido, lerContasNaEspera, semOutroCartao } from './mister-contas-para-voce';
import { MisterEntradaService, QuemTocou } from './mister-entrada.service';
import { EscopoDoMister, MisterFerramentasService } from './mister-ferramentas.service';
import { AJUSTES_DO_MARKETING_PADRAO, lerAjustesDoMarketing } from './mister-marketing.leitura';
import { MisterNumeroService } from './mister-numero.service';
import { cartaoDoPedido } from './mister-pedido-plano';
import { lerPedidosDaPessoa } from './mister-pedido-plano.service';
import { botoesDoPadrao, textoDaSugestao } from './mister-padroes';
import { MisterPreferenciaService, OrdensDaPessoa } from './mister-preferencia.service';
import { PROCEDIMENTOS, PROCEDIMENTO_DE_SESSAO, propostaDoAviso } from './mister-procedimentos';
import { MisterPropostasService, PropostaDaPessoa } from './mister-propostas.service';
import { MisterRelatoriosConfigService } from './mister-relatorios-config.service';
import { QUIETO_SUGERIDO } from './mister-silencio';
import { GUARDADO_COM_O_MISTER_PARADO, ehAvisoObrigatorio } from './mister-travas';
import { textoDaMudanca, textoDoLembreteNaHora } from './mister-vigia';
import { Resposta } from './mister.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A TELA "PARA VOCÊ" (AG2, passos 1 e 2; as regras em `mister-para-voce.ts`, o protótipo em `mockups/regem-mister-para-voce.html`).
//
//  • Tudo é de quem está LOGADO: o escopo é o da conversa (`escopoDaTela`, com o acesso de agora), e nenhum id do pedido escolhe
//    outra pessoa. O gerente só vê a loja dele, e só o que ele receberia no WhatsApp.
//  • A tela não faz nada de novo: o botão é o MESMO botão do WhatsApp, entregue ao mesmo dono dele, com as mesmas conferências
//    (quem pode, se ainda vale, uma vez só). O que iria para o celular da pessoa volta para a tela (`comEco`).
//  • O PIN é conferido pelo mesmo caminho da página do link, na emissão mandada a esta pessoa.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => ['42P01', '42703'].includes(e?.code) || ['42P01', '42703'].includes(e?.cause?.code);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (c: string) => sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);
/** Até onde a tela olha para trás, e quantas linhas lê de cada fonte (a mais nova primeiro). */
const DIAS = 30;
const POR_FONTE = 300;
/** A hora em que o Mister volta a falar do que a pessoa adiou. */
const HORA_DE_VOLTAR = '08:30';
/** Uma sugestão sem resposta some da espera depois disto (a próxima igual vem de novo, se ainda valer). */
const SUGESTAO_DIAS = 7;

export interface AvisoDoBanco {
  id: string;
  tipo: string;
  chave: string;
  unidadeId: string | null;
  titulo: string;
  detalhe: string | null;
  aberto: boolean;
  abertoEm: string;
  resolvidoEm: string | null;
  escaladoEm: string | null;
  dados: any;
  entregas: Entrega[];
  barrou: string | null;
  regra: string | null;
  respondeu: boolean;
}

export interface ParaVoce {
  nivel: string;
  nome: string;
  lidoEm: string;
  lojas: { id: string; nome: string }[];
  whatsapp: { ligado: boolean; pausadoEm: string | null };
  contagens: Record<string, number>;
  areas: Area[];
  itens: CartaoParaVoce[];
  /** Há mais do que a tela lê de uma fonte: a lista mostra os mais novos, e diz. */
  cortado: boolean;
}

@Injectable()
export class MisterParaVoceService {
  private readonly logger = new Logger('MisterParaVoce');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ferramentas: MisterFerramentasService,
    private readonly preferencia: MisterPreferenciaService,
    private readonly avisos: MisterAvisosService,
    private readonly config: MisterAvisosConfigService,
    private readonly relatorios: MisterRelatoriosConfigService,
    private readonly propostas: MisterPropostasService,
    private readonly entrada: MisterEntradaService,
    private readonly numero: MisterNumeroService,
    private readonly auditoria: AuditoriaService,
    private readonly ia: IaEmpresaService,
  ) {}

  async escopo(user: AuthUser): Promise<EscopoDoMister> {
    const e = await this.ferramentas.escopoDaTela(user.tenantId, user.colaboradorId);
    if (!e) throw new ForbiddenException('Só gerente ou presidente fala com o Mister.');
    return e;
  }

  // ───────────────────────────── a lista ─────────────────────────────

  async daTela(user: AuthUser, q: { situacao?: unknown; area?: unknown; loja?: unknown; busca?: unknown }): Promise<ParaVoce> {
    const situacao = q.situacao === undefined || q.situacao === '' ? 'espera' : q.situacao;
    if (!ehSituacao(situacao)) throw new BadRequestException('Situação desconhecida.');
    const e = await this.escopo(user);
    const loja = this.lojaDoFiltro(e, q.loja);
    const [{ itens, cortado }, w] = await Promise.all([this.itens(e), this.meuWhatsapp(e)]);
    const daLoja = loja ? itens.filter((i) => !i.unidadeId || i.unidadeId === loja) : itens;
    return {
      nivel: e.nivel,
      nome: e.nome,
      lidoEm: new Date().toISOString(),
      lojas: e.lojas,
      whatsapp: { ligado: !!w, pausadoEm: w?.pausadoEm ?? null },
      contagens: contar(daLoja),
      areas: areasDe(daLoja),
      itens: ordenar(filtrar(daLoja, { situacao, area: q.area ? String(q.area) : null, busca: q.busca ? String(q.busca).slice(0, 80) : null })),
      cortado,
    };
  }

  /** O número do Painel: só quantos esperam por quem está logado. */
  async contagem(user: AuthUser): Promise<{ espera: number }> {
    const e = await this.ferramentas.escopoDaTela(user.tenantId, user.colaboradorId);
    return { espera: e ? contar((await this.itens(e)).itens).espera : 0 };
  }

  /** O que espera por esta pessoa, na loja escolhida, para o quadro das áreas: a mesma lista da tela. */
  async esperando(e: EscopoDoMister, loja: string | null): Promise<CartaoParaVoce[]> {
    return (await this.itens(e)).itens.filter((i) => i.situacao === 'espera' && (!loja || !i.unidadeId || i.unidadeId === loja));
  }

  /** A loja do filtro tem de ser uma das que a pessoa vê. */
  lojaDoFiltro(e: EscopoDoMister, loja: unknown): string | null {
    if (loja === undefined || loja === null || loja === '') return null;
    if (!e.lojas.some((l) => l.id === loja)) throw new BadRequestException('Loja desconhecida.');
    return String(loja);
  }

  async meuWhatsapp(e: EscopoDoMister): Promise<{ telefone: string; pausadoEm: string | null } | null> {
    const [v] = linhas(
      await this.db.execute(sql`
        select telefone, ${iso('pausado_em')} as "pausadoEm" from mister_vinculo
         where tenant_id = ${e.tenantId}::uuid and colaborador_id = ${e.colaboradorId}::uuid and ligado_em is not null and telefone is not null`),
    );
    return v ? { telefone: String(v.telefone), pausadoEm: v.pausadoEm ?? null } : null;
  }

  /**
   * Os avisos DESTA pessoa, pela régua da tela (abertos, e os resolvidos que não foram a ela). É a mesma que decide o que entra
   * na mensagem do fim do silêncio e o "agora não" que volta (`mister-guardados.service.ts`).
   */
  async avisosDaPessoa(e: EscopoDoMister, id?: string): Promise<AvisoDoBanco[]> {
    return (await this.avisosComAsRegras(e, id)).avisos;
  }

  /** Destes avisos, os que a pessoa pode ver com o acesso de agora (a mesma régua da tela), e as regras da empresa. */
  async soOsDela(e: EscopoDoMister, avisos: AvisoDoBanco[]): Promise<{ avisos: AvisoDoBanco[]; regras: Map<TipoDeAviso, RegraDoAviso> }> {
    const [regras, marketingDoGerente] = await this.regrasEMarketing(e);
    const daLoja = (a: AvisoDoBanco) => !a.unidadeId || e.lojas.some((l) => l.id === a.unidadeId);
    return { avisos: await this.avisos.queAindaPedem(e.tenantId, avisos.filter((a) => daLoja(a) && this.ehMeu(e, a, regras, marketingDoGerente))), regras };
  }

  private regrasEMarketing(e: EscopoDoMister): Promise<[Map<TipoDeAviso, RegraDoAviso>, boolean]> {
    return Promise.all([
      this.config.regrasDe([e.tenantId]).then((m) => m.get(e.tenantId)!),
      e.nivel === 'presidente' ? Promise.resolve(true) : lerAjustesDoMarketing(this.db, e.tenantId).then((a) => a.gerente, () => AJUSTES_DO_MARKETING_PADRAO.gerente),
    ]);
  }

  /** O que ficou só na tela, para a mensagem da semana. */
  async guardadosDaPessoa(e: EscopoDoMister): Promise<CartaoParaVoce[]> {
    return (await this.itens(e)).itens.filter((i) => i.situacao === 'guardado');
  }

  private async avisosComAsRegras(e: EscopoDoMister, id?: string): Promise<{ avisos: AvisoDoBanco[]; regras: Map<TipoDeAviso, RegraDoAviso>; lidos: number }> {
    const [lidos, [regras, marketingDoGerente]] = await Promise.all([this.lerAvisos(e, id), this.regrasEMarketing(e)]);
    return { avisos: await this.avisos.queAindaPedem(e.tenantId, lidos.filter((a) => this.ehMeu(e, a, regras, marketingDoGerente))), regras, lidos: lidos.length };
  }

  private async itens(e: EscopoDoMister): Promise<{ itens: CartaoParaVoce[]; cortado: boolean }> {
    const agora = new Date();
    const [ordens, { avisos, regras, lidos }, propostas, documentos, contas, sugestoes, recados, pedidosDePlano] = await Promise.all([
      this.preferencia.ordens(e),
      this.avisosComAsRegras(e),
      this.propostas.daPessoa({ tenantId: e.tenantId, colaboradorId: e.colaboradorId, nivel: e.nivel, lojas: e.lojas.map((l) => l.id), dias: DIAS, limite: POR_FONTE }),
      this.lerDocumentos(e),
      lerContasNaEspera(this.db, e),
      this.lerSugestoes(e),
      this.lerRecados(e),
      // P55 (mig 603): os pedidos de plano que ESTA pessoa fez (D-PC-102: o desfecho é só de quem pediu; só o presidente pede).
      e.nivel === 'presidente' ? lerPedidosDaPessoa(this.db, e.tenantId, e.colaboradorId, e.lojas.map((l) => l.id)) : Promise.resolve([]),
    ]);
    const loja = (id: string | null) => (id && e.lojas.length > 1 ? (e.lojas.find((l) => l.id === id)?.nome ?? null) : null);
    const doAviso = new Map<string, PropostaDaPessoa>();
    for (const p of propostas) if (p.procedimento in PROCEDIMENTOS && PROCEDIMENTOS[p.procedimento as keyof typeof PROCEDIMENTOS].tipoDoAviso) doAviso.set(p.avisoId, p);
    const situacaoDe = (p: PropostaDaPessoa) => situacaoDaProposta({ situacao: p.situacao as SituacaoDaProposta, venceEm: new Date(p.venceEm) }, agora);
    // Contas a pagar (C3): uma conta, um cartão. O pedido do PIN à espera vale pelo aviso e pela conta.
    const emPedido = propostas.filter((p) => ['espera', 'andamento'].includes(String(situacaoDe(p))));
    const noPedido = contasNoPedido(emPedido);
    const casos = casosNoPedido(emPedido);
    const comAviso = new Set<string>();

    const saida: CartaoParaVoce[] = [];
    const naEspera = new Set<string>();
    for (const a of avisos) {
      // Agenda de obrigações (O3): uma obrigação, um cartão. O lembrete do dia em que vence já está no obrigatório.
      if (a.aberto && (avisoJaNoPedido(a, noPedido) || casoJaNoPedido(a, casos) || jaNoObrigatorio(a, avisos))) continue;
      const c = this.cartaoDoAviso(e, a, ordens, regras.get(a.tipo as TipoDeAviso), doAviso.get(a.id), agora);
      if (!c) continue;
      saida.push({ ...c, loja: loja(a.unidadeId) });
      if (a.aberto) naEspera.add(a.id);
      if (a.aberto && a.tipo === 'conta_segurada') comAviso.add(String(a.dados?.contaId));
    }
    for (const p of propostas) {
      const s = situacaoDe(p);
      // A proposta de um aviso aberto mora no cartão do aviso; a da sessão com PIN só interessa enquanto espera.
      if (!s || (s !== 'feita' && naEspera.has(p.avisoId)) || (PROCEDIMENTO_DE_SESSAO.includes(p.procedimento) && s !== 'espera')) continue;
      saida.push({ ...this.cartaoDaProposta(p, s), loja: loja(p.unidadeId) });
    }
    for (const d of documentos) saida.push({ ...this.cartaoDoDocumento(d, e.verValores), loja: loja(d.unidadeId ?? null) });
    for (const c of semOutroCartao(contas, noPedido, comAviso)) saida.push({ ...cartaoDaConta(c, e, agora), loja: loja(c.lojaId) });
    for (const s of sugestoes) {
      const c = this.cartaoDaSugestao(e, s);
      if (c) saida.push({ ...c, loja: loja(s.unidadeId ?? null) });
    }
    for (const r of recados) saida.push(this.cartaoDoRecado(r));
    for (const p of pedidosDePlano) saida.push({ ...cartaoDoPedido(p, agora, horaNoFuso), loja: loja(p.unidadeId) });
    return { itens: saida, cortado: lidos >= POR_FONTE || propostas.length >= POR_FONTE || documentos.length >= POR_FONTE || contas.length >= CONTAS_NA_TELA };
  }

  // ───────────────────────────── os avisos ─────────────────────────────

  /** Os abertos das lojas da pessoa e os já resolvidos que o Mister NÃO mandou a ela (o diário diz quais e por quê). */
  private async lerAvisos(e: EscopoDoMister, id?: string): Promise<AvisoDoBanco[]> {
    const lojas = e.lojas.length ? sql`or a.unidade_id in (${sql.join(e.lojas.map((l) => sql`${l.id}::uuid`), sql`, `)})` : sql``;
    return linhas(
      await this.db.execute(sql`
        with segurado as (
          select distinct on (d.ref) d.ref, d.barrou, d.regra
            from mister_diario d
           where d.tenant_id = ${e.tenantId}::uuid and d.colaborador_id = ${e.colaboradorId}::uuid and d.origem = 'aviso' and d.decisao = 'segurado'
             and d.ref is not null and d.fase is distinct from 'resolveu' and d.em > clock_timestamp() - make_interval(days => ${DIAS}::int)
           order by d.ref, d.em desc)
        select a.id::text as id, a.tipo, a.chave, a.unidade_id::text as "unidadeId", a.titulo, a.detalhe, a.situacao = 'aberto' as aberto,
               ${iso('a.aberto_em')} as "abertoEm", ${iso('a.resolvido_em')} as "resolvidoEm", ${iso('a.escalado_em')} as "escaladoEm",
               coalesce(a.dados, '{}'::jsonb) as dados, a.entregas, s.barrou, s.regra,
               exists (select 1 from mister_sinal x
                        where x.tenant_id = a.tenant_id and x.colaborador_id = ${e.colaboradorId}::uuid and x.ref = a.id::text
                          and x.sinal in ('fez_falta', 'tudo_bem')) as respondeu
          from mister_aviso a
          left join segurado s on s.ref = a.id::text
         where a.tenant_id = ${e.tenantId}::uuid and (a.unidade_id is null ${lojas})
           and a.tipo not in (${sql.join(TIPOS_DA_DISTRIBUICAO.map((t) => sql`${t}`), sql`, `)})
           and (a.situacao = 'aberto' or (s.ref is not null and a.resolvido_em > clock_timestamp() - make_interval(days => ${DIAS}::int)))
           ${id ? sql`and a.id = ${id}::uuid` : sql``}
         order by a.situacao = 'aberto' desc, a.aberto_em desc, a.id
         limit ${POR_FONTE}`),
    ).map((l) => ({ ...l, dados: l.dados ?? {}, entregas: Array.isArray(l.entregas) ? l.entregas : [] }));
  }

  /**
   * Este aviso é desta pessoa? A mesma régua do WhatsApp: o nível dela está no "Vai para" (ou no "se ninguém resolver", depois que
   * escalou), a permissão do aviso sensível e o ajuste do marketing. Ou ele já foi (ou deixou de ir) a ela: está na trilha ou no
   * diário — o do gerente que, sem gerente, foi ao presidente.
   */
  private ehMeu(e: EscopoDoMister, a: AvisoDoBanco, regras: Map<TipoDeAviso, RegraDoAviso>, marketingDoGerente: boolean): boolean {
    const permissao = PERMISSAO_DO_AVISO[a.tipo];
    if (permissao && e.nivel !== 'presidente' && !podeAcessar(e.permissoes as any, permissao)) return false;
    if (ehAvisoDoMarketing(a.tipo) && !recebeOAvisoDoMarketing(a.tipo as any, e.nivel, marketingDoGerente)) return false;
    // Vencimentos (V1, VD-2): o papel reservado só para o presidente, nem pela trilha.
    if (!vencimentoPodeIrA(a, e.nivel)) return false;
    // Quando o fiscal chega (QF1 e QF2): a visita e o papel dele são só do presidente.
    if (!fiscalizacaoPodeIrA(a, e.nivel)) return false;
    // Notas de compra (N3): as que bateram, o "não chegou" e o fornecedor fora do cadastro, também.
    if (!notaPodeIrA(a, e.nivel)) return false;
    // Compras e fornecedores (F5): pela loja e pelo perfil de agora, como as telas.
    if (!comprasPodeIrA(a, leitorDoEscopo(e))) return false;
    // O fiscal, só o presidente — nem pela trilha de quem mudou de perfil.
    if (!fiscalPodeIrA(a, e.nivel)) return false;
    // Contas a pagar (C3): a segurada, o golpe, o extrato, e a de aluguel e seguro, também.
    if (!contaPodeIrA(a, e.nivel)) return false;
    // Leitor de documentos (LD3 e LD4): o papel mandado, também, e o consumo a quem guardou a conta.
    if (!leitorPodeIrA(a, e)) return false;
    // Dados pessoais da loja (CD1): o que já é do presidente, também.
    if (!dadosPodeIrA(a, e.nivel)) return false;
    // Saúde e segurança (SS1 e SS3): o de quem é gerente, também, e o acidente que o presidente deixou só com ele.
    if (!saudePodeIrA(a, { nivel: e.nivel, unidadeId: e.presa })) return false;
    // Prazos das pessoas (D5): o contrato e a gorjeta, também. A gerência sem loja, numa empresa de várias, não vê os de nenhuma.
    if (!prazosPodeIrA(a, { nivel: e.nivel, unidadeId: e.presa })) return false;
    // Pacote do contador (P5): o envio é do presidente, e o que falta de uma loja, de quem é gerente dela.
    if (!pacotePodeIrA(a, { nivel: e.nivel, unidadeId: e.presa })) return false;
    // As taxas, o vale e o consumo (LP5): o que tem valor é do presidente, e as fotos do relógio, também de quem é gerente da loja.
    if (!taxasPodeIrA(a, { nivel: e.nivel, unidadeId: e.presa })) return false;
    // Lojas nos aplicativos (AP5): a loja, o nível e a permissão da tela de cada assunto.
    if (!aplicativoPodeIrA(a, { nivel: e.nivel, unidadeId: e.presa, permissoes: e.permissoes })) return false;
    // Avaliações e quem teve problema (RC5), também.
    if (!reputacaoPodeIrA(a, { nivel: e.nivel, unidadeId: e.presa, permissoes: e.permissoes })) return false;
    // Conciliação (CN5): os repasses e o banco, também.
    if (!conciliacaoPodeIrA(a, e.nivel)) return false;
    // Agenda de obrigações (O3): o imposto da empresa é só do presidente.
    if (!agendaPodeIrA(a, e.nivel) || !caixaPodeIrA(a, e.nivel) || !campanhasPodeIrA(a, e.nivel) || !autorizacoesPodeIrA(a, e.nivel, e.colaboradorId)) return false;
    // Vagas em ordem (CV5): o presidente e o gerente que vê Candidatos (a permissão se confere acima).
    if (!vagasPodeIrA(a, e.nivel)) return false;
    // Contratos da loja (CX5): ao gerente, só o que ele abre na tela.
    if (!contratoPodeIrA(a, e.nivel)) return false;
    // Regras do salão e treino da equipe (ST5): ao gerente, só com a tela no perfil.
    if (!salaoPodeIrA(a, e)) return false;
    // As peças da pasta `pecas`: o perfil de agora, como a rota da tela de cada uma.
    if (!pecaPodeIrA(a, e)) return false;
    // Certidões e caixas do governo (G3), também.
    if (!governoPodeIrA(a, e.nivel)) return false;
    // Segurança dos alimentos (S5): ao gerente, só com a tela daquele assunto no perfil.
    if (!cozinhaPodeIrA(a, e)) return false;
    // A parte da nuvem da manutenção (M4): consertar ou trocar é do presidente, e os preços para comparar, de quem vê valores.
    if (!manutencaoPodeIrA(a, { nivel: e.nivel, veValores: e.verValores })) return false;
    if (ehAvisoDeSeguranca(a.tipo)) return e.nivel === 'presidente';
    if (a.barrou || a.entregas.some((x) => x.colaboradorId === e.colaboradorId)) return true;
    const r = ehTipoDeAviso(a.tipo) ? regras.get(a.tipo) : undefined;
    return !!r && [...r.destinos, ...(a.escaladoEm ? r.escalaPara : [])].includes(e.nivel as any);
  }

  private cartaoDoAviso(e: EscopoDoMister, a: AvisoDoBanco, ordens: OrdensDaPessoa, regra: RegraDoAviso | undefined, p: PropostaDaPessoa | undefined, agora: Date): CartaoParaVoce | null {
    const lido: AvisoLido = {
      id: a.id,
      tipo: a.tipo,
      aberto: a.aberto,
      ciente: Array.isArray(a.dados?.cientes) && a.dados.cientes.includes(e.colaboradorId),
      chegou: a.entregas.some((x) => x.ok && x.colaboradorId === e.colaboradorId),
      segurou: segurouPara(a, e.colaboradorId),
      respondeuSeFezFalta: a.respondeu,
    };
    const situacao = situacaoDoAviso(lido, ordens.calados, agora);
    if (!situacao) return null;
    const obrigatorio = ehAvisoObrigatorio(a.tipo);
    const esperando = situacao === 'espera';
    // Uma voz só (PV2c): o caso do Atendimento que a pessoa pediu para não receber só aparece aqui, e a plataforma não espera por ela.
    const casoCalado = situacao === 'guardado' && a.aberto && ehAvisoDaCentral(a.tipo);
    // Os botões do WhatsApp e, para o presidente, os da proposta que ainda vale (a de um aviso é sempre de um toque).
    const pendente = p && p.situacao === 'proposta' && new Date(p.venceEm).getTime() > agora.getTime() ? p : undefined;
    // Notas de compra (N3): o "Não conheço" (a IA pergunta o motivo) e o "Agora não" (a tela tem o dela) só valem na conversa. O "Agora não" do
    // fiscal e o "Mando a foto" das contas a pagar (C3) também.
    const soNaConversa = (id: string) => (ehAvisoDeNotaDeCompra(a.tipo) && botaoSoDaConversa(id)) || soDaConversaNosAplicativos(id) || soDaConversaNaReputacao(id) || soDaConversaNoFiscal(id) || contaSoNaConversa(id) || soDaConversaNaConciliacao(id) || soDaConversaNoGoverno(id) || soDaConversaNosPrazos(id) || soDaConversaNaSaude(id) || soDaConversaNoPacote(id) || soDaConversaNasTaxas(id) || soDaConversaNasCampanhasEVagas(id) || soDaConversaNasPecas(id);
    const doAviso = a.tipo === 'ponto_oficial_parou' ? [] : this.avisos.botoesDoAviso({ ...a, tenantId: e.tenantId }, e.nivel, e.colaboradorId).filter((b) => !soNaConversa(b.id));
    const adiado = situacao === 'andamento' && !lido.ciente ? ordens.calados.find((c) => c.escopo === 'caso' && c.alvo === a.id) : undefined;
    // A nota adiada até depois do último dia seguro: quem volta a falar dela, naquele dia, é o aviso obrigatório.
    const falaDaNota = adiado?.ate && ehAvisoDeNotaDeCompra(a.tipo) ? adiarAteODiaSeguro(a.dados)?.fala : undefined;
    // Contas a pagar (C3): o valor só a quem o vê, e sem prometer a mensagem seguinte. A venda ao lado do consumo (LD4), também. Nos outros
    // avisos, o texto é o gravado.
    // A parte da nuvem da manutenção (M4), também: e o botão que só pergunta, que não vale na tela, vira o lugar de continuar.
    const dito = a.detalhe && (ehDeUmaConta(a) || ehAvisoDoLeitor(a.tipo) || ehAvisoDaManutencaoNaNuvem(a.tipo) || ehAvisoDosAplicativos(a.tipo) || ehAvisoDaReputacao(a.tipo)) ? paraEstaPessoa(a.detalhe, a, { nivel: e.nivel, veValores: e.verValores, naTela: true }) : ehAvisoDasCompras(a.tipo) ? corpoDasCompras(a, leitorDoEscopo(e), 'tela') : a.detalhe;
    const { texto: detalhe, botoes: naTela } = manutencaoSemPergunta(a, { texto: dito, botoes: doAviso }, { naTela: true });
    const botoes = !a.aberto || (situacao === 'guardado' && !casoCalado) ? [] : pendente ? pendente.botoes : ehAvisoDasCompras(a.tipo) ? botoesDasCompras(a, leitorDoEscopo(e), 'tela') : naTela;
    return {
      id: `aviso:${a.id}`,
      fonte: 'aviso',
      situacao,
      tipo: a.tipo,
      // O prazo do pedido de dados sai no mesmo tipo dos papéis da loja, mas o assunto é outro.
      area: areaDoAviso(ehDosDados(a) ? 'dados_pedido_pronto' : a.tipo),
      unidadeId: a.unidadeId,
      loja: null,
      obrigatorio,
      titulo: a.titulo,
      porque: pendente ? [detalhe, pendente.titulo].filter(Boolean).join('\n\n') : detalhe,
      desde: a.abertoEm,
      ate: pendente ? pendente.venceEm : diaDoPrazo(a),
      semResposta: esperando || casoCalado ? this.seNinguemResponder(a, regra) : null,
      nota: adiado?.ate
        ? falaDaNota && dataNoFuso(new Date(adiado.ate as any)) > falaDaNota
          ? `Volto a falar disto em ${dataNaTela(falaDaNota)}, o último dia seguro.`
          : `Volto a falar disto em ${diaEHora(new Date(adiado.ate as any))}.`
        : situacao === 'guardado' && a.aberto
          ? 'Você pediu para não mandar isso. Ainda está aberto.'
          : lido.segurou && !lido.chegou
            ? NOTA_DO_SEGURADO[lido.segurou]
            : null,
      botoes: botoes.map((b) => ({ id: b.id, titulo: b.titulo, nivel: nivelNoCartao(b.id) })),
      podeCiente: esperando,
      podeAgoraNao: esperando && !obrigatorio,
      podeCalar: esperando && !obrigatorio,
      podeRefazer: esperando && e.nivel === 'presidente' && !pendente && !!p && (p.situacao === 'vencida' || p.situacao === 'proposta') && !!propostaDoAviso(a as any, { reinicioServe: false }),
      perguntaSeFezFalta: situacao === 'guardado' && !a.aberto,
    };
  }

  /** O que acontece sem resposta, pela regra de verdade da empresa. */
  private seNinguemResponder(a: AvisoDoBanco, r: RegraDoAviso | undefined): string {
    if (r?.escalaMin && r.escalaPara.length && !a.escaladoEm) {
      const quando = new Date(Date.parse(a.abertoEm) + r.escalaMin * 60_000);
      return `às ${horaNoFuso(quando)} vai também para ${r.escalaPara.map((d) => NOME_DO_DESTINO[d]).join(' e ')}`;
    }
    // Uma voz só (PV2c): o que a plataforma faz sozinha no fim do prazo, ou a fila do Atendimento.
    const doCaso = semRespostaNoCaso(a);
    if (doCaso) return doCaso;
    // Quando o fiscal chega (QF1 e QF2): a visita e o papel continuam onde estão, até alguém mexer.
    const doFiscal = semRespostaNaFiscalizacao(a);
    if (doFiscal) return doFiscal;
    // Dados pessoais da loja (CD1): o prazo da lei, ou o dia em que o gravador apaga.
    const dosDados = semRespostaNosDados(a, hojeISO());
    if (dosDados) return dosDados;
    // Saúde e segurança (SS1 e SS3): o Regem não marca o exame, não anota a data e não manda nada ao contador sozinho.
    const daSaude = semRespostaNaSaude(a);
    if (daSaude) return daSaude;
    // Segurança dos alimentos (S5): a medida, o lote e o caso esperam por uma pessoa.
    if (ehAvisoDaCozinha(a.tipo)) return seNinguemResponderNaCozinha(a);
    // Compras e fornecedores (F5): nada sai nem muda sozinho.
    const dasCompras = semRespostaNasCompras(a);
    if (dasCompras) return dasCompras;
    // Vencimentos (fase V2): o prazo do papel é a proposta — o que acontece sem resposta é o vencimento dele.
    if (ehAvisoDeVencimento(a.tipo) && typeof a.dados?.venceEm === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.dados.venceEm)) {
      const dasDatas = semRespostaDasDatas(a.dados);
      if (dasDatas) return dasDatas;
      return a.dados.marco === 'vencido'
        ? 'o papel já venceu: o aviso continua aberto até a baixa com o papel novo'
        : `o papel vence em ${dataNaTela(a.dados.venceEm)}; o aviso continua aberto até a baixa com o papel novo`;
    }
    // Notas de compra (N3): sem resposta, nada vai à SEFAZ — até o prazo, quando a compra passa a valer como feita (NS-7).
    if (ehAvisoDeNotaDeCompra(a.tipo)) {
      if (a.tipo === 'nota_compra_dia_seguro') {
        const varias = notasDoAviso(a.dados).length > 1;
        if (typeof a.dados?.prazo !== 'string') return `continua aberto até ${varias ? 'as notas serem respondidas' : 'a nota ser respondida'}`;
        return varias ? `a partir de ${dataNaTela(a.dados.prazo)} as compras passam a valer como feitas` : `em ${dataNaTela(a.dados.prazo)} a compra passa a valer como feita`;
      }
      const volta = adiarAteODiaSeguro(a.dados);
      return volta ? `nada vai à SEFAZ, e eu volto a falar em ${dataNaTela(volta.fala)}, o último dia seguro` : 'nada vai à SEFAZ; continua aberto até a nota ser respondida';
    }
    // Contas a pagar (C3), agenda de obrigações (O3) e conciliação (CN5): o que acontece com o dinheiro, e nunca "eu pago".
    return (
      semRespostaDoLeitor(a) || seNinguemResponderAConta(a, hojeISO()) || seNinguemResponderDaAgenda(a, hojeISO()) || (ehAvisoDoFiscal(a.tipo) && semRespostaNoFiscal(a.dados)) ||
      semRespostaDoCaixa(a) || semRespostaDoContrato(a) || semRespostaDoSalao(a) || semRespostaDaPeca(a) || semRespostaDasCampanhas(a) || semRespostaDasAutorizacoes(a) || semRespostaDasVagas(a) || semRespostaNaConciliacao(a) || semRespostaNoGoverno(a) || semRespostaNosPrazos(a) || semRespostaNoPacote(a) || semRespostaNosAplicativos(a) || semRespostaNasTaxas(a) || semRespostaNaReputacao(a) || (ehAvisoDaManutencao(a.tipo) && TEXTOS_DO_AVISO_DA_MANUTENCAO.semResposta) || semRespostaNaManutencao(a) || 'continua aberto até se resolver'
    );
  }

  // ───────────────────────────── as autorizações, os documentos e as sugestões ─────────────────────────────

  private cartaoDaProposta(p: PropostaDaPessoa, situacao: CartaoParaVoce['situacao']): CartaoParaVoce {
    const { titulo, porque } = partesDoTexto(p.titulo);
    const fim = p.concluidaEm ? ` às ${horaNoFuso(new Date(p.concluidaEm))} de ${diaMes(p.concluidaEm)}` : '';
    const desfecho =
      p.situacao === 'feita' ? `${frase(p.resultado) || 'Feito e conferido.'}${fim ? ` Respondido${fim}.` : ''}` : p.situacao === 'nao_deu' ? `Não deu: ${frase(p.resultado) || 'sem detalhe.'}` : null;
    return {
      id: `proposta:${p.id}`,
      fonte: 'proposta',
      situacao,
      tipo: p.procedimento,
      area: areaDaProposta(p.procedimento, p.parametros),
      unidadeId: p.unidadeId,
      loja: null,
      obrigatorio: false,
      titulo,
      porque: [porque, desfecho].filter(Boolean).join('\n\n') || null,
      desde: p.criadaEm,
      ate: situacao === 'espera' ? p.venceEm : null,
      semResposta: situacao === 'espera' ? 'o pedido vence e nada é feito' : null,
      nota: situacao === 'vencida' ? 'Venceu sem resposta, e nada foi feito. Se ainda fizer sentido, peça de novo pela conversa.' : situacao === 'andamento' ? 'Autorizado. Estou fazendo e confiro antes de dizer que deu certo.' : null,
      botoes: situacao !== 'espera' ? [] : p.nivel === 'pin' ? [{ id: `pin:${p.id}`, titulo: 'Conferir e autorizar', nivel: 'pin' }] : p.botoes.map((b) => ({ ...b, nivel: 'toque' as NivelDoBotao })),
      podeCiente: false,
      podeAgoraNao: false,
      podeCalar: false,
      podeRefazer: false,
      perguntaSeFezFalta: false,
    };
  }

  /**
   * As fotos que esperam a pessoa. Com a conferência das contas (C3), a cobrança que já é uma conta tem o cartão dela, e o dado que
   * faltou é perguntado a quem mandou a foto, também ao gerente. Sem ela, só o presidente manda foto.
   */
  private async lerDocumentos(e: EscopoDoMister): Promise<any[]> {
    const presidente = e.nivel === 'presidente';
    const contas = contasConferidasLigada();
    if (!presidente && !(contas && podeNasContas(e))) return [];
    const lojas = e.lojas.length ? sql`or d.unidade_id in (${sql.join(e.lojas.map((l) => sql`${l.id}::uuid`), sql`, `)})` : sql``;
    const faltaDela = sql`(d.situacao = 'falta' and d.tipo <> 'nota' and d.colaborador_id = ${e.colaboradorId}::uuid)`;
    const dasContas = !contas
      ? sql``
      : sql`and not exists (select 1 from conta_pagar c where c.tenant_id = d.tenant_id and c.documento_id = d.id)
             and ${presidente ? sql`(d.situacao = 'confirmar' or d.tipo = 'nota' or ${faltaDela})` : faltaDela}`;
    try {
      return linhas(
        await this.db.execute(sql`
          select d.id::text as id, d.tipo, d.situacao, d.unidade_id::text as "unidadeId", d.beneficiario, f.nome as fornecedor,
                 d.valor_centavos as "valorCentavos", d.vencimento::text as vencimento, ${iso('d.criado_em')} as "criadoEm"
            from mister_documento d
            left join fornecedor f on f.id = d.fornecedor_id and f.tenant_id = d.tenant_id
           where d.tenant_id = ${e.tenantId}::uuid and d.situacao in ('confirmar', 'falta') and (d.unidade_id is null ${lojas})
             and d.criado_em > clock_timestamp() - make_interval(days => ${DIAS}::int) ${dasContas}
           order by d.criado_em desc, d.id limit ${POR_FONTE}`),
      );
    } catch (err: any) {
      if (semTabela(err)) return [];
      throw err;
    }
  }

  private cartaoDoDocumento(d: any, veValores: boolean): CartaoParaVoce {
    const nota = d.tipo === 'nota';
    const quem = d.fornecedor ?? d.beneficiario ?? null;
    const valor = d.valorCentavos != null && veValores ? `R$ ${(Number(d.valorCentavos) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : null;
    const falta = d.situacao === 'falta';
    return {
      id: `documento:${d.id}`,
      fonte: 'documento',
      situacao: 'espera',
      tipo: String(d.tipo),
      area: nota ? 'Compras' : 'Financeiro',
      unidadeId: d.unidadeId ?? null,
      loja: null,
      obrigatorio: false,
      titulo: `${falta ? 'Falta um dado' : 'Confira antes de eu lançar'}: ${nota ? 'a nota' : 'a conta'}${quem ? ` de ${quem}` : ''}${valor ? `, ${valor}` : ''}`,
      porque: falta ? 'Li a foto que você mandou, e faltou uma informação. Responda na conversa do WhatsApp, que eu completo.' : 'É a foto que você mandou. Nada entra nas contas nem no estoque sem o seu toque.',
      desde: d.criadoEm,
      ate: d.vencimento ?? null,
      semResposta: nota ? 'a nota continua fora do estoque e das contas a pagar' : 'a conta continua fora das contas a pagar',
      nota: null,
      botoes: falta
        ? []
        : [
            { id: `doc:lancar:${d.id}`, titulo: 'Lançar', nivel: 'toque' },
            { id: `doc:outra:${d.id}`, titulo: 'Não lançar', nivel: 'toque' },
          ],
      podeCiente: false,
      podeAgoraNao: false,
      podeCalar: false,
      podeRefazer: false,
      perguntaSeFezFalta: false,
    };
  }

  private async lerSugestoes(e: EscopoDoMister): Promise<any[]> {
    try {
      return linhas(
        await this.db.execute(sql`
          select id::text as id, tipo, unidade_id::text as "unidadeId", dados, ${iso('enviado_em')} as "enviadoEm" from mister_padrao
           where tenant_id = ${e.tenantId}::uuid and colaborador_id = ${e.colaboradorId}::uuid and situacao = 'enviado'
             and enviado_em > clock_timestamp() - make_interval(days => ${SUGESTAO_DIAS}::int)
           order by enviado_em desc, id limit 50`),
      );
    } catch (err: any) {
      if (semTabela(err)) return [];
      throw err;
    }
  }

  private cartaoDaSugestao(e: EscopoDoMister, s: any): CartaoParaVoce | null {
    let texto: string;
    const comRecado = s.tipo === 'impressora_antes_do_fechamento' && (e.nivel === 'presidente' || podeAcessar(e.permissoes as any, 'mural'));
    try {
      texto = textoDaSugestao(s.dados, comRecado, e.verValores);
    } catch (err: any) {
      this.logger.warn(`a sugestão ${s.id} não foi montada na tela — ${err?.message ?? err}`);
      return null;
    }
    const { porque } = partesDoTexto(texto);
    const corpo = partesDoTexto(porque ?? texto);
    return {
      id: `sugestao:${s.id}`,
      fonte: 'sugestao',
      situacao: 'espera',
      tipo: String(s.tipo),
      area: areaDoAviso(s.tipo),
      unidadeId: s.unidadeId ?? null,
      loja: null,
      obrigatorio: false,
      titulo: corpo.titulo,
      porque: corpo.porque,
      desde: s.enviadoEm,
      ate: null,
      semResposta: 'nada muda',
      nota: null,
      botoes: botoesDoPadrao(s.tipo, s.id, comRecado).map((b) => ({ ...b, nivel: 'toque' as NivelDoBotao })),
      podeCiente: false,
      podeAgoraNao: false,
      podeCalar: true,
      podeRefazer: false,
      perguntaSeFezFalta: false,
    };
  }

  /**
   * As regras e os lembretes DESTA pessoa que não foram ao WhatsApp porque o Mister estava parado. Da regra, só o nome (o texto
   * pode ter valores, e quem perdeu o acesso não os lê por aqui); do lembrete, o que ela mesma escreveu.
   */
  private async lerRecados(e: EscopoDoMister): Promise<any[]> {
    try {
      return linhas(
        await this.db.execute(sql`
          select * from (
            select v.id::text as id, 'regra' as tipo, r.titulo as rotulo, null::text as alvo, null::text as estado, ${iso('v.criado_em')} as em, v.criado_em as ordem
              from mister_regra_envio v
              join mister_regra r on r.id = v.regra_id and r.tenant_id = v.tenant_id
             where v.tenant_id = ${e.tenantId}::uuid and v.colaborador_id = ${e.colaboradorId}::uuid and v.resultado = ${GUARDADO_COM_O_MISTER_PARADO}
               and v.criado_em > clock_timestamp() - make_interval(days => ${DIAS}::int)
            union all
            select g.id::text, g.tipo, g.rotulo, g.alvo, g.estado, ${iso('coalesce(g.avisado_em, g.quando)')}, coalesce(g.avisado_em, g.quando)
              from mister_vigia g
             where g.tenant_id = ${e.tenantId}::uuid and g.colaborador_id = ${e.colaboradorId}::uuid and g.resultado = ${GUARDADO_COM_O_MISTER_PARADO}
               and g.quando > clock_timestamp() - make_interval(days => ${DIAS}::int)
          ) x order by x.ordem desc, x.id limit ${POR_FONTE}`),
      );
    } catch (err: any) {
      if (semTabela(err)) return [];
      throw err;
    }
  }

  private cartaoDoRecado(r: any): CartaoParaVoce {
    const texto = r.tipo === 'regra' ? `A sua regra avisou: ${r.rotulo}` : r.tipo === 'lembrete' ? textoDoLembreteNaHora(String(r.rotulo)) : textoDaMudanca(String(r.alvo), String(r.rotulo), String(r.estado ?? ''), null);
    const { titulo, porque } = partesDoTexto(texto);
    return {
      id: `recado:${r.id}`,
      fonte: 'recado',
      situacao: 'guardado',
      tipo: String(r.tipo),
      area: null,
      unidadeId: null,
      loja: null,
      obrigatorio: false,
      titulo,
      porque,
      desde: r.em,
      ate: null,
      semResposta: null,
      nota: NOTA_DO_SEGURADO.parado,
      botoes: [],
      podeCiente: false,
      podeAgoraNao: false,
      podeCalar: false,
      podeRefazer: false,
      perguntaSeFezFalta: false,
    };
  }

  // ───────────────────────────── o cartão pedido pela tela ─────────────────────────────

  private lerId(id: string): { fonte: FonteDoCartao; uuid: string } {
    const m = /^(aviso|proposta|documento|sugestao|recado|plano|conta):(.+)$/.exec(String(id ?? ''));
    if (!m || !UUID.test(m[2])) throw new NotFoundException('Não achei isso.');
    return { fonte: m[1] as FonteDoCartao, uuid: m[2].toLowerCase() };
  }

  /** O cartão como está agora para ESTA pessoa — é a conferência de quem pode, refeita a cada ação. */
  private async cartao(e: EscopoDoMister, id: string): Promise<CartaoParaVoce> {
    this.lerId(id);
    const c = (await this.itens(e)).itens.find((i) => i.id === id);
    if (!c) throw new NotFoundException('Isto não está mais esperando por você. Atualize a tela.');
    return c;
  }

  /** "Ver de onde veio": o que o Regem viu, por que chegou à pessoa e o caminho. */
  async detalhe(user: AuthUser, id: string) {
    const e = await this.escopo(user);
    const c = await this.cartao(e, id);
    const { fonte, uuid } = this.lerId(id);
    if (fonte !== 'aviso') {
      const origem = {
        proposta: 'Nasceu de um pedido feito pela conversa com o Mister.',
        documento: 'Nasceu de uma foto que você mandou ao Mister.',
        sugestao: 'O Mister percebeu que isto se repete, e sugere uma vez.',
        recado: 'Nasceu de uma regra ou de um lembrete que você pediu ao Mister.',
        plano: 'Você pediu o próximo plano ao Mister; o Liame monta e responde. Só você recebe a resposta.',
        conta: 'Nasceu de uma cobrança que chegou ao Regem.',
      }[fonte];
      const texto = {
        proposta: 'O pedido foi montado',
        documento: 'A foto chegou',
        sugestao: 'O Mister sugeriu a você',
        recado: 'Chegou a hora, com o Mister parado',
        plano: 'Você pediu o plano',
        conta: 'A cobrança chegou',
      }[fonte];
      return { cartao: c, porQue: origem, caminho: [{ quando: c.desde, texto }] };
    }
    const [a] = await this.lerAvisos(e, uuid);
    const regra = ehTipoDeAviso(c.tipo) ? (await this.config.regrasDe([e.tenantId])).get(e.tenantId)!.get(c.tipo) : undefined;
    const vai = regra ? regra.destinos.map((d) => NOME_DO_DESTINO[d]).join(', ') : 'WhatsApp do presidente';
    return {
      cartao: c,
      porQue: c.obrigatorio ? `É um aviso obrigatório: o Mister não pode calar. Vai para: ${vai}.` : `Em "Avisos e relatórios", este aviso vai para: ${vai}.`,
      caminho: [{ quando: c.desde, texto: 'O Regem percebeu' }, ...trilhaDoAviso(a?.entregas ?? []).map((t) => ({ quando: t.em, texto: `${t.fase}: ${t.destino}${t.ok ? '' : ' (não saiu)'}${t.nota ? `, ${t.nota}` : ''}` }))].slice(-12),
    };
  }

  // ───────────────────────────── responder ─────────────────────────────

  /** Quem toca pela tela: o próprio vínculo da pessoa logada, só nesta empresa. Sem o WhatsApp ligado, o Mister não a conhece. */
  async quem(e: EscopoDoMister): Promise<QuemTocou> {
    const w = await this.meuWhatsapp(e);
    if (!w) throw new ConflictException('Para responder pelo Mister, ligue o seu WhatsApp em Mister › Pessoas.');
    const [l] = linhas(await this.db.execute(sql`select unidade_id::text as "unidadeId" from colaborador where id = ${e.colaboradorId}::uuid and tenant_id = ${e.tenantId}::uuid`));
    return { telefone: w.telefone, vinculos: [{ tenantId: e.tenantId, colaboradorId: e.colaboradorId, unidadeId: l?.unidadeId ?? null, nivel: e.nivel as any, empresa: e.empresa }], wamid: null };
  }

  /**
   * O toque num botão. Ou é um botão do próprio cartão, ou é a continuação do que o Mister acabou de responder à tela: nos dois
   * casos, quem trata é o dono do botão, com as conferências dele (a proposta é desta empresa? esta pessoa pode? ainda vale?).
   */
  async tocar(user: AuthUser, id: string, botao: unknown): Promise<{ respostas: Resposta[] }> {
    const e = await this.escopo(user);
    const { fonte, uuid } = this.lerId(id);
    if (typeof botao !== 'string' || botao.length > 120 || !this.entrada.ehBotaoDaTela(botao)) throw new BadRequestException('Botão desconhecido.');
    const c = (await this.itens(e)).itens.find((i) => i.id === id);
    const quem = await this.quem(e);
    if (await this.entrada.misterParado({ tenantId: e.tenantId, unidadeId: c?.unidadeId ?? quem.vinculos[0].unidadeId }, botao)) throw new ConflictException(FRASE_DO_MISTER_PARADO);
    const { valor: tratado, anotou } = await this.preferencia.noToque(() => this.numero.comEco(quem.telefone, () => this.entrada.tocarPelaTela(botao, quem)));
    const { valor, respostas } = tratado;
    if (!valor) throw new NotFoundException('Isto não está mais esperando por você. Atualize a tela.');
    if (anotou) return { respostas };
    if (c?.botoes.some((b) => b.id === botao)) {
      const nao = /:(nao|outra|naoeste)(:|$)/.test(botao);
      await this.preferencia.anotar(e, { sinal: nao ? 'recusou' : 'aceitou', onde: 'tela', assunto: c.tipo, ref: uuid });
    } else await this.preferencia.anotar(e, { sinal: 'tocou', onde: 'tela', assunto: c?.tipo ?? fonte, ref: uuid });
    return { respostas };
  }

  /** "Ciente": só o aviso aberto que espera por esta pessoa. Vale também para a faixa da tela da loja (o mesmo registro). */
  async ciente(user: AuthUser, id: string): Promise<{ ok: true }> {
    const e = await this.escopo(user);
    const c = await this.cartao(e, id);
    if (!c.podeCiente) throw new ConflictException('Isto já saiu da sua espera. Atualize a tela.');
    const { uuid } = this.lerId(id);
    await this.db.execute(sql`
      update mister_aviso set dados = jsonb_set(coalesce(dados, '{}'::jsonb), '{cientes}',
                                coalesce(dados -> 'cientes', '[]'::jsonb) || to_jsonb(${e.colaboradorId}::text))
       where id = ${uuid}::uuid and tenant_id = ${e.tenantId}::uuid and situacao = 'aberto'
         and not coalesce(dados -> 'cientes', '[]'::jsonb) @> to_jsonb(${e.colaboradorId}::text)`);
    await this.preferencia.anotar(e, { sinal: 'ciente', onde: 'tela', assunto: c.tipo, ref: uuid });
    return { ok: true };
  }

  /** "Agora não": volta amanhã de manhã, no último dia com folga, ou não fala mais deste caso. */
  async agoraNao(user: AuthUser, id: string, quando: unknown): Promise<{ volta: string | null }> {
    const e = await this.escopo(user);
    const c = await this.cartao(e, id);
    if (!c.podeAgoraNao) throw new ConflictException('Este aviso não pode esperar.');
    const { uuid } = this.lerId(id);
    let dia: string | null;
    if (quando === 'nunca') dia = null;
    else if (quando === 'amanha') dia = somarDias(hojeISO(), 1);
    else if (quando === 'ultimo_dia' && c.ate?.length === 10 && c.ate > somarDias(hojeISO(), 1)) dia = c.ate;
    else throw new BadRequestException('Escolha quando eu volto a falar disto.');
    // Notas de compra (N3, NS-4): no último dia seguro quem fala é o aviso obrigatório das 9h; este fica calado até o dia seguinte.
    const daNota = quando === 'ultimo_dia' && ehAvisoDeNotaDeCompra(c.tipo) ? adiarAteODiaSeguro((await this.lerAvisos(e, uuid))[0]?.dados) : null;
    const ate = dia ? await this.instante(`${daNota?.ate ?? dia}T${HORA_DE_VOLTAR}:00`) : null;
    await this.preferencia.calar(e, { escopo: 'caso', alvo: uuid, motivo: 'agora_nao', ate });
    await this.preferencia.anotar(e, { sinal: 'adiou', onde: 'tela', assunto: c.tipo, ref: uuid });
    const volta = daNota ? await this.instante(`${daNota.fala}T09:00:00`) : ate;
    return { volta: volta ? volta.toISOString() : null };
  }

  /** "Não me mande isso": só hoje (este tipo), só este caso, ou a área inteira. Continua na tela. */
  async calar(user: AuthUser, id: string, oque: unknown): Promise<{ ok: true }> {
    const e = await this.escopo(user);
    const c = await this.cartao(e, id);
    if (!c.podeCalar) throw new ConflictException(c.obrigatorio ? 'O aviso obrigatório não se cala. Só PARAR AVISOS tira do WhatsApp.' : 'Isto já saiu da sua espera. Atualize a tela.');
    const { fonte, uuid } = this.lerId(id);
    if (oque === 'hoje') await this.preferencia.calar(e, { escopo: 'tipo', alvo: c.tipo, motivo: 'nao_mande', ate: await this.instante(`${somarDias(hojeISO(), 1)}T00:00:00`) });
    else if (oque === 'area' && c.area) await this.preferencia.calar(e, { escopo: 'area', alvo: c.area, motivo: 'nao_mande', ate: null });
    else if (oque === 'caso' && fonte === 'aviso') await this.preferencia.calar(e, { escopo: 'caso', alvo: uuid, motivo: 'nao_mande', ate: null });
    else throw new BadRequestException('Escolha o que eu paro de mandar.');
    await this.preferencia.anotar(e, { sinal: 'calou', onde: 'tela', assunto: oque === 'area' ? String(c.area) : c.tipo, ref: uuid });
    return { ok: true };
  }

  /** "Fez falta" e "Tudo bem" no que ficou só aqui. O que ela mesma calou e fez falta volta a ir. */
  async fezFalta(user: AuthUser, id: string, sim: unknown): Promise<{ texto: string }> {
    if (typeof sim !== 'boolean') throw new BadRequestException('Diga se fez falta.');
    const e = await this.escopo(user);
    const c = await this.cartao(e, id);
    if (!c.perguntaSeFezFalta) throw new ConflictException('Isto já foi respondido. Atualize a tela.');
    const { uuid } = this.lerId(id);
    await this.preferencia.anotar(e, { sinal: sim ? 'fez_falta' : 'tudo_bem', onde: 'tela', assunto: c.tipo, ref: uuid });
    if (!sim) return { texto: 'Certo. Esse tipo de coisa continua só aqui.' };
    const ordens = (await this.preferencia.ordens(e)).calados.filter((o) => o.motivo === 'nao_mande' && ((o.escopo === 'area' && o.alvo === c.area) || (o.escopo === 'tipo' && o.alvo === c.tipo)));
    for (const o of ordens) await this.preferencia.voltarAQuerer(e, o.id);
    return { texto: ordens.length ? 'Anotado. Voltei a mandar isso no seu WhatsApp.' : 'Anotado. Vou levar isso em conta.' };
  }

  /** "Montar de novo": a proposta de um aviso que ainda está aberto e venceu sem resposta. */
  async deNovo(user: AuthUser, id: string): Promise<{ ok: true }> {
    const e = await this.escopo(user);
    const c = await this.cartao(e, id);
    if (!c.podeRefazer) throw new ConflictException('Isto não dá para refazer por aqui. Peça de novo pela conversa.');
    const [a] = await this.lerAvisos(e, this.lerId(id).uuid);
    if (!a || !(await this.propostas.propor({ id: a.id, tenantId: e.tenantId, unidadeId: a.unidadeId, tipo: a.tipo, chave: a.chave }))) throw new ConflictException('Não consegui montar de novo agora. Tente daqui a pouco.');
    return { ok: true };
  }

  // ───────────────────────────── o PIN ─────────────────────────────

  private async propostaComPin(user: AuthUser, id: string): Promise<{ e: EscopoDoMister; uuid: string }> {
    const e = await this.escopo(user);
    const { fonte, uuid } = this.lerId(id);
    if (fonte !== 'proposta') throw new NotFoundException('Este pedido não pede o PIN.');
    return { e, uuid };
  }

  async verComPin(user: AuthUser, id: string) {
    const { e, uuid } = await this.propostaComPin(user, id);
    return this.propostas.verPelaTela(uuid, e.tenantId, e.colaboradorId);
  }

  async autorizarComPin(user: AuthUser, id: string, dto: { versao?: unknown; pin?: unknown }) {
    const { e, uuid } = await this.propostaComPin(user, id);
    const quem = await this.quem(e);
    const { valor } = await this.numero.comEco(quem.telefone, () => this.propostas.autorizarPelaTela(uuid, e.tenantId, e.colaboradorId, dto?.versao, dto?.pin));
    if (['fazendo', 'feito', 'naodeu'].includes(valor.estado)) await this.preferencia.anotar(e, { sinal: 'aceitou', onde: 'tela', assunto: 'pin', ref: uuid });
    return valor;
  }

  async recusarComPin(user: AuthUser, id: string) {
    const { e, uuid } = await this.propostaComPin(user, id);
    const quem = await this.quem(e);
    const { valor } = await this.numero.comEco(quem.telefone, () => this.propostas.naoAutorizarPelaTela(uuid, e.tenantId, e.colaboradorId));
    await this.preferencia.anotar(e, { sinal: 'recusou', onde: 'tela', assunto: 'pin', ref: uuid });
    return valor;
  }

  // ───────────────────────────── quando ele pode falar ─────────────────────────────

  /** O horário de ficar quieto e o que a pessoa calou: só dela (nem o presidente vê o do gerente, D-AG-42). */
  async quando(user: AuthUser) {
    const { calados, ...resto } = await this.ordensNaTela(await this.escopo(user));
    return { ...resto, calados: calados.map(({ alvo: _alvo, assunto: _assunto, ...c }) => c) };
  }

  /** As ordens da pessoa com o nome de cada uma; `alvo` e `assunto` são para a conversa (`mister-meus-avisos.service.ts`). */
  async ordensNaTela(e: EscopoDoMister) {
    const [o, w] = await Promise.all([this.preferencia.ordens(e), this.meuWhatsapp(e)]);
    const casos = o.calados.filter((c) => c.escopo === 'caso').map((c) => c.alvo).filter((x) => UUID.test(x));
    const titulos = new Map<string, string>(
      casos.length
        ? linhas(await this.db.execute(sql`select id::text as id, titulo from mister_aviso where tenant_id = ${e.tenantId}::uuid and id in (${sql.join(casos.map((x) => sql`${x}::uuid`), sql`, `)})`)).map((l) => [l.id, l.titulo])
        : [],
    );
    return {
      quieto: o.quieto,
      sugerido: QUIETO_SUGERIDO,
      whatsapp: { ligado: !!w, pausadoEm: w?.pausadoEm ?? null },
      calados: o.calados.map((c) => ({
        id: c.id,
        escopo: c.escopo,
        motivo: c.motivo,
        texto: c.escopo === 'area' ? `Tudo de ${c.alvo}` : c.escopo === 'caso' ? (titulos.get(c.alvo) ?? 'Um aviso que já se resolveu') : nomeDoTipo(c.alvo),
        ate: c.ate ? new Date(c.ate as any).toISOString() : null,
        desde: c.criadoEm,
        alvo: c.alvo,
        assunto: c.escopo === 'area' ? c.alvo : c.escopo === 'tipo' ? areaDoAviso(c.alvo) : null,
      })),
    };
  }

  async salvarQuieto(user: AuthUser, dto: unknown) {
    await this.preferencia.salvarQuieto(await this.escopo(user), dto);
    return this.quando(user);
  }

  async voltarAMandar(user: AuthUser, caladoId: string) {
    const e = await this.escopo(user);
    if (!UUID.test(String(caladoId))) throw new NotFoundException('Não achei isso.');
    const v = await this.preferencia.voltarAQuerer(e, caladoId);
    if (!v) throw new NotFoundException('Isto já voltou a ir para o seu WhatsApp.');
    await this.preferencia.anotar(e, { sinal: 'voltou_a_querer', onde: 'tela', assunto: v.escopo === 'caso' ? 'caso' : v.alvo, ref: v.escopo === 'caso' ? v.alvo : null });
    return this.quando(user);
  }

  /** "Voltar a receber", de quem respondeu PARAR AVISOS: só o próprio vínculo, com a mesma trilha do VOLTAR AVISOS. */
  async voltarAReceber(user: AuthUser): Promise<{ ok: true }> {
    const e = await this.escopo(user);
    const [v] = linhas(
      await this.db.execute(sql`
        update mister_vinculo set pausado_em = null, atualizado_em = now()
         where tenant_id = ${e.tenantId}::uuid and colaborador_id = ${e.colaboradorId}::uuid and ligado_em is not null and pausado_em is not null returning id::text as id`),
    );
    if (v)
      await this.auditoria.registrar({ tenantId: e.tenantId, atorId: e.colaboradorId, atorPerfil: e.nivel, tipo: 'mister', acao: 'mister_whatsapp_voltou', entidadeTipo: 'mister_vinculo', entidadeId: v.id, detalhe: { pela: 'tela' } });
    return { ok: true };
  }

  // ───────────────────────────── o que o Mister faz por você (só o presidente) ─────────────────────────────

  async oQueFaz(user: AuthUser) {
    const mes = `${hojeISO().slice(0, 7)}-01`;
    const [{ avisos }, { relatorios }, ia, contas, dolar] = await Promise.all([
      this.config.daTela(user.tenantId),
      this.relatorios.daTela(user.tenantId),
      this.ia.uso(user.tenantId, mes, hojeISO()),
      this.db
        .execute(sql`
          select tipo, count(*)::int as total, count(*) filter (where situacao = 'resolvido')::int as resolvidos from mister_aviso
           where tenant_id = ${user.tenantId}::uuid and aberto_em >= ${instanteDe(`${mes} 00:00:00`)} group by tipo`)
        .then(linhas),
      dolarGuardado(this.db),
    ]);
    const iaDoMesUsd = ia.itens.filter((i) => i.origem === 'lojista' && i.recurso.startsWith('mister')).reduce((s, i) => s + (i.custoEstimadoUsd ?? 0), 0);
    const conta = new Map(contas.map((c: any) => [c.tipo, c]));
    return {
      tarefas: [
        ...FAZ_PELOS_AVISOS.flatMap((f) => {
          const a = avisos.find((x) => x.tipo === f.tipo);
          if (!a?.jaFunciona) return [];
          const c: any = conta.get(f.tipo);
          return [{ id: `aviso:${f.tipo}`, titulo: f.titulo, detalhe: a.regra.ligado ? contaDoMes(Number(c?.total) || 0, Number(c?.resolvidos) || 0) : 'Desligado.', ligado: a.regra.ligado }];
        }),
        ...FAZ_PELOS_RELATORIOS.flatMap((f) => {
          const r = relatorios.find((x) => x.tipo === f.tipo);
          return r ? [{ id: `relatorio:${f.tipo}`, titulo: f.titulo, detalhe: r.regra.ligado ? `Às ${r.regra.hora}, em uma mensagem só.` : 'Desligado. Usa a IA da sua empresa.', ligado: r.regra.ligado }] : [];
        }),
      ],
      // Notas de compra (N3): o último dia seguro da nota só entra na lista com as notas pela SEFAZ ligadas. Contas a pagar (C3): o de
      // corte e o do fornecedor, com a conferência ligada. Conciliação (CN5): o repasse retido, com ela ligada. Agenda de obrigações (O3): o
      // do que vence, com a agenda ligada.
      obrigatorios: [
        ...OBRIGATORIOS_NA_TELA,
        ...(notasSefazDisponivel() ? [OBRIGATORIO_DAS_NOTAS] : []),
        ...(contasConferidasLigada() ? OBRIGATORIOS_DAS_CONTAS : []),
        ...(conciliacaoDisponivel() ? [OBRIGATORIO_DA_CONCILIACAO] : []),
        ...(agendaObrigacoesLigada() ? [OBRIGATORIO_DA_AGENDA] : []),
      ],
      // O que o Mister gastou da chave de IA da empresa no mês, pela tabela de preços (a mesma conta de "IA e uso").
      iaDoMesUsd,
      // Em reais, pelo último dólar do Banco Central (mig 672), como "IA e uso" mostra. Sem nenhum lido, a tela fica com o dólar.
      iaDoMesReais: dolar ? iaDoMesUsd * dolar.venda : null,
    };
  }

  /** Liga ou desliga pelo MESMO serviço de "Avisos e relatórios" (a conferência e a auditoria são as de lá). */
  async ligarOuDesligar(user: AuthUser, id: string, ligado: unknown) {
    if (typeof ligado !== 'boolean') throw new BadRequestException('Diga se fica ligado ou desligado.');
    const [de, tipo] = String(id).split(':');
    if (de === 'aviso' && FAZ_PELOS_AVISOS.some((f) => f.tipo === tipo)) {
      const a = (await this.config.daTela(user.tenantId)).avisos.find((x) => x.tipo === tipo)!;
      await this.config.salvar(user, { regras: [{ tipo, ...a.regra, ligado }] });
    } else if (de === 'relatorio' && FAZ_PELOS_RELATORIOS.some((f) => f.tipo === tipo)) {
      const r = (await this.relatorios.daTela(user.tenantId)).relatorios.find((x) => x.tipo === tipo)!;
      await this.relatorios.salvar(user, { relatorios: [{ tipo, ...r.regra, ligado }] });
    } else throw new NotFoundException('Não achei isso.');
    return this.oQueFaz(user);
  }

  /** O instante de um horário do relógio da operação (a conta de fuso é do banco). */
  async instante(relogio: string): Promise<Date> {
    const [l] = linhas(await this.db.execute(sql`select to_char(${instanteDe(relogio)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as em`));
    return new Date(l.em);
  }
}

const diaMes = (isoOuDia: string): string => {
  const d = isoOuDia.length === 10 ? isoOuDia : dataNoFuso(new Date(isoOuDia));
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
};
export const diaEHora = (d: Date): string => `${diaMes(d.toISOString())}, às ${horaNoFuso(d)}`;
/** O resultado gravado vira frase: maiúscula no começo e ponto no fim. */
const frase = (t: string | null): string => {
  const s = String(t ?? '').trim();
  return s ? `${s[0].toUpperCase()}${s.slice(1)}${/[.!?…]$/.test(s) ? '' : '.'}` : '';
};
/** O dia até quando faz diferença responder, quando o aviso tem um. */
function diaDoPrazo(a: AvisoDoBanco): string | null {
  if (ehAvisoDaCentral(a.tipo)) return prazoDoCaso(a);
  if (ehAvisoDasCompras(a.tipo)) return prazoDasCompras(a);
  if (ehAvisoDasContas(a.tipo)) return prazoDoAvisoDaConta(a);
  if (ehAvisoDoLeitor(a.tipo)) return prazoDoAvisoDoLeitor(a);
  if (ehDosDados(a)) return prazoDoAvisoDosDados(a);
  if (ehAvisoDaSaude(a.tipo)) return prazoDoAvisoDaSaude(a);
  if (ehAvisoDaAgenda(a.tipo)) return prazoDoAvisoDaAgenda(a);
  if (ehAvisoDoCaixa(a.tipo)) return prazoDoAvisoDoCaixa(a);
  if (ehAvisoDoContrato(a.tipo)) return prazoDoAvisoDoContrato(a);
  if (ehAvisoDoSalao(a.tipo)) return prazoDoAvisoDoSalao(a);
  if (ehAvisoDaPeca(a.tipo)) return prazoDaPeca(a);
  if (ehAvisoDaCozinha(a.tipo)) return prazoNaCozinha(a);
  const d = a.tipo === 'boleto_vencendo' ? a.dados?.vencimento : a.tipo === 'feriado_chegando' || ehAvisoDaManutencao(a.tipo) || ehAvisoDaManutencaoNaNuvem(a.tipo) ? a.dados?.data : ehAvisoDeNotaDeCompra(a.tipo) ? a.dados?.ultimoDiaSeguro : (prazoDoFiscal(a) ?? prazoDaConciliacao(a) ?? prazoDoGoverno(a) ?? prazoDosPrazos(a) ?? prazoDoPacote(a) ?? prazoDasTaxas(a) ?? prazoDosAplicativos(a) ?? prazoDasCampanhas(a) ?? prazoDasVagas(a) ?? prazoDaReputacao(a));
  return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}
/** O nome do aviso como "Avisos e relatórios" mostra; a sugestão não tem um. */
export const nomeDoTipo = (tipo: string): string => (ehTipoDeAviso(tipo) ? tipoDoAviso(tipo).titulo : 'Uma sugestão do Mister');

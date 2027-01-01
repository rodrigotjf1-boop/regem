import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { dataNoFuso, somarDias } from '../../common/data';
import { aberturaDeAgora, especiaisDoTipo } from '../../common/horario-da-data';
import { ehServidorLocal } from '../../common/modo';
import { lerDiasEspeciais } from '../cardapio/dias-especiais';
import { FalhaDaIa, IaEmpresaService, PedidoDeIa } from '../ia/ia-empresa.service';
import { gastoDeHojeUsd } from '../ia/gasto-do-recurso';
import { MODELO_MAIS_CARO, MotivoDaFalha, custoEstimadoUsd } from '../ia/ia.regras';
import { AREAS, Area, areaDoAviso, areaDoProcedimento, ehArea } from './mister-areas';
import {
  ComparacaoDaDecisao,
  DecisaoLida,
  DestinoDaDecisao,
  FILA_MAX,
  FatoDaDecisao,
  LeituraUm,
  MomentoDaDecisao,
  NumerosDaArea,
  ORIGENS_DA_DECISAO,
  QuadroDaPessoa,
  RECURSO_DA_DECISAO,
  ULTIMAS_MAX,
  areaDaFila,
  comparar,
  lerDecisoes,
  lerLeituraUm,
  pedidoDaLeitura1,
  pedidoDaLeitura2,
  tetoDaDecisaoUsd,
  versaoDaDecisao,
} from './mister-decisao';
import { MisterConversaConfigService } from './mister-conversa-config.service';
import { EscopoDoMister, MisterFerramentasService } from './mister-ferramentas.service';
import { modeloDaDecisao, modeloDasPerguntas } from './mister-laco';
import { MisterMemoriaService } from './mister-memoria.service';
import { partesDoTexto } from './mister-para-voce';
import { textoDaSugestao } from './mister-padroes';
import { ehTipoDeAviso, tipoDoAviso } from './mister-avisos.regras';
import { ehAvisoDasCompras } from './mister-avisos-compras';
import { ehAvisoDaConciliacao } from './mister-avisos-recebiveis';
import { ehAvisoDaCozinha } from './mister-avisos-cozinha';
import { ehAvisoDoGoverno } from './mister-avisos-governo';
import { ehAvisoDosPrazos } from './mister-avisos-prazos';
import { ehAvisoDoPacote } from './mister-avisos-pacote';
import { ehAvisoDasTaxas } from './mister-avisos-taxas';
import { ehAvisoDasCampanhas } from './mister-avisos-campanhas';
import { ehAvisoDasVagas } from './mister-avisos-vagas';
import { ehAvisoDosAplicativos } from './mister-avisos-aplicativos';
import { ehAvisoDaReputacao } from './mister-avisos-reputacao';
import { ehAvisoDoCaixa } from './mister-avisos-caixa';
import { ehAvisoDoContrato } from './mister-avisos-contratos';
import { ehAvisoDoSalao } from './mister-avisos-salao';
import { ehAvisoDaPeca } from './pecas/pecas';
import { ehAvisoDaSaude, prazoDoAvisoDaSaude } from './mister-avisos-saude';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { AVISOS_OBRIGATORIOS } from './mister-travas';
import { linhaNaConversa } from './perfil/perfil.regras';
import { MisterPerfilService } from './perfil/perfil.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A IA DECIDE, EM TESTE (fase AG2, passo 3; mig 595; as regras em `mister-decisao.ts`). A cada 5 minutos, o que o Mister mandou por
// conta própria (o diário, `mister_diario`) passa pelas duas leituras, e a decisão fica em `mister_decisao`. NADA sai diferente: o
// aviso já foi pela regra de sempre, e este serviço não manda mensagem, não cala e não muda aviso nenhum.
//
//  • Só a empresa que ligou ("A IA escolhe o que vira mensagem" = em teste; nasce desligada). Quem paga é a chave de IA dela, com
//    teto por dia conferido ANTES de cada chamada (V129).
//  • A linha é pega por gravação condicional (o índice único por linha do diário): duas cópias da API não pagam a mesma leitura duas
//    vezes, e quem perdeu a vez no meio não grava por cima.
//  • A leitura 1 é do FATO, não da pessoa: o presidente e o gerente que receberam o mesmo aviso usam a mesma.
//  • O que a IA vê é o que a pessoa recebeu, mais o que ela mesma disse e fez — com o acesso de AGORA. Perfil de um não entra no quadro
//    do outro.
//  • Falha de passagem: tenta de novo em 10 min, até 3 vezes. Chave parada, sem crédito ou teto: a linha fecha como "sem IA", com o motivo.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any): boolean => ['42P01', '42703'].includes(e?.code) || ['42P01', '42703'].includes(e?.cause?.code);

const JANELA_MIN = 60;
const ESPERA_MIN = 10;
const TENTATIVAS = 3;
const POR_VOLTA = 100;
const NUMEROS_DIAS = 60;
/** A lista "o que ela faria" na tela. */
export const DECISOES_NA_TELA_DIAS = 14;
const DECISOES_NA_TELA = 100;
const PARADAS: readonly MotivoDaFalha[] = ['sem_chave', 'chave_recusada', 'sem_credito', 'teto_atingido', 'agente_parado'];

interface LinhaPega {
  id: string;
  tenantId: string;
  colaboradorId: string;
  unidadeId: string | null;
  origem: string;
  assunto: string;
  ref: string;
  fase: string | null;
  em: string;
  pegaEm: string;
}
interface FatoLido {
  titulo: string;
  detalhe: string | null;
  desde: string;
  prazo: string | null;
}
/** A empresa parou nesta volta (sem chave, sem crédito, no teto): o que falta dela fecha como "sem IA". */
class ParouAEmpresa extends Error {
  constructor(readonly motivo: string) {
    super(motivo);
  }
}

const iso = (c: string) => sql.raw(`to_char(${c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);
const RELOGIO = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', hour: '2-digit', minute: '2-digit', hour12: false });

@Injectable()
export class MisterDecisaoService {
  private readonly logger = new Logger('MisterDecisao');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly ia: IaEmpresaService,
    private readonly config: MisterConversaConfigService,
    private readonly memoria: MisterMemoriaService,
    private readonly preferencia: MisterPreferenciaService,
    private readonly ferramentas: MisterFerramentasService,
    @Optional() private readonly perfil?: MisterPerfilService,
  ) {}

  // ONDE RODA: só na nuvem.
  @Cron('*/5 * * * *')
  async volta(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.decidir();
    } catch (e: any) {
      if (!semTabela(e)) this.logger.error(`a volta da decisão parou — ${e?.message ?? e}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }

  /** Uma volta. `soDaEmpresa` é só do teste. Devolve quantas decisões gravou. */
  async decidir(soDaEmpresa?: string): Promise<number> {
    await this.fecharAsAbandonadas(soDaEmpresa);
    const pegas = await this.pegar(soDaEmpresa);
    const porEmpresa = new Map<string, LinhaPega[]>();
    for (const l of pegas) porEmpresa.set(l.tenantId, [...(porEmpresa.get(l.tenantId) ?? []), l]);
    let gravadas = 0;
    for (const [tenantId, doTenant] of porEmpresa) {
      const conta = { gasto: await gastoDeHojeUsd(this.db, tenantId, RECURSO_DA_DECISAO) };
      const porPessoa = new Map<string, LinhaPega[]>();
      for (const l of doTenant) porPessoa.set(l.colaboradorId, [...(porPessoa.get(l.colaboradorId) ?? []), l]);
      const leituras = new Map<string, LeituraUm>();
      let parou: string | null = null;
      for (const fila of porPessoa.values()) {
        if (parou) {
          await this.fechar(fila, parou);
          continue;
        }
        try {
          // Uma fila maior que o quadro segue em partes: ninguém fica sem decisão por causa do tamanho.
          for (let i = 0; i < fila.length; i += FILA_MAX) gravadas += await this.daPessoa(fila.slice(i, i + FILA_MAX), leituras, conta);
        } catch (e: any) {
          if (e instanceof ParouAEmpresa) {
            parou = e.motivo;
            await this.fechar(fila, parou);
            continue;
          }
          // De passagem: a linha segue "lendo" e volta em 10 min.
          this.logger.warn(`a decisão de uma pessoa da empresa ${tenantId} ficou para a próxima — ${e instanceof FalhaDaIa ? e.motivo : (e?.message ?? e)}`);
        }
      }
    }
    return gravadas;
  }

  private async pegar(soDaEmpresa?: string): Promise<LinhaPega[]> {
    return linhas(
      await this.db.execute(sql`
        with fila as (
          select d.id, d.tenant_id, d.unidade_id, d.colaborador_id, d.em, d.origem, d.assunto, d.ref, d.fase
            from mister_conversa_config c
            join mister_diario d on d.tenant_id = c.tenant_id and d.em > clock_timestamp() - make_interval(mins => ${JANELA_MIN}::int)
            left join mister_decisao x on x.diario_id = d.id
           where c.ia_decide = 'teste' and d.decisao = 'agora' and not d.obrigatorio and d.ref is not null
             and d.origem in (${sql.join(ORIGENS_DA_DECISAO.map((o) => sql`${o}`), sql`, `)}) and d.fase is distinct from 'resolveu'
             and d.assunto not in (${sql.join(AVISOS_OBRIGATORIOS.map((o) => sql`${o}`), sql`, `)})
             ${soDaEmpresa ? sql`and c.tenant_id = ${soDaEmpresa}::uuid` : sql``}
             and (x.id is null or (x.situacao = 'lendo' and x.tentativas < ${TENTATIVAS}::int and x.pega_em < clock_timestamp() - make_interval(mins => ${ESPERA_MIN}::int)))
           order by d.em, d.id
           limit ${POR_VOLTA})
        insert into mister_decisao (tenant_id, unidade_id, colaborador_id, diario_id, em, origem, assunto, ref, fase)
        select tenant_id, unidade_id, colaborador_id, id, em, origem, assunto, ref, fase from fila
        on conflict (diario_id) do update set pega_em = clock_timestamp(), tentativas = mister_decisao.tentativas + 1
         where mister_decisao.situacao = 'lendo' and mister_decisao.tentativas < ${TENTATIVAS}::int
           and mister_decisao.pega_em < clock_timestamp() - make_interval(mins => ${ESPERA_MIN}::int)
        returning id::text as id, tenant_id::text as "tenantId", colaborador_id::text as "colaboradorId", unidade_id::text as "unidadeId",
                  origem, assunto, ref, fase, ${iso('em')} as em, ${iso('pega_em')} as "pegaEm"`),
    ).sort((a, b) => (a.em === b.em ? (a.id < b.id ? -1 : 1) : a.em < b.em ? -1 : 1));
  }

  /** A linha que ninguém fechou (o servidor reiniciou, a IA caiu três vezes) vira "sem IA": não fica "lendo" para sempre. */
  private async fecharAsAbandonadas(soDaEmpresa?: string): Promise<void> {
    await this.db.execute(sql`
      update mister_decisao set situacao = 'sem_ia', falha = 'sem_resposta', decidida_em = clock_timestamp()
       where situacao = 'lendo' and pega_em < clock_timestamp() - make_interval(mins => ${ESPERA_MIN}::int)
         and (tentativas >= ${TENTATIVAS}::int or em < clock_timestamp() - make_interval(mins => ${JANELA_MIN}::int))
         ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}`);
  }

  private async fechar(fila: readonly LinhaPega[], falha: string): Promise<void> {
    if (!fila.length) return;
    await this.db.execute(sql`
      update mister_decisao x set situacao = 'sem_ia', falha = ${falha.slice(0, 40)}, decidida_em = clock_timestamp()
        from jsonb_to_recordset(${JSON.stringify(fila.map((l) => ({ id: l.id, pega: l.pegaEm })))}::jsonb) as l(id uuid, pega timestamptz)
       where x.id = l.id and x.situacao = 'lendo' and x.pega_em = l.pega`);
  }

  // ───────────────────────────── uma pessoa ─────────────────────────────

  private async daPessoa(fila: LinhaPega[], leituras: Map<string, LeituraUm>, conta: { gasto: number }): Promise<number> {
    const { tenantId, colaboradorId } = fila[0];
    const e = await this.ferramentas.escopoDaTela(tenantId, colaboradorId);
    if (!e) {
      await this.fechar(fila, 'sem_acesso');
      return 0;
    }
    const fatos = await this.fatos(e, fila);
    const comFato = fila.filter((l) => fatos.has(l.id));
    await this.fechar(
      fila.filter((l) => !fatos.has(l.id)),
      'sem_fato',
    );
    if (!comFato.length) return 0;
    const ate = new Date(comFato[comFato.length - 1].em);
    const abertas = await this.lojasAbertas(tenantId, ate);
    const noQuadro: { linha: LinhaPega; fato: FatoDaDecisao; leitura: LeituraUm }[] = [];
    await this.leiturasGuardadas(tenantId, comFato, leituras);
    for (const [i, linha] of comFato.entries()) {
      const f = fatos.get(linha.id)!;
      const em = new Date(linha.em);
      const fato: FatoDaDecisao = {
        codigo: `a${i + 1}`,
        assunto: linha.assunto,
        area: areaDaFila(linha.assunto),
        titulo: f.titulo,
        detalhe: f.detalhe,
        haMin: (em.getTime() - Date.parse(f.desde)) / 60_000,
        prazo: f.prazo,
        fase: linha.fase,
      };
      const chave = `${linha.ref}|${linha.fase ?? ''}`;
      let leitura = leituras.get(chave);
      if (!leitura) {
        leitura = await this.leituraUm(tenantId, fato, this.momento(em, abertas(linha.unidadeId)), conta);
        leituras.set(chave, leitura);
      }
      noQuadro.push({ linha, fato, leitura });
    }
    const pessoa = await this.quadroDaPessoa(e, new Date(comFato[0].em), comFato);
    const modelo = modeloDaDecisao();
    const texto = await this.perguntar(tenantId, pedidoDaLeitura2(modelo, noQuadro, pessoa.quadro, this.momento(ate, abertas(comFato[0].unidadeId))), conta);
    const decisoes = lerDecisoes(
      texto,
      noQuadro.map((x) => x.fato.codigo),
      pessoa.quadro.disse.map((d) => d.codigo),
    );
    return this.gravar(noQuadro, decisoes, pessoa.falas, modelo);
  }

  /** O texto do que foi mandado: o do aviso, ou o da sugestão como a pessoa a lê. */
  private async fatos(e: EscopoDoMister, fila: readonly LinhaPega[]): Promise<Map<string, FatoLido>> {
    const doTipo = (origem: string) => fila.filter((l) => l.origem === origem && /^[0-9a-f-]{36}$/i.test(l.ref));
    const ids = (ls: readonly LinhaPega[]) => sql.join([...new Set(ls.map((l) => l.ref))].map((r) => sql`${r}::uuid`), sql`, `);
    const saida = new Map<string, FatoLido>();
    const avisos = doTipo('aviso');
    if (avisos.length) {
      const lidos = new Map(
        linhas(
          await this.db.execute(sql`
            select id::text as id, tipo, titulo, detalhe, ${iso('aberto_em')} as desde, coalesce(dados ->> 'vencimento', dados ->> 'data') as prazo, dados ->> 'prazo' as "oPrazo", dados ->> 'dia' as "oDia"
              from mister_aviso where tenant_id = ${e.tenantId}::uuid and id in (${ids(avisos)})`),
        ).map((a) => [a.id, a]),
      );
      for (const l of avisos) {
        const a = lidos.get(l.ref);
        if (!a) continue;
        // Das compras (F5), só o título, que já diz a hora: o texto leva o telefone do fornecedor e o que ele escreveu.
        if (ehAvisoDasCompras(a.tipo)) a.detalhe = null;
        // O que caiu no banco não vai à IA sem alguém perguntar (CN-18): da conciliação, só o título. Das certidões e das caixas do governo
        // (G3), também, com o dia até quando responder faz diferença: é ele que faz a IA falar mais cedo (CG-13). Dos prazos das pessoas
        // (D5), idem: as faltas, o afastamento e o salário de alguém não vão a ela sem alguém perguntar. Da saúde e segurança (SS4), também. Da cozinha
        // e dos alimentos (S5), só o título: o resto pode trazer o que um cliente contou da saúde dele. Do caixa dos próximos dias (CX2), também
        // só o título e o dia: o saldo do banco não vai a ela sem alguém perguntar. Do pacote do contador (P5), igual: o resto traz a venda do mês e o que o
        // escritório escreveu. Das avaliações e de quem teve problema (RC5), também: o resto traz o nome do cliente e o que houve com ele. Dos contratos da loja (CX5), também: o aluguel e o que o seguro cobre não vão a ela sem alguém perguntar. Do salão e dos
        // treinos (ST5), também: o resto traz o nome de quem falta fazer o curso, ou a aula. Das peças da pasta `pecas`, também: a régua de quem vê é da tela de cada uma.
        const daSaude = ehAvisoDaSaude(a.tipo);
        // As taxas, o vale e o consumo (LP5), igual: o resto é o que a loja paga, e a operadora. As campanhas e as vagas (CV5), também: quanto custa, e quem
        // falta chamar.
        const doPacote = ehAvisoDoPacote(a.tipo) || ehAvisoDasTaxas(a.tipo) || ehAvisoDosAplicativos(a.tipo) || ehAvisoDasCampanhas(a.tipo) || ehAvisoDasVagas(a.tipo) || ehAvisoDaReputacao(a.tipo);
        const soOTitulo = doPacote || ehAvisoDoGoverno(a.tipo) || ehAvisoDosPrazos(a.tipo) || ehAvisoDoCaixa(a.tipo) || ehAvisoDoContrato(a.tipo) || ehAvisoDoSalao(a.tipo) || ehAvisoDaPeca(a.tipo) || daSaude;
        const prazo = daSaude ? prazoDoAvisoDaSaude({ tipo: a.tipo, dados: { dia: a.oDia } }) : doPacote ? a.oDia : soOTitulo ? a.oPrazo : a.prazo;
        saida.set(l.id, { titulo: String(a.titulo), detalhe: soOTitulo || ehAvisoDaConciliacao(a.tipo) || ehAvisoDaCozinha(a.tipo) ? null : (a.detalhe ?? null), desde: a.desde, prazo: /^\d{4}-\d{2}-\d{2}$/.test(String(prazo ?? '')) ? prazo : null });
      }
    }
    const sugestoes = doTipo('sugestao');
    if (sugestoes.length) {
      const lidas = new Map(
        linhas(
          await this.db.execute(sql`
            select id::text as id, dados, ${iso('coalesce(enviado_em, clock_timestamp())')} as desde from mister_padrao
             where tenant_id = ${e.tenantId}::uuid and colaborador_id = ${e.colaboradorId}::uuid and id in (${ids(sugestoes)})`),
        ).map((s) => [s.id, s]),
      );
      for (const l of sugestoes) {
        const s = lidas.get(l.ref);
        if (!s) continue;
        const { titulo, porque } = partesDoTexto(textoDaSugestao(s.dados, false, e.verValores));
        saida.set(l.id, { titulo, detalhe: porque, desde: s.desde, prazo: null });
      }
    }
    return saida;
  }

  /** A leitura 1 que outra pessoa (ou a tentativa de antes) já pagou, do mesmo aviso e da mesma vez. */
  private async leiturasGuardadas(tenantId: string, fila: readonly LinhaPega[], leituras: Map<string, LeituraUm>): Promise<void> {
    const faltam = fila.filter((l) => !leituras.has(`${l.ref}|${l.fase ?? ''}`));
    if (!faltam.length) return;
    for (const l of linhas(
      await this.db.execute(sql`
        select distinct on (ref, fase) ref, fase, importa, sem_fazer as "semFazer", espera_h as "esperaHoras" from mister_decisao
         where tenant_id = ${tenantId}::uuid and ref in (${sql.join([...new Set(faltam.map((f) => f.ref))].map((r) => sql`${r}`), sql`, `)})
           and importa is not null and versao = ${versaoDaDecisao()} and em > clock_timestamp() - interval '1 day'
         order by ref, fase, em desc, id`),
    ))
      leituras.set(`${l.ref}|${l.fase ?? ''}`, { importa: Number(l.importa), semFazer: String(l.semFazer ?? ''), esperaHoras: Number(l.esperaHoras) || 0 });
  }

  private momento(em: Date, lojaAberta: boolean | null): MomentoDaDecisao {
    return { agora: RELOGIO.format(em).replace('-feira', ''), dia: dataNoFuso(em), lojaAberta };
  }

  /** A loja estava aberta naquela hora? O horário do cardápio, com os dias especiais. Aviso sem loja numa empresa de várias: não se sabe. */
  private async lojasAbertas(tenantId: string, em: Date): Promise<(unidadeId: string | null) => boolean | null> {
    const cfgs = linhas(await this.db.execute(sql`select unidade_id::text as "unidadeId", aberto, horarios from cardapio_config where tenant_id = ${tenantId}::uuid`));
    const dia = dataNoFuso(em);
    // Uma leitura por loja da empresa (são poucas), com o dia de ontem: a madrugada que vira a meia-noite ainda é dele.
    const aberta = new Map<any, boolean>();
    for (const c of cfgs) {
      const especiais = especiaisDoTipo(await lerDiasEspeciais(this.db, tenantId, c.unidadeId ?? null, somarDias(dia, -1), dia));
      aberta.set(c, c.aberto !== false && !!aberturaDeAgora(c.horarios, especiais, em));
    }
    return (unidadeId) => {
      const c = cfgs.find((x) => x.unidadeId === unidadeId) ?? cfgs.find((x) => !x.unidadeId) ?? (cfgs.length === 1 ? cfgs[0] : undefined);
      return c ? aberta.get(c)! : null;
    };
  }

  private async quadroDaPessoa(e: EscopoDoMister, ate: Date, fila: readonly LinhaPega[]): Promise<{ quadro: QuadroDaPessoa; falas: Map<string, string> }> {
    const [memoria, perfil, ordens, numeros, ultimas, janela] = await Promise.all([
      this.memoria.paraAConversa(e.tenantId, e.colaboradorId),
      this.perfil?.ativas(e) ?? [],
      this.preferencia.ordens(e),
      this.numeros(e, ate),
      this.ultimas(e, ate, fila),
      this.db.execute(sql`
        select ultima_entrada_em > ${ate.toISOString()}::timestamptz - interval '24 hours' as aberta from mister_vinculo
         where tenant_id = ${e.tenantId}::uuid and colaborador_id = ${e.colaboradorId}::uuid and ligado_em is not null`),
    ]);
    // Só o que a pessoa já tinha dito na hora do aviso: a fala de depois ("para de me mandar isso") tornaria a decisão adivinhação.
    // O que ela disse por assunto (PV2b) vem na frente do que anotou solto; o que o Mister só percebeu, sem o "É isso", não entra.
    const disse = [
      ...perfil.map((l) => ({ id: `perfil:${l.id}`, texto: linhaNaConversa(l), criadoEm: l.desde })),
      ...memoria.pessoa.map((m) => ({ id: `memoria:${m.id}`, texto: m.texto, criadoEm: m.criadoEm })),
    ].filter((m) => new Date(m.criadoEm).getTime() <= ate.getTime());
    const falas = new Map(disse.map((m, i) => [`p${i + 1}`, m.id]));
    return {
      falas,
      quadro: {
        nivel: e.nivel,
        conversaAberta: linhas(janela)[0]?.aberta === true,
        disse: disse.map((m, i) => ({ codigo: `p${i + 1}`, texto: m.texto, desde: m.criadoEm.slice(0, 10) })),
        calou: ordens.calados
          .filter((c) => new Date(c.criadoEm).getTime() <= ate.getTime())
          .map((c) => (c.escopo === 'area' ? `tudo de ${c.alvo}` : c.escopo === 'tipo' ? `${c.alvo.replace(/_/g, ' ')}${c.ate ? ' (só hoje)' : ''}` : null))
          .filter((x): x is string => !!x),
        numeros,
        ultimas,
      },
    };
  }

  /** Os números por área até a hora do aviso: quantas o Mister mandou e o que a pessoa fez. Só contagem. */
  private async numeros(e: EscopoDoMister, ate: Date): Promise<NumerosDaArea[]> {
    const por = new Map<Area, NumerosDaArea>();
    const da = (assunto: string): NumerosDaArea | null => {
      const area = areaDoAviso(assunto) ?? areaDoProcedimento(assunto) ?? (ehArea(assunto) ? assunto : null);
      if (!area) return null;
      if (!por.has(area)) por.set(area, { area, mandou: 0, aceitou: 0, viu: 0, recusou: 0, adiou: 0, calou: 0, fezFalta: 0 });
      return por.get(area)!;
    };
    const desde = sql`${ate.toISOString()}::timestamptz - make_interval(days => ${NUMEROS_DIAS}::int)`;
    const [mandou, sinais] = await Promise.all([
      this.db.execute(sql`
        select assunto, count(*)::int as n from mister_diario
         where tenant_id = ${e.tenantId}::uuid and colaborador_id = ${e.colaboradorId}::uuid and decisao = 'agora' and fase is distinct from 'resolveu'
           and em >= ${desde} and em < ${ate.toISOString()}::timestamptz group by assunto`),
      this.db.execute(sql`
        select assunto, sinal, count(*)::int as n from mister_sinal
         where tenant_id = ${e.tenantId}::uuid and colaborador_id = ${e.colaboradorId}::uuid
           and em >= ${desde} and em < ${ate.toISOString()}::timestamptz group by assunto, sinal`),
    ]);
    for (const m of linhas(mandou)) {
      const a = da(String(m.assunto));
      if (a) a.mandou += Number(m.n) || 0;
    }
    const CAMPO: Record<string, Exclude<keyof NumerosDaArea, 'area' | 'mandou'>> = { aceitou: 'aceitou', ciente: 'viu', recusou: 'recusou', adiou: 'adiou', calou: 'calou', fez_falta: 'fezFalta' };
    for (const s of linhas(sinais)) {
      const campo = CAMPO[String(s.sinal)];
      const a = campo ? da(String(s.assunto)) : null;
      if (a) a[campo] += Number(s.n) || 0;
    }
    return AREAS.map((a) => por.get(a)).filter((x): x is NumerosDaArea => !!x);
  }

  private async ultimas(e: EscopoDoMister, ate: Date, fila: readonly LinhaPega[]): Promise<QuadroDaPessoa['ultimas']> {
    const corte = ate.toISOString();
    return linhas(
      await this.db.execute(sql`
        select d.assunto, extract(epoch from (${corte}::timestamptz - d.em)) / 60 as ha,
               exists (select 1 from mister_sinal s where s.tenant_id = d.tenant_id and s.colaborador_id = d.colaborador_id and s.ref = d.ref
                          and s.em < ${corte}::timestamptz) as respondeu
          from mister_diario d
         where d.tenant_id = ${e.tenantId}::uuid and d.colaborador_id = ${e.colaboradorId}::uuid and d.decisao = 'agora'
           and d.em < ${corte}::timestamptz and d.em > ${corte}::timestamptz - interval '24 hours'
           and not exists (select 1 from mister_decisao x where x.diario_id = d.id and x.id in (${sql.join(fila.map((l) => sql`${l.id}::uuid`), sql`, `)}))
         order by d.em desc, d.id limit ${ULTIMAS_MAX}`),
    ).map((l) => ({ haMin: Number(l.ha) || 0, assunto: String(l.assunto), respondeu: l.respondeu === true }));
  }

  private async gravar(
    quadro: readonly { linha: LinhaPega; leitura: LeituraUm }[],
    decisoes: Map<string, DecisaoLida>,
    falas: Map<string, string>,
    modelo: string,
  ): Promise<number> {
    const prontas = quadro.map(({ linha, leitura }, i) => {
      const d = decisoes.get(`a${i + 1}`);
      const fala = d?.pesou ? falas.get(d.pesou) : undefined;
      return {
        id: linha.id,
        pega: linha.pegaEm,
        importa: leitura.importa,
        sem_fazer: leitura.semFazer,
        espera_h: leitura.esperaHoras,
        destino: d?.destino ?? null,
        quer: d?.quer ?? null,
        motivo: d?.motivo || null,
        pesou: fala ?? d?.pesou ?? null,
      };
    });
    return linhas(
      await this.db.execute(sql`
        update mister_decisao x
           set situacao = case when l.destino is null then 'sem_ia' else 'decidida' end, falha = case when l.destino is null then 'resposta_incompleta' end,
               importa = l.importa, sem_fazer = l.sem_fazer, espera_h = l.espera_h, destino = l.destino, quer = l.quer, motivo = l.motivo, pesou = l.pesou,
               modelo = ${modelo}, versao = ${versaoDaDecisao()}, decidida_em = clock_timestamp()
          from jsonb_to_recordset(${JSON.stringify(prontas)}::jsonb)
               as l(id uuid, pega timestamptz, importa smallint, sem_fazer text, espera_h smallint, destino text, quer smallint, motivo text, pesou text)
         where x.id = l.id and x.situacao = 'lendo' and x.pega_em = l.pega
        returning x.destino`),
    ).filter((l) => l.destino).length;
  }

  // ───────────────────────────── a IA e o dinheiro ─────────────────────────────

  private async leituraUm(tenantId: string, fato: FatoDaDecisao, momento: MomentoDaDecisao, conta: { gasto: number }): Promise<LeituraUm> {
    const l = lerLeituraUm(await this.perguntar(tenantId, pedidoDaLeitura1(modeloDasPerguntas(), fato, momento), conta));
    if (!l) throw new Error('a leitura 1 voltou malformada');
    return l;
  }

  private async perguntar(tenantId: string, p: PedidoDeIa, conta: { gasto: number }): Promise<string> {
    if (conta.gasto >= tetoDaDecisaoUsd()) throw new ParouAEmpresa('teto_do_dia');
    try {
      const r = await this.ia.pedir(tenantId, p);
      conta.gasto += custoEstimadoUsd(p.modelo, r.uso) ?? custoEstimadoUsd(MODELO_MAIS_CARO, r.uso) ?? 0;
      return r.texto;
    } catch (e: any) {
      if (e instanceof FalhaDaIa && PARADAS.includes(e.motivo)) throw new ParouAEmpresa(e.motivo);
      throw e;
    }
  }

  // ───────────────────────────── a tela ─────────────────────────────

  /**
   * "O que ela faria": as decisões sobre o que chegou a QUEM ESTÁ OLHANDO, nos últimos 14 dias. As de outra pessoa não aparecem (cada
   * um vê só o seu, D-AG-42).
   */
  async daTela(user: AuthUser): Promise<{
    ligado: boolean;
    dias: number;
    cortado: boolean;
    resumo: Record<DestinoDaDecisao, number> & { total: number; semIa: number; mandaria_demais: number; calaria_demais: number };
    itens: {
      id: string;
      em: string;
      titulo: string;
      area: Area | null;
      destino: DestinoDaDecisao | null;
      motivo: string | null;
      pesou: string | null;
      importa: number | null;
      falha: string | null;
      comparacao: ComparacaoDaDecisao | null;
    }[];
  }> {
    const ligado = (await this.config.daEmpresa(user.tenantId)).iaDecide === 'teste';
    const resumo = { total: 0, agora: 0, junto: 0, tela: 0, perguntar: 0, semIa: 0, mandaria_demais: 0, calaria_demais: 0 };
    const e = await this.ferramentas.escopoDaTela(user.tenantId, user.colaboradorId);
    if (!e) return { ligado, dias: DECISOES_NA_TELA_DIAS, cortado: false, resumo, itens: [] };
    const lojas = e.lojas.length ? sql`or x.unidade_id in (${sql.join(e.lojas.map((l) => sql`${l.id}::uuid`), sql`, `)})` : sql``;
    const lidas = linhas(
      await this.db.execute(sql`
        select x.id::text as id, ${iso('x.em')} as em, x.assunto, x.destino, x.motivo, x.pesou, x.importa, x.falha, a.titulo,
               coalesce((select m.texto from mister_memoria m where x.pesou like 'memoria:%' and m.id::text = substr(x.pesou, 9)
                            and m.tenant_id = x.tenant_id and m.colaborador_id = x.colaborador_id),
                        (select l.assunto || ': ' || l.ordem from mister_perfil_linha l where x.pesou like 'perfil:%' and l.id::text = substr(x.pesou, 8)
                            and l.situacao = 'ativa' and l.tenant_id = x.tenant_id and l.colaborador_id = x.colaborador_id)) as fala,
               (select coalesce(json_agg(distinct s.sinal), '[]'::json) from mister_sinal s
                 where s.tenant_id = x.tenant_id and s.colaborador_id = x.colaborador_id and s.ref = x.ref and s.em > x.em) as sinais
          from mister_decisao x
          left join mister_aviso a on x.origem = 'aviso' and a.id::text = x.ref and a.tenant_id = x.tenant_id
         where x.tenant_id = ${e.tenantId}::uuid and x.colaborador_id = ${e.colaboradorId}::uuid and x.situacao <> 'lendo'
           and x.em > clock_timestamp() - make_interval(days => ${DECISOES_NA_TELA_DIAS}::int) and (x.unidade_id is null ${lojas})
         order by x.em desc, x.id`),
    );
    const itens = lidas.map((l) => {
      const destino = (l.destino ?? null) as DestinoDaDecisao | null;
      const comparacao = destino ? comparar(destino, Array.isArray(l.sinais) ? l.sinais : []) : null;
      resumo.total += 1;
      if (destino) resumo[destino] += 1;
      else resumo.semIa += 1;
      if (comparacao === 'mandaria_demais' || comparacao === 'calaria_demais') resumo[comparacao] += 1;
      return {
        id: l.id,
        em: l.em,
        titulo: l.titulo ?? (ehTipoDeAviso(l.assunto) ? tipoDoAviso(l.assunto).titulo : 'Uma sugestão do Mister'),
        area: areaDaFila(l.assunto),
        destino,
        motivo: l.motivo ?? null,
        pesou: l.fala ? String(l.fala) : null,
        importa: l.importa === null || l.importa === undefined ? null : Number(l.importa),
        falha: l.falha ?? null,
        comparacao,
      };
    });
    return { ligado, dias: DECISOES_NA_TELA_DIAS, cortado: itens.length > DECISOES_NA_TELA, resumo, itens: itens.slice(0, DECISOES_NA_TELA) };
  }
}

import { BadRequestException, ConflictException, Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AuthUser } from '../../auth/auth-user';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { dataDaLoja } from '../../common/data-da-loja';
import { feriadosDaLoja } from '../../common/dia-util';
import { inssDaConta, tabelaDoInss } from '../../common/inss-do-mes';
import { PONTO_OFICIAL_LEITURA, PONTO_SEM_RELOGIO, type PontoOficialLeitura } from '../../common/ponto-oficial-leitura';
import { segundaDaSemana } from '../../common/regras-escala';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { descontoDoVale, PERCENTUAL_DO_VALE_DA_LEI } from '../../common/vale-transporte';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { criarLinksDoTrabalhador, lojaParaOTrabalhador } from '../convocacao/link-do-trabalhador';
import { lojasDaLeitura } from '../convocacao/lojas-da-leitura';
import { ModuloService } from '../modulo/modulo.service';
import { feriadosNacionais } from '../perfil-cliente/calendario-regra';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { contaDaLeitura, exigirQuemPaga, podeAbrirOPonto } from './acesso-da-conta';
import { ultimoContatoDoServidor } from './batidas-do-regem';
import { refazerConta } from './calculo-da-conta';
import { lerChavePix } from './chave-pix';
import {
  dataDe,
  estaPaga,
  gravarEvento,
  iso,
  lancamentoQueVale,
  lerEventos,
  linhas,
  sqlEnvioDoRecibo,
  travarConta,
  type ContaLida,
  type LancamentoLido,
} from './conta-lida';
import { ConferirContaDto, ListaDeContasDto, PreviaDoPagamentoDto, ResponderDuvidaDto } from './dto/conta-do-dia.dto';
import { mandarResposta } from './envio-do-recibo';
import { competenciaDoDia, inssCongelado, inssDaPrevia, previaDoPagamento, previaPublica } from './previa-do-pagamento';
import { conferirQuandoPagou } from './quando-pagou';
import {
  detalheDaConta,
  eventoConferida,
  rotuloDaConta,
  ROTULOS_DAS_SITUACOES_DA_CONTA,
  SITUACOES_DA_CONTA,
  tituloDaConta,
  VAZIO_DAS_CONTAS,
  type MotivoDaEspera,
  type SituacaoDaConta,
} from './textos-da-conta';
import { montarVista } from './vista-da-conta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PESSOAS › CONTRATAÇÃO › CONTAS DO DIA (frente 3 da contratação, fase 8; protótipo `regem-contratacao-intermitente.html`, aba
// "Conta do dia"; mig 591; CLT, art. 452-A §6º): a lista, a conta aberta na gaveta, a prévia do pagamento, "Conferir a conta" e a
// resposta à dúvida. O lançamento do pagamento, a correção e o recibo ficam no `pagamento-da-conta.service.ts`.
//
// Só NUVEM. Só o presidente e o gerente com a permissão "Admissões", com o módulo "Contratação" na loja da linha. O `id` das
// rotas é o da CONVOCAÇÃO. O dia de "hoje" é o da LOJA (V46). O líquido de uma conta ainda não paga é uma PRÉVIA: a mesma função
// na lista, na gaveta e na gravação (V74).

const LIMITE_DA_LISTA = 200;
/** A entrada e a saída no mesmo minuto: não há o que pagar (o lançamento de R$ 0,00 nem cabe no banco). */
export const CONTA_SEM_HORAS = {
  message: 'As marcações não somam nenhum minuto de trabalho: não há o que pagar. Confira a entrada e a saída no ponto.',
  code: 'CONTA_SEM_HORAS',
};
export const CONTA_MUDOU = { message: 'A conta mudou: as marcações foram refeitas. Abra de novo.', code: 'CONTA_MUDOU' };

@Injectable()
export class ContaDoDiaService {
  private readonly log = new Logger('ContaDoDia');
  private readonly ponto: PontoOficialLeitura;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly modulos: ModuloService,
    @Optional() private readonly cloud?: WhatsappCloudService,
    @Optional() @Inject(PONTO_OFICIAL_LEITURA) ponto?: PontoOficialLeitura,
  ) {
    this.ponto = ponto ?? PONTO_SEM_RELOGIO;
  }

  /** O agora do processo (o teste troca). O "hoje" sai dele no fuso da LOJA. */
  protected agora(): Date {
    return new Date();
  }

  // ── A lista ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** O período pelo dia da loja: este mês (o padrão), esta semana (de segunda a domingo) e o mês passado. */
  private periodo(nome: string | undefined, hoje: string): { de: string; ate: string } {
    const ultimoDoMes = (mes: string) => {
      const [a, m] = mes.split('-').map(Number);
      return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
    };
    if (nome === 'esta_semana') {
      const de = segundaDaSemana(hoje);
      return { de, ate: somarDias(de, 6) };
    }
    const mes = nome === 'mes_passado' ? somarDias(`${hoje.slice(0, 7)}-01`, -1).slice(0, 7) : hoje.slice(0, 7);
    return { de: `${mes}-01`, ate: ultimoDoMes(mes) };
  }

  /** GET /contas-do-dia (C:23–68): as situações com a contagem, a busca e o período; filtro e contagem no `where` (V39). */
  async listar(user: AuthUser, unidade: string | null, consulta: unknown) {
    exigirQuemPaga(user);
    const q = lerPelaPorta(ListaDeContasDto, consulta ?? {});
    const lojas = await lojasDaLeitura(this.db, this.modulos, user.tenantId, unidade);
    const hoje = await dataDaLoja(this.db, user.tenantId, unidade, this.agora());
    const { de, ate } = this.periodo(q.periodo, hoje);
    const situacoes = SITUACOES_DA_CONTA.map((s) => ({ id: s, rotulo: ROTULOS_DAS_SITUACOES_DA_CONTA[s] }));
    const contagens = Object.fromEntries(SITUACOES_DA_CONTA.map((s) => [s, 0])) as Record<SituacaoDaConta, number>;
    const base = { periodo: { de, ate }, situacoes, contagens, total: 0, linhas: [] as any[], vazio: VAZIO_DAS_CONTAS, limite: LIMITE_DA_LISTA };
    if (!lojas.length) return base;

    const busca = String(q.busca ?? '').trim();
    const padrao = `%${busca.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const situacao = sql.raw(`coalesce(cd.situacao, 'esperando_ponto')`);
    // As convocações aceitas (com a conta ou ainda sem ela) e as multas do desmarcar.
    const tabelas = sql`
      convocacao c
      join colaborador col on col.id = c.colaborador_id and col.tenant_id = c.tenant_id
      left join colaborador_dados_pessoais dp on dp.colaborador_id = c.colaborador_id and dp.tenant_id = c.tenant_id
      left join conta_do_dia cd on cd.convocacao_id = c.id and cd.tenant_id = c.tenant_id`;
    const filtro = sql`
      c.tenant_id = ${user.tenantId}::uuid
      and c.unidade_id in (${sql.join(lojas.map((id) => sql`${id}::uuid`), sql`, `)})
      and c.data between ${de}::date and ${ate}::date
      and ((c.situacao = 'aceita' and (cd.tipo is null or cd.tipo = 'turno')) or cd.tipo = 'multa')
      ${
        busca
          ? sql`and (coalesce(nullif(btrim(dp.nome_social), ''), col.nome) ilike ${padrao} escape '\\'
                     or coalesce(c.funcao_nome, '') ilike ${padrao} escape '\\')`
          : sql``
      }`;
    const contados = linhas(await this.db.execute(sql`select ${situacao} as sit, count(*)::int as n from ${tabelas} where ${filtro} group by 1`));
    for (const x of contados) contagens[x.sit as SituacaoDaConta] = Number(x.n);
    const r = linhas(
      await this.db.execute(sql`
        select c.id::text as convocacao_id, c.unidade_id::text as unidade_id, c.colaborador_id::text as colaborador_id,
               coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome, dp.sexo, to_char(c.data, 'YYYY-MM-DD') as data,
               to_char(c.hora_inicio, 'HH24:MI') as inicio, to_char(c.hora_fim, 'HH24:MI') as fim, c.funcao_nome,
               ${iso('c.respondida_em')} as aceita_em, u.timezone as fuso, coalesce(cd.tipo, 'turno') as tipo, ${situacao} as situacao,
               cd.motivo_espera, cd.falta, cd.min_dia, cd.min_noite, cd.bruto_centavos, cd.multa_centavos, cd.liquido_centavos,
               to_char(cd.pagar_ate, 'YYYY-MM-DD') as pagar_ate, (cd.duvida_aberta_em is not null) as duvida,
               l.envio, ${iso('l.pago_em')} as pago_em,
               cd.horas_centavos, vt.valor_centavos as vale_do_turno,
               coalesce(aj.vale_desconto_pct, ${PERCENTUAL_DO_VALE_DA_LEI}::smallint) as vale_pct_da_loja
          from ${tabelas}
          join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
          left join vale_transporte_do_turno vt on vt.convocacao_id = c.id and vt.tenant_id = c.tenant_id
          left join contratacao_ajuste aj on aj.tenant_id = c.tenant_id and aj.unidade_id = c.unidade_id
          left join lateral (
            select ${sqlEnvioDoRecibo('x')} as envio, x.pago_em from conta_do_dia_lancamento x
             where x.conta_id = cd.id order by x.lancado_em desc, x.id desc limit 1) l on true
         where ${filtro}
           ${q.situacao ? sql`and ${situacao} = ${q.situacao}` : sql``}
         order by case when ${situacao} = 'marcacao_faltando' then 1 when ${situacao} = 'para_conferir' then 2
                       when ${situacao} = 'conferida' then 3 when cd.duvida_aberta_em is not null then 4
                       when ${situacao} = 'paga' then 5 when ${situacao} = 'recibo_confirmado' then 6 else 7 end,
                  c.data desc, c.hora_inicio desc, c.id
         limit ${LIMITE_DA_LISTA}`),
    );
    const previas = await this.liquidosPrevistos(user.tenantId, r);
    const semContato = await this.contatosDosServidores(user.tenantId, r);
    return {
      ...base,
      total: contados.reduce((s, x) => s + Number(x.n), 0),
      linhas: r.map((x) => {
        const sit = x.situacao as SituacaoDaConta;
        const fuso = x.fuso ? String(x.fuso) : null;
        return {
          convocacaoId: String(x.convocacao_id),
          tipo: x.tipo as 'turno' | 'multa',
          situacao: sit,
          rotulo: rotuloDaConta({ situacao: sit, duvidaAberta: x.duvida === true, reciboEnvio: x.envio ?? null, nome: x.nome, sexo: x.sexo }),
          titulo: tituloDaConta(x.nome, String(x.data), String(x.inicio), String(x.fim)),
          detalhe: detalheDaConta({
            tipo: x.tipo,
            situacao: sit,
            funcao: x.funcao_nome,
            nome: x.nome,
            sexo: x.sexo,
            motivoEspera: (x.motivo_espera ?? null) as MotivoDaEspera | null,
            falta: x.falta ?? null,
            minDia: x.min_dia ?? null,
            minNoite: x.min_noite ?? null,
            brutoCentavos: x.bruto_centavos ?? null,
            liquidoCentavos: x.liquido_centavos ?? previas.get(String(x.convocacao_id)) ?? null,
            multaCentavos: x.multa_centavos ?? null,
            pagarAte: x.pagar_ate ?? null,
            aceitaEm: dataDe(x.aceita_em),
            pagoEm: estaPaga(sit) ? dataDe(x.pago_em) : null,
            semContatoDesde: semContato.get(String(x.unidade_id)) ?? null,
            fuso,
          }),
          duvidaAberta: x.duvida === true,
          abrir: sit !== 'esperando_ponto',
          verConvocacao: sit === 'esperando_ponto',
        };
      }),
    };
  }

  /**
   * O líquido previsto das contas calculadas e ainda não pagas (por convocação): o que a pessoa já recebeu na competência de hoje
   * na loja, numa consulta só, e a mesma conta da gaveta (`inssDaConta`).
   */
  private async liquidosPrevistos(tenantId: string, r: any[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const agora = this.agora();
    const faltam = r
      .filter((x) => x.tipo === 'turno' && x.bruto_centavos !== null && !estaPaga(x.situacao))
      .map((x) => ({
        id: String(x.convocacao_id),
        pessoa: String(x.colaborador_id),
        bruto: Number(x.bruto_centavos),
        mes: competenciaDoDia(dataNoFusoDaLoja(agora, x.fuso)),
        // O mesmo desconto da gaveta e do lançamento (`vale-da-conta.ts`, V74).
        vale: descontoDoVale({
          baseCentavos: x.horas_centavos === null ? null : Number(x.horas_centavos),
          valeCentavos: x.vale_do_turno === null ? null : Number(x.vale_do_turno),
          percentual: Number(x.vale_pct_da_loja),
        }),
      }));
    if (!faltam.length) return out;
    const pessoas = [...new Set(faltam.map((f) => f.pessoa))];
    const meses = [...new Set(faltam.map((f) => f.mes))];
    const pagos = linhas(
      await this.db.execute(sql`
        select colaborador_id::text as pessoa, to_char(competencia_inss, 'YYYY-MM-DD') as mes,
               coalesce(sum(bruto_centavos), 0)::int as bruto, coalesce(sum(inss_centavos), 0)::int as inss
          from conta_do_dia
         where tenant_id = ${tenantId}::uuid
           and colaborador_id in (${sql.join(pessoas.map((p) => sql`${p}::uuid`), sql`, `)})
           and competencia_inss in (${sql.join(meses.map((m) => sql`${m}::date`), sql`, `)})
           and tipo = 'turno' and situacao in ('paga', 'recibo_confirmado')
         group by 1, 2`),
    );
    const antes = new Map(pagos.map((p) => [`${p.pessoa}|${p.mes}`, p]));
    for (const f of faltam) {
      const a = antes.get(`${f.pessoa}|${f.mes}`);
      const { inss } = inssDaConta({ brutoAntes: Number(a?.bruto ?? 0), retidoAntes: Number(a?.inss ?? 0), bruto: f.bruto, tabela: tabelaDoInss(f.mes).tabela });
      out.set(f.id, f.bruto - inss - f.vale);
    }
    return out;
  }

  /** O último contato do servidor das lojas com conta esperando por ele (poucas: só as que têm essa espera na página). */
  private async contatosDosServidores(tenantId: string, r: any[]): Promise<Map<string, Date>> {
    const out = new Map<string, Date>();
    for (const loja of new Set(r.filter((x) => x.motivo_espera === 'servidor_sem_contato').map((x) => String(x.unidade_id)))) {
      const em = await ultimoContatoDoServidor(this.db, tenantId, loja).catch(() => null);
      if (em) out.set(loja, em);
    }
    return out;
  }

  // ── A conta aberta ─────────────────────────────────────────────────────────────────────────────────────────────────

  /** GET /contas-do-dia/:id — a gaveta. A conta ainda não paga se refaz antes (a marcação incluída agora aparece na hora). */
  async ver(user: AuthUser, unidade: string | null, id: string) {
    exigirQuemPaga(user);
    let c = await contaDaLeitura(this.db, this.modulos, user, unidade, id);
    if (c.tipo === 'turno' && !estaPaga(c.situacao)) {
      try {
        if ((await refazerConta(this.db, this.ponto, user.tenantId, c.convocacaoId)) === 'gravou')
          c = await contaDaLeitura(this.db, this.modulos, user, unidade, id);
      } catch (e: any) {
        // A leitura do ponto que falha não derruba a tela: a conta aparece como estava (V37).
        this.log.warn(`a conta ${c.convocacaoId} não se refez ao abrir: ${String(e?.code ?? e?.message ?? e).slice(0, 200)}`);
      }
    }
    return this.vista(user, c);
  }

  private async vista(user: AuthUser, c: ContaLida & { id: string }) {
    const paga = estaPaga(c.situacao);
    const t = user.tenantId;
    const [eventos, lancamento, vale, identidade] = await Promise.all([
      lerEventos(this.db, t, c.id),
      paga ? lancamentoQueVale(this.db, t, c.id) : Promise.resolve(null),
      this.valeDo(t, c.convocacaoId),
      this.empregador(t, c.unidadeId),
    ]);
    const previa = !paga && c.brutoCentavos !== null ? await previaDoPagamento(this.db, c, competenciaDoDia(dataNoFusoDaLoja(this.agora(), c.fuso))) : null;
    const inss = paga ? (c.numeros ? await inssCongelado(this.db, c) : null) : previa && c.numeros ? inssDaPrevia(c, previa) : null;
    return montarVista({
      c,
      ...identidade,
      inssCentavos: paga ? (c.inssCentavos ?? 0) : (previa?.inssCentavos ?? 0),
      liquidoCentavos: paga ? (c.liquidoCentavos ?? 0) : (previa?.liquidoCentavos ?? 0),
      inss,
      lancamento,
      eventos,
      vale,
      chave: c.situacao === 'conferida' ? await lerChavePix(this.db, c) : null,
      feriados: await this.feriadosDoPagamento(t, c, lancamento),
      avisoDoMister: c.situacao === 'marcacao_faltando' ? await this.avisoDoMister(t, c) : null,
      semContatoDesde: c.motivoEspera === 'servidor_sem_contato' ? await ultimoContatoDoServidor(this.db, t, c.unidadeId) : null,
      podeAbrirPonto: podeAbrirOPonto(user),
    });
  }

  private async valeDo(tenantId: string, convocacaoId: string) {
    const [v] = linhas(
      await this.db.execute(sql`
        select valor_centavos, descricao, ${iso('creditado_em')} as em from vale_transporte_do_turno
         where convocacao_id = ${convocacaoId}::uuid and tenant_id = ${tenantId}::uuid`),
    );
    return v ? { valorCentavos: Number(v.valor_centavos), descricao: v.descricao ?? null, creditadoEm: new Date(String(v.em)) } : null;
  }

  /** A loja como a pessoa vê e o CNPJ da empresa (o "Empregador" do recibo). */
  private async empregador(tenantId: string, unidadeId: string): Promise<{ loja: string; cnpj: string | null }> {
    return lerEmpregador(this.db, tenantId, unidadeId);
  }

  private async feriadosDoPagamento(tenantId: string, c: ContaLida, l: LancamentoLido | null): Promise<ReadonlySet<string>> {
    if (!l) return new Set();
    const dia = dataNoFusoDaLoja(l.pagoEm, c.fuso);
    const daLoja = await feriadosDaLoja(this.db, tenantId, c.unidadeId, dia, dia);
    return new Set([...feriadosNacionais(Number(dia.slice(0, 4))).map((f) => f.dia), ...daLoja]);
  }

  /**
   * O aviso "Ponto esquecido" do Mister sobre este turno (o do turno ou o resumo do dia da loja), só com uma entrega que deu
   * certo (V39: a tela só diz o que está gravado). Sem a tabela ou sem o aviso: nulo.
   */
  private async avisoDoMister(tenantId: string, c: ContaLida): Promise<'gerente' | 'outro' | null> {
    const faltas = c.falta?.tipo === 'saida' ? ['saida'] : c.falta?.tipo === 'fora_de_ordem' ? ['entrada', 'saida'] : ['entrada'];
    const chaves = [...(c.alocacaoId ? faltas.map((f) => `ponto:${c.alocacaoId}:${f}`) : []), `ponto:${c.unidadeId}:${c.data}`];
    try {
      const [x] = linhas(
        await this.db.execute(sql`
          select bool_or(e ->> 'destino' = 'gerente') as gerente, count(*)::int as n
            from mister_aviso a
            cross join lateral jsonb_array_elements(a.entregas) e
           where a.tenant_id = ${tenantId}::uuid and a.tipo = 'ponto_esquecido'
             and a.chave in (${sql.join(chaves.map((k) => sql`${k}`), sql`, `)})
             and e ->> 'ok' = 'true'`),
      );
      return Number(x?.n ?? 0) > 0 ? (x.gerente === true ? 'gerente' : 'outro') : null;
    } catch (e: any) {
      this.log.warn(`o aviso do Mister não foi lido (a gaveta segue sem a frase): ${String(e?.code ?? e?.message ?? e).slice(0, 200)}`);
      return null;
    }
  }

  // ── A prévia e "Conferir a conta" ──────────────────────────────────────────────────────────────────────────────────

  /** GET /contas-do-dia/:id/previa-do-pagamento — o INSS e o líquido no mês de `pagoEm` (ou no de hoje na loja). */
  async previa(user: AuthUser, unidade: string | null, id: string, consulta: unknown) {
    exigirQuemPaga(user);
    const { pagoEm } = lerPelaPorta(PreviaDoPagamentoDto, consulta ?? {});
    const c = await contaDaLeitura(this.db, this.modulos, user, unidade, id);
    // A mesma conferência da gravação: a hora que não vale é recusada já aqui, antes do diálogo.
    const dia = dataNoFusoDaLoja(pagoEm ? await conferirQuandoPagou(this.db, c, pagoEm) : this.agora(), c.fuso);
    return previaPublica(await previaDoPagamento(this.db, c, competenciaDoDia(dia)));
  }

  /** POST /contas-do-dia/:id/conferir (C:153–156): a versão vista, com a linha travada. Conferir não paga: libera o lançamento. */
  async conferir(user: AuthUser, unidade: string | null, id: string, corpo: unknown) {
    exigirQuemPaga(user);
    const { versaoVista } = lerPelaPorta(ConferirContaDto, corpo);
    await contaDaLeitura(this.db, this.modulos, user, unidade, id);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await travarConta(tx, user.tenantId, id);
        const c = await contaDaLeitura(tx, this.modulos, user, unidade, id);
        const feita = (em: Date, nome: string | null) => ({ situacao: 'conferida' as const, conferidaEm: em.toISOString(), conferidaPorNome: nome });
        // O 2º toque, com a mesma versão: devolve a 1ª conferência (V141).
        if (c.situacao === 'conferida' && c.versao === versaoVista && c.conferidaEm) return feita(c.conferidaEm, c.conferidaPorNome);
        if (c.situacao !== 'para_conferir') throw new ConflictException({ message: 'Esta conta não está para conferir.', code: 'CONTA_FORA_DE_HORA' });
        if (c.versao !== versaoVista) throw new ConflictException(CONTA_MUDOU);
        if ((c.brutoCentavos ?? 0) <= 0) throw new ConflictException(CONTA_SEM_HORAS);
        const nome = String(user.nome ?? '').trim() || null;
        const [g] = linhas(
          await tx.execute(sql`
            update conta_do_dia
               set situacao = 'conferida', conferida_em = clock_timestamp(), conferida_por = ${user.colaboradorId ?? null}::uuid,
                   conferida_por_nome = ${nome}, conferida_versao = versao
             where id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid and situacao = 'para_conferir' and versao = ${versaoVista}
            returning ${iso('conferida_em')} as em`),
        );
        if (!g) throw new ConflictException(CONTA_MUDOU);
        await gravarEvento(tx, {
          tenantId: user.tenantId,
          contaId: c.id,
          tipo: 'conferida',
          quem: user.colaboradorId ?? null,
          quemNome: nome,
          detalhe: eventoConferida(user.nome, user.categoria),
        });
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          unidadeId: c.unidadeId,
          atorId: user.colaboradorId ?? null,
          atorPerfil: user.categoria,
          tipo: 'pessoas',
          acao: 'conta_do_dia.conferir',
          entidadeTipo: 'conta_do_dia',
          entidadeId: c.id,
          detalhe: { convocacaoId: c.convocacaoId, versao: versaoVista, brutoCentavos: c.brutoCentavos },
          origem: 'web',
        });
        return feita(new Date(String(g.em)), nome);
      }),
    );
  }

  // ── A dúvida da pessoa ─────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * POST /contas-do-dia/:id/duvida/responder (C:172–182): a resposta à dúvida que a tela mostrou (a mais nova — V141). Fica no
   * histórico e vai pelo WhatsApp da loja depois do commit; o recibo continua pago. A auditoria não leva o texto.
   */
  async responderDuvida(user: AuthUser, unidade: string | null, id: string, corpo: unknown) {
    exigirQuemPaga(user);
    const d = lerPelaPorta(ResponderDuvidaDto, corpo);
    const texto = d.texto.trim();
    if (texto.length < 3) throw new BadRequestException({ message: 'texto: escreva a resposta (3 a 500 letras).', code: 'CORPO_INVALIDO' });
    await contaDaLeitura(this.db, this.modulos, user, unidade, id);
    const g = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        await travarConta(tx, user.tenantId, id);
        const c = await contaDaLeitura(tx, this.modulos, user, unidade, id);
        if (!c.duvidaAbertaEm) throw new ConflictException({ message: 'Não há dúvida aberta nesta conta.', code: 'CONTA_SEM_DUVIDA' });
        const [ultima] = linhas(
          await tx.execute(sql`
            select id::text as id from conta_do_dia_evento
             where conta_id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid and tipo = 'duvida'
             order by criado_em desc, id desc limit 1`),
        );
        if (String(ultima?.id ?? '') !== d.duvidaVistaId.toLowerCase())
          throw new ConflictException({ message: 'Chegou outra dúvida: abra de novo.', code: 'CONTA_OUTRA_DUVIDA' });
        await gravarEvento(tx, {
          tenantId: user.tenantId,
          contaId: c.id,
          tipo: 'duvida_respondida',
          quem: user.colaboradorId ?? null,
          quemNome: String(user.nome ?? '').trim() || 'alguém da loja',
          detalhe: texto,
        });
        await tx.execute(sql`
          update conta_do_dia set duvida_aberta_em = null where id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          unidadeId: c.unidadeId,
          atorId: user.colaboradorId ?? null,
          atorPerfil: user.categoria,
          tipo: 'pessoas',
          acao: 'conta_do_dia.duvida_responder',
          entidadeTipo: 'conta_do_dia',
          entidadeId: c.id,
          detalhe: { convocacaoId: c.convocacaoId, letras: texto.length },
          origem: 'web',
        });
        const codigos = await criarLinksDoTrabalhador(tx, { tenantId: user.tenantId, unidadeId: c.unidadeId, colaboradorIds: [c.colaboradorId] });
        return { c, codigo: codigos.get(c.colaboradorId)! };
      }),
    );
    return mandarResposta({ db: this.db, cloud: this.cloud, log: this.log }, g.c, g.codigo, texto);
  }
}

/** A loja como a pessoa vê ("Burger da Praça · Centro") e o CNPJ da empresa. */
export async function lerEmpregador(exec: any, tenantId: string, unidadeId: string): Promise<{ loja: string; cnpj: string | null }> {
  const loja = await lojaParaOTrabalhador(exec, tenantId, unidadeId);
  const [e] = linhas(await exec.execute(sql`select nullif(btrim(coalesce(cnpj, '')), '') as cnpj from empresa where id = ${tenantId}::uuid`));
  return { loja, cnpj: e?.cnpj ?? null };
}

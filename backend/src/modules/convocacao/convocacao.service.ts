import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { AuthUser } from '../../auth/auth-user';
import { baseDaMulta, contaDoTurno, multa as multaDaBase } from '../../common/conta-do-turno';
import { dataNoFusoDaLoja, somarDias } from '../../common/data';
import { dataDaLoja } from '../../common/data-da-loja';
import { feriadosDaLoja, fusoValido, meiaNoiteNoFuso, prazoDaResposta } from '../../common/dia-util';
import { pastaDoMotofrete, periculosidadeDoTurno } from '../../common/motofrete';
import { maiorPisoNaData } from '../../common/piso-na-data';
import {
  PONTO_OFICIAL_LEITURA,
  PONTO_SEM_RELOGIO,
  type PontoOficialLeitura,
  type TipoDoRelogio,
} from '../../common/ponto-oficial-leitura';
import { diasEntre, segundaDaSemana, turnoTocaANoite, type DiaDeTrabalho } from '../../common/regras-escala';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { telefoneCadastro } from '../../common/telefone-chave';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { contratoFeito, lerFotoDaAdmissao, menorDe18 } from '../admissao/comum/itens-da-admissao';
import { linkWaMe, type ParteDaMensagem } from '../admissao/comum/mensagem-ao-trabalhador';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { registrarMultaNaConta } from '../conta-do-dia/multa-na-conta';
import { documentosTravam, situacaoDosEntregadores } from '../entregador/situacao-dos-entregadores';
import { EscalaService, janelaDaConferencia } from '../escala/escala.service';
import { ModuloService } from '../modulo/modulo.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { canalDoTrabalhador, type CanalDaLoja } from './canal-do-trabalhador';
import { conferirConvocacao, type EntradaDasConferencias, type ResultadoDasConferencias, type TurnoDaPessoa } from './conferencias';
import {
  ConferirConvocacaoDto,
  ConvocarDto,
  DesmarcarDto,
  ListaDeConvocacoesDto,
  MotivoDaRepeticaoDto,
} from './dto/convocacao.dto';
import { lerPelaPorta } from './dto/oferta.dto';
import { mandarAoTrabalhador, type EnvioAoTrabalhador } from './envio-ao-trabalhador';
import { criarLinksDoTrabalhador, linkDoTrabalhador, lojaParaOTrabalhador } from './link-do-trabalhador';
import { exigirContratacaoNaLoja, lojasDaLeitura } from './lojas-da-leitura';
import { exigirQuemOferece, OfertaService, turnoDaResposta, type TurnoLido } from './oferta.service';
import { lerRepeticao, SEMANAS_DO_ALERTA } from './repeticao';
import {
  antecedenciaNaGaveta,
  avisoDepoisDeDesmarcar,
  avisoDoCanalDaConvocacao,
  avisoDoDesmarcar,
  corpoDaConvocacao,
  diaComAno,
  diaDoHistorico,
  detalheDaLinha,
  estadoDepoisDeConvocar,
  eventoDesmarcada,
  eventoMandada,
  eventoMotivo,
  horaNoFusoDaLoja,
  horarioCurto,
  LINHA_DO_PRAZO,
  linhaDaRepeticao,
  linhaDoDesmarcar,
  motivoDaConvocacao,
  motivoDoAviso,
  MOTIVOS_DO_DESMARCAR,
  NOTA_DA_MENSAGEM_DA_CONVOCACAO,
  payloadsDaConvocacao,
  prazoPorExtenso,
  quemDissePodeNaGaveta,
  resumoDepoisDeConvocar,
  ROTULOS_DAS_SITUACOES,
  rotuloDaLinha,
  SITUACOES_DA_CONVOCACAO,
  textoDoDesmarcar,
  VAZIO_DAS_CONVOCACOES,
  type PorQueSemModelo,
  variaveisDaConvocacao,
  variaveisDoAvisoDaConvocacao,
  type TextoDaConvocacao,
} from './textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CONVOCAÇÃO FORMAL DO INTERMITENTE (frente 3 da contratação, fase 7; protótipo `regem-contratacao-intermitente.html`, aba
// "Convocação", seções 3 a 5; mig 590; CLT, art. 452-A). Na Escala, o turno em aberto ganha "Convocar": a gaveta mostra as
// conferências (`conferir` — a função pura `conferencias.ts`, a mesma que a gravação usa de novo, V74), a mensagem que vai e
// o prazo; "Convocar a Ana" grava (`convocar`) e manda a jornada pelo WhatsApp da loja com o "Aceito" e o "Não aceito". A
// pessoa responde pelo botão ou pela página (`resposta-da-convocacao.ts`, uma função para as duas portas — V169); sem resposta
// em 1 dia útil, vale como recusa (`convocacao-rotina.service.ts`). Pessoas › Contratação › Convocações lista (`listar`), abre o
// histórico (`ver`), desmarca o turno aceito com a multa de 50% (`desmarcar`), grava o motivo da repetição (`motivo`) e mostra
// quem pede revisão: a mesma pessoa nos mesmos dias (`repeticoes`).
//
// Só NUVEM (as tabelas da convocação são `@cloud-only`). Só o presidente e o gerente com a permissão "Admissões", com o módulo
// "Contratação" ligado na loja da LINHA (conferido de novo aqui — com "Todas as lojas", a guarda olhou o padrão da rede: V96,
// V130). O dia de "hoje" é o da LOJA (V46).
//
// Convocar (uma transação, V118/V149): a chave (a 1ª gravação devolve a mesma resposta; outros dados = 409), a alocação travada
// e conferida de novo (viva, sem pessoa, sem outra convocação viva), as conferências de novo DEPOIS de travar (V146), a
// convocação com a jornada da hora (o horário, a função, os valores do contrato), as conferências gravadas, o prazo, o evento,
// a auditoria (sem telefone nem CPF — V5) e o link da página. Depois do commit, a rede (V167): a mensagem sai e o resultado é
// gravado logo depois; o que não sai pelo WhatsApp da loja (a conexão por QR Code, sem WhatsApp, a equipe na conversa, o modelo
// ainda sem a aprovação da Meta fora das 24 h) volta na resposta com o `wa.me` pronto e o motivo (fora do protótipo).

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAO_ACHOU_TURNO = 'Turno não encontrado.';
const NAO_ACHOU = 'Convocação não encontrada.';
/** O modelo da Meta da convocação (`CATALOGO_UTILIDADE`). */
export const MODELO_DA_CONVOCACAO = 'convocacao_turno';
/** O modelo da Meta dos avisos da convocação: o fim do prazo e o desmarcar. */
export const MODELO_DO_AVISO_DA_CONVOCACAO = 'convocacao_aviso';
/** Quantas convocações a lista traz de uma vez (o período é de 2 semanas ou de um mês: cabe). */
const LIMITE_DA_LISTA = 200;
/** Até quantos dias depois de hoje o prazo pode ir (os feriados lidos da loja). */
const DIAS_DE_FERIADO_LIDOS = 40;
/** "Pede revisão": as semanas lidas para trás e para frente. */
const REVISAO_SEMANAS_ATRAS = 8;
const REVISAO_SEMANAS_FRENTE = 4;

/** O instante como texto ISO, lido do banco sem depender do fuso da sessão (o `db.execute` devolve o timestamptz em texto — ERR-524). */
const iso = (col: string) => sql.raw(`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);
const dataDe = (v: unknown): Date | null => (v ? new Date(String(v)) : null);

/**
 * A situação que vale agora: a que espera e já passou do prazo (a rotina fecha a cada minuto) já é "sem resposta". A mesma
 * regra na lista, na gaveta e na página do trabalhador (a convocação tem o apelido `c`).
 */
export const SITUACAO_EFETIVA = sql.raw(
  `(case when c.situacao in ('enviando', 'esperando') and c.prazo_resposta_em <= now() then 'sem_resposta' ` +
    `when c.situacao = 'enviando' then 'esperando' else c.situacao end)`,
);

/**
 * A situação como Pessoas › Contratação › Convocações mostra (fase 8, A:206 e A:227–230): a aceita cujo turno já tem marcação do
 * ponto na conta do dia é "trabalhada". Só na lista, nas contagens, no filtro e na gaveta: a resposta, o desmarcar e a página da
 * pessoa continuam com a `SITUACAO_EFETIVA`.
 */
export const SITUACAO_NA_LISTA = sql.raw(
  `(case when c.situacao = 'aceita' and exists (select 1 from conta_do_dia cd where cd.convocacao_id = c.id and cd.tipo = 'turno' ` +
    `and cd.situacao <> 'esperando_ponto' and jsonb_array_length(cd.marcacoes) > 0) then 'trabalhada' ` +
    `when c.situacao in ('enviando', 'esperando') and c.prazo_resposta_em <= now() then 'sem_resposta' ` +
    `when c.situacao = 'enviando' then 'esperando' else c.situacao end)`,
);

/** A pessoa como a convocação lê: o nome, o sexo, o telefone (só no servidor), a idade e a admissão intermitente da função. */
interface PessoaLida {
  id: string;
  nome: string;
  sexo: 'F' | 'M' | null;
  telefone: string;
  cpf: string;
  nascimento: string | null;
  menor18: boolean;
  admissaoId: string;
  horaDiaCentavos: number;
  horaNoiteCentavos: number | null;
  /** 30 para o entregador de moto NA FUNÇÃO deste turno; 0 para os outros. Fica gravada na convocação, como a hora. */
  periculosidadePct: number;
}

type Relogio = EntradaDasConferencias['relogio'];

/** O instante em que o turno começa (o dia e a hora no fuso da loja). */
function inicioDoTurno(data: string, inicio: string, fuso: string | null): Date {
  const min = Number(String(inicio).slice(0, 2)) * 60 + Number(String(inicio).slice(3, 5));
  return new Date(meiaNoiteNoFuso(data, fuso).getTime() + min * 60000);
}

/** O dia útil do prazo (no fuso da loja): o prazo gravado é a meia-noite que abre o dia seguinte a ele. */
export function diaUtilDoPrazo(prazo: Date | null, fuso: string | null): string | null {
  return prazo ? dataNoFusoDaLoja(new Date(prazo.getTime() - 1), fusoValido(fuso)) : null;
}

const sexoDe = (s: unknown): 'F' | 'M' | null => (s === 'F' || s === 'M' ? s : null);

/**
 * O porquê do envio gravado, para a frase do motivo ser a mesma da 1ª resposta (na repetição e na lista): o `fora_da_janela`
 * só nasce do modelo sem a aprovação da Meta (`mandarAoTrabalhador`); os outros não guardam o porquê.
 */
const porqueDoEnvio = (envio: string): PorQueSemModelo | null => (envio === 'fora_da_janela' ? 'modelo_pendente' : null);

@Injectable()
export class ConvocacaoService {
  private readonly log = new Logger('Convocacao');
  private readonly ponto: PontoOficialLeitura;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly modulos: ModuloService,
    private readonly escala: EscalaService,
    private readonly ofertas: OfertaService,
    // O WhatsApp oficial da loja. Opcional: os testes passam um falso (ou nenhum — aí nada sai e volta o `wa.me`).
    @Optional() private readonly cloud?: WhatsappCloudService,
    // O relógio de ponto da loja (a P1 do ponto liga; sem ela, a loja sem relógio — nada a conferir).
    @Optional() @Inject(PONTO_OFICIAL_LEITURA) ponto?: PontoOficialLeitura,
  ) {
    this.ponto = ponto ?? PONTO_SEM_RELOGIO;
  }

  /** O agora do processo (o teste troca). O "hoje" sai dele no fuso da LOJA (`dataDaLoja`). */
  protected agora(): Date {
    return new Date();
  }

  // ── A loja e o módulo ───────────────────────────────────────────────────────────────────────────────────────────────

  /** A loja da tela para ESCREVER (V86), como a oferta: a do cabeçalho; sem ela, a única; com "Todas" e mais de uma, recusa. */
  private async lojaParaEscrever(tenantId: string, unidade: string | null): Promise<string> {
    if (unidade) {
      if (!UUID.test(unidade)) throw new NotFoundException(NAO_ACHOU_TURNO);
      return unidade;
    }
    const lojas = linhas(
      await this.db.execute(sql`
        select id::text as id from unidade where tenant_id = ${tenantId}::uuid and deleted_at is null order by id limit 2`),
    );
    if (lojas.length === 1) return String(lojas[0].id);
    if (!lojas.length) throw new NotFoundException(NAO_ACHOU_TURNO);
    throw new BadRequestException({ message: 'Escolha a loja no seletor do topo para convocar.', code: 'CONVOCACAO_ESCOLHA_A_LOJA' });
  }

  /** O módulo "Contratação" ligado na loja da LINHA (a guarda olhou a do cabeçalho, que com "Todas" é a rede). */
  private exigirModulo(tenantId: string, unidadeId: string, conn: any): Promise<void> {
    return exigirContratacaoNaLoja(this.modulos, tenantId, unidadeId, conn);
  }

  // ── As leituras da convocação ──────────────────────────────────────────────────────────────────────────────────────

  /**
   * A pessoa: viva, ativa, intermitente DA LOJA do turno, com a admissão intermitente não encerrada NA FUNÇÃO do turno (a
   * hora do contrato vem dela). Fora disso, 400 — quem não tem o contrato da função não é convocado para ela.
   */
  private async lerPessoa(conn: any, tenantId: string, colaboradorId: string, t: TurnoLido): Promise<PessoaLida> {
    if (!UUID.test(String(colaboradorId))) throw new NotFoundException('Pessoa não encontrada.');
    const [p] = linhas(
      await conn.execute(sql`
        select c.id::text as id, coalesce(nullif(btrim(dp.nome_social), ''), c.nome) as nome, dp.sexo,
               coalesce(c.telefone, '') as telefone, coalesce(dp.cpf, '') as cpf,
               to_char(dp.data_nascimento, 'YYYY-MM-DD') as nascimento, c.status, c.vinculo,
               c.unidade_id::text as unidade_id, coalesce(rt.menor_18, false) as menor_18,
               ad.id::text as admissao_id, ad.hora_dia_centavos, ad.hora_noite_centavos, ec.veiculo
          from colaborador c
          left join entregador_cadastro ec on ec.colaborador_id = c.id and ec.tenant_id = c.tenant_id
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
          left join colaborador_regra_trabalho rt on rt.id = c.id and rt.tenant_id = c.tenant_id
          left join lateral (
            select x.id, x.hora_dia_centavos, x.hora_noite_centavos
              from admissao x
             where x.colaborador_id = c.id and x.tenant_id = c.tenant_id and x.situacao <> 'encerrada'
               and x.vinculo = 'intermitente' and x.funcao_id = ${t.funcaoId}::uuid
             order by x.created_at desc, x.id desc
             limit 1) ad on true
         where c.id = ${colaboradorId}::uuid and c.tenant_id = ${tenantId}::uuid and c.deleted_at is null`),
    );
    if (!p) throw new NotFoundException('Pessoa não encontrada.');
    if (
      p.status !== 'ativo' ||
      p.vinculo !== 'intermitente' ||
      String(p.unidade_id ?? '') !== t.unidadeId ||
      !p.admissao_id ||
      !(Number(p.hora_dia_centavos) > 0)
    )
      throw new BadRequestException({
        message: 'Só quem é intermitente da loja, com a função no contrato, pode ser convocado para este turno.',
        code: 'CONVOCACAO_PESSOA_FORA',
      });
    return {
      id: String(p.id),
      nome: String(p.nome ?? '').trim(),
      sexo: sexoDe(p.sexo),
      telefone: String(p.telefone ?? ''),
      cpf: String(p.cpf ?? ''),
      nascimento: p.nascimento ? String(p.nascimento) : null,
      menor18: p.menor_18 === true,
      admissaoId: String(p.admissao_id),
      horaDiaCentavos: Number(p.hora_dia_centavos),
      horaNoiteCentavos: p.hora_noite_centavos === null || p.hora_noite_centavos === undefined ? null : Number(p.hora_noite_centavos),
      periculosidadePct: periculosidadeDoTurno(t.funcao, p.veiculo),
    };
  }

  /**
   * O relógio de ponto da loja (FORA da transação: é a leitura da Secullum, pela rede — V167). A loja sem ponto oficial: nulo
   * (nada a conferir). A leitura que falha não vira "sem relógio" (V37): a linha diz "Não deu para conferir" e não trava.
   */
  private async lerRelogio(tenantId: string, unidadeId: string, cpf: string): Promise<Relogio> {
    let tipo: TipoDoRelogio;
    try {
      tipo = await this.ponto.tipoDoRelogioDaLoja(tenantId, unidadeId);
    } catch (e: any) {
      this.log.warn(`o tipo do relógio de ponto não foi lido (a conferência avisa): ${String(e?.message ?? e).slice(0, 200)}`);
      return { tipo: null, existe: false, lidoEm: null, semCpf: false };
    }
    if (!tipo) return null;
    const doc = String(cpf ?? '').replace(/\D/g, '');
    if (doc.length !== 11) return { tipo, existe: false, lidoEm: null, semCpf: true };
    try {
      const r = await this.ponto.funcionarioNaSecullum(tenantId, unidadeId, doc);
      return { tipo, existe: r?.existe === true, lidoEm: r?.lidoEm ?? null, semCpf: false };
    } catch (e: any) {
      this.log.warn(`o cadastro no relógio de ponto não foi lido (a conferência avisa): ${String(e?.message ?? e).slice(0, 200)}`);
      return { tipo, existe: false, lidoEm: null, semCpf: false };
    }
  }

  /** A convocação viva do turno (esperando ou aceita), ou nula. */
  private async convocacaoViva(conn: any, tenantId: string, alocacaoId: string): Promise<string | null> {
    const [c] = linhas(
      await conn.execute(sql`
        select id::text as id from convocacao
         where tenant_id = ${tenantId}::uuid and escala_alocacao_id = ${alocacaoId}::uuid
           and situacao in ('enviando', 'esperando', 'aceita')
         limit 1`),
    );
    return c ? String(c.id) : null;
  }

  /**
   * As conferências (a mesma leitura na gaveta e na gravação — V74): a admissão (contrato, eSocial, ASO), as férias, o maior
   * piso da função na data, as regras da Escala com as convocações da pessoa que ainda esperam resposta (a alocação delas segue
   * vaga até o "Aceito"), a repetição, a idade no dia do turno e o prazo pelos feriados da loja. `conn` = a transação de quem
   * grava (lê depois de travar — V136). `travar`: na gravação, a admissão fica travada até o commit (`for update`, V146) — a
   * troca do ASO, do contrato ou do eSocial que chega junto espera a convocação, e nunca muda o que a conferência acabou de ler.
   */
  private async montarConferencia(
    conn: any,
    tenantId: string,
    t: TurnoLido,
    p: PessoaLida,
    relogio: Relogio,
    hoje: string,
    travar = false,
  ): Promise<{ resultado: ResultadoDasConferencias; prazo: { diaUtil: string; instante: Date }; repeticaoSemanas: number }> {
    const foto = await lerFotoDaAdmissao(conn, tenantId, p.admissaoId, { travar });
    const [f] = linhas(
      await conn.execute(sql`
        select exists (
          select 1 from dia_especial de
           where de.tenant_id = ${tenantId}::uuid and de.colaborador_id = ${p.id}::uuid and de.tipo = 'ferias'
             and de.deleted_at is null and ${t.data}::date between de.data and coalesce(de.data_fim, de.data)) as ferias`),
    );
    const piso = await maiorPisoNaData(conn, tenantId, t.unidadeId, t.funcaoId, t.data);

    // As outras convocações vivas da pessoa perto do turno: as que esperam a resposta (no prazo) entram na conta da Escala; as
    // aceitas já estão na Escala com a pessoa — só a frase diz "convocado".
    const [de, ate] = janelaDaConferencia(t.data, t.data);
    const outras = linhas(
      await conn.execute(sql`
        select c.situacao, to_char(c.data, 'YYYY-MM-DD') as data, to_char(c.hora_inicio, 'HH24:MI') as inicio,
               to_char(c.hora_fim, 'HH24:MI') as fim, to_char(c.pausa_inicio, 'HH24:MI') as pausa_inicio,
               to_char(c.pausa_fim, 'HH24:MI') as pausa_fim
          from convocacao c
         where c.tenant_id = ${tenantId}::uuid and c.colaborador_id = ${p.id}::uuid
           and (c.situacao = 'aceita' or (c.situacao in ('enviando', 'esperando') and c.prazo_resposta_em > now()))
           and c.data between ${de}::date and ${ate}::date
           and c.escala_alocacao_id is distinct from ${t.id}::uuid`),
    );
    const extras: TurnoDaPessoa[] = outras
      .filter((c) => c.situacao !== 'aceita')
      .map((c) => ({
        data: String(c.data),
        turno: { horaInicio: String(c.inicio), horaFim: String(c.fim), pausaInicio: c.pausa_inicio ?? null, pausaFim: c.pausa_fim ?? null },
        fonte: 'convocacao' as const,
      }));
    const aceitas = new Set(outras.filter((c) => c.situacao === 'aceita').map((c) => `${c.data} ${c.inicio}`));
    const regras = await this.escala.regrasParaConvocar(conn, tenantId, p.id, t.id, extras);
    if (!regras) throw new NotFoundException(NAO_ACHOU_TURNO);
    const turnos: TurnoDaPessoa[] = regras.outras.map((o: DiaDeTrabalho) =>
      (extras as DiaDeTrabalho[]).includes(o)
        ? (o as TurnoDaPessoa)
        : { ...o, fonte: aceitas.has(`${String(o.data).slice(0, 10)} ${String(o.turno.horaInicio).slice(0, 5)}`) ? 'convocacao' : 'escala' },
    );

    const noite = turnoTocaANoite({ horaInicio: t.inicio, horaFim: t.fim });
    const repeticao = await lerRepeticao(conn, tenantId, p.id, t.data, noite);
    // A idade NO DIA DO TURNO pela data de nascimento; sem ela, a marca da admissão (ou da regra de trabalho).
    const menor18 = p.nascimento ? menorDe18(p.nascimento, t.data) : foto?.menor18 === true || p.menor18;
    const feriados = await feriadosDaLoja(conn, tenantId, t.unidadeId, hoje, somarDias(hoje, DIAS_DE_FERIADO_LIDOS));
    const prazo = prazoDaResposta(hoje, feriados, t.fuso);
    // O turno do entregador de moto: a pasta do motofrete NO DIA DO TURNO (a validade que vence antes dele já conta).
    const motofrete = p.periculosidadePct
      ? {
          pasta: (await situacaoDosEntregadores(conn, tenantId, [p.id], t.data)).get(p.id)?.pasta ?? pastaDoMotofrete([], t.data, null),
          travam: await documentosTravam(conn, tenantId),
        }
      : null;
    const resultado = conferirConvocacao({
      hoje,
      prazoDaResposta: prazo.diaUtil,
      turno: { data: t.data, inicio: t.inicio, fim: t.fim, pausaInicio: t.pausaInicio, pausaFim: t.pausaFim, setor: t.setor },
      pessoa: { nome: p.nome, sexo: p.sexo },
      admissao: {
        contratoFeito: contratoFeito(foto?.contrato ?? null),
        esocialAceito: !!foto?.esocialAceitoEm,
        asoApto: foto?.asoResultado === 'apto',
        horaDiaCentavos: p.horaDiaCentavos,
        horaNoiteCentavos: p.horaNoiteCentavos,
        periculosidadePct: p.periculosidadePct,
      },
      menor18,
      ferias: f?.ferias === true,
      piso,
      escala: { bloqueios: regras.bloqueios, turnos },
      repeticao,
      relogio,
      motofrete,
    });
    return { resultado, prazo, repeticaoSemanas: repeticao.n };
  }

  /** "Quem disse que pode" (A:125): quem respondeu "Posso" ao turno oferecido, com o dia e a hora no fuso da loja. */
  private async quemDissePode(conn: any, tenantId: string, t: TurnoLido) {
    const r = linhas(
      await conn.execute(sql`
        select av.colaborador_id::text as colaborador_id, coalesce(nullif(btrim(dp.nome_social), ''), c.nome) as nome,
               ${iso('av.respondido_em')} as respondido_em
          from turno_oferecido_aviso av
          join turno_oferecido o on o.id = av.turno_oferecido_id and o.tenant_id = av.tenant_id
          join colaborador c on c.id = av.colaborador_id and c.tenant_id = av.tenant_id and c.deleted_at is null
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
         where o.escala_alocacao_id = ${t.id}::uuid and av.tenant_id = ${tenantId}::uuid and av.resposta = 'posso'
         order by av.respondido_em, av.id`),
    );
    return r.map((x) => {
      const em = dataDe(x.respondido_em);
      return {
        colaboradorId: String(x.colaborador_id),
        nome: String(x.nome ?? '').trim(),
        texto: em ? quemDissePodeNaGaveta(x.nome, em, t.fuso) : String(x.nome ?? '').trim(),
      };
    });
  }

  // ── A gaveta "Convocar" (sem gravar) ───────────────────────────────────────────────────────────────────────────────

  /** POST /convocacoes/conferir — as conferências, a mensagem que vai, o prazo e o botão (A:111–159). */
  async conferir(user: AuthUser, unidade: string | null, corpo: unknown) {
    exigirQuemOferece(user);
    const { alocacaoId, colaboradorId } = lerPelaPorta(ConferirConvocacaoDto, corpo);
    const loja = await this.lojaParaEscrever(user.tenantId, unidade);
    const t = await this.ofertas.lerTurno(this.db, user.tenantId, alocacaoId, loja, false);
    await this.exigirModulo(user.tenantId, t.unidadeId, this.db);
    if (t.colaboradorId) throw new ConflictException({ message: 'Este turno já tem pessoa.', code: 'TURNO_COM_PESSOA' });
    if (await this.convocacaoViva(this.db, user.tenantId, t.id))
      throw new ConflictException({ message: 'Este turno já tem uma convocação.', code: 'CONVOCACAO_JA_FEITA' });
    const p = await this.lerPessoa(this.db, user.tenantId, colaboradorId, t);
    const relogio = await this.lerRelogio(user.tenantId, t.unidadeId, p.cpf);
    const hoje = await dataDaLoja(this.db, user.tenantId, t.unidadeId, this.agora());
    const { resultado, prazo } = await this.montarConferencia(this.db, user.tenantId, t, p, relogio, hoje);
    const nomeDaLoja = await lojaParaOTrabalhador(this.db, user.tenantId, t.unidadeId);
    const canal = await canalDoTrabalhador(this.db, user.tenantId, MODELO_DA_CONVOCACAO);
    const texto = this.textoDaConvocacao(nomeDaLoja, t, p, prazo.diaUtil);
    return {
      turno: turnoDaResposta(t),
      pessoa: { id: p.id, nome: p.nome },
      linhas: resultado.linhas,
      pode: resultado.pode,
      pedeMotivo: resultado.pedeMotivo,
      mensagem: resultado.mensagem,
      recusa: resultado.recusa,
      perguntaDoMotivo: resultado.perguntaDoMotivo,
      notaDoMotivo: resultado.notaDoMotivo,
      botao: resultado.botao,
      antecedencia: antecedenciaNaGaveta(hoje, t.data),
      prazo: { diaUtil: prazo.diaUtil, texto: prazoPorExtenso(prazo.diaUtil) },
      quemDissePode: await this.quemDissePode(this.db, user.tenantId, t),
      mensagemQueVai: { texto: corpoDaConvocacao(texto), botoes: ['Aceito', 'Não aceito'], nota: NOTA_DA_MENSAGEM_DA_CONVOCACAO },
      aviso: avisoDoCanalDaConvocacao(canal),
    };
  }

  /** A jornada como a mensagem diz: a loja, o turno, a função, a hora do contrato e o dia útil do prazo. */
  private textoDaConvocacao(loja: string, t: TurnoLido, p: PessoaLida, diaUtil: string): TextoDaConvocacao {
    return {
      loja,
      data: t.data,
      inicio: t.inicio,
      fim: t.fim,
      pausaInicio: t.pausaInicio,
      pausaFim: t.pausaFim,
      funcao: t.funcao,
      horaDiaCentavos: p.horaDiaCentavos,
      horaNoiteCentavos: p.horaNoiteCentavos,
      periculosidadePct: p.periculosidadePct,
      diaUtil,
    };
  }

  // ── Convocar ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A convocação gravada pela chave (a repetição do mesmo "Convocar" — V149). */
  private async pelaChave(conn: any, tenantId: string, chave: string) {
    const [c] = linhas(
      await conn.execute(sql`
        select c.id::text as id, c.unidade_id::text as unidade_id, c.escala_alocacao_id::text as alocacao_id,
               c.colaborador_id::text as colaborador_id, ${SITUACAO_EFETIVA} as situacao, c.envio, c.motivo_repeticao,
               ${iso('c.convocada_em')} as convocada_em, ${iso('c.prazo_resposta_em')} as prazo,
               to_char(c.data, 'YYYY-MM-DD') as data, to_char(c.hora_inicio, 'HH24:MI') as inicio,
               to_char(c.hora_fim, 'HH24:MI') as fim, to_char(c.pausa_inicio, 'HH24:MI') as pausa_inicio,
               to_char(c.pausa_fim, 'HH24:MI') as pausa_fim, c.funcao_nome, c.hora_dia_centavos, c.hora_noite_centavos, c.periculosidade_pct,
               coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome, dp.sexo, coalesce(col.telefone, '') as telefone,
               u.timezone as fuso
          from convocacao c
          join colaborador col on col.id = c.colaborador_id and col.tenant_id = c.tenant_id
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.colaborador_id and dp.tenant_id = c.tenant_id
          join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.chave = ${chave}::uuid`),
    );
    return c ?? null;
  }

  /**
   * A mesma convocação de novo (a resposta que não chegou): os mesmos turno e pessoa, e o mesmo motivo quando a tela manda um
   * (o motivo gravado depois, pela revisão, não faz a repetição virar outra). Diferente = 409 com o que a 1ª gravou.
   */
  private mesmaConvocacao(c: any, d: { alocacaoId: string; colaboradorId: string; motivo: string | null }): boolean {
    if (String(c.alocacao_id ?? '').toLowerCase() !== d.alocacaoId.toLowerCase()) return false;
    if (String(c.colaborador_id).toLowerCase() !== d.colaboradorId.toLowerCase()) return false;
    if (d.motivo !== null && String(c.motivo_repeticao ?? '') !== d.motivo) return false;
    return true;
  }

  /** POST /convocacoes — "Convocar a Ana": grava e manda a jornada (o que não sai pelo WhatsApp da loja volta com o wa.me). */
  async convocar(user: AuthUser, unidade: string | null, corpo: unknown) {
    exigirQuemOferece(user);
    const dto = lerPelaPorta(ConvocarDto, corpo);
    const motivo = dto.motivoRepeticao === undefined ? null : String(dto.motivoRepeticao).trim();
    if (motivo !== null && motivo.length < 3)
      throw new BadRequestException({ message: 'motivoRepeticao: escreva o motivo (3 letras ou mais).', code: 'CORPO_INVALIDO' });
    const chave = dto.chave.toLowerCase();
    const pedido = { alocacaoId: dto.alocacaoId, colaboradorId: dto.colaboradorId, motivo };
    const loja = await this.lojaParaEscrever(user.tenantId, unidade);

    // A chave fora da transação é só o atalho (V149): a gravação confere de novo DENTRO, depois da trava da chave.
    const ja = await this.pelaChave(this.db, user.tenantId, chave);
    if (ja) {
      if (!this.mesmaConvocacao(ja, pedido))
        throw new ConflictException({ message: 'Esta convocação já foi mandada com outros dados.', code: 'CONVOCACAO_OUTROS_DADOS' });
      return this.respostaDaRepetida(user.tenantId, ja);
    }

    // As leituras de antes (a recusa cedo, sem travar) e o relógio de ponto FORA da transação (é rede — V167).
    const t0 = await this.ofertas.lerTurno(this.db, user.tenantId, dto.alocacaoId, loja, false);
    await this.exigirModulo(user.tenantId, t0.unidadeId, this.db);
    const p0 = await this.lerPessoa(this.db, user.tenantId, dto.colaboradorId, t0);
    const relogio = await this.lerRelogio(user.tenantId, t0.unidadeId, p0.cpf);

    const gravado = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        // A mesma chave ao mesmo tempo (dois toques): uma espera a outra e relê.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('convocacao-chave'), hashtext(${chave}))`);
        const repetida = await this.pelaChave(tx, user.tenantId, chave);
        if (repetida) {
          if (!this.mesmaConvocacao(repetida, pedido))
            throw new ConflictException({ message: 'Esta convocação já foi mandada com outros dados.', code: 'CONVOCACAO_OUTROS_DADOS' });
          return { repetida };
        }
        const t = await this.ofertas.lerTurno(tx, user.tenantId, dto.alocacaoId, loja, true);
        await this.exigirModulo(user.tenantId, t.unidadeId, tx);
        if (t.colaboradorId) throw new ConflictException({ message: 'Este turno já tem pessoa.', code: 'TURNO_COM_PESSOA' });
        if (await this.convocacaoViva(tx, user.tenantId, t.id))
          throw new ConflictException({ message: 'Este turno já tem uma convocação.', code: 'CONVOCACAO_JA_FEITA' });
        // A mesma pessoa em dois turnos ao mesmo tempo (duas gavetas): uma convocação dela por vez, para a conta da Escala
        // de uma enxergar a outra (V148).
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('convocacao-pessoa'), hashtext(${dto.colaboradorId.toLowerCase()}))`);
        const p = await this.lerPessoa(tx, user.tenantId, dto.colaboradorId, t);
        const hoje = await dataDaLoja(tx, user.tenantId, t.unidadeId, this.agora());
        const { resultado, prazo, repeticaoSemanas } = await this.montarConferencia(tx, user.tenantId, t, p, relogio, hoje, true);
        if (!resultado.pode)
          throw new BadRequestException({
            message: resultado.fraseQueTrava ?? resultado.mensagem,
            code: 'CONVOCACAO_NAO_PODE',
            conferencia: resultado.linhas.find((l) => l.ok === false)?.codigo ?? null,
          });
        if (resultado.pedeMotivo && !motivo)
          throw new BadRequestException({ message: 'Para convocar, registre o motivo, ou ofereça a vaga CLT.', code: 'CONVOCACAO_PEDE_MOTIVO' });

        let c: any;
        try {
          [c] = linhas(
            await tx.execute(sql`
              insert into convocacao (
                tenant_id, unidade_id, escala_alocacao_id, turno_oferecido_id, colaborador_id, admissao_id, chave,
                data, hora_inicio, hora_fim, pausa_inicio, pausa_fim, funcao_nome, hora_dia_centavos, hora_noite_centavos, periculosidade_pct,
                convocada_por, convocada_por_nome, prazo_resposta_em, conferencias, motivo_repeticao, repeticao_semanas)
              values (
                ${user.tenantId}::uuid, ${t.unidadeId}::uuid, ${t.id}::uuid, ${t.ofertaId}::uuid, ${p.id}::uuid,
                ${p.admissaoId}::uuid, ${chave}::uuid, ${t.data}::date, ${t.inicio}::time, ${t.fim}::time,
                ${t.pausaInicio}::time, ${t.pausaFim}::time, ${t.funcao || null}, ${p.horaDiaCentavos}::int,
                ${p.horaNoiteCentavos}::int, ${p.periculosidadePct}::smallint, ${user.colaboradorId ?? null}::uuid, ${String(user.nome ?? '').trim() || null},
                ${prazo.instante.toISOString()}::timestamptz, ${JSON.stringify(resultado.linhas)}::jsonb,
                ${motivo}, ${repeticaoSemanas}::int)
              returning id::text as id, ${iso('convocada_em')} as convocada_em`),
          );
        } catch (e: any) {
          // A outra convocação do mesmo turno passou antes (o índice único da alocação): 409 (V24).
          if ((e?.code ?? e?.cause?.code) === '23505')
            throw new ConflictException({ message: 'Este turno já tem uma convocação.', code: 'CONVOCACAO_JA_FEITA' });
          throw e;
        }
        await tx.execute(sql`
          insert into convocacao_evento (tenant_id, convocacao_id, tipo, quem, quem_nome, detalhe)
          values (${user.tenantId}::uuid, ${c.id}::uuid, 'mandada', ${user.colaboradorId ?? null}::uuid,
                  ${String(user.nome ?? '').trim() || null}, ${eventoMandada(user.nome, user.categoria)})`);
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          unidadeId: t.unidadeId,
          atorId: user.colaboradorId ?? null,
          atorPerfil: user.categoria,
          tipo: 'pessoas',
          acao: 'convocacao.mandar',
          entidadeTipo: 'convocacao',
          entidadeId: String(c.id),
          detalhe: {
            alocacaoId: t.id,
            colaboradorId: p.id,
            data: t.data,
            funcao: t.funcao,
            prazo: prazo.diaUtil,
            repeticaoSemanas,
            comMotivo: !!motivo,
          },
          origem: 'web',
        });
        const codigos = await criarLinksDoTrabalhador(tx, { tenantId: user.tenantId, unidadeId: t.unidadeId, colaboradorIds: [p.id] });
        return {
          nova: {
            id: String(c.id),
            convocadaEm: new Date(String(c.convocada_em)),
            prazo,
            turno: t,
            pessoa: p,
            codigo: codigos.get(p.id)!,
          },
        };
      }),
    );

    if ('repetida' in gravado && gravado.repetida) return this.respostaDaRepetida(user.tenantId, gravado.repetida);
    const g = (gravado as any).nova as {
      id: string;
      convocadaEm: Date;
      prazo: { diaUtil: string; instante: Date };
      turno: TurnoLido;
      pessoa: PessoaLida;
      codigo: string;
    };

    // Depois do commit: a rede (V167). Nunca lança — o resultado vira a linha e a resposta.
    const nomeDaLoja = await lojaParaOTrabalhador(this.db, user.tenantId, g.turno.unidadeId).catch(() => '');
    const texto = this.textoDaConvocacao(nomeDaLoja, g.turno, g.pessoa, g.prazo.diaUtil);
    const envio = await this.mandarConvocacao(user.tenantId, { id: g.id, telefone: g.pessoa.telefone, codigo: g.codigo, texto });
    const saiu = envio.resultado === 'enviado';
    const hora = horaNoFusoDaLoja(g.convocadaEm, g.turno.fuso);
    return {
      id: g.id,
      situacao: 'esperando',
      convocadaEm: g.convocadaEm.toISOString(),
      prazoRespostaEm: g.prazo.instante.toISOString(),
      envio: envio.resultado,
      motivo: motivoDaConvocacao(envio.resultado, g.pessoa.nome, envio.porque),
      waMe: envio.waMe,
      estado: estadoDepoisDeConvocar(saiu, hora),
      resumo: saiu ? resumoDepoisDeConvocar(g.pessoa.nome, g.pessoa.sexo, hora, g.prazo.diaUtil) : null,
      prazo: { diaUtil: g.prazo.diaUtil, texto: prazoPorExtenso(g.prazo.diaUtil) },
      repetida: false,
    };
  }

  /**
   * A resposta da repetição (V149): o que a 1ª gravou. Quando a convocação não saiu pelo WhatsApp da loja, um link novo da
   * página (o código não fica guardado — só o resumo dele) e o `wa.me` de novo; a mensagem que ainda está saindo (`reservado`)
   * não volta a sair (V142: a entrega incerta nunca se repete).
   */
  private async respostaDaRepetida(tenantId: string, c: any) {
    const convocadaEm = new Date(String(c.convocada_em));
    const prazoEm = dataDe(c.prazo);
    const diaUtil = diaUtilDoPrazo(prazoEm, c.fuso) ?? '';
    const envio = String(c.envio);
    const saiu = envio === 'enviado' || envio === 'reservado';
    let waMe: string | null = null;
    if (!saiu) {
      try {
        const codigos = await criarLinksDoTrabalhador(this.db, {
          tenantId,
          unidadeId: String(c.unidade_id),
          colaboradorIds: [String(c.colaborador_id)],
        });
        const loja = await lojaParaOTrabalhador(this.db, tenantId, String(c.unidade_id)).catch(() => '');
        const texto: TextoDaConvocacao = {
          loja,
          data: String(c.data),
          inicio: String(c.inicio),
          fim: String(c.fim),
          pausaInicio: c.pausa_inicio ?? null,
          pausaFim: c.pausa_fim ?? null,
          funcao: c.funcao_nome,
          horaDiaCentavos: Number(c.hora_dia_centavos ?? 0),
          horaNoiteCentavos: c.hora_noite_centavos === null || c.hora_noite_centavos === undefined ? null : Number(c.hora_noite_centavos),
          periculosidadePct: Number(c.periculosidade_pct ?? 0),
          diaUtil,
        };
        waMe = this.mensagemDaConvocacao(String(c.id), String(c.telefone ?? ''), codigos.get(String(c.colaborador_id))!, texto).waMe;
      } catch (e: any) {
        this.log.warn(`o wa.me da convocação repetida não foi montado: ${String(e?.message ?? e).slice(0, 200)}`);
      }
    }
    const hora = horaNoFusoDaLoja(convocadaEm, c.fuso);
    return {
      id: String(c.id),
      // A situação que vale agora (`SITUACAO_EFETIVA`): a repetição depois do prazo já diz "sem resposta".
      situacao: String(c.situacao),
      convocadaEm: convocadaEm.toISOString(),
      prazoRespostaEm: prazoEm ? prazoEm.toISOString() : null,
      envio,
      motivo: motivoDaConvocacao(envio, String(c.nome ?? ''), porqueDoEnvio(envio)),
      waMe,
      estado: estadoDepoisDeConvocar(saiu, hora),
      resumo: saiu && diaUtil ? resumoDepoisDeConvocar(c.nome, c.sexo, hora, diaUtil) : null,
      prazo: { diaUtil, texto: diaUtil ? prazoPorExtenso(diaUtil) : '' },
      repetida: true,
    };
  }

  /** A mensagem da convocação: o texto com os botões (nas 24 h), o modelo (fora delas) e o `wa.me`. */
  private mensagemDaConvocacao(convocacaoId: string, telefone: string, codigo: string, texto: TextoDaConvocacao) {
    const link = linkDoTrabalhador(codigo);
    const corpo = corpoDaConvocacao(texto);
    const { aceito, naoAceito } = payloadsDaConvocacao(convocacaoId);
    const mensagem: { telefone: string; texto: string; opcoes: { id: string; titulo: string }[]; modelo: any; partes: ParteDaMensagem[] } = {
      telefone,
      texto: `${corpo}\n\nVer meus turnos: ${link}`,
      opcoes: [
        { id: aceito, titulo: 'Aceito' },
        { id: naoAceito, titulo: 'Não aceito' },
      ],
      modelo: { nome: MODELO_DA_CONVOCACAO, variaveis: variaveisDaConvocacao(texto), payloads: [aceito, naoAceito], urlSufixo: codigo },
      partes: [
        { texto: corpo },
        { texto: 'Para responder "Aceito" ou "Não aceito", abra:', link: { url: link, rotulo: 'Ver meus turnos' } },
      ],
    };
    return { mensagem, waMe: this.waMeDe(mensagem) };
  }

  /** O `wa.me` da mensagem (o mesmo link que o envio devolve quando não sai) — a repetição monta sem mandar nada. */
  private waMeDe(m: { telefone: string; partes: ParteDaMensagem[] }): string | null {
    return linkWaMe(telefoneCadastro(m.telefone), m.partes);
  }

  /** Manda a convocação e grava o resultado na linha, logo depois do envio (V167). Nunca lança. */
  private async mandarConvocacao(
    tenantId: string,
    g: { id: string; telefone: string; codigo: string; texto: TextoDaConvocacao },
  ): Promise<EnvioAoTrabalhador> {
    const canal = await this.canal(tenantId, MODELO_DA_CONVOCACAO);
    const { mensagem } = this.mensagemDaConvocacao(g.id, g.telefone, g.codigo, g.texto);
    const envio = await mandarAoTrabalhador(this.db, this.cloud, tenantId, canal, mensagem, this.log);
    try {
      // Uma instrução: o resultado só onde ainda está reservado, o `wamid` sem apagar o que o status da Meta já gravou e a
      // situação só sai de "enviando" (a pessoa pode ter respondido pela página antes desta linha).
      await this.db.execute(sql`
        update convocacao
           set envio = case when envio = 'reservado' then ${envio.resultado} else envio end,
               wamid = coalesce(wamid, ${envio.wamid}),
               situacao = case when situacao = 'enviando' then 'esperando' else situacao end
         where id = ${g.id}::uuid and tenant_id = ${tenantId}::uuid`);
    } catch (e: any) {
      this.log.warn(`o resultado do envio da convocação não foi gravado: ${String(e?.message ?? e).slice(0, 200)}`);
    }
    await this.pedirModelosAMeta(tenantId, canal, MODELO_DA_CONVOCACAO);
    return envio;
  }

  /** O canal da loja (o número principal e a situação do modelo). A leitura que falha vira "sem WhatsApp" (o `wa.me` sai). */
  private async canal(tenantId: string, modelo: string): Promise<CanalDaLoja> {
    return canalDoTrabalhador(this.db, tenantId, modelo).catch((e: any): CanalDaLoja => {
      this.log.warn(`o canal do WhatsApp não foi lido (a mensagem vai pelo wa.me): ${String(e?.message ?? e).slice(0, 200)}`);
      return { tipo: 'sem_whatsapp', modelo: null };
    });
  }

  /**
   * A loja na API oficial sem os modelos da convocação: pede à Meta (na próxima, eles já podem estar aprovados). `modeloDoCanal`
   * diz de qual modelo é a situação que o `canal` traz (o da convocação ou o do aviso); o outro é lido. Não lança.
   */
  private async pedirModelosAMeta(tenantId: string, canal: CanalDaLoja, modeloDoCanal: string): Promise<void> {
    if (canal.tipo !== 'cloud' || !this.cloud) return;
    for (const nome of [MODELO_DA_CONVOCACAO, MODELO_DO_AVISO_DA_CONVOCACAO]) {
      try {
        const situacao = nome === modeloDoCanal ? canal.modelo : (await canalDoTrabalhador(this.db, tenantId, nome)).modelo;
        if (!situacao || situacao === 'rascunho') await this.cloud.garantirModeloUtilidade(tenantId, nome);
      } catch (e: any) {
        this.log.warn(`o modelo "${nome}" não foi pedido à Meta: ${String(e?.message ?? e).slice(0, 200)}`);
      }
    }
  }

  // ── Pessoas › Contratação › Convocações ────────────────────────────────────────────────────────────────────────────

  /** As lojas que a tela lê (a régua comum às telas da contratação — `lojas-da-leitura.ts`). */
  private lojasDaLeitura(tenantId: string, unidade: string | null): Promise<string[]> {
    return lojasDaLeitura(this.db, this.modulos, tenantId, unidade);
  }

  /** O período da lista pelo dia da LOJA (V46): esta semana e a próxima (de segunda a domingo), este mês, o mês passado. */
  private periodo(nome: string | undefined, hoje: string): { de: string; ate: string } {
    const ultimoDoMes = (mes: string) => {
      const [a, m] = mes.split('-').map(Number);
      return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
    };
    if (nome === 'este_mes') return { de: `${hoje.slice(0, 7)}-01`, ate: ultimoDoMes(hoje.slice(0, 7)) };
    if (nome === 'mes_passado') {
      const anterior = somarDias(`${hoje.slice(0, 7)}-01`, -1).slice(0, 7);
      return { de: `${anterior}-01`, ate: ultimoDoMes(anterior) };
    }
    const de = segundaDaSemana(hoje);
    return { de, ate: somarDias(de, 13) };
  }

  /** GET /convocacoes — a lista (A:200–220): as situações com a contagem, a busca e o período; filtro e contagem no `where` (V39). */
  async listar(user: AuthUser, unidade: string | null, consulta: unknown) {
    exigirQuemOferece(user);
    const q = lerPelaPorta(ListaDeConvocacoesDto, consulta ?? {});
    const lojas = await this.lojasDaLeitura(user.tenantId, unidade);
    const hoje = await dataDaLoja(this.db, user.tenantId, unidade, this.agora());
    const { de, ate } = this.periodo(q.periodo, hoje);
    const zero = Object.fromEntries(SITUACOES_DA_CONVOCACAO.map((s) => [s, 0])) as Record<(typeof SITUACOES_DA_CONVOCACAO)[number], number>;
    const situacoes = SITUACOES_DA_CONVOCACAO.map((s) => ({ id: s, rotulo: ROTULOS_DAS_SITUACOES[s] }));
    if (!lojas.length)
      return { periodo: { de, ate }, situacoes, contagens: zero, total: 0, linhas: [], vazio: VAZIO_DAS_CONVOCACOES, limite: LIMITE_DA_LISTA };

    const busca = String(q.busca ?? '').trim();
    const padrao = `%${busca.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const filtro = sql`
      c.tenant_id = ${user.tenantId}::uuid
      and c.unidade_id in (${sql.join(lojas.map((id) => sql`${id}::uuid`), sql`, `)})
      and c.data between ${de}::date and ${ate}::date
      ${
        busca
          ? sql`and (coalesce(nullif(btrim(dp.nome_social), ''), col.nome) ilike ${padrao} escape '\\'
                     or coalesce(c.funcao_nome, '') ilike ${padrao} escape '\\')`
          : sql``
      }`;
    const [n] = linhas(
      await this.db.execute(sql`
        select count(*) filter (where x.sit = 'esperando')::int as esperando,
               count(*) filter (where x.sit = 'aceita')::int as aceita,
               count(*) filter (where x.sit = 'nao_aceita')::int as nao_aceita,
               count(*) filter (where x.sit = 'sem_resposta')::int as sem_resposta,
               count(*) filter (where x.sit = 'desmarcada')::int as desmarcada,
               count(*) filter (where x.sit = 'trabalhada')::int as trabalhada,
               count(*)::int as total
          from (select ${SITUACAO_NA_LISTA} as sit
                  from convocacao c
                  join colaborador col on col.id = c.colaborador_id and col.tenant_id = c.tenant_id
                  left join colaborador_dados_pessoais dp on dp.colaborador_id = c.colaborador_id and dp.tenant_id = c.tenant_id
                 where ${filtro}) x`),
    );
    const r = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.escala_alocacao_id::text as alocacao_id, c.unidade_id::text as unidade_id,
               c.colaborador_id::text as colaborador_id, coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome, dp.sexo,
               to_char(c.data, 'YYYY-MM-DD') as data, to_char(c.hora_inicio, 'HH24:MI') as inicio,
               to_char(c.hora_fim, 'HH24:MI') as fim, c.funcao_nome, ${SITUACAO_NA_LISTA} as situacao, c.envio,
               ${iso('c.convocada_em')} as convocada_em, ${iso('c.respondida_em')} as respondida_em,
               ${iso('c.desmarcada_em')} as desmarcada_em, ${iso('c.prazo_resposta_em')} as prazo,
               c.motivo_repeticao, c.repeticao_semanas, u.timezone as fuso
          from convocacao c
          join colaborador col on col.id = c.colaborador_id and col.tenant_id = c.tenant_id
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.colaborador_id and dp.tenant_id = c.tenant_id
          join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
         where ${filtro}
           ${q.situacao ? sql`and ${SITUACAO_NA_LISTA} = ${q.situacao}` : sql``}
         order by c.data, c.hora_inicio, c.id
         limit ${LIMITE_DA_LISTA}`),
    );
    const agora = this.agora().getTime();
    return {
      periodo: { de, ate },
      situacoes,
      contagens: {
        esperando: Number(n?.esperando ?? 0),
        aceita: Number(n?.aceita ?? 0),
        nao_aceita: Number(n?.nao_aceita ?? 0),
        sem_resposta: Number(n?.sem_resposta ?? 0),
        desmarcada: Number(n?.desmarcada ?? 0),
        trabalhada: Number(n?.trabalhada ?? 0),
      },
      total: Number(n?.total ?? 0),
      linhas: r.map((x) => this.linhaDaLista(x, agora)),
      vazio: VAZIO_DAS_CONVOCACOES,
      limite: LIMITE_DA_LISTA,
    };
  }

  /** Uma linha da lista (A:214–218): o título, o detalhe, o rótulo da situação e o que dá para fazer. */
  private linhaDaLista(x: any, agora: number) {
    const fuso = x.fuso ? String(x.fuso) : null;
    const situacao = String(x.situacao);
    const respondidaEm = dataDe(x.respondida_em);
    const diaUtil = diaUtilDoPrazo(dataDe(x.prazo), fuso);
    const envio = String(x.envio);
    const semanas = Number(x.repeticao_semanas ?? 0);
    return {
      id: String(x.id),
      alocacaoId: x.alocacao_id ? String(x.alocacao_id) : null,
      unidadeId: String(x.unidade_id),
      colaboradorId: String(x.colaborador_id),
      nome: String(x.nome ?? '').trim(),
      data: String(x.data),
      inicio: String(x.inicio),
      fim: String(x.fim),
      titulo: `${String(x.nome ?? '').trim()} · ${diaComAno(String(x.data))} · ${horarioCurto(String(x.inicio), String(x.fim))}`,
      detalhe: detalheDaLinha({
        funcao: x.funcao_nome,
        sexo: x.sexo,
        situacao,
        convocadaEm: new Date(String(x.convocada_em)),
        respondidaEm,
        desmarcadaEm: dataDe(x.desmarcada_em),
        diaUtil,
        fuso,
      }),
      rotulo: rotuloDaLinha(situacao, respondidaEm, fuso),
      situacao,
      envio,
      motivoDoEnvio: situacao === 'esperando' ? motivoDaConvocacao(envio, String(x.nome ?? ''), porqueDoEnvio(envio)) : null,
      podeDesmarcar: situacao === 'aceita' && inicioDoTurno(String(x.data), String(x.inicio), fuso).getTime() > agora,
      motivoRepeticao: x.motivo_repeticao ?? null,
      pedeMotivo: semanas >= SEMANAS_DO_ALERTA && !x.motivo_repeticao,
      // O turno trabalhado tem a conta em Contas do dia (A:230): "Ver a conta do dia".
      verConta: situacao === 'trabalhada',
    };
  }

  /** GET /convocacoes/:id — a convocação, o histórico (A:189–195) e, no turno aceito que não começou, a conta do desmarcar. */
  async ver(user: AuthUser, unidade: string | null, id: string) {
    exigirQuemOferece(user);
    if (!UUID.test(String(id)) || (unidade && !UUID.test(unidade))) throw new NotFoundException(NAO_ACHOU);
    const [c] = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.escala_alocacao_id::text as alocacao_id, c.unidade_id::text as unidade_id,
               c.colaborador_id::text as colaborador_id, coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome, dp.sexo,
               to_char(c.data, 'YYYY-MM-DD') as data, to_char(c.hora_inicio, 'HH24:MI') as inicio,
               to_char(c.hora_fim, 'HH24:MI') as fim, to_char(c.pausa_inicio, 'HH24:MI') as pausa_inicio,
               to_char(c.pausa_fim, 'HH24:MI') as pausa_fim, c.funcao_nome, c.hora_dia_centavos, c.hora_noite_centavos, c.periculosidade_pct,
               ${SITUACAO_NA_LISTA} as situacao, c.envio, c.conferencias, c.motivo_repeticao, c.repeticao_semanas,
               ${iso('c.convocada_em')} as convocada_em, c.convocada_por_nome, ${iso('c.prazo_resposta_em')} as prazo,
               ${iso('c.respondida_em')} as respondida_em, c.respondida_por, ${iso('c.desmarcada_em')} as desmarcada_em,
               c.desmarcar_motivo, c.desmarcar_texto, c.justo_motivo, c.multa_base_centavos, c.multa_centavos,
               u.timezone as fuso
          from convocacao c
          join colaborador col on col.id = c.colaborador_id and col.tenant_id = c.tenant_id
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.colaborador_id and dp.tenant_id = c.tenant_id
          join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
         where c.id = ${id}::uuid and c.tenant_id = ${user.tenantId}::uuid
           ${unidade ? sql`and c.unidade_id = ${unidade}::uuid` : sql``}`),
    );
    if (!c) throw new NotFoundException(NAO_ACHOU);
    await this.exigirModulo(user.tenantId, String(c.unidade_id), this.db);
    const eventos = linhas(
      await this.db.execute(sql`
        select tipo, detalhe, quem_nome, ${iso('criado_em')} as em
          from convocacao_evento
         where convocacao_id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid
         order by criado_em, id`),
    );
    const fuso = c.fuso ? String(c.fuso) : null;
    const prazo = dataDe(c.prazo);
    const diaUtil = diaUtilDoPrazo(prazo, fuso);
    const historico = eventos.map((e) => {
      const em = new Date(String(e.em));
      return {
        tipo: String(e.tipo),
        em: em.toISOString(),
        dia: diaDoHistorico(dataNoFusoDaLoja(em, fusoValido(fuso))),
        hora: horaNoFusoDaLoja(em, fuso),
        texto: String(e.detalhe ?? ''),
      };
    });
    // A linha do prazo (A:190): no dia útil, sem hora — entra na ordem pelo fim do dia útil.
    if (prazo && diaUtil)
      historico.push({ tipo: 'prazo', em: new Date(prazo.getTime() - 1).toISOString(), dia: diaDoHistorico(diaUtil), hora: '', texto: LINHA_DO_PRAZO });
    historico.sort((a, b) => (a.em < b.em ? -1 : a.em > b.em ? 1 : 0));

    const agora = this.agora().getTime();
    const linha = this.linhaDaLista(c, agora);
    return {
      ...linha,
      sexo: sexoDe(c.sexo),
      pausaInicio: c.pausa_inicio ?? null,
      pausaFim: c.pausa_fim ?? null,
      funcao: c.funcao_nome ?? null,
      convocadaPorNome: c.convocada_por_nome ?? null,
      prazoRespostaEm: prazo ? prazo.toISOString() : null,
      diaUtil,
      respondidaPor: c.respondida_por ?? null,
      conferencias: Array.isArray(c.conferencias) ? c.conferencias : [],
      repeticaoSemanas: c.repeticao_semanas === null || c.repeticao_semanas === undefined ? null : Number(c.repeticao_semanas),
      desmarcarMotivo: c.desmarcar_motivo ?? null,
      desmarcarTexto: c.desmarcar_texto ?? null,
      justoMotivo: c.justo_motivo ?? null,
      multaBaseCentavos: c.multa_base_centavos === null || c.multa_base_centavos === undefined ? null : Number(c.multa_base_centavos),
      multaCentavos: c.multa_centavos === null || c.multa_centavos === undefined ? null : Number(c.multa_centavos),
      historico,
      desmarcar: linha.podeDesmarcar ? this.contaDoDesmarcar(c) : null,
    };
  }

  /** O diálogo "Desmarcar o turno" (A:232–253): o texto, a conta do turno e a multa de 50% (e a outra base, a confirmar). */
  private contaDoDesmarcar(c: any) {
    const conta = contaDoTurno({
      horaInicio: String(c.inicio),
      horaFim: String(c.fim),
      pausaInicio: c.pausa_inicio ?? null,
      pausaFim: c.pausa_fim ?? null,
      horaDiaCentavos: Number(c.hora_dia_centavos ?? 0),
      horaNoiteCentavos: c.hora_noite_centavos === null || c.hora_noite_centavos === undefined ? null : Number(c.hora_noite_centavos),
      periculosidadePct: Number(c.periculosidade_pct ?? 0),
    });
    const outraBase = baseDaMulta(conta, 'horas_e_adicional');
    return {
      texto: textoDoDesmarcar(c.nome, c.sexo, String(c.data), String(c.inicio), String(c.fim)),
      contaCentavos: conta.bruto,
      baseCentavos: conta.baseDaMulta,
      multaCentavos: conta.multa,
      baseAlternativa: { centavos: outraBase, multaCentavos: multaDaBase(outraBase) },
      motivos: Object.entries(MOTIVOS_DO_DESMARCAR).map(([id, rotulo]) => ({ id, rotulo })),
    };
  }

  // ── Desmarcar ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * POST /convocacoes/:id/desmarcar — o turno aceito que ainda não começou (A:232–253). A situação vista pela tela é conferida
   * com a linha travada (V141): mudou = 409. Sem justo motivo, a multa de 50% da conta do turno (CLT, art. 452-A §4º). A
   * alocação da Escala volta a ficar em aberto. Depois do commit, o aviso à pessoa.
   */
  async desmarcar(user: AuthUser, unidade: string | null, id: string, corpo: unknown) {
    exigirQuemOferece(user);
    const d = lerPelaPorta(DesmarcarDto, corpo);
    const texto = d.texto === undefined ? null : String(d.texto).trim() || null;
    if (d.motivo === 'outro' && !texto)
      throw new BadRequestException({ message: 'texto: escreva o motivo do desmarcar.', code: 'CORPO_INVALIDO' });
    if (!UUID.test(String(id)) || (unidade && !UUID.test(unidade))) throw new NotFoundException(NAO_ACHOU);

    const feito = await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const [c] = linhas(
          await tx.execute(sql`
            select c.id::text as id, c.unidade_id::text as unidade_id, c.escala_alocacao_id::text as alocacao_id,
                   c.colaborador_id::text as colaborador_id, c.situacao, to_char(c.data, 'YYYY-MM-DD') as data,
                   to_char(c.hora_inicio, 'HH24:MI') as inicio, to_char(c.hora_fim, 'HH24:MI') as fim,
                   to_char(c.pausa_inicio, 'HH24:MI') as pausa_inicio, to_char(c.pausa_fim, 'HH24:MI') as pausa_fim,
                   c.hora_dia_centavos, c.hora_noite_centavos, c.periculosidade_pct, u.timezone as fuso,
                   coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome, dp.sexo, coalesce(col.telefone, '') as telefone
              from convocacao c
              join colaborador col on col.id = c.colaborador_id and col.tenant_id = c.tenant_id
              left join colaborador_dados_pessoais dp on dp.colaborador_id = c.colaborador_id and dp.tenant_id = c.tenant_id
              join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
             where c.id = ${id}::uuid and c.tenant_id = ${user.tenantId}::uuid
               ${unidade ? sql`and c.unidade_id = ${unidade}::uuid` : sql``}
             for update of c`),
        );
        if (!c) throw new NotFoundException(NAO_ACHOU);
        await this.exigirModulo(user.tenantId, String(c.unidade_id), tx);
        if (String(c.situacao) !== d.situacaoVista)
          throw new ConflictException({ message: 'Esta convocação mudou: abra de novo.', code: 'CONVOCACAO_MUDOU' });
        // O começo do turno pela hora do BANCO (V144), no fuso da loja (conferido antes de ir ao SQL).
        const [q] = linhas(
          await tx.execute(sql`
            select ((${c.data}::date + ${c.inicio}::time) at time zone ${fusoValido(c.fuso)}) <= now() as comecou`),
        );
        if (q?.comecou === true) throw new BadRequestException({ message: 'O turno já começou.', code: 'CONVOCACAO_TURNO_COMECOU' });

        const conta = d.justoMotivo ? null : this.contaDoDesmarcar(c);
        const multaBase = conta ? conta.baseCentavos : null;
        const multa = conta ? conta.multaCentavos : null;
        const [g] = linhas(
          await tx.execute(sql`
            update convocacao
               set situacao = 'desmarcada', desmarcada_em = clock_timestamp(), desmarcada_por = ${user.colaboradorId ?? null}::uuid,
                   desmarcada_por_nome = ${String(user.nome ?? '').trim() || null}, desmarcar_motivo = ${d.motivo},
                   desmarcar_texto = ${d.motivo === 'outro' ? texto : null}, justo_motivo = ${d.justoMotivo},
                   multa_base_centavos = ${multaBase}::int, multa_centavos = ${multa}::int, aviso_fim = 'reservado'
             where id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid and situacao = 'aceita'
            returning id`),
        );
        if (!g) throw new ConflictException({ message: 'Esta convocação mudou: abra de novo.', code: 'CONVOCACAO_MUDOU' });
        // O turno volta a ficar em aberto na Escala (só se ainda é desta pessoa).
        if (c.alocacao_id)
          await tx.execute(sql`
            update escala_alocacao set colaborador_id = null, updated_at = now()
             where id = ${c.alocacao_id}::uuid and tenant_id = ${user.tenantId}::uuid
               and colaborador_id = ${c.colaborador_id}::uuid and deleted_at is null`);
        await tx.execute(sql`
          insert into convocacao_evento (tenant_id, convocacao_id, tipo, quem, quem_nome, detalhe)
          values (${user.tenantId}::uuid, ${c.id}::uuid, 'desmarcada', ${user.colaboradorId ?? null}::uuid,
                  ${String(user.nome ?? '').trim() || null},
                  ${eventoDesmarcada({
                    nome: user.nome,
                    perfil: user.categoria,
                    motivo: d.motivo,
                    texto: d.motivo === 'outro' ? texto : null,
                    multaCentavos: multa,
                    pessoa: c.nome,
                    sexo: c.sexo,
                  })})`);
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          unidadeId: String(c.unidade_id),
          atorId: user.colaboradorId ?? null,
          atorPerfil: user.categoria,
          tipo: 'pessoas',
          acao: 'convocacao.desmarcar',
          entidadeTipo: 'convocacao',
          entidadeId: String(c.id),
          detalhe: { data: String(c.data), motivo: d.motivo, justoMotivo: d.justoMotivo, multaCentavos: multa, multaBaseCentavos: multaBase },
          origem: 'web',
        });
        // A multa vira uma conta a pagar em até 30 dias, na MESMA transação (A:251, V118).
        const contaDaMulta =
          multa !== null && multa > 0
            ? await registrarMultaNaConta(tx, {
                tenantId: user.tenantId,
                unidadeId: String(c.unidade_id),
                convocacaoId: String(c.id),
                colaboradorId: String(c.colaborador_id),
                data: String(c.data),
                multaCentavos: multa,
                hoje: await dataDaLoja(tx, user.tenantId, String(c.unidade_id), this.agora()),
                porId: user.colaboradorId ?? null,
                porNome: String(user.nome ?? '').trim() || null,
              })
            : false;
        const codigos = await criarLinksDoTrabalhador(tx, {
          tenantId: user.tenantId,
          unidadeId: String(c.unidade_id),
          colaboradorIds: [String(c.colaborador_id)],
        });
        return { c, multa, multaBase, contaDaMulta, codigo: codigos.get(String(c.colaborador_id))! };
      }),
    );

    // Depois do commit: o aviso à pessoa (V167). Nunca lança.
    const c = feito.c;
    const loja = await lojaParaOTrabalhador(this.db, user.tenantId, String(c.unidade_id)).catch(() => '');
    const p = {
      loja,
      data: String(c.data),
      inicio: String(c.inicio),
      fim: String(c.fim),
      motivo: d.motivo,
      texto: d.motivo === 'outro' ? texto : null,
      multaCentavos: feito.multa,
    };
    const envio = await this.mandarAviso(user.tenantId, String(c.id), String(c.telefone ?? ''), feito.codigo, {
      texto: avisoDoDesmarcar(p),
      linha: linhaDoDesmarcar(p),
      loja,
    });
    const saiu = envio.resultado === 'enviado';
    return {
      situacao: 'desmarcada',
      multaCentavos: feito.multa,
      multaBaseCentavos: feito.multaBase,
      /** A multa entrou em Contas do dia, para pagar em até 30 dias. */
      contaDaMulta: feito.contaDaMulta,
      aviso: avisoDepoisDeDesmarcar(c.nome, c.sexo, saiu),
      envio: envio.resultado,
      motivo: motivoDoAviso(envio.resultado, String(c.nome ?? ''), envio.porque),
      waMe: envio.waMe,
    };
  }

  /**
   * Um aviso da convocação à pessoa (o desmarcar; o fim do prazo sai pela rotina): o texto nas 24 h, o modelo
   * `convocacao_aviso` fora delas, e o resultado gravado em `aviso_fim` só onde ainda está reservado. Nunca lança.
   */
  private async mandarAviso(
    tenantId: string,
    convocacaoId: string,
    telefone: string,
    codigo: string,
    a: { texto: string; linha: string; loja: string },
  ): Promise<EnvioAoTrabalhador> {
    const canal = await this.canal(tenantId, MODELO_DO_AVISO_DA_CONVOCACAO);
    const link = linkDoTrabalhador(codigo);
    const envio = await mandarAoTrabalhador(
      this.db,
      this.cloud,
      tenantId,
      canal,
      {
        telefone,
        texto: `${a.texto}\n\nVer meus turnos: ${link}`,
        modelo: { nome: MODELO_DO_AVISO_DA_CONVOCACAO, variaveis: variaveisDoAvisoDaConvocacao(a.loja, a.linha), payloads: [], urlSufixo: codigo },
        partes: [{ texto: a.texto }, { texto: 'Seus turnos:', link: { url: link, rotulo: 'Ver meus turnos' } }],
      },
      this.log,
    );
    try {
      await this.db.execute(sql`
        update convocacao set aviso_fim = ${envio.resultado}
         where id = ${convocacaoId}::uuid and tenant_id = ${tenantId}::uuid and aviso_fim = 'reservado'`);
    } catch (e: any) {
      this.log.warn(`o resultado do aviso da convocação não foi gravado: ${String(e?.message ?? e).slice(0, 200)}`);
    }
    await this.pedirModelosAMeta(tenantId, canal, MODELO_DO_AVISO_DA_CONVOCACAO);
    return envio;
  }

  // ── O motivo da repetição ──────────────────────────────────────────────────────────────────────────────────────────

  /** POST /convocacoes/:id/motivo — "o motivo de cada um fica gravado" (A:256): só onde ainda não tem (409 "Já tem motivo."). */
  async motivo(user: AuthUser, unidade: string | null, id: string, corpo: unknown) {
    exigirQuemOferece(user);
    const { motivo } = lerPelaPorta(MotivoDaRepeticaoDto, corpo);
    const texto = String(motivo).trim();
    if (texto.length < 3) throw new BadRequestException({ message: 'motivo: escreva o motivo (3 a 500 letras).', code: 'CORPO_INVALIDO' });
    if (!UUID.test(String(id)) || (unidade && !UUID.test(unidade))) throw new NotFoundException(NAO_ACHOU);
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx: any) => {
        const [c] = linhas(
          await tx.execute(sql`
            select c.id::text as id, c.unidade_id::text as unidade_id, to_char(c.data, 'YYYY-MM-DD') as data
              from convocacao c
             where c.id = ${id}::uuid and c.tenant_id = ${user.tenantId}::uuid
               ${unidade ? sql`and c.unidade_id = ${unidade}::uuid` : sql``}
             for update of c`),
        );
        if (!c) throw new NotFoundException(NAO_ACHOU);
        await this.exigirModulo(user.tenantId, String(c.unidade_id), tx);
        const [g] = linhas(
          await tx.execute(sql`
            update convocacao set motivo_repeticao = ${texto}
             where id = ${c.id}::uuid and tenant_id = ${user.tenantId}::uuid and motivo_repeticao is null
            returning id`),
        );
        if (!g) throw new ConflictException({ message: 'Já tem motivo.', code: 'CONVOCACAO_JA_TEM_MOTIVO' });
        await tx.execute(sql`
          insert into convocacao_evento (tenant_id, convocacao_id, tipo, quem, quem_nome, detalhe)
          values (${user.tenantId}::uuid, ${c.id}::uuid, 'motivo', ${user.colaboradorId ?? null}::uuid,
                  ${String(user.nome ?? '').trim() || null}, ${eventoMotivo(user.nome, user.categoria, texto)})`);
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          unidadeId: String(c.unidade_id),
          atorId: user.colaboradorId ?? null,
          atorPerfil: user.categoria,
          tipo: 'pessoas',
          acao: 'convocacao.motivo',
          entidadeTipo: 'convocacao',
          entidadeId: String(c.id),
          detalhe: { data: String(c.data), motivo: texto },
          origem: 'web',
        });
      }),
    );
    return { ok: true };
  }

  // ── "Pede revisão: a mesma pessoa nos mesmos dias" (A:254–259) ──────────────────────────────────────────────────────

  /**
   * GET /convocacoes/repeticoes — os intermitentes da loja com 3 semanas seguidas ou mais no mesmo dia da semana e na mesma
   * faixa (noite ou dia), numa sequência que chega à semana passada ou adiante. Cada linha diz os dias e quais convocações
   * ainda não têm o motivo gravado.
   */
  async repeticoes(user: AuthUser, unidade: string | null) {
    exigirQuemOferece(user);
    const lojas = await this.lojasDaLeitura(user.tenantId, unidade);
    if (!lojas.length) return { linhas: [] };
    const hoje = await dataDaLoja(this.db, user.tenantId, unidade, this.agora());
    const de = somarDias(hoje, -7 * REVISAO_SEMANAS_ATRAS);
    const ate = somarDias(hoje, 7 * REVISAO_SEMANAS_FRENTE);
    const r = linhas(
      await this.db.execute(sql`
        select a.colaborador_id::text as colaborador_id, coalesce(nullif(btrim(dp.nome_social), ''), col.nome) as nome,
               to_char(a.data, 'YYYY-MM-DD') as data,
               to_char(coalesce(a.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio,
               to_char(coalesce(a.hora_fim_override, t.hora_fim), 'HH24:MI') as fim,
               coalesce(f.nome, e.sigla) as funcao, cv.id::text as convocacao_id, cv.motivo_repeticao
          from escala_alocacao a
          join colaborador col on col.id = a.colaborador_id and col.tenant_id = a.tenant_id
                              and col.deleted_at is null and col.vinculo = 'intermitente'
          left join colaborador_dados_pessoais dp on dp.colaborador_id = col.id and dp.tenant_id = col.tenant_id
          join turno t on t.id = a.turno_id and t.tenant_id = a.tenant_id
          join etiqueta e on e.id = a.etiqueta_id and e.tenant_id = a.tenant_id
          left join funcao f on f.id = e.funcao_id and f.tenant_id = a.tenant_id
          left join lateral (
            select x.id, x.motivo_repeticao from convocacao x
             where x.escala_alocacao_id = a.id and x.tenant_id = a.tenant_id and x.situacao = 'aceita'
             order by x.convocada_em desc, x.id desc
             limit 1) cv on true
         where a.tenant_id = ${user.tenantId}::uuid
           and a.unidade_id in (${sql.join(lojas.map((id) => sql`${id}::uuid`), sql`, `)})
           and a.deleted_at is null and a.status = 'ativa' and a.data between ${de}::date and ${ate}::date
         order by a.colaborador_id, a.data, 4
         limit 5000`),
    );
    // Os grupos: a pessoa, o dia da semana e a faixa (noite ou dia).
    const grupos = new Map<string, any[]>();
    for (const x of r) {
      const noite = turnoTocaANoite({ horaInicio: String(x.inicio), horaFim: String(x.fim) });
      const dow = new Date(`${x.data}T12:00:00Z`).getUTCDay();
      const k = `${x.colaborador_id}|${dow}|${noite ? 'n' : 'd'}`;
      const lista = grupos.get(k) ?? [];
      if (!lista.some((y) => y.data === x.data)) lista.push({ ...x, noite });
      grupos.set(k, lista);
    }
    const saida: any[] = [];
    const recente = somarDias(hoje, -7);
    for (const lista of grupos.values()) {
      lista.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
      let seq: any[] = [];
      const fechar = () => {
        if (seq.length >= SEMANAS_DO_ALERTA && seq[seq.length - 1].data >= recente) {
          const ultimo = seq[seq.length - 1];
          const datas = seq.map((s) => String(s.data));
          saida.push({
            colaboradorId: String(ultimo.colaborador_id),
            nome: String(ultimo.nome ?? '').trim(),
            funcao: ultimo.funcao ?? null,
            noite: ultimo.noite === true,
            datas,
            ...linhaDaRepeticao({ nome: ultimo.nome, funcao: ultimo.funcao, datas, noite: ultimo.noite === true }),
            semMotivo: seq.filter((s) => s.convocacao_id && !s.motivo_repeticao).map((s) => ({ convocacaoId: String(s.convocacao_id), data: String(s.data) })),
          });
        }
        seq = [];
      };
      for (const x of lista) {
        if (seq.length && diasEntre(seq[seq.length - 1].data, x.data) !== 7) fechar();
        seq.push(x);
      }
      fechar();
    }
    saida.sort((a, b) => (a.nome < b.nome ? -1 : a.nome > b.nome ? 1 : a.datas[0] < b.datas[0] ? -1 : 1));
    return { linhas: saida };
  }
}

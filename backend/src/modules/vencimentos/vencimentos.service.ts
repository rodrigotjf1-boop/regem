import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PedidoManutencaoService } from '../pedido-manutencao/pedido-manutencao.service';
import { idDoAutor, nomeDoAutor } from '../../common/autor-da-acao';
import { dataNoFusoDaLoja } from '../../common/data';
import { fusoValido } from '../../common/dia-util';
import { fiscalizacaoLigada } from '../../common/fiscalizacao-ligada';
import { ehServidorLocal } from '../../common/modo';
import { aDataMudou, aFichaMudou, acaoDoPapelDeFiscal, oPapelSaiu } from '../fiscalizacao/alinhar';
import { saudeESegurancaDisponivel } from '../saude-trabalho/saude-trabalho.comum';
import { diaQueExiste } from '../vaga-clt/conferencia-da-vaga';
import { AJUDA_DA_CIDADE, FRASE_SEM_REGRA, type RegraParaALoja, regraDoLugar, regraParaALoja } from '../vencimento-regras/vencimento-regras';
import { VencimentoRegrasService, temRegra } from '../vencimento-regras/vencimento-regras.service';
import { mimeDoPapel, nomeDoArquivoDoPapel, sha256, type MimeDoPapel } from './arquivo-do-papel';
import { FRASES_DA_LEITURA } from './leitura-do-papel';
import { encerramentoNaTela, sqlEncerramento } from './leitor/encerramento';
import { leitorLigado } from './leitor/leitor.regras';
import { FOLGA, VENCE, juntarALeitura, juntarOAditivo, semOsAditivos, sqlOrdemComLeitura, sqlParaOAdvogado, sqlSituacaoComLeitura, type SituacaoDoLeitor } from './leitor/leitor.sql';
import { type ResultadoDaLeitura, VencimentoLeituraService } from './vencimento-leitura.service';
import {
  CATEGORIAS,
  CATEGORIAS_RESERVADAS,
  CHEGANDO_DIAS,
  FOLGA_MAX,
  LIMITE_DO_PAPEL,
  NOME_DA_CATEGORIA,
  RETENCAO_ANOS,
  TIPOS_DA_SAUDE,
  TIPOS_DE_PAPEL,
  TIPO_DO_PROGRAMA,
  TIPOS_QUE_A_LOJA_PRECISA,
  type AcaoDaTrilha,
  type Categoria,
  type SituacaoDoPapel,
  dataNaTela,
  diaSeguro,
  ehReservada,
  ehTipoDaSaude,
  ehTipoDoLeitor,
  fraseDaTrilha,
  gerenteVe,
  quemAbreNaTela,
  situacaoDoPapel,
  tipoDePapel,
} from './vencimentos.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// VENCIMENTOS — a fase V1 (protótipo `mockups/regem-vencimentos.html`, versão 1 aprovada pelo dono em 21/12/2026 com as
// recomendadas, VD-1 a VD-9; mig 602, só NUVEM). Os papéis da loja com as duas datas, a trilha de cada um, a baixa com o
// comprovante, o pedido de manutenção ligado e "O que esta loja precisa ter".
//
// RBAC no SERVIDOR (VD-2): o presidente (e o C&O) vê tudo da empresa; o gerente só a loja dele e nunca contrato, seguro,
// auto de infração, papel de sócio ou o papel marcado "Só presidente e C&O" — a consulta nem traz a linha, nem a conta.
// O papel que a pessoa não pode ver dá 404 (não "proibido"): nem a existência dele sai.
//
// A REGRA DA CIDADE (fase V3; mig 605, da distribuição): a loja lê o prazo, a norma e quando foi conferida, e recebe a folga
// sugerida e a próxima data como PROPOSTA. A folga que a loja escolheu e a data do papel nunca mudam por causa da regra.
//
// "Hoje" é o de CADA loja (o fuso dela, `unidade.timezone`), calculado aqui e passado à consulta (V46: nada de
// `current_date`). A situação da lista é UMA regra: `sqlSituacao` (a mesma de `situacaoDoPapel`, conferida no teste).

export const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMITE_DA_LISTA = 200;
const TRILHA_MAX = 60;

/** Os campos que a gaveta de guardar e a de editar mandam (V158: o resto é 400 com o nome). */
export const CAMPOS_DO_PAPEL = ['unidadeId', 'tipo', 'nome', 'numero', 'orgao', 'observacao', 'venceEm', 'folgaDias', 'quemCuidaId', 'quemAbre', 'colaboradorId'];
const CAMPOS_DA_RENOVACAO = ['venceEm'];
const CAMPOS_DO_PRECISA = ['unidadeId', 'tipo', 'marca'];
const CAMPOS_DO_RESOLVENDO: string[] = [];
/** V2: a leitura da foto manda só a loja (o arquivo vai no multipart). */
const CAMPOS_DA_LEITURA = ['unidadeId'];

/** V2: o que a gaveta recebe da leitura da foto. Nada foi gravado: os campos são proposta, conferida pela pessoa. */
export type PapelLidoNaTela =
  | {
      situacao: 'lido';
      tipo: string;
      numero: string | null;
      orgao: string | null;
      venceEm: string | null;
      dataEscrita: string | null;
      ondeLeu: string | null;
      motivo: string | null;
    }
  | { situacao: 'saude' }
  | { situacao: 'so_presidente'; motivo: string }
  | { situacao: 'nao_e_papel'; motivo: string | null }
  | { situacao: 'sem_leitura'; motivo: string };

export interface ArquivoEnviado {
  buffer?: Buffer;
  originalname?: string;
}

export interface Loja {
  id: string;
  nome: string;
  hoje: string;
}

/** O papel que já guarda um arquivo. */
export interface PapelDoArquivo {
  id: string;
  tipo: string;
  nome: string;
  venceEm: string | null;
  folgaDias: number;
  guardadoEm: string;
}

/** O que se grava JUNTO com o papel, na mesma transação e depois dele (a ficha e as datas do leitor de documentos). */
export interface JuntoComOPapel {
  dentro: (tx: any, papelId: string, loja: Loja) => Promise<void>;
  /** O papel que este completa ("É um aditivo do contrato"): o mesmo arquivo pode ser o contrato e o aditivo. */
  aditivoDe?: string | null;
  /** Quem dá a baixa é a parte da loja de Pessoas › Saúde e segurança, com a data do programa de riscos. */
  programa?: boolean;
}

export function erro(message: string, code: string): BadRequestException {
  return new BadRequestException({ message, code });
}

export function soOsCampos(d: any, campos: string[]): Record<string, any> {
  if (d === undefined || d === null) return {};
  if (typeof d !== 'object' || Array.isArray(d)) throw erro('Mande os dados do papel.', 'VENCIMENTO_INVALIDO');
  const fora = Object.keys(d).filter((k) => !campos.includes(k));
  if (fora.length) throw erro(`Campo que esta tela não usa: ${fora.join(', ')}.`, 'VENCIMENTO_INVALIDO');
  return d;
}

/** Texto opcional do formulário: vazio vira `null`; passou do tamanho, 400 com o rótulo. */
export function textoOpcional(v: unknown, rotulo: string, max: number): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw erro(`${rotulo}: escreva um texto.`, 'VENCIMENTO_INVALIDO');
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (t.length > max) throw erro(`${rotulo}: até ${max} letras.`, 'VENCIMENTO_INVALIDO');
  return t;
}

export function dataOpcional(v: unknown, rotulo: string): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (!diaQueExiste(v)) throw erro(`${rotulo}: escolha a data no calendário.`, 'VENCIMENTO_DATA_INVALIDA');
  return v;
}

export function idOpcional(v: unknown, rotulo: string): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !UUID.test(v)) throw erro(`${rotulo}: escolha na lista.`, 'VENCIMENTO_INVALIDO');
  return v;
}

/** A folga em dias: número inteiro de 0 a 365 (o multipart manda texto: "90"). Ausente = `null` (o chamador decide). */
export function folgaOpcional(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,3}$/.test(v.trim()) ? Number(v.trim()) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > FOLGA_MAX) throw erro('Quantos dias antes: um número de 0 a 365.', 'VENCIMENTO_FOLGA_INVALIDA');
  return n;
}

/** O arquivo mandado: até 10 MB, foto ou PDF pelos BYTES (V127). O multer já parou no limite; aqui segura quem não passou por ele. */
export function arquivoConferido(arquivo: ArquivoEnviado): { bytes: Buffer; mime: MimeDoPapel; nome: string; hash: string } {
  const bytes = arquivo.buffer!;
  if (bytes.length > LIMITE_DO_PAPEL) throw erro('O arquivo passa de 10 MB. Tire a foto de novo ou mande um PDF menor.', 'VENCIMENTO_ARQUIVO_GRANDE');
  const mime = mimeDoPapel(bytes);
  if (!mime) throw erro('O arquivo não é foto (JPG, PNG, WebP) nem PDF.', 'VENCIMENTO_ARQUIVO_INVALIDO');
  return { bytes, mime, nome: nomeDoArquivoDoPapel(arquivo.originalname, mime), hash: sha256(bytes) };
}

/** Quem pode ver o quê (VD-2), em SQL: o presidente tudo; os outros, nada reservado. */
export function sqlQuemVe(user: AuthUser) {
  if (user.categoria === 'presidente') return sql``;
  return sql`and p.categoria not in (${sql.join(CATEGORIAS_RESERVADAS.map((c) => sql`${c}`), sql`, `)}) and p.quem_abre = 'loja'`;
}

/**
 * V2: a leitura como a pessoa pode recebê-la. Saúde: nada do papel. Reservado para quem não é presidente: só a frase, sem
 * nenhum campo (a mesma régua do `sqlQuemVe`, VD-2). Exportada para o teste e para a conversa do Mister.
 */
export function paraATela(user: { categoria: string }, r: ResultadoDaLeitura): PapelLidoNaTela {
  if (r.especie === 'saude') return { situacao: 'saude' };
  if (r.especie === 'sem_leitura') return { situacao: 'sem_leitura', motivo: r.motivo };
  if (r.especie === 'outro') return { situacao: 'nao_e_papel', motivo: r.motivo };
  if (user.categoria !== 'presidente' && ehReservada(tipoDePapel(r.tipo)?.categoria)) return { situacao: 'so_presidente', motivo: FRASES_DA_LEITURA.soPresidente };
  return { situacao: 'lido', tipo: r.tipo, numero: r.numero, orgao: r.orgao, venceEm: r.venceEm, dataEscrita: r.dataEscrita, ondeLeu: r.ondeLeu, motivo: r.motivo };
}

/** A situação da lista em SQL — a MESMA regra de `situacaoDoPapel` (V74). `h.hoje` é o dia da loja do papel. */
export const sqlSituacao = sql.raw(`case
  when p.situacao = 'faltando' then 'faltando'
  when p.vence_em is null then 'em_dia'
  when p.andamento_desde is not null then 'andamento'
  when p.vence_em < h.hoje then 'vencido'
  when p.vence_em - p.folga_dias < h.hoje then 'passou'
  when p.vence_em - p.folga_dias <= h.hoje + ${CHEGANDO_DIAS} then 'chegando'
  else 'em_dia' end`);

/**
 * Com o leitor de documentos desligado: a Fiscalização (mig 633) também encerra o auto, e o que já foi respondido não pede mais data. Sem a peça ligada, a regra é
 * a de sempre.
 */
const situacaoSemLeitura = () => (fiscalizacaoLigada() ? sql`case when p.encerrado_em is not null then 'em_dia' else ${sqlSituacao} end` : sqlSituacao);

@Injectable()
export class VencimentosService {
  private readonly log = new Logger('Vencimentos');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    @Optional() private readonly manutencao?: PedidoManutencaoService,
    @Optional() private readonly regrasPorCidade?: VencimentoRegrasService,
    @Optional() private readonly leitura?: VencimentoLeituraService,
  ) {}

  // ───────────────────────────── as lojas de quem pede ─────────────────────────────

  /**
   * As lojas que esta pessoa vê nesta requisição, com o "hoje" de cada uma: a loja do `@UnidadeAtual()` (a fixa do gerente,
   * a do seletor do presidente), ou todas da empresa quando ele é `null` (o presidente em "Todas as lojas", ou a empresa de
   * loja única). O NIL do gerente sem loja não casa com nenhuma: lista vazia.
   */
  async lojasDe(user: AuthUser, unidade: string | null, agora = new Date()): Promise<Loja[]> {
    if (unidade && !UUID.test(unidade)) return [];
    const lidas = linhas(
      await this.db.execute(sql`
        select id::text as id, nome, timezone from unidade
         where tenant_id = ${user.tenantId}::uuid and deleted_at is null ${unidade ? sql`and id = ${unidade}::uuid` : sql``}
         order by created_at, id`),
    );
    // A empresa com várias lojas e o não-presidente sem a loja no `@UnidadeAtual()`: nenhuma (fail-closed).
    if (!unidade && user.categoria !== 'presidente' && lidas.length > 1) return [];
    return lidas.map((l) => ({ id: l.id, nome: String(l.nome), hoje: dataNoFusoDaLoja(agora, fusoValido(l.timezone)) }));
  }

  /** A loja de uma ESCRITA (V17/V86): a do corpo, conferida contra as que a pessoa vê; sem ela, a única que ela vê. */
  async lojaDaEscrita(user: AuthUser, unidade: string | null, doCorpo: string | null): Promise<Loja> {
    const lojas = await this.lojasDe(user, unidade);
    if (doCorpo) {
      const l = lojas.find((x) => x.id === doCorpo);
      if (!l) throw new NotFoundException({ message: 'Loja não encontrada.', code: 'VENCIMENTO_LOJA' });
      return l;
    }
    if (lojas.length === 1) return lojas[0];
    if (!lojas.length) throw new NotFoundException({ message: 'Loja não encontrada.', code: 'VENCIMENTO_LOJA' });
    throw erro('Escolha a loja do papel.', 'VENCIMENTO_ESCOLHA_A_LOJA');
  }

  // ───────────────────────────── a regra da cidade (fase V3) ─────────────────────────────

  /**
   * A cidade de cada loja e a regra de cada papel nela. `de` devolve a regra que vale, ou a frase do porquê não há (sem
   * cidade, sem regra aqui, conferência vencida). O papel que norma pública nenhuma rege (contrato, seguro, saúde…) não tem
   * nem uma coisa nem outra.
   */
  async regrasDasLojas(user: AuthUser, lojas: Loja[]) {
    const servico = this.regrasPorCidade;
    const ligadas = servico ? await servico.ligadas() : [];
    const lugares = servico
      ? await servico.lugaresDasLojas(
          user.tenantId,
          lojas.map((l) => l.id),
          ligadas,
        )
      : null;
    return {
      cidade: (lojaId: string): string | null => lugares?.get(lojaId)?.cidade ?? null,
      semCidade: (lojaId: string): string | null => (lugares && !lugares.get(lojaId)?.lugar ? AJUDA_DA_CIDADE : null),
      de: (loja: Loja, tipo: string, venceEm?: string | null): { regra: RegraParaALoja | null; semRegra: string | null } => {
        if (!lugares || !temRegra(tipo)) return { regra: null, semRegra: null };
        const r = regraDoLugar(ligadas, tipo, lugares.get(loja.id)?.lugar ?? null, loja.hoje);
        return r.regra ? { regra: regraParaALoja(r.regra, loja.hoje, venceEm), semRegra: null } : { regra: null, semRegra: FRASE_SEM_REGRA[r.motivo] };
      },
    };
  }

  /** A folga que a DMS sugere para este papel nesta loja: a da regra da cidade; sem ela, a do tipo. */
  async folgaSugerida(user: AuthUser, loja: Loja, tipo: string): Promise<number> {
    const regras = await this.regrasDasLojas(user, [loja]);
    return regras.de(loja, tipo).regra?.folga ?? tipoDePapel(tipo)?.folga ?? 0;
  }

  /**
   * V2 (a conversa do Mister): a loja em que a pessoa guarda e a folga que a DMS sugere ali — a MESMA escolha da gaveta
   * (`lojaDaEscrita`: o gerente, só a dele) e a mesma folga (a regra da cidade; sem ela, a do tipo).
   */
  async lojaEFolga(user: AuthUser, unidade: string | null, lojaId: string | null, tipo: string): Promise<{ lojaId: string; loja: string; folgaDias: number }> {
    const loja = await this.lojaDaEscrita(user, unidade, lojaId);
    return { lojaId: loja.id, loja: loja.nome, folgaDias: await this.folgaSugerida(user, loja, tipo) };
  }

  /**
   * O papel deste tipo que a loja já tem guardado (o de vencimento mais longe), pela régua do VD-2 — o Mister propõe a baixa
   * dele quando a foto é do mesmo papel (fase V2). `null` quando a loja não tem.
   */
  async guardadoDoTipo(user: AuthUser, unidade: string | null, lojaId: string, tipo: string): Promise<{ id: string; nome: string; venceEm: string; folgaDias: number } | null> {
    const p = await this.emUsoDoTipo(user, unidade, lojaId, tipo, true);
    return p?.venceEm ? { ...p, venceEm: p.venceEm } : null;
  }

  /**
   * O papel deste tipo em uso na loja. O que está sem data também conta, a não ser com `soComData`: o leitor de documentos pergunta o que
   * o papel novo é dele. O guardado como suspeito não é papel da loja: nada se renova por cima dele.
   */
  async emUsoDoTipo(user: AuthUser, unidade: string | null, lojaId: string, tipo: string, soComData = false): Promise<{ id: string; nome: string; venceEm: string | null; folgaDias: number } | null> {
    const lojas = await this.lojasDe(user, unidade);
    if (!lojas.some((l) => l.id === lojaId)) return null;
    // Com o leitor ligado, o aditivo não é um papel à parte: vale o contrato, com a data que o aditivo mudou.
    const comLeitura = leitorLigado();
    const vence = sql.raw(comLeitura ? 'coalesce(ad.vence_em, p.vence_em)' : 'p.vence_em');
    const folga = sql.raw(comLeitura ? 'coalesce(ad.folga_dias, p.folga_dias)' : 'p.folga_dias');
    const [p] = linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.nome, ${vence}::text as "venceEm", ${folga} as "folgaDias"
          from vencimento_papel p ${comLeitura ? juntarOAditivo : sql``}
         where p.tenant_id = ${user.tenantId}::uuid and p.unidade_id = ${lojaId}::uuid and p.tipo = ${tipo}
           and p.situacao = 'guardado' ${soComData ? sql`and ${vence} is not null` : sql``} and p.apagado_em is null and p.substituido_em is null
           ${sqlQuemVe(user)} ${comLeitura ? sql`${semOsAditivos} and not exists (select 1 from vencimento_ficha s where s.papel_id = p.id and s.suspeito)` : sql``}
         order by ${vence} desc nulls last, p.id
         limit 1`),
    );
    return p ? { id: p.id, nome: String(p.nome), venceEm: p.venceEm ?? null, folgaDias: Number(p.folgaDias) || 0 } : null;
  }

  // ───────────────────────────── a leitura da foto (fase V2) ─────────────────────────────

  /**
   * Lê a foto ou o PDF do papel para PREENCHER a gaveta — nada é gravado: o arquivo passa só pela memória, e a gaveta o manda
   * de novo no "Guardar", depois da conferência. A loja é conferida antes (V86); o tamanho e o tipo pelos bytes antes de ler
   * (V127); o teto de leituras do dia antes de gastar (V129, no `VencimentoLeituraService`). O papel de saúde volta sem nada
   * do que foi lido (VD-9). O gerente que fotografa um papel reservado (contrato, seguro, auto, sócio) recebe só "fica com o
   * presidente" — nenhum campo (VD-2).
   */
  async lerOPapel(user: AuthUser, unidade: string | null, dtoCru: any, arquivo?: ArquivoEnviado): Promise<PapelLidoNaTela> {
    const d = soOsCampos(dtoCru, CAMPOS_DA_LEITURA);
    const loja = await this.lojaDaEscrita(user, unidade, idOpcional(d.unidadeId, 'Loja'));
    if (!arquivo?.buffer?.length) throw erro('Escolha a foto ou o PDF do papel.', 'VENCIMENTO_SEM_ARQUIVO');
    const { bytes } = arquivoConferido(arquivo);
    if (!this.leitura) return { situacao: 'sem_leitura', motivo: FRASES_DA_LEITURA.semIa };
    const r = await this.leitura.ler({ tenantId: user.tenantId, unidadeId: loja.id }, bytes, { conferirTeto: true });
    return paraATela(user, r);
  }

  // ───────────────────────────── a lista ─────────────────────────────

  async listar(user: AuthUser, unidade: string | null, q: any = {}) {
    const lojas = await this.lojasDe(user, unidade);
    // Com o leitor de documentos ligado, o papel tem várias datas e duas situações a mais. Desligado, nada da mig 617 é lido.
    const comLeitura = leitorLigado();
    const contagens: Record<SituacaoDoPapel | 'todos', number> & Partial<Record<SituacaoDoLeitor, number>> = {
      ...{ todos: 0, vencido: 0, passou: 0, chegando: 0, andamento: 0, faltando: 0, em_dia: 0 },
      ...(comLeitura ? { para_conferir: 0, sem_ler: 0 } : {}),
    };
    const vazio = { itens: [], total: 0, contagens, lojas: lojas.map(({ id, nome }) => ({ id, nome })) };
    if (!lojas.length) return vazio;
    const situacao = typeof q.situacao === 'string' && q.situacao && q.situacao !== 'todos' ? q.situacao : null;
    if (situacao && !(Object.keys(contagens) as string[]).includes(situacao)) throw erro('Situação desconhecida.', 'VENCIMENTO_INVALIDO');
    const categoria = typeof q.categoria === 'string' && q.categoria ? q.categoria : null;
    if (categoria && !(CATEGORIAS as readonly string[]).includes(categoria)) throw erro('Tipo desconhecido.', 'VENCIMENTO_INVALIDO');
    const lojaFiltro = typeof q.unidadeId === 'string' && q.unidadeId ? q.unidadeId : null;
    if (lojaFiltro && !lojas.some((l) => l.id === lojaFiltro)) return vazio;
    const busca = typeof q.busca === 'string' ? q.busca.trim().slice(0, 80).toLowerCase() : '';
    const limite = Math.min(LIMITE_DA_LISTA, Math.max(1, Number.parseInt(String(q.limite ?? 100), 10) || 100));
    const deslocamento = Math.max(0, Number.parseInt(String(q.deslocamento ?? 0), 10) || 0);

    const hoje = sql`(values ${sql.join(
      lojas.map((l) => sql`(${l.id}::uuid, ${l.hoje}::date, ${l.nome}::text)`),
      sql`, `,
    )}) as h(unidade_id, hoje, loja)`;
    const filtros = sql`p.tenant_id = ${user.tenantId}::uuid and p.apagado_em is null and p.substituido_em is null
      and p.situacao in ('guardado', 'faltando') ${sqlQuemVe(user)} ${comLeitura ? semOsAditivos : sql``}
      ${lojaFiltro ? sql`and p.unidade_id = ${lojaFiltro}::uuid` : sql``}
      ${categoria ? sql`and p.categoria = ${categoria}` : sql``}
      ${
        busca
          ? sql`and (position(${busca} in lower(p.nome)) > 0 or position(${busca} in lower(coalesce(p.numero, ''))) > 0
                 or position(${busca} in lower(coalesce(p.orgao, ''))) > 0)`
          : sql``
      }`;
    const base = sql`from vencimento_papel p join ${hoje} on h.unidade_id = p.unidade_id ${comLeitura ? juntarALeitura : sql``}
      cross join lateral (select ${comLeitura ? sqlSituacaoComLeitura : situacaoSemLeitura()} as situacao) s`;
    const vence = sql.raw(comLeitura ? VENCE : 'p.vence_em');
    const folga = sql.raw(comLeitura ? FOLGA : 'p.folga_dias');

    const contadas = linhas(await this.db.execute(sql`select s.situacao, count(*)::int as n ${base} where ${filtros} group by s.situacao`));
    for (const c of contadas) {
      contagens[c.situacao as SituacaoDoLeitor] = Number(c.n);
      contagens.todos += Number(c.n);
    }
    const total = situacao ? (contagens[situacao as SituacaoDoLeitor] ?? 0) : contagens.todos;
    const itens = linhas(
      await this.db.execute(sql`
        select p.id::text as id, p.unidade_id::text as "unidadeId", h.loja, p.tipo, p.categoria, p.nome, p.numero, p.orgao,
               ${vence}::text as "venceEm", ${folga} as "folgaDias", (${vence} - ${folga})::text as "diaSeguro",
               s.situacao, p.quem_abre as "quemAbre", p.quem_cuida_id::text as "quemCuidaId", qc.nome as "quemCuida",
               ${
                 comLeitura
                   ? sql`coalesce(ad.vence_em, p.vence_em)::text as "venceNoPapel", n.nome as "proximaNome", n.dia::text as "proximaDia",
                         coalesce(f.suspeito, false) as suspeito, f.papel_id is not null as "temFicha", cardinality(ad.ids) as aditivos,
                         ${sqlParaOAdvogado} as "paraOAdvogado", ${sqlEncerramento} as encerrado,`
                   : fiscalizacaoLigada() ? sql`${sqlEncerramento} as encerrado,` : sql``
               }
               p.colaborador_id::text as "colaboradorId", col.nome as pessoa,
               p.andamento_desde is not null as "emAndamento", p.arquivo_bytes is not null as "temArquivo", h.hoje::text as hoje
          ${base}
          left join colaborador qc on qc.id = p.quem_cuida_id and qc.tenant_id = p.tenant_id
          left join colaborador col on col.id = p.colaborador_id and col.tenant_id = p.tenant_id
         where ${filtros} ${situacao ? sql`and s.situacao = ${situacao}` : sql``}
         order by ${comLeitura ? sqlOrdemComLeitura : sql`(p.vence_em - p.folga_dias) asc nulls last, p.nome collate "C", p.id`}
         limit ${limite} offset ${deslocamento}`),
    );
    return { ...vazio, itens: itens.map((i) => ({ ...this.linhaDaLista(i), ...(comLeitura ? this.leituraDaLinha(i) : this.encerradoNaLinha(i)) })), total };
  }

  private linhaDaLista(i: any) {
    const saude = i.categoria === 'saude';
    return {
      id: i.id,
      unidadeId: i.unidadeId,
      loja: i.loja,
      tipo: i.tipo,
      categoria: i.categoria,
      categoriaNome: NOME_DA_CATEGORIA[i.categoria as Categoria] ?? i.categoria,
      // VD-9: o papel de saúde não diz qual exame — só a pessoa e a data.
      nome: saude ? 'Papel de saúde' : i.nome,
      numero: saude ? null : (i.numero ?? null),
      orgao: saude ? null : (i.orgao ?? null),
      pessoa: saude ? (i.pessoa ?? null) : null,
      venceEm: i.venceEm ?? null,
      diaSeguro: i.diaSeguro ?? null,
      folgaDias: Number(i.folgaDias) || 0,
      situacao: i.situacao as SituacaoDoLeitor,
      quemAbre: i.quemAbre,
      quemCuidaId: i.quemCuidaId ?? null,
      quemCuida: i.quemCuida ?? null,
      emAndamento: !!i.emAndamento,
      temArquivo: !!i.temArquivo,
      hoje: i.hoje,
    };
  }

  /**
   * O que a linha ganha com o leitor ligado. A próxima data: a da ficha ou, sem ficha, a do papel, enquanto não passou. O auto
   * com a defesa entregue ou a multa paga não tem mais prazo nenhum.
   */
  private leituraDaLinha(i: any) {
    const encerrado = encerramentoNaTela(i.encerrado, i.hoje);
    const daFicha = i.proximaDia ? { nome: String(i.proximaNome), dia: String(i.proximaDia) } : null;
    const doPapel = i.venceNoPapel && i.venceNoPapel >= i.hoje ? { nome: 'Vencimento', dia: String(i.venceNoPapel) } : null;
    const proximaData = daFicha && doPapel ? (doPapel.dia < daFicha.dia ? doPapel : daFicha) : (daFicha ?? doPapel);
    return {
      proximaData: encerrado ? null : proximaData,
      temFicha: !!i.temFicha,
      suspeito: !!i.suspeito,
      aditivos: Number(i.aditivos) || 0,
      /** Quantas cláusulas esperam o advogado, em qualquer situação. */
      paraOAdvogado: Number(i.paraOAdvogado) || 0,
      encerrado,
      ...(encerrado ? { diaSeguro: null } : {}),
    };
  }

  /** Sem o leitor, só o auto que a Fiscalização encerrou tem o que dizer a mais. */
  private encerradoNaLinha(i: any) {
    const encerrado = encerramentoNaTela(i.encerrado, i.hoje);
    return encerrado ? { encerrado, diaSeguro: null } : {};
  }

  // ───────────────────────────── as opções da gaveta ─────────────────────────────

  async opcoes(user: AuthUser, unidade: string | null) {
    const lojas = await this.lojasDe(user, unidade);
    const presidente = user.categoria === 'presidente';
    const tipos = [...TIPOS_DE_PAPEL, ...(saudeESegurancaDisponivel() ? TIPOS_DA_SAUDE : [])].filter((t) => presidente || !ehReservada(t.categoria)).map((t) => ({
      tipo: t.tipo,
      nome: t.nome,
      categoria: t.categoria,
      folga: t.folga,
      // Contrato, seguro, auto de infração e papel de sócio já nascem em "Só presidente e C&O".
      soPresidente: ehReservada(t.categoria),
    }));
    const categorias = CATEGORIAS.filter((c) => presidente || !ehReservada(c)).map((c) => ({ id: c, nome: NOME_DA_CATEGORIA[c] }));
    const pessoas = lojas.length
      ? linhas(
          await this.db.execute(sql`
            select c.id::text as id, c.nome, c.unidade_id::text as "unidadeId"
              from colaborador c
             where c.tenant_id = ${user.tenantId}::uuid and c.deleted_at is null and c.status = 'ativo'
               and (c.unidade_id is null or c.unidade_id in (${sql.join(
                 lojas.map((l) => sql`${l.id}::uuid`),
                 sql`, `,
               )}))
             order by c.nome collate "C", c.id
             limit 500`),
        )
      : [];
    const regras = await this.regrasDasLojas(user, lojas);
    return {
      nivel: presidente ? 'presidente' : 'gerente',
      lojas: lojas.map((l) => ({
        id: l.id,
        nome: l.nome,
        hoje: l.hoje,
        cidade: regras.cidade(l.id),
        // Só os papéis que esta pessoa vê, e só a regra que está valendo no lugar da loja.
        regras: Object.fromEntries(tipos.map((t) => [t.tipo, regras.de(l, t.tipo).regra] as const).filter(([, r]) => r !== null)) as Record<string, RegraParaALoja>,
      })),
      tipos,
      categorias,
      pessoas: pessoas.map((p) => ({ id: p.id, nome: String(p.nome), unidadeId: p.unidadeId ?? null })),
      limiteDoArquivo: LIMITE_DO_PAPEL,
    };
  }

  // ───────────────────────────── um papel ─────────────────────────────

  /** O papel que esta pessoa pode ver (a loja dela, a régua do VD-2), ou 404. `tx` trava a linha. */
  async papelVisivel(user: AuthUser, unidade: string | null, id: string, tx?: any, travar = false, lojasProntas?: Loja[]): Promise<any> {
    if (!UUID.test(String(id ?? ''))) throw new NotFoundException({ message: 'Papel não encontrado.', code: 'VENCIMENTO_NAO_ENCONTRADO' });
    // Dentro da transação, as lojas vêm prontas (V136: nada pelo `this.db` com a transação aberta).
    const lojas = lojasProntas ?? (await this.lojasDe(user, unidade));
    if (!lojas.length) throw new NotFoundException({ message: 'Papel não encontrado.', code: 'VENCIMENTO_NAO_ENCONTRADO' });
    const [p] = linhas(
      await (tx ?? this.db).execute(sql`
        select p.id::text as id, p.tenant_id::text as "tenantId", p.unidade_id::text as "unidadeId", p.tipo, p.categoria, p.nome,
               p.numero, p.orgao, p.observacao, p.colaborador_id::text as "colaboradorId", p.vence_em::text as "venceEm",
               p.folga_dias as "folgaDias", p.quem_cuida_id::text as "quemCuidaId", p.quem_abre as "quemAbre", p.situacao,
               ${instante('p.andamento_desde')} as "andamentoDesde", p.andamento_por_nome as "andamentoPorNome",
               p.arquivo_nome as "arquivoNome", p.arquivo_mime as "arquivoMime", p.arquivo_bytes as "arquivoBytes",
               p.manutencao_id::text as "manutencaoId", p.substitui_id::text as "substituiId", ${instante('p.substituido_em')} as "substituidoEm",
               ${instante('p.apagado_em')} as "apagadoEm", ${instante('p.criado_em')} as "criadoEm", p.criado_por_nome as "criadoPorNome"
          from vencimento_papel p
         where p.id = ${id}::uuid and p.tenant_id = ${user.tenantId}::uuid
           and p.unidade_id in (${sql.join(
             lojas.map((l) => sql`${l.id}::uuid`),
             sql`, `,
           )})
           ${sqlQuemVe(user)}
         ${travar ? sql`for update of p` : sql``}`),
    );
    if (!p || p.apagadoEm) throw new NotFoundException({ message: 'Papel não encontrado.', code: 'VENCIMENTO_NAO_ENCONTRADO' });
    const loja = lojas.find((l) => l.id === p.unidadeId)!;
    return { ...p, folgaDias: Number(p.folgaDias) || 0, loja };
  }

  /** A gaveta do papel: os dados, a situação de hoje, o histórico das renovações e a trilha. */
  async detalhe(user: AuthUser, unidade: string | null, id: string) {
    const p = await this.papelVisivel(user, unidade, id);
    // A cadeia das renovações (este e os anteriores, até 50).
    const cadeia = linhas(
      await this.db.execute(sql`
        with recursive c(id, substitui_id, n) as (
          select id, substitui_id, 0 from vencimento_papel where id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid
          union all
          select v.id, v.substitui_id, c.n + 1 from vencimento_papel v join c on v.id = c.substitui_id
           where v.tenant_id = ${user.tenantId}::uuid and c.n < 50
        )
        select v.id::text as id, v.vence_em::text as "venceEm", ${instante('v.substituido_em')} as "substituidoEm",
               v.arquivo_bytes is not null as "temArquivo", v.apagado_em is not null as apagado, c.n
          from c join vencimento_papel v on v.id = c.id
         order by c.n`),
    );
    const ids = cadeia.map((x) => x.id);
    const trilha = linhas(
      await this.db.execute(sql`
        select e.acao, e.quem_nome as quem, e.perfil, e.detalhe, ${instante('e.criado_em')} as em
          from vencimento_evento e
         where e.tenant_id = ${user.tenantId}::uuid and e.papel_id in (${sql.join(
           ids.map((x) => sql`${x}::uuid`),
           sql`, `,
         )})
         order by e.criado_em desc, e.id desc
         limit ${TRILHA_MAX}`),
    );
    const saude = p.categoria === 'saude';
    let pessoa: string | null = null;
    if (saude && p.colaboradorId) {
      const [c] = linhas(await this.db.execute(sql`select nome from colaborador where id = ${p.colaboradorId}::uuid and tenant_id = ${user.tenantId}::uuid`));
      pessoa = c?.nome ?? null;
    }
    let quemCuida: string | null = null;
    if (p.quemCuidaId) {
      const [c] = linhas(await this.db.execute(sql`select nome from colaborador where id = ${p.quemCuidaId}::uuid and tenant_id = ${user.tenantId}::uuid`));
      quemCuida = c?.nome ?? null;
    }
    const { regra, semRegra } = (await this.regrasDasLojas(user, [p.loja])).de(p.loja, p.tipo, p.venceEm);
    const situacao =
      p.situacao === 'nao_se_aplica'
        ? null
        : p.substituidoEm
          ? null
          : situacaoDoPapel({ situacao: p.situacao, venceEm: p.venceEm, folgaDias: p.folgaDias, emAndamento: !!p.andamentoDesde }, p.loja.hoje);
    return {
      id: p.id,
      unidadeId: p.unidadeId,
      loja: p.loja.nome,
      hoje: p.loja.hoje,
      tipo: p.tipo,
      categoria: p.categoria,
      categoriaNome: NOME_DA_CATEGORIA[p.categoria as Categoria] ?? p.categoria,
      nome: saude ? 'Papel de saúde' : p.nome,
      numero: p.numero ?? null,
      orgao: p.orgao ?? null,
      observacao: p.observacao ?? null,
      pessoa,
      colaboradorId: p.colaboradorId ?? null,
      venceEm: p.venceEm ?? null,
      diaSeguro: diaSeguro(p.venceEm, p.folgaDias),
      folgaDias: p.folgaDias,
      folgaDaDms: regra?.folga ?? tipoDePapel(p.tipo)?.folga ?? null,
      situacao,
      marca: p.situacao,
      quemAbre: p.quemAbre,
      quemAbreNaTela: quemAbreNaTela(p.quemAbre, p.loja.nome),
      quemCuidaId: p.quemCuidaId ?? null,
      quemCuida,
      andamentoDesde: p.andamentoDesde ?? null,
      andamentoPorNome: p.andamentoPorNome ?? null,
      arquivo: p.arquivoBytes ? { nome: p.arquivoNome, mime: p.arquivoMime, bytes: Number(p.arquivoBytes) } : null,
      manutencaoPedida: !!p.manutencaoId,
      substituidoEm: p.substituidoEm ?? null,
      // VD-6: o prazo do papel é o escrito nele. A regra da cidade vai ao lado, com a norma e a próxima data que ela propõe.
      deOndeVemOPrazo: p.venceEm
        ? 'A data escrita no papel.'
        : regra?.prazoTipo === 'sem_validade'
          ? 'A regra deste lugar não dá validade a este papel.'
          : 'O papel não tem data de vencimento.',
      regra,
      semRegra,
      historico: cadeia
        .filter((x) => x.n > 0)
        .map((x) => ({ id: x.id, venceEm: x.venceEm ?? null, substituidoEm: x.substituidoEm ?? null, temArquivo: !!x.temArquivo && !x.apagado, apagado: !!x.apagado })),
      trilha: trilha.map((t) => ({ acao: t.acao, frase: fraseDaTrilha(t.acao, t.detalhe), quem: t.quem ?? null, em: t.em })),
    };
  }

  // ───────────────────────────── guardar e editar ─────────────────────────────

  /** O que o formulário mandou, conferido (toda recusa ANTES da gravação — V86). */
  async conferirPapel(user: AuthUser, dto: Record<string, any>, arquivo: ArquivoEnviado | undefined, base: { tipo?: string; edicao?: boolean } = {}) {
    const presidente = user.categoria === 'presidente';
    const tipoId = base.tipo ?? (typeof dto.tipo === 'string' ? dto.tipo : '');
    const t = tipoDePapel(tipoId);
    // A conta de luz e a convenção só entram com o leitor de documentos ligado; as que já estão aqui continuam se editando.
    const desligado = (x: string): boolean => (ehTipoDoLeitor(x) && !leitorLigado()) || (ehTipoDaSaude(x) && !saudeESegurancaDisponivel());
    if (!t || (!base.edicao && desligado(t.tipo))) throw erro('Escolha que papel é.', 'VENCIMENTO_TIPO_INVALIDO');
    if (!presidente && ehReservada(t.categoria))
      throw new ForbiddenException({ message: 'Contrato, seguro, auto de infração e papel de sócio são só do presidente e do C&O.', code: 'VENCIMENTO_SO_PRESIDENTE' });
    const saude = t.categoria === 'saude';
    const quemAbreDito = dto.quemAbre === undefined || dto.quemAbre === null || dto.quemAbre === '' ? null : dto.quemAbre;
    if (quemAbreDito !== null && quemAbreDito !== 'loja' && quemAbreDito !== 'presidente') throw erro('Quem abre: escolha uma das opções.', 'VENCIMENTO_INVALIDO');
    if (!presidente && quemAbreDito === 'presidente')
      throw new ForbiddenException({ message: 'Só o presidente marca um papel como "Só presidente e C&O".', code: 'VENCIMENTO_SO_PRESIDENTE' });
    if (ehReservada(t.categoria) && quemAbreDito === 'loja')
      throw erro('Contrato, seguro, auto de infração e papel de sócio abrem só para o presidente e o C&O.', 'VENCIMENTO_RESERVADO');
    const quemAbre = ehReservada(t.categoria) ? 'presidente' : (quemAbreDito ?? 'loja');
    const numero = textoOpcional(dto.numero, 'Número', 80);
    const orgao = textoOpcional(dto.orgao, 'Órgão ou empresa', 120);
    const nomeDito = textoOpcional(dto.nome, 'Nome do papel', 120);
    // VD-9: o papel de saúde só guarda a data — nem o arquivo, nem o número, nem o nome do exame.
    if (saude && (numero || orgao || nomeDito))
      throw erro('Papel de saúde guarda só a data: sem número, órgão ou nome do exame.', 'VENCIMENTO_SAUDE_SO_A_DATA');
    if (saude && arquivo?.buffer?.length)
      throw erro('Papel de saúde não fica no Regem: guarde só a data. Nenhum arquivo foi salvo.', 'VENCIMENTO_SAUDE_SEM_ARQUIVO');
    const venceEm = dataOpcional(dto.venceEm, 'Vence em');
    const folgaDita = folgaOpcional(dto.folgaDias);
    const quemCuidaId = idOpcional(dto.quemCuidaId, 'Quem cuida');
    const colaboradorId = idOpcional(dto.colaboradorId, 'De quem é');
    // Na edição, o ausente mantém (V16): só o que veio vazio é recusado.
    if (saude && !colaboradorId && (!base.edicao || dto.colaboradorId !== undefined)) throw erro('Escolha de quem é o papel de saúde.', 'VENCIMENTO_SAUDE_PESSOA');
    if (saude && !venceEm && (!base.edicao || dto.venceEm !== undefined)) throw erro('Escolha a data em que o papel de saúde vence.', 'VENCIMENTO_SAUDE_DATA');
    if (!saude && colaboradorId) throw erro('"De quem é" vale só para papel de saúde.', 'VENCIMENTO_INVALIDO');
    const observacao = textoOpcional(dto.observacao, 'Observação', 1000);
    const doArquivo = arquivo?.buffer?.length ? arquivoConferido(arquivo) : null;
    for (const [pid, rotulo] of [
      [quemCuidaId, 'Quem cuida'],
      [colaboradorId, 'De quem é'],
    ] as const) {
      if (!pid) continue;
      const [c] = linhas(
        await this.db.execute(sql`select 1 from colaborador where id = ${pid}::uuid and tenant_id = ${user.tenantId}::uuid and deleted_at is null`),
      );
      if (!c) throw erro(`${rotulo}: escolha uma pessoa da lista.`, 'VENCIMENTO_INVALIDO');
    }
    return {
      t,
      saude,
      quemAbre,
      quemAbreDito,
      numero,
      orgao,
      nome: saude ? t.nome : (nomeDito ?? t.nome),
      nomeDito,
      venceEm,
      folgaDita,
      quemCuidaId,
      colaboradorId,
      observacao,
      doArquivo,
    };
  }

  /**
   * "Guardar um papel": com a foto ou o PDF, ou só a data ("Não tenho o papel aqui"). `junto`: o que o leitor de documentos
   * grava com ele, na mesma transação — ou fica tudo, ou nada. Com o leitor ligado, o mesmo arquivo mandado de novo como o
   * mesmo papel não vira outro: volta o que já está (`jaGuardado`).
   */
  async guardar(user: AuthUser, unidade: string | null, dtoCru: any, arquivo?: ArquivoEnviado, junto?: JuntoComOPapel) {
    const dto = soOsCampos(dtoCru, CAMPOS_DO_PAPEL);
    const c = await this.conferirPapel(user, dto, arquivo);
    if (!c.doArquivo && !c.venceEm) throw erro('Anote a data do papel ou mande a foto.', 'VENCIMENTO_SEM_DATA');
    const loja = await this.lojaDaEscrita(user, unidade, idOpcional(dto.unidadeId, 'Loja'));
    const folga = c.folgaDita ?? (await this.folgaSugerida(user, loja, c.t.tipo));
    const { id, jaGuardado, ficou } = await this.db.transaction(async (tx: any): Promise<{ id: string; jaGuardado?: PapelDoArquivo; ficou?: { venceEm: string | null; folgaDias: number } | null }> => {
      // A mesma trava de "O que esta loja precisa ter" (loja + tipo): a marca e o papel guardado não se cruzam.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`vencimento:${loja.id}:${c.t.tipo}`}))`);
      // O papel que estava em "Faltando" (ou "Não se aplica") neste tipo e nesta loja vira este: a marca sai da conta.
      const [marca] = linhas(
        await tx.execute(sql`
          select id::text as id from vencimento_papel
           where tenant_id = ${user.tenantId}::uuid and unidade_id = ${loja.id}::uuid and tipo = ${c.t.tipo}
             and situacao in ('faltando', 'nao_se_aplica') and apagado_em is null and substituido_em is null
           for update`),
      );
      const arq = c.doArquivo;
      if (arq && leitorLigado()) {
        // Dois envios ao mesmo tempo esperam um pelo outro: o segundo acha o papel do primeiro.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`vencimento:${loja.id}:arquivo:${arq.hash}`}))`);
        const ja = await this.papelDoArquivo(user, loja.id, arq.hash, { tipo: c.t.tipo, aditivoDe: junto?.aditivoDe ?? null }, tx);
        if (ja) return { id: ja.id, jaGuardado: ja };
      }
      let papelId: string;
      if (marca) {
        await tx.execute(sql`
          update vencimento_papel set situacao = 'guardado', nome = ${c.nome}, numero = ${c.numero}, orgao = ${c.orgao}, observacao = ${c.observacao},
                 colaborador_id = ${c.colaboradorId}::uuid, vence_em = ${c.venceEm}::date, folga_dias = ${folga}, quem_cuida_id = ${c.quemCuidaId}::uuid,
                 quem_abre = ${c.quemAbre}, arquivo = ${arq?.bytes ?? null}, arquivo_nome = ${arq?.nome ?? null}, arquivo_mime = ${arq?.mime ?? null},
                 arquivo_bytes = ${arq?.bytes.length ?? null}, arquivo_sha256 = ${arq?.hash ?? null}, atualizado_em = clock_timestamp()
           where id = ${marca.id}::uuid`);
        papelId = marca.id;
      } else {
        const [novo] = linhas(
          await tx.execute(sql`
            insert into vencimento_papel (tenant_id, unidade_id, tipo, categoria, nome, numero, orgao, observacao, colaborador_id, vence_em,
                                          folga_dias, quem_cuida_id, quem_abre, situacao, arquivo, arquivo_nome, arquivo_mime, arquivo_bytes,
                                          arquivo_sha256, criado_por, criado_por_nome)
            values (${user.tenantId}::uuid, ${loja.id}::uuid, ${c.t.tipo}, ${c.t.categoria}, ${c.nome}, ${c.numero}, ${c.orgao}, ${c.observacao},
                    ${c.colaboradorId}::uuid, ${c.venceEm}::date, ${folga}, ${c.quemCuidaId}::uuid, ${c.quemAbre}, 'guardado',
                    ${arq?.bytes ?? null}, ${arq?.nome ?? null}, ${arq?.mime ?? null}, ${arq?.bytes.length ?? null}, ${arq?.hash ?? null},
                    ${idDoAutor(user)}::uuid, ${nomeDoAutor(user)})
            returning id::text as id`),
        );
        papelId = novo.id;
      }
      await this.anotar(tx, user, papelId, marca ? 'guardou_a_marca' : 'guardou', { comArquivo: !!arq, venceEm: c.venceEm });
      if (junto) await junto.dentro(tx, papelId, loja);
      // Com a Fiscalização ligada, a data e a folga do auto são as da conta dela, e a resposta diz o que ficou no papel.
      return { id: papelId, ficou: c.t.tipo === 'auto_infracao' ? await aFichaMudou(tx, user, papelId) : null };
    });
    if (jaGuardado) {
      const seguro = diaSeguro(jaGuardado.venceEm, jaGuardado.folgaDias);
      return { id, venceEm: jaGuardado.venceEm, diaSeguro: seguro, folgaDias: jaGuardado.folgaDias, nome: jaGuardado.nome, avisoEm: seguro, jaGuardado: true };
    }
    const { venceEm, folgaDias } = ficou ?? { venceEm: c.venceEm, folgaDias: folga };
    await this.auditar(user, loja.id, 'vencimento.guardar', id, { tipo: c.t.tipo, venceEm, folgaDias, comArquivo: !!c.doArquivo });
    return {
      id,
      venceEm,
      diaSeguro: diaSeguro(venceEm, folgaDias),
      folgaDias,
      nome: c.nome,
      // "Se ninguém resolver, o aviso sai em …" (o último dia seguro, às 9h da loja).
      avisoEm: diaSeguro(venceEm, folgaDias),
    };
  }

  /**
   * O papel em uso que já guarda ESTE arquivo na loja, pela régua de quem pergunta (VD-2): o que a pessoa não vê não é dito.
   * Sem `tipo`, qualquer um; com ele, só o do mesmo tipo (um PDF pode trazer dois papéis, e cada um se guarda uma vez).
   */
  async papelDoArquivo(user: AuthUser, lojaId: string, hash: string, qual: { tipo: string | null; aditivoDe?: string | null }, tx?: any): Promise<PapelDoArquivo | null> {
    const [p] = linhas(
      await (tx ?? this.db).execute(sql`
        select p.id::text as id, p.tipo, p.nome, p.vence_em::text as "venceEm", p.folga_dias as "folgaDias", ${instante('p.criado_em')} as "guardadoEm"
          from vencimento_papel p left join vencimento_ficha f on f.papel_id = p.id
         where p.tenant_id = ${user.tenantId}::uuid and p.unidade_id = ${lojaId}::uuid and p.arquivo_sha256 = ${hash}
           and p.situacao = 'guardado' and p.apagado_em is null and p.substituido_em is null ${sqlQuemVe(user)}
           ${qual.tipo ? sql`and p.tipo = ${qual.tipo}` : sql``}
           ${qual.aditivoDe === undefined ? sql`` : sql`and f.aditivo_de is not distinct from ${qual.aditivoDe}::uuid`}
         order by p.criado_em, p.id
         limit 1`),
    );
    return p ? { ...p, folgaDias: Number(p.folgaDias) || 0 } : null;
  }

  /**
   * O que a mig 617 diz do papel: o contrato que ele completa (o id), o aditivo de onde saem as datas dele e se é um auto já
   * resolvido. Com o leitor desligado, nada é lido.
   */
  private async aditivoDoPapel(user: AuthUser, papelId: string): Promise<{ contrato: string | null; manda: { nome: string; venceEm: string; folgaDias: number } | null; encerrado: boolean }> {
    if (!leitorLigado()) return { contrato: null, manda: null, encerrado: false };
    const [l] = linhas(
      await this.db.execute(sql`
        select c.id::text as contrato, ad.nome as aditivo, ad.vence_em::text as "venceEm", ad.folga_dias as "folgaDias", p.encerrado_em is not null as encerrado
          from vencimento_papel p ${juntarOAditivo}
          left join vencimento_ficha f on f.papel_id = p.id
          left join vencimento_papel c on c.id = f.aditivo_de and c.tenant_id = p.tenant_id and c.apagado_em is null
         where p.id = ${papelId}::uuid and p.tenant_id = ${user.tenantId}::uuid`),
    );
    return { contrato: l?.contrato ?? null, manda: l?.venceEm ? { nome: String(l.aditivo), venceEm: l.venceEm, folgaDias: Number(l.folgaDias) || 0 } : null, encerrado: !!l?.encerrado };
  }

  /**
   * O papel que o programa de riscos de uma loja aponta (mig 642): a data dele é a de Pessoas › Saúde e segurança, e a baixa se dá lá, onde se
   * diz também se a parte da saúde mental entrou. Dar baixa só aqui deixaria as duas telas dizendo coisas diferentes (V74).
   */
  private async conferirPrograma(user: AuthUser, papel: { id: string; tipo: string }) {
    if (papel.tipo !== TIPO_DO_PROGRAMA || !saudeESegurancaDisponivel()) return;
    const [l] = linhas(await this.db.execute(sql`select 1 from sst_programa where tenant_id = ${user.tenantId}::uuid and papel_id = ${papel.id}::uuid and desfeito_em is null limit 1`));
    if (l) throw new ConflictException({ message: 'A data deste papel vem do programa de riscos. Anote a revisão em Pessoas › Saúde e segurança, na parte da loja.', code: 'VENCIMENTO_DO_PROGRAMA' });
  }

  private ehAditivo() {
    return new ConflictException({ message: 'Este é um aditivo: dê baixa no contrato que ele completa.', code: 'LEITOR_RENOVA_ADITIVO' });
  }

  /** Editar o papel (a gaveta): só o que mudou; o arquivo novo, quando vier, troca o anterior. */
  async editar(user: AuthUser, unidade: string | null, id: string, dtoCru: any, arquivo?: ArquivoEnviado, junto?: Pick<JuntoComOPapel, 'dentro'>) {
    const dto = soOsCampos(dtoCru, CAMPOS_DO_PAPEL);
    if (dto.tipo !== undefined || dto.unidadeId !== undefined) throw erro('O tipo e a loja do papel não mudam: guarde um papel novo.', 'VENCIMENTO_INVALIDO');
    const atual = await this.papelVisivel(user, unidade, id);
    if (atual.substituidoEm) throw new ConflictException({ message: 'Este papel já foi renovado: edite o papel novo.', code: 'VENCIMENTO_RENOVADO' });
    if (atual.situacao !== 'guardado') throw new ConflictException({ message: 'Guarde o papel antes de editar.', code: 'VENCIMENTO_NAO_GUARDADO' });
    const c = await this.conferirPapel(user, { ...dto }, arquivo, { tipo: atual.tipo, edicao: true });
    const { contrato, manda } = await this.aditivoDoPapel(user, atual.id);
    // O arquivo trocado leva a ficha embora, e com ela a ligação com o contrato.
    if (contrato && c.doArquivo) throw new ConflictException({ message: 'Este é um aditivo: para trocar o arquivo, apague e guarde de novo.', code: 'LEITOR_ARQUIVO_DO_ADITIVO' });
    // Ausente mantém (V16): só o campo que veio muda.
    const novo = {
      nome: c.saude ? atual.nome : dto.nome !== undefined ? (c.nomeDito ?? c.t.nome) : atual.nome,
      numero: dto.numero !== undefined ? c.numero : atual.numero,
      orgao: dto.orgao !== undefined ? c.orgao : atual.orgao,
      observacao: dto.observacao !== undefined ? c.observacao : atual.observacao,
      venceEm: dto.venceEm !== undefined ? c.venceEm : atual.venceEm,
      // A folga da loja só muda quando a loja manda: o campo ausente mantém; o campo esvaziado volta à sugerida.
      folgaDias: dto.folgaDias !== undefined ? (c.folgaDita ?? (await this.folgaSugerida(user, atual.loja, atual.tipo))) : atual.folgaDias,
      quemCuidaId: dto.quemCuidaId !== undefined ? c.quemCuidaId : atual.quemCuidaId,
      colaboradorId: dto.colaboradorId !== undefined ? c.colaboradorId : atual.colaboradorId,
      quemAbre: dto.quemAbre !== undefined ? c.quemAbre : atual.quemAbre,
    };
    if (manda) {
      // A gaveta mostra a data do aditivo: devolvida igual, nada muda no contrato; outra data se muda no aditivo.
      const outraData = dto.venceEm !== undefined && ![manda.venceEm, atual.venceEm].includes(c.venceEm);
      const outraFolga = c.folgaDita !== null && ![manda.folgaDias, atual.folgaDias].includes(c.folgaDita);
      if (outraData || outraFolga) throw new ConflictException({ message: `A data deste papel vem do aditivo "${manda.nome}": mude a data nele.`, code: 'LEITOR_DATA_DO_ADITIVO' });
      novo.venceEm = atual.venceEm;
      novo.folgaDias = atual.folgaDias;
    }
    if (c.saude && !novo.venceEm) throw erro('Escolha a data em que o papel de saúde vence.', 'VENCIMENTO_SAUDE_DATA');
    if (!novo.venceEm && !c.doArquivo && !atual.arquivoBytes) throw erro('Anote a data do papel ou mande a foto.', 'VENCIMENTO_SEM_DATA');
    if (novo.venceEm !== atual.venceEm) await this.conferirPrograma(user, atual);
    const campos: string[] = (
      [
        ['nome', 'o nome'],
        ['numero', 'o número'],
        ['orgao', 'o órgão'],
        ['observacao', 'a observação'],
        ['venceEm', 'a data'],
        ['folgaDias', 'a folga'],
        ['quemCuidaId', 'quem cuida'],
        ['colaboradorId', 'de quem é'],
        ['quemAbre', 'quem abre'],
      ] as const
    )
      .filter(([k]) => (novo as any)[k] !== (atual as any)[k])
      .map(([, rotulo]) => rotulo);
    if (c.doArquivo) campos.push('o arquivo');
    if (!campos.length && !junto) return { id: atual.id, mudou: [] };
    const arq = c.doArquivo;
    await this.db.transaction(async (tx: any) => {
      const feito = linhas(
        await tx.execute(sql`
          update vencimento_papel set nome = ${novo.nome}, numero = ${novo.numero}, orgao = ${novo.orgao}, observacao = ${novo.observacao},
                 vence_em = ${novo.venceEm}::date, folga_dias = ${novo.folgaDias}, quem_cuida_id = ${novo.quemCuidaId}::uuid,
                 colaborador_id = ${novo.colaboradorId}::uuid, quem_abre = ${novo.quemAbre},
                 ${arq ? sql`arquivo = ${arq.bytes}, arquivo_nome = ${arq.nome}, arquivo_mime = ${arq.mime}, arquivo_bytes = ${arq.bytes.length}, arquivo_sha256 = ${arq.hash},` : sql``}
                 atualizado_em = clock_timestamp()
           where id = ${atual.id}::uuid and tenant_id = ${user.tenantId}::uuid and situacao = 'guardado'
             and substituido_em is null and apagado_em is null
           returning id`),
      );
      if (!feito.length) throw new ConflictException({ message: 'O papel mudou enquanto você editava. Abra de novo.', code: 'VENCIMENTO_MUDOU' });
      if (campos.length) await this.anotar(tx, user, atual.id, 'editou', { campos });
      if (junto) await junto.dentro(tx, atual.id, atual.loja);
      if (atual.tipo === 'auto_infracao') await aDataMudou(tx, user, atual.id, atual.venceEm, novo.venceEm);
    });
    if (campos.length) await this.auditar(user, atual.unidadeId, 'vencimento.editar', atual.id, { campos }, atual.tipo);
    return { id: atual.id, mudou: campos };
  }

  // ───────────────────────────── as ações da gaveta ─────────────────────────────

  /** "Estou resolvendo": em andamento até o comprovante (continua contando). Repetir não muda nada. */
  async resolvendo(user: AuthUser, unidade: string | null, id: string, dtoCru: any) {
    soOsCampos(dtoCru, CAMPOS_DO_RESOLVENDO);
    const p = await this.papelVisivel(user, unidade, id);
    const semPrazo = () => new ConflictException({ message: 'Este papel não está esperando renovação.', code: 'VENCIMENTO_SEM_PRAZO' });
    if (p.substituidoEm || p.situacao !== 'guardado') throw semPrazo();
    const { contrato, manda, encerrado } = await this.aditivoDoPapel(user, p.id);
    if (contrato) throw this.ehAditivo();
    if (encerrado) throw new ConflictException({ message: 'Este auto já está resolvido.', code: 'VENCIMENTO_ENCERRADO' });
    if (!(manda?.venceEm ?? p.venceEm)) throw semPrazo();
    if (p.andamentoDesde) return { id: p.id, andamentoDesde: p.andamentoDesde, jaEstava: true };
    const marcado = await this.db.transaction(async (tx: any) => {
      const r = linhas(
        await tx.execute(sql`
          update vencimento_papel set andamento_desde = clock_timestamp(), andamento_por = ${idDoAutor(user)}::uuid,
                 andamento_por_nome = ${nomeDoAutor(user)}, atualizado_em = clock_timestamp()
           where id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid and andamento_desde is null
             and situacao = 'guardado' and substituido_em is null and apagado_em is null
           returning ${instante('andamento_desde')} as desde`),
      );
      if (r.length) await this.anotar(tx, user, p.id, 'estou_resolvendo', {});
      return r[0]?.desde ?? null;
    });
    if (!marcado) return { id: p.id, jaEstava: true };
    await this.auditar(user, p.unidadeId, 'vencimento.resolvendo', p.id, {}, p.tipo);
    return { id: p.id, andamentoDesde: marcado, jaEstava: false };
  }

  /**
   * "Já renovei" (VD-3): só com o comprovante (foto ou PDF) e a data nova, depois de hoje. O papel novo nasce como linha nova
   * e o anterior vira histórico — a conta recomeça pela data nova. O papel de saúde dá baixa só com a data (VD-9).
   *
   * `junto`: o que o leitor de documentos grava com o papel novo, na mesma transação, e o que ele leu no lugar do que seria
   * copiado do anterior (o número da apólice nova, a folga).
   */
  async renovar(
    user: AuthUser,
    unidade: string | null,
    id: string,
    dtoCru: any,
    arquivo?: ArquivoEnviado,
    junto?: JuntoComOPapel & { numero?: string | null; orgao?: string | null; folgaDias?: number | null },
  ) {
    const dto = soOsCampos(dtoCru, CAMPOS_DA_RENOVACAO);
    const lojas = await this.lojasDe(user, unidade);
    const p = await this.papelVisivel(user, unidade, id, undefined, false, lojas);
    if (!p.substituidoEm && (await this.aditivoDoPapel(user, p.id)).contrato) throw this.ehAditivo();
    if (!junto?.programa) await this.conferirPrograma(user, p);
    const saude = p.categoria === 'saude';
    const venceEm = dataOpcional(dto.venceEm, 'Vence em');
    if (!venceEm) throw erro('Escolha a data em que o papel novo vence.', 'VENCIMENTO_SEM_DATA');
    if (venceEm <= p.loja.hoje) throw erro('A data nova vem depois de hoje.', 'VENCIMENTO_DATA_PASSADA');
    let arq: { bytes: Buffer; mime: MimeDoPapel; nome: string; hash: string } | null = null;
    if (saude) {
      if (arquivo?.buffer?.length) throw erro('Papel de saúde não fica no Regem: dê baixa só com a data. Nenhum arquivo foi salvo.', 'VENCIMENTO_SAUDE_SEM_ARQUIVO');
    } else {
      if (!arquivo?.buffer?.length) throw erro('Mande o papel novo (foto ou PDF). Sem ele, use "Estou resolvendo".', 'VENCIMENTO_SEM_COMPROVANTE');
      arq = arquivoConferido(arquivo);
    }
    const novoId = await this.db.transaction(async (tx: any) => {
      // A linha travada e conferida de novo: dois "Dar baixa" ao mesmo tempo — só um renova (o outro recebe 409).
      const travado = await this.papelVisivel(user, unidade, id, tx, true, lojas);
      if (travado.substituidoEm) throw new ConflictException({ message: 'Este papel já foi renovado. Atualize a lista.', code: 'VENCIMENTO_RENOVADO' });
      if (travado.situacao !== 'guardado') throw new ConflictException({ message: 'Guarde o papel antes de dar baixa.', code: 'VENCIMENTO_NAO_GUARDADO' });
      const [novo] = linhas(
        await tx.execute(sql`
          insert into vencimento_papel (tenant_id, unidade_id, tipo, categoria, nome, numero, orgao, observacao, colaborador_id, vence_em,
                                        folga_dias, quem_cuida_id, quem_abre, situacao, arquivo, arquivo_nome, arquivo_mime, arquivo_bytes,
                                        arquivo_sha256, substitui_id, criado_por, criado_por_nome)
          select tenant_id, unidade_id, tipo, categoria, nome, coalesce(${junto?.numero ?? null}::text, numero), coalesce(${junto?.orgao ?? null}::text, orgao),
                 observacao, colaborador_id, ${venceEm}::date, coalesce(${junto?.folgaDias ?? null}::int, folga_dias),
                 quem_cuida_id, quem_abre, 'guardado', ${arq?.bytes ?? null}, ${arq?.nome ?? null}, ${arq?.mime ?? null},
                 ${arq?.bytes.length ?? null}, ${arq?.hash ?? null}, id, ${idDoAutor(user)}::uuid, ${nomeDoAutor(user)}
            from vencimento_papel where id = ${travado.id}::uuid
          returning id::text as id`),
      );
      await tx.execute(sql`
        update vencimento_papel set substituido_em = clock_timestamp(), atualizado_em = clock_timestamp()
         where id = ${travado.id}::uuid`);
      await this.anotar(tx, user, travado.id, 'renovou', { venceEm, novo: novo.id });
      await this.anotar(tx, user, novo.id, 'renovou', { venceEm, anterior: travado.id, comArquivo: !!arq });
      if (junto) await junto.dentro(tx, novo.id, travado.loja);
      return novo.id as string;
    });
    await this.auditar(user, p.unidadeId, 'vencimento.renovar', novoId, { anterior: p.id, venceEm, comArquivo: !!arq }, p.tipo);
    return { id: novoId, anterior: p.id, venceEm, diaSeguro: diaSeguro(venceEm, junto?.folgaDias ?? p.folgaDias) };
  }

  /**
   * "Abrir pedido de manutenção" (só nos papéis de segurança: extintor, coifa, gás, bombeiros). O pedido é o de Operação ›
   * Manutenção (`PedidoManutencaoService.criar`, o mesmo da tela), ligado ao papel. A vez se reserva numa gravação
   * condicional ANTES de criar (V151): dois toques não abrem dois pedidos.
   */
  async pedirManutencao(user: AuthUser, unidade: string | null, id: string) {
    const p = await this.papelVisivel(user, unidade, id);
    if (p.categoria !== 'seguranca') throw erro('O pedido de manutenção vale para os papéis de segurança.', 'VENCIMENTO_SEM_MANUTENCAO');
    if (p.substituidoEm || p.situacao !== 'guardado') throw new ConflictException({ message: 'Este papel não está esperando renovação.', code: 'VENCIMENTO_SEM_PRAZO' });
    if (!this.manutencao) throw new ConflictException({ message: 'O pedido de manutenção não está disponível agora.', code: 'VENCIMENTO_SEM_MANUTENCAO' });
    if (p.manutencaoId) return { id: p.id, jaAberto: true };
    const marca = '00000000-0000-4000-8000-000000000000';
    const reservou = linhas(
      await this.db.execute(sql`
        update vencimento_papel set manutencao_id = ${marca}::uuid
         where id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid and manutencao_id is null returning id`),
    );
    if (!reservou.length) return { id: p.id, jaAberto: true };
    try {
      const seguro = diaSeguro(p.venceEm, p.folgaDias);
      const descricao = p.venceEm
        ? `Renovar o papel "${p.nome}" (Vencimentos). Vence em ${dataNaTela(p.venceEm)}; último dia seguro: ${dataNaTela(seguro!)}.`
        : `Renovar o papel "${p.nome}" (Vencimentos).`;
      const pedido: any = await this.manutencao.criar(
        user.tenantId,
        idDoAutor(user),
        { titulo: `Renovar: ${p.nome}`.slice(0, 120), descricao, prioridade: p.venceEm && seguro! < p.loja.hoje ? 'alta' : 'normal' },
        p.unidadeId,
      );
      await this.db.transaction(async (tx: any) => {
        await tx.execute(sql`update vencimento_papel set manutencao_id = ${pedido.id}::uuid where id = ${p.id}::uuid and manutencao_id = ${marca}::uuid`);
        await this.anotar(tx, user, p.id, 'pediu_manutencao', { pedido: pedido.id });
      });
      return { id: p.id, jaAberto: false, pedidoId: pedido.id };
    } catch (e) {
      // Não abriu: a vez volta (o próximo toque tenta de novo).
      await this.db.execute(sql`update vencimento_papel set manutencao_id = null where id = ${p.id}::uuid and manutencao_id = ${marca}::uuid`).catch(() => {});
      throw e;
    }
  }

  /**
   * Apagar o papel (VD-7: a loja pode apagar antes dos 5 anos). Só o presidente apaga um papel guardado ou do histórico; o
   * arquivo sai na hora (os bytes viram `null`), a linha fica marcada para a trilha até a retenção.
   */
  async apagar(user: AuthUser, unidade: string | null, id: string) {
    if (user.categoria !== 'presidente')
      throw new ForbiddenException({ message: 'Só o presidente apaga um papel guardado.', code: 'VENCIMENTO_SO_PRESIDENTE' });
    const p = await this.papelVisivel(user, unidade, id);
    const { contrato } = await this.aditivoDoPapel(user, p.id);
    await this.db.transaction(async (tx: any) => {
      const r = linhas(
        await tx.execute(sql`
          update vencimento_papel set apagado_em = clock_timestamp(), apagado_por = ${idDoAutor(user)}::uuid,
                 arquivo = null, arquivo_nome = null, arquivo_mime = null, arquivo_bytes = null, arquivo_sha256 = null,
                 atualizado_em = clock_timestamp()
           where id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid and apagado_em is null returning id`),
      );
      if (!r.length) return;
      await this.anotar(tx, user, p.id, 'apagou', {});
      if (p.tipo === 'auto_infracao') await oPapelSaiu(tx, user, p.id);
      if (contrato) await this.anotar(tx, user, contrato, 'perdeu_aditivo', { aditivo: p.nome });
    });
    await this.auditar(user, p.unidadeId, 'vencimento.apagar', p.id, { tipo: p.tipo });
    return { id: p.id, apagado: true };
  }

  /** "Ver o arquivo": os bytes do papel (ou de um do histórico), e a abertura fica anotada na trilha. */
  async arquivo(user: AuthUser, unidade: string | null, id: string): Promise<{ bytes: Buffer; nome: string; mime: string }> {
    const p = await this.papelVisivel(user, unidade, id);
    const [a] = linhas(
      await this.db.execute(sql`
        select arquivo, arquivo_nome as nome, arquivo_mime as mime from vencimento_papel
         where id = ${p.id}::uuid and tenant_id = ${user.tenantId}::uuid and arquivo is not null`),
    );
    if (!a?.arquivo) throw new NotFoundException({ message: 'Este papel não tem arquivo guardado.', code: 'VENCIMENTO_SEM_ARQUIVO' });
    await this.db.transaction(async (tx: any) => this.anotar(tx, user, p.id, 'abriu_arquivo', {}));
    const bytes = Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo);
    return { bytes, nome: String(a.nome ?? 'papel'), mime: String(a.mime ?? 'application/octet-stream') };
  }

  // ───────────────────────────── "O que esta loja precisa ter" ─────────────────────────────

  async precisa(user: AuthUser, unidade: string | null, q: any = {}) {
    const loja = await this.lojaDaEscrita(user, unidade, idOpcional(q?.unidadeId, 'Loja'));
    const lidas = linhas(
      await this.db.execute(sql`
        select p.tipo, p.situacao, p.id::text as id from vencimento_papel p
         where p.tenant_id = ${user.tenantId}::uuid and p.unidade_id = ${loja.id}::uuid
           and p.apagado_em is null and p.substituido_em is null ${sqlQuemVe(user)}`),
    );
    const estado = (tipo: string) => {
      const doTipo = lidas.filter((l) => l.tipo === tipo);
      if (doTipo.some((l) => l.situacao === 'guardado')) return 'guardado';
      return doTipo.find((l) => l.situacao === 'faltando' || l.situacao === 'nao_se_aplica')?.situacao ?? null;
    };
    const regras = await this.regrasDasLojas(user, [loja]);
    return {
      loja: { id: loja.id, nome: loja.nome, cidade: regras.cidade(loja.id) },
      // Sem a cidade, nenhuma regra: a tela diz onde preencher, em vez de repetir o motivo em cada linha.
      semCidade: regras.semCidade(loja.id),
      itens: TIPOS_QUE_A_LOJA_PRECISA.map((t) => ({ tipo: t.tipo, nome: t.precisa!, estado: estado(t.tipo), ...regras.de(loja, t.tipo) })),
    };
  }

  /** Marca um tipo: "Preciso ter" (vira Faltando), "Não se aplica" (sai da conta) ou nenhuma (`marca: null`). */
  async marcarPrecisa(user: AuthUser, unidade: string | null, dtoCru: any) {
    const dto = soOsCampos(dtoCru, CAMPOS_DO_PRECISA);
    const t = tipoDePapel(dto.tipo);
    if (!t || !t.precisa) throw erro('Escolha um papel da lista.', 'VENCIMENTO_TIPO_INVALIDO');
    const marca = dto.marca === null ? null : dto.marca;
    if (marca !== null && marca !== 'faltando' && marca !== 'nao_se_aplica') throw erro('Escolha "Preciso ter" ou "Não se aplica".', 'VENCIMENTO_INVALIDO');
    const loja = await this.lojaDaEscrita(user, unidade, idOpcional(dto.unidadeId, 'Loja'));
    // Lida antes da transação (V136): a folga do papel que falta já nasce com a sugestão da cidade.
    const folga = await this.folgaSugerida(user, loja, t.tipo);
    const r = await this.db.transaction(async (tx: any) => {
      // A trava da loja neste tipo: a marca e o papel guardado não se cruzam.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`vencimento:${loja.id}:${t.tipo}`}))`);
      const [guardado] = linhas(
        await tx.execute(sql`
          select 1 from vencimento_papel where tenant_id = ${user.tenantId}::uuid and unidade_id = ${loja.id}::uuid and tipo = ${t.tipo}
             and situacao = 'guardado' and apagado_em is null and substituido_em is null limit 1`),
      );
      if (guardado) throw new ConflictException({ message: 'Esta loja já tem este papel guardado.', code: 'VENCIMENTO_JA_GUARDADO' });
      if (marca === null) {
        const tirados = linhas(
          await tx.execute(sql`
            update vencimento_papel set apagado_em = clock_timestamp(), apagado_por = ${idDoAutor(user)}::uuid, atualizado_em = clock_timestamp()
             where tenant_id = ${user.tenantId}::uuid and unidade_id = ${loja.id}::uuid and tipo = ${t.tipo}
               and situacao in ('faltando', 'nao_se_aplica') and apagado_em is null and substituido_em is null
            returning id::text as id`),
        );
        return { id: tirados[0]?.id ?? null, estado: null as string | null };
      }
      const [l] = linhas(
        await tx.execute(sql`
          insert into vencimento_papel (tenant_id, unidade_id, tipo, categoria, nome, folga_dias, quem_abre, situacao, criado_por, criado_por_nome)
          values (${user.tenantId}::uuid, ${loja.id}::uuid, ${t.tipo}, ${t.categoria}, ${t.nome}, ${folga},
                  ${ehReservada(t.categoria) ? 'presidente' : 'loja'}, ${marca}, ${idDoAutor(user)}::uuid, ${nomeDoAutor(user)})
          on conflict (tenant_id, unidade_id, tipo)
            where situacao in ('faltando', 'nao_se_aplica') and apagado_em is null and substituido_em is null
          do update set situacao = excluded.situacao, atualizado_em = clock_timestamp()
          returning id::text as id`),
      );
      await this.anotar(tx, user, l.id, marca === 'faltando' ? 'precisa_ter' : 'nao_se_aplica', {});
      return { id: l.id as string, estado: marca as string | null };
    });
    await this.auditar(user, loja.id, 'vencimento.precisa', r.id, { tipo: t.tipo, marca });
    return { tipo: t.tipo, estado: r.estado, id: r.id };
  }

  // ───────────────────────────── a retenção (VD-7) ─────────────────────────────

  // ONDE RODA: só na nuvem (as tabelas são @cloud-only, mig 602). Uma vez por dia, de madrugada.
  @Cron('0 40 3 * * *', { timeZone: 'America/Sao_Paulo' })
  async rodarRetencao(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      const n = await this.reter();
      if (n) this.log.log(`Vencimentos: ${n} papéis com mais de ${RETENCAO_ANOS} anos no histórico saíram.`);
    } catch (e: any) {
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return;
      this.log.error(`A retenção dos vencimentos falhou: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }

  /**
   * VD-7: o papel que saiu de uso (renovado ou apagado) há mais de 5 anos sai do banco, com a trilha. Em lotes de 500 (o
   * histórico de várias empresas não trava a tabela). `soDaEmpresa` é só do teste (V32).
   */
  async reter(soDaEmpresa?: string): Promise<number> {
    if (ehServidorLocal()) return 0;
    let total = 0;
    for (let i = 0; i < 20; i++) {
      const r = linhas(
        await this.db.execute(sql`
          delete from vencimento_papel where id in (
            select id from vencimento_papel
             where coalesce(substituido_em, apagado_em) < now() - make_interval(years => ${RETENCAO_ANOS}::int)
               ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}
             order by coalesce(substituido_em, apagado_em), id
             limit 500)
          returning id`),
      );
      total += r.length;
      if (r.length < 500) break;
    }
    return total;
  }

  // ───────────────────────────── a trilha e a auditoria ─────────────────────────────

  async anotar(tx: any, user: AuthUser, papelId: string, acao: AcaoDaTrilha, detalhe: Record<string, unknown>) {
    await tx.execute(sql`
      insert into vencimento_evento (tenant_id, papel_id, acao, quem_id, quem_nome, perfil, detalhe)
      values (${user.tenantId}::uuid, ${papelId}::uuid, ${acao}, ${idDoAutor(user)}::uuid, ${nomeDoAutor(user)},
              ${user.categoria ?? null}, ${JSON.stringify(detalhe)}::jsonb)`);
  }

  /** `tipo`: o do papel, quando o detalhe não diz. O que fala de um auto a gerência não lê na trilha (com a Fiscalização ligada). */
  async auditar(user: AuthUser, unidadeId: string | null, acao: string, entidadeId: string | null, detalhe: Record<string, unknown>, tipo: unknown = detalhe.tipo) {
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      unidadeId,
      atorId: idDoAutor(user),
      atorPerfil: user.categoria,
      tipo: 'gestao',
      acao: acaoDoPapelDeFiscal(acao, tipo),
      entidadeTipo: 'vencimento_papel',
      entidadeId,
      detalhe,
      // V2: o que a conversa do Mister fez fica com a origem dela (o `porOnde` que o Mister põe na pessoa).
      origem: (user as AuthUser & { porOnde?: 'web' | 'whatsapp' }).porOnde ?? 'web',
    });
  }
}

/** O instante como ISO em UTC lido no próprio SQL (LIC-378: no `db.execute` a data chega como texto da sessão). */
export function instante(col: string) {
  return sql.raw(`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);
}

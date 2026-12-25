import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { foraDaEmpresa } from '../../db/pool-com-empresa';
import { cnpjLimpo, cnpjValido } from '../../common/cnpj';
import { hojeISO, somarDias } from '../../common/data';
import { ehDia } from '../../common/regras-escala';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { recalcularAdmissao, registrarEventoDaAdmissao } from '../admissao/comum/itens-da-admissao';
import {
  DadosDaAdmissaoNoEsocial,
  faltasDoEvento,
  itensDoRegistro,
  lerDadosDaAdmissao,
  resumoDoRegistro,
  textoParaAContabilidade,
} from './esocial-dados';
import { EnvioNaTela, envioNaTela, EsocialEnvioService } from './esocial-envio.service';
import { traduzirOcorrencias } from './esocial-ocorrencias';
import { FORMA_DO_RECIBO } from './esocial-soap';
import { EVENTOS, Evento, NOME_DO_EVENTO } from './esocial-xml';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O REGISTRO NO eSOCIAL PELA LOJA (frente 2 da contratação, mig 585; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "eSocial"): a parte da gaveta da admissão (o que falta, o resumo, enviar, consultar, lançar o recibo, baixar os dados
// para a contabilidade) e o grupo "eSocial" dos ajustes da empresa. O envio e a consulta moram no `EsocialEnvioService`.
//
// Quem: presidente e gerente com a permissão `admissoes` e o módulo `contratacao` (as rotas); nos ajustes, só o PRESIDENTE
// muda. Dado sensível: a tela recebe o CPF mascarado e nada mais da pessoa; o arquivo para a contabilidade leva o que ela
// precisa e a auditoria diz só que foi baixado. Toda entrada é conferida campo a campo (V158).

export interface QuemPede {
  colaboradorId: string;
  tenantId: string;
  categoria: string;
  nome?: string | null;
}

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Só os campos esperados (V158): qualquer outro → 400 com o nome. */
function soOsCampos(dto: any, permitidos: string[]): Record<string, any> {
  if (dto === null || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Corpo inválido.');
  const sobra = Object.keys(dto).filter((k) => !permitidos.includes(k));
  if (sobra.length) throw new BadRequestException(`Campo não aceito: ${sobra.join(', ')}.`);
  return dto;
}

/** Os ajustes do eSocial só o presidente muda: a rota já confere (`@Roles('presidente')`); o serviço confere de novo. */
function soPresidente(user: QuemPede) {
  if (user.categoria !== 'presidente') throw new ForbiddenException('Só o presidente muda os ajustes do eSocial.');
}

function eventoDoCorpo(v: unknown): Evento {
  if (typeof v !== 'string' || !(EVENTOS as readonly string[]).includes(v))
    throw new BadRequestException('Informe "evento": "S-2190" (o registro preliminar) ou "S-2200" (a admissão).');
  return v as Evento;
}

@Injectable()
export class EsocialService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly envio: EsocialEnvioService,
  ) {}

  private async dados(user: QuemPede, admissaoId: string, unidade: string | null): Promise<DadosDaAdmissaoNoEsocial> {
    if (!UUID.test(String(admissaoId))) throw new NotFoundException('Admissão não encontrada.');
    const d = await lerDadosDaAdmissao(this.db, user.tenantId, admissaoId, unidade);
    if (!d) throw new NotFoundException('Admissão não encontrada.');
    return d;
  }

  /** O registro no eSocial de uma admissão: o que falta, o resumo e os envios (só os da produção). */
  async daAdmissao(user: QuemPede, admissaoId: string, unidade: string | null) {
    const d = await this.dados(user, admissaoId, unidade);
    const r = await this.db.execute(sql`
      select * from esocial_envio
       where admissao_id = ${d.admissaoId}::uuid and tenant_id = ${user.tenantId}::uuid and ambiente = 'producao'
       order by created_at desc, id desc
       limit 20`);
    const ctx = { nome: d.primeiroNome, loja: d.lojaNome };
    const envios = linhas(r).map((x) => {
      const e = envioNaTela(x);
      const precisaTraduzir = e.situacao === 'recusado';
      return { ...e, traducao: precisaTraduzir ? traduzirOcorrencias(e.ocorrencias, ctx) : null };
    });
    const s2190 = faltasDoEvento(d, 'S-2190');
    const s2200 = faltasDoEvento(d, 'S-2200');
    return {
      envioLigado: d.envioLigado,
      situacaoDaAdmissao: d.situacaoDaAdmissao,
      vinculo: d.vinculo,
      primeiroNome: d.primeiroNome,
      lojaNome: d.lojaNome,
      oQueFalta: s2200,
      oQueFaltaPorEvento: { 'S-2190': s2190, 'S-2200': s2200 },
      itens: itensDoRegistro(d),
      matricula: d.matricula,
      dataInicio: d.dataInicio,
      envios,
      resumo: resumoDoRegistro(d),
    };
  }

  /** A contabilidade informa a matrícula e a data de início ("Informar a matrícula"). */
  async gravarDados(user: QuemPede, admissaoId: string, unidade: string | null, dto: any) {
    const c = soOsCampos(dto, ['matricula', 'dataInicio']);
    const mudar: { matricula?: string; dataInicio?: string } = {};
    if (c.matricula !== undefined) {
      const m = typeof c.matricula === 'string' ? c.matricula.trim() : '';
      // eslint-disable-next-line no-control-regex
      if (!m || m.length > 30 || /[\u0000-\u001F\u007F]/.test(m))
        throw new BadRequestException('A matrícula tem de 1 a 30 caracteres.');
      mudar.matricula = m;
    }
    if (c.dataInicio !== undefined) {
      const hoje = hojeISO();
      if (!ehDia(c.dataInicio)) throw new BadRequestException('Informe a data de início (AAAA-MM-DD).');
      if (c.dataInicio < somarDias(hoje, -30) || c.dataInicio > somarDias(hoje, 365))
        throw new BadRequestException('A data de início fica entre 30 dias atrás e um ano à frente.');
      mudar.dataInicio = c.dataInicio;
    }
    if (!Object.keys(mudar).length) throw new BadRequestException('Informe a matrícula ou a data de início.');
    const d = await this.dados(user, admissaoId, unidade);
    if (d.situacaoDaAdmissao === 'encerrada') throw new ConflictException('A admissão foi encerrada.');
    await this.db.transaction(async (tx: any) => {
      // A matrícula é única entre as admissões vivas da empresa: a trava da empresa serializa quem grava ao mesmo tempo.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`esocial-matricula:${user.tenantId}`}))`);
      await tx.execute(sql`select 1 from admissao where id = ${d.admissaoId}::uuid and tenant_id = ${user.tenantId}::uuid for update`);
      const enviado = linhas(
        await tx.execute(sql`
          select 1 from esocial_envio
           where admissao_id = ${d.admissaoId}::uuid and tenant_id = ${user.tenantId}::uuid and ambiente = 'producao'
             and situacao in ('enviando', 'a_confirmar', 'aceito')
           limit 1`),
      ).length;
      if (enviado)
        throw new ConflictException({
          code: 'ESOCIAL_JA_ENVIADO',
          message: 'O registro já foi enviado ao eSocial: a matrícula e a data de início só mudam por uma correção, com a contabilidade.',
        });
      // O contrato CLT montado (versão 3) escreve as datas da experiência a partir da data de início: mudar a data deixaria o
      // contrato dizendo outra coisa. Antes de assinar, cancela-se o envelope; assinado, só por termo aditivo.
      if (mudar.dataInicio) {
        const [env] = linhas(
          await tx.execute(sql`
            select situacao, conteudo -> 'experiencia' ->> 'inicio' as inicio from contrato_envelope
             where admissao_id = ${d.admissaoId}::uuid and tenant_id = ${user.tenantId}::uuid and tipo = 'admissao'
               and situacao not in ('cancelado', 'vencido')
             limit 1`),
        );
        if (env?.inicio && env.inicio !== mudar.dataInicio) {
          const dia = `${String(env.inicio).slice(8, 10)}/${String(env.inicio).slice(5, 7)}/${String(env.inicio).slice(0, 4)}`;
          throw new ConflictException({
            code: 'ESOCIAL_CONTRATO_COM_OUTRA_DATA',
            message:
              env.situacao === 'assinado' || env.situacao === 'anexado'
                ? `O contrato assinado conta a experiência de ${dia}: a data de início só muda por termo aditivo, com a contabilidade.`
                : `O contrato montado conta a experiência de ${dia}. Em "Contrato assinado", toque "Abrir o contrato" e "Cancelar o envelope"; mude a data depois, e o contrato novo sai com ela.`,
          });
        }
      }
      if (mudar.matricula) {
        const repetida = linhas(
          await tx.execute(sql`
            select 1 from admissao
             where tenant_id = ${user.tenantId}::uuid and id <> ${d.admissaoId}::uuid and situacao <> 'encerrada'
               and matricula = ${mudar.matricula}
             limit 1`),
        ).length;
        if (repetida) throw new ConflictException({ code: 'MATRICULA_REPETIDA', message: `A matrícula ${mudar.matricula} já é de outra admissão desta empresa.` });
      }
      await tx.execute(sql`
        update admissao
           set matricula = ${mudar.matricula !== undefined ? sql`${mudar.matricula}` : sql`matricula`},
               data_inicio = ${mudar.dataInicio !== undefined ? sql`${mudar.dataInicio}::date` : sql`data_inicio`}
         where id = ${d.admissaoId}::uuid and tenant_id = ${user.tenantId}::uuid`);
      const campos = [mudar.matricula !== undefined && 'a matrícula', mudar.dataInicio !== undefined && 'a data de início'].filter(Boolean);
      await registrarEventoDaAdmissao(tx, user.tenantId, d.admissaoId, 'esocial_dados', `Informada ${campos.join(' e ')} para o eSocial`, {
        id: user.colaboradorId,
        nome: user.nome ?? null,
      });
      await this.auditoria.registrarNaTransacao(tx, {
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'esocial',
        acao: 'dados_informados',
        unidadeId: d.unidadeId,
        entidadeTipo: 'admissao',
        entidadeId: d.admissaoId,
        origem: 'web',
        detalhe: { campos: Object.keys(mudar) },
      });
    });
    return this.daAdmissao(user, admissaoId, unidade);
  }

  /** "Conferir e enviar" → "Enviar ao eSocial": só com o envio ligado, o que falta vazio e a caixa "Conferi" marcada. */
  async enviar(user: QuemPede, admissaoId: string, unidade: string | null, dto: any) {
    const c = soOsCampos(dto, ['evento', 'conferi']);
    const evento = eventoDoCorpo(c.evento);
    if (c.conferi !== true)
      throw new BadRequestException('Marque "Conferi os dados com o documento e com o contrato" antes de enviar.');
    if (!UUID.test(String(admissaoId))) throw new NotFoundException('Admissão não encontrada.');
    await this.envio.enviar({
      tenantId: user.tenantId,
      admissaoId,
      unidade,
      evento,
      ambiente: 'producao',
      ator: { id: user.colaboradorId, nome: user.nome ?? 'Equipe da loja' },
      exigirLigado: true,
      auditar: (tx, envioId) =>
        this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          atorId: user.colaboradorId,
          atorPerfil: user.categoria,
          tipo: 'esocial',
          acao: 'enviado',
          entidadeTipo: 'admissao',
          entidadeId: admissaoId,
          origem: 'web',
          detalhe: { evento, envioId },
        }),
    });
    return this.daAdmissao(user, admissaoId, unidade);
  }

  /** "Consultar agora": a consulta do envio a confirmar desta admissão (no máximo uma a cada 30 s). */
  async consultar(user: QuemPede, admissaoId: string, unidade: string | null) {
    const d = await this.dados(user, admissaoId, unidade);
    const r = linhas(
      await this.db.execute(sql`
        select id from esocial_envio
         where admissao_id = ${d.admissaoId}::uuid and tenant_id = ${user.tenantId}::uuid and ambiente = 'producao'
           and situacao = 'a_confirmar' and lote_protocolo is not null
         order by created_at desc limit 1`),
    )[0];
    if (r) await this.envio.consultarPendentes({ tenantId: user.tenantId, envioId: String(r.id) });
    return this.daAdmissao(user, admissaoId, unidade);
  }

  /**
   * "Lançar o recibo": o número que a contabilidade mandou (ela enviou). Grava `origem='contabilidade'`, `aceito`, com quem
   * conferiu. Recusa com um envio do Regem esperando a resposta. A repetição igual devolve o gravado; outro número → 409.
   */
  async lancarRecibo(user: QuemPede, admissaoId: string, unidade: string | null, dto: any) {
    const c = soOsCampos(dto, ['evento', 'recibo']);
    const evento = eventoDoCorpo(c.evento);
    const recibo = typeof c.recibo === 'string' ? c.recibo.trim() : '';
    if (!FORMA_DO_RECIBO.test(recibo))
      throw new BadRequestException(
        'O número do recibo do eSocial tem 23 caracteres, na forma 1.1.0000000000000000000. Confira com o recibo da contabilidade.',
      );
    const d = await this.dados(user, admissaoId, unidade);
    if (d.situacaoDaAdmissao === 'encerrada') throw new ConflictException('A admissão foi encerrada.');
    const nome = user.nome ?? 'Equipe da loja';
    try {
      await this.db.transaction(async (tx: any) => {
        await tx.execute(sql`select 1 from admissao where id = ${d.admissaoId}::uuid and tenant_id = ${user.tenantId}::uuid for update`);
        const vivos = linhas(
          await tx.execute(sql`
            select situacao, recibo from esocial_envio
             where admissao_id = ${d.admissaoId}::uuid and tenant_id = ${user.tenantId}::uuid and ambiente = 'producao'
               and evento = ${evento} and situacao in ('enviando', 'a_confirmar', 'aceito')`),
        );
        const aceito = vivos.find((v) => v.situacao === 'aceito');
        if (aceito) {
          if (aceito.recibo === recibo) return; // a repetição: o gravado vale
          throw new ConflictException({
            code: 'RECIBO_JA_LANCADO',
            message: `${primeiraMaiuscula(NOME_DO_EVENTO[evento])} já tem o recibo ${aceito.recibo}. Se ele está errado, a correção é com a contabilidade.`,
          });
        }
        if (vivos.length)
          throw new ConflictException({
            code: 'ESOCIAL_EM_ANDAMENTO',
            message: 'O Regem enviou este registro e espera a resposta do eSocial. Lance o recibo só se o envio for recusado.',
          });
        await tx.execute(sql`
          insert into esocial_envio (tenant_id, unidade_id, admissao_id, colaborador_id, evento, origem, ambiente, situacao, recibo,
                                     conferido_por, conferido_por_nome, conferido_em, respondido_em)
          values (${user.tenantId}::uuid, ${d.unidadeId}::uuid, ${d.admissaoId}::uuid, ${d.colaboradorId}::uuid, ${evento},
                  'contabilidade', 'producao', 'aceito', ${recibo}, ${user.colaboradorId}::uuid, ${nome.slice(0, 120)},
                  clock_timestamp(), clock_timestamp())`);
        await registrarEventoDaAdmissao(
          tx,
          user.tenantId,
          d.admissaoId,
          'esocial_recibo',
          `Recibo ${evento === 'S-2200' ? 'da admissão (S-2200)' : 'do registro preliminar (S-2190)'} lançado (enviado pela contabilidade)`,
          { id: user.colaboradorId, nome },
        );
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: user.tenantId,
          atorId: user.colaboradorId,
          atorPerfil: user.categoria,
          tipo: 'esocial',
          acao: 'recibo_lancado',
          unidadeId: d.unidadeId,
          entidadeTipo: 'admissao',
          entidadeId: d.admissaoId,
          origem: 'web',
          detalhe: { evento },
        });
        if (evento === 'S-2200') await recalcularAdmissao(tx, user.tenantId, d.admissaoId);
      });
    } catch (e: any) {
      // Duas abas lançando ao mesmo tempo: o índice `uq_esocial_envio_aceito` deixa um; o outro relê e compara.
      if ((e?.code ?? e?.cause?.code) !== '23505') throw e;
      const ja = linhas(
        await this.db.execute(sql`
          select recibo from esocial_envio
           where admissao_id = ${d.admissaoId}::uuid and tenant_id = ${user.tenantId}::uuid and ambiente = 'producao'
             and evento = ${evento} and situacao = 'aceito'`),
      )[0];
      if (!ja || ja.recibo !== recibo)
        throw new ConflictException({ code: 'RECIBO_JA_LANCADO', message: `${primeiraMaiuscula(NOME_DO_EVENTO[evento])} já tem outro recibo.` });
    }
    return this.daAdmissao(user, admissaoId, unidade);
  }

  /** "Baixar os dados para a contabilidade": o arquivo de texto (com o CPF inteiro), auditado sem os valores. */
  async paraAContabilidade(user: QuemPede, admissaoId: string, unidade: string | null): Promise<{ nome: string; texto: string }> {
    const d = await this.dados(user, admissaoId, unidade);
    // A auditoria ANTES de entregar e numa transação própria: sem a linha da trilha, o arquivo não sai.
    await this.db.transaction((tx: any) =>
      this.auditoria.registrarNaTransacao(tx, {
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'esocial',
        acao: 'dados_baixados',
        unidadeId: d.unidadeId,
        entidadeTipo: 'admissao',
        entidadeId: d.admissaoId,
        origem: 'web',
        detalhe: { arquivo: 'dados para a contabilidade' },
      }),
    );
    const base = (d.primeiroNome || 'pessoa')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .toLowerCase();
    return { nome: `esocial-${base}-${hojeISO()}.txt`, texto: textoParaAContabilidade(d) };
  }

  // ── Ajustes da empresa ───────────────────────────────────────────────────────────────────────────────────────────────
  async ajustes(user: QuemPede, conn: any = this.db) {
    const t = user.tenantId;
    const emp = linhas(
      await conn.execute(sql`
        select e.*, cl.nome as ligado_por_nome, ci.nome as informada_por_nome, cd.nome as dados_por_nome
          from esocial_empresa e
          left join colaborador cl on cl.id = e.ligado_por and cl.tenant_id = e.tenant_id
          left join colaborador ci on ci.id = e.procuracao_informada_por and ci.tenant_id = e.tenant_id
          left join colaborador cd on cd.id = e.dados_informados_por and cd.tenant_id = e.tenant_id
         where e.tenant_id = ${t}::uuid`),
    )[0];
    const lojas = linhas(
      await conn.execute(sql`
        select u.id, u.nome, est.cnpj
          from unidade u
          left join esocial_estabelecimento est on est.unidade_id = u.id and est.tenant_id = u.tenant_id
         where u.tenant_id = ${t}::uuid and u.deleted_at is null
         order by u.nome, u.id`),
    ).map((x) => ({ unidadeId: String(x.id), nome: String(x.nome), cnpj: x.cnpj ?? null }));
    const funcoes = linhas(
      await conn.execute(sql`
        select f.id, f.nome, ef.cbo, ef.nome_cargo,
               exists (select 1 from admissao a where a.tenant_id = f.tenant_id and a.funcao_id = f.id
                        and a.situacao <> 'encerrada') as em_admissao
          from funcao f
          left join esocial_funcao ef on ef.funcao_id = f.id and ef.tenant_id = f.tenant_id
         where f.tenant_id = ${t}::uuid and f.deleted_at is null
         order by f.nome, f.id`),
    ).map((x) => ({
      funcaoId: String(x.id),
      nome: String(x.nome),
      cbo: x.cbo ?? null,
      nomeCargo: x.nome_cargo ?? null,
      emAdmissao: x.em_admissao === true,
    }));
    const cert = linhas(await foraDaEmpresa<any, any>(this.db, conn, (c) => c.execute(sql`select cnpj from esocial_certificado_dms where id = 1`)))[0];
    const faltamDados: string[] = [];
    if (!emp?.cnpj_sindicato) faltamDados.push('o CNPJ do sindicato');
    const lojasSem = lojas.filter((l) => !l.cnpj);
    if (lojasSem.length) faltamDados.push(lojasSem.length === 1 ? `o CNPJ da loja ${lojasSem[0].nome}` : `o CNPJ de ${lojasSem.length} lojas`);
    const funcoesQuePedem = funcoes.filter((f) => f.emAdmissao);
    const funcoesSem = (funcoesQuePedem.length ? funcoesQuePedem : []).filter((f) => !f.cbo || !f.nomeCargo);
    if (funcoesSem.length) faltamDados.push(`o cargo e o CBO de ${funcoesSem.length === 1 ? funcoesSem[0].nome : `${funcoesSem.length} funções`}`);
    if (!funcoesQuePedem.length && !funcoes.some((f) => f.cbo && f.nomeCargo)) faltamDados.push('o cargo e o CBO de cada função');
    const informados = [
      emp?.cnpj_sindicato && 'o CNPJ do sindicato',
      lojas.some((l) => l.cnpj) && 'o CNPJ das lojas',
      funcoes.some((f) => f.cbo) && 'o cargo e o CBO das funções',
    ].filter(Boolean) as string[];
    const dadosProntos = !faltamDados.length;
    const procuracao = emp?.procuracao_conferida_em ? 'conferida' : emp?.procuracao_informada_em ? 'informada' : 'falta';
    const teste = emp?.teste_restrita_em ? 'pronto' : 'esperando';
    const oQueFaltaParaLigar = [
      procuracao !== 'conferida' && (procuracao === 'informada' ? 'a DMS conferir a procuração' : 'a procuração no e-CAC'),
      !dadosProntos && 'os dados da contabilidade',
      teste !== 'pronto' && 'o teste na produção restrita',
    ].filter(Boolean) as string[];
    return {
      envioLigado: emp?.envio_ligado === true,
      ligadoEm: iso(emp?.ligado_em),
      ligadoPorNome: emp?.ligado_por_nome ?? null,
      procuracao: {
        estado: procuracao,
        informadaEm: iso(emp?.procuracao_informada_em),
        informadaPorNome: emp?.informada_por_nome ?? null,
        conferidaEm: iso(emp?.procuracao_conferida_em),
      },
      dados: {
        pronto: dadosProntos,
        informadosEm: iso(emp?.dados_informados_em),
        informados,
        faltam: faltamDados,
        cnpjSindicato: emp?.cnpj_sindicato ?? null,
        lojas,
        funcoes,
      },
      teste: { estado: teste, em: iso(emp?.teste_restrita_em) },
      podeLigar: !oQueFaltaParaLigar.length,
      oQueFaltaParaLigar,
      cnpjDaDms: cert?.cnpj ?? null,
      podeMudar: user.categoria === 'presidente',
    };
  }

  /** Só o presidente (a rota confere): os dados da contabilidade e o liga/desliga. Tudo numa transação. */
  async gravarAjustes(user: QuemPede, dto: any) {
    soPresidente(user);
    const c = soOsCampos(dto, ['cnpjSindicato', 'lojas', 'funcoes', 'envioLigado']);
    const t = user.tenantId;
    // 1. A forma de tudo, antes de ler ou gravar.
    let sindicato: string | null | undefined;
    if (c.cnpjSindicato !== undefined) {
      if (c.cnpjSindicato === null || c.cnpjSindicato === '') sindicato = null;
      else if (typeof c.cnpjSindicato !== 'string' || !cnpjValido(c.cnpjSindicato))
        throw new BadRequestException('O CNPJ do sindicato não confere (os dígitos). Confira com a contabilidade.');
      else sindicato = cnpjLimpo(c.cnpjSindicato);
    }
    const lojas: Array<{ unidadeId: string; cnpj: string | null }> = [];
    if (c.lojas !== undefined) {
      if (!Array.isArray(c.lojas) || c.lojas.length > 200) throw new BadRequestException('"lojas" é uma lista (até 200).');
      for (const l of c.lojas) {
        soOsCampos(l, ['unidadeId', 'cnpj']);
        if (!UUID.test(String(l.unidadeId))) throw new BadRequestException('Loja inválida.');
        if (l.cnpj === null || l.cnpj === '') lojas.push({ unidadeId: l.unidadeId, cnpj: null });
        else if (typeof l.cnpj !== 'string' || !cnpjValido(l.cnpj))
          throw new BadRequestException('O CNPJ de uma loja não confere (os dígitos).');
        else lojas.push({ unidadeId: l.unidadeId, cnpj: cnpjLimpo(l.cnpj) });
      }
    }
    const funcoes: Array<{ funcaoId: string; cbo: string | null; nomeCargo: string | null }> = [];
    if (c.funcoes !== undefined) {
      if (!Array.isArray(c.funcoes) || c.funcoes.length > 500) throw new BadRequestException('"funcoes" é uma lista (até 500).');
      for (const f of c.funcoes) {
        soOsCampos(f, ['funcaoId', 'cbo', 'nomeCargo']);
        if (!UUID.test(String(f.funcaoId))) throw new BadRequestException('Função inválida.');
        const cbo = f.cbo === null || f.cbo === '' ? null : String(f.cbo).replace(/\D/g, '');
        const cargo = f.nomeCargo === null || f.nomeCargo === undefined ? null : String(f.nomeCargo).replace(/\s+/g, ' ').trim();
        if (cbo === null) funcoes.push({ funcaoId: f.funcaoId, cbo: null, nomeCargo: null });
        else if (!/^\d{6}$/.test(cbo)) throw new BadRequestException('O CBO tem 6 números (a tabela do Ministério do Trabalho).');
        else if (!cargo || cargo.length > 100) throw new BadRequestException('Informe o nome do cargo (até 100 letras) junto do CBO.');
        else funcoes.push({ funcaoId: f.funcaoId, cbo, nomeCargo: cargo });
      }
    }
    let ligar: boolean | undefined;
    if (c.envioLigado !== undefined) {
      if (c.envioLigado !== true && c.envioLigado !== false) throw new BadRequestException('Informe "envioLigado" (true ou false).');
      ligar = c.envioLigado;
    }
    // 2. As lojas e as funções são da empresa (V130).
    if (lojas.length) {
      const ids = [...new Set(lojas.map((l) => l.unidadeId))];
      const n = linhas(
        await this.db.execute(sql`
          select count(*)::int as n from unidade
           where tenant_id = ${t}::uuid and deleted_at is null and id = any(${`{${ids.join(',')}}`}::uuid[])`),
      )[0]?.n;
      if (Number(n) !== ids.length) throw new BadRequestException('Uma das lojas não é desta empresa.');
    }
    if (funcoes.length) {
      const ids = [...new Set(funcoes.map((f) => f.funcaoId))];
      const n = linhas(
        await this.db.execute(sql`
          select count(*)::int as n from funcao
           where tenant_id = ${t}::uuid and id = any(${`{${ids.join(',')}}`}::uuid[])`),
      )[0]?.n;
      if (Number(n) !== ids.length) throw new BadRequestException('Uma das funções não é desta empresa.');
    }
    const mexeuNosDados = sindicato !== undefined || lojas.length > 0 || funcoes.length > 0;
    // 3. A gravação.
    await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`insert into esocial_empresa (tenant_id) values (${t}::uuid) on conflict (tenant_id) do nothing`);
      await tx.execute(sql`select 1 from esocial_empresa where tenant_id = ${t}::uuid for update`);
      if (sindicato !== undefined)
        await tx.execute(sql`update esocial_empresa set cnpj_sindicato = ${sindicato} where tenant_id = ${t}::uuid`);
      for (const l of lojas) {
        if (l.cnpj === null)
          await tx.execute(sql`delete from esocial_estabelecimento where tenant_id = ${t}::uuid and unidade_id = ${l.unidadeId}::uuid`);
        else
          await tx.execute(sql`
            insert into esocial_estabelecimento (tenant_id, unidade_id, cnpj) values (${t}::uuid, ${l.unidadeId}::uuid, ${l.cnpj})
            on conflict (tenant_id, unidade_id) do update set cnpj = excluded.cnpj
             where esocial_estabelecimento.cnpj is distinct from excluded.cnpj`);
      }
      for (const f of funcoes) {
        if (f.cbo === null)
          await tx.execute(sql`delete from esocial_funcao where tenant_id = ${t}::uuid and funcao_id = ${f.funcaoId}::uuid`);
        else
          await tx.execute(sql`
            insert into esocial_funcao (tenant_id, funcao_id, cbo, nome_cargo) values (${t}::uuid, ${f.funcaoId}::uuid, ${f.cbo}, ${f.nomeCargo})
            on conflict (tenant_id, funcao_id) do update set cbo = excluded.cbo, nome_cargo = excluded.nome_cargo
             where (esocial_funcao.cbo, esocial_funcao.nome_cargo) is distinct from (excluded.cbo, excluded.nome_cargo)`);
      }
      if (mexeuNosDados)
        await tx.execute(sql`
          update esocial_empresa set dados_informados_em = clock_timestamp(), dados_informados_por = ${user.colaboradorId}::uuid
           where tenant_id = ${t}::uuid`);
      if (ligar !== undefined) {
        if (ligar) {
          // O estado DEPOIS da gravação acima (na mesma transação): a régua do "pode ligar" é a da tela (V74).
          const atual = await this.ajustes(user, tx);
          if (!atual.podeLigar)
            throw new BadRequestException({
              code: 'ESOCIAL_NAO_PODE_LIGAR',
              message: `Ainda não dá para ligar o envio: falta ${atual.oQueFaltaParaLigar.join(', ')}.`,
              oQueFalta: atual.oQueFaltaParaLigar,
            });
          await tx.execute(sql`
            update esocial_empresa set envio_ligado = true, ligado_em = clock_timestamp(), ligado_por = ${user.colaboradorId}::uuid
             where tenant_id = ${t}::uuid and not envio_ligado`);
        } else
          await tx.execute(sql`
            update esocial_empresa set envio_ligado = false, ligado_em = null, ligado_por = null
             where tenant_id = ${t}::uuid and envio_ligado`);
      }
      await this.auditoria.registrarNaTransacao(tx, {
        tenantId: t,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'esocial',
        acao: 'ajustes',
        origem: 'web',
        detalhe: {
          campos: [sindicato !== undefined && 'cnpjSindicato', lojas.length && 'lojas', funcoes.length && 'funcoes', ligar !== undefined && 'envioLigado'].filter(Boolean),
          ...(ligar !== undefined ? { envioLigado: ligar } : {}),
        },
      });
    });
    return this.ajustes(user);
  }

  /** "Já dei a procuração" (só o presidente): avisa a DMS, que confere e mostra o resultado. */
  async informarProcuracao(user: QuemPede) {
    soPresidente(user);
    const t = user.tenantId;
    await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`insert into esocial_empresa (tenant_id) values (${t}::uuid) on conflict (tenant_id) do nothing`);
      const u = linhas(
        await tx.execute(sql`
          update esocial_empresa
             set procuracao_informada_em = clock_timestamp(), procuracao_informada_por = ${user.colaboradorId}::uuid
           where tenant_id = ${t}::uuid and procuracao_conferida_em is null
          returning tenant_id`),
      );
      if (u.length)
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId: t,
          atorId: user.colaboradorId,
          atorPerfil: user.categoria,
          tipo: 'esocial',
          acao: 'procuracao_informada',
          origem: 'web',
          detalhe: {},
        });
    });
    return this.ajustes(user);
  }
}

export type RespostaDoEsocialDaAdmissao = Awaited<ReturnType<EsocialService['daAdmissao']>>;
export type { EnvioNaTela };

const primeiraMaiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

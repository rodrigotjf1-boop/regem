import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash, randomInt } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { cifrar } from '../../common/cifra-segredo';
import { ehServidorLocal } from '../../common/modo';
import { recalcularAdmissao, registrarEventoDaAdmissao } from '../admissao/comum/itens-da-admissao';
import { abrirCertificadoDaDms, CertificadoDaDmsAberto } from './certificado-da-dms';
import { assinarEventoEsocial } from './esocial-assinatura';
import { entradaDaMontagem, faltasDoEvento, lerDadosDaAdmissao } from './esocial-dados';
import { OCORRENCIA_DO_REGEM, ocorrenciaDoRegem } from './esocial-ocorrencias';
import {
  ACAO_CONSULTA,
  ACAO_ENVIO,
  ENDERECO,
  envelopeDaConsulta,
  envelopeDoEnvio,
  falhaSoap,
  lerRespostaDaConsulta,
  lerRespostaDoEnvio,
  montarLote,
  Ocorrencia,
} from './esocial-soap';
import { TransporteDoEsocial } from './esocial-transporte';
import { Ambiente, Evento, idDoEvento, montarEvento, NOME_DO_EVENTO } from './esocial-xml';
import { conferirNoXsd } from './esocial-xsd';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O ENVIO DO S-2190 E DO S-2200 AO eSOCIAL E A CONSULTA DO RESULTADO (frente 2 da contratação, mig 585; protótipo, aba
// "eSocial"). Serve a loja (`POST /admissoes/:id/esocial/enviar`, em produção) e o Console da DMS (o teste na produção
// restrita). Só NUVEM: o certificado da DMS e a conversa com o eSocial nunca passam pelo servidor da loja.
//
// A ORDEM do envio (cada passo recusa ANTES de gravar — V86):
//   1. lê a admissão (da empresa e da loja em uso) e confere o que falta (a mesma régua da tela — V74);
//   2. abre o certificado da DMS, monta o evento, confere no XSD (400 com o campo em linguagem de dono) e assina;
//   3. RESERVA a vez numa transação (a admissão travada; o índice `uq_esocial_envio_andamento` recusa o segundo — V151):
//      grava `enviando` com o evento assinado cifrado;
//   4. FORA da transação (V167), chama o eSocial com prazo total (V106);
//   5. grava o resultado só se a linha ainda está `enviando` (gravação condicional).
// Nunca reenvia sozinho: o "incerto" (o pedido saiu e a resposta não veio) fica `a_confirmar` e a rotina só CONSULTA.
//
// A CONSULTA (a rotina de cada minuto e o "Consultar agora"): reserva as linhas vencidas por `for update skip locked`
// (marca a próxima consulta antes de chamar — duas máquinas não consultam a mesma), chama fora da transação e grava:
//   101 (em processamento) → espera o tempo estimado (1 a 30 min) ou o recuo 1/2/5/10/30/60 min;
//   aceito → o recibo; S-2200 aceito em produção → `recalcularAdmissao` (a admissão pode ficar pronta); na restrita, o
//            teste da empresa (`teste_restrita_*`);
//   recusado → as ocorrências como vieram (o código e a frase oficial);
//   falha da consulta → continua `a_confirmar`, espaçada até 6 h.
// `a_confirmar` SEM protocolo (o envio incerto) não tem o que consultar: depois de 2 h vira `recusado` com a ocorrência do
// Regem `regem-sem-protocolo` ("peça à contabilidade para conferir"). `enviando` parado há 15 min (o processo caiu no meio)
// vira `a_confirmar` sem protocolo.

export interface AtorDoEnvio {
  /** O colaborador que conferiu (loja) ou nulo (Console da DMS). */
  id: string | null;
  nome: string;
}

export interface EnvioNaTela {
  id: string;
  evento: Evento;
  origem: 'regem' | 'contabilidade';
  ambiente: Ambiente;
  situacao: 'enviando' | 'a_confirmar' | 'aceito' | 'recusado';
  recibo: string | null;
  ocorrencias: Ocorrencia[] | null;
  temProtocolo: boolean;
  consultas: number;
  enviadoEm: string | null;
  respondidoEm: string | null;
  conferidoEm: string | null;
  conferidoPorNome: string | null;
  atualizadoEm: string | null;
  erro: string | null;
}

const PRAZO_DO_ENVIO_MS = 60_000;
const PRAZO_DA_CONSULTA_MS = 45_000;
const LOTE_DA_ROTINA = 20;
const RECUO_MIN = [1, 2, 5, 10, 30, 60];

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);

export function envioNaTela(x: any): EnvioNaTela {
  return {
    id: String(x.id),
    evento: x.evento,
    origem: x.origem,
    ambiente: x.ambiente,
    situacao: x.situacao,
    recibo: x.recibo ?? null,
    ocorrencias: Array.isArray(x.ocorrencias) ? x.ocorrencias : null,
    temProtocolo: !!x.lote_protocolo,
    consultas: Number(x.consultas ?? 0),
    enviadoEm: iso(x.enviado_em),
    respondidoEm: iso(x.respondido_em),
    conferidoEm: iso(x.conferido_em),
    conferidoPorNome: x.conferido_por_nome ?? null,
    atualizadoEm: iso(x.updated_at),
    erro: x.erro ?? null,
  };
}

/** O recuo da próxima consulta, pelo número de consultas já feitas (minutos). */
export function recuoDaConsulta(consultas: number, tetoMin = 60): number {
  const i = Math.max(0, Math.min(RECUO_MIN.length - 1, consultas - 1));
  return Math.min(tetoMin, RECUO_MIN[i]);
}

@Injectable()
export class EsocialEnvioService {
  private readonly log = new Logger('EsocialEnvio');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly transporte: TransporteDoEsocial,
  ) {}

  /**
   * Envia o registro. `exigirLigado` = a loja (o envio pelo Regem tem de estar ligado na empresa); o Console manda o teste da
   * restrita sem ele. `auditar` grava a auditoria de quem pediu NA transação da reserva.
   */
  async enviar(p: {
    tenantId: string;
    admissaoId: string;
    unidade: string | null;
    evento: Evento;
    ambiente: Ambiente;
    ator: AtorDoEnvio;
    exigirLigado: boolean;
    auditar: (tx: any, envioId: string) => Promise<void>;
  }): Promise<EnvioNaTela> {
    const d = await lerDadosDaAdmissao(this.db, p.tenantId, p.admissaoId, p.unidade);
    if (!d) throw new NotFoundException('Admissão não encontrada.');
    if (p.exigirLigado && !d.envioLigado)
      throw new ConflictException({
        code: 'ESOCIAL_DESLIGADO',
        message: `O envio pelo Regem está desligado: a contabilidade envia a admissão de ${d.primeiroNome}. Quando ela mandar o recibo, lance o número aqui.`,
      });
    if (d.situacaoDaAdmissao === 'encerrada')
      throw new ConflictException({ code: 'ADMISSAO_ENCERRADA', message: 'A admissão foi encerrada: não há registro a enviar.' });
    const faltas = faltasDoEvento(d, p.evento);
    if (faltas.length)
      throw new BadRequestException({
        code: 'ESOCIAL_FALTA',
        message: `Para enviar ${NOME_DO_EVENTO[p.evento]}, falta: ${faltas.join('; ')}.`,
        oQueFalta: faltas,
      });

    const aberto = await abrirCertificadoDaDms(this.db);
    if (!aberto.ok)
      throw new ServiceUnavailableException({
        code: 'ESOCIAL_SEM_CERTIFICADO',
        message:
          'O Regem não consegue assinar o envio agora (o certificado da DMS). Se o 1º turno estiver perto, peça à contabilidade para enviar e lance o recibo aqui.',
      });
    const cert = aberto.cert;

    const id = idDoEvento(d.cnpjDaLoja ?? '', new Date(), randomInt(1, 100000));
    const xml = montarEvento(p.evento, entradaDaMontagem(d, p.ambiente), id);
    const xsd = await conferirNoXsd(p.evento, xml);
    if (!xsd.valido)
      throw new BadRequestException({
        code: 'ESOCIAL_FORMATO',
        message: `${xsd.problemas[0].frase} Corrija na origem e envie de novo.`,
        oQueFalta: xsd.problemas.map((x) => x.frase),
      });
    const assinado = assinarEventoEsocial(xml, cert);
    // De novo, já assinado: o XSD exige a `ds:Signature` no fim e confere a forma dela. Falha aqui é do Regem, não da loja.
    const xsdAssinado = await conferirNoXsd(p.evento, assinado);
    if (!xsdAssinado.valido) {
      this.log.error(`eSocial: o evento assinado não passou no XSD (${xsdAssinado.problemas.map((x) => x.campo ?? '?').join(', ')})`);
      throw new InternalServerErrorException({
        code: 'ESOCIAL_ASSINATURA',
        message: 'O Regem não conseguiu preparar a assinatura do registro. A DMS vê este caso; tente de novo mais tarde.',
      });
    }
    const envelope = envelopeDoEnvio(
      montarLote({ cnpjDoEmpregador: d.cnpjDaLoja ?? '', cnpjDoTransmissor: cert.cnpj, idEvento: id, eventoAssinado: assinado }),
    );

    // 3. A reserva da vez.
    const envioId = await this.reservar(p, d.unidadeId, d.colaboradorId, id, assinado);

    // 4. A chamada, FORA de qualquer transação.
    const r = await this.transporte.enviar({
      url: ENDERECO[p.ambiente].envio,
      acao: ACAO_ENVIO,
      envelope,
      chavePrivadaPem: cert.chavePrivadaPem,
      certificadoPem: cert.certificadoPem,
      prazoTotalMs: PRAZO_DO_ENVIO_MS,
    });

    // 5. O resultado.
    await this.gravarResultadoDoEnvio(p.tenantId, p.admissaoId, envioId, p.evento, p.ambiente, r);
    return this.lerEnvio(p.tenantId, envioId);
  }

  private async reservar(
    p: { tenantId: string; admissaoId: string; evento: Evento; ambiente: Ambiente; ator: AtorDoEnvio; auditar: (tx: any, id: string) => Promise<void> },
    unidadeId: string | null,
    colaboradorId: string,
    idEvento: string,
    assinado: string,
  ): Promise<string> {
    try {
      return await this.db.transaction(async (tx: any) => {
        await tx.execute(sql`select 1 from admissao where id = ${p.admissaoId}::uuid and tenant_id = ${p.tenantId}::uuid for update`);
        const vivos = linhas(
          await tx.execute(sql`
            select evento, situacao from esocial_envio
             where admissao_id = ${p.admissaoId}::uuid and tenant_id = ${p.tenantId}::uuid and ambiente = ${p.ambiente}
               and situacao in ('enviando', 'a_confirmar', 'aceito')`),
        );
        if (vivos.some((v) => v.evento === p.evento && v.situacao === 'aceito'))
          throw new ConflictException({
            code: 'ESOCIAL_JA_ACEITO',
            message: `${primeiraMaiuscula(NOME_DO_EVENTO[p.evento])} já foi aceito pelo eSocial. Depois de aceito, o registro só muda por uma correção, com a contabilidade.`,
          });
        if (vivos.some((v) => v.evento === p.evento))
          throw new ConflictException({
            code: 'ESOCIAL_EM_ANDAMENTO',
            message: 'Este registro já foi enviado e espera a resposta do eSocial. O Regem não envia de novo sozinho: a resposta aparece aqui.',
          });
        if (p.evento === 'S-2190' && vivos.some((v) => v.evento === 'S-2200'))
          throw new ConflictException({
            code: 'ESOCIAL_ADMISSAO_JA_FOI',
            message: 'A admissão (S-2200) já foi enviada: o registro preliminar (S-2190) não é mais necessário.',
          });
        const r = await tx.execute(sql`
          insert into esocial_envio (tenant_id, unidade_id, admissao_id, colaborador_id, evento, origem, ambiente, situacao,
                                     id_evento, xml_cifrado, xml_sha256, conferido_por, conferido_por_nome, conferido_em, enviado_em)
          values (${p.tenantId}::uuid, ${unidadeId}::uuid, ${p.admissaoId}::uuid, ${colaboradorId}::uuid, ${p.evento}, 'regem',
                  ${p.ambiente}, 'enviando', ${idEvento}, ${cifrar(assinado)},
                  ${createHash('sha256').update(assinado, 'utf8').digest('hex')},
                  ${p.ator.id}::uuid, ${p.ator.nome.slice(0, 120)}, clock_timestamp(), clock_timestamp())
          returning id`);
        const envioId = String(linhas(r)[0].id);
        if (p.ambiente === 'producao')
          await registrarEventoDaAdmissao(
            tx,
            p.tenantId,
            p.admissaoId,
            'esocial_enviado',
            `${primeiraMaiuscula(NOME_DO_EVENTO[p.evento])} enviado ao eSocial`,
            { id: p.ator.id, nome: p.ator.nome },
          );
        await p.auditar(tx, envioId);
        return envioId;
      });
    } catch (e: any) {
      if ((e?.code ?? e?.cause?.code) === '23505')
        throw new ConflictException({
          code: 'ESOCIAL_EM_ANDAMENTO',
          message: 'Este registro já foi enviado e espera a resposta do eSocial. O Regem não envia de novo sozinho: a resposta aparece aqui.',
        });
      throw e;
    }
  }

  /** Interpreta a resposta do ENVIO e grava (só se a linha ainda está `enviando`). */
  private async gravarResultadoDoEnvio(
    tenantId: string,
    admissaoId: string,
    envioId: string,
    evento: Evento,
    ambiente: Ambiente,
    r: Awaited<ReturnType<TransporteDoEsocial['enviar']>>,
  ): Promise<void> {
    let situacao: 'a_confirmar' | 'recusado';
    let protocolo: string | null = null;
    let ocorrencias: Ocorrencia[] | null = null;
    let erro: string | null = null;
    if (r.tipo === 'nao_enviado') {
      situacao = 'recusado';
      ocorrencias = [ocorrenciaDoRegem(OCORRENCIA_DO_REGEM.naoEnviou, `O envio não saiu: ${r.motivo}.`)];
    } else if (r.tipo === 'incerto') {
      situacao = 'a_confirmar';
      erro = `O envio saiu e a resposta não veio (${r.motivo}).`;
    } else {
      const lido = r.status === 200 ? lerRespostaDoEnvio(r.corpo) : null;
      const falha = falhaSoap(r.corpo);
      if (lido && (lido.cdResposta === '201' || lido.cdResposta === '202') && lido.protocolo) {
        situacao = 'a_confirmar';
        protocolo = lido.protocolo;
      } else if (lido && lido.cdResposta === '301') {
        situacao = 'recusado';
        ocorrencias = [
          ...lido.ocorrencias,
          ocorrenciaDoRegem(OCORRENCIA_DO_REGEM.naoEnviou, `O eSocial teve um erro e não recebeu o lote (301: ${lido.descResposta ?? 'sem descrição'}).`),
        ];
      } else if (lido && /^40[1-5]$/.test(lido.cdResposta ?? '')) {
        situacao = 'recusado';
        ocorrencias = [{ codigo: String(lido.cdResposta), descricao: lido.descResposta ?? '', tipo: 'lote', localizacao: null }, ...lido.ocorrencias];
      } else if (falha || r.status !== 200) {
        // O serviço recusou a CHAMADA (SOAP Fault ou HTTP de erro): o lote não entrou.
        situacao = 'recusado';
        ocorrencias = [
          ocorrenciaDoRegem(OCORRENCIA_DO_REGEM.chamadaRecusada, `O serviço do eSocial recusou a chamada (HTTP ${r.status}${falha ? `: ${falha}` : ''}).`),
        ];
      } else {
        // HTTP 200 que não dá para ler: pode ter entrado. Não reenvia; fica a confirmar.
        situacao = 'a_confirmar';
        erro = 'O eSocial respondeu, mas a resposta não trouxe o protocolo.';
      }
    }
    await this.db.transaction(async (tx: any) => {
      const u = await tx.execute(sql`
        update esocial_envio
           set situacao = ${situacao}, lote_protocolo = ${protocolo},
               ocorrencias = ${ocorrencias ? JSON.stringify(ocorrencias) : null}::jsonb,
               erro = ${erro ? erro.slice(0, 500) : null},
               respondido_em = ${situacao === 'recusado' ? sql`clock_timestamp()` : sql`null`},
               proxima_consulta_em = ${protocolo ? sql`clock_timestamp() + interval '60 seconds'` : sql`null`}
         where id = ${envioId}::uuid and tenant_id = ${tenantId}::uuid and situacao = 'enviando'
         returning id`);
      if (linhas(u).length && situacao === 'recusado' && ambiente === 'producao')
        await registrarEventoDaAdmissao(tx, tenantId, admissaoId, 'esocial_recusado', `O eSocial recusou ${NOME_DO_EVENTO[evento]}; nada foi registrado`);
    });
  }

  async lerEnvio(tenantId: string, envioId: string): Promise<EnvioNaTela> {
    const r = await this.db.execute(sql`select * from esocial_envio where id = ${envioId}::uuid and tenant_id = ${tenantId}::uuid`);
    return envioNaTela(linhas(r)[0]);
  }

  // ── A consulta ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  // ONDE RODA: só na nuvem (o certificado da DMS e a conversa com o eSocial nunca passam pelo servidor da loja; as tabelas
  // `esocial_*` são só da nuvem). A guarda `ehServidorLocal()` sai na primeira linha.
  @Cron('20 * * * * *')
  async rotina(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      const r = await this.consultarPendentes({});
      if (r.consultados) this.log.log(`eSocial: ${r.consultados} consulta(s), ${r.aceitos} aceito(s), ${r.recusados} recusado(s).`);
    } catch (e: any) {
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return; // a mig 585 ainda não entrou
      this.log.error(`A consulta do eSocial falhou: ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }

  /**
   * Consulta os envios a confirmar. Sem filtro = os vencidos de todas as empresas (a rotina); com `tenantId` e `envioId` =
   * o "Consultar agora" daquele envio (vale se a última consulta foi há 30 s ou mais). `soDaEmpresa` limita a rotina a uma
   * empresa (só teste — V32).
   */
  async consultarPendentes(f: { tenantId?: string; envioId?: string; soDaEmpresa?: string }): Promise<{
    consultados: number;
    aceitos: number;
    recusados: number;
  }> {
    const empresa = f.tenantId ?? f.soDaEmpresa ?? null;
    await this.arrumarParados(empresa);
    const reservados = linhas(
      await this.db.execute(sql`
        update esocial_envio e
           set proxima_consulta_em = clock_timestamp() + interval '5 minutes', consultas = e.consultas + 1
          from (select id from esocial_envio
                 where situacao = 'a_confirmar' and lote_protocolo is not null
                   ${empresa ? sql`and tenant_id = ${empresa}::uuid` : sql``}
                   ${
                     f.envioId
                       ? sql`and id = ${f.envioId}::uuid and updated_at <= clock_timestamp() - interval '30 seconds'`
                       : sql`and proxima_consulta_em <= clock_timestamp()`
                   }
                 order by proxima_consulta_em
                 limit ${LOTE_DA_ROTINA}
                 for update skip locked) s
         where e.id = s.id
        returning e.id, e.tenant_id, e.admissao_id, e.evento, e.ambiente, e.lote_protocolo, e.id_evento, e.consultas,
                  e.conferido_por_nome`),
    );
    const placar = { consultados: 0, aceitos: 0, recusados: 0 };
    if (!reservados.length) return placar;
    const aberto = await abrirCertificadoDaDms(this.db);
    for (const x of reservados) {
      placar.consultados++;
      if (!aberto.ok) {
        await this.adiar(x, 'O certificado da DMS não abriu; a consulta fica para depois.');
        continue;
      }
      // Um envio que falha ao gravar (a resposta fora do esperado) não para os outros: fica a confirmar, espaçado (V84).
      try {
        const fim = await this.consultarUm(x, aberto.cert);
        if (fim === 'aceito') placar.aceitos++;
        if (fim === 'recusado') placar.recusados++;
      } catch (e: any) {
        this.log.error(`eSocial: a consulta do envio ${x.id} não foi gravada (${e?.code ?? e?.cause?.code ?? 'erro'}).`);
        await this.adiar(x, 'A resposta do eSocial não pôde ser gravada; a consulta fica para depois.').catch(() => {});
      }
    }
    return placar;
  }

  /** O `enviando` largado no meio e o `a_confirmar` sem protocolo que já passou de 2 h. */
  private async arrumarParados(empresa: string | null): Promise<void> {
    await this.db.execute(sql`
      update esocial_envio set situacao = 'a_confirmar',
             erro = 'O envio ficou parado no meio; pode ter chegado ao eSocial.'
       where situacao = 'enviando' and enviado_em < clock_timestamp() - interval '15 minutes'
         ${empresa ? sql`and tenant_id = ${empresa}::uuid` : sql``}`);
    const viraram = linhas(
      await this.db.execute(sql`
        update esocial_envio set situacao = 'recusado', respondido_em = clock_timestamp(),
               ocorrencias = ${JSON.stringify([
                 ocorrenciaDoRegem(
                   OCORRENCIA_DO_REGEM.semProtocolo,
                   'O envio saiu, mas o eSocial não devolveu o protocolo em 2 horas; sem ele não há como consultar.',
                 ),
               ])}::jsonb
         where situacao = 'a_confirmar' and lote_protocolo is null and enviado_em < clock_timestamp() - interval '2 hours'
           ${empresa ? sql`and tenant_id = ${empresa}::uuid` : sql``}
        returning tenant_id, admissao_id, evento, ambiente`),
    );
    for (const v of viraram)
      if (v.ambiente === 'producao')
        await registrarEventoDaAdmissao(
          this.db,
          String(v.tenant_id),
          String(v.admissao_id),
          'esocial_sem_resposta',
          `O eSocial não confirmou o recebimento d${v.evento === 'S-2200' ? 'a admissão (S-2200)' : 'o registro preliminar (S-2190)'}`,
        );
  }

  private async adiar(x: any, erro: string, minutos?: number): Promise<void> {
    const min = minutos ?? recuoDaConsulta(Number(x.consultas ?? 1), 360);
    await this.db.execute(sql`
      update esocial_envio set erro = ${erro.slice(0, 500)},
             proxima_consulta_em = clock_timestamp() + make_interval(mins => ${min}::int)
       where id = ${x.id}::uuid and situacao = 'a_confirmar'`);
  }

  private async consultarUm(x: any, cert: CertificadoDaDmsAberto): Promise<'aceito' | 'recusado' | 'espera'> {
    const r = await this.transporte.enviar({
      url: ENDERECO[x.ambiente as Ambiente].consulta,
      acao: ACAO_CONSULTA,
      envelope: envelopeDaConsulta(String(x.lote_protocolo)),
      chavePrivadaPem: cert.chavePrivadaPem,
      certificadoPem: cert.certificadoPem,
      prazoTotalMs: PRAZO_DA_CONSULTA_MS,
    });
    if (r.tipo !== 'resposta') {
      await this.adiar(x, `A consulta não teve resposta (${r.motivo}).`);
      return 'espera';
    }
    const lido = r.status === 200 ? lerRespostaDaConsulta(r.corpo) : null;
    if (!lido) {
      const falha = falhaSoap(r.corpo);
      await this.adiar(x, `A consulta foi recusada (HTTP ${r.status}${falha ? `: ${falha}` : ''}).`);
      return 'espera';
    }
    const cd = lido.cdResposta ?? '';
    if (cd === '101') {
      const seg = lido.tempoEstimadoSeg;
      const min = seg ? Math.min(30, Math.max(1, Math.ceil(seg / 60))) : recuoDaConsulta(Number(x.consultas ?? 1));
      await this.adiar(x, 'O eSocial ainda está processando.', min);
      return 'espera';
    }
    if (/^40[1-5]$/.test(cd)) {
      await this.gravarRecusa(x, [{ codigo: cd, descricao: lido.descResposta ?? '', tipo: 'lote', localizacao: null }, ...lido.ocorrenciasDoLote]);
      return 'recusado';
    }
    if (cd === '201' || cd === '202') {
      const ev = lido.eventos.find((e) => e.idEvento === x.id_evento) ?? (lido.eventos.length === 1 ? lido.eventos[0] : null);
      if (!ev) {
        await this.adiar(x, 'A resposta do eSocial não trouxe este registro.');
        return 'espera';
      }
      if ((ev.cdResposta === '201' || ev.cdResposta === '202') && ev.recibo) {
        await this.gravarAceite(x, ev.recibo, ev.ocorrencias);
        return 'aceito';
      }
      await this.gravarRecusa(x, [
        ...(ev.cdResposta ? [{ codigo: ev.cdResposta, descricao: ev.descResposta ?? '', tipo: 'evento', localizacao: null }] : []),
        ...ev.ocorrencias,
      ]);
      return 'recusado';
    }
    // 301 (erro do servidor do eSocial) e os 5xx da consulta: tenta de novo mais tarde.
    await this.adiar(x, `O eSocial respondeu ${cd || 'sem código'} à consulta${lido.descResposta ? `: ${lido.descResposta}` : ''}.`);
    return 'espera';
  }

  private async gravarAceite(x: any, recibo: string, advertencias: Ocorrencia[]): Promise<void> {
    await this.db.transaction(async (tx: any) => {
      const u = await tx.execute(sql`
        update esocial_envio
           set situacao = 'aceito', recibo = ${recibo}, respondido_em = clock_timestamp(), erro = null, proxima_consulta_em = null,
               ocorrencias = ${advertencias.length ? JSON.stringify(advertencias) : null}::jsonb
         where id = ${x.id}::uuid and situacao = 'a_confirmar'
        returning id`);
      if (!linhas(u).length) return;
      const tenantId = String(x.tenant_id);
      const admissaoId = String(x.admissao_id);
      if (x.ambiente === 'restrita') {
        await tx.execute(sql`
          insert into esocial_empresa (tenant_id, teste_restrita_em, teste_restrita_protocolo, teste_restrita_recibo, teste_restrita_por)
          values (${tenantId}::uuid, clock_timestamp(), ${x.lote_protocolo}, ${recibo}, ${x.conferido_por_nome ?? 'DMS'})
          on conflict (tenant_id) do update
             set teste_restrita_em = excluded.teste_restrita_em, teste_restrita_protocolo = excluded.teste_restrita_protocolo,
                 teste_restrita_recibo = excluded.teste_restrita_recibo, teste_restrita_por = excluded.teste_restrita_por`);
        return;
      }
      await registrarEventoDaAdmissao(
        tx,
        tenantId,
        admissaoId,
        'esocial_aceito',
        `${primeiraMaiuscula(NOME_DO_EVENTO[x.evento as Evento])} aceito pelo eSocial; o recibo está guardado`,
      );
      if (x.evento === 'S-2200') await recalcularAdmissao(tx, tenantId, admissaoId);
    });
  }

  private async gravarRecusa(x: any, ocorrencias: Ocorrencia[]): Promise<void> {
    await this.db.transaction(async (tx: any) => {
      const u = await tx.execute(sql`
        update esocial_envio
           set situacao = 'recusado', respondido_em = clock_timestamp(), erro = null, proxima_consulta_em = null,
               ocorrencias = ${JSON.stringify(ocorrencias.slice(0, 50))}::jsonb
         where id = ${x.id}::uuid and situacao = 'a_confirmar'
        returning id`);
      if (linhas(u).length && x.ambiente === 'producao')
        await registrarEventoDaAdmissao(
          tx,
          String(x.tenant_id),
          String(x.admissao_id),
          'esocial_recusado',
          `O eSocial recusou ${NOME_DO_EVENTO[x.evento as Evento]}; nada foi registrado`,
        );
    });
  }
}

const primeiraMaiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

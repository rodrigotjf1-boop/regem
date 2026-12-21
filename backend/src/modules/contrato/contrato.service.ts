import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuthUser } from '../../auth/auth-user';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { estadoDaPausa } from '../whatsapp/robo-pausa';
import { ehServidorLocal } from '../../common/modo';
import { dataNoFuso, hojeISO } from '../../common/data';
import { cifrar, decifrarBytes } from '../../common/cifra-segredo';
import { cnpjLimpo, cnpjValido } from '../../common/cnpj';
import { telefoneCadastro } from '../../common/telefone-chave';
import { periculosidadeDoTurno } from '../../common/motofrete';
import { recalcularAdmissao, registrarEventoDaAdmissao, VinculoDaAdmissao } from '../admissao/comum/itens-da-admissao';
import {
  canalDoTrabalhador,
  mandarAoTrabalhador,
  ParteDaMensagem,
  ResultadoDoEnvio,
} from '../admissao/comum/mensagem-ao-trabalhador';
import { sha256DosBytes, tipoPelosBytes, LIMITE_DO_ARQUIVO_ASSINADO } from './arquivo-assinado';
import { SQL_JA_ADMITIDA_ANTES } from './experiencia';
import { DadosParaMontar, montarConteudo, oQueFaltaParaMontar, resumoDoConteudo, sha256DoConteudo, TipoQueMonta } from './montar-envelope';
import { gerarPdfDaFicha, gerarPdfDoEnvelope, nomeDoPdfDoEnvelope } from './pdf-do-envelope';
import { lerAjusteDaAssinatura, pessoasQuePodemAssinar, quemAssinaPelaLoja } from './quem-assina';
import { EnderecoDaPessoa, listaComE, Sexo } from './textos/comum';
import {
  configDaZapsign,
  documentoRecusado,
  ErroDaZapsign,
  linkDeAssinaturaValido,
  ProvaDoSignatario,
  signatariosDoEnvelope,
  ZapsignCliente,
} from './zapsign';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CONTRATO E A ASSINATURA DA ADMISSÃO (frente 2 da contratação, fase 4; mig 584; protótipo, aba "Contrato e assinatura").
// Só NUVEM. O Regem monta o ENVELOPE (o contrato, a declaração do vale-transporte, o regulamento interno e o termo do uniforme; o termo de imagem e
// voz à parte, só se a pessoa pediu), e ele segue por um de dois caminhos:
//   papel (o padrão): pronto → impresso → anexado (a loja anexa a foto ou o PDF do papel assinado, cifrado);
//   eletrônico (o ajuste ligado E a conta da DMS na ZapSign): rascunho → enviado → assinado | recusado (só o termo) | vencido.
// Qualquer um: cancelado (refazer). O contrato anexado ou assinado deixa feitos os itens "contrato" e "vt" da admissão —
// `recalcularAdmissao` NA MESMA TRANSAÇÃO (a peça comum). A rede (ZapSign, WhatsApp) nunca fica entre `begin` e `commit`
// (V167): quem manda reserva a vez numa gravação condicional ANTES e grava o resultado DEPOIS (V141/V151).
//
// Dado sensível (o CPF, o endereço) mora no conteúdo do envelope — é o que se imprime e o que vai ao provedor —, mas nunca
// sai na resposta da API (a gaveta recebe só o resumo), nunca no log, nunca na auditoria nem no texto do WhatsApp.

const linhas = (r: any): any[] => r?.rows ?? r ?? [];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);
const PEGA = (col: string) => sql.raw(`floor(extract(epoch from ${col}) * 1000000)::bigint::text`);
const CAMPOS_DO_MONTAR = ['tipo', 'modo'];
const TAMANHO_DO_LOTE = 20;

function soOsCampos(d: any, campos: string[]) {
  if (d === undefined || d === null) return;
  if (typeof d !== 'object' || Array.isArray(d)) throw new BadRequestException({ message: 'Mande os dados.', code: 'CONTRATO_INVALIDO' });
  const fora = Object.keys(d).filter((k) => !campos.includes(k));
  if (fora.length) throw new BadRequestException({ message: `Campo que esta tela não usa: ${fora.join(', ')}.`, code: 'CONTRATO_INVALIDO' });
}

/** "27/01" de um instante, no fuso da operação. */
function diaMes(d: Date): string {
  const x = dataNoFuso(d);
  return `${x.slice(8, 10)}/${x.slice(5, 7)}`;
}

/** Uma data que a ZapSign devolveu, ou nulo (o formato que não se lê não vira "agora"). */
function dataDeFora(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** A espera depois de uma consulta que falhou (pelas falhas seguidas): 5 min, 15 min, depois 1 hora (V84/V147). */
export function esperaDepoisDaFalha(falhasSeguidas: number): number {
  if (falhasSeguidas <= 3) return 5;
  if (falhasSeguidas <= 10) return 15;
  return 60;
}

/** Vai em toda mensagem que leva o link de assinar (pedido do dono de 20/12/2026); o mesmo aviso fecha cada documento. */
export const AVISO_DE_ACEITE =
  'Leia tudo antes: assinar é declarar que leu, entendeu e concorda com todos os termos. Se tiver dúvida, fale com a loja antes de assinar.';

/** O lembrete automático: uma vez, na metade do prazo, se a pessoa ainda não assinou. */
export function horaDoLembrete(enviadoEm: Date, venceEm: Date): Date {
  return new Date(enviadoEm.getTime() + (venceEm.getTime() - enviadoEm.getTime()) / 2);
}

interface AdmissaoLida {
  id: string;
  unidadeId: string | null;
  colaboradorId: string;
  vinculo: VinculoDaAdmissao;
  situacao: string;
  funcaoNome: string;
  horaDia: number | null;
  horaNoite: number | null;
  salarioMes: number | null;
  vagaId: string | null;
  dadosRecebidos: boolean;
  vtQuer: boolean | null;
  vtMeios: string[];
  termoPedido: boolean;
  /** O 1º dia de trabalho (AAAA-MM-DD), informado em "Registro no eSocial" — a experiência do CLT conta dele. */
  dataInicio: string | null;
  /** Menos de 18 anos: assina no papel, com o responsável legal. */
  menor18: boolean;
  /** Outra admissão desta empresa chegou a "pronta" (`SQL_JA_ADMITIDA_ANTES`): o CLT começa sem experiência. */
  jaAdmitidaAntes: boolean;
  nome: string | null;
  primeiroNome: string;
  cpf: string | null;
  sexo: Sexo;
  telefone: string | null;
  endereco: EnderecoDaPessoa;
  lojaNome: string | null;
  /** O veículo do cadastro do entregador (mig 594), ou nulo — a régua dos 30% é a `periculosidadeDoTurno`. */
  veiculo: string | null;
}

interface Contexto {
  empresaNome: string;
  ajuste: Awaited<ReturnType<typeof lerAjusteDaAssinatura>>;
  assinante: { id: string; nome: string; papel: 'presidente' | 'gerente'; telefone: string | null } | null;
  assinanteNaoVale: boolean;
  contaDaDms: boolean;
  dados: (tipo: TipoQueMonta) => DadosParaMontar;
  falta: (tipo: TipoQueMonta) => string[];
}

@Injectable()
export class ContratoService {
  private readonly log = new Logger('Contrato');
  private rodando = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly cloud: WhatsappCloudService,
    private readonly whatsapp: WhatsappService,
    private readonly zapsign: ZapsignCliente,
  ) {}

  // ── leituras ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /** A admissão da empresa e da loja em uso (outra loja ou outra empresa → 404, nunca 403 — não diz que existe). */
  private async lerAdmissao(conn: any, tenantId: string, unidade: string | null, admissaoId: string, travar = false): Promise<AdmissaoLida> {
    if (!UUID.test(String(admissaoId ?? '')) || (unidade && !UUID.test(unidade))) throw new NotFoundException('Admissão não encontrada.');
    const [x] = linhas(
      await conn.execute(sql`
        select a.id::text as id, a.unidade_id::text as unidade_id, a.colaborador_id::text as colaborador_id, a.vinculo, a.situacao,
               a.funcao_nome, a.hora_dia_centavos, a.hora_noite_centavos, a.salario_mes_centavos, a.vaga_id::text as vaga_id,
               (a.dados_recebidos_em is not null) as dados_recebidos, a.vt_quer, a.vt_meios,
               coalesce(a.termo_imagem_pedido, false) as termo_pedido,
               to_char(a.data_inicio, 'YYYY-MM-DD') as data_inicio, a.menor_18, ${SQL_JA_ADMITIDA_ANTES} as ja_admitida,
               c.nome as colaborador_nome, c.telefone,
               dp.nome_civil, dp.nome_social, dp.cpf, dp.sexo,
               dp.end_logradouro, dp.end_numero, dp.end_complemento, dp.end_bairro, dp.end_cidade, dp.end_uf, dp.end_cep,
               u.nome as loja_nome, ec.veiculo
          from admissao a
          join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
          left join colaborador_dados_pessoais dp on dp.colaborador_id = a.colaborador_id and dp.tenant_id = a.tenant_id
          left join unidade u on u.id = a.unidade_id and u.tenant_id = a.tenant_id
          left join entregador_cadastro ec on ec.colaborador_id = a.colaborador_id and ec.tenant_id = a.tenant_id
         where a.id = ${admissaoId}::uuid and a.tenant_id = ${tenantId}::uuid
           ${unidade ? sql`and a.unidade_id = ${unidade}::uuid` : sql``}
         ${travar ? sql`for update of a` : sql``}`),
    );
    if (!x) throw new NotFoundException('Admissão não encontrada.');
    const nomeCompleto = String(x.nome_civil ?? x.colaborador_nome ?? '').trim() || null;
    const exibido = String(x.nome_social ?? x.nome_civil ?? x.colaborador_nome ?? '').trim();
    return {
      id: x.id,
      unidadeId: x.unidade_id ?? null,
      colaboradorId: x.colaborador_id,
      vinculo: x.vinculo,
      situacao: x.situacao,
      funcaoNome: String(x.funcao_nome),
      horaDia: x.hora_dia_centavos === null ? null : Number(x.hora_dia_centavos),
      horaNoite: x.hora_noite_centavos === null ? null : Number(x.hora_noite_centavos),
      salarioMes: x.salario_mes_centavos === null ? null : Number(x.salario_mes_centavos),
      vagaId: x.vaga_id ?? null,
      dadosRecebidos: x.dados_recebidos === true,
      vtQuer: x.vt_quer ?? null,
      vtMeios: Array.isArray(x.vt_meios) ? x.vt_meios.map(String) : [],
      termoPedido: x.termo_pedido === true,
      dataInicio: x.data_inicio ?? null,
      menor18: x.menor_18 === true,
      jaAdmitidaAntes: x.ja_admitida === true,
      nome: nomeCompleto,
      primeiroNome: exibido.split(/\s+/)[0] || 'A pessoa',
      cpf: x.cpf ? String(x.cpf).replace(/\D/g, '') : null,
      sexo: x.sexo === 'M' || x.sexo === 'F' ? x.sexo : null,
      telefone: x.telefone ?? null,
      endereco: {
        logradouro: x.end_logradouro ?? null,
        numero: x.end_numero ?? null,
        complemento: x.end_complemento ?? null,
        bairro: x.end_bairro ?? null,
        cidade: x.end_cidade ?? null,
        uf: x.end_uf ?? null,
        cep: x.end_cep ?? null,
      },
      lojaNome: x.loja_nome ?? null,
      veiculo: x.veiculo ?? null,
    };
  }

  /**
   * A empregadora no contrato: a razão social do cadastro fiscal (da loja, senão da empresa), senão o nome da empresa; o CNPJ
   * do estabelecimento no eSocial, senão o do cadastro fiscal, senão o da empresa (o primeiro com os dígitos certos); o
   * endereço do cadastro fiscal, senão o da loja.
   */
  private async lerEmpregadora(conn: any, tenantId: string, lojaId: string | null) {
    const [x] = linhas(
      await conn.execute(sql`
        select e.nome as empresa_nome, e.cnpj as empresa_cnpj,
               (select es.cnpj from esocial_estabelecimento es
                 where es.tenant_id = e.id and es.unidade_id = ${lojaId}::uuid) as cnpj_esocial,
               u.endereco as loja_endereco,
               fc.cnpj as fiscal_cnpj, fc.razao_social, fc.endereco as f_endereco, fc.numero as f_numero,
               fc.complemento as f_complemento, fc.bairro as f_bairro, fc.municipio as f_municipio, fc.uf as f_uf, fc.cep as f_cep
          from empresa e
          left join unidade u on u.id = ${lojaId}::uuid and u.tenant_id = e.id
          left join lateral (
            select f.cnpj, f.razao_social, f.endereco, f.numero, f.complemento, f.bairro, f.municipio, f.uf, f.cep
              from fiscal_config f
             where f.tenant_id = e.id and (f.unidade_id = ${lojaId}::uuid or f.unidade_id is null)
             order by (f.unidade_id is null), f.id
             limit 1) fc on true
         where e.id = ${tenantId}::uuid`),
    );
    const cnpj = [x?.cnpj_esocial, x?.fiscal_cnpj, x?.empresa_cnpj].map((c) => cnpjLimpo(c)).find((c) => c && cnpjValido(c)) ?? null;
    let endereco: string | null = null;
    if (x?.f_endereco && String(x.f_endereco).trim()) {
      const cep = String(x.f_cep ?? '').replace(/\D/g, '');
      endereco = [
        `${String(x.f_endereco).trim()}${x.f_numero ? `, ${String(x.f_numero).trim()}` : ''}${x.f_complemento ? `, ${String(x.f_complemento).trim()}` : ''}`,
        x.f_bairro ? String(x.f_bairro).trim() : null,
        x.f_municipio ? `${String(x.f_municipio).trim()}${x.f_uf ? `/${String(x.f_uf).trim()}` : ''}` : null,
        cep.length === 8 ? `CEP ${cep.slice(0, 5)}-${cep.slice(5)}` : null,
      ]
        .filter(Boolean)
        .join(' — ');
    } else if (x?.loja_endereco && String(x.loja_endereco).trim()) {
      endereco = String(x.loja_endereco).trim();
    }
    const empresaNome = String(x?.empresa_nome ?? '').trim() || 'a empresa';
    return { empresaNome, razaoSocial: String(x?.razao_social ?? '').trim() || empresaNome, cnpj, endereco };
  }

  /** Tudo o que o envelope precisa: o ajuste, quem assina, a empregadora, a base da 12x36, o turno da vaga e o que falta. */
  private async contexto(conn: any, tenantId: string, a: AdmissaoLida): Promise<Contexto> {
    const ajuste = a.unidadeId
      ? await lerAjusteDaAssinatura(conn, tenantId, a.unidadeId)
      : { eletronica: false, assinanteId: null, prazoDias: 7 as const, regrasTexto: null, regrasVersao: null, uniforme: null };
    const quem = a.unidadeId ? await quemAssinaPelaLoja(conn, tenantId, a.unidadeId, ajuste.assinanteId) : { pessoa: null, naoVale: false };
    const emp = await this.lerEmpregadora(conn, tenantId, a.unidadeId);
    const hoje = hojeISO();
    let base12x36: DadosParaMontar['base12x36'] = null;
    if (a.vinculo === 'clt_12x36') {
      const [b] = linhas(
        await conn.execute(sql`
          select tipo, to_char(vigencia_inicio, 'YYYY-MM-DD') as inicio from acordo_coletivo
           where tenant_id = ${tenantId}::uuid and excluido_em is null and permite_12x36
             and (unidade_id = ${a.unidadeId}::uuid or unidade_id is null)
             and vigencia_inicio <= ${hoje}::date and (vigencia_fim is null or vigencia_fim >= ${hoje}::date)
           order by (unidade_id is null), vigencia_inicio desc, id
           limit 1`),
      );
      if (b) base12x36 = { tipo: b.tipo === 'acordo' ? 'acordo' : 'convencao', vigenciaInicio: b.inicio };
    }
    let turno: DadosParaMontar['turno'] = null;
    if (a.vagaId && a.vinculo !== 'intermitente') {
      const [v] = linhas(
        await conn.execute(sql`
          select to_char(entrada, 'HH24:MI') as entrada, to_char(saida, 'HH24:MI') as saida, intervalo_min, intervalo_pago, dias
            from vaga where id = ${a.vagaId}::uuid and tenant_id = ${tenantId}::uuid`),
      );
      if (v) {
        turno = {
          entrada: v.entrada,
          saida: v.saida,
          intervaloMin: Number(v.intervalo_min) || 0,
          intervaloPago: v.intervalo_pago === true,
          dias: Array.isArray(v.dias) ? v.dias.map(String) : [],
        };
      }
    }
    const dados = (tipo: TipoQueMonta): DadosParaMontar => ({
      tipo,
      vinculo: a.vinculo,
      agora: new Date().toISOString(),
      hoje,
      dataInicio: a.dataInicio,
      menor18: a.menor18,
      jaAdmitidaAntes: a.jaAdmitidaAntes,
      dadosRecebidos: a.dadosRecebidos,
      empregadora: { razaoSocial: emp.razaoSocial, cnpj: emp.cnpj, loja: a.lojaNome ?? '', endereco: emp.endereco },
      pessoa: {
        nome: a.nome,
        primeiroNome: a.primeiroNome,
        cpf: a.cpf,
        sexo: a.sexo,
        telefone: telefoneCadastro(a.telefone) || null,
        endereco: a.endereco,
      },
      funcao: a.funcaoNome,
      horaDiaCentavos: a.horaDia,
      horaNoiteCentavos: a.horaNoite,
      salarioMesCentavos: a.salarioMes,
      turno,
      base12x36,
      vt: { quer: a.vtQuer, meios: a.vtMeios },
      periculosidadePct: periculosidadeDoTurno(a.funcaoNome, a.veiculo),
      regras: ajuste.regrasTexto && ajuste.regrasVersao ? { texto: ajuste.regrasTexto, versao: ajuste.regrasVersao } : null,
      uniforme: ajuste.uniforme,
      assinante: quem.pessoa ? { nome: quem.pessoa.nome, papel: quem.pessoa.papel } : null,
      assinanteNaoVale: quem.naoVale,
      termoPedido: a.termoPedido,
    });
    const falta = (tipo: TipoQueMonta) => [...(a.unidadeId ? [] : ['A loja da admissão']), ...oQueFaltaParaMontar(dados(tipo))];
    return {
      empresaNome: emp.empresaNome,
      ajuste,
      assinante: quem.pessoa,
      assinanteNaoVale: quem.naoVale,
      contaDaDms: !!configDaZapsign(),
      dados,
      falta,
    };
  }

  /** Os envelopes da admissão (os mais novos primeiro), já no formato da gaveta. */
  private async envelopesDaAdmissao(conn: any, user: AuthUser, a: AdmissaoLida, soEste?: string) {
    const r = linhas(
      await conn.execute(sql`
        select e.id::text as id, e.tipo, e.modelo, e.modo, e.situacao, e.versao_texto, e.conteudo, e.conteudo_sha256,
               e.assinante_loja_id::text as assinante_id, cl.nome as assinante_nome,
               e.impresso_em, ci.nome as impresso_por_nome, e.anexado_em, ca.nome as anexado_por_nome,
               (e.documento_id is not null) as tem_arquivo, e.link_loja, e.enviado_em, e.vence_em, e.lembrete_em,
               e.assinado_pessoa_em, e.assinado_loja_em, e.assinado_em, e.recusado_em, e.pdf_sha256, e.provas, e.erro, e.created_at
          from contrato_envelope e
          left join colaborador cl on cl.id = e.assinante_loja_id and cl.tenant_id = e.tenant_id
          left join colaborador ci on ci.id = e.impresso_por and ci.tenant_id = e.tenant_id
          left join colaborador ca on ca.id = e.anexado_por and ca.tenant_id = e.tenant_id
         where e.admissao_id = ${a.id}::uuid and e.tenant_id = ${user.tenantId}::uuid
           ${soEste ? sql`and e.id = ${soEste}::uuid` : sql``}
         order by e.created_at desc, e.id desc
         limit 30`),
    );
    return r.map((e) => this.envelopeParaATela(e, user, a));
  }

  private envelopeParaATela(e: any, user: AuthUser, a: AdmissaoLida) {
    const provas = e.provas && typeof e.provas === 'object' ? e.provas : {};
    const p = a.primeiroNome;
    const quemAssinaPrimeiro = String(e.assinante_nome ?? '').trim().split(/\s+/)[0] || 'Quem assina pela loja';
    const trilha: { em: string; texto: string }[] = [];
    const por = (em: any, texto: string) => {
      const x = iso(em);
      if (x) trilha.push({ em: x, texto });
    };
    if (e.modo === 'papel') {
      por(e.impresso_em, `Impresso${e.impresso_por_nome ? ` por ${String(e.impresso_por_nome).split(/\s+/)[0]}` : ''}`);
      por(e.anexado_em, `Cópia assinada anexada${e.anexado_por_nome ? ` por ${String(e.anexado_por_nome).split(/\s+/)[0]}` : ''}`);
    } else if (e.situacao !== 'rascunho') {
      por(
        e.enviado_em,
        provas.envioAoTrabalhador === 'enviado'
          ? `Mandado pelo WhatsApp a ${p}`
          : `Mandado para assinar; o link não saiu pelo WhatsApp da loja`,
      );
      por(provas.pessoa?.abertoEm, `${p} abriu o link`);
      por(e.assinado_pessoa_em, `${p} assinou, com o código de uso único`);
      por(e.assinado_loja_em, `${quemAssinaPrimeiro} assinou pela loja`);
      por(e.assinado_em, 'PDF final guardado, com o resumo conferido');
      por(e.recusado_em, `${p} não quis assinar o termo de imagem e voz`);
      if (e.situacao === 'vencido') {
        por(e.vence_em, e.assinado_pessoa_em ? 'O prazo venceu sem a assinatura pela loja' : `O prazo venceu sem a assinatura de ${p}`);
      }
    }
    trilha.sort((x, y) => x.em.localeCompare(y.em));
    const souQuemAssina = !!user.colaboradorId && user.colaboradorId === e.assinante_id;
    const autenticacao = String(provas.pessoa?.autenticacao ?? '');
    return {
      id: e.id,
      tipo: e.tipo,
      modelo: e.modelo,
      modo: e.modo,
      situacao: e.situacao,
      versaoTexto: e.versao_texto,
      conteudoSha256: e.conteudo_sha256,
      criadoEm: iso(e.created_at),
      resumo: resumoDoConteudo(e.conteudo),
      assinante: e.assinante_id ? { id: e.assinante_id, nome: e.assinante_nome ?? null } : null,
      impressoEm: iso(e.impresso_em),
      impressoPorNome: e.impresso_por_nome ?? null,
      anexadoEm: iso(e.anexado_em),
      anexadoPorNome: e.anexado_por_nome ?? null,
      enviadoEm: e.situacao === 'rascunho' ? null : iso(e.enviado_em),
      venceEm: iso(e.vence_em),
      lembreteEm: iso(e.lembrete_em),
      assinadoPessoaEm: iso(e.assinado_pessoa_em),
      assinadoLojaEm: iso(e.assinado_loja_em),
      assinadoEm: iso(e.assinado_em),
      recusadoEm: iso(e.recusado_em),
      abertoPelaPessoaEm: dataDeFora(provas.pessoa?.abertoEm),
      envioAoTrabalhador: provas.envioAoTrabalhador ?? null,
      pdfAoTrabalhador: provas.pdfAoTrabalhador ?? null,
      souQuemAssina,
      // O link de assinatura da loja abre a assinatura: só para quem assina pela loja, e só enquanto vale.
      linkLoja: souQuemAssina && e.situacao === 'enviado' && !e.assinado_loja_em ? (e.link_loja ?? null) : null,
      temArquivo: e.tem_arquivo === true,
      pdfSha256: e.pdf_sha256 ?? null,
      provas: {
        codigoPorWhatsapp: /tokenWhatsapp/i.test(autenticacao),
        ipEHorarios: !!provas.pessoa?.ip,
        resumoDoPdf: !!e.pdf_sha256,
      },
      trilha,
      erro: e.erro ?? null,
    };
  }

  /** GET /admissoes/:id/contrato — a gaveta "Contrato e documentos". */
  async daAdmissao(user: AuthUser, unidade: string | null, admissaoId: string) {
    const a = await this.lerAdmissao(this.db, user.tenantId, unidade, admissaoId);
    const ctx = await this.contexto(this.db, user.tenantId, a);
    const envelopes = await this.envelopesDaAdmissao(this.db, user, a);
    return {
      admissaoId: a.id,
      situacaoDaAdmissao: a.situacao,
      vinculo: a.vinculo,
      pessoa: { nome: a.nome, primeiroNome: a.primeiroNome },
      // A mesma régua do `montar` (V74): quem tem menos de 18 anos assina no papel, com o responsável legal.
      assinaturaEletronica: ctx.ajuste.eletronica && ctx.contaDaDms && !a.menor18,
      menor18: a.menor18,
      ajusteLigado: ctx.ajuste.eletronica,
      contaDaDms: ctx.contaDaDms,
      assinante: ctx.assinante ? { id: ctx.assinante.id, nome: ctx.assinante.nome, papel: ctx.assinante.papel } : null,
      assinanteNaoVale: ctx.assinanteNaoVale,
      prazoDias: ctx.ajuste.prazoDias,
      termoPedido: a.termoPedido,
      faltaParaMontar: ctx.falta('admissao'),
      faltaParaOTermo: ctx.falta('termo_imagem'),
      regrasDaLoja: ctx.ajuste.regrasVersao ? { versao: ctx.ajuste.regrasVersao } : null,
      uniformeDaLoja: !!ctx.ajuste.uniforme,
      envelopes,
    };
  }

  // ── montar ────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * POST /admissoes/:id/contrato `{ tipo, modo? }` — monta o envelope com os dados de agora. Um vivo por tipo (índice único
   * parcial): a repetição devolve o vivo (V149). `modo` é opcional: sem ele, a internet quando está ligada (o ajuste E a
   * conta da DMS), senão o papel; "papel" sempre pode (o "Imprimir o envelope" do vencido).
   */
  async montar(user: AuthUser, unidade: string | null, admissaoId: string, dto: any) {
    soOsCampos(dto, CAMPOS_DO_MONTAR);
    const tipo = dto?.tipo;
    if (tipo !== 'admissao' && tipo !== 'termo_imagem') {
      throw new BadRequestException({ message: 'Escolha o envelope: o contrato ou o termo de imagem e voz.', code: 'CONTRATO_INVALIDO' });
    }
    const modoPedido = dto?.modo === undefined || dto?.modo === null ? null : dto.modo;
    if (modoPedido !== null && modoPedido !== 'papel' && modoPedido !== 'eletronico') {
      throw new BadRequestException({ message: 'O jeito de assinar é "papel" ou "eletronico".', code: 'CONTRATO_INVALIDO' });
    }
    const r = await this.db.transaction(async (tx: any) => {
      const a = await this.lerAdmissao(tx, user.tenantId, unidade, admissaoId, true);
      if (a.situacao === 'encerrada') {
        throw new ConflictException({ message: 'A admissão está encerrada: não dá para montar o envelope.', code: 'CONTRATO_ENCERRADA' });
      }
      const vivo = await this.envelopeVivo(tx, user.tenantId, a.id, tipo);
      if (vivo) {
        if (modoPedido && modoPedido !== vivo.modo) {
          throw new ConflictException({
            message: `Já há um envelope ${vivo.modo === 'papel' ? 'para assinar no papel' : 'para assinar pela internet'}. Cancele-o para montar de novo.`,
            code: 'CONTRATO_OUTRO_MODO',
          });
        }
        return { id: vivo.id, repetido: true, a };
      }
      const ctx = await this.contexto(tx, user.tenantId, a);
      const falta = ctx.falta(tipo);
      if (falta.length) {
        throw new BadRequestException({ message: `Falta para montar o envelope: ${falta.join('; ')}.`, code: 'CONTRATO_FALTA', itens: falta });
      }
      // Quem tem menos de 18 anos assina no papel, com o responsável legal ao lado (a cláusula do menor, versão 3): o envio
      // pela internet ainda não colhe a assinatura do responsável.
      if (a.menor18 && modoPedido === 'eletronico') {
        throw new BadRequestException({
          message: 'Quem tem menos de 18 anos assina no papel, junto com o responsável legal. Imprima o envelope.',
          code: 'CONTRATO_MENOR_NO_PAPEL',
        });
      }
      const internet = ctx.ajuste.eletronica && ctx.contaDaDms && !a.menor18;
      if (modoPedido === 'eletronico' && !internet) {
        throw new BadRequestException({
          message: ctx.contaDaDms ? 'A assinatura pela internet está desligada nos Ajustes.' : 'A DMS ainda não ligou a conta da assinatura.',
          code: 'CONTRATO_DESLIGADA',
        });
      }
      const modo = modoPedido ?? (internet ? 'eletronico' : 'papel');
      const { conteudo, versaoTexto } = montarConteudo(ctx.dados(tipo));
      const sha = sha256DoConteudo(conteudo);
      const [novo] = linhas(
        await tx.execute(sql`
          insert into contrato_envelope (tenant_id, unidade_id, admissao_id, colaborador_id, tipo, modelo, versao_texto, conteudo,
                                         conteudo_sha256, modo, situacao, assinante_loja_id, criado_por)
          values (${user.tenantId}::uuid, ${a.unidadeId}::uuid, ${a.id}::uuid, ${a.colaboradorId}::uuid, ${tipo}, ${conteudo.modelo},
                  ${versaoTexto}, ${JSON.stringify(conteudo)}::jsonb, ${sha}, ${modo}, ${modo === 'papel' ? 'pronto' : 'rascunho'},
                  ${ctx.assinante?.id ?? null}::uuid, ${user.colaboradorId ?? null}::uuid)
          on conflict (admissao_id, tipo) where situacao not in ('cancelado', 'vencido') do nothing
          returning id::text as id`),
      );
      if (!novo) {
        // A corrida (o duplo toque em duas abas): o outro montou primeiro — devolve o dele.
        const outro = await this.envelopeVivo(tx, user.tenantId, a.id, tipo);
        if (outro) return { id: outro.id, repetido: true, a };
        throw new ConflictException({ message: 'O envelope mudou enquanto montava. Tente de novo.', code: 'CONTRATO_SITUACAO' });
      }
      await registrarEventoDaAdmissao(
        tx,
        user.tenantId,
        a.id,
        'contrato.montado',
        `${tipo === 'termo_imagem' ? 'Termo de imagem e voz montado' : 'Envelope do contrato montado'} ${modo === 'papel' ? 'para assinar no papel' : 'para assinar pela internet'}`,
        { id: user.colaboradorId, nome: user.nome ?? null },
      );
      await recalcularAdmissao(tx, user.tenantId, a.id);
      return { id: novo.id, repetido: false, a, modo, versaoTexto };
    });
    if (!r.repetido) {
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        unidadeId: r.a.unidadeId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'pessoas',
        acao: 'contrato.montar',
        entidadeTipo: 'contrato_envelope',
        entidadeId: r.id,
        detalhe: { admissaoId: r.a.id, tipo, modo: (r as any).modo, versaoTexto: (r as any).versaoTexto },
        origem: 'web',
      });
    }
    const [env] = await this.envelopesDaAdmissao(this.db, user, r.a, r.id);
    return { envelope: env, repetido: r.repetido };
  }

  private async envelopeVivo(conn: any, tenantId: string, admissaoId: string, tipo: string): Promise<{ id: string; modo: string } | null> {
    const [v] = linhas(
      await conn.execute(sql`
        select id::text as id, modo from contrato_envelope
         where admissao_id = ${admissaoId}::uuid and tenant_id = ${tenantId}::uuid and tipo = ${tipo}
           and situacao not in ('cancelado', 'vencido')
         limit 1`),
    );
    return v ?? null;
  }

  /** O envelope desta admissão, travado (a admissão já travada antes — a mesma ordem em todo caminho: admissão → envelope). */
  private async envelopeTravado(tx: any, tenantId: string, admissaoId: string, envId: string) {
    if (!UUID.test(String(envId ?? ''))) throw new NotFoundException('Envelope não encontrado.');
    const [e] = linhas(
      await tx.execute(sql`
        select id::text as id, tipo, modo, situacao, provedor_doc_token, documento_id::text as documento_id,
               assinante_loja_id::text as assinante_id, conteudo, conteudo_sha256, versao_texto
          from contrato_envelope
         where id = ${envId}::uuid and admissao_id = ${admissaoId}::uuid and tenant_id = ${tenantId}::uuid
         for update`),
    );
    if (!e) throw new NotFoundException('Envelope não encontrado.');
    return e;
  }

  // ── o PDF e o arquivo ─────────────────────────────────────────────────────────────────────────────────────────────

  /** GET …/:envId/pdf — o PDF do envelope (do conteúdo gravado: imprimir de novo dá o mesmo texto). */
  async pdf(user: AuthUser, unidade: string | null, admissaoId: string, envId: string): Promise<{ bytes: Buffer; nome: string }> {
    const a = await this.lerAdmissao(this.db, user.tenantId, unidade, admissaoId);
    if (!UUID.test(String(envId ?? ''))) throw new NotFoundException('Envelope não encontrado.');
    const [e] = linhas(
      await this.db.execute(sql`
        select id::text as id, tipo, modo, conteudo, conteudo_sha256, versao_texto from contrato_envelope
         where id = ${envId}::uuid and admissao_id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid`),
    );
    if (!e) throw new NotFoundException('Envelope não encontrado.');
    const bytes = await gerarPdfDoEnvelope({ envelopeId: e.id, conteudo: e.conteudo, conteudoSha256: e.conteudo_sha256, versaoTexto: e.versao_texto, modo: e.modo });
    return { bytes, nome: nomeDoPdfDoEnvelope(e.tipo, a.nome ?? a.primeiroNome) };
  }

  /**
   * GET …/:envId/ficha-do-uniforme — só a ficha de entregas do termo do uniforme (mig 607), do conteúdo gravado: a que vai no
   * envelope de papel, para quem assina pela internet e para quando a primeira encher. Só lê: nada muda no envelope.
   */
  async fichaDoUniforme(user: AuthUser, unidade: string | null, admissaoId: string, envId: string): Promise<{ bytes: Buffer; nome: string }> {
    const a = await this.lerAdmissao(this.db, user.tenantId, unidade, admissaoId);
    if (!UUID.test(String(envId ?? ''))) throw new NotFoundException('Envelope não encontrado.');
    const [e] = linhas(
      await this.db.execute(sql`
        select id::text as id, conteudo, conteudo_sha256, versao_texto from contrato_envelope
         where id = ${envId}::uuid and admissao_id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid`),
    );
    if (!e) throw new NotFoundException('Envelope não encontrado.');
    const bytes = await gerarPdfDaFicha({ envelopeId: e.id, conteudo: e.conteudo, conteudoSha256: e.conteudo_sha256, versaoTexto: e.versao_texto });
    if (!bytes) throw new NotFoundException('Este envelope não tem o termo do uniforme.');
    return { bytes, nome: nomeDoPdfDoEnvelope('ficha_uniforme', a.nome ?? a.primeiroNome) };
  }

  /** GET …/:envId/arquivo — a cópia assinada (o papel anexado ou o PDF do provedor), decifrada só agora. Auditado. */
  async arquivo(user: AuthUser, unidade: string | null, admissaoId: string, envId: string): Promise<{ bytes: Buffer; mime: string; nome: string }> {
    const a = await this.lerAdmissao(this.db, user.tenantId, unidade, admissaoId);
    if (!UUID.test(String(envId ?? ''))) throw new NotFoundException('Envelope não encontrado.');
    const [d] = linhas(
      await this.db.execute(sql`
        select e.tipo, d.mime, d.conteudo_cifrado from contrato_envelope e
          join admissao_documento d on d.id = e.documento_id and d.tenant_id = e.tenant_id and d.admissao_id = e.admissao_id
         where e.id = ${envId}::uuid and e.admissao_id = ${a.id}::uuid and e.tenant_id = ${user.tenantId}::uuid`),
    );
    if (!d) throw new NotFoundException('Este envelope ainda não tem a cópia assinada.');
    let bytes: Buffer;
    try {
      bytes = decifrarBytes(d.conteudo_cifrado);
    } catch {
      this.log.error(`Cópia assinada do envelope ${envId} não abriu (a chave de segredos mudou?).`);
      throw new ServiceUnavailableException({ message: 'Não deu para abrir a cópia guardada. Avise o suporte.', code: 'CONTRATO_SEM_CHAVE' });
    }
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      unidadeId: a.unidadeId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'pessoas',
      acao: 'contrato.baixar',
      entidadeTipo: 'contrato_envelope',
      entidadeId: envId,
      detalhe: { admissaoId: a.id, tipo: d.tipo },
      origem: 'web',
    });
    const ext = d.mime === 'application/pdf' ? 'pdf' : d.mime === 'image/png' ? 'png' : d.mime === 'image/webp' ? 'webp' : 'jpg';
    const base = nomeDoPdfDoEnvelope(d.tipo, a.nome ?? a.primeiroNome).replace(/\.pdf$/, '');
    return { bytes, mime: d.mime, nome: `${base}-assinado.${ext}` };
  }

  // ── no papel ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /** POST …/:envId/impresso — pronto → impresso (imprimir de novo só atualiza a hora). */
  async impresso(user: AuthUser, unidade: string | null, admissaoId: string, envId: string) {
    const r = await this.db.transaction(async (tx: any) => {
      const a = await this.lerAdmissao(tx, user.tenantId, unidade, admissaoId, true);
      const e = await this.envelopeTravado(tx, user.tenantId, a.id, envId);
      if (e.modo !== 'papel' || !['pronto', 'impresso'].includes(e.situacao)) {
        throw new ConflictException({ message: this.porQueNaoDa(e.situacao, 'imprimir'), code: 'CONTRATO_SITUACAO' });
      }
      await tx.execute(sql`
        update contrato_envelope set situacao = 'impresso', impresso_em = clock_timestamp(), impresso_por = ${user.colaboradorId ?? null}::uuid
         where id = ${e.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
      if (e.situacao === 'pronto') {
        await registrarEventoDaAdmissao(
          tx,
          user.tenantId,
          a.id,
          'contrato.impresso',
          e.tipo === 'termo_imagem' ? 'Termo de imagem e voz impresso para assinar' : 'Envelope do contrato impresso para assinar',
          { id: user.colaboradorId, nome: user.nome ?? null },
        );
      }
      await recalcularAdmissao(tx, user.tenantId, a.id);
      return { a, primeiraVez: e.situacao === 'pronto' };
    });
    if (r.primeiraVez) {
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        unidadeId: r.a.unidadeId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'pessoas',
        acao: 'contrato.impresso',
        entidadeTipo: 'contrato_envelope',
        entidadeId: envId,
        detalhe: { admissaoId: r.a.id },
        origem: 'web',
      });
    }
    const [env] = await this.envelopesDaAdmissao(this.db, user, r.a, envId);
    return { envelope: env };
  }

  /**
   * POST …/:envId/anexar (multipart, campo `arquivo`) — a cópia do papel assinado: até 5 MB, foto ou PDF pelos bytes (V127),
   * cifrada. Vira o documento vigente do tipo (o anterior fica marcado como substituído) e o envelope fica `anexado`; os itens
   * "contrato" e "vt" ficam feitos na mesma transação (`recalcularAdmissao`).
   */
  async anexar(user: AuthUser, unidade: string | null, admissaoId: string, envId: string, file?: { buffer?: Buffer; size?: number }) {
    const bytes = file?.buffer;
    if (!bytes || !bytes.length) {
      throw new BadRequestException({ message: 'Escolha a foto ou o PDF do papel assinado.', code: 'CONTRATO_ARQUIVO_INVALIDO' });
    }
    if (bytes.length > LIMITE_DO_ARQUIVO_ASSINADO) {
      throw new BadRequestException({ message: 'O arquivo passa de 5 MB. Mande a foto ou o PDF com até 5 MB.', code: 'CONTRATO_ARQUIVO_GRANDE' });
    }
    const mime = tipoPelosBytes(bytes);
    if (!mime) {
      throw new BadRequestException({
        message: 'O arquivo não é foto nem PDF. Mande a foto (JPG, PNG ou WebP) ou o PDF do papel assinado.',
        code: 'CONTRATO_ARQUIVO_INVALIDO',
      });
    }
    let cifrado: string;
    try {
      cifrado = cifrar(bytes);
    } catch {
      throw new ServiceUnavailableException({ message: 'O servidor não está pronto para guardar arquivos. Avise o suporte.', code: 'CONTRATO_SEM_CHAVE' });
    }
    const sha = sha256DosBytes(bytes);
    const r = await this.db.transaction(async (tx: any) => {
      const a = await this.lerAdmissao(tx, user.tenantId, unidade, admissaoId, true);
      const e = await this.envelopeTravado(tx, user.tenantId, a.id, envId);
      if (e.modo !== 'papel' || !['pronto', 'impresso'].includes(e.situacao)) {
        throw new ConflictException({ message: this.porQueNaoDa(e.situacao, 'anexar'), code: 'CONTRATO_SITUACAO' });
      }
      const tipoDoc = e.tipo === 'termo_imagem' ? 'termo_imagem_assinado' : 'contrato_assinado';
      await tx.execute(sql`
        update admissao_documento set substituido_em = clock_timestamp()
         where admissao_id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid and tipo = ${tipoDoc} and substituido_em is null`);
      const [doc] = linhas(
        await tx.execute(sql`
          insert into admissao_documento (tenant_id, admissao_id, tipo, mime, bytes, sha256, conteudo_cifrado, enviado_por, enviado_por_id)
          values (${user.tenantId}::uuid, ${a.id}::uuid, ${tipoDoc}, ${mime}, ${bytes.length}, ${sha}, ${cifrado}, 'loja',
                  ${user.colaboradorId ?? null}::uuid)
          returning id::text as id`),
      );
      await tx.execute(sql`
        update contrato_envelope
           set situacao = 'anexado', anexado_em = clock_timestamp(), anexado_por = ${user.colaboradorId ?? null}::uuid,
               documento_id = ${doc.id}::uuid, impresso_em = coalesce(impresso_em, clock_timestamp()),
               impresso_por = coalesce(impresso_por, ${user.colaboradorId ?? null}::uuid)
         where id = ${e.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
      await registrarEventoDaAdmissao(
        tx,
        user.tenantId,
        a.id,
        'contrato.anexado',
        e.tipo === 'termo_imagem' ? 'Cópia do termo de imagem e voz assinado anexada' : 'Cópia do contrato assinado no papel anexada',
        { id: user.colaboradorId, nome: user.nome ?? null },
      );
      await recalcularAdmissao(tx, user.tenantId, a.id);
      return { a, tipo: e.tipo };
    });
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      unidadeId: r.a.unidadeId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'pessoas',
      acao: 'contrato.anexar',
      entidadeTipo: 'contrato_envelope',
      entidadeId: envId,
      detalhe: { admissaoId: r.a.id, tipo: r.tipo, formato: mime, bytes: bytes.length },
      origem: 'web',
    });
    const [env] = await this.envelopesDaAdmissao(this.db, user, r.a, envId);
    return { envelope: env };
  }

  /**
   * POST …/:envId/cancelar — refazer: cancela o que ainda não foi assinado (e o termo recusado, para pedir de novo). O
   * assinado ou anexado não se cancela (é contrato que vale: a mudança é por termo aditivo). Com o documento na ZapSign, a
   * recusa lá vai DEPOIS do commit; falhou, a rotina tenta de novo.
   */
  async cancelar(user: AuthUser, unidade: string | null, admissaoId: string, envId: string) {
    const r = await this.db.transaction(async (tx: any) => {
      const a = await this.lerAdmissao(tx, user.tenantId, unidade, admissaoId, true);
      const e = await this.envelopeTravado(tx, user.tenantId, a.id, envId);
      if (e.situacao === 'cancelado') return { a, e, repetido: true };
      if (!['pronto', 'impresso', 'rascunho', 'enviado', 'recusado'].includes(e.situacao)) {
        throw new ConflictException({ message: this.porQueNaoDa(e.situacao, 'cancelar'), code: 'CONTRATO_SITUACAO' });
      }
      await tx.execute(sql`
        update contrato_envelope
           set situacao = 'cancelado', erro = null,
               proxima_consulta_em = case when provedor_doc_token is not null then clock_timestamp() else null end, consultas = 0,
               enviado_em = case when provedor_doc_token is not null then enviado_em else null end
         where id = ${e.id}::uuid and tenant_id = ${user.tenantId}::uuid`);
      await registrarEventoDaAdmissao(
        tx,
        user.tenantId,
        a.id,
        'contrato.cancelado',
        e.tipo === 'termo_imagem' ? 'Termo de imagem e voz cancelado' : 'Envelope do contrato cancelado',
        { id: user.colaboradorId, nome: user.nome ?? null },
      );
      await recalcularAdmissao(tx, user.tenantId, a.id);
      return { a, e, repetido: false };
    });
    if (!r.repetido) {
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        unidadeId: r.a.unidadeId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'pessoas',
        acao: 'contrato.cancelar',
        entidadeTipo: 'contrato_envelope',
        entidadeId: envId,
        detalhe: { admissaoId: r.a.id, situacaoAntes: r.e.situacao },
        origem: 'web',
      });
      if (r.e.provedor_doc_token) await this.fecharNoProvedor(r.e.id, user.tenantId, r.e.provedor_doc_token, 'Cancelado pela loja');
    }
    const [env] = await this.envelopesDaAdmissao(this.db, user, r.a, envId);
    return { envelope: env };
  }

  private porQueNaoDa(situacao: string, acao: 'imprimir' | 'anexar' | 'cancelar' | 'enviar'): string {
    if (situacao === 'anexado' || situacao === 'assinado') {
      return acao === 'cancelar'
        ? 'O envelope já está assinado: ele vale. Para mudar o contrato, faça um termo aditivo.'
        : 'O envelope já está assinado.';
    }
    if (situacao === 'cancelado' || situacao === 'vencido') return 'Este envelope não vale mais. Monte um novo.';
    if (acao === 'enviar') return 'Este envelope já foi mandado.';
    return 'Este envelope é para assinar pela internet.';
  }

  // ── pela internet ─────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * POST …/:envId/enviar — cria o documento na ZapSign (o PDF do envelope, a pessoa e quem assina pela loja, nessa ordem) e
   * manda o link à pessoa pelo WhatsApp da loja. Quem assina pela loja assina pelo botão "Assinar pela loja" da gaveta.
   * A vez se reserva ANTES (o `enviado_em` numa gravação condicional; vale 2 min) e a ZapSign é chamada FORA da transação.
   */
  async enviar(user: AuthUser, unidade: string | null, admissaoId: string, envId: string) {
    if (!configDaZapsign()) throw new BadRequestException({ message: 'A DMS ainda não ligou a conta da assinatura.', code: 'CONTRATO_SEM_CONTA' });
    const a = await this.lerAdmissao(this.db, user.tenantId, unidade, admissaoId);
    if (!UUID.test(String(envId ?? ''))) throw new NotFoundException('Envelope não encontrado.');
    const [e0] = linhas(
      await this.db.execute(sql`
        select id::text as id, tipo, modo, situacao, assinante_loja_id::text as assinante_id from contrato_envelope
         where id = ${envId}::uuid and admissao_id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid`),
    );
    if (!e0) throw new NotFoundException('Envelope não encontrado.');
    if (e0.modo !== 'eletronico') throw new ConflictException({ message: 'Este envelope é para assinar no papel.', code: 'CONTRATO_SITUACAO' });
    if (e0.situacao === 'enviado') {
      const [env] = await this.envelopesDaAdmissao(this.db, user, a, envId);
      return { envelope: env, envio: null, waMe: null, repetido: true };
    }
    if (e0.situacao !== 'rascunho') throw new ConflictException({ message: this.porQueNaoDa(e0.situacao, 'enviar'), code: 'CONTRATO_SITUACAO' });
    if (a.situacao === 'encerrada') {
      throw new ConflictException({ message: 'A admissão está encerrada: não dá para mandar o contrato.', code: 'CONTRATO_ENCERRADA' });
    }
    if (a.menor18) {
      throw new BadRequestException({
        message: 'Quem tem menos de 18 anos assina no papel, junto com o responsável legal. Cancele este envelope e imprima um novo.',
        code: 'CONTRATO_MENOR_NO_PAPEL',
      });
    }
    const ajuste = a.unidadeId ? await lerAjusteDaAssinatura(this.db, user.tenantId, a.unidadeId) : null;
    if (!ajuste?.eletronica) {
      throw new BadRequestException({ message: 'A assinatura pela internet está desligada nos Ajustes. Imprima o envelope.', code: 'CONTRATO_DESLIGADA' });
    }
    const telPessoa = telefoneCadastro(a.telefone);
    if (telPessoa.length < 10) {
      throw new BadRequestException({
        message: 'Sem o celular da pessoa, o link não tem para onde ir. Imprima o envelope para assinar no papel.',
        code: 'CONTRATO_SEM_TELEFONE',
      });
    }
    const [assinante] = e0.assinante_id ? await pessoasQuePodemAssinar(this.db, user.tenantId, a.unidadeId!, e0.assinante_id) : [];
    if (!assinante) {
      throw new ConflictException({
        message: 'Quem assina pela loja mudou depois de montar. Cancele o envelope e monte de novo.',
        code: 'CONTRATO_ASSINANTE_MUDOU',
      });
    }
    const empresa = await this.lerEmpregadora(this.db, user.tenantId, a.unidadeId);

    // A vez: só um envio por vez (o duplo toque, duas abas). Uma vez presa há mais de 2 min (o processo caiu) se libera.
    const [vez] = linhas(
      await this.db.execute(sql`
        update contrato_envelope set enviado_em = clock_timestamp(), erro = null
         where id = ${envId}::uuid and tenant_id = ${user.tenantId}::uuid and situacao = 'rascunho' and provedor_doc_token is null
           and (enviado_em is null or enviado_em < clock_timestamp() - interval '2 minutes')
        returning ${PEGA('enviado_em')} as vez, conteudo, conteudo_sha256, versao_texto, tipo`),
    );
    if (!vez) throw new ConflictException({ message: 'O envelope já está sendo mandado. Espere um pouco.', code: 'CONTRATO_ENVIANDO' });

    const soltar = async (motivo: string) => {
      await this.db.execute(sql`
        update contrato_envelope set enviado_em = null, erro = ${motivo.slice(0, 500)}
         where id = ${envId}::uuid and tenant_id = ${user.tenantId}::uuid and situacao = 'rascunho'
           and ${PEGA('enviado_em')} = ${vez.vez}`);
    };
    const venceEm = new Date(Date.now() + ajuste.prazoDias * 24 * 60 * 60 * 1000);
    let criado;
    try {
      const pdf = await gerarPdfDoEnvelope({
        envelopeId: envId,
        conteudo: vez.conteudo,
        conteudoSha256: vez.conteudo_sha256,
        versaoTexto: vez.versao_texto,
        modo: 'eletronico',
      });
      criado = await this.zapsign.criar({
        nome: `${vez.tipo === 'termo_imagem' ? 'Termo de imagem e voz' : 'Contrato e documentos'} · ${a.nome ?? a.primeiroNome}`,
        pdf,
        externalId: envId,
        venceEm,
        permitirRecusa: vez.tipo === 'termo_imagem',
        signatarios: [
          { nome: a.nome ?? a.primeiroNome, telefone: telPessoa, externalId: 'pessoa', ordem: 1, qualificacao: 'Empregado(a)' },
          {
            nome: assinante.nome,
            telefone: telefoneCadastro(assinante.telefone).length >= 10 ? telefoneCadastro(assinante.telefone) : null,
            externalId: 'loja',
            ordem: 2,
            qualificacao: `Pela ${empresa.razaoSocial}`,
          },
        ],
      });
    } catch (err: any) {
      const motivo = err instanceof ErroDaZapsign ? err.motivo : 'Não deu para montar o PDF do envelope.';
      if (!(err instanceof ErroDaZapsign)) this.log.error(`Envio do envelope ${envId}: ${String(err?.message ?? err).slice(0, 200)}`);
      await soltar(motivo);
      throw new BadGatewayException({ message: `${motivo} Tente de novo em alguns minutos.`, code: 'CONTRATO_ZAPSIGN' });
    }
    const sig = signatariosDoEnvelope(criado);
    const linkPessoa = linkDeAssinaturaValido(sig.pessoa?.signUrl ?? null);
    const linkLoja = linkDeAssinaturaValido(sig.loja?.signUrl ?? null);
    if (!linkPessoa) {
      await soltar('A ZapSign não devolveu o link de assinatura.');
      await this.zapsign.recusar(criado.token, 'Envio incompleto').catch(() => undefined);
      throw new BadGatewayException({ message: 'A ZapSign não devolveu o link de assinatura. Tente de novo.', code: 'CONTRATO_ZAPSIGN' });
    }
    const gravou = await this.db.transaction(async (tx: any) => {
      await this.lerAdmissao(tx, user.tenantId, unidade, admissaoId, true);
      const [g] = linhas(
        await tx.execute(sql`
          update contrato_envelope
             set situacao = 'enviado', provedor = 'zapsign', provedor_doc_token = ${criado.token}, link_pessoa = ${linkPessoa},
                 link_loja = ${linkLoja}, vence_em = ${venceEm.toISOString()}::timestamptz,
                 proxima_consulta_em = clock_timestamp() + interval '10 minutes', consultas = 0, erro = null,
                 provas = ${JSON.stringify({ pessoa: { status: sig.pessoa?.status ?? null }, loja: { status: sig.loja?.status ?? null } })}::jsonb
           where id = ${envId}::uuid and tenant_id = ${user.tenantId}::uuid and situacao = 'rascunho'
             and ${PEGA('enviado_em')} = ${vez.vez}
          returning id`),
      );
      if (!g) return false;
      await registrarEventoDaAdmissao(
        tx,
        user.tenantId,
        a.id,
        'contrato.enviado',
        `${vez.tipo === 'termo_imagem' ? 'Termo de imagem e voz mandado' : 'Contrato mandado'} para assinar pela internet; vale até ${diaMes(venceEm)}`,
        { id: user.colaboradorId, nome: user.nome ?? null },
      );
      await recalcularAdmissao(tx, user.tenantId, a.id);
      return true;
    });
    if (!gravou) {
      // Cancelado (ou mudado) enquanto a ZapSign respondia: o documento de lá não serve — recusa e avisa.
      await this.zapsign.recusar(criado.token, 'Cancelado pela loja').catch(() => undefined);
      throw new ConflictException({ message: 'O envelope mudou enquanto era mandado. Abra de novo a gaveta.', code: 'CONTRATO_SITUACAO' });
    }
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      unidadeId: a.unidadeId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'pessoas',
      acao: 'contrato.enviar',
      entidadeTipo: 'contrato_envelope',
      entidadeId: envId,
      detalhe: { admissaoId: a.id, tipo: vez.tipo, prazoDias: ajuste.prazoDias },
      origem: 'web',
    });
    // O link à pessoa pelo WhatsApp da loja — depois do commit (V167); o resultado fica nas provas e volta à tela.
    const partes = this.mensagemDoLink(vez.tipo, a.primeiroNome, empresa.empresaNome, vez.conteudo, venceEm, linkPessoa);
    const envio = await mandarAoTrabalhador(this.deps(), user.tenantId, a.telefone, partes);
    await this.anotarEnvio(envId, user.tenantId, a.id, a.primeiroNome, envio.resultado, 'link');
    const [env] = await this.envelopesDaAdmissao(this.db, user, a, envId);
    return { envelope: env, envio: envio.resultado, waMe: envio.waMe, repetido: false };
  }

  /** As mensagens do link (protótipo, aba "Contrato e assinatura", cena "No celular da pessoa", linhas 3230 e 3231). */
  private mensagemDoLink(tipo: string, primeiro: string, empresa: string, conteudo: any, venceEm: Date, link: string): ParteDaMensagem[] {
    if (tipo === 'termo_imagem') {
      return [
        {
          texto:
            `À parte, o termo de uso de imagem e voz que você pediu. É opcional: dizer não muda nada. Assine até ${diaMes(venceEm)}.\n` +
            AVISO_DE_ACEITE,
          link: { url: link, rotulo: 'Abrir o termo' },
        },
      ];
    }
    const docs: any[] = Array.isArray(conteudo?.documentos) ? conteudo.documentos : [];
    const NOME: Record<string, string> = { contrato: 'o contrato', vt: 'a declaração do vale-transporte', uniforme: 'o termo do uniforme' };
    const nomes = docs.map((d) => NOME[d.codigo] ?? 'o regulamento interno da loja');
    return [
      {
        texto:
          `${primeiro}, seu contrato com a ${empresa} está pronto para assinar: ${listaComE(nomes)}. Assine até ${diaMes(venceEm)}.\n` +
          AVISO_DE_ACEITE,
        link: { url: link, rotulo: 'Abrir para assinar' },
      },
    ];
  }

  /** O lembrete (a mensagem não está no protótipo; o botão sim: "Mandar um lembrete à Carla"). */
  private mensagemDoLembrete(tipo: string, primeiro: string, empresa: string, venceEm: Date, link: string): ParteDaMensagem[] {
    const oQue = tipo === 'termo_imagem' ? 'o termo de uso de imagem e voz' : 'o seu contrato';
    return [
      {
        texto: `${primeiro}, falta assinar ${oQue} com a ${empresa}. O link vale até ${diaMes(venceEm)}.\n${AVISO_DE_ACEITE}`,
        link: { url: link, rotulo: 'Abrir para assinar' },
      },
    ];
  }

  private deps() {
    return { db: this.db, cloud: this.cloud, whatsapp: this.whatsapp, log: this.log };
  }

  /** Grava o resultado de uma mensagem à pessoa nas provas do envelope e no histórico da admissão. */
  private async anotarEnvio(envId: string, tenantId: string, admissaoId: string, primeiro: string, resultado: ResultadoDoEnvio, oQue: 'link' | 'lembrete' | 'pdf') {
    const chave = oQue === 'pdf' ? 'pdfAoTrabalhador' : oQue === 'lembrete' ? 'lembreteAoTrabalhador' : 'envioAoTrabalhador';
    const porque: Record<ResultadoDoEnvio, string> = {
      enviado: '',
      fora_da_janela: 'a conversa está fora da janela de 24 h',
      equipe_na_conversa: 'a equipe está na conversa',
      sem_telefone: 'falta o celular',
      falhou: 'o WhatsApp da loja falhou',
    };
    const oQueTexto = oQue === 'pdf' ? 'O PDF assinado' : oQue === 'lembrete' ? 'O lembrete de assinatura' : 'O link de assinatura';
    const texto =
      resultado === 'enviado'
        ? `${oQueTexto} foi ao WhatsApp de ${primeiro}`
        : `${oQueTexto} não saiu pelo WhatsApp da loja: ${porque[resultado]}`;
    try {
      await this.db.transaction(async (tx: any) => {
        await tx.execute(sql`
          update contrato_envelope set provas = coalesce(provas, '{}'::jsonb) || jsonb_build_object(${chave}::text, ${resultado}::text)
           where id = ${envId}::uuid and tenant_id = ${tenantId}::uuid`);
        await registrarEventoDaAdmissao(tx, tenantId, admissaoId, `contrato.${oQue}`, texto);
      });
    } catch (e: any) {
      this.log.warn(`Não deu para anotar o envio (${oQue}) do envelope ${envId}: ${e?.code ?? e?.message ?? e}`);
    }
  }

  /** POST …/:envId/lembrete — "Mandar um lembrete à Carla". Reserva a vez (um a cada 10 min) e manda o link de novo. */
  async lembrete(user: AuthUser, unidade: string | null, admissaoId: string, envId: string) {
    const a = await this.lerAdmissao(this.db, user.tenantId, unidade, admissaoId);
    if (!UUID.test(String(envId ?? ''))) throw new NotFoundException('Envelope não encontrado.');
    const [e] = linhas(
      await this.db.execute(sql`
        update contrato_envelope set lembrete_em = clock_timestamp()
         where id = ${envId}::uuid and admissao_id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid
           and situacao = 'enviado' and assinado_pessoa_em is null and link_pessoa is not null and vence_em > clock_timestamp()
           and (lembrete_em is null or lembrete_em < clock_timestamp() - interval '10 minutes')
        returning tipo, link_pessoa, vence_em`),
    );
    if (!e) {
      throw new ConflictException({
        message: 'Agora não dá para lembrar: um lembrete acabou de sair, a pessoa já assinou ou o envelope não está esperando a assinatura.',
        code: 'CONTRATO_LEMBRETE',
      });
    }
    const empresa = await this.lerEmpregadora(this.db, user.tenantId, a.unidadeId);
    const envio = await mandarAoTrabalhador(
      this.deps(),
      user.tenantId,
      a.telefone,
      this.mensagemDoLembrete(e.tipo, a.primeiroNome, empresa.empresaNome, new Date(e.vence_em), e.link_pessoa),
    );
    await this.anotarEnvio(envId, user.tenantId, a.id, a.primeiroNome, envio.resultado, 'lembrete');
    const [env] = await this.envelopesDaAdmissao(this.db, user, a, envId);
    return { envelope: env, envio: envio.resultado, waMe: envio.waMe };
  }

  /** POST …/:envId/conferir — "Conferir agora": consulta a ZapSign já (no máximo uma vez a cada 30 s por envelope). */
  async conferirAgora(user: AuthUser, unidade: string | null, admissaoId: string, envId: string) {
    const a = await this.lerAdmissao(this.db, user.tenantId, unidade, admissaoId);
    if (!UUID.test(String(envId ?? ''))) throw new NotFoundException('Envelope não encontrado.');
    if (!configDaZapsign()) throw new BadRequestException({ message: 'A DMS ainda não ligou a conta da assinatura.', code: 'CONTRATO_SEM_CONTA' });
    const [pega] = linhas(
      await this.db.execute(sql`
        update contrato_envelope
           set consultado_em = clock_timestamp(), proxima_consulta_em = clock_timestamp() + interval '10 minutes', consultas = consultas + 1
         where id = ${envId}::uuid and admissao_id = ${a.id}::uuid and tenant_id = ${user.tenantId}::uuid and situacao = 'enviado'
           and (consultado_em is null or consultado_em < clock_timestamp() - interval '30 seconds')
        returning id::text as id, tenant_id::text as tenant_id, ${PEGA('consultado_em')} as pega`),
    );
    if (pega) await this.consultarEnvelope(pega);
    const [env] = await this.envelopesDaAdmissao(this.db, user, a, envId);
    if (!env) throw new NotFoundException('Envelope não encontrado.');
    return { envelope: env };
  }

  // ── a rotina ──────────────────────────────────────────────────────────────────────────────────────────────────────

  // ONDE RODA: só na nuvem (o contrato é só nuvem, mig 584; a guarda abaixo sai cedo no servidor da loja). A cada 5 minutos
  // no relógio (não recomeça a cada deploy — V104): consulta na ZapSign os envelopes `enviado` com a próxima consulta vencida
  // (o índice `ix_contrato_envelope_consulta`; a condição no `where` — V84) e fecha lá os cancelados e vencidos. `soDaEmpresa`
  // é só do teste (V32).
  @Cron('0 */5 * * * *', { timeZone: 'America/Sao_Paulo' })
  async rodarConsultas(soDaEmpresa?: string): Promise<{ consultados: number; fechados: number }> {
    const fim = { consultados: 0, fechados: 0 };
    if (ehServidorLocal() || this.rodando || !configDaZapsign()) return fim;
    this.rodando = true;
    try {
      const pegas = linhas(
        await this.db.execute(sql`
          with alvo as (
            select id from contrato_envelope
             where situacao = 'enviado' and proxima_consulta_em <= clock_timestamp()
               ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}
             order by proxima_consulta_em, id
             limit ${TAMANHO_DO_LOTE}
             for update skip locked)
          update contrato_envelope e
             set consultado_em = clock_timestamp(), proxima_consulta_em = clock_timestamp() + interval '10 minutes',
                 consultas = e.consultas + 1
            from alvo where e.id = alvo.id
          returning e.id::text as id, e.tenant_id::text as tenant_id, ${PEGA('e.consultado_em')} as pega`),
      );
      for (const p of pegas) {
        try {
          await this.consultarEnvelope(p);
          fim.consultados++;
        } catch (e: any) {
          this.log.error(`Consulta do envelope ${p.id} falhou: ${String(e?.message ?? e).slice(0, 200)}`);
        }
      }
      const fechar = linhas(
        await this.db.execute(sql`
          with alvo as (
            select id from contrato_envelope
             where situacao in ('cancelado', 'vencido') and provedor_doc_token is not null and proxima_consulta_em <= clock_timestamp()
               ${soDaEmpresa ? sql`and tenant_id = ${soDaEmpresa}::uuid` : sql``}
             order by proxima_consulta_em, id
             limit ${TAMANHO_DO_LOTE}
             for update skip locked)
          update contrato_envelope e
             set consultado_em = clock_timestamp(), proxima_consulta_em = clock_timestamp() + interval '15 minutes',
                 consultas = e.consultas + 1
            from alvo where e.id = alvo.id
          returning e.id::text as id, e.tenant_id::text as tenant_id, e.provedor_doc_token as token, e.situacao, e.consultas`),
      );
      for (const f of fechar) {
        if (await this.fecharNoProvedor(f.id, f.tenant_id, f.token, f.situacao === 'vencido' ? 'Prazo vencido' : 'Cancelado pela loja', Number(f.consultas)))
          fim.fechados++;
      }
    } finally {
      this.rodando = false;
    }
    return fim;
  }

  /**
   * Fecha o documento na ZapSign (o envelope cancelado ou vencido no Regem). Deu certo (ou o documento não existe mais): a
   * marca `fechadoNoProvedor` e sai da fila. Falhou: fica para a próxima volta; depois de 8 tentativas, desiste com o erro
   * (o link já não vale no Regem). Nunca lança.
   */
  private async fecharNoProvedor(envId: string, tenantId: string, token: string, motivo: string, tentativas = 1): Promise<boolean> {
    let fechado = false;
    let erro: string | null = null;
    try {
      await this.zapsign.recusar(token, motivo);
      fechado = true;
    } catch (e: any) {
      if (e instanceof ErroDaZapsign && e.status === 404) fechado = true;
      else erro = e instanceof ErroDaZapsign ? e.motivo : 'Não deu para fechar o documento na ZapSign.';
    }
    try {
      if (fechado) {
        await this.db.execute(sql`
          update contrato_envelope
             set proxima_consulta_em = null, provas = coalesce(provas, '{}'::jsonb) || '{"fechadoNoProvedor": true}'::jsonb
           where id = ${envId}::uuid and tenant_id = ${tenantId}::uuid and situacao in ('cancelado', 'vencido')`);
      } else if (tentativas >= 8) {
        await this.db.execute(sql`
          update contrato_envelope
             set proxima_consulta_em = null, erro = ${`Não deu para fechar o documento na ZapSign (${erro}). O link já não vale no Regem.`.slice(0, 500)}
           where id = ${envId}::uuid and tenant_id = ${tenantId}::uuid and situacao in ('cancelado', 'vencido')`);
      }
    } catch (e: any) {
      this.log.warn(`Não deu para anotar o fechamento do envelope ${envId}: ${e?.code ?? e?.message ?? e}`);
    }
    return fechado;
  }

  /**
   * Fecha na ZapSign os envelopes que o ENCERRAR da admissão cancelou (`AdmissaoService.encerrar`). Roda DEPOIS do commit do
   * encerramento (V167): o encerramento já deixou cada envelope com documento lá na fila da rotina
   * (`proxima_consulta_em` = agora), então esta é só a primeira tentativa, na hora. Pega a vez como a rotina (`for update
   * skip locked`, a próxima volta em 15 min, a tentativa contada) para as duas não chamarem a ZapSign juntas; o que falhar a
   * rotina tenta de novo, e depois de 8 tentativas o `erro` fica no envelope (V147). Sem a conta da ZapSign: nada a fazer.
   * Nunca lança.
   */
  async fecharNoProvedorOsDaAdmissao(tenantId: string, admissaoId: string): Promise<number> {
    if (!configDaZapsign()) return 0;
    let fechados = 0;
    try {
      const fechar = linhas(
        await this.db.execute(sql`
          with alvo as (
            select id from contrato_envelope
             where tenant_id = ${tenantId}::uuid and admissao_id = ${admissaoId}::uuid and situacao = 'cancelado'
               and provedor_doc_token is not null and proxima_consulta_em <= clock_timestamp()
             order by id
             for update skip locked)
          update contrato_envelope e
             set consultado_em = clock_timestamp(), proxima_consulta_em = clock_timestamp() + interval '15 minutes',
                 consultas = e.consultas + 1
            from alvo where e.id = alvo.id
          returning e.id::text as id, e.provedor_doc_token as token, e.consultas`),
      );
      for (const f of fechar) {
        if (await this.fecharNoProvedor(f.id, tenantId, f.token, 'Admissão encerrada pela loja', Number(f.consultas))) fechados++;
      }
    } catch (e: any) {
      // A fila continua no banco: a rotina tenta de novo.
      this.log.warn(`Fechar na ZapSign os envelopes da admissão ${admissaoId}: ${e?.code ?? String(e?.message ?? e).slice(0, 200)}`);
    }
    return fechados;
  }

  /**
   * Consulta UM envelope já pego (a `pega` = o `consultado_em` gravado na pega, em microssegundos). A rede vem antes; a
   * gravação confere que a pega ainda é a mesma e a situação ainda `enviado` (V129) — outro caminho que mexeu ganha.
   */
  private async consultarEnvelope(p: { id: string; tenant_id: string; pega: string }): Promise<void> {
    const [e] = linhas(
      await this.db.execute(sql`
        select e.id::text as id, e.tenant_id::text as tenant_id, e.admissao_id::text as admissao_id, e.tipo, e.situacao,
               e.provedor_doc_token as token, e.enviado_em, e.vence_em, e.lembrete_em, e.link_pessoa, e.assinado_pessoa_em,
               e.assinado_loja_em, e.provas, e.consultas, e.assinante_loja_id::text as assinante_id, e.unidade_id::text as unidade_id,
               c.telefone, cl.nome as assinante_nome,
               split_part(btrim(coalesce(dp.nome_social, dp.nome_civil, c.nome, '')), ' ', 1) as primeiro_nome,
               coalesce(dp.nome_civil, c.nome) as nome
          from contrato_envelope e
          join admissao a on a.id = e.admissao_id and a.tenant_id = e.tenant_id
          join colaborador c on c.id = a.colaborador_id and c.tenant_id = a.tenant_id
          left join colaborador_dados_pessoais dp on dp.colaborador_id = a.colaborador_id and dp.tenant_id = a.tenant_id
          left join colaborador cl on cl.id = e.assinante_loja_id and cl.tenant_id = e.tenant_id
         where e.id = ${p.id}::uuid and e.tenant_id = ${p.tenant_id}::uuid`),
    );
    if (!e || e.situacao !== 'enviado' || !e.token) return;
    const primeiro = String(e.primeiro_nome ?? '').trim() || 'A pessoa';
    const daPega = sql`id = ${e.id}::uuid and tenant_id = ${e.tenant_id}::uuid and situacao = 'enviado' and ${PEGA('consultado_em')} = ${p.pega}`;

    const falhou = async (motivo: string) => {
      const falhas = Number(e.consultas) || 1;
      await this.db.execute(sql`
        update contrato_envelope
           set erro = ${motivo.slice(0, 500)},
               proxima_consulta_em = clock_timestamp() + make_interval(mins => ${esperaDepoisDaFalha(falhas)}::int)
         where ${daPega}`);
    };

    let doc;
    try {
      doc = await this.zapsign.detalhar(e.token);
    } catch (err: any) {
      if (err instanceof ErroDaZapsign && err.status === 404) {
        await this.encerrarSemAssinar(e, p.pega, 'cancelado', 'O documento não existe mais na ZapSign. Monte o envelope de novo ou imprima.', primeiro);
        return;
      }
      await falhou(err instanceof ErroDaZapsign ? err.motivo : 'Não deu para consultar a ZapSign.');
      return;
    }

    if (doc.apagado) {
      await this.encerrarSemAssinar(e, p.pega, 'cancelado', 'O documento foi apagado na ZapSign. Monte o envelope de novo ou imprima.', primeiro);
      return;
    }
    if (documentoRecusado(doc)) {
      if (e.tipo === 'termo_imagem') await this.encerrarSemAssinar(e, p.pega, 'recusado', null, primeiro);
      else await this.encerrarSemAssinar(e, p.pega, 'cancelado', 'A assinatura foi recusada na ZapSign. Monte o envelope de novo ou imprima.', primeiro);
      return;
    }

    const sig = signatariosDoEnvelope(doc);
    const provasAntes = e.provas && typeof e.provas === 'object' ? e.provas : {};
    const parteDaProva = (s: typeof sig.pessoa, antes: any) => ({
      ...(antes ?? {}),
      status: s?.status ?? antes?.status ?? null,
      abertoEm:
        antes?.abertoEm ??
        (s && (s.vezesVisto > 0 || s.status === 'link-opened' || s.status === 'signed') ? (dataDeFora(s.ultimaVisitaEm) ?? new Date().toISOString()) : null),
      assinadoEm: dataDeFora(s?.assinadoEm) ?? antes?.assinadoEm ?? null,
      vezesVisto: s?.vezesVisto ?? antes?.vezesVisto ?? 0,
    });
    const provas: any = { ...provasAntes, pessoa: parteDaProva(sig.pessoa, provasAntes.pessoa), loja: parteDaProva(sig.loja, provasAntes.loja) };
    const pessoaAssinou = sig.pessoa?.status === 'signed' || !!sig.pessoa?.assinadoEm;
    const lojaAssinou = sig.loja?.status === 'signed' || !!sig.loja?.assinadoEm;

    if (String(doc.status).toLowerCase() === 'signed') {
      await this.guardarAssinado(e, p.pega, doc.signedFile, sig, provas, primeiro, falhou);
      return;
    }

    // Ainda falta assinar.
    const agora = Date.now();
    const venceEm = e.vence_em ? new Date(e.vence_em) : null;
    if (venceEm && venceEm.getTime() <= agora) {
      await this.encerrarSemAssinar(e, p.pega, 'vencido', null, primeiro, provas);
      return;
    }
    const lembrar =
      !pessoaAssinou && !e.lembrete_em && !!e.link_pessoa && !!venceEm && !!e.enviado_em && agora >= horaDoLembrete(new Date(e.enviado_em), venceEm).getTime();
    const espera = pessoaAssinou && !lojaAssinou ? 5 : 10;
    const novidades: { tipo: string; texto: string }[] = [];
    if (pessoaAssinou && !e.assinado_pessoa_em) novidades.push({ tipo: 'contrato.pessoa_assinou', texto: `${primeiro} assinou pela internet, com o código de uso único` });
    if (lojaAssinou && !e.assinado_loja_em) novidades.push({ tipo: 'contrato.loja_assinou', texto: `${String(e.assinante_nome ?? 'Quem assina pela loja')} assinou pela loja` });
    const gravou = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from admissao where id = ${e.admissao_id}::uuid and tenant_id = ${e.tenant_id}::uuid for update`);
      const [g] = linhas(
        await tx.execute(sql`
          update contrato_envelope
             set provas = ${JSON.stringify(provas)}::jsonb, erro = null, consultas = 0,
                 assinado_pessoa_em = case when ${pessoaAssinou}::boolean then coalesce(assinado_pessoa_em, ${provas.pessoa.assinadoEm}::timestamptz, clock_timestamp()) else assinado_pessoa_em end,
                 assinado_loja_em = case when ${lojaAssinou}::boolean then coalesce(assinado_loja_em, ${provas.loja.assinadoEm}::timestamptz, clock_timestamp()) else assinado_loja_em end,
                 lembrete_em = case when ${lembrar}::boolean then clock_timestamp() else lembrete_em end,
                 proxima_consulta_em = clock_timestamp() + make_interval(mins => ${espera}::int)
           where ${daPega} ${lembrar ? sql`and lembrete_em is null` : sql``}
          returning id`),
      );
      if (!g) return false;
      for (const n of novidades) await registrarEventoDaAdmissao(tx, e.tenant_id, e.admissao_id, n.tipo, n.texto);
      return true;
    });
    if (gravou && lembrar && venceEm) {
      const empresa = await this.lerEmpregadora(this.db, e.tenant_id, e.unidade_id);
      const envio = await mandarAoTrabalhador(
        this.deps(),
        e.tenant_id,
        e.telefone,
        this.mensagemDoLembrete(e.tipo, primeiro, empresa.empresaNome, venceEm, e.link_pessoa),
      );
      await this.anotarEnvio(e.id, e.tenant_id, e.admissao_id, primeiro, envio.resultado, 'lembrete');
    }
  }

  /** O envelope acaba sem a assinatura: cancelado (apagado ou recusado o contrato), recusado (o termo) ou vencido. */
  private async encerrarSemAssinar(
    e: any,
    pega: string,
    situacao: 'cancelado' | 'recusado' | 'vencido',
    erro: string | null,
    primeiro: string,
    provas?: any,
  ): Promise<void> {
    const texto =
      situacao === 'recusado'
        ? `${primeiro} não quis assinar o termo de imagem e voz. Nada travou: o contrato vale.`
        : situacao === 'vencido'
          ? `O prazo para assinar ${e.tipo === 'termo_imagem' ? 'o termo de imagem e voz' : 'o contrato'} venceu sem a assinatura${e.assinado_pessoa_em ? ' pela loja' : ` de ${primeiro}`}`
          : `${e.tipo === 'termo_imagem' ? 'Termo de imagem e voz' : 'Envelope do contrato'} cancelado: ${erro ?? 'na ZapSign'}`;
    // O vencido ainda está aberto na ZapSign: a próxima volta fecha lá (`proxima_consulta_em` = agora); o recusado e o
    // apagado já acabaram lá. O cancelado por recusa do contrato também já acabou lá (a recusa é o fim do documento).
    const fecharLa = situacao === 'vencido';
    const gravou = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from admissao where id = ${e.admissao_id}::uuid and tenant_id = ${e.tenant_id}::uuid for update`);
      const [g] = linhas(
        await tx.execute(sql`
          update contrato_envelope
             set situacao = ${situacao}, erro = ${erro}, consultas = 0,
                 recusado_em = case when ${situacao === 'recusado'}::boolean then clock_timestamp() else recusado_em end,
                 provas = ${provas ? sql`${JSON.stringify(provas)}::jsonb` : sql`provas`},
                 proxima_consulta_em = case when ${fecharLa}::boolean then clock_timestamp() else null end
           where id = ${e.id}::uuid and tenant_id = ${e.tenant_id}::uuid and situacao = 'enviado' and ${PEGA('consultado_em')} = ${pega}
          returning id`),
      );
      if (!g) return false;
      await registrarEventoDaAdmissao(tx, e.tenant_id, e.admissao_id, `contrato.${situacao}`, texto);
      await recalcularAdmissao(tx, e.tenant_id, e.admissao_id);
      return true;
    });
    if (gravou) {
      await this.auditoria.registrar({
        tenantId: e.tenant_id,
        unidadeId: e.unidade_id ?? null,
        atorId: null,
        atorPerfil: null,
        atorTipo: 'distribuicao',
        tipo: 'pessoas',
        acao: `contrato.${situacao}`,
        entidadeTipo: 'contrato_envelope',
        entidadeId: e.id,
        detalhe: { admissaoId: e.admissao_id, tipo: e.tipo },
        origem: 'rotina',
      });
    }
  }

  /**
   * As duas partes assinaram: baixa o PDF assinado (endereço de fora, V68; até 5 MB, V127), confere que é PDF, guarda
   * cifrado como o documento vigente, grava o resumo (sha256), as provas de cada parte e `assinado`, e recalcula a admissão —
   * tudo numa transação. Depois do commit, manda o PDF à pessoa (uma vez: a marca `pdfAoTrabalhador` reserva).
   */
  private async guardarAssinado(
    e: any,
    pega: string,
    signedFile: string | null,
    sig: ReturnType<typeof signatariosDoEnvelope>,
    provas: any,
    primeiro: string,
    falhou: (motivo: string) => Promise<void>,
  ): Promise<void> {
    if (!signedFile) return falhou('A ZapSign ainda não liberou o PDF assinado.');
    let bytes: Buffer;
    try {
      bytes = await this.zapsign.baixarAssinado(signedFile);
    } catch (err: any) {
      return falhou(err instanceof ErroDaZapsign ? err.motivo : 'Não deu para baixar o PDF assinado.');
    }
    if (tipoPelosBytes(bytes) !== 'application/pdf') return falhou('O arquivo assinado que a ZapSign mandou não é um PDF.');
    // As provas de cada parte (o IP, o jeito de autenticar, a posição): melhor esforço — sem elas, guarda o que o documento trouxe.
    const prova = async (token: string | undefined): Promise<ProvaDoSignatario | null> =>
      token ? this.zapsign.detalharSignatario(token).catch(() => null) : null;
    const [pp, pl] = await Promise.all([prova(sig.pessoa?.token), prova(sig.loja?.token)]);
    const junta = (antes: any, x: ProvaDoSignatario | null) =>
      x
        ? {
            ...antes,
            status: x.status ?? antes?.status ?? null,
            assinadoEm: dataDeFora(x.assinadoEm) ?? antes?.assinadoEm ?? null,
            ip: x.ip,
            autenticacao: x.autenticacao,
            latitude: x.latitude,
            longitude: x.longitude,
          }
        : antes;
    const provasFinais = { ...provas, pessoa: junta(provas.pessoa, pp), loja: junta(provas.loja, pl) };
    let cifrado: string;
    try {
      cifrado = cifrar(bytes);
    } catch {
      return falhou('O servidor não está pronto para guardar arquivos (a chave de segredos).');
    }
    const sha = sha256DosBytes(bytes);
    const tipoDoc = e.tipo === 'termo_imagem' ? 'termo_imagem_assinado' : 'contrato_assinado';
    const gravou = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from admissao where id = ${e.admissao_id}::uuid and tenant_id = ${e.tenant_id}::uuid for update`);
      const [ainda] = linhas(await tx.execute(sql`select id from contrato_envelope where ${sql`id = ${e.id}::uuid and tenant_id = ${e.tenant_id}::uuid and situacao = 'enviado' and ${PEGA('consultado_em')} = ${pega}`} for update`));
      if (!ainda) return false;
      await tx.execute(sql`
        update admissao_documento set substituido_em = clock_timestamp()
         where admissao_id = ${e.admissao_id}::uuid and tenant_id = ${e.tenant_id}::uuid and tipo = ${tipoDoc} and substituido_em is null`);
      const [doc] = linhas(
        await tx.execute(sql`
          insert into admissao_documento (tenant_id, admissao_id, tipo, mime, bytes, sha256, conteudo_cifrado, enviado_por)
          values (${e.tenant_id}::uuid, ${e.admissao_id}::uuid, ${tipoDoc}, 'application/pdf', ${bytes.length}, ${sha}, ${cifrado}, 'provedor')
          returning id::text as id`),
      );
      await tx.execute(sql`
        update contrato_envelope
           set situacao = 'assinado', documento_id = ${doc.id}::uuid, pdf_sha256 = ${sha}, assinado_em = clock_timestamp(),
               assinado_pessoa_em = coalesce(assinado_pessoa_em, ${provasFinais.pessoa?.assinadoEm ?? null}::timestamptz, clock_timestamp()),
               assinado_loja_em = coalesce(assinado_loja_em, ${provasFinais.loja?.assinadoEm ?? null}::timestamptz, clock_timestamp()),
               provas = ${JSON.stringify(provasFinais)}::jsonb, erro = null, consultas = 0, proxima_consulta_em = null
         where id = ${e.id}::uuid and tenant_id = ${e.tenant_id}::uuid`);
      if (!e.assinado_pessoa_em) {
        await registrarEventoDaAdmissao(tx, e.tenant_id, e.admissao_id, 'contrato.pessoa_assinou', `${primeiro} assinou pela internet, com o código de uso único`);
      }
      if (!e.assinado_loja_em) {
        await registrarEventoDaAdmissao(tx, e.tenant_id, e.admissao_id, 'contrato.loja_assinou', `${String(e.assinante_nome ?? 'Quem assina pela loja')} assinou pela loja`);
      }
      await registrarEventoDaAdmissao(
        tx,
        e.tenant_id,
        e.admissao_id,
        'contrato.assinado',
        e.tipo === 'termo_imagem' ? 'Termo de imagem e voz assinado pelas duas partes; PDF guardado' : 'Contrato assinado pelas duas partes; PDF final guardado, com o resumo conferido',
      );
      await recalcularAdmissao(tx, e.tenant_id, e.admissao_id);
      return true;
    });
    if (!gravou) return;
    await this.auditoria.registrar({
      tenantId: e.tenant_id,
      unidadeId: e.unidade_id ?? null,
      atorId: null,
      atorPerfil: null,
      atorTipo: 'distribuicao',
      tipo: 'pessoas',
      acao: 'contrato.assinado',
      entidadeTipo: 'contrato_envelope',
      entidadeId: e.id,
      detalhe: { admissaoId: e.admissao_id, tipo: e.tipo, bytes: bytes.length },
      origem: 'rotina',
    });
    // O PDF à pessoa — uma vez (a marca reserva a vez antes de mandar).
    const [reservou] = linhas(
      await this.db.execute(sql`
        update contrato_envelope set provas = coalesce(provas, '{}'::jsonb) || '{"pdfAoTrabalhador": "enviando"}'::jsonb
         where id = ${e.id}::uuid and tenant_id = ${e.tenant_id}::uuid and situacao = 'assinado'
           and not (coalesce(provas, '{}'::jsonb) ? 'pdfAoTrabalhador')
        returning id`),
    );
    if (!reservou) return;
    const resultado = await this.mandarPdfAoTrabalhador(
      e.tenant_id,
      e.telefone,
      bytes,
      nomeDoPdfDoEnvelope(e.tipo, e.nome ?? primeiro).replace(/\.pdf$/, '-assinado.pdf'),
      e.tipo === 'termo_imagem'
        ? 'Pronto! O termo de uso de imagem e voz foi assinado por você e pela loja. Guarde o PDF assinado:'
        : 'Pronto! O contrato foi assinado por você e pela loja. Guarde o PDF assinado:',
    );
    await this.anotarEnvio(e.id, e.tenant_id, e.admissao_id, primeiro, resultado, 'pdf');
  }

  /** O PDF assinado ao WhatsApp da pessoa — só dentro da janela (a mesma regra da mensagem ao trabalhador). Nunca lança. */
  private async mandarPdfAoTrabalhador(tenantId: string, telefone: string | null, pdf: Buffer, arquivo: string, legenda: string): Promise<ResultadoDoEnvio> {
    const tel = telefoneCadastro(telefone);
    if (tel.length < 10) return 'sem_telefone';
    try {
      try {
        if ((await estadoDaPausa(this.db, tenantId, `55${tel}`)).pausado) return 'equipe_na_conversa';
      } catch {
        /* sem a leitura da pausa, segue (como a mensagem ao trabalhador) */
      }
      const canal = await canalDoTrabalhador(this.db, tenantId, tel);
      if (!canal) return 'fora_da_janela';
      if (canal.tipo === 'cloud') await this.cloud.enviarDocumentoPdf(tenantId, canal.para, pdf, arquivo, legenda);
      else await this.whatsapp.enviarDocumento(tenantId, canal.para, pdf.toString('base64'), arquivo, legenda);
      return 'enviado';
    } catch (e: any) {
      this.log.warn(`O PDF assinado não saiu pelo WhatsApp: ${String(e?.message ?? e).slice(0, 200)}`);
      return 'falhou';
    }
  }
}

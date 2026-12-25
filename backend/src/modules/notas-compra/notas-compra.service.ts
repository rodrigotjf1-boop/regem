import { ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import type { AuthUser } from '../../auth/auth-user';
import { PIN_INVALIDO } from '../../common/autorizacao-gestor';
import { cnpjLimpo, cnpjValido, raizDoCnpj } from '../../common/cnpj';
import { dataNoFuso, hojeISO, somarDias } from '../../common/data';
import { diaDaLojaDoEstoque } from '../../common/dia-do-estoque';
import { noPeriodoDeDias } from '../../common/fuso-sql';
import { ehServidorLocal } from '../../common/modo';
import { ehDia } from '../../common/regras-escala';
import { repetirNoImpasse } from '../../common/repetir-no-impasse';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { lerPelaPorta } from '../convocacao/dto/oferta.dto';
import { assinarEvento } from '../fiscal/assinatura';
import { CertificadoA1, problemasDoCertificado } from '../fiscal/certificado';
import { certificadoParaAssinar, obterCredencial } from '../fiscal/credencial';
import { dhEmiSefaz } from '../fiscal/fuso-fiscal';
import { SefazInalcancavel, SefazRecusouChamada } from '../fiscal/sefaz/soap';
import { ehPinDeAprovacao, TEXTOS_DA_APROVACAO, type PinDaPagina } from '../mister/mister-aprovacao';
import { ACAO_PIN_ERRADO_NA_NOTA, conferirPinDoMister, pinDaPagina, pinTravadoNoDia } from '../mister/mister-aprovacao.service';
import { rotuloDaNota } from '../mister/mister-avisos-notas-compra';
import { ModuloService } from '../modulo/modulo.service';
import { anotarNaNota, marcarPedidoAoPresidente, presidenteRecebeOAviso, TEXTOS_DA_ANOTACAO, VERSAO_SQL } from './anotacao-da-nota';
import { cobradoAMais, fraseDaDiferenca, fraseDasDiferencas, numeroDaChave, type Casamento, type CobradoDaNota, type ItemCasado } from './casamento';
import { conferirNotaCompleta, itensDaNota, recadoDaNota, type NotaConferida } from './conferencia-da-nota';
import { lerDocumento, lerRetornoDaDistribuicao, montarPedidoPelaChave, montarPedidoPeloNsu, type DocumentoDistribuido, type DocumentoLido } from './distribuicao';
import {
  AnotarNaNotaDto,
  AutorizarCienciaDto,
  BuscarPelaChaveDto,
  ConfirmarLoteDto,
  LigarLojaDto,
  ListarNotasDto,
  MAX_NOTAS_DO_LOTE,
  ResponderNotaDto,
  SITUACOES_DA_LISTA,
  type SituacaoDaLista,
} from './dto/notas-compra.dto';
import { casarDaEmpresa, itensDasNotas, type CasamentoDaEmpresa } from './leitura-do-casamento';
import { lerRetornoDaManifestacao, montarEventoDeManifestacao } from './manifestacao';
import {
  ambienteDasNotas,
  chaveLimpa,
  chaveSoDeDigitos,
  chaveValida,
  CONSULTAS_PELA_CHAVE_POR_HORA,
  datasDoPrazo,
  desfechoDoRetorno,
  EVENTO,
  EVENTOS_DE_CANCELAMENTO,
  fraseDaBusca,
  fraseDaConsultaPelaChave,
  modeloNaChave,
  NOME_DA_RESPOSTA,
  notasSefazDisponivel,
  nsuMaior,
  nsuValido,
  NSU_ZERO,
  PAGINAS_POR_VOLTA,
  proximaBuscaDepois,
  PRAZO_DA_CIENCIA_DIAS,
  FOLGA_DA_CIENCIA_DIAS,
  recadoPedeConfirmar,
  tipoDoEvento,
  VEZ_DA_FILA_MS,
  type AnotacaoDaNota,
  type DesfechoDaBusca,
  type NotaParaOMister,
  type NotasParaOMister,
  type TipoDeResposta,
} from './notas-compra.regras';
import { TRANSPORTE_DA_SEFAZ_NACIONAL, type TransporteDaSefazNacional } from './transporte-sefaz-nacional';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS NOTAS DE COMPRA PELA SEFAZ (fase N1, só o servidor; mig 612). Três caminhos:
//   • a ROTINA (`volta`): cada fila ligada busca na SEFAZ quando a hora dela chega — uma busca de cada vez por fila (a vez por
//     gravação condicional, V151), a rede FORA da transação (V167), as notas da página e a posição (`ult_nsu`) na MESMA transação
//     com a vez conferida; depois, a Ciência automática das notas novas (só com a autorização do presidente) e o reenvio das
//     respostas que ficaram sem resposta da SEFAZ (V147);
//   • o PRESIDENTE liga e desliga a busca de cada loja, autoriza a Ciência (PIN de aprovação) e responde a cada nota (PIN de
//     aprovação, na hora — NS-3);
//   • o GERENTE lê as notas da loja dele, busca uma nota pela chave (NS-10), diz se chegou o que a nota cobra a mais (NS-5) e pede
//     ao Mister para avisar o presidente (NS-3).
// Toda chamada à SEFAZ anota o uso do certificado (`fiscal_certificado_uso`). Só NUVEM (NS-12): o controlador é @CloudOnly e o
// módulo mora em CLOUD_ONLY_IMPORTS; a rotina sai cedo no servidor da loja e sem `NOTAS_SEFAZ=1`.

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PIN_TENTATIVAS = 5;
/** Uma resposta parada em "enviando" ou "incerta" é reenviada a cada 10 minutos, até 6 vezes; depois, a nota fica livre. */
const REENVIO_MS = 10 * 60_000;
const REENVIOS = 6;
/** O que cabe numa volta da rotina (a cada minuto): o resto fica para a seguinte. */
const FILAS_POR_VOLTA = 20;
const CIENCIAS_POR_VOLTA = 50;
const ORCAMENTO_DA_VOLTA_MS = 50_000;
const POR_PAGINA = 50;
/** N3: o que o Mister lê de cada empresa nos avisos — guardado até 5 minutos, as 500 primeiras pelo último dia seguro, e o recado
 * de até 30 notas de fornecedor desconhecido. */
const GUARDADO_DO_MISTER_MS = 5 * 60_000;
const MAX_DO_MISTER = 500;
const RECADOS_DO_MISTER = 30;

/** Abre o certificado da loja (o da loja, senão o da empresa). O teste põe um falso no lugar — nunca um certificado real. */
export type AbrirCertificado = (db: any, tenantId: string, unidadeId: string) => Promise<{ credencialId: string; cert: CertificadoA1 }>;
export const ABRIR_O_CERTIFICADO = Symbol('ABRIR_O_CERTIFICADO');
export const abrirCertificadoDaLoja: AbrirCertificado = async (db, tenantId, unidadeId) => {
  const row = await obterCredencial(db, tenantId, unidadeId);
  return { credencialId: String(row?.id ?? ''), cert: certificadoParaAssinar(row) };
};

export const TEXTOS_DAS_NOTAS = {
  indisponivel: 'As notas de compra pela SEFAZ ainda não estão ligadas nesta conta. Nada foi enviado à SEFAZ.',
  soPresidente: 'Só o presidente responde à SEFAZ e liga a busca das notas.',
  semCnpj: 'Cadastre o CNPJ da loja em Financeiro › Configuração antes de ligar a busca das notas.',
  semCertificado: 'Envie o certificado digital A1 da empresa em Financeiro › Configuração antes de ligar a busca das notas.',
  certificadoVencido: 'O certificado digital está vencido. Envie o novo em Financeiro › Configuração.',
  certificadoDeOutraEmpresa: 'O certificado digital é de outra empresa (a raiz do CNPJ não é a da loja).',
  cnpjEmOutraLoja: (loja: string | null) =>
    loja ? `Este CNPJ já busca as notas pela loja ${loja}.` : 'Este CNPJ já busca as notas em outra conta do Regem. Fale com o suporte.',
  lojaDesligada: 'Ligue antes a busca das notas desta loja.',
  bloqueada: (ate: string) => `A SEFAZ pediu uma pausa neste CNPJ até ${ate}. Consultar antes disso aumenta a pausa.`,
  limiteDaChave: (livre: string) =>
    `A loja chegou às ${CONSULTAS_PELA_CHAVE_POR_HORA} consultas pela chave desta hora (o limite da SEFAZ). A próxima libera às ${livre}.`,
  soModelo55: 'A busca pela chave é só para a nota fiscal (modelo 55). O cupom fiscal não chega pela SEFAZ.',
  chaveInvalida: 'A chave de acesso tem 44 posições.',
  emAndamento: 'Já há uma resposta a esta nota em andamento. Espere a SEFAZ responder.',
  jaRespondida: (r: string) => `Esta nota já foi respondida (${r}).`,
  naoDestinataria: 'Só a destinatária responde à nota: esta loja aparece nela como transportadora ou autorizada.',
  cancelada: 'A nota foi cancelada ou denegada: não há o que responder.',
  chaveComLetras: 'A resposta para a nota com a chave de letras ainda não sai pelo Regem. A nota fica guardada.',
  cnpjComLetras: 'A resposta com o CNPJ de letras ainda não sai pelo Regem. A nota fica guardada.',
  justificativaSo: 'A justificativa vai só na "Operação não realizada".',
  justificativaFalta: 'Escreva por que a operação não aconteceu (de 15 a 255 letras).',
  travadoNoDia: 'O PIN de aprovação foi errado vezes demais hoje. Tente de novo amanhã.',
  bloqueadaPeloPin: 'O PIN foi errado 5 vezes nesta nota. Tente de novo em 24 horas.',
  bloqueadaPeloPinCiencia: 'O PIN foi errado 5 vezes nesta autorização. Tente de novo em 24 horas.',
  // N3: a resposta pelo Mister vale só com a autorização dele que está sendo feita agora (o PIN conferido na página do link).
  semAutorizacao: 'A autorização pelo Mister não vale mais para esta resposta. Nada foi enviado à SEFAZ; peça de novo.',
  notaMudou: 'A nota mudou depois que o Mister mostrou. Nada foi enviado à SEFAZ; abra a nota de novo.',
  // N3: a anotação da loja (NS-5), que não vai à SEFAZ.
  mudouAntesDeAnotar: 'A nota mudou depois que a tela mostrou. Confira de novo antes de anotar.',
  naoCobraAMais: 'Esta nota não cobra mais do que o recebimento conferiu: não há o que anotar.',
} as const;

export interface ResultadoDaResposta {
  situacao: 'registrada' | 'rejeitada' | 'incerta' | 'nao_enviada';
  resposta: TipoDeResposta;
  nome: string;
  cStat: string | null;
  motivo: string | null;
  protocolo: string | null;
  frase: string;
}

interface Fila {
  id: string;
  tenantId: string;
  unidadeId: string;
  cnpj: string;
  codigoUf: string | null;
  ambiente: '1' | '2';
  ultNsu: string;
  marca: string;
}

class ProblemaDoCertificado extends Error {}

function recusar(message: string, code: string, status: number = HttpStatus.BAD_REQUEST): never {
  throw new HttpException({ message, code }, status);
}
const conflito = (message: string, code: string) => new ConflictException({ message, code });
const horaCurta = (d: Date) => d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const veValores = (user: AuthUser) => user.categoria === 'presidente' || !!user.permissoes?.ver_financeiro;
const listaPg = (ids: string[]) => `{${ids.join(',')}}`;
/** A Ciência na mão (com o PIN): até 10 dias da autorização (a automática para 1 dia antes — `cienciaNoPrazo`). */
function limiteDaCiencia(autorizadaEm: unknown): Date | null {
  const d = autorizadaEm instanceof Date ? autorizadaEm : autorizadaEm ? new Date(String(autorizadaEm)) : null;
  return d && !Number.isNaN(d.getTime()) ? new Date(d.getTime() + PRAZO_DA_CIENCIA_DIAS * 86_400_000) : null;
}
const cienciaCabe = (autorizadaEm: unknown, agora: Date) => {
  const l = limiteDaCiencia(autorizadaEm);
  return !!l && agora.getTime() < l.getTime();
};
/** Teto da lista em memória (as situações saem do casamento, que é calculado aqui, não no banco). */
const MAX_DA_LISTA = 3000;
/** O lote manda até 4 respostas ao mesmo tempo e para de começar novas depois de 40 segundos. */
const LOTE_AO_MESMO_TEMPO = 4;
const LOTE_ORCAMENTO_MS = 40_000;
/** Pelo Mister, uma nota de cada vez: ninguém espera a página, e o prazo cabe nos 10 minutos em que a autorização vale. */
const LOTE_DO_MISTER_ORCAMENTO_MS = 5 * 60_000;
/** "Prazo chegando": faltam 15 dias ou menos para o último dia seguro (ou ele já passou). */
const PRAZO_CHEGANDO_DIAS = 15;

@Injectable()
export class NotasCompraService {
  private readonly log = new Logger('NotasCompra');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(TRANSPORTE_DA_SEFAZ_NACIONAL) private readonly transporte: TransporteDaSefazNacional,
    private readonly auditoria: AuditoriaService,
    @Inject(ABRIR_O_CERTIFICADO) private readonly abrirCertificado: AbrirCertificado,
    private readonly modulos: ModuloService,
  ) {}

  // ── Quem vê o quê ─────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** As lojas que a pessoa vê: o presidente, a do seletor ou todas; o gerente, a dele (ou a única da empresa). */
  private async lojasVisiveis(user: AuthUser, unidade: string | null): Promise<{ id: string; nome: string }[]> {
    if (unidade && !UUID.test(unidade)) return [];
    const lidas = linhas(
      await this.db.execute(sql`
        select id::text as id, nome from unidade
         where tenant_id = ${user.tenantId}::uuid and deleted_at is null ${unidade ? sql`and id = ${unidade}::uuid` : sql``}
         order by nome`),
    );
    if (!unidade && user.categoria !== 'presidente' && lidas.length > 1) return [];
    return lidas.map((l) => ({ id: String(l.id), nome: String(l.nome ?? '') }));
  }

  private exigirPresidente(user: AuthUser) {
    if (user.categoria !== 'presidente') throw new ForbiddenException({ message: TEXTOS_DAS_NOTAS.soPresidente, code: 'SO_PRESIDENTE' });
  }

  /**
   * As portas que FALAM com a SEFAZ (ligar a busca, autorizar a Ciência, responder, confirmar em lote, buscar pela chave) só com as
   * notas disponíveis neste ambiente (`notasSefazDisponivel`, a régua da rotina e da tela). A recusa vem antes de qualquer leitura
   * do corpo ou do banco: nada se grava, nenhum PIN se gasta. Ler o que já foi guardado e desligar continuam valendo.
   */
  private exigirDisponivel() {
    if (!notasSefazDisponivel()) throw conflito(TEXTOS_DAS_NOTAS.indisponivel, 'NOTAS_INDISPONIVEIS');
  }

  /** A loja da escrita: a do caminho, conferida entre as que a pessoa vê. */
  private async lojaDaEscrita(user: AuthUser, unidade: string | null, lojaId: string | null | undefined): Promise<{ id: string; nome: string }> {
    const lojas = await this.lojasVisiveis(user, unidade);
    const alvo = lojaId ? lojas.find((l) => l.id === lojaId) : lojas.length === 1 ? lojas[0] : undefined;
    if (!alvo) {
      if (!lojaId && lojas.length > 1) recusar('Escolha a loja.', 'ESCOLHA_A_LOJA');
      throw new NotFoundException({ message: 'Loja não encontrada.', code: 'LOJA_NAO_ENCONTRADA' });
    }
    return alvo;
  }

  // ── Situação e ligação ────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * GET /notas-compra/disponivel — a leitura LEVE da faixa de abas do Estoque (sem banco): a aba "Notas de compra" só aparece com
   * as notas disponíveis neste ambiente. A tela lê uma vez por sessão e guarda; sem a resposta, a aba não aparece.
   */
  disponibilidade(): { disponivel: boolean } {
    return { disponivel: notasSefazDisponivel() };
  }

  /**
   * GET /notas-compra/situacao — cada loja que a pessoa vê, com o CNPJ, o certificado, a fila, e a autorização da Ciência; e se
   * as notas existem neste ambiente (`disponivel`: sem elas, a tela mostra só o aviso, sem botão).
   */
  async situacao(user: AuthUser, unidade: string | null) {
    const lojas = await this.lojasVisiveis(user, unidade);
    const ids = lojas.map((l) => l.id);
    const filas = ids.length
      ? linhas(
          await this.db.execute(sql`
            select f.unidade_id::text as "unidadeId", f.cnpj, f.ligada, f.ligada_por_nome as "ligadaPorNome", f.ligada_em as "ligadaEm",
                   f.ultima_busca_em as "ultimaBuscaEm", f.proxima_busca_em as "proximaBuscaEm", f.bloqueada_ate as "bloqueadaAte",
                   f.ultimo_desfecho as desfecho, f.ultimo_motivo as motivo,
                   (select count(*)::int from unnest(f.consultas_chave) t where t > now() - interval '1 hour') as "consultasNaHora"
              from nota_compra_fila f
             where f.tenant_id = ${user.tenantId}::uuid and f.unidade_id = any(${listaPg(ids)}::uuid[])`),
        )
      : [];
    const certs = ids.length
      ? linhas(
          await this.db.execute(sql`
            select l.id::text as "unidadeId", cfg.cnpj, cred.cert_cnpj as "certCnpj", cred.cert_valido_ate as "validoAte",
                   (cred.cert_pfx_cifrado is not null) as "temCertificado"
              from unidade l
              left join lateral (
                select f.cnpj from fiscal_config f
                 where f.tenant_id = l.tenant_id and (f.unidade_id = l.id or f.unidade_id is null)
                 order by (f.unidade_id is null) limit 1) cfg on true
              left join lateral (
                select c.cert_cnpj, c.cert_valido_ate, c.cert_pfx_cifrado from fiscal_credencial c
                 where c.tenant_id = l.tenant_id and (c.unidade_id = l.id or c.unidade_id is null)
                 order by (c.unidade_id is null) limit 1) cred on true
             where l.tenant_id = ${user.tenantId}::uuid and l.id = any(${listaPg(ids)}::uuid[])`),
        )
      : [];
    const [ciencia] = linhas(
      await this.db.execute(sql`
        select ligada, autorizada_por_nome as "autorizadaPorNome", autorizada_em as "autorizadaEm",
               desligada_por_nome as "desligadaPorNome", desligada_em as "desligadaEm"
          from nota_compra_ciencia where tenant_id = ${user.tenantId}::uuid`),
    );
    return {
      disponivel: notasSefazDisponivel(),
      ciencia: {
        ligada: ciencia?.ligada === true,
        autorizadaPorNome: ciencia?.autorizadaPorNome ?? null,
        autorizadaEm: ciencia?.autorizadaEm ?? null,
        desligadaPorNome: ciencia?.desligadaPorNome ?? null,
        desligadaEm: ciencia?.desligadaEm ?? null,
      },
      lojas: lojas.map((l) => {
        const f = filas.find((x) => x.unidadeId === l.id);
        const c = certs.find((x) => x.unidadeId === l.id);
        const validoAte = c?.validoAte ? new Date(c.validoAte) : null;
        return {
          unidadeId: l.id,
          loja: l.nome,
          cnpj: f?.cnpj ?? (c?.cnpj ? cnpjLimpo(c.cnpj) : null),
          certificado: c?.temCertificado
            ? { validoAte, vencido: !!validoAte && validoAte.getTime() < Date.now(), daMesmaEmpresa: !!c?.cnpj && raizDoCnpj(c.certCnpj) === raizDoCnpj(c.cnpj) }
            : null,
          ligada: f?.ligada === true,
          ligadaPorNome: f?.ligadaPorNome ?? null,
          ligadaEm: f?.ligadaEm ?? null,
          ultimaBuscaEm: f?.ultimaBuscaEm ?? null,
          proximaBuscaEm: f?.ligada ? (f?.proximaBuscaEm ?? null) : null,
          bloqueadaAte: f?.bloqueadaAte && new Date(f.bloqueadaAte).getTime() > Date.now() ? f.bloqueadaAte : null,
          // O desfecho da última busca (a tela escolhe a faixa: a SEFAZ sem resposta, o certificado que ela recusou…).
          desfecho: f?.desfecho ?? null,
          frase: f ? fraseDaBusca(f.desfecho ?? null, f.motivo ?? null) : null,
          consultasPelaChaveRestam: Math.max(CONSULTAS_PELA_CHAVE_POR_HORA - Number(f?.consultasNaHora ?? 0), 0),
        };
      }),
    };
  }

  /** O CNPJ da loja (o cadastro fiscal dela, senão o da empresa) e a UF. */
  private async cnpjDaLoja(tenantId: string, unidadeId: string): Promise<{ cnpj: string; codigoUf: string | null } | null> {
    const [c] = linhas(
      await this.db.execute(sql`
        select cnpj, codigo_uf::text as "codigoUf" from fiscal_config
         where tenant_id = ${tenantId}::uuid and (unidade_id = ${unidadeId}::uuid or unidade_id is null)
         order by (unidade_id is null) limit 1`),
    );
    const cnpj = cnpjLimpo(c?.cnpj);
    return cnpjValido(cnpj) ? { cnpj, codigoUf: c?.codigoUf ?? null } : null;
  }

  /** POST /notas-compra/lojas/:unidadeId/ligar — só o presidente, depois de confirmar que só o Regem busca (NS-6). */
  async ligarLoja(user: AuthUser, unidade: string | null, lojaId: string, corpo: unknown) {
    this.exigirPresidente(user);
    this.exigirDisponivel();
    lerPelaPorta(LigarLojaDto, corpo);
    if (!UUID.test(String(lojaId))) throw new NotFoundException({ message: 'Loja não encontrada.', code: 'LOJA_NAO_ENCONTRADA' });
    const loja = await this.lojaDaEscrita(user, unidade, lojaId);
    const doCnpj = await this.cnpjDaLoja(user.tenantId, loja.id);
    if (!doCnpj) throw conflito(TEXTOS_DAS_NOTAS.semCnpj, 'SEM_CNPJ');
    // O certificado pelas colunas públicas (nada é decifrado aqui): existe, está na validade e é da mesma empresa (ERR-099: o que
    // dá para conferir aqui se confere antes).
    const [cred] = linhas(
      await this.db.execute(sql`
        select cert_cnpj as "certCnpj", cert_valido_ate as "validoAte", (cert_pfx_cifrado is not null) as tem
          from fiscal_credencial
         where tenant_id = ${user.tenantId}::uuid and (unidade_id = ${loja.id}::uuid or unidade_id is null)
         order by (unidade_id is null) limit 1`),
    );
    if (!cred?.tem) throw conflito(TEXTOS_DAS_NOTAS.semCertificado, 'SEM_CERTIFICADO');
    if (!cred.validoAte || new Date(cred.validoAte).getTime() <= Date.now()) throw conflito(TEXTOS_DAS_NOTAS.certificadoVencido, 'CERTIFICADO_VENCIDO');
    if (raizDoCnpj(cred.certCnpj) !== raizDoCnpj(doCnpj.cnpj)) throw conflito(TEXTOS_DAS_NOTAS.certificadoDeOutraEmpresa, 'CERTIFICADO_DE_OUTRA_EMPRESA');
    const ambiente = ambienteDasNotas();
    try {
      await this.db.execute(sql`
        insert into nota_compra_fila (tenant_id, unidade_id, cnpj, codigo_uf, ambiente, ligada, ligada_por, ligada_por_nome, ligada_em)
        values (${user.tenantId}::uuid, ${loja.id}::uuid, ${doCnpj.cnpj}, ${doCnpj.codigoUf}, ${ambiente}, true,
                ${user.colaboradorId}::uuid, ${user.nome ?? null}, clock_timestamp())
        on conflict (tenant_id, unidade_id) do update set
          -- Outro CNPJ ou outro ambiente é outra sequência na SEFAZ: a posição recomeça do zero.
          ult_nsu = case when nota_compra_fila.cnpj = excluded.cnpj and nota_compra_fila.ambiente = excluded.ambiente
                         then nota_compra_fila.ult_nsu else ${NSU_ZERO} end,
          max_nsu = case when nota_compra_fila.cnpj = excluded.cnpj and nota_compra_fila.ambiente = excluded.ambiente
                         then nota_compra_fila.max_nsu else null end,
          cnpj = excluded.cnpj, codigo_uf = excluded.codigo_uf, ambiente = excluded.ambiente,
          ligada_por = case when nota_compra_fila.ligada then nota_compra_fila.ligada_por else excluded.ligada_por end,
          ligada_por_nome = case when nota_compra_fila.ligada then nota_compra_fila.ligada_por_nome else excluded.ligada_por_nome end,
          ligada_em = case when nota_compra_fila.ligada then nota_compra_fila.ligada_em else excluded.ligada_em end,
          ligada = true, desligada_por = null, desligada_em = null,
          -- A pausa que a SEFAZ pediu continua valendo: ligar de novo não consulta antes da hora.
          proxima_busca_em = greatest(nota_compra_fila.proxima_busca_em, clock_timestamp()),
          updated_at = clock_timestamp()`);
    } catch (e: any) {
      if ((e?.code ?? e?.cause?.code) !== '23505') throw e;
      const [outra] = linhas(
        await this.db.execute(sql`
          select u.nome from nota_compra_fila f join unidade u on u.id = f.unidade_id
           where f.cnpj = ${doCnpj.cnpj} and f.ambiente = ${ambiente} and f.ligada and f.tenant_id = ${user.tenantId}::uuid`),
      );
      throw conflito(TEXTOS_DAS_NOTAS.cnpjEmOutraLoja(outra?.nome ?? null), 'CNPJ_JA_LIGADO');
    }
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'fiscal',
      acao: 'notas_compra_ligar',
      unidadeId: loja.id,
      entidadeTipo: 'nota_compra_fila',
      entidadeId: loja.id,
      detalhe: { soORegemBusca: true, ambiente },
    });
    return (await this.situacao(user, loja.id)).lojas[0];
  }

  /** POST /notas-compra/lojas/:unidadeId/desligar — só o presidente; sem PIN (desligar não usa o certificado). A posição fica. */
  async desligarLoja(user: AuthUser, unidade: string | null, lojaId: string) {
    this.exigirPresidente(user);
    if (!UUID.test(String(lojaId))) throw new NotFoundException({ message: 'Loja não encontrada.', code: 'LOJA_NAO_ENCONTRADA' });
    const loja = await this.lojaDaEscrita(user, unidade, lojaId);
    const r = linhas(
      await this.db.execute(sql`
        update nota_compra_fila set ligada = false, desligada_por = ${user.colaboradorId}::uuid, desligada_em = clock_timestamp(),
               em_busca_marca = null, em_busca_ate = null, updated_at = clock_timestamp()
         where tenant_id = ${user.tenantId}::uuid and unidade_id = ${loja.id}::uuid and ligada
        returning id`),
    );
    if (r.length)
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'fiscal',
        acao: 'notas_compra_desligar',
        unidadeId: loja.id,
        entidadeTipo: 'nota_compra_fila',
        entidadeId: loja.id,
      });
    return (await this.situacao(user, loja.id)).lojas[0];
  }

  // ── A Ciência (NS-2) ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /** GET /notas-compra/pin — qual PIN o diálogo pede e a frase secreta de quem está logado. */
  async pinParaResponder(user: AuthUser): Promise<PinDaPagina> {
    this.exigirPresidente(user);
    return pinDaPagina(this.db, user.tenantId, user.colaboradorId, 'tela');
  }

  /** POST /notas-compra/ciencia/autorizar — o presidente, com o PIN de aprovação, uma vez para a empresa. */
  async autorizarCiencia(user: AuthUser, corpo: unknown) {
    this.exigirPresidente(user);
    this.exigirDisponivel();
    const d = lerPelaPorta(AutorizarCienciaDto, corpo);
    await this.db.execute(sql`insert into nota_compra_ciencia (tenant_id) values (${user.tenantId}::uuid) on conflict (tenant_id) do nothing`);
    const [atual] = linhas(await this.db.execute(sql`select ligada from nota_compra_ciencia where tenant_id = ${user.tenantId}::uuid`));
    if (atual?.ligada === true) return { ...(await this.situacaoDaCiencia(user.tenantId)), repetido: true };
    await this.conferirPin(user, { alvo: 'ciencia' }, d.pin, null);
    await this.db.execute(sql`
      update nota_compra_ciencia set ligada = true, autorizada_por = ${user.colaboradorId}::uuid, autorizada_por_nome = ${user.nome ?? null},
             autorizada_em = clock_timestamp(), desligada_por = null, desligada_por_nome = null, desligada_em = null,
             updated_at = clock_timestamp()
       where tenant_id = ${user.tenantId}::uuid`);
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'fiscal',
      acao: 'notas_compra_ciencia_autorizar',
      entidadeTipo: 'nota_compra_ciencia',
      entidadeId: user.tenantId,
    });
    return this.situacaoDaCiencia(user.tenantId);
  }

  /** POST /notas-compra/ciencia/desligar — o presidente, sem PIN (um toque, NS-2). */
  async desligarCiencia(user: AuthUser) {
    this.exigirPresidente(user);
    const r = linhas(
      await this.db.execute(sql`
        update nota_compra_ciencia set ligada = false, desligada_por = ${user.colaboradorId}::uuid, desligada_por_nome = ${user.nome ?? null},
               desligada_em = clock_timestamp(), updated_at = clock_timestamp()
         where tenant_id = ${user.tenantId}::uuid and ligada
        returning tenant_id`),
    );
    if (r.length)
      await this.auditoria.registrar({
        tenantId: user.tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'fiscal',
        acao: 'notas_compra_ciencia_desligar',
        entidadeTipo: 'nota_compra_ciencia',
        entidadeId: user.tenantId,
      });
    return this.situacaoDaCiencia(user.tenantId);
  }

  private async situacaoDaCiencia(tenantId: string) {
    const [c] = linhas(
      await this.db.execute(sql`
        select ligada, autorizada_por_nome as "autorizadaPorNome", autorizada_em as "autorizadaEm",
               desligada_por_nome as "desligadaPorNome", desligada_em as "desligadaEm"
          from nota_compra_ciencia where tenant_id = ${tenantId}::uuid`),
    );
    return {
      ligada: c?.ligada === true,
      autorizadaPorNome: c?.autorizadaPorNome ?? null,
      autorizadaEm: c?.autorizadaEm ?? null,
      desligadaPorNome: c?.desligadaPorNome ?? null,
      desligadaEm: c?.desligadaEm ?? null,
    };
  }

  // ── O PIN de aprovação ────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * O PIN, antes de qualquer efeito: o teto do dia da pessoa (todo lugar em que ela digita o PIN), a tentativa reservada na
   * mesma instrução que confere o teto da nota (ou da autorização) em 24 horas (V98), e o PIN. O PIN nunca é gravado.
   */
  private async conferirPin(user: AuthUser, alvo: { alvo: 'nota'; id: string } | { alvo: 'ciencia' }, pin: unknown, lojaId: string | null) {
    const { tenantId, colaboradorId } = user;
    if (!ehPinDeAprovacao(pin)) recusar(TEXTOS_DA_APROVACAO.digite, 'PIN_FORMATO');
    if (await pinTravadoNoDia(this.db, tenantId, colaboradorId)) throw new ForbiddenException({ message: TEXTOS_DAS_NOTAS.travadoNoDia, code: 'PIN_TRAVADO' });
    const janela = sql`(pin_erros_em is null or pin_erros_em < now() - interval '24 hours')`;
    const reservar =
      alvo.alvo === 'nota'
        ? sql`update nota_compra set pin_erros = case when ${janela} then 1 else pin_erros + 1 end,
                     pin_erros_em = case when ${janela} then now() else pin_erros_em end
               where id = ${alvo.id}::uuid and tenant_id = ${tenantId}::uuid and (pin_erros < ${PIN_TENTATIVAS} or ${janela})
              returning pin_erros`
        : sql`update nota_compra_ciencia set pin_erros = case when ${janela} then 1 else pin_erros + 1 end,
                     pin_erros_em = case when ${janela} then now() else pin_erros_em end
               where tenant_id = ${tenantId}::uuid and (pin_erros < ${PIN_TENTATIVAS} or ${janela})
              returning pin_erros`;
    const [reservada] = linhas(await this.db.execute(reservar));
    const bloqueada = alvo.alvo === 'nota' ? TEXTOS_DAS_NOTAS.bloqueadaPeloPin : TEXTOS_DAS_NOTAS.bloqueadaPeloPinCiencia;
    if (!reservada) throw conflito(bloqueada, 'PIN_BLOQUEADO');
    const devolver = () =>
      this.db.execute(
        alvo.alvo === 'nota'
          ? sql`update nota_compra set pin_erros = greatest(pin_erros - 1, 0) where id = ${alvo.id}::uuid and tenant_id = ${tenantId}::uuid`
          : sql`update nota_compra_ciencia set pin_erros = greatest(pin_erros - 1, 0) where tenant_id = ${tenantId}::uuid`,
      );
    try {
      await conferirPinDoMister(this.db, tenantId, colaboradorId, pin as string, ['presidente'], 'tela');
    } catch (e: any) {
      if (e?.message !== PIN_INVALIDO) {
        await devolver();
        if (e?.message === TEXTOS_DA_APROVACAO.crieAntes) throw new ForbiddenException({ message: 'Crie antes o seu PIN de aprovação.', code: 'SEM_PIN' });
        throw e;
      }
      const restam = Math.max(PIN_TENTATIVAS - Number(reservada.pin_erros), 0);
      await this.auditoria.registrar({
        tenantId,
        atorId: colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'fiscal',
        acao: ACAO_PIN_ERRADO_NA_NOTA,
        unidadeId: lojaId,
        entidadeTipo: alvo.alvo === 'nota' ? 'nota_compra' : 'nota_compra_ciencia',
        entidadeId: alvo.alvo === 'nota' ? alvo.id : tenantId,
        detalhe: { restam },
      });
      throw new ForbiddenException({
        message: restam ? `PIN incorreto. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.` : bloqueada,
        code: restam ? 'PIN_ERRADO' : 'PIN_BLOQUEADO',
        details: { restam },
      });
    }
    await devolver();
  }

  // ── A loja diz se chegou, e avisa o presidente (NS-5 e NS-3) ──────────────────────────────────────────────────────────────

  /** O aviso chega ao presidente? O Mister ligado na loja, a busca das notas ligada nela, e o aviso ligado em Mister › Avisos e relatórios. */
  private async presidenteRecebe(tenantId: string, unidadeId: string, tipo: 'nota_compra_faltou' | 'nota_compra_prontas'): Promise<boolean> {
    if (!(await this.modulos.ativo(tenantId, unidadeId, 'mister'))) return false;
    const [fila] = linhas(await this.db.execute(sql`select 1 from nota_compra_fila where tenant_id = ${tenantId}::uuid and unidade_id = ${unidadeId}::uuid and ligada limit 1`));
    return !!fila && (await presidenteRecebeOAviso(this.db, tenantId, tipo));
  }

  /**
   * POST /notas-compra/:id/anotar — o que a loja diz da nota que cobra mais do que o recebimento conferiu: "Chegou, contei errado" ou
   * "Não chegou" (NS-5). Fica na nota, para quem for responder; nada vai à SEFAZ. Só com a versão que a tela mostrou (V141); o mesmo
   * toque repetido pela mesma pessoa devolve o que já está gravado (V149).
   */
  async anotar(user: AuthUser, unidade: string | null, idBruto: string, corpo: unknown) {
    this.exigirDisponivel();
    const d = lerPelaPorta(AnotarNaNotaDto, corpo);
    const n = await this.linhaDaNota(user, unidade, idBruto);
    const tenantId = user.tenantId;
    const unidadeId = String(n.unidade_id);
    const frase = async () => {
      if (d.anotacao === 'chegou') return TEXTOS_DA_ANOTACAO.chegou;
      if (user.categoria === 'presidente') return TEXTOS_DA_ANOTACAO.faltouPresidente;
      return (await this.presidenteRecebe(tenantId, unidadeId, 'nota_compra_faltou')) ? TEXTOS_DA_ANOTACAO.faltouGerente : TEXTOS_DA_ANOTACAO.faltouSemAviso;
    };
    const fechada = this.notaFechada(n);
    if (fechada) throw conflito(fechada.message, fechada.code);
    const antes = n.anotacao as AnotacaoDaNota | null;
    if (antes?.resposta === d.anotacao && antes.por === user.colaboradorId) return { anotacao: anotacaoParaATela(antes), versao: String(n.versao), frase: await frase() };
    if (String(n.versao) !== d.versao) throw conflito(TEXTOS_DAS_NOTAS.mudouAntesDeAnotar, 'NOTA_MUDOU');
    const casa = await casarDaEmpresa(this.db, tenantId, hojeISO(), String(n.id));
    if (!cobradoAMais(casa.casamentos.get(String(n.id))).length) throw conflito(TEXTOS_DAS_NOTAS.naoCobraAMais, 'NAO_COBRA_A_MAIS');
    const gravada = await anotarNaNota(this.db, {
      tenantId,
      notaId: String(n.id),
      resposta: d.anotacao,
      por: user.colaboradorId,
      porNome: user.nome ?? null,
      nivel: user.categoria,
      versao: d.versao,
    });
    if (!gravada) throw conflito(TEXTOS_DAS_NOTAS.mudouAntesDeAnotar, 'NOTA_MUDOU');
    await this.auditoria.registrar({
      tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'fiscal',
      acao: 'notas_compra_anotar',
      unidadeId,
      entidadeTipo: 'nota_compra',
      entidadeId: n.id,
      detalhe: { resposta: d.anotacao, antes: antes?.resposta ?? null },
    });
    return { anotacao: anotacaoParaATela(gravada.anotacao), versao: gravada.versao, frase: await frase() };
  }

  /**
   * POST /notas-compra/:id/avisar-presidente — o recado de quem não responde à SEFAZ (NS-3): a nota que bateu vai ao presidente
   * pronta para confirmar; a outra, com o que falta nela. Uma vez por nota a cada 7 dias. A frase só diz "aviso" se ele recebe.
   */
  async avisarPresidente(user: AuthUser, unidade: string | null, idBruto: string): Promise<{ avisado: boolean; frase: string }> {
    this.exigirDisponivel();
    const n = await this.linhaDaNota(user, unidade, idBruto);
    const fechada = this.notaFechada(n);
    if (fechada) throw conflito(fechada.message, fechada.code);
    if (await this.respostaAndando(String(n.id))) throw conflito(TEXTOS_DAS_NOTAS.emAndamento, 'RESPOSTA_EM_ANDAMENTO');
    const nome = rotuloDaNota({ numero: numeroDaChave(String(n.chave)), fornecedor: String(n.emitente_nome ?? ''), loja: String(n.loja ?? '') });
    // A nota como os avisos a leem, agora: sem ela (a busca desligada na loja, o prazo já passou), o Mister não fala da nota.
    const [agora] = await this.notasAgoraParaOMister(user.tenantId, [String(n.id)]);
    if (!agora || !(await this.presidenteRecebe(user.tenantId, agora.unidadeId, agora.pronta ? 'nota_compra_prontas' : 'nota_compra_faltou')))
      return { avisado: false, frase: TEXTOS_DA_ANOTACAO.naoRecebe(nome) };
    // Ele já tem o aviso desta nota sem ninguém pedir: o do último dia seguro, ou o "Não chegou" que a loja anotou.
    const jaTem =
      (!!agora.ultimoDiaSeguro && agora.ultimoDiaSeguro <= hojeISO()) || (!agora.pronta && agora.anotacao?.resposta === 'faltou' && agora.anotacao.nivel !== 'presidente');
    const marcou =
      !jaTem &&
      (await marcarPedidoAoPresidente(this.db, { tenantId: user.tenantId, unidadeId: agora.unidadeId, notaId: agora.id, nome, por: user.colaboradorId, porNome: user.nome ?? null }));
    if (!marcou) return { avisado: true, frase: TEXTOS_DA_ANOTACAO.jaAvisado(nome) };
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'fiscal',
      acao: 'notas_compra_avisar_presidente',
      unidadeId: agora.unidadeId,
      entidadeTipo: 'nota_compra',
      entidadeId: agora.id,
      detalhe: { pronta: agora.pronta },
    });
    return { avisado: true, frase: agora.pronta ? TEXTOS_DA_ANOTACAO.avisar(nome) : TEXTOS_DA_ANOTACAO.chamar(nome) };
  }

  // ── Responder (NS-3) ──────────────────────────────────────────────────────────────────────────────────────────────────────

  private async linhaDaNota(user: AuthUser, unidade: string | null, idBruto: string): Promise<any> {
    if (!UUID.test(String(idBruto))) throw new NotFoundException({ message: 'Nota não encontrada.', code: 'NOTA_NAO_ENCONTRADA' });
    const lojas = await this.lojasVisiveis(user, unidade);
    const [n] = lojas.length
      ? linhas(
          await this.db.execute(sql`
            select n.*, u.nome as loja, ${VERSAO_SQL} as versao, to_char(n.prazo_resposta_em, 'YYYY-MM-DD') as prazo_dia,
                   to_char(n.ultimo_dia_seguro, 'YYYY-MM-DD') as ultimo_dia_seguro_dia
              from nota_compra n join unidade u on u.id = n.unidade_id
             where n.id = ${idBruto}::uuid and n.tenant_id = ${user.tenantId}::uuid
               and n.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[])`),
        )
      : [];
    if (!n) throw new NotFoundException({ message: 'Nota não encontrada.', code: 'NOTA_NAO_ENCONTRADA' });
    return n;
  }

  /** A nota que não pede mais nada: respondida, de outro destinatário ou cancelada. */
  private notaFechada(n: any): { message: string; code: string } | null {
    if (n.resposta) return { message: TEXTOS_DAS_NOTAS.jaRespondida(NOME_DA_RESPOSTA[n.resposta as TipoDeResposta] ?? n.resposta), code: 'JA_RESPONDIDA' };
    if (!n.somos_destinatario) return { message: TEXTOS_DAS_NOTAS.naoDestinataria, code: 'NAO_DESTINATARIA' };
    if (n.cancelada_em || (n.situacao_sefaz && n.situacao_sefaz !== '1')) return { message: TEXTOS_DAS_NOTAS.cancelada, code: 'NOTA_CANCELADA' };
    return null;
  }

  /** Há uma resposta desta nota a caminho da SEFAZ? */
  private async respostaAndando(notaId: string): Promise<boolean> {
    const [l] = linhas(
      await this.db.execute(sql`select 1 from nota_compra_resposta where nota_id = ${notaId}::uuid and situacao in ('enviando', 'incerta') limit 1`),
    );
    return !!l;
  }

  /** Por que esta nota não pode receber a resposta agora (o que se confere ANTES do PIN — nada se gasta à toa). */
  private impedimentoDaResposta(n: any, tipo: TipoDeResposta): { message: string; code: string } | null {
    const fechada = this.notaFechada(n);
    if (fechada) return fechada;
    if (tipo === 'ciencia' && n.ciencia_em) return { message: 'A Ciência desta nota já foi registrada.', code: 'JA_COM_CIENCIA' };
    if (tipo === 'ciencia' && n.forma === 'completa') return { message: 'A nota inteira já chegou: a Ciência não é mais necessária.', code: 'JA_COMPLETA' };
    if (tipo === 'ciencia' && !cienciaCabe(n.autorizada_em ?? n.emitida_em, new Date()))
      return { message: `A Ciência só cabe até ${PRAZO_DA_CIENCIA_DIAS} dias depois da nota. Responda com Confirmar, Não conheço ou Não aconteceu.`, code: 'CIENCIA_FORA_DO_PRAZO' };
    if (!chaveSoDeDigitos(String(n.chave))) return { message: TEXTOS_DAS_NOTAS.chaveComLetras, code: 'CHAVE_COM_LETRAS' };
    if (!/^\d{14}$/.test(String(n.cnpj_destinatario))) return { message: TEXTOS_DAS_NOTAS.cnpjComLetras, code: 'CNPJ_COM_LETRAS' };
    return null;
  }

  /** POST /notas-compra/:id/responder — só o presidente, com o PIN de aprovação, na hora. */
  async responder(user: AuthUser, unidade: string | null, idBruto: string, corpo: unknown): Promise<ResultadoDaResposta> {
    this.exigirPresidente(user);
    this.exigirDisponivel();
    const d = lerPelaPorta(ResponderNotaDto, corpo);
    const tipo = d.resposta as TipoDeResposta;
    if (tipo !== 'nao_realizada' && d.justificativa !== undefined) recusar(TEXTOS_DAS_NOTAS.justificativaSo, 'JUSTIFICATIVA_SO_NA_NAO_REALIZADA');
    if (tipo === 'nao_realizada' && (!d.justificativa || /[\r\n\t]/.test(d.justificativa) || d.justificativa.trim().length < 15))
      recusar(TEXTOS_DAS_NOTAS.justificativaFalta, 'JUSTIFICATIVA');
    // O motivo do "Não conheço" fica no Regem, junto da resposta (o evento da SEFAZ não leva texto — `montarEventoDeManifestacao`).
    if (d.motivo !== undefined && tipo !== 'desconhecimento') recusar('O motivo vai só no "Não conheço esta compra".', 'MOTIVO_SO_NO_DESCONHECIMENTO');
    const motivo = d.motivo?.replace(/\s+/g, ' ').trim() || null;
    if (d.motivo !== undefined && (!motivo || motivo.length < 5)) recusar('Escreva o motivo (de 5 a 255 letras).', 'MOTIVO');
    return this.responderUmaNota(user, unidade, idBruto, tipo, { justificativa: d.justificativa?.trim() ?? motivo }, { pin: d.pin });
  }

  /**
   * N3 — o "Não conheço esta compra" pelo Mister (NS-8): a MESMA resposta da tela, com o PIN conferido pela página do link do
   * Mister (a proposta `nao_conheco_nota` sendo feita agora, autorizada por esta pessoa — `propostaAutorizada`). A nota, a versão
   * que a mensagem mostrou e o motivo saem da PRÓPRIA proposta, nunca de quem chama: a nota que mudou volta sem resposta (409).
   */
  async responderPelaProposta(user: AuthUser, propostaId: string): Promise<ResultadoDaResposta> {
    this.exigirPresidente(user);
    this.exigirDisponivel();
    const p = await this.propostaAutorizada(user, propostaId, 'nao_conheco_nota');
    const notaId = typeof p.notaId === 'string' && UUID.test(p.notaId) ? p.notaId : null;
    const versao = typeof p.versao === 'string' && /^\d{1,20}$/.test(p.versao) ? p.versao : null;
    const motivo = typeof p.motivo === 'string' ? p.motivo.replace(/\s+/g, ' ').trim() : '';
    if (!notaId || !versao || motivo.length < 5 || motivo.length > 255) throw new ForbiddenException({ message: TEXTOS_DAS_NOTAS.semAutorizacao, code: 'SEM_AUTORIZACAO' });
    return this.responderUmaNota(user, null, notaId, 'desconhecimento', { justificativa: motivo }, { proposta: propostaId, versao });
  }

  /**
   * A autorização do Mister que vale como o PIN: a proposta deste procedimento, desta empresa, de PIN, que a página do link acabou
   * de autorizar com o PIN DESTA pessoa e está sendo feita agora (`executando`, há menos de 10 minutos). Sem ela, 403 — nada sai
   * à SEFAZ. Os parâmetros voltam para quem chamou ler a nota (ou as notas) e a versão de lá.
   * O PIN é o de APROVAÇÃO, como na tela (V169): a pessoa já o tinha criado quando autorizou. Quem só tem o do dia a dia passa no
   * link do Mister nas outras ações, e aqui não — a confirmação na SEFAZ não volta.
   */
  private async propostaAutorizada(user: AuthUser, idBruto: string, procedimento: 'confirmar_notas' | 'nao_conheco_nota'): Promise<Record<string, unknown>> {
    const negar = () => new ForbiddenException({ message: TEXTOS_DAS_NOTAS.semAutorizacao, code: 'SEM_AUTORIZACAO' });
    if (!UUID.test(String(idBruto)) || !UUID.test(String(user.colaboradorId ?? ''))) throw negar();
    let p: any = null;
    try {
      [p] = linhas(
        await this.db.execute(sql`
          select p.parametros from mister_proposta p
           where p.id = ${idBruto}::uuid and p.tenant_id = ${user.tenantId}::uuid and p.procedimento = ${procedimento} and p.nivel = 'pin'
             and p.situacao = 'executando' and p.autorizada_por = ${user.colaboradorId}::uuid
             and p.executada_em > now() - interval '10 minutes'
             and exists (select 1 from mister_aprovacao a
                          where a.tenant_id = p.tenant_id and a.colaborador_id = p.autorizada_por and a.criado_em <= p.respondida_em)`),
      );
    } catch (e: any) {
      if (e?.code !== '42P01') throw e; // o banco sem as tabelas do Mister: não há autorização
    }
    if (!p) throw negar();
    return (p.parametros ?? {}) as Record<string, unknown>;
  }

  /** A resposta de UMA nota, da tela (com o PIN) ou do Mister (a proposta autorizada e a versão que a mensagem mostrou). */
  private async responderUmaNota(
    user: AuthUser,
    unidade: string | null,
    idBruto: string,
    tipo: TipoDeResposta,
    texto: { justificativa: string | null },
    aut: { pin: string } | { proposta: string; versao: string },
  ): Promise<ResultadoDaResposta> {
    const n = await this.linhaDaNota(user, unidade, idBruto);
    const impedimento = this.impedimentoDaResposta(n, tipo);
    if (impedimento) throw conflito(impedimento.message, impedimento.code);
    // A nota que mudou depois que o Mister a mostrou (V141): sem resposta, com o motivo.
    if ('proposta' in aut && String(n.versao) !== aut.versao) throw conflito(TEXTOS_DAS_NOTAS.notaMudou, 'NOTA_MUDOU');
    // A resposta em andamento também antes do PIN (a reserva de verdade continua no índice único, dentro de `enviarResposta`).
    if (await this.respostaAndando(String(n.id))) throw conflito(TEXTOS_DAS_NOTAS.emAndamento, 'RESPOSTA_EM_ANDAMENTO');
    // O certificado também antes do PIN (ERR-099): o que já se sabe que não vai sair não gasta tentativa.
    const quem = { id: user.colaboradorId, nome: user.nome ?? null };
    const aberto = await this.certificadoQueServe(String(n.tenant_id), String(n.unidade_id), String(n.cnpj_destinatario));
    if ('problema' in aberto) {
      await this.anotarUso({ tenantId: user.tenantId, unidadeId: n.unidade_id, credencialId: null, para: tipo, quem, cnpj: String(n.cnpj_destinatario), ambiente: n.ambiente, resultado: 'certificado_invalido', motivo: aberto.problema, referencia: n.chave });
      throw conflito(aberto.problema, 'CERTIFICADO');
    }
    // O PIN da tela, conferido aqui; pelo Mister, a página do link já conferiu o PIN desta pessoa (a proposta autorizada).
    if ('pin' in aut) await this.conferirPin(user, { alvo: 'nota', id: n.id }, aut.pin, n.unidade_id);
    // A confirmação guarda o que a nota cobra de cada linha do pedido, pelo casamento de AGORA (o que a pessoa confirmou): a nota
    // confirmada segura essa quantidade, e a mesma compra cobrada de novo não casa "pronta".
    const cobrado =
      tipo === 'confirmacao' ? ((await casarDaEmpresa(this.db, user.tenantId, hojeISO(), String(n.id))).casamentos.get(String(n.id))?.cobra ?? null) : null;
    // A origem continua "pin": a resposta saiu com o PIN de aprovação (o da página do Mister é o mesmo PIN).
    const r = await this.enviarResposta(n, tipo, { origem: 'pin', quem, justificativa: texto.justificativa, cobrado }, aberto);
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'fiscal',
      acao: 'notas_compra_responder',
      unidadeId: n.unidade_id,
      entidadeTipo: 'nota_compra',
      entidadeId: n.id,
      detalhe: { resposta: tipo, situacao: r.situacao, cStat: r.cStat, ...('proposta' in aut ? { porOnde: 'mister', proposta: aut.proposta } : {}) },
    });
    return r;
  }

  /**
   * Manda UMA resposta à SEFAZ (a Ciência da rotina ou as três com PIN): o certificado conferido primeiro (nada reservado se ele
   * não serve — ERR-099); a vez da nota reservada (uma em andamento por nota, V151); o evento montado, assinado e GUARDADO antes
   * de sair (para o reenvio igual); a rede fora da transação (V167); o desfecho gravado junto com a nota e o uso do certificado.
   */
  async enviarResposta(
    n: any,
    tipo: TipoDeResposta,
    o: {
      origem: 'automatica' | 'pin';
      quem: { id: string; nome: string | null } | null;
      justificativa: string | null;
      /** Só na confirmação: o que a nota cobra de cada linha do pedido (o casamento do momento) — vai à nota quando a SEFAZ registra. */
      cobrado?: CobradoDaNota | null;
    },
    jaAberto?: { credencialId: string; cert: CertificadoA1 },
  ): Promise<ResultadoDaResposta> {
    const tenantId = String(n.tenant_id);
    const unidadeId = String(n.unidade_id);
    const cnpj = String(n.cnpj_destinatario);
    const aberto = jaAberto ?? (await this.certificadoQueServe(tenantId, unidadeId, cnpj));
    if ('problema' in aberto) {
      await this.anotarUso({ tenantId, unidadeId, credencialId: null, para: tipo, quem: o.quem, cnpj, ambiente: n.ambiente, resultado: 'certificado_invalido', motivo: aberto.problema, referencia: n.chave });
      if (o.origem === 'pin') throw conflito(aberto.problema, 'CERTIFICADO');
      throw new ProblemaDoCertificado(aberto.problema);
    }
    let respostaId: string;
    try {
      const [r] = linhas(
        await this.db.execute(sql`
          insert into nota_compra_resposta (tenant_id, unidade_id, nota_id, tipo, tipo_evento, justificativa, origem, pedida_por, pedida_por_nome,
                                            situacao, enviando_ate, tentativas, proxima_tentativa_em, cobrado)
          select n.tenant_id, n.unidade_id, n.id, ${tipo}, ${EVENTO[tipo]}, ${o.justificativa}, ${o.origem},
                 ${o.quem?.id ?? null}::uuid, ${o.quem?.nome ?? null},
                 'enviando', clock_timestamp() + make_interval(secs => ${REENVIO_MS / 1000}), 1, clock_timestamp() + make_interval(secs => ${REENVIO_MS / 1000}),
                 ${tipo === 'confirmacao' && o.cobrado ? JSON.stringify(o.cobrado) : null}::jsonb
            from nota_compra n
           where n.id = ${n.id}::uuid and n.tenant_id = ${tenantId}::uuid and n.resposta is null and n.cancelada_em is null
             and (n.situacao_sefaz is null or n.situacao_sefaz = '1') and n.somos_destinatario
             ${tipo === 'ciencia' ? sql`and n.ciencia_em is null and n.ciencia_recusada_em is null` : sql``}
          returning id`),
      );
      if (!r) throw conflito('A nota mudou enquanto a resposta era preparada. Abra a nota de novo.', 'NOTA_MUDOU');
      respostaId = String(r.id);
    } catch (e: any) {
      if ((e?.code ?? e?.cause?.code) === '23505') throw conflito(TEXTOS_DAS_NOTAS.emAndamento, 'RESPOSTA_EM_ANDAMENTO');
      throw e;
    }
    let assinado: string;
    try {
      const xml = montarEventoDeManifestacao({
        ambiente: n.ambiente,
        cnpj,
        chave: String(n.chave),
        tipo,
        justificativa: o.justificativa,
        dhEvento: dhEmiSefaz(new Date()),
        idLote: String(Date.now()).slice(-15),
      });
      assinado = assinarEvento(xml, aberto.cert);
      await this.db.execute(sql`update nota_compra_resposta set xml_evento = ${assinado}, updated_at = clock_timestamp() where id = ${respostaId}::uuid`);
    } catch (e: any) {
      return this.gravarDesfecho(respostaId, n, tipo, o, { situacao: 'nao_enviada', motivo: String(e?.message ?? e).slice(0, 300) }, aberto.credencialId);
    }
    return this.mandarEGravar(respostaId, n, tipo, o, assinado, aberto);
  }

  /** A rede e o desfecho (o primeiro envio e o reenvio da incerta usam o MESMO evento assinado). */
  private async mandarEGravar(
    respostaId: string,
    n: any,
    tipo: TipoDeResposta,
    o: { origem: 'automatica' | 'pin'; quem: { id: string; nome: string | null } | null },
    assinado: string,
    aberto: { credencialId: string; cert: CertificadoA1 },
  ): Promise<ResultadoDaResposta> {
    let retorno: string;
    try {
      retorno = await this.transporte.enviarEvento({ ambiente: n.ambiente === '2' ? '2' : '1', eventoAssinado: assinado, cert: aberto.cert });
    } catch (e: any) {
      if (e instanceof SefazRecusouChamada)
        return this.gravarDesfecho(respostaId, n, tipo, o, { situacao: 'nao_enviada', motivo: String(e.message).slice(0, 300) }, aberto.credencialId);
      // Sem resposta: o evento pode ter chegado. Fica "incerta" e sai de novo IGUAL (a repetição volta 573 se tiver chegado).
      return this.gravarDesfecho(respostaId, n, tipo, o, { situacao: 'incerta', motivo: e instanceof SefazInalcancavel ? e.message : String(e?.message ?? e).slice(0, 300) }, aberto.credencialId);
    }
    const lido = lerRetornoDaManifestacao(retorno, assinado);
    if (lido.situacao === 'rejeitada')
      return this.gravarDesfecho(respostaId, n, tipo, o, { situacao: 'rejeitada', cStat: lido.cStat, motivo: lido.motivo }, aberto.credencialId);
    return this.gravarDesfecho(
      respostaId,
      n,
      tipo,
      o,
      {
        situacao: 'registrada',
        cStat: lido.cStat,
        motivo: lido.situacao === 'ja_registrada' ? `Já registrada antes (${lido.motivo})` : lido.motivo,
        protocolo: lido.protocolo,
        registradaEm: lido.registradaEm,
        comprovante: lido.procEvento,
      },
      aberto.credencialId,
    );
  }

  private async gravarDesfecho(
    respostaId: string,
    n: any,
    tipo: TipoDeResposta,
    o: { origem: 'automatica' | 'pin'; quem: { id: string; nome: string | null } | null },
    d: { situacao: ResultadoDaResposta['situacao']; cStat?: string; motivo?: string | null; protocolo?: string | null; registradaEm?: Date | null; comprovante?: string | null },
    credencialId: string,
  ): Promise<ResultadoDaResposta> {
    const tenantId = String(n.tenant_id);
    const registradaEm = d.registradaEm ?? null;
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const [r] = linhas(
          await tx.execute(sql`
            update nota_compra_resposta set situacao = ${d.situacao}, cstat = ${d.cStat ?? null}, motivo = ${d.motivo ?? null},
                   protocolo = ${d.protocolo ?? null}, registrada_em = ${registradaEm ? registradaEm.toISOString() : null}::timestamptz,
                   xml_comprovante = coalesce(${d.comprovante ?? null}, xml_comprovante),
                   enviando_ate = null,
                   proxima_tentativa_em = ${d.situacao === 'incerta' ? sql`clock_timestamp() + make_interval(secs => ${REENVIO_MS / 1000})` : sql`null`},
                   updated_at = clock_timestamp()
             where id = ${respostaId}::uuid and situacao in ('enviando', 'incerta')
            returning id`),
        );
        if (!r) return; // outro caminho já gravou o desfecho
        if (d.situacao === 'registrada') {
          if (tipo === 'ciencia')
            await tx.execute(sql`
              update nota_compra set ciencia_em = coalesce(ciencia_em, ${registradaEm ? registradaEm.toISOString() : null}::timestamptz, clock_timestamp()),
                     updated_at = clock_timestamp()
               where id = ${n.id}::uuid and tenant_id = ${tenantId}::uuid`);
          else {
            await tx.execute(sql`
              update nota_compra set resposta = ${tipo},
                     respondida_em = coalesce(${registradaEm ? registradaEm.toISOString() : null}::timestamptz, clock_timestamp()),
                     respondida_por = ${o.quem?.id ?? null}::uuid, respondida_por_nome = ${o.quem?.nome ?? null}, updated_at = clock_timestamp()
               where id = ${n.id}::uuid and tenant_id = ${tenantId}::uuid and resposta is null`);
            // O que a nota cobrou de cada linha (guardado com a resposta, no primeiro envio): vai à nota JUNTO com a confirmação
            // registrada — também no reenvio da incerta e quando a fila trouxe antes o próprio evento (a resposta já gravada pela
            // distribuição). A rejeitada e a que não saiu não chegam aqui: não seguram nada.
            if (tipo === 'confirmacao')
              await tx.execute(sql`
                update nota_compra n set cobrado = r.cobrado, updated_at = clock_timestamp()
                  from nota_compra_resposta r
                 where r.id = ${respostaId}::uuid and r.nota_id = n.id and r.cobrado is not null
                   and n.id = ${n.id}::uuid and n.tenant_id = ${tenantId}::uuid and n.resposta = 'confirmacao' and n.cobrado is null`);
          }
        } else if (d.situacao === 'rejeitada' && tipo === 'ciencia' && o.origem === 'automatica') {
          // A Ciência que a SEFAZ recusou não tenta de novo sozinha (V84): a nota pede a resposta final, com o PIN.
          await tx.execute(sql`
            update nota_compra set ciencia_recusada_em = clock_timestamp(), ciencia_motivo = ${d.motivo ?? null}, updated_at = clock_timestamp()
             where id = ${n.id}::uuid and tenant_id = ${tenantId}::uuid`);
        }
        await this.anotarUso(
          { tenantId, unidadeId: String(n.unidade_id), credencialId, para: tipo, quem: o.quem, cnpj: String(n.cnpj_destinatario), ambiente: n.ambiente, resultado: d.situacao, cstat: d.cStat ?? null, motivo: d.motivo ?? null, referencia: n.chave },
          tx,
        );
      }),
    );
    const frase =
      d.situacao === 'registrada'
        ? `${NOME_DA_RESPOSTA[tipo]} registrada na SEFAZ.`
        : d.situacao === 'incerta'
          ? 'A SEFAZ não respondeu. O Regem confere de novo sozinho, sem mandar outra resposta.'
          : d.situacao === 'rejeitada'
            ? `A SEFAZ não aceitou: ${d.motivo ?? 'sem motivo'}.`
            : `A resposta não saiu: ${d.motivo ?? 'sem motivo'}.`;
    return { situacao: d.situacao, resposta: tipo, nome: NOME_DA_RESPOSTA[tipo], cStat: d.cStat ?? null, motivo: d.motivo ?? null, protocolo: d.protocolo ?? null, frase };
  }

  /** O certificado da loja aberto e conferido para o CNPJ (validade e raiz), ou o problema — nada é enviado sem ele. */
  private async certificadoQueServe(tenantId: string, unidadeId: string, cnpj: string): Promise<{ credencialId: string; cert: CertificadoA1 } | { problema: string }> {
    let aberto: { credencialId: string; cert: CertificadoA1 };
    try {
      aberto = await this.abrirCertificado(this.db, tenantId, unidadeId);
    } catch (e: any) {
      const m = e?.response?.message ?? e?.message;
      return { problema: typeof m === 'string' && m ? m : 'O certificado digital não abriu.' };
    }
    const problemas = problemasDoCertificado(aberto.cert, cnpj);
    return problemas.length ? { problema: problemas.join(' ') } : aberto;
  }

  /** Anota um uso do certificado (na transação de quem chama, quando há uma). */
  private async anotarUso(
    u: {
      tenantId: string;
      unidadeId: string | null;
      credencialId: string | null;
      para: string;
      quem: { id: string; nome: string | null } | null;
      cnpj: string;
      ambiente: string;
      resultado: string;
      cstat?: string | null;
      motivo?: string | null;
      referencia?: string | null;
    },
    tx: any = this.db,
  ) {
    await tx.execute(sql`
      insert into fiscal_certificado_uso (tenant_id, unidade_id, credencial_id, para, quem, quem_nome, cnpj, ambiente, resultado, cstat, motivo, referencia)
      values (${u.tenantId}::uuid, ${u.unidadeId}::uuid, ${u.credencialId && UUID.test(u.credencialId) ? u.credencialId : null}::uuid, ${u.para},
              ${u.quem?.id ?? null}::uuid, ${u.quem?.nome ?? null}, ${u.cnpj}, ${u.ambiente}, ${u.resultado}, ${u.cstat ?? null},
              ${u.motivo ? String(u.motivo).slice(0, 300) : null}, ${u.referencia ?? null})`);
  }

  // ── Buscar pela chave (NS-10) ─────────────────────────────────────────────────────────────────────────────────────────────

  /** POST /notas-compra/buscar-pela-chave — o presidente e o gerente da loja, até 20 por hora por CNPJ (o limite da SEFAZ). */
  async buscarPelaChave(user: AuthUser, unidade: string | null, corpo: unknown) {
    this.exigirDisponivel();
    const d = lerPelaPorta(BuscarPelaChaveDto, corpo);
    const chave = chaveLimpa(d.chave);
    if (!chaveValida(chave)) recusar(TEXTOS_DAS_NOTAS.chaveInvalida, 'CHAVE_INVALIDA');
    if (modeloNaChave(chave) !== '55') recusar(TEXTOS_DAS_NOTAS.soModelo55, 'SO_MODELO_55');
    const loja = await this.lojaDaEscrita(user, unidade, d.unidadeId ?? null);
    const [ja] = linhas(
      await this.db.execute(sql`
        select id::text as id, forma from nota_compra where tenant_id = ${user.tenantId}::uuid and unidade_id = ${loja.id}::uuid and chave = ${chave}`),
    );
    if (ja?.forma === 'completa') return { achou: true, frase: 'Esta nota já está no Regem.', nota: await this.detalhe(user, unidade, ja.id) };
    const [f] = linhas(
      await this.db.execute(sql`
        select id::text as id, cnpj, codigo_uf::text as "codigoUf", ambiente, ligada, bloqueada_ate as "bloqueadaAte"
          from nota_compra_fila where tenant_id = ${user.tenantId}::uuid and unidade_id = ${loja.id}::uuid`),
    );
    if (!f?.ligada) throw conflito(TEXTOS_DAS_NOTAS.lojaDesligada, 'LOJA_DESLIGADA');
    if (f.bloqueadaAte && new Date(f.bloqueadaAte).getTime() > Date.now())
      throw conflito(TEXTOS_DAS_NOTAS.bloqueada(horaCurta(new Date(f.bloqueadaAte))), 'SEFAZ_PEDIU_PAUSA');
    const cnpj = String(f.cnpj);
    const aberto = await this.certificadoQueServe(user.tenantId, loja.id, cnpj);
    if ('problema' in aberto) throw conflito(aberto.problema, 'CERTIFICADO');
    // O teto de 20 por hora, reservado na MESMA instrução que o confere (V98).
    const [reservou] = linhas(
      await this.db.execute(sql`
        update nota_compra_fila
           set consultas_chave = array(select t from unnest(consultas_chave) t where t > now() - interval '1 hour') || now(),
               updated_at = clock_timestamp()
         where id = ${f.id}::uuid and ligada
           and (select count(*) from unnest(consultas_chave) t where t > now() - interval '1 hour') < ${CONSULTAS_PELA_CHAVE_POR_HORA}
        returning id`),
    );
    if (!reservou) {
      const [p] = linhas(
        await this.db.execute(sql`
          select min(t) + interval '1 hour' as livre from nota_compra_fila, unnest(consultas_chave) t
           where id = ${f.id}::uuid and t > now() - interval '1 hour'`),
      );
      throw new HttpException(
        { message: TEXTOS_DAS_NOTAS.limiteDaChave(p?.livre ? horaCurta(new Date(p.livre)) : 'daqui a pouco'), code: 'LIMITE_DA_CHAVE' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const quem = { id: user.colaboradorId, nome: user.nome ?? null };
    const ambiente: '1' | '2' = f.ambiente === '2' ? '2' : '1';
    let retorno: string;
    try {
      retorno = await this.transporte.distribuir({
        ambiente,
        pedidoXml: montarPedidoPelaChave({ ambiente, cnpj, codigoUf: f.codigoUf, chave }),
        cert: aberto.cert,
      });
    } catch (e: any) {
      const resultado = e instanceof SefazRecusouChamada ? 'recusou_a_chamada' : 'sem_resposta';
      await this.anotarUso({ tenantId: user.tenantId, unidadeId: loja.id, credencialId: aberto.credencialId, para: 'busca_pela_chave', quem, cnpj, ambiente, resultado, motivo: String(e?.message ?? e), referencia: chave });
      throw new HttpException({ message: 'A SEFAZ não respondeu agora. Tente de novo em alguns minutos.', code: 'SEFAZ_SEM_RESPOSTA' }, HttpStatus.SERVICE_UNAVAILABLE);
    }
    let ret: ReturnType<typeof lerRetornoDaDistribuicao>;
    try {
      ret = lerRetornoDaDistribuicao(retorno);
    } catch (e: any) {
      await this.anotarUso({ tenantId: user.tenantId, unidadeId: loja.id, credencialId: aberto.credencialId, para: 'busca_pela_chave', quem, cnpj, ambiente, resultado: 'recusou_a_chamada', motivo: String(e?.message ?? e), referencia: chave });
      throw new HttpException({ message: 'A resposta da SEFAZ veio ilegível. Tente de novo em alguns minutos.', code: 'SEFAZ_ILEGIVEL' }, HttpStatus.SERVICE_UNAVAILABLE);
    }
    const lidos = ret.documentos.map((doc) => ({ doc, lido: lerDocumento(doc) }));
    const conferidas = this.conferirCompletas(lidos);
    await repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        if (ret.cStat === '656')
          await tx.execute(sql`
            update nota_compra_fila set bloqueada_ate = clock_timestamp() + make_interval(secs => ${65 * 60}),
                   proxima_busca_em = greatest(proxima_busca_em, clock_timestamp() + make_interval(secs => ${65 * 60})), updated_at = clock_timestamp()
             where id = ${f.id}::uuid`);
        await this.guardarDocumentos(tx, { tenantId: user.tenantId, unidadeId: loja.id, cnpj, ambiente }, lidos, conferidas);
        await this.anotarUso(
          { tenantId: user.tenantId, unidadeId: loja.id, credencialId: aberto.credencialId, para: 'busca_pela_chave', quem, cnpj, ambiente, resultado: ret.cStat === '138' ? 'ok' : 'rejeitado', cstat: ret.cStat, motivo: ret.xMotivo, referencia: chave },
          tx,
        );
      }),
    );
    const [agora] = linhas(
      await this.db.execute(sql`
        select id::text as id from nota_compra where tenant_id = ${user.tenantId}::uuid and unidade_id = ${loja.id}::uuid and chave = ${chave}`),
    );
    return {
      achou: !!agora,
      frase: fraseDaConsultaPelaChave(ret.cStat, ret.xMotivo || null),
      nota: agora ? await this.detalhe(user, unidade, agora.id) : null,
    };
  }

  // ── A rotina ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /** Uma volta: as respostas paradas, as filas devidas e a Ciência automática. `soDaEmpresa` é só do teste (V32). */
  async volta(soDaEmpresa?: string): Promise<{ filas: number; paginas: number; notas: number; ciencias: number; reenvios: number }> {
    const resumo = { filas: 0, paginas: 0, notas: 0, ciencias: 0, reenvios: 0 };
    if (ehServidorLocal()) return resumo;
    const inicio = Date.now();
    const so = soDaEmpresa ? sql`and f.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    resumo.reenvios = await this.reenviarParadas(soDaEmpresa);
    // V84: o pulo está no where — só as ligadas, na hora, sem vez de outra volta, de empresa e loja vivas.
    const devidas = linhas(
      await this.db.execute(sql`
        select f.id::text as id from nota_compra_fila f
          join empresa e on e.id = f.tenant_id and e.deleted_at is null
          join unidade u on u.id = f.unidade_id and u.deleted_at is null
         where f.ligada and f.proxima_busca_em <= now() and (f.em_busca_ate is null or f.em_busca_ate < now()) ${so}
         order by f.proxima_busca_em
         limit ${FILAS_POR_VOLTA}`),
    );
    for (const d of devidas) {
      if (Date.now() - inicio > ORCAMENTO_DA_VOLTA_MS) break;
      const r = await this.buscarNaFila(String(d.id));
      if (r) {
        resumo.filas++;
        resumo.paginas += r.paginas;
        resumo.notas += r.notas;
      }
    }
    if (Date.now() - inicio <= ORCAMENTO_DA_VOLTA_MS) resumo.ciencias = await this.cienciasDevidas(soDaEmpresa, inicio);
    return resumo;
  }

  /** Reserva a vez da fila (V151). `null` = outra volta pegou, ou ela não está mais devida. */
  private async pegarAVez(filaId: string): Promise<Fila | null> {
    const marca = randomUUID();
    const [f] = linhas(
      await this.db.execute(sql`
        update nota_compra_fila set em_busca_marca = ${marca}::uuid, em_busca_ate = clock_timestamp() + make_interval(secs => ${VEZ_DA_FILA_MS / 1000}),
               updated_at = clock_timestamp()
         where id = ${filaId}::uuid and ligada and proxima_busca_em <= now() and (em_busca_ate is null or em_busca_ate < now())
        returning id::text as id, tenant_id::text as "tenantId", unidade_id::text as "unidadeId", cnpj, codigo_uf::text as "codigoUf",
                  ambiente, ult_nsu as "ultNsu"`),
    );
    if (!f) return null;
    return { ...f, ambiente: f.ambiente === '2' ? '2' : '1', marca } as Fila;
  }

  private async soltarAVez(f: Fila) {
    await this.db.execute(sql`
      update nota_compra_fila set em_busca_marca = null, em_busca_ate = null
       where id = ${f.id}::uuid and em_busca_marca = ${f.marca}::uuid`);
  }

  /** As páginas de uma fila, até o fim ou o teto da volta. Exportada para o teste. */
  async buscarNaFila(filaId: string): Promise<{ paginas: number; notas: number; desfecho: DesfechoDaBusca } | null> {
    const f = await this.pegarAVez(filaId);
    if (!f) return null;
    let paginas = 0;
    let notas = 0;
    let desfecho: DesfechoDaBusca = 'continua';
    try {
      const aberto = await this.certificadoQueServe(f.tenantId, f.unidadeId, f.cnpj);
      if ('problema' in aberto) {
        desfecho = 'certificado_invalido';
        await this.gravarPagina(f, { desfecho, cStat: null, motivo: aberto.problema, credencialId: null, lidos: [], conferidas: new Map(), ultNSU: null, maxNSU: null });
        return { paginas, notas, desfecho };
      }
      let ult = f.ultNsu;
      while (paginas < PAGINAS_POR_VOLTA) {
        let ret: ReturnType<typeof lerRetornoDaDistribuicao>;
        try {
          const xml = await this.transporte.distribuir({
            ambiente: f.ambiente,
            pedidoXml: montarPedidoPeloNsu({ ambiente: f.ambiente, cnpj: f.cnpj, codigoUf: f.codigoUf, ultNsu: ult }),
            cert: aberto.cert,
          });
          ret = lerRetornoDaDistribuicao(xml);
        } catch (e: any) {
          desfecho = e instanceof SefazInalcancavel ? 'sem_resposta' : 'recusou_a_chamada';
          await this.gravarPagina(f, { desfecho, cStat: null, motivo: String(e?.message ?? e).slice(0, 300), credencialId: aberto.credencialId, lidos: [], conferidas: new Map(), ultNSU: null, maxNSU: null });
          break;
        }
        paginas++;
        desfecho = desfechoDoRetorno(ret);
        const lidos = ret.documentos.map((doc) => ({ doc, lido: lerDocumento(doc) }));
        const conferidas = this.conferirCompletas(lidos);
        const ok = await this.gravarPagina(f, { desfecho, cStat: ret.cStat, motivo: ret.xMotivo, credencialId: aberto.credencialId, lidos, conferidas, ultNSU: ret.ultNSU, maxNSU: ret.maxNSU });
        if (!ok) break; // a vez venceu e outra volta pegou: nada desta página foi gravado
        notas += lidos.filter((l) => l.lido.tipo === 'resumo' || l.lido.tipo === 'completa').length;
        if (desfecho !== 'continua') break;
        if (ret.ultNSU && nsuMaior(ret.ultNSU, ult)) ult = ret.ultNSU;
        else break; // a SEFAZ não andou: não pedir a mesma página de novo
      }
      if (desfecho === 'continua')
        // Parou no teto da volta: a próxima volta continua já.
        await this.db.execute(sql`update nota_compra_fila set proxima_busca_em = clock_timestamp() where id = ${f.id}::uuid and em_busca_marca = ${f.marca}::uuid`);
      return { paginas, notas, desfecho };
    } finally {
      await this.soltarAVez(f);
    }
  }

  /** A conferência das notas inteiras (só CPU — fora da transação). */
  private conferirCompletas(lidos: { doc: DocumentoDistribuido; lido: DocumentoLido }[]): Map<string, ReturnType<typeof conferirNotaCompleta>> {
    const m = new Map<string, ReturnType<typeof conferirNotaCompleta>>();
    for (const { doc, lido } of lidos) if (lido.tipo === 'completa') m.set(doc.nsu, conferirNotaCompleta(lido.xml));
    return m;
  }

  /**
   * Uma página na MESMA transação: a vez conferida (travada), as notas e os eventos, a posição da fila, e o uso do certificado.
   * `false` = a vez não é mais desta volta — nada gravado.
   */
  private async gravarPagina(
    f: Fila,
    p: {
      desfecho: DesfechoDaBusca;
      cStat: string | null;
      motivo: string | null;
      credencialId: string | null;
      lidos: { doc: DocumentoDistribuido; lido: DocumentoLido }[];
      conferidas: Map<string, ReturnType<typeof conferirNotaCompleta>>;
      ultNSU: string | null;
      maxNSU: string | null;
    },
  ): Promise<boolean> {
    const agora = new Date();
    const proxima = proximaBuscaDepois(p.desfecho, agora);
    const andou = (p.desfecho === 'continua' || p.desfecho === 'em_dia') && nsuValido(p.ultNSU);
    const falhou = !['continua', 'em_dia', 'nada_novo'].includes(p.desfecho);
    return repetirNoImpasse(() =>
      this.db.transaction(async (tx) => {
        const [vez] = linhas(
          await tx.execute(sql`select ult_nsu from nota_compra_fila where id = ${f.id}::uuid and em_busca_marca = ${f.marca}::uuid for update`),
        );
        if (!vez) return false;
        if (p.lidos.length) await this.guardarDocumentos(tx, { tenantId: f.tenantId, unidadeId: f.unidadeId, cnpj: f.cnpj, ambiente: f.ambiente }, p.lidos, p.conferidas);
        await tx.execute(sql`
          update nota_compra_fila set
                 ult_nsu = ${andou ? sql`case when ${p.ultNSU} > ult_nsu then ${p.ultNSU} else ult_nsu end` : sql`ult_nsu`},
                 max_nsu = ${nsuValido(p.maxNSU) ? sql`${p.maxNSU}` : sql`max_nsu`},
                 ultima_busca_em = clock_timestamp(),
                 ultimo_desfecho = ${p.desfecho}, ultimo_cstat = ${p.cStat}, ultimo_motivo = ${p.motivo ? String(p.motivo).slice(0, 300) : null},
                 falhas_seguidas = ${falhou ? sql`falhas_seguidas + 1` : sql`0`},
                 proxima_busca_em = ${proxima ? sql`${proxima.toISOString()}::timestamptz` : sql`clock_timestamp()`},
                 bloqueada_ate = ${p.desfecho === 'bloqueado' && proxima ? sql`${proxima.toISOString()}::timestamptz` : sql`bloqueada_ate`},
                 em_busca_ate = clock_timestamp() + make_interval(secs => ${VEZ_DA_FILA_MS / 1000}),
                 updated_at = clock_timestamp()
           where id = ${f.id}::uuid and em_busca_marca = ${f.marca}::uuid`);
        await this.anotarUso(
          {
            tenantId: f.tenantId,
            unidadeId: f.unidadeId,
            credencialId: p.credencialId,
            para: 'busca_notas',
            quem: null,
            cnpj: f.cnpj,
            ambiente: f.ambiente,
            resultado: p.desfecho,
            cstat: p.cStat,
            motivo: p.motivo,
            referencia: p.ultNSU ?? f.ultNsu,
          },
          tx,
        );
        return true;
      }),
    );
  }

  /**
   * Guarda os documentos de uma página (ou da busca pela chave), na transação de quem chama. A nota pela CHAVE: o resumo cria ou
   * atualiza o resumo; a nota inteira conferida vira `completa`; a que não confere fica em `xml_recusado` (nunca por cima da boa);
   * o evento vai para `nota_compra_evento` e marca a nota (o cancelamento; a resposta registrada fora do Regem).
   */
  private async guardarDocumentos(
    tx: any,
    fila: { tenantId: string; unidadeId: string; cnpj: string; ambiente: string },
    lidos: { doc: DocumentoDistribuido; lido: DocumentoLido }[],
    conferidas: Map<string, ReturnType<typeof conferirNotaCompleta>>,
  ) {
    const chaves = new Set<string>();
    for (const { doc, lido } of lidos) {
      if (lido.tipo === 'resumo') {
        const datas = lido.emitidaEm ? datasDoPrazo(lido.emitidaEm) : null;
        await tx.execute(sql`
          insert into nota_compra (tenant_id, unidade_id, ambiente, chave, cnpj_destinatario, somos_destinatario, emitente_documento,
                                   emitente_nome, emitente_ie, tipo_nf, valor, emitida_em, autorizada_em, protocolo, dig_val,
                                   situacao_sefaz, forma, xml_resumo, nsu, prazo_resposta_em, ultimo_dia_seguro)
          values (${fila.tenantId}::uuid, ${fila.unidadeId}::uuid, ${fila.ambiente}, ${lido.chave}, ${fila.cnpj}, true,
                  ${lido.emitenteDocumento || null}, ${lido.emitenteNome}, ${lido.emitenteIe}, ${lido.tipoNf}, ${lido.valor},
                  ${lido.emitidaEm ? lido.emitidaEm.toISOString() : null}::timestamptz,
                  ${lido.autorizadaEm ? lido.autorizadaEm.toISOString() : null}::timestamptz, ${lido.protocolo}, ${lido.digVal},
                  ${lido.situacaoSefaz}, 'resumo', ${doc.xml}, ${doc.nsu},
                  ${datas?.prazo ?? null}::date, ${datas?.ultimoDiaSeguro ?? null}::date)
          on conflict (tenant_id, chave) do update set
            situacao_sefaz = coalesce(excluded.situacao_sefaz, nota_compra.situacao_sefaz),
            xml_resumo = excluded.xml_resumo,
            updated_at = clock_timestamp()
          where nota_compra.forma = 'resumo'`);
        chaves.add(lido.chave);
      } else if (lido.tipo === 'completa') {
        const c = conferidas.get(doc.nsu) ?? conferirNotaCompleta(lido.xml);
        if (c.ok) {
          await this.guardarCompleta(tx, fila, c.nota, doc);
          chaves.add(c.nota.chave);
        } else if (c.chave) {
          // A nota que não conferiu fica guardada para a análise, com o motivo — e nunca por cima da nota boa.
          await tx.execute(sql`
            insert into nota_compra (tenant_id, unidade_id, ambiente, chave, cnpj_destinatario, somos_destinatario, emitente_documento,
                                     forma, xml_recusado, conferencia, conferencia_motivo, nsu)
            values (${fila.tenantId}::uuid, ${fila.unidadeId}::uuid, ${fila.ambiente}, ${c.chave}, ${fila.cnpj}, true,
                    ${c.chave.slice(6, 20)}, 'resumo', ${lido.xml}, 'recusada', ${c.motivo}, ${doc.nsu})
            on conflict (tenant_id, chave) do update set xml_recusado = excluded.xml_recusado, conferencia = 'recusada',
              conferencia_motivo = excluded.conferencia_motivo, updated_at = clock_timestamp()
            where nota_compra.forma <> 'completa'`);
          chaves.add(c.chave);
        }
      } else if (lido.tipo === 'evento') {
        await tx.execute(sql`
          insert into nota_compra_evento (tenant_id, chave, tipo_evento, seq, autor_documento, orgao, quando, descricao, protocolo, nsu)
          values (${fila.tenantId}::uuid, ${lido.chave}, ${lido.tipoEvento}, ${lido.seq}, ${lido.autorDocumento || null}, ${lido.orgao},
                  ${lido.quando ? lido.quando.toISOString() : null}::timestamptz, ${lido.descricao}, ${lido.protocolo}, ${doc.nsu})
          on conflict (tenant_id, chave, tipo_evento, seq) do nothing`);
        chaves.add(lido.chave);
      }
    }
    if (chaves.size) await this.aplicarEventos(tx, fila, [...chaves]);
  }

  private async guardarCompleta(tx: any, fila: { tenantId: string; unidadeId: string; cnpj: string; ambiente: string }, n: NotaConferida, doc: DocumentoDistribuido) {
    const datas = n.emitidaEm ? datasDoPrazo(n.emitidaEm) : null;
    const destinataria = cnpjLimpo(n.destinatarioDocumento) === cnpjLimpo(fila.cnpj);
    // Os itens lidos do XML UMA vez, aqui, e gravados junto com a nota (`itens`, mig 612): a lista e o casamento leem a coluna.
    const itens = JSON.stringify(itensDaNota(doc.xml));
    await tx.execute(sql`
      insert into nota_compra (tenant_id, unidade_id, ambiente, chave, cnpj_destinatario, somos_destinatario, emitente_documento, emitente_nome,
                               emitente_ie, tipo_nf, valor, emitida_em, autorizada_em, protocolo, dig_val, situacao_sefaz, forma,
                               xml_completo, itens, conferencia, nsu, prazo_resposta_em, ultimo_dia_seguro)
      values (${fila.tenantId}::uuid, ${fila.unidadeId}::uuid, ${fila.ambiente}, ${n.chave}, ${fila.cnpj}, ${destinataria},
              ${n.emitenteDocumento}, ${n.emitenteNome}, ${n.emitenteIe}, ${n.tipoNf}, ${n.valor},
              ${n.emitidaEm ? n.emitidaEm.toISOString() : null}::timestamptz, ${n.autorizadaEm ? n.autorizadaEm.toISOString() : null}::timestamptz,
              ${n.protocolo}, ${n.digVal}, '1', 'completa', ${doc.xml}, ${itens}::jsonb, 'ok', ${doc.nsu},
              ${datas?.prazo ?? null}::date, ${datas?.ultimoDiaSeguro ?? null}::date)
      on conflict (tenant_id, chave) do update set
        forma = 'completa', xml_completo = excluded.xml_completo, itens = excluded.itens, conferencia = 'ok', conferencia_motivo = null,
        somos_destinatario = excluded.somos_destinatario,
        emitente_documento = excluded.emitente_documento, emitente_nome = excluded.emitente_nome, emitente_ie = excluded.emitente_ie,
        tipo_nf = excluded.tipo_nf, valor = excluded.valor, emitida_em = excluded.emitida_em, autorizada_em = excluded.autorizada_em,
        protocolo = excluded.protocolo, dig_val = excluded.dig_val,
        situacao_sefaz = case when nota_compra.situacao_sefaz in ('2', '3') then nota_compra.situacao_sefaz else '1' end,
        prazo_resposta_em = excluded.prazo_resposta_em, ultimo_dia_seguro = excluded.ultimo_dia_seguro,
        updated_at = clock_timestamp()`);
  }

  /** Os eventos guardados valem para a nota, chegue ela antes ou depois deles. */
  private async aplicarEventos(tx: any, fila: { tenantId: string; cnpj: string }, chaves: string[]) {
    const lista = `{${chaves.join(',')}}`;
    await tx.execute(sql`
      update nota_compra n set situacao_sefaz = '3', cancelada_em = coalesce(n.cancelada_em, e.quando, clock_timestamp()), updated_at = clock_timestamp()
        from nota_compra_evento e
       where e.tenant_id = n.tenant_id and e.chave = n.chave and n.tenant_id = ${fila.tenantId}::uuid and n.chave = any(${lista}::text[])
         and e.tipo_evento in (${sql.join([...EVENTOS_DE_CANCELAMENTO].map((t) => sql`${t}`), sql`, `)}) and n.cancelada_em is null`);
    // A resposta registrada fora do Regem (o programa do contador, o portal) — só a do próprio CNPJ (a raiz).
    const raiz = raizDoCnpj(fila.cnpj);
    await tx.execute(sql`
      update nota_compra n set ciencia_em = coalesce(n.ciencia_em, e.quando, clock_timestamp()), updated_at = clock_timestamp()
        from nota_compra_evento e
       where e.tenant_id = n.tenant_id and e.chave = n.chave and n.tenant_id = ${fila.tenantId}::uuid and n.chave = any(${lista}::text[])
         and e.tipo_evento = ${EVENTO.ciencia} and left(coalesce(e.autor_documento, ''), 8) = ${raiz} and n.ciencia_em is null`);
    const finais = [EVENTO.confirmacao, EVENTO.desconhecimento, EVENTO.nao_realizada];
    const casos = finais.map((tp) => sql`when ${tp} then ${tipoDoEvento(tp)}`);
    await tx.execute(sql`
      update nota_compra n set resposta = case e.tipo_evento ${sql.join(casos, sql` `)} end,
             respondida_em = coalesce(e.quando, clock_timestamp()), respondida_por_nome = 'Fora do Regem', updated_at = clock_timestamp()
        from (select distinct on (chave) * from nota_compra_evento
               where tenant_id = ${fila.tenantId}::uuid and chave = any(${lista}::text[])
                 and tipo_evento in (${sql.join(finais.map((t) => sql`${t}`), sql`, `)}) and left(coalesce(autor_documento, ''), 8) = ${raiz}
               order by chave, quando desc nulls last) e
       where e.tenant_id = n.tenant_id and e.chave = n.chave and n.tenant_id = ${fila.tenantId}::uuid and n.resposta is null`);
  }

  /** As respostas paradas: "enviando" vencida sem evento guardado não saiu; com evento, e as incertas, saem de novo IGUAIS. */
  private async reenviarParadas(soDaEmpresa?: string): Promise<number> {
    const so = soDaEmpresa ? sql`and r.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    await this.db.execute(sql`
      update nota_compra_resposta r set situacao = 'nao_enviada', motivo = 'O Regem parou antes de mandar. Responda de novo.',
             enviando_ate = null, proxima_tentativa_em = null, updated_at = clock_timestamp()
       where r.situacao = 'enviando' and r.xml_evento is null and r.proxima_tentativa_em <= now() ${so}`);
    await this.db.execute(sql`
      update nota_compra_resposta r set situacao = 'nao_enviada', motivo = 'A SEFAZ não respondeu depois de várias tentativas. Responda de novo.',
             enviando_ate = null, proxima_tentativa_em = null, updated_at = clock_timestamp()
       where r.situacao in ('enviando', 'incerta') and r.tentativas >= ${REENVIOS} and r.proxima_tentativa_em <= now() ${so}`);
    const devidas = linhas(
      await this.db.execute(sql`
        select r.id::text as id from nota_compra_resposta r
         where r.situacao in ('enviando', 'incerta') and r.xml_evento is not null and r.proxima_tentativa_em <= now() ${so}
         order by r.proxima_tentativa_em limit 20`),
    );
    let n = 0;
    for (const d of devidas) {
      // A vez do reenvio: a próxima tentativa empurrada na mesma instrução que a pega (V151).
      const [r] = linhas(
        await this.db.execute(sql`
          update nota_compra_resposta set situacao = 'incerta', tentativas = tentativas + 1,
                 proxima_tentativa_em = clock_timestamp() + make_interval(secs => ${REENVIO_MS / 1000}), updated_at = clock_timestamp()
           where id = ${d.id}::uuid and situacao in ('enviando', 'incerta') and proxima_tentativa_em <= now()
          returning id::text as id, nota_id::text as "notaId", tipo, origem, pedida_por::text as "pedidaPor", pedida_por_nome as "pedidaPorNome", xml_evento as xml`),
      );
      if (!r) continue;
      const [nota] = linhas(await this.db.execute(sql`select * from nota_compra where id = ${r.notaId}::uuid`));
      if (!nota) continue;
      const aberto = await this.certificadoQueServe(String(nota.tenant_id), String(nota.unidade_id), String(nota.cnpj_destinatario));
      if ('problema' in aberto) continue; // tenta na próxima (o evento guardado continua igual)
      const quem = r.pedidaPor ? { id: r.pedidaPor, nome: r.pedidaPorNome ?? null } : null;
      await this.mandarEGravar(r.id, nota, r.tipo as TipoDeResposta, { origem: r.origem, quem }, String(r.xml), aberto);
      n++;
    }
    return n;
  }

  /** A Ciência automática das notas novas — só com a autorização do presidente gravada (NS-2), dentro do prazo dela. */
  private async cienciasDevidas(soDaEmpresa: string | undefined, inicio: number): Promise<number> {
    const so = soDaEmpresa ? sql`and n.tenant_id = ${soDaEmpresa}::uuid` : sql``;
    const desde = new Date(Date.now() - (PRAZO_DA_CIENCIA_DIAS - FOLGA_DA_CIENCIA_DIAS) * 86_400_000).toISOString();
    // V84: tudo o que faria pular está no where (autorização, prazo, a vez da nota, a recusa anterior, a loja ligada e viva).
    const devidas = linhas(
      await this.db.execute(sql`
        select n.* from nota_compra n
          join nota_compra_ciencia c on c.tenant_id = n.tenant_id and c.ligada
          join nota_compra_fila f on f.tenant_id = n.tenant_id and f.unidade_id = n.unidade_id and f.ligada
          join empresa e on e.id = n.tenant_id and e.deleted_at is null
          join unidade u on u.id = n.unidade_id and u.deleted_at is null
         where n.forma = 'resumo' and n.ciencia_em is null and n.resposta is null and n.ciencia_recusada_em is null and n.cancelada_em is null
           and n.somos_destinatario and (n.situacao_sefaz is null or n.situacao_sefaz = '1')
           and n.autorizada_em > ${desde}::timestamptz and n.chave ~ '^[0-9]{44}$' and n.cnpj_destinatario ~ '^[0-9]{14}$'
           and coalesce(f.ultimo_desfecho, '') <> 'certificado_invalido'
           and not exists (select 1 from nota_compra_resposta r where r.nota_id = n.id and r.situacao in ('enviando', 'incerta'))
           ${so}
         order by n.autorizada_em
         limit ${CIENCIAS_POR_VOLTA}`),
    );
    let feitas = 0;
    const semCertificado = new Set<string>();
    for (const n of devidas) {
      if (Date.now() - inicio > ORCAMENTO_DA_VOLTA_MS) break;
      if (semCertificado.has(String(n.unidade_id))) continue; // um uso anotado por loja por volta, não um por nota
      try {
        const r = await this.enviarResposta(n, 'ciencia', { origem: 'automatica', quem: null, justificativa: null });
        if (r.situacao === 'registrada') feitas++;
      } catch (e: any) {
        if (e instanceof ProblemaDoCertificado) {
          semCertificado.add(String(n.unidade_id));
          continue;
        }
        if (e instanceof ConflictException) continue; // outra volta pegou a nota
        this.log.error(`A Ciência de uma nota falhou: ${String(e?.message ?? e).slice(0, 200)}`);
      }
    }
    return feitas;
  }

  // ── Leitura ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

  /**
   * GET /notas-compra — a lista de Estoque › Notas de compra. As situações (Casou com o pedido, Com diferença, Sem pedido, Fornecedor
   * desconhecido) saem do CASAMENTO (`casamento.ts`, lido para a empresa inteira por `casarDaEmpresa`), que não cabe num `where`: o
   * recorte do filtro (loja, período, busca) é lido INTEIRO, até 3.000 notas (passou disso, 400 pedindo um período menor), e as
   * situações, a contagem e a página saem dele (V39: o recorte inteiro, nunca a página). A ordem é a do último dia seguro; as
   * canceladas e as de outra destinatária depois; as respondidas no fim. O presidente recebe também as notas PRONTAS para a
   * confirmação em lote (NS-4), da loja do filtro, sem o período nem a busca.
   * `tudo` (só o Mister, nunca a rota): o recorte inteiro numa página, sem o lote — ele procura a nota pelo nome do fornecedor.
   */
  async listar(user: AuthUser, unidade: string | null, consulta: unknown, { tudo = false }: { tudo?: boolean } = {}) {
    const q = lerPelaPorta(ListarNotasDto, consulta ?? {});
    // A data pela ida e volta (V158): o 30/02 passa no formato e o banco daria 500.
    for (const d of [q.de, q.ate]) if (d !== undefined && !ehDia(d)) recusar('Escolha uma data que existe no calendário.', 'DATA_INVALIDA');
    if (q.periodo && (q.de !== undefined || q.ate !== undefined))
      recusar('Período: use os últimos dias (ou este mês) ou as datas do início e do fim, não os dois.', 'PERIODO_DUPLO');
    const lojas = await this.lojasVisiveis(user, unidade);
    const situacao: SituacaoDaLista = q.situacao ?? 'todas';
    const pagina = q.pagina ? Number(q.pagina) : 1;
    const contagens = Object.fromEntries(SITUACOES_DA_LISTA.map((s) => [s, 0])) as Record<SituacaoDaLista, number>;
    const presidente = user.categoria === 'presidente';
    const ids = q.unidadeId ? lojas.filter((l) => l.id === q.unidadeId).map((l) => l.id) : lojas.map((l) => l.id);
    if (!ids.length) return { total: 0, pagina, porPagina: POR_PAGINA, contagens, itens: [] as any[], lote: presidente ? { prontas: [], fora: [], alemDoLote: 0 } : null };
    const hoje = hojeISO();
    let de = q.de ?? null;
    let ate = q.ate ?? null;
    if (q.periodo) {
      // "Últimos N dias" e "Este mês" no dia da LOJA (V46, ERR-1760): a conta é do servidor, nunca do navegador.
      const dia = await diaDaLojaDoEstoque(this.db, user.tenantId, ids.length === 1 ? ids[0] : null);
      de = q.periodo === 'mes' ? `${dia.slice(0, 8)}01` : somarDias(dia, -(Number(q.periodo) - 1));
      ate = dia;
    }
    const busca = q.busca?.trim();
    const termo = busca ? `%${busca.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
    const docDaBusca = busca ? cnpjLimpo(busca) : '';
    const lidas = linhas(
      await this.db.execute(sql`
        select n.id::text as id, n.unidade_id::text as "unidadeId", u.nome as loja, n.chave, n.emitente_documento as "emitenteDocumento",
               n.emitente_nome as "emitenteNome", n.valor, n.emitida_em as "emitidaEm", n.autorizada_em as "autorizadaEm",
               to_char(n.prazo_resposta_em, 'YYYY-MM-DD') as prazo, to_char(n.ultimo_dia_seguro, 'YYYY-MM-DD') as "ultimoDiaSeguro",
               n.forma, n.ciencia_em as "cienciaEm", n.resposta, n.respondida_em as "respondidaEm", n.situacao_sefaz as "situacaoSefaz",
               n.cancelada_em as "canceladaEm", n.conferencia, n.somos_destinatario as "somosDestinatario", ${VERSAO_SQL} as versao,
               exists (select 1 from nota_compra_resposta r where r.nota_id = n.id and r.situacao in ('enviando', 'incerta')) as "emAndamento"
          from nota_compra n join unidade u on u.id = n.unidade_id
         where n.tenant_id = ${user.tenantId}::uuid and n.unidade_id = any(${listaPg(ids)}::uuid[])
           and ${noPeriodoDeDias(sql`n.emitida_em`, de, ate)}
           ${
             termo
               ? sql`and (n.emitente_nome ilike ${termo} or n.chave like ${docDaBusca ? `%${docDaBusca}%` : termo}
                          ${docDaBusca ? sql`or n.emitente_documento like ${`%${docDaBusca}%`}` : sql``})`
               : sql``
           }
         order by n.emitida_em desc nulls last, n.id
         limit ${MAX_DA_LISTA + 1}`),
    );
    if (lidas.length > MAX_DA_LISTA) recusar('São notas demais para este filtro. Escolha um período menor ou busque pelo fornecedor.', 'LISTA_GRANDE');
    const casa = await casarDaEmpresa(this.db, user.tenantId, hoje);
    const valores = veValores(user);
    const chegando = somarDias(hoje, PRAZO_CHEGANDO_DIAS);
    const daTela = lidas.map((i) => {
      const tela = this.paraATela(i, valores, hoje, casa.casamentos.get(String(i.id)) ?? null);
      const sits: SituacaoDaLista[] = ['todas'];
      if (tela.resposta) sits.push('respondidas');
      else if (tela.aberta) {
        if (tela.casamento) sits.push(tela.casamento.situacao === 'sem_pedido' ? 'sem_pedido' : tela.casamento.situacao);
        if (tela.ultimoDiaSeguro && tela.ultimoDiaSeguro <= chegando) sits.push('prazo_chegando');
      }
      return { tela, sits };
    });
    for (const l of daTela) for (const s of l.sits) contagens[s]++;
    const filtradas = daTela.filter((l) => l.sits.includes(situacao)).map((l) => l.tela);
    filtradas.sort(ordemDaLista);
    return {
      total: filtradas.length,
      pagina,
      porPagina: POR_PAGINA,
      contagens,
      itens: tudo ? filtradas : filtradas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA),
      lote: presidente && !tudo ? await this.notasDoLote(user.tenantId, ids, casa) : null,
    };
  }

  /** As notas prontas para a confirmação em lote (NS-4), as primeiras pelo último dia seguro, e as que casaram e ficam de fora. */
  private async notasDoLote(tenantId: string, lojaIds: string[], casa: CasamentoDaEmpresa) {
    const casadas = [...casa.casamentos.entries()].filter(([, c]) => c.situacao === 'casou').map(([id]) => id);
    if (!casadas.length) return { prontas: [], fora: [], alemDoLote: 0 };
    const lidas = linhas(
      await this.db.execute(sql`
        select n.id::text as id, n.unidade_id::text as "unidadeId", u.nome as loja, n.emitente_nome as "emitenteNome", n.chave, n.valor,
               n.cnpj_destinatario as cnpj, to_char(n.ultimo_dia_seguro, 'YYYY-MM-DD') as "ultimoDiaSeguro", ${VERSAO_SQL} as versao,
               exists (select 1 from nota_compra_resposta r where r.nota_id = n.id and r.situacao in ('enviando', 'incerta')) as "emAndamento"
          from nota_compra n join unidade u on u.id = n.unidade_id
         where n.tenant_id = ${tenantId}::uuid and n.unidade_id = any(${listaPg(lojaIds)}::uuid[]) and n.id = any(${listaPg(casadas)}::uuid[])
           and n.resposta is null
         order by n.ultimo_dia_seguro nulls last, n.emitida_em, n.id`),
    );
    const prontas: any[] = [];
    const fora: any[] = [];
    for (const n of lidas) {
      const c = casa.casamentos.get(String(n.id))!;
      const resumo = { id: String(n.id), versao: String(n.versao), fornecedor: n.emitenteNome ?? null, numero: numeroDaChave(String(n.chave)), loja: n.loja, valor: n.valor != null ? Number(n.valor) : null };
      const travada = n.emAndamento ? TEXTOS_DAS_NOTAS.emAndamento : !chaveSoDeDigitos(String(n.chave)) ? TEXTOS_DAS_NOTAS.chaveComLetras : !/^\d{14}$/.test(String(n.cnpj)) ? TEXTOS_DAS_NOTAS.cnpjComLetras : null;
      if (c.pronta && !travada) prontas.push(resumo);
      else fora.push({ ...resumo, motivo: travada ?? motivoForaDoLote(c) });
    }
    return { prontas: prontas.slice(0, MAX_NOTAS_DO_LOTE), fora, alemDoLote: Math.max(prontas.length - MAX_NOTAS_DO_LOTE, 0) };
  }

  private paraATela(i: any, valores: boolean, hoje: string, c: Casamento | null = null) {
    const situacaoSefaz = i.canceladaEm || i.situacaoSefaz === '3' ? 'cancelada' : i.situacaoSefaz === '2' ? 'denegada' : 'autorizada';
    const aberta = !i.resposta && situacaoSefaz === 'autorizada' && i.somosDestinatario !== false;
    const soResumo = !(i.forma === 'completa' && i.conferencia === 'ok');
    const ultimoDiaSeguro: string | null = i.ultimoDiaSeguro ?? null;
    return {
      id: i.id,
      unidadeId: i.unidadeId,
      loja: i.loja,
      chave: i.chave,
      numero: numeroDaChave(String(i.chave ?? '')),
      versao: i.versao != null ? String(i.versao) : null,
      emitente: { documento: i.emitenteDocumento ?? null, nome: i.emitenteNome ?? null },
      valor: valores && i.valor != null ? Number(i.valor) : null,
      emitidaEm: i.emitidaEm ?? null,
      autorizadaEm: i.autorizadaEm ?? null,
      prazo: i.prazo ?? null,
      ultimoDiaSeguro,
      passouDoDiaSeguro: aberta && !!ultimoDiaSeguro && ultimoDiaSeguro < hoje,
      prazoChegando: aberta && !!ultimoDiaSeguro && ultimoDiaSeguro >= hoje && ultimoDiaSeguro <= somarDias(hoje, PRAZO_CHEGANDO_DIAS),
      aberta,
      forma: i.forma,
      soResumo,
      cienciaEm: i.cienciaEm ?? null,
      resposta: i.resposta ? { tipo: i.resposta, nome: NOME_DA_RESPOSTA[i.resposta as TipoDeResposta] ?? i.resposta, em: i.respondidaEm ?? null } : null,
      situacaoSefaz,
      conferencia: i.conferencia ?? null,
      somosDestinatario: i.somosDestinatario !== false,
      emAndamento: i.emAndamento === true,
      // O casamento só da nota que ainda pede resposta (a respondida e a cancelada não disputam pedido).
      casamento:
        aberta && c
          ? { situacao: c.situacao, pedido: c.pedido?.nome ?? null, recebido: !!c.pedido?.recebido, pelo: c.pelo, pronta: c.pronta }
          : null,
    };
  }

  /** GET /notas-compra/:id — a nota, o prazo, o casamento item a item, o fornecedor, o recado dele, as respostas e os eventos. */
  async detalhe(user: AuthUser, unidade: string | null, idBruto: string) {
    const n = await this.linhaDaNota(user, unidade, idBruto);
    const valores = veValores(user);
    const hoje = hojeISO();
    const respostas = linhas(
      await this.db.execute(sql`
        select tipo, origem, situacao, pedida_por_nome as "pedidaPorNome", cstat, motivo, protocolo, registrada_em as "registradaEm",
               justificativa, criado_em as "criadoEm"
          from nota_compra_resposta where nota_id = ${n.id}::uuid and tenant_id = ${user.tenantId}::uuid order by criado_em`),
    );
    const eventos = linhas(
      await this.db.execute(sql`
        select tipo_evento as "tipoEvento", seq, descricao, quando, protocolo from nota_compra_evento
         where tenant_id = ${user.tenantId}::uuid and chave = ${n.chave} order by quando nulls last, criado_em`),
    );
    const casa = await casarDaEmpresa(this.db, user.tenantId, hoje, String(n.id));
    const c = casa.casamentos.get(String(n.id)) ?? null;
    const base = this.paraATela(
      {
        id: n.id,
        unidadeId: n.unidade_id,
        loja: n.loja,
        chave: n.chave,
        versao: n.versao,
        emitenteDocumento: n.emitente_documento,
        emitenteNome: n.emitente_nome,
        valor: n.valor,
        emitidaEm: n.emitida_em,
        autorizadaEm: n.autorizada_em,
        // O dia pelo banco (`to_char`), nunca por um Date no fuso do processo.
        prazo: n.prazo_dia ?? null,
        ultimoDiaSeguro: n.ultimo_dia_seguro_dia ?? null,
        forma: n.forma,
        cienciaEm: n.ciencia_em,
        resposta: n.resposta,
        respondidaEm: n.respondida_em,
        situacaoSefaz: n.situacao_sefaz,
        canceladaEm: n.cancelada_em,
        conferencia: n.conferencia,
        somosDestinatario: n.somos_destinatario,
        emAndamento: respostas.some((r) => r.situacao === 'enviando' || r.situacao === 'incerta'),
      },
      valores,
      hoje,
      c,
    );
    const completa = n.forma === 'completa' && n.conferencia === 'ok' && !!n.xml_completo;
    // Os itens pela coluna (`itens`, mig 612): os que o casamento já leu, senão os da linha (a nota que ficou fora da leitura dele).
    const id = String(n.id);
    const itens = completa ? (casa.itens.get(id) ?? (await itensDasNotas(this.db, user.tenantId, [{ id, itens: n.itens }])).get(id) ?? []) : [];
    const limite = limiteDaCiencia(n.autorizada_em ?? n.emitida_em);
    const emitente = cnpjLimpo(String(n.emitente_documento ?? ''));
    const doCadastro = casa.fornecedores.get(emitente) ?? [];
    const [compras] = doCadastro.length
      ? linhas(
          await this.db.execute(sql`
            select count(*)::int as n from compra_lista
             where tenant_id = ${user.tenantId}::uuid and deleted_at is null and status <> 'cancelada'
               and fornecedor_id = any(${listaPg(doCadastro.map((f) => f.id))}::uuid[])
               and ${noPeriodoDeDias(sql`created_at`, somarDias(hoje, -89), null)}`),
        )
      : [];
    const [confirmadas] = linhas(
      await this.db.execute(sql`
        select count(*)::int as n from nota_compra
         where tenant_id = ${user.tenantId}::uuid and resposta = 'confirmacao' and id <> ${n.id}::uuid and emitente_documento = ${n.emitente_documento}`),
    );
    const lista = c?.pedido ? casa.pedidos.get(c.pedido.id) : undefined;
    const semValor = (it: ItemCasado) => (valores ? it : { ...it, precoNaNota: null, precoNoPedido: null });
    return {
      ...base,
      emitente: { ...base.emitente, ie: n.emitente_ie ?? null },
      protocolo: n.protocolo ?? null,
      conferenciaMotivo: n.conferencia_motivo ?? null,
      cienciaRecusada: n.ciencia_recusada_em ? { em: n.ciencia_recusada_em, motivo: n.ciencia_motivo ?? null } : null,
      // A Ciência na mão (com o PIN) ainda cabe? Até 10 dias da autorização.
      ciencia: {
        cabe: base.aberta && !n.ciencia_em && n.forma !== 'completa' && cienciaCabe(n.autorizada_em ?? n.emitida_em, new Date()),
        cabeAte: limite ? dataNoFuso(limite) : null,
      },
      respondidaPorNome: n.respondida_por_nome ?? null,
      // O que a loja disse da nota (NS-5, NS-8): fica no Regem.
      anotacao: anotacaoParaATela(n.anotacao),
      // O que o fornecedor escreveu na nota: só leitura, tratado como DADO (NS-9).
      recado: completa ? recadoDaNota(String(n.xml_completo)) : null,
      itens: itens.map((i) => ({ ...i, valorUnitario: valores ? i.valorUnitario : null, valorTotal: valores ? i.valorTotal : null })),
      casamento: c
        ? {
            situacao: c.situacao,
            pelo: c.pelo,
            pronta: c.pronta,
            pedido: c.pedido && lista ? { id: lista.listaId, nome: c.pedido.nome, criadoEm: c.pedido.criadoEm, recebido: c.pedido.recebido, recebidoEm: c.pedido.recebidoEm } : null,
            itens: c.itens.map(semValor),
            diferenca: fraseDasDiferencas(c.diferencas, valores),
            diferencas: c.diferencas.length,
            // NS-5: a loja diz se chegou.
            cobraAMais: cobradoAMais(c).length > 0,
            // NS-11: "Conferir o que chegou" abre o recebimento do pedido já com o que a nota diz (as linhas ligadas e sem dúvida).
            conferirOQueChegou:
              c.pedido && lista && !c.pedido.recebido && c.itens.length
                ? {
                    listaId: lista.listaId,
                    notaRef: numeroDaChave(String(n.chave)),
                    itens: c.itens
                      .filter((it) => it.linhaId && it.naNota != null && !['duvida', 'fora_do_estoque', 'sem_pedido_nem_entrega'].includes(it.situacao))
                      .map((it) => ({ compraItemId: it.linhaId!, quantidade: it.naNota!, custoUnitario: valores ? it.precoNaNota : null })),
                  }
                : null,
          }
        : null,
      fornecedor: {
        cadastrado: doCadastro.length > 0,
        nome: doCadastro[0]?.nome ?? null,
        desde: doCadastro[0]?.desde ?? null,
        comprasEm90Dias: doCadastro.length ? Number(compras?.n ?? 0) : null,
        notasConfirmadas: Number(confirmadas?.n ?? 0),
      },
      respostas: respostas.map((r) => ({
        tipo: r.tipo,
        nome: NOME_DA_RESPOSTA[r.tipo as TipoDeResposta] ?? r.tipo,
        origem: r.origem,
        situacao: r.situacao,
        pedidaPorNome: r.pedidaPorNome ?? null,
        cStat: r.cstat ?? null,
        motivo: r.motivo ?? null,
        // O texto de quem respondeu: a justificativa da "não realizada" (foi à SEFAZ) ou o motivo do "não conheço" (só no Regem).
        justificativa: r.justificativa ?? null,
        protocolo: r.protocolo ?? null,
        registradaEm: r.registradaEm ?? null,
        criadoEm: r.criadoEm,
      })),
      eventos: eventos.map((e) => ({ tipoEvento: e.tipoEvento, seq: Number(e.seq), descricao: e.descricao ?? null, quando: e.quando ?? null, protocolo: e.protocolo ?? null })),
    };
  }

  // ── O Mister (fase N3) ───────────────────────────────────────────────────────────────────────────────────────────────────

  /** O casamento de cada empresa, guardado para os avisos do Mister (a volta é a cada minuto; o casamento lê a empresa inteira). */
  private readonly doMister = new Map<string, { em: number; marca: string; notas: NotaParaOMister[] }>();

  /**
   * N3 — as notas que pedem resposta, para os avisos do Mister (`mister/mister-avisos-notas-compra.ts`): só com `NOTAS_SEFAZ`
   * ligada, só das lojas com a busca LIGADA (a fila) e de empresa viva. A MESMA régua da tela: "aberta" pelo `paraATela`, o
   * casamento pelo `casarDaEmpresa` (a empresa inteira), "pronta" como no lote (`notasDoLote`) e a nota com resposta em andamento
   * fica de fora. O resultado de cada empresa fica guardado até 5 minutos e é refeito antes se alguma nota sem resposta da empresa
   * mudou (a marca: quantas são e a última mudança). A empresa que não deu para ler volta em `naoLidas` — nunca como "nenhuma".
   */
  async paraOMister(soEmpresas?: string[]): Promise<NotasParaOMister> {
    if (!notasSefazDisponivel()) return { notas: [], naoLidas: [] };
    const lojas = linhas(
      await this.db.execute(sql`
        select f.tenant_id::text as "tenantId", f.unidade_id::text as "unidadeId"
          from nota_compra_fila f
          join empresa emp on emp.id = f.tenant_id and emp.deleted_at is null
          join unidade u on u.id = f.unidade_id and u.tenant_id = f.tenant_id and u.deleted_at is null
         where f.ligada ${soEmpresas?.length ? sql`and f.tenant_id = any(${listaPg(soEmpresas)}::uuid[])` : sql``}
         order by f.tenant_id, f.unidade_id`),
    );
    const porEmpresa = new Map<string, string[]>();
    for (const l of lojas) porEmpresa.set(String(l.tenantId), [...(porEmpresa.get(String(l.tenantId)) ?? []), String(l.unidadeId)]);
    for (const t of [...this.doMister.keys()]) if (!porEmpresa.has(t) && (!soEmpresas?.length || soEmpresas.includes(t))) this.doMister.delete(t);
    const notas: NotaParaOMister[] = [];
    const naoLidas: string[] = [];
    for (const [tenantId, lojaIds] of porEmpresa) {
      try {
        notas.push(...(await this.notasDoMister(tenantId, lojaIds, null)));
      } catch (e: any) {
        this.log.warn(`notas de compra para o Mister: não li a empresa ${tenantId} nesta volta — ${String(e?.message ?? e).slice(0, 200)}`);
        naoLidas.push(tenantId);
      }
    }
    return { notas, naoLidas };
  }

  /**
   * N3 — as notas pedidas, lidas AGORA (sem o guardado), para o toque num botão do Mister: a nota que já tem resposta, que foi
   * cancelada ou que saiu da busca não volta. Só das lojas com a busca ligada.
   */
  async notasAgoraParaOMister(tenantId: string, ids: string[]): Promise<NotaParaOMister[]> {
    if (!notasSefazDisponivel()) return [];
    const pedidas = ids.filter((id) => UUID.test(id));
    if (!pedidas.length) return [];
    const lojas = linhas(
      await this.db.execute(sql`
        select f.unidade_id::text as id from nota_compra_fila f
          join unidade u on u.id = f.unidade_id and u.tenant_id = f.tenant_id and u.deleted_at is null
         where f.tenant_id = ${tenantId}::uuid and f.ligada`),
    ).map((l) => String(l.id));
    return lojas.length ? this.notasDoMister(tenantId, lojas, pedidas) : [];
  }

  /** As notas sem resposta das lojas, com o casamento: todas (guardadas até 5 minutos) ou só as pedidas (lidas agora). */
  private async notasDoMister(tenantId: string, lojaIds: string[], soEstas: string[] | null): Promise<NotaParaOMister[]> {
    const hoje = hojeISO();
    if (!soEstas) {
      const [m] = linhas(
        await this.db.execute(sql`
          select count(*)::int as n, coalesce(max(updated_at)::text, '') as em from nota_compra
           where tenant_id = ${tenantId}::uuid and unidade_id = any(${listaPg(lojaIds)}::uuid[]) and resposta is null`),
      );
      const marca = `${hoje}|${lojaIds.join(',')}|${m?.n ?? 0}|${m?.em ?? ''}`;
      const guardado = this.doMister.get(tenantId);
      if (guardado && guardado.marca === marca && Date.now() - guardado.em < GUARDADO_DO_MISTER_MS) return guardado.notas;
      const notas = await this.lerNotasDoMister(tenantId, lojaIds, null, hoje);
      this.doMister.set(tenantId, { em: Date.now(), marca, notas });
      return notas;
    }
    return this.lerNotasDoMister(tenantId, lojaIds, soEstas, hoje);
  }

  private async lerNotasDoMister(tenantId: string, lojaIds: string[], soEstas: string[] | null, hoje: string): Promise<NotaParaOMister[]> {
    const lidas = linhas(
      await this.db.execute(sql`
        select n.id::text as id, n.tenant_id::text as tenant_id, n.unidade_id::text as "unidadeId", u.nome as loja, u.timezone as fuso,
               n.chave, n.cnpj_destinatario, n.emitente_nome as "emitenteNome", n.valor,
               to_char(n.prazo_resposta_em, 'YYYY-MM-DD') as prazo, to_char(n.ultimo_dia_seguro, 'YYYY-MM-DD') as "ultimoDiaSeguro",
               n.resposta, n.situacao_sefaz, n.cancelada_em, n.somos_destinatario, n.forma, n.ciencia_em, n.anotacao, ${VERSAO_SQL} as versao,
               exists (select 1 from nota_compra_resposta r where r.nota_id = n.id and r.situacao in ('enviando', 'incerta')) as em_andamento
          from nota_compra n join unidade u on u.id = n.unidade_id and u.tenant_id = n.tenant_id and u.deleted_at is null
         where n.tenant_id = ${tenantId}::uuid and n.unidade_id = any(${listaPg(lojaIds)}::uuid[]) and n.resposta is null
           and (n.prazo_resposta_em is null or n.prazo_resposta_em >= ${hoje}::date)
           ${soEstas ? sql`and n.id = any(${listaPg(soEstas)}::uuid[])` : sql``}
         order by n.ultimo_dia_seguro nulls last, n.id
         limit ${MAX_DO_MISTER}`),
    );
    if (!lidas.length) return [];
    const casa = await casarDaEmpresa(this.db, tenantId, hoje);
    const fora: NotaParaOMister[] = [];
    for (const n of lidas) {
      const id = String(n.id);
      const c = casa.casamentos.get(id) ?? null;
      // "Aberta" pela régua da tela (o `paraATela`), e a resposta em andamento fica de fora.
      const tela = this.paraATela(
        { id, chave: n.chave, resposta: n.resposta, situacaoSefaz: n.situacao_sefaz, canceladaEm: n.cancelada_em, somosDestinatario: n.somos_destinatario },
        false,
        hoje,
        c,
      );
      if (!tela.aberta || n.em_andamento) continue;
      fora.push({
        id,
        tenantId,
        unidadeId: String(n.unidadeId),
        loja: String(n.loja ?? ''),
        fuso: n.fuso ?? null,
        numero: tela.numero,
        fornecedor: String(n.emitenteNome ?? ''),
        valor: n.valor != null ? Number(n.valor) : null,
        prazo: n.prazo ?? null,
        ultimoDiaSeguro: n.ultimoDiaSeguro ?? null,
        versao: String(n.versao),
        situacao: c?.situacao ?? null,
        // "Pronta" como no lote: o casamento pronto e nada que impeça a confirmação (a mesma conferência da porta).
        pronta: !!c?.pronta && !this.impedimentoDaResposta(n, 'confirmacao'),
        faltas: cobradoAMais(c).map((d) => fraseDaDiferenca(d, false)),
        anotacao: (n.anotacao as AnotacaoDaNota | null) ?? null,
        recadoPedeConfirmar: false,
      });
    }
    // O recado do fornecedor só da nota de fornecedor desconhecido (o caso do golpe), lido pela MESMA função da gaveta.
    const desconhecidas = fora.filter((n) => n.situacao === 'desconhecido').slice(0, RECADOS_DO_MISTER);
    if (desconhecidas.length) {
      const recados = linhas(
        await this.db.execute(sql`
          select id::text as id, xml_completo as xml from nota_compra
           where tenant_id = ${tenantId}::uuid and id = any(${listaPg(desconhecidas.map((n) => n.id))}::uuid[])
             and forma = 'completa' and conferencia = 'ok' and xml_completo is not null`),
      );
      const pedem = new Set(recados.filter((r) => recadoPedeConfirmar(recadoDaNota(String(r.xml)))).map((r) => String(r.id)));
      for (const n of desconhecidas) n.recadoPedeConfirmar = pedem.has(n.id);
    }
    return fora;
  }

  // ── A confirmação em lote (NS-4) ──────────────────────────────────────────────────────────────────────────────────────────

  /**
   * POST /notas-compra/confirmar-lote — "Confirmar as que bateram": só o presidente, UM PIN para todas, só as que o casamento diz
   * PRONTAS agora (casou inteira com o pedido recebido e todo item batendo com o que chegou). Cada nota vem com a versão que a tela
   * mostrou (V141): a que mudou volta com o motivo, sem resposta. Tudo o que impede vem ANTES do PIN (nada se gasta à toa); o PIN é
   * reservado em todas numa instrução só (V98) e conferido uma vez; cada resposta sai pelo MESMO `enviarResposta` da resposta de
   * uma nota, com a própria gravação. Repetir o pedido depois de feito devolve "já confirmada" em cada uma (idempotente).
   */
  async confirmarLote(user: AuthUser, unidade: string | null, corpo: unknown): Promise<{ confirmadas: number; resultados: ResultadoDoLote[] }> {
    this.exigirPresidente(user);
    this.exigirDisponivel();
    const d = lerPelaPorta(ConfirmarLoteDto, corpo);
    const pedidas = lerNotasDoLote(d.notas);
    if (!ehPinDeAprovacao(d.pin)) recusar(TEXTOS_DA_APROVACAO.digite, 'PIN_FORMATO');
    return this.confirmarAsNotas(user, unidade, pedidas, { pin: d.pin });
  }

  /**
   * N3 — "Confirmar as N" pelo Mister (NS-4): a MESMA confirmação em lote da tela, com o PIN conferido pela página do link do
   * Mister (a proposta `confirmar_notas` sendo feita agora, autorizada por esta pessoa). As notas e as versões saem da PRÓPRIA
   * proposta (o que a mensagem mostrou), nunca de quem chama; a que mudou volta com o motivo, e a resposta diz o que foi feito em
   * cada uma.
   */
  async confirmarPelaProposta(user: AuthUser, propostaId: string): Promise<{ confirmadas: number; resultados: ResultadoDoLote[] }> {
    this.exigirPresidente(user);
    this.exigirDisponivel();
    const p = await this.propostaAutorizada(user, propostaId, 'confirmar_notas');
    const notas = Array.isArray(p.notas) ? p.notas : [];
    if (!notas.length || notas.length > MAX_NOTAS_DO_LOTE) throw new ForbiddenException({ message: TEXTOS_DAS_NOTAS.semAutorizacao, code: 'SEM_AUTORIZACAO' });
    return this.confirmarAsNotas(user, null, lerNotasDoLote(notas), { proposta: propostaId });
  }

  /** A confirmação de várias notas: da tela (um PIN para todas) ou do Mister (a proposta autorizada com o PIN). */
  private async confirmarAsNotas(
    user: AuthUser,
    unidade: string | null,
    pedidas: { id: string; versao: string }[],
    aut: { pin: string } | { proposta: string },
  ): Promise<{ confirmadas: number; resultados: ResultadoDoLote[] }> {
    const lojas = await this.lojasVisiveis(user, unidade);
    const ids = pedidas.map((p) => p.id);
    const lidas = lojas.length
      ? linhas(
          await this.db.execute(sql`
            select n.*, u.nome as loja, ${VERSAO_SQL} as versao,
                   exists (select 1 from nota_compra_resposta r where r.nota_id = n.id and r.situacao in ('enviando', 'incerta')) as em_andamento
              from nota_compra n join unidade u on u.id = n.unidade_id
             where n.tenant_id = ${user.tenantId}::uuid and n.id = any(${listaPg(ids)}::uuid[])
               and n.unidade_id = any(${listaPg(lojas.map((l) => l.id))}::uuid[])`),
        )
      : [];
    const casa = await casarDaEmpresa(this.db, user.tenantId, hojeISO());
    const resultados = new Map<string, ResultadoDoLote>();
    const fora = (id: string, situacao: ResultadoDoLote['situacao'], frase: string) => resultados.set(id, { id, situacao, frase, cStat: null });
    let aptas: any[] = [];
    for (const p of pedidas) {
      const n = lidas.find((x) => String(x.id) === p.id);
      if (!n) fora(p.id, 'nao_encontrada', 'Nota não encontrada.');
      else if (n.resposta === 'confirmacao') fora(p.id, 'ja_confirmada', 'Já estava confirmada na SEFAZ.');
      else if (String(n.versao) !== p.versao)
        fora(p.id, 'mudou', 'proposta' in aut ? TEXTOS_DAS_NOTAS.notaMudou : 'A nota mudou depois que a lista foi aberta. Abra a nota de novo.');
      else {
        const impedimento = this.impedimentoDaResposta(n, 'confirmacao');
        const c = casa.casamentos.get(p.id);
        if (impedimento) fora(p.id, 'fora', impedimento.message);
        else if (n.em_andamento) fora(p.id, 'fora', TEXTOS_DAS_NOTAS.emAndamento);
        else if (!c?.pronta) fora(p.id, 'fora', motivoForaDoLote(c));
        else aptas.push(n);
      }
    }
    const naOrdem = () => pedidas.map((p) => resultados.get(p.id)!);
    if (!aptas.length) {
      if (pedidas.every((p) => resultados.get(p.id)?.situacao === 'ja_confirmada')) return { confirmadas: 0, resultados: naOrdem() };
      throw new ConflictException({ message: 'Nenhuma destas notas pode ser confirmada agora.', code: 'NADA_PARA_CONFIRMAR', details: { resultados: naOrdem() } });
    }
    // O certificado de cada loja ANTES do PIN (ERR-099): o que já se sabe que não vai sair não gasta tentativa.
    const quem = { id: user.colaboradorId, nome: user.nome ?? null };
    const abertos = new Map<string, { credencialId: string; cert: CertificadoA1 } | { problema: string }>();
    for (const n of aptas) {
      const chave = `${n.unidade_id}|${n.cnpj_destinatario}`;
      if (abertos.has(chave)) continue;
      const aberto = await this.certificadoQueServe(String(n.tenant_id), String(n.unidade_id), String(n.cnpj_destinatario));
      abertos.set(chave, aberto);
      if ('problema' in aberto)
        await this.anotarUso({ tenantId: user.tenantId, unidadeId: n.unidade_id, credencialId: null, para: 'confirmacao', quem, cnpj: String(n.cnpj_destinatario), ambiente: n.ambiente, resultado: 'certificado_invalido', motivo: aberto.problema, referencia: n.chave });
    }
    const doCertificado = (n: any) => abertos.get(`${n.unidade_id}|${n.cnpj_destinatario}`)!;
    for (const n of aptas) {
      const a = doCertificado(n);
      if ('problema' in a) fora(String(n.id), 'fora', a.problema);
    }
    aptas = aptas.filter((n) => !('problema' in doCertificado(n)));
    if (!aptas.length) throw new ConflictException({ message: 'O certificado digital não serve para responder agora.', code: 'CERTIFICADO', details: { resultados: naOrdem() } });

    // Pelo Mister, a página do link já conferiu o PIN desta pessoa: nada a reservar nem a conferir aqui.
    if ('pin' in aut) aptas = await this.pinDoLote(user, aptas, aut.pin, fora, naOrdem);
    return this.mandarOLote(user, aptas, casa, quem, doCertificado, resultados, fora, naOrdem, aut);
  }

  /**
   * O PIN da confirmação em lote da tela: o teto do dia, a tentativa reservada em TODAS as notas numa instrução só (o teto de cada
   * uma em 24 horas, V98), e o PIN. Devolve as notas que seguem (a bloqueada pelo PIN fica de fora, com o motivo).
   */
  private async pinDoLote(
    user: AuthUser,
    aptasAntes: any[],
    pin: string,
    fora: (id: string, situacao: ResultadoDoLote['situacao'], frase: string) => void,
    naOrdem: () => ResultadoDoLote[],
  ): Promise<any[]> {
    let aptas = aptasAntes;
    const { tenantId, colaboradorId } = user;
    if (await pinTravadoNoDia(this.db, tenantId, colaboradorId)) throw new ForbiddenException({ message: TEXTOS_DAS_NOTAS.travadoNoDia, code: 'PIN_TRAVADO' });
    const janela = sql`(pin_erros_em is null or pin_erros_em < now() - interval '24 hours')`;
    const reservadas = linhas(
      await this.db.execute(sql`
        update nota_compra set pin_erros = case when ${janela} then 1 else pin_erros + 1 end,
               pin_erros_em = case when ${janela} then now() else pin_erros_em end
         where tenant_id = ${tenantId}::uuid and id = any(${listaPg(aptas.map((n) => String(n.id)))}::uuid[])
           and (pin_erros < ${PIN_TENTATIVAS} or ${janela})
        returning id::text as id, pin_erros`),
    );
    const reservada = new Set(reservadas.map((r) => String(r.id)));
    for (const n of aptas) if (!reservada.has(String(n.id))) fora(String(n.id), 'fora', TEXTOS_DAS_NOTAS.bloqueadaPeloPin);
    aptas = aptas.filter((n) => reservada.has(String(n.id)));
    if (!aptas.length) throw new ConflictException({ message: TEXTOS_DAS_NOTAS.bloqueadaPeloPin, code: 'PIN_BLOQUEADO', details: { resultados: naOrdem() } });
    const devolver = () =>
      this.db.execute(sql`
        update nota_compra set pin_erros = greatest(pin_erros - 1, 0)
         where tenant_id = ${tenantId}::uuid and id = any(${listaPg(aptas.map((n) => String(n.id)))}::uuid[])`);
    try {
      await conferirPinDoMister(this.db, tenantId, colaboradorId, pin, ['presidente'], 'tela');
    } catch (e: any) {
      if (e?.message !== PIN_INVALIDO) {
        await devolver();
        if (e?.message === TEXTOS_DA_APROVACAO.crieAntes) throw new ForbiddenException({ message: 'Crie antes o seu PIN de aprovação.', code: 'SEM_PIN' });
        throw e;
      }
      const restam = Math.max(PIN_TENTATIVAS - Math.max(...reservadas.map((r) => Number(r.pin_erros))), 0);
      await this.auditoria.registrar({
        tenantId,
        atorId: colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'fiscal',
        acao: ACAO_PIN_ERRADO_NA_NOTA,
        entidadeTipo: 'nota_compra',
        entidadeId: String(aptas[0].id),
        detalhe: { restam, lote: aptas.map((n) => String(n.id)) },
      });
      throw new ForbiddenException({
        message: restam ? `PIN incorreto. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.` : TEXTOS_DAS_NOTAS.bloqueadaPeloPin,
        code: restam ? 'PIN_ERRADO' : 'PIN_BLOQUEADO',
        details: { restam },
      });
    }
    await devolver();
    return aptas;
  }

  /**
   * As respostas do lote: até 4 ao mesmo tempo; depois de 40 segundos, as que não começaram voltam para confirmar de novo. Pelo
   * Mister, uma de cada vez e com 5 minutos.
   */
  private async mandarOLote(
    user: AuthUser,
    aptas: any[],
    casa: CasamentoDaEmpresa,
    quem: { id: string; nome: string | null },
    doCertificado: (n: any) => { credencialId: string; cert: CertificadoA1 } | { problema: string },
    resultados: Map<string, ResultadoDoLote>,
    fora: (id: string, situacao: ResultadoDoLote['situacao'], frase: string) => void,
    naOrdem: () => ResultadoDoLote[],
    aut: { pin: string } | { proposta: string },
  ): Promise<{ confirmadas: number; resultados: ResultadoDoLote[] }> {
    const { tenantId, colaboradorId } = user;
    const inicio = Date.now();
    const fila = [...aptas];
    const [juntas, orcamento] = 'proposta' in aut ? [1, LOTE_DO_MISTER_ORCAMENTO_MS] : [LOTE_AO_MESMO_TEMPO, LOTE_ORCAMENTO_MS];
    const trabalhar = async () => {
      for (let n = fila.shift(); n; n = fila.shift()) {
        const id = String(n.id);
        if (Date.now() - inicio > orcamento) {
          fora(id, 'nao_tentada', 'Não deu tempo de mandar esta. Confirme de novo.');
          continue;
        }
        try {
          // O casamento que a pessoa viu pronto (o `casa` desta chamada): o que cada nota cobra fica com a confirmação.
          const cobrado = casa.casamentos.get(id)?.cobra ?? null;
          const r = await this.enviarResposta(n, 'confirmacao', { origem: 'pin', quem, justificativa: null, cobrado }, doCertificado(n) as { credencialId: string; cert: CertificadoA1 });
          resultados.set(id, { id, situacao: r.situacao, frase: r.frase, cStat: r.cStat });
        } catch (e: any) {
          if (e instanceof HttpException) {
            const resp: any = e.getResponse();
            fora(id, 'fora', typeof resp?.message === 'string' ? resp.message : 'A nota mudou. Abra a nota de novo.');
          } else {
            this.log.error(`Uma confirmação do lote falhou: ${String(e?.message ?? e).slice(0, 200)}`);
            fora(id, 'nao_enviada', 'A resposta não saiu. Tente de novo.');
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(juntas, fila.length) }, trabalhar));
    const lista = naOrdem();
    await this.auditoria.registrar({
      tenantId,
      atorId: colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'fiscal',
      acao: 'notas_compra_confirmar_lote',
      entidadeTipo: 'nota_compra',
      entidadeId: String(aptas[0].id),
      detalhe: {
        notas: lista.map((r) => ({ id: r.id, situacao: r.situacao, cStat: r.cStat ?? null })),
        ...('proposta' in aut ? { porOnde: 'mister', proposta: aut.proposta } : {}),
      },
    });
    return { confirmadas: lista.filter((r) => r.situacao === 'registrada').length, resultados: lista };
  }
}

/** A frase de por que uma nota que casou fica fora da confirmação em lote. */
/** A anotação como a tela a mostra: quem, quando e o quê (o id de quem anotou não sai). */
const anotacaoParaATela = (a: AnotacaoDaNota | null | undefined) => (a ? { resposta: a.resposta, porNome: a.porNome ?? null, em: a.em } : null);

function motivoForaDoLote(c: Casamento | null | undefined): string {
  if (!c || c.situacao === 'sem_pedido' || c.situacao === 'desconhecido') return 'O Regem não achou o pedido desta nota.';
  if (c.situacao === 'diferenca') return 'Tem diferença com o pedido ou com o que chegou.';
  if (!c.itens.length) return 'Chegou só o resumo, sem os itens.';
  if (!c.pedido?.recebido) return 'A mercadoria ainda não foi conferida.';
  return 'Falta conferir um item do pedido.';
}

/** Os elementos do lote, um a um (V158): só `id` (uuid) e `versao` (números), nada mais, e nenhuma nota repetida. */
function lerNotasDoLote(notas: unknown[]): { id: string; versao: string }[] {
  const vistas = new Set<string>();
  return notas.map((x, i) => {
    const o = x as Record<string, unknown>;
    if (!o || typeof o !== 'object' || Array.isArray(o)) recusar(`notas[${i}]: cada nota vem como { id, versao }.`, 'CORPO_INVALIDO');
    const fora = Object.keys(o).filter((k) => k !== 'id' && k !== 'versao');
    if (fora.length) recusar(`notas[${i}]: o campo ${fora.join(', ')} não existe.`, 'CORPO_INVALIDO');
    if (typeof o.id !== 'string' || !UUID.test(o.id)) recusar(`notas[${i}].id: a nota vem pelo id dela.`, 'CORPO_INVALIDO');
    if (typeof o.versao !== 'string' || !/^\d{1,20}$/.test(o.versao)) recusar(`notas[${i}].versao: a versão que a lista mostrou.`, 'CORPO_INVALIDO');
    const id = (o.id as string).toLowerCase();
    if (vistas.has(id)) recusar(`notas[${i}]: a mesma nota veio duas vezes.`, 'CORPO_INVALIDO');
    vistas.add(id);
    return { id, versao: o.versao as string };
  });
}

export interface ResultadoDoLote {
  id: string;
  situacao: ResultadoDaResposta['situacao'] | 'nao_tentada' | 'ja_confirmada' | 'mudou' | 'fora' | 'nao_encontrada';
  frase: string;
  cStat: string | null;
}

/** A ordem da lista: as que pedem resposta pelo último dia seguro; as canceladas e as de outra destinatária; as respondidas no fim. */
function ordemDaLista(a: { aberta: boolean; resposta: unknown; ultimoDiaSeguro: string | null; emitidaEm: unknown; autorizadaEm: unknown; id: string }, b: typeof a): number {
  const grupo = (x: typeof a) => (x.aberta ? 0 : x.resposta ? 2 : 1);
  const ga = grupo(a);
  const gb = grupo(b);
  if (ga !== gb) return ga - gb;
  if (ga === 0) {
    const sa = a.ultimoDiaSeguro ?? '9999-12-31';
    const sb = b.ultimoDiaSeguro ?? '9999-12-31';
    if (sa !== sb) return sa < sb ? -1 : 1;
  }
  const quando = (x: typeof a) => {
    const v = x.autorizadaEm ?? x.emitidaEm;
    const t = v ? new Date(v as any).getTime() : 0;
    return Number.isFinite(t) ? t : 0;
  };
  const qa = quando(a);
  const qb = quando(b);
  if (qa !== qb) return qb - qa;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

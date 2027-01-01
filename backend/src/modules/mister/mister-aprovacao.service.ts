import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { sql } from 'drizzle-orm';
import { AuthUser } from '../../auth/auth-user';
import { PIN_INVALIDO, autorizarPorPinDoUsuario, pessoaQueAutoriza } from '../../common/autorizacao-gestor';
import { chaveSegredosDisponivel, cifrar, decifrar } from '../../common/cifra-segredo';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { PinDaPagina, TEXTOS_DA_APROVACAO, ehPinDeAprovacao, fraseArrumada, pinFacil, problemaDaFrase } from './mister-aprovacao';
import { PIN_ERRADOS_NO_DIA } from './mister-pin-falado';
import { MisterVinculoService, pessoaVale } from './mister-vinculo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PIN DE APROVAÇÃO (D-AG-63; mig 598; as regras em `mister-aprovacao.ts`): criar, trocar e conferir.
//  • Só a própria pessoa cria e troca, com a senha de acesso dela: a tela aberta não prova quem está na frente.
//  • O PIN fica só como resumo e a frase, cifrada. Nenhum dos dois vai à auditoria, ao log nem à IA.
//  • A conferência é uma só (`conferirPinDoMister`) para a página do link, a tela e a voz.

const linhas = (r: any) => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any) => [e?.code, e?.cause?.code].includes('42P01');
const logger = new Logger('MisterAprovacao');

/** Por onde a pessoa confirma. Na tela, o PIN do dia a dia não vale. */
export type PorOndeConfirma = 'link' | 'tela' | 'voz';

/** A linha desta pessoa; null = ainda não criou (ou a tabela ainda não existe no banco). */
async function ler(db: any, tenantId: string, colaboradorId: string): Promise<{ pinHash: string; frase: string } | null> {
  try {
    const [l] = linhas(
      await db.execute(sql`
        select pin_hash as "pinHash", frase from mister_aprovacao
         where tenant_id = ${tenantId}::uuid and colaborador_id = ${colaboradorId}::uuid`),
    );
    return l ?? null;
  } catch (e: any) {
    if (semTabela(e)) return null;
    throw e;
  }
}

/** Qual PIN esta pessoa digita aqui, com a frase dela. */
export async function pinDaPagina(db: any, tenantId: string, colaboradorId: string, por: PorOndeConfirma): Promise<PinDaPagina> {
  const a = await ler(db, tenantId, colaboradorId);
  if (!a) return { tipo: por === 'tela' ? 'criar' : 'dia_a_dia', frase: null };
  try {
    return { tipo: 'aprovacao', frase: decifrar(a.frase) };
  } catch (e: any) {
    // A chave dos segredos mudou ou a linha foi alterada: a página diz para não digitar (a frase não apareceu).
    logger.error(`a frase secreta de uma pessoa não abriu — ${e?.message ?? e}`);
    return { tipo: 'aprovacao', frase: null };
  }
}

/**
 * Confere o PIN de quem autoriza pelo Mister. Quem criou o de aprovação só passa com ele: o do dia a dia deixa de valer aqui. Quem
 * não criou passa com o do dia a dia pelo link e pela voz; pela tela, não. O PIN errado sai sempre como `PIN_INVALIDO` (é ele que
 * gasta a tentativa); qualquer outra recusa é do acesso da pessoa.
 */
export async function conferirPinDoMister(
  db: any,
  tenantId: string,
  colaboradorId: string,
  pin: string,
  niveis: readonly string[],
  por: PorOndeConfirma,
): Promise<{ id: string; nome: string }> {
  const a = await ler(db, tenantId, colaboradorId);
  if (!a) {
    if (por === 'tela') throw new ForbiddenException(TEXTOS_DA_APROVACAO.crieAntes);
    return autorizarPorPinDoUsuario(db, tenantId, colaboradorId, pin, niveis);
  }
  const quem = await pessoaQueAutoriza(db, tenantId, colaboradorId, niveis);
  if (!ehPinDeAprovacao(pin) || !(await bcrypt.compare(pin, a.pinHash))) throw new ForbiddenException(PIN_INVALIDO);
  return { id: quem.id, nome: quem.nome };
}

/**
 * As ações da auditoria que contam como PIN errado da pessoa: pelo Mister (link, voz, "Para você"), ao publicar a escala, nas
 * contas a pagar (mig 613) e ao responder a uma nota de compra à SEFAZ (ou autorizar a Ciência — mig 612).
 */
export const ACAO_PIN_ERRADO_NA_ESCALA = 'escala_publicar_pin_errado';
export const ACAO_PIN_ERRADO_NA_CONTA = 'conta_pagar_pin_errado';
export const ACAO_PIN_ERRADO_NA_NOTA = 'nota_compra_pin_errado';
/** E ao corrigir o código fiscal de um produto (mig 614). */
export const ACAO_PIN_ERRADO_NO_FISCAL = 'fiscal_conferencia_pin_errado';
/** E ao apagar os dados de alguém, entregar a cópia deles ou a gravação da câmera (mig 624). */
export const ACAO_PIN_ERRADO_NOS_DADOS = 'dados_pedido_pin_errado';
/** E nas decisões da conciliação (mig 619). */
export const ACAO_PIN_ERRADO_NA_CONCILIACAO = 'conciliacao_pin_errado';
/** E nos prazos das pessoas (mig 625). */
export const ACAO_PIN_ERRADO_NOS_PRAZOS = 'prazos_pessoas_pin_errado';
/** E ao mudar o contato do advogado da empresa (mig 621). */
export const ACAO_PIN_ERRADO_NO_GOVERNO = 'governo_pin_errado';
/** E ao mandar um pedido de compra ao fornecedor, ou mudar o teto do dia (mig 623). */
export const ACAO_PIN_ERRADO_NA_COMPRA = 'compra_pin_errado';
/** E no pacote do contador: quem recebe, o envio e a correção (mig 631). */
export const ACAO_PIN_ERRADO_NO_PACOTE = 'pacote_contador_pin_errado';
/** E ao mudar o preço de um prato pelo lucro dele, ou voltar ao de antes (mig 645). */
export const ACAO_PIN_ERRADO_NO_PRECO = 'lucro_preco_pin_errado';
/** E ao assinar um procedimento da cozinha, ou pôr de volta à venda um prato tirado por segurança (mig 637). */
export const ACAO_PIN_ERRADO_NOS_ALIMENTOS = 'alimentos_pin_errado';
/** E ao nomear a pessoa da prevenção, ou mandar a ficha de um acidente ao contador (mig 642). */
export const ACAO_PIN_ERRADO_NA_SAUDE = 'saude_trabalho_pin_errado';
/** E ao publicar a resposta de uma avaliação (mig 647). */
export const ACAO_PIN_ERRADO_NA_AVALIACAO = 'avaliacao_pin_errado';
/** E ao mandar a pasta a quem responde ao fiscal, ou liberar o dado de cliente (mig 644). O começo do nome a esconde da gerência, que nada lê da pasta. */
export const ACAO_PIN_ERRADO_NA_FISCALIZACAO = 'so_presidente_fiscalizacao_pin_errado';
/** O PIN errado em "Arrumar nos aplicativos" (`lojas-nos-aplicativos/pin.service.ts`): o preço, a foto, o horário e a pausa da loja inteira. */
export const ACAO_PIN_ERRADO_NOS_APLICATIVOS = 'aplicativos_pin_errado';
/** E ao mandar uma campanha ou mudar o teto do mês delas (mig 650). */
export const ACAO_PIN_ERRADO_NA_CAMPANHA = 'campanha_pin_errado';
/** E ao mandar ao advogado a pasta de um contrato (mig 660). Só o presidente lê, como o resto da pasta. */
export const ACAO_PIN_ERRADO_NOS_CONTRATOS = 'so_presidente_contrato_pin_errado';
/** E ao assinar o que o Mister pode fazer sem perguntar (mig 651). */
export const ACAO_PIN_ERRADO_NA_AUTORIZACAO = 'mister_autorizacao_pin_errado';
/** O PIN errado ao chamar um entregador de fora (mig 656): conta no mesmo teto do dia. */
export const ACAO_PIN_ERRADO_NO_ENTREGADOR_DE_FORA = 'entregador_de_fora_pin_errado';
/** E ao ligar, mudar, renovar ou religar uma IA na porta de consulta (mig 655). Só o presidente lê. */
export const ACAO_PIN_ERRADO_NA_IA_DO_DONO = 'so_presidente_ia_do_dono_pin_errado';

/**
 * Rodada 7, MIS-D-04 (ERR-655): o teto de PIN errado POR PESSOA nas últimas 24 horas, somando todo lugar em que ela digita o PIN de
 * aprovação. O de 5 é por emissão (do link, da montagem) e cada uma nova começa do zero. A conta é a da auditoria: cada PIN errado
 * já fica lá, com quem errou.
 */
export async function pinTravadoNoDia(db: any, tenantId: string, colaboradorId: string): Promise<boolean> {
  return (await pinsErradosNoDia(db, tenantId, colaboradorId)) >= PIN_ERRADOS_NO_DIA;
}

/** Quantos desses a pessoa já errou nas últimas 24 horas. */
export async function pinsErradosNoDia(db: any, tenantId: string, colaboradorId: string): Promise<number> {
  const [l] = linhas(
    await db.execute(sql`
      select count(*)::int as n from audit_log
       where tenant_id = ${tenantId}::uuid and created_at > now() - interval '24 hours'
         and actor_id = ${colaboradorId}::uuid
         and acao in ('mister_proposta_pin_errado', ${ACAO_PIN_ERRADO_NA_ESCALA}, ${ACAO_PIN_ERRADO_NA_CONTA}, ${ACAO_PIN_ERRADO_NA_NOTA},
                      ${ACAO_PIN_ERRADO_NO_FISCAL}, ${ACAO_PIN_ERRADO_NA_CONCILIACAO}, ${ACAO_PIN_ERRADO_NO_GOVERNO},
                      ${ACAO_PIN_ERRADO_NOS_DADOS}, ${ACAO_PIN_ERRADO_NA_COMPRA}, ${ACAO_PIN_ERRADO_NOS_PRAZOS},
                      ${ACAO_PIN_ERRADO_NO_PACOTE}, ${ACAO_PIN_ERRADO_NO_PRECO}, ${ACAO_PIN_ERRADO_NOS_ALIMENTOS}, ${ACAO_PIN_ERRADO_NA_SAUDE},
                      ${ACAO_PIN_ERRADO_NA_AVALIACAO}, ${ACAO_PIN_ERRADO_NA_FISCALIZACAO}, ${ACAO_PIN_ERRADO_NOS_APLICATIVOS},
                      ${ACAO_PIN_ERRADO_NA_CAMPANHA}, ${ACAO_PIN_ERRADO_NOS_CONTRATOS}, ${ACAO_PIN_ERRADO_NA_AUTORIZACAO},
                      ${ACAO_PIN_ERRADO_NO_ENTREGADOR_DE_FORA},
                      ${ACAO_PIN_ERRADO_NA_IA_DO_DONO})`),
  );
  return Number(l?.n ?? 0);
}

export interface MeuPinDeAprovacao {
  /** A distribuição está pronta para guardar (a chave dos segredos e a tabela existem). */
  disponivel: boolean;
  criadoEm: string | null;
  trocadoEm: string | null;
}

@Injectable()
export class MisterAprovacaoService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly vinculo: MisterVinculoService,
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  /** A pessoa logada, como o banco a tem AGORA (o token pode ser de antes de um rebaixamento). */
  private async eu(user: AuthUser): Promise<{ nivel: string; pinHash: string | null }> {
    const [l] = linhas(
      await this.db.execute(sql`
        select coalesce(p.nivel, f.categoria::text) as nivel, c.pin_hash as "pinHash"
          from colaborador c
          join empresa emp on emp.id = c.tenant_id
          left join funcao f on f.id = c.funcao_id
          left join perfil_acesso p on p.id = c.perfil_acesso_id
         where c.id = ${user.colaboradorId}::uuid and c.tenant_id = ${user.tenantId}::uuid and ${pessoaVale()}`),
    );
    if (!l) throw new ForbiddenException(TEXTOS_DA_APROVACAO.soGestor);
    return l;
  }

  /** A data de nascimento, quando a empresa a guardou (mig 576): só para recusar o PIN que é ela. Não sai daqui. */
  private async nascimento(user: AuthUser): Promise<string | null> {
    try {
      const [l] = linhas(
        await this.db.execute(sql`
          select to_char(data_nascimento, 'YYYY-MM-DD') as dia from colaborador_dados_pessoais
           where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${user.colaboradorId}::uuid`),
      );
      return l?.dia ?? null;
    } catch (e: any) {
      if (semTabela(e)) return null;
      throw e;
    }
  }

  /** O PIN de aprovação de quem está logado: se existe e desde quando. Nunca o PIN nem a frase. */
  async meu(user: AuthUser): Promise<MeuPinDeAprovacao> {
    await this.eu(user);
    try {
      const [l] = linhas(
        await this.db.execute(sql`
          select to_char(criado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "criadoEm",
                 to_char(trocado_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "trocadoEm"
            from mister_aprovacao where tenant_id = ${user.tenantId}::uuid and colaborador_id = ${user.colaboradorId}::uuid`),
      );
      return { disponivel: chaveSegredosDisponivel(), criadoEm: l?.criadoEm ?? null, trocadoEm: l?.trocadoEm ?? null };
    } catch (e: any) {
      if (semTabela(e)) return { disponivel: false, criadoEm: null, trocadoEm: null };
      throw e;
    }
  }

  /**
   * Cria ou troca o PIN e a frase de quem está logado. Primeiro o que não conta nada a quem digitou (o formato e a frase), depois a
   * senha, e só com ela certa as conferências que diriam algo da pessoa (o PIN do dia a dia e a data de nascimento).
   */
  async salvar(user: AuthUser, dto: { senha?: unknown; pin?: unknown; frase?: unknown } | null | undefined): Promise<MeuPinDeAprovacao> {
    const eu = await this.eu(user);
    if (typeof dto?.senha !== 'string' || !dto.senha) throw new BadRequestException(TEXTOS_DA_APROVACAO.faltaSenha);
    const pin = dto.pin;
    if (!ehPinDeAprovacao(pin)) throw new BadRequestException(TEXTOS_DA_APROVACAO.formato);
    const frase = fraseArrumada(dto.frase);
    const problema = problemaDaFrase(frase);
    if (problema) throw new BadRequestException(problema);
    if (!chaveSegredosDisponivel()) throw new ServiceUnavailableException(TEXTOS_DA_APROVACAO.semChave);
    await this.vinculo.conferirSenha(user, dto.senha, 'pin_de_aprovacao');
    if (pinFacil(pin, await this.nascimento(user))) throw new BadRequestException(TEXTOS_DA_APROVACAO.facil);
    if (eu.pinHash && (await bcrypt.compare(pin, eu.pinHash))) throw new ConflictException(TEXTOS_DA_APROVACAO.igualAoDoDia);
    const pinHash = await bcrypt.hash(pin, 12);
    let criou = false;
    try {
      const [l] = linhas(
        await this.db.execute(sql`
          insert into mister_aprovacao as a (tenant_id, colaborador_id, pin_hash, frase)
          values (${user.tenantId}::uuid, ${user.colaboradorId}::uuid, ${pinHash}, ${cifrar(frase)})
          on conflict (tenant_id, colaborador_id) do update
            set pin_hash = excluded.pin_hash, frase = excluded.frase, trocado_em = now()
          returning (xmax = 0) as criou`),
      );
      criou = l?.criou === true;
    } catch (e: any) {
      if (semTabela(e)) throw new ServiceUnavailableException(TEXTOS_DA_APROVACAO.aindaNao);
      throw e;
    }
    await this.auditoria?.registrar({
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: eu.nivel,
      tipo: 'auth',
      acao: criou ? 'mister_pin_aprovacao_criado' : 'mister_pin_aprovacao_trocado',
      entidadeTipo: 'colaborador',
      entidadeId: user.colaboradorId,
      origem: 'app',
      detalhe: {},
    });
    return this.meu(user);
  }
}

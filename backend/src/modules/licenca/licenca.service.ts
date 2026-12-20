import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import * as bcrypt from 'bcryptjs';
// stripe usa `export =` — com o tsconfig do projeto (sem esModuleInterop), o
// `import Stripe from 'stripe'` compila para `stripe_1.default` e quebra em runtime.
import Stripe = require('stripe');
import { and, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import {
  ativacao,
  colaborador,
  perfilAcesso,
  edgeHeartbeat,
  empresa,
  equipamento,
  funcao,
  reautorizacaoEdge,
  revenda,
  setor,
  unidade,
} from '../../db/schema';
import { EdgeService } from '../edge/edge.service';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { assinarLease, licencaConfigurada } from './lease';
import { servidorVencido, validadeDoServidor } from './validade-do-servidor';
import { precisaReautorizar, gerarCodigoReauth, hashCodigoReauth } from './reauth-instalacao';
import { escolherServidorDaLoja, ligarServidorAMaquina } from './servidor-da-loja';
import { verificarTotp, gerarSegredoBase32, otpauthUri } from '../distribuicao/totp';
import { enviarCodigoVerificacao } from '../../common/mailer';
import { ehProvisoria, recusaDaProvisoriaParaLiberar } from '../../common/senha-provisoria';
import { PLANOS } from './planos';
import { saudeDoLojista } from './saude-do-servidor';
import { batidaDePresenca, cicloDaBatida, MEDICAO_GUARDADA_VALE_MS, ultimoSyncDaBatida } from './batida-do-servidor';
import {
  gravarTravaDaEmpresa,
  lojaDoFiltro,
  MAQUINA_DA_ATIVACAO,
  servidoresDaEmpresa,
  servidorParaATela,
  servidorParaOVencimento,
} from './ativacoes-da-empresa';
import { fusoDaLojaDoEstoque } from '../../common/dia-do-estoque';
import { fusoValido } from '../../common/relogio-no-fuso';
import { FUSO_OPERACAO } from '../../common/data';
import { gastarTempoDeSenha, REGUA_DA_ENTRADA, reservarTentativa, zerarTentativas, type VezDaSenha } from '../../common/trava-da-senha';
import { AuditoriaService } from '../auditoria/auditoria.service';

/* eslint-disable @typescript-eslint/no-explicit-any */
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

// Trial completo = todos os módulos ativáveis (o cadastro dá 3 meses do completo).
const TRIAL_MODULOS = ['kds', 'ponto', 'app_colaborador', 'cashback', 'fidelidade', 'integracoes', 'bot'];

// Código da trava conferido no assistente do instalador: vale este tempo para o fim da
// instalação fazer o move sem pedir o código de novo. Cobre o envio dos dados antigos da
// máquina (até 30 min), o banco e as migrations com folga (ERR-124).
export const JANELA_CODIGO_CONFERIDO_MS = 2 * 60 * 60 * 1000;

type DadosInstalacao = { email?: string; senha?: string; fingerprint?: string; unidadeId?: string };

type AvaliacaoInstalacao = {
  // Empresa com mais de uma loja e nenhuma escolhida: nada além do login foi avaliado.
  escolherLoja: boolean;
  u: { id: string; tenantId: string; categoria: string | null };
  tenantId: string;
  fingerprint: string;
  unidades: { id: string; nome: string; tipo: string | null }[];
  unidadeId: string | null;
  aExiste: { id: string; ativadoEm: Date | null; deviceFingerprint: string | null } | null;
  // A trava (F3) exige o 2º fator: a loja já tem servidor em OUTRA máquina.
  reauth: { metodos: string[]; metodoPreferido: string } | null;
};

@Injectable()
export class LicencaService {
  private readonly logger = new Logger(LicencaService.name);
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly equip: EquipamentoService,
    // Comandos e aviso de atualização viajam JUNTO na resposta da batida (2 requisições a
    // menos por ciclo, por loja).
    private readonly edge: EdgeService,
    // A senha errada da instalação vai à auditoria da empresa (AG0, A21). Opcional: as specs montam o serviço sem ela.
    @Optional() private readonly auditoria?: AuditoriaService,
  ) {}

  // ===== Revenda (portal) =====
  listarRevendas() {
    return this.db.select().from(revenda).orderBy(desc(revenda.criadoEm));
  }
  async criarRevenda(nome: string) {
    if (!nome?.trim()) throw new BadRequestException('Informe o nome.');
    const [r] = await this.db.insert(revenda).values({ nome: nome.trim() }).returning();
    return r;
  }

  // Emite um token de ativação para uma loja (a revenda escolhe ramo/plano/módulos).
  // Devolve o token EM CLARO uma única vez (guardamos só o hash).
  async emitirToken(dto: any) {
    if (!dto?.tenantId) throw new BadRequestException('Informe a loja (tenantId).');
    const token = randomBytes(18).toString('base64url'); // ~24 chars
    const validadeAte =
      dto.trial || dto.validadeDias
        ? new Date(Date.now() + (Number(dto.validadeDias) || (dto.trial ? 7 : 0)) * 86400000)
        : null;
    const [row] = await this.db
      .insert(ativacao)
      .values({
        revendaId: dto.revendaId ?? null,
        tenantId: dto.tenantId,
        tokenHash: hash(token),
        ramo: dto.ramo ?? 'food_service',
        plano: dto.plano ?? 'basico',
        modulos: Array.isArray(dto.modulos) ? dto.modulos : [],
        trial: !!dto.trial,
        validadeAte,
        status: 'emitido',
      })
      .returning();
    return { id: row.id, token }; // token só aparece aqui
  }

  async atualizarModulos(id: string, modulos: string[], plano?: string) {
    const [row] = await this.db
      .update(ativacao)
      .set({ modulos: Array.isArray(modulos) ? modulos : [], plano: plano ?? undefined, atualizadoEm: new Date() })
      .where(eq(ativacao.id, id))
      .returning();
    if (!row) throw new NotFoundException('Ativação não encontrada.');
    return row;
  }

  async mudarStatus(id: string, status: 'suspenso' | 'ativado' | 'revogado') {
    const [row] = await this.db
      .update(ativacao)
      .set({ status, atualizadoEm: new Date() })
      .where(eq(ativacao.id, id))
      .returning();
    if (!row) throw new NotFoundException('Ativação não encontrada.');
    return row;
  }

  // Rebind: libera o device (troca de PC) → a próxima ativação prende no novo.
  async rebind(id: string) {
    await this.db
      .update(ativacao)
      .set({ deviceFingerprint: null, status: 'emitido', atualizadoEm: new Date() })
      .where(eq(ativacao.id, id));
    return { ok: true };
  }

  // ===== F3b — controle da trava de instalação (console de distribuição) =====
  // Liga/desliga a trava (reauth_ativo) e escolhe o 2º fator (e-mail/TOTP). TOTP só é
  // aceito como método se já houver segredo enrolado — senão a loja se trancaria fora.
  // A trava é da EMPRESA (lateral da frente C, 2ª parte): pela frota (`ativacao/:id/reauth`) vale o MESMO que pelo console
  // (`distribuicao/licencas/:tenantId/trava`) — todas as ativações da empresa da ativação pedida (`gravarTravaDaEmpresa`).
  // Antes gravava só a ativação do id: com um servidor por loja, cada caminho deixava as lojas com travas diferentes.
  async reauthConfig(ativacaoId: string, dto: { ativo?: unknown; metodo?: unknown }) {
    const tenantId = await this.empresaDaAtivacao(ativacaoId);
    const row = await gravarTravaDaEmpresa(this.db, tenantId, dto ?? {});
    this.logger.warn(
      `Trava de instalação ${row.reauthAtivo ? 'LIGADA' : 'desligada'} (método ${row.reauthMetodo}) — empresa ${tenantId}, ` +
        `${row.ativacoes} ativação(ões), pedida pela ativação ${ativacaoId}.`,
    );
    return { ok: true, reauthAtivo: row.reauthAtivo, reauthMetodo: row.reauthMetodo };
  }

  // A empresa da ativação do id (as rotas da frota recebem o id de uma linha; o efeito é da empresa).
  private async empresaDaAtivacao(ativacaoId: string): Promise<string> {
    const [a] = await this.db
      .select({ tenantId: ativacao.tenantId })
      .from(ativacao)
      .where(eq(ativacao.id, ativacaoId))
      .limit(1);
    if (!a?.tenantId) throw new NotFoundException('Ativação não encontrada.');
    return a.tenantId;
  }

  // TOTP: gera o segredo e devolve o QR (otpauth). Grava o segredo já, mas ele fica
  // INERTE até confirmar — o método só vira 'totp' após validar um código do app.
  // O segredo mora só na nuvem (ativacao, cloud-only); nunca desce pro edge.
  // O app autenticador é da EMPRESA, como a trava: vai para a empresa da ativação pedida (`totpIniciarDaEmpresa`).
  async reauthTotpIniciar(ativacaoId: string) {
    return this.totpIniciarDaEmpresa(await this.empresaDaAtivacao(ativacaoId), 'Ativação não encontrada.');
  }

  // Confirma o TOTP: valida um código contra o segredo e LIGA o método (e a trava) — na empresa da ativação pedida.
  async reauthTotpConfirmar(ativacaoId: string, codigo: string) {
    return this.totpConfirmarDaEmpresa(await this.empresaDaAtivacao(ativacaoId), codigo, 'Ativação não encontrada.');
  }

  // Lateral da frente C, 2ª parte: o segredo ia só para UMA ativação (a do id, ou "a mais recente" da empresa no
  // self-service). Com um servidor por loja, o "mover" das outras lojas oferecia só o e-mail, ou conferia um segredo velho.
  // Agora o segredo vai para TODAS as ativações da empresa numa instrução só, sob a trava da empresa — a mesma da instalação,
  // que cria a ativação nova copiando o app autenticador (V24): ou a nova já nasce com o segredo novo, ou este o grava nela.
  private async totpIniciarDaEmpresa(tenantId: string, semAtivacao: string) {
    const secret = gerarSegredoBase32();
    const gravadas: number = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from empresa where id = ${tenantId}::uuid for update`);
      const r: any = await tx.execute(sql`
        update ativacao set reauth_totp_secret = ${secret}, atualizado_em = now()
         where tenant_id = ${tenantId}::uuid
        returning id`);
      return (r.rows ?? r).length;
    });
    if (!gravadas) throw new NotFoundException(semAtivacao);
    const conta = `loja-${String(tenantId).slice(0, 8)}`;
    return { otpauthUri: otpauthUri(secret, conta, 'Regem Edge'), secret };
  }

  // Confere o código contra o segredo da empresa e liga o método em TODAS as ativações, todas com o segredo conferido. Ativações
  // gravadas antes desta correção podem ter segredos diferentes (ou nenhum): vale o que o código confere.
  private async totpConfirmarDaEmpresa(tenantId: string, codigo: string, semAtivacao: string) {
    return this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from empresa where id = ${tenantId}::uuid for update`);
      const r: any = await tx.execute(sql`
        select count(*)::int as n,
               coalesce(array_agg(distinct reauth_totp_secret) filter (where reauth_totp_secret is not null), '{}') as segredos
          from ativacao where tenant_id = ${tenantId}::uuid`);
      const l = (r.rows ?? r)[0] ?? { n: 0, segredos: [] };
      if (!Number(l.n)) throw new NotFoundException(semAtivacao);
      const segredos: string[] = Array.isArray(l.segredos) ? l.segredos : [];
      if (!segredos.length) throw new BadRequestException('Gere o QR primeiro.');
      const conferido = segredos.find((s) => verificarTotp(s, codigo));
      if (!conferido) {
        throw new UnauthorizedException('Código inválido. Confira o app autenticador e tente de novo.');
      }
      await tx.execute(sql`
        update ativacao
           set reauth_totp_secret = ${conferido}, reauth_metodo = 'totp', reauth_ativo = true, atualizado_em = now()
         where tenant_id = ${tenantId}::uuid`);
      return { ok: true };
    });
  }

  // Trilha dos pedidos de move desta loja (auditoria no console).
  async reauthMoves(ativacaoId: string) {
    const [a] = await this.db
      .select({ tenantId: ativacao.tenantId })
      .from(ativacao)
      .where(eq(ativacao.id, ativacaoId))
      .limit(1);
    if (!a?.tenantId) throw new NotFoundException('Ativação não encontrada.');
    return this.db
      .select({
        id: reautorizacaoEdge.id,
        metodo: reautorizacaoEdge.metodo,
        status: reautorizacaoEdge.status,
        fingerprintNovo: reautorizacaoEdge.fingerprintNovo,
        criadoEm: reautorizacaoEdge.criadoEm,
        confirmadoEm: reautorizacaoEdge.confirmadoEm,
      })
      .from(reautorizacaoEdge)
      .where(eq(reautorizacaoEdge.tenantId, a.tenantId))
      .orderBy(desc(reautorizacaoEdge.criadoEm))
      .limit(20);
  }

  // ===== Self-service do C&O (F9 · C) — o PRESIDENTE da loja gerencia o PRÓPRIO
  // edge e cadastra o app autenticador (2º fator do anti-clone), sem depender da
  // distribuição. Tudo escopado ao tenant do usuário logado (nunca um :id livre):
  // resolve a ativação pelo tenantId, e só então reusa os métodos de reauth. O
  // presidente NÃO liga/desliga a trava (isso é da distribuição) — só enrola o TOTP.

  // Status do próprio edge para a tela "Servidor local" da loja.
  /**
   * Para o Mister ("o que vence ou está desatualizado"): até quando vale a licença do servidor da loja — a MESMA regra
   * da renovação (`validadeDoServidor`, ERR-466), sobre a mesma ativação que ela confere — e a versão que ESTA loja já
   * poderia ter: a mesma resposta que o servidor recebe na batida (`EdgeService.atualizacao`, com o piloto e o
   * percentual do release). Sem servidor instalado: `instalado: false`.
   * Lateral da frente C, 2ª parte: com um servidor por loja, a validade e a versão são as DO SERVIDOR (a ativação da máquina
   * dele e o `edge_status` dele) — antes, a ativação mais recente da empresa com a versão de quem bateu por último (podia ser
   * de outra loja). Com a loja: o servidor dela; sem a loja (o Mister de hoje chama sem ela): o pior — a licença que vence
   * primeiro e, no empate, a versão mais velha (`servidorParaOVencimento`).
   */
  async vencimentoDoServidor(tenantId: string, unidadeId?: string | null) {
    const loja = lojaDoFiltro(unidadeId);
    const l = servidorParaOVencimento(await servidoresDaEmpresa(this.db, tenantId, { unidadeId: loja, soAtivadas: true }), !!loja);
    if (!l?.instalado) return { instalado: false as const };
    const versao = l.versao ? String(l.versao) : null;
    const oferta = versao ? await this.edge.atualizacao(versao, tenantId) : null;
    return {
      instalado: true as const,
      validaAte: validadeDoServidor(l.ativacaoAte, l.contaAte),
      versao,
      versaoDisponivel: oferta?.atualizar ? String(oferta.ultima) : null,
      soPeloInstalador: !!oferta?.soInstalador,
      versaoRecolhida: !!oferta?.versaoAtualRecolhida,
    };
  }

  // Lateral da frente C, 2ª parte: a tela mostrava a trava da ativação mais recente com a saúde do último servidor que bateu
  // (podia ser de outra loja). Agora é o servidor DA LOJA EM USO (o `servidor_local` dela → a ativação da máquina dele → o
  // `edge_status` dele — `servidoresDaEmpresa`). Sem a loja (o presidente na rede, a loja única, o Mister): a tela tem uma
  // linha só e não há protótipo de "uma linha por loja" — vale o servidor que mais pede atenção, pela regra da saúde
  // (`saude-do-servidor.ts`; `servidorParaATela`). A trava e o app autenticador são da empresa: iguais em todas as linhas.
  // Status do servidor local: edge_status (mig 264) tem uma linha por servidor, atualizada
  // a cada batida. O histórico (edge_heartbeat) virou amostra de 30 em 30 minutos.
  async minhaLojaServidor(tenantId: string, unidadeId?: string | null) {
    const loja = lojaDoFiltro(unidadeId);
    const row = servidorParaATela(await servidoresDaEmpresa(this.db, tenantId, { unidadeId: loja }), !!loja);
    if (!row) return { instalado: false };
    // A validade da ativação e a da conta servem à escolha do Mister; a tela não as recebe.
    const { saude, recebidoEm, unidadeId: lojaDoServidor, ativacaoAte: _ativacaoAte, contaAte: _contaAte, ...base } = row as any;
    // EDGE-R1-73: a data da cópia e da medição se mostram no fuso da LOJA do servidor (a mesma régua do dia do estoque: a loja
    // dele, ou a única loja da empresa), nunca no do navegador; sem isso, o fuso da operação.
    const fuso = await fusoDaLojaDoEstoque(this.db, tenantId, lojaDoServidor ?? null).catch(() => null);
    return {
      ...base,
      instalado: !!row.instalado,
      online: !!row.online,
      fonte: 'nuvem' as const,
      fuso: fusoValido(fuso) ? fuso : FUSO_OPERACAO,
      // EDGE-R1-59: a medição é a da última batida rica (`fimDeCicloEm`, relógio da nuvem); a de servidor antigo, a da batida.
      ...this.saudeDoLojista(saude, row.discoLivreMb, { medidoEm: saude?.fimDeCicloEm ?? (recebidoEm ? new Date(recebidoEm).toISOString() : null) }),
    };
  }

  // Traduz o `saude` do heartbeat para o que a LOJA pode ver na tela "Servidor local" — a regra é UMA, em `saude-do-servidor.ts`
  // (a rota local do servidor da loja usa a mesma, EDGE-R1-60): a idade da cópia pela data dela, agora (EDGE-R1-59).
  private saudeDoLojista(saude: any, discoLivreMb: any, opcoes: { medidoEm?: unknown; agoraMs?: number } = {}) {
    return saudeDoLojista(saude, discoLivreMb, opcoes);
  }

  // Enrola o app autenticador da própria loja (gera QR). Inerte até confirmar. O app é da empresa: todas as ativações dela.
  async minhaReauthTotpIniciar(tenantId: string) {
    return this.totpIniciarDaEmpresa(tenantId, 'Sua loja ainda não tem servidor local instalado.');
  }

  // Confirma o código do app e ativa o TOTP como 2º fator da própria loja (todas as ativações da empresa).
  async minhaReauthTotpConfirmar(tenantId: string, codigo: string) {
    return this.totpConfirmarDaEmpresa(tenantId, codigo, 'Sua loja ainda não tem servidor local instalado.');
  }

  // Painel de frota: ativações + último heartbeat.
  async frota() {
    // 1 query SET-BASED (LATERAL) — antes era N+1 (500 ativações × 2 queries: heartbeat +
    // último login), violando "1 request + query set-based". Traz também a saúde dos
    // serviços (F1) + a unidade, pra o /frota do lojista mostrar QUAL serviço caiu.
    // Lateral da frente C, 2ª parte: o status de cada linha é o DA MÁQUINA dela (`MAQUINA_DA_ATIVACAO`) e a loja é a do
    // servidor dela — antes era o último status da empresa, e as linhas das várias lojas mostravam o mesmo servidor.
    const r: any = await this.db.execute(sql`
      select a.id, a.tenant_id as "tenantId", a.ramo, a.plano, a.modulos, a.status,
             a.trial, a.validade_ate as "validadeAte",
             a.reauth_ativo as "reauthAtivo", a.reauth_metodo as "reauthMetodo",
             (a.reauth_totp_secret is not null) as "reauthTemTotp",
             (a.device_fingerprint is not null) as "vinculado",
             h.versao, h.ultimo_sync as "ultimoSync", h.recebido_em as "heartbeatEm",
             h.saude, coalesce(m.unidade_id, h.unidade_id) as "unidadeId", h.estado as "edgeEstado",
             (h.recebido_em is not null and h.recebido_em > now() - interval '5 minutes') as "online",
             (select max(al.created_at) from audit_log al
                where al.tenant_id = a.tenant_id and al.acao = 'login') as "ultimoLogin"
      from ativacao a
      ${MAQUINA_DA_ATIVACAO}
      order by a.criado_em desc
      limit 500`);
    return r.rows ?? r;
  }

  // ===== Provisionamento (edge) =====
  // Ativa por token + fingerprint do device. Prende na 1ª ativação (anti-clonagem).
  async ativar(token: string, fingerprint: string) {
    if (!token || !fingerprint) throw new BadRequestException('Token e device são obrigatórios.');
    const [a] = await this.db.select().from(ativacao).where(eq(ativacao.tokenHash, hash(token)));
    if (!a) throw new NotFoundException('Token inválido.');
    if (a.status === 'revogado') throw new ForbiddenException('Licença revogada.');
    if (a.deviceFingerprint && a.deviceFingerprint !== fingerprint)
      throw new ForbiddenException('Token já ativado em outro equipamento.');
    const [row] = await this.db
      .update(ativacao)
      .set({
        deviceFingerprint: fingerprint,
        status: 'ativado',
        ativadoEm: a.ativadoEm ?? new Date(),
        atualizadoEm: new Date(),
      })
      .where(eq(ativacao.id, a.id))
      .returning();
    return { ativacaoId: row.id, lease: this.leaseDe(row, await this.validadeDaAtivacao(row)) };
  }

  // Erro de coluna inexistente (Postgres 42703). Usado p/ tolerar o intervalo em que o
  // código (autodeploy imediato) chega ANTES da migration cloud-only (aplicada à mão na
  // nuvem) — uma feature nova não pode derrubar um fluxo crítico enquanto a migration não
  // sobe. drizzle/pg encapsula: a causa real pode estar em e.cause.
  private ehColunaAusente(e: any): boolean {
    const code = e?.code ?? e?.cause?.code;
    const msg = String(e?.message ?? e?.cause?.message ?? '');
    return code === '42703' || /column .* does not exist/i.test(msg);
  }

  // O que a instalação DESTA máquina vai encontrar na nuvem: login, loja, licença, conta ativa,
  // anti-clone e a trava de outra máquina — SEM efeito nenhum. Uma avaliação só para as duas
  // rotas: o assistente do instalador pergunta isto ANTES de copiar os arquivos (ERR-124), e a
  // resposta dele não pode divergir do que o /provisionamento/instalar vai decidir no fim.
  private async avaliarInstalacao(dto: DadosInstalacao): Promise<AvaliacaoInstalacao> {
    const email = String(dto.email ?? '').trim();
    const fingerprint = String(dto.fingerprint ?? '').trim();
    if (!email || !dto.senha || !fingerprint) {
      throw new BadRequestException('E-mail, senha e device são obrigatórios.');
    }
    // 1) Autentica a conta C&O.
    const u = await this.contaDaInstalacao(email, dto.senha);
    if (!['presidente', 'gerente'].includes(u.categoria ?? '')) {
      throw new ForbiddenException('Apenas o C&O ou gerente pode ativar o servidor local.');
    }
    const tenantId = u.tenantId;

    // Em qual LOJA este servidor local está sendo instalado (Fase 5)?
    // Cada unidade tem cardápio, setores e configuração próprios — e o sincronismo
    // é por unidade. Com uma só, resolve sozinho; com mais de uma, devolvemos a
    // lista para o instalador perguntar, em vez de exigir que a pessoa saiba o
    // UUID de cor.
    const unidades = await this.db
      .select({ id: unidade.id, nome: unidade.nome, tipo: unidade.tipo })
      .from(unidade)
      .where(and(eq(unidade.tenantId, tenantId), isNull(unidade.deletedAt)))
      .orderBy(sql`(tipo = 'matriz') desc`, unidade.createdAt);
    let unidadeId = String(dto.unidadeId ?? '').trim() || null;
    if (unidadeId && !unidades.some((x) => x.id === unidadeId)) {
      throw new BadRequestException('Esta unidade não pertence à sua empresa.');
    }
    // MIS-I-01: quem não é presidente instala SÓ na loja dela (a lista que volta ao instalador também é só a dela).
    const permitida = this.lojaPermitida(u, unidades.length);
    if (permitida) {
      if (unidadeId && unidadeId !== permitida) throw new ForbiddenException('Você só pode instalar o servidor da sua loja.');
      unidadeId = permitida;
    }
    if (!unidadeId && unidades.length > 1) {
      return { escolherLoja: true, u, tenantId, fingerprint, unidades, unidadeId: null, aExiste: null, reauth: null };
    }
    if (!unidadeId) unidadeId = unidades[0]?.id ?? null; // uma só: nem pergunta

    // Falha CEDO (antes de criar equipamento/ativação) se a nuvem não tem as
    // chaves de licença — senão a assinatura do lease estoura um 500 opaco. A
    // causa fica no LOG do servidor (p/ tratamento); o instalador recebe um erro
    // genérico, já que ao usuário final essa config interna não importa.
    if (!licencaConfigurada()) {
      this.logger.error(
        'Provisionamento self-service abortado: LICENSE_PRIVATE_KEY_B64/LICENSE_PUBLIC_KEY_B64 ausentes na regem-api. ' +
          'Gere o par (node scripts/gen-license-keys.mjs) e configure as envs de licença + LICENSE_KID, depois faça o deploy.',
      );
      throw new ServiceUnavailableException(
        'Ativação temporariamente indisponível. Tente novamente em instantes.',
      );
    }

    // 2) Trial/assinatura precisa estar ativa.
    const st = await this.statusConta(tenantId);
    if (!st.ativa) throw new ForbiddenException('Conta sem teste/assinatura ativa. Assine para ativar.');

    // 3) Anti-clonagem: o fingerprint não pode pertencer a OUTRA empresa.
    const [outro] = await this.db
      .select({ tenantId: ativacao.tenantId })
      .from(ativacao)
      .where(eq(ativacao.deviceFingerprint, fingerprint))
      .limit(1);
    if (outro && outro.tenantId !== tenantId) {
      throw new ForbiddenException('Este equipamento já está vinculado a outra empresa.');
    }

    // 3b) CONTROLE DE INSTALAÇÃO (F3, anti-clone). Carrega a ativação da loja ANTES de
    // reativar/rebindar: com a trava LIGADA (reauth_ativo) e um fingerprint de OUTRA
    // máquina, BLOQUEIA e exige o 2º fator — o clone com senha vazada não passa, e o token
    // da máquina antiga NÃO é reativado (ela segue sendo a autorizada até aprovarem o move).
    // Mesma máquina (MachineGuid estável entre reinstalações) = fingerprint IGUAL → segue
    // liso (reinstalação, sem re-auth). O move legítimo se resolve em /reautorizar/*.
    // aExiste com colunas que SEMPRE existem (id/ativadoEm/deviceFingerprint) — dirige o
    // update-vs-insert da ativação lá embaixo. NUNCA selecionar reauth_* aqui: se a mig
    // 220 ainda não subiu, um select('*') estoura 42703 e derruba a instalação inteira
    // (foi o 500 do potitjf 31/08 16:14). As colunas da trava vêm num select separado,
    // tolerante (abaixo).
    // A ativação DESTA instalação — a desta máquina ou a do servidor DESTA loja —, nunca "a" da empresa (V33): o
    // servidor da 2ª loja pegava a da 1ª, e a instalação dele derrubava o da 1ª (`ativacaoDaInstalacao`).
    const aExiste = await this.ativacaoDaInstalacao(this.db, tenantId, fingerprint, unidadeId);
    // Trava (reauth_*) = colunas cloud-only da migration 220. Se o deploy chegou ANTES da
    // 220 (autodeploy imediato x migration manual), trata a trava como DESLIGADA (default
    // seguro — nenhuma loja pôde ligá-la ainda) em vez de 500 na instalação; loga p/ a
    // telemetria cobrar a 220. Aplicada a 220, a trava passa a valer sem tocar no código.
    let reauth: AvaliacaoInstalacao['reauth'] = null;
    if (aExiste) {
      try {
        const [rah] = await this.db
          .select({
            deviceFingerprint: ativacao.deviceFingerprint,
            reauthAtivo: ativacao.reauthAtivo,
            reauthMetodo: ativacao.reauthMetodo,
            reauthTotpSecret: ativacao.reauthTotpSecret,
          })
          .from(ativacao)
          .where(eq(ativacao.id, aExiste.id))
          .limit(1);
        if (precisaReautorizar(rah, fingerprint)) {
          reauth = {
            metodos: ['email', ...(rah!.reauthTotpSecret ? ['totp'] : [])],
            metodoPreferido: rah!.reauthMetodo ?? 'email',
          };
        }
      } catch (e) {
        if (!this.ehColunaAusente(e)) throw e;
        this.logger.error(
          'Trava de instalação indisponível: migration 220 ausente na nuvem (ativacao.reauth_* não existe). ' +
            'Instalação seguindo com a trava DESLIGADA (default seguro). APLIQUE a migration 220.',
        );
      }
    }
    return { escolherLoja: false, u, tenantId, fingerprint, unidades, unidadeId, aExiste: aExiste ?? null, reauth };
  }

  /**
   * A ativação de UMA instalação (lateral da auditoria do Edge, rodada 1). A empresa tem uma ativação por servidor de loja —
   * a tabela não guarda a loja: a ativação é da loja do servidor ligado à MESMA máquina (`equipamento.fingerprint`, que a
   * instalação grava — ERR-108). Antes era "a" ativação da empresa (`limit(1)` sem papel, V33): instalar o servidor da 2ª
   * loja re-vinculava a da 1ª à máquina nova (a 1ª perdia a licença) ou pedia o código da 1ª, e o "mover" girava o token do
   * servidor da 1ª. A ordem, numa consulta só:
   *  0. a desta máquina (reinstalação — nunca pede código);
   *  1. a do servidor DESTA loja noutra máquina (é ela que a trava protege e o "mover" troca);
   *  2. a do servidor sem loja (o da rede, V4);
   *  3. a ainda sem máquina (emitida e nunca ativada, ou liberada pela distribuição);
   *  4. a de uma máquina que não é servidor de loja nenhuma (equipamento sem a máquina gravada — o legado de uma loja só).
   * NUNCA a ligada ao servidor de OUTRA loja (só a própria máquina reinstalando). No empate, a ativa e a mais recente.
   * Sem nenhuma: é a 1ª instalação desta loja — quem instala cria a ativação dela. `db`: o pool ou a transação de quem chama.
   */
  private async ativacaoDaInstalacao(
    db: any,
    tenantId: string,
    fingerprint: string | null,
    unidadeId: string | null,
  ): Promise<{ id: string; ativadoEm: Date | null; deviceFingerprint: string | null } | null> {
    const fp = String(fingerprint ?? '').trim() || null;
    const uni = unidadeId || null;
    const servidorDaMaquina = (onde: ReturnType<typeof sql>) => sql`exists (
      select 1 from equipamento e
       where e.tenant_id = a.tenant_id and e.tipo = 'servidor_local' and e.integrador is null
         and e.fingerprint = a.device_fingerprint and ${onde})`;
    const r: any = await db.execute(sql`
      select a.id, a.ativado_em, a.device_fingerprint
        from ativacao a
       where a.tenant_id = ${tenantId}::uuid
         and (a.device_fingerprint = ${fp}::text
              or not ${servidorDaMaquina(sql`e.unidade_id is not null and ${uni}::uuid is not null and e.unidade_id <> ${uni}::uuid`)})
       order by case when a.device_fingerprint = ${fp}::text then 0
                     when ${servidorDaMaquina(sql`e.unidade_id = ${uni}::uuid`)} then 1
                     when ${servidorDaMaquina(sql`e.unidade_id is null`)} then 2
                     when a.device_fingerprint is null then 3
                     else 4 end,
                (a.status = 'ativado') desc, a.criado_em desc, a.id
       limit 1`);
    const l = (r.rows ?? r)[0];
    // O SQL cru devolve a data como texto (o `update` do Drizzle pede um Date — a reinstalação quebrava sem a conversão).
    return l
      ? { id: l.id, ativadoEm: l.ativado_em ? new Date(l.ativado_em) : null, deviceFingerprint: l.device_fingerprint ?? null }
      : null;
  }

  /** A ativação inteira (com a trava, mig 220) pelo id — a escolha é sempre a de `ativacaoDaInstalacao`. */
  private async ativacaoPeloId(db: any, id: string | null | undefined) {
    if (!id) return null;
    const [a] = await db.select().from(ativacao).where(eq(ativacao.id, id)).limit(1);
    return a ?? null;
  }

  // Auto-instalação SELF-SERVICE (G-4): o instalador manda a conta C&O + o
  // fingerprint do aparelho; a nuvem confere trial + anti-clonagem e devolve o
  // token de sync (cria/reusa o equipamento servidor_local) e o lease. Sem humano.
  async instalarSelfService(dto: DadosInstalacao) {
    const av = await this.avaliarInstalacao(dto);
    if (av.escolherLoja) {
      throw new BadRequestException({
        message: 'Escolha em qual unidade este servidor está sendo instalado.',
        escolhaUnidade: true,
        unidades: av.unidades,
      });
    }
    // A trava disparou: outra máquina é a autorizada, e ela NÃO é tocada aqui — o move
    // legítimo se resolve em /reautorizar/* com o 2º fator.
    if (av.reauth) {
      throw new ForbiddenException({
        message:
          'Esta loja já tem um servidor local em outra máquina. Confirme a mudança com ' +
          'o código (e-mail ou app autenticador) para movê-lo para cá.',
        reauthRequired: true,
        metodos: av.reauth.metodos,
        metodoPreferido: av.reauth.metodoPreferido,
      });
    }
    const { u, tenantId, fingerprint, unidadeId, aExiste } = av;

    // 4) Equipamento servidor_local: o DESTA instalação (`escolherServidorDaLoja` — nunca a
    // credencial do GoGeM, nunca "o primeiro" sem ordem: ERR-108), ou um novo.
    let syncToken: string;
    const eqExiste = await escolherServidorDaLoja(this.db, tenantId, { fingerprint, unidadeId });
    if (eqExiste) {
      syncToken = eqExiste.token;
      // Reativa o equipamento reusado — SÓ ele, pelo id. Se ele estiver inativo/revogado (ex.:
      // revogado antes), o SyncTokenGuard exige ativo=true e rejeita o token com 401 "Token de
      // sync inválido" — o provisionamento "dava certo" e devolvia um token MORTO, então o edge
      // nunca sincronizava e o login local (que depende do pull) ficava sem usuários. Reinstalar
      // tem que curar isso. E liga o equipamento a esta máquina (fingerprint), para a próxima
      // instalação achá-lo sem adivinhar.
      await ligarServidorAMaquina(this.db, eqExiste.id, fingerprint);
    } else {
      const novo: any = await this.equip.criar(tenantId, u.id, u.categoria ?? 'presidente', {
        tipo: 'servidor_local',
        nome: 'Servidor local',
        unidadeId,
      } as any);
      syncToken = novo.token;
      await ligarServidorAMaquina(this.db, novo.id, fingerprint);
    }

    // 5) Ativação — UMA POR SERVIDOR DE LOJA (antes, uma por empresa: a da 2ª loja tomava a da 1ª): status ativado +
    // fingerprint + validade do trial.
    const [emp] = await this.db
      .select({ trialAte: empresa.trialAte })
      .from(empresa)
      .where(eq(empresa.id, tenantId))
      .limit(1);
    const validadeAte = emp?.trialAte ?? null;
    // V24: nenhum índice único diz "uma ativação por servidor" (a tabela não guarda a loja) — a escolha e a criação andam
    // sob a trava da empresa, e a escolha é refeita aqui dentro: duas instalações da mesma loja ao mesmo tempo não criam
    // duas ativações, e a segunda vê a da primeira (com a trava dela).
    const row: any = await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`select 1 from empresa where id = ${tenantId}::uuid for update`);
      const a = await this.ativacaoDaInstalacao(tx, tenantId, fingerprint, unidadeId);
      if (a && a.id !== aExiste?.id) {
        // A escolha mudou desde a avaliação (outra instalação desta loja terminou no meio): a trava vale para esta.
        const comTrava = await this.ativacaoPeloId(tx, a.id);
        if (precisaReautorizar(comTrava, fingerprint)) {
          throw new ForbiddenException({
            message:
              'Esta loja já tem um servidor local em outra máquina. Confirme a mudança com ' +
              'o código (e-mail ou app autenticador) para movê-lo para cá.',
            reauthRequired: true,
            metodos: ['email', ...(comTrava!.reauthTotpSecret ? ['totp'] : [])],
            metodoPreferido: comTrava!.reauthMetodo ?? 'email',
          });
        }
      }
      if (a) {
        const [atualizada] = await tx
          .update(ativacao)
          .set({
            deviceFingerprint: fingerprint,
            status: 'ativado',
            plano: 'completo',
            modulos: TRIAL_MODULOS,
            validadeAte,
            ativadoEm: a.ativadoEm ?? new Date(),
            atualizadoEm: new Date(),
          })
          .where(eq(ativacao.id, a.id))
          .returning();
        return atualizada;
      }
      // 1ª instalação DESTA loja. A trava é da empresa (o console liga e desliga em todas as ativações dela): a ativação
      // nova nasce com ela — ligada se alguma loja já a tem, e o mesmo app autenticador —; empresa sem ativação nenhuma
      // nasce travada (F, abaixo). A revenda também é da empresa.
      const mr: any = await tx.execute(sql`
        select count(*)::int as n, coalesce(bool_or(reauth_ativo), false) as trava,
               (array_agg(reauth_metodo order by criado_em desc))[1] as metodo,
               (array_agg(reauth_totp_secret order by criado_em desc) filter (where reauth_totp_secret is not null))[1] as totp,
               (array_agg(revenda_id order by criado_em desc) filter (where revenda_id is not null))[1] as revenda
          from ativacao where tenant_id = ${tenantId}::uuid`);
      const modelo = (mr.rows ?? mr)[0] ?? { n: 0 };
      const [criada] = await tx
        .insert(ativacao)
        .values({
          tenantId,
          revendaId: Number(modelo.n) > 0 ? (modelo.revenda ?? null) : null,
          tokenHash: hash(`self-${fingerprint}-${Date.now()}`),
          ramo: 'food_service',
          plano: 'completo',
          modulos: TRIAL_MODULOS,
          trial: true,
          validadeAte,
          status: 'ativado',
          deviceFingerprint: fingerprint,
          ativadoEm: new Date(),
          // F — trava anti-clone LIGADA por padrão já na 1ª instalação (2º fator = e-mail; o app
          // autenticador é opt-in depois). Mover o edge p/ outra máquina passa a exigir o código
          // por e-mail OU a liberação da distribuição no console. Reinstalar na MESMA máquina
          // (fingerprint igual) segue liso. Lojas já instaladas antes disto continuam com a trava
          // desligada — só as NOVAS nascem travadas.
          reauthAtivo: Number(modelo.n) > 0 ? !!modelo.trava : true,
          reauthMetodo: Number(modelo.n) > 0 ? (modelo.metodo ?? 'email') : 'email',
          reauthTotpSecret: Number(modelo.n) > 0 ? (modelo.totp ?? null) : null,
        })
        .returning();
      return criada;
    });

    // Devolve a unidade resolvida: o instalador grava em EDGE_UNIDADE_ID, que é
    // o escopo do sincronismo deste servidor local.
    return { syncToken, unidadeId, lease: this.leaseDe(row, await this.validadeDaAtivacao(row)), ativo: true };
  }

  // ===== RE-AUTORIZAÇÃO DE INSTALAÇÃO (F3a-2) =====
  // Mover o edge p/ uma MÁQUINA NOVA (fingerprint diferente) com a trava ligada. 2 etapas:
  // solicitar (cria o pedido + manda o código) e confirmar (valida + MOVE, matando a antiga).

  // Autentica a conta C&O (mesmo critério do instalar) — a senha é a 1ª camada; o código é a 2ª.
  private async autenticarCO(email: string, senha: string) {
    const u = await this.contaDaInstalacao(email.trim(), senha);
    if (!['presidente', 'gerente'].includes(u.categoria ?? '')) {
      throw new ForbiddenException('Apenas o C&O ou gerente pode re-autorizar.');
    }
    return u;
  }

  // A conta que instala ou move o servidor da loja: a MESMA régua do login (S3-02). Excluída ou bloqueada não entra, com a
  // mesma resposta de senha errada, e o nível é o do perfil, com a função como reserva, sempre da própria empresa.
  private async contaDaInstalacao(email: string, senha: string) {
    const [u] = await this.db
      .select({
        id: colaborador.id,
        nome: colaborador.nome,
        tenantId: colaborador.tenantId,
        senhaHash: colaborador.senhaHash,
        senhaProvisoriaHash: colaborador.senhaProvisoriaHash,
        categoria: funcao.categoria,
        nivelDoPerfil: perfilAcesso.nivel,
        unidadeId: colaborador.unidadeId,
        setorUnidadeId: setor.unidadeId,
      })
      .from(colaborador)
      .leftJoin(funcao, and(eq(colaborador.funcaoId, funcao.id), eq(funcao.tenantId, colaborador.tenantId)))
      .leftJoin(setor, and(eq(funcao.setorId, setor.id), eq(setor.tenantId, colaborador.tenantId)))
      .leftJoin(perfilAcesso, and(eq(colaborador.perfilAcessoId, perfilAcesso.id), eq(perfilAcesso.tenantId, colaborador.tenantId)))
      .where(and(eq(colaborador.email, email), isNull(colaborador.deletedAt), eq(colaborador.status, 'ativo')))
      .limit(1);
    // AG0, A21 (mig 578): a trava da ENTRADA — o mesmo contador e a mesma régua do login da conta (10 erradas travam 15
    // minutos), reservado antes de conferir (V98). Travada, a senha nem é conferida e a resposta é a mesma da senha errada,
    // com o mesmo tempo de conferência (não diz se a conta existe nem se está travada). A errada vai à auditoria da empresa.
    let vez: VezDaSenha | null = null;
    let confere = false;
    if (u?.senhaHash) {
      vez = await reservarTentativa(this.db, 'entrada', u.id, REGUA_DA_ENTRADA);
      if (vez.reservou) confere = await bcrypt.compare(String(senha ?? ''), u.senhaHash);
    }
    if (!vez?.reservou) await gastarTempoDeSenha(senha);
    if (!u?.senhaHash || !confere) {
      if (u) {
        await this.auditoria?.registrar({
          tenantId: u.tenantId,
          atorId: u.id,
          atorPerfil: (u.nivelDoPerfil ?? u.categoria ?? null) as string | null,
          tipo: 'auth',
          acao: 'login_falhou',
          entidadeTipo: 'colaborador',
          entidadeId: u.id,
          detalhe: vez?.reservou ? { erradas: vez.erros, travou: vez.travou } : vez ? { travada: true } : undefined,
          origem: 'instalador',
        });
      }
      throw new UnauthorizedException('E-mail ou senha inválidos.');
    }
    await zerarTentativas(this.db, 'entrada', u.id);
    // A senha provisória (mig 593) não instala nem move servidor: só serve para o primeiro acesso.
    if (ehProvisoria(u)) throw recusaDaProvisoriaParaLiberar();
    // Rodada 7, MIS-I-01 (ERR-661): a loja da pessoa (a mesma régua do login: a dela, ou a do setor da função).
    return {
      id: u.id,
      nome: u.nome,
      tenantId: u.tenantId,
      categoria: (u.nivelDoPerfil ?? u.categoria ?? null) as string | null,
      unidadeId: (u.unidadeId ?? u.setorUnidadeId ?? null) as string | null,
    };
  }

  /**
   * Rodada 7, MIS-I-01 (ERR-661): a loja que esta pessoa pode instalar ou mover — o presidente, qualquer uma; quem não é
   * presidente, numa empresa de várias lojas, SÓ a dela (sem loja, nenhuma). Antes, o gerente da loja A emitia o token de
   * sincronismo da loja B (baixava e gravava como B) e podia girar o token do servidor de B. Devolve null = qualquer loja.
   */
  private async lojasDaEmpresa(tenantId: string): Promise<number> {
    const [l] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(unidade)
      .where(and(eq(unidade.tenantId, tenantId), isNull(unidade.deletedAt)));
    return Number(l?.n) || 0;
  }

  private lojaPermitida(u: { categoria: string | null; unidadeId: string | null }, unidadesDaEmpresa: number): string | null {
    if (u.categoria === 'presidente' || unidadesDaEmpresa <= 1) return null;
    if (!u.unidadeId) throw new ForbiddenException('Sua conta não está ligada a uma loja: quem instala o servidor de uma loja é o presidente ou o gerente dela.');
    return u.unidadeId;
  }

  /**
   * A loja do servidor que vai mudar de máquina (o pedido do código). A que o assistente escolheu (`unidadeId`, conferida
   * na empresa e na régua do MIS-I-01); quem não é presidente, a dele; empresa de uma loja, ela. Instalador que não manda a
   * loja numa empresa de várias: a loja cujo servidor, noutra máquina, tem a trava ligada — se for UMA só; com mais de
   * uma, 400 em vez de adivinhar (adivinhar era mover o servidor de outra loja).
   */
  private async lojaDoPedido(
    u: { tenantId: string; categoria: string | null; unidadeId: string | null },
    fingerprint: string,
    pedida: unknown,
  ): Promise<string | null> {
    const lojas = await this.db
      .select({ id: unidade.id })
      .from(unidade)
      .where(and(eq(unidade.tenantId, u.tenantId), isNull(unidade.deletedAt)));
    const ids = lojas.map((l: { id: string }) => l.id);
    const permitida = this.lojaPermitida(u, ids.length);
    const escolhida = typeof pedida === 'string' ? pedida.trim() || null : null;
    if (escolhida) {
      if (!ids.includes(escolhida)) throw new BadRequestException('Esta unidade não pertence à sua empresa.');
      if (permitida && escolhida !== permitida) throw new ForbiddenException('Você só pode mover o servidor da sua loja.');
      return escolhida;
    }
    if (permitida) return permitida;
    if (ids.length <= 1) return ids[0] ?? null;
    const r: any = await this.db.execute(sql`
      select distinct e.unidade_id
        from equipamento e
        join ativacao a on a.tenant_id = e.tenant_id and a.device_fingerprint = e.fingerprint
       where e.tenant_id = ${u.tenantId}::uuid and e.tipo = 'servidor_local' and e.integrador is null
         and a.device_fingerprint <> ${fingerprint} and a.reauth_ativo`);
    const candidatas = (r.rows ?? r).map((l: any) => (l.unidade_id ?? null) as string | null);
    if (candidatas.length === 1) return candidatas[0];
    if (!candidatas.length) throw new NotFoundException('Esta loja ainda não tem instalação. Faça a primeira instalação.');
    throw new BadRequestException(
      'Esta empresa tem servidor local em mais de uma loja e o pedido não diz qual muda de computador. ' +
        'Use o instalador mais recente: ele manda a loja escolhida.',
    );
  }

  // Etapa 1: cria o pedido. E-mail → gera + envia o código (e ALERTA o dono da tentativa);
  // TOTP → o usuário lê do app (nada a enviar). Devolve o método + o destino mascarado.
  async reautorizarSolicitar(dto: { email?: string; senha?: string; fingerprint?: string; metodo?: string; unidadeId?: string }) {
    const email = String(dto.email ?? '').trim();
    const fingerprint = String(dto.fingerprint ?? '').trim();
    if (!email || !dto.senha || !fingerprint) {
      throw new BadRequestException('E-mail, senha e device são obrigatórios.');
    }
    const u = await this.autenticarCO(email, dto.senha);
    const tenantId = u.tenantId;
    // A loja do servidor que vai mudar de máquina — e a ativação DELA (a mesma escolha da instalação), nunca "a" da
    // empresa: com servidor em duas lojas, o código da 2ª girava o token do servidor da 1ª.
    const loja = await this.lojaDoPedido(u, fingerprint, dto.unidadeId);
    const a = await this.ativacaoPeloId(this.db, (await this.ativacaoDaInstalacao(this.db, tenantId, fingerprint, loja))?.id);
    if (!a) throw new NotFoundException('Esta loja ainda não tem instalação. Faça a primeira instalação.');
    const metodo = dto.metodo === 'totp' && a.reauthTotpSecret ? 'totp' : 'email';
    let codigo: string | null = null;
    let codigoHash: string | null = null;
    let expiraEm: Date | null = null;
    if (metodo === 'email') {
      codigo = gerarCodigoReauth();
      codigoHash = hashCodigoReauth(codigo);
      expiraEm = new Date(Date.now() + 10 * 60 * 1000); // 10 min
    }
    // A loja do pedido vem do servidor que está sendo MOVIDO — o da máquina antiga (fingerprint da
    // ativação) DESTA loja, escolhido como na instalação; nunca a credencial do GoGeM (ERR-108).
    const eqSrv = await escolherServidorDaLoja(this.db, tenantId, { fingerprint: a.deviceFingerprint ?? null, unidadeId: loja });
    // MIS-I-01 (ERR-661): quem não é presidente só move o servidor da PRÓPRIA loja.
    const permitida = this.lojaPermitida(u, await this.lojasDaEmpresa(tenantId));
    if (permitida && eqSrv?.unidadeId !== permitida) throw new ForbiddenException('Você só pode mover o servidor da sua loja.');
    await this.db.insert(reautorizacaoEdge).values({
      tenantId,
      unidadeId: eqSrv?.unidadeId ?? loja ?? null,
      fingerprintNovo: fingerprint,
      metodo,
      codigoHash,
      expiraEm,
      status: 'pendente',
    });
    if (metodo === 'email') {
      enviarCodigoVerificacao(email, u.nome ?? '', codigo!).catch(() => {});
    }
    this.logger.warn(`Re-auth SOLICITADA: loja ${tenantId}, método ${metodo}, máquina nova ${fingerprint.slice(0, 12)}…`);
    return { metodo, destino: metodo === 'email' ? this.mascararEmail(email) : 'app autenticador' };
  }

  // Confere o código do pedido PENDENTE mais recente desta máquina — e-mail: hash + validade de
  // 10 min; app autenticador: TOTP. Errar conta tentativa; a 5ª encerra o pedido. Devolve o
  // pedido conferido (quem chama decide: marcar como conferido ou mover).
  private async conferirCodigoDoPedido(tenantId: string, fingerprint: string, codigo: string, unidadeId?: string | null) {
    const [pend] = await this.db
      .select()
      .from(reautorizacaoEdge)
      .where(
        and(
          eq(reautorizacaoEdge.tenantId, tenantId),
          eq(reautorizacaoEdge.fingerprintNovo, fingerprint),
          eq(reautorizacaoEdge.status, 'pendente'),
          this.doPedidoDaLoja(unidadeId),
        ),
      )
      .orderBy(desc(reautorizacaoEdge.criadoEm))
      .limit(1);
    if (!pend || pend.status !== 'pendente') {
      throw new BadRequestException('Nenhum código pedido para este computador. Peça um novo código.');
    }
    if (pend.tentativas >= 5) {
      await this.db.update(reautorizacaoEdge).set({ status: 'expirada' }).where(eq(reautorizacaoEdge.id, pend.id));
      throw new ForbiddenException('Muitas tentativas com código errado. Peça um novo código.');
    }
    // O app autenticador é o da ativação da loja do PEDIDO (a do servidor que muda), não "a" da empresa.
    const a = await this.ativacaoPeloId(
      this.db,
      (await this.ativacaoDaInstalacao(this.db, tenantId, fingerprint, pend.unidadeId ?? null))?.id,
    );
    let ok = false;
    if (pend.metodo === 'totp' && a?.reauthTotpSecret) {
      ok = verificarTotp(a.reauthTotpSecret, codigo);
    } else {
      if (pend.expiraEm && new Date(pend.expiraEm) < new Date()) {
        throw new BadRequestException('Código expirado (vale 10 minutos). Peça um novo código.');
      }
      ok = !!pend.codigoHash && pend.codigoHash === hashCodigoReauth(codigo);
    }
    if (!ok) {
      await this.db
        .update(reautorizacaoEdge)
        .set({ tentativas: pend.tentativas + 1 })
        .where(eq(reautorizacaoEdge.id, pend.id));
      throw new UnauthorizedException('Código inválido. Use o código do e-mail mais recente.');
    }
    return pend;
  }

  // O pedido desta máquina com o código já conferido e dentro da janela — ou nada. Status e
  // validade conferidos também AQUI, não só no filtro da consulta.
  private async pedidoConferido(tenantId: string, fingerprint: string, unidadeId?: string | null) {
    const [p] = await this.db
      .select()
      .from(reautorizacaoEdge)
      .where(
        and(
          eq(reautorizacaoEdge.tenantId, tenantId),
          eq(reautorizacaoEdge.fingerprintNovo, fingerprint),
          eq(reautorizacaoEdge.status, 'verificada'),
          this.doPedidoDaLoja(unidadeId),
        ),
      )
      .orderBy(desc(reautorizacaoEdge.criadoEm))
      .limit(1);
    if (!p || p.status !== 'verificada' || !p.expiraEm || new Date(p.expiraEm) <= new Date()) return null;
    return p;
  }

  /** Quem diz a loja (o assistente) só usa o pedido DELA — ou o do servidor sem loja (V4). Sem a loja, qualquer um desta máquina. */
  private doPedidoDaLoja(unidadeId: string | null | undefined) {
    const uni = typeof unidadeId === 'string' ? unidadeId.trim() || null : null;
    if (!uni) return undefined;
    // Texto que não é uuid não casa pedido nenhum (o `::uuid` dele seria um 500): a resposta é a de "nenhum código".
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uni)) return sql`false`;
    return sql`(${reautorizacaoEdge.unidadeId} = ${uni}::uuid or ${reautorizacaoEdge.unidadeId} is null)`;
  }

  // ===== ASSISTENTE DO INSTALADOR (ERR-124) =====
  // O código da trava era pedido só no fim do script — depois de copiar os arquivos, subir os
  // dados antigos da máquina e preparar o banco (14 min na loja, em 29/09) —, e o código de 10
  // minutos vencia com o dono longe da tela. Agora o assistente resolve tudo ANTES de copiar:
  //   /provisionamento/verificar             o que esta máquina vai encontrar, sem efeito;
  //   /provisionamento/reautorizar/verificar confere o código SEM mover: o pedido fica conferido
  //                                          por JANELA_CODIGO_CONFERIDO_MS e a máquina antiga
  //                                          segue funcionando até a nova ficar pronta;
  //   /provisionamento/reautorizar/confirmar sem código, no fim da instalação, faz o move com o
  //                                          pedido conferido.

  // Resposta curta e plana — quem lê é o Pascal do instalador (`edge/assistente-nuvem.iss`), que
  // percorre cada loja com as chaves NESTA ordem: id, nome, matriz.
  async verificarInstalacao(dto: DadosInstalacao) {
    const av = await this.avaliarInstalacao(dto);
    if (av.escolherLoja) {
      return {
        situacao: 'escolher_loja',
        unidades: av.unidades.map((x) => ({ id: x.id, nome: x.nome, matriz: x.tipo === 'matriz' })),
      };
    }
    if (av.reauth) {
      return {
        situacao: 'codigo',
        metodoPreferido: av.reauth.metodoPreferido,
        temTotp: av.reauth.metodos.includes('totp'),
        jaConferido: !!(await this.pedidoConferido(av.tenantId, av.fingerprint, av.unidadeId)),
      };
    }
    return { situacao: 'pronto' };
  }

  // Confere o código e NÃO move: marca o pedido como conferido pela janela. O move (que derruba
  // a máquina antiga) fica para o fim da instalação, quando esta máquina já está pronta.
  async reautorizarVerificar(dto: { email?: string; senha?: string; fingerprint?: string; codigo?: string; unidadeId?: string }) {
    const email = String(dto.email ?? '').trim();
    const fingerprint = String(dto.fingerprint ?? '').trim();
    const codigo = String(dto.codigo ?? '').trim();
    if (!email || !dto.senha || !fingerprint || !codigo) {
      throw new BadRequestException('E-mail, senha, device e código são obrigatórios.');
    }
    const u = await this.autenticarCO(email, dto.senha);
    const pend = await this.conferirCodigoDoPedido(u.tenantId, fingerprint, codigo, dto.unidadeId);
    const validoAte = new Date(Date.now() + JANELA_CODIGO_CONFERIDO_MS);
    await this.db
      .update(reautorizacaoEdge)
      .set({ status: 'verificada', expiraEm: validoAte })
      .where(eq(reautorizacaoEdge.id, pend.id));
    this.logger.warn(
      `Re-auth CONFERIDA (sem mover): loja ${u.tenantId}, máquina nova ${fingerprint.slice(0, 12)}…, vale até ${validoAte.toISOString()}`,
    );
    return { ok: true, validoAte: validoAte.toISOString() };
  }

  // Etapa 2: valida o código (e-mail ou TOTP) — ou usa o pedido que o assistente já conferiu — e
  // MOVE: rotaciona o token (a máquina antiga cai em 401 na hora, porque o SyncTokenGuard olha o
  // TOKEN, não o fingerprint) + rebinda o fingerprint da nova + reativa. Devolve o novo syncToken
  // (o instalador segue com ele). Com código é o fluxo dos instaladores antigos, que segue igual.
  async reautorizarConfirmar(dto: { email?: string; senha?: string; fingerprint?: string; codigo?: string; unidadeId?: string }) {
    const email = String(dto.email ?? '').trim();
    const fingerprint = String(dto.fingerprint ?? '').trim();
    const codigo = String(dto.codigo ?? '').trim();
    if (!email || !dto.senha || !fingerprint) {
      throw new BadRequestException('E-mail, senha e device são obrigatórios.');
    }
    const u = await this.autenticarCO(email, dto.senha);
    const tenantId = u.tenantId;
    let pend: typeof reautorizacaoEdge.$inferSelect | null;
    if (codigo) {
      pend = await this.conferirCodigoDoPedido(tenantId, fingerprint, codigo, dto.unidadeId);
    } else {
      pend = await this.pedidoConferido(tenantId, fingerprint, dto.unidadeId);
      if (!pend) {
        throw new BadRequestException(
          'Nenhum código conferido para este computador nas últimas 2 horas. Peça um novo código.',
        );
      }
    }
    // MIS-I-01 (ERR-661): o pedido conferido também é da loja de quem confirma (quem não é presidente).
    const permitida = this.lojaPermitida(u, await this.lojasDaEmpresa(tenantId));
    if (permitida && pend.unidadeId !== permitida) throw new ForbiddenException('Você só pode mover o servidor da sua loja.');
    // A ativação da loja do PEDIDO — a mesma escolha da instalação e do pedido —, nunca "a" da empresa: o move da 2ª loja
    // re-vinculava a ativação (e girava o servidor) da 1ª. Sem ela não há o que mover — nada gira.
    const a = await this.ativacaoDaInstalacao(this.db, tenantId, fingerprint, pend.unidadeId ?? null);
    if (!a) throw new NotFoundException('Esta loja ainda não tem instalação. Faça a primeira instalação.');
    // APROVADO → MOVE. Rotaciona o token (mata a antiga em 401) ANTES de rebindar.
    // ⚠️ Rotaciona UM ÚNICO servidor_local (por id). Um UPDATE em massa (por tenant+tipo)
    // poria o MESMO token novo em 2+ linhas se a loja tiver servidor_local DUPLICADO (de
    // instalações repetidas) → viola o UNIQUE de equipamento.token (23505 → 409 "Conflito"),
    // que era o erro que travava o cliente ao mover com o código. E é o servidor que está sendo
    // MOVIDO — o da máquina antiga, escolhido como na instalação —, nunca "o mais recente": esse
    // podia ser a credencial do GoGeM, e girá-la parava a venda do totem e o cardápio dele (ERR-108).
    let syncToken = randomBytes(24).toString('hex');
    const eqSel = await escolherServidorDaLoja(this.db, tenantId, {
      fingerprint: a.deviceFingerprint ?? null,
      unidadeId: pend.unidadeId ?? null,
    });
    let unidadeDoServidor: string | null;
    if (eqSel) {
      await ligarServidorAMaquina(this.db, eqSel.id, fingerprint, { token: syncToken });
      unidadeDoServidor = eqSel.unidadeId;
    } else {
      // Nenhum servidor de loja para mover: cria um. Antes o token novo não ficava em equipamento
      // nenhum, e a máquina nova recebia um token que a nuvem recusava.
      const novo: any = await this.equip.criar(tenantId, u.id, u.categoria ?? 'presidente', {
        tipo: 'servidor_local',
        nome: 'Servidor local',
        unidadeId: pend.unidadeId ?? null,
      } as any);
      await ligarServidorAMaquina(this.db, novo.id, fingerprint);
      syncToken = novo.token;
      unidadeDoServidor = novo.unidadeId ?? pend.unidadeId ?? null;
    }
    const [row] = await this.db
      .update(ativacao)
      .set({ deviceFingerprint: fingerprint, status: 'ativado', atualizadoEm: new Date() })
      .where(eq(ativacao.id, a.id))
      .returning();
    await this.db
      .update(reautorizacaoEdge)
      .set({ status: 'aprovada', confirmadoEm: new Date() })
      .where(eq(reautorizacaoEdge.id, pend.id));
    this.logger.warn(`Re-auth APROVADA: loja ${tenantId} movida p/ ${fingerprint.slice(0, 12)}… — token rotacionado.`);
    return { syncToken, unidadeId: unidadeDoServidor, lease: this.leaseDe(row, await this.validadeDaAtivacao(row)), ativo: true };
  }

  private mascararEmail(email: string): string {
    const [nome, dom] = email.split('@');
    if (!dom) return '***';
    return `${nome.slice(0, 2)}${'*'.repeat(Math.max(1, nome.length - 2))}@${dom}`;
  }

  // Renova o lease (o edge chama no sync, mandando o fingerprint). Suspenso/revogado,
  // conta BLOQUEADA pela distribuição, expirada ou fingerprint divergente → sem lease.
  // `equipamentoId`: o servidor autenticado pelo token (SyncTokenGuard) — a renovação é a da ativação DA MÁQUINA DELE.
  async renovarLease(tenantId: string, fingerprint?: string, fingerprintLegacy?: string, equipamentoId?: string | null) {
    // Revogação central da distribuição (empresa bloqueada) corta o lease do edge —
    // o servidor local para depois da janela de graça. É o "clone inerte" definitivo.
    const emp: any = await this.db.execute(sql`select status, trial_ate as "trialAte" from empresa where id = ${tenantId} limit 1`);
    const conta = (emp.rows ?? emp)[0];
    if (conta?.status === 'bloqueado') return { ativo: false, motivo: 'revogada' };
    const novo = String(fingerprint ?? '').trim();
    const legacy = String(fingerprintLegacy ?? '').trim();
    const a = await this.ativacaoDaMaquina(tenantId, equipamentoId ?? null, novo, legacy);
    if (!a || a.status !== 'ativado') return { ativo: false, motivo: 'sem_licenca_ativa' };
    // A data da ativação, estendida pela da CONTA (o "Liberar" do console e a assinatura mudam só a conta — ERR-466).
    const validade = validadeDoServidor(a.validadeAte, conta?.trialAte ?? null);
    if (servidorVencido(validade)) return { ativo: false, motivo: 'expirada' };
    // Anti-clonagem NA RENOVAÇÃO: o fingerprint tem que casar com o preso na ativação.
    // Migração transparente do esquema fraco (COMPUTERNAME) p/ o forte (hash do
    // MachineGuid): aceita o NOVO ou o LEGADO; se casou pelo legado, RE-VINCULA no forte.
    const bound = a.deviceFingerprint ?? '';
    if (bound && (novo || legacy)) {
      const casaNovo = !!novo && bound.toLowerCase() === novo.toLowerCase();
      const casaLegacy = !!legacy && bound.toLowerCase() === legacy.toLowerCase();
      if (!casaNovo && !casaLegacy) return { ativo: false, motivo: 'fingerprint_divergente' };
      if (casaLegacy && !casaNovo && novo) {
        await this.db.update(ativacao).set({ deviceFingerprint: novo }).where(eq(ativacao.id, a.id));
        (a as any).deviceFingerprint = novo;
      }
    }
    return { ativo: true, lease: this.leaseDe(a, validade) };
  }

  /**
   * A ativação DA MÁQUINA que está renovando (EDGE-R1-52, V33). A empresa pode ter mais de uma ativação — um servidor
   * por loja (os tokens da revenda; "rede multi-edge") — e a renovação pegava "a" ativação ativa (`limit(1)` sem papel):
   * o servidor B recebia a de A, voltava `fingerprint_divergente`, o daemon de B gravava `lic_ativa = 0` na hora e toda
   * gravação comum no servidor B levava 402. A ordem, numa consulta só, entre TODAS as ativações da empresa:
   *  0. a ligada à máquina do EQUIPAMENTO autenticado (o fingerprint que a instalação gravou no `servidor_local` do token);
   *  1. a ligada ao fingerprint que a máquina informa (forte ou legado — equipamento antigo, sem máquina gravada);
   *  2. a ativa ainda sem máquina (como antes: sem vínculo, não há o que conferir);
   *  3. as demais — a ativa primeiro: ela devolve `fingerprint_divergente` (o anti-clone de cada máquina segue de pé).
   * No empate, a ativa e a mais recente. A situação é conferida por quem chama: a ativação DESTA máquina suspensa ou
   * revogada corta esta máquina — nunca empresta a de outra loja.
   * `soDestaMaquina`: só as duas primeiras, e só o id (a batida põe o histórico na ativação da máquina, ou em nenhuma — a
   * de outra loja seria a batida no lugar errado; a renovação precisa da "demais" para responder `fingerprint_divergente`).
   * Só o id porque a `ativacao` do banco de loja (mig 174, a dos specs do CI) não tem as colunas da trava (mig 220).
   */
  private async ativacaoDaMaquina(
    tenantId: string,
    equipamentoId: string | null,
    novo: string,
    legacy: string,
    opts: { soDestaMaquina?: boolean } = {},
  ) {
    const daMaquinaDoEquipamento = equipamentoId
      ? sql`(select e.fingerprint from equipamento e where e.id = ${equipamentoId}::uuid and e.tenant_id = ${tenantId}::uuid)`
      : sql`null::text`;
    const soDestaMaquina = opts.soDestaMaquina
      ? sql`(lower(${ativacao.deviceFingerprint}) = lower(${daMaquinaDoEquipamento})
             or lower(${ativacao.deviceFingerprint}) = lower(${novo || null}::text)
             or lower(${ativacao.deviceFingerprint}) = lower(${legacy || null}::text))`
      : undefined;
    const consulta: any = opts.soDestaMaquina ? this.db.select({ id: ativacao.id }) : this.db.select();
    const [a] = await consulta
      .from(ativacao)
      .where(and(eq(ativacao.tenantId, tenantId), soDestaMaquina))
      .orderBy(
        sql`case
              when lower(${ativacao.deviceFingerprint}) = lower(${daMaquinaDoEquipamento}) then 0
              when lower(${ativacao.deviceFingerprint}) = lower(${novo || null}::text)
                or lower(${ativacao.deviceFingerprint}) = lower(${legacy || null}::text) then 1
              when ${ativacao.deviceFingerprint} is null and ${ativacao.status} = 'ativado' then 2
              else 3 end`,
        sql`(${ativacao.status} = 'ativado') desc`,
        desc(ativacao.criadoEm),
        ativacao.id,
      )
      .limit(1);
    // Com `soDestaMaquina`, só o `id` vem preenchido.
    return (a ?? null) as typeof ativacao.$inferSelect | null;
  }

  /** A validade da licença do servidor desta ativação: a dela, estendida pela da conta (`validadeDoServidor`, ERR-466). */
  private async validadeDaAtivacao(a: any): Promise<Date | null> {
    const r: any = await this.db.execute(sql`select trial_ate as "trialAte" from empresa where id = ${a.tenantId} limit 1`);
    return validadeDoServidor(a.validadeAte, (r.rows ?? r)[0]?.trialAte ?? null);
  }

  private leaseDe(a: any, validade: Date | null): string {
    return assinarLease({
      tenantId: a.tenantId,
      ramo: a.ramo,
      plano: a.plano,
      modulos: (a.modulos as string[]) ?? [],
      exp: validade ? validade.getTime() : null,
      fp: a.deviceFingerprint ?? null,
    });
  }

  // ===== Heartbeat (telemetria) =====
  // A batida do servidor local (2 por ciclo de 1 minuto) INSERIA uma linha por vez: em 5.000
  // lojas são 14,4 milhões de linhas por dia (~14 GB pela medida de ~1 KB por linha), sem
  // expurgo. Agora o estado vive em `edge_status` (UMA linha por servidor local, atualizada) e
  // o histórico em `edge_heartbeat` é AMOSTRADO (no máximo 1 a cada 30 min por servidor), que
  // é o suficiente para investigar incidente.
  async heartbeat(tenantId: string, unidadeId: string | null, dto: any, equipamentoId?: string) {
    // EDGE-R1-108: a batida de PRESENÇA (a antecipada e a de antes da restauração) não muda o estado nem o erro do ciclo e não
    // ocupa a amostra de 30 min — `batida-do-servidor.ts`. A completa é a do fim do ciclo.
    const completa = !batidaDePresenca(dto);
    // EDGE-R1-127: o `ultimoSync` era a hora da BATIDA (o daemon mandava `new Date()` em toda batida, inclusive na do ciclo que
    // falhou) — a frota via "último sync 18h08" com o sync parado desde as 18h00. Agora vale o último ciclo CONCLUÍDO com sucesso
    // (o daemon novo manda a idade dele; do antigo, só a batida completa com o sync em dia); sem ele, fica o guardado.
    const ultimo = ultimoSyncDaBatida(dto);
    // EDGE-R2-28: o instante do daemon antigo (o relógio do Windows da loja) nunca passa da hora da NUVEM — adiantado, ele ficaria
    // no futuro e, com o `greatest` do estado corrente (abaixo), nenhuma batida em dia o trocaria até o relógio chegar lá.
    const ultimoSyncSql =
      ultimo?.tipo === 'idade'
        ? sql`now() - interval '1 millisecond' * ${ultimo.idadeMs}::double precision`
        : ultimo?.tipo === 'instante'
          ? sql`least(${ultimo.em.toISOString()}::timestamptz, now())`
          : sql`null::timestamptz`;
    const estado = {
      versao: dto?.versao ?? null,
      estado: dto?.estado ?? null,
      discoLivreMb: dto?.discoLivreMb != null ? Number(dto.discoLivreMb) : null,
      clientes: dto?.clientes != null ? Number(dto.clientes) : null,
      fingerprint: dto?.fingerprint ?? null,
      saude: dto?.saude ?? null,
      erro: dto?.erro ?? null,
    };

    // O ciclo do daemon fazia 5 requisições por minuto (pull, 2 batidas, licença, comandos).
    // Comandos e aviso de atualização são leituras baratas e vão JUNTO na resposta da batida:
    // em 5.000 lojas são ~167 requisições por segundo a menos. Os endpoints continuam de pé
    // (compatibilidade com o edge antigo e caminho de recuperação).
    const extra: any = {};
    if (dto?.comSaude) {
      try {
        // `impressorasEsperando`: as impressoras que ainda não desceram para o servidor (IMP-R1-06) — os comandos delas ficam de fora.
        extra.comandos = await this.edge.comandosPendentes(tenantId, equipamentoId ?? null, dto?.impressorasEsperando);
      } catch { /* best-effort: o daemon cai no endpoint */ }
      try {
        // Com a empresa: a loja entra no piloto/percentual do release (distribuição escalonada).
        extra.atualizacao = await this.edge.atualizacao(dto?.versao ?? undefined, tenantId);
      } catch { /* idem */ }
    }

    if (equipamentoId) {
      // A saúde só vem na batida do FIM do ciclo; a hora em que ela chegou (`fimDeCicloEm`) diz
      // quando o servidor completou um ciclo pela última vez. A batida antecipada (sem saúde)
      // mantém a anterior — depois de semanas sem internet, ela chega antes do pull e o
      // `recebido_em` sozinho faria a nuvem achar que o servidor nunca sumiu (ver o pull).
      // EDGE-R3-11 (auditoria do Edge R3, PDF 6062b7b7): o identificador do ciclo da batida completa (`batida-do-servidor.ts`), que
      // vai guardado na própria saúde (sem migration) — só o conferido; o fora do formato sai.
      const ciclo = completa ? cicloDaBatida(dto) : null;
      const saude =
        estado.saude && typeof estado.saude === 'object' && !Array.isArray(estado.saude)
          ? JSON.stringify({ ...estado.saude, ciclo: ciclo ?? undefined, fimDeCicloEm: new Date().toISOString() })
          : estado.saude
            ? JSON.stringify(estado.saude)
            : null;
      // EDGE-R3-11: duas batidas COMPLETAS entregues fora de ordem (a de 75 s antes — sync ok, 12.000 MB — chegando depois da do ciclo
      // seguinte — HTTP 502, 256 MB) trocavam o estado, o erro, o disco e a saúde pelos velhos: a tela passava de "pede atenção" a
      // "em dia". Agora a ATRASADA — a do mesmo banco da loja (`epoca`) com a sequência que não passa da guardada — só registra o
      // contato (`recebido_em`); a medição guardada vale até chegar uma mais nova. A conta é na linha travada pelo `on conflict`
      // (duas batidas juntas se enfileiram — V64/V139). Daemon antigo (sem o ciclo), banco recriado (outra época) ou a guardada sem
      // medição aceita há `MEDICAO_GUARDADA_VALE_MS` (a cópia restaurada com o relógio atrasado): vale a que chega, como antes.
      const atrasada = ciclo
        ? sql`(case
              when edge_status.saude->'ciclo'->>'epoca' is distinct from ${ciclo.epoca}::text then false
              when coalesce(edge_status.saude->'ciclo'->>'seq', '') !~ '^[0-9]{1,15}$' then false
              when (edge_status.saude->'ciclo'->>'seq')::bigint < ${ciclo.seq}::bigint then false
              when coalesce(edge_status.saude->>'fimDeCicloEm', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then false
              when (edge_status.saude->>'fimDeCicloEm')::timestamptz
                   <= now() - interval '1 millisecond' * ${MEDICAO_GUARDADA_VALE_MS}::double precision then false
              else true end)`
        : sql`false`;
      // DP-4 (conferência da rodada 2 do edge, 30/11/2026): só a batida do FIM do ciclo (`comSaude`) mede o disco. A batida
      // antecipada (ciclo longo, restauração) gravava `null` por cima da medida — a tela dizia "medição indisponível" e o vigia
      // fechava o "disco baixo" como recuperado e o reabria na batida seguinte. Agora ela mantém a medida; a do fim do ciclo
      // que não conseguiu medir continua gravando null (EDGE-R2-14). Edge antigo sem o `comSaude`: vale se trouxe o disco.
      const mediuDisco = completa && (!!dto?.comSaude || estado.discoLivreMb != null);
      // A presença (EDGE-R1-108) mantém o estado e o erro do último ciclo — a antecipada mandava "sync_ok" sem erro e a frota via
      // o servidor em dia no meio de uma falha. O último sync (EDGE-R1-127): o que a batida informa, senão o guardado.
      // EDGE-R2-28 (auditoria do Edge R2, PDF cdf7a7e3): duas batidas entregues FORA DE ORDEM — a mais velha (a do ciclo que falhou,
      // "último ok 06:12:41") chega depois da mais nova ("06:22:41") — e o `coalesce` trocava o último sucesso para trás. Agora vale o
      // MAIOR instante de sucesso (`greatest` ignora o nulo: a batida que não diz mantém o guardado, como antes).
      const r0: any = await this.db.execute(sql`
        insert into edge_status (equipamento_id, tenant_id, unidade_id, versao, estado, ultimo_sync,
          disco_livre_mb, clientes, fingerprint, saude, erro, recebido_em)
        values (${equipamentoId}, ${tenantId}, ${unidadeId ?? dto?.unidadeId ?? null}, ${estado.versao},
          ${completa ? estado.estado : null}, ${ultimoSyncSql}, ${estado.discoLivreMb}, ${estado.clientes},
          ${estado.fingerprint}, ${saude}, ${completa ? estado.erro : null}, now())
        on conflict (equipamento_id) do update set
          tenant_id = excluded.tenant_id, unidade_id = excluded.unidade_id,
          versao = case when ${atrasada} then edge_status.versao else excluded.versao end,
          estado = case when ${completa}::boolean and not ${atrasada} then excluded.estado else edge_status.estado end,
          ultimo_sync = case when ${atrasada} then edge_status.ultimo_sync else greatest(
            excluded.ultimo_sync,
            -- o guardado no FUTURO (gravado por um daemon antigo com o relogio adiantado, antes do least) nao segura o novo
            case when excluded.ultimo_sync is null or edge_status.ultimo_sync <= now() then edge_status.ultimo_sync end) end,
          disco_livre_mb = case when ${mediuDisco}::boolean and not ${atrasada} then excluded.disco_livre_mb else edge_status.disco_livre_mb end,
          clientes = case when ${atrasada} then edge_status.clientes else excluded.clientes end,
          fingerprint = case when ${atrasada} then edge_status.fingerprint else coalesce(excluded.fingerprint, edge_status.fingerprint) end,
          saude = case when ${atrasada} then edge_status.saude else coalesce(excluded.saude, edge_status.saude) end,
          erro = case when ${completa}::boolean and not ${atrasada} then excluded.erro else edge_status.erro end,
          recebido_em = now()
        returning ultimo_sync, fingerprint, saude->'ciclo'->>'epoca' as ciclo_epoca, saude->'ciclo'->>'seq' as ciclo_seq`);
      if (!completa) return { ok: true, ...extra };
      const agora = (r0.rows ?? r0)[0] ?? {};
      // EDGE-R3-11: a atrasada (a guardada ficou — outra mais nova já tinha chegado) só registrou o contato: também não vira amostra.
      if (ciclo && !(agora.ciclo_epoca === ciclo.epoca && Number(agora.ciclo_seq) === ciclo.seq)) return { ok: true, ...extra };
      // Histórico amostrado: só grava se a última linha DESTA MÁQUINA tem mais de 30 min (EDGE-R1-107). Antes a janela era da
      // empresa e da loja: na troca de servidor, a batida da máquina velha suprimia a amostra da nova (e vice-versa) — o
      // histórico guardava uma só. A máquina é a impressão digital que a batida completa manda (a mesma da ativação).
      const r: any = await this.db.execute(sql`
        select 1 from edge_heartbeat
         where tenant_id = ${tenantId} and recebido_em > now() - interval '30 minutes'
           and (${unidadeId ?? null}::uuid is null or unidade_id is not distinct from ${unidadeId ?? null}::uuid)
           and fingerprint is not distinct from ${agora.fingerprint ?? null}::text
         limit 1`);
      if ((r.rows ?? r).length) return { ok: true, ...extra };
      return this.gravarAmostra(
        tenantId,
        unidadeId,
        dto,
        equipamentoId,
        { ultimoSync: agora.ultimo_sync ? new Date(agora.ultimo_sync) : null, fingerprint: agora.fingerprint ?? null },
        extra,
      );
    }

    // EDGE-R1-108: a amostra só da batida completa — também do servidor sem o equipamento no token (edge antigo).
    if (!completa) return { ok: true, ...extra };
    return this.gravarAmostra(
      tenantId,
      unidadeId,
      dto,
      equipamentoId,
      {
        ultimoSync: ultimo?.tipo === 'instante' ? ultimo.em : ultimo?.tipo === 'idade' ? ultimoSyncSql : null,
        fingerprint: estado.fingerprint,
      },
      extra,
    );
  }

  /** A amostra de 30 min da batida completa (`edge_heartbeat`), com o último sync e a máquina que o estado corrente guarda. */
  private async gravarAmostra(
    tenantId: string,
    unidadeId: string | null,
    dto: any,
    equipamentoId: string | undefined,
    amostra: { ultimoSync: Date | SQL | null; fingerprint: string | null },
    extra: any,
  ) {
    // O histórico vai para a ativação DA MÁQUINA deste servidor — a do equipamento do token, ou a da máquina que ele informa
    // (edge antigo) —, ou para nenhuma; antes era "a" da empresa (`limit(1)` sem papel, V33): a batida do servidor da 2ª
    // loja ia para a ativação da 1ª. Lida só quando a amostra vai ser gravada (antes, a cada batida).
    const a = await this.ativacaoDaMaquina(tenantId, equipamentoId ?? null, String(dto?.fingerprint ?? '').trim(), '', {
      soDestaMaquina: true,
    });
    await this.db.insert(edgeHeartbeat).values({
      ativacaoId: a?.id ?? null,
      tenantId,
      // Unidade do EDGE derivada do TOKEN (não-spoofável); dto é fallback p/ edge antigo.
      unidadeId: unidadeId ?? dto?.unidadeId ?? null,
      versao: dto?.versao ?? null,
      estado: dto?.estado ?? null,
      ultimoSync: amostra.ultimoSync as any,
      discoLivreMb: dto?.discoLivreMb != null ? Number(dto.discoLivreMb) : null,
      clientes: dto?.clientes != null ? Number(dto.clientes) : null,
      // base do controle de instalação (F3) — e a máquina da janela de 30 min (EDGE-R1-107)
      fingerprint: amostra.fingerprint ?? null,
      saude: dto?.saude ?? null, // status dos 5 serviços + uptime + restore + impressora
      erro: dto?.erro ?? null,
    });
    return { ok: true, ...extra };
  }

  // Status da CONTA na nuvem (trial/assinatura) — base do bloqueio duro (G-1).
  // trial_ate NULL = conta sem limite (legado); data = "válido até" (trial ou fim
  // do período pago). O rótulo muda se há assinatura Stripe ativa.
  async statusConta(tenantId: string) {
    const [e] = await this.db
      .select({
        trialAte: empresa.trialAte,
        plano: empresa.plano,
        status: empresa.status,
        assinaturaStatus: empresa.assinaturaStatus,
      })
      .from(empresa)
      .where(eq(empresa.id, tenantId))
      .limit(1);
    if (!e) return { ativa: false, tipo: 'sem_conta', plano: null };
    if (e.status === 'bloqueado') return { ativa: false, tipo: 'bloqueado', plano: e.plano };
    const assinante = ['active', 'trialing', 'past_due'].includes(e.assinaturaStatus ?? '');
    if (!e.trialAte) return { ativa: true, tipo: assinante ? 'assinatura' : 'ativa', plano: e.plano };
    const ate = new Date(e.trialAte).getTime();
    const agora = Date.now();
    if (ate >= agora) {
      return {
        ativa: true,
        tipo: assinante ? 'assinatura' : 'trial',
        plano: e.plano,
        ate: new Date(ate).toISOString(),
        dias: Math.ceil((ate - agora) / 86400000),
      };
    }
    return {
      ativa: false,
      tipo: assinante ? 'assinatura_vencida' : 'trial_expirado',
      plano: e.plano,
      ate: new Date(ate).toISOString(),
    };
  }

  // ===== Assinatura (Stripe · G-6b) =====
  private stripe(): Stripe {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new ServiceUnavailableException('Pagamento não configurado (STRIPE_SECRET_KEY).');
    return new Stripe(key);
  }

  // Cria a sessão de Checkout (assinatura recorrente) e devolve a URL do Stripe.
  async criarCheckout(tenantId: string, chave: string, ciclo: string) {
    const plano = PLANOS.find((p) => p.chave === chave);
    if (!plano || !['mensal', 'semestral', 'anual'].includes(ciclo)) {
      throw new BadRequestException('Plano ou ciclo inválido.');
    }
    const stripe = this.stripe();
    const [emp] = await this.db
      .select({ nome: empresa.nome, cnpj: empresa.cnpj, cust: empresa.stripeCustomerId })
      .from(empresa)
      .where(eq(empresa.id, tenantId))
      .limit(1);
    if (!emp) throw new NotFoundException('Empresa não encontrada.');

    try {
      let customerId = emp.cust;
      if (!customerId) {
        const c = await stripe.customers.create({
          name: emp.nome,
          metadata: { tenantId, cnpj: emp.cnpj ?? '' },
        });
        customerId = c.id;
        await this.db.update(empresa).set({ stripeCustomerId: customerId }).where(eq(empresa.id, tenantId));
      }

      // O preço é resolvido pelo lookup_key (ex.: completo_mensal) criado no seed.
      const prices = await stripe.prices.list({ lookup_keys: [`${chave}_${ciclo}`], active: true, limit: 1 });
      const price = prices.data[0];
      if (!price) {
        throw new ServiceUnavailableException(
          `Preço "${chave}_${ciclo}" não existe no Stripe. Rode o seed com a MESMA chave do regem-api.`,
        );
      }

      const base = process.env.APP_URL || 'https://app.dmsregem.com';
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: customerId,
        line_items: [{ price: price.id, quantity: 1 }],
        success_url: `${base}/planos?assinatura=ok`,
        cancel_url: `${base}/planos?assinatura=cancel`,
        allow_promotion_codes: true,
        metadata: { tenantId, chave, ciclo },
        subscription_data: { metadata: { tenantId, chave, ciclo } },
      });
      return { url: session.url };
    } catch (e: any) {
      if (e instanceof HttpException) throw e; // 503/404 já tratados acima
      // Erro vindo do Stripe → devolve a mensagem real (em vez de 500 mudo) e loga.
      const msg = e?.raw?.message || e?.message || 'erro desconhecido no Stripe';
      // eslint-disable-next-line no-console
      console.error('[stripe checkout] ', e?.type || '', msg);
      throw new BadRequestException(`Falha no pagamento (Stripe): ${msg}`);
    }
  }

  // Aplica o estado de uma assinatura na empresa (trial_ate = fim do período).
  private async aplicarAssinatura(tenantId: string, sub: Stripe.Subscription, plano?: string) {
    const manter = ['active', 'trialing', 'past_due'].includes(sub.status);
    // current_period_end migrou para o item da assinatura em versões novas da API.
    const anySub = sub as any;
    const fimUnix = anySub.current_period_end ?? anySub.items?.data?.[0]?.current_period_end ?? null;
    const ate = fimUnix ? new Date(fimUnix * 1000) : null;
    await this.db
      .update(empresa)
      .set({
        stripeSubscriptionId: sub.id,
        assinaturaStatus: sub.status,
        ...(plano ? { plano } : {}),
        // válido até o fim do período pago; se não mantém, expira agora.
        trialAte: manter && ate ? ate : new Date(),
        updatedAt: new Date(),
      })
      .where(eq(empresa.id, tenantId));
  }

  // Webhook do Stripe (corpo cru + assinatura). Converte trial em assinatura.
  async stripeWebhook(rawBody: Buffer, sig: string) {
    const whsec = process.env.STRIPE_WEBHOOK_SECRET;
    if (!whsec) throw new ServiceUnavailableException('Webhook não configurado (STRIPE_WEBHOOK_SECRET).');
    const stripe = this.stripe();
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(rawBody, sig, whsec);
    } catch {
      throw new BadRequestException('Assinatura do webhook inválida.');
    }

    if (event.type === 'checkout.session.completed') {
      const s = event.data.object as Stripe.Checkout.Session;
      const tenantId = s.metadata?.tenantId;
      if (tenantId && s.subscription) {
        const sub = await stripe.subscriptions.retrieve(String(s.subscription));
        await this.aplicarAssinatura(tenantId, sub, s.metadata?.chave);
      }
    } else if (
      event.type === 'customer.subscription.updated' ||
      event.type === 'customer.subscription.deleted' ||
      event.type === 'invoice.paid' ||
      event.type === 'invoice.payment_failed'
    ) {
      const obj: any = event.data.object;
      const subId = obj.subscription || obj.id;
      if (subId) {
        const sub = await stripe.subscriptions.retrieve(String(subId));
        const tenantId = sub.metadata?.tenantId;
        if (tenantId) await this.aplicarAssinatura(tenantId, sub, sub.metadata?.chave);
      }
    }
    return { received: true };
  }

  // Status da licença no EDGE (servidor local): lê o sync_state que o daemon
  // mantém (lic_ativa 1/0). Sem registro ainda (antes do 1º ciclo) = libera.
  // EDGE-R1-103: com o MOTIVO que o daemon grava junto (`lic_motivo`: o da recusa da nuvem ou `sem_renovacao`) — lidos numa
  // consulta só, o mesmo instante; o interceptor escreve a mensagem por ele (`mensagem-da-licenca.ts`).
  async statusEdge(): Promise<{ ativa: boolean; tipo: string; motivo?: string | null }> {
    try {
      const r: any = await this.db.execute(
        sql`select chave, valor from sync_state where chave in ('lic_ativa', 'lic_motivo')`,
      );
      const rows: any[] = r.rows ?? r ?? [];
      const de = (chave: string) => rows.find((x) => x?.chave === chave)?.valor;
      const v = de('lic_ativa');
      if (v == null) return { ativa: true, tipo: 'edge_sem_status' };
      return v === '1'
        ? { ativa: true, tipo: 'ativa' }
        : { ativa: false, tipo: 'edge_bloqueado', motivo: String(de('lic_motivo') ?? '').trim() || null };
    } catch {
      return { ativa: true, tipo: 'edge_erro' }; // fail-open
    }
  }
}

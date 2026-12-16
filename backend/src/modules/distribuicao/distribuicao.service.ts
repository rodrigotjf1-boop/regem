import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { sql } from 'drizzle-orm';
import { enfileirarComandoEdge } from '../../common/edge-comando';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { gerarSegredoBase32, verificarTotp, otpauthUri } from './totp';
import { assinaturaConfere, mensagemV1, mensagemV2 } from '../../common/update-assinatura';
import { exigirBooleano } from '../../common/exigir';
import { segredoDaDistribuicao } from './segredo-da-distribuicao';
import { inserirAuditoriaDaDistribuicao } from './distribuicao-auditoria';
import { gravarTravaDaEmpresa, liberarMaquinaDaEmpresa } from '../licenca/ativacoes-da-empresa';
import { ID_DA_EMPRESA_DE_AVALIACAO } from '../../common/avaliacao-do-atendente';
import {
  devolverTentativa,
  gastarTempoDeSenha,
  recusaDoConsoleTravado,
  REGUA_DO_CONSOLE,
  reservarTentativa,
  zerarTentativas,
  type VezDaSenha,
} from '../../common/trava-da-senha';

/**
 * O token do CADASTRO do segundo fator (AG0, A22): a senha certa de quem ainda não tem o app autenticador cadastrado abre só
 * isto — `mfa/iniciar` e `mfa/confirmar`, por 5 minutos (o mesmo prazo da etapa do código do RegemCast). Nenhuma outra rota
 * do console o aceita (o `DistribuicaoGuard` só aceita `escopo: 'distribuicao'`, de quem já tem o segundo fator).
 */
export const ESCOPO_DO_CADASTRO_2FA = 'distribuicao_cadastro_2fa';
export const MINUTOS_DO_CADASTRO_2FA = 5;

/* eslint-disable @typescript-eslint/no-explicit-any */

export type PerfilDist = 'diretoria' | 'tecnico' | 'financeiro';
const PERFIS: PerfilDist[] = ['diretoria', 'tecnico', 'financeiro'];

// Lista de uuids (JÁ validados) como literal de array do Postgres, passada como PARÂMETRO.
const listaPg = (ids: string[]) => `{${ids.join(',')}}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Os canais que o Revogar desligou ou o Liberar religou, lidos do registro gravado na mesma instrução. */
const canaisDo = (detalhe: any, chave: string): string[] =>
  Array.isArray(detalhe?.[chave]) ? (detalhe[chave] as unknown[]).map(String).sort() : [];

// Console da distribuição (Fase 1): realm de auth SEPARADO das lojas. Token assinado
// com `escopo: 'distribuicao'` e secret próprio (`segredoDaDistribuicao`: o DIST_JWT_SECRET ou, sem ele, uma chave DERIVADA
// do das lojas — nunca a mesma, ERR-659) — um token de loja nunca passa aqui e vice-versa.
@Injectable()
export class DistribuicaoService {
  private readonly logger = new Logger('Distribuicao');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly jwt: JwtService,
    private readonly auditoria: AuditoriaService,
  ) {}

  private segredo(): string {
    return segredoDaDistribuicao(); // MIS-G-01: nunca a chave das lojas
  }

  async login(email: string, senha: string, codigo?: string, ip?: string) {
    const e = String(email ?? '').trim().toLowerCase();
    const r: any = await this.db.execute(sql`
      select id, nome, email, senha_hash as "senhaHash", perfil, ativo,
             totp_secret as "totpSecret", totp_ativo as "totpAtivo"
      from usuario_distribuicao where lower(email) = ${e} limit 1`);
    const u = (r.rows ?? r)[0];
    // AG0, A22: a trava por CONTA do console — 5 erradas (a senha ou o código do app, no mesmo contador) travam 15 minutos,
    // a régua do console do RegemCast. A vez é reservada antes de conferir (V98). Travada, desligada ou inexistente: a mesma
    // recusa da senha errada, com o mesmo tempo de conferência (a resposta não diz se a conta existe nem se está travada).
    let vez: VezDaSenha | null = null;
    let senhaConfere = false;
    if (u?.ativo && u.senhaHash) {
      vez = await reservarTentativa(this.db, 'console', u.id, REGUA_DO_CONSOLE);
      if (vez.reservou) senhaConfere = await bcrypt.compare(String(senha ?? ''), u.senhaHash);
    }
    if (!vez?.reservou) await gastarTempoDeSenha(senha);
    if (!u || !vez?.reservou || !senhaConfere) {
      // A senha errada de uma conta que existe vai à auditoria da distribuição (a imutável, mig 123); e-mail inventado, não.
      if (u) {
        const detalhe = vez?.reservou
          ? { motivo: 'senha', erradas: vez.erros, travou: vez.travou }
          : vez
            ? { motivo: 'travada', ate: vez.travadaAte ? vez.travadaAte.toISOString() : null }
            : { motivo: 'conta_desligada' };
        await this.auditar(u, 'login_falhou', u.id, detalhe, ip);
      }
      throw new UnauthorizedException('Credenciais inválidas.');
    }
    // O segundo fator é OBRIGATÓRIO (AG0, A22). Sem ele cadastrado, a senha certa não abre o console: devolve só a vez de
    // cadastrá-lo (o token do cadastro). A senha certa não conta como errada (a vez volta), mas também não zera a conta.
    if (!u.totpAtivo) {
      await devolverTentativa(this.db, 'console', u.id, vez);
      return { cadastrarSegundoFator: true, tokenDoCadastro: this.tokenDoCadastro(u.id) };
    }
    if (!codigo) {
      await devolverTentativa(this.db, 'console', u.id, vez);
      return { mfaRequerido: true };
    }
    if (!verificarTotp(u.totpSecret, codigo)) {
      await this.auditar(u, 'login_falhou', u.id, { motivo: 'codigo', erradas: vez.erros, travou: vez.travou }, ip);
      throw new UnauthorizedException('Código de verificação inválido.');
    }
    await zerarTentativas(this.db, 'console', u.id);
    await this.auditar(u, 'login', null, {}, ip);
    return this.sessaoDoConsole(u);
  }

  /** A sessão do console (12 horas), só para quem passou pela senha e pelo segundo fator. */
  private sessaoDoConsole(u: { id: string; nome: string; email: string; perfil: string }) {
    const access_token = this.jwt.sign(
      { sub: u.id, escopo: 'distribuicao', perfil: u.perfil, nome: u.nome },
      { secret: this.segredo(), expiresIn: '12h' },
    );
    return { access_token, usuario: { id: u.id, nome: u.nome, email: u.email, perfil: u.perfil } };
  }

  private tokenDoCadastro(id: string): string {
    return this.jwt.sign({ sub: id, escopo: ESCOPO_DO_CADASTRO_2FA }, { secret: this.segredo(), expiresIn: `${MINUTOS_DO_CADASTRO_2FA}m` });
  }

  /** Quem pode usar o token do cadastro: a conta ativa que AINDA não tem o segundo fator (cadastrado, o token não vale mais). */
  async paraCadastrarSegundoFator(id: string) {
    const r: any = await this.db.execute(sql`
      select id, nome, email, perfil from usuario_distribuicao
      where id = ${id} and ativo = true and totp_ativo = false limit 1`);
    return (r.rows ?? r)[0] ?? null;
  }

  // MFA (F9.5) — inicia o cadastro do 2º fator: gera um segredo (inativo até
  // confirmar) e devolve o otpauth:// para o QR + o segredo p/ digitação manual.
  // AG0, A22: no primeiro acesso, pelo token do cadastro (a senha certa sem o segundo fator); com ele ativo, nada muda ({ ja }).
  async mfaIniciar(distUser: any) {
    const r: any = await this.db.execute(sql`
      select nome, email, totp_secret as "totpSecret", totp_ativo as "totpAtivo"
      from usuario_distribuicao where id = ${distUser.sub} limit 1`);
    const u = (r.rows ?? r)[0];
    if (u?.totpAtivo) return { ja: true };
    const secret = gerarSegredoBase32();
    // Só troca a chave de quem AINDA não tem o segundo fator ativo: a ativação noutra aba no meio nunca é desfeita por aqui.
    const w: any = await this.db.execute(sql`
      update usuario_distribuicao set totp_secret = ${secret}, totp_ativo = false
       where id = ${distUser.sub} and totp_ativo = false returning id`);
    if (!(w.rows ?? w)[0]) return { ja: true };
    return { ja: false, secret, uri: otpauthUri(secret, u?.email || u?.nome || distUser.sub) };
  }

  /**
   * Confirma o código do app autenticador e ATIVA o MFA. AG0, A22: o código conta na trava do console (5 erradas, a senha ou o
   * código, travam 15 minutos); ativa só a chave que acabou de conferir (outra aba que trocou a chave no meio → 409, nada
   * ativado: ninguém fica com o segundo fator de uma chave que o app não tem), com a auditoria na mesma transação (V128). Pelo
   * token do cadastro (o primeiro acesso), a sessão do console abre aqui — senha → cadastrar → código → entrou.
   */
  async mfaConfirmar(distUser: any, codigo: string, ip?: string, peloCadastro = false) {
    const r: any = await this.db.execute(sql`
      select id, nome, email, perfil, totp_secret as "totpSecret", totp_ativo as "totpAtivo"
        from usuario_distribuicao where id = ${distUser.sub} and ativo = true limit 1`);
    const u = (r.rows ?? r)[0];
    if (!u) throw new UnauthorizedException();
    const secret = u.totpSecret;
    if (!secret) throw new BadRequestException('Inicie a configuração do MFA primeiro.');
    const vez = await reservarTentativa(this.db, 'console', u.id, REGUA_DO_CONSOLE);
    if (!vez.reservou) throw recusaDoConsoleTravado(vez.travadaAte);
    if (!verificarTotp(secret, codigo)) {
      await this.auditar(u, 'mfa_codigo_errado', u.id, { erradas: vez.erros, travou: vez.travou, peloCadastro }, ip);
      throw new BadRequestException('Código inválido — confira o app e tente de novo.');
    }
    await this.db.transaction(async (tx) => {
      const at: any = await tx.execute(sql`
        update usuario_distribuicao set totp_ativo = true
         where id = ${u.id} and ativo = true and totp_secret = ${secret} returning id`);
      if (!(at.rows ?? at)[0]) throw new ConflictException('A chave do app mudou enquanto você confirmava: comece o cadastro de novo.');
      if (!u.totpAtivo) await inserirAuditoriaDaDistribuicao(tx, u, 'mfa_ativado', u.id, { peloCadastro }, ip ?? null);
      if (peloCadastro) await inserirAuditoriaDaDistribuicao(tx, u, 'login', null, { segundoFatorCadastrado: true }, ip ?? null);
    });
    await zerarTentativas(this.db, 'console', u.id);
    return peloCadastro ? { ok: true, ...this.sessaoDoConsole(u) } : { ok: true };
  }

  /**
   * Quem o `DistribuicaoGuard` deixa passar — toda rota do console. AG0, A22: só a conta ativa COM o segundo fator ativo; sem
   * ele, nenhuma rota responde (a sessão antiga de quem não o cadastrou deixa de valer: entra de novo e cadastra).
   */
  async porId(id: string) {
    const r: any = await this.db.execute(sql`
      select id, nome, email, perfil, ativo from usuario_distribuicao
      where id = ${id} and ativo = true and totp_ativo = true limit 1`);
    return (r.rows ?? r)[0] ?? null;
  }

  // Cria o PRIMEIRO usuário (diretoria) quando a tabela está vazia. Protegido por
  // DIST_BOOTSTRAP_SECRET (env). Depois, novos usuários saem do próprio console.
  async bootstrap(dto: any, segredo: string) {
    const esperado = (process.env.DIST_BOOTSTRAP_SECRET ?? '').trim();
    if (!esperado || segredo !== esperado) throw new ForbiddenException('Bootstrap não autorizado.');
    const r: any = await this.db.execute(sql`select count(*)::int as n from usuario_distribuicao`);
    if (Number((r.rows ?? r)[0]?.n) > 0) {
      throw new ConflictException('Já existe usuário da distribuição — bootstrap indisponível.');
    }
    return this.criar({ ...dto, perfil: 'diretoria' }, null);
  }

  async criar(dto: any, autor: any | null) {
    const nome = String(dto?.nome ?? '').trim();
    const email = String(dto?.email ?? '').trim().toLowerCase();
    const perfil: PerfilDist = PERFIS.includes(dto?.perfil) ? dto.perfil : 'tecnico';
    const senha = String(dto?.senha ?? '');
    if (nome.length < 2 || !email.includes('@') || senha.length < 8) {
      throw new BadRequestException('Nome, e-mail e senha (mín. 8) são obrigatórios.');
    }
    const ex: any = (await this.db.execute(sql`select id from usuario_distribuicao where lower(email)=${email} limit 1`));
    if ((ex.rows ?? ex)[0]) throw new ConflictException('E-mail já cadastrado.');
    const hash = await bcrypt.hash(senha, 12);
    const r: any = await this.db.execute(sql`
      insert into usuario_distribuicao (nome, email, senha_hash, perfil)
      values (${nome}, ${email}, ${hash}, ${perfil})
      returning id, nome, email, perfil, ativo`);
    const novo = (r.rows ?? r)[0];
    if (autor) await this.auditar(autor, 'criou_usuario', novo.id, { email, perfil });
    return novo;
  }

  async listar() {
    const r: any = await this.db.execute(sql`
      select id, nome, email, perfil, ativo, criado_em as "criadoEm"
      from usuario_distribuicao order by criado_em desc`);
    return r.rows ?? r;
  }

  async listarAuditoria() {
    const r: any = await this.db.execute(sql`
      select usuario_nome as "usuario", perfil, acao, alvo, detalhe, ip, criado_em as "criadoEm"
      from distribuicao_auditoria order by criado_em desc limit 200`);
    return r.rows ?? r;
  }

  // ===== Fase 2: Frota + Telemetria (cross-tenant, visão da distribuição) =====

  // Frota: cada loja (empresa) + o ÚLTIMO heartbeat do edge (versão/estado/online) +
  // status de licença/assinatura + nº de erros de telemetria em aberto.
  async frota() {
    const r: any = await this.db.execute(sql`
      select e.id, e.nome, e.cnpj, e.plano, e.status,
             e.trial_ate as "trialAte", e.assinatura_status as "assinaturaStatus",
             h.versao as "edgeVersao", h.recebido_em as "ultimoHeartbeat",
             h.estado as "edgeEstado", h.clientes, h.disco_livre_mb as "discoLivreMb", h.erro as "edgeErro",
             h.saude, h.unidade_id as "unidadeId",
             -- Trava de instalação (anti-clone, mig 220): estado p/ o cadeado no console.
             av.id as "ativacaoId", av.reauth_ativo as "reauthAtivo", av.reauth_metodo as "reauthMetodo",
             (av.reauth_totp_secret is not null) as "reauthTemTotp",
             -- Último login de QUALQUER pessoa da loja: mostra atividade mesmo em
             -- lojas sem edge (modo nuvem), onde o "último sinal" nunca chega.
             (select max(a.created_at) from audit_log a where a.tenant_id = e.id and a.acao = 'login') as "ultimoLogin",
             (select count(*) from telemetria_evento t where t.tenant_id = e.id and t.resolvido = false)::int as "errosAbertos"
      from empresa e
      left join lateral (
        select * from edge_status hb where hb.tenant_id = e.id order by hb.recebido_em desc limit 1
      ) h on true
      left join lateral (
        select * from ativacao a2 where a2.tenant_id = e.id order by a2.criado_em desc limit 1
      ) av on true
      -- A empresa de avaliação do atendente (Q1) é da distribuição, nunca um cliente: fica fora da lista.
      where e.id <> ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid
      order by e.nome`);
    return r.rows ?? r;
  }

  // F3b — liga/desliga a trava de instalação (anti-clone) de uma loja pelo console de
  // distribuição. É o caminho "pede à distribuição a liberação": desligar a trava (ou o
  // presidente aprovar um move) permite reinstalar o edge em máquina nova sem o 2º fator.
  // 2º fator padrão = e-mail (o app autenticador/TOTP é opt-in — enrola na área da loja).
  // Lateral da frente C, 2ª parte: o MESMO efeito da frota (`ativacao/:id/reauth`) — `gravarTravaDaEmpresa`, todas as ativações
  // da empresa, o app autenticador como método só com o segredo em todas, liga/desliga obrigatório (V15) e a auditoria na
  // transação do efeito (V128). Antes este caminho aceitava 'totp' sem segredo e o corpo vazio desligava a trava.
  async trava(tenantId: string, dto: { ativo?: unknown; metodo?: unknown }, autor: any) {
    const row = await gravarTravaDaEmpresa(this.db, tenantId, dto ?? {}, (tx, r) =>
      inserirAuditoriaDaDistribuicao(tx, autor, r.reauthAtivo ? 'trava_instalacao_ligou' : 'trava_instalacao_desligou', tenantId, {
        metodo: r.reauthMetodo,
        ativacoes: r.ativacoes,
      }),
    );
    return { id: row.id, reauthAtivo: row.reauthAtivo, reauthMetodo: row.reauthMetodo };
  }

  // Anti-clone (licenca.service §3): um fingerprint só pertence a UMA empresa. Ao
  // repor uma máquina numa OUTRA loja (troca de PC, reaproveitar máquina de teste), o
  // self-service bate 403 "equipamento já vinculado a outra empresa". Este é o ESCAPE
  // do distribuidor: desvincula a máquina DESTA loja (device_fingerprint=null) para que
  // ela possa ser (re)vinculada — a esta loja em máquina nova, ou a máquina liberada a
  // outra. Não mexe no sync token; a 1ª instalação seguinte re-vincula o fingerprint.
  // Lateral da frente C, 2ª parte: com um servidor por loja, soltar "a máquina desta loja" soltava as máquinas de TODAS as
  // ativações da empresa (e desligava o anti-clone de todas as lojas). Agora solta só a pedida (`ativacaoId`); sem o pedido,
  // a única vinculada; com mais de uma, 409 dizendo quais (`liberarMaquinaDaEmpresa`). Auditoria na transação (V128).
  async liberarMaquina(tenantId: string, autor: any, dto: Record<string, unknown> = {}) {
    return liberarMaquinaDaEmpresa(this.db, tenantId, dto, (tx, ativacaoId) =>
      inserirAuditoriaDaDistribuicao(tx, autor, 'equipamento_liberado', tenantId, { ativacaoId }),
    );
  }

  // Telemetria cross-tenant (erros das lojas). NOTA LGPD: mensagem/stack são técnicos;
  // uma redação de PII pode entrar num hardening futuro.
  async telemetria() {
    const r: any = await this.db.execute(sql`
      select t.id, t.origem, t.nivel, t.tipo, t.mensagem, t.ocorrencias, t.versao,
             t.stack, t.contexto, t.fingerprint,
             t.primeiro_em as "primeiroEm", t.ultimo_em as "ultimoEm", t.resolvido,
             e.nome as "loja", u.nome as "unidade"
      from telemetria_evento t
      left join empresa e on e.id = t.tenant_id
      left join unidade u on u.id = t.unidade_id
      order by t.resolvido asc, t.ultimo_em desc limit 300`);
    return r.rows ?? r;
  }

  async resolverTelemetria(id: string, autor: any) {
    await this.db.execute(sql`update telemetria_evento set resolvido = true where id = ${id}`);
    await this.auditar(autor, 'resolveu_telemetria', id);
    return { ok: true };
  }

  // ===== Fase 3: Licenças (revogar/liberar/mudar plano) =====
  // Lista as lojas com status de licença + versão do edge (p/ filtros no console).
  async licencas() {
    const r: any = await this.db.execute(sql`
      select e.id, e.nome, e.cnpj, e.plano, e.status, e.trial_ate as "trialAte",
             e.assinatura_status as "assinaturaStatus",
             h.versao as "edgeVersao", h.recebido_em as "ultimoHeartbeat"
      from empresa e
      left join lateral (
        select versao, recebido_em from edge_status hb where hb.tenant_id = e.id order by hb.recebido_em desc limit 1
      ) h on true
      where e.id <> ${ID_DA_EMPRESA_DE_AVALIACAO}::uuid
      order by e.nome`);
    return r.rows ?? r;
  }

  // Revoga: bloqueia a conta (o LicenseInterceptor corta escrita/sync) e DESLIGA as integrações ligadas dela.
  // Decisão do dono (16/11/2026): o bloqueio sozinho não parava as rotinas dos canais, que só olham
  // `integracao.ativo` — a empresa revogada seguia recebendo pedidos que ninguém aceitava (ERR-501).
  // Credencial e configuração ficam; o registro guarda QUAIS foram desligadas (os ids) e o "Liberar" religa essas.
  // Uma instrução só: o bloqueio, o desligamento e o registro entram juntos ou nada entra. Reversível.
  async revogarLicenca(tenantId: string, autor: any) {
    if (!UUID.test(String(tenantId ?? ''))) throw new NotFoundException('Empresa não encontrada.');
    const r: any = await this.db.execute(sql`
      with bloqueada as (
        update empresa set status = 'bloqueado' where id = ${tenantId}::uuid returning id
      ),
      desligadas as (
        update integracao g
           set ativo = false, updated_at = now()
          from bloqueada b
         where g.tenant_id = b.id and g.ativo = true
        returning g.id, g.canal
      ),
      registro as (
        insert into distribuicao_auditoria (usuario_id, usuario_nome, perfil, acao, alvo, detalhe)
        select ${autor?.id ?? autor?.sub ?? null}::uuid, ${autor?.nome ?? null}::text, ${autor?.perfil ?? null}::text,
               'revogou_licenca', b.id::text,
               jsonb_build_object(
                 'integracoes', coalesce((select jsonb_agg(distinct d.canal) from desligadas d), '[]'::jsonb),
                 'integracaoIds', coalesce((select jsonb_agg(d.id) from desligadas d), '[]'::jsonb))
          from bloqueada b
        returning detalhe
      )
      select detalhe from registro`);
    const linha = ((r.rows ?? r) as any[])[0];
    if (!linha) throw new NotFoundException('Empresa não encontrada.');
    return { ok: true, integracoesDesligadas: canaisDo(linha.detalhe, 'integracoes') };
  }

  // Libera/renova: reativa + estende o trial por N dias (a partir do maior entre agora
  // e o fim atual). Serve p/ soltar uma loja bloqueada ou dar mais prazo.
  // Religa as integrações que os DESLIGAMENTOS desde o último "Liberar" desligaram (este "Revogar" e a rotina de
  // inatividade) — todos eles, não só o último: um segundo "Revogar" acha tudo já desligado e grava a lista vazia.
  // Pelos ids guardados e só as que seguem desligadas; a que a loja tinha desligado por conta própria antes fica como
  // está. Registro antigo, sem os ids, não religa nada. Uma instrução só, como o Revogar.
  async liberarLicenca(tenantId: string, dias: number, autor: any) {
    if (!UUID.test(String(tenantId ?? ''))) throw new NotFoundException('Empresa não encontrada.');
    const d = Math.max(1, Math.min(3650, Number(dias) || 30));
    const r: any = await this.db.execute(sql`
      with ultima_liberacao as (
        select max(criado_em) as em from distribuicao_auditoria
         where alvo = ${tenantId}::text and acao = 'liberou_licenca'
      ),
      desligamentos as (
        select a.detalhe
          from distribuicao_auditoria a, ultima_liberacao u
         where a.alvo = ${tenantId}::text
           and a.acao in ('revogou_licenca', 'desligou_por_inatividade')
           and (u.em is null or a.criado_em > u.em)
      ),
      liberada as (
        update empresa
           set status = 'ativo',
               trial_ate = greatest(coalesce(trial_ate, now()), now()) + make_interval(0, 0, 0, ${d}::int)
         where id = ${tenantId}::uuid
        returning id
      ),
      ids as (
        select distinct x.v::uuid as id
          from desligamentos s
         cross join lateral jsonb_array_elements_text(
                case when jsonb_typeof(s.detalhe -> 'integracaoIds') = 'array' then s.detalhe -> 'integracaoIds' else '[]'::jsonb end
              ) as x(v)
      ),
      religadas as (
        update integracao g
           set ativo = true, updated_at = now()
          from ids i, liberada l
         where g.id = i.id and g.tenant_id = l.id and g.ativo = false
        returning g.canal
      ),
      registro as (
        insert into distribuicao_auditoria (usuario_id, usuario_nome, perfil, acao, alvo, detalhe)
        select ${autor?.id ?? autor?.sub ?? null}::uuid, ${autor?.nome ?? null}::text, ${autor?.perfil ?? null}::text,
               'liberou_licenca', l.id::text,
               jsonb_build_object(
                 'dias', ${d}::int,
                 'integracoesReligadas', coalesce((select jsonb_agg(distinct g.canal) from religadas g), '[]'::jsonb))
          from liberada l
        returning detalhe
      )
      select detalhe from registro`);
    const linha = ((r.rows ?? r) as any[])[0];
    if (!linha) throw new NotFoundException('Empresa não encontrada.');
    return { ok: true, integracoesReligadas: canaisDo(linha.detalhe, 'integracoesReligadas') };
  }

  async mudarPlano(tenantId: string, plano: string, autor: any) {
    const permitidos = ['basico', 'balcao', 'completo'];
    if (!permitidos.includes(plano)) throw new BadRequestException('Plano inválido.');
    await this.db.execute(sql`update empresa set plano = ${plano} where id = ${tenantId}`);
    await this.auditar(autor, 'mudou_plano', tenantId, { plano });
    return { ok: true };
  }

  // ===== Fase 4: publicar release + comandos remotos =====

  // Publica um release (o edge lê daqui no update-check em vez da variável do `regem-api` no Dokploy).
  // As duas assinaturas são OBRIGATÓRIAS e conferidas AQUI com a chave pública — o que as lojas
  // vão recusar nunca chega a ser publicado (ERR-046). Geradas OFFLINE com edge/sign-update.mjs:
  //   v1 "versao|sha256|url" (servidores na versão anterior) e
  //   v2 "regem-edge-v2|versao|sha256|url|expiraEm" (com validade).
  // Distribuição escalonada (ERR-051): percentual + lojas piloto; ausente = 100%.
  async publicarRelease(dto: any, autor: any) {
    const versao = String(dto?.versao ?? '').trim();
    const url = String(dto?.url ?? '').trim();
    const sha256 = String(dto?.sha256 ?? '').trim().toLowerCase();
    const notas = dto?.notas ? String(dto.notas).slice(0, 1000) : null;
    const assinatura = String(dto?.assinatura ?? '').trim();
    const assinaturaV2 = String(dto?.assinaturaV2 ?? '').trim();
    const expiraEm = String(dto?.expiraEm ?? '').trim();
    if (!/^\d+\.\d+\.\d+$/.test(versao)) throw new BadRequestException('Versão no formato 1.30.0.');
    if (!/^https:\/\/\S+$/.test(url)) throw new BadRequestException('A URL do pacote tem de ser https.');
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new BadRequestException('SHA-256 inválido (64 caracteres hexadecimais).');
    if (!assinatura || !assinaturaV2 || !expiraEm) {
      throw new BadRequestException(
        'Informe as duas assinaturas e a validade (saída do edge/sign-update.mjs: EDGE_UPDATE_SIG, EDGE_UPDATE_SIG_V2 e EDGE_UPDATE_EXPIRA).',
      );
    }
    const t = Date.parse(expiraEm);
    if (!Number.isFinite(t) || t <= Date.now()) throw new BadRequestException('A validade da assinatura já passou ou é inválida.');
    if (!assinaturaConfere(mensagemV1(versao, sha256, url), assinatura)) {
      throw new BadRequestException('Assinatura (v1) não confere com versão + SHA-256 + URL. Assine de novo com a URL definitiva.');
    }
    if (!assinaturaConfere(mensagemV2(versao, sha256, url, expiraEm), assinaturaV2)) {
      throw new BadRequestException('Assinatura (v2) não confere — cole a validade exatamente como o sign-update.mjs imprimiu.');
    }
    const { percentual, lojasPiloto } = await this.lerDistribuicao(dto, { percentual: 100, lojasPiloto: [] });
    await this.db.execute(sql`
      insert into edge_release (versao, url, sha256, assinatura, assinatura_v2, expira_em, notas,
                                publicado_por, percentual, lojas_piloto)
      values (${versao}, ${url}, ${sha256}, ${assinatura}, ${assinaturaV2}, ${expiraEm}, ${notas},
              ${autor?.nome ?? null}, ${percentual}, ${listaPg(lojasPiloto)}::uuid[])`);
    await this.auditar(autor, 'publicou_release', versao, { url, percentual, lojasPiloto: lojasPiloto.length });
    return { ok: true, versao, percentual };
  }

  // Ajusta a distribuição de um release já publicado: percentual, lojas piloto, pausar,
  // recolher. Campo AUSENTE mantém o valor atual (V16); liga/desliga exige true/false (V15).
  async ajustarRelease(id: string, dto: any, autor: any) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id ?? ''))) throw new BadRequestException('Release inválido.');
    const r: any = await this.db.execute(
      sql`select versao, percentual, lojas_piloto as "lojasPiloto", pausado, recolhido from edge_release where id = ${id}`,
    );
    const atual = (r.rows ?? r)[0];
    if (!atual) throw new NotFoundException('Release não encontrado.');
    const { percentual, lojasPiloto } = await this.lerDistribuicao(dto, {
      percentual: Number(atual.percentual ?? 100),
      lojasPiloto: (atual.lojasPiloto ?? []) as string[],
    });
    const pausado = dto?.pausado === undefined ? !!atual.pausado : exigirBooleano(dto.pausado, 'pausado');
    const recolhido = dto?.recolhido === undefined ? !!atual.recolhido : exigirBooleano(dto.recolhido, 'recolhido');
    await this.db.execute(sql`
      update edge_release
         set percentual = ${percentual}, lojas_piloto = ${listaPg(lojasPiloto)}::uuid[],
             pausado = ${pausado}, recolhido = ${recolhido}, atualizado_em = now()
       where id = ${id}`);
    await this.auditar(autor, 'ajustou_release', atual.versao, { percentual, lojasPiloto: lojasPiloto.length, pausado, recolhido });
    return { ok: true, versao: atual.versao, percentual, pausado, recolhido };
  }

  // percentual 0..100 e lojas piloto (empresas que existem). Ausente = valor de `padrao`.
  private async lerDistribuicao(dto: any, padrao: { percentual: number; lojasPiloto: string[] }) {
    let percentual = padrao.percentual;
    if (dto?.percentual !== undefined && dto?.percentual !== null && dto?.percentual !== '') {
      const p = Number(dto.percentual);
      if (!Number.isInteger(p) || p < 0 || p > 100) throw new BadRequestException('Percentual entre 0 e 100.');
      percentual = p;
    }
    let lojasPiloto = padrao.lojasPiloto;
    if (dto?.lojasPiloto !== undefined) {
      if (!Array.isArray(dto.lojasPiloto)) throw new BadRequestException('lojasPiloto tem de ser uma lista.');
      const ids = [...new Set(dto.lojasPiloto.map((x: any) => String(x).trim()).filter(Boolean))] as string[];
      if (ids.some((x) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x))) {
        throw new BadRequestException('Loja piloto inválida.');
      }
      if (ids.length) {
        const e: any = await this.db.execute(
          sql`select count(*)::int as n from empresa where id = any(${listaPg(ids)}::uuid[])`,
        );
        if (Number((e.rows ?? e)[0]?.n ?? 0) !== ids.length) throw new BadRequestException('Alguma loja piloto não existe.');
      }
      lojasPiloto = ids;
    }
    return { percentual, lojasPiloto };
  }

  // Lista com o estado da distribuição: servidores (ativos nos últimos 2 dias) já em cada versão.
  async releases() {
    try {
      const r: any = await this.db.execute(sql`
        with ativos as (
          select versao from edge_status where recebido_em > now() - interval '2 days'
        )
        select rl.id, rl.versao, rl.url, rl.sha256, rl.notas, rl.publicado_por as "publicadoPor",
               rl.publicado_em as "publicadoEm", rl.percentual, rl.lojas_piloto as "lojasPiloto",
               rl.pausado, rl.recolhido, rl.expira_em as "expiraEm",
               (rl.assinatura is not null) as assinada, (rl.assinatura_v2 is not null) as "assinadaV2",
               (select count(*)::int from ativos a where a.versao = rl.versao) as "servidoresNaVersao",
               (select count(*)::int from ativos) as "servidoresAtivos"
          from edge_release rl order by rl.publicado_em desc limit 30`);
      return r.rows ?? r;
    } catch (e: any) {
      if (e?.code !== '42703' && e?.cause?.code !== '42703') throw e;
      // Migration 270 ainda não aplicada: lista no formato antigo.
      const r: any = await this.db.execute(sql`
        select versao, url, sha256, notas, publicado_por as "publicadoPor", publicado_em as "publicadoEm",
               (assinatura is not null) as assinada
        from edge_release order by publicado_em desc limit 30`);
      return r.rows ?? r;
    }
  }

  // Enfileira um comando remoto p/ o edge de uma loja (o daemon busca e executa).
  async comandoRemoto(tenantId: string, comando: string, autor: any) {
    if (!['rollback', 'reprocessar'].includes(comando)) throw new BadRequestException('Comando inválido.');
    // Uma linha por servidor local da empresa (mig 269): numa rede com duas lojas, antes só o
    // primeiro servidor que buscava recebia o rollback.
    await enfileirarComandoEdge(this.db, tenantId, comando, { solicitadoPor: autor?.nome ?? null });
    await this.auditar(autor, `comando_${comando}`, tenantId);
    return { ok: true };
  }

  // ===== Pedidos de integração (loja pede → distribuição conecta no portal) =====
  // A loja salva o token (ex.: Anota Aí); vira um "pedido de integração" no config
  // da integração. A distribuição finaliza a conexão no Portal de Integração do canal.
  // Lista integrações para a distribuição gerenciar: as que têm pedido formal
  // (pendente/conectado/…) E as que já estão ATIVAS por fora (ex.: iFood conectado
  // direto) — senão uma integração no ar ficaria invisível aqui. Status derivado:
  // usa o do pedido; na falta, 'conectado' se ativa. O front filtra por loja/canal/status.
  async pedidosIntegracao() {
    const statusExpr = sql`coalesce(i.config->'pedidoIntegracao'->>'status', case when i.ativo then 'conectado' else null end)`;
    const r: any = await this.db.execute(sql`
      select i.id as "integracaoId", i.tenant_id as "tenantId", i.canal, i.token,
             i.ativo, i.merchant_id as "merchantId",
             e.nome as loja, e.cnpj,
             ${statusExpr} as status,
             i.config->'pedidoIntegracao'->>'solicitadoEm' as "solicitadoEm",
             i.config->'pedidoIntegracao'->>'conectadoPor' as "conectadoPor",
             i.config->'pedidoIntegracao'->>'conectadoEm' as "conectadoEm"
      from integracao i join empresa e on e.id = i.tenant_id
      where i.config ? 'pedidoIntegracao'
         or (i.ativo = true and i.canal not in ('n8n', 'mercadopago', 'pagseguro'))
      order by (${statusExpr} = 'pendente') desc,
               i.config->'pedidoIntegracao'->>'solicitadoEm' desc nulls last
      limit 500`);
    return r.rows ?? r;
  }

  // Marca o pedido como conectado / recusado / removido. Para o iFood, ao conectar,
  // a distribuição informa o `merchantId` (obtido no portal após o cliente autorizar)
  // — gravamos na integração e ativamos (ativo=true) p/ o poller começar. "removido"
  // confirma a desativação (o cliente pediu remoção; ativo=false).
  async resolverPedidoIntegracao(
    integracaoId: string,
    acao: 'conectado' | 'recusado' | 'removido',
    autor: any,
    dados?: { merchantId?: string },
  ) {
    const status = acao === 'recusado' ? 'recusado' : acao === 'removido' ? 'removido' : 'conectado';
    await this.db.execute(sql`
      update integracao set config = jsonb_set(
        jsonb_set(
          jsonb_set(config, '{pedidoIntegracao,status}', ${JSON.stringify(status)}::jsonb),
          '{pedidoIntegracao,conectadoPor}', to_jsonb(${autor?.nome ?? null}::text)
        ),
        '{pedidoIntegracao,conectadoEm}', to_jsonb(now()::text)
      ), updated_at = now()
      where id = ${integracaoId} and config ? 'pedidoIntegracao'`);
    const merchant = dados?.merchantId?.trim();
    if (acao === 'conectado' && merchant) {
      await this.db.execute(
        sql`update integracao set merchant_id = ${merchant}, ativo = true, updated_at = now() where id = ${integracaoId}`,
      );
    }
    if (acao === 'removido') {
      await this.db.execute(
        sql`update integracao set ativo = false, updated_at = now() where id = ${integracaoId}`,
      );
    }
    await this.auditar(autor, `integracao_${status}`, integracaoId);
    return { ok: true };
  }

  // ===== F9 — Sessão de SUPORTE (impersonação escopada e auditada) =====
  private static readonly SUPORTE_TTL_MIN = 30;

  // Inicia uma sessão de suporte numa loja: valida consentimento, cria a sessão,
  // AUDITA NA LOJA (trilha imutável que o presidente vê) e emite um token de suporte
  // curto assinado com o SECRET DA LOJA (JwtAuthGuard aceita), cat='suporte'.
  async iniciarSuporte(distUser: any, tenantId: string, motivo?: string, ip?: string) {
    if (!tenantId) throw new BadRequestException('Informe a loja.');
    const empRes: any = await this.db.execute(sql`
      select id, nome, status, suporte_bloqueado as "bloq" from empresa where id = ${tenantId} limit 1`);
    const loja = (empRes.rows ?? empRes)[0];
    if (!loja) throw new BadRequestException('Loja não encontrada.');
    if (loja.bloq) throw new ForbiddenException('Esta loja bloqueou o acesso de suporte.');

    const ins: any = await this.db.execute(sql`
      insert into suporte_sessao (tenant_id, tecnico_id, tecnico_nome, motivo, ip, expira_em)
      values (${tenantId}, ${distUser.sub}, ${distUser.nome ?? null}, ${motivo ?? null}, ${ip ?? null},
              now() + make_interval(mins => ${DistribuicaoService.SUPORTE_TTL_MIN}))
      returning id, expira_em as "expiraEm"`);
    const sessao = (ins.rows ?? ins)[0];

    // Auditoria NA LOJA (hash-chain, actor_tipo='suporte') + na distribuição.
    await this.auditoria.registrar({
      tenantId,
      atorId: distUser.sub,
      atorPerfil: distUser.perfil,
      atorTipo: 'suporte',
      tipo: 'acessos',
      acao: 'suporte_iniciado',
      origem: 'suporte',
      detalhe: { tecnico: distUser.nome, motivo: motivo ?? null, sessao: sessao.id },
    });
    await this.auditar(distUser, 'suporte_iniciado', tenantId, { sessao: sessao.id, motivo }, ip);

    const token = this.jwt.sign(
      { sub: `sup:${distUser.sub}`, tenant: tenantId, cat: 'suporte', sessao: sessao.id, impBy: distUser.sub, nome: distUser.nome ?? 'Suporte' },
      { secret: process.env.JWT_SECRET || '', expiresIn: `${DistribuicaoService.SUPORTE_TTL_MIN}m` },
    );
    return { token, sessaoId: sessao.id, expiraEm: sessao.expiraEm, loja: { id: loja.id, nome: loja.nome } };
  }

  // Encerra a sessão (técnico saiu / expirou / loja revogou).
  async encerrarSuporte(distUser: any, sessaoId: string, por = 'tecnico') {
    const r: any = await this.db.execute(sql`
      update suporte_sessao set encerrada_em = now(), encerrada_por = ${por}
      where id = ${sessaoId} and encerrada_em is null returning tenant_id as "tenantId"`);
    const row = (r.rows ?? r)[0];
    if (row) {
      await this.auditoria.registrar({
        tenantId: row.tenantId, atorId: distUser?.sub, atorPerfil: distUser?.perfil, atorTipo: 'suporte',
        tipo: 'acessos', acao: 'suporte_encerrado', origem: 'suporte', detalhe: { sessao: sessaoId, por },
      }).catch(() => undefined);
    }
    return { ok: true };
  }

  // Auditoria imutável (append-only). Nunca deve quebrar a ação principal.
  async auditar(autor: any, acao: string, alvo?: string | null, detalhe: any = {}, ip?: string) {
    try {
      await inserirAuditoriaDaDistribuicao(this.db, autor, acao, alvo, detalhe, ip);
    } catch (e: any) {
      // Best-effort onde a ação já valeu e não pode ser desfeita (o desligamento de quem perdeu o celular): a falha fica no
      // log com quem e o quê (MIS-G-06), nunca calada. A ação que pode esperar audita na transação dela.
      this.logger.error(`auditoria da distribuição não gravou "${acao}" (alvo ${alvo ?? '-'}, por ${autor?.id ?? autor?.sub ?? '?'}) — ${e?.message ?? e}`);
    }
  }
}

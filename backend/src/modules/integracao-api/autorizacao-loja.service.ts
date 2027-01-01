import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { sql, SQL } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { AuthUser } from '../../auth/auth-user';
import { exigirBooleano } from '../../common/exigir';
import {
  AUTORIZACAO_LOJA,
  CLIENTES_INTEGRACAO,
  DESCRICAO_CLIENTE,
  EscopoIntegracao,
  ROTULO_ESCOPO,
  ehClienteIntegracao,
  validarEscopos,
} from './escopos';
import {
  ClienteAutorizacao,
  VALIDADE_CODIGO_MIN,
  clienteAutorizacao,
  desafioValido,
  estadoValido,
  formatoCodigoAutorizacao,
  gerarCodigoAutorizacao,
  hashCodigoAutorizacao,
  redirectPermitido,
  segredoConfere,
  urlDeVolta,
  verificadorConfere,
} from './autorizacao-loja';
import { gerarTokenIntegracao } from './token-integracao';
import { credencialAntigaDesligada } from '../../common/retirada-credencial';
import { ESCOPO_DAS_SUGESTOES } from '../../common/sugestoes-de-fora';
import { fecharSemAcessoSemFalhar } from '../mister/de-fora/banco';
import { Autorizador, IntegracaoTokenService } from './integracao-token.service';

/** A troca da página de 01/10 (o token colado por loja) com a credencial antiga desligada (P-4). */
export const TROCA_DE_01_10_RETIRADA =
  'A troca do código pelo token colado foi retirada. Conecte pela autorização por clique do DMS ID (Padrão DMS §3).';
import type { IntegracaoCtxData } from './integracao-token.guard';
import { POLITICA_LIGACAO } from '../../dms/integracao-dms';
import { PERMISSAO_NA_TELA } from './autorizacao-clique.regras';
import { ehClienteDeParceiro, FRASES_DO_PARCEIRO } from './parceiros.regras';
import { ProblemaException } from './problema';
import { ESCOPO_DO_RESUMO } from './marketing-resumo.regras';
import { ESCOPO_DO_PEDIDO_DE_PLANO } from './marketing-pedido-plano.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Quantas linhas revogadas de cada aplicativo a tela mostra (as mais recentes). */
const REVOGADOS_NA_TELA = 5;
/**
 * As permissões OPCIONAIS que a loja tira de um acesso sem desligá-lo ("Parar de receber", D-PC-48). Cada uma tem a recusa
 * própria na rota de entrada (`RECUSA_PROPRIA_DO_ESCOPO`) — o aplicativo sabe que a loja tirou, não que a credencial entortou.
 * A próxima opcional entra aqui e lá (o teste confere as duas listas).
 */
export const PERMISSOES_QUE_A_LOJA_TIRA = ['marketing.resumo.enviar', 'marketing.plano.atender', 'mister.propostas.enviar'] as const;

type PedidoValido = { cliente: ClienteAutorizacao; redirectUri: string; state: string; desafio: string };

/**
 * Autorização PELA LOJA (trilha C, C1b — mig 303, só nuvem): a página "Autorizar o Liame", a
 * troca do código pelos tokens das lojas e a tela "Aplicativos conectados" (ver e revogar).
 *
 * Só o presidente autoriza e revoga, e isso é conferido no cadastro de HOJE (não no que o login
 * guardou). O código vale 10 minutos e uma tentativa de troca; o token da loja só nasce na troca.
 * Nem o código, nem o token, nem o segredo de cliente vão para log, erro ou auditoria.
 */
@Injectable()
export class AutorizacaoLojaService {
  private readonly log = new Logger('AutorizacaoLoja');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
    private readonly tokens: IntegracaoTokenService,
  ) {}

  private async rows(q: SQL, executor: any = this.db): Promise<any[]> {
    const r: any = await executor.execute(q);
    return r.rows ?? r;
  }

  private lista(ids: string[]): SQL {
    return sql.join(
      ids.map((i) => sql`${i}::uuid`),
      sql`, `,
    );
  }

  // ───────────────────────────── a página de autorização ─────────────────────────────

  /**
   * Confere o que o cliente mandou na URL. Qualquer falha vira o MESMO 400 para a tela (que
   * mostra "este pedido não vale" e NÃO devolve a pessoa a endereço nenhum); o motivo fica no log.
   */
  private conferirPedido(p: any): PedidoValido {
    const recusar = (motivo: string): never => {
      this.log.warn(`pedido de autorização recusado: ${motivo}`);
      throw new BadRequestException('Este pedido de autorização não vale: o link chegou incompleto ou venceu.');
    };
    const cliente = clienteAutorizacao(p?.cliente);
    if (!cliente) return recusar('cliente desconhecido');
    if (!redirectPermitido(cliente, p?.redirect_uri)) {
      return recusar(`endereço de volta fora da lista do ${cliente.rotulo}`);
    }
    if (!estadoValido(p?.state)) return recusar('state ausente ou fora do formato');
    if (p?.code_challenge_method !== 'S256' || !desafioValido(p?.code_challenge)) {
      return recusar('PKCE ausente ou diferente de S256');
    }
    if (!cliente.segredo) {
      this.log.warn(`autorização do ${cliente.rotulo} pedida sem o segredo de cliente configurado no ambiente`);
      throw new ServiceUnavailableException(
        `A autorização do ${cliente.rotulo} ainda não está disponível. Tente de novo mais tarde.`,
      );
    }
    return { cliente, redirectUri: p.redirect_uri, state: p.state, desafio: p.code_challenge };
  }

  /** Quem está logado, lido do cadastro de hoje. O técnico do suporte não é colaborador: `null`. */
  private async quemAutoriza(user: AuthUser): Promise<Autorizador | null> {
    if (user.categoria === 'suporte' || !UUID.test(String(user.colaboradorId))) return null;
    return this.tokens.autorizador(user.tenantId, user.colaboradorId);
  }

  /**
   * `GET /integracao-autorizacao/pedido`: o que a página mostra. Quem não é presidente recebe
   * só a recusa (sem lojas nem escopos) e o endereço para voltar ao cliente sem autorizar.
   */
  async pedido(user: AuthUser, q: any) {
    const p = this.conferirPedido(q);
    const cfg = AUTORIZACAO_LOJA[p.cliente.chave];
    const [emp] = await this.rows(sql`
      select nome from empresa where id = ${user.tenantId}::uuid and deleted_at is null`);
    if (!emp) throw new NotFoundException('Empresa não encontrada.');
    const quem = await this.quemAutoriza(user);
    const base = {
      cliente: { chave: p.cliente.chave, rotulo: p.cliente.rotulo, descricao: cfg.descricao, site: cfg.site },
      empresa: emp.nome as string,
      cancelarUrl: urlDeVolta(p.redirectUri, { error: 'access_denied', state: p.state }),
    };
    if (!quem?.presidente) {
      return {
        situacao: 'nao_presidente' as const,
        ...base,
        quem: { nome: quem?.nome ?? user.nome ?? null, nivel: user.categoria },
      };
    }
    const lojas = await this.rows(sql`
      select u.id, u.nome, u.tipo,
             (select max(t.criado_em) from integracao_token_loja t
               where t.tenant_id = u.tenant_id and t.unidade_id = u.id and t.cliente = ${p.cliente.chave}
                 and t.revogado_em is null and (t.expira_em is null or t.expira_em > now())) as "conectadaDesde"
        from unidade u
       where u.tenant_id = ${user.tenantId}::uuid and u.deleted_at is null
       order by (u.tipo = 'matriz') desc, u.nome`);
    return {
      situacao: 'ok' as const,
      ...base,
      quem: { nome: quem.nome, verFinanceiro: quem.verFinanceiro },
      lojas,
      sempre: cfg.sempre.map((e) => ({ chave: e, rotulo: ROTULO_ESCOPO[e] })),
      opcionais: cfg.opcionais.map((o) => {
        const disponivel = !o.financeiro || quem.verFinanceiro;
        return {
          campo: o.campo,
          chave: o.escopo,
          rotulo: ROTULO_ESCOPO[o.escopo],
          padrao: o.padrao && disponivel,
          disponivel,
        };
      }),
    };
  }

  private lojasDoCorpo(v: unknown): string[] {
    if (!Array.isArray(v) || !v.length) throw new BadRequestException('Marque ao menos uma loja.');
    if (v.length > 200) throw new BadRequestException('Lojas demais numa autorização só (até 200).');
    const ids = [...new Set(v.map((i) => String(i).toLowerCase()))];
    if (ids.some((i) => !UUID.test(i))) throw new BadRequestException('Loja inválida.');
    return ids;
  }

  /**
   * `POST /integracao-autorizacao`: o presidente autoriza. Grava o código (só o hash) com as
   * lojas e os escopos e devolve o endereço para onde a página leva a pessoa — o do cliente,
   * com `code` e `state`.
   */
  async autorizar(user: AuthUser, dto: any) {
    const p = this.conferirPedido(dto);
    const cfg = AUTORIZACAO_LOJA[p.cliente.chave];
    const quem = await this.quemAutoriza(user);
    if (!quem?.presidente) {
      throw new ForbiddenException('Só o presidente da empresa autoriza outra ferramenta a ler as vendas.');
    }
    const ids = this.lojasDoCorpo(dto?.lojas);
    const lojas = await this.rows(sql`
      select u.id, u.nome from unidade u
       where u.tenant_id = ${user.tenantId}::uuid and u.deleted_at is null and u.id in (${this.lista(ids)})
       order by u.nome`);
    if (lojas.length !== ids.length) throw new BadRequestException('Loja não encontrada nesta empresa.');

    const pedidos: EscopoIntegracao[] = [...cfg.sempre];
    for (const o of cfg.opcionais) {
      // Liga/desliga obrigatório (V15): campo ausente não vira "não" nem "sim" calado.
      if (!exigirBooleano(dto?.[o.campo], o.campo)) continue;
      if (o.financeiro && !quem.verFinanceiro) {
        throw new BadRequestException(
          `Seu perfil não tem "Ver valores em R$": ${ROTULO_ESCOPO[o.escopo].toLowerCase()} não pode ser liberado.`,
        );
      }
      pedidos.push(o.escopo);
    }
    const escopos = validarEscopos(pedidos);

    // Códigos vencidos há mais de um dia saem aqui (não há job para isso). Nunca derruba a autorização. A linha com
    // texto é a prova da autorização por clique (mig 336): fica.
    await this.db
      .execute(sql`delete from integracao_autorizacao where expira_em < now() - interval '1 day' and texto is null`)
      .catch((e: any) => this.log.warn(`limpeza dos códigos vencidos falhou: ${e?.message ?? e}`));

    const gerado = gerarCodigoAutorizacao();
    const [nova] = await this.rows(sql`
      insert into integracao_autorizacao
        (tenant_id, cliente, codigo_hash, desafio, redirect_uri, lojas, escopos, autorizado_por,
         autorizado_por_nome, expira_em)
      values (${user.tenantId}::uuid, ${p.cliente.chave}, ${gerado.hash}, ${p.desafio}, ${p.redirectUri},
              ${`{${ids.join(',')}}`}::uuid[], ${`{${escopos.join(',')}}`}::text[], ${quem.id}::uuid, ${quem.nome},
              now() + make_interval(mins => ${VALIDADE_CODIGO_MIN}))
      returning id`);

    await this.auditoria.registrar({
      tenantId: user.tenantId,
      atorId: quem.id,
      atorPerfil: user.categoria,
      tipo: 'integracao',
      acao: 'integracao.autorizacao_concedida',
      origem: 'web',
      entidadeTipo: 'integracao_autorizacao',
      entidadeId: nova.id,
      detalhe: { cliente: p.cliente.chave, lojas: lojas.map((l) => l.nome), escopos, autorizadoPor: quem.nome },
    });

    return { redirect: urlDeVolta(p.redirectUri, { code: gerado.codigo, state: p.state }) };
  }

  // ───────────────────────────── a troca do código (entre servidores) ─────────────────────────────

  /**
   * `POST /integracao/autorizacao/token`: o servidor do cliente troca o código pelos tokens.
   * Confere o segredo de cliente, GASTA o código (uma instrução: de duas trocas ao mesmo tempo
   * só uma leva; a tentativa que falha depois disso também gasta), confere o endereço de volta
   * e o PKCE, e que quem autorizou continua presidente. Aí, numa transação, revoga o token que
   * a loja já tinha com este cliente e cria o novo. Resposta: `{ lojas: [{ …loja, token }] }`.
   */
  async trocar(body: any) {
    // Desligado pela distribuição (P-4): a página de 01/10 não entrega mais token colado.
    if (credencialAntigaDesligada()) throw new ProblemaException(404, 'nao-encontrado', TROCA_DE_01_10_RETIRADA);
    const cliente = clienteAutorizacao(body?.client_id);
    if (!cliente || !segredoConfere(cliente, body?.client_secret)) {
      throw new ProblemaException(401, 'cliente-invalido', 'Cliente ou segredo de cliente inválido.');
    }
    const recusar = (motivo: string): never => {
      this.log.warn(`troca do código recusada (${cliente.chave}): ${motivo}`);
      throw new ProblemaException(400, 'autorizacao-invalida', 'Código de autorização inválido, vencido ou já usado.');
    };
    if (!formatoCodigoAutorizacao(body?.code)) return recusar('código fora do formato');
    const hash = hashCodigoAutorizacao(body.code);

    // Só o código DESTA página (a de 01/10, sem texto guardado). O da autorização por clique (mig 336, `texto` preenchido)
    // tem a troca dele, com o token do DMS ID e o `autorizacao_id` que a revogação por reutilização usa: aqui ele é
    // recusado SEM ser gasto — na mesma instrução — e segue valendo para a troca certa (avaliação de segurança de
    // 16/11/2026, A-04: a troca antiga gastava o código do clique e emitia um token sem esse vínculo).
    const [a] = await this.rows(sql`
      update integracao_autorizacao set usado_em = now()
       where codigo_hash = ${hash} and cliente = ${cliente.chave} and usado_em is null and expira_em > now()
         and texto is null
       returning id, tenant_id, lojas, escopos, autorizado_por, desafio, redirect_uri`);
    if (!a) {
      const [v] = await this.rows(sql`
        select usado_em is not null as usado, expira_em <= now() as vencido, texto is not null as do_clique
          from integracao_autorizacao where codigo_hash = ${hash}`);
      return recusar(
        !v ? 'código desconhecido' : v.do_clique ? 'código da autorização por clique na troca de 01/10' : v.usado ? 'código já usado' : v.vencido ? 'código vencido' : 'código de outro cliente',
      );
    }
    if (body?.redirect_uri !== a.redirect_uri) return recusar('endereço de volta diferente do da autorização');
    if (!verificadorConfere(body?.code_verifier, a.desafio)) return recusar('o verificador do PKCE não confere');

    const tenantId = a.tenant_id as string;
    const escopos = validarEscopos(a.escopos);
    const quem = await this.tokens.autorizador(tenantId, a.autorizado_por);
    if (!quem?.presidente) return recusar('quem autorizou deixou de ser presidente');
    if (escopos.includes('custos.ler') && !quem.verFinanceiro) {
      return recusar('quem autorizou perdeu "Ver valores em R$"');
    }
    const ids = a.lojas as string[];
    const lojas = await this.rows(sql`
      select u.id, u.nome from unidade u join empresa e on e.id = u.tenant_id
       where u.tenant_id = ${tenantId}::uuid and u.deleted_at is null and e.deleted_at is null
         and u.id in (${this.lista(ids)})
       order by (u.tipo = 'matriz') desc, u.nome`);
    if (lojas.length !== ids.length) return recusar('loja apagada depois da autorização');

    const novos = lojas.map((l) => ({ loja: l as { id: string; nome: string }, ...gerarTokenIntegracao() }));
    const evidencia = `autorizado pelo presidente na página de autorização (${a.id})`;
    const { antigos, inseridos } = await this.db.transaction(async (tx: any) => {
      // A loja que já estava conectada (o piloto, pela distribuição; ou uma autorização anterior)
      // troca de token: o antigo para de valer na mesma transação em que o novo nasce.
      const antigos = await this.rows(
        sql`
        update integracao_token_loja
           set revogado_em = now(), revogado_por = ${`autorizacao:${quem.nome}`},
               motivo_revogacao = 'trocado por uma autorização nova'
         where tenant_id = ${tenantId}::uuid and cliente = ${cliente.chave} and revogado_em is null
           and unidade_id in (${this.lista(ids)})
         returning id, unidade_id, prefixo`,
        tx,
      );
      const inseridos = await this.rows(
        sql`
        insert into integracao_token_loja
          (tenant_id, unidade_id, cliente, prefixo, token_hash, escopos, autorizado_por,
           autorizado_por_nome, autorizado_via, evidencia)
        values ${sql.join(
          novos.map(
            (n) =>
              sql`(${tenantId}::uuid, ${n.loja.id}::uuid, ${cliente.chave}, ${n.prefixo}, ${n.hash},
                   ${`{${escopos.join(',')}}`}::text[], ${quem.id}::uuid, ${quem.nome}, 'autorizacao_loja', ${evidencia})`,
          ),
          sql`, `,
        )}
        returning id, unidade_id`,
        tx,
      );
      return { antigos, inseridos };
    });

    const idDoToken = new Map(inseridos.map((t: any) => [t.unidade_id as string, t.id as string]));
    for (const n of novos) {
      await this.auditoria.registrar({
        tenantId,
        unidadeId: n.loja.id,
        atorId: quem.id,
        atorPerfil: 'presidente',
        tipo: 'integracao',
        acao: 'integracao.token_emitido',
        origem: 'integracao',
        entidadeTipo: 'integracao_token',
        entidadeId: idDoToken.get(n.loja.id),
        detalhe: { cliente: cliente.chave, prefixo: n.prefixo, escopos, loja: n.loja.nome, autorizadoPor: quem.nome, via: 'autorizacao_loja' },
      });
    }
    for (const t of antigos) {
      await this.auditoria.registrar({
        tenantId,
        unidadeId: t.unidade_id,
        atorId: quem.id,
        atorPerfil: 'presidente',
        tipo: 'integracao',
        acao: 'integracao.token_revogado',
        origem: 'integracao',
        entidadeTipo: 'integracao_token',
        entidadeId: t.id,
        detalhe: { cliente: cliente.chave, prefixo: t.prefixo, por: 'autorizacao', motivo: 'trocado por uma autorização nova' },
      });
    }

    const saida: any[] = [];
    for (const n of novos) {
      const ctx: IntegracaoCtxData = {
        tokenId: idDoToken.get(n.loja.id) as string,
        tenantId,
        unidadeId: n.loja.id,
        abrangencia: 'loja',
        lojaUnica: lojas.length === 1,
        escopos,
        cliente: cliente.chave,
        autorizadoPor: quem.id,
        prefixo: n.prefixo,
      };
      saida.push({ ...(await this.tokens.dadosDaLoja(ctx)), token: n.token });
    }
    return { lojas: saida };
  }

  // ───────────────────────────── Aplicativos conectados ─────────────────────────────

  /** Quem revogou, para a tela: nunca o texto cru (que leva o nome de quem é da distribuição). */
  private porQuem(revogadoPor: string | null): { tipo: string; nome: string | null } | null {
    if (!revogadoPor) return null;
    const [tipo, ...resto] = revogadoPor.split(':');
    const nome = resto.join(':') || null;
    if (tipo === 'loja') return { tipo: 'loja', nome };
    if (tipo === 'autorizacao') return { tipo: 'troca', nome };
    if (tipo === 'integracao') return { tipo: 'aplicativo', nome: null };
    return { tipo: 'distribuicao', nome: null };
  }

  /**
   * `GET /aplicativos-conectados`: as ferramentas que leem dados da empresa, por aplicativo. Os
   * acessos ativos e os últimos revogados; sem prefixo do token, sem IP, sem nada da distribuição
   * além de "foi ela que emitiu".
   */
  async aplicativos(user: AuthUser) {
    const linhas = await this.rows(sql`
      select t.id, t.cliente, t.unidade_id as "lojaId", u.nome as "lojaNome", t.escopos,
             t.autorizado_por_nome as "autorizadoPor", t.autorizado_via as via, t.criado_em as "criadoEm",
             t.ultimo_uso_em as "ultimoUsoEm", t.revogado_em as "revogadoEm", t.revogado_por,
             a.id as "autorizacaoId", a.criado_em as "autorizadoEm", a.autorizado_por_nome as "autorizadoNoClique",
             a.texto_versao as "textoVersao", a.texto, a.conta_que_pede as "contaQuePede", a.outra_empresa as "outraEmpresa",
             (lg.id is not null and lg.revogado_em is null
               and coalesce(lg.ultimo_uso_em, lg.criado_em) <= now() - make_interval(days => ${POLITICA_LIGACAO.suspensaoParadaDias}))
               as "semUso"
        from integracao_token_loja t
        left join unidade u on u.id = t.unidade_id
        left join integracao_autorizacao a on a.id = t.autorizacao_id and a.texto is not null
        left join integracao_ligacao lg on lg.id = t.id and lg.tenant_id = t.tenant_id
       where t.tenant_id = ${user.tenantId}::uuid
       order by (t.revogado_em is null) desc, t.revogado_em desc nulls first,
                (u.tipo = 'matriz') desc nulls last, u.nome, t.criado_em desc
       limit 500`);
    // O aplicativo de PARCEIRO (R1b): o nome e a empresa saem do texto que o presidente leu (a prova do clique, de onde
    // todo acesso de parceiro vem), nunca da lista do hub (que some com o hub fora ou o aplicativo retirado).
    // A prova MAIS RECENTE de cada parceiro (o nome e a empresa podem ter mudado de uma autorização para outra).
    const doParceiro = new Map<string, { rotulo: string; empresa: string | null; cnpj: string | null; em: number }>();
    for (const l of linhas) {
      const app = ehClienteDeParceiro(l.cliente) ? l.texto?.aplicativo : null;
      if (!app?.nome) continue;
      const em = l.autorizadoEm ? new Date(l.autorizadoEm).getTime() : 0;
      if ((doParceiro.get(l.cliente)?.em ?? -1) >= em) continue;
      doParceiro.set(l.cliente, { rotulo: String(app.nome), empresa: app.empresa ? String(app.empresa) : null, cnpj: app.cnpj ? String(app.cnpj) : null, em });
    }
    const rotuloDe = (cliente: string) => doParceiro.get(cliente)?.rotulo ?? CLIENTES_INTEGRACAO[cliente]?.rotulo ?? (ehClienteDeParceiro(cliente) ? 'Aplicativo de parceiro' : cliente);
    const historicos = await this.historicos(user.tenantId, linhas, rotuloDe);
    const enviados = await this.ultimosResumos(user.tenantId, linhas);
    const porCliente = new Map<string, any[]>();
    for (const l of linhas) {
      const lista = porCliente.get(l.cliente) ?? [];
      porCliente.set(l.cliente, lista);
      const ativo = !l.revogadoEm;
      if (!ativo && lista.filter((x) => !x.ativo).length >= REVOGADOS_NA_TELA) continue;
      lista.push({
        id: l.id,
        ativo,
        // A ligação de parceiro parada há 90 dias (Padrão §3): a porta responde 403 até a loja autorizar de novo.
        ...(ativo && ehClienteDeParceiro(l.cliente) && l.semUso ? { suspenso: true } : {}),
        lojaId: l.lojaId ?? null,
        lojaNome: l.lojaNome ?? null,
        escopos: l.escopos ?? [],
        autorizadoPor: l.autorizadoPor,
        // A autorização por clique (Hub DMS, F3, parte C) guarda o texto que o presidente viu: aparece em "Detalhes".
        via: l.autorizacaoId ? 'clique' : l.via === 'autorizacao_loja' ? 'loja' : 'distribuicao',
        criadoEm: l.criadoEm,
        ultimoUsoEm: l.ultimoUsoEm ?? null,
        revogadoEm: l.revogadoEm ?? null,
        revogadoPor: this.porQuem(l.revogado_por ?? null),
        autorizacao: l.autorizacaoId
          ? {
              em: l.autorizadoEm,
              por: l.autorizadoNoClique,
              versao: l.textoVersao,
              texto: l.texto,
              contaQuePede: l.contaQuePede ?? null,
              outraEmpresa: Boolean(l.outraEmpresa),
            }
          : null,
        historico: historicos.get(l.id) ?? [],
        // PC11c (P49, "Envia ao Regem"): o acesso ativo com o resumo do marketing liberado — o último de cada tipo (null = ainda
        // não chegou; `lido: false` = não deu para ler agora, nunca "nenhum").
        // P55 (mig 603): o acesso ativo com os pedidos de plano pelo Mister liberados — a linha "Pedidos de plano pelo Mister"
        // do mesmo bloco, com o "Parar de receber" dela.
        // mig 671: os avisos ao Mister liberados (Orzuni, GoGeM, RegeMBoard e RegemCast), com o "Parar de receber" deles.
        ...(ativo && ((l.escopos ?? []) as string[]).some((e) => e === ESCOPO_DO_RESUMO || e === ESCOPO_DO_PEDIDO_DE_PLANO || e === ESCOPO_DAS_SUGESTOES)
          ? {
              envia: {
                ...(((l.escopos ?? []) as string[]).includes(ESCOPO_DO_RESUMO)
                  ? { resumo: enviados ? (enviados.get(`${l.lojaId ?? ''}|${l.cliente}`) ?? { lido: true, dia: null, semana: null }) : { lido: false, dia: null, semana: null } }
                  : {}),
                ...(((l.escopos ?? []) as string[]).includes(ESCOPO_DO_PEDIDO_DE_PLANO) ? { pedidosDePlano: true } : {}),
                ...(((l.escopos ?? []) as string[]).includes(ESCOPO_DAS_SUGESTOES) ? { sugestoes: true } : {}),
              },
            }
          : {}),
      });
    }
    return {
      aplicativos: [...porCliente.entries()].map(([cliente, acessos]) => {
        const parceiro = ehClienteDeParceiro(cliente) ? (doParceiro.get(cliente) ?? { rotulo: rotuloDe(cliente), empresa: null, cnpj: null }) : null;
        return {
          cliente,
          rotulo: rotuloDe(cliente),
          descricao: parceiro ? (parceiro.empresa ? `Aplicativo da ${parceiro.empresa}, verificada pela DMS` : null) : (DESCRICAO_CLIENTE[cliente] ?? null),
          abrangencia: CLIENTES_INTEGRACAO[cliente]?.abrangencia ?? 'loja',
          // o suspenso (parceiro parado há 90 dias) não lê nada: não conta como ativo
          ativos: acessos.filter((a) => a.ativo && !a.suspenso).length,
          acessos,
          // O parceiro: a classe (o selo da página) e as frases do que ele recebe (sem os textos do Liame da página).
          ...(parceiro
            ? {
                classe: 'parceiro' as const,
                frases: Object.fromEntries(
                  [...new Set(acessos.flatMap((x: any) => x.escopos as string[]))].map((id) => {
                    const f = FRASES_DO_PARCEIRO[id as EscopoIntegracao] ?? PERMISSAO_NA_TELA[id as EscopoIntegracao];
                    return [id, { rotulo: f?.rotulo ?? ROTULO_ESCOPO[id as EscopoIntegracao] ?? id, texto: f?.frase ?? '' }];
                  }),
                ),
              }
            : {}),
        };
      }),
    };
  }

  /**
   * PC11c: o resumo do marketing mais novo de cada tipo, por loja e aplicativo (uma consulta para a lista inteira; o índice
   * `ix_marketing_resumo_loja`). Sem a tabela (a 541) ou com erro: null — a tela diz "não li", nunca "não chegou" (V37).
   */
  private async ultimosResumos(tenantId: string, linhas: any[]): Promise<Map<string, { lido: true; dia: string | null; semana: string | null }> | null> {
    const lojas = [...new Set(linhas.filter((l) => !l.revogadoEm && l.lojaId && ((l.escopos ?? []) as string[]).includes(ESCOPO_DO_RESUMO)).map((l) => String(l.lojaId)))];
    const fora = new Map<string, { lido: true; dia: string | null; semana: string | null }>();
    if (!lojas.length) return fora;
    const iso = (col: string) => sql.raw(`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);
    try {
      for (const r of await this.rows(sql`
        select x.u, x.cliente, ${iso('x.dia')} as dia, ${iso('x.semana')} as semana
          from (select unidade_id::text as u, cliente,
                       max(gerado_em) filter (where tipo = 'dia') as dia, max(gerado_em) filter (where tipo = 'semana') as semana
                  from marketing_resumo
                 where tenant_id = ${tenantId}::uuid and unidade_id in (${this.lista(lojas)}) and tipo in ('dia', 'semana')
                 group by 1, 2) x`))
        fora.set(`${r.u}|${r.cliente}`, { lido: true, dia: r.dia ?? null, semana: r.semana ?? null });
      return fora;
    } catch (e: any) {
      this.log.warn(`o último resumo do marketing não foi lido: ${e?.code ?? ''} ${e?.message ?? e}`);
      return null;
    }
  }

  /**
   * O histórico de cada acesso, da auditoria (uma consulta para a lista inteira): quem autorizou, quando a ligação foi
   * entregue, trocada ou desligada, e por quem. Frases para o presidente, nunca o detalhe cru.
   */
  private async historicos(
    tenantId: string,
    linhas: any[],
    rotuloDe: (cliente: string) => string = (c) => CLIENTES_INTEGRACAO[c]?.rotulo ?? 'aplicativo',
  ): Promise<Map<string, { em: string; texto: string }[]>> {
    const porAcesso = new Map<string, { em: string; texto: string }[]>();
    const doAcesso = new Map<string, string[]>(); // id na auditoria → acessos
    for (const l of linhas) {
      for (const id of [l.id, l.autorizacaoId].filter(Boolean) as string[]) doAcesso.set(id, [...(doAcesso.get(id) ?? []), l.id]);
    }
    if (!doAcesso.size) return porAcesso;
    let eventos: any[] = [];
    try {
      eventos = await this.rows(sql`
        select entidade_id, acao, detalhe, created_at from audit_log
         where tenant_id = ${tenantId}::uuid and entidade_id in (${this.lista([...doAcesso.keys()])})
           and acao in ('integracao.autorizacao_concedida', 'integracao.token_emitido', 'integracao.ligacao_criada',
                        'integracao.ligacao_girada', 'integracao.token_revogado', 'integracao.ligacao_revogada',
                        'integracao.permissao_retirada')
         order by created_at
         limit 2000`);
    } catch (e: any) {
      this.log.warn(`histórico dos aplicativos conectados não lido: ${e?.message ?? e}`);
      return porAcesso;
    }
    for (const ev of eventos) {
      const texto = this.fraseDoHistorico(ev.acao, ev.detalhe ?? {}, rotuloDe);
      if (!texto) continue;
      for (const acesso of doAcesso.get(ev.entidade_id) ?? []) {
        const lista = porAcesso.get(acesso) ?? [];
        lista.push({ em: new Date(ev.created_at).toISOString(), texto });
        porAcesso.set(acesso, lista.slice(-20));
      }
    }
    return porAcesso;
  }

  private fraseDoHistorico(acao: string, d: any, rotuloDe: (cliente: string) => string): string | null {
    const app = CLIENTES_INTEGRACAO[d.cliente]?.rotulo ?? (ehClienteDeParceiro(d.cliente) ? rotuloDe(d.cliente) : 'aplicativo');
    switch (acao) {
      case 'integracao.autorizacao_concedida':
        return d.textoVersao
          ? `${d.autorizadoPor ?? 'O presidente'} autorizou com a senha (texto versão ${d.textoVersao}).`
          : `${d.autorizadoPor ?? 'O presidente'} autorizou na página de autorização.`;
      case 'integracao.token_emitido':
        return d.via === 'autorizacao_loja' ? 'Acesso entregue pela autorização da loja.' : 'Acesso emitido pela distribuição.';
      case 'integracao.ligacao_criada':
        return `A ligação foi entregue ao ${app}.`;
      case 'integracao.ligacao_girada':
        return 'A ligação ganhou um segredo novo.';
      case 'integracao.ligacao_revogada':
        return d.motivo === 'codigo_reutilizado' ? 'Desligado: o código de autorização foi usado duas vezes.' : 'Ligação desligada.';
      case 'integracao.token_revogado':
        if (d.por === 'loja') return `Revogado por ${d.quem ?? 'um presidente'}.`;
        if (d.por === 'autorizacao') return 'Trocado por uma autorização nova.';
        if (d.por === 'integracao') return `Desligado pelo próprio ${app}.`;
        return 'Revogado pela distribuição.';
      case 'integracao.permissao_retirada':
        return `${d.quem ?? 'Um presidente'} tirou a permissão "${ROTULO_ESCOPO[d.permissao as EscopoIntegracao] ?? d.permissao}"; o resto do acesso continua.`;
      default:
        return null;
    }
  }

  private async auditarRevogacao(user: AuthUser, t: any) {
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      unidadeId: t.unidade_id ?? null,
      atorId: UUID.test(String(user.colaboradorId)) ? user.colaboradorId : undefined,
      atorPerfil: user.categoria,
      tipo: 'integracao',
      acao: 'integracao.token_revogado',
      origem: 'web',
      entidadeTipo: 'integracao_token',
      entidadeId: t.id,
      detalhe: { cliente: t.cliente, prefixo: t.prefixo, por: 'loja', quem: user.nome ?? null },
    });
  }

  /** `POST /aplicativos-conectados/:id/revogar`: o presidente desliga um acesso. Idempotente. */
  async revogar(user: AuthUser, id: unknown) {
    if (typeof id !== 'string' || !UUID.test(id)) throw new BadRequestException('Acesso inválido.');
    const [feito] = await this.rows(sql`
      update integracao_token_loja
         set revogado_em = now(), revogado_por = ${`loja:${user.nome ?? 'presidente'}`},
             motivo_revogacao = 'revogado pela loja em Aplicativos conectados'
       where id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid and revogado_em is null
       returning id, unidade_id, cliente, prefixo, revogado_em`);
    if (!feito) {
      const [ja] = await this.rows(sql`
        select revogado_em from integracao_token_loja where id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid`);
      if (!ja) throw new NotFoundException('Acesso não encontrado.');
      return { ok: true, jaRevogado: true, revogadoEm: ja.revogado_em };
    }
    await this.auditarRevogacao(user, feito);
    await fecharSemAcessoSemFalhar(this.db, user.tenantId, this.log);
    return { ok: true, jaRevogado: false, revogadoEm: feito.revogado_em };
  }

  /**
   * `POST /aplicativos-conectados/:id/parar-de-receber` (PC11c, D-PC-48): tira UMA permissão opcional do acesso, sem desligá-lo —
   * as outras ficam e o aplicativo segue lendo. O resumo do marketing e os pedidos de plano (`PERMISSOES_QUE_A_LOJA_TIRA`). Uma gravação
   * condicional (V98): só tira se o acesso está vivo, tem a permissão e fica com outra. A rota de entrada recusa com o código
   * próprio (`permissao-retirada`) na chamada seguinte — o guard lê o acesso a cada chamada, sem cache. Auditado.
   *  • já sem a permissão → `jaRetirada` (idempotente); o acesso revogado → 409; a única permissão do acesso → 409 ("Revogar");
   *  • o corpo só com `permissao` (V158): campo a mais ou outra permissão → 400 antes de gravar.
   */
  async pararDeReceber(user: AuthUser, id: unknown, dto: unknown) {
    if (typeof id !== 'string' || !UUID.test(id)) throw new BadRequestException('Acesso inválido.');
    const corpo = dto && typeof dto === 'object' && !Array.isArray(dto) ? (dto as Record<string, unknown>) : null;
    const sobra = corpo ? Object.keys(corpo).filter((k) => k !== 'permissao') : [];
    if (!corpo || sobra.length) throw new BadRequestException(`Mande só a permissão a tirar${sobra.length ? ` (veio também: ${sobra.slice(0, 5).join(', ')})` : ''}.`);
    const permissao = corpo.permissao;
    if (typeof permissao !== 'string' || !(PERMISSOES_QUE_A_LOJA_TIRA as readonly string[]).includes(permissao)) {
      throw new BadRequestException('Esta permissão não se tira sozinha: para parar o aplicativo inteiro, use "Revogar".');
    }
    const [feito] = await this.rows(sql`
      update integracao_token_loja set escopos = array_remove(escopos, ${permissao}::text)
       where id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid and revogado_em is null
         and ${permissao}::text = any(escopos) and cardinality(escopos) > 1
       returning id, unidade_id, cliente, prefixo, escopos`);
    if (!feito) {
      const [ja] = await this.rows(sql`
        select revogado_em, escopos from integracao_token_loja where id = ${id}::uuid and tenant_id = ${user.tenantId}::uuid`);
      if (!ja) throw new NotFoundException('Acesso não encontrado.');
      if (ja.revogado_em) throw new ConflictException('Este acesso já foi revogado: não há o que tirar.');
      if (!((ja.escopos ?? []) as string[]).includes(permissao)) return { ok: true, jaRetirada: true, escopos: ja.escopos ?? [] };
      throw new ConflictException('Esta é a única permissão do acesso: para parar, use "Revogar".');
    }
    await this.auditoria.registrar({
      tenantId: user.tenantId,
      unidadeId: feito.unidade_id ?? null,
      atorId: UUID.test(String(user.colaboradorId)) ? user.colaboradorId : undefined,
      atorPerfil: user.categoria,
      tipo: 'integracao',
      acao: 'integracao.permissao_retirada',
      origem: 'web',
      entidadeTipo: 'integracao_token',
      entidadeId: feito.id,
      detalhe: { cliente: feito.cliente, prefixo: feito.prefixo, permissao, por: 'loja', quem: user.nome ?? null },
    });
    // O que este aplicativo já tinha mandado ao Mister fecha agora, sem esperar a rotina.
    if (permissao === ESCOPO_DAS_SUGESTOES) await fecharSemAcessoSemFalhar(this.db, user.tenantId, this.log);
    return { ok: true, jaRetirada: false, escopos: feito.escopos ?? [] };
  }

  /** `POST /aplicativos-conectados/revogar-todos`: desliga todos os acessos de um aplicativo. */
  async revogarTodos(user: AuthUser, cliente: unknown) {
    // O aplicativo de parceiro também (R1b): o `cliente` dele tem a forma `parceiro_` + 24 hex; o filtro pela empresa de
    // quem pede segue abaixo — nunca revoga acesso de outra empresa.
    if (!ehClienteIntegracao(cliente) && !ehClienteDeParceiro(cliente)) throw new BadRequestException('Aplicativo desconhecido.');
    const feitos = await this.rows(sql`
      update integracao_token_loja
         set revogado_em = now(), revogado_por = ${`loja:${user.nome ?? 'presidente'}`},
             motivo_revogacao = 'revogado pela loja em Aplicativos conectados'
       where tenant_id = ${user.tenantId}::uuid and cliente = ${cliente} and revogado_em is null
       returning id, unidade_id, cliente, prefixo`);
    for (const t of feitos) await this.auditarRevogacao(user, t);
    if (feitos.length) await fecharSemAcessoSemFalhar(this.db, user.tenantId, this.log);
    return { ok: true, revogados: feitos.length };
  }
}

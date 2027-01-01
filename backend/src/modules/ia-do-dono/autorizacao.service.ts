import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO } from '../../common/data';
import { DRIZZLE, type DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { acessoDaPessoa, alcanceDaLigacao, type Alcance } from './acesso';
import { comoAEmpresa, conflito, daPorta, desafioDe, ehSegredo, exigirAberta, iguais, lerCorpo, linhas, marcaDe, naAuditoria, naVezDaIa, proibido, recusa, segredoNovo, semOsDados } from './comum';
import { CLIENTES, codigoDoEndereco, emissor, ESCOPO, iaDoCliente } from './enderecos';
import { NOME_DA_IA, situacaoDaLigacao, veOnde, type Assunto, type Ia } from './ligacao.contas';
import { CAMPOS_DA_LIGACAO, comoLigacao, encerrarAcessos, type Ligacao } from './ligacoes.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A AUTORIZAÇÃO DA PORTA (fase VI3): OAuth 2.1 como a especificação do MCP pede, com cliente público (sem segredo) e PKCE.
//
//   1. A pessoa cola o endereço da ligação na IA dela. A IA lê os metadados e abre a página do Regem.
//   2. A dona da ligação, já dentro do Regem, vê qual IA pede e o que ela vai poder ler, e autoriza. Sai um código.
//   3. A IA troca o código por um acesso (1 hora) e uma renovação, provando com o PKCE que foi ela quem pediu.
//
// Tudo é comparado INTEIRO: o cliente, o endereço de volta, o recurso e o desafio. O código vale uma vez, por 5 minutos, e se gasta na primeira
// apresentação, também na que não confere. Usado duas vezes, alguém mais o tem: os acessos caem e a ligação para. A renovação também vale uma
// vez, e a repetida derruba os acessos que nasceram com ela. O banco guarda só a impressão de cada um.

export const CODIGO_VALE_MINUTOS = 5;
export const ACESSO_VALE_SEGUNDOS = 3600;
/** Sem uso por este tempo, a pessoa autoriza de novo. O fim da ligação é conferido a cada consulta, à parte disto. */
export const RENOVACAO_VALE_DIAS = 30;

const CAMPOS_DO_PEDIDO = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'resource', 'scope', 'state'] as const;
const DESAFIO = /^[A-Za-z0-9_-]{43}$/;
const VERIFICADOR = /^[A-Za-z0-9._~-]{43,128}$/;
const NAO_VALE = 'Este pedido não vale. Abra a ligação de novo na sua IA.';

/** A recusa da troca, no formato da RFC 6749. O texto não diz qual parte não conferiu. */
export class RecusaDaTroca extends Error {
  constructor(readonly erro: 'invalid_request' | 'invalid_client' | 'invalid_grant' | 'invalid_target' | 'invalid_scope' | 'unsupported_grant_type', readonly descricao: string) {
    super(erro);
  }
}
const NAO_CONFERE = 'O código ou a renovação não vale. Ligue de novo na sua IA.';

export interface AcessoEmitido { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string }
type Pedido = { ligacao: Ligacao; alcance: Alcance; ia: Ia; desafio: string; state: string | null };

@Injectable()
export class AutorizacaoDaIaService {
  private readonly logger = new Logger('IaDoDono');

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  // ── a página de autorizar (com a sessão da pessoa) ──

  /** O que a página mostra antes de a pessoa responder: qual IA pede, para onde ela volta e o que vai poder ler. */
  async mostrar(u: AuthUser, dto: unknown): Promise<{ ia: Ia; nome: string; volta: string; assuntos: Assunto[]; onde: string; ate: string }> {
    const p = await this.lerPedido(u, dto, []);
    return { ia: p.ia, nome: NOME_DA_IA[p.ia], volta: new URL(CLIENTES[p.ia].volta).hostname, assuntos: p.alcance.assuntos, onde: veOnde(p.ligacao.unidadeId ? p.alcance.lojas[0].nome : null, p.alcance.lojas.map((l) => l.nome)), ate: p.ligacao.ate };
  }

  /**
   * A resposta da pessoa. Devolve o endereço para onde a página leva: o da lista, com o código ou com o "não". O pedido que não confere nunca
   * vira endereço: a página mostra a recusa e fica no Regem.
   */
  async responder(u: AuthUser, dto: unknown): Promise<{ irPara: string }> {
    const p = await this.lerPedido(u, dto, ['resposta']);
    const resposta = (dto as any)?.resposta;
    if (resposta !== 'autorizar' && resposta !== 'nao') throw recusa('Escolha se autoriza ou não.', 'RESPOSTA_INVALIDA');
    const volta = new URL(CLIENTES[p.ia].volta);
    if (resposta === 'nao') {
      volta.searchParams.set('error', 'access_denied');
    } else {
      const codigo = segredoNovo();
      await naVezDaIa(this.db, u.tenantId, async (tx) => {
        const [viva] = linhas(await tx.execute(sql`select id from ia_dono_ligacao where id = ${p.ligacao.id}::uuid and tenant_id = ${u.tenantId}::uuid and desligada_em is null for update`));
        if (!viva) throw conflito(NAO_VALE, 'PEDIDO_NAO_VALE');
        // Um código aberto por ligação: o de antes, que ninguém trocou, deixa de valer.
        await tx.execute(sql`update ia_dono_codigo set vence_em = least(vence_em, clock_timestamp()) where ligacao_id = ${p.ligacao.id}::uuid and usado_em is null`);
        await tx.execute(sql`
          insert into ia_dono_codigo (tenant_id, ligacao_id, marca, desafio, volta, vence_em)
          values (${u.tenantId}::uuid, ${p.ligacao.id}::uuid, ${marcaDe(codigo)}, ${p.desafio}, ${CLIENTES[p.ia].volta}, clock_timestamp() + make_interval(mins => ${CODIGO_VALE_MINUTOS}))`);
        await this.auditoria.registrarNaTransacao(tx, naAuditoria(u, 'autorizada', { ia: p.ia }, p.ligacao.id, p.ligacao.unidadeId));
      });
      volta.searchParams.set('code', codigo);
    }
    if (p.state !== null) volta.searchParams.set('state', p.state);
    volta.searchParams.set('iss', emissor());
    return { irPara: volta.toString() };
  }

  private async lerPedido(u: AuthUser, dto: unknown, alem: readonly string[]): Promise<Pedido> {
    exigirAberta();
    const c = lerCorpo(dto, [...CAMPOS_DO_PEDIDO, ...alem]);
    // Cada um é um texto: o parâmetro repetido no endereço chega como lista, e não vale.
    for (const k of CAMPOS_DO_PEDIDO) if (c[k] !== undefined && c[k] !== null && (typeof c[k] !== 'string' || c[k].length > 2000)) throw recusa(NAO_VALE, 'PEDIDO_NAO_VALE');
    const ia = iaDoCliente(c.client_id), codigo = codigoDoEndereco(c.resource);
    const confere =
      c.response_type === 'code' && c.code_challenge_method === 'S256' && typeof c.code_challenge === 'string' && DESAFIO.test(c.code_challenge) && (c.scope === undefined || c.scope === null || String(c.scope).trim() === '' || c.scope === ESCOPO);
    if (!ia || !codigo || !confere || c.redirect_uri !== CLIENTES[ia].volta) throw recusa(NAO_VALE, 'PEDIDO_NAO_VALE');

    const [l] = linhas(await this.db.execute(sql`select ${CAMPOS_DA_LIGACAO} from ia_dono_ligacao l where l.marca = ${marcaDe(codigo)} and l.tenant_id = ${u.tenantId}::uuid`));
    const ligacao = l ? comoLigacao(l) : null;
    // A de outra empresa, a que não existe, a desligada e a de outra IA respondem igual.
    if (!ligacao || ligacao.desligadaPorque || ligacao.ia !== ia) throw recusa(NAO_VALE, 'PEDIDO_NAO_VALE');
    // Só a dona dela autoriza: a conta aberta no Regem é a prova de quem é.
    if (ligacao.colaboradorId !== u.colaboradorId) throw proibido('Esta ligação é de outra pessoa. Quem autoriza é ela, com a conta dela.', 'LIGACAO_DE_OUTRA_PESSOA');
    const alcance = alcanceDaLigacao(ligacao, await acessoDaPessoa(this.db, u.tenantId, u.colaboradorId));
    if (!alcance) throw proibido('O seu acesso mudou, e esta ligação não vale mais. Fale com o presidente.', 'SEM_ACESSO');
    const situacao = situacaoDaLigacao({ parou: !!ligacao.parouPor, ate: ligacao.ate }, hojeISO());
    if (situacao === 'parada') throw conflito('Esta ligação está parada. O presidente religa em Configurações › Aplicativos conectados.', 'LIGACAO_PARADA');
    if (situacao === 'vencida') throw conflito('Esta ligação venceu. O presidente renova em Configurações › Aplicativos conectados.', 'LIGACAO_VENCIDA');
    return { ligacao, alcance, ia, desafio: c.code_challenge, state: typeof c.state === 'string' ? c.state : null };
  }

  // ── a troca (sem sessão: quem chama é o servidor da IA) ──

  async trocar(corpo: Record<string, unknown>): Promise<AcessoEmitido> {
    exigirAberta();
    // RFC 6749 §3.2: parâmetro repetido é pedido inválido. Ele chega como lista, e objeto também não vale.
    for (const v of Object.values(corpo)) if (typeof v !== 'string' || v.length > 2000) throw new RecusaDaTroca('invalid_request', 'Pedido inválido.');
    const c = corpo as Record<string, string>;
    if (c.grant_type !== 'authorization_code' && c.grant_type !== 'refresh_token') throw new RecusaDaTroca(c.grant_type ? 'unsupported_grant_type' : 'invalid_request', 'Pedido inválido.');
    const ia = iaDoCliente(c.client_id);
    if (!ia) throw new RecusaDaTroca('invalid_client', 'Esta IA não está na lista.');
    if (c.scope !== undefined && c.scope.trim() !== '' && c.scope !== ESCOPO) throw new RecusaDaTroca('invalid_scope', 'Só existe a permissão de consultar.');
    return c.grant_type === 'authorization_code' ? this.pelaPrimeiraVez(ia, c) : this.deNovo(ia, c);
  }

  private async pelaPrimeiraVez(ia: Ia, c: Record<string, string>): Promise<AcessoEmitido> {
    if (!c.code || !c.redirect_uri || !c.code_verifier) throw new RecusaDaTroca('invalid_request', 'Falta uma parte do pedido.');
    if (!c.resource) throw new RecusaDaTroca('invalid_target', 'Falta dizer para qual endereço é o acesso.');
    if (!ehSegredo(c.code)) throw new RecusaDaTroca('invalid_grant', NAO_CONFERE);
    const marca = marcaDe(c.code);
    const [onde] = linhas(await this.db.execute(sql`select tenant_id::text as "tenantId", ligacao_id::text as "ligacaoId" from ia_dono_codigo where marca = ${marca}`));
    if (!onde) throw new RecusaDaTroca('invalid_grant', NAO_CONFERE);

    const r = await comoAEmpresa(onde.tenantId, () =>
      naVezDaIa(this.db, onde.tenantId, async (tx): Promise<AcessoEmitido | 'repetido' | 'recusado' | 'alvo'> => {
        const [linha] = linhas(await tx.execute(sql`select ${CAMPOS_DA_LIGACAO} from ia_dono_ligacao l where l.id = ${onde.ligacaoId}::uuid for update`));
        const l = comoLigacao(linha);
        // Gasto na primeira apresentação, confira ou não o resto: quem tenta adivinhar não ganha a segunda chance.
        const [codigo] = linhas(
          await tx.execute(sql`
            update ia_dono_codigo set usado_em = clock_timestamp() where marca = ${marca} and usado_em is null
            returning desafio, volta, vence_em > clock_timestamp() as vale`),
        );
        if (!codigo) {
          if (!l.desligadaPorque) await this.pararPeloCodigo(tx, l);
          return 'repetido';
        }
        const alvo = codigoDoEndereco(c.resource);
        if (!alvo || marcaDe(alvo) !== l.marca) return 'alvo';
        const provou = VERIFICADOR.test(c.code_verifier) && iguais(desafioDe(c.code_verifier), codigo.desafio);
        if (!codigo.vale || !provou || l.ia !== ia || c.redirect_uri !== codigo.volta || !(await this.podeEntrar(tx, l))) return 'recusado';
        // A ligação é de uma IA só: quem entra de novo fica no lugar de quem estava.
        await tx.execute(sql`update ia_dono_token set encerrado_em = clock_timestamp() where ligacao_id = ${l.id}::uuid and encerrado_em is null`);
        await tx.execute(sql`update ia_dono_ligacao set entrou_em = clock_timestamp(), updated_at = clock_timestamp() where id = ${l.id}::uuid`);
        return this.emitir(tx, l, randomUUID());
      }),
    );
    if (r === 'repetido') this.logger.warn(`porta da IA: um código foi usado duas vezes; a ligação ${onde.ligacaoId} parou`);
    if (r === 'alvo') throw new RecusaDaTroca('invalid_target', 'O acesso é para outro endereço.');
    if (typeof r === 'string') throw new RecusaDaTroca('invalid_grant', NAO_CONFERE);
    return r;
  }

  private async deNovo(ia: Ia, c: Record<string, string>): Promise<AcessoEmitido> {
    if (!c.refresh_token) throw new RecusaDaTroca('invalid_request', 'Falta uma parte do pedido.');
    if (!ehSegredo(c.refresh_token)) throw new RecusaDaTroca('invalid_grant', NAO_CONFERE);
    const marca = marcaDe(c.refresh_token);
    const [onde] = linhas(await this.db.execute(sql`select tenant_id::text as "tenantId", ligacao_id::text as "ligacaoId" from ia_dono_token where marca_renova = ${marca}`));
    if (!onde) throw new RecusaDaTroca('invalid_grant', NAO_CONFERE);

    const r = await comoAEmpresa(onde.tenantId, () =>
      naVezDaIa(this.db, onde.tenantId, async (tx): Promise<AcessoEmitido | 'repetida' | 'recusada' | 'alvo'> => {
        const [linha] = linhas(await tx.execute(sql`select ${CAMPOS_DA_LIGACAO} from ia_dono_ligacao l where l.id = ${onde.ligacaoId}::uuid for update`));
        const l = comoLigacao(linha);
        const [t] = linhas(
          await tx.execute(sql`
            select id::text as id, familia::text as familia, trocado_em is not null as trocado, encerrado_em is null as aberto, renova_ate > clock_timestamp() as vale
              from ia_dono_token where marca_renova = ${marca} for update`),
        );
        if (t.trocado && t.aberto) {
          await tx.execute(sql`update ia_dono_token set encerrado_em = clock_timestamp() where familia = ${t.familia}::uuid and encerrado_em is null`);
          return 'repetida';
        }
        if (!t.aberto || !t.vale || l.ia !== ia) return 'recusada';
        if (c.resource !== undefined) {
          const alvo = codigoDoEndereco(c.resource);
          if (!alvo || marcaDe(alvo) !== l.marca) return 'alvo';
        }
        if (!(await this.podeEntrar(tx, l))) return 'recusada';
        await tx.execute(sql`update ia_dono_token set trocado_em = clock_timestamp() where id = ${t.id}::uuid`);
        return this.emitir(tx, l, t.familia);
      }),
    );
    if (r === 'repetida') this.logger.warn(`porta da IA: uma renovação foi usada duas vezes; os acessos da ligação ${onde.ligacaoId} caíram`);
    if (r === 'alvo') throw new RecusaDaTroca('invalid_target', 'O acesso é para outro endereço.');
    if (typeof r === 'string') throw new RecusaDaTroca('invalid_grant', NAO_CONFERE);
    return r;
  }

  /** A parada e a vencida trocam o acesso (não leem nada com ele): religada ou renovada, a pessoa não precisa ligar a IA de novo. */
  private async podeEntrar(tx: any, l: Ligacao): Promise<boolean> {
    return !l.desligadaPorque && l.parouPor !== 'codigo' && !!alcanceDaLigacao(l, await acessoDaPessoa(tx, l.tenantId, l.colaboradorId));
  }

  private async emitir(tx: any, l: Ligacao, familia: string): Promise<AcessoEmitido> {
    const acesso = segredoNovo(), renovacao = segredoNovo();
    await tx.execute(sql`
      insert into ia_dono_token (tenant_id, ligacao_id, familia, marca, vence_em, marca_renova, renova_ate)
      values (${l.tenantId}::uuid, ${l.id}::uuid, ${familia}::uuid, ${marcaDe(acesso)}, clock_timestamp() + make_interval(secs => ${ACESSO_VALE_SEGUNDOS}),
              ${marcaDe(renovacao)}, clock_timestamp() + make_interval(days => ${RENOVACAO_VALE_DIAS}))`);
    return { access_token: acesso, token_type: 'Bearer', expires_in: ACESSO_VALE_SEGUNDOS, refresh_token: renovacao, scope: ESCOPO };
  }

  private async pararPeloCodigo(tx: any, l: Ligacao): Promise<void> {
    await encerrarAcessos(tx, l.id);
    await tx.execute(sql`update ia_dono_ligacao set parou_em = clock_timestamp(), parou_por = 'codigo', parou_com = null, parou_limite = null, versao = versao + 1, updated_at = clock_timestamp() where id = ${l.id}::uuid and parou_por is distinct from 'codigo'`);
    await this.auditoria.registrarNaTransacao(tx, daPorta(l.tenantId, 'parou', { ia: l.ia, porque: 'codigo' }, l.id, l.unidadeId));
  }

  // ── a entrada na porta ──

  /**
   * De quem é este acesso, apresentado neste endereço? Nulo é sempre a mesma recusa. O acesso de outra ligação, o encerrado e o vencido não entram;
   * `suspeito` diz de qual ligação era o acesso usado no lugar errado, para o registro dela.
   */
  async entrar(codigo: unknown, acesso: unknown): Promise<{ ligacao: Ligacao | null; suspeito: Ligacao | null }> {
    const nada = { ligacao: null, suspeito: null };
    if (!ehSegredo(codigo) || !ehSegredo(acesso)) return nada;
    try {
      const [l] = linhas(
        await this.db.execute(sql`
          select ${CAMPOS_DA_LIGACAO}, t.vence_em > clock_timestamp() as vale, t.encerrado_em is null as aberto
            from ia_dono_token t join ia_dono_ligacao l on l.id = t.ligacao_id and l.tenant_id = t.tenant_id where t.marca = ${marcaDe(acesso)}`),
      );
      if (!l) return nada;
      const ligacao = comoLigacao(l), daqui = iguais(ligacao.marca, marcaDe(codigo));
      if (daqui && l.vale && l.aberto && !ligacao.desligadaPorque) return { ligacao, suspeito: null };
      // O acesso que só venceu é o dia a dia (a IA renova): fica no log do servidor. Os outros vão ao registro da ligação.
      if (daqui && l.aberto && !ligacao.desligadaPorque) {
        this.logger.log(`porta da IA: acesso vencido na ligação ${ligacao.id}`);
        return nada;
      }
      return { ligacao: null, suspeito: ligacao };
    } catch (e) {
      this.logger.error(`porta da IA: não consegui conferir um acesso: ${semOsDados(e)}`);
      throw e;
    }
  }
}

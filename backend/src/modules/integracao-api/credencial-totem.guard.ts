import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { ehServidorLocal } from '../../common/modo';
import { TerceiroIndisponivelException } from '../../common/errors/terceiro-indisponivel';
import { anunciarRetiradaNaResposta, credencialAntigaDesligada, CREDENCIAL_RETIRADA } from '../../common/retirada-credencial';
import {
  bearerDe,
  contarChamadaIntegracao,
  esquecerTokenIntegracao,
  registrarTokenIntegracaoValidado,
} from '../../common/integracao-limite';
import { EquipamentoService } from '../equipamento/equipamento.service';
import { equipamentoDoGogem } from '../gogem/credencial-gogem';
import { SyncTokenGuard, type SyncCtxData } from '../sync/sync-token.guard';
import { ErroPermissaoFaltando, ErroTokenDmsId } from '../../dms/integracao-dms';
import { DmsIdService, type TokenDmsIdDoRegem } from './dms-id.service';
import { EscopoIntegracao } from './escopos';
import { ESCOPOS_KEY, ipDe, type IntegracaoCtxData } from './integracao-token.guard';
import { CABECALHO_LIGACAO_NO_NODE, LIGACAO_INVALIDA, ligacaoDoCabecalho } from './ligacao.regras';
import { ProblemaException } from './problema';
import { formatoTokenIntegracao } from './token-integracao';
import {
  marcarUsoLigacaoIntegracao,
  marcarUsoTokenIntegracao,
  validarLigacaoIntegracao,
  validarTokenIntegracao,
  type LimiteContado,
} from './validar-token-integracao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CREDENCIAL DO TOTEM (GoGeM) NAS SEIS ROTAS DELE — fase 1 da credencial própria (mig 323, 14/10/2026).
//
// Até aqui o GoGeM chamava com o token de um equipamento `servidor_local` (mig 290) — a mesma espécie de
// credencial do servidor da loja, guardada em texto puro no Regem e no GoGeM. Agora ele tem token PRÓPRIO
// da API de integração: `Authorization: Bearer rgm_it_…`, um por loja, emitido pelo console da distribuição
// com a autorização do presidente, só o resumo (SHA-256) guardado, com escopos, revogação e último uso.
//
// As seis rotas aceitam os dois na TRANSIÇÃO:
//  • `Authorization: Bearer rgm_it_…` → o token de integração decide sozinho: inválido, revogado ou
//    vencido = 401 (nunca cai para o token antigo, senão revogar não valeria); só o cliente `gogem` e só
//    com o escopo da rota (403); a loja é a do token;
//  • sem ele → o `X-Sync-Token` de sempre, pelo `SyncTokenGuard` (com a contenção da fase 0).
// A venda feita com o token novo sai IGUAL à de hoje: o equipamento que representa o GoGeM na empresa
// (o marcado pelo `X-Integrador`) segue como a origem dela e decide a NFC-e — sem ele, a origem fica vazia.
//
// As rotas moram em módulos que rodam também no SERVIDOR DA LOJA (venda, delivery, produto) — por isso
// este guard não importa o `IntegracaoApiModule` (só nuvem, `edge-manifest.ts`): usa as funções de
// `validar-token-integracao.ts`. No servidor da loja o token de integração nem existe (a tabela é só da
// nuvem): lá só vale o caminho antigo — o totem fala com o servidor pela rede da loja, como sempre.

/** O contexto das rotas do totem: o do sincronismo, com o equipamento que pode faltar. */
export type CtxDoTotem = Omit<SyncCtxData, 'equipamentoId' | 'token'> & {
  equipamentoId: string | null;
  token: string | null;
  /** O token de integração que chamou (`null` = o caminho antigo, `X-Sync-Token`). */
  integracaoTokenId: string | null;
};

const TOKEN_INVALIDO = 'Token de integração ausente, inválido, vencido ou revogado.';
const TOKEN_DMS_ID_INVALIDO = 'Token do DMS ID ausente, inválido ou vencido.';

/**
 * As rotas do totem respondem pelo filtro geral, que não põe o `Retry-After` do `ProblemaException`: o guarda põe antes de
 * recusar, e o GoGeM espera o tempo certo (sem o cabeçalho, ele esperava sempre 60 s).
 */
function pedirParaEsperar(context: ExecutionContext, segundos: number | undefined): void {
  const http = context.switchToHttp() as any;
  // O guard também é montado à mão (testes) com um contexto que só tem o pedido.
  const res = typeof http.getResponse === 'function' ? http.getResponse() : null;
  if (segundos && res?.setHeader && !res.headersSent) res.setHeader('Retry-After', String(segundos));
}

@Injectable()
export class CredencialDoTotemGuard implements CanActivate {
  private readonly antigo: SyncTokenGuard;
  private readonly reflector = new Reflector();
  /** A via do DMS ID: lida do ambiente, sem depender do módulo da porta (só nuvem) — as rotas rodam também na loja. */
  private readonly dmsId = new DmsIdService();

  constructor(
    equipamentos: EquipamentoService,
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
  ) {
    this.antigo = new SyncTokenGuard(equipamentos);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const bearer = bearerDe(req);
    // A LIGAÇÃO do clique (plano "Clique GoGeM → Regem" do hub, 15/11/2026): o token do DMS ID do GoGeM + o segredo da
    // ligação da loja no `DMS-Ligacao`. Só na nuvem e com a via do DMS ID ligada; a ligação decide sozinha (inválida =
    // 401, nunca cai para o caminho antigo) e dispensa o `X-Sync-Token` (G-6).
    const ligacao = ehServidorLocal() ? null : ligacaoDoCabecalho(req?.headers?.[CABECALHO_LIGACAO_NO_NODE]);
    if (ligacao && this.dmsId.ligado) return this.pelaLigacao(context, req, bearer, ligacao);

    // O guard também é montado à mão (testes) com um contexto que só tem o pedido.
    const http = context.switchToHttp();
    const res = typeof (http as any).getResponse === 'function' ? http.getResponse() : undefined;

    // Sem token de integração (ou no servidor da loja): o caminho antigo. Outro Authorization não conta.
    if (ehServidorLocal() || !formatoTokenIntegracao(bearer)) {
      // Na NUVEM, o caminho antigo do totem (`X-Sync-Token` com a marca `X-Integrador: gogem`) é credencial antiga e leva
      // o anúncio da retirada (Hub DMS F6, P-3 e P-6). No servidor da loja o `X-Sync-Token` fica: lá, nada muda.
      if (!ehServidorLocal()) {
        anunciarRetiradaNaResposta(res);
        // Desligado pela distribuição (P-4), só na nuvem: no servidor da loja o `X-Sync-Token` segue (P-6).
        if (credencialAntigaDesligada()) throw new ProblemaException(401, 'token-invalido', CREDENCIAL_RETIRADA);
      }
      const ok = await this.antigo.canActivate(context);
      if (ok && req.sync) req.sync = { ...req.sync, integracaoTokenId: null } satisfies CtxDoTotem;
      return ok;
    }

    const token = bearer as string;
    // O token colado do totem (`rgm_it_`) também é credencial antiga: toda resposta a ele leva o anúncio (P-3).
    anunciarRetiradaNaResposta(res);
    if (credencialAntigaDesligada()) throw new ProblemaException(401, 'token-invalido', CREDENCIAL_RETIRADA);
    const achado = await validarTokenIntegracao(this.db, token, { contar: true });
    if (!achado) {
      esquecerTokenIntegracao(token);
      throw new ProblemaException(401, 'token-invalido', TOKEN_INVALIDO);
    }
    registrarTokenIntegracaoValidado(token);
    return this.liberar(context, req, achado, 'token');
  }

  /** O token do DMS ID conferido (forma, assinatura, emissor, destino, validade) e a ligação dele, da loja. */
  private async pelaLigacao(context: ExecutionContext, req: any, bearer: string | null, ligacao: string): Promise<boolean> {
    let doToken: TokenDmsIdDoRegem;
    try {
      doToken = await this.dmsId.conferir(bearer);
    } catch (erro) {
      if (erro instanceof ErroPermissaoFaltando) {
        throw new ProblemaException(403, 'escopo-insuficiente', 'O token do DMS ID não tem nenhuma permissão do Regem.');
      }
      if (erro instanceof ErroTokenDmsId) throw new ProblemaException(401, 'token-invalido', TOKEN_DMS_ID_INVALIDO);
      if (erro instanceof ProblemaException && erro.tipo === 'dms-id-indisponivel') {
        pedirParaEsperar(context, erro.retryAfterSeg);
        throw new TerceiroIndisponivelException(erro.message, 'DMS ID');
      }
      throw erro;
    }
    const achado = await validarLigacaoIntegracao(this.db, ligacao, doToken, this.dmsId.aplicativos, { contar: true });
    if (!achado) throw new ProblemaException(401, 'ligacao-invalida', LIGACAO_INVALIDA);
    return this.liberar(context, req, achado, 'ligacao');
  }

  /**
   * O que vale para as duas vias: o limite de chamadas, só o totem de UMA loja (cliente `gogem`), o escopo da rota (pela
   * ligação, os que a loja autorizou E o token do DMS ID tem) e o contexto da loja, com o equipamento que representa o
   * GoGeM nela — a venda sai igual pelas duas.
   */
  private async liberar(
    context: ExecutionContext,
    req: any,
    achado: IntegracaoCtxData & { limite?: LimiteContado },
    via: 'token' | 'ligacao',
  ): Promise<boolean> {
    // O limite do acesso: o contado no banco na mesma ida (mig 333); sem a tabela, o da memória do processo.
    const { limite: contadoNoBanco, ...t } = achado;
    const limite = contadoNoBanco ?? contarChamadaIntegracao(t.tokenId);
    if (!limite.ok) {
      pedirParaEsperar(context, limite.retryAfterSeg);
      throw new ProblemaException(429, 'limite-de-chamadas', 'Muitas chamadas com este acesso — aguarde e tente de novo.', limite.retryAfterSeg);
    }
    if (t.cliente !== 'gogem' || !t.unidadeId) {
      throw new ProblemaException(403, 'escopo-insuficiente', 'Este acesso não é do totem de uma loja.');
    }
    const exigidos =
      this.reflector.getAllAndOverride<EscopoIntegracao[]>(ESCOPOS_KEY, [context.getHandler(), context.getClass()]) ?? [];
    // Rota sem escopo declarado não aceita acesso de integração (a lista é do que pode).
    const faltam = exigidos.length ? exigidos.filter((e) => !t.escopos.includes(e)) : ['(rota sem escopo)'];
    if (faltam.length) {
      throw new ProblemaException(403, 'escopo-insuficiente', `Este acesso não tem o escopo ${faltam.join(', ')}.`);
    }

    if (via === 'ligacao') marcarUsoLigacaoIntegracao(this.db, t.tokenId, ipDe(req));
    else marcarUsoTokenIntegracao(this.db, t.tokenId, ipDe(req));
    req.integracao = t;
    req.sync = {
      tenantId: t.tenantId,
      unidadeId: t.unidadeId,
      equipamentoId: await equipamentoDoGogem(this.db, t.tenantId, t.unidadeId),
      token: null,
      integracaoTokenId: t.tokenId,
    } satisfies CtxDoTotem;
    return true;
  }
}

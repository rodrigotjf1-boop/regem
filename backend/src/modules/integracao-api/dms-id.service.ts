import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ChavesDmsId, conferirTokenDmsId, ErroPermissaoFaltando, ErroTokenDmsId, type TokenDmsId } from '../../dms/integracao-dms';
import type { EscopoIntegracao } from './escopos';
import {
  enderecoDosMetadados,
  lerConfigDmsId,
  PERMISSOES_DO_RECURSO,
  permissoesDoCatalogo,
  type ConfigDmsId,
} from './ligacao.regras';
import { ProblemaException } from './problema';

// O DMS ID do lado do Regem (Hub DMS, F3, parte A): confere o token que chega na API de integração e diz onde estão os
// metadados do recurso (RFC 9728).
//
// Tudo nasce desligado (`DMS_ID_LIGADO`): desligado, a API segue só com o `rgm_it_`, como sempre foi. A configuração é
// lida do ambiente a cada chamada (relida só quando muda), e as chaves públicas do DMS ID ficam guardadas
// (`ChavesDmsId` do pacote comum): buscadas de novo a cada 10 minutos ou quando chega um `kid` novo e, se o DMS ID
// cair, o token já emitido continua conferível com as que estão guardadas. O Regem não chama o DMS ID a cada pedido.
//
// "Não consegui conferir" não é "não vale" (LIC-739): o Regem que acabou de subir e não conseguiu buscar as chaves responde
// 503 com `Retry-After`. Dizia 401, e quem chama trata 401 como credencial recusada: o totem parava de vender.

/** O token conferido, com as permissões já recortadas no catálogo do Regem. */
export type TokenDmsIdDoRegem = TokenDmsId & { permissoes: EscopoIntegracao[] };

/** O `Retry-After` de quem não pôde ser conferido, e a frase: não é recusa. */
const CONFERIR_DE_NOVO_SEG = 5;
export const DMS_ID_NAO_RESPONDEU =
  'O Regem não conseguiu falar com o DMS ID para conferir este acesso. Tente de novo em instantes: o token e a ligação não foram recusados.';

/** Sem nenhuma chave lida, a nova busca espera só isto (os 30 s do pacote seguram `kid` inventado, não a subida). */
const SEM_CHAVE_BUSCAR_DE_NOVO_MS = 3_000;

type Guardadas = {
  chaves: ChavesDmsId;
  /** Já leu as chaves do DMS ID alguma vez. */
  leu: boolean;
  /** Quando falhou a ÚLTIMA busca (nulo: ela deu certo, está em andamento ou ainda não houve). */
  falhouEm: number | null;
};

/**
 * As chaves guardadas, uma coleção por emissor para o PROCESSO inteiro: o guarda do totem e o da porta têm cada um o seu
 * `DmsIdService`, e as chaves lidas por um (ou na subida) valem para o outro. Troca de emissor na configuração não confere
 * com a chave do emissor antigo.
 */
const GUARDADAS = new Map<string, Guardadas>();

@Injectable()
export class DmsIdService implements OnApplicationBootstrap {
  private readonly log = new Logger('DmsId');
  private lida: { chave: string; config: ConfigDmsId } | null = null;

  /** Busca as chaves assim que o Regem sobe, antes do primeiro pedido. Não segura a subida nem falha (V3). */
  onApplicationBootstrap(): void {
    const c = this.config;
    if (c.ligado) void this.guardadas(c.emissor).chaves.chave('');
  }

  /** A configuração do ambiente; relida só quando alguma das quatro variáveis muda. A torta vai ao log uma vez. */
  get config(): ConfigDmsId {
    const e = process.env;
    const chave = [e.DMS_ID_LIGADO, e.DMS_ID_EMISSOR, e.DMS_ID_RECURSO, e.DMS_ID_APLICATIVOS].join('\n');
    if (this.lida?.chave !== chave) {
      const config = lerConfigDmsId(e);
      if (!config.ligado && config.motivo) this.log.error(`via do DMS ID desligada: ${config.motivo}`);
      this.lida = { chave, config };
    }
    return this.lida.config;
  }

  get ligado(): boolean {
    return this.config.ligado;
  }

  /** Cliente → client_id dos aplicativos que a distribuição cadastrou no DMS ID (vazio com a via desligada). */
  get aplicativos(): Readonly<Record<string, string>> {
    const c = this.config;
    return c.ligado ? c.aplicativos : {};
  }

  /** O endereço que vai no `resource_metadata` do `WWW-Authenticate` (nulo com a via desligada). */
  enderecoDosMetadados(): string | null {
    const c = this.config;
    return c.ligado ? enderecoDosMetadados(c.recurso) : null;
  }

  /** Os metadados do recurso protegido (RFC 9728): é por eles que o cliente acha o DMS ID. Só com a via ligada. */
  metadados() {
    const c = this.config;
    if (!c.ligado) return null;
    return {
      resource: c.recurso,
      authorization_servers: [c.emissor],
      scopes_supported: [...PERMISSOES_DO_RECURSO],
      bearer_methods_supported: ['header'],
      resource_name: 'Regem (API de integração)',
    };
  }

  /**
   * Confere o token do DMS ID: forma, assinatura, emissor, destino (o recurso do Regem) e validade. Token que não vale →
   * `ErroTokenDmsId` (401). Token válido sem NENHUMA permissão do Regem → `ErroPermissaoFaltando` (403) com todas as
   * permissões: o DMS ID emite token para qualquer destino, até sem permissão (`scope` vazio), então o destino certo
   * sozinho não autoriza nada (Padrão §2.1). Só com a via ligada (quem chama confere antes).
   *
   * Sem a chave do token porque a busca no DMS ID falhou → 503 `dms-id-indisponivel` com `Retry-After`: não dá para dizer
   * que o token não vale. O DMS ID respondeu e não publica essa chave → 401, como sempre.
   */
  async conferir(token: string | null): Promise<TokenDmsIdDoRegem> {
    const c = this.config;
    if (!c.ligado) throw new Error('A via do DMS ID está desligada.');
    const guardadas = this.guardadas(c.emissor);
    const lido = await conferirTokenDmsId(token ?? '', { chaves: guardadas.chaves, emissor: c.emissor, destino: c.recurso }).catch((erro) => {
      if (erro instanceof ErroTokenDmsId && erro.motivo === 'kid desconhecido' && guardadas.falhouEm !== null) {
        throw new ProblemaException(503, 'dms-id-indisponivel', DMS_ID_NAO_RESPONDEU, CONFERIR_DE_NOVO_SEG);
      }
      throw erro;
    });
    const permissoes = permissoesDoCatalogo(lido.permissoes);
    if (!permissoes.length) throw new ErroPermissaoFaltando(PERMISSOES_DO_RECURSO);
    return { ...lido, permissoes };
  }

  /**
   * As chaves do emissor. Enquanto nenhuma foi lida, a coleção que falhou é trocada por outra depois de 3 s, para a busca
   * seguinte não esperar os 30 s do pacote; com chave lida, nunca se joga fora (o DMS ID pode estar fora agora).
   */
  private guardadas(emissor: string): Guardadas {
    const atual = GUARDADAS.get(emissor);
    if (atual && (atual.leu || atual.falhouEm === null || Date.now() - atual.falhouEm < SEM_CHAVE_BUSCAR_DE_NOVO_MS)) return atual;
    const falhou = (g: Guardadas, motivo: string) => {
      g.falhouEm = Date.now();
      this.log.warn(`as chaves do DMS ID não vieram (${motivo}): ${g.leu ? 'seguem as guardadas' : 'ninguém é conferido até virem (503)'}`);
    };
    const buscar: typeof fetch = async (endereco, opcoes) => {
      nova.falhouEm = null;
      try {
        const r = await fetch(endereco, opcoes);
        const corpo = r.ok ? ((await r.clone().json().catch(() => null)) as { keys?: unknown } | null) : null;
        if (Array.isArray(corpo?.keys) && corpo.keys.length > 0) nova.leu = true;
        else falhou(nova, `resposta ${r.status}`);
        return r;
      } catch (erro) {
        falhou(nova, erro instanceof Error ? erro.name : 'sem resposta');
        throw erro;
      }
    };
    const nova: Guardadas = { chaves: new ChavesDmsId({ jwks: `${emissor}/jwks`, buscar }), leu: false, falhouEm: null };
    GUARDADAS.set(emissor, nova);
    return nova;
  }
}

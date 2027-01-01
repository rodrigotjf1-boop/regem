import type { Ia } from './ligacao.contas';

// OS ENDEREÇOS DA PORTA E QUEM PODE USÁ-LA (fase VI3). Sem banco, sem rede e sem importar mais nada do Regem: a subida da API lê este arquivo.
//
// A especificação seguida é a do MCP de 2026-07-28 (autorização por OAuth 2.1 com PKCE, os metadados das RFC 8414 e 9728, o recurso da RFC 8707 e
// o emissor na volta da RFC 9207), lida nas páginas oficiais em 31/12/2026. Os endereços lidos estão em `docs/ia-do-dono.md`.

/**
 * As IAs que podem entrar, com o identificador público e o endereço de volta de cada uma, como as páginas oficiais delas os publicam. É uma lista
 * FECHADA: o pedido de autorização é comparado inteiro com ela, nunca pelo começo, e nada é buscado na rede. "Outra IA" entra aqui depois de
 * conferida.
 */
export const CLIENTES: Record<Ia, { id: string; volta: string; origem: string }> = {
  // https://claude.com/docs/connectors/building/authentication
  claude: { id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', volta: 'https://claude.ai/api/mcp/auth_callback', origem: 'https://claude.ai' },
  // https://developers.openai.com/apps-sdk/build/auth
  chatgpt: { id: 'https://chatgpt.com/oauth/client.json', volta: 'https://chatgpt.com/connector_platform_oauth_redirect', origem: 'https://chatgpt.com' },
};
export const iaDoCliente = (id: unknown): Ia | null => (Object.keys(CLIENTES) as Ia[]).find((ia) => CLIENTES[ia].id === id) ?? null;
/** A página de outro site não fala com a porta: o navegador diz de onde veio, e só vale o das duas. */
export const ORIGENS: readonly string[] = Object.values(CLIENTES).map((c) => c.origem);

/** Uma permissão só: consultar. Não existe outra, e por isso nenhuma ligação ganha mais com o tempo. */
export const ESCOPO = 'consultar';

/** O endereço da ligação, o código, o acesso e a renovação têm a mesma forma: 32 bytes sorteados, em base64url. */
const FORMA_DO_SEGREDO = /^[A-Za-z0-9_-]{43}$/;
export const ehSegredo = (v: unknown): v is string => typeof v === 'string' && FORMA_DO_SEGREDO.test(v);

const semBarra = (v: string): string => v.replace(/\/+$/, '');
const api = (): string => semBarra(process.env.PUBLIC_API_BASE || 'https://api.dmsregem.com/api/v1');
const app = (): string => semBarra(process.env.APP_URL || 'https://app.dmsregem.com');

/** Quem emite os códigos e os acessos: um só, para todas as ligações. */
export const emissor = (): string => `${api()}/conector`;
/** O endereço que a pessoa cola na IA dela, e o recurso (RFC 8707) para o qual o acesso vale. */
export const enderecoDaLigacao = (codigo: string): string => `${emissor()}/${codigo}`;

const PROTEGIDO = '.well-known/oauth-protected-resource';
const AUTORIZACAO = '.well-known/oauth-authorization-server';
/** Os caminhos da descoberta, FORA do prefixo `/api/v1` (`ROTAS_FORA_DO_PREFIXO`): a especificação põe o `.well-known` na raiz do endereço. */
export const CAMINHO_DO_RECURSO_PROTEGIDO = `${PROTEGIDO}/api/v1/conector/:codigo`;
export const CAMINHO_DO_EMISSOR = `${AUTORIZACAO}/api/v1/conector`;
const naRaiz = (caminho: string, url: string): string => {
  const u = new URL(url);
  return `${u.origin}/${caminho}${u.pathname}`;
};
export const metadadosDaLigacao = (codigo: string): string => naRaiz(PROTEGIDO, enderecoDaLigacao(codigo));

/** O código dentro de um endereço de ligação, ou nulo. O endereço é comparado inteiro: outro servidor, outra porta ou algo a mais não vale. */
export function codigoDoEndereco(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const comeco = `${emissor()}/`;
  if (!valor.startsWith(comeco)) return null;
  const codigo = valor.slice(comeco.length);
  return ehSegredo(codigo) ? codigo : null;
}

/** RFC 9728. Igual para a ligação que existe e para a que não existe: quem tenta não descobre qual é. */
export const recursoProtegido = (codigo: string) => ({
  resource: enderecoDaLigacao(codigo),
  authorization_servers: [emissor()],
  scopes_supported: [ESCOPO],
  bearer_methods_supported: ['header'],
  resource_name: 'Regem',
});

/** RFC 8414. `none`: a IA não tem segredo, e quem prova que o pedido é o mesmo é o PKCE. */
export const servidorDeAutorizacao = () => ({
  issuer: emissor(),
  authorization_endpoint: `${app()}/autorizar-ia`,
  token_endpoint: `${emissor()}/token`,
  scopes_supported: [ESCOPO],
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});

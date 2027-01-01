/**
 * Endereço da requisição pronto para o log: tira o valor dos parâmetros que são credencial (senha do
 * robô, sessão do cliente, código) e encurta o telefone. O log de erro e a telemetria guardam o
 * endereço inteiro — sem isto, um 500 numa rota do robô gravava a senha que vale para todas as lojas.
 */
const CREDENCIAIS = new Set([
  'secret',
  'segredo',
  'token',
  'clientetoken',
  'ct',
  'senha',
  'password',
  'code',
  'codigo',
  'otp',
  'pin',
  'access_token',
  // A porta da IA do dono (fase VI3): o endereço da ligação vai em `resource`, e o resto é da autorização dela.
  'refresh_token',
  'code_verifier',
  'code_challenge',
  'resource',
  'state',
  'hub.verify_token',
]);
const PESSOAIS = new Set(['telefone', 'para', 'numero', 'cpf', 'documento']);

// Rodada 7, MIS-F-11 (ERR-658): o código que ABRE a página sem login vem no CAMINHO, não na consulta — o relatório e o PIN do
// Mister (`/publico/mister/relatorio/<código>`, `/publico/mister/link/<código>`) e o rastreio do pedido (`/rastreio/<token>`).
// Num 500, o log e a telemetria guardavam o código, e quem os lê abria a página. O token do cardápio é público: fica.
// Contratação, frente 2 (18/12/2026): a página da admissão por link (`/publico/admissao/<código>`) entra junto. Frente 3
// (19/12/2026): a página do trabalhador (`/publico/trabalhador/<código>` e `/publico/trabalhador/<código>/ofertas/<id>`). Dados da
// loja (26/12/2026): a página da cópia dos dados da pessoa (`/publico/dados/<endereço>` e `/publico/dados/<endereço>/abrir`).
// Pacote do contador (27/12/2026): a página do escritório (`/publico/pacote/<endereço>` e o que vem depois dele).
// Vagas em ordem (31/12/2026): a página em que a pessoa escolhe o horário da entrevista (`/publico/entrevista/<código>`).
// A porta da IA do dono (31/12/2026): o endereço da ligação (`/conector/<código>`, também na descoberta dela). `/conector/token` é rota, não código.
const CODIGO_NO_CAMINHO =
  /(\/(?:publico\/mister\/(?:relatorio|link)|publico\/admissao|publico\/trabalhador|publico\/dados|publico\/pacote|publico\/entrevista|rastreio|conector(?!\/token(?:[/?#]|$)))\/)[^/?#]+/gi;

// As PÁGINAS da tela abertas por um código no caminho (`frontend/src/app/<x>/[codigo]`): a admissão (`/a/`), o link e o
// relatório do Mister (`/m/`, `/m/r/`), o PIN (`/p/`), a visualização (`/v/`), o entregador (`/e/`), o acompanhamento do
// pedido (`/r/`), a página do trabalhador (`/t/`, frente 3), a da cópia dos dados (`/d/`), a do escritório do contador (`/k/`) e a da entrevista (`/h/`). A
// telemetria do navegador manda o endereço da página: sem isto, quem lê a telemetria abria a página da pessoa (contratação, frente 2).
// O cardápio (`/c/<token>`) é público e fica. O `m\/r` vem antes do `m`.
const CODIGO_NA_PAGINA = /^((?:https?:\/\/[^/?#]+)?\/(?:a|m\/r|m|p|v|e|r|t|d|k|h)\/)[^/?#]+/i;

/** O endereço de uma PÁGINA da tela pronto para a telemetria: sem o código do caminho, sem o `#…` e com a consulta pela
 *  {@link urlParaLog}. */
export function paginaParaLog(url: string | null | undefined): string | null {
  if (url == null || url === '') return null;
  const semAncora = String(url).slice(0, 2000).split('#')[0];
  return urlParaLog(semAncora.replace(CODIGO_NA_PAGINA, '$1***'));
}

export function urlParaLog(url: string | null | undefined): string {
  const bruto = String(url ?? '').replace(CODIGO_NO_CAMINHO, '$1***');
  const i = bruto.indexOf('?');
  if (i < 0) return bruto;
  const partes = bruto
    .slice(i + 1)
    .split('&')
    .map((par) => {
      const igual = par.indexOf('=');
      if (igual < 0) return par;
      const nome = par.slice(0, igual);
      let chave = nome;
      try {
        chave = decodeURIComponent(nome);
      } catch {
        /* nome malformado: compara como veio */
      }
      chave = chave.toLowerCase();
      if (CREDENCIAIS.has(chave)) return `${nome}=***`;
      if (PESSOAIS.has(chave)) {
        const valor = par.slice(igual + 1);
        return `${nome}=${valor.length > 4 ? `***${valor.slice(-4)}` : '***'}`;
      }
      return par;
    });
  return `${bruto.slice(0, i)}?${partes.join('&')}`;
}

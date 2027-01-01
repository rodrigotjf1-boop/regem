import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CABECALHO_SEGREDO_ROBO, segredoDaChamada, segredoDoRoboOk } from './segredo-robo';
import { paginaParaLog, urlParaLog } from './url-para-log';

// A senha do robô (n8n) vale para TODAS as lojas: não pode passar sem configuração, e não pode ficar
// gravada no log quando ainda vier na URL (ERR-318).
describe('senha do robô', () => {
  const antes = process.env.BOT_RESOLVER_SECRET;
  afterEach(() => {
    if (antes === undefined) delete process.env.BOT_RESOLVER_SECRET;
    else process.env.BOT_RESOLVER_SECRET = antes;
  });

  it('sem BOT_RESOLVER_SECRET configurado, nada passa — nem a senha vazia', () => {
    delete process.env.BOT_RESOLVER_SECRET;
    expect(segredoDoRoboOk('')).toBe(false);
    expect(segredoDoRoboOk(undefined)).toBe(false);
    expect(segredoDoRoboOk('qualquer')).toBe(false);
  });

  it('passa só a senha exata', () => {
    process.env.BOT_RESOLVER_SECRET = 'senha-do-robo';
    expect(segredoDoRoboOk('senha-do-robo')).toBe(true);
    expect(segredoDoRoboOk('senha-do-rob')).toBe(false);
    expect(segredoDoRoboOk('senha-do-robo ')).toBe(false);
    expect(segredoDoRoboOk(null)).toBe(false);
  });

  it('o cabeçalho vence a senha da URL/corpo; esta só vale quando o cabeçalho não veio', () => {
    expect(CABECALHO_SEGREDO_ROBO).toBe('x-regem-robo-segredo');
    expect(segredoDaChamada('do-cabecalho', 'da-url')).toBe('do-cabecalho');
    expect(segredoDaChamada(undefined, 'da-url')).toBe('da-url');
    expect(segredoDaChamada('   ', 'da-url')).toBe('da-url');
    expect(segredoDaChamada(undefined, undefined)).toBe('');
  });
});

describe('endereço no log', () => {
  it('tira a senha do robô e as credenciais do cliente; encurta o telefone', () => {
    const url =
      '/api/v1/publico/bot/pedidos?instancia=loja-1&secret=SENHA-REAL&telefone=5521999998888&clienteToken=abc.def';
    const log = urlParaLog(url);
    expect(log).not.toContain('SENHA-REAL');
    expect(log).not.toContain('abc.def');
    expect(log).not.toContain('5521999998888');
    expect(log).toBe(
      '/api/v1/publico/bot/pedidos?instancia=loja-1&secret=***&telefone=***8888&clienteToken=***',
    );
  });

  it('não mexe em endereço sem parâmetros nem nos parâmetros comuns', () => {
    expect(urlParaLog('/api/v1/publico/cardapio/abc123')).toBe('/api/v1/publico/cardapio/abc123');
    expect(urlParaLog('/api/v1/x?pagina=2&busca=pizza')).toBe('/api/v1/x?pagina=2&busca=pizza');
    expect(urlParaLog(undefined)).toBe('');
  });

  it('pega o nome do parâmetro em maiúsculas ou codificado', () => {
    expect(urlParaLog('/x?SECRET=a1&%73ecret=b2')).toBe('/x?SECRET=***&%73ecret=***');
  });

  it('ERR-658 (rodada 7, MIS-F-11): o código que abre a página vem no caminho — relatório e PIN do Mister, rastreio do pedido', () => {
    const codigo = 'Q7kP2xZ9aB3cD4eF5gH6iJ7kL8mN9oP0';
    expect(urlParaLog(`/api/v1/publico/mister/relatorio/${codigo}/pdf`)).toBe('/api/v1/publico/mister/relatorio/***/pdf');
    expect(urlParaLog(`/api/v1/publico/mister/relatorio/${codigo}`)).toBe('/api/v1/publico/mister/relatorio/***');
    expect(urlParaLog(`/api/v1/publico/mister/link/${codigo}/autorizar?x=1`)).toBe('/api/v1/publico/mister/link/***/autorizar?x=1');
    expect(urlParaLog(`/api/v1/rastreio/${codigo}/avaliacao`)).toBe('/api/v1/rastreio/***/avaliacao');
    expect(urlParaLog(`/api/v1/publico/mister/link/${codigo}?codigo=${codigo}`)).not.toContain(codigo);
  });

  it('a porta da IA do dono: o endereço da ligação sai sem o código, no caminho e na autorização, e a rota do acesso continua legível', () => {
    const codigo = 'Q7kP2xZ9aB3cD4eF5gH6iJ7kL8mN9oP0';
    const endereco = encodeURIComponent(`https://api.exemplo.com/api/v1/conector/${codigo}`);
    expect(urlParaLog(`/api/v1/conector/${codigo}`)).toBe('/api/v1/conector/***');
    expect(urlParaLog(`/.well-known/oauth-protected-resource/api/v1/conector/${codigo}`)).toBe('/.well-known/oauth-protected-resource/api/v1/conector/***');
    expect(urlParaLog(`/autorizar-ia?client_id=x&resource=${endereco}&code_challenge=abc&state=def`)).toBe('/autorizar-ia?client_id=x&resource=***&code_challenge=***&state=***');
    expect(urlParaLog('/api/v1/conector/token')).toBe('/api/v1/conector/token');
    expect(urlParaLog('/api/v1/conector/token?refresh_token=abc')).toBe('/api/v1/conector/token?refresh_token=***');
    // Um código que comece com a palavra continua sendo código.
    expect(urlParaLog('/api/v1/conector/token7kP2xZ9')).toBe('/api/v1/conector/***');
  });

  it('contratação, frente 2: o link da admissão na API e as páginas da tela abertas por código saem sem o código', () => {
    const codigo = 'Q7kP2xZ9aB3cD4eF5gH6iJ7kL8mN9oP0';
    // a API da página da admissão (o log do 500)
    expect(urlParaLog(`/api/v1/publico/admissao/${codigo}`)).toBe('/api/v1/publico/admissao/***');
    expect(urlParaLog(`/api/v1/publico/admissao/${codigo}/documento`)).toBe('/api/v1/publico/admissao/***/documento');
    // a página da tela, como a telemetria do navegador a manda
    const app = 'https://app.dmsregem.com';
    expect(paginaParaLog(`${app}/a/${codigo}`)).toBe(`${app}/a/***`);
    expect(paginaParaLog(`${app}/m/${codigo}`)).toBe(`${app}/m/***`);
    expect(paginaParaLog(`${app}/m/r/${codigo}`)).toBe(`${app}/m/r/***`);
    for (const p of ['p', 'v', 'e', 'r']) expect(paginaParaLog(`${app}/${p}/${codigo}?x=1#topo`)).toBe(`${app}/${p}/***?x=1`);
    expect(paginaParaLog(`/a/${codigo}`)).toBe('/a/***');
    // o resto não muda: o cardápio é público; outras páginas não têm código; nada vira texto
    expect(paginaParaLog(`${app}/c/loja-da-praca`)).toBe(`${app}/c/loja-da-praca`);
    expect(paginaParaLog(`${app}/contratacao`)).toBe(`${app}/contratacao`);
    expect(paginaParaLog(`${app}/admin/x`)).toBe(`${app}/admin/x`);
    expect(paginaParaLog(`${app}/escala#${codigo}`)).toBe(`${app}/escala`);
    expect(paginaParaLog(null)).toBeNull();
    expect(paginaParaLog('')).toBeNull();
  });

  it('vagas em ordem: a página da entrevista (`/h/<código>`) e a API dela saem sem o código', () => {
    const codigo = 'Q7kP2xZ9aB3cD4eF5gH6iJ7kL8mN9oP0';
    expect(urlParaLog(`/api/v1/publico/entrevista/${codigo}`)).toBe('/api/v1/publico/entrevista/***');
    expect(urlParaLog(`/api/v1/publico/entrevista/${codigo}/nao-posso`)).toBe('/api/v1/publico/entrevista/***/nao-posso');
    const app = 'https://app.dmsregem.com';
    expect(paginaParaLog(`${app}/h/${codigo}?x=1#topo`)).toBe(`${app}/h/***?x=1`);
    expect(paginaParaLog(`/h/${codigo}`)).toBe('/h/***');
  });

  it('pacote do contador: a página do escritório (`/k/<endereço>`) e a API dela saem sem o endereço', () => {
    const endereco = 'Q7kP2xZ9aB3cD4eF5gH6iJ7kL8mN9oP0';
    const arquivo = '0b6f7a52-3c1d-4e8f-9a2b-5c6d7e8f9a0b';
    expect(urlParaLog(`/api/v1/publico/pacote/${endereco}`)).toBe('/api/v1/publico/pacote/***');
    expect(urlParaLog(`/api/v1/publico/pacote/${endereco}/arquivos/${arquivo}`)).toBe(`/api/v1/publico/pacote/***/arquivos/${arquivo}`);
    expect(urlParaLog(`/api/v1/publico/pacote/${endereco}/tudo?x=1`)).toBe('/api/v1/publico/pacote/***/tudo?x=1');
    const app = 'https://app.dmsregem.com';
    expect(paginaParaLog(`${app}/k/${endereco}?x=1#topo`)).toBe(`${app}/k/***?x=1`);
    expect(paginaParaLog(`/k/${endereco}`)).toBe('/k/***');
    // as páginas que só começam por "k", e a tela do pacote, não mudam
    for (const p of ['kds', 'kds/alertas', 'notas']) expect(paginaParaLog(`${app}/${p}`)).toBe(`${app}/${p}`);
    expect(urlParaLog('/api/v1/pacote-contador/mes/2026-12/partes/ponto')).toBe('/api/v1/pacote-contador/mes/2026-12/partes/ponto');
  });

  it('a tela e o servidor escondem o código das mesmas páginas', () => {
    const paginas = (arquivo: string) => readFileSync(join(__dirname, '..', '..', '..', arquivo), 'utf8').match(/CODIGO_NA_PAGINA = .*\(\?:(a\|[^)]+)\)/)![1].split('|');
    expect(paginas('frontend/src/components/telemetria-cliente.tsx').sort()).toEqual(paginas('backend/src/common/url-para-log.ts').sort());
  });

  it('contratação, frente 3: a página do trabalhador (`/t/<código>`) e a API dela saem sem o código (ERR-1814)', () => {
    const codigo = 'Q7kP2xZ9aB3cD4eF5gH6iJ7kL8mN9oP0';
    const oferta = '0b6f7a52-3c1d-4e8f-9a2b-5c6d7e8f9a0b';
    // a API da página do trabalhador (o log do 500)
    expect(urlParaLog(`/api/v1/publico/trabalhador/${codigo}`)).toBe('/api/v1/publico/trabalhador/***');
    expect(urlParaLog(`/api/v1/publico/trabalhador/${codigo}/ofertas/${oferta}`)).toBe(
      `/api/v1/publico/trabalhador/***/ofertas/${oferta}`,
    );
    // a página da tela, como a telemetria do navegador a manda
    const app = 'https://app.dmsregem.com';
    expect(paginaParaLog(`${app}/t/${codigo}`)).toBe(`${app}/t/***`);
    expect(paginaParaLog(`${app}/t/${codigo}?x=1#topo`)).toBe(`${app}/t/***?x=1`);
    expect(paginaParaLog(`/t/${codigo}`)).toBe('/t/***');
    // as páginas que só começam por "t" não mudam
    expect(paginaParaLog(`${app}/tarefas`)).toBe(`${app}/tarefas`);
    expect(paginaParaLog(`${app}/turnos/x`)).toBe(`${app}/turnos/x`);
  });

  it('dados da loja: a página da cópia (`/d/<endereço>`) e a API dela saem sem o endereço', () => {
    const endereco = 'Q7kP2xZ9aB3cD4eF5gH6iJ7kL8mN9oP0';
    expect(urlParaLog(`/api/v1/publico/dados/${endereco}`)).toBe('/api/v1/publico/dados/***');
    expect(urlParaLog(`/api/v1/publico/dados/${endereco}/abrir?x=1`)).toBe('/api/v1/publico/dados/***/abrir?x=1');
    const app = 'https://app.dmsregem.com';
    expect(paginaParaLog(`${app}/d/${endereco}?x=1#topo`)).toBe(`${app}/d/***?x=1`);
    expect(paginaParaLog(`/d/${endereco}`)).toBe('/d/***');
    // as páginas que só começam por "d", e a tela dos pedidos, não mudam
    for (const p of ['delivery', 'diretoria/x', 'configuracoes/dados']) expect(paginaParaLog(`${app}/${p}`)).toBe(`${app}/${p}`);
    expect(urlParaLog('/api/v1/dados-da-loja/pedidos')).toBe('/api/v1/dados-da-loja/pedidos');
  });
});

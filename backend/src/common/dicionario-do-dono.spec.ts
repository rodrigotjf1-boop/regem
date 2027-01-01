import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { acharPalavras, DICIONARIO_DO_DONO, falarComoODono, LINHA_DO_DICIONARIO, nomesComPalavra, PALAVRAS_DA_DMS, TROCAS_DO_DONO } from './dicionario-do-dono';
import { arquivosDe, RAIZ_DO_REPO, TextoLido, textosDoArquivo, textosDoCodigo } from './textos-lidos.teste-spec';

// O DICIONÁRIO DO DONO (D-AG-66). Duas partes: a régua (o que troca, o que conta e, principalmente, o que NÃO é a palavra) e a varredura dos
// textos fixos do Mister, no servidor e na tela: a palavra que voltar reprova aqui, com o arquivo e a linha.

const nomes = (t: string, falas: string[] = [], doCadastro: string[] = []): string[] => acharPalavras(t, { falas, nomes: doCadastro }).map((a) => a.palavra.nome);
const dito = (t: string, falas: string[] = [], doCadastro: string[] = []): string => falarComoODono(t, { falas, nomes: doCadastro }).texto;

describe('as trocas que o filtro de saída faz', () => {
  it('"servidor da loja", "ticket médio" e "CMV" saem na língua do dono, com o acento, o plural e a maiúscula do lugar', () => {
    expect(dito('O servidor da loja está com sinal desde as 17:02.')).toBe('O computador do Regem na loja está com sinal desde as 17:02.');
    expect(dito('Os servidores da loja do Centro e da Norte estão ligados.')).toBe('Os computadores do Regem na loja do Centro e da Norte estão ligados.');
    expect(dito('O ticket médio foi de R$ 47,38 em 86 vendas.')).toBe('O valor médio do pedido foi de R$ 47,38 em 86 vendas.');
    expect(dito('O Ticket Medio do delivery subiu.')).toBe('O Valor médio do pedido do delivery subiu.');
    expect(dito('O CMV ficou em 31,4% na semana.')).toBe('O gasto com insumos ficou em 31,4% na semana.');
  });

  it('o "pedido" que já vem junto não repete', () => {
    expect(dito('ticket médio por pedido: R$ 40,00')).toBe('valor médio por pedido: R$ 40,00');
    expect(dito('O ticket médio dos pedidos do iFood é maior.')).toBe('O valor médio dos pedidos do iFood é maior.');
    expect(dito('Os tickets médios por canal:')).toBe('Os valores médios dos pedidos por canal:');
  });

  it('no começo da linha e no rótulo, a maiúscula fica; no título todo em maiúsculas, também; no meio da frase, a sigla vira minúscula', () => {
    expect(dito('• CMV: 31,4%\n• Ticket médio: R$ 47,38')).toBe('• Gasto com insumos: 31,4%\n• Valor médio do pedido: R$ 47,38');
    expect(dito('*TICKET MÉDIO*')).toBe('*VALOR MÉDIO DO PEDIDO*');
    expect(dito('Fechei a semana. CMV em 31%; margem em 69%.')).toBe('Fechei a semana. Gasto com insumos em 31%; margem em 69%.');
    expect(dito('A margem subiu e o _CMV_ caiu.')).toBe('A margem subiu e o _gasto com insumos_ caiu.');
  });

  it('nada além da palavra muda: valores, datas, quebras e emoji ficam iguais', () => {
    const antes = '📊 Semana de 24/12 a 30/12\n\nFaturamento: *R$ 12.345,67* (▲ 8,2%)\nCMV: R$ 3.876,54\n\n1. X-Tudo · 214 un.\n2. Coca 2 L · 98 un.';
    expect(dito(antes)).toBe(antes.replace('CMV', 'Gasto com insumos'));
  });
});

describe('o que não é a palavra', () => {
  it('o caminho de menu fica como está na tela', () => {
    for (const t of [
      'Abra Configurações › Servidor local e toque em "Baixar atualização".',
      'O motivo aparece em Delivery › Configurações › Integrações › Assistentes de IA.',
      'Está em Financeiro › Ticket médio, na parte de cima.',
      'Veja em Configurações › Aplicativos conectados › Token do Orzuni.',
    ]) {
      expect(dito(t)).toBe(t);
      expect(nomes(t)).toEqual([]);
    }
    // Depois do caminho, a frase continua valendo.
    expect(dito('Abra Mister › Pessoas. O servidor da loja está ligado.')).toBe('Abra Mister › Pessoas. O computador do Regem na loja está ligado.');
  });

  it('o que está entre aspas é o nome de um botão ou a fala de alguém', () => {
    for (const t of ['Toque em "Chave de API" e cole a chave.', 'O cliente escreveu: “meu token não chegou”.', 'O campo se chama `token`.']) {
      expect(nomes(t)).toEqual([]);
      expect(dito(t)).toBe(t);
    }
  });

  it('link, e-mail e endereço de site não mudam nem contam', () => {
    for (const t of ['https://api.exemplo.com/webhook?token=abc', 'Escreva para console@exemplo.com.br.', 'O endereço é api.exemplo.com/log.']) {
      expect(nomes(t)).toEqual([]);
      expect(dito(t)).toBe(t);
    }
  });

  it('a palavra do português que só se parece', () => {
    for (const t of [
      'O agente de trânsito multou a moto na porta da loja.',
      'A agente de limpeza entra às 6h.',
      'O catálogo tem 84 produtos, e o logotipo mudou.',
      'O log-in do entregador não passou.',
      'Logo depois das 20h o movimento caiu.',
      'O item foi achado no estoque seco.',
      'A carteira está nos achados e perdidos.',
      'Esse preço é um achado!',
      'O prêmio da rifa é um console de videogame.',
      'O token da maquininha venceu: peça outro ao banco.',
      'O token do banco fica no celular do sócio.',
      'Jean-Claude fechou o caixa.',
    ])
      expect([t, nomes(t)]).toEqual([t, []]);
  });

  it('a palavra que a PESSOA usou pode voltar na resposta; as outras continuam valendo', () => {
    const resposta = 'O CMV da semana foi de 31,4%, e o ticket médio, de R$ 47,38.';
    expect(dito(resposta, ['qual foi o cmv da semana?'])).toBe('O CMV da semana foi de 31,4%, e o valor médio do pedido, de R$ 47,38.');
    expect(nomes('O ponto de equilíbrio deste mês é dia 19.', ['qual o meu ponto de equilibrio'])).toEqual([]);
    expect(nomes('O token da máquina de cartão é o da tela dela.', ['qual o token da máquina de cartão?'])).toEqual([]);
  });

  it('nome do cadastro não muda nem conta, mesmo com a palavra dentro', () => {
    const consulta = { itens: [{ produto: 'Combo Opus', qtd: 12 }, { produto: 'Token Burger', qtd: 4 }], cliente: { nome: 'Claude Moreira' }, indicador: { nome: 'CMV' } };
    const doCadastro = nomesComPalavra([consulta, null, 'texto solto', 12]);
    expect(doCadastro.sort()).toEqual(['Claude Moreira', 'Combo Opus', 'Token Burger']);
    expect(nomes('Combo Opus: 12. Token Burger: 4. O pedido é de Claude Moreira.', [], doCadastro)).toEqual([]);
    // O rótulo que É a palavra ("CMV") não é nome de ninguém: muda.
    expect(dito('CMV: 31%. Token Burger: 4 un.', [], doCadastro)).toBe('Gasto com insumos: 31%. Token Burger: 4 un.');
  });
});

describe('o que só se conta', () => {
  it('a palavra da DMS fica no texto e é contada, uma por vez que aparece; a que pede frase nova, também', () => {
    const r = falarComoODono('O webhook do canal falhou: a API devolveu erro, e a API tentou de novo. O churn subiu.');
    expect(r.texto).toBe('O webhook do canal falhou: a API devolveu erro, e a API tentou de novo. O churn subiu.');
    expect(r.palavras).toEqual(['webhook', 'API', 'API', 'churn']);
  });

  it('a frase inteira conta uma vez: "token expirado" não é também "token", e "seus agentes" não é "agente"', () => {
    expect(nomes('O token expirou e a integração com o iFood caiu.')).toEqual(['token expirado', 'a integração caiu']);
    expect(nomes('Veja o que os seus agentes fizeram hoje.')).toEqual(['os meus agentes']);
    expect(nomes('O agente de IA achou 3 achados novos; os achados estão no console.')).toEqual(['agente de IA', 'achado', 'achado', 'console']);
  });

  it('cada palavra do dicionário é achada na própria forma, e toda troca diz como se fala', () => {
    const frase: Record<string, string> = { achado: 'os achados da volta', 'agente de IA': 'o agente de IA', 'nome de modelo de IA': 'o Claude Haiku'.slice(0, 8), 'os meus agentes': 'os meus agentes', 'token expirado': 'token expirado' };
    for (const p of DICIONARIO_DO_DONO) expect([p.nome, nomes(frase[p.nome] ?? p.nome)]).toEqual([p.nome, [p.nome]]);
    expect(TROCAS_DO_DONO.every((p) => !!p.troca)).toBe(true);
    expect(PALAVRAS_DA_DMS.every((p) => p.troca === null && !p.segura)).toBe(true);
    expect(TROCAS_DO_DONO.filter((p) => p.segura).map((p) => p.nome)).toEqual(['servidor da loja', 'ticket médio', 'CMV']);
  });

  it('o "Console › …" é tela da DMS: conta mesmo sendo um caminho', () => {
    expect(nomes('Veja em Console › Mister › Segurança.')).toEqual(['console']);
  });
});

it('a linha da instrução é curta e leva cada troca', () => {
  expect(LINHA_DO_DICIONARIO.length).toBeLessThanOrEqual(430);
  for (const t of ['computador do Regem na loja', 'valor médio do pedido', 'gasto com insumos', 'quanto sobra do prato', 'o dia em que a loja empata', 'clientes que pararam de pedir'])
    expect(LINHA_DO_DICIONARIO).toContain(t);
});

// ─────────────────────────────────────────────────────── a varredura dos textos fixos

const PASTAS = ['backend/src/modules/mister', 'frontend/src/components/mister', 'frontend/src/app/mister'];

/** Arquivos que a loja nunca lê, com o porquê. Arquivo novo entra na varredura sozinho. */
const NAO_E_DA_LOJA: readonly [RegExp, string][] = [
  [/-avaliacao(?:-casos)?\.ts$|mister-avaliacao\.service\.ts$|mister-decisao-casos\.ts$/, 'as perguntas e a rodada da avaliação: só o Console da DMS'],
  [/mister-(?:sentinela|mentor|qualidade|instrucoes|console)[\w.-]*\.ts$/, 'as telas do Console da DMS (segurança, o que melhorar, instruções)'],
  [/mister-(?:numero\.service|qr|qr\.service)\.ts$/, 'ligar o número do Mister: Console da DMS'],
  [/mapa\/mapa-do-regem\.ts$/, 'a lista das funções do servidor, que só a IA lê para se achar'],
  [/de-fora\/porta\.(?:controller|service)\.ts$/, 'a porta dos outros sistemas: quem lê a resposta é o sistema que mandou, nunca a loja'],
];

/** As partes de um arquivo que a loja não lê: o nome da função ou da lista, e o porquê. */
const PARTES_DE_FORA: Record<string, readonly [string, string][]> = {
  'backend/src/modules/mister/mister-agente.regras.ts': [
    ['INSTRUCOES_DO_MISTER', 'a instrução é lida pela IA'],
    ['FERRAMENTAS', 'a descrição das consultas é lida pela IA'],
  ],
  'backend/src/modules/mister/mister-avisos.regras.ts': [
    ['MOTIVO_DO_RELATORIO', 'o motivo dito ao suporte da DMS'],
    ['emailDoChatQueNaoEnvia', 'o e-mail à Diretoria da DMS'],
    ['situacaoDoSegredo', 'o aviso que só vai à DMS'],
  ],
  'frontend/src/components/mister/ia-e-uso.tsx': [
    ['SITUACAO', 'a situação da chave, com o nome que a empresa de IA dá às telas dela'],
    ['ChaveDeIa', 'a parte da chave: os nomes são os da empresa de IA'],
    ['GuiaDaChave', 'o passo a passo para criar a chave, com os nomes que aparecem no site dela'],
  ],
};

/** A frase que fica, com o porquê. Só a frase inteira: outra frase do mesmo arquivo reprova. */
const FRASES_QUE_FICAM: readonly [string, string, string][] = [
  ['backend/src/modules/mister/mapa/tarefas-abertas.ts', 'Meta de CMV (%)', 'o nome do campo em Fichas técnicas, como está na tela'],
  ['backend/src/modules/mister/mister-regras.service.ts', 'servidor da loja', 'valor comparado com a regra que a pessoa já gravou, não é texto mostrado'],
  ['backend/src/modules/mister/avisos-na-tela.service.ts', 'sem CLOUD_API/SYNC_TOKEN no servidor da loja', 'vai para o registro do servidor, não para a tela'],
];
/** O começo da linha da instrução das IAs que a própria loja ligou: aí o nome do produto é o que ela escolheu. */
const DAS_IAS_DA_LOJA = 'backend/src/modules/mister/pecas/ia.ts';

const daLoja = PASTAS.flatMap(arquivosDe).filter((a) => !NAO_E_DA_LOJA.some(([re]) => re.test(a)));

function ficaram(textos: readonly TextoLido[]): string[] {
  return textos.flatMap((t) =>
    FRASES_QUE_FICAM.some(([arquivo, frase]) => arquivo === t.arquivo && frase === t.texto)
      ? []
      : acharPalavras(t.texto)
          .filter((a) => !(t.arquivo === DAS_IAS_DA_LOJA && a.palavra.nome === 'nome de modelo de IA'))
          .map((a) => `${t.arquivo}:${t.linha} · "${a.palavra.nome}"${a.palavra.troca ? ` (diga "${a.palavra.troca}")` : ' (palavra da DMS)'} · …${t.texto.slice(Math.max(0, a.de - 40), a.ate + 40)}…`),
  );
}

describe('os textos fixos do Mister', () => {
  it('nenhum traz palavra do dicionário: o erro diz o arquivo, a linha e como se fala', () => {
    const textos = daLoja.flatMap((a) => textosDoArquivo(a, (PARTES_DE_FORA[a] ?? []).map(([n]) => n)));
    expect(ficaram(textos)).toEqual([]);
    // A varredura leu de verdade: os avisos, as peças, as ações e as telas.
    expect(textos.length).toBeGreaterThan(8_000);
    for (const parte of ['mister-avisos-caixa.ts', 'mister-avisos.regras.ts', 'pecas/', 'mister-acoes-', 'components/mister/avisos.tsx', 'components/mister/ia-e-uso.tsx', 'components/mister/uso-da-ia.tsx', 'app/mister/page.tsx'])
      expect([parte, textos.some((t) => t.arquivo.includes(parte))]).toEqual([parte, true]);
  });

  it('as exceções existem de verdade: arquivo, parte e frase (a que sumiu sai daqui)', () => {
    for (const [arquivo, partes] of Object.entries(PARTES_DE_FORA)) {
      expect([arquivo, existsSync(join(RAIZ_DO_REPO, arquivo))]).toEqual([arquivo, true]);
      for (const [nome] of partes) expect([nome, textosDoArquivo(arquivo).length > textosDoArquivo(arquivo, [nome]).length]).toEqual([nome, true]);
    }
    for (const [arquivo, frase] of FRASES_QUE_FICAM) expect([frase, textosDoArquivo(arquivo).some((t) => t.texto === frase)]).toEqual([frase, true]);
    for (const [re] of NAO_E_DA_LOJA) expect(PASTAS.flatMap(arquivosDe).some((a) => re.test(a))).toBe(true);
  });

  it('a varredura acha a palavra em cada lugar onde o texto mora, e não acha onde não é texto', () => {
    const codigo = [
      `import x from 'servidor da loja';`,
      `const a = 'O servidor da loja parou';`,
      'const b = `O CMV de ${loja} subiu`;',
      `const c = { palavras: ['ticket médio alto', 'churn da loja'], botoes: ['Chave de API'], titulo: 'O churn subiu' };`,
      `const rota = 'POST /api/v1/token';`,
      'const s = sql`select token from log where x = 1`;',
      `this.logger.warn('o webhook não respondeu');`,
      `function Tela() { return <p title="o deploy saiu">O modo sombra <b>está ligado</b></p>; }`,
      `function Chave() { return <p>A chave de API</p>; }`,
    ].join('\n');
    const achadas = textosDoCodigo('exemplo.tsx', codigo, ['Chave']).flatMap((t) => acharPalavras(t.texto).map((a) => `${t.linha}:${a.palavra.nome}`));
    expect(achadas).toEqual(['2:servidor da loja', '3:CMV', '4:churn', '8:deploy', '8:modo sombra']);
  });
});

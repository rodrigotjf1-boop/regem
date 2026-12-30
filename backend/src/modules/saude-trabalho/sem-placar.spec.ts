import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promessasDePressa } from '../../common/texto-que-promete-pressa';

// SEM PLACAR DE ENTREGAS. A Lei 12.436/2011 (art. 1º) não deixa premiar quem bate meta de entregas nem pôr entregador para disputar com
// entregador, porque isso faz correr. A tela do gestor conta as entregas de cada um, em ordem alfabética: serve para pagar. Esta guarda lê
// o que o entregador vê e o que se conta dele (o app, as telas da entrega, os relatórios e os serviços) e reprova placar, meta e prêmio.

const RAIZ = join(__dirname, '..', '..', '..', '..');
/** Cada pasta, com quantos arquivos ela tem no mínimo: se a varredura deixar de achar, ela não passa em branco. */
const PASTAS: [string, RegExp, number][] = [
  ['app-entregador/lib', /\.dart$/, 20],
  ['frontend/src/components/entregadores', /\.tsx?$/, 12],
  ['frontend/src/app/delivery/entregadores', /\.tsx?$/, 1],
  ['frontend/src/app/e', /\.tsx?$/, 1],
  ['backend/src/modules/entregador', /(?<!\.spec)\.ts$/, 20],
];
/** As telas e as contas da entrega que moram fora das pastas de cima, pelo nome do arquivo. */
const DE_ENTREGA = /(entregador|quem-leva|acerto-|motofrete|prestador)[^/]*(?<!\.spec)\.tsx?$/;
const ONDE_PROCURAR = ['frontend/src/components/delivery', 'frontend/src/components/kds', 'frontend/src/lib', 'backend/src/common', 'backend/src/modules/delivery'];

/** Sem acento e em minúscula, com o nome do código em palavras: `metaDeEntregas` e `meta_de_entregas` viram "meta de entregas". */
const emPalavras = (texto: string): string =>
  texto.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/_/g, ' ').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** O comentário explica, não aparece para ninguém: "sem ranking" escrito nele é a regra, não a falta. O `//` do endereço fica. */
const semComentarios = (fonte: string): string => fonte.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"])\/\/.*$/gm, '$1');

const O_QUE_FAZ_CORRER: [string, RegExp][] = [
  ['placar', /\b(placar(es)?|ranking|rankings|podio|campea|campeao|campeoes|campeonato|gincana)\b/],
  ['disputa', /\b(competicao|competicoes|competir|disputa(m|r|s)? (entre|por|das?|dos?|de) (os |as )?entreg\w*)\b/],
  ['desafio', /\bdesafio (de|das?|do) (entrega|dia|semana|mes|turno)\w*\b/],
  ['quem entrega mais', /\b(quem (mais )?entreg(a|ou) mais|quem mais entreg(a|ou)|(maior|mais) (numero de )?entregas (do|da|no|na) (dia|turno|semana|mes))\b/],
  ['o melhor', /\b(melhor(es)? entregador(es)?|entregador(es)? (do mes|da semana|mais rapidos?)|top \d+ entregador(es)?)\b/],
  ['meta', /\b(metas? (de|das?|por) (entrega|corrida|saida)\w*|metas? (do|da|por) (dia|turno|semana|mes|entregador\w*)|bat(er|eu|a|endo) (a|as|sua|suas) metas?|entregas (para|ate) a (meta|proxima faixa))\b/],
  ['prêmio', /\b((premio|premios|premiacao|bonus|bonificacao|recompensa|gratificacao) (por|de|das?|a cada) (numero de |quantidade de )?(entrega|corrida|saida)\w*|(entrega|corrida)s? (premiad|bonificad)\w*)\b/],
  ['prêmio a cada tantas', /\b(ganh(a|e|ou|ar)|receb(a|e|eu|er)|vale) [\w $]{0,20}?a cada \d+ (entrega|corrida|saida)s\b/],
];
/** "Em ordem alfabética: sem ranking.", escrito na tela, é a promessa de que não há. */
const oQueFazCorrer = (linha: string): string[] => {
  const t = emPalavras(linha).replace(/\bsem (ranking|placar)\b/g, '');
  return O_QUE_FAZ_CORRER.filter(([, r]) => r.test(t)).map(([nome]) => nome);
};

function arquivosDe(pasta: string, quais: RegExp): string[] {
  return readdirSync(join(RAIZ, pasta), { withFileTypes: true, recursive: true })
    .filter((x) => x.isFile())
    .map((x) => join(x.parentPath, x.name).slice(RAIZ.length + 1).replace(/\\/g, '/'))
    .filter((x) => quais.test(x))
    .sort();
}
const DAS_PASTAS = PASTAS.map(([pasta, quais, minimo]) => ({ pasta, minimo, arquivos: arquivosDe(pasta, quais) }));
const SOLTOS = ONDE_PROCURAR.flatMap((pasta) => arquivosDe(pasta, DE_ENTREGA));
const TODOS = [...new Set([...DAS_PASTAS.flatMap((x) => x.arquivos), ...SOLTOS])];

describe('Sem placar de entregas: ninguém é posto para correr (Lei 12.436/2011, art. 1º)', () => {
  it.each(DAS_PASTAS)('a varredura lê $pasta', ({ arquivos, minimo }) => {
    expect(arquivos.length).toBeGreaterThanOrEqual(minimo);
  });

  it('e lê as telas, os relatórios e as contas da entrega que moram em outras pastas', () => {
    expect(SOLTOS).toEqual(
      expect.arrayContaining([
        'frontend/src/components/delivery/relatorio-por-entregador.tsx', 'frontend/src/components/delivery/mapa-entregadores.tsx', 'frontend/src/components/delivery/quem-leva-dialogo.tsx',
        'frontend/src/components/kds/kds-mapa-entregadores.tsx', 'backend/src/modules/delivery/fila-entregadores.ts', 'backend/src/modules/delivery/acerto-entregador.service.ts',
      ]),
    );
  });

  it('nenhuma tela, relatório ou conta do entregador tem placar, meta, disputa ou prêmio por entrega', () => {
    const achados = TODOS.flatMap((arquivo) =>
      semComentarios(readFileSync(join(RAIZ, arquivo), 'utf8'))
        .split(/\r?\n/)
        .flatMap((linha, i) => oQueFazCorrer(linha).map((o) => `${arquivo}:${i + 1} (${o}) ${linha.trim().slice(0, 120)}`)),
    );
    expect(achados).toEqual([]);
  });

  it('nem o app dele promete pressa', () => {
    const doApp = DAS_PASTAS[0].arquivos.flatMap((arquivo) =>
      semComentarios(readFileSync(join(RAIZ, arquivo), 'utf8'))
        .split(/\r?\n/)
        .flatMap((linha, i) => promessasDePressa(linha).map((p) => `${arquivo}:${i + 1} ${JSON.stringify(p)}`)),
    );
    expect(doApp).toEqual([]);
  });

  it.each([
    'Placar da noite', 'Ranking de entregadores', 'const rankingDosEntregadores = []', 'Campeão da semana', 'Quem mais entregou hoje', 'Quem entrega mais ganha folga',
    'Melhor entregador do mês', 'Entregador do mês', 'Entregador mais rápido', 'Top 3 entregadores', 'Meta de entregas: 30', 'final metaDeEntregas = 30;', 'meta_do_dia: 20', 'Meta do turno',
    'Você bateu a meta!', 'Faltam 4 entregas para a meta', 'Bônus por entrega rápida', 'Prêmio de entregas', 'Prêmio por número de entregas', 'Ganha a cada 10 entregas', 'Ganhe R$ 10 a cada 10 entregas', 'Desafio do dia', 'Competição de sábado',
  ])('pega "%s"', (frase) => expect(oQueFazCorrer(frase)).not.toEqual([]));

  it.each([
    'Minhas entregas', 'Entregas: 12', 'Tempo médio / entrega', 'Ganhos no período', 'Taxa por entrega', 'Valor por entrega', 'Dias com entrega', 'Maior distância da entrega', 'Meta (WhatsApp)', 'API oficial da Meta',
    'Prêmio da fidelidade', 'A próxima entrega é a sua', 'Entregador mais perto da loja', 'Mais entregas abaixo', 'O primeiro da fila', 'Periculosidade: 30% do salário',
    'Só a contagem, em ordem alfabética: sem ranking.',
  ])('e não confunde com "%s"', (frase) => expect(oQueFazCorrer(frase)).toEqual([]));

  it('o comentário não conta, e o texto depois de um endereço conta', () => {
    expect(oQueFazCorrer(semComentarios('const x = 1; // sem ranking, em ordem alfabética'))).toEqual([]);
    expect(oQueFazCorrer(semComentarios('/* o placar\n não existe */'))).toEqual([]);
    expect(oQueFazCorrer(semComentarios("abrir('https://exemplo.test/x', 'Ranking da loja')"))).toEqual(['placar']);
  });
});

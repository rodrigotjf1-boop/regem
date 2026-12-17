import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lerVersaoDoBuild } from './versao-do-build';

/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires */

// A versão no ar (decisão do dono de 17/12/2026): a impressão que o build grava (`scripts/impressao-do-codigo.js`) e a
// que a conferência calcula do git têm de dar o MESMO número para o mesmo commit — senão o deploy nunca "bate". O build
// do Dokploy lê a pasta (o clone, no Linux); a conferência lê o git (aqui, no Windows, a pasta tem CRLF).
const imp = require('../../scripts/impressao-do-codigo.js');

const arquivo = (caminho: string, texto: string) => ({ caminho, conteudo: Buffer.from(texto, 'utf8') });

describe('a impressão do código (o resumo que o build grava)', () => {
  it('o fim de linha não conta (CRLF da pasta do Windows = LF do git), a ordem não conta, o caminho e o conteúdo contam', () => {
    const base = imp.impressaoDosArquivos([arquivo('src/a.ts', 'linha 1\nlinha 2\n'), arquivo('package.json', '{}\n')]);
    expect(base.codigo).toMatch(/^[0-9a-f]{12}$/);
    expect(base.arquivos).toBe(2);
    expect(imp.impressaoDosArquivos([arquivo('package.json', '{}\r\n'), arquivo('src/a.ts', 'linha 1\r\nlinha 2\r\n')]).codigo).toBe(base.codigo);
    expect(imp.impressaoDosArquivos([arquivo('src/b.ts', 'linha 1\nlinha 2\n'), arquivo('package.json', '{}\n')]).codigo).not.toBe(base.codigo);
    expect(imp.impressaoDosArquivos([arquivo('src/a.ts', 'linha 1\nlinha 3\n'), arquivo('package.json', '{}\n')]).codigo).not.toBe(base.codigo);
    // O CR sozinho (não seguido de LF) fica: é conteúdo.
    expect(imp.impressaoDosArquivos([arquivo('src/a.ts', 'linha 1\rlinha 2\n'), arquivo('package.json', '{}\n')]).codigo).not.toBe(base.codigo);
  });

  it('só conta o que o build usa: src/ e os arquivos de build da raiz (scripts, edge e o resto ficam de fora)', () => {
    const base = imp.impressaoDosArquivos([arquivo('src/a.ts', 'x')]);
    expect(imp.impressaoDosArquivos([arquivo('src/a.ts', 'x'), arquivo('scripts/x.js', 'y'), arquivo('edge/z.mjs', 'z'), arquivo('README.md', 'w')])).toEqual(base);
    expect(imp.impressaoDosArquivos([arquivo('src/a.ts', 'x'), arquivo('tsconfig.build.json', '{}')]).codigo).not.toBe(base.codigo);
  });

  describe('a pasta (o build) e o git (a conferência) dão o mesmo número', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'impressao-do-codigo-'));
    // O repositório do teste não herda a configuração de quem roda (assinatura, ganchos, autocrlf): um arquivo vazio.
    const configVazia = join(raiz, '..', `${raiz.split(/[\\/]/).pop()}.gitconfig`);
    writeFileSync(configVazia, '');
    const ambiente = { ...process.env, GIT_CONFIG_GLOBAL: configVazia, GIT_CONFIG_NOSYSTEM: '1' };
    const git = (...a: string[]) =>
      execFileSync('git', ['-C', raiz, '-c', 'core.autocrlf=false', '-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.test', ...a], { env: ambiente }).toString('utf8').trim();
    const escrever = (caminho: string, texto: string) => {
      mkdirSync(join(raiz, caminho, '..'), { recursive: true });
      writeFileSync(join(raiz, caminho), texto);
    };
    afterAll(() => {
      rmSync(raiz, { recursive: true, force: true });
      rmSync(configVazia, { force: true });
    });

    it('mesmo com a pasta em CRLF, arquivos em subpastas e coisas de fora do build', () => {
      git('init', '-q');
      escrever('backend/src/main.ts', 'export const a = 1;\n');
      escrever('backend/src/modulos/ação.ts', 'export const b = "é";\n');
      escrever('backend/package.json', '{ "name": "teste" }\n');
      escrever('backend/scripts/fora.js', 'fora\n');
      escrever('frontend/src/tela.tsx', 'fora\n');
      git('add', '-A');
      git('commit', '-q', '-m', 'primeiro');
      const doGit = imp.impressaoDoGit('HEAD', raiz);
      expect(doGit.arquivos).toBe(3);
      // A pasta como o Windows a deixa (CRLF): o mesmo número.
      escrever('backend/src/main.ts', 'export const a = 1;\r\n');
      expect(imp.impressaoDaPasta(join(raiz, 'backend'))).toEqual(doGit);
      // Mudou um arquivo do build: o número muda nos dois lados.
      escrever('backend/src/main.ts', 'export const a = 2;\n');
      git('commit', '-q', '-am', 'segundo');
      const segundo = imp.impressaoDoGit('HEAD', raiz);
      expect(segundo.codigo).not.toBe(doGit.codigo);
      expect(imp.impressaoDaPasta(join(raiz, 'backend'))).toEqual(segundo);
      // Mudou só fora do build: o número fica.
      escrever('backend/scripts/fora.js', 'mudou\n');
      git('commit', '-q', '-am', 'terceiro');
      expect(imp.impressaoDoGit('HEAD', raiz)).toEqual(segundo);
      expect(imp.impressaoDoGit('HEAD~2', raiz)).toEqual(doGit);
    });
  });
});

describe('a versão que a saúde da API mostra', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'versao-do-build-'));
  afterAll(() => rmSync(pasta, { recursive: true, force: true }));
  const gravar = (nome: string, conteudo: string) => {
    writeFileSync(join(pasta, nome), conteudo);
    return join(pasta, nome);
  };

  it('lê o que o build gravou', () => {
    expect(lerVersaoDoBuild(gravar('ok.json', '{"codigo":"0123456789ab","arquivos":10,"montadaEm":"2026-12-17T10:00:00.000Z"}\n'))).toEqual({
      codigo: '0123456789ab',
      montadaEm: '2026-12-17T10:00:00.000Z',
    });
  });

  it('sem o arquivo, ilegível ou torto: null (nunca um número inventado)', () => {
    expect(lerVersaoDoBuild(join(pasta, 'nao-existe.json'))).toEqual({ codigo: null, montadaEm: null });
    expect(lerVersaoDoBuild(gravar('torto.json', '{ não é json'))).toEqual({ codigo: null, montadaEm: null });
    expect(lerVersaoDoBuild(gravar('falhou.json', '{"codigo":null,"montadaEm":"2026-12-17T10:00:00.000Z","falha":"x"}'))).toEqual({ codigo: null, montadaEm: '2026-12-17T10:00:00.000Z' });
    expect(lerVersaoDoBuild(gravar('outro.json', '{"codigo":"<script>","montadaEm":"ontem"}'))).toEqual({ codigo: null, montadaEm: null });
  });
});

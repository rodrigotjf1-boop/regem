import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// A BATERIA DO GITHUB, em duas metades que só valem juntas (ERR-2063): os testes rodam sem conferir os tipos, em partes, e os tipos são
// conferidos uma vez, com os testes dentro, no job do build. Tirar uma das duas deixaria um erro de tipo de spec, ou uma parte inteira das
// specs, passar sem ninguém ver.
const RAIZ = join(__dirname, '..', '..', '..');
const semComentario = (t: string): string => t.split(/\r?\n/).filter((l) => !/^\s*(#|\/\/|\/?\*)/.test(l)).join('\n');
const ci = semComentario(readFileSync(join(RAIZ, '.github', 'workflows', 'ci.yml'), 'utf8'));

/** O trecho de um job: do nome dele até o próximo, com dois espaços de recuo. */
function job(texto: string, nome: string): string {
  const linhas = texto.split('\n');
  const de = linhas.findIndex((l) => l === `  ${nome}:`);
  if (de < 0) return '';
  const ate = linhas.findIndex((l, i) => i > de && /^ {2}\S/.test(l));
  return linhas.slice(de, ate < 0 ? undefined : ate).join('\n');
}

const TIPOS = /run: npx --no-install tsc --noEmit --incremental false -p tsconfig\.json$/m;
const RODA = /run: npm test -- --config jest\.rapido\.config\.js --shard="\$PARTE\/(\d+)"$/m;

/** O que falta para as duas metades andarem juntas. */
function oQueFalta(texto: string): string[] {
  const build = job(texto, 'backend-build');
  const testes = job(texto, 'backend-testes');
  const junta = job(texto, 'backend');
  const partes = testes.match(/^\s+parte: \[([\d, ]+)\]$/m)?.[1].split(',').map((n) => Number(n.trim())) ?? [];
  const de = Number(testes.match(RODA)?.[1] ?? 0);
  return [
    ...(TIPOS.test(build) ? [] : ['o job do build não confere os tipos com os testes dentro']),
    ...(build.search(TIPOS) < build.search(/run: npm run build$/m) ? [] : ['os tipos vêm depois do build, e leriam a dist']),
    ...(de ? [] : ['as partes não rodam pela configuração sem tipos']),
    ...(partes.length === de && partes.every((p, i) => p === i + 1) ? [] : [`as partes são ${partes.join(', ')}, e o jest divide por ${de}`]),
    ...(/needs: \[backend-build, backend-testes\]/.test(junta) ? [] : ['o check obrigatório não espera as duas metades']),
  ];
}

describe('a bateria do GitHub: os testes em partes, e os tipos conferidos uma vez', () => {
  it('as duas metades estão no ci.yml', () => expect(oQueFalta(ci)).toEqual([]));

  it('nenhuma parte fica de fora, nem os tipos: a mudança pela metade reprova', () => {
    const sem = (de: string | RegExp, por: string) => {
      const mudado = ci.replace(de, por);
      expect(mudado).not.toBe(ci);
      return oQueFalta(mudado);
    };
    expect(sem(TIPOS, 'run: echo ok')).toContain('o job do build não confere os tipos com os testes dentro');
    expect(sem(/parte: \[1, 2, 3\]/, 'parte: [1, 2]')).toEqual(['as partes são 1, 2, e o jest divide por 3']);
    expect(sem('$PARTE/3"', '$PARTE/4"')).toEqual(['as partes são 1, 2, 3, e o jest divide por 4']);
    expect(sem(' --config jest.rapido.config.js', '')).toContain('as partes não rodam pela configuração sem tipos');
    expect(sem('needs: [backend-build, backend-testes]', 'needs: [backend-testes]')).toEqual(['o check obrigatório não espera as duas metades']);
  });

  it('a configuração sem tipos é a de sempre em todo o resto: a mesma pasta, os mesmos arquivos e o mesmo preparo', () => {
    const ler = (n: string) => semComentario(readFileSync(join(RAIZ, 'backend', n), 'utf8'));
    expect(ler('jest.rapido.config.js')).toMatch(/\.\.\.base,/);
    expect(ler('jest.rapido.config.js').match(/^ {2}\w+:/gm)).toEqual(['  transform:']);
    // o tsc olha a pasta inteira: nenhuma spec fica de fora dele
    expect(JSON.parse(readFileSync(join(RAIZ, 'backend', 'tsconfig.json'), 'utf8')).exclude).toEqual(['edge/bundle', 'test/dms']);
  });
});

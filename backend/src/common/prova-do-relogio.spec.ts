import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// A BATERIA EM OUTRO DIA (`backend/scripts/prova-do-relogio.mjs`, ERR-2070) monta a bateria do GitHub com o relógio adiantado a partir dos workflows
// de agora, e se recusa quando um deles muda de forma. Aqui a recusa aparece no PR que mudou o workflow, e não no dia em que alguém precisar dela.

const raiz = resolve(__dirname, '../../..');
const DIAS = ['2027-01-19T15:00:00Z', '2027-12-31T23:30:00Z'];
/** O dia das telas vai no máximo a 30 dias à frente (ERR-2181): conta a partir de hoje, senão este teste vence sozinho. */
const daquiA = (dias: number) => `${new Date(Date.now() + dias * 86_400_000).toISOString().slice(0, 19)}Z`;
const TELAS = daquiA(20);
/** No ramo da própria prova os workflows já são os montados, e não há o que montar de novo. */
const jaEhAProva = readFileSync(join(raiz, '.github/workflows/ci.yml'), 'utf8').includes('DIA: ${{ matrix.dia }}');

(jaEhAProva ? describe.skip : describe)('a bateria em outro dia', () => {
  let pasta: string;
  beforeAll(() => void (pasta = mkdtempSync(join(tmpdir(), 'prova-do-relogio-spec-'))));
  afterAll(() => rmSync(pasta, { recursive: true, force: true }));
  const rodar = (...args: string[]) => execFileSync(process.execPath, [join(raiz, 'backend/scripts/prova-do-relogio.mjs'), ...args], { cwd: raiz, encoding: 'utf8', stdio: 'pipe' });
  const montado = (arquivo: string) => readFileSync(join(pasta, arquivo), 'utf8');

  it('ainda sabe montar os workflows de hoje, com o relógio de cada dia só dentro do passo que testa', () => {
    rodar('--dias', DIAS.join(','), '--telas', TELAS, '--so-ver', pasta);
    const [ci, roteiros] = [montado('ci.yml'), montado('roteiros.yml')];
    expect(ci).toContain(`dia: ['${DIAS[0]}', '${DIAS[1]}']`);
    // A bateria do servidor e as conferências da tela: cada uma adianta o relógio e o devolve no fim do passo.
    expect([ci, roteiros].map((t) => [t.split('trap volta EXIT').length - 1, t.split('sudo date -u -s').length - 1])).toEqual([[2, 4], [2, 4]]);
    expect(roteiros).toContain(`sudo date -u -s "${TELAS}"`);
    // Nada de publicar nem de guardar credencial: é a mesma bateria, com o mesmo token só de leitura.
    expect(ci).toMatch(/^permissions:\n  contents: read$/m);
  });

  it.each([[['--dias', '19/01/2027']], [['--dias', '']], [['--dias', DIAS[0], '--ramo', 'main']], [['--dias', DIAS[0], '--telas', daquiA(40)]]])('recusa o dia que não entende, o ramo que não é de prova e as telas longe demais: %j', (args) => {
    expect(() => rodar(...args, '--so-ver', pasta)).toThrow();
  });
});

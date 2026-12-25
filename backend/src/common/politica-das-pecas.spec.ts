/**
 * A política das peças (pacotes) do npm, nos três projetos com npm (backend, frontend e a ponte do chat) — AG0, A45 e
 * A30. Duas travas que se somam:
 *
 * - A45, o .npmrc de cada projeto: script de instalação de dependência só roda revisado no "allowScripts" do
 *   package.json (o que não está lá para a instalação, como o npm 12 faz por padrão), nada de dependência vinda de git
 *   ou de endereço solto, e a versão escolhida pelo npm só se publicada há mais de 3 dias. As imagens do deploy
 *   instalam com o mesmo .npmrc.
 * - A30, o CI: o harden-runner no primeiro passo de cada job, e nos jobs que instalam do npm o Secure Registry dele,
 *   que não entrega versão publicada há menos de 3 dias nem peça conhecida como comprometida. Por isso o setup-node
 *   vai sem o cache do npm: a peça que viesse do cache não passaria pelo registro.
 *
 * No CI o próprio npm 11 já para numa peça nova com script não revisado (ESTRICTALLOWSCRIPTS); este teste diz o mesmo
 * antes, também no PC (o npm 10 ignora a política), e guarda que nenhuma das travas suma numa edição.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RAIZ = join(__dirname, '..', '..', '..');
const ler = (...partes: string[]) => readFileSync(join(RAIZ, ...partes), 'utf8');
const linhasDe = (texto: string) => texto.split(/\r?\n/);

const PROJETOS = ['backend', 'frontend', 'ponte-chat'] as const;

/** As chaves de um .npmrc (comentário com # ou ; fica de fora). */
const configDoNpm = (texto: string): Record<string, string> =>
  Object.fromEntries(
    linhasDe(texto)
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.startsWith('#') && !l.startsWith(';') && l.includes('='))
      .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
  );

/** Uma entrada do "allowScripts": o nome só (vale para toda versão) ou o nome com versões exatas ("peça@1.2.3"). */
const entradaDaPolitica = (chave: string) => {
  const arroba = chave.indexOf('@', 1);
  if (arroba < 0) return { nome: chave, versoes: null as string[] | null };
  return { nome: chave.slice(0, arroba), versoes: chave.slice(arroba + 1).split('||').map((v) => v.trim()) };
};

/** Os jobs do ci.yml, cada um com as suas linhas (o arquivo é nosso: 2 espaços por nível). */
const jobsDoCi = (texto: string): Map<string, string[]> => {
  const linhas = linhasDe(texto);
  const jobs = new Map<string, string[]>();
  let atual: string[] | null = null;
  for (const l of linhas.slice(linhas.findIndex((x) => /^jobs:\s*$/.test(x)) + 1)) {
    const cabecalho = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(l);
    if (cabecalho) {
      atual = [];
      jobs.set(cabecalho[1] ?? '', atual);
    } else if (/^\S/.test(l)) {
      break;
    } else if (atual) {
      atual.push(l);
    }
  }
  return jobs;
};

/** Os passos de um job, cada um com as suas linhas. */
const passosDoJob = (linhasDoJob: string[]): string[][] => {
  const passos: string[][] = [];
  const inicio = linhasDoJob.findIndex((l) => /^ {4}steps:\s*$/.test(l));
  for (const l of linhasDoJob.slice(inicio + 1)) {
    if (/^ {4}\S/.test(l)) break;
    if (/^ {6}- /.test(l)) passos.push([l]);
    else passos[passos.length - 1]?.push(l);
  }
  return passos;
};

const semComentario = (linhas: string[]) => linhas.filter((l) => !/^\s*#/.test(l));
const instalaDoNpm = (linhas: string[]) => semComentario(linhas).some((l) => /\bnpm (ci|install)\b/.test(l));

describe('a política das peças do npm (AG0, A45 e A30)', () => {
  it.each(PROJETOS)('o .npmrc de %s liga a política e não tem nada que a desligue', (projeto) => {
    const config = configDoNpm(ler(projeto, '.npmrc'));
    expect([config['strict-allow-scripts'], config['allow-git'], config['allow-remote']]).toEqual(['true', 'none', 'none']);
    expect(Number(config['min-release-age'])).toBeGreaterThanOrEqual(3);
    // o ignore-scripts desliga também os scripts do próprio projeto; o dangerously-allow-all-scripts roda qualquer um
    expect([config['ignore-scripts'], config['dangerously-allow-all-scripts']]).toEqual([undefined, undefined]);
  });

  it.each(PROJETOS)('toda peça do lock de %s com script de instalação está revisada no "allowScripts"', (projeto) => {
    const politica = (JSON.parse(ler(projeto, 'package.json')) as { allowScripts?: Record<string, unknown> }).allowScripts ?? {};
    expect(Object.entries(politica).filter(([, v]) => typeof v !== 'boolean')).toEqual([]);
    const entradas = Object.keys(politica).map(entradaDaPolitica);
    const lock = JSON.parse(ler(projeto, 'package-lock.json')) as {
      packages?: Record<string, { hasInstallScript?: boolean; version?: string }>;
    };
    const semRevisao = Object.entries(lock.packages ?? {})
      .filter(([caminho, peca]) => caminho !== '' && peca.hasInstallScript)
      .map(([caminho, peca]) => ({ nome: caminho.slice(caminho.lastIndexOf('node_modules/') + 'node_modules/'.length), versao: peca.version ?? '' }))
      .filter(({ nome, versao }) => !entradas.some((e) => e.nome === nome && (e.versoes === null || e.versoes.includes(versao))))
      .map(({ nome, versao }) => `${nome}@${versao}`);
    // Peça nova aqui: ler o que o script faz e decidir no package.json — `npm install-scripts approve <peça>` (true) ou
    // `npm install-scripts deny <peça>` (false), com o npm 11 ou mais novo.
    expect(semRevisao).toEqual([]);
  });

  it.each(['backend', 'frontend'])('a imagem de %s instala com o .npmrc: ele é copiado antes de cada npm ci', (projeto) => {
    const semPolitica: string[] = [];
    let comNpmrc = false;
    for (const l of linhasDe(ler(projeto, 'Dockerfile')).map((x) => x.trim())) {
      if (/^FROM\s/i.test(l)) comNpmrc = false;
      if (/^COPY\s/i.test(l) && !/--from=/i.test(l) && /(^|\s)\.npmrc(\s|$)/.test(l)) comNpmrc = true;
      if (/^RUN\s+npm\s+(ci|install)\b/i.test(l) && !comNpmrc) semPolitica.push(l);
    }
    expect(semPolitica).toEqual([]);
    // e o .dockerignore não o tira do contexto da imagem
    const ignorados = linhasDe(ler(projeto, '.dockerignore')).map((l) => l.trim());
    expect(ignorados.filter((l) => l.includes('npmrc') || l === '.*')).toEqual([]);
  });

  describe.each([
    ['ci.yml', ['backend-build', 'backend-testes', 'frontend']],
    ['roteiros.yml', ['app', 'roteiros']], // os roteiros de tela, a pedido
  ])('o workflow .github/workflows/%s', (arquivo, instaladores) => {
    const jobs = jobsDoCi(ler('.github', 'workflows', arquivo));

    it('o primeiro passo de cada job é o harden-runner preso pelo commit, com a política de saída escrita', () => {
      expect(jobs.size).toBeGreaterThan(0);
      const fora = [...jobs]
        .filter(([, linhas]) => {
          const primeiro = passosDoJob(linhas)[0] ?? [];
          const harden = /^ {6}- uses: step-security\/harden-runner@[0-9a-f]{40}\s/.test(primeiro[0] ?? '');
          // o padrão da ação é "block": a política vai sempre escrita, para a troca ser uma decisão
          return !harden || !primeiro.some((l) => /^\s+egress-policy:\s*(audit|block)\s*$/.test(l));
        })
        .map(([nome]) => nome);
      expect(fora).toEqual([]);
    });

    it('o job que instala do npm passa pelo Secure Registry, com pelo menos 3 dias de espera', () => {
      const queInstalam = [...jobs].filter(([, linhas]) => instalaDoNpm(linhas));
      expect(queInstalam.map(([nome]) => nome)).toEqual(expect.arrayContaining(instaladores));
      const fora = queInstalam
        .filter(([, linhas]) => {
          const primeiro = semComentario(passosDoJob(linhas)[0] ?? []);
          const registro = primeiro.findIndex((l) => /^\s+secure-registry:\s*\|\s*$/.test(l));
          const bloco = registro < 0 ? [] : primeiro.slice(registro + 1);
          const dias = bloco.map((l) => /^\s+days:\s*(\d+)\s*$/.exec(l)?.[1]).find((d) => d !== undefined);
          return registro < 0 || !bloco.some((l) => /^\s+npm:\s*$/.test(l)) || Number(dias) < 3 || dias === undefined;
        })
        .map(([nome]) => nome);
      expect(fora).toEqual([]);
    });

    it('nenhum setup-node usa o cache do npm, e no job que instala ele vai desligado por escrito', () => {
      const fora: string[] = [];
      for (const [nome, linhas] of jobs) {
        for (const passo of passosDoJob(linhas)) {
          if (!/uses: actions\/setup-node@/.test(passo[0] ?? '')) continue;
          const corpo = semComentario(passo);
          if (corpo.some((l) => /^\s+cache(-dependency-path)?:/.test(l))) fora.push(`${nome}: cache`);
          if (instalaDoNpm(linhas) && !corpo.some((l) => /^\s+package-manager-cache:\s*false\s*$/.test(l))) {
            fora.push(`${nome}: sem package-manager-cache: false`);
          }
        }
      }
      expect(fora).toEqual([]);
    });
  });
});

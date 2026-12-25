/**
 * A versão do Node que a nuvem roda: os dois Dockerfiles (backend e frontend) e o CI com a MESMA versão exata, nunca
 * abaixo da correção do último boletim de segurança do Node: o de 07/12/2026 (HTTP/2, TLS e o modelo de permissões),
 * que inclui os de 10/11/2026 (HTTP/2, HTTP e TLS) e 21/10/2026 (Brotli e as autoridades da eMudhra). Guarda o erro
 * que o boletim de 21/10 achou: as imagens em `node:20-alpine`, tag flutuante de uma linha sem suporte, e o CI no 20.
 * O Node embutido no instalador do servidor da loja segue o RELEASES.md (sai com o `.exe`, sob comando).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RAIZ = join(__dirname, '..', '..', '..');
const ler = (...partes: string[]) => readFileSync(join(RAIZ, ...partes), 'utf8');

/** As linhas `FROM` de um Dockerfile, só a imagem. */
const bases = (texto: string) =>
  texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^FROM\s/i.test(l))
    .map((l) => l.split(/\s+/)[1] ?? '');

/**
 * A versão corrigida mínima de cada linha: a do boletim de 07/12/2026, que traz também as correções dos de 10/11 e
 * 21/10/2026. A 20 e as anteriores não têm correção. Boletim novo do Node → subir aqui, nas imagens e no CI (ERR-291).
 */
const MINIMA_DA_LINHA: Record<number, [number, number]> = { 22: [24, 0], 24: [24, 0], 26: [15, 0] };

function corrigida(versao: string): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(versao);
  if (!m) return false;
  const [maior, menor, correcao] = m.slice(1).map(Number) as [number, number, number];
  const minima = MINIMA_DA_LINHA[maior];
  if (!minima) return false;
  return menor > minima[0] || (menor === minima[0] && correcao >= minima[1]);
}

/**
 * A imagem com a versão exata E presa pelo digest do índice multiplataforma (AG0, A29): a tag sozinha pode ser
 * republicada com outro conteúdo; o digest não muda. O Dependabot (ecossistema docker) renova o digest da mesma tag
 * depois de 3 dias; a versão do Node muda por decisão, junto com o CI e o instalador (V69).
 */
const IMAGEM_PRESA = /^node:(\d+\.\d+\.\d+)-alpine@sha256:[0-9a-f]{64}$/;

describe('a versão do Node da nuvem (Dockerfiles e CI)', () => {
  const imagens = [...bases(ler('backend', 'Dockerfile')), ...bases(ler('frontend', 'Dockerfile'))];
  const versoesDe = (arquivo: string) =>
    [...ler('.github', 'workflows', arquivo).matchAll(/node-version:\s*['"]?([^'"\s]+)['"]?/g)].map((m) => m[1] ?? '');

  it('as quatro linhas FROM usam a mesma imagem, com a versão exata e o digest (nada de tag flutuante como node:20-alpine)', () => {
    expect(imagens).toHaveLength(4);
    expect(new Set(imagens).size).toBe(1);
    expect(imagens[0]).toMatch(IMAGEM_PRESA);
    // a régua: a tag sem o digest e a tag flutuante não valem
    expect(['node:24.24.0-alpine', 'node:24-alpine', 'node:24.24.0-alpine@sha256:abc'].filter((i) => IMAGEM_PRESA.test(i))).toEqual([]);
  });

  // o ci.yml e o roteiros.yml (os roteiros de tela, a pedido)
  it.each(['ci.yml', 'roteiros.yml'])('o %s roda na mesma versão exata das imagens', (arquivo) => {
    const daImagem = IMAGEM_PRESA.exec(imagens[0] ?? '')?.[1];
    const doArquivo = versoesDe(arquivo);
    expect(doArquivo.length).toBeGreaterThan(0);
    expect(new Set(doArquivo)).toEqual(new Set([daImagem]));
  });

  it('a versão tem a correção do boletim de 07/12/2026 (22.24.0, 24.24.0 ou 26.15.0 em diante, na mesma linha)', () => {
    const versao = IMAGEM_PRESA.exec(imagens[0] ?? '')?.[1] ?? '';
    expect(corrigida(versao)).toBe(true);
    // a régua: a linha 20 não tem correção; abaixo da mínima da linha, não vale — nem a do boletim anterior
    // (24.22.3, 10/11/2026) nem a versão comum que veio depois dela (24.23.0, sem correção de segurança)
    expect(['20.19.5', '22.23.5', '24.22.1', '24.22.3', '24.23.0', '26.13.1', '26.14.0'].filter(corrigida)).toEqual([]);
    expect(['22.24.0', '24.24.0', '24.25.0', '26.15.0'].every(corrigida)).toBe(true);
  });

  // O .exe leva o Node da pasta bundle/node, e quem o reprova é o preflight do instalador: a tabela dele é a mesma
  // desta régua — boletim novo sobe as duas juntas, senão o servidor da loja fica no Node afetado (ERR-291).
  it('o preflight do instalador da loja usa a mesma régua de mínimas (o Node do .exe)', () => {
    const achada = /const MINIMA_DA_LINHA = (\{[^}]*\});/.exec(ler('backend', 'edge', 'preflight-release.mjs'))?.[1] ?? '';
    const doPreflight = JSON.parse(achada.replace(/(\d+)\s*:/g, '"$1":')) as Record<string, [number, number]>;
    expect(doPreflight).toEqual(Object.fromEntries(Object.entries(MINIMA_DA_LINHA)));
  });

  // Avaliação de segurança de 16/11/2026: o container da tela rodava como root (o do backend já usava `USER node`).
  it('as duas imagens de execução rodam como o usuário sem privilégio (`USER node` depois do último FROM, antes do CMD)', () => {
    for (const projeto of ['backend', 'frontend']) {
      const linhas = ler(projeto, 'Dockerfile').split(/\r?\n/).map((l) => l.trim());
      const ultimoFrom = linhas.map((l, i) => (/^FROM\s/i.test(l) ? i : -1)).filter((i) => i >= 0).pop() as number;
      const execucao = linhas.slice(ultimoFrom);
      const usuario = execucao.findIndex((l) => /^USER\s+node$/i.test(l));
      const comando = execucao.findIndex((l) => /^CMD\s/i.test(l));
      expect([projeto, usuario >= 0, comando > usuario]).toEqual([projeto, true, true]);
      // nenhum USER root depois (voltaria a rodar como root)
      expect([projeto, execucao.slice(usuario + 1).some((l) => /^USER\s+(root|0)\b/i.test(l))]).toEqual([projeto, false]);
    }
  });
});

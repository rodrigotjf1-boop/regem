import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O POSTGRES QUE O INSTALADOR LEVA PARA A LOJA (10/12/2026). O .exe copia bundle/pgsql por cima dos executáveis da loja.
// Outra versão PRINCIPAL não abre o banco da loja (pede pg_upgrade ou dump e restauração) e o instalador cairia no
// "último recurso" (banco vazio, o antigo guardado ao lado); abaixo da mínima, a loja fica sem as correções de segurança.
// O preflight do release (seção 8) reprova os dois pela regra de edge/pg-do-instalador.mjs — a mesma que este teste roda.
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const MODULO = join(EDGE, 'pg-do-instalador.mjs');

/** Roda a regra de verdade (ESM) num Node à parte — o jest roda em CommonJS —, todos os casos numa chamada só. */
function conferir(casos: Record<string, any>): Record<string, { ok: string[]; erros: string[] }> {
  const pasta = mkdtempSync(join(tmpdir(), 'regem-pg-instalador-'));
  try {
    const entrada = join(pasta, 'casos.json');
    writeFileSync(entrada, JSON.stringify(casos));
    const runner = join(pasta, 'run.mjs');
    writeFileSync(
      runner,
      `import { readFileSync } from 'node:fs';\n` +
        `import { conferirPgDoInstalador } from ${JSON.stringify(pathToFileURL(MODULO).href)};\n` +
        `const casos = JSON.parse(readFileSync(process.argv[2], 'utf8'));\n` +
        `const saida = {};\n` +
        `for (const [nome, c] of Object.entries(casos)) saida[nome] = conferirPgDoInstalador(c);\n` +
        `console.log(JSON.stringify(saida));\n`,
    );
    const r = spawnSync(process.execPath, [runner, entrada], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`o módulo falhou: ${r.stderr}`);
    return JSON.parse(r.stdout.trim());
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

const saidas = (v: string) => ({
  postgres: `postgres (PostgreSQL) ${v}`,
  pgDump: `pg_dump (PostgreSQL) ${v}`,
  pgRestore: `pg_restore (PostgreSQL) ${v}`,
  temLib: true,
  temShare: true,
});

describe('Postgres do instalador da loja (preflight, seção 8)', () => {
  let r: Record<string, { ok: string[]; erros: string[] }>;
  beforeAll(() => {
    r = conferir({
      atual: saidas('17.12'),
      maisNova: saidas('17.13'),
      abaixo: saidas('17.10'),
      dezenove: saidas('19.0'),
      dezoito: saidas('18.7'),
      dumpDiferente: { ...saidas('17.12'), pgDump: 'pg_dump (PostgreSQL) 17.10' },
      restoreSemVersao: { ...saidas('17.12'), pgRestore: null },
      ilegivel: { ...saidas('17.12'), postgres: 'acesso negado' },
      semLib: { ...saidas('17.12'), temLib: false },
      semShare: { ...saidas('17.12'), temShare: false },
    });
  });

  it('aprova a 17.12 e a menor mais nova da linha 17, com pg_dump e pg_restore da mesma versão', () => {
    expect(r.atual.erros).toEqual([]);
    expect(r.atual.ok).toEqual(expect.arrayContaining([expect.stringContaining('postgres.exe do pacote = 17.12'), 'pg_dump.exe = 17.12', 'pg_restore.exe = 17.12']));
    expect(r.maisNova.erros).toEqual([]);
  });

  it('reprova a 17.10 de hoje: abaixo da mínima da linha', () => {
    expect(r.abaixo.erros).toHaveLength(1);
    expect(r.abaixo.erros[0]).toContain('= 17.10, abaixo da 17.12');
  });

  it('reprova outra versão PRINCIPAL (19, 18): o banco da loja não abre com ela', () => {
    for (const caso of [r.dezenove, r.dezoito]) {
      expect(caso.ok.some((m) => m.startsWith('postgres.exe'))).toBe(false);
      expect(caso.erros[0]).toContain('de outra versão principal');
      expect(caso.erros[0]).toContain('o instalador começaria um banco vazio');
    }
  });

  it('reprova pg_dump ou pg_restore de outra versão, ou sem versão lida (o backup usa a ferramenta do servidor)', () => {
    expect(r.dumpDiferente.erros).toEqual([expect.stringContaining('pg_dump.exe do pacote = 17.10, diferente do postgres.exe (17.12)')]);
    expect(r.restoreSemVersao.erros).toEqual([expect.stringContaining('não li a versão do pg_restore.exe')]);
  });

  it('reprova o postgres.exe ilegível e o pacote sem lib ou sem share', () => {
    expect(r.ilegivel.erros).toEqual([expect.stringContaining('não li a versão do postgres.exe')]);
    expect(r.semLib.erros).toEqual([expect.stringContaining('bundle/pgsql/lib ausente')]);
    expect(r.semShare.erros).toEqual([expect.stringContaining('bundle/pgsql/share ausente')]);
  });

  it('o preflight chama a regra e reprova pelo erro dela', () => {
    const preflight = readFileSync(join(EDGE, 'preflight-release.mjs'), 'utf8');
    expect(preflight).toContain("import { conferirPgDoInstalador } from './pg-do-instalador.mjs';");
    expect(preflight).toMatch(/for \(const m of pg\.erros\) erro\(m\);/);
  });

  it('o instalador troca o conjunto inteiro do Postgres (ignoreversion, ERR-323) e a regra não vai para a loja', () => {
    const linhas = readFileSync(join(EDGE, 'regem-edge.iss'), 'utf8').split(/\r?\n/);
    for (const pasta of ['bin', 'lib', 'share']) {
      const linha = linhas.find((l) => l.startsWith(`Source: "bundle\\pgsql\\${pasta}\\*"`));
      expect(linha).toBeDefined();
      expect(linha).toMatch(/Flags: [^;]*\bignoreversion\b/);
    }
    expect(readFileSync(join(EDGE, 'package.mjs'), 'utf8')).toMatch(/FERRAMENTAS_DISTRIBUICAO = new Set\(\[[^\]]*'pg-do-instalador\.mjs'/);
  });
});

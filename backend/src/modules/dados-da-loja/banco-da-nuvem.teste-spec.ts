import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { Client } from 'pg';

// UM BANCO COM TODAS AS MIGRATIONS, no modo da NUVEM, só do arquivo de teste que o pede. O banco dividido do CI é de LOJA: não tem as tabelas
// só da nuvem, e a prova de que o "apagar" alcança cada tabela pede todas. Nada se reaplica no banco dividido (V6, ERR-451).
//
// `TEST_PG_NUVEM_URL`: um banco já montado assim (no PC, para não esperar as migrations a cada volta). Aí nada se cria nem se apaga.

const RAIZ = join(__dirname, '..', '..', '..', '..');
const APLICAR = join(RAIZ, 'backend', 'scripts', 'apply-all-local.mjs');

export interface BancoDaNuvem {
  url: string;
  fechar: () => Promise<void>;
}

/** `nome`: letras minúsculas, o do arquivo de teste. Pede `TEST_PG_URL` com um usuário que possa criar banco. */
export async function bancoDaNuvem(nome: string): Promise<BancoDaNuvem> {
  const pronto = process.env.TEST_PG_NUVEM_URL?.trim();
  if (pronto) return { url: pronto, fechar: async () => undefined };

  const geral = process.env.TEST_PG_URL as string;
  const banco = `regem_${nome}_${process.pid}_${Date.now()}`;
  const url = new URL(geral);
  url.pathname = `/${banco}`;
  const noGeral = async (comando: string, antes?: (c: Client) => Promise<void>) => {
    const c = new Client({ connectionString: geral });
    await c.connect();
    try {
      await antes?.(c);
      await c.query(comando);
    } finally {
      await c.end();
    }
  };
  // O `pool.end()` do teste volta antes de o servidor encerrar as sessões, e o `force` derrubava uma delas no meio do fim: o último teste reprovava com
  // "terminating connection due to administrator command" (LIC-963). Espera até 10 s que saiam sozinhas; o `force` fica para a que ninguém fechou.
  const semSessoes = async (c: Client): Promise<void> => {
    for (let i = 0; i < 100; i++) {
      const { rows } = await c.query('select count(*)::int as n from pg_stat_activity where datname = $1', [banco]);
      if (!rows[0].n) return;
      await new Promise((ok) => setTimeout(ok, 100));
    }
  };
  const fechar = () => noGeral(`drop database if exists "${banco}" with (force)`, semSessoes).catch(() => undefined);

  await noGeral(`create database "${banco}"`);
  try {
    // O papel da separação por empresa é do SERVIDOR, não do banco: dois arquivos montando bancos ao mesmo tempo não disputam a criação dele.
    await noGeral(`do $$ begin create role regem_rls nologin; exception when duplicate_object or unique_violation then null; end $$`);
    await aplicarTudo(url.toString());
  } catch (e) {
    await fechar();
    throw e;
  }
  return { url: url.toString(), fechar };
}

/** Pelo mesmo script do CI e do instalador, da raiz do repositório: ele leria o `.env.local` da pasta em que roda, e na raiz não há um. */
function aplicarTudo(url: string): Promise<void> {
  return new Promise((ok, falha) => {
    const p = spawn(process.execPath, [APLICAR], {
      cwd: RAIZ, env: { ...process.env, DATABASE_URL: url, EDGE_MODE: '' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let saida = '';
    p.stdout.on('data', (d) => (saida += d));
    p.stderr.on('data', (d) => (saida += d));
    p.on('error', falha);
    p.on('close', (codigo) => (codigo === 0 ? ok() : falha(new Error(`as migrations do banco da nuvem falharam:\n${saida.slice(-2000)}`))));
  });
}

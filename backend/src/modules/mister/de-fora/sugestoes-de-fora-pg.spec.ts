import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bancoDaNuvem, type BancoDaNuvem } from '../../dados-da-loja/banco-da-nuvem.teste-spec';
import { PortaDeTeste } from './casa-de-fora.teste-spec';
import { provaDaConferencia } from './conferir-pg.teste-spec';
import { provaDaPorta } from './porta-de-fora-pg.teste-spec';
import { provaDasTelas } from './telas-de-fora-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS SUGESTÕES DOS OUTROS SISTEMAS contra o Postgres de verdade (mig 671). Um banco só, com todas as migrations da nuvem; cada parte tem as empresas e o
// arquivo dela. Tudo inventado.
const URL_PG = process.env.TEST_PG_URL?.trim();
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('sugestoes-de-fora-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

descrever('as sugestões dos outros sistemas (Postgres)', () => {
  let nuvem: BancoDaNuvem;
  let porta: PortaDeTeste;
  beforeAll(async () => {
    nuvem = await bancoDaNuvem('defora');
    porta = new PortaDeTeste(nuvem, `de_fora_${process.pid}`);
    await porta.subir();
  }, 400_000);
  afterAll(async () => {
    await porta?.descer();
    await nuvem?.fechar();
  }, 60_000);

  it('a 671 roda de novo sem mexer no que já existe, e a conferência dela vem inteira certa', async () => {
    const texto = readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'database', 'migrations', '671_sugestoes_de_fora.sql'), 'utf8');
    for (let vez = 0; vez < 2; vez++) {
      const r: any = await porta.pool.query(texto);
      const conferencia = r[r.length - 1].rows;
      expect(conferencia).toHaveLength(5);
      expect(conferencia.filter((l: any) => l.ok !== true)).toEqual([]);
    }
  });

  provaDaPorta(() => porta);
  provaDaConferencia(() => porta);
  provaDasTelas(() => porta);
});

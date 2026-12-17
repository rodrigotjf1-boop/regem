import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { apagarEsquemaDeTeste } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// K-L1 (lateral da frente J na frente K da auditoria do Edge, PDF 345cb252 — a mistura do EDGE-R1-126 pelo caminho do daemon): o
// `updateCheck()` do `sync-daemon.mjs` gravava a oferta da atualização em quatro `setState` soltos a cada batida, sem a data da
// verificação — a falha só na gravação das notas deixava a versão nova com o endereço novo e as notas da anterior, e sem versão nova o
// endereço e as notas da oferta anterior ficavam. Agora a oferta inteira (versão, endereço, notas, recolhimento e QUANDO foi obtida)
// vai numa instrução só, como a verificação da tela (`EdgeService.gravarOferta`). A função de verdade, extraída do arquivo; Postgres
// de verdade, num schema só deste teste (o `sync_state` não tem empresa: nenhuma outra spec o enxerga — ERR-990). A prova no código
// antigo roda este mesmo arquivo contra o daemon de antes (sem `gravarEstados`: o teste não depende dela).

const FONTE = readFileSync(join(__dirname, '..', '..', '..', 'edge', 'sync-daemon.mjs'), 'utf8').replace(/\r\n/g, '\n');

/** O texto de uma função de topo do daemon (da assinatura ao `}` da coluna 0), ou null se ela não existe nesta versão. */
function trechoDaFuncao(assinatura: string): string | null {
  const ini = FONTE.indexOf(assinatura);
  if (ini < 0) return null;
  const fim = FONTE.indexOf('\n}\n', ini);
  if (fim < 0) throw new Error(`sync-daemon.mjs: o fim de ${assinatura} não foi achado`);
  return FONTE.slice(ini, fim + 2);
}

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('oferta-do-daemon-r1.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

descrever('a oferta da atualização no daemon, numa instrução só (K-L1)', () => {
  const SCHEMA = `teste_oferta_daemon_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA}` });
  const avisos: string[] = [];
  const consoleFalso = { warn: (m: string) => avisos.push(String(m)), log: () => undefined, error: () => undefined };

  /** O `setState` do daemon (o de antes grava a oferta por ele). */
  async function setState(k: string, v: string) {
    await pool.query(`insert into sync_state(chave,valor) values($1,$2) on conflict(chave) do update set valor=$2`, [k, v]);
  }
  async function oferta() {
    // A revisão da oferta (EDGE-R2-27) fica de fora: este teste é da mistura das cinco chaves (K-L1).
    const r = await pool.query(
      `select chave, valor from sync_state where chave like 'update\\_%' and chave <> 'update_oferta_revisao' order by chave`,
    );
    return Object.fromEntries(r.rows.map((x: any) => [x.chave, x.valor]));
  }
  function updateCheckDoDaemon() {
    const partes = [
      trechoDaFuncao('async function gravarEstados('), // o daemon de antes não tem
      trechoDaFuncao('function revisaoDaOferta('), // EDGE-R2-27 (idem)
      trechoDaFuncao('async function gravarOfertaDaAtualizacao('), // EDGE-R2-27 (idem)
      FONTE.includes('\nlet ultimoAvisoDaAtualizacao') ? "let ultimoAvisoDaAtualizacao = '';" : null,
      trechoDaFuncao('async function updateCheck('),
    ].filter((p): p is string => !!p);
    if (!partes.some((p) => p.startsWith('async function updateCheck('))) throw new Error('sync-daemon.mjs mudou: updateCheck() não encontrada');
    const fabrica = new Function('pool', 'setState', 'fetchT', 'CLOUD', 'TOKEN', 'process', 'console', `${partes.join('\n')}\nreturn updateCheck;`);
    return fabrica(
      pool,
      setState,
      async () => {
        throw new Error('o teste passa a oferta pronta (a carona da batida)');
      },
      'https://nuvem.teste/api/v1',
      'token-do-servidor',
      { env: { APP_VERSION: '1.32.1' } },
      consoleFalso,
    ) as (j: any) => Promise<void>;
  }

  beforeAll(async () => {
    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(`create table sync_state (chave text primary key, valor text)`);
    // A falha no meio da oferta (o disco cheio, a conexão que cai): a gravação das notas da 1.32.3 é recusada.
    await pool.query(`create function recusa_notas() returns trigger language plpgsql as $$
      begin
        if new.chave = 'update_notas' and new.valor = 'notas da 1.32.3' then raise exception 'falha simulada nas notas'; end if;
        return new;
      end $$`);
    await pool.query(`create trigger recusa_notas before insert or update on sync_state for each row execute function recusa_notas()`);
  });
  afterAll(async () => {
    await pool.query(apagarEsquemaDeTeste(SCHEMA));
    await pool.end();
  });

  it('a falha nas notas não deixa a mistura: a versão, o endereço, as notas e o recolhimento ficam todos como estavam', async () => {
    const anterior = {
      update_atual_recolhida: '',
      update_disponivel: '1.32.2',
      update_notas: 'notas da 1.32.2',
      update_url: 'https://cdn.teste/regem-edge-1.32.2.zip',
      update_verificado_em: '2026-12-07T10:00:00.000Z',
    };
    for (const [k, v] of Object.entries(anterior)) await setState(k, v);
    const updateCheck = updateCheckDoDaemon();
    await updateCheck({
      atualizar: true,
      ultima: '1.32.3',
      url: 'https://cdn.teste/regem-edge-1.32.3.zip',
      notas: 'notas da 1.32.3',
      versaoAtualRecolhida: true,
    });
    // Antes: { update_disponivel: '1.32.3', update_url: '…1.32.3.zip', update_notas: 'notas da 1.32.2', … } — a mistura.
    expect(await oferta()).toEqual(anterior);

    // A oferta seguinte que grava: as cinco chaves juntas, com QUANDO foi obtida.
    const antes = Date.now();
    await updateCheck({ atualizar: true, ultima: '1.32.4', url: 'https://cdn.teste/regem-edge-1.32.4.zip', notas: 'notas da 1.32.4' });
    const nova = await oferta();
    expect(nova).toMatchObject({
      update_atual_recolhida: '',
      update_disponivel: '1.32.4',
      update_notas: 'notas da 1.32.4',
      update_url: 'https://cdn.teste/regem-edge-1.32.4.zip',
    });
    expect(Date.parse(nova.update_verificado_em)).toBeGreaterThanOrEqual(antes); // antes: a data da verificação não mudava

    // Sem versão nova: o endereço e as notas também saem (antes ficavam os da oferta anterior).
    await updateCheck({ atualizar: false, versaoAtualRecolhida: true });
    expect(await oferta()).toMatchObject({ update_disponivel: '', update_url: '', update_notas: '', update_atual_recolhida: '1' });
  });

  it('o aviso da nuvem (EDGE-R1-106, a versão publicada com a assinatura vencida) vai ao log uma vez, quando muda', async () => {
    const updateCheck = updateCheckDoDaemon();
    avisos.length = 0;
    // O texto que a nuvem manda (`EdgeService.atualizacao`) quando nada válido mais novo sobrou.
    const aviso =
      'A versão 1.32.5 está publicada, mas a assinatura dela venceu — a distribuição precisa assinar de novo. ' +
      'Nenhuma outra versão mais nova está liberada com assinatura válida.';
    await updateCheck({ atualizar: false, aviso });
    await updateCheck({ atualizar: false, aviso });
    expect(avisos.filter((a) => a.includes(aviso))).toHaveLength(1);
  });
});

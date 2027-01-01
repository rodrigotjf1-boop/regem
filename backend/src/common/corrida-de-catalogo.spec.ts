import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Client } from 'pg';
import {
  SO_QUANDO_FALTA_A_COLUNA,
  SO_QUANDO_FALTA_A_TABELA,
  TRAVA_DA_EMPRESA,
  apagarEsquemaDeTeste,
  comEsperaCurta,
  comTravaDaEmpresa,
  ehCorridaDeCatalogo,
  migrationJaCriada,
  repetirNaCorridaDeCatalogo,
  travaParaApagarEsquema,
} from './corrida-de-catalogo';

describe('corrida de catálogo nas specs (ERR-194)', () => {
  const corrida = () => new Error('could not open relation with OID 21779');

  // O impasse entre duas specs no meio da mesma migration: vale o CÓDIGO (a mensagem muda com o idioma do servidor).
  const impasse = (mensagem: string) => Object.assign(new Error(mensagem), { code: '40P01' });

  it('reconhece só o erro da corrida', () => {
    expect(ehCorridaDeCatalogo(corrida())).toBe(true);
    expect(ehCorridaDeCatalogo(new Error('relation "cupom" does not exist'))).toBe(false);
    expect(ehCorridaDeCatalogo(undefined)).toBe(false);
  });

  it('reconhece o impasse pelo código, em qualquer idioma — e nenhum outro código', () => {
    expect(ehCorridaDeCatalogo(impasse('deadlock detected'))).toBe(true);
    expect(ehCorridaDeCatalogo(impasse('impasse detectado'))).toBe(true);
    // a mensagem sozinha não basta, nem outro erro de concorrência (a linha duplicada)
    expect(ehCorridaDeCatalogo(new Error('deadlock detected'))).toBe(false);
    expect(ehCorridaDeCatalogo(new Error('canceling statement due to lock timeout'))).toBe(false);
    expect(ehCorridaDeCatalogo(Object.assign(new Error('duplicate key value'), { code: '23505' }))).toBe(false);
  });

  // ERR-405: a migration (360 em diante) desiste da espera em 5 s (`set local lock_timeout`); no banco dividido do CI,
  // a outra spec segura a tabela mais que isso — vale o CÓDIGO, e a saída é rodar de novo, como no impasse.
  it('a desistência da espera da migration (55P03) também roda de novo', async () => {
    const desistiu = Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' });
    expect(ehCorridaDeCatalogo(desistiu)).toBe(true);
    let vezes = 0;
    const r = await repetirNaCorridaDeCatalogo(async () => {
      vezes++;
      if (vezes < 3) throw desistiu;
      return 'aplicada';
    }, 4, 1);
    expect(r).toBe('aplicada');
    expect(vezes).toBe(3);
  });

  it('roda de novo depois do impasse', async () => {
    let vezes = 0;
    const r = await repetirNaCorridaDeCatalogo(async () => {
      vezes++;
      if (vezes === 1) throw impasse('impasse detectado');
      return 'ok';
    }, 4, 1);
    expect(r).toBe('ok');
    expect(vezes).toBe(2);
  });

  it('roda de novo quando a corrida acontece e devolve o resultado da vez que deu certo', async () => {
    let vezes = 0;
    const r = await repetirNaCorridaDeCatalogo(async () => {
      vezes++;
      if (vezes < 3) throw corrida();
      return 'ok';
    }, 4, 1);
    expect(r).toBe('ok');
    expect(vezes).toBe(3);
  });

  it('qualquer outro erro sobe na primeira vez', async () => {
    let vezes = 0;
    await expect(
      repetirNaCorridaDeCatalogo(async () => {
        vezes++;
        throw new Error('syntax error at or near "alter"');
      }, 4, 1),
    ).rejects.toThrow('syntax error');
    expect(vezes).toBe(1);
  });

  it('desiste depois das tentativas e sobe o erro da corrida', async () => {
    let vezes = 0;
    await expect(
      repetirNaCorridaDeCatalogo(async () => {
        vezes++;
        throw corrida();
      }, 3, 1),
    ).rejects.toThrow('could not open relation with OID');
    expect(vezes).toBe(3);
  });
});

describe('a trava da empresa na frente da migration (ERR-377)', () => {
  it('o prefixo trava `empresa` antes de qualquer outra instrução do texto', () => {
    expect(TRAVA_DA_EMPRESA).toBe('lock table empresa in share row exclusive mode');
    expect(comTravaDaEmpresa('alter table x add column if not exists y int')).toBe(
      'lock table empresa in share row exclusive mode;\nalter table x add column if not exists y int',
    );
  });

  it('pedaço sem instrução (só comentário, do corte por `;`) volta como veio — a trava sozinha o Postgres recusa', () => {
    for (const s of ['-- 210 · entregador_saida: o cabeçalho\n-- mais comentário', '/* bloco */ \n ', '  ;  ', ''])
      expect(comTravaDaEmpresa(s)).toBe(s);
    expect(comTravaDaEmpresa('-- cabeçalho\ncreate index if not exists i on t (c)')).toBe(
      'lock table empresa in share row exclusive mode;\n-- cabeçalho\ncreate index if not exists i on t (c)',
    );
  });

  it('a espera curta troca só o tempo que a migration já traz, e deixa o resto do texto como está (ERR-2083)', () => {
    expect(comEsperaCurta("-- cabeçalho\nset local lock_timeout = '5s';\nalter table x add column if not exists y int;")).toBe(
      "-- cabeçalho\nset local lock_timeout = '300ms';\nalter table x add column if not exists y int;",
    );
    expect(comEsperaCurta('alter table x add column if not exists y int')).toBe('alter table x add column if not exists y int');
  });

  // Vistoria: toda spec do schema COMUM que executa o texto de um arquivo (`.query(readFileSync(…))`, `q(readFileSync(…))`)
  // passa o texto por `comTravaDaEmpresa`. Ficam de fora as de schema próprio (`search_path`, `SCHEMA = …`: não tocam na
  // `empresa` comum) e as que travam `empresa` logo depois do `begin` — as que inserem empresa e depois rodam a migration
  // na MESMA transação (a 330 e a 332): ali a trava junto da migration viria tarde (duas delas ao mesmo tempo se
  // esperariam). O texto guardado numa variável (`c.query(sql330)`) a vistoria não vê: vale a regra (V9).
  const executaArquivoSemTrava = (linha: string) => /\b(query|q)\(\s*readFileSync\(/.test(linha);

  it('a vistoria reconhece o jeito de executar a migration sem a trava, e não o jeito com a trava', () => {
    const sem = ['await c.query(', 'readFileSync(MIG(arq), "utf8"));'].join('');
    const semNoQ = ['await q(', 'readFileSync(join(MIG, f), "utf8"));'].join('');
    const com = ['await c.query(comTravaDaEmpresa(', 'readFileSync(MIG(arq), "utf8")));'].join('');
    expect([sem, semNoQ, com].map(executaArquivoSemTrava)).toEqual([true, true, false]);
  });

  it('nenhuma spec do schema comum executa arquivo de migration sem a trava da empresa', () => {
    const raiz = join(__dirname, '..');
    const specs = (readdirSync(raiz, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.spec.ts') && basename(f) !== basename(__filename))
      .map((f) => join(raiz, f));
    expect(specs.length).toBeGreaterThan(300); // a varredura leu a pasta de verdade
    const semTrava: string[] = [];
    let comTrava = 0;
    for (const arq of specs) {
      const texto = readFileSync(arq, 'utf8');
      comTrava += texto.split('comTravaDaEmpresa(').length - 1;
      if (/search_path|SCHEMA = /.test(texto) || texto.includes('query(TRAVA_DA_EMPRESA)')) continue;
      texto.split(/\r?\n/).forEach((linha, i) => {
        if (executaArquivoSemTrava(linha)) semTrava.push(`${arq.slice(raiz.length + 1).replace(/\\/g, '/')}:${i + 1}`);
      });
    }
    expect(comTrava).toBeGreaterThanOrEqual(30); // as specs que aplicam migration foram achadas
    expect(semTrava).toEqual([]);
  });

  // A de schema próprio também cruza com as outras quando a tabela que ela cria aponta para fora (`colaborador`, `empresa`):
  // só UMA tabela da 594, sem a trava, derrubou a `mister-cozinha-avisos-pg` (CI de 30/12). Aqui não há exceção de schema.
  it('a tabela tirada de uma migration (`soATabela`) também vai com a trava, em qualquer schema', () => {
    const solta = (linha: string) => /\b(query|q)\(\s*soATabela\(/.test(linha);
    expect([['await this.q(', 'soATabela(m, t));'].join(''), 'await this.aplicarTexto(soATabela(m, t));'].map(solta)).toEqual([true, false]);
    const raiz = join(__dirname, '..');
    const linhas = (readdirSync(raiz, { recursive: true }) as string[])
      .filter((f) => f.endsWith('spec.ts') && basename(f) !== basename(__filename))
      .flatMap((f) => readFileSync(join(raiz, f), 'utf8').split(/\r?\n/).map((l, i) => ({ onde: `${f.replace(/\\/g, '/')}:${i + 1}`, l })));
    expect(linhas.filter(({ l }) => /aplicarTexto\(soATabela\(/.test(l)).length).toBeGreaterThanOrEqual(2); // a varredura as achou
    expect(linhas.filter(({ l }) => solta(l)).map(({ onde }) => onde)).toEqual([]);
  });
});

describe('o drop do schema próprio de uma spec trava as tabelas de fora primeiro (ERR-1798)', () => {
  it('o texto trava as tabelas de fora do schema e depois apaga, numa consulta só', () => {
    const trava = travaParaApagarEsquema('teste_x_1');
    expect(trava).toContain("n.nspname = 'teste_x_1'");
    expect(trava).toContain('r.relnamespace <> n.oid'); // só as de FORA do schema
    expect(trava).toContain('order by 1'); // da mais antiga para a mais nova: a mãe antes da filha
    expect(trava).toContain('in access exclusive mode nowait'); // o modo que o drop pede para tirar a FK, sem esperar (ERR-1991)
    expect(apagarEsquemaDeTeste('teste_x_1')).toBe(`${trava};\ndrop schema if exists teste_x_1 cascade`);
  });

  it('nome fora do padrão (maiúscula, hífen, aspas, vazio) é recusado antes de virar SQL', () => {
    for (const ruim of ['Teste_x', 'teste-x', "teste'; drop table empresa; --", '1teste', ''])
      expect(() => apagarEsquemaDeTeste(ruim)).toThrow(/fora do padrão/);
  });

  // Vistoria: toda spec apaga o schema dela por `apagarEsquemaDeTeste` — o `drop schema` solto (fora de comentário) reprova.
  const apagaSchemaSolto = (linha: string) => /\bdrop\s+schema\b/i.test(linha) && !/^\s*(\/\/|\*|\/\*)/.test(linha);

  it('a vistoria reconhece o drop solto, e não o comentário nem o drop pela função', () => {
    const solto = ['await q(`drop ', 'schema if exists ${s} cascade`);'].join('');
    const comentario = ['  // o `drop ', 'schema` do fim entrava em impasse'].join('');
    const certo = 'await q(apagarEsquemaDeTeste(s));';
    expect([solto, comentario, certo].map(apagaSchemaSolto)).toEqual([true, false, false]);
  });

  it('nenhuma spec apaga o schema dela sem a trava das tabelas de fora', () => {
    const raiz = join(__dirname, '..');
    const specs = (readdirSync(raiz, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.spec.ts') && basename(f) !== basename(__filename))
      .map((f) => join(raiz, f));
    expect(specs.length).toBeGreaterThan(300); // a varredura leu a pasta de verdade
    const soltos: string[] = [];
    let pelaFuncao = 0;
    for (const arq of specs) {
      const texto = readFileSync(arq, 'utf8');
      pelaFuncao += texto.split('apagarEsquemaDeTeste(').length - 1;
      texto.split(/\r?\n/).forEach((linha, i) => {
        if (apagaSchemaSolto(linha)) soltos.push(`${arq.slice(raiz.length + 1).replace(/\\/g, '/')}:${i + 1}`);
      });
    }
    expect(pelaFuncao).toBeGreaterThanOrEqual(80); // as specs com schema próprio foram achadas
    expect(soltos).toEqual([]);
  });
});

// O mecanismo no Postgres: com a trava presa por quem aplica a migration, quem apaga uma empresa em cascata para na
// PORTA (`empresa`), sem segurar filha nenhuma — e por isso não fecha ciclo com as travas que a migration pega depois.
// Sem a trava (o prefixo vazio), o `delete` passa direto e este teste falha. O impasse em si foi reproduzido à parte
// (ERR-377), não aqui: provocar impasse no banco dividido do CI derrubaria outra spec.
const URL_PG = process.env.TEST_PG_URL;
const descreverPg = URL_PG ? describe : describe.skip;

descreverPg('a trava da empresa contra a limpeza em cascata (ERR-377, Postgres)', () => {
  it('quem apaga a empresa espera na porta, sem segurar filha nenhuma, até a migration terminar', async () => {
    const m = new Client({ connectionString: URL_PG }); // a spec que aplica a migration
    const d = new Client({ connectionString: URL_PG }); // a outra spec, limpando a empresa dela
    await m.connect();
    await d.connect();
    const t = randomUUID();
    try {
      await d.query(`insert into empresa (id, nome) values ($1, 'teste trava da empresa (ERR-377)')`, [t]);
      const [{ pid }] = (await d.query('select pg_backend_pid() as pid')).rows;
      await m.query('begin');
      await m.query(comTravaDaEmpresa('select 1'));
      const apagar = d.query('delete from empresa where id = $1', [t]);
      let espera: { tabela: string; mode: string }[] = [];
      for (let i = 0; i < 100 && !espera.length; i++) {
        await new Promise((r) => setTimeout(r, 50));
        espera = (
          await m.query(
            `select relation::regclass::text as tabela, mode from pg_locks
              where pid = $1 and locktype = 'relation' and not granted`,
            [pid],
          )
        ).rows;
      }
      expect(espera).toEqual([{ tabela: 'empresa', mode: 'RowExclusiveLock' }]);
      const filhas = (
        await m.query(
          `select count(*)::int as n from pg_locks l
             join pg_constraint c on c.conrelid = l.relation and c.contype = 'f' and c.confrelid = 'empresa'::regclass
            where l.pid = $1 and l.granted`,
          [pid],
        )
      ).rows[0].n;
      expect(filhas).toBe(0);
      await m.query('commit');
      await apagar;
      expect((await m.query('select count(*)::int as n from empresa where id = $1', [t])).rows[0].n).toBe(0);
    } finally {
      await m.query('rollback').catch(() => {});
      await m.query('delete from empresa where id = $1', [t]).catch(() => {});
      await m.end();
      await d.end();
    }
  }, 60_000);

  // Duas tabelas de fora (ERR-1991): a transação de outra spec gravou na segunda e vai ler a primeira. Quem apaga o schema
  // não pode segurar a primeira enquanto a segunda está ocupada. As tabelas são só deste teste: nada do banco dividido trava.
  it('o drop não segura uma tabela de fora enquanto espera a outra: a transação da outra spec segue, e o schema sai depois', async () => {
    const sufixo = randomUUID().replace(/-/g, '').slice(0, 12);
    const [fora, esq] = [`teste_fora_${sufixo}`, `teste_err1991_${sufixo}`];
    const m = new Client({ connectionString: URL_PG }); // a spec que apaga o schema dela
    const d = new Client({ connectionString: URL_PG }); // a outra spec, com a transação aberta
    await m.connect();
    await d.connect();
    try {
      await m.query(`create schema ${fora}`);
      await m.query(`create table ${fora}.primeira (id int primary key)`);
      await m.query(`create table ${fora}.segunda (id int primary key)`);
      await m.query(`create schema ${esq}`);
      await m.query(`create table ${esq}.filha (a int references ${fora}.primeira(id), b int references ${fora}.segunda(id))`);
      const [{ pid }] = (await m.query('select pg_backend_pid() as pid')).rows;

      await d.query('begin');
      await d.query(`insert into ${fora}.segunda (id) values (1)`);
      const apagar = m.query(apagarEsquemaDeTeste(esq));
      apagar.catch(() => undefined); // quem confere é o `await` do fim
      // Espera quem apaga esbarrar na segunda: dormindo entre uma volta e outra, ou (como era antes) na fila da trava.
      let esbarrou = false;
      for (let i = 0; i < 200 && !esbarrou; i++) {
        await new Promise((r) => setTimeout(r, 20));
        esbarrou = (await d.query(`select 1 from pg_stat_activity where pid = $1 and (wait_event = 'PgSleep' or wait_event_type = 'Lock')`, [pid])).rows.length > 0;
      }
      expect(esbarrou).toBe(true);
      // Aqui estava o impasse: a primeira, presa por quem apaga, e quem apaga esperando a segunda.
      await d.query(`set local lock_timeout = '900ms'`);
      expect((await d.query(`select count(*)::int as n from ${fora}.primeira`)).rows).toEqual([{ n: 0 }]);
      await d.query('commit');
      await apagar;
      expect((await d.query('select 1 from pg_namespace where nspname = $1', [esq])).rows).toEqual([]);
    } finally {
      await d.query('rollback').catch(() => {});
      await m.query(apagarEsquemaDeTeste(esq)).catch(() => {});
      await m.query(apagarEsquemaDeTeste(fora)).catch(() => {});
      await m.end();
      await d.end();
    }
  }, 60_000);

  // A limpeza que apaga PESSOAS não passa pela `empresa`: segura a `colaborador` e desce a cascata até a tabela que a
  // migration já alterou, e a migration espera a `colaborador` para criar a FK. Com os 5 s quem cai é a limpeza, que não
  // repete (a `leitor-pg`, CI de 31/12); com a espera curta quem desiste é a migration.
  it.each([
    ['com os 5 s da migration, a limpeza da vizinha cai no impasse', (sql: string) => sql, { migration: null, limpeza: '40P01' }],
    ['com a espera curta, quem desiste é a migration, e a limpeza termina', comEsperaCurta, { migration: '55P03', limpeza: null }],
  ])('apagar pessoas no meio da migration: %s (ERR-2083)', async (_nome, espera, esperado) => {
    const esq = `teste_err2083_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const m = new Client({ connectionString: URL_PG }); // a bancada que aplica a migration
    const d = new Client({ connectionString: URL_PG }); // a vizinha, limpando as pessoas dela
    await m.connect();
    await d.connect();
    const codigo = (p: Promise<unknown>): Promise<string | null> => p.then(() => null, (e) => String(e?.code ?? e));
    try {
      await m.query(`create schema ${esq}`);
      await m.query(`create table ${esq}.pessoa (id int primary key)`);
      await m.query(`create table ${esq}.papel (id int primary key, pessoa_id int references ${esq}.pessoa(id) on delete cascade)`);
      await m.query(`insert into ${esq}.pessoa values (1)`);
      const [{ pid }] = (await d.query('select pg_backend_pid() as pid')).rows;
      // Quem percebe o impasse é quem olha: cada sessão olha UMA vez, depois do `deadlock_timeout` dela. Com o 1 s de fábrica, a máquina lenta que
      // demora a mandar o comando da migration troca a vítima (CI de 01/01). Aqui a limpeza olha aos 3 s, e a migration não chega a olhar.
      await d.query(`set deadlock_timeout = '3s'`);
      await m.query(`set deadlock_timeout = '30s'`);
      await m.query('begin');
      await m.query(espera(`set local lock_timeout = '5s';\nalter table ${esq}.papel add column nota text;`));
      const limpeza = codigo(d.query(`delete from ${esq}.pessoa where id = 1`));
      let presa = false;
      for (let i = 0; i < 100 && !presa; i++) {
        presa = (await m.query('select pg_backend_pid() = any(pg_blocking_pids($1)) as presa', [pid])).rows[0].presa;
        if (!presa) await new Promise((r) => setTimeout(r, 10));
      }
      expect(presa).toBe(true);
      const migration = await codigo(m.query(`create table ${esq}.afastamento (pessoa_id int references ${esq}.pessoa(id))`));
      await m.query(migration ? 'rollback' : 'commit');
      expect({ migration, limpeza: await limpeza }).toEqual(esperado);
    } finally {
      await m.query('rollback').catch(() => {});
      await m.query(apagarEsquemaDeTeste(esq)).catch(() => {});
      await m.end();
      await d.end();
    }
  }, 60_000);

  // O drop do schema próprio (ERR-1798): sem a trava, o drop segura a filha do schema e só DEPOIS pede a `empresa` —
  // a ordem contrária à da cascata. Com a trava, a `empresa` é a primeira; a limpeza da outra spec espera na porta.
  it('o drop do schema próprio trava a empresa PRIMEIRO: quem apaga a empresa espera na porta, sem segurar a filha do schema', async () => {
    const esq = `teste_err1798_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const m = new Client({ connectionString: URL_PG }); // a spec que apaga o schema dela
    const d = new Client({ connectionString: URL_PG }); // a outra spec, limpando a empresa dela
    await m.connect();
    await d.connect();
    const t = randomUUID();
    try {
      await m.query(`create schema ${esq}`);
      await m.query(
        comTravaDaEmpresa(
          `create table ${esq}.filha (id uuid primary key, tenant_id uuid not null references empresa(id) on delete cascade)`,
        ),
      );
      await d.query(`insert into empresa (id, nome) values ($1, 'teste drop do schema (ERR-1798)')`, [t]);
      await d.query(`insert into ${esq}.filha (id, tenant_id) values ($1, $2)`, [randomUUID(), t]);
      const [{ pid }] = (await d.query('select pg_backend_pid() as pid')).rows;
      await m.query('begin');
      await m.query(travaParaApagarEsquema(esq));
      // A trava pegou a de fora (a empresa) no modo do drop, e nenhuma tabela do schema.
      const minhas = (
        await m.query(
          `select relation::regclass::text as tabela, mode from pg_locks
            where pid = pg_backend_pid() and locktype = 'relation' and granted
              and relation in ('empresa'::regclass, '${esq}.filha'::regclass)`,
        )
      ).rows;
      expect(minhas).toEqual([{ tabela: 'empresa', mode: 'AccessExclusiveLock' }]);
      const apagar = d.query('delete from empresa where id = $1', [t]);
      let espera: { tabela: string; mode: string }[] = [];
      for (let i = 0; i < 100 && !espera.length; i++) {
        await new Promise((r) => setTimeout(r, 50));
        espera = (
          await m.query(
            `select relation::regclass::text as tabela, mode from pg_locks
              where pid = $1 and locktype = 'relation' and not granted`,
            [pid],
          )
        ).rows;
      }
      expect(espera).toEqual([{ tabela: 'empresa', mode: 'RowExclusiveLock' }]);
      const naFilha = (
        await m.query(
          `select count(*)::int as n from pg_locks where pid = $1 and granted and relation = '${esq}.filha'::regclass`,
          [pid],
        )
      ).rows[0].n;
      expect(naFilha).toBe(0);
      await m.query(`drop schema if exists ${esq} cascade`);
      await m.query('commit');
      await apagar;
      expect((await m.query('select count(*)::int as n from empresa where id = $1', [t])).rows[0].n).toBe(0);
    } finally {
      await m.query('rollback').catch(() => {});
      await m.query(apagarEsquemaDeTeste(esq)).catch(() => {});
      await m.query('delete from empresa where id = $1', [t]).catch(() => {});
      await m.end();
      await d.end();
    }
  }, 60_000);
});

// ── A migration que trava a mesma tabela duas vezes, reaplicada com a tabela pronta (ERR-539) ──────────────────────
describe('a migration que só roda quando falta a tabela (ERR-539)', () => {
  /** Uma conexão de mentira: guarda as consultas e responde se a tabela existe. */
  const conexao = (existe: boolean) => {
    const consultas: { sql: string; valores?: unknown[] }[] = [];
    return {
      consultas,
      query: async (sql: string, valores?: unknown[]) => {
        consultas.push({ sql, valores });
        return { rows: sql.includes('to_regclass') ? [{ existe }] : [] };
      },
    };
  };

  it('a 344 está na lista, ligada à robo_carrinho; a 389, à última tabela dela; a 580, a 581, as 583 a 585, as 589 a 591 e a 594, às tabelas novas delas (ERR-451); a 614, à última tabela dela', () => {
    expect(SO_QUANDO_FALTA_A_TABELA).toEqual({
      '344_robo_carrinho.sql': 'robo_carrinho',
      '389_vagas_e_candidatos.sql': 'candidato_evento',
      '580_pre_entrevista.sql': 'pre_entrevista',
      '581_vaga_clt.sql': 'turno_em_aberto',
      '583_admissao.sql': 'admissao',
      '584_contrato.sql': 'contrato_envelope',
      '585_esocial.sql': 'esocial_envio',
      '589_turno_oferecido.sql': 'turno_oferecido',
      '590_convocacao.sql': 'convocacao',
      '591_conta_do_dia.sql': 'conta_do_dia',
      '594_entregador_motofrete.sql': 'entregador_cadastro',
      '614_fiscal_conferencia.sql': 'fiscal_ncm',
    });
  });

  it('arquivo fora da lista: roda sempre, sem consulta nenhuma', async () => {
    const c = conexao(true);
    expect(await migrationJaCriada(c, '345_robo_carrinho_conducao.sql')).toBe(false);
    expect(await migrationJaCriada(c, '/repo/database/migrations/349_lembrete_do_carrinho.sql')).toBe(false);
    expect(c.consultas).toEqual([]);
  });

  it('a 344, pelo nome ou pelo caminho (barra de Windows ou não): trava `empresa` ANTES de olhar, e pula se a tabela existe', async () => {
    for (const arq of ['344_robo_carrinho.sql', 'C:\\Regen\\database\\migrations\\344_robo_carrinho.sql', '/repo/database/migrations/344_robo_carrinho.sql']) {
      const pronta = conexao(true);
      expect(await migrationJaCriada(pronta, arq)).toBe(true);
      expect(pronta.consultas.map((q) => q.sql)).toEqual([TRAVA_DA_EMPRESA, expect.stringContaining('to_regclass(current_schema()')]);
      expect(pronta.consultas[1].valores).toEqual(['robo_carrinho']);
      const falta = conexao(false);
      expect(await migrationJaCriada(falta, arq)).toBe(false);
    }
  });

  it('a lista das que só acrescentam colunas (ERR-1870): a tabela e a ÚLTIMA coluna que o arquivo cria', () => {
    expect(SO_QUANDO_FALTA_A_COLUNA).toEqual({
      '600_vale_transporte_calculo.sql': ['conta_do_dia', 'vale_desconto_centavos'],
      '607_uniforme_da_loja.sql': ['contratacao_ajuste', 'uniforme'],
    });
    // A coluna da lista é a última `add column` do arquivo: se ela existe, a transação inteira da migration já rodou.
    for (const [arq, [tabela, coluna]] of Object.entries(SO_QUANDO_FALTA_A_COLUNA)) {
      const texto = readFileSync(join(__dirname, '../../../database/migrations', arq), 'utf8');
      const colunas = [...texto.matchAll(/^alter table (\w+) add column if not exists (\w+)/gm)].map((m) => `${m[1]}.${m[2]}`);
      expect(colunas.at(-1)).toBe(`${tabela}.${coluna}`);
    }
    // Um arquivo não fica nas duas listas: a pergunta pela tabela venceria calada.
    expect(Object.keys(SO_QUANDO_FALTA_A_COLUNA).filter((m) => m in SO_QUANDO_FALTA_A_TABELA)).toEqual([]);
  });

  it('a 600, pelo nome ou pelo caminho: trava `empresa` ANTES de olhar, e pula se a última coluna existe', async () => {
    for (const arq of ['600_vale_transporte_calculo.sql', 'C:\\Regen\\database\\migrations\\600_vale_transporte_calculo.sql']) {
      const pronta = conexao(true);
      expect(await migrationJaCriada(pronta, arq)).toBe(true);
      expect(pronta.consultas.map((q) => q.sql)).toEqual([TRAVA_DA_EMPRESA, expect.stringContaining('from pg_attribute')]);
      expect(pronta.consultas[1].valores).toEqual(['conta_do_dia', 'vale_desconto_centavos']);
      expect(await migrationJaCriada(conexao(false), arq)).toBe(false);
    }
  });

  // Vistoria: toda spec que aplica um arquivo da lista passa pela pergunta. A spec nova que copiar a lista de migrations
  // de outra sem a pergunta volta a fechar o impasse com quem lê e grava a tabela ao mesmo tempo.
  it('toda spec que aplica um arquivo das listas pergunta antes se ele já rodou', () => {
    const raiz = join(__dirname, '..');
    const specs = (readdirSync(raiz, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.spec.ts') && basename(f) !== basename(__filename))
      .map((f) => join(raiz, f));
    const semPergunta: string[] = [];
    let comArquivo = 0;
    for (const arq of specs) {
      const texto = readFileSync(arq, 'utf8');
      const listadas = [...Object.keys(SO_QUANDO_FALTA_A_TABELA), ...Object.keys(SO_QUANDO_FALTA_A_COLUNA)];
      if (!listadas.some((m) => texto.includes(`'${m}'`))) continue;
      comArquivo++;
      if (!texto.includes('migrationJaCriada(')) semPergunta.push(arq.slice(raiz.length + 1).replace(/\\/g, '/'));
    }
    expect(comArquivo).toBeGreaterThanOrEqual(8); // as specs que aplicam a 344 foram achadas
    expect(semPergunta).toEqual([]);
  });
});

// O mecanismo no Postgres, num schema SÓ DESTE TESTE (com uma `empresa` própria — nada de chave para tabela comum,
// LIC-088): com outra transação lendo o carrinho, a 344 reaplicada SEGURA o ShareLock do índice e ESPERA o
// AccessExclusiveLock do `enable row level security`. É metade do impasse: se a leitora agora gravasse (RowExclusiveLock,
// que o ShareLock barra), cada uma esperaria a outra. O teste para ANTES da gravação — provocar o impasse derrubaria
// quem estivesse na fila — e confere que, com a tabela pronta, a pergunta da lista não trava a tabela.
descreverPg('a 344 reaplicada trava a robo_carrinho duas vezes (ERR-539, Postgres)', () => {
  const MIG_344 = join(__dirname, '../../../database/migrations/344_robo_carrinho.sql');

  it('reaplicada com a tabela pronta, segura o ShareLock e espera o AccessExclusiveLock; a pergunta pula sem travar', async () => {
    const schema = `teste_err539_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const admin = new Client({ connectionString: URL_PG });
    await admin.connect();
    await admin.query(`create schema ${schema}`);
    await admin.query(`create table ${schema}.empresa (id uuid primary key)`);
    const conectar = async () => {
      const c = new Client({ connectionString: URL_PG, options: `-c search_path=${schema}` });
      await c.connect();
      return c;
    };
    const m = await conectar(); // a spec que reaplica a migration
    const l = await conectar(); // a outra spec, lendo o carrinho numa transação
    const sql344 = readFileSync(MIG_344, 'utf8');
    try {
      await m.query(sql344); // a primeira vez: cria a tabela no schema do teste
      const [{ pid }] = (await m.query('select pg_backend_pid() as pid')).rows;
      const travasNaTabela = async () =>
        (
          await admin.query(
            `select mode, granted from pg_locks where pid = $1 and locktype = 'relation' and relation = to_regclass($2)`,
            [pid, `${schema}.robo_carrinho`],
          )
        ).rows as { mode: string; granted: boolean }[];

      await l.query('begin');
      await l.query('select count(*) from robo_carrinho');
      await m.query('begin');
      const reaplicar = m.query(sql344);
      let travas: { mode: string; granted: boolean }[] = [];
      for (let i = 0; i < 80 && !travas.some((t) => !t.granted); i++) {
        await new Promise((r) => setTimeout(r, 50));
        travas = await travasNaTabela();
      }
      expect(travas.filter((t) => t.granted).map((t) => t.mode)).toContain('ShareLock');
      expect(travas.filter((t) => !t.granted).map((t) => t.mode)).toEqual(['AccessExclusiveLock']);
      await l.query('rollback'); // a leitora sai: a migration termina
      await reaplicar;
      await m.query('commit');

      // Com a pergunta: a tabela existe, o arquivo é pulado, e nenhuma trava na tabela.
      await m.query('begin');
      expect(await migrationJaCriada(m, MIG_344)).toBe(true);
      expect(await travasNaTabela()).toEqual([]);
      await m.query('commit');
      // Sem a tabela, roda.
      await admin.query(`drop table ${schema}.robo_carrinho`);
      await m.query('begin');
      expect(await migrationJaCriada(m, MIG_344)).toBe(false);
      await m.query('commit');
    } finally {
      await l.query('rollback').catch(() => {});
      await m.query('rollback').catch(() => {});
      await l.end();
      await m.end();
      await admin.query(apagarEsquemaDeTeste(schema)).catch(() => {});
      await admin.end();
    }
  }, 60_000);
});

// A 600 reaplicada com as colunas prontas (ERR-1870), num schema SÓ DESTE TESTE com as três tabelas dela (e uma `empresa`
// própria — LIC-088). Com outra transação lendo a `conta_do_dia`, a reaplicação SEGURA o AccessExclusiveLock da
// `contratacao_ajuste` e da `admissao` e ESPERA o da `conta_do_dia`: se a leitora agora lesse o ajuste da loja, cada uma
// esperaria a outra. O teste para ANTES — provocar o impasse derrubaria quem estivesse na fila — e confere que, com as
// colunas prontas, a pergunta da lista pula sem travar nenhuma das três; sem a última coluna, a migration roda.
descreverPg('a 600 reaplicada segura duas tabelas e espera a terceira (ERR-1870, Postgres)', () => {
  const MIG_600 = join(__dirname, '../../../database/migrations/600_vale_transporte_calculo.sql');
  const TABELAS_DA_600 = ['contratacao_ajuste', 'admissao', 'conta_do_dia'];

  it('reaplicada com as colunas prontas, segura duas tabelas e espera a terceira; a pergunta pula sem travar', async () => {
    const schema = `teste_err1870_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const admin = new Client({ connectionString: URL_PG });
    await admin.connect();
    await admin.query(`create schema ${schema}`);
    await admin.query(`create table ${schema}.empresa (id uuid primary key)`);
    for (const t of TABELAS_DA_600) await admin.query(`create table ${schema}.${t} (id uuid primary key)`);
    const conectar = async () => {
      const c = new Client({ connectionString: URL_PG, options: `-c search_path=${schema}` });
      await c.connect();
      return c;
    };
    const m = await conectar(); // a spec que reaplica a migration
    const l = await conectar(); // a spec da conta do dia, lendo a conta numa transação
    const sql600 = readFileSync(MIG_600, 'utf8');
    try {
      await m.query(sql600); // a primeira vez: cria as colunas no schema do teste
      const [{ pid }] = (await m.query('select pg_backend_pid() as pid')).rows;
      const travasNasTabelas = async () =>
        (
          await admin.query(
            `select c.relname as tabela, l.mode, l.granted
               from pg_locks l join pg_class c on c.oid = l.relation
              where l.pid = $1 and l.locktype = 'relation' and c.relnamespace = $2::regnamespace and c.relname = any($3::text[])`,
            [pid, schema, TABELAS_DA_600],
          )
        ).rows as { tabela: string; mode: string; granted: boolean }[];

      await l.query('begin');
      await l.query('select count(*) from conta_do_dia');
      await m.query('begin');
      const reaplicar = m.query(sql600);
      let travas: { tabela: string; mode: string; granted: boolean }[] = [];
      for (let i = 0; i < 80 && !travas.some((t) => !t.granted); i++) {
        await new Promise((r) => setTimeout(r, 50));
        travas = await travasNasTabelas();
      }
      expect(travas.filter((t) => !t.granted).map((t) => [t.tabela, t.mode])).toEqual([['conta_do_dia', 'AccessExclusiveLock']]);
      const seguradas = travas.filter((t) => t.granted && t.mode === 'AccessExclusiveLock').map((t) => t.tabela);
      expect([...new Set(seguradas)].sort()).toEqual(['admissao', 'contratacao_ajuste']);
      await l.query('rollback'); // a leitora sai: a migration termina
      await reaplicar;
      await m.query('commit');

      // Com a pergunta: a última coluna existe, o arquivo é pulado, e nenhuma trava nas três tabelas.
      await m.query('begin');
      expect(await migrationJaCriada(m, MIG_600)).toBe(true);
      expect(await travasNasTabelas()).toEqual([]);
      await m.query('commit');
      // Sem a última coluna, roda.
      await admin.query(`alter table ${schema}.conta_do_dia drop column vale_desconto_centavos cascade`);
      await m.query('begin');
      expect(await migrationJaCriada(m, MIG_600)).toBe(false);
      await m.query('commit');
    } finally {
      await l.query('rollback').catch(() => {});
      await m.query('rollback').catch(() => {});
      await l.end();
      await m.end();
      await admin.query(apagarEsquemaDeTeste(schema)).catch(() => {});
      await admin.end();
    }
  }, 60_000);
});

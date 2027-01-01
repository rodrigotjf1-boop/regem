// SÓ PARA SPECS — repetir quando a conferência de uma migration corre com o DDL de outra spec; e a trava de `empresa`
// que toda migration aplicada por spec no banco dividido leva na frente (no fim do arquivo).
//
// Algumas migrations terminam com uma conferência que lê o catálogo do banco INTEIRO: a 295 e a 303
// usam `pg_indexes … indexdef` (a definição de todo índice, de todo schema) e a 298 usa
// `pg_get_constraintdef` filtrando pelo NOME da restrição — e cada spec tem, no schema dela, uma
// restrição com esse mesmo nome. Para montar a definição o Postgres abre a TABELA do vizinho, e
// espera a trava dela. As specs rodam em paralelo no mesmo banco, cada uma criando e apagando o
// seu schema, e cada arquivo de migration é uma transação só (o DDL e a conferência juntos). Daí
// saem dois erros, os dois reproduzidos rodando as specs da API de integração em paralelo:
//
//   • o vizinho está APAGANDO o schema: a espera acaba, a tabela não existe mais, e o Postgres
//     responde `could not open relation with OID n` (ERR-194; três vezes no CI, na linha da 295;
//     em 10/10/2026 também na da 298 e na leitura de `indexdef` da spec dos cupons);
//   • o vizinho está NO MEIO da mesma migration: ele segura a tabela dele e espera a nossa, nós
//     seguramos a nossa e esperamos a dele — impasse, e o Postgres derruba um dos dois (código
//     40P01; a mensagem vem no idioma do servidor, o código não);
//   • a migration DESISTIU da espera: desde a 360 elas trazem `set local lock_timeout = '5s'` (na nuvem, desistir em vez
//     de enfileirar a escrita dos clientes atrás do `alter`). No banco dividido do CI, a tabela que a migration reaplicada
//     quer travar pode estar com outra spec por mais de 5 s, e o Postgres cancela (código 55P03, "canceling statement due
//     to lock timeout" — CI do #872: a `gestor-whatsapp-pg` caiu inteira reaplicando a 342/353/375/379; ERR-405).
//
// Não é defeito da migration nem do código da venda — na nuvem a migration roda sozinha. As
// migrations são idempotentes e o arquivo roda numa transação só (falhou, nada ficou): a saída é
// rodar de novo. Qualquer OUTRO erro sobe na hora (a linha duplicada, por exemplo).

const IMPASSE = '40P01';
const DESISTIU_DA_ESPERA = '55P03';

export const ehCorridaDeCatalogo = (erro: unknown): boolean =>
  (erro as any)?.code === IMPASSE ||
  (erro as any)?.code === DESISTIU_DA_ESPERA ||
  /could not open relation with OID/i.test(String((erro as any)?.message ?? ''));

export async function repetirNaCorridaDeCatalogo<T>(
  rodar: () => Promise<T>,
  tentativas = 4,
  esperaMs = 200,
): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await rodar();
    } catch (erro) {
      if (i >= tentativas || !ehCorridaDeCatalogo(erro)) throw erro;
      await new Promise((r) => setTimeout(r, esperaMs * i));
    }
  }
}

// ── A trava da empresa na frente da migration (ERR-377) ─────────────────────────────────────────────────────────
// A limpeza das specs apaga a empresa de teste em CASCATA, e a cascata trava as filhas de `empresa` (umas 160) na
// ordem dos gatilhos dela — ordem que ninguém escolhe. Uma migration aplicada por spec no banco dividido que trava
// DUAS filhas numa transação (mesmo reaplicada, com o `create table if not exists` pulado: o índice trava uma, o
// `alter` trava a outra) na ordem contrária fecha o ciclo com essa limpeza, e o Postgres derruba um dos dois — quase
// sempre a limpeza da OUTRA spec, que não repete (CI de 05/11: a `pendencias-turno` caiu com a 353 reaplicada pela
// `atendimento-fila-pg`; reproduzido). Com `empresa` travada PRIMEIRO, quem apaga espera na porta, antes da cascata,
// e duas migrations não correm juntas (este modo de trava é exclusivo entre elas). A nuvem não muda: lá a migration
// roda sozinha, pelo MCP, sem este prefixo. Migration só de DML (328, 331) não trava tabela inteira: dispensa.
export const TRAVA_DA_EMPRESA = 'lock table empresa in share row exclusive mode';

/** Só comentário e espaço, nenhuma instrução — o corte de uma migration por `;` gera pedaços assim (o cabeçalho). */
const semInstrucao = (sql: string): boolean =>
  sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/;/g, '').trim() === '';

/** O texto da migration com a trava de `empresa` na frente: num `.query(...)` sozinho (com duas instruções ou mais, o
 *  Postgres roda o texto inteiro numa transação) ou logo depois do `begin`, antes de qualquer outra instrução. Texto sem
 *  instrução volta como veio: a trava sozinha ficaria fora de transação, e o Postgres a recusa. */
export const comTravaDaEmpresa = (sql: string): string => (semInstrucao(sql) ? sql : `${TRAVA_DA_EMPRESA};\n${sql}`);

// ── A espera curta (ERR-2083) ───────────────────────────────────────────────────────────────────────────────────────
// A trava da `empresa` só segura quem passa por ela. A limpeza que apaga PESSOAS (`delete from colaborador`) desce a
// cascata sem tocar na `empresa`, e a migration que já alterou uma filha espera a `colaborador`: impasse. Com os 5 s da
// migration, o Postgres decide antes (`deadlock_timeout` de 1 s) e quase sempre derruba a spec vizinha, que não repete
// (CI de 31/12: a limpeza da `leitor-pg` caiu com a 617 aplicada por outra bancada). Com 300 ms quem desiste é a
// migration, e ela tenta de novo: `repetirNaCorridaDeCatalogo(…, ...NA_ESPERA_CURTA)`.
export const comEsperaCurta = (sql: string): string => sql.replace(/^set local lock_timeout = '[^']+';/gm, "set local lock_timeout = '300ms';");

/** Quantas vezes tentar, e o passo da espera entre elas, quando a migration desiste em 300 ms. */
export const NA_ESPERA_CURTA = [15, 100] as const;

// ── O `drop schema … cascade` do schema PRÓPRIO de uma spec (ERR-1798, irmão do ERR-377) ─────────────────────────────
// As tabelas do schema de teste apontam para tabelas de FORA dele — a `empresa` compartilhada quase sempre, às vezes a
// `unidade`, o `colaborador`. Para tirar cada FK, o drop pede a tabela de fora em AccessExclusiveLock, DEPOIS de já
// segurar as do schema; ao mesmo tempo o `delete from empresa` da limpeza de outra spec segura a `empresa` e desce a
// cascata até as tabelas do schema — impasse, e o Postgres derruba um dos dois (CI de 16/12: a `descarga-r3` caiu com o
// drop da `whatsapp-gasto-pg`). Aqui as tabelas de fora são travadas PRIMEIRO, no modo que o drop vai pedir, da mais
// antiga para a mais nova (a mãe nasce antes da filha): quem apaga espera na porta, sem segurar filha nenhuma — a mesma
// ordem da cascata. Schema sem FK para fora não trava nada. Na nuvem não existe: só spec cria schema próprio.
//
// Travar uma por uma e ESPERAR na segunda já segurando a primeira ainda fecha o ciclo com a transação de verdade de outra
// spec, que não segue ordem nenhuma: ela gravou na segunda e vai ler a primeira (ERR-1991; CI de 25/12, a nota do Mister
// contra o fim da `volta-das-contas-pg`, com a `unidade` no meio). Por isso o drop pede todas sem esperar, dentro de um
// ponto de volta: uma ocupada, solta as que pegou, dorme um pouco e pede de novo. Quem espera nunca segura nada. Só
// depois de muitas voltas ele entra na fila como antes, para uma transação esquecida não prender a bateria aqui.

const NOME_DE_SCHEMA_DE_TESTE = /^[a-z_][a-z0-9_]*$/;

/** Quantas vezes o drop pede as tabelas de fora sem esperar, com 50 a 150 ms entre uma e outra (uns 10 segundos ao todo). */
export const VOLTAS_SEM_ESPERAR = 100;

/** A trava das tabelas de fora que o schema de teste aponta, antes do drop. Só o bloco: serve ao teste da porta. */
export function travaParaApagarEsquema(esquema: string): string {
  if (!NOME_DE_SCHEMA_DE_TESTE.test(esquema)) throw new Error(`nome de schema de teste fora do padrão: ${esquema}`);
  return [
    'do $trava_do_drop$ declare alvos regclass[]; alvo regclass; begin',
    '  alvos := array(select distinct c.confrelid::regclass from pg_constraint c',
    '      join pg_namespace n on n.oid = c.connamespace join pg_class r on r.oid = c.confrelid',
    `     where n.nspname = '${esquema}' and c.contype = 'f' and r.relnamespace <> n.oid order by 1);`,
    `  for volta in 1..${VOLTAS_SEM_ESPERAR} loop`,
    '    begin',
    "      foreach alvo in array alvos loop execute format('lock table %s in access exclusive mode nowait', alvo); end loop;",
    '      return;',
    '    exception when lock_not_available then perform pg_sleep(0.05 + random() * 0.1);',
    '    end;',
    '  end loop;',
    "  foreach alvo in array alvos loop execute format('lock table %s in access exclusive mode', alvo); end loop;",
    'end $trava_do_drop$',
  ].join('\n');
}

/** O texto que apaga o schema de teste: a trava e o drop numa consulta só, SEM parâmetros — com duas instruções o
 *  Postgres roda o texto numa transação, e a trava vale até o fim do drop. Toda spec apaga o schema por aqui (a vistoria
 *  da `corrida-de-catalogo.spec` reprova o `drop schema` solto). */
export const apagarEsquemaDeTeste = (esquema: string): string =>
  `${travaParaApagarEsquema(esquema)};\ndrop schema if exists ${esquema} cascade`;

// ── A migration que trava a MESMA tabela duas vezes, reaplicada com a tabela pronta (ERR-539) ──────────────────────
// A 344 reaplicada pula o `create table if not exists`, mas o `create index if not exists` trava a `robo_carrinho` em
// ShareLock até o fim da transação, e o `enable row level security` pede AccessExclusiveLock por cima. Outra spec que,
// numa transação, LEU o carrinho (AccessShareLock) e depois GRAVA nele (RowExclusiveLock — o `registrar` do robô) fecha
// um impasse que o Postgres não consegue reordenar: cada um já segura o que o outro pede. Ele derruba quem esperou
// primeiro, quase sempre a gravação da OUTRA spec, que não repete (CI de 19/11: o pedido agendado da `robo-pedido-pg`
// com a 344 reaplicada pela `pedir-avaliacao-pg`). A migration que pede a trava forte UMA vez só (`alter table … add
// column if not exists`) não fecha esse ciclo: a fila se reordena, ou o `lock_timeout` desiste e o
// `repetirNaCorridaDeCatalogo` repete. A saída: o arquivo desta lista só roda se a tabela dele ainda não existe —
// conferido DENTRO da transação da migration, depois da trava de `empresa` (quem cria e quem confere não correm juntos).
// A 580 e a 581 (frente 1 da contratação) entram pelo ERR-451: quatro specs montam a mesma cadeia das vagas, e cada
// reaplicação pede AccessExclusiveLock no `candidato` (dez `drop not null`, a restrição da situação refeita com a varredura
// da tabela) enquanto as outras gravam fichas. Só a primeira aplica; as outras esperam a trava de `empresa` e pulam.
export const SO_QUANDO_FALTA_A_TABELA: Readonly<Record<string, string>> = {
  '344_robo_carrinho.sql': 'robo_carrinho',
  // A 389 cria seis tabelas das vagas e trava cada uma (índices e RLS); catorze specs montam a cadeia, e quem lê duas delas
  // numa consulta só (a volta dos avisos do Mister: a ficha e os eventos dela) fechava o impasse com a reaplicação (CI de
  // 20/12). A última tabela do arquivo é a que responde: existe, o arquivo inteiro já rodou.
  '389_vagas_e_candidatos.sql': 'candidato_evento',
  '580_pre_entrevista.sql': 'pre_entrevista',
  '581_vaga_clt.sql': 'turno_em_aberto',
  // Contratação, frente 2: cada uma cria a sua tabela e mexe em tabela que já existe (a 583 em
  // `colaborador_dados_pessoais`, a 584 em `contratacao_ajuste`) — as specs da admissão, do contrato, da contratação e do
  // eSocial reaplicam as três no banco dividido do CI.
  '583_admissao.sql': 'admissao',
  '584_contrato.sql': 'contrato_envelope',
  '585_esocial.sql': 'esocial_envio',
  // Contratação, frente 3: a 589 trava a `turno_oferecido` três vezes (o índice, os gatilhos e a RLS — o padrão da 344), e
  // a 590 cria as tabelas da convocação e mexe em `colaborador_dados_pessoais` (o PIS); as specs da convocação e da
  // admissão reaplicam as duas no banco dividido do CI.
  '589_turno_oferecido.sql': 'turno_oferecido',
  '590_convocacao.sql': 'convocacao',
  // A 591 cria as tabelas da conta do dia (índices, gatilhos e RLS na mesma tabela) e mais um índice na `convocacao`.
  '591_conta_do_dia.sql': 'conta_do_dia',
  // Contratação, frente 5: a 594 cria as tabelas do entregador e mexe na `convocacao`, na `conta_do_dia` e na
  // `entregador_config`; as specs da convocação, da conta do dia e do entregador aplicam a mesma no banco dividido do CI.
  '594_entregador_motofrete.sql': 'entregador_cadastro',
  // Fiscal do restaurante: a 614 cria seis tabelas, cada uma com os índices, os gatilhos e a RLS por cima, e duas specs a aplicam no
  // banco dividido do CI (a da conferência e a do Mister). A última tabela do arquivo é a que responde.
  '614_fiscal_conferencia.sql': 'fiscal_ncm',
};

// ── A migration que só ACRESCENTA colunas a tabelas que já existem (ERR-1870) ─────────────────────────────────────────
// Ela não cria tabela, e a lista de cima não a alcança. A 600 (o vale-transporte) pede AccessExclusiveLock em três tabelas,
// uma depois da outra: `contratacao_ajuste`, `admissao` e `conta_do_dia`. Reaplicada com as colunas prontas, SEGURA a trava
// das duas primeiras enquanto espera a terceira; a spec da conta do dia, que numa transação leu a `conta_do_dia` e depois
// lê o ajuste da loja, espera a primeira — cada uma tem o que a outra pede (CI de 21/12, a parte 3/3 do backend no ramo
// dos vencimentos, que passou ao refazer). A pergunta é pela ÚLTIMA coluna que o arquivo cria: as specs aplicam o arquivo
// inteiro numa transação, então, se ela existe, o resto também rodou. A leitura é no catálogo (`pg_attribute`), sem
// travar a tabela. A 607 (o uniforme) entra junto: mexe só na `contratacao_ajuste`, que as specs da admissão, do contrato
// e da contratação leem e gravam enquanto as outras reaplicam.
export const SO_QUANDO_FALTA_A_COLUNA: Readonly<Record<string, readonly [tabela: string, coluna: string]>> = {
  '600_vale_transporte_calculo.sql': ['conta_do_dia', 'vale_desconto_centavos'],
  '607_uniforme_da_loja.sql': ['contratacao_ajuste', 'uniforme'],
};

type Consulta = { query: (sql: string, valores?: unknown[]) => Promise<{ rows: any[] }> };

/** Logo depois do `begin` da transação da migration: `true` = o arquivo já rodou no schema em uso e deve ser pulado — a
 *  tabela que ele cria já existe (ERR-539) ou a última coluna que ele acrescenta já existe (ERR-1870). Para o arquivo das
 *  listas, trava `empresa` antes de olhar (ERR-377). Arquivo fora das listas (o nome ou o caminho): `false`, sem consulta
 *  nenhuma. */
export async function migrationJaCriada(c: Consulta, arquivo: string): Promise<boolean> {
  const nome = arquivo.split(/[\\/]/).pop() ?? '';
  const tabela = SO_QUANDO_FALTA_A_TABELA[nome];
  const coluna = SO_QUANDO_FALTA_A_COLUNA[nome];
  if (!tabela && !coluna) return false;
  await c.query(TRAVA_DA_EMPRESA);
  if (tabela) {
    const { rows } = await c.query(`select to_regclass(current_schema() || '.' || $1) is not null as existe`, [tabela]);
    return rows[0]?.existe === true;
  }
  const { rows } = await c.query(
    `select exists (select 1 from pg_attribute
                     where attrelid = to_regclass(current_schema() || '.' || $1) and attname = $2
                       and attnum > 0 and not attisdropped) as existe`,
    [coluna![0], coluna![1]],
  );
  return rows[0]?.existe === true;
}

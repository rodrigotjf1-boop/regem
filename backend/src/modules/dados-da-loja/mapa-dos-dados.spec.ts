import { colunasDasMigrations, lerMigration, type Colunas } from './colunas-das-migrations.teste-spec';
import {
  COLUNA_DE_PESSOA, LIGACAO_COM_O_QUE_E_DELA, LIGACAO_COM_PESSOA, LUGAR_OU_NASCIMENTO, MAPA, NAO_E_CONTEUDO, QUEM_FEZ, SEM_PESSOA, SO_CODIGO, TABELA_DE_PESSOA, linhasDaLimpeza,
} from './mapa-dos-dados';

// A VARREDURA DO MAPA DOS DADOS DE PESSOA. Tabela nova com nome, telefone, e-mail, CPF, endereço ou texto de alguém reprova aqui até ganhar uma
// linha no mapa: sem isso, "apagar os meus dados" deixaria essa tabela para trás e ninguém saberia. Lê as migrations, sem banco: vê também a
// tabela só da nuvem, que o banco do CI não tem.
//
// Reprovou uma tabela sua? Abra `mapa-dos-dados.ts`: se ela guarda dado de uma pessoa, uma linha em `MAPA` (sai, sem o nome ou fica, com o
// porquê); se a coluna só tem o nome parecido, a tabela no grupo do motivo em `SEM_PESSOA`.

const colunas = colunasDasMigrations();

const GUARDA_TEXTO = /^(text|character varying|varchar|bpchar|char|citext|jsonb|json|bytea|inet)/;

/** As colunas de `tabela` que levam dado de uma pessoa, ou que ligam a linha a uma. */
function dePessoa(em: Colunas, tabela: string): string[] {
  return [...(em.get(tabela) ?? [])]
    .filter(([nome, tipo]) => LIGACAO_COM_PESSOA.test(nome) || LUGAR_OU_NASCIMENTO.test(nome)
      || (GUARDA_TEXTO.test(tipo) && COLUNA_DE_PESSOA.test(nome) && !QUEM_FEZ.test(nome) && !NAO_E_CONTEUDO.test(nome)))
    .map(([nome]) => nome);
}

/** As colunas de texto de `tabela` que podem guardar o que alguém escreveu: fora o nome de quem da equipe fez, o resumo e a própria ligação. */
const deTexto = (em: Colunas, tabela: string) => [...(em.get(tabela) ?? [])]
  .filter(([nome, tipo]) => GUARDA_TEXTO.test(tipo) && !LIGACAO_COM_O_QUE_E_DELA.test(nome) && !QUEM_FEZ.test(nome) && !NAO_E_CONTEUDO.test(nome)).map(([nome]) => nome);

/** A tabela anda com um pedido, uma venda, um caso, uma conversa ou uma pessoa? O número chamado "pedidos" é só uma contagem. */
const eDeAlguem = (em: Colunas, tabela: string) => TABELA_DE_PESSOA.test(tabela)
  || [...(em.get(tabela) ?? [])].some(([nome, tipo]) => LIGACAO_COM_O_QUE_E_DELA.test(nome) && /^(uuid|text|character varying|varchar)/.test(tipo));

const semPessoa = Object.values(SEM_PESSOA).flat();
const classificadas = new Set([...MAPA.map((l) => l.tabela), ...semPessoa]);
/** A coluna de um campo de jsonb: `dados->>'pedidoId'` → `dados`. */
const colunaDe = (achar: string) => achar.split('->>')[0];

describe('o mapa dos dados de pessoa', () => {
  it('a leitura das migrations acha as tabelas e as colunas, inclusive as que nasceram num "alter table" e as só da nuvem', () => {
    expect(colunas.size).toBeGreaterThan(430);
    for (const [tabela, coluna] of [['cliente', 'telefone'], ['pedido_externo', 'documento_cliente'], ['comanda', 'cpf'], ['mister_aviso', 'dados'], ['candidato', 'telefone']]) {
      expect(`${tabela}.${coluna}: ${colunas.get(tabela)?.has(coluna)}`).toBe(`${tabela}.${coluna}: true`);
    }
  });

  it('a varredura vê uma tabela nova com telefone, com foto ou ligada a um cliente, e não vê a que só tem código', () => {
    const nova: Colunas = new Map();
    lerMigration(`
      -- @cloud-only
      create table if not exists brinde_entregue (
        id uuid primary key default gen_random_uuid(), tenant_id uuid not null references empresa(id), -- telefone text,
        quando timestamptz not null default now(), check (quando is not null)
      );
      create table so_ligada (id uuid primary key, cliente_id uuid);
      alter table brinde_entregue add column if not exists telefone_do_ganhador text, add column foto bytea;`, nova);
    expect(dePessoa(nova, 'brinde_entregue')).toEqual(['telefone_do_ganhador', 'foto']);
    expect(dePessoa(nova, 'so_ligada')).toEqual(['cliente_id']);
    nova.get('brinde_entregue')!.delete('foto');
    nova.get('brinde_entregue')!.delete('telefone_do_ganhador');
    expect(dePessoa(nova, 'brinde_entregue')).toEqual([]);
  });

  it('a varredura vê também o texto que anda com um pedido ou com uma pessoa, seja qual for o nome da coluna, e o lugar guardado em número', () => {
    const nova: Colunas = new Map();
    lerMigration(`
      create table brinde_do_pedido (id uuid primary key, pedido_id uuid not null, como_foi text, por_nome text, foto_sha256 text);
      create table brinde_da_loja (id uuid primary key, situacao text, pedidos integer);
      create table porta_achada (id uuid primary key, pedido_id uuid, lat numeric(9, 6), quando timestamptz);`, nova);
    expect([...nova.keys()].map((t) => `${t}: ${eDeAlguem(nova, t)} ${deTexto(nova, t).join(', ')}`)).toEqual([
      'brinde_do_pedido: true como_foi', 'brinde_da_loja: false situacao', 'porta_achada: true ',
    ]);
    expect(dePessoa(nova, 'brinde_do_pedido')).toEqual([]);
    expect(dePessoa(nova, 'porta_achada')).toEqual(['lat']);
  });

  it('toda tabela com dado de pessoa está no mapa', () => {
    const fora = [...colunas.keys()].filter((t) => !classificadas.has(t) && dePessoa(colunas, t).length > 0).map((t) => `${t}: ${dePessoa(colunas, t).join(', ')}`);
    expect(fora).toEqual([]);
  });

  it('toda tabela ligada a um pedido, a uma venda, a um caso ou a uma pessoa, e com texto, está no mapa', () => {
    const fora = [...colunas.keys()].filter((t) => !classificadas.has(t) && eDeAlguem(colunas, t) && deTexto(colunas, t).length > 0).map((t) => `${t}: ${deTexto(colunas, t).join(', ')}`);
    expect(fora).toEqual([]);
  });

  it('nenhuma linha aponta tabela ou coluna que não existe, e nenhuma tabela aparece duas vezes', () => {
    expect([...classificadas].filter((t) => !colunas.has(t))).toEqual([]);
    const vezes = [...MAPA.map((l) => l.tabela), ...semPessoa];
    expect(vezes.filter((t, i) => vezes.indexOf(t) !== i)).toEqual([]);
    const soltas = MAPA.flatMap((l) => [...Object.values(l.achar ?? {}).map(colunaDe), ...Object.keys(l.limpar ?? {}), ...Object.keys(l.guarda ?? {})]
      .filter((c) => !colunas.get(l.tabela)?.has(c)).map((c) => `${l.tabela}.${c}`));
    expect(soltas).toEqual([]);
    expect(Object.entries(SO_CODIGO).flatMap(([t, cs]) => cs.filter((c) => !colunas.get(t)?.has(c)).map((c) => `${t}.${c}`))).toEqual([]);
  });

  it('o que sai ou perde o nome diz como se acha a linha da pessoa, sempre dentro da empresa, e em que parte da lista conta', () => {
    const acoes = MAPA.filter((l) => l.destino !== 'fica');
    expect(acoes.length).toBeGreaterThan(50);
    for (const l of acoes) {
      expect(`${l.tabela}: ${Object.keys(l.achar ?? {}).length > 0}`).toBe(`${l.tabela}: true`);
      expect(`${l.tabela}: ${colunas.get(l.tabela)?.has('tenant_id')}`).toBe(`${l.tabela}: true`);
      expect(`${l.tabela}: ${!!l.parte && (l.destino === 'sai') === !l.limpar}`).toBe(`${l.tabela}: true`);
    }
    for (const l of MAPA) expect(l.porque.trim().length).toBeGreaterThan(10);
  });

  it('a linha que fica sem o nome não deixa coluna de pessoa esquecida: ou limpa, ou guarda com o motivo', () => {
    const esquecidas = MAPA.filter((l) => l.destino === 'sem_nome').flatMap((l) => dePessoa(colunas, l.tabela)
      .filter((c) => c !== 'colaborador_id' && !(c in (l.limpar ?? {})) && !(c in (l.guarda ?? {}))).map((c) => `${l.tabela}.${c}`));
    expect(esquecidas).toEqual([]);
    for (const l of MAPA) for (const c of Object.keys(l.guarda ?? {})) expect(`${l.tabela}.${c}: ${c in (l.limpar ?? {})}`).toBe(`${l.tabela}.${c}: false`);
  });

  it('a linha que fica sem o nome diz o que é CADA coluna de texto: sai, fica com o motivo ou só guarda código', () => {
    const semNome = MAPA.filter((l) => l.destino === 'sem_nome');
    const caladas = semNome.flatMap((l) => deTexto(colunas, l.tabela)
      .filter((c) => !(c in (l.limpar ?? {})) && !(c in (l.guarda ?? {})) && !SO_CODIGO[l.tabela]?.includes(c)).map((c) => `${l.tabela}.${c}`));
    expect(caladas).toEqual([]);
    // Uma coluna só pode ser uma coisa, e a lista de códigos só vale para a tabela que fica sem o nome.
    expect(Object.keys(SO_CODIGO).filter((t) => !semNome.some((l) => l.tabela === t))).toEqual([]);
    expect(semNome.flatMap((l) => (SO_CODIGO[l.tabela] ?? []).filter((c) => c in (l.limpar ?? {}) || c in (l.guarda ?? {})).map((c) => `${l.tabela}.${c}`))).toEqual([]);
  });

  it('a ordem da limpeza: o extrato antes do saldo, e o cadastro por último', () => {
    const ordem = linhasDaLimpeza('cliente').map((l) => l.tabela);
    const antes = (a: string, b: string) => expect(`${a} < ${b}: ${ordem.indexOf(a) >= 0 && ordem.indexOf(a) < ordem.indexOf(b)}`).toBe(`${a} < ${b}: true`);
    antes('cashback_movimento', 'cashback_saldo');
    for (const extrato of ['fidelidade_ponto', 'fidelidade_ajuste', 'fidelidade_resgate']) antes(extrato, 'fidelidade_cliente');
    expect(ordem[ordem.length - 1]).toBe('cliente');
    const soAFicha = linhasDaLimpeza('candidato').map((l) => l.tabela);
    expect(soAFicha.slice(0, 2)).toEqual(['dados_arquivo', 'dados_pedido']);
    expect(soAFicha[soAFicha.length - 1]).toBe('candidato');
    expect(soAFicha).not.toContain('whatsapp_mensagem');
    expect(linhasDaLimpeza('cliente', 'candidato').map((l) => l.tabela)).toEqual([...ordem, ...soAFicha.slice(2)]);
  });

  it('a nota fiscal, a exclusão da lista de promoção, o ponto e a trilha nunca saem', () => {
    for (const t of ['nota_fiscal', 'marketing_optout', 'ponto_marcacao', 'colaborador', 'audit_log', 'candidato_decisao']) {
      expect(`${t}: ${MAPA.find((l) => l.tabela === t)?.destino}`).toBe(`${t}: fica`);
    }
  });

  it('o telefone que fica no lugar do apagado não tem nenhum dígito: quem lê a coluna nunca acha o número de um estranho', () => {
    const neutros = MAPA.flatMap((l) => Object.entries(l.limpar ?? {}).filter(([c, v]) => /telefone/.test(c) && v !== 'null').map(([, v]) => v));
    expect(neutros.length).toBeGreaterThan(3);
    for (const v of neutros) expect(v).toMatch(/^'[^0-9']*' \|\| translate\(id::text, '0123456789-', '[a-z]{10}'\)$/);
  });
});

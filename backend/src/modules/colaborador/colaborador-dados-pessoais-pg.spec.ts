import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa } from '../../common/corrida-de-catalogo';
import { idEscalaAlocacao } from '../../common/id-deterministico';
import { AuthUser } from '../../auth/auth-user';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EscalaService } from '../escala/escala.service';
import { DadosPessoaisService } from './dados-pessoais.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS DADOS PESSOAIS DO COLABORADOR E O DOMINGO DAS EMPREGADAS (migs 576 e 577), contra o Postgres de verdade:
//  - quem lê e muda: o presidente (a empresa inteira) e o gerente da loja; o gerente de outra loja e a pessoa de outra empresa
//    não acham (404); supervisão, execução e o gerente sobre outro gerente, 403 — nada gravado em nenhuma recusa;
//  - o CPF com o dígito errado (400) e o repetido na empresa (409 com o nome; a inativa, com o caminho da recontratação) —
//    o nome só para quem acharia a pessoa pela loja em uso: para o gerente, fora da loja dele, o 409 sai sem o nome;
//  - o sinal da escala (`colaborador_regra_trabalho`) gravado NA MESMA TRANSAÇÃO dos dados, e a trilha da auditoria sem os
//    dígitos nem os valores — a trilha que falha desfaz tudo;
//  - a escala avisando no 2º domingo para a empregada e no 3º para os outros; a rota `escala/regras-das-pessoas`.
// A 576 é só da nuvem (o banco do CI é de loja): esta spec a aplica no banco, com a trava da empresa primeiro (V9k), e a
// reaplica (idempotente). A 577 é de loja e já está no banco do CI.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('colaborador-dados-pessoais-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');
// CPFs com o dígito verificador certo (o algoritmo da Receita): 529.982.247-25, 111.444.777-35, 123.456.789-09,
// 987.654.321-00 e 111.222.333-96.
const CPF_MARIA = '52998224725';
const CPF_EX = '11144477735';
const CPF_LIVRE = '12345678909';
const CPF_DA_LOJA_B = '98765432100';
const CPF_DO_PRESIDENTE = '11122233396';
const T8 = { horaInicio: '08:00', horaFim: '17:00', pausaInicio: '12:00', pausaFim: '13:00' };

descrever('os dados pessoais do colaborador e o domingo das empregadas (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG, max: 4 });
  const db = drizzle(pool, { schema }) as any;
  const svc = new DadosPessoaisService(db, new AuditoriaService(db));
  const escala = new EscalaService(db);
  const q = async (s: string, p: unknown[] = []) => (await pool.query(s, p)).rows;
  const T = randomUUID();
  const OUTRA = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let etiquetaMaria = '';
  let etiquetaJoana = '';
  let turnoDia = '';
  const pessoas: Record<string, string> = {};

  const ator = (quem: string, categoria: string, unidadeId: string | null = null, tenantId = T): AuthUser =>
    ({ colaboradorId: pessoas[quem], tenantId, categoria, unidadeId }) as AuthUser;
  const presidente = () => ator('presidente', 'presidente');
  const gerenteA = () => ator('gerenteA', 'gerente', lojaA);
  const gerenteB = () => ator('gerenteB', 'gerente', lojaB);
  const gravado = async (id: string) =>
    (
      await q(
        `select d.cpf, d.sexo, to_char(d.data_nascimento, 'YYYY-MM-DD') as nascimento, rt.domingo_quinzenal as quinzenal,
                rt.updated_at as carimbo
           from colaborador c
           left join colaborador_dados_pessoais d on d.colaborador_id = c.id
           left join colaborador_regra_trabalho rt on rt.id = c.id
          where c.id = $1`,
        [id],
      )
    )[0];
  const erroDe = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as any;
    }
    throw new Error('era para recusar');
  };

  beforeAll(async () => {
    // A 576 (só nuvem) no banco do teste — a trava da empresa primeiro (V9k) —, e de novo: idempotente.
    const mig576 = readFileSync(join(MIG, '576_colaborador_dados_pessoais.sql'), 'utf8');
    await pool.query(comTravaDaEmpresa(mig576));
    await pool.query(comTravaDaEmpresa(mig576));
    const [{ existe }] = await q(`select to_regclass(current_schema() || '.colaborador_regra_trabalho') is not null as existe`);
    if (!existe) throw new Error('o banco do teste não tem a mig 577 (colaborador_regra_trabalho): monte-o com o apply-all-local');

    await q(`insert into empresa (id, nome) values ($1, 'Teste dados pessoais'), ($2, 'Teste dados pessoais (outra)')`, [T, OUTRA]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome, tipo) values ($1, 'Loja A', 'matriz') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    const [{ id: lojaDeFora }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja de fora') returning id`, [OUTRA]);
    const perfil: Record<string, string> = {};
    for (const nivel of ['presidente', 'gerente', 'supervisao', 'execucao']) {
      [{ id: perfil[nivel] }] = await q(
        `insert into perfil_acesso (tenant_id, nome, nivel, login_web, permissoes) values ($1, $2, $3, true, '{}'::jsonb) returning id`,
        [T, `Perfil ${nivel}`, nivel],
      );
    }
    const [{ id: perfilDeFora }] = await q(
      `insert into perfil_acesso (tenant_id, nome, nivel, login_web, permissoes) values ($1, 'Perfil presidente', 'presidente', true, '{}'::jsonb) returning id`,
      [OUTRA],
    );
    const pessoa = async (chave: string, nome: string, nivel: string, unidade: string | null, extra = '') => {
      [{ id: pessoas[chave] }] = await q(
        `insert into colaborador (tenant_id, nome, perfil_acesso_id, unidade_id${extra ? ', status, desligado_em' : ''})
         values ($1, $2, $3, $4${extra ? `, 'bloqueado', now()` : ''}) returning id`,
        [T, nome, perfil[nivel], unidade],
      );
    };
    await pessoa('presidente', 'Presidente DP', 'presidente', null);
    await pessoa('gerenteA', 'Gerente da loja A', 'gerente', lojaA);
    await pessoa('outroGerenteA', 'Outro gerente da loja A', 'gerente', lojaA);
    await pessoa('gerenteB', 'Gerente da loja B', 'gerente', lojaB);
    await pessoa('supervisorA', 'Supervisora da loja A', 'supervisao', lojaA);
    await pessoa('maria', 'Maria dos Dados', 'execucao', lojaA);
    await pessoa('joana', 'Joana dos Dados', 'execucao', lojaA);
    await pessoa('bia', 'Bia dos Dados', 'execucao', lojaA);
    await pessoa('ex', 'Ester Desligada', 'execucao', lojaA, 'inativa');
    await pessoa('daLojaB', 'Pessoa da loja B', 'execucao', lojaB);
    [{ id: pessoas.presidenteDeFora }] = await q(
      `insert into colaborador (tenant_id, nome, perfil_acesso_id) values ($1, 'Presidente de fora', $2) returning id`,
      [OUTRA, perfilDeFora],
    );
    [{ id: pessoas.deFora }] = await q(
      `insert into colaborador (tenant_id, nome, unidade_id) values ($1, 'Pessoa de outra empresa', $2) returning id`,
      [OUTRA, lojaDeFora],
    );

    // A escala da loja A: uma vaga para cada pessoa (as duas geram nos mesmos dias) e o turno de 8 horas.
    const [{ id: setor }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Salão') returning id`, [T, lojaA]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Atendente DP', 'execucao') returning id`, [T]);
    [{ id: etiquetaMaria }] = await q(
      `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'DP', 1) returning id`,
      [T, lojaA, setor, funcao],
    );
    [{ id: etiquetaJoana }] = await q(
      `insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla, contador) values ($1, $2, $3, $4, 'DP', 2) returning id`,
      [T, lojaA, setor, funcao],
    );
    [{ id: turnoDia }] = await q(
      `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim, pausa_inicio, pausa_fim)
       values ($1, $2, 'Dia DP', '08:00', '17:00', '12:00', '13:00') returning id`,
      [T, lojaA],
    );
  });

  afterAll(async () => {
    // Limpeza do que der: a trilha da auditoria é só de acréscimo (o gatilho da mig 023 recusa apagar), então a empresa com
    // trilha fica — como nas outras specs que gravam auditoria.
    for (const t of [T, OUTRA]) {
      for (const tabela of ['escala_alocacao', 'escala_regra', 'etiqueta', 'turno', 'setor', 'colaborador_dados_pessoais', 'colaborador_regra_trabalho', 'colaborador', 'perfil_acesso', 'funcao', 'unidade'])
        await q(`delete from ${tabela} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });

  it('o presidente informa o CPF (com pontuação), o sexo e o nascimento: grava os dígitos e o sinal da escala na mesma ida', async () => {
    const r = await svc.salvar(presidente(), null, pessoas.maria, { cpf: '529.982.247-25', sexo: 'F', dataNascimento: '1990-05-20' });
    expect(r).toEqual({ cpf: CPF_MARIA, sexo: 'F', dataNascimento: '1990-05-20', domingoQuinzenal: true });
    expect(await svc.ler(presidente(), null, pessoas.maria)).toEqual(r);
    const g = await gravado(pessoas.maria);
    expect({ cpf: g.cpf, sexo: g.sexo, nascimento: g.nascimento, quinzenal: g.quinzenal }).toEqual({
      cpf: CPF_MARIA,
      sexo: 'F',
      nascimento: '1990-05-20',
      quinzenal: true,
    });
    // O marcador do sync (mig 264) diz ao pull que a tabela que desce mudou nesta empresa.
    const [{ n }] = await q(`select count(*)::int as n from sync_marcador where tenant_id = $1 and tabela = 'colaborador_regra_trabalho'`, [T]);
    expect(n).toBeGreaterThan(0);
  });

  it('a auditoria diz O QUE mudou, na mesma transação, e nunca os dígitos nem os valores', async () => {
    const linhas = await q(
      `select actor_id::text as ator, actor_perfil as perfil, detalhe from audit_log
        where tenant_id = $1 and acao = 'dados_pessoais_alterados' and entidade_id = $2 order by seq`,
      [T, pessoas.maria],
    );
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ ator: pessoas.presidente, perfil: 'presidente', detalhe: { mudou: ['CPF informado', 'sexo informado', 'nascimento informado'] } });
    const texto = semSorteio(linhas[0].detalhe);
    for (const segredo of [CPF_MARIA, '529.982', '1990', '"F"', 'quinzenal']) expect(texto).not.toContain(segredo);
  });

  it('o mesmo pedido de novo não grava nada: nem o sinal (sem carimbo, sem descida), nem a trilha', async () => {
    const antes = await gravado(pessoas.maria);
    await new Promise((r) => setTimeout(r, 20));
    const r = await svc.salvar(presidente(), null, pessoas.maria, { cpf: CPF_MARIA, sexo: 'F' });
    expect(r.domingoQuinzenal).toBe(true);
    const depois = await gravado(pessoas.maria);
    expect(new Date(depois.carimbo).getTime()).toBe(new Date(antes.carimbo).getTime());
    // Nada mudou: nenhuma linha nova na trilha.
    const [{ n }] = await q(`select count(*)::int as n from audit_log where tenant_id = $1 and acao = 'dados_pessoais_alterados' and entidade_id = $2`, [T, pessoas.maria]);
    expect(n).toBe(1);
  });

  it('ausente mantém e null apaga: tirar o sexo desliga o sinal e o CPF fica; pôr de volta liga', async () => {
    const r = await svc.salvar(presidente(), null, pessoas.maria, { sexo: null });
    expect(r).toEqual({ cpf: CPF_MARIA, sexo: null, dataNascimento: '1990-05-20', domingoQuinzenal: false });
    expect((await gravado(pessoas.maria)).quinzenal).toBe(false);
    const [ultima] = await q(
      `select detalhe from audit_log where tenant_id = $1 and acao = 'dados_pessoais_alterados' and entidade_id = $2 order by seq desc limit 1`,
      [T, pessoas.maria],
    );
    expect(ultima.detalhe).toEqual({ mudou: ['sexo apagado'] });
    expect((await svc.salvar(presidente(), null, pessoas.maria, { sexo: 'F' })).domingoQuinzenal).toBe(true);
  });

  it('o gerente da loja lê e muda a pessoa da loja dele', async () => {
    expect(await svc.ler(gerenteA(), lojaA, pessoas.joana)).toEqual({ cpf: null, sexo: null, dataNascimento: null, domingoQuinzenal: false });
    const r = await svc.salvar(gerenteA(), lojaA, pessoas.joana, { sexo: 'M' });
    expect(r).toEqual({ cpf: null, sexo: 'M', dataNascimento: null, domingoQuinzenal: false });
    const [trilha] = await q(`select actor_id::text as ator from audit_log where tenant_id = $1 and acao = 'dados_pessoais_alterados' and entidade_id = $2`, [T, pessoas.joana]);
    expect(trilha.ator).toBe(pessoas.gerenteA);
  });

  it('o gerente de OUTRA loja não acha a pessoa (404) e nada muda', async () => {
    expect(await erroDe(svc.ler(gerenteB(), lojaB, pessoas.maria))).toBeInstanceOf(NotFoundException);
    expect(await erroDe(svc.salvar(gerenteB(), lojaB, pessoas.maria, { sexo: 'M' }))).toBeInstanceOf(NotFoundException);
    expect((await gravado(pessoas.maria)).sexo).toBe('F');
    // E o gerente da loja A não acha a pessoa da loja B.
    expect(await erroDe(svc.ler(gerenteA(), lojaA, pessoas.daLojaB))).toBeInstanceOf(NotFoundException);
  });

  it('a hierarquia do editar: o gerente não vê nem muda os dados de outro gerente (403); o presidente vê', async () => {
    const e = await erroDe(svc.ler(gerenteA(), lojaA, pessoas.outroGerenteA));
    expect(e).toBeInstanceOf(ForbiddenException);
    expect(e.message).toBe('Seu perfil não pode ver nem mudar os dados pessoais de um colaborador de nível igual ou superior ao seu.');
    expect(await erroDe(svc.salvar(gerenteA(), lojaA, pessoas.outroGerenteA, { sexo: 'M' }))).toBeInstanceOf(ForbiddenException);
    expect((await gravado(pessoas.outroGerenteA)).sexo).toBeNull();
    // Nem os próprios (o gerente não edita a si mesmo, como no cadastro).
    expect(await erroDe(svc.ler(gerenteA(), lojaA, pessoas.gerenteA))).toBeInstanceOf(ForbiddenException);
    expect(await svc.ler(presidente(), null, pessoas.outroGerenteA)).toEqual({ cpf: null, sexo: null, dataNascimento: null, domingoQuinzenal: false });
  });

  it('supervisão e execução: 403 também no serviço (além do @Roles da rota), e nada gravado', async () => {
    for (const quem of [ator('supervisorA', 'supervisao', lojaA), ator('maria', 'execucao', lojaA)]) {
      expect(await erroDe(svc.ler(quem, lojaA, pessoas.bia))).toBeInstanceOf(ForbiddenException);
      expect(await erroDe(svc.salvar(quem, lojaA, pessoas.bia, { sexo: 'F' }))).toBeInstanceOf(ForbiddenException);
    }
    expect((await gravado(pessoas.bia)).sexo).toBeNull();
  });

  it('a pessoa de outra empresa é 404 (o alvo é da empresa do token); o id que não é uuid também', async () => {
    expect(await erroDe(svc.ler(presidente(), null, pessoas.deFora))).toBeInstanceOf(NotFoundException);
    expect(await erroDe(svc.salvar(presidente(), null, pessoas.deFora, { sexo: 'F' }))).toBeInstanceOf(NotFoundException);
    expect((await gravado(pessoas.deFora)).sexo).toBeNull();
    expect(await erroDe(svc.ler(presidente(), null, 'nao-e-uuid'))).toBeInstanceOf(NotFoundException);
  });

  it('o CPF com o dígito errado é 400 com o motivo, antes de qualquer gravação', async () => {
    const e = await erroDe(svc.salvar(presidente(), null, pessoas.joana, { cpf: '529.982.247-24', sexo: 'F' }));
    expect(e).toBeInstanceOf(BadRequestException);
    expect(e.getResponse().message).toBe('CPF inválido: o dígito verificador não confere. Confira os números.');
    const g = await gravado(pessoas.joana);
    expect({ cpf: g.cpf, sexo: g.sexo }).toEqual({ cpf: null, sexo: 'M' });
    // O nascimento no futuro, idem (o hoje do servidor).
    expect(await erroDe(svc.salvar(presidente(), null, pessoas.joana, { dataNascimento: '2999-01-01' }))).toBeInstanceOf(BadRequestException);
  });

  it('o CPF repetido na empresa é 409 com o nome de quem já o tem; a inativa ganha o caminho da recontratação; nada gravado', async () => {
    const e = await erroDe(svc.salvar(presidente(), null, pessoas.bia, { cpf: '529.982.247-25', sexo: 'F' }));
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ message: 'Este CPF já está no cadastro de Maria dos Dados. Nada foi gravado.', code: 'CPF_JA_CADASTRADO' });
    let g = await gravado(pessoas.bia);
    expect({ cpf: g.cpf, sexo: g.sexo, quinzenal: g.quinzenal }).toEqual({ cpf: null, sexo: null, quinzenal: null });

    await svc.salvar(presidente(), null, pessoas.ex, { cpf: CPF_EX });
    const e2 = await erroDe(svc.salvar(presidente(), null, pessoas.bia, { cpf: '111.444.777-35' }));
    expect(e2).toBeInstanceOf(ConflictException);
    expect(e2.getResponse().message).toBe(
      'Este CPF já está no cadastro de Ester Desligada. Para recontratar, reative o cadastro dela. Nada foi gravado.',
    );
    g = await gravado(pessoas.bia);
    expect(g.cpf).toBeNull();
    // Um CPF livre passa; e o mesmo CPF em OUTRA empresa também (o índice é por empresa).
    expect((await svc.salvar(presidente(), null, pessoas.bia, { cpf: CPF_LIVRE })).cpf).toBe(CPF_LIVRE);
    const deFora = ator('presidenteDeFora', 'presidente', null, OUTRA);
    expect((await svc.salvar(deFora, null, pessoas.deFora, { cpf: CPF_MARIA })).cpf).toBe(CPF_MARIA);
  });

  it('o 409 do CPF repetido só diz o nome a quem acharia a pessoa: fora da loja do gerente, sem o nome nem a situação', async () => {
    // A pessoa da loja B e o presidente (sem loja) com CPF, gravados pelo presidente.
    await svc.salvar(presidente(), null, pessoas.daLojaB, { cpf: CPF_DA_LOJA_B });
    await svc.salvar(presidente(), null, pessoas.presidente, { cpf: CPF_DO_PRESIDENTE });
    const FORA = 'Este CPF já está no cadastro de outra pessoa da empresa, fora da sua loja. Fale com o presidente. Nada foi gravado.';
    // O gerente da loja A digita, para a Joana (da loja dele), o CPF de quem é da loja B e o do presidente (sem loja).
    for (const cpf of [CPF_DA_LOJA_B, CPF_DO_PRESIDENTE]) {
      const e = await erroDe(svc.salvar(gerenteA(), lojaA, pessoas.joana, { cpf }));
      expect(e).toBeInstanceOf(ConflictException);
      expect(e.getResponse()).toEqual({ message: FORA, code: 'CPF_JA_CADASTRADO', details: { foraDaLoja: true } });
      for (const nome of ['Pessoa da loja B', 'Presidente DP']) expect(JSON.stringify(e.getResponse())).not.toContain(nome);
    }
    // Na loja dele, o nome continua — e a inativa, com o caminho da recontratação.
    const daLoja = await erroDe(svc.salvar(gerenteA(), lojaA, pessoas.joana, { cpf: CPF_MARIA }));
    expect(daLoja.getResponse()).toEqual({
      message: 'Este CPF já está no cadastro de Maria dos Dados. Nada foi gravado.',
      code: 'CPF_JA_CADASTRADO',
      details: { inativa: false },
    });
    const inativa = await erroDe(svc.salvar(gerenteA(), lojaA, pessoas.joana, { cpf: CPF_EX }));
    expect(inativa.getResponse().message).toBe(
      'Este CPF já está no cadastro de Ester Desligada. Para recontratar, reative o cadastro dela. Nada foi gravado.',
    );
    // O presidente com a loja A escolhida no seletor vê o nome de quem é da loja B: ele vê a empresa inteira.
    const doPresidente = await erroDe(svc.salvar(presidente(), lojaA, pessoas.joana, { cpf: CPF_DA_LOJA_B }));
    expect(doPresidente.getResponse().message).toBe('Este CPF já está no cadastro de Pessoa da loja B. Nada foi gravado.');
    // Nenhuma recusa gravou nada.
    expect((await gravado(pessoas.joana)).cpf).toBeNull();
  });

  it('tudo numa transação: a trilha da auditoria que falha desfaz os dados E o sinal da escala', async () => {
    const quebrada = new DadosPessoaisService(db, {
      registrarNaTransacao: async () => {
        throw new Error('a trilha não gravou');
      },
    } as any);
    await expect(quebrada.salvar(presidente(), null, pessoas.joana, { sexo: 'F' })).rejects.toThrow('a trilha não gravou');
    const g = await gravado(pessoas.joana);
    expect({ sexo: g.sexo, quinzenal: g.quinzenal }).toEqual({ sexo: 'M', quinzenal: false });
  });

  it('a escala avisa no 2º domingo seguido para a empregada (sexo F) e só no 3º para quem não é', async () => {
    // 01/03/2027 é uma segunda-feira: 5x2 com a folga na segunda e na terça trabalha os domingos 07/03 e 14/03 (e 21/03).
    const gerar = (colaboradorId: string, etiquetaId: string, dataFim: string) =>
      escala.gerarEscala(T, {
        colaboradorId,
        etiquetaId,
        jornadaTipo: '5x2',
        ...T8,
        folgasSemana: [1, 2],
        dataInicio: '2027-03-01',
        dataFim,
        feriadosFechar: false,
      }) as Promise<any>;
    const domingos = (r: any) => r.avisos.filter((a: any) => a.regra === 'domingo').map((a: any) => a.msg);

    const maria = await gerar(pessoas.maria, etiquetaMaria, '2027-03-14');
    expect(domingos(maria)).toEqual([
      '2 domingos seguidos sem folga (07/03 e 14/03). Para as empregadas, a folga cai num domingo pelo menos 1 vez a cada 2 semanas (CLT, art. 386; Portaria 2.041/2026, art. 5º, § 3º).',
    ]);

    const joana2 = await gerar(pessoas.joana, etiquetaJoana, '2027-03-14');
    expect(domingos(joana2)).toEqual([]);
    const joana3 = await gerar(pessoas.joana, etiquetaJoana, '2027-03-21');
    expect(domingos(joana3)).toEqual([
      '3 domingos seguidos sem folga (07/03, 14/03 e 21/03). No comércio, a folga cai num domingo pelo menos 1 vez a cada 3 semanas (para as mulheres, a cada 2).',
    ]);
  });

  it('a alocação avulsa (o mesmo caminho da troca de pessoa) também avisa o 2º domingo da empregada', async () => {
    // Maria trabalha o domingo 28/03/2027; alocar o domingo seguinte (04/04) avisa.
    await q(
      `insert into escala_alocacao (id, tenant_id, unidade_id, data, turno_id, etiqueta_id, colaborador_id) values ($1, $2, $3, '2027-03-28', $4, $5, $6)`,
      [idEscalaAlocacao(lojaA, '2027-03-28', turnoDia, pessoas.maria), T, lojaA, turnoDia, etiquetaMaria, pessoas.maria],
    );
    const r: any = await escala.create(T, { data: '2027-04-04', turnoId: turnoDia, etiquetaId: etiquetaMaria, colaboradorId: pessoas.maria } as any);
    expect(r.avisos.filter((a: any) => a.regra === 'domingo').map((a: any) => a.msg)).toEqual([
      expect.stringMatching(/^2 domingos seguidos sem folga \(28\/03 e 04\/04\)\. Para as empregadas/),
    ]);
  });

  it('a rota da escala devolve o sinal de cada pessoa da loja em uso (sem linha = falso); "todas" = a empresa inteira', async () => {
    const daLoja = await escala.regrasDasPessoas(T, lojaA);
    const mapa = new Map(daLoja.map((r) => [r.colaboradorId, r.domingoQuinzenal]));
    expect(mapa.get(pessoas.maria)).toBe(true);
    expect(mapa.get(pessoas.joana)).toBe(false);
    expect(mapa.get(pessoas.supervisorA)).toBe(false); // sem linha nenhuma
    expect(mapa.has(pessoas.daLojaB)).toBe(false); // outra loja
    expect(mapa.has(pessoas.deFora)).toBe(false); // outra empresa
    const todas = await escala.regrasDasPessoas(T, null);
    expect(todas.some((r) => r.colaboradorId === pessoas.daLojaB)).toBe(true);
    expect(todas.some((r) => r.colaboradorId === pessoas.deFora)).toBe(false);
  });
});

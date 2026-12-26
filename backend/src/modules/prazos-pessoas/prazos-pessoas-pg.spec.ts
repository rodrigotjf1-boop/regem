import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { escreverXlsx } from '../../common/escrever-planilha';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { DE_FABRICA } from './ajustes';
import { BancoDosPrazos, recusaDe, SCHEMA, SO_O_RELOGIO, URL_PG, type Cenario } from './banco-dos-prazos.teste-spec';
import { EQUIPE } from './equipe-do-prototipo.teste-spec';
import { PrazosPessoasDadosService } from './prazos-pessoas-dados.service';
import { oQueVe, travaDaEmpresa } from './prazos-pessoas.comum';
import { lerEquipe, lerLojas } from './prazos-pessoas.leitura';

/* eslint-disable @typescript-eslint/no-explicit-any */

// PRAZOS DAS PESSOAS E SINDICATO (fase D1, mig 625), contra o Postgres de verdade: o que se grava, o que não se grava, quem vê e o que
// acontece com dois ao mesmo tempo. As contas têm as provas delas, sem banco, em `contas-dos-prazos.spec.ts` e vizinhas.
//
// O relógio do Regem para no dia do protótipo (28/12/2026, meio-dia no Rio) e o banco corre em UTC, como na nuvem (V46).
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('prazos-pessoas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);

const HOJE = '2026-12-28';
const MEIO_DIA = new Date(`${HOJE}T15:00:00Z`);

descrever('prazos das pessoas e sindicato (Postgres real)', () => {
  const banco = new BancoDosPrazos();
  const { q, T, T2 } = banco;
  const antes: Record<string, string | undefined> = {};
  let auditoria: AuditoriaService;

  beforeAll(async () => {
    for (const k of ['EDGE_MODE', 'PRAZOS_DAS_PESSOAS']) antes[k] = process.env[k];
    delete process.env.EDGE_MODE;
    process.env.PRAZOS_DAS_PESSOAS = '1';
    await banco.montar();
    auditoria = new AuditoriaService(banco.db);
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: MEIO_DIA });
  });

  afterAll(async () => {
    jest.useRealTimers();
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await banco.desmontar();
  });

  beforeEach(async () => {
    jest.setSystemTime(MEIO_DIA);
    await banco.limpar();
  });

  // ───────────────────────────── a migration 625 ─────────────────────────────

  describe('a migration 625', () => {
    it('roda duas vezes, e a conferência dela dá certo em todas as linhas', () => {
      expect(banco.conferencia).toHaveLength(11);
      expect(banco.conferencia.filter((l) => l.ok !== true)).toEqual([]);
    });

    it('o motivo de um afastamento ou de uma proteção não tem onde ser escrito: cada coluna de texto diz o que guarda', async () => {
      const textos = await q(
        `select table_name as tabela, string_agg(column_name, ' ' order by column_name) as colunas from information_schema.columns
          where table_schema = $1 and table_name like 'prazo\\_pessoa\\_%' and data_type in ('text', 'character varying', 'jsonb', 'ARRAY')
          group by 1 order by 1`,
        [SCHEMA],
      );
      // Coluna nova de texto entra aqui com o que guarda. Nenhuma pode ser um lugar para escrever sobre a pessoa.
      expect(textos).toEqual([
        { tabela: 'prazo_pessoa_ajuste', colunas: 'atualizado_por_nome' },
        { tabela: 'prazo_pessoa_comprovante', colunas: 'arquivo_mime arquivo_nome arquivo_sha256 chave enviado_por_nome' },
        { tabela: 'prazo_pessoa_convencao', colunas: 'atualizado_por_nome conferida_por_nome conferida_resumo confirmada_por_nome criado_por_nome itens nome' },
        { tabela: 'prazo_pessoa_dados', colunas: 'admissao_origem atualizado_por_nome contrato contrato_origem ferias_origem salario_origem' },
        { tabela: 'prazo_pessoa_evento', colunas: 'acao assunto campos chave perfil quem_nome tipo' },
        { tabela: 'prazo_pessoa_ferias', colunas: 'combinada_por_nome desfeita_por_nome' },
        { tabela: 'prazo_pessoa_pin', colunas: 'alvo' },
      ]);
    });

    it('sem a linha da empresa, os ajustes são os de fábrica: os mesmos do código', async () => {
      const [l] = await q(
        `insert into prazo_pessoa_ajuste (tenant_id) values ($1)
         returning aviso_experiencia, primeiro_aviso_ferias, afastamento_com, lembrar_reajuste, mostrar_meses, ferias_juntas, gerencia_ve, preparar_recado`,
        [T],
      );
      expect({
        avisoDaExperiencia: l.aviso_experiencia, primeiroAvisoDeFerias: l.primeiro_aviso_ferias, afastamentoCom: l.afastamento_com,
        lembrarDoReajuste: l.lembrar_reajuste, mostrarOsMeses: l.mostrar_meses, feriasJuntas: l.ferias_juntas, gerenciaVe: l.gerencia_ve,
        prepararRecado: l.preparar_recado,
      }).toEqual(DE_FABRICA);
    });

    it('o histórico só cresce: nem mudar, nem desfazer duas vezes, nem repetir o mesmo pedido', async () => {
      const maria = await banco.pessoa(T, 'Maria Souza', banco.centro);
      const pedido = randomUUID();
      const novo = (acao: string, extra: Record<string, unknown> = {}) => {
        const campos = { tenant_id: T, colaborador_id: maria, tipo: 'afasta', chave: 'afasta:x:2026-12-01:13', acao, ...extra };
        const nomes = Object.keys(campos);
        return q(`insert into prazo_pessoa_evento (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')}) returning id::text as id`, Object.values(campos));
      };
      const [{ id }] = await novo('feito', { pedido });
      await expect(q(`update prazo_pessoa_evento set acao = 'pago' where id = $1`, [id])).rejects.toThrow('o histórico não muda depois de gravado');
      await expect(novo('feito', { pedido })).rejects.toThrow('uq_prazo_pessoa_evento_pedido');
      await novo('desfeito', { desfaz: id });
      await expect(novo('desfeito', { desfaz: id })).rejects.toThrow('uq_prazo_pessoa_evento_desfaz');

      // O que não faz sentido o banco recusa, venha de onde vier.
      await expect(novo('desfeito')).rejects.toThrow('ck_prazo_pessoa_evento_desfaz');
      await expect(novo('adiado')).rejects.toThrow('ck_prazo_pessoa_evento_adiado');
      await expect(novo('feito', { ate: HOJE })).rejects.toThrow('ck_prazo_pessoa_evento_ate');
      await expect(novo('recado')).rejects.toThrow('ck_prazo_pessoa_evento_assunto');
      await expect(novo('recado', { assunto: 'saude' })).rejects.toThrow('ck_prazo_pessoa_evento_assunto');
      await expect(novo('dados', { campos: ['motivo'] })).rejects.toThrow('ck_prazo_pessoa_evento_campos');
      await expect(novo('feito', { tipo: 'gravidez' })).rejects.toThrow('ck_prazo_pessoa_evento_tipo');
      expect(await q(`select acao from prazo_pessoa_evento where tenant_id = $1 order by ordem`, [T])).toEqual([{ acao: 'feito' }, { acao: 'desfeito' }]);

      // A pessoa excluída de vez leva o histórico dela, sem o gatilho segurar.
      await q(`delete from colaborador where id = $1`, [maria]);
      expect(await q(`select 1 from prazo_pessoa_evento where tenant_id = $1`, [T])).toEqual([]);
    });

    it('cada dado tem de onde veio, e nenhum entra pela metade', async () => {
      const ana = await banco.pessoa(T, 'Ana Moura', banco.centro);
      const gravar = (campos: Record<string, unknown>) => {
        const tudo = { tenant_id: T, colaborador_id: ana, ...campos };
        const nomes = Object.keys(tudo);
        return q(`insert into prazo_pessoa_dados (${nomes.join(', ')}) values (${nomes.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(tudo));
      };
      await expect(gravar({ admissao: '2026-11-20' })).rejects.toThrow('ck_prazo_pessoa_dados_origem');
      await expect(gravar({ admissao: '2026-11-20', admissao_origem: 'contratacao' })).rejects.toThrow('ck_prazo_pessoa_dados_origem');
      await expect(gravar({ contrato: 'pj', contrato_origem: 'informado' })).rejects.toThrow('ck_prazo_pessoa_dados_contrato');
      await expect(gravar({ salario_centavos: 0, salario_origem: 'informado' })).rejects.toThrow('ck_prazo_pessoa_dados_salario');
      await expect(gravar({ nunca_tirou: true, ultimas_ferias: '2026-01-05', ferias_origem: 'informado' })).rejects.toThrow('ck_prazo_pessoa_dados_ferias');
      await expect(gravar({ licenca_prevista: '2027-01-20' })).rejects.toThrow('ck_prazo_pessoa_dados_licenca');
      await gravar({ admissao: '2026-11-20', admissao_origem: 'planilha', nunca_tirou: true, ferias_origem: 'informado', protegida_ate: '2027-05-10' });
    });
  });

  // ───────────────────────────── os dados de cada pessoa ─────────────────────────────

  describe('os dados de cada pessoa', () => {
    let c: Cenario;
    let servico: PrazosPessoasDadosService;
    beforeEach(async () => {
      c = await banco.equipeDoPrototipo();
      servico = new PrazosPessoasDadosService(banco.db, auditoria);
    });

    const ler = (u: AuthUser = c.presidente, loja: string | null = u.unidadeId ?? null) => servico.ler(u, loja);
    const naTela = async (id: string, u: AuthUser = c.presidente) => {
      const achada = (await ler(u)).pessoas.find((p) => p.id === id);
      if (!achada) throw new Error('não está na tela');
      return achada;
    };
    /** Grava como a tela grava: a versão é a que ela mostrou agora. */
    const gravar = async (u: AuthUser, ditos: Array<{ id: string } & Record<string, unknown>>, extra: Record<string, unknown> = {}) => {
      const { pessoas } = await ler(u);
      return servico.gravar(u, u.unidadeId ?? null, { pessoas: ditos.map((d) => ({ versao: pessoas.find((p) => p.id === d.id)?.versao ?? '0'.repeat(24), ...d })), ...extra });
    };
    const eventos = () => q(`select acao, campos, so_presidente, quem_nome from prazo_pessoa_evento where tenant_id = $1 and quem_id is not null order by ordem`, [T]);
    const trilha = (acao: string) => q(`select detalhe, entidade_id::text as de from audit_log where tenant_id = $1 and acao = $2 order by seq desc limit 5`, [T, acao]);

    it('a equipe lida do banco é a do protótipo, pessoa por pessoa', async () => {
      const lida = await lerEquipe(banco.db, await oQueVe(banco.db, c.presidente, null), await lerLojas(banco.db, T, MEIO_DIA), MEIO_DIA);
      const comparar = (p: (typeof EQUIPE)[number]['p'], loja: string) => ({ ...p, folgas: p.folgas?.diasDaSemana ?? null, loja });
      expect(lida.pessoas.map((x) => comparar(x.p, x.loja.nome))).toEqual(EQUIPE.map((x) => ({ ...comparar(x.p, x.loja.nome), id: c.gente[x.p.id] })));
      expect([lida.bloqueados, lida.presidentes]).toEqual([[], []]);
      // Os feriados da cidade fecham o banco; os do país vêm com o nome que a frase usa.
      const loja = lida.pessoas[0].loja;
      expect(loja.feriadosDaCidade).toEqual(['2027-01-20', '2027-02-09', '2027-04-23']);
      expect([loja.hoje, loja.feriados.get('2027-01-20'), loja.feriados.get('2027-03-26')]).toEqual([HOJE, 'São Sebastião', 'Sexta-feira Santa']);
    });

    it('o presidente vê todos, com o que falta de cada um e de onde veio o que já está dito', async () => {
      const r = await ler();
      expect(r).toMatchObject({ hoje: HOJE, comValores: true, contagem: { todos: 10, prontos: 8, faltam: 2 }, foraDaLista: [] });
      // Igor saiu: não há o que completar.
      expect(r.pessoas.map((p) => p.nome)).not.toContain('Igor Martins');
      expect(r.pessoas.filter((p) => p.falta.length).map((p) => [p.nome, p.faltaTexto])).toEqual([
        ['Helena Castro', 'o dia da admissão'], ['João Teles', 'o dia da admissão e o salário'],
      ]);
      expect(await naTela(c.gente.bruno)).toMatchObject({
        funcao: 'Cozinheiro', loja: 'Loja Centro', daContratacao: false, pode: ['admissao', 'contrato', 'salario', 'ferias'],
        admissao: { valor: '2024-03-04', origem: 'informado' }, salario: { valor: 215000, origem: 'informado' }, ferias: { ultimas: '2025-06-04', nuncaTirou: false, origem: 'informado' },
      });
    });

    it('o gerente vê a loja dele, e nada de salário: nem o valor, nem que ele falta', async () => {
      const r = await ler(c.gerente);
      expect(r.comValores).toBe(false);
      expect(r.pessoas.map((p) => p.nome)).toEqual(['Ana Souza', 'Bruno Nunes', 'Carla Dias', 'Elisa Prado', 'Helena Castro', 'Otávio Reis']);
      expect(r.pessoas.every((p) => p.salario === null && !p.pode.includes('salario') && !p.falta.includes('salario'))).toBe(true);
      const texto = semSorteio(r);
      for (const valor of ['215000', '205000', '185000', '181000', '190762', '2.150', '1.907']) expect(texto).not.toContain(valor);
      // A versão dele não muda quando o presidente mexe no salário: ele não tem como saber.
      const antes = (await naTela(c.gente.bruno, c.gerente)).versao;
      await gravar(c.presidente, [{ id: c.gente.bruno, salarioCentavos: 230000 }]);
      expect((await naTela(c.gente.bruno, c.gerente)).versao).toBe(antes);
    });

    it('grava pela metade, volta depois, e cada gravação fica no histórico sem o valor', async () => {
      const r = await gravar(c.presidente, [{ id: c.gente.joao, admissao: '2025-04-07' }, { id: c.gente.helena, admissao: '2024-02-05', ultimasFerias: '2025-03-10' }]);
      expect(r).toMatchObject({ gravados: 2, contagem: { todos: 10, prontos: 9, faltam: 1 } });
      expect(await naTela(c.gente.joao)).toMatchObject({ falta: ['salario'], contrato: { valor: 'clt', origem: 'cadastro' }, admissao: { valor: '2025-04-07', origem: 'informado' } });

      await gravar(c.presidente, [{ id: c.gente.joao, salarioCentavos: 182000, nuncaTirou: true }]);
      await gravar(c.presidente, [{ id: c.gente.joao, salarioCentavos: 183000 }]);
      expect(await naTela(c.gente.joao)).toMatchObject({ falta: [], salario: { valor: 183000 }, ferias: { ultimas: null, nuncaTirou: true, origem: 'informado' }, admissao: { valor: '2025-04-07' } });
      const por = { quem_nome: 'Paula Presidente' };
      expect((await eventos()).slice(2)).toEqual([
        { acao: 'dados', campos: ['salario', 'ferias'], so_presidente: false, ...por },
        // Só o salário: a gerência não recebe nem que alguém mexeu.
        { acao: 'dados', campos: ['salario'], so_presidente: true, ...por },
      ]);
      const [ultima, , primeira] = await trilha('prazos_pessoas_dados');
      expect(ultima).toEqual({ detalhe: { quantos: 1, pessoas: ['João Teles'], dados: ['salario'], origem: 'informado' }, de: c.gente.joao });
      expect(primeira.detalhe).toMatchObject({ quantos: 2, dados: ['admissao', 'ferias'] });
      expect(semSorteio(await trilha('prazos_pessoas_dados'))).not.toMatch(/18[23]000/);
    });

    it('a rede que repete não grava de novo, e quem mudou no meio volta com o que é agora', async () => {
      const { versao } = await naTela(c.gente.joao);
      const pedido = { pessoas: [{ id: c.gente.joao, versao, admissao: '2025-04-07' }] };
      expect((await servico.gravar(c.presidente, null, pedido)).gravados).toBe(1);
      expect((await servico.gravar(c.presidente, null, pedido)).gravados).toBe(0);
      expect(await eventos()).toHaveLength(1);
      // Outro dia, pela tela velha: a pessoa vê o que foi gravado e decide.
      const r = await recusaDe(servico.gravar(c.presidente, null, { pessoas: [{ id: c.gente.joao, versao, admissao: '2025-04-08' }] }), 'DADOS_MUDARAM');
      expect(r.message).toContain('Os dados de João Teles mudaram');
      expect(r.details.pessoas).toEqual([expect.objectContaining({ id: c.gente.joao, admissao: { valor: '2025-04-07', origem: 'informado' } })]);
    });

    it('dois ao mesmo tempo, com dias diferentes: um grava, o outro fica sabendo', async () => {
      const { versao } = await naTela(c.gente.joao);
      const com = (admissao: string) => () => servico.gravar(c.presidente, null, { pessoas: [{ id: c.gente.joao, versao, admissao }] });
      const r = await banco.aoMesmoTempo((x) => x.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(T)]), [com('2025-04-07'), com('2025-05-05')]);
      expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.getResponse().code).toBe('DADOS_MUDARAM');
      expect(await eventos()).toHaveLength(1);
    });

    it('todos ou nenhum: um dado errado, ou a trilha que falha, e nada fica gravado', async () => {
      const certo = { id: c.gente.joao, admissao: '2025-04-07' };
      await recusaDe(gravar(c.presidente, [certo, { id: c.gente.helena, admissao: '2027-02-05' }]), 'ADMISSAO_INVALIDA');
      await recusaDe(gravar(c.presidente, [certo, { id: c.gente.bruno, contrato: 'experiencia' }]), 'CONTRATO_INVALIDO');
      await recusaDe(gravar(c.presidente, [certo, { id: c.gente.bruno, ultimasFerias: '2024-02-01' }]), 'FERIAS_INVALIDAS');
      await recusaDe(gravar(c.presidente, [certo, { id: c.gente.bruno, ultimasFerias: '2027-01-04' }]), 'FERIAS_INVALIDAS');
      const { versao } = await naTela(c.gente.joao);
      const quebrado = banco.queFalha('insert into prazo_pessoa_evento');
      await expect(new PrazosPessoasDadosService(quebrado, auditoria).gravar(c.presidente, null, { pessoas: [{ ...certo, versao }] })).rejects.toThrow('falha de propósito');
      expect((await naTela(c.gente.joao)).admissao).toEqual({ valor: null, origem: null });
      expect(await eventos()).toEqual([]);
    });

    it('o corpo com campo de fora, dia que não existe ou a mesma pessoa duas vezes é recusado antes de tudo', async () => {
      const { versao } = await naTela(c.gente.joao);
      const id = c.gente.joao;
      const corpos: unknown[] = [
        { pessoas: [] }, { pessoas: [{ id, versao }] }, { pessoas: [{ id, admissao: '2025-04-07' }] }, { pessoas: [{ id, versao, admissao: '2025-02-30' }] },
        { pessoas: [{ id, versao, salarioCentavos: 1820.5 }] }, { pessoas: [{ id, versao, salarioCentavos: '182000' }] }, { pessoas: [{ id, versao, contrato: 'pj' }] },
        { pessoas: [{ id, versao, admissao: '2025-04-07', motivo: 'x' }] }, { pessoas: [{ id, versao, nuncaTirou: true, ultimasFerias: '2025-05-05' }] },
        { pessoas: [{ id, versao, nuncaTirou: true }, { id: id.toUpperCase(), versao, admissao: '2025-04-07' }] }, { pessoas: [{ id, versao, nuncaTirou: true }], motivo: 'x' },
        { origem: 'contratacao', pessoas: [{ id, versao, nuncaTirou: true }] },
      ];
      for (const corpo of corpos) await recusaDe(servico.gravar(c.presidente, null, corpo), 'CORPO_INVALIDO');
      expect(await eventos()).toEqual([]);
    });

    it('o gerente completa quem é da loja dele e está abaixo dele; o salário e a planilha são só do presidente', async () => {
      expect((await gravar(c.gerente, [{ id: c.gente.helena, admissao: '2024-02-05' }])).gravados).toBe(1);
      // A gravação dele não apaga o salário que ele não vê.
      expect(await naTela(c.gente.helena)).toMatchObject({ admissao: { valor: '2024-02-05' }, salario: { valor: 181000, origem: 'informado' } });

      await recusaDe(gravar(c.gerente, [{ id: c.gente.helena, salarioCentavos: 1 }]), 'SO_PRESIDENTE');
      await recusaDe(gravar(c.gerente, [{ id: c.gente.helena, nuncaTirou: true }], { origem: 'planilha' }), 'SO_PRESIDENTE');
      // Da outra loja: para ele, não existe.
      await recusaDe(gravar(c.gerente, [{ id: c.gente.joao, admissao: '2025-04-07' }]), 'PESSOA_NAO_ENCONTRADA');
      const colega = await banco.usuario(T, 'Gisa Gerente', 'gerente', banco.centro, 'clt');
      await recusaDe(gravar(c.gerente, [{ id: colega.colaboradorId!, admissao: '2024-02-05' }]), 'NIVEL');
      // De si mesmo ele vê, e não mexe.
      expect(await naTela(colega.colaboradorId!, colega)).toMatchObject({ pode: [], falta: ['admissao'] });
      await recusaDe(gravar(colega, [{ id: colega.colaboradorId!, admissao: '2024-02-05' }]), 'NIVEL');
      expect((await naTela(colega.colaboradorId!)).pode).toContain('salario');
    });

    it('outra empresa, quem não é gerência e o servidor da loja não chegam aqui; desligada, ninguém chega', async () => {
      const outra = await banco.usuario(T2, 'Dona da outra', 'presidente', null);
      expect((await ler(outra)).pessoas).toEqual([]);
      await recusaDe(gravar(outra, [{ id: c.gente.joao, admissao: '2025-04-07' }]), 'PESSOA_NAO_ENCONTRADA');
      for (const nivel of ['supervisao', 'execucao'] as const) {
        const u = await banco.usuario(T, `Alguém da ${nivel}`, nivel, banco.centro);
        await recusaDe(ler(u), 'SEM_ACESSO');
        await recusaDe(servico.gravar(u, u.unidadeId ?? null, { pessoas: [{ id: c.gente.joao, versao: '0'.repeat(24), nuncaTirou: true }] }), 'SO_LEITURA');
      }
      await banco.novo('prazo_pessoa_ajuste', { tenant_id: T, gerencia_ve: false });
      await recusaDe(ler(c.gerente), 'SO_PRESIDENTE');
      expect((await ler()).pessoas).toHaveLength(10);
      process.env.PRAZOS_DAS_PESSOAS = '';
      await recusaDe(ler(), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(servico.gravar(c.presidente, null, {}), 'PRAZOS_INDISPONIVEIS');
      process.env.PRAZOS_DAS_PESSOAS = '1';
    });

    it('quem entrou pela Contratação já vem pronto: o contrato manda, e aqui só se dizem as férias', async () => {
      const lia = await banco.pessoa(T, 'Lia Barros', banco.centro);
      await banco.contratada(T, lia, { inicio: '2026-12-01', salario: 191000 });
      const p = await naTela(lia);
      expect(p).toMatchObject({
        daContratacao: true, falta: [], pode: ['ferias'], admissao: { valor: '2026-12-01', origem: 'contratacao' }, contrato: { valor: 'experiencia', origem: 'contratacao' },
        salario: { valor: 191000, origem: 'contratacao' },
      });
      await recusaDe(gravar(c.presidente, [{ id: lia, salarioCentavos: 200000 }]), 'DA_CONTRATACAO');
      await recusaDe(gravar(c.presidente, [{ id: lia, admissao: '2026-12-02' }]), 'DA_CONTRATACAO');
      // Dizer o mesmo que o contrato não é uma mudança.
      expect((await gravar(c.presidente, [{ id: lia, admissao: '2026-12-01' }])).gravados).toBe(0);

      // Intermitente: sem salário do mês, nada falta. Quem passou a CLT no cadastro é CLT, com o salário a dizer.
      const rui = await banco.pessoa(T, 'Rui Santos', banco.centro, { vinculo: 'intermitente' });
      await banco.contratada(T, rui, { inicio: '2026-03-02', vinculo: 'intermitente' });
      expect(await naTela(rui)).toMatchObject({ daContratacao: true, falta: [], contrato: { valor: 'intermitente' }, salario: { valor: null } });
      await q(`update colaborador set vinculo = 'clt' where id = $1`, [rui]);
      expect(await naTela(rui)).toMatchObject({ daContratacao: false, falta: ['salario'], contrato: { valor: 'clt', origem: 'cadastro' }, pode: ['contrato', 'salario', 'ferias'] });

      // A admissão que ainda não começou é da Contratação; a que não deu certo não conta.
      const nova = await banco.pessoa(T, 'Nova Pessoa', banco.centro);
      await banco.contratada(T, nova, { inicio: '2027-01-11', situacao: 'em_andamento' });
      expect((await ler()).pessoas.map((x) => x.nome)).not.toContain('Nova Pessoa');
      await q(`update admissao set situacao = 'encerrada', encerrada_em = now(), encerramento_motivo = 'desistiu' where colaborador_id = $1`, [nova]);
      expect((await naTela(nova)).falta).toEqual(['admissao', 'salario']);
    });

    it('quem saiu e voltou começa de novo: nada de antes da saída vale', async () => {
      await q(`update colaborador set desligamento_data = '2026-06-30', desligamento_tipo = 'pedido_demissao', desligado_em = '2026-06-30T20:00:00Z' where id = $1`, [c.gente.carla]);
      expect(await naTela(c.gente.carla)).toMatchObject({
        falta: ['admissao', 'salario'], admissao: { valor: null }, salario: { valor: null }, ferias: { ultimas: null, origem: null },
      });
      await gravar(c.presidente, [{ id: c.gente.carla, admissao: '2026-10-05' }]);
      // O salário e as férias de antes não voltam com a data nova.
      expect(await naTela(c.gente.carla)).toMatchObject({ falta: ['contrato', 'salario'], admissao: { valor: '2026-10-05' }, ferias: { ultimas: null } });
    });

    it('quem está bloqueado sem a saída registrada fica fora, e a tela diz quem e onde se resolve', async () => {
      await q(`update colaborador set status = 'bloqueado' where id = any($1::uuid[])`, [[c.gente.bruno, c.gente.davi]]);
      const { foraDaLista, pessoas } = await ler();
      expect(pessoas).toHaveLength(8);
      expect(foraDaLista).toEqual([
        {
          motivo: 'bloqueado', quantos: 2, quem: 'Bruno Nunes e Davi Rocha',
          texto: '2 pessoas estão com o acesso bloqueado e sem a saída registrada: os prazos delas não aparecem aqui.',
          onde: { texto: 'Pessoas › Gerenciamento de ponto › Registrar desligamento', rota: '/pessoas' },
        },
      ]);
      expect((await ler(c.gerente)).foraDaLista).toMatchObject([{ quantos: 1, quem: 'Bruno Nunes' }]);
    });

    it('quem é empregado no cadastro e tem o acesso de presidente fica fora com a frase que diz por quê, e só o presidente fica sabendo', async () => {
      await banco.usuario(T, 'Sônia Sócia', 'presidente', banco.centro, 'clt');
      const { foraDaLista, pessoas, contagem } = await ler();
      expect([pessoas.length, contagem.todos]).toEqual([10, 10]);
      expect(foraDaLista).toEqual([
        {
          motivo: 'presidente', quantos: 1, quem: 'Sônia Sócia',
          texto: '1 pessoa com o acesso de presidente fica fora: quem é sócio não tem estes prazos. Se ela é empregada, mude a função dela em Cadastros › Colaboradores: o acesso acompanha.',
          onde: { texto: 'Cadastros › Colaboradores', rota: '/cadastros' },
        },
      ]);

      // Duas, e uma delas bloqueada: a bloqueada não trabalha com acesso nenhum, e as frases não se misturam.
      await banco.usuario(T, 'Tito Sócio', 'presidente', null, 'clt');
      const bloqueada = await banco.usuario(T, 'Vera Sócia', 'presidente', null, 'clt');
      await q(`update colaborador set status = 'bloqueado' where id = $1`, [bloqueada.colaboradorId]);
      expect((await ler()).foraDaLista).toMatchObject([{ motivo: 'presidente', quantos: 2, quem: 'Sônia Sócia e Tito Sócio' }]);

      // O gerente da mesma loja não fica sabendo, nem pela contagem.
      const doGerente = await ler(c.gerente);
      expect(doGerente.foraDaLista).toEqual([]);
      expect(JSON.stringify(doGerente)).not.toMatch(/presidente|Sócia/i);
    });

    // ─── a planilha da contabilidade ───────────────────────────────────────────────

    const CPF = { bruno: '52998224725', davi: '11144477735' };
    const planilha = (...linhas: Array<Array<string | number>>) => ({
      buffer: escreverXlsx([['Nome', 'CPF', 'Admissão', 'Contrato', 'Salário', 'Últimas férias'], ...linhas]), originalname: 'relacao.xlsx',
    });
    const comCpf = async () => {
      for (const quem of ['bruno', 'davi'] as const) await banco.novo('colaborador_dados_pessoais', { colaborador_id: c.gente[quem], tenant_id: T, cpf: CPF[quem] });
    };

    it('a planilha mostra antes de gravar: quem casou, o que é novo, o que está diferente e quem ficou de fora', async () => {
      await comCpf();
      const antes = (await ler()).pessoas;
      const r = await servico.previa(
        c.presidente,
        planilha(
          // Casa pelo CPF, com o nome de casada; o salário é outro.
          ['Bruno Nunes Araújo', '529.982.247-25', '04/03/2024', 'CLT', 2300, ''], ['JOAO TELES', '', '07/04/2025', 'CLT', 1820, ''], ['Davi Rocha', '529.982.247-26', '10/02/2025', '', 'a combinar', ''],
          ['Fulano de Teste', '', '01/02/2025', 'CLT', 1900, ''], ['Elisa Prado', '', '12/05/2025', '', '', '01/02/2025'], ['Ana Souza', '', '17/11/2026', '', '', ''], ['Ana Souza', '', '18/11/2026', '', '', ''],
        ),
      );
      expect(r.resumo).toEqual({ linhas: 7, casaram: 4, naoCasaram: 3, comNovidade: 2, diferentes: 1 });
      expect(r.casaram.map((l) => [l.pessoa.nome, l.por, l.campos.map((x) => `${x.campo}: ${x.situacao}`).join(', '), l.naoLidos.map((n) => n.campo).join(' '), l.problema])).toEqual([
        ['Bruno Nunes', 'cpf', 'admissao: igual, contrato: igual, salario: diferente', '', null],
        ['João Teles', 'nome', 'admissao: novo, contrato: novo, salario: novo', '', null],
        ['Davi Rocha', 'nome', 'admissao: igual', 'cpf salario', null],
        ['Elisa Prado', 'nome', 'admissao: igual, ferias: novo', '', 'Elisa entrou em 12/05/2025: as últimas férias têm de ser depois desse dia.'],
      ]);
      expect(r.casaram[0].campos[2]).toEqual({ campo: 'salario', de: 215000, para: 230000, situacao: 'diferente' });
      expect(r.naoCasaram).toEqual([
        { linha: 5, nome: 'Fulano de Teste', motivo: 'ninguem', texto: 'Ninguém com esse nome na equipe de hoje' },
        { linha: 7, nome: 'Ana Souza', motivo: 'repetida', texto: 'A mesma pessoa está em mais de uma linha da planilha' },
        { linha: 8, nome: 'Ana Souza', motivo: 'repetida', texto: 'A mesma pessoa está em mais de uma linha da planilha' },
      ]);
      expect(r.foraDaPlanilha).toContainEqual({ id: c.gente.helena, nome: 'Helena Castro', faltaTexto: 'o dia da admissão' });
      // Nenhum CPF volta, nem o da planilha, nem o do cadastro.
      const texto = semSorteio(r);
      for (const numero of ['529982247', '529.982.247', '111444777']) expect(texto).not.toContain(numero);
      // E nada foi gravado.
      expect((await ler()).pessoas).toEqual(antes);
      expect(await eventos()).toEqual([]);
    });

    it('o sim grava o que a pessoa marcou, com a origem', async () => {
      const r = await servico.previa(c.presidente, planilha(['João Teles', '', '07/04/2025', 'CLT', 1820, ''], ['Bruno Nunes', '', '', '', 2300, '']));
      const [joao, bruno] = r.casaram;
      const g = await servico.gravar(c.presidente, banco.centro.id, {
        origem: 'planilha', pessoas: [{ id: joao.pessoa.id, versao: joao.versao, admissao: '2025-04-07', contrato: 'clt', salarioCentavos: 182000 }, { id: bruno.pessoa.id, versao: bruno.versao, salarioCentavos: 230000 }],
      });
      expect(g.gravados).toBe(2);
      // A tela estava na Loja Centro; a planilha é da empresa, e João é da Norte.
      expect(await naTela(c.gente.joao)).toMatchObject({ falta: [], admissao: { origem: 'planilha' }, contrato: { valor: 'clt', origem: 'planilha' }, salario: { valor: 182000, origem: 'planilha' } });
      expect(await naTela(c.gente.bruno)).toMatchObject({ admissao: { origem: 'informado' }, salario: { valor: 230000, origem: 'planilha' } });
      expect((await trilha('prazos_pessoas_dados'))[0].detalhe).toMatchObject({ quantos: 2, origem: 'planilha' });
    });

    it('só o presidente abre a planilha, e o arquivo que não serve diz o que fazer', async () => {
      await recusaDe(servico.previa(c.gerente, planilha(['João Teles', '', '07/04/2025', '', '', ''])), 'SO_PRESIDENTE');
      await recusaDe(servico.previa(c.presidente, undefined), 'PLANILHA_FALTA');
      expect((await recusaDe(servico.previa(c.presidente, { buffer: Buffer.from('%PDF-1.7'), originalname: 'folha.pdf' }), 'PLANILHA_INVALIDA')).message).toMatch(/^Envie em Excel/);
    });
  });
});

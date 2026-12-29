import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { escreverXlsx } from '../../common/escrever-planilha';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ModuloService } from '../modulo/modulo.service';
import { DE_FABRICA } from './ajustes';
import { BancoDosPrazos, recusaDe, SCHEMA, SO_O_RELOGIO, URL_PG, type Cenario } from './banco-dos-prazos.teste-spec';
import { convencaoDaLoja, lerConvencoes } from './convencao.leitura';
import { EQUIPE, LISTA_DO_PROTOTIPO } from './equipe-do-prototipo.teste-spec';
import { ACOES_DO_EVENTO } from './eventos-dos-prazos';
import { chamadorDe, rotasDe, subirOsPrazos, type Como, type Dita } from './porta-dos-prazos.teste-spec';
import { PrazosPessoasAcoesService } from './prazos-pessoas-acoes.service';
import { PrazosPessoasAjustesService } from './prazos-pessoas-ajustes.service';
import { PrazosPessoasDadosService } from './prazos-pessoas-dados.service';
import { PrazosPessoasFeriasService } from './prazos-pessoas-ferias.service';
import { PrazosPessoasLicencaService } from './prazos-pessoas-licenca.service';
import { PrazosPessoasPinService } from './prazos-pessoas-pin.service';
import { PrazosPessoasRecadoService } from './prazos-pessoas-recado.service';
import { PrazosPessoasSaidaService } from './prazos-pessoas-saida.service';
import { PrazosPessoasSindicatoService } from './prazos-pessoas-sindicato.service';
import { PrazosPessoasController } from './prazos-pessoas.controller';
import { gravarRespostas } from './prazos-pessoas.respostas.teste-spec';
import { lerAjustes, oQueVe, travaDaEmpresa } from './prazos-pessoas.comum';
import { lerEquipe, lerLojas } from './prazos-pessoas.leitura';
import { PrazosPessoasService } from './prazos-pessoas.service';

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
const PIN = '730951';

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

  /** A trilha, da mais nova à mais antiga: o que é só do presidente vem com o começo dele. */
  const trilha = (acao: string) =>
    q(`select acao, detalhe, entidade_id::text as de from audit_log where tenant_id = $1 and acao in ($2, 'so_presidente_' || $2) order by seq desc limit 5`, [T, `prazos_pessoas_${acao}`]);

  /** A trilha só cresce, de um teste para o outro: o que se prova é quantas entraram. */
  const quantasNaTrilha = async (acao: string): Promise<number> =>
    (await q(`select count(*)::int as n from audit_log where tenant_id = $1 and acao in ($2, 'so_presidente_' || $2)`, [T, `prazos_pessoas_${acao}`]))[0].n;
  const semTrilha = { registrarNaTransacao: async () => { throw new Error('falha de propósito'); }, registrar: async () => undefined } as unknown as AuditoriaService;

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

    it('sem a linha da empresa, os ajustes são os de fábrica: os mesmos do código, numa tabela, na outra ou nas duas', async () => {
      expect(await lerAjustes(banco.db, T)).toEqual(DE_FABRICA);
      await q(`insert into prazo_pessoa_ajuste (tenant_id) values ($1)`, [T]);
      expect(await lerAjustes(banco.db, T)).toEqual(DE_FABRICA);
      await q(`insert into gorjeta_ajuste (tenant_id) values ($1)`, [T]);
      expect(await lerAjustes(banco.db, T)).toEqual(DE_FABRICA);
      await q(`delete from prazo_pessoa_ajuste where tenant_id = $1`, [T]);
      expect(await lerAjustes(banco.db, T)).toEqual(DE_FABRICA);
      // Mudado o `default` de uma delas ou o do código, a comparação de cima reprova: nenhum campo vem de `null`.
      await q(`update gorjeta_ajuste set pessoa_ve = false, gerencia_ve = true where tenant_id = $1`, [T]);
      await q(`insert into prazo_pessoa_ajuste (tenant_id, ferias_juntas) values ($1, 0)`, [T]);
      expect(await lerAjustes(banco.db, T)).toEqual({ ...DE_FABRICA, gorjetaPessoaVe: false, gorjetaGerenciaVe: true, feriasJuntas: 0 });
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

    it('as ações que o banco aceita são as do código, nem uma a mais', async () => {
      const [{ regra }] = await q(
        `select pg_get_constraintdef(oid) as regra from pg_constraint where conname = 'ck_prazo_pessoa_evento_acao' and connamespace = $1::regnamespace`, [SCHEMA],
      );
      const aceitas = [...String(regra).matchAll(/'([a-z_]+)'::text/g)].map((x) => x[1]);
      expect(aceitas.sort()).toEqual([...ACOES_DO_EVENTO].sort());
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
      const [ultima, , primeira] = await trilha('dados');
      expect(ultima).toEqual({ acao: 'so_presidente_prazos_pessoas_dados', detalhe: { quantos: 1, pessoas: ['João Teles'], dados: ['salario'], origem: 'informado' }, de: c.gente.joao });
      expect(primeira).toMatchObject({ acao: 'prazos_pessoas_dados', detalhe: { quantos: 2, dados: ['admissao', 'ferias'] } });
      expect(semSorteio(await trilha('dados'))).not.toMatch(/18[23]000/);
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
      expect((await trilha('dados'))[0].detalhe).toMatchObject({ quantos: 2, origem: 'planilha' });
    });

    it('só o presidente abre a planilha, e o arquivo que não serve diz o que fazer', async () => {
      await recusaDe(servico.previa(c.gerente, planilha(['João Teles', '', '07/04/2025', '', '', ''])), 'SO_PRESIDENTE');
      await recusaDe(servico.previa(c.presidente, undefined), 'PLANILHA_FALTA');
      expect((await recusaDe(servico.previa(c.presidente, { buffer: Buffer.from('%PDF-1.7'), originalname: 'folha.pdf' }), 'PLANILHA_INVALIDA')).message).toMatch(/^Envie em Excel/);
    });
  });

  // ───────────────────────────── a lista e a gaveta ─────────────────────────────

  /** O id da linha pelo apelido do desenho ("ferias_davi", "base_rio"), e a volta. */
  const idDa = (c: Cenario, nome: string): string => {
    const [tipo, quem] = nome.split('_');
    return `${tipo}_${quem === 'rio' ? c.convencao : c.gente[quem]}`;
  };
  const apelidoDe = (c: Cenario, id: string): string => {
    const [tipo, de] = id.split('_');
    return `${tipo}_${de === c.convencao ? 'rio' : (Object.keys(c.gente).find((k) => c.gente[k] === de) ?? de)}`;
  };
  /** Tudo o que a gerência não pode receber, como o servidor o escreveria. */
  const VALORES = /R\$|215000|205000|185000|181000|182000|190762|173345|45000|2\.150|1\.907|1\.733/;

  describe('a lista e a gaveta', () => {
    let c: Cenario;
    let prazos: PrazosPessoasService;
    beforeEach(async () => {
      c = await banco.equipeDoPrototipo();
      prazos = new PrazosPessoasService(banco.db);
    });
    const lista = (u: AuthUser = c.presidente, consulta: object = {}) => prazos.lista(u, u.unidadeId ?? null, consulta);
    const abrir = (nome: string, u: AuthUser = c.presidente) => prazos.gaveta(u, u.unidadeId ?? null, idDa(c, nome));
    const parteDa = (g: { partes: Array<{ titulo: string; pares: any[]; textos: any[] }> }, titulo: string) => g.partes.find((p) => p.titulo === titulo)!;

    it('a lista lida do banco é a do protótipo, na mesma ordem, com as duas datas e quem pede', async () => {
      const r = await lista();
      expect(r.linhas.map((l) => [apelidoDe(c, l.id), l.situacao, l.seguro?.dia ?? null, l.data?.dia ?? null])).toEqual(LISTA_DO_PROTOTIPO);
      expect(r).toMatchObject({
        hoje: HOJE, comValores: true, podeGravar: true, proximo: null, foraDaLista: [], dados: { todos: 10, faltam: 2 }, contagem: { todos: 15, passou: 1, chegando: 7, falta: 2, emdia: 5 },
        lojas: [{ id: banco.centro.id, nome: 'Loja Centro' }, { id: banco.norte.id, nome: 'Loja Norte' }],
      });
      expect(r.pedem).toEqual({
        quantos: 4, ate: '2026-12-30',
        itens: [
          { id: idDa(c, 'ferias_davi'), quem: 'Davi Rocha', frase: 'férias: entregar o papel do aviso. O dia seguro passou há 20 dias.' },
          { id: idDa(c, 'exper_ana'), quem: 'Ana Souza', frase: 'experiência: renovar ou encerrar, hoje.' },
          { id: idDa(c, 'ferias_bruno'), quem: 'Bruno Nunes', frase: 'férias: entregar o papel do aviso, em 2 dias.' },
          { id: idDa(c, 'rescisao_igor'), quem: 'Igor Martins', frase: 'pagar a rescisão e entregar os papéis, em 2 dias.' },
        ],
      });
      expect(r.linhas[0]).toMatchObject({
        quem: 'Davi Rocha', meta: 'Auxiliar de cozinha · Loja Norte', seguro: { dia: '2026-12-08', quando: 'terça, há 20 dias' }, data: { dia: '2027-02-09', quando: 'terça, em 43 dias' },
      });
      expect(r.linhas.find((l) => l.tipo === 'afasta')).toMatchObject({ marca: '13 de 15 dias', seguro: null });
    });

    it('os filtros escolhem o que aparece; a contagem segue os outros filtros, e o que pede agora não muda', async () => {
      const nomes = async (consulta: object) => {
        const r = await lista(c.presidente, consulta);
        expect(r.pedem.quantos).toBe(4);
        return [r.linhas.map((l) => apelidoDe(c, l.id)), r.contagem.todos];
      };
      expect(await nomes({ situacao: 'passou' })).toEqual([['ferias_davi'], 15]);
      expect(await nomes({ tipo: 'exper' })).toEqual([['exper_ana', 'exper_gustavo'], 2]);
      expect(await nomes({ loja: banco.norte.id, tipo: 'ferias' })).toEqual([['ferias_davi', 'ferias_fabio'], 2]);
      expect(await nomes({ busca: 'otavio' })).toEqual([['pai_otavio', 'ferias_otavio'], 2]);
      for (const fora of [{ situacao: 'x' }, { tipo: 'pai' }, { loja: 'x' }, { ordem: 'nome' }, { busca: 'a'.repeat(81) }]) await recusaDe(lista(c.presidente, fora), 'CORPO_INVALIDO');
      // A loja escolhida no topo do app recorta tudo, e some o filtro de loja.
      const norte = await prazos.lista(c.presidente, banco.norte.id, {});
      expect([norte.lojas, norte.linhas.map((l) => apelidoDe(c, l.id))]).toEqual([
        [], ['ferias_davi', 'afasta_fabio', 'exper_gustavo', 'falta_joao', 'base_rio', 'ferias_fabio'],
      ]);
    });

    it('o gerente vê as datas da loja dele, sem o piso, sem valor nenhum e sem o nome da outra loja', async () => {
      const r = await lista(c.gerente);
      expect(r.linhas.map((l) => apelidoDe(c, l.id))).toEqual([
        'exper_ana', 'ferias_bruno', 'rescisao_igor', 'pai_otavio', 'falta_helena', 'base_rio', 'ferias_elisa', 'ferias_carla', 'ferias_otavio',
      ]);
      expect(r).toMatchObject({ comValores: false, podeGravar: true, lojas: [], contagem: { todos: 9 }, dados: { todos: 6, faltam: 1 } });
      expect(r.linhas.find((l) => l.tipo === 'base')!.meta).toBe('Loja Centro');
      const tudo = [r, ...(await Promise.all(r.linhas.map((l) => prazos.gaveta(c.gerente, c.gerente.unidadeId ?? null, l.id))))];
      expect(semSorteio(tudo)).not.toMatch(VALORES);
      expect(JSON.stringify(tudo)).not.toMatch(/Loja Norte|Davi Rocha|Fábio|Gustavo|João Teles/);
      // A data-base ele só lê.
      expect((await abrir('base_rio', c.gerente)).acoes.map((a) => a.chave)).toEqual(['ver_convencao']);
    });

    it('as pessoas que cada um vê vêm com os prazos delas: é por aqui que o Mister acha alguém pelo nome', async () => {
      const daTela = async (u: AuthUser) => (await lista(u)).linhas.map((l) => l.id);
      const r = await prazos.pessoas(c.presidente, null);
      expect([...r.pessoas.flatMap((p) => p.linhas), ...r.daConvencao].sort()).toEqual((await daTela(c.presidente)).sort());
      expect(r.daConvencao.map((id) => apelidoDe(c, id))).toEqual(['base_rio']);
      expect([r.hoje, ...new Set(r.pessoas.map((p) => p.hoje))]).toEqual([HOJE, HOJE]);
      expect(r.pessoas.find((p) => p.nome === 'Otávio Reis')).toMatchObject({ id: c.gente.otavio, loja: banco.centro.id, linhas: [idDa(c, 'pai_otavio'), idDa(c, 'ferias_otavio')] });

      // A gerência acha só quem é da loja dela, e nada de salário entre os prazos.
      const dela = await prazos.pessoas(c.gerente, c.gerente.unidadeId!);
      expect([...dela.pessoas.flatMap((p) => p.linhas), ...dela.daConvencao].sort()).toEqual((await daTela(c.gerente)).sort());
      expect([...new Set(dela.pessoas.map((p) => p.loja))]).toEqual([banco.centro.id]);
      expect(JSON.stringify(dela)).not.toMatch(/piso_|Davi/);
    });

    it('a gaveta traz a mesma linha, com o diálogo de cada botão e o que aconteceu', async () => {
      const [daLista] = (await lista()).linhas.filter((l) => l.id === idDa(c, 'exper_ana'));
      const g = await abrir('exper_ana');
      expect(g).toMatchObject({ ...daLista, topo: { titulo: '45 dias em quinta, 31/12' }, comComprovante: false, historico: { total: 0, itens: [] } });
      expect(g.acoes.map((a) => [a.chave, a.pin, a.dialogo?.titulo ?? null])).toEqual([
        ['renovar', true, 'Renovar a experiência de Ana?'], ['encerrar', true, 'Encerrar no dia 31/12/2026?'], ['adiar', false, 'Lembrar depois'],
      ]);
      // O histórico do dado que faltava, com quem disse.
      await banco.novo('prazo_pessoa_evento', { tenant_id: T, colaborador_id: c.gente.helena, tipo: 'falta', chave: `falta:${c.gente.helena}`, acao: 'dados', campos: ['ferias', 'salario'], dia: HOJE, quem_id: c.gerente.colaboradorId, quem_nome: 'Gil Gerente', perfil: 'gerente' });
      expect((await abrir('falta_helena')).historico.itens).toMatchObject([{ texto: 'Informou as últimas férias e o salário', quem: 'Gil Gerente, gerente', podeDesfazer: false }]);
      expect((await abrir('falta_helena', c.gerente)).historico.itens).toMatchObject([{ texto: 'Informou as últimas férias', quem: 'você' }]);
    });

    it('o que o ponto e a Escala mostram: faltas, atrasos, tarefas, quem mais está de férias e os turnos na licença', async () => {
      const { ana, bruno, otavio } = c.gente;
      expect(parteDa(await abrir('exper_ana'), 'O que o ponto mostra').pares.map((p) => p.valor)).toEqual(['Não consegui ler', 'Não consegui ler', 'Nenhuma tarefa no período']);
      await banco.alocada(ana, banco.centro, '2026-12-02');
      await banco.alocada(ana, banco.centro, '2026-12-03');
      await banco.alocada(ana, banco.centro, '2026-12-04', 'falta_injustificada');
      await banco.alocada(ana, banco.centro, '2026-12-05', 'falta_justificada');
      // Uma batida no terminal do Regem, vinte minutos depois; a outra, no relógio da Secullum, na hora.
      await banco.novo('ponto_marcacao', { tenant_id: T, colaborador_id: ana, nsr: 1, tipo: 'entrada', marcado_em: '2026-12-02T21:20:00Z' });
      await banco.novo('colaborador_dados_pessoais', { colaborador_id: ana, tenant_id: T, cpf: '52998224725' });
      await banco.novo('secullum_marcacao', { tenant_id: T, banco_id: 1, fonte_id: 1, cpf: '52998224725', data: '2026-12-03', hora: '17:58', tipo: 1 });
      for (const [dia, estado] of [['2026-12-02', 'feita'], ['2026-12-03', 'nao_feita'], ['2026-12-04', 'feita'], ['2026-12-05', 'impossibilitada'], [HOJE, 'pendente']])
        await banco.novo('tarefa_instancia', { tenant_id: T, unidade_id: banco.centro.id, data: dia, estado, colaborador_resolvido_id: ana });
      const g = await abrir('exper_ana', c.gerente);
      // A tarefa de hoje ainda não venceu, e a que ninguém podia fazer não conta contra ela.
      expect(parteDa(g, 'O que o ponto mostra').pares).toEqual([
        { nome: 'Faltas sem justificativa', valor: '1 falta', nota: null }, { nome: 'Atrasos', valor: '1 atraso', nota: null }, { nome: 'Tarefas', valor: '67% feitas', nota: null },
      ]);

      const rui = await banco.pessoa(T, 'Rui Santos', banco.centro, { funcao: 'Cozinheiro' });
      await banco.novo('dia_especial', { tenant_id: T, unidade_id: banco.centro.id, data: '2027-01-11', data_fim: '2027-02-09', tipo: 'ferias', nome: 'Férias', colaborador_id: rui });
      expect(parteDa(await abrir('ferias_bruno'), 'Para conferir').textos.map((t) => t.texto).join(' ')).toContain('Rui Santos');

      const naLicenca = async () => JSON.stringify((await abrir('pai_otavio')).partes);
      expect(await naLicenca()).toContain('Os dias ainda não estão montados na escala.');
      await banco.alocada(bruno, banco.centro, '2027-01-21');
      expect(await naLicenca()).toContain('Nenhum turno marcado nesses dias.');
      for (const dia of ['2027-01-20', '2027-01-22', '2027-02-05']) await banco.alocada(otavio, banco.centro, dia);
      expect(await naLicenca()).toContain('2 turnos ficam sem gente.');
    });

    it('férias marcadas direto na Escala viram o papel e o pagamento, e o papel sai para imprimir', async () => {
      const de = await banco.novo('dia_especial', { tenant_id: T, unidade_id: banco.centro.id, data: '2027-01-27', data_fim: '2027-02-25', tipo: 'ferias', nome: 'Férias', colaborador_id: c.gente.bruno });
      const ids = (await lista()).linhas.filter((l) => l.colaboradorId === c.gente.bruno).map((l) => l.id);
      expect(ids).toEqual([`papel_${de}`, `pagar_${de}`]);
      await recusaDe(abrir('ferias_bruno'), 'PRAZO_NAO_ENCONTRADO');
      const papel = await prazos.papel(c.gerente, c.gerente.unidadeId ?? null, `papel_${de}`);
      expect(papel).toMatchObject({ titulo: 'Aviso de férias', vias: 2, assinaturas: ['Bar do Teste', 'Bruno Nunes'] });
      expect(papel.linhas.map((l) => l.valor)).toEqual(expect.arrayContaining(['Loja Centro', 'Quarta, 27/01/2027', 'Quinta, 25/02/2027', 'Segunda, 25/01/2027']));
      expect(semSorteio(papel)).not.toMatch(VALORES);
      await recusaDe(prazos.papel(c.presidente, null, `pagar_${de}`), 'SEM_PAPEL');
      await recusaDe(prazos.papel(c.presidente, null, idDa(c, 'exper_ana')), 'SEM_PAPEL');
    });

    it('nada pedindo: a frase diz o próximo; quem só lê não recebe botão que grave', async () => {
      await q(`update colaborador set status = 'bloqueado', desligamento_data = null where tenant_id = $1 and vinculo = 'clt'`, [T]);
      expect(await lista()).toMatchObject({ pedem: { quantos: 0, itens: [] }, proximo: 'O próximo é a data-base da convenção, em segunda, 01/03/2027.', contagem: { todos: 1 } });
      const suporte = { ...c.gerente, categoria: 'suporte', colaboradorId: randomUUID() } as unknown as AuthUser;
      await q(`update colaborador set status = 'ativo' where tenant_id = $1`, [T]);
      expect(await lista(suporte)).toMatchObject({ comValores: false, podeGravar: false });
      expect((await abrir('exper_ana', suporte)).acoes).toEqual([]);
    });

    it('de outra loja, de outra empresa, resolvido ou inventado: a mesma resposta', async () => {
      const outra = await banco.usuario(T2, 'Dona da outra', 'presidente', null);
      for (const [u, id] of [
        [c.gerente, idDa(c, 'ferias_davi')], [outra, idDa(c, 'ferias_davi')], [outra, idDa(c, 'base_rio')], [c.presidente, `exper_${c.gente.carla}`], [c.presidente, `exper_${randomUUID()}`],
        [c.presidente, 'ferias_'], [c.presidente, `x' or 1=1 --`], [c.gerente, `piso_${c.gente.elisa}`],
      ] as Array<[AuthUser, string]>)
        await recusaDe(prazos.gaveta(u, u.unidadeId ?? null, id), 'PRAZO_NAO_ENCONTRADO');
      expect((await lista(outra)).linhas).toEqual([]);
    });

    it('o que avisar hoje é da empresa inteira, um por prazo, com o texto pronto e a quem ele pode ir', async () => {
      const avisos = await prazos.paraAvisar(T, new Date('2026-12-30T15:00:00Z'));
      expect(avisos.length).toBeGreaterThan(3);
      expect(new Set(avisos.map((a) => a.chave)).size).toBe(avisos.length);
      const de = (quem: string, tipo: string) => avisos.find((a) => a.colaboradorId === c.gente[quem] && a.tipo === tipo)!;
      // O último dia seguro da rescisão: é um dos dois da DP-15, que por enquanto são avisos comuns.
      expect(de('igor', 'rescisao')).toMatchObject({
        diaSeguro: true, obrigatorio: false, hoje: '2026-12-30', ate: '2026-12-30', unidadeId: banco.centro.id, soPresidente: false,
        titulo: 'Loja Centro · Igor Martins: hoje é o último dia seguro para pagar a rescisão',
      });
      expect(de('igor', 'rescisao').detalhe).toContain('Também falta, no mesmo prazo: o exame de saída');
      expect(de('igor', 'rescisao').acoes).toEqual(expect.arrayContaining(['paguei', 'recado_rescisao', 'exame_feito']));
      expect(avisos.every((a) => a.variasLojas)).toBe(true);
      // Onde a saúde e segurança avisa do exame, a rescisão não fala dele; e quando só falta ele, ela não avisa.
      const semOExame = async () => (await prazos.paraAvisar(T, new Date('2026-12-30T15:00:00Z'), { exameComASaude: true })).filter((a) => a.colaboradorId === c.gente.igor);
      const [semEle] = await semOExame();
      expect(semEle).toMatchObject({ tipo: 'rescisao', titulo: de('igor', 'rescisao').titulo, marca: de('igor', 'rescisao').marca });
      expect(`${semEle.detalhe} ${semEle.acoes.join(' ')}`).not.toContain('exame');
      // Contrato, dinheiro e afastamento são do presidente; férias, papel e licença também são da gerência.
      expect(avisos.filter((a) => !a.soPresidente).map((a) => a.tipo)).toEqual(expect.arrayContaining(['rescisao', 'ferias', 'pai']));
      expect(new Set(avisos.filter((a) => a.soPresidente).map((a) => a.tipo))).toEqual(new Set(['exper', 'afasta', 'piso', 'base'].filter((t) => avisos.some((a) => a.tipo === t))));
      expect(avisos.filter((a) => a.tipo !== 'base').some((a) => /R\$/.test(`${a.titulo} ${a.detalhe}`))).toBe(false);
      // Com o ajuste desligado, a gerência não vê a tela, e o aviso também não vai a ela.
      await banco.q(`insert into prazo_pessoa_ajuste (tenant_id, gerencia_ve) values ($1, false) on conflict (tenant_id) do update set gerencia_ve = false`, [T]);
      expect((await prazos.paraAvisar(T, new Date('2026-12-30T15:00:00Z'))).every((a) => a.soPresidente)).toBe(true);
      await banco.q(`update prazo_pessoa_ajuste set gerencia_ve = true where tenant_id = $1`, [T]);
      expect(await prazos.paraAvisar(T2)).toEqual([]);
      process.env.PRAZOS_DAS_PESSOAS = '';
      await recusaDe(prazos.paraAvisar(T), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(lista(), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(abrir('exper_ana'), 'PRAZOS_INDISPONIVEIS');
      process.env.PRAZOS_DAS_PESSOAS = '1';
    });
  });

  // ───────────────────────────── os botões da gaveta ─────────────────────────────

  describe('os botões da gaveta', () => {
    let c: Cenario;
    let prazos: PrazosPessoasService;
    let acoes: PrazosPessoasAcoesService;
    beforeEach(async () => {
      c = await banco.equipeDoPrototipo();
      prazos = new PrazosPessoasService(banco.db);
      acoes = new PrazosPessoasAcoesService(banco.db, auditoria, prazos, new PrazosPessoasPinService(banco.db, auditoria));
    });
    const loja = (u: AuthUser) => u.unidadeId ?? null;
    const abrir = (nome: string, u: AuthUser = c.presidente) => prazos.gaveta(u, loja(u), idDa(c, nome));
    /** Um toque como a tela o manda: a versão que ela mostrou agora e um código novo. */
    const toque = async (nome: string, corpo: object, u: AuthUser = c.presidente) => ({ versao: (await abrir(nome, u)).versao, pedido: randomUUID(), ...corpo });
    const anotarNa = async (nome: string, corpo: object, u: AuthUser = c.presidente) => acoes.anotar(u, loja(u), idDa(c, nome), await toque(nome, corpo, u));
    const naLista = async (u: AuthUser = c.presidente) => (await prazos.lista(u, loja(u), {})).linhas.map((l) => apelidoDe(c, l.id));
    const eventos = () => q(`select tipo, acao, to_char(dia, 'YYYY-MM-DD') as dia, to_char(ate, 'YYYY-MM-DD') as ate, so_presidente from prazo_pessoa_evento where tenant_id = $1 and quem_id is not null order by ordem`, [T]);
    const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
    const comprovante = (bytes = PDF) => ({ buffer: bytes, originalname: 'Pix do Igor.pdf' });

    it('"já fiz" resolve o prazo: ele sai da lista, fica no histórico e na trilha, e a rede que repete não grava de novo', async () => {
      const corpo = await toque('afasta_fabio', { acao: 'ja_avisei' });
      const id = idDa(c, 'afasta_fabio');
      const r = await acoes.anotar(c.presidente, null, id, corpo);
      expect(r).toEqual({ feito: true, repetido: false, evento: { id: expect.any(String), podeDesfazer: true }, gaveta: null });
      expect(await naLista()).not.toContain('afasta_fabio');
      expect(await acoes.anotar(c.presidente, null, id, corpo)).toEqual({ ...r, repetido: true });
      expect(await eventos()).toEqual([{ tipo: 'afasta', acao: 'feito', dia: HOJE, ate: null, so_presidente: false }]);
      expect(await trilha('ja_avisei')).toEqual([{ acao: 'prazos_pessoas_ja_avisei', detalhe: { prazo: '2 afastamentos somam 13 dias', quem: 'Fábio Lima', dia: HOJE }, de: c.gente.fabio }]);

      // O mesmo código em outra coisa não é a rede: é outro pedido.
      await recusaDe(acoes.anotar(c.presidente, null, idDa(c, 'piso_elisa'), { ...corpo, acao: 'salario_certo' }), 'PEDIDO_USADO');
      await recusaDe(acoes.adiar(c.presidente, null, id, { versao: corpo.versao, pedido: corpo.pedido, ate: '2026-12-30' }), 'PEDIDO_USADO');
      // Outro toque no que já saiu da lista: nada é gravado.
      expect((await recusaDe(acoes.anotar(c.presidente, null, id, { ...corpo, pedido: randomUUID() }), 'PRAZO_MUDOU')).details).toEqual({ gaveta: null });
      expect(await eventos()).toHaveLength(1);
    });

    it('dois ao mesmo tempo: um grava, o outro recebe a gaveta de agora', async () => {
      const [um, dois] = [await toque('exper_gustavo', { acao: 'fica' }), await toque('exper_gustavo', { ate: '2026-12-31' })];
      const id = idDa(c, 'exper_gustavo');
      const r = await banco.aoMesmoTempo<unknown>((x) => x.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(T)]), [
        () => acoes.anotar(c.presidente, null, id, um), () => acoes.adiar(c.presidente, null, id, dois),
      ]);
      expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.getResponse().code).toBe('PRAZO_MUDOU');
      expect(await eventos()).toHaveLength(1);
    });

    it('a tela velha não grava: volta com o prazo como está agora', async () => {
      const velho = await toque('exper_ana', { ate: '2026-12-31' });
      await q(`update prazo_pessoa_dados set admissao = '2026-11-20' where colaborador_id = $1`, [c.gente.ana]);
      const { details, message } = await recusaDe(acoes.adiar(c.presidente, null, idDa(c, 'exper_ana'), velho), 'PRAZO_MUDOU');
      expect(message).toBe('Este prazo mudou depois que você abriu. Nada foi gravado: confira de novo.');
      expect(details.gaveta).toMatchObject({ id: idDa(c, 'exper_ana'), data: { dia: '2027-01-03' } });
      expect(details.gaveta.versao).not.toBe(velho.versao);
      expect(await eventos()).toEqual([]);
    });

    it('"lembrar depois" tira o prazo do que pede agora, e ele continua na lista com a mesma data', async () => {
      const id = idDa(c, 'rescisao_igor');
      for (const [ate, code] of [[HOJE, 'DIA_FORA'], ['2026-12-31', 'DIA_FORA'], ['2026-12-32', 'CORPO_INVALIDO']]) await recusaDe(acoes.adiar(c.presidente, null, id, await toque('rescisao_igor', { ate })), code);
      const r = await acoes.adiar(c.presidente, null, id, await toque('rescisao_igor', { ate: '2026-12-30' }));
      expect(r.gaveta).toMatchObject({ adiadoAte: '2026-12-30', seguro: { dia: '2026-12-30' }, historico: { itens: [{ texto: 'Pediu para lembrar em 30/12/2026', quem: 'você', podeDesfazer: true }] } });
      const l = await prazos.lista(c.presidente, null, {});
      expect([l.pedem.itens.map((x) => x.quem), l.linhas.some((x) => x.id === id)]).toEqual([['Davi Rocha', 'Ana Souza', 'Bruno Nunes'], true]);
      // No dia escolhido ele volta a pedir.
      const no = await prazos.lista(c.presidente, null, {}, new Date('2026-12-30T15:00:00Z'));
      expect(no.pedem.itens.map((x) => x.quem)).toContain('Igor Martins');
    });

    it('renovar a experiência pede o PIN do presidente, e a gaveta passa para a segunda parte', async () => {
      const id = idDa(c, 'exper_ana');
      await recusaDe(acoes.decidir(c.gerente, loja(c.gerente), id, await toque('exper_ana', { decisao: 'renovar', pin: PIN }, c.gerente)), 'SO_PRESIDENTE');
      await recusaDe(acoes.decidir(c.presidente, null, id, await toque('exper_ana', { decisao: 'renovar', pin: PIN })), 'SEM_PIN');
      await banco.comPin(c.presidente, PIN);
      expect((await recusaDe(acoes.decidir(c.presidente, null, id, await toque('exper_ana', { decisao: 'renovar', pin: '111222' })), 'PIN_ERRADO')).details).toEqual({ restam: 4 });
      // A tela velha é recusada antes de gastar uma tentativa.
      await recusaDe(acoes.decidir(c.presidente, null, id, { decisao: 'renovar', pin: '111222', versao: '0'.repeat(24), pedido: randomUUID() }), 'PRAZO_MUDOU');
      expect(await eventos()).toEqual([]);

      const corpo = await toque('exper_ana', { decisao: 'renovar', pin: PIN });
      const r = await acoes.decidir(c.presidente, null, id, corpo);
      expect(r).toMatchObject({ repetido: false, gaveta: { titulo: 'Experiência: fica ou encerra', data: { dia: '2027-02-14' }, historico: { total: 1 } } });
      expect(r.gaveta!.acoes.map((a) => a.chave)).toEqual(['fica', 'encerrar', 'imprimir', 'recado_renovacao', 'adiar']);
      expect((await acoes.decidir(c.presidente, null, id, corpo)).repetido).toBe(true);
      expect(await eventos()).toEqual([{ tipo: 'exper', acao: 'renovou', dia: HOJE, ate: '2027-02-14', so_presidente: false }]);
      expect((await prazos.papel(c.presidente, null, id)).titulo).toMatch(/renova/i);
      // O PIN certo devolveu a tentativa, e a errada ficou contada, sem dizer de quem era o prazo.
      expect(await q(`select erros from prazo_pessoa_pin where tenant_id = $1`, [T])).toEqual([{ erros: 1 }]);
      expect(await trilha('pin_errado')).toEqual([{ acao: 'prazos_pessoas_pin_errado', detalhe: { em: 'decidir', restam: 4 }, de: null }]);
    });

    it('a decisão que o presidente já confirmou na página do Mister não pede o PIN outra vez, e passa pelas mesmas conferências', async () => {
      const id = idDa(c, 'exper_ana');
      const { versao } = await abrir('exper_ana');
      const decidir = (u: AuthUser, extra: object = {}) => acoes.decidirAutorizado(u, loja(u), id, { decisao: 'renovar', dia: null, versao, pedido: randomUUID(), ...extra });
      await recusaDe(decidir(c.gerente), 'SO_PRESIDENTE');
      await recusaDe(decidir(await banco.usuario(T, 'Suporte', 'supervisao', banco.centro)), 'SO_LEITURA');
      await recusaDe(decidir(c.presidente, { versao: '0'.repeat(24) }), 'PRAZO_MUDOU');
      await recusaDe(decidir(c.presidente, { dia: HOJE }), 'CORPO_INVALIDO');
      process.env.PRAZOS_DAS_PESSOAS = '';
      try {
        await recusaDe(decidir(c.presidente), 'PRAZOS_INDISPONIVEIS');
      } finally {
        process.env.PRAZOS_DAS_PESSOAS = '1';
      }
      expect(await eventos()).toEqual([]);

      const pedido = randomUUID();
      expect(await decidir(c.presidente, { pedido })).toMatchObject({ repetido: false, gaveta: { titulo: 'Experiência: fica ou encerra', data: { dia: '2027-02-14' } } });
      expect((await decidir(c.presidente, { pedido })).repetido).toBe(true);
      expect(await eventos()).toEqual([{ tipo: 'exper', acao: 'renovou', dia: HOJE, ate: '2027-02-14', so_presidente: false }]);
    });

    it('a chave de agora diz ao aviso antigo se ele ainda fala da mesma coisa: muda com a decisão, e não existe para quem não vê o prazo', async () => {
      const chave = (nome: string, u: AuthUser = c.presidente) => prazos.chaveDeAgora(u, loja(u), idDa(c, nome));
      expect([await chave('exper_ana'), await chave('exper_ana', c.gerente)]).toEqual([`exper:${c.gente.ana}:2026-12-31`, `exper:${c.gente.ana}:2026-12-31`]);
      // A outra loja e o que fala de salário não existem para a gerência.
      expect([await chave('exper_gustavo', c.gerente), await chave('piso_elisa', c.gerente), await chave('piso_elisa')]).toEqual([null, null, expect.stringContaining('piso:')]);
      const { versao } = await abrir('exper_ana');
      await acoes.decidirAutorizado(c.presidente, null, idDa(c, 'exper_ana'), { decisao: 'renovar', dia: null, versao, pedido: randomUUID() });
      expect(await chave('exper_ana')).toBe(`exper:${c.gente.ana}:2027-02-14`);
      await acoes.anotar(c.presidente, null, idDa(c, 'piso_elisa'), await toque('piso_elisa', { acao: 'salario_certo' }));
      expect(await chave('piso_elisa')).toBeNull();
      process.env.PRAZOS_DAS_PESSOAS = '';
      try {
        await recusaDe(chave('exper_ana'), 'PRAZOS_INDISPONIVEIS');
      } finally {
        process.env.PRAZOS_DAS_PESSOAS = '1';
      }
    });

    it('cinco PIN errados travam, também para quem acerta depois', async () => {
      await banco.comPin(c.presidente, PIN);
      const tentar = async (pin: string) => acoes.decidir(c.presidente, null, idDa(c, 'exper_ana'), await toque('exper_ana', { decisao: 'encerrar', pin }));
      for (let n = 4; n >= 1; n--) expect((await recusaDe(tentar('111222'), 'PIN_ERRADO')).details).toEqual({ restam: n });
      await recusaDe(tentar('111222'), 'PIN_BLOQUEADO');
      await recusaDe(tentar(PIN), 'PIN_BLOQUEADO');
      expect(await eventos()).toEqual([]);
    });

    it('a renovação esquecida só entra com o dia da assinatura, de antes do fim', async () => {
      await banco.comPin(c.presidente, PIN);
      const depois = new Date('2027-01-04T15:00:00Z');
      jest.setSystemTime(depois);
      const id = idDa(c, 'exper_ana');
      const com = async (extra: object) => acoes.decidir(c.presidente, null, id, await toque('exper_ana', { decisao: 'renovou_a_tempo', pin: PIN, ...extra }));
      await recusaDe(com({}), 'DIA_FALTA');
      await recusaDe(com({ dia: '2027-01-02' }), 'DIA_FORA');
      expect((await com({ dia: '2026-12-30' })).gaveta).toMatchObject({ titulo: 'Experiência: fica ou encerra', historico: { itens: [{ texto: expect.stringMatching(/^Renovou a experiência até 14\/02\/2027/) }] } });
    });

    it('a rescisão fecha com o pagamento, o comprovante, o exame e os papéis; o comprovante só o presidente abre', async () => {
      const id = idDa(c, 'rescisao_igor');
      const pagar = async (corpo: object, arquivo?: { buffer: Buffer; originalname: string }) => acoes.pagamento(c.presidente, null, id, await toque('rescisao_igor', corpo), arquivo);
      await recusaDe(acoes.comprovante(c.presidente, id), 'SEM_COMPROVANTE');
      await recusaDe(pagar({ dia: '2026-12-29' }), 'DIA_FORA');
      await recusaDe(pagar({ dia: HOJE }, { buffer: Buffer.from('MZ programa'), originalname: 'comprovante.pdf' }), 'ARQUIVO_INVALIDO');

      // Pago, e o comprovante vem depois.
      expect((await pagar({ dia: '2026-12-27' })).gaveta).toMatchObject({ comComprovante: false, titulo: 'Rescisão: falta o comprovante, o exame de saída e entregar os papéis' });
      await recusaDe(pagar({ dia: '2026-12-27' }), 'COMPROVANTE_FALTA');
      const comArquivo = await toque('rescisao_igor', { dia: '2026-12-27' });
      const r = await acoes.pagamento(c.presidente, null, id, comArquivo, comprovante());
      expect(r.gaveta!.comComprovante).toBe(true);
      expect((await acoes.pagamento(c.presidente, null, id, comArquivo, comprovante())).repetido).toBe(true);
      await recusaDe(acoes.pagamento(c.presidente, null, id, comArquivo, comprovante(Buffer.concat([PDF, Buffer.from('outro')]))), 'PEDIDO_USADO');
      expect((await eventos()).map((e) => [e.acao, e.dia])).toEqual([['pago', '2026-12-27'], ['comprovante', null]]);
      const aberto = await acoes.comprovante(c.presidente, id);
      expect([aberto.arquivo, aberto.mime, aberto.bytes.equals(PDF)]).toEqual(['Pix do Igor.pdf', 'application/pdf', true]);
      const outra = await banco.usuario(T2, 'Dona da outra', 'presidente', null);
      await recusaDe(acoes.comprovante(outra, id), 'SEM_COMPROVANTE');
      await recusaDe(acoes.comprovante(c.gerente, id), 'SO_PRESIDENTE');
      expect((await abrir('rescisao_igor', c.gerente)).comComprovante).toBe(false);

      // O exame e os papéis são do gerente também; o pagamento, não.
      await recusaDe(anotarNa('rescisao_igor', { acao: 'conta_chegou', dia: HOJE }, c.gerente), 'SO_PRESIDENTE');
      expect((await anotarNa('rescisao_igor', { acao: 'exame_feito', dia: '2026-12-23' }, c.gerente)).gaveta).not.toBeNull();
      expect((await anotarNa('rescisao_igor', { acao: 'papeis_entregues', dia: HOJE }, c.gerente)).gaveta).toBeNull();
      expect(await naLista()).not.toContain('rescisao_igor');
      // A trilha diz que veio o comprovante, sem o nome do arquivo.
      expect((await trilha('paguei')).map((x) => x.detalhe.comComprovante ?? false)).toEqual([true, false]);
      expect(JSON.stringify(await trilha('paguei'))).not.toContain('Pix do Igor');
    });

    it('quando só falta o exame de saída, a rescisão avisa dele, menos onde a saúde e segurança já avisa', async () => {
      await acoes.pagamento(c.presidente, null, idDa(c, 'rescisao_igor'), await toque('rescisao_igor', { dia: '2026-12-27' }), comprovante());
      await anotarNa('rescisao_igor', { acao: 'papeis_entregues', dia: HOJE });
      const daRescisao = async (exameComASaude: boolean) =>
        (await prazos.paraAvisar(T, undefined, { exameComASaude })).filter((a) => a.tipo === 'rescisao').map((a) => a.titulo);
      expect(await daRescisao(false)).toEqual(['Loja Centro · Igor Martins: a rescisão está paga, e falta o exame de saída']);
      expect(await daRescisao(true)).toEqual([]);
    });

    it('desfazer volta o prazo e deixa escrito o que foi desfeito; duas vezes não desfaz outra coisa', async () => {
      const { evento } = await anotarNa('afasta_fabio', { acao: 'ja_avisei' });
      const r = await acoes.desfazer(c.presidente, null, evento.id, undefined);
      expect(r).toMatchObject({ feito: true, repetido: false, gaveta: { id: idDa(c, 'afasta_fabio'), historico: { total: 2 } } });
      expect(r.gaveta!.historico.itens.map((x) => [x.texto, x.podeDesfazer])).toEqual([['Desfez: avisou a contabilidade', false], [expect.stringMatching(/^Avisou a contabilidade/), false]]);
      expect((await acoes.desfazer(c.presidente, null, evento.id, {})).repetido).toBe(true);
      expect(await eventos()).toHaveLength(2);
      expect((await trilha('desfez'))[0].detalhe).toEqual({ prazo: 'afasta', passo: 'feito', quem: 'Fábio Lima', dia: HOJE });
      await recusaDe(acoes.desfazer(c.presidente, null, evento.id, { motivo: 'x' }), 'CORPO_INVALIDO');
      for (const id of [randomUUID(), 'x']) await recusaDe(acoes.desfazer(c.presidente, null, id, {}), 'EVENTO_NAO_ENCONTRADO');
      const outra = await banco.usuario(T2, 'Dona da outra', 'presidente', null);
      await recusaDe(acoes.desfazer(outra, null, evento.id, {}), 'EVENTO_NAO_ENCONTRADO');
    });

    it('o gerente desfaz o que poderia ter feito, na loja dele; o que é do presidente, não', async () => {
      const exame = await anotarNa('rescisao_igor', { acao: 'exame_feito', dia: HOJE });
      const conta = await anotarNa('rescisao_igor', { acao: 'conta_chegou', dia: HOJE });
      const daNorte = await anotarNa('afasta_fabio', { acao: 'ja_avisei' });
      const piso = await anotarNa('piso_elisa', { acao: 'salario_certo' });
      const desfazer = (id: string) => acoes.desfazer(c.gerente, loja(c.gerente), id, {});
      expect((await desfazer(exame.evento.id)).gaveta).toMatchObject({ id: idDa(c, 'rescisao_igor') });
      await recusaDe(desfazer(conta.evento.id), 'SO_PRESIDENTE');
      // Da outra loja, e do que ele nem sabe que existe.
      for (const id of [daNorte.evento.id, piso.evento.id]) await recusaDe(desfazer(id), 'EVENTO_NAO_ENCONTRADO');
      // O salário certo não aparece para ele nem na tela da Auditoria.
      expect(await naLista()).not.toContain('piso_elisa');
      const doGerente = (await auditoria.listar(T, { ehPresidente: false })).registros.map((x: any) => x.acao);
      const doPresidente = (await auditoria.listar(T, { ehPresidente: true })).registros.map((x: any) => x.acao);
      expect(doGerente).toContain('prazos_pessoas_ja_avisei');
      expect(doGerente.filter((a: string) => a.startsWith('so_presidente_'))).toEqual([]);
      expect(doPresidente).toContain('so_presidente_prazos_pessoas_salario_certo');
      expect(JSON.stringify(await auditoria.listar(T, {}))).not.toContain('salario_certo');
    });

    it('quem está no mesmo nível, quem só lê e quem não é gerência não mexem; e só vale o que a gaveta oferece', async () => {
      const colega = await banco.usuario(T, 'Gisa Gerente', 'gerente', banco.centro, 'clt');
      await banco.ditos(T, colega.colaboradorId!, { admissao: '2026-11-17', contrato: 'experiencia', salario: 300000 });
      const id = `exper_${colega.colaboradorId}`;
      const g = await prazos.gaveta(c.gerente, loja(c.gerente), id);
      expect(g.acoes).toEqual([]);
      const corpo = { versao: g.versao, pedido: randomUUID(), ate: '2026-12-31' };
      await recusaDe(acoes.adiar(c.gerente, loja(c.gerente), id, corpo), 'NIVEL');
      expect((await acoes.adiar(c.presidente, null, id, corpo)).feito).toBe(true);
      const suporte = { ...c.gerente, categoria: 'suporte', colaboradorId: randomUUID() } as unknown as AuthUser;
      await recusaDe(acoes.adiar(suporte, loja(suporte), id, corpo), 'SO_LEITURA');
      // Um botão que existe em outro prazo, ou que não é desta hora.
      for (const [nome, acao] of [['exper_ana', 'fica'], ['afasta_fabio', 'reajuste_feito'], ['base_rio', 'ja_avisei'], ['ferias_bruno', 'papel_entregue']]) await recusaDe(anotarNa(nome, { acao, ...(acao === 'papel_entregue' ? { dia: HOJE } : {}) }), 'PRAZO_MUDOU');
      for (const corpoRuim of [{ acao: 'renovar' }, { acao: 'ja_avisei', motivo: 'x' }, { acao: 'ja_avisei', dia: '2026-02-30' }, { acao: 'ja_avisei', pedido: 'x' }]) await recusaDe(anotarNa('afasta_fabio', corpoRuim), 'CORPO_INVALIDO');
      await recusaDe(anotarNa('afasta_fabio', { acao: 'ja_avisei', dia: HOJE }), 'CORPO_INVALIDO');
      process.env.PRAZOS_DAS_PESSOAS = '';
      await recusaDe(acoes.anotar(c.presidente, null, id, {}), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(acoes.desfazer(c.presidente, null, randomUUID(), {}), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(acoes.comprovante(c.presidente, id), 'PRAZOS_INDISPONIVEIS');
      process.env.PRAZOS_DAS_PESSOAS = '1';
    });

    it('a trilha que falha desfaz tudo: ou os dois, ou nenhum', async () => {
      const corpo = await toque('afasta_fabio', { acao: 'ja_avisei' });
      await expect(new PrazosPessoasAcoesService(banco.db, semTrilha, prazos, new PrazosPessoasPinService(banco.db, auditoria)).anotar(c.presidente, null, idDa(c, 'afasta_fabio'), corpo)).rejects.toThrow('falha de propósito');
      expect(await eventos()).toEqual([]);
    });
  });

  // ───────────────────────────── as férias ─────────────────────────────

  describe('as férias: escolher, combinar e desfazer', () => {
    let c: Cenario;
    let prazos: PrazosPessoasService;
    let ferias: PrazosPessoasFeriasService;
    let acoes: PrazosPessoasAcoesService;
    beforeEach(async () => {
      c = await banco.equipeDoPrototipo();
      prazos = new PrazosPessoasService(banco.db);
      ferias = new PrazosPessoasFeriasService(banco.db, auditoria, prazos);
      acoes = new PrazosPessoasAcoesService(banco.db, auditoria, prazos, new PrazosPessoasPinService(banco.db, auditoria));
    });
    const loja = (u: AuthUser) => u.unidadeId ?? null;
    const ver = (quem: string, consulta: object = {}, u: AuthUser = c.presidente) => ferias.ver(u, loja(u), c.gente[quem], consulta);
    /** Um toque como a tela o manda: a versão que ela mostrou agora e um código novo. */
    const toque = async (quem: string, comeca: string, dias = 30, u: AuthUser = c.presidente) => ({ comeca, dias, versao: (await ver(quem, {}, u)).versao, pedido: randomUUID() });
    const combinar = async (quem: string, comeca: string, dias = 30, u: AuthUser = c.presidente) => ferias.combinar(u, loja(u), c.gente[quem], await toque(quem, comeca, dias, u));
    const linhasDe = async (quem: string) => (await prazos.lista(c.presidente, null, {})).linhas.filter((l) => l.colaboradorId === c.gente[quem]).map((l) => l.id);
    const naEscala = (quem: string) =>
      q(`select id::text as id, to_char(data, 'YYYY-MM-DD') as de, to_char(data_fim, 'YYYY-MM-DD') as ate, tipo, nome from dia_especial where colaborador_id = $1 and deleted_at is null`, [c.gente[quem]]);
    const turnosDe = async (quem: string) =>
      (await q(`select to_char(data, 'YYYY-MM-DD') as dia from escala_alocacao where colaborador_id = $1 and deleted_at is null order by data`, [c.gente[quem]])).map((l) => l.dia);

    it('a tela traz quem tem férias para marcar, os dias que servem e o que muda na Escala; a gerência, sem valor nenhum', async () => {
      for (const dia of ['2027-01-27', '2027-02-25', '2027-02-26']) await banco.alocada(c.gente.bruno, banco.centro, dia);
      const f = await ver('bruno', { comeca: '2027-01-27' });
      expect(f).toMatchObject({
        hoje: HOJE, comValores: true, semEscolha: null, dias: 30, comeca: '2027-01-27', resultado: { tom: 'ok' }, aviso: null,
        periodo: { inicio: '2025-03-04', fim: '2026-03-03', limite: '2027-03-03', semData: 30, partes: [] },
        dialogo: { titulo: 'Já combinou com Bruno?', textos: ['Bruno sai da Escala nesses dias. 2 turnos já marcados ficam sem gente.', expect.any(String)] },
      });
      expect(f.servem.map((x) => x.dia)).toEqual(['2027-01-27', '2027-01-28', '2027-01-29']);
      expect(f.quem.map((x) => x.nome)).toEqual(['Bruno Nunes', 'Carla Dias', 'Davi Rocha', 'Elisa Prado', 'Fábio Lima', 'Otávio Reis']);
      expect(semSorteio(f)).toMatch(/2\.866/);
      const doGerente = await ver('bruno', { comeca: '2027-01-27' }, c.gerente);
      expect(doGerente).toMatchObject({ comValores: false, resultado: { tom: 'ok' }, dialogo: { confirmar: 'Combinei com Bruno' } });
      expect(doGerente.quem.map((x) => x.nome)).toEqual(['Bruno Nunes', 'Carla Dias', 'Elisa Prado', 'Otávio Reis']);
      expect(semSorteio(doGerente)).not.toMatch(VALORES);
      expect(semSorteio(doGerente)).not.toMatch(/2\.866|Loja Norte|Davi/);
      // Quem não tem o que marcar continua aberto, com o porquê.
      expect(await ver('igor')).toMatchObject({ semEscolha: { titulo: 'Igor já saiu' }, periodo: null, jeitos: [], servem: [], dialogo: null });
    });

    it('combinar põe as férias na Escala, abre o papel e o pagamento e fica na trilha; a rede que repete não combina de novo', async () => {
      for (const dia of ['2027-01-26', '2027-01-27', '2027-02-25']) await banco.alocada(c.gente.bruno, banco.centro, dia);
      const corpo = await toque('bruno', '2027-01-27', 30, c.gerente);
      const mandar = (dito: object = {}) => ferias.combinar(c.gerente, loja(c.gerente), c.gente.bruno, { ...corpo, ...dito });
      const r = await mandar();
      const [m, ...outras] = await naEscala('bruno');
      expect([m, outras]).toEqual([{ id: expect.any(String), de: '2027-01-27', ate: '2027-02-25', tipo: 'ferias', nome: 'Férias — Bruno Nunes' }, []]);
      expect(r).toMatchObject({
        feito: true, repetido: false, linha: `papel_${m.id}`, frase: 'Combinado: Bruno sai da Escala de 27/01/2027 a 25/02/2027. 2 turnos ficaram sem gente.',
        gaveta: { id: `papel_${m.id}`, seguro: { dia: HOJE }, historico: { total: 1, itens: [{ quem: 'você', podeDesfazer: false }] } },
      });
      expect([await turnosDe('bruno'), await linhasDe('bruno')]).toEqual([['2027-01-26'], [`papel_${m.id}`, `pagar_${m.id}`]]);
      expect(await q(`select periodo, dias, to_char(comeca, 'YYYY-MM-DD') as comeca, combinada_por_nome, desfeita_em from prazo_pessoa_ferias where tenant_id = $1`, [T])).toEqual([
        { periodo: 1, dias: 30, comeca: '2027-01-27', combinada_por_nome: 'Gil Gerente', desfeita_em: null },
      ]);
      expect(await trilha('combinou_ferias')).toEqual([
        { acao: 'prazos_pessoas_combinou_ferias', detalhe: { quem: 'Bruno Nunes', de: '2027-01-27', ate: '2027-02-25', dias: 30, turnosSemGente: 2 }, de: c.gente.bruno },
      ]);
      expect(semSorteio(r)).not.toMatch(VALORES);

      expect(await mandar()).toEqual({ ...r, repetido: true, frase: 'Combinado: Bruno sai da Escala de 27/01/2027 a 25/02/2027.' });
      // O mesmo código com outra data não é a rede: é outro pedido.
      await recusaDe(mandar({ comeca: '2027-01-28' }), 'PEDIDO_USADO');
      await recusaDe(ferias.combinar(c.gerente, loja(c.gerente), c.gente.carla, corpo), 'PEDIDO_USADO');
      // Outro toque de uma tela velha volta com o que é agora.
      const { details } = await recusaDe(mandar({ pedido: randomUUID() }), 'FERIAS_MUDARAM');
      expect(details.ferias).toMatchObject({ pessoa: { nome: 'Bruno Nunes' }, semEscolha: { titulo: 'Bruno não tem férias para marcar agora' } });
      expect(await naEscala('bruno')).toHaveLength(1);
    });

    it('dois toques ao mesmo tempo: as férias entram uma vez só', async () => {
      const [um, dois] = [await toque('bruno', '2027-01-27'), await toque('bruno', '2027-01-29')];
      const r = await banco.aoMesmoTempo<unknown>((x) => x.query('select pg_advisory_xact_lock(hashtext($1), 0)', [travaDaEmpresa(T)]), [
        () => ferias.combinar(c.presidente, null, c.gente.bruno, um), () => ferias.combinar(c.presidente, null, c.gente.bruno, dois),
        () => ferias.combinar(c.presidente, null, c.gente.bruno, um),
      ]);
      expect(await naEscala('bruno')).toHaveLength(1);
      const recusas = r.filter((x): x is PromiseRejectedResult => x.status === 'rejected').map((x) => x.reason.getResponse().code);
      // O mesmo toque duas vezes vale um. O outro fica sabendo.
      expect(recusas.every((x) => x === 'FERIAS_MUDARAM')).toBe(true);
      expect([1, 2]).toContain(recusas.length);
      expect(await q(`select count(*)::int as n from prazo_pessoa_evento where tenant_id = $1 and acao = 'combinou'`, [T])).toEqual([{ n: 1 }]);
    });

    it('desfazer volta os dois, e a mesma data pode ser combinada de novo', async () => {
      await banco.alocada(c.gente.bruno, banco.centro, '2027-01-28');
      const { linha, gaveta } = await combinar('bruno', '2027-01-27');
      expect(gaveta!.acoes.find((a) => a.chave === 'desfazer_ferias')!.dialogo).toMatchObject({
        titulo: 'Desfazer as férias de Bruno?', textos: ['Elas saem daqui e da Escala: de 27/01/2027 a 25/02/2027. Os turnos que saíram desses dias não voltam sozinhos.'],
      });
      const corpo = { versao: gaveta!.versao, pedido: randomUUID() };
      const desfazer = (u: AuthUser, dito: object = {}) => acoes.desfazerFerias(u, loja(u), linha, { ...corpo, ...dito });
      await recusaDe(desfazer(c.presidente, { motivo: 'x' }), 'CORPO_INVALIDO');
      // Quem combinou foi o presidente; o gerente da loja também combina, e por isso também desfaz.
      const r = await desfazer(c.gerente);
      expect(r).toMatchObject({ feito: true, repetido: false, gaveta: null });
      expect([await naEscala('bruno'), await linhasDe('bruno'), await turnosDe('bruno')]).toEqual([[], [`ferias_${c.gente.bruno}`], []]);
      expect((await desfazer(c.gerente)).repetido).toBe(true);
      await recusaDe(desfazer(c.gerente, { pedido: randomUUID() }), 'PRAZO_MUDOU');
      expect(await q(`select desfeita_por_nome from prazo_pessoa_ferias where tenant_id = $1`, [T])).toEqual([{ desfeita_por_nome: 'Gil Gerente' }]);
      expect((await trilha('desfazer_ferias'))[0].detalhe).toMatchObject({ quem: 'Bruno Nunes' });

      await combinar('bruno', '2027-01-27');
      // As férias também podem sair direto pela Escala: aqui elas voltam a faltar, e a mesma data serve de novo.
      await q(`update dia_especial set deleted_at = now() where colaborador_id = $1`, [c.gente.bruno]);
      expect(await linhasDe('bruno')).toEqual([`ferias_${c.gente.bruno}`]);
      const deNovo = await combinar('bruno', '2027-01-27');
      const COMBINOU = 'Combinou as férias de 27/01/2027 a 25/02/2027';
      expect(deNovo.gaveta!.historico.itens.map((x) => x.texto.replace(/, no dia .*/, ''))).toEqual([
        COMBINOU, COMBINOU, `Desfez: c${COMBINOU.slice(1)}`, COMBINOU,
      ]);
    });

    it('em partes: a segunda segue a divisão da lei, e as duas aparecem', async () => {
      await combinar('elisa', '2027-01-28', 14);
      const f = await ver('elisa');
      expect(f).toMatchObject({ periodo: { semData: 16, partes: [{ dias: 14, de: '2027-01-28', ate: '2027-02-10' }] }, dias: 16, jeitos: [{ dias: 16, nome: 'Os 16 dias que faltam' }, { dias: 10 }] });
      expect((await linhasDe('elisa')).filter((id) => !id.startsWith('piso_')).map((id) => id.split('_')[0]).sort()).toEqual(['ferias', 'pagar', 'papel']);
      // Um jeito que a lei não aceita, ou os dias já marcados: a data não serve.
      await recusaDe(combinar('elisa', '2027-02-18', 12), 'DATA_NAO_SERVE');
      await recusaDe(combinar('elisa', '2027-02-04', 16), 'DATA_NAO_SERVE');
      expect(await naEscala('elisa')).toHaveLength(1);
    });

    it('com dia em dobro, só o presidente combina, e a trilha diz quantos dias, sem valor', async () => {
      const daNorte = await banco.usuario(T, 'Nina Gerente', 'gerente', banco.norte);
      const f = await ver('davi', { comeca: '2027-01-27' }, daNorte);
      expect(f).toMatchObject({ resultado: { titulo: '16 dias passam do limite' }, dialogo: null });
      expect(semSorteio(f)).not.toMatch(VALORES);
      await recusaDe(combinar('davi', '2027-01-27', 30, daNorte), 'SO_PRESIDENTE');
      expect(await naEscala('davi')).toEqual([]);
      await combinar('davi', '2027-01-27');
      expect((await trilha('combinou_ferias'))[0].detalhe).toEqual({ quem: 'Davi Rocha', de: '2027-01-27', ate: '2027-02-25', dias: 30, turnosSemGente: 0, diasEmDobro: 16 });
    });

    it('uma falha no meio não deixa nada pela metade: nem na Escala, nem aqui', async () => {
      await banco.alocada(c.gente.bruno, banco.centro, '2027-01-28');
      const corpo = await toque('bruno', '2027-01-27');
      for (const trecho of ['insert into prazo_pessoa_ferias', 'insert into prazo_pessoa_evento'])
        await expect(new PrazosPessoasFeriasService(banco.queFalha(trecho), auditoria, prazos).combinar(c.presidente, null, c.gente.bruno, corpo)).rejects.toThrow('falha de propósito');
      expect([await naEscala('bruno'), await turnosDe('bruno')]).toEqual([[], ['2027-01-28']]);
      // Desfazer também é tudo ou nada.
      const { linha, gaveta } = await ferias.combinar(c.presidente, null, c.gente.bruno, corpo);
      const quebrado = new PrazosPessoasAcoesService(banco.queFalha('insert into prazo_pessoa_evento'), auditoria, prazos, new PrazosPessoasPinService(banco.db, auditoria));
      await expect(quebrado.desfazerFerias(c.presidente, null, linha, { versao: gaveta!.versao, pedido: randomUUID() })).rejects.toThrow('falha de propósito');
      expect([await naEscala('bruno'), await q(`select desfeita_em from prazo_pessoa_ferias where tenant_id = $1`, [T])]).toMatchObject([[{ de: '2027-01-27' }], [{ desfeita_em: null }]]);
    });

    it('de outra loja, de outra empresa, de quem está no mesmo nível ou só lê: não combinam', async () => {
      const outra = await banco.usuario(T2, 'Dona da outra', 'presidente', null);
      const corpo = await toque('davi', '2027-01-27');
      for (const u of [c.gerente, outra]) {
        await recusaDe(ver('davi', {}, u), 'PESSOA_NAO_ENCONTRADA');
        await recusaDe(ferias.meses(u, loja(u), c.gente.davi), 'PESSOA_NAO_ENCONTRADA');
        await recusaDe(ferias.combinar(u, loja(u), c.gente.davi, corpo), 'PESSOA_NAO_ENCONTRADA');
      }
      for (const id of ['x', randomUUID(), "' or 1=1 --"]) await recusaDe(ferias.ver(c.presidente, null, id, {}), 'PESSOA_NAO_ENCONTRADA');
      const colega = await banco.usuario(T, 'Gisa Gerente', 'gerente', banco.centro, 'clt');
      await banco.ditos(T, colega.colaboradorId!, { admissao: '2025-03-04', contrato: 'clt' });
      await banco.escala(colega.colaboradorId!, banco.centro, [1, 2]);
      c.gente.gisa = colega.colaboradorId!;
      expect(await ver('gisa', { comeca: '2027-01-27' }, c.gerente)).toMatchObject({ resultado: { texto: expect.stringMatching(/Quem combina as férias de Gisa é o presidente\.$/) }, dialogo: null });
      await recusaDe(combinar('gisa', '2027-01-27', 30, c.gerente), 'NIVEL');
      const suporte = { ...c.gerente, categoria: 'suporte', colaboradorId: randomUUID() } as unknown as AuthUser;
      expect((await ver('bruno', { comeca: '2027-01-27' }, suporte)).dialogo).toBeNull();
      await recusaDe(combinar('bruno', '2027-01-27', 30, suporte), 'SO_LEITURA');
      for (const ruim of [{ comeca: '27/01/2027' }, { dias: 4 }, { dias: 31 }, { dias: 14.5 }, { versao: 'x' }, { pedido: 'x' }, { motivo: 'x' }])
        await recusaDe(ferias.combinar(c.presidente, null, c.gente.bruno, { ...(await toque('bruno', '2027-01-27')), ...ruim }), 'CORPO_INVALIDO');
      for (const ruim of [{ comeca: '2027-02-30' }, { dias: 'x' }, { motivo: 'x' }]) await recusaDe(ver('bruno', ruim), 'CORPO_INVALIDO');
      expect(await q(`select count(*)::int as n from prazo_pessoa_ferias where tenant_id = $1`, [T])).toEqual([{ n: 0 }]);
      process.env.PRAZOS_DAS_PESSOAS = '';
      await recusaDe(ver('bruno'), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(ferias.meses(c.presidente, null, c.gente.bruno), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(ferias.combinar(c.presidente, null, c.gente.bruno, {}), 'PRAZOS_INDISPONIVEIS');
      process.env.PRAZOS_DAS_PESSOAS = '1';
    });

    it('quem mais está de férias na loja aparece no aviso, conforme o ajuste', async () => {
      await combinar('carla', '2027-01-27');
      expect((await ver('bruno', { comeca: '2027-01-27' })).aviso).toBe('Nesses dias, Carla também está de férias. Nos ajustes, a loja deixa 1 pessoa por vez.');
      // Na outra loja é outra equipe.
      expect((await ver('davi', { comeca: '2027-01-27' })).aviso).toBeNull();
      await banco.novo('prazo_pessoa_ajuste', { tenant_id: T, ferias_juntas: 0 });
      expect((await ver('bruno', { comeca: '2027-01-27' })).aviso).toBeNull();
    });

    it('o movimento dos meses sai da venda da loja, e com menos de 12 meses a tela diz que ainda não dá', async () => {
      expect(await ferias.meses(c.presidente, null, c.gente.bruno)).toMatchObject({ mostrar: true, meses: [], semDado: expect.stringMatching(/ainda não tem/) });
      // Doze meses de venda na loja dele: janeiro vale 80, fevereiro 60 e o resto 106. Na outra loja, o contrário.
      const vender = (l: typeof banco.centro, dia: string, total: number, extra: object = {}) =>
        banco.novo('comanda', { tenant_id: T, unidade_id: l.id, status: 'fechada', fechada_em: `${dia}T22:00:00Z`, total, ...extra });
      for (let n = 0; n < 12; n++) {
        const mes = `${n === 0 ? 2025 : 2026}-${String(n === 0 ? 12 : n).padStart(2, '0')}`;
        await vender(banco.centro, `${mes}-02`, n === 1 ? 800 : n === 2 ? 600 : 1060);
        await vender(banco.norte, `${mes}-02`, n === 1 ? 2000 : 500);
      }
      // Fora da conta: a comanda cancelada, a deste mês e a de dois anos atrás.
      await vender(banco.centro, '2026-01-10', 9000, { status: 'cancelada' });
      await vender(banco.centro, '2026-12-05', 9000);
      await vender(banco.centro, '2025-01-05', 9000);
      const r = await ferias.meses(c.gerente, loja(c.gerente), c.gente.elisa);
      expect(r.semDado).toBeNull();
      expect(r.meses.map((m) => [m.nome, m.indice, m.nota])).toEqual([['janeiro', 80, null], ['fevereiro', 60, 'O de menos movimento'], ['março', 106, null], ['abril', 106, null]]);
      // O número do mês é uma proporção: a venda em reais não vai para a tela.
      expect(semSorteio(r)).not.toMatch(/R\$|800|1060/);
      expect((await ferias.meses(c.presidente, null, c.gente.davi)).meses.map((m) => m.nome)).toEqual(['janeiro']);
      await banco.novo('prazo_pessoa_ajuste', { tenant_id: T, mostrar_meses: false });
      expect(await ferias.meses(c.presidente, null, c.gente.bruno)).toMatchObject({ mostrar: false, meses: [] });
    });

    it('"Nasceu": o dia certo refaz as datas da licença, e os turnos se conferem de novo', async () => {
      const id = `pai_${c.gente.otavio}`;
      jest.setSystemTime(new Date('2027-01-18T15:00:00Z'));
      const agora = () => prazos.gaveta(c.gerente, loja(c.gerente), id);
      const g = await agora();
      const dizer = async (dito: object) => acoes.nasceu(c.gerente, loja(c.gerente), id, { versao: (await agora()).versao, pedido: randomUUID(), ...dito });
      await recusaDe(dizer({ dia: '2027-01-19' }), 'DIA_FORA');
      await recusaDe(dizer({}), 'CORPO_INVALIDO');
      const corpo = { versao: g.versao, pedido: randomUUID(), dia: '2027-01-17' };
      const r = await acoes.nasceu(c.gerente, loja(c.gerente), id, corpo);
      expect(r).toMatchObject({ repetido: false, gaveta: { id, historico: { itens: [{ texto: 'Anotou o dia do nascimento: 17/01/2027', podeDesfazer: false }] } } });
      expect(await q(`select to_char(licenca_prevista, 'YYYY-MM-DD') as prevista, to_char(licenca_certa, 'YYYY-MM-DD') as certa from prazo_pessoa_dados where colaborador_id = $1`, [c.gente.otavio])).toEqual([
        { prevista: '2027-01-20', certa: '2027-01-17' },
      ]);
      expect((await acoes.nasceu(c.gerente, loja(c.gerente), id, corpo)).repetido).toBe(true);
      expect(r.gaveta!.acoes.map((a) => a.chave)).not.toContain('nasceu');
      expect((await trilha('nasceu'))[0].detalhe).toMatchObject({ quem: 'Otávio Reis', dia: '2027-01-17' });
    });
  });

  // ───────────────────────────── antes de desligar, a proteção e a licença do pai ─────────────────────────────

  describe('antes de desligar, a proteção e a licença do pai', () => {
    let c: Cenario;
    let prazos: PrazosPessoasService;
    let saida: PrazosPessoasSaidaService;
    let licenca: PrazosPessoasLicencaService;
    beforeEach(async () => {
      c = await banco.equipeDoPrototipo();
      prazos = new PrazosPessoasService(banco.db);
      saida = new PrazosPessoasSaidaService(banco.db, auditoria);
      licenca = new PrazosPessoasLicencaService(banco.db, auditoria, prazos);
    });
    const loja = (u: AuthUser) => u.unidadeId ?? null;
    const ver = (quem: string, consulta: object = {}, u: AuthUser = c.presidente) => saida.ver(u, loja(u), c.gente[quem], consulta);
    const toque = async (quem: string, ate: string | null) => ({ ate, versao: (await ver(quem)).protecao.versao, pedido: randomUUID() });
    const proteger = async (quem: string, ate: string | null) => saida.proteger(c.presidente, null, c.gente[quem], await toque(quem, ate));
    const eventos = (tipo: string) =>
      q(`select acao, chave, to_char(dia, 'YYYY-MM-DD') as dia, campos, so_presidente from prazo_pessoa_evento where tenant_id = $1 and tipo = $2 and quem_id is not null order by ordem`, [T, tipo]);
    const daLicenca = async (quem: string, u: AuthUser = c.presidente) => (await licenca.ver(u, loja(u))).pessoas.find((x) => x.id === c.gente[quem]);
    const anotar = async (quem: string, dia: string | null, u: AuthUser = c.presidente) =>
      licenca.anotar(u, loja(u), c.gente[quem], { dia, versao: (await daLicenca(quem, u))?.versao ?? '0'.repeat(24), pedido: randomUUID() });
    const datas = async (quem: string) =>
      (await q(
        `select to_char(licenca_prevista, 'YYYY-MM-DD') as prevista, to_char(licenca_certa, 'YYYY-MM-DD') as certa, to_char(licenca_anotada_em, 'YYYY-MM-DD') as anotada from prazo_pessoa_dados where colaborador_id = $1`,
        [c.gente[quem]],
      ))[0];

    it('a conta de uma pessoa num dia: sem o dia, só os campos; com ele, o que pesa e o custo, e a consulta fica na trilha sem o valor', async () => {
      const sem = await ver('bruno');
      expect(sem).toMatchObject({
        hoje: HOJE, pessoa: { nome: 'Bruno Nunes', meta: 'Cozinheiro · Loja Centro' }, dia: null, conta: null, semConta: null, comRecado: true, fontes: [],
        campo: { rotulo: 'Dia da demissão, sem justa causa', min: HOJE, max: '2027-12-28', valor: null }, protecao: { ate: null, dialogo: { titulo: 'Anotar uma proteção' } },
      });
      const antesDela = await quantasNaTrilha('antes_de_desligar');

      const com = await ver('bruno', { dia: HOJE });
      expect(com).toMatchObject({ dia: HOJE, campo: { valor: HOJE }, conta: { total: 'R$ 15.018,96', resumo: expect.stringMatching(/^Aviso de 36 dias/) } });
      expect(com.conta!.pesa.map((x) => x.titulo)).toEqual(['O aviso termina perto do reajuste', 'A saída é homologada no sindicato']);
      expect((await trilha('antes_de_desligar'))[0]).toEqual({ acao: 'so_presidente_prazos_pessoas_antes_de_desligar', detalhe: { quem: 'Bruno Nunes', dia: HOJE }, de: c.gente.bruno });
      // Quem não tem os dados não gera conta nem trilha: a tela leva ao que falta.
      expect(await ver('helena', { dia: HOJE })).toMatchObject({ conta: null, semConta: { tom: 'ouro', completar: `falta_${c.gente.helena}` } });
      expect(await quantasNaTrilha('antes_de_desligar')).toBe(antesDela + 1);
      // Sem conseguir gravar a trilha, a conta não aparece.
      await expect(new PrazosPessoasSaidaService(banco.db, semTrilha).ver(c.presidente, null, c.gente.bruno, { dia: HOJE })).rejects.toThrow('falha de propósito');
    });

    it('a lista de quem se escolhe tem só os nomes, sem quem já saiu; e nunca a conta de mais de uma pessoa', async () => {
      const { pessoas } = await saida.pessoas(c.presidente, null);
      expect(pessoas.map((x) => x.nome)).toEqual([
        'Ana Souza', 'Bruno Nunes', 'Carla Dias', 'Davi Rocha', 'Elisa Prado', 'Fábio Lima', 'Gustavo Alves', 'Helena Castro', 'João Teles', 'Otávio Reis',
      ]);
      expect([...new Set(pessoas.flatMap((x) => Object.keys(x)))].sort()).toEqual(['id', 'meta', 'nome']);
      expect((await saida.pessoas(c.presidente, banco.norte.id)).pessoas.map((x) => x.nome)).toEqual(['Davi Rocha', 'Fábio Lima', 'Gustavo Alves', 'João Teles']);
    });

    it('só o presidente: o gerente, quem só lê, outra empresa e a frente desligada não chegam', async () => {
      const suporte = { ...c.gerente, categoria: 'suporte', colaboradorId: randomUUID() } as unknown as AuthUser;
      const corpo = await toque('bruno', '2027-05-10');
      const antesDela = await quantasNaTrilha('antes_de_desligar');
      for (const u of [c.gerente, suporte]) {
        await recusaDe(saida.pessoas(u, loja(u)), 'SO_PRESIDENTE');
        const e = await recusaDe(ver('bruno', { dia: HOJE }, u), 'SO_PRESIDENTE');
        expect(semSorteio(e)).not.toMatch(VALORES);
        await recusaDe(saida.proteger(u, loja(u), c.gente.bruno, corpo), 'SO_PRESIDENTE');
      }
      const outra = await banco.usuario(T2, 'Dona da outra', 'presidente', null);
      await recusaDe(ver('bruno', { dia: HOJE }, outra), 'PESSOA_NAO_ENCONTRADA');
      await recusaDe(saida.proteger(outra, null, c.gente.bruno, corpo), 'PESSOA_NAO_ENCONTRADA');
      // Quem já saiu tem a rescisão, na lista.
      await recusaDe(ver('igor', { dia: HOJE }), 'PESSOA_NAO_ENCONTRADA');
      await recusaDe(saida.ver(c.presidente, null, "x' or 1=1", {}), 'PESSOA_NAO_ENCONTRADA');
      for (const dia of ['2026-12-27', '2027-12-29']) await recusaDe(ver('bruno', { dia }), 'DIA_FORA');
      for (const ruim of [{ dia: '2027-02-30' }, { dia: HOJE, motivo: 'x' }, { com: 'carla' }]) await recusaDe(ver('bruno', ruim), 'CORPO_INVALIDO');
      expect(await quantasNaTrilha('antes_de_desligar')).toBe(antesDela);
      process.env.PRAZOS_DAS_PESSOAS = '';
      await recusaDe(saida.pessoas(c.presidente, null), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(ver('bruno'), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(saida.proteger(c.presidente, null, c.gente.bruno, corpo), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(licenca.ver(c.presidente, null), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(licenca.anotar(c.presidente, null, c.gente.bruno, {}), 'PRAZOS_INDISPONIVEIS');
      process.env.PRAZOS_DAS_PESSOAS = '1';
    });

    it('a proteção é só uma data: aparece na conta, a rede que repete não grava de novo, e dá para tirar', async () => {
      const corpo = await toque('bruno', '2027-05-10');
      const r = await saida.proteger(c.presidente, null, c.gente.bruno, corpo);
      expect(r).toMatchObject({ feito: true, repetido: false, protecao: { ate: '2027-05-10', dialogo: { dia: { valor: '2027-05-10' } } } });
      expect((await ver('bruno', { dia: HOJE })).conta!.pesa.map((x) => x.titulo)).toContain('Tem proteção até segunda, 10/05/2027');
      expect(await saida.proteger(c.presidente, null, c.gente.bruno, corpo)).toEqual({ ...r, repetido: true });
      await recusaDe(saida.proteger(c.presidente, null, c.gente.bruno, { ...corpo, ate: '2027-05-11' }), 'PEDIDO_USADO');
      await recusaDe(saida.proteger(c.presidente, null, c.gente.carla, corpo), 'PEDIDO_USADO');
      // A tela velha volta com a proteção de agora.
      const { details } = await recusaDe(saida.proteger(c.presidente, null, c.gente.bruno, { ...corpo, pedido: randomUUID() }), 'PROTECAO_MUDOU');
      expect(details).toEqual({ protecao: r.protecao });
      await proteger('bruno', null);
      expect((await ver('bruno', { dia: HOJE })).conta!.pesa.map((x) => x.titulo)).not.toContain('Tem proteção até segunda, 10/05/2027');
      await recusaDe(proteger('bruno', null), 'DIA_FALTA');
      expect(await eventos('saida')).toEqual([
        { acao: 'protecao', chave: `saida:${c.gente.bruno}`, dia: '2027-05-10', campos: null, so_presidente: true },
        { acao: 'protecao', chave: `saida:${c.gente.bruno}`, dia: null, campos: null, so_presidente: true },
      ]);
      expect((await trilha('protecao')).slice(0, 2).map((x) => x.detalhe)).toEqual([{ quem: 'Bruno Nunes', ate: null }, { quem: 'Bruno Nunes', ate: '2027-05-10' }]);
    });

    it('o motivo não tem campo: escrito no corpo, é recusado; e o dia de fora também', async () => {
      const corpo = await toque('elisa', '2027-05-10');
      for (const ruim of [{ motivo: 'qualquer' }, { observacao: 'x' }, { ate: undefined }, { ate: '' }, { ate: '10/05/2027' }, { versao: 'x' }, { pedido: 'x' }])
        await recusaDe(saida.proteger(c.presidente, null, c.gente.elisa, { ...corpo, ...ruim }), 'CORPO_INVALIDO');
      for (const ate of ['2026-12-27', '2029-12-28']) await recusaDe(saida.proteger(c.presidente, null, c.gente.elisa, { ...corpo, ate }), 'DIA_FORA');
      expect(await eventos('saida')).toEqual([]);
    });

    it('a gerência nunca fica sabendo que há uma proteção, nem que alguém consultou uma saída', async () => {
      await proteger('bruno', '2027-06-17');
      await ver('bruno', { dia: HOJE });
      const lista = await prazos.lista(c.gerente, loja(c.gerente), {});
      const gavetas = await Promise.all(lista.linhas.map((l) => prazos.gaveta(c.gerente, loja(c.gerente), l.id)));
      const lida = await auditoria.listar(T, {});
      // (A gaveta da licença do pai fala da proteção da lei, que é a mesma para todos.)
      const tudo = semSorteio([lista, gavetas.filter((g) => g.tipo !== 'pai'), lida.registros]);
      expect(tudo.match(/.{0,60}(prote[cç][aã]o até|tem proteção|2027-06-17|17\/06|antes_de_desligar|prazos_pessoas_protecao).{0,20}/gi)).toBeNull();
      // O presidente lê as duas na Auditoria.
      const doPresidente = (await auditoria.listar(T, { ehPresidente: true })).registros.map((x: { acao: string }) => x.acao);
      expect(doPresidente).toEqual(expect.arrayContaining(['so_presidente_prazos_pessoas_protecao', 'so_presidente_prazos_pessoas_antes_de_desligar']));
    });

    it('a gerência anota a licença do pai de quem é da loja dela: a prevista abre o prazo, e o dia certo refaz as datas', async () => {
      const tela = await licenca.ver(c.gerente, loja(c.gerente));
      expect(tela).toMatchObject({ hoje: HOJE, campo: { rotulo: 'O bebê chega ou nasceu em', min: '2026-10-29', max: '2027-10-24' } });
      expect(tela.pessoas.map((x) => [x.nome, x.texto])).toEqual([
        ['Ana Souza', null], ['Bruno Nunes', null], ['Carla Dias', null], ['Elisa Prado', null], ['Helena Castro', null], ['Otávio Reis', 'Data prevista: 20/01/2027'],
      ]);
      const corpo = { dia: '2027-02-15', versao: tela.pessoas[1].versao, pedido: randomUUID() };
      const r = await licenca.anotar(c.gerente, loja(c.gerente), c.gente.bruno, corpo);
      expect(r).toMatchObject({
        feito: true, repetido: false, linha: `pai_${c.gente.bruno}`,
        gaveta: { id: `pai_${c.gente.bruno}`, historico: { itens: [{ texto: expect.stringMatching(/15\/02\/2027/), quem: 'você' }] } },
      });
      expect(semSorteio(r)).not.toMatch(VALORES);
      expect(await datas('bruno')).toEqual({ prevista: '2027-02-15', certa: null, anotada: HOJE });
      expect(await licenca.anotar(c.gerente, loja(c.gerente), c.gente.bruno, corpo)).toEqual({ ...r, repetido: true });
      await recusaDe(licenca.anotar(c.gerente, loja(c.gerente), c.gente.bruno, { ...corpo, dia: '2027-02-16' }), 'PEDIDO_USADO');
      expect((await recusaDe(licenca.anotar(c.gerente, loja(c.gerente), c.gente.bruno, { ...corpo, pedido: randomUUID() }), 'LICENCA_MUDOU')).details).toMatchObject({
        pessoa: { nome: 'Bruno Nunes', dia: '2027-02-15', texto: 'Data prevista: 15/02/2027' },
      });

      // Nasceu antes do previsto: o dia certo entra, e a prevista e o dia em que a loja soube ficam.
      jest.setSystemTime(new Date('2027-02-10T15:00:00Z'));
      await anotar('bruno', '2027-02-09', c.gerente);
      expect(await datas('bruno')).toEqual({ prevista: '2027-02-15', certa: '2027-02-09', anotada: HOJE });
      expect(await daLicenca('bruno', c.gerente)).toMatchObject({ dia: '2027-02-09', texto: 'Nasceu em 09/02/2027' });
      expect((await eventos('pai')).map((e) => [e.dia, e.campos])).toEqual([['2027-02-15', ['prevista']], ['2027-02-09', ['certa']]]);
      expect((await trilha('licenca_do_pai')).slice(0, 2).map((x) => x.detalhe)).toEqual([
        { quem: 'Bruno Nunes', dia: '2027-02-09', certa: true }, { quem: 'Bruno Nunes', dia: '2027-02-15', certa: false },
      ]);
    });

    it('tirar a data some com o prazo, e a licença de um filho seguinte não herda nada da anterior', async () => {
      await anotar('otavio', null);
      expect(await datas('otavio')).toEqual({ prevista: null, certa: null, anotada: null });
      expect((await prazos.lista(c.presidente, null, {})).linhas.map((l) => l.id)).not.toContain(`pai_${c.gente.otavio}`);
      await recusaDe(anotar('otavio', null), 'DIA_FALTA');
      // Uma licença antiga, já terminada, não aparece como a de agora; a nova começa do zero.
      await banco.q(`update prazo_pessoa_dados set licenca_prevista = '2026-02-01', licenca_certa = '2026-02-03', licenca_anotada_em = '2025-12-01' where colaborador_id = $1`, [c.gente.otavio]);
      expect(await daLicenca('otavio')).toMatchObject({ dia: null, texto: null });
      await anotar('otavio', '2026-12-26');
      expect(await datas('otavio')).toEqual({ prevista: null, certa: '2026-12-26', anotada: HOJE });
    });

    it('de outra loja, do mesmo nível, de quem só lê ou com o corpo errado: a licença não é anotada', async () => {
      const corpo = { dia: '2027-02-15', versao: (await daLicenca('davi'))!.versao, pedido: randomUUID() };
      const outra = await banco.usuario(T2, 'Dona da outra', 'presidente', null);
      for (const u of [c.gerente, outra]) await recusaDe(licenca.anotar(u, loja(u), c.gente.davi, corpo), 'PESSOA_NAO_ENCONTRADA');
      const colega = await banco.usuario(T, 'Gil Colega', 'gerente', banco.centro, 'clt');
      await banco.ditos(T, colega.colaboradorId!, { admissao: '2025-03-04', contrato: 'clt' });
      c.gente.colega = colega.colaboradorId!;
      expect(await daLicenca('colega', c.gerente)).toBeUndefined();
      await recusaDe(anotar('colega', '2027-02-15', c.gerente), 'NIVEL');
      const suporte = { ...c.gerente, categoria: 'suporte', colaboradorId: randomUUID() } as unknown as AuthUser;
      expect((await licenca.ver(suporte, loja(suporte))).pessoas).toEqual([]);
      await recusaDe(licenca.anotar(suporte, loja(suporte), c.gente.bruno, corpo), 'SO_LEITURA');
      for (const ruim of [{ dia: undefined }, { dia: '' }, { dia: '2027-02-30' }, { motivo: 'x' }, { certa: true }])
        await recusaDe(licenca.anotar(c.presidente, null, c.gente.davi, { ...corpo, ...ruim }), 'CORPO_INVALIDO');
      for (const dia of ['2026-10-28', '2027-10-25']) await recusaDe(licenca.anotar(c.presidente, null, c.gente.davi, { ...corpo, dia }), 'DIA_FORA');
      expect(await eventos('pai')).toEqual([]);
    });

    it('a trilha que falha desfaz tudo: nem a proteção nem a licença ficam pela metade', async () => {
      const daProtecao = await toque('bruno', '2027-05-10');
      const doPai = { dia: '2027-02-15', versao: (await daLicenca('bruno'))!.versao, pedido: randomUUID() };
      for (const [db, trilhaDela] of [[banco.queFalha('insert into prazo_pessoa_evento'), auditoria], [banco.db, semTrilha]] as const) {
        await expect(new PrazosPessoasSaidaService(db, trilhaDela).proteger(c.presidente, null, c.gente.bruno, daProtecao)).rejects.toThrow('falha de propósito');
        await expect(new PrazosPessoasLicencaService(db, trilhaDela, prazos).anotar(c.presidente, null, c.gente.bruno, doPai)).rejects.toThrow('falha de propósito');
      }
      expect([(await ver('bruno')).protecao.ate, (await daLicenca('bruno'))!.dia, await eventos('saida'), await eventos('pai')]).toEqual([null, null, [], []]);
      expect(await saida.proteger(c.presidente, null, c.gente.bruno, daProtecao)).toMatchObject({ repetido: false });
      expect(await licenca.anotar(c.presidente, null, c.gente.bruno, doPai)).toMatchObject({ repetido: false });
    });
  });

  // ───────────────────────────── a ficha do sindicato ─────────────────────────────

  describe('a ficha do sindicato', () => {
    let c: Cenario;
    let sindicato: PrazosPessoasSindicatoService;
    beforeEach(async () => {
      c = await banco.equipeDoPrototipo();
      sindicato = new PrazosPessoasSindicatoService(banco.db, auditoria);
    });
    const ver = (u: AuthUser = c.presidente, loja: string | null = u.unidadeId ?? null) => sindicato.ver(u, loja);
    const daLista = async (tipo: string) => (await new PrazosPessoasService(banco.db).lista(c.presidente, null, {})).linhas.filter((l) => l.tipo === tipo).map((l) => l.id);
    const conferirTudo = async (id: string, extra: object = {}) => {
      const t = (await ver()).convencoes.find((x) => x.id === id)!;
      return sindicato.conferir(c.presidente, null, id, { versao: t.versao, pedido: randomUUID(), conferidos: t.paraConferir.map((i) => i.chave), ...extra });
    };
    const daMao = (extra: object = {}) => ({
      nome: 'Convenção de Niterói', papelId: null, lojas: [banco.norte.id], pedido: randomUUID(),
      itens: [{ chave: 'vig', partes: { inicio: '2026-05-01', fim: '2027-04-30', dataBaseDia: 1, dataBaseMes: 5 }, clausula: '1', pagina: 1 }], ...extra,
    });
    const historico = () => q(`select acao, tipo, chave, to_char(dia, 'YYYY-MM-DD') as dia from prazo_pessoa_evento where tenant_id = $1 and tipo = 'convencao' order by ordem`, [T]);
    const lojasDe = async (id: string) => (await ver()).convencoes.find((x) => x.id === id)?.lojas.texto ?? null;

    it('a do protótipo: as faixas, a ficha, as datas, quem está abaixo do piso e o que mais ela manda', async () => {
      const s = await ver();
      expect([s.hoje, s.podeMudar, s.comRecado, s.semConvencao, s.convencoes.length]).toEqual([HOJE, true, true, [], 1]);
      const [t] = s.convencoes;
      expect(t.faixas).toEqual([{ tom: 'ok', titulo: 'Conferida por Paula Presidente em 22/12', texto: 'A contabilidade ainda não confirmou que é a das duas lojas.' }]);
      expect(t.ficha.map((i) => [i.nome, i.valor])).toEqual([
        ['Convenção', 'Convenção do Rio'], ['Lojas', 'As duas lojas'], ['Vale', '01/03/2026 a 29/02/2028'], ['Data-base', '1º de março'], ['Último reajuste', '4,5%, em 01/03/2026'],
        ['Multa por descumprir', 'R$ 450,00 por trabalhador'],
      ]);
      expect(t.datas.map((d) => d.dia)).toEqual(['2027-01-30', '2027-03-01', '2027-12-31', '2028-02-29']);
      expect(t.pisos!.map((l) => [l.funcao, l.piso, l.quem, l.situacao.texto, l.detalhe])).toEqual([
        ['Garçonete', 'R$ 1.907,62', 'Elisa', '1 abaixo', 'Elisa: R$ 57,62'], ['Atendente', null, 'Ana, Gustavo e Helena', 'Sem o piso para comparar', null],
        ['Auxiliar de cozinha', null, 'Davi e João', 'Sem o piso para comparar', null], ['Caixa', null, 'Carla', 'Sem o piso para comparar', null],
        ['Cozinheiro', null, 'Bruno', 'Sem o piso para comparar', null], ['Garçom', 'R$ 1.907,62', 'Fábio e Otávio', 'Acima do piso', null],
      ]);
      expect(t.paraConferir).toHaveLength(9);
      expect(s.formulario!.lojas.map((l) => [l.nome, l.convencao?.nome])).toEqual([['Loja Centro', 'Convenção do Rio'], ['Loja Norte', 'Convenção do Rio']]);
      // A loja escolhida em cima não esconde a convenção da outra: ela é da empresa.
      expect((await ver(c.presidente, banco.norte.id)).convencoes.map((x) => x.id)).toEqual([c.convencao]);
    });

    it('guardada à mão, ela só entra nas contas depois de conferida campo a campo; e sai quando uma cláusula muda', async () => {
      const r = await sindicato.guardar(c.presidente, null, daMao());
      expect([r.feito, r.repetido]).toEqual([true, false]);
      const dela = (s = r.sindicato) => s.convencoes.find((x) => x.id === r.id)!;
      expect(dela().faixas.map((f) => f.titulo)).toEqual(['Falta conferir campo a campo']);
      // (O relógio do banco é o de verdade: o final ", no dia …" do histórico não entra na conferência.)
      expect(dela().historico.itens.map((h) => [h.texto, h.quem])).toEqual([[expect.stringMatching(/^Guardou a convenção/), 'você']]);
      expect(await daLista('base')).toEqual([`base_${c.convencao}`]);

      await recusaDe(conferirTudo(r.id, { conferidos: [] }), 'FALTA_CONFERIR');
      await recusaDe(conferirTudo(r.id, { conferidos: ['vig', 'multa'] }), 'FALTA_CONFERIR');
      const conferida = await conferirTudo(r.id);
      expect(dela(conferida.sindicato)).toMatchObject({ conferida: true, confirmada: false, faixas: [{ tom: 'ok', titulo: 'Conferida por você hoje às 12:00' }] });
      expect(await daLista('base')).toEqual(expect.arrayContaining([`base_${r.id}`]));

      const mudada = daMao({ versao: dela(conferida.sindicato).versao, itens: [{ chave: 'vig', partes: { inicio: '2026-05-01', fim: '2027-04-30', dataBaseDia: 1, dataBaseMes: 4 }, clausula: '1', pagina: 1 }] });
      const depois = await sindicato.mudar(c.presidente, null, r.id, mudada);
      expect(dela(depois.sindicato)).toMatchObject({ conferida: false, faixas: [{ tom: 'warn', titulo: 'Mudou depois da conferência' }] });
      expect(await daLista('base')).not.toContain(`base_${r.id}`);
      expect((await historico()).map((e) => [e.acao, e.chave, e.dia])).toEqual([
        ['guardou', `convencao:${r.id}`, HOJE], ['conferiu', `convencao:${r.id}`, HOJE], ['mudou', `convencao:${r.id}`, HOJE],
      ]);
      expect((await trilha('convencao_guardou'))[0].detalhe).toEqual({ nome: 'Convenção de Niterói', lojas: ['Loja Norte'], comPapel: false, itens: ['vig'] });
    });

    it('uma loja segue uma convenção só: a nova tira a loja da outra, e outra loja pede a confirmação da contabilidade de novo', async () => {
      const [rio] = (await ver()).convencoes;
      const sim = await sindicato.confirmada(c.presidente, null, rio.id, { versao: rio.versao, pedido: randomUUID() });
      expect(sim.sindicato.convencoes[0].faixas[0].texto).toBe('A contabilidade confirmou que é a das duas lojas, hoje às 12:00.');
      await recusaDe(sindicato.confirmada(c.presidente, null, rio.id, { versao: sim.sindicato.convencoes[0].versao, pedido: randomUUID() }), 'JA_CONFIRMADA');

      const { id, sindicato: s } = await sindicato.guardar(c.presidente, null, daMao());
      expect([await lojasDe(rio.id), await lojasDe(id)]).toEqual(['Loja Centro', 'Loja Norte']);
      // A do Rio perdeu uma loja: quem a abriu antes disso confere de novo antes de mexer. A confirmação dela continua valendo para a que ficou.
      const doRio = s.convencoes.find((x) => x.id === rio.id)!;
      expect(doRio.versao).not.toBe(sim.sindicato.convencoes[0].versao);
      expect(doRio.faixas[0].texto).toBe('A contabilidade confirmou que é a de Loja Centro, hoje às 12:00.');
      // De volta às duas lojas: a confirmação era só da que ficou.
      const { nome, digitados } = doRio;
      const volta = await sindicato.mudar(c.presidente, null, rio.id, { nome, papelId: null, lojas: [banco.centro.id, banco.norte.id], itens: digitados, versao: doRio.versao, pedido: randomUUID() });
      expect(volta.sindicato.convencoes.map((x) => [x.nome, x.lojas.texto, x.confirmada, x.conferida])).toEqual([['Convenção do Rio', 'As duas lojas', false, true], ['Convenção de Niterói', 'Nenhuma loja ainda', false, false]]);
      await recusaDe(sindicato.confirmada(c.presidente, null, id, { versao: volta.sindicato.convencoes[1].versao, pedido: randomUUID() }), 'SEM_LOJA');
    });

    it('a rede que repete não grava duas vezes, a tela velha volta com o que há agora, e o mesmo toque não serve para outra coisa', async () => {
      const corpo = daMao({ itens: [...daMao().itens, { chave: 'gorj', partes: { resumo: 'até 20% para os encargos' } }] });
      const r = await sindicato.guardar(c.presidente, null, corpo);
      expect(await sindicato.guardar(c.presidente, null, corpo)).toEqual({ ...r, repetido: true });
      await recusaDe(sindicato.guardar(c.presidente, null, { ...corpo, nome: 'Outra' }), 'PEDIDO_USADO');
      await recusaDe(sindicato.apagar(c.presidente, null, r.id, { versao: r.sindicato.convencoes[1].versao, pedido: corpo.pedido }), 'PEDIDO_USADO');
      expect(await q(`select count(*)::int as n from prazo_pessoa_convencao where tenant_id = $1`, [T])).toEqual([{ n: 2 }]);

      const velha = r.sindicato.convencoes.find((x) => x.id === r.id)!.versao;
      const { sindicato: s } = await conferirTudo(r.id);
      const { details } = await recusaDe(sindicato.apagar(c.presidente, null, r.id, { versao: velha, pedido: randomUUID() }), 'SINDICATO_MUDOU');
      expect(details).toEqual({ sindicato: s });
      // Dois toques ao mesmo tempo, da mesma tela: um grava, e o outro recebe o estado de agora.
      const agora = s.convencoes.find((x) => x.id === r.id)!.versao;
      const dois = await Promise.allSettled([1, 2].map(() => sindicato.apagar(c.presidente, null, r.id, { versao: agora, pedido: randomUUID() })));
      expect(dois.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await historico()).map((e) => e.acao)).toEqual(['guardou', 'conferiu', 'apagou']);
    });

    it('o papel de Vencimentos entra com o que o leitor tirou dele: só o papel vivo, principal e que ninguém usa', async () => {
      const papel = (nome: string, extra: object = {}, t = T) =>
        banco.novo('vencimento_papel', { tenant_id: t, unidade_id: t === T ? banco.centro.id : null, tipo: 'convencao', categoria: 'contrato_seguro', quem_abre: 'presidente', nome, ...extra });
      const ficha = (id: string, campos: object[], extra: object = {}) =>
        banco.novo('vencimento_ficha', { papel_id: id, tenant_id: T, familia: 'convencao', versao: 1, campos: JSON.stringify(campos), ...extra });
      const campo = (chave: string, partes: object, texto: string) =>
        ({ chave, rotulo: 'Piso do garçom', partes, texto, pagina: 5, clausula: '3ª', onde: 'Cláusula 3ª, página 5', trecho: 'Garçom: R$ 2.000,00', duasVezes: true, origem: 'papel', noArquivo: true });
      const bom = await papel('Convenção 2026/2028');
      const aditivo = await papel('Aditivo');
      const apagado = await papel('Velha', { apagado_em: MEIO_DIA });
      await ficha(bom, [campo('piso_garcom', { funcao: 'garcom', valor: 2000, especial: null }, 'R$ 2.000,00')]);
      await ficha(aditivo, [], { aditivo_de: bom });

      expect((await ver()).formulario!.papeis.map((p) => [p.nome, p.de, p.itens.map((i) => [i.valor, i.trecho])])).toEqual([['Convenção 2026/2028', null, [['R$ 2.000,00', 'Garçom: R$ 2.000,00']]]]);
      for (const outro of [aditivo, apagado, randomUUID()]) await recusaDe(sindicato.guardar(c.presidente, null, daMao({ papelId: outro })), 'PAPEL_NAO_ENCONTRADO');
      const digitado = { chave: 'piso_garcom', partes: { funcao: 'garcom', valor: 1500, especial: null } };
      const { id, sindicato: s } = await sindicato.guardar(c.presidente, null, daMao({ papelId: bom, itens: [...daMao().itens, digitado] }));
      const dela = s.convencoes.find((x) => x.id === id)!;
      expect(dela.papel).toEqual({ id: bom, nome: 'Convenção 2026/2028', temArquivo: false, pdf: false });
      expect(dela.paraConferir.map((i) => [i.chave, i.valor, i.origem])).toEqual([['vig', '01/05/2026 a 30/04/2027; data-base em 1º de maio', 'digitado'], ['piso_garcom', 'R$ 2.000,00', 'papel']]);
      expect(s.formulario!.papeis[0].de).toBe(id);
      await recusaDe(sindicato.guardar(c.presidente, null, daMao({ papelId: bom })), 'PAPEL_DE_OUTRA');
    });

    it('o piso da convenção é proposta: some quando o presidente o anota na Contratação, e o salário passa a ser comparado', async () => {
      await q(`delete from funcao_piso where tenant_id = $1`, [T]);
      const garcom = async () => (await ver()).convencoes[0].pisos!.find((l) => l.funcao === 'Garçom')!;
      const { proposta, situacao } = await garcom();
      expect([situacao.texto, proposta!.frase, proposta!.lojas.map((l) => l.nome)]).toEqual(['Sem o piso para comparar', 'A convenção diz R$ 1.907,62, na cláusula 3ª.', ['Loja Centro', 'Loja Norte']]);
      // Como a porta da Contratação grava: uma loja por vez.
      const anotar = (loja: string) =>
        banco.novo('funcao_piso', { tenant_id: T, unidade_id: loja, funcao_id: proposta!.funcaoId, valor_mes: proposta!.opcoes[0].valorMes, vigencia_inicio: proposta!.vigenciaInicio, fonte: proposta!.fonte });
      await anotar(banco.centro.id);
      const porLoja = (await ver()).convencoes[0].pisos!.filter((l) => l.funcao === 'Garçom');
      expect(porLoja.map((l) => [l.lojas, l.quem, l.situacao.texto, l.proposta?.lojas.map((x) => x.nome) ?? null])).toEqual([
        ['Loja Centro', 'Otávio', 'Acima do piso', null], ['Loja Norte', 'Fábio', 'Sem o piso para comparar', ['Loja Norte']],
      ]);
      await anotar(banco.norte.id);
      expect(await garcom()).toMatchObject({ lojas: null, quem: 'Fábio e Otávio', piso: 'R$ 1.907,62', proposta: null });
    });

    it('a gerência lê o que a convenção manda na rotina da loja dela, e mais nada; quem grava é o presidente', async () => {
      const s = await ver(c.gerente);
      expect(semSorteio(s)).not.toMatch(VALORES);
      expect(semSorteio(s)).not.toMatch(/R\$|reajuste|Multa|Norte/);
      expect([s.podeMudar, s.comValores, s.comRecado, s.formulario]).toEqual([false, false, false, null]);
      const [t] = s.convencoes;
      expect([t.pisos, t.papel, t.paraConferir, t.digitados, t.lojas]).toEqual([null, null, [], [], { ids: [banco.centro.id], texto: 'Loja Centro' }]);
      expect(t.mais.map((i) => i.nome)).toEqual(['Atestado que vale', 'Gorjeta', 'Rescisão', 'Quebra de material']);
      const suporte = { ...c.gerente, categoria: 'suporte', colaboradorId: randomUUID() } as unknown as AuthUser;
      for (const u of [c.gerente, suporte]) {
        await recusaDe(sindicato.guardar(u, u.unidadeId ?? null, daMao()), 'SO_PRESIDENTE');
        for (const fazer of [sindicato.mudar, sindicato.conferir, sindicato.confirmada, sindicato.apagar])
          await recusaDe(fazer.call(sindicato, u, u.unidadeId ?? null, c.convencao, { versao: t.versao, pedido: randomUUID() }), 'SO_PRESIDENTE');
      }
      await q(`delete from prazo_pessoa_convencao_loja where unidade_id = $1`, [banco.centro.id]);
      expect(await ver(c.gerente)).toMatchObject({ convencoes: [], semConvencao: [{ nome: 'Loja Centro' }] });
    });

    it('tirada, ela some das contas; o papel e o piso ficam; de outra empresa ninguém vê nem mexe', async () => {
      const outra = await banco.usuario(T2, 'Dona da outra', 'presidente', null);
      expect((await ver(outra)).convencoes).toEqual([]);
      const { versao } = (await ver()).convencoes[0];
      for (const id of [c.convencao, 'x'])
        await recusaDe(sindicato.apagar(outra, null, id, { versao, pedido: randomUUID() }), 'CONVENCAO_NAO_ENCONTRADA');
      await recusaDe(sindicato.guardar(outra, null, daMao()), 'LOJA_INVALIDA');

      const pisosAntes = await q(`select count(*)::int as n from funcao_piso where tenant_id = $1 and excluido_em is null`, [T]);
      const r = await sindicato.apagar(c.presidente, null, c.convencao, { versao, pedido: randomUUID() });
      expect(r.sindicato).toMatchObject({ convencoes: [], semConvencao: [{ nome: 'Loja Centro' }, { nome: 'Loja Norte' }] });
      expect(await daLista('base')).toEqual([]);
      expect(await q(`select count(*)::int as n from funcao_piso where tenant_id = $1 and excluido_em is null`, [T])).toEqual(pisosAntes);
      expect((await trilha('convencao_apagou'))[0].detalhe).toEqual({ nome: 'Convenção do Rio', lojas: ['Loja Centro', 'Loja Norte'] });
      await recusaDe(sindicato.apagar(c.presidente, null, c.convencao, { versao, pedido: randomUUID() }), 'CONVENCAO_NAO_ENCONTRADA');
    });

    it('o que não cabe volta com o campo, e nada fica pela metade', async () => {
      for (const ruim of [{ motivo: 'x' }, { nome: undefined }, { papelId: undefined }, { papelId: 'x' }, { lojas: [] }, { lojas: ['x'] }, { lojas: [banco.norte.id, banco.norte.id] }, { itens: 'x' }, { pedido: 'x' }])
        await recusaDe(sindicato.guardar(c.presidente, null, daMao(ruim)), 'CORPO_INVALIDO');
      await recusaDe(sindicato.guardar(c.presidente, null, daMao({ nome: '  ' })), 'NOME_FALTA');
      await recusaDe(sindicato.guardar(c.presidente, null, daMao({ lojas: [randomUUID()] })), 'LOJA_INVALIDA');
      const e = await recusaDe(sindicato.guardar(c.presidente, null, daMao({ itens: [{ chave: 'multa', partes: { valor: 'muito' } }] })), 'ITEM_INVALIDO');
      expect(e.message).toContain('Multa por descumprir');
      for (const [db, trilhaDela] of [[banco.queFalha('insert into prazo_pessoa_evento'), auditoria], [banco.db, semTrilha]] as const)
        await expect(new PrazosPessoasSindicatoService(db, trilhaDela).guardar(c.presidente, null, daMao())).rejects.toThrow('falha de propósito');
      expect([await historico(), await lojasDe(c.convencao), (await ver()).convencoes.length]).toEqual([[], 'As duas lojas', 1]);
      process.env.PRAZOS_DAS_PESSOAS = '';
      await recusaDe(ver(), 'PRAZOS_INDISPONIVEIS');
      await recusaDe(sindicato.guardar(c.presidente, null, daMao()), 'PRAZOS_INDISPONIVEIS');
      process.env.PRAZOS_DAS_PESSOAS = '1';
    });
  });

  // ───────────────────────────── o recado e os ajustes ─────────────────────────────

  describe('o recado à contabilidade e os ajustes', () => {
    let c: Cenario;
    let prazos: PrazosPessoasService;
    let recado: PrazosPessoasRecadoService;
    let ajustes: PrazosPessoasAjustesService;
    beforeEach(async () => {
      c = await banco.equipeDoPrototipo();
      prazos = new PrazosPessoasService(banco.db);
      recado = new PrazosPessoasRecadoService(banco.db, auditoria, prazos, new PrazosPessoasPinService(banco.db, auditoria));
      ajustes = new PrazosPessoasAjustesService(banco.db, auditoria);
    });
    const RITA = 'Rita Moraes, Contábil Horizonte';
    const comContador = (whatsapp = '21900000001', nome = RITA) => banco.novo('contador', { tenant_id: T, nome, whatsapp });
    const ver = (assunto: string, de?: string, extra: object = {}, u: AuthUser = c.presidente) => recado.ver(u, u.unidadeId ?? null, { assunto, ...(de ? { de } : {}), ...extra });
    /** O que a tela manda: a mensagem que ela mostrou, a versão dela e o PIN. */
    const corpo = async (assunto: string, de?: string, extra: Record<string, unknown> = {}) => {
      const { versao, texto } = await ver(assunto, de, extra.dia ? { dia: extra.dia } : {});
      return { assunto, ...(de ? { de } : {}), versao, texto, pin: PIN, pedido: randomUUID(), ...extra };
    };
    const mandar = (dto: object, u: AuthUser = c.presidente) => recado.mandar(u, u.unidadeId ?? null, dto);
    const eventos = () => q(`select tipo, chave, acao, assunto, to_char(dia, 'YYYY-MM-DD') as dia, so_presidente from prazo_pessoa_evento where tenant_id = $1 and acao = 'recado' order by ordem`, [T]);
    const mudar = async (o: object, u: AuthUser = c.presidente) => ajustes.salvar(u, { versao: (await ajustes.ler(c.presidente)).versao, ...o });

    it('a mensagem de cada prazo sai pronta, com as datas e os números dele e o nome de quem recebe', async () => {
      await comContador();
      const de = (nome: string) => idDa(c, nome);
      const textos = [
        await ver('rescisao', de('rescisao_igor')), await ver('previdencia', de('afasta_fabio')), await ver('piso', de('piso_elisa')), await ver('dados', de('falta_helena')),
        await ver('custo', c.gente.bruno, { dia: '2026-12-30' }), await ver('convencao', c.convencao), await ver('convencao'),
      ];
      expect(textos.map((t) => [t.titulo, t.texto])).toEqual([
        ['Cobrar a contabilidade?', 'Olá, Rita. Falta a conta da rescisão de Igor Martins, que saiu em 22/12/2026, e a guia do FGTS. O prazo é 01/01/2027. Ele cai no feriado de Ano-Novo, e na véspera os bancos não atendem. Preciso pagar até quarta, 30/12. Consegue mandar hoje?'],
        ['Avisar a contabilidade?', 'Olá, Rita. Fábio Lima teve 13 dias de afastamento em 60: 9 dias a partir de 09/11/2026 e 4 dias a partir de 15/12/2026. Pode conferir, pelos atestados que estão com vocês, se é caso de Previdência?'],
        ['Mandar à contabilidade?', 'Olá, Rita. O salário de Elisa Prado está em R$ 1.850,00, e o piso de garçonete na convenção é R$ 1.907,62. A loja pode usar o piso especial, de R$ 1.733,45? Se não, corrija no pagamento de 07/01/2027 e me diga quanto devemos desde março.'],
        ['Pedir os dados à contabilidade?', expect.stringMatching(/^Olá, Rita\. Pode me mandar .+ de Helena Castro\?$/)],
        ['Pedir a conta certa?', 'Olá, Rita. Quanto ficaria a rescisão de Bruno Nunes, sem justa causa, em 30/12/2026? Ainda não decidi: é só para eu saber o valor.'],
        ['Confirmar com a contabilidade?', 'Olá, Rita. Qual convenção coletiva vale para cada loja nossa? A que eu tenho é a Convenção do Rio. E a loja pode usar o piso especial, se ela tiver um?'],
        ['Perguntar à contabilidade?', 'Olá, Rita. Qual convenção coletiva vale para cada loja nossa? E a loja pode usar o piso especial, se ela tiver um?'],
      ]);
      expect(new Set(textos.map((t) => `${t.para} ${t.falta} ${t.confirmar}`))).toEqual(new Set([`${RITA} null Mandar`]));
      expect([textos[0].porQuePin, textos[5].porQuePin]).toEqual(['Vai o nome de uma pessoa da equipe. Por isso pede o PIN.', 'O recado vai em nome da loja. Por isso pede o PIN.']);
      // Ler não grava nada, nem gasta o PIN.
      expect([await eventos(), await q(`select 1 from prazo_pessoa_pin where tenant_id = $1`, [T])]).toEqual([[], []]);
    });

    it('mandar pede o PIN, abre o WhatsApp de quem pediu com o número do cadastro, e só o assunto fica guardado', async () => {
      await comContador();
      await banco.comPin(c.presidente, PIN);
      const id = idDa(c, 'rescisao_igor');
      const dto = await corpo('rescisao', id);
      const daPessoa = `${dto.texto} Também falta o termo.`;
      expect((await recusaDe(mandar({ ...dto, pin: '111222' }), 'PIN_ERRADO')).details).toEqual({ restam: 4 });
      expect(await eventos()).toEqual([]);

      const r = await mandar({ ...dto, texto: `  ${daPessoa}  ` });
      const url = new URL(r.whatsapp);
      expect([url.origin, url.pathname, url.searchParams.get('text')]).toEqual(['https://wa.me', '/5521900000001', daPessoa]);
      expect(r).toMatchObject({ feito: true, repetido: false, gaveta: { id, historico: { total: 1, itens: [{ texto: 'Cobrou a conta da rescisão da contabilidade', quem: 'você', podeDesfazer: false }] } } });
      expect(await eventos()).toEqual([{ tipo: 'rescisao', chave: `rescisao:${c.gente.igor}:2026-12-22`, acao: 'recado', assunto: 'rescisao', dia: HOJE, so_presidente: false }]);
      const naTrilha = await trilha('recado');
      expect(naTrilha[0]).toEqual({ acao: 'prazos_pessoas_recado', detalhe: { assunto: 'Cobrou a conta da rescisão da contabilidade', quem: 'Igor Martins', para: RITA }, de: c.gente.igor });
      expect(JSON.stringify([naTrilha, await q(`select * from prazo_pessoa_evento where tenant_id = $1`, [T])])).not.toMatch(/Também falta/);

      // A rede que repete recebe o mesmo endereço, sem gastar o PIN nem escrever outra linha.
      const quantas = await quantasNaTrilha('recado');
      expect(await mandar({ ...dto, texto: daPessoa, pin: '111222' })).toEqual({ ...r, repetido: true });
      expect([await quantasNaTrilha('recado') - quantas, (await eventos()).length]).toEqual([0, 1]);
      await recusaDe(mandar({ ...dto, assunto: 'dados' }), 'PEDIDO_USADO');
      await recusaDe(mandar({ ...dto, de: idDa(c, 'rescisao_igor').replace(c.gente.igor, c.gente.bruno) }), 'PEDIDO_USADO');
    });

    it('o recado que o presidente já confirmou na página do Mister sai com a mensagem pronta, sem pedir o PIN outra vez', async () => {
      await comContador();
      const id = idDa(c, 'rescisao_igor');
      const { versao, texto } = await ver('rescisao', id);
      const mandar = (u: AuthUser, extra: object = {}) => recado.mandarAutorizado(u, u.unidadeId ?? null, { assunto: 'rescisao', de: id }, { versao, pedido: randomUUID(), ...extra });
      await recusaDe(mandar(c.gerente), 'SO_PRESIDENTE');
      await recusaDe(mandar(c.presidente, { versao: '0'.repeat(24) }), 'RECADO_MUDOU');
      process.env.PRAZOS_DAS_PESSOAS = '';
      try {
        await recusaDe(mandar(c.presidente), 'PRAZOS_INDISPONIVEIS');
      } finally {
        process.env.PRAZOS_DAS_PESSOAS = '1';
      }
      expect(await eventos()).toEqual([]);

      const pedido = randomUUID();
      const r = await mandar(c.presidente, { pedido });
      expect([r.repetido, new URL(r.whatsapp).searchParams.get('text')]).toEqual([false, texto]);
      expect(await mandar(c.presidente, { pedido })).toEqual({ ...r, repetido: true });
      expect((await eventos()).map((e) => e.assunto)).toEqual(['rescisao']);

      // O contato mudou depois de ele ler: nada sai.
      await q(`update contador set whatsapp = '21900000009' where tenant_id = $1`, [T]);
      await recusaDe(mandar(c.presidente), 'RECADO_MUDOU');
      expect(await eventos()).toHaveLength(1);
    });

    it('a conta da saída e o piso são só do presidente também no histórico e na trilha; a pergunta da convenção fica na ficha', async () => {
      await comContador();
      await banco.comPin(c.presidente, PIN);
      expect((await mandar(await corpo('custo', c.gente.bruno, { dia: '2026-12-30' }))).gaveta).toBeNull();
      await mandar(await corpo('piso', idDa(c, 'piso_elisa')));
      await mandar(await corpo('convencao', c.convencao));
      await mandar(await corpo('convencao'));
      expect(await eventos()).toEqual([
        { tipo: 'saida', chave: `saida:${c.gente.bruno}`, acao: 'recado', assunto: 'custo', dia: HOJE, so_presidente: true },
        { tipo: 'piso', chave: expect.stringContaining(`piso:${c.gente.elisa}`), acao: 'recado', assunto: 'piso', dia: HOJE, so_presidente: true },
        { tipo: 'convencao', chave: `convencao:${c.convencao}`, acao: 'recado', assunto: 'convencao', dia: HOJE, so_presidente: false },
        { tipo: 'convencao', chave: 'convencao:nenhuma', acao: 'recado', assunto: 'convencao', dia: HOJE, so_presidente: false },
      ]);
      expect((await trilha('recado')).slice(0, 4).map((l) => l.acao)).toEqual(['prazos_pessoas_recado', 'prazos_pessoas_recado', 'so_presidente_prazos_pessoas_recado', 'so_presidente_prazos_pessoas_recado']);
      const ficha = await new PrazosPessoasSindicatoService(banco.db, auditoria).ver(c.presidente, null);
      expect(ficha.convencoes[0].historico.itens[0].texto).toBe('Perguntou à contabilidade qual é a convenção');
    });

    it('sem o contador ou sem o WhatsApp dele, a mensagem aparece e não sai; trocado no meio, a pessoa confere de novo', async () => {
      await banco.comPin(c.presidente, PIN);
      const id = idDa(c, 'rescisao_igor');
      const sem = await ver('rescisao', id);
      expect([sem.para, sem.falta, sem.texto.slice(0, 20)]).toEqual([
        null, { tom: 'ouro', titulo: 'Falta o contador', texto: 'Cadastre em Pessoas › Gerenciamento de ponto › Desligamento de colaborador.' }, 'Olá. Falta a conta d',
      ]);
      expect((await recusaDe(mandar(await corpo('rescisao', id)), 'SEM_CONTADOR')).message).toBe('Falta o contador. Cadastre em Pessoas › Gerenciamento de ponto › Desligamento de colaborador.');
      const contador = await comContador('');
      expect((await ver('rescisao', id)).falta?.titulo).toBe(`Falta o WhatsApp de ${RITA}`);
      await recusaDe(mandar(await corpo('rescisao', id)), 'SEM_WHATSAPP');

      // Alguém mudou o número entre abrir e mandar: nada sai para um contato que a pessoa não viu.
      await q(`update contador set whatsapp = '21900000001' where id = $1`, [contador]);
      const dto = await corpo('rescisao', id);
      await q(`update contador set whatsapp = '21900000009' where id = $1`, [contador]);
      const { details } = await recusaDe(mandar(dto), 'RECADO_MUDOU');
      expect([details.recado.assunto, details.recado.versao === dto.versao]).toEqual(['rescisao', false]);
      expect([await eventos(), await q(`select 1 from prazo_pessoa_pin where tenant_id = $1`, [T])]).toEqual([[], []]);
    });

    it('só o recado que o prazo oferece agora, só o presidente, e nunca com campo de fora', async () => {
      await comContador();
      await banco.comPin(c.presidente, PIN);
      const id = idDa(c, 'rescisao_igor');
      const dto = await corpo('rescisao', id);
      // A gaveta da rescisão não oferece o recado do piso; e o prazo de quem já não está na lista não tem recado.
      expect((await recusaDe(ver('piso', id), 'PRAZO_MUDOU')).details.gaveta.id).toBe(id);
      expect((await recusaDe(ver('rescisao', `rescisao_${c.gente.bruno}`), 'PRAZO_MUDOU')).details).toEqual({ gaveta: null });
      await recusaDe(ver('convencao', randomUUID()), 'CONVENCAO_NAO_ENCONTRADA');
      await recusaDe(ver('custo', c.gente.igor, { dia: '2026-12-30' }), 'PESSOA_NAO_ENCONTRADA');
      await recusaDe(ver('custo', c.gente.bruno), 'DIA_FALTA');
      await recusaDe(ver('custo', c.gente.bruno, { dia: '2026-12-27' }), 'DIA_FORA');
      for (const ruim of [{ assunto: 'rescisao' }, { assunto: 'saude', de: id }, { assunto: 'rescisao', de: 'rescisao_1' }, { assunto: 'rescisao', de: id, dia: HOJE }, { assunto: 'rescisao', de: id, para: 'outro' }])
        await recusaDe(recado.ver(c.presidente, null, ruim), 'CORPO_INVALIDO');
      await recusaDe(mandar({ ...dto, texto: '   ' }), 'TEXTO_FALTA');
      await recusaDe(mandar({ ...dto, texto: 'a'.repeat(1001) }), 'CORPO_INVALIDO');
      await recusaDe(mandar({ ...dto, whatsapp: '21911111111' }), 'CORPO_INVALIDO');

      for (const u of [c.gerente, await banco.usuario(T, 'Suporte', 'supervisao', banco.centro)]) {
        await recusaDe(ver('rescisao', id, {}, u), 'SO_PRESIDENTE');
        await recusaDe(mandar(dto, u), 'SO_PRESIDENTE');
      }
      const deFora = await banco.usuario(T2, 'Outra Presidente', 'presidente', null);
      expect((await recusaDe(ver('rescisao', id, {}, deFora), 'PRAZO_MUDOU')).details).toEqual({ gaveta: null });
      expect(await eventos()).toEqual([]);
    });

    it('os ajustes: só o que veio muda, com quem e quando na trilha; a tela velha volta com os de agora', async () => {
      const antes = await ajustes.ler(c.presidente);
      expect(antes).toEqual({
        versao: expect.stringMatching(/^[0-9a-f]{24}$/), valores: DE_FABRICA,
        contador: { nome: null, temWhatsapp: false, onde: { texto: 'Pessoas › Gerenciamento de ponto › Desligamento de colaborador', rota: '/pessoas' } },
        gorjeta: [
          { id: banco.centro.id, loja: 'Loja Centro', texto: 'Ainda não definida. O Regem só soma.' },
          { id: banco.norte.id, loja: 'Loja Norte', texto: 'Ainda não definida. O Regem só soma.' },
        ],
        diaSeguro: { texto: 'Ligado', onde: { texto: 'Mister › Avisos e relatórios', rota: '/mister?parte=avisos' } },
      });
      const r = await ajustes.salvar(c.presidente, { versao: antes.versao, feriasJuntas: 0, afastamentoCom: 10 });
      expect(r).toMatchObject({ feito: true, repetido: false, ajustes: { valores: { ...DE_FABRICA, feriasJuntas: 0, afastamentoCom: 10 } } });
      expect((await trilha('ajustes'))[0]).toEqual({ acao: 'prazos_pessoas_ajustes', detalhe: { de: { afastamentoCom: 13, feriasJuntas: 1 }, para: { afastamentoCom: 10, feriasJuntas: 0 } }, de: null });
      // A rede que repete: já está como ela pediu, e nada é escrito de novo.
      const quantas = await quantasNaTrilha('ajustes');
      expect(await ajustes.salvar(c.presidente, { versao: antes.versao, feriasJuntas: 0, afastamentoCom: 10 })).toEqual({ ...r, repetido: true });
      const { details } = await recusaDe(ajustes.salvar(c.presidente, { versao: antes.versao, feriasJuntas: 2 }), 'AJUSTES_MUDARAM');
      expect(details.ajustes).toEqual(r.ajustes);
      expect(await quantasNaTrilha('ajustes')).toBe(quantas);

      for (const ruim of [{}, { feriasJuntas: 3 }, { feriasJuntas: '1' }, { avisoDaExperiencia: 11 }, { gerenciaVe: 'sim' }, { gerenciaVe: null }, { mostrarSalarioAoGerente: true }])
        await recusaDe(mudar(ruim), 'CORPO_INVALIDO');
      await recusaDe(ajustes.ler(c.gerente), 'SO_PRESIDENTE');
      await recusaDe(mudar({ gerenciaVe: true }, c.gerente), 'SO_PRESIDENTE');
      // Os de uma empresa não são os da outra, nem o aviso que ela desligou no Mister.
      await q(`insert into mister_aviso_regra (tenant_id, tipo, ligado) values ($1, 'prazo_dia_seguro', false), ($1, 'prazo_da_equipe', true)`, [T]);
      const daOutra = await ajustes.ler(await banco.usuario(T2, 'Outra Presidente', 'presidente', null));
      expect([daOutra.valores, daOutra.diaSeguro.texto, (await ajustes.ler(c.presidente)).diaSeguro.texto]).toEqual([DE_FABRICA, 'Ligado', 'Desligado']);
    });

    it('os da gorjeta moram na tabela dela, salvam no mesmo toque dos outros e entram na mesma versão', async () => {
      const tabelas = async () => [await q(`select ferias_juntas from prazo_pessoa_ajuste where tenant_id = $1`, [T]), await q(`select pessoa_ve, gerencia_ve from gorjeta_ajuste where tenant_id = $1`, [T])];
      const antes = await ajustes.ler(c.presidente);
      // Só um deles: a outra tabela nem ganha linha.
      const um = await ajustes.salvar(c.presidente, { versao: antes.versao, gorjetaGerenciaVe: true });
      expect([um.ajustes.valores, await tabelas()]).toEqual([{ ...DE_FABRICA, gorjetaGerenciaVe: true }, [[], [{ pessoa_ve: true, gerencia_ve: true }]]]);
      expect((await trilha('ajustes'))[0].detalhe).toEqual({ de: { gorjetaGerenciaVe: false }, para: { gorjetaGerenciaVe: true } });
      // A versão é uma só: quem abriu antes não grava por cima, nem num ajuste de prazo.
      await recusaDe(ajustes.salvar(c.presidente, { versao: antes.versao, feriasJuntas: 2 }), 'AJUSTES_MUDARAM');
      const dois = await ajustes.salvar(c.presidente, { versao: um.ajustes.versao, gorjetaPessoaVe: false, feriasJuntas: 2 });
      expect([dois.ajustes.valores, await tabelas()]).toEqual([
        { ...DE_FABRICA, gorjetaGerenciaVe: true, gorjetaPessoaVe: false, feriasJuntas: 2 }, [[{ ferias_juntas: 2 }], [{ pessoa_ve: false, gerencia_ve: true }]],
      ]);
      for (const ruim of [{ gorjetaPessoaVe: 'sim' }, { gorjetaGerenciaVe: null }, { gorjetaTodosVeem: true }]) await recusaDe(mudar(ruim), 'CORPO_INVALIDO');
    });

    it('cada ajuste vale na hora: a gerência perde a tela, e os recados somem dos botões', async () => {
      await comContador();
      const id = idDa(c, 'rescisao_igor');
      const chaves = async () => (await prazos.gaveta(c.presidente, null, id)).acoes.map((a) => a.chave);
      expect(await chaves()).toContain('recado_rescisao');
      await mudar({ prepararRecado: false });
      expect(await chaves()).not.toContain('recado_rescisao');
      await recusaDe(ver('rescisao', id), 'RECADO_DESLIGADO');
      await recusaDe(ver('convencao'), 'RECADO_DESLIGADO');

      expect((await prazos.lista(c.gerente, c.gerente.unidadeId!, {})).linhas.length).toBeGreaterThan(0);
      await mudar({ gerenciaVe: false });
      await recusaDe(prazos.lista(c.gerente, c.gerente.unidadeId!, {}), 'SO_PRESIDENTE');
    });

    it('a trilha que falha desfaz tudo: nem o recado nem o ajuste ficam', async () => {
      await comContador();
      await banco.comPin(c.presidente, PIN);
      const dto = await corpo('previdencia', idDa(c, 'afasta_fabio'));
      const comFalha = new PrazosPessoasRecadoService(banco.db, semTrilha, prazos, new PrazosPessoasPinService(banco.db, auditoria));
      await expect(comFalha.mandar(c.presidente, null, dto)).rejects.toThrow('falha de propósito');
      await expect(new PrazosPessoasAjustesService(banco.db, semTrilha).salvar(c.presidente, { versao: (await ajustes.ler(c.presidente)).versao, gerenciaVe: false })).rejects.toThrow('falha de propósito');
      expect([await eventos(), (await ajustes.ler(c.presidente)).valores]).toEqual([[], DE_FABRICA]);
    });
  });

  // ───────────────────────────── pela porta ─────────────────────────────

  describe('pela porta da API, com os guardas de verdade', () => {
    let app: INestApplication;
    let c: Cenario;

    const subir = (): Promise<INestApplication> => subirOsPrazos({ db: banco.db, auditoria });
    beforeAll(async () => {
      app = await subir();
    });
    afterAll(() => app?.close());
    beforeEach(async () => {
      c = await banco.equipeDoPrototipo();
    });

    /** As da gorjeta têm a volta delas em `gorjeta/gorjeta-pg.spec.ts`. */
    const ROTAS = rotasDe(PrazosPessoasController);
    const { chamar, pedir } = chamadorDe(() => app, 'prazos-pessoas');
    const SO_DO_PRESIDENTE = [
      'GET /pin', 'GET /prazos/:id/comprovante', 'POST /prazos/:id/decidir', 'POST /prazos/:id/pagamento', 'POST /dados/planilha/previa', 'GET /antes-de-desligar/pessoas',
      'GET /antes-de-desligar/:pessoa', 'POST /protecao/:pessoa', 'POST /sindicato', 'POST /sindicato/:id', 'POST /sindicato/:id/conferir', 'POST /sindicato/:id/confirmada',
      'POST /sindicato/:id/apagar', 'GET /recado', 'POST /recado', 'GET /ajustes', 'POST /ajustes',
    ];

    const envio = (campos: Record<string, string>, bytes?: Buffer, nome = 'arquivo.pdf') => {
      const f = new FormData();
      for (const [k, v] of Object.entries(campos)) f.append(k, v);
      if (bytes) f.append('arquivo', new Blob([new Uint8Array(bytes)]), nome);
      return f;
    };
    const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
    const PLANILHA = escreverXlsx([['Nome', 'CPF', 'Admissão', 'Contrato', 'Salário', 'Últimas férias'], ['João Teles', '', '07/04/2025', 'CLT', 1820, ''], ['Fulano de Teste', '', '01/02/2025', 'CLT', 1900, '']]);

    /** Uma volta por todas as rotas, com o corpo que a tela manda. Quem não pode recebe a recusa, que também é resposta. */
    const umaVolta = async (u: AuthUser): Promise<Dita[]> => {
      const ditas: Dita[] = [];
      const faz = async (rota: string, como: Como = {}): Promise<any> => {
        const r = await pedir(u, rota, como);
        ditas.push(r);
        return r.corpo;
      };
      const com = (versao?: string, extra: object = {}) => ({ versao: versao ?? '0'.repeat(24), pedido: randomUUID(), ...extra });
      const id = (nome: string) => idDa(c, nome);
      const { bruno, carla, helena } = c.gente;

      await faz('GET /disponivel');
      await faz('GET /pin');
      const g: Record<string, any> = {};
      for (const l of (await faz('GET /')).linhas) g[apelidoDe(c, l.id)] = await faz('GET /prazos/:id', { vai: l.id });
      for (const nome of ['piso_elisa', 'ferias_davi']) await faz('GET /prazos/:id', { vai: id(nome) });

      // A rescisão: o exame, a tela velha, o desfazer, o pagamento e o comprovante.
      const igor = { vai: id('rescisao_igor') };
      const exame = { acao: 'exame_feito', dia: HOJE };
      const feito = await faz('POST /prazos/:id/anotar', { ...igor, corpo: com(g.rescisao_igor.versao, exame) });
      await faz('POST /prazos/:id/anotar', { ...igor, corpo: com(g.rescisao_igor.versao, exame) });
      const { gaveta } = await faz('POST /eventos/:id/desfazer', { vai: feito.evento.id, corpo: {} });
      await faz('POST /prazos/:id/pagamento', { ...igor, corpo: envio({ dia: HOJE, versao: gaveta.versao, pedido: randomUUID() }, PDF, 'Pix da rescisão.pdf') });
      await faz('GET /prazos/:id/comprovante', igor);

      // A experiência: lembrar depois, renovar com o PIN e imprimir.
      const ana = { vai: id('exper_ana') };
      const { max } = g.exper_ana.acoes.find((a: any) => a.chave === 'adiar').dialogo.dia;
      const adiada = await faz('POST /prazos/:id/adiar', { ...ana, corpo: com(g.exper_ana.versao, { ate: max }) });
      await faz('POST /prazos/:id/decidir', { ...ana, corpo: com(adiada.gaveta.versao, { decisao: 'renovar', pin: PIN }) });
      await faz('GET /prazos/:id/papel', ana);

      // As férias: escolher, combinar, a tela velha, os dois papéis e o desfazer.
      const data = { comeca: '2027-01-27', dias: 30 };
      const { versao } = await faz('GET /ferias/:pessoa', { vai: bruno, consulta: { comeca: data.comeca } });
      await faz('GET /ferias/:pessoa/meses', { vai: bruno });
      const combinada = await faz('POST /ferias/:pessoa/combinar', { vai: bruno, corpo: com(versao, data) });
      await faz('POST /ferias/:pessoa/combinar', { vai: bruno, corpo: com(versao, data) });
      await faz('GET /prazos/:id/papel', { vai: combinada.linha });
      await faz('GET /prazos/:id', { vai: combinada.linha.replace('papel_', 'pagar_') });
      await faz('POST /prazos/:id/desfazer-ferias', { vai: combinada.linha, corpo: com(combinada.gaveta.versao) });

      // A licença do pai: anotar, a tela velha e o dia em que nasceu.
      const pai = { ...com((await faz('GET /licenca-pai')).pessoas.find((x: any) => x.id === bruno).versao), dia: '2027-02-15' };
      await faz('POST /licenca-pai/:pessoa', { vai: bruno, corpo: pai });
      await faz('POST /licenca-pai/:pessoa', { vai: bruno, corpo: { ...pai, pedido: randomUUID() } });
      await faz('POST /prazos/:id/nasceu', { vai: id('pai_otavio'), corpo: com(g.pai_otavio.versao, { dia: HOJE }) });

      // Os dados de cada pessoa, com e sem o salário, e a planilha.
      const { pessoas } = await faz('GET /dados');
      const de = (quem: string) => ({ id: quem, versao: pessoas.find((x: any) => x.id === quem).versao });
      await faz('POST /dados', { corpo: { pessoas: [{ ...de(helena), admissao: '2024-02-05', ultimasFerias: '2025-03-10' }] } });
      await faz('POST /dados', { corpo: { pessoas: [{ ...de(carla), salarioCentavos: 230000 }] } });
      await faz('POST /dados/planilha/previa', { corpo: envio({}, PLANILHA, 'relação de dezembro.xlsx') });

      // Antes de desligar e a proteção.
      await faz('GET /antes-de-desligar/pessoas');
      const conta = await faz('GET /antes-de-desligar/:pessoa', { vai: carla, consulta: { dia: HOJE } });
      await faz('POST /protecao/:pessoa', { vai: carla, corpo: com(conta.protecao?.versao, { ate: '2027-06-17' }) });

      // O sindicato: guardar, conferir, confirmar, mudar e tirar.
      await faz('GET /sindicato');
      const ficha = {
        nome: 'Convenção de Niterói', papelId: null, lojas: [banco.norte.id],
        itens: [{ chave: 'vig', partes: { inicio: '2026-05-01', fim: '2027-04-30', dataBaseDia: 1, dataBaseMes: 5 }, clausula: '1', pagina: 1 }],
      };
      const guardada = await faz('POST /sindicato', { corpo: { ...ficha, pedido: randomUUID() } });
      const nova = { vai: guardada.id ?? c.convencao };
      const dela = (r: any) => r.sindicato?.convencoes.find((x: any) => x.id === nova.vai);
      const conferida = await faz('POST /sindicato/:id/conferir', { ...nova, corpo: com(dela(guardada)?.versao, { conferidos: ['vig'] }) });
      const certa = await faz('POST /sindicato/:id/confirmada', { ...nova, corpo: com(dela(conferida)?.versao) });
      const mudada = await faz('POST /sindicato/:id', { ...nova, corpo: com(dela(certa)?.versao, { ...ficha, nome: 'Convenção de Niterói e região' }) });
      await faz('POST /sindicato/:id/apagar', { ...nova, corpo: com(dela(mudada)?.versao) });

      // O recado à contabilidade e os ajustes.
      const assunto = { assunto: 'previdencia', de: id('afasta_fabio') };
      const recado = await faz('GET /recado', { consulta: assunto });
      await faz('POST /recado', { corpo: com(recado.versao, { ...assunto, texto: recado.texto ?? 'Olá.', pin: PIN }) });
      await faz('POST /ajustes', { corpo: { versao: (await faz('GET /ajustes')).versao ?? '0'.repeat(24), feriasJuntas: 2 } });
      return ditas;
    };
    const recusadas = (ditas: Dita[]) => ditas.filter((d) => d.status !== 200).map((d) => [d.rota, d.status, d.corpo.code ?? d.corpo.message]);
    const antesDaVolta = async () => {
      await banco.novo('contador', { tenant_id: T, nome: 'Rita Moraes, Contábil Horizonte', whatsapp: '21900000001' });
      await banco.comPin(c.presidente, PIN);
    };

    /** O que esta frente gravou, ao todo. */
    const gravado = async () =>
      (await q(
        `select (select count(*) from prazo_pessoa_evento) + (select count(*) from prazo_pessoa_dados) + (select count(*) from prazo_pessoa_ajuste) + (select count(*) from prazo_pessoa_pin)
              + (select count(*) from prazo_pessoa_convencao) + (select count(*) from audit_log where tenant_id = $1) as n`, [T],
      ))[0].n;

    it('quem entra: sem sessão, 401; supervisão, execução e a gerência sem o "Gerenciamento de ponto", 403', async () => {
      const semPonto = await banco.usuario(T, 'Gerente sem o ponto', 'gerente', banco.centro);
      const perfil = await banco.novo('perfil_acesso', { tenant_id: T, nome: 'Sem o ponto', nivel: 'gerente', permissoes: JSON.stringify({ ...semPonto.permissoes, ponto_gerencial: false }) });
      await q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [semPonto.colaboradorId, perfil]);
      const quem = [null, await banco.usuario(T, 'Sara Supervisora', 'supervisao', banco.centro), await banco.usuario(T, 'Enzo Atendente', 'execucao', banco.centro), semPonto];
      const antesDisso = await gravado();
      for (const rota of ROTAS) expect([rota, ...(await Promise.all(quem.map(async (u) => (await pedir(u, rota, { vai: c.gente.bruno })).status)))]).toEqual([rota, 401, 403, 403, 403]);
      expect(await gravado()).toBe(antesDisso);
      await q(`update colaborador set perfil_acesso_id = null where id = $1`, [semPonto.colaboradorId]);
      await q(`delete from perfil_acesso where id = $1`, [perfil]);
    });

    it('desligada, toda rota diz que não está disponível e nada muda; só a do menu responde, com não', async () => {
      const antesDisso = await gravado();
      process.env.PRAZOS_DAS_PESSOAS = '';
      try {
        for (const u of [c.presidente, c.gerente])
          for (const rota of ROTAS) {
            const { status, corpo } = await pedir(u, rota, { vai: c.gente.bruno });
            if (u === c.gerente && SO_DO_PRESIDENTE.includes(rota)) expect([rota, status]).toEqual([rota, 403]);
            else expect([rota, status, corpo.code ?? corpo]).toEqual(rota === 'GET /disponivel' ? [rota, 200, { disponivel: false }] : [rota, 409, 'PRAZOS_INDISPONIVEIS']);
          }
      } finally {
        process.env.PRAZOS_DAS_PESSOAS = '1';
      }
      expect(await gravado()).toBe(antesDisso);
    });

    it('no servidor da loja as rotas não existem', async () => {
      process.env.EDGE_MODE = 'true';
      const daLoja = await subir();
      try {
        for (const rota of ROTAS) expect([rota, (await pedir(c.presidente, rota, { vai: c.gente.bruno }, daLoja)).status]).toEqual([rota, 404]);
      } finally {
        delete process.env.EDGE_MODE;
        await daLoja.close();
      }
    });

    it('o menu da gerência segue o ajuste do presidente, e a loja escolhida em cima recorta a lista dele', async () => {
      const menu = async (u: AuthUser) => (await pedir(u, 'GET /disponivel')).corpo.disponivel;
      // O item do menu sai da resposta que ele já lê. Quem não tem o item não recebe nem a chave.
      const chaves = async () =>
        Promise.all([c.presidente, c.gerente, { ...c.gerente, categoria: 'supervisao' }].map(async (u) => (await new ModuloService(banco.db, semTrilha).meus(u as AuthUser)).prazos_pessoas));
      expect([await menu(c.presidente), await menu(c.gerente)]).toEqual([true, true]);
      expect(await chaves()).toEqual([true, true, undefined]);
      const { versao } = (await pedir(c.presidente, 'GET /ajustes')).corpo;
      expect((await pedir(c.presidente, 'POST /ajustes', { corpo: { versao, gerenciaVe: false } })).status).toBe(200);
      expect([await menu(c.presidente), await menu(c.gerente)]).toEqual([true, false]);
      expect(await chaves()).toEqual([true, undefined, undefined]);
      process.env.PRAZOS_DAS_PESSOAS = '';
      try {
        const desligada = await new ModuloService(banco.db, semTrilha).meus(c.presidente);
        expect(Object.keys(desligada)).not.toContain('prazos_pessoas');
      } finally {
        process.env.PRAZOS_DAS_PESSOAS = '1';
      }
      expect(await pedir(c.gerente, 'GET /')).toMatchObject({ status: 403, corpo: { code: 'SO_PRESIDENTE' } });

      const quantas = async (loja?: string) => (await pedir(c.presidente, 'GET /', { loja })).corpo.contagem.todos;
      expect([await quantas(), await quantas(banco.norte.id)]).toEqual([15, 6]);
    });

    it('o presidente passa por todas: só a tela velha é recusada, com o estado de agora', async () => {
      await antesDaVolta();
      const ditas = await umaVolta(c.presidente);
      expect(recusadas(ditas)).toEqual([
        ['POST /prazos/:id/anotar', 409, 'PRAZO_MUDOU'], ['POST /ferias/:pessoa/combinar', 409, 'FERIAS_MUDARAM'], ['POST /licenca-pai/:pessoa', 409, 'LICENCA_MUDOU'],
      ]);
      expect(ditas.filter((d) => d.status === 409).map((d) => Object.keys(d.corpo.details))).toEqual([['gaveta'], ['ferias'], ['pessoa']]);
      expect([...new Set(ditas.map((d) => d.rota))].sort()).toEqual([...ROTAS].sort());

      // Os textos da área: português simples, sem travessão, sem saúde e sem dizer quem deve sair.
      const frases = (v: any): string[] => (typeof v === 'string' ? (v.includes(' ') ? [v] : []) : v && typeof v === 'object' ? Object.values(v).flatMap(frases) : []);
      const todas = [...new Set(ditas.filter((d) => typeof d.corpo !== 'string').flatMap((d) => frases(d.corpo)))];
      expect(todas.length).toBeGreaterThan(300);
      expect(todas.filter((t) => /[—–]|undefined|null|NaN|\[object|\bcolaborador_|\d{4}-\d{2}-\d{2}/.test(t))).toEqual([]);
      // O motivo só aparece na regra da soma dos afastamentos e onde a tela diz que não pergunta nem guarda.
      expect(todas.filter((t) => /gr[aá]vid|gesta|doen[çc]|doente|defici|motivo|\bcid\b|laudo/i.test(t))).toEqual([
        'Se voltar a se afastar pelo mesmo motivo até sexta, 08/01/2027, do 16º dia em diante é com a Previdência.', 'É o mesmo motivo?',
        'O Regem não sabe, e não guarda. Só o mesmo motivo se soma. A contabilidade confirma com o atestado que ela recebeu.', 'Só a data. Não escreva o motivo: o Regem não pergunta e não guarda.',
      ]);
      expect(todas.filter((t) => /dev(e|eria) (sair|ser deslig|ser demit)|melhor (deslig|demit)|recomend|suger|compar\w* (com )?(as|outras|duas) pessoas/i.test(t))).toEqual([]);
    });

    it('a gerência passa pelas mesmas portas e não recebe valor nenhum, nem na recusa; da outra loja e da proteção, nem o nome', async () => {
      await antesDaVolta();
      const { versao } = (await pedir(c.presidente, 'GET /antes-de-desligar/:pessoa', { vai: c.gente.bruno })).corpo.protecao;
      expect((await pedir(c.presidente, 'POST /protecao/:pessoa', { vai: c.gente.bruno, corpo: { ate: '2027-06-17', versao, pedido: randomUUID() } })).status).toBe(200);

      const ditas = await umaVolta(c.gerente);
      expect([...new Set(ditas.map((d) => d.rota))].sort()).toEqual([...ROTAS].sort());
      const doPresidente = ditas.filter((d) => SO_DO_PRESIDENTE.includes(d.rota));
      expect(doPresidente.filter((d) => d.status !== 403)).toEqual([]);
      expect(recusadas(ditas.filter((d) => !SO_DO_PRESIDENTE.includes(d.rota)))).toEqual([
        ['GET /prazos/:id', 404, 'PRAZO_NAO_ENCONTRADO'], ['GET /prazos/:id', 404, 'PRAZO_NAO_ENCONTRADO'], ['POST /prazos/:id/anotar', 409, 'PRAZO_MUDOU'],
        ['GET /prazos/:id/papel', 409, 'SEM_PAPEL'], ['POST /ferias/:pessoa/combinar', 409, 'FERIAS_MUDARAM'], ['POST /licenca-pai/:pessoa', 409, 'LICENCA_MUDOU'],
        ['POST /dados', 403, 'SO_PRESIDENTE'],
      ]);
      for (const d of ditas) {
        const texto = semSorteio(d.corpo);
        expect([d.rota, texto.match(VALORES), texto.match(/.{0,40}(Loja Norte|Davi|Fábio|Gustavo|João Teles|2027-06-17|17\/06\/2027|230000|Rita).{0,20}/)]).toEqual([d.rota, null, null]);
      }
    });

    it('o campo que ninguém espera é recusado pela porta, e nada é gravado', async () => {
      const id = { vai: idDa(c, 'afasta_fabio') };
      const { versao } = (await pedir(c.presidente, 'GET /prazos/:id', id)).corpo;
      const antesDisso = await gravado();
      const ruim = await pedir(c.presidente, 'POST /prazos/:id/anotar', { ...id, corpo: { acao: 'ja_avisei', versao, pedido: randomUUID(), motivo: 'x' } });
      expect(ruim).toMatchObject({ status: 400, corpo: { code: 'CORPO_INVALIDO', message: expect.stringContaining('motivo') } });
      expect(await pedir(c.presidente, 'GET /', { consulta: { ordem: 'nome' } })).toMatchObject({ status: 400, corpo: { code: 'CORPO_INVALIDO' } });
      expect(await pedir(c.presidente, 'POST /dados/planilha/previa', { corpo: envio({ motivo: 'x' }, PLANILHA, 'relacao.xlsx') })).toMatchObject({ status: 400, corpo: { code: 'CORPO_INVALIDO' } });
      expect(await gravado()).toBe(antesDisso);
    });

    it('os arquivos: o nome com acento sobe e desce inteiro, e o grande demais diz o que fazer', async () => {
      const igor = { vai: idDa(c, 'rescisao_igor') };
      const { versao } = (await pedir(c.presidente, 'GET /prazos/:id', igor)).corpo;
      const pago = await pedir(c.presidente, 'POST /prazos/:id/pagamento', { ...igor, corpo: envio({ dia: HOJE, versao, pedido: randomUUID() }, PDF, 'Pix da rescisão.pdf') });
      expect(pago).toMatchObject({ status: 200, corpo: { gaveta: { comComprovante: true } } });
      const r = await chamar(c.presidente, 'GET /prazos/:id/comprovante', igor);
      expect(Buffer.from(await r.arrayBuffer()).equals(PDF)).toBe(true);
      expect(['content-type', 'content-disposition', 'x-content-type-options', 'cache-control'].map((k) => r.headers.get(k))).toEqual([
        'application/pdf', `attachment; filename="Pix da rescis_o.pdf"; filename*=UTF-8''Pix%20da%20rescis%C3%A3o.pdf`, 'nosniff', 'no-store',
      ]);

      const grande = await pedir(c.presidente, 'POST /dados/planilha/previa', { corpo: envio({}, Buffer.alloc(2 * 1024 * 1024 + 1), 'relacao.xlsx') });
      expect(grande).toMatchObject({ status: 413, corpo: { code: 'PLANILHA_GRANDE', message: expect.stringMatching(/^A planilha passa de 2 MB\./) } });
      const demais = await pedir(c.presidente, 'POST /prazos/:id/pagamento', { ...igor, corpo: envio({ dia: HOJE, versao, pedido: randomUUID() }, Buffer.alloc(10 * 1024 * 1024 + 1), 'foto.jpg') });
      expect(demais.status).toBe(413);
    });

    it('cada tela do roteiro recebe o que a porta devolve de verdade', async () => {
      await gravarRespostas(banco, { pedir, envio, idDa, apelidoDe }, { hoje: HOJE, pin: PIN, pdf: PDF });
    });
  });

  // ───────────────────────────── a convenção, lida ─────────────────────────────

  describe('a convenção que vale para as contas', () => {
    let c: Cenario;
    beforeEach(async () => {
      c = await banco.equipeDoPrototipo();
    });
    const ler = async (comValores = true) => lerConvencoes(banco.db, { tenantId: T, comValores }, await lerLojas(banco.db, T, MEIO_DIA));
    const conferir = async (id: string) => q(`update prazo_pessoa_convencao set conferida_em = now(), conferida_resumo = $2 where id = $1`, [id, (await ler()).find((x) => x.id === id)!.resumo]);
    const temAData = async () => (await new PrazosPessoasService(banco.db).lista(c.presidente, null, {})).linhas.filter((l) => l.tipo === 'base').map((l) => l.data?.dia ?? null);
    const papel = (nome: string, extra: object = {}) =>
      banco.novo('vencimento_papel', { tenant_id: T, unidade_id: banco.centro.id, tipo: 'convencao', categoria: 'contrato_seguro', quem_abre: 'presidente', nome, ...extra });
    const campo = (chave: string, partes: object, clausula: string) => ({ chave, rotulo: chave, partes, texto: 'do papel', pagina: 3, clausula, onde: `Cláusula ${clausula}, página 3`, trecho: 'o trecho', duasVezes: true, origem: 'papel', noArquivo: true });
    const ficha = (papelId: string, campos: object[], extra: object = {}) =>
      banco.novo('vencimento_ficha', { papel_id: papelId, tenant_id: T, familia: 'convencao', versao: 1, campos: JSON.stringify(campos), ...extra });

    it('mudou uma cláusula depois da conferência: a data-base e a multa saem das contas até alguém conferir de novo', async () => {
      expect(await temAData()).toEqual(['2027-03-01']);
      const [antesDe] = await ler();
      expect([antesDe.conferida?.nome, antesDe.mudouDepois, antesDe.valores.multa, antesDe.lojas.length]).toEqual(['Paula Presidente', false, 45000, 2]);
      await q(`update prazo_pessoa_convencao set itens = jsonb_set(itens, '{4,partes,valor}', '500') where id = $1`, [c.convencao]);
      expect(await temAData()).toEqual([]);
      const [mudou] = await ler();
      expect([mudou.conferida, mudou.mudouDepois]).toEqual([null, true]);
      await conferir(c.convencao);
      expect([await temAData(), (await ler())[0].valores.multa]).toEqual([['2027-03-01'], 50000]);
    });

    it('a cláusula do papel vence a digitada, o aditivo vence o papel, e tudo continua com o leitor desligado', async () => {
      delete process.env.LEITOR_DE_PAPEIS;
      const principal = await papel('Convenção 2026/2028');
      const aditivo = await papel('Aditivo de 2027');
      await ficha(principal, [campo('vig', { inicio: '2026-03-01', fim: '2028-02-29', dataBaseDia: 1, dataBaseMes: 5 }, '1ª'), campo('multa', { valor: 500, por: 'trabalhador' }, '40ª')]);
      await ficha(aditivo, [campo('multa', { valor: 600, por: 'trabalhador' }, '2ª')], { aditivo_de: principal });
      await q(`update prazo_pessoa_convencao set papel_id = $2 where id = $1`, [c.convencao, principal]);
      const [lida] = await ler();
      expect(lida.papel).toEqual({ id: principal, nome: 'Convenção 2026/2028', temArquivo: false, pdf: false, lido: true, maisNovo: null });
      expect([lida.valores.dataBase, lida.valores.multa, lida.valores.homologaDepoisDe, lida.mudouDepois]).toEqual([{ dia: 1, mes: 5 }, 60000, 1, true]);
      // O papel suspeito não vale, e o apagado também não: volta o que foi digitado.
      await q(`update vencimento_ficha set suspeito = true where papel_id = $1`, [aditivo]);
      expect((await ler())[0].valores.multa).toBe(50000);
      await q(`update vencimento_papel set apagado_em = now() where id = $1`, [principal]);
      const [semPapel] = await ler();
      expect([semPapel.papel, semPapel.valores.multa, semPapel.mudouDepois]).toEqual([null, 45000, false]);
    });

    it('chegou outra no lugar: a tela fica sabendo qual é', async () => {
      const velha = await papel('Convenção 2026/2028');
      const nova = await papel('Convenção 2028/2030', { substitui_id: velha });
      await q(`update prazo_pessoa_convencao set papel_id = $2 where id = $1`, [c.convencao, velha]);
      expect((await ler())[0].papel).toMatchObject({ id: velha, lido: false, maisNovo: { id: nova, nome: 'Convenção 2028/2030' } });
    });

    it('a gerência não recebe piso, multa nem nada em reais; e uma loja só segue a dela', async () => {
      const [dela] = await ler(false);
      expect(semSorteio(dela)).not.toMatch(VALORES);
      expect(dela.itens.map((i) => i.chave)).not.toContain('piso_garcom');
      expect(dela.digitados).toEqual([]);
      const lojas = await lerLojas(banco.db, T, MEIO_DIA);
      const todas = await ler();
      expect(convencaoDaLoja(todas, banco.norte.id, lojas)?.id).toBe(c.convencao);
      // Sem loja: só quando todas seguem a mesma.
      expect(convencaoDaLoja(todas, null, lojas)?.id).toBe(c.convencao);
      await q(`delete from prazo_pessoa_convencao_loja where unidade_id = $1`, [banco.norte.id]);
      const so = await ler();
      expect([convencaoDaLoja(so, banco.norte.id, lojas), convencaoDaLoja(so, null, lojas)]).toEqual([null, null]);
      expect(convencaoDaLoja(so, banco.centro.id, lojas)?.id).toBe(c.convencao);
    });
  });
});

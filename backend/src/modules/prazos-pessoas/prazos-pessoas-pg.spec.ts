import { randomUUID } from 'node:crypto';
import { DE_FABRICA } from './ajustes';
import { BancoDosPrazos, SCHEMA, SO_O_RELOGIO, URL_PG } from './banco-dos-prazos.teste-spec';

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
  let centro: string;

  beforeAll(async () => {
    for (const k of ['EDGE_MODE', 'PRAZOS_DAS_PESSOAS']) antes[k] = process.env[k];
    delete process.env.EDGE_MODE;
    process.env.PRAZOS_DAS_PESSOAS = '1';
    await banco.montar();
    centro = await banco.loja(T, 'Loja Centro');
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
      const maria = await banco.pessoa(T, 'Maria Souza', centro);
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
      const ana = await banco.pessoa(T, 'Ana Moura', centro);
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
      expect(T2).not.toBe(T);
    });
  });
});

import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { comEmpresaNoBanco } from '../../db/pool-com-empresa';
import { FOTO, HOJE, LojaDeTeste, abrirALoja, insere } from './a-loja-de-teste.teste-spec';
import { LUGARES, LUGARES_DA_PLACA, lugarIntimo } from './cameras.regras';
import { PASTA_DAS_MIGRATIONS } from './colunas-das-migrations.teste-spec';
import { O_QUE_HOUVE } from './vazamento.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS TABELAS DAS CÂMERAS E DO CASO DE VAZAMENTO (mig 634) no banco de verdade: o que ele recusa por conta própria, mesmo que um código futuro
// esqueça de conferir. O registro do caso não muda nem se apaga; só some com a empresa inteira.

const MIGRATION = readFileSync(join(PASTA_DAS_MIGRATIONS, '634_cameras_e_vazamento.sql'), 'utf8');
const AS_NOVE = ['dados_anexo', 'dados_camera', 'dados_camera_loja', 'dados_camera_placa', 'dados_camera_quem', 'dados_caso', 'dados_caso_envio', 'dados_caso_evento', 'dados_folha_conferida'];

export function provaDasTabelas(url: () => string): void {
  describe('as tabelas das câmeras e do caso (mig 634)', () => {
    let l: LojaDeTeste;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());

    const caso = (v: Record<string, unknown> = {}, tenantId = l.T) =>
      insere(l.pool, 'dados_caso', { tenant_id: tenantId, numero: randomInt(1, 2_000_000_000), o_que: 'whatsapp', soube_em: HOJE, soube_dia: '2027-05-19', ...v });
    const evento = (casoId: string, tenantId = l.T) => insere(l.pool, 'dados_caso_evento', { tenant_id: tenantId, caso_id: casoId, tipo: 'abriu' });
    const envio = (casoId: string, situacao: string, para = 'dms', tenantId = l.T) =>
      insere(l.pool, 'dados_caso_envio', { tenant_id: tenantId, caso_id: casoId, para, por_onde: 'email', texto: 'o texto', situacao });
    const anexo = (de: Record<string, unknown>, tipo: string, tenantId = l.T) =>
      insere(l.pool, 'dados_anexo', { tenant_id: tenantId, ...de, tipo, conteudo: FOTO, mime: 'image/png', bytes: FOTO.length, sha256: randomUUID() });

    it('rodar o arquivo de novo não muda nada nem reclama', async () => {
      const antes = await l.q(`select numero from dados_caso where tenant_id = $1`, [l.T]);
      const c = await l.pool.connect();
      try {
        await c.query('begin');
        await c.query(MIGRATION);
        await c.query('commit');
      } finally {
        c.release();
      }
      expect(await l.q(`select numero from dados_caso where tenant_id = $1`, [l.T])).toEqual(antes);
      const comBarreira = await l.q(`select distinct tablename::text as t from pg_policies where schemaname = 'public' and tablename = any($1) order by 1`, [AS_NOVE]);
      expect(comBarreira.map((x) => x.t)).toEqual(AS_NOVE);
    });

    it('câmera em banheiro, vestiário ou provador não entra nem direto no banco; a que pega a porta entra', async () => {
      const camera = (v: Record<string, unknown>) => insere(l.pool, 'dados_camera', { tenant_id: l.T, unidade_id: l.CENTRO, lugar: 'outro', ...v });
      for (const nome of ['Banheiro', 'BANHEIRO dos clientes', 'Vestiário', 'VESTIÁRIO', 'vestiario da equipe', 'Provador 2', 'Lavabo']) {
        await expect(camera({ nome })).rejects.toThrow('ck_dados_camera_onde_nunca');
        expect(lugarIntimo(nome)).not.toBeNull();
      }
      await expect(camera({ nome: null })).rejects.toThrow('ck_dados_camera_outro');
      await expect(camera({ nome: 'Salão de cima' })).resolves.toMatchObject({ pega_porta: false });
      await expect(camera({ lugar: 'corredor', nome: null, mostra: 'Pega a porta do vestiário', pega_porta: true })).resolves.toMatchObject({ pega_porta: true });
    });

    it('o banco conhece os mesmos lugares e os mesmos casos que o código', async () => {
      const lista = async (tabela: string, coluna: string) => {
        const [r] = await l.q(
          `select pg_get_constraintdef(c.oid) as d from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
            where c.conrelid = $1::regclass and c.contype = 'c' and a.attname = $2 and array_length(c.conkey, 1) = 1`,
          [tabela, coluna],
        );
        return [...String(r.d).matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]);
      };
      expect(await lista('dados_camera', 'lugar')).toEqual([...LUGARES]);
      expect(await lista('dados_camera_placa', 'lugar')).toEqual([...LUGARES_DA_PLACA]);
      expect(await lista('dados_caso', 'o_que')).toEqual([...O_QUE_HOUVE]);
    });

    it('a mesma pessoa entra uma vez só na lista de quem vê, e pode voltar depois de sair', async () => {
      const quem = (v: Record<string, unknown> = {}) => insere(l.pool, 'dados_camera_quem', { tenant_id: l.T, unidade_id: l.CENTRO, papel: 'equipe', colaborador_id: l.marina.colaboradorId, ...v });
      const p = await quem();
      await expect(quem()).rejects.toThrow('uq_dados_camera_quem_pessoa');
      await expect(quem({ unidade_id: l.NORTE })).resolves.toBeTruthy();
      await l.q(`update dados_camera_quem set saiu_em = now() where id = $1`, [p.id]);
      await expect(quem()).resolves.toBeTruthy();
      await expect(quem({ colaborador_id: null })).rejects.toThrow('ck_dados_camera_quem_equipe');
      await expect(quem({ papel: 'instalou' })).rejects.toThrow('ck_dados_camera_quem_equipe');
    });

    it('o registro do caso não muda nem se apaga: nem o caso, nem o que aconteceu, nem o que foi mandado, nem a prova', async () => {
      const c = await caso();
      const e = await evento(c.id);
      const m = await envio(c.id, 'mandado');
      const a = await anexo({ caso_id: c.id }, 'boletim');
      await expect(l.q(`update dados_caso_evento set detalhe = '{"x":1}' where id = $1`, [e.id])).rejects.toThrow('o histórico não muda depois de gravado');
      for (const [tabela, id] of [['dados_caso_evento', e.id], ['dados_caso_envio', m.id], ['dados_anexo', a.id], ['dados_caso', c.id]]) {
        await expect(l.q(`delete from ${tabela} where id = $1`, [id])).rejects.toThrow('o registro do caso fica guardado por 5 anos');
      }
      // A foto da câmera se troca: a nova entra no lugar da antiga.
      const camera = await insere(l.pool, 'dados_camera', { tenant_id: l.T, unidade_id: l.CENTRO, lugar: 'caixa' });
      const f = await anexo({ camera_id: camera.id }, 'camera');
      await expect(anexo({ camera_id: camera.id }, 'camera')).rejects.toThrow('uq_dados_anexo_camera');
      await expect(l.q(`delete from dados_anexo where id = $1 returning id`, [f.id])).resolves.toHaveLength(1);
      await expect(anexo({ camera_id: camera.id }, 'boletim')).rejects.toThrow('ck_dados_anexo_tipo');
      await expect(anexo({ camera_id: camera.id, caso_id: c.id }, 'camera')).rejects.toThrow('ck_dados_anexo_de_um_so');
    });

    it('a empresa que sai leva tudo junto, também o registro do caso', async () => {
      const [T, U] = [randomUUID(), randomUUID()];
      await l.q(`insert into empresa (id, nome) values ($1, 'Vai embora')`, [T]);
      await l.q(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja que fecha')`, [U, T]);
      const c = await caso({ unidade_id: U }, T);
      await evento(c.id, T);
      await envio(c.id, 'mandado', 'dms', T);
      await anexo({ caso_id: c.id }, 'boletim', T);
      const camera = await insere(l.pool, 'dados_camera', { tenant_id: T, unidade_id: U, lugar: 'caixa' });
      await anexo({ camera_id: camera.id }, 'camera', T);
      await insere(l.pool, 'dados_camera_loja', { tenant_id: T, unidade_id: U, tem_camera: true });
      await insere(l.pool, 'dados_folha_conferida', { tenant_id: T, dia: '2027-05-19' });
      await l.q(`delete from empresa where id = $1`, [T]);
      for (const tabela of AS_NOVE) expect(`${tabela}: ${(await l.q(`select 1 from ${tabela} where tenant_id = $1`, [T])).length}`).toBe(`${tabela}: 0`);
    });

    it('decidir não avisar pede o motivo, e não convive com um aviso dado; o número da ANPD só entra com ela avisada', async () => {
      const decidiu = { decisao: 'nao_avisar', decidido_dia: '2027-05-19', decidido_em: HOJE };
      await expect(caso(decidiu)).rejects.toThrow('ck_dados_caso_nao_avisar');
      await expect(caso({ ...decidiu, motivo: 'O aparelho estava apagado e com senha.', avisou_pessoas_dia: '2027-05-19' })).rejects.toThrow('ck_dados_caso_nao_avisar');
      await expect(caso({ ...decidiu, motivo: 'O aparelho estava apagado e com senha.' })).resolves.toBeTruthy();
      await expect(caso({ avisou_pessoas_dia: '2027-05-19' })).rejects.toThrow('ck_dados_caso_avisou');
      await expect(caso({ ...decidiu, decisao: 'avisar', anpd_numero: '2027.001' })).rejects.toThrow('ck_dados_caso_anpd');
      await expect(caso({ o_que: 'aparelho' })).rejects.toThrow('ck_dados_caso_aparelho');
      await expect(caso({ foi_em: new Date(HOJE.getTime() + 60_000) })).rejects.toThrow('ck_dados_caso_ordem');
      const chave = randomUUID();
      await caso({ chave });
      await expect(caso({ chave })).rejects.toThrow('uq_dados_caso_chave');
    });

    it('um envio por vez para cada destino: o segundo toque não manda de novo', async () => {
      const c = await caso();
      const primeiro = await envio(c.id, 'mandando');
      await expect(envio(c.id, 'mandando')).rejects.toThrow('uq_dados_caso_envio_mandando');
      await expect(envio(c.id, 'mandando', 'advogado')).resolves.toBeTruthy();
      await l.q(`update dados_caso_envio set situacao = 'nao_saiu', resolvido_em = now() where id = $1`, [primeiro.id]);
      await expect(envio(c.id, 'mandando')).resolves.toBeTruthy();
    });

    it('a empresa vizinha não vê nenhuma linha, com a separação ligada no banco', async () => {
      const c = await caso();
      await evento(c.id);
      const ver = (empresa: string) => comEmpresaNoBanco(empresa, async () => (await l.comBarreira.db.execute(`select count(*)::int as n from dados_caso where id = '${c.id}'`)).rows[0].n);
      expect([await ver(l.T), await ver(l.OUTRA)]).toEqual([1, 0]);
    });
  });
}

import { randomUUID } from 'node:crypto';
import { ConflictException, ValidationPipe } from '@nestjs/common';
import { getMetadataStorage } from 'class-validator';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { EquipamentoService } from './equipamento.service';
import { CreateEquipamentoDto } from './dto/create-equipamento.dto';
import { CAMPOS_DA_INTENCAO, intencaoDoCadastro, lerChaveDoCadastro } from './cadastro-com-chave';

/* eslint-disable @typescript-eslint/no-explicit-any */

// EDGE-R1-130 (auditoria do Edge, PDF 345cb252, 07/12/2026; V149) — repetir um cadastro depois de perder a resposta criava dois
// terminais ativos. O cenário do auditor: o formulário cadastra um terminal de ponto; a 1ª resposta se perde DEPOIS da gravação
// (o formulário mostra erro e libera "Cadastrar equipamento"); a pessoa reenvia os mesmos valores → antes, uma confirmação ao todo
// e DUAS linhas ativas com ids diferentes. Agora a tela manda a chave da tentativa e o reenvio devolve o mesmo equipamento (com o
// token, que só aparece no cadastro). O corpo passa pelo MESMO `ValidationPipe` da API (V100: `whitelist` descartava a chave).
// Postgres real, com a auditoria de verdade (a intenção vai na trilha, na mesma transação do cadastro).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('cadastro-com-chave-pg.spec: sem TEST_PG_URL — PULADO');

jest.setTimeout(60_000);

const pipe = new ValidationPipe({ whitelist: true, transform: true });
/** O corpo como a API o entrega ao serviço (o pipe global do `main.ts`). */
const peloPipe = (corpo: Record<string, unknown>) =>
  pipe.transform(corpo, { type: 'body', metatype: CreateEquipamentoDto }) as Promise<CreateEquipamentoDto>;

describe('EDGE-R1-130 — a intenção do cadastro (sem banco)', () => {
  it('a intenção leva TODOS os campos do DTO menos a chave (campo novo no DTO entra na comparação)', () => {
    const doDto = [
      ...new Set(getMetadataStorage().getTargetValidationMetadatas(CreateEquipamentoDto, '', true, false).map((m) => m.propertyName)),
    ]
      .filter((p) => p !== 'chave')
      .sort();
    expect([...CAMPOS_DA_INTENCAO].sort()).toEqual(doDto);
  });

  it('normaliza a forma (pontas, vazio = ausente, id sem maiúsculas, setores em ordem) e separa o que muda', () => {
    const A = '6f1c2d3e-0000-4000-8000-00000000000a';
    const base = intencaoDoCadastro({ tipo: 'impressora', nome: 'Cozinha', unidadeId: A, setoresAtendidos: ['b', 'a'] });
    expect(intencaoDoCadastro({ tipo: 'impressora', nome: ' Cozinha ', unidadeId: A.toUpperCase(), setoresAtendidos: ['A', 'B'], host: '' })).toBe(base);
    expect(intencaoDoCadastro({ tipo: 'impressora', nome: 'Cozinha 2', unidadeId: A, setoresAtendidos: ['a', 'b'] })).not.toBe(base);
    expect(intencaoDoCadastro({ tipo: 'impressora', nome: 'Cozinha', unidadeId: null, setoresAtendidos: ['a', 'b'] })).not.toBe(base);
    expect(intencaoDoCadastro({ tipo: 'impressora', nome: 'Cozinha', unidadeId: A, setoresAtendidos: ['a', 'b'], largura: 58 })).not.toBe(base);
  });

  it('a chave: ausente = sem chave; fora do formato = 400', () => {
    expect(lerChaveDoCadastro(undefined)).toBeNull();
    expect(lerChaveDoCadastro('')).toBeNull();
    expect(lerChaveDoCadastro('0f9e8d7c-1111-4222-8333-444455556666')).toBe('0f9e8d7c-1111-4222-8333-444455556666');
    expect(() => lerChaveDoCadastro('curta')).toThrow(/fora do formato/);
    expect(() => lerChaveDoCadastro('com espaço no meio')).toThrow(/fora do formato/);
  });

  it('V100: a chave sobrevive ao pipe da API (`whitelist`) e a fora do formato é recusada nele', async () => {
    const dto: any = await peloPipe({ tipo: 'terminal_ponto', nome: 'Ponto', chave: '0f9e8d7c-1111-4222-8333-444455556666' });
    expect(dto.chave).toBe('0f9e8d7c-1111-4222-8333-444455556666');
    await expect(peloPipe({ tipo: 'terminal_ponto', nome: 'Ponto', chave: 'x y' })).rejects.toThrow();
  });
});

descrever('EDGE-R1-130 — repetir o cadastro depois de perder a resposta (Postgres)', () => {
  let pool: Pool;
  let svc: EquipamentoService;
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const T = randomUUID();
  const A = randomUUID();
  const B = randomUUID();
  const ATOR = randomUUID();
  const modoAntes = process.env.EDGE_MODE;

  /** O que a tela manda ao cadastrar o terminal de ponto (o formulário real: `equipamento-form.tsx`). */
  const corpoDoPonto = (chave: string, nome = 'Ponto da entrada', unidadeId = A) => ({ tipo: 'terminal_ponto', nome, unidadeId, chave });
  const cadastrar = async (corpo: Record<string, unknown>, ator = ATOR) => svc.criar(T, ator, 'gerente', await peloPipe(corpo));
  const linhasAtivas = (nome: string) =>
    q(`select id from equipamento where tenant_id = $1 and nome = $2 and ativo order by created_at`, [T, nome]);
  const conflito = (p: Promise<unknown>) =>
    p.then(
      () => 'aceitou',
      (e) => (e instanceof ConflictException ? { status: 409, ...(e.getResponse() as any) } : `outro erro: ${e?.message ?? e}`),
    );

  beforeAll(async () => {
    process.env.EDGE_MODE = 'false';
    pool = new Pool({ connectionString: URL_PG });
    const db: any = drizzle(pool, { schema });
    svc = new EquipamentoService(db, new AuditoriaService(db));
    await q(`insert into empresa (id, nome) values ($1, 'teste EDGE-R1-130')`, [T]);
    await q(`insert into unidade (id, tenant_id, nome) values ($1, $2, 'Loja A'), ($3, $2, 'Loja B')`, [A, T, B]);
  });
  afterAll(async () => {
    if (modoAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = modoAntes;
    if (!pool) return;
    await q('delete from equipamento where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from unidade where tenant_id = $1', [T]).catch(() => undefined);
    await q('delete from empresa where id = $1', [T]).catch(() => undefined);
    await pool.end();
  });

  it('o cenário do auditor: a 1ª resposta se perde depois da gravação, o reenvio dos mesmos valores — UMA linha, o mesmo token', async () => {
    const chave = randomUUID();
    const primeira: any = await cadastrar(corpoDoPonto(chave)); // gravou; a resposta "se perdeu" no caminho
    const reenvio: any = await cadastrar(corpoDoPonto(chave)); // o formulário liberou o botão e a pessoa mandou de novo
    expect(await linhasAtivas('Ponto da entrada')).toHaveLength(1); // antes: 2 linhas ativas com ids diferentes
    expect(reenvio.id).toBe(primeira.id);
    expect(reenvio.token).toBe(primeira.token); // o token só aparece no cadastro: a repetição devolve o da 1ª
    expect(reenvio.repetida).toBe(true);
    expect(primeira.repetida).toBeUndefined();
    // A trilha do cadastro é uma só, com a intenção gravada.
    const trilha = await q(
      `select detalhe from audit_log where tenant_id = $1 and acao = 'cadastrou_equipamento' and entidade_id = $2`,
      [T, primeira.id],
    );
    expect(trilha).toHaveLength(1);
    expect(trilha[0].detalhe.intencao).toMatch(/^[0-9a-f]{64}$/);
  });

  it('sem a perda: uma confirmação = uma linha; dois cadastros de verdade com o MESMO nome (duas chaves) são dois equipamentos', async () => {
    const um: any = await cadastrar(corpoDoPonto(randomUUID(), 'Caixa do balcão'));
    const outro: any = await cadastrar(corpoDoPonto(randomUUID(), 'Caixa do balcão'));
    expect(um.id).not.toBe(outro.id);
    expect(um.token).not.toBe(outro.token);
    expect(await linhasAtivas('Caixa do balcão')).toHaveLength(2);
  });

  it('a mesma chave com OUTRO pedido (outra loja, outro nome) → 409 com o gravado, sem o token e sem segunda linha', async () => {
    const chave = randomUUID();
    const gravado: any = await cadastrar(corpoDoPonto(chave, 'Ponto do salão'));
    const r: any = await conflito(cadastrar(corpoDoPonto(chave, 'Ponto do salão', B)));
    expect(r.status).toBe(409);
    expect(r.code).toBe('EQUIPAMENTO_JA_CADASTRADO');
    expect(r.details.equipamento.id).toBe(gravado.id);
    expect(r.details.equipamento.token).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain(gravado.token);
    expect(await linhasAtivas('Ponto do salão')).toHaveLength(1);
  });

  it('a chave é de QUEM cadastra: a mesma chave por outra pessoa é outra tentativa (nunca o token do cadastro de outro)', async () => {
    const chave = randomUUID();
    const meu: any = await cadastrar(corpoDoPonto(chave, 'Ponto da cozinha'));
    const deOutro: any = await cadastrar(corpoDoPonto(chave, 'Ponto da cozinha'), randomUUID());
    expect(deOutro.id).not.toBe(meu.id);
    expect(deOutro.token).not.toBe(meu.token);
    expect(deOutro.repetida).toBeUndefined();
  });

  it('revogado depois do cadastro: o reenvio dá 409 próprio — nunca o revogado como criado, nem um segundo calado', async () => {
    const chave = randomUUID();
    const gravado: any = await cadastrar(corpoDoPonto(chave, 'Ponto antigo'));
    await svc.revogar(T, gravado.id, ATOR, 'gerente');
    const r: any = await conflito(cadastrar(corpoDoPonto(chave, 'Ponto antigo')));
    expect(r.code).toBe('EQUIPAMENTO_REVOGADO');
    expect(JSON.stringify(r)).not.toContain(gravado.token);
    expect(await q(`select count(*)::int as n from equipamento where tenant_id = $1 and nome = 'Ponto antigo'`, [T])).toEqual([{ n: 1 }]);
  });

  it('duas tentativas JUNTAS com a mesma chave (o clique repetido): uma linha, as duas respostas com o mesmo equipamento', async () => {
    const chave = randomUUID();
    const [x, y]: any[] = await Promise.all([cadastrar(corpoDoPonto(chave, 'Ponto do estoque')), cadastrar(corpoDoPonto(chave, 'Ponto do estoque'))]);
    expect(x.id).toBe(y.id);
    expect(x.token).toBe(y.token);
    expect([x.repetida, y.repetida].filter(Boolean)).toHaveLength(1);
    expect(await linhasAtivas('Ponto do estoque')).toHaveLength(1);
  });

  it('sem chave (cliente antigo): como sempre — cada envio é um cadastro', async () => {
    await cadastrar({ tipo: 'terminal_ponto', nome: 'Ponto sem chave', unidadeId: A });
    await cadastrar({ tipo: 'terminal_ponto', nome: 'Ponto sem chave', unidadeId: A });
    expect(await linhasAtivas('Ponto sem chave')).toHaveLength(2);
  });
});

import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { ProducaoPedidoService } from '../producao-pedido/producao-pedido.service';
import { CATALOGO_PERMISSOES, perfilPadrao } from '../../auth/permissoes';
import { FinanceiroService } from './financeiro.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A SANGRIA PEDE SENHA quando o presidente liga a chave no perfil (decisão do dono, 23/10/2026), no servidor da loja e
// contra o Postgres:
//  • com a chave, só sai com a senha de quem libera (presidente, gerente ou supervisão); o comprovante e a auditoria dizem
//    quem liberou; a chave é lida do perfil ATUAL (ligar ou desligar vale na próxima sangria, sem novo login);
//  • sem a chave, como sempre (gestor, ou o caixa livre); o presidente nunca é travado;
//  • o comprovante do suprimento traz só valor, horário e quem fez; a resposta diz se o papel saiu.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('sangria-pede-senha.spec: sem TEST_PG_URL — PULADO');

describe('a chave "sangria pede senha" no catálogo de permissões', () => {
  it('existe no catálogo (é o interruptor em Acessos & perfis) e nasce desligada em todo nível, inclusive o presidente', () => {
    expect(CATALOGO_PERMISSOES.some((c) => c.chave === 'sangria_pede_senha' && c.tipo === 'bool')).toBe(true);
    for (const nivel of ['presidente', 'gerente', 'supervisao', 'execucao']) expect(perfilPadrao(nivel).permissoes.sangria_pede_senha).toBe(false);
  });
});

descrever('sangria que pede a senha de quem libera (Postgres real)', () => {
  jest.setTimeout(120_000);
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool, { schema }) as any;
  const auditado: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditado.push(e) } as any;
  const producao = new ProducaoPedidoService(db, auditoria, { emit: () => true } as any);
  const fin = new FinanceiroService(db, auditoria, producao);
  const edgeAntes = process.env.EDGE_MODE;
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const um = async (s: string, p: any[] = []) => (await q(s, p))[0].id as string;
  const semNbsp = (s: string) => String(s).replace(/ /g, ' ');

  beforeAll(() => {
    process.env.EDGE_MODE = 'true';
  });
  afterAll(async () => {
    if (edgeAntes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = edgeAntes;
    if (empresas.length) {
      for (const t of ['impressao_job', 'lancamento_caixa', 'caixa_sessao', 'entitlement', 'delivery_config', 'colaborador', 'perfil_acesso', 'funcao', 'equipamento', 'unidade'])
        await pool.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await pool.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await pool.end();
  }, 120_000);
  beforeEach(() => {
    auditado.length = 0;
  });

  async function loja() {
    const t = await um(`insert into empresa (nome) values ('teste sangria pede senha') returning id`);
    empresas.push(t);
    const u = await um(`insert into unidade (tenant_id, nome) values ($1,'Loja') returning id`, [t]);
    const imp = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, conexao, host, porta, faz_cupom)
       values ($1,$2,'impressora','Caixa balcão',$3,true,'rede','10.0.0.30',9100,true) returning id`,
      [t, u, 'tok-' + randomUUID()],
    );
    const pdv = await um(
      `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, impressora_padrao_id)
       values ($1,$2,'pdv','PDV 1',$3,true,$4) returning id`,
      [t, u, 'tok-' + randomUUID(), imp],
    );
    const perfil = await um(
      `insert into perfil_acesso (tenant_id, nome, nivel, login_web, permissoes) values ($1,'Caixa com senha','execucao',true,$2::jsonb) returning id`,
      [t, JSON.stringify({ pdv: true, sangria_pede_senha: true })],
    );
    const pessoa = async (nome: string, categoria: string, senha: string, perfilId: string | null = null) => {
      const f = await um(`insert into funcao (tenant_id, nome, categoria) values ($1,$2,$3) returning id`, [t, `Função ${nome}`, categoria]);
      return um(
        `insert into colaborador (tenant_id, nome, funcao_id, senha_hash, perfil_acesso_id) values ($1,$2,$3,$4,$5) returning id`,
        [t, nome, f, await bcrypt.hash(senha, 4), perfilId],
      );
    };
    const ana = await pessoa('Ana', 'execucao', 'ana-123', perfil); // a operadora do caixa, com a chave ligada
    await pessoa('Sara', 'supervisao', 'sara-123');
    const presidente = await pessoa('Paulo', 'presidente', 'paulo-123');
    await q(`insert into caixa_sessao (tenant_id, unidade_id, terminal_id, origem, status, valor_abertura, aberta_por_id, turno_numero) values ($1,$2,$3,'pdv','aberta',100,$4,1)`, [
      t, u, pdv, ana,
    ]);
    return { t, u, imp, pdv, perfil, ana, presidente, pessoa };
  }
  type Loja = Awaited<ReturnType<typeof loja>>;
  const sangria = (l: Loja, ator: string, perfil: string, extra: any = {}) =>
    fin.movimentarCaixa(l.t, ator, perfil, { tipo: 'sangria', valor: 50, descricao: 'cofre', terminalId: l.pdv, ...extra }) as Promise<any>;
  const comprovantes = async (l: Loja) =>
    (await q(`select conteudo from impressao_job where tenant_id = $1 and via = 'caixa' order by criado_em, id`, [l.t])).map((j: any) =>
      semNbsp(j.conteudo).split('\n'),
    );
  const sangrias = async (l: Loja) => Number((await q(`select count(*)::int as n from lancamento_caixa where tenant_id = $1 and categoria = 'sangria'`, [l.t]))[0].n);

  it('com a chave ligada: sem senha, ou com a de quem não libera, nada sai; com a da supervisão, sai — e o papel diz quem liberou', async () => {
    const l = await loja();
    await expect(sangria(l, l.ana, 'execucao')).rejects.toThrow('Informe a senha de autorização.');
    await expect(sangria(l, l.ana, 'execucao', { senhaAutorizacao: 'ana-123' })).rejects.toThrow(/Senha de gestor inválida/);
    expect(await sangrias(l)).toBe(0);

    const r = await sangria(l, l.ana, 'execucao', { senhaAutorizacao: 'sara-123' });
    expect(r).toMatchObject({ ok: true, comprovante: { enfileirados: 1, aviso: null } });
    expect(await sangrias(l)).toBe(1);
    const [papel] = await comprovantes(l);
    expect(papel).toEqual(expect.arrayContaining(['@CB SANGRIA', '@B Valor: R$ 50,00', 'Motivo: cofre', 'Operador: Ana', '@B Autorizado por: Sara']));
    expect(auditado).toEqual([
      expect.objectContaining({ acao: 'sangria', atorId: l.ana, detalhe: expect.objectContaining({ valor: 50, autorizadoPor: 'Sara' }) }),
    ]);
  });

  it('a chave é lida do perfil ATUAL; sem ela, como sempre (caixa livre ou gestor) e sem "Autorizado por"', async () => {
    const l = await loja();
    // Desligada no editor = gravada como `false` (não some do perfil): tem de valer como desligada.
    await q(`update perfil_acesso set permissoes = $2::jsonb where id = $1`, [l.perfil, JSON.stringify({ pdv: true, sangria_pede_senha: false })]);
    // Sem a chave e sem o caixa livre: a atendente não faz a sangria sozinha — pede a senha de quem libera (desde 23/12/2026;
    // antes a recusa "requer autorização de um gerente" não tinha onde pôr a senha).
    await expect(sangria(l, l.ana, 'execucao')).rejects.toThrow('Informe a senha de autorização.');
    expect(await sangrias(l)).toBe(0);
    await q(`insert into entitlement (tenant_id, modulo, ativo) values ($1,'pdv_caixa_livre',true)`, [l.t]);
    expect((await sangria(l, l.ana, 'execucao')).ok).toBe(true);
    expect((await comprovantes(l))[0].join('\n')).not.toContain('Autorizado por');
    // Ligar a chave de novo vale já na próxima sangria, mesmo com o caixa livre.
    await q(`update perfil_acesso set permissoes = $2::jsonb where id = $1`, [l.perfil, JSON.stringify({ pdv: true, sangria_pede_senha: true })]);
    await expect(sangria(l, l.ana, 'execucao')).rejects.toThrow('Informe a senha de autorização.');
  });

  // Pedido do dono (23/12/2026): "pedidos de sangria e suprimentos não tinha onde colocar a senha, feitos pelos perfis de
  // execução". Sem o caixa livre, o suprimento de quem não é gestor era recusado ("requer autorização de um gerente") e a tela
  // não tinha o campo: só um gestor logado lançava. Agora sai com a senha de quem libera, e o turno diz à tela que pede.
  it('sem o caixa livre: o suprimento do Execução pede a senha de quem libera e sai com a do gerente (quem liberou na auditoria)', async () => {
    const l = await loja();
    await l.pessoa('Gina', 'gerente', 'gina-123');
    await q(`update perfil_acesso set permissoes = $2::jsonb where id = $1`, [l.perfil, JSON.stringify({ pdv: true })]); // sem a chave da sangria
    const suprimento = (extra: any = {}) =>
      fin.movimentarCaixa(l.t, l.ana, 'execucao', { tipo: 'suprimento', valor: 30, descricao: 'troco', terminalId: l.pdv, ...extra }) as Promise<any>;
    const suprimentos = async () => Number((await q(`select count(*)::int as n from lancamento_caixa where tenant_id = $1 and categoria = 'suprimento'`, [l.t]))[0].n);

    // A tela sabe antes de confirmar: o turno de quem está no caixa diz que os dois pedem a senha.
    const turno: any = await fin.caixaAtual(l.t, 'pdv', l.pdv, false, { id: l.ana, perfil: 'execucao' });
    expect(turno.pedeSenha).toEqual({ sangria: true, suprimento: true });

    await expect(suprimento()).rejects.toThrow('Informe a senha de autorização.');
    await expect(suprimento({ senhaAutorizacao: 'ana-123' })).rejects.toThrow(/Senha de gestor inválida/); // a dela não libera
    expect(await suprimentos()).toBe(0);
    expect(auditado).toEqual([]);

    const r = await suprimento({ senhaAutorizacao: 'gina-123' });
    expect(r).toMatchObject({ ok: true, comprovante: { enfileirados: 1, aviso: null } });
    expect(await suprimentos()).toBe(1);
    expect(auditado).toEqual([
      expect.objectContaining({ acao: 'suprimento', atorId: l.ana, detalhe: expect.objectContaining({ valor: 30, autorizadoPor: 'Gina' }) }),
    ]);
    // O papel do suprimento continua como o dono pediu em 22/10/2026: só valor, horário e quem fez ("Autorizado por" desligado
    // no modelo do cupom — a loja liga em Impressão se quiser). Quem liberou fica na auditoria.
    const [papel] = await comprovantes(l);
    expect(papel).toEqual(expect.arrayContaining(['@CB SUPRIMENTO', '@B Valor: R$ 30,00', 'Operador: Ana']));
    expect(papel.join('\n')).not.toContain('Autorizado');

    // A supervisão também libera (a mesma régua da sangria — presidente, gerente ou supervisão).
    expect((await suprimento({ senhaAutorizacao: 'sara-123' })).ok).toBe(true);
    expect(await suprimentos()).toBe(2);
  });

  it('o turno diz à tela, por quem abre, se a sangria e o suprimento pedem a senha — a mesma regra da gravação', async () => {
    const l = await loja();
    const gerente = await l.pessoa('Gina', 'gerente', 'gina-123');
    const pede = async (id: string, perfil: string) => ((await fin.caixaAtual(l.t, 'pdv', l.pdv, false, { id, perfil })) as any).pedeSenha;
    // A Ana tem a chave da sangria; sem o caixa livre, os dois pedem.
    expect(await pede(l.ana, 'execucao')).toEqual({ sangria: true, suprimento: true });
    // O presidente nunca; o gerente só se o perfil dele tiver a chave da sangria (aqui não tem).
    expect(await pede(l.presidente, 'presidente')).toEqual({ sangria: false, suprimento: false });
    expect(await pede(gerente, 'gerente')).toEqual({ sangria: false, suprimento: false });
    // O técnico do suporte (`sup:<id>`, sem perfil de acesso) não quebra a leitura do turno (antes o id ia ao `uuid` e dava 500).
    expect(await pede('sup:' + randomUUID(), 'suporte')).toEqual({ sangria: false, suprimento: false });
    // Com o caixa livre: o suprimento não pede; a sangria segue a chave do perfil.
    await q(`insert into entitlement (tenant_id, modulo, ativo) values ($1,'pdv_caixa_livre',true)`, [l.t]);
    expect(await pede(l.ana, 'execucao')).toEqual({ sangria: true, suprimento: false });
    expect((await fin.movimentarCaixa(l.t, l.ana, 'execucao', { tipo: 'suprimento', valor: 5, terminalId: l.pdv })).ok).toBe(true);
    // Sem quem abre (chamada antiga), o turno não diz nada — a tela cai na regra do login.
    expect(((await fin.caixaAtual(l.t, 'pdv', l.pdv)) as any).pedeSenha).toBeNull();
    // Tipo que não é sangria nem suprimento: recusado antes de tudo (antes virava um suprimento calado).
    await expect(fin.movimentarCaixa(l.t, l.presidente, 'presidente', { tipo: 'retirada' as any, valor: 5, terminalId: l.pdv })).rejects.toThrow('Tipo de movimento inválido.');
  });

  it('o presidente nunca é travado pela chave; com o caixa livre o suprimento não pede senha e o papel traz só valor, horário e quem fez', async () => {
    const l = await loja();
    await q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [l.presidente, l.perfil]); // mesmo com a chave no perfil
    expect((await sangria(l, l.presidente, 'presidente')).ok).toBe(true);

    await q(`insert into entitlement (tenant_id, modulo, ativo) values ($1,'pdv_caixa_livre',true)`, [l.t]);
    await q(`delete from impressao_job where tenant_id = $1`, [l.t]);
    const r: any = await fin.movimentarCaixa(l.t, l.ana, 'execucao', { tipo: 'suprimento', valor: 20, descricao: 'troco', terminalId: l.pdv });
    expect(r.comprovante.enfileirados).toBe(1);
    const [papel] = await comprovantes(l);
    expect(papel).toEqual(expect.arrayContaining(['@CB SUPRIMENTO', '@B Valor: R$ 20,00', 'Operador: Ana']));
    expect(papel.some((s: string) => /^\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}:\d{2}$/.test(s))).toBe(true); // horário, no fuso da loja
    expect(papel.join('\n')).not.toMatch(/Motivo|Terminal|Turno|Autorizado/);
  });

  // Pedido do dono (22/12/2026): "via que cancela no pdv delivery e de fechamento no pdv delivery saia no pdv atendimento 1".
  // O caixa do delivery (um para a empresa, sem loja) sai na impressora escolhida em Onde cada documento sai › "Caixa do
  // delivery" — também quando o PC que pede tem impressora própria. E o fechamento que não imprime avisa (era `catch {}` mudo).
  // Pedido do dono (26/12/2026, ERR-2023): a SANGRIA e o SUPRIMENTO do delivery saíam no balcão por causa dessa escolha — saem onde
  // sai a via do delivery, uma via só.
  it('caixa do delivery: o fechamento na impressora escolhida, a sangria e o suprimento na do delivery; o fechamento sem papel avisa e fecha', async () => {
    const l = await loja();
    const impressora = (nome: string, host: string) =>
      um(
        `insert into equipamento (tenant_id, unidade_id, tipo, nome, token, ativo, conexao, host, porta, faz_cupom)
         values ($1,$2,'impressora',$3,$4,true,'rede',$5,9100,true) returning id`,
        [l.t, l.u, nome, 'tok-' + randomUUID(), host],
      );
    const escolhida = await impressora('PDV atendimento', '10.0.0.31');
    const doDelivery = await impressora('Caixa delivery', '10.0.0.32');
    const regras = (r: any) => q(`update delivery_config set impressao_regras = $2::jsonb where tenant_id = $1`, [l.t, JSON.stringify(r)]);
    await q(`insert into delivery_config (tenant_id) values ($1)`, [l.t]);
    const caixa_delivery = { impressoras: [{ id: escolhida, vias: 1 }] };
    await regras({ caixa_delivery, delivery: { impressoras: [{ id: doDelivery, vias: 2 }] } });
    const abrir = () =>
      q(`insert into caixa_sessao (tenant_id, unidade_id, terminal_id, origem, status, valor_abertura, aberta_por_id, turno_numero) values ($1,null,null,'delivery','aberta',100,$2,1)`, [
        l.t, l.presidente,
      ]);
    await abrir();
    const ondeSaiu = async () =>
      (await q(`select equipamento_id as eq from impressao_job where tenant_id = $1 and via = 'caixa' order by criado_em, id`, [l.t])).map((j: any) => j.eq);
    for (const tipo of ['sangria', 'suprimento'] as const) {
      const r: any = await fin.movimentarCaixa(l.t, l.presidente, 'presidente', { tipo, valor: 10, descricao: 'teste', origem: 'delivery', terminalId: l.pdv });
      expect(r.comprovante).toMatchObject({ enfileirados: 1, aviso: null });
    }
    const f: any = await fin.fecharSessao(l.t, l.presidente, 'presidente', { origem: 'delivery', terminalId: l.pdv, valoresInformados: { dinheiro: 100 } });
    expect(f.comprovante).toMatchObject({ enfileirados: 1, aviso: null });
    expect(await ondeSaiu()).toEqual([doDelivery, doDelivery, escolhida]);
    expect((await q(`select vias from impressao_job where tenant_id = $1 and equipamento_id = $2`, [l.t, doDelivery])).map((j: any) => j.vias)).toEqual([1, 1]);

    // Sem a regra da via do delivery: a impressora do PC que pediu, como sempre — nunca a escolhida para o fechamento.
    await q(`delete from impressao_job where tenant_id = $1`, [l.t]);
    await regras({ caixa_delivery });
    await abrir();
    await fin.movimentarCaixa(l.t, l.presidente, 'presidente', { tipo: 'sangria', valor: 10, descricao: 'teste', origem: 'delivery', terminalId: l.pdv });
    expect(await ondeSaiu()).toEqual([l.imp]);
    await fin.fecharSessao(l.t, l.presidente, 'presidente', { origem: 'delivery', terminalId: l.pdv, valoresInformados: { dinheiro: 90 } });

    // O caixa do BALCÃO não usa a escolha do delivery: a impressora do PC, como sempre.
    await q(`delete from impressao_job where tenant_id = $1`, [l.t]);
    expect((await sangria(l, l.presidente, 'presidente')).comprovante.enfileirados).toBe(1);
    expect(await ondeSaiu()).toEqual([l.imp]);

    // Sem nenhuma impressora em uso: o turno fecha e a resposta diz que o papel não saiu (a tela avisa).
    await abrir();
    await q(`update equipamento set ativo = false where tenant_id = $1 and tipo = 'impressora'`, [l.t]);
    const sem: any = await fin.fecharSessao(l.t, l.presidente, 'presidente', { origem: 'delivery', valoresInformados: { dinheiro: 100 } });
    expect(sem.comprovante.enfileirados).toBe(0);
    expect(sem.comprovante.aviso).toBeTruthy();
    expect((await q(`select count(*)::int as n from caixa_sessao where tenant_id = $1 and origem = 'delivery' and status = 'aberta'`, [l.t]))[0].n).toBe(0);
  });

  it('o papel que não sai não desfaz a sangria, e a resposta avisa', async () => {
    const l = await loja();
    await q(`update equipamento set ativo = false where tenant_id = $1 and tipo = 'impressora'`, [l.t]);
    const r = await sangria(l, l.ana, 'execucao', { senhaAutorizacao: 'sara-123' });
    expect(r.ok).toBe(true);
    expect(r.comprovante.enfileirados).toBe(0);
    expect(r.comprovante.aviso).toBeTruthy();
    expect(await sangrias(l)).toBe(1);
  });
});

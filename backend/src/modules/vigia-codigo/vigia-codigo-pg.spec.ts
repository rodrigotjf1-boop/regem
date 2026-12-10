import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { VigiaCodigoService } from './vigia-codigo.service';
import { comTravaDaEmpresa } from '../../common/corrida-de-catalogo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O vigia de código no console (mig 572; protótipo `mockups/regem-vigia-de-codigo.html`, VG-1 a VG-10) contra o Postgres de
// verdade. As tabelas são só da nuvem (e a auditoria da distribuição, mig 123, também): num schema próprio, como a spec da
// licença — o banco do CI é de loja e não as tem. O e-mail é trocado por um registro (nada de rede no teste).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('vigia-codigo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');

class VigiaDeTeste extends VigiaCodigoService {
  ligado = true;
  falhar = false;
  enviados: Array<{ para: string; assunto: string; texto: string }> = [];
  protected emailLigado(): boolean {
    return this.ligado;
  }
  protected async mandarEmail(para: string, assunto: string, _html: string, texto: string): Promise<boolean> {
    if (this.falhar) return false;
    this.enviados.push({ para, assunto, texto });
    return true;
  }
}

const DIRETORIA = { sub: '00000000-0000-4000-8000-0000000000d1', nome: 'Rodrigo', perfil: 'diretoria' };
const TECNICO = { sub: '00000000-0000-4000-8000-0000000000e1', nome: 'Técnica', perfil: 'tecnico' };

let n = 0;
const volta = (achados: any[] = [], extra: Record<string, unknown> = {}) => ({
  versao: 1,
  sessao: `session_teste_${Date.now()}_${++n}`,
  tipo: 'curta',
  iniciada_em: '2026-12-09T20:04:00Z',
  sem_commits: achados.length === 0,
  commits: achados.length ? [{ sha: '2111a1c', titulo: 'feat: algo (#1700)' }] : [],
  testes: achados.length ? { suites: 233, verdes: 3636, falhas: 0 } : null,
  regras_v: 'li até a V171 de 171',
  falhas_do_vigia: [],
  relatorio: 'Relatório do Vigia',
  achados,
  ...extra,
});
const CRITICO = { tipo: 'prova', gravidade: 'critica', titulo: 'A lista de brindes lê de outra empresa', arquivo: 'backend/src/modules/brindes/brindes.service.ts:148', regra: 'multi-empresa', cenario: 'cenário', prova: 'Tests: 1 failed', correcao: 'tenant no where' };
const MEDIO = { tipo: 'suspeita', gravidade: 'media', titulo: 'Possível corrida no contador de reenvios', arquivo: 'backend/src/modules/cliente/reenvio.service.ts:61', regra: 'V98' };

descrever('o vigia de código no console (Postgres)', () => {
  const SCHEMA = `teste_vigia_codigo_${Date.now()}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public` });
  const db = drizzle(pool) as any;
  const svc = new VigiaDeTeste(db);
  const q = async (s: string, p: unknown[] = []) => (await pool.query(s, p)).rows;
  let chave = '';

  beforeAll(async () => {
    await pool.query(`create schema ${SCHEMA}`);
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '123_distribuicao_auth.sql'), 'utf8')));
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '572_vigia_de_codigo.sql'), 'utf8')));
    // A migration é idempotente: de novo, sem erro.
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '572_vigia_de_codigo.sql'), 'utf8')));
    await q(
      `insert into usuario_distribuicao (id, nome, email, senha_hash, perfil, ativo) values
         ($1, 'Rodrigo', 'rodrigo@exemplo.test', 'x', 'diretoria', true),
         (gen_random_uuid(), 'Sócia', 'socia@exemplo.test', 'x', 'diretoria', true),
         (gen_random_uuid(), 'Saiu', 'saiu@exemplo.test', 'x', 'diretoria', false),
         ($2, 'Técnica', 'tecnica@exemplo.test', 'x', 'tecnico', true)`,
      [DIRETORIA.sub, TECNICO.sub],
    );
  });
  afterAll(async () => {
    await pool.query(`drop schema if exists ${SCHEMA} cascade`);
    await pool.end();
  });
  beforeEach(() => {
    svc.enviados = [];
    svc.ligado = true;
    svc.falhar = false;
  });

  it('nunca entregou e sem chave: a entrega é recusada (401) e o console diz "nunca", nunca "entregando"', async () => {
    expect(await svc.estado()).toMatchObject({ semMigration: false, situacao: 'nunca', temChave: false, ultimaVolta: null });
    await expect(svc.entregar(undefined, volta())).rejects.toMatchObject({ status: 401 });
    await expect(svc.entregar(`rvg_${'A'.repeat(43)}`, volta())).rejects.toMatchObject({ status: 401 });
    expect(await svc.chave()).toMatchObject({ situacao: 'sem', id: null });
  });

  it('gerar a chave: aparece uma vez, fica o resumo; a troca leva o id visto (409) e desliga a anterior na hora', async () => {
    await expect(svc.gerarChave({ atual: null, outro: 1 }, DIRETORIA)).rejects.toMatchObject({ status: 400 });
    await expect(svc.gerarChave({}, DIRETORIA)).rejects.toMatchObject({ status: 400 });
    // Duas telas geram ao mesmo tempo a partir de "sem chave": uma vale, a outra recebe 409 (nunca 500).
    const duas = await Promise.allSettled([svc.gerarChave({ atual: null }, DIRETORIA), svc.gerarChave({ atual: null }, DIRETORIA)]);
    expect(duas.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((duas.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
    const k1 = (duas.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<any>).value;
    expect(k1.chave).toMatch(/^rvg_[A-Za-z0-9_-]{43}$/);
    const [g] = await q(`select resumo, gerada_por from vigia_codigo_chave where id = $1`, [k1.id]);
    expect(g.resumo).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(await q(`select * from vigia_codigo_chave`))).not.toContain(k1.chave);
    expect(await svc.chave()).toMatchObject({ situacao: 'esperando', id: k1.id, geradaPor: 'Rodrigo' });
    // A tela velha (que viu "sem chave") não troca a chave de agora.
    await expect(svc.gerarChave({ atual: null }, DIRETORIA)).rejects.toMatchObject({ status: 409 });
    const k2 = await svc.gerarChave({ atual: k1.id }, DIRETORIA);
    await expect(svc.entregar(k1.chave, volta())).rejects.toMatchObject({ status: 401 });
    chave = k2.chave;
    const aud = await q(`select acao, alvo, detalhe from distribuicao_auditoria where acao like 'vigia_%' order by criado_em`);
    expect(aud.map((a: any) => a.acao)).toEqual(['vigia_gerou_chave', 'vigia_trocou_chave']);
    expect(aud[1]).toMatchObject({ alvo: k2.id, detalhe: { anterior: k1.id } });
    expect(JSON.stringify(aud)).not.toContain('rvg_');
  });

  it('a entrega com a chave: a volta, o achado novo crítico e o e-mail a cada pessoa ATIVA da Diretoria, depois do commit', async () => {
    const corpo = volta([CRITICO, MEDIO]);
    const r = await svc.entregar(chave, corpo);
    expect(r).toMatchObject({ repetida: false, achadosNovos: 2, achadosRepetidos: 0, achadosVoltaram: 0, email: 'enviado' });
    expect(svc.enviados.map((e) => e.para).sort()).toEqual(['rodrigo@exemplo.test', 'socia@exemplo.test']);
    // O e-mail leva só o crítico (o médio e a suspeita ficam na contagem), e nunca a prova.
    expect(svc.enviados[0].assunto).toBe('Vigia de código: 1 achado crítico novo');
    expect(svc.enviados[0].texto).toContain('A lista de brindes lê de outra empresa');
    expect(svc.enviados[0].texto).not.toContain('Possível corrida');
    expect(svc.enviados[0].texto).not.toContain('Tests: 1 failed');
    const [v] = await q(`select email_situacao, email_tentativas, aviso from vigia_codigo_volta where id = $1`, [r.voltaId]);
    expect(v).toMatchObject({ email_situacao: 'enviado', email_tentativas: 1 });
    expect(v.aviso).toHaveLength(1);
    const [a] = await q(`select situacao, vezes, linha, arquivo, historico from vigia_codigo_achado where titulo = $1`, [CRITICO.titulo]);
    expect(a).toMatchObject({ situacao: 'novo', vezes: 1, linha: 148, arquivo: 'backend/src/modules/brindes/brindes.service.ts' });
    expect(a.historico.map((h: any) => h.oque)).toEqual(['chegou', 'email']);
    expect(await svc.chave()).toMatchObject({ situacao: 'ligada' });
    expect(await svc.estado()).toMatchObject({ situacao: 'entregando', contagens: { atencao: 2, todos: 2 } });

    // A mesma volta de novo: o que a primeira fez, sem e-mail; outro conteúdo com a mesma sessão: 409 (V149).
    svc.enviados = [];
    expect(await svc.entregar(chave, corpo)).toMatchObject({ repetida: true, voltaId: r.voltaId, achadosNovos: 2 });
    expect(svc.enviados).toEqual([]);
    await expect(svc.entregar(chave, { ...corpo, regras_v: 'outra coisa' })).rejects.toMatchObject({ status: 409 });
    // Campo fora da lista: 400 com o motivo, nada gravado.
    await expect(svc.entregar(chave, { ...volta(), extra: 1 })).rejects.toMatchObject({ status: 400 });
    expect((await q(`select count(*)::int c from vigia_codigo_volta`))[0].c).toBe(1);
  });

  it('o repetido soma "visto N vezes" sem e-mail; a volta sem commit é o sinal de vida', async () => {
    const r = await svc.entregar(chave, volta([{ ...CRITICO, titulo: '  a lista de BRINDES lê de outra   empresa', arquivo: 'backend/src/modules/brindes/brindes.service.ts:150' }]));
    expect(r).toMatchObject({ achadosNovos: 0, achadosRepetidos: 1, email: 'nao_precisa' });
    expect(svc.enviados).toEqual([]);
    const [a] = await q(`select vezes, linha from vigia_codigo_achado where arquivo like '%brindes%'`);
    expect(a).toMatchObject({ vezes: 2, linha: 150 });
    const s = await svc.entregar(chave, volta());
    expect(s).toMatchObject({ achadosNovos: 0, email: 'nao_precisa' });
    expect((await svc.voltas()).itens[0]).toMatchObject({ id: s.voltaId, semCommits: true });
  });

  it('decidir leva a situação vista (409 se mudou), audita na transação; o corrigido que reaparece "voltou" e avisa', async () => {
    const [a] = await q(`select id from vigia_codigo_achado where arquivo like '%brindes%'`);
    await expect(svc.decidir(a.id, { decisao: 'corrigido', de: 'novo', link: 'javascript:x' }, DIRETORIA)).rejects.toMatchObject({ status: 400 });
    await expect(svc.decidir(a.id, { decisao: 'corrigido', de: 'novo', motivo: 'não cabe aqui' }, DIRETORIA)).rejects.toMatchObject({ status: 400 });
    await expect(svc.decidir(a.id, { decisao: 'corrigido', de: 'novo', cor: 'x' }, DIRETORIA)).rejects.toMatchObject({ status: 400 });
    // Duas telas decidem ao mesmo tempo a partir de "novo": uma vale, a outra recebe 409.
    const [r1, r2] = await Promise.allSettled([
      svc.decidir(a.id, { decisao: 'corrigido', de: 'novo', link: 'https://github.com/x/pull/1703' }, DIRETORIA),
      svc.decidir(a.id, { decisao: 'tarefa', de: 'novo' }, TECNICO),
    ]);
    const ok = [r1, r2].filter((x) => x.status === 'fulfilled');
    const recusada = [r1, r2].find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect(ok).toHaveLength(1);
    expect(recusada.reason).toMatchObject({ status: 409 });
    // Fica como "corrigido" (para o resto do teste): se a tarefa venceu, a Diretoria marca corrigido a partir dela.
    const [agora] = await q(`select situacao from vigia_codigo_achado where id = $1`, [a.id]);
    if (agora.situacao === 'tarefa') await svc.decidir(a.id, { decisao: 'corrigido', de: 'tarefa' }, DIRETORIA);
    const aud = await q(`select acao, alvo, usuario_nome, detalhe from distribuicao_auditoria where acao = 'vigia_decidiu_achado' and alvo = $1`, [a.id]);
    expect(aud.length).toBeGreaterThanOrEqual(1);
    expect(aud[aud.length - 1].detalhe).toMatchObject({ para: 'corrigido' });

    const r = await svc.entregar(chave, volta([CRITICO]));
    expect(r).toMatchObject({ achadosVoltaram: 1, email: 'enviado' });
    expect(svc.enviados[0].assunto).toBe('Vigia de código: 1 achado que voltou');
    expect(svc.enviados[0].texto).toMatch(/Voltou — A lista de brindes lê de outra empresa — brindes\.service\.ts \(estava corrigido desde \d{2}\/\d{2}\)/);
    const d = await svc.achado(a.id);
    expect(d).toMatchObject({ situacao: 'voltou', vezes: 3 });
    expect(d.voltas).toHaveLength(3);
    expect(d.historico.map((h: any) => h.oque)).toEqual(expect.arrayContaining(['chegou', 'decisao', 'voltou', 'email']));
  });

  it('"Não se aplica" pede o motivo e fica calado; "Desfazer" volta para a situação de antes', async () => {
    const [a] = await q(`select id from vigia_codigo_achado where arquivo like '%brindes%'`);
    await expect(svc.decidir(a.id, { decisao: 'nao_se_aplica', de: 'voltou', motivo: 'curto . . .' }, TECNICO)).rejects.toMatchObject({ status: 400 });
    await svc.decidir(a.id, { decisao: 'nao_se_aplica', de: 'voltou', motivo: 'O brinde não tem empresa: é do catálogo geral' }, TECNICO);
    const r = await svc.entregar(chave, volta([CRITICO]));
    expect(r).toMatchObject({ achadosRepetidos: 1, email: 'nao_precisa' });
    expect(svc.enviados).toEqual([]);
    expect(await svc.achado(a.id)).toMatchObject({ situacao: 'nao_se_aplica', vezes: 4, decisaoMotivo: 'O brinde não tem empresa: é do catálogo geral', decididoPor: 'Técnica' });
    await expect(svc.decidir(a.id, { decisao: 'desfazer', de: 'novo' }, TECNICO)).rejects.toMatchObject({ status: 409 });
    expect(await svc.decidir(a.id, { decisao: 'desfazer', de: 'nao_se_aplica' }, TECNICO)).toMatchObject({ situacao: 'voltou' });
    expect((await q(`select decisao_motivo from vigia_codigo_achado where id = $1`, [a.id]))[0].decisao_motivo).toBeNull();
  });

  it('a lista filtra no servidor (situação, gravidade, tipo, busca) e conta pelo mesmo filtro', async () => {
    expect((await svc.achados({})).total).toBe(2);
    expect((await svc.achados({ gravidade: 'media' })).itens.map((i: any) => i.titulo)).toEqual([MEDIO.titulo]);
    expect((await svc.achados({ tipo: 'suspeita', situacao: 'todos' })).total).toBe(1);
    expect((await svc.achados({ busca: 'brindes.service' })).total).toBe(1);
    expect((await svc.achados({ busca: '100%_' })).total).toBe(0);
    await expect(svc.achados({ situacao: 'qualquer' })).rejects.toMatchObject({ status: 400 });
    // A ordem: o crítico antes do médio.
    expect((await svc.achados({})).itens.map((i: any) => i.gravidade)).toEqual(['critica', 'media']);
  });

  it('sem a chave do e-mail: "sem_chave"; o e-mail que falha fica "falhou" e a rotina tenta de novo (até 3)', async () => {
    // VG-6: a suspeita nova, mesmo crítica, fica só no console.
    const r0 = await svc.entregar(chave, volta([{ ...MEDIO, gravidade: 'critica', titulo: 'Uma suspeita crítica fica só no console', arquivo: 'backend/src/c.ts' }]));
    expect(r0).toMatchObject({ achadosNovos: 1, email: 'nao_precisa' });
    expect(svc.enviados).toEqual([]);
    svc.ligado = false;
    const r1 = await svc.entregar(chave, volta([{ ...CRITICO, titulo: 'Outro crítico sem e-mail ligado', arquivo: 'backend/src/a.ts' }]));
    expect(r1.email).toBe('sem_chave');
    svc.ligado = true;
    svc.falhar = true;
    const r2 = await svc.entregar(chave, volta([{ ...CRITICO, gravidade: 'alta', titulo: 'Um alto cujo e-mail falha', arquivo: 'backend/src/b.ts' }]));
    expect(r2.email).toBe('falhou');
    svc.falhar = false;
    expect(await svc.tentarDeNovoOsAvisos()).toBe(1);
    const [v] = await q(`select email_situacao, email_tentativas from vigia_codigo_volta where id = $1`, [r2.voltaId]);
    expect(v).toMatchObject({ email_situacao: 'enviado', email_tentativas: 2 });
    expect(svc.enviados[0].assunto).toBe('Vigia de código: 1 achado de gravidade alta novo');
    // A volta já enviada não é pega de novo (o dono da vez é uma gravação condicional).
    svc.enviados = [];
    expect(await svc.enviarAvisoDaVolta(r2.voltaId)).toBe('enviado');
    expect(svc.enviados).toEqual([]);
  });

  it('mais de 4 h sem entrega abre o episódio uma vez (e-mail), a tela diz "sem volta"; a volta fecha com "voltou a entregar"', async () => {
    const [u] = await q(`select max(recebida_em) as m from vigia_codigo_volta`);
    const daqui3h = new Date(new Date(u.m).getTime() + 3 * 3_600_000).toISOString();
    const daqui5h = new Date(new Date(u.m).getTime() + 5 * 3_600_000).toISOString();
    expect(await svc.conferirSemVolta(daqui3h)).toEqual({ abriu: false, email: null });
    expect(svc.enviados).toEqual([]);
    expect(await svc.conferirSemVolta(daqui5h)).toMatchObject({ abriu: true, email: 'enviado' });
    expect(svc.enviados.map((e) => e.assunto)).toEqual([expect.stringMatching(/^Vigia de código sem volta desde /), expect.stringMatching(/^Vigia de código sem volta desde /)]);
    svc.enviados = [];
    // O episódio aberto não abre de novo, nem manda outro e-mail.
    expect(await svc.conferirSemVolta(daqui5h)).toEqual({ abriu: false, email: null });
    expect(svc.enviados).toEqual([]);
    expect(await svc.estado()).toMatchObject({ situacao: 'sem_volta', semVoltaEmail: 'enviado' });

    const r = await svc.entregar(chave, volta());
    expect(r.voltaId).toBeTruthy();
    expect(svc.enviados.map((e) => e.assunto)).toEqual(['Vigia de código voltou a entregar', 'Vigia de código voltou a entregar']);
    expect(await svc.estado()).toMatchObject({ situacao: 'entregando', semVoltaDesde: null });
  });

  it('as voltas em páginas com o cursor; a volta velha sem achado sai em 90 dias, a com achado fica (VG-9)', async () => {
    const todas = (await q(`select count(*)::int c from vigia_codigo_volta`))[0].c;
    const p1 = await svc.voltas();
    expect(p1.itens.length).toBe(todas);
    expect(p1.proxima).toBeNull();
    await expect(svc.voltas('lixo')).rejects.toMatchObject({ status: 400 });
    const comAchado = (await q(`select volta_id from vigia_codigo_achado_volta limit 1`))[0].volta_id;
    const [sem] = await q(
      `insert into vigia_codigo_volta (sessao, resumo_corpo, tipo, iniciada_em, recebida_em) values ('velha', 'x', 'curta', now() - interval '91 days', now() - interval '91 days') returning id`,
    );
    await q(`update vigia_codigo_volta set recebida_em = now() - interval '91 days' where id = $1`, [comAchado]);
    expect(await svc.limparVoltasVelhas()).toBe(1);
    expect((await q(`select id from vigia_codigo_volta where id = any($1::uuid[])`, [[sem.id, comAchado]])).map((x: any) => x.id)).toEqual([comAchado]);
    const det = await svc.volta(comAchado);
    expect(det.achados.length).toBeGreaterThan(0);
    expect(det).toMatchObject({ regrasV: 'li até a V171 de 171', relatorio: 'Relatório do Vigia' });
  });

  it('a memória do vigia: só com a chave; a última volta entregue e os achados conhecidos, sem a prova', async () => {
    await expect(svc.memoria(undefined)).rejects.toMatchObject({ status: 401 });
    await expect(svc.memoria(`rvg_${'B'.repeat(43)}`)).rejects.toMatchObject({ status: 401 });

    const corpo = volta([{ ...MEDIO, titulo: 'Uma suspeita para a memória', arquivo: 'backend/src/m.ts' }]);
    await svc.entregar(chave, corpo);
    // Um corrigido agora, um "não se aplica" agora e um corrigido de 31 dias atrás (fica de fora e da contagem).
    const ids = (await q(`select id, titulo, situacao from vigia_codigo_achado where situacao in ('novo', 'voltou') order by titulo`)) as any[];
    const alto = ids.find((a) => a.titulo === 'Um alto cujo e-mail falha');
    const semEmail = ids.find((a) => a.titulo === 'Outro crítico sem e-mail ligado');
    const suspeita = ids.find((a) => a.titulo === 'Uma suspeita crítica fica só no console');
    await svc.decidir(alto.id, { decisao: 'corrigido', de: alto.situacao }, DIRETORIA);
    await svc.decidir(semEmail.id, { decisao: 'nao_se_aplica', de: semEmail.situacao, motivo: 'O arquivo é só de exemplo do teste' }, DIRETORIA);
    await svc.decidir(suspeita.id, { decisao: 'corrigido', de: suspeita.situacao }, DIRETORIA);
    await q(`update vigia_codigo_achado set decidido_em = now() - interval '31 days' where id = $1`, [suspeita.id]);

    const m = await svc.memoria(chave);
    expect(m.ultimaVolta).toMatchObject({ sessao: corpo.sessao, tipo: 'curta', semCommits: false, commits: [{ sha: '2111a1c', titulo: 'feat: algo (#1700)' }] });
    const porTitulo = new Map(m.achados.map((a: any) => [a.titulo, a]));
    expect(porTitulo.get('Uma suspeita para a memória')).toMatchObject({ situacao: 'novo', tipo: 'suspeita', regra: 'V98', arquivo: 'backend/src/m.ts', motivo: null });
    expect(porTitulo.get('Um alto cujo e-mail falha')).toMatchObject({ situacao: 'corrigido', gravidade: 'alta' });
    expect(porTitulo.get('Outro crítico sem e-mail ligado')).toMatchObject({ situacao: 'nao_se_aplica', motivo: 'O arquivo é só de exemplo do teste' });
    expect(porTitulo.has('Uma suspeita crítica fica só no console')).toBe(false);
    // Os abertos primeiro (o mais grave antes), depois os corrigidos, depois os "não se aplica".
    const blocos = m.achados.map((a: any) => (['novo', 'voltou', 'tarefa'].includes(a.situacao) ? 0 : a.situacao === 'corrigido' ? 1 : 2));
    expect(blocos).toEqual([...blocos].sort());
    const abertos = m.achados.filter((a: any) => ['novo', 'voltou', 'tarefa'].includes(a.situacao));
    expect(abertos[0].gravidade).toBe('critica');
    expect(m.contagens).toEqual({ abertos: abertos.length, corrigidos30d: 1, naoSeAplica30d: 1 });
    // Só o que serve para não repetir: a prova, o cenário e a correção ficam no console.
    const texto = JSON.stringify(m);
    expect(texto).not.toContain('Tests: 1 failed');
    expect(texto).not.toContain('tenant no where');
    expect(Object.keys(m.achados[0]).sort()).toEqual(['arquivo', 'decididoEm', 'gravidade', 'linha', 'motivo', 'regra', 'situacao', 'tipo', 'titulo', 'ultimoEm', 'vezes']);
    // Só leitura: nada mudou nas voltas nem nos achados.
    const antes = await q(`select count(*)::int c, max(atualizado_em) m from vigia_codigo_achado`);
    await svc.memoria(chave);
    expect(await q(`select count(*)::int c, max(atualizado_em) m from vigia_codigo_achado`)).toEqual(antes);
  });
});

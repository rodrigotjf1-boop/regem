import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { DependenciasService, RespostaDaFonte } from './dependencias.service';
import { HTML_DA_META, MD_COM_O_HAIKU_DEPRECADO, MD_DA_ANTHROPIC, NODE_DO_INDICE } from './dependencias-amostras.teste-spec';
import { FONTES_VIGIADAS } from './dependencias-fontes';
import { INTEGRACOES_EM_USO } from '../../common/integracoes-em-uso';
import { apagarEsquemaDeTeste, comTravaDaEmpresa } from '../../common/corrida-de-catalogo';
import type { StatusIbptUf } from '../fiscal/ibpt/ibpt-tabela';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A vigilância das dependências (F3, parte 2; mig 423) contra o Postgres de verdade. A busca é trocada por amostras das
// páginas oficiais (nada de rede no teste). A 423 é uma tabela isolada (sem FK, sem gatilho): esta spec a aplica sozinha
// sem segurar trava de tabela quente (ERR-451 é sobre a cadeia com DDL em `produto`).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('dependencias-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(60_000);

const MIG = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');
const META = FONTES_VIGIADAS.find((f) => f.id === 'meta-graph-versoes')!;
const ANTH = FONTES_VIGIADAS.find((f) => f.id === 'anthropic-modelos')!;
const NODE = FONTES_VIGIADAS.find((f) => f.id === 'node-versoes')!;
// O índice do Node com o Node que roda ESTE teste como a correção mais nova da linha dele (o achado compara com ele):
// "em dia" em qualquer máquina; o boletim novo da mesma linha o põe abaixo da correção.
const [MAIOR, MENOR] = process.versions.node.split('.').map(Number);
const indiceDoNode = (...antes: object[]) =>
  JSON.stringify([
    ...antes,
    { version: `v${process.versions.node}`, date: '2026-12-07', security: true },
    ...NODE_DO_INDICE.filter((r) => !r.version.startsWith(`v${MAIOR}.`)),
  ]);
const BOLETIM_NOVO = { version: `v${MAIOR}.${MENOR + 1}.0`, date: '2027-01-12', security: true };
// O Electron e o Flutter (A41) com a versão do inventário como a mais nova: "em dia" depois de cada troca de versão.
const ELECTRON = FONTES_VIGIADAS.find((f) => f.id === 'electron-versoes')!;
const FLUTTER = FONTES_VIGIADAS.find((f) => f.id === 'flutter-versoes')!;
const LINHA_DO_ELECTRON = INTEGRACOES_EM_USO.find((i) => i.id === 'electron')!.linhaEmUso!;
const indiceDoElectron = () => JSON.stringify([0, 1, 2].map((n) => ({ version: `${LINHA_DO_ELECTRON - n}.1.0`, date: '2026-12-18' })));
const indiceDoFlutter = () =>
  JSON.stringify({
    current_release: { stable: 'h-em-uso' },
    releases: [{ hash: 'h-em-uso', channel: 'stable', version: INTEGRACOES_EM_USO.find((i) => i.id === 'flutter')!.versaoEmUso, release_date: '2026-12-10T12:00:00Z' }],
  });

class DependenciasDeTeste extends DependenciasService {
  respostas: Record<string, RespostaDaFonte> = {};
  buscadas: string[] = [];
  protected async buscar(url: string): Promise<RespostaDaFonte> {
    this.buscadas.push(url);
    return this.respostas[url] ?? null;
  }
}

descrever('a vigilância das dependências (Postgres)', () => {
  const pool = new Pool({ connectionString: URL_PG });
  const db = drizzle(pool) as any;
  const svc = new DependenciasDeTeste(db);
  const ids = FONTES_VIGIADAS.map((f) => f.id);
  const limpar = () => pool.query('delete from dependencia_leitura where fonte = any($1::text[])', [ids]);
  const item = async (id: string) => (await svc.lista()).itens.find((i: any) => i.id === id)!;

  beforeAll(async () => {
    // No banco dividido do CI, a migration trava a `empresa` primeiro (ERR-377, V9) — mesmo sendo uma tabela isolada.
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '423_dependencia_leitura.sql'), 'utf8')));
    await limpar();
  });
  afterAll(async () => {
    await limpar();
    await pool.end();
  });

  it('nunca lida: as integrações com fonte aparecem como "nunca lida"; as sem fonte, "manual"; o IBPT vem do banco', async () => {
    const l = await svc.lista();
    expect(l.semMigration).toBe(false);
    expect(l.itens.find((i: any) => i.id === 'meta-whatsapp')).toMatchObject({ situacao: 'nunca_lida', fonte: { id: META.id } });
    expect(l.itens.find((i: any) => i.id === 'ifood')).toMatchObject({ situacao: 'manual', fonte: null });
    expect(l.itens.find((i: any) => i.id === 'ibpt')).toMatchObject({ nome: 'IBPT · tabela por estado', fonte: null });
  });

  it('as regras por cidade dos Vencimentos (mig 605): "a conferir" depois de 180 dias, nunca "vencida" (não vai ao e-mail)', async () => {
    const regra = (situacao: string, papel: string) => ({ papel, onde: 'Brasil', norma: 'Norma de teste', situacao, conferidaEm: '2026-05-20', valeAte: '2026-12-16' });
    const com = async (regras: any) => (await new DependenciasDeTeste(db, { paraAsDependencias: async () => regras } as any).lista()).itens.find((i: any) => i.id === 'vencimentos-regras');
    expect(await com([regra('conferir_de_novo', 'Alvará'), regra('conferida', 'Extintores')])).toMatchObject({
      nome: 'Vencimentos · regras por cidade',
      tipo: 'norma',
      situacao: 'a_conferir',
      fonte: null,
      achados: [
        { usamos: 'Alvará · Brasil', situacao: 'a_conferir', texto: 'Alvará · Brasil: Norma de teste. Conferida em 20/05/2026; vale para as lojas até 16/12/2026.', data: '2026-12-16' },
        { usamos: 'Extintores · Brasil', situacao: 'em_dia' },
      ],
    });
    expect(await com([regra('conferida', 'Extintores')])).toMatchObject({ situacao: 'em_dia' });
    // Sem regra conferida, ou sem a tabela: a linha não aparece.
    expect(await com([])).toBeUndefined();
    expect(await com(null)).toBeUndefined();
    expect(await item('vencimentos-regras')).toBeUndefined();
  });

  it('lê, guarda só a tabela, acha a validade e a situação dos modelos; a mudança vira "a conferir" com o antes e o depois', async () => {
    svc.respostas = {
      [META.url]: { status: 200, texto: `<nav>menu</nav>${HTML_DA_META}` },
      [ANTH.url]: { status: 200, texto: MD_DA_ANTHROPIC },
      [NODE.url]: { status: 200, texto: indiceDoNode() },
      [ELECTRON.url]: { status: 200, texto: indiceDoElectron() },
      [FLUTTER.url]: { status: 200, texto: indiceDoFlutter() },
    };
    const r1 = await svc.vigiar();
    expect(r1).toEqual([
      { fonte: META.id, leu: true, mudou: false, falha: null },
      { fonte: ANTH.id, leu: true, mudou: false, falha: null },
      { fonte: NODE.id, leu: true, mudou: false, falha: null },
      { fonte: ELECTRON.id, leu: true, mudou: false, falha: null },
      { fonte: FLUTTER.id, leu: true, mudou: false, falha: null },
    ]);
    expect(await item('node')).toMatchObject({ situacao: 'em_dia', fonte: { id: NODE.id }, achados: [expect.objectContaining({ usamos: process.versions.node, situacao: 'em_dia' })] });
    expect(await item('electron')).toMatchObject({ situacao: 'em_dia', fonte: { id: ELECTRON.id }, achados: [expect.objectContaining({ usamos: `linha ${LINHA_DO_ELECTRON}`, situacao: 'em_dia' })] });
    expect(await item('flutter')).toMatchObject({ situacao: 'em_dia', fonte: { id: FLUTTER.id }, achados: [expect.objectContaining({ situacao: 'em_dia', data: '2026-12-10' })] });
    expect(await item('meta-whatsapp')).toMatchObject({ situacao: 'em_dia', achados: [expect.objectContaining({ usamos: 'v25.0', data: '2028-07-29' })], mudanca: null });
    // A v27.0 não está na tabela da Meta (ela atrasa): "a conferir", nunca "retirada".
    expect(await item('meta-instagram')).toMatchObject({ situacao: 'a_conferir' });
    expect(await item('anthropic')).toMatchObject({ situacao: 'em_dia', mudanca: null });
    const [g] = (await pool.query(`select trecho, hash from dependencia_leitura where fonte = $1`, [META.id])).rows;
    expect(g.trecho).not.toContain('menu');
    expect(g.trecho).toContain('v25.0 | 2026-02-18 | 2028-07-29');

    // O mesmo conteúdo com outro visual: não muda.
    svc.respostas[META.url] = { status: 200, texto: `<nav class="nova">outro menu</nav>${HTML_DA_META}<footer>x</footer>` };
    // A Anthropic deprecou o Haiku 5.5: muda, e o modelo em uso fica "vencendo".
    svc.respostas[ANTH.url] = { status: 200, texto: MD_COM_O_HAIKU_DEPRECADO };
    // Saiu um boletim do Node na linha que a API roda: muda, e o Node em uso fica abaixo da correção — "vencida".
    svc.respostas[NODE.url] = { status: 200, texto: indiceDoNode(BOLETIM_NOVO) };
    // O Electron sai da correção da linha em uso (três linhas novas acima dela): muda, e a ponte do chat fica "vencida".
    svc.respostas[ELECTRON.url] = {
      status: 200,
      texto: JSON.stringify([1, 2, 3].map((n) => ({ version: `${LINHA_DO_ELECTRON + n}.0.0`, date: '2027-06-01' })).concat(JSON.parse(indiceDoElectron()))),
    };
    const r2 = await svc.vigiar();
    expect(r2.map((x) => [x.fonte, x.mudou])).toEqual([
      [META.id, false],
      [ANTH.id, true],
      [NODE.id, true],
      [ELECTRON.id, true],
      [FLUTTER.id, false],
    ]);
    expect(await item('electron')).toMatchObject({ situacao: 'vencida', achados: [expect.objectContaining({ situacao: 'vencendo', texto: expect.stringContaining('saiu da correção') })] });
    const n = await item('node');
    expect(n.situacao).toBe('vencida');
    expect(n.mudanca).toMatchObject({ saiu: [`${MAIOR} | ${process.versions.node} | 2026-12-07`], entrou: [`${MAIOR} | ${MAIOR}.${MENOR + 1}.0 | 2027-01-12`] });
    expect(n.achados[0]).toMatchObject({ situacao: 'vencendo', texto: expect.stringContaining(`${MAIOR}.${MENOR + 1}.0`) });
    const a = await item('anthropic');
    expect(a.situacao).toBe('vencida');
    expect(a.mudanca).toMatchObject({ saiu: [expect.stringContaining('claude-haiku-5-5 | Active')], entrou: [expect.stringContaining('claude-haiku-5-5 | Deprecated')] });
    expect(a.achados.find((x: any) => x.usamos === 'claude-haiku-5-5')).toMatchObject({ situacao: 'vencendo', data: '2027-05-01' });
    expect(a.decisao).toBeNull();

    // Conferida: a decisão fica, com quem e a nota; a leitura seguinte igual não a apaga.
    await svc.decidir(ANTH.id, 'conferida', 'Trocar o modelo no PR da semana.', 'Rodrigo');
    await svc.vigiar();
    expect((await item('anthropic')).decisao).toMatchObject({ decisao: 'conferida', por: 'Rodrigo', nota: 'Trocar o modelo no PR da semana.' });
    // Uma mudança NOVA zera a decisão (alguém precisa olhar de novo).
    svc.respostas[ANTH.url] = { status: 200, texto: MD_DA_ANTHROPIC };
    await svc.vigiar();
    expect((await item('anthropic')).decisao).toBeNull();
    expect((await item('anthropic')).situacao).toBe('a_conferir');
  });

  it('fonte que não responde, recusa ou vem sem a tabela: "não verificada desde" a última leitura certa — os achados ficam', async () => {
    const antes = await item('meta-whatsapp');
    svc.respostas = { [META.url]: null, [ANTH.url]: { status: 403, texto: 'Forbidden' }, [FLUTTER.url]: { status: 200, texto: '<html>página de erro</html>' } };
    const r = await svc.vigiar();
    expect(r).toEqual([
      { fonte: META.id, leu: false, mudou: false, falha: 'a fonte não respondeu' },
      { fonte: ANTH.id, leu: false, mudou: false, falha: 'a fonte respondeu 403' },
      { fonte: NODE.id, leu: false, mudou: false, falha: 'a fonte não respondeu' },
      { fonte: ELECTRON.id, leu: false, mudou: false, falha: 'a fonte não respondeu' },
      { fonte: FLUTTER.id, leu: false, mudou: false, falha: 'a tabela não veio na página (o formato mudou?)' },
    ]);
    // o Flutter que não veio fica "não verificada" — nunca "em dia" pela leitura velha
    expect(await item('flutter')).toMatchObject({ situacao: 'nao_verificada', falha: 'a tabela não veio na página (o formato mudou?)' });
    const m = await item('meta-whatsapp');
    expect(m).toMatchObject({ situacao: 'nao_verificada', falha: 'a fonte não respondeu', conferidaEm: antes.conferidaEm });
    expect(m.achados).toEqual(antes.achados);
    expect((await item('anthropic')).falha).toBe('a fonte respondeu 403');
    svc.respostas = { [META.url]: { status: 200, texto: '<html>página nova sem a tabela</html>' }, [ANTH.url]: { status: 200, texto: MD_DA_ANTHROPIC } };
    await svc.vigiar();
    expect(await item('meta-whatsapp')).toMatchObject({ situacao: 'nao_verificada', falha: 'a tabela não veio na página (o formato mudou?)' });
    expect((await item('anthropic')).falha).toBeNull();
  });

  it('a decisão: fonte desconhecida, decisão torta e "não se aplica" sem dizer por quê são recusadas', async () => {
    await expect(svc.decidir('outra', 'conferida', '', 'R')).rejects.toThrow('Fonte desconhecida');
    await expect(svc.decidir(ANTH.id, 'apagar', '', 'R')).rejects.toThrow('Decisão inválida');
    await expect(svc.decidir(ANTH.id, 'nao_se_aplica', '  ', 'R')).rejects.toThrow('por que não se aplica');
    await limpar();
    await expect(svc.decidir(ANTH.id, 'conferida', '', 'R')).rejects.toThrow('ainda não foi lida');
  });

  it('a busca vai só às URLs do código', async () => {
    expect(new Set(svc.buscadas)).toEqual(new Set([META.url, ANTH.url, NODE.url, ELECTRON.url, FLUTTER.url]));
  });
});

// O e-mail à Diretoria quando uma dependência vence (decisão do dono de 17/12/2026; mig 579). As tabelas são só da nuvem
// (e a da Diretoria, mig 123, também): num schema próprio, como a spec do vigia de código — o banco do CI é de loja. O
// e-mail é trocado por um registro e o IBPT por uma lista (nada de rede nem de loja fiscal no teste).
class DependenciasDoAviso extends DependenciasService {
  respostas: Record<string, RespostaDaFonte> = {};
  ibpt: StatusIbptUf[] = [];
  ligado = true;
  falhar = false;
  enviados: Array<{ para: string; assunto: string; html: string; texto: string }> = [];
  protected async buscar(url: string): Promise<RespostaDaFonte> {
    return this.respostas[url] ?? null;
  }
  protected async statusDoIbpt(): Promise<StatusIbptUf[]> {
    return this.ibpt;
  }
  protected emailLigado(): boolean {
    return this.ligado;
  }
  protected async mandarEmail(para: string, assunto: string, html: string, texto: string): Promise<boolean> {
    if (this.falhar) return false;
    this.enviados.push({ para, assunto, html, texto });
    return true;
  }
}

const ufDoIbpt = (uf: string, situacao: StatusIbptUf['situacao'], lojasDependentes: number): StatusIbptUf => ({
  uf,
  lojas: Math.max(1, lojasDependentes),
  lojasDependentes,
  vigente: null,
  proxima: null,
  diasParaVencer: null,
  situacao,
});

descrever('o e-mail à Diretoria quando uma dependência vence (Postgres, mig 579)', () => {
  const SCHEMA = `teste_dep_vencida_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public` });
  const db = drizzle(pool) as any;
  const svc = new DependenciasDoAviso(db);
  const q = async (s: string, p: unknown[] = []) => (await pool.query(s, p)).rows;
  const episodio = async (item: string) => (await q(`select item, email, tentativas, textos, avisado_em from dependencia_vencida where item = $1`, [item]))[0] ?? null;
  const situacao = async (id: string) => (await svc.lista()).itens.find((i: any) => i.id === id)!.situacao;

  beforeAll(async () => {
    await pool.query(`create schema ${SCHEMA}`);
    // Uma chamada por arquivo, como nas outras specs: o nome com "auth" seguido de outro texto na mesma linha o gitleaks
    // toma por chave (regra generic-api-key). A 579 duas vezes: é idempotente.
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '123_distribuicao_auth.sql'), 'utf8')));
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '423_dependencia_leitura.sql'), 'utf8')));
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '579_dependencia_vencida.sql'), 'utf8')));
    await pool.query(comTravaDaEmpresa(readFileSync(join(MIG, '579_dependencia_vencida.sql'), 'utf8')));
    await q(
      `insert into usuario_distribuicao (nome, email, senha_hash, perfil, ativo) values
         ('Rodrigo', 'rodrigo@exemplo.test', 'x', 'diretoria', true),
         ('Sócia', 'socia@exemplo.test', 'x', 'diretoria', true),
         ('Saiu', 'saiu@exemplo.test', 'x', 'diretoria', false),
         ('Técnica', 'tecnica@exemplo.test', 'x', 'tecnico', true)`,
    );
  });
  afterAll(async () => {
    await pool.query(apagarEsquemaDeTeste(SCHEMA));
    await pool.end();
  });
  beforeEach(() => {
    svc.enviados = [];
    svc.ligado = true;
    svc.falhar = false;
  });

  it('a dependência que vence manda UM e-mail à Diretoria ativa (sem o técnico nem quem saiu); a rodada seguinte não repete', async () => {
    // Saiu um boletim do Node na linha que a API roda: a leitura do dia marca "vencida".
    svc.respostas = { [NODE.url]: { status: 200, texto: indiceDoNode(BOLETIM_NOVO) } };
    await svc.vigiar([NODE]);
    expect(await situacao('node')).toBe('vencida');
    const r = await svc.avisarVencidas();
    expect(r).toEqual({ abriram: ['node'], fecharam: [], email: 'enviado' });
    expect(svc.enviados.map((e) => e.para).sort()).toEqual(['rodrigo@exemplo.test', 'socia@exemplo.test']);
    const [e] = svc.enviados;
    expect(e.assunto).toBe('Dependência vencida no Regem: Node.js');
    expect(e.texto).toContain(`abaixo da correção de segurança da linha ${MAIOR} (${MAIOR}.${MENOR + 1}.0`);
    expect(e.texto).toContain('/distribuicao');
    // O "desde" vem do banco em texto e sai como dia e hora (nunca "—").
    expect(e.texto).toMatch(/Node\.js · .+ — desde \d{2}\/\d{2}\D{1,3}\d{2}:\d{2}/);
    // O drizzle devolve o `timestamptz` em texto (ele troca o leitor do pg): basta não ser nulo.
    expect(await episodio('node')).toMatchObject({ email: 'enviado', tentativas: 1, avisado_em: expect.anything() });
    // A Meta e a Anthropic nunca foram lidas aqui ("nunca lida"): não abrem nem fecham nada.
    expect(await q(`select item from dependencia_vencida order by item`)).toEqual([{ item: 'node' }]);

    svc.enviados = [];
    expect(await svc.avisarVencidas()).toEqual({ abriram: [], fecharam: [], email: null });
    expect(svc.enviados).toEqual([]);
  });

  it('a leitura que falhou não fecha nem reabre o episódio ("não verificada" não é "em dia", V153)', async () => {
    svc.respostas = { [NODE.url]: null };
    await svc.vigiar([NODE]);
    expect(await situacao('node')).toBe('nao_verificada');
    expect(await svc.avisarVencidas()).toEqual({ abriram: [], fecharam: [], email: null });
    expect(await episodio('node')).toMatchObject({ email: 'enviado', tentativas: 1 });
    expect(svc.enviados).toEqual([]);
  });

  it('a leitura conclusiva que não está mais vencida fecha o episódio; vencer de novo manda outra vez', async () => {
    // O boletim saiu do índice: a leitura MUDOU, e a tela pede "a conferir" (não está mais vencida) — fecha o episódio.
    svc.respostas = { [NODE.url]: { status: 200, texto: indiceDoNode() } };
    await svc.vigiar([NODE]);
    expect(await situacao('node')).toBe('a_conferir');
    expect(await svc.avisarVencidas()).toEqual({ abriram: [], fecharam: ['node'], email: null });
    expect(await episodio('node')).toBeNull();

    svc.respostas = { [NODE.url]: { status: 200, texto: indiceDoNode(BOLETIM_NOVO) } };
    await svc.vigiar([NODE]);
    expect(await svc.avisarVencidas()).toEqual({ abriram: ['node'], fecharam: [], email: 'enviado' });
    expect(svc.enviados).toHaveLength(2);
  });

  it('IBPT: só a UF com loja que depende da tabela da DMS conta (ERR-1757); as que vencem juntas saem num e-mail só', async () => {
    // Só loja em homologação (nenhuma depende): a tela mostra, o e-mail não sai.
    svc.ibpt = [ufDoIbpt('MG', 'vencida', 0)];
    expect(await situacao('ibpt')).toBe('vencida');
    expect((await svc.avisarVencidas()).abriram).toEqual([]);
    expect(svc.enviados).toEqual([]);

    // Uma UF que depende sem tabela, e a Anthropic que deprecou um modelo em uso, na mesma leitura.
    svc.ibpt = [ufDoIbpt('MG', 'vencida', 0), ufDoIbpt('SP', 'sem_tabela', 2)];
    svc.respostas = { [ANTH.url]: { status: 200, texto: MD_COM_O_HAIKU_DEPRECADO } };
    await svc.vigiar([ANTH]);
    const r = await svc.avisarVencidas();
    expect([...r.abriram].sort()).toEqual(['anthropic', 'ibpt']);
    expect(r.email).toBe('enviado');
    expect(svc.enviados).toHaveLength(2); // as duas pessoas da Diretoria, um e-mail cada, com as duas dependências
    const [e] = svc.enviados;
    expect(e.assunto).toBe('2 dependências vencidas no Regem: Anthropic e IBPT');
    expect(e.texto).toContain('SP: sem tabela — envie em Atualizações.');
    expect(e.texto).toContain('claude-haiku-5-5');
    expect(e.texto).not.toContain('MG:');

    // A UF passou a ter tabela: o IBPT fecha; a Anthropic segue aberta.
    svc.ibpt = [ufDoIbpt('SP', 'ok', 2)];
    expect((await svc.avisarVencidas()).fecharam).toEqual(['ibpt']);
    expect(await episodio('anthropic')).toMatchObject({ email: 'enviado' });
  });

  it('falha no envio: tenta de novo até 3 vezes; sem a chave do e-mail, fica só na tela; o texto vai escapado no HTML', async () => {
    await q(`delete from dependencia_vencida`);
    await q(`insert into dependencia_vencida (item, nome, textos) values ('meta-whatsapp', 'WhatsApp · API oficial da Meta', '["A v25.0 vale até <b>29/07/2028</b>."]')`);
    svc.falhar = true;
    expect(await svc.enviarPendentes()).toBe('falhou');
    expect(await svc.enviarPendentes()).toBe('falhou');
    expect(await svc.enviarPendentes()).toBe('falhou');
    expect(await svc.enviarPendentes()).toBeNull(); // 3 tentativas: para
    expect(await episodio('meta-whatsapp')).toMatchObject({ email: 'falhou', tentativas: 3, avisado_em: null });

    await q(`update dependencia_vencida set email = 'pendente', tentativas = 0`);
    svc.falhar = false;
    svc.ligado = false;
    expect(await svc.enviarPendentes()).toBe('sem_chave');
    expect(await svc.enviarPendentes()).toBeNull();
    expect(svc.enviados).toEqual([]);

    await q(`update dependencia_vencida set email = 'falhou', tentativas = 1`);
    svc.ligado = true;
    expect(await svc.enviarPendentes()).toBe('enviado');
    expect(svc.enviados[0].html).toContain('&lt;b&gt;29/07/2028&lt;/b&gt;');
    expect(svc.enviados[0].html).not.toContain('<b>29');
  });

  it('duas rodadas ao mesmo tempo mandam um e-mail só; a vez parada há mais de 10 minutos volta', async () => {
    await q(`delete from dependencia_vencida`);
    await q(`insert into dependencia_vencida (item, nome) values ('anthropic', 'Anthropic · modelos de IA')`);
    const resultados = await Promise.all([svc.enviarPendentes(), svc.enviarPendentes()]);
    expect(resultados.filter(Boolean)).toEqual(['enviado']);
    expect(svc.enviados).toHaveLength(2);

    // A rodada que pegou a vez caiu no meio: a vez fica parada e volta depois de 10 minutos, com a contagem.
    await q(`update dependencia_vencida set email = 'enviando', pego_por = 'outra', pego_em = clock_timestamp() - interval '9 minutes', tentativas = 1`);
    expect(await svc.enviarPendentes()).toBeNull();
    await q(`update dependencia_vencida set pego_em = clock_timestamp() - interval '11 minutes'`);
    svc.enviados = [];
    expect(await svc.enviarPendentes()).toBe('enviado');
    expect(await episodio('anthropic')).toMatchObject({ email: 'enviado', tentativas: 2 });
    expect(svc.enviados).toHaveLength(2);
  });
});

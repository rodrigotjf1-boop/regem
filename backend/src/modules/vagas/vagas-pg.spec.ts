import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import * as bcrypt from 'bcryptjs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import * as schema from '../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { hojeISO } from '../../common/data';
import { chaveTelefone } from '../../common/telefone-chave';
import { ModuloService } from '../modulo/modulo.service';
import { ColaboradorService } from '../colaborador/colaborador.service';
import { VagasService } from './vagas.service';
import { VagasAvisoService } from './vagas-aviso.service';
import { DecisaoService } from './decisao/decisao.service';
import { MisterRelatoriosService } from '../mister/mister-relatorios.service';
import { fichaValida } from './vagas-exemplo-spec';
import { baseDoApp, paginaParaORobo } from './pagina-para-o-robo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Vagas e candidatos (F1, mig 389) contra Postgres de verdade: a página (nasce desligada), a ficha pública, o reenvio pelo
// mesmo WhatsApp, as recusas, o isolamento por empresa e loja, o histórico, "Apagar dados" (LGPD) e o expurgo. A 389 é
// @cloud-only: o banco do CI (de loja) não a tem — a spec aplica com a trava da empresa (ERR-329, ERR-377).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('vagas-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(90_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

descrever('vagas · página, ficha e base (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let svc: VagasService;
  const auditoria: any[] = [];
  const T = randomUUID();
  const T2 = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let lojaC = '';
  let codigo = '';
  const sufixo = randomUUID().slice(0, 6);
  const NOME_LOJA = `Burger Teste ${sufixo}`;
  const gerente = (tenantId = T) => ({ tenantId, colaboradorId: randomUUID(), categoria: 'gerente', nome: 'Ana Gerente' }) as any;

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const aplicar = (arq: string, forcar = false) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        // A 580 e a 581 só rodam se faltar a tabela delas (ERR-451): outra spec da cadeia pode já tê-las aplicado.
        const r: any =
          !forcar && (await migrationJaCriada(c, arq)) ? { pulada: true } : await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  const contar = async (tab: string, id: string) => Number((await q(`select count(*)::int as n from ${tab} where candidato_id = $1`, [id]))[0].n);

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    await aplicar('389_vagas_e_candidatos.sql');
    await aplicar('397_candidato_distancia.sql'); // F2: o serviço grava as colunas da distância (ERR-273: toda spec que monta a 389)
    await aplicar('427_candidato_confirmacao.sql'); // F3b: as colunas da confirmação da ficha (ERR-273)
    await aplicar('430_vaga_abertura.sql'); // F5a: as aberturas da página por dia e origem (ERR-273)
    // F4b parte 2: a fila do aviso pelo número de marketing (438) e o que ela confere — a lista de saída das ofertas
    // (226) e o modelo da Meta (227), as duas só da nuvem como a 389. As duas mexem também na `campanha`, que o banco de
    // loja não tem: daqui só os comandos da tabela que a fila lê (como `avisos-status-oficial-pg.spec.ts`).
    const daTabela = (arq: string, tabela: string) =>
      readFileSync(MIG(arq), 'utf8')
        // Os comentários saem ANTES do corte: um `;` dentro do comentário de uma coluna (a 300 tem) partiria o comando.
        .replace(/--[^\n]*/g, '')
        .split(';')
        .map((s) => s.trim())
        .filter((s) => /^(create|alter)\b/i.test(s) && new RegExp(`\\b${tabela}\\b`).test(s) && !/\bcampanha\b/i.test(s));
    // + o histórico do consentimento (300): o SAIR à resposta do aviso grava a saída das ofertas (`registrarSaida`).
    for (const s of [
      ...daTabela('226_campanha_marketing.sql', 'marketing_optout'),
      ...daTabela('227_whatsapp_template.sql', 'whatsapp_template'),
      ...daTabela('300_marketing_consentimento.sql', 'marketing_consentimento'),
    ])
      await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(s)));
    await aplicar('438_vaga_aviso.sql');
    // Frente 1 da contratação: a pré-entrevista, a decisão e o ajuste da loja (580) e a vaga CLT (581) — a lista, a ficha, a
    // decisão e o expurgo leem as duas (ERR-273). E o que o retorno da decisão confere: a conversa do WhatsApp (215, a janela
    // de 24 h da API oficial) e a pausa do robô (342, a equipe na conversa) — as duas também só da nuvem.
    await aplicar('580_pre_entrevista.sql');
    await aplicar('581_vaga_clt.sql');
    await repetirNaCorridaDeCatalogo(() => pool.query(comTravaDaEmpresa(readFileSync(MIG('215_whatsapp_mensagem.sql'), 'utf8'))));
    await aplicar('342_robo_pausa_e_config.sql');
    const registrar = {
      registrar: async (e: any) => void auditoria.push(e),
      registrarNaTransacao: async (_tx: any, e: any) => void auditoria.push(e),
    } as any;
    svc = new VagasService(db, registrar, new ModuloService(db, registrar), new ColaboradorService(db, registrar));
    await q(`insert into empresa (id, nome) values ($1, 'teste vagas'), ($2, 'outra empresa das vagas')`, [T, T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    [{ id: lojaC }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja C') returning id`, [T2]);
    await q(
      `insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico, logo_ref, documento)
       values ($1, $2, $3, true, $4, 'https://exemplo.test/logo.png', '11.222.333/0001-00')`,
      [T, lojaA, `tok-vagas-${randomUUID()}`, NOME_LOJA],
    );
    await q(`insert into cardapio_config (tenant_id, unidade_id, token, ativo, nome_publico) values ($1, $2, $3, true, $4)`, [
      T2, lojaC, `tok-vagas-${randomUUID()}`, NOME_LOJA,
    ]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of [T, T2]) {
      for (const tab of [
        'vaga_aviso', 'whatsapp_template', 'marketing_optout', 'marketing_consentimento', 'candidato_decisao', 'pre_entrevista',
        'candidato', 'vaga', 'contratacao_ajuste', 'whatsapp_mensagem', 'robo_pausa', 'senha_tentativa', 'colaborador',
        'perfil_acesso', 'vaga_abertura', 'vaga_qr', 'vaga_pagina', 'modulo_ativacao', 'cardapio_config', 'unidade',
      ])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(() => {
    auditoria.length = 0;
  });

  it('a 389 é idempotente e a conferência vem toda ok', async () => {
    const r: any = await aplicar('389_vagas_e_candidatos.sql', true);
    const conferencia = (Array.isArray(r) ? r[r.length - 1] : r).rows;
    expect(conferencia.length).toBeGreaterThanOrEqual(6);
    expect(conferencia.filter((l: any) => l.ok !== true)).toEqual([]);
  });

  it('a página nasce desligada: o público não acha; salvar cria o código e os QR iniciais', async () => {
    const p0 = await svc.pagina(T, lojaA);
    expect([p0.criada, p0.codigo, p0.pagina.ligada]).toEqual([false, null, false]);
    expect(p0.loja.nome).toBe(NOME_LOJA);
    await expect(svc.pagina(T, null)).rejects.toThrow(BadRequestException); // presidente na rede: escolher a loja

    const funcoes = p0.pagina.funcoes.map((f: any) =>
      f.codigo === 'gerencia' ? { ...f, aberta: false } : { ...f, salario: f.salario || 'R$ 1.900,00' },
    );
    const p1 = await svc.salvarPagina(gerente(), lojaA, { funcoes, beneficios: ['Vale-refeição: R$ 150,00'] });
    codigo = p1.codigo!;
    expect(codigo.startsWith('burger-teste')).toBe(true);
    expect(auditoria.map((a) => a.acao)).toEqual(['vagas.pagina.criada']);
    await expect(svc.paginaPublica(codigo)).rejects.toThrow(NotFoundException); // ainda desligada

    await svc.salvarPagina(gerente(), lojaA, { ligada: true });
    const pub: any = await svc.paginaPublica(codigo);
    expect(pub.loja).toEqual({ nome: NOME_LOJA, logoRef: 'https://exemplo.test/logo.png', logoEmoji: null });
    expect(pub.pagina.funcoes.map((f: any) => f.codigo)).toEqual(['chapeiro', 'auxiliar', 'atendimento', 'supervisao']);
    expect(pub.pagina.funcoes[0]).toEqual({ codigo: 'chapeiro', nome: 'Chapeiro(a)', salario: 'R$ 1.900,00', lideranca: false });
    expect(pub.termos.guarda).toContain(NOME_LOJA);
    // Nada além do que a loja publica: nem o documento da loja, nem ajustes internos.
    expect(JSON.stringify(pub)).not.toContain('11.222.333');
    expect(JSON.stringify(pub)).not.toContain('"aberta"');

    const qrs = await svc.qrs(T, lojaA);
    expect(qrs.map((x: any) => x.codigo)).toEqual(['instagram', 'anuncios', 'salao']);
  });

  it('o mesmo nome de loja em outra empresa ganha outro endereço — e a empresa de loja única salva sem escolher a loja', async () => {
    // Empresa de UMA loja: o UnidadeUnicaInterceptor zera a loja em uso (null) — a página é a da única loja (V86).
    const p = await svc.salvarPagina(gerente(T2), null, { ligada: true });
    expect(p.codigo).not.toBe(codigo);
    expect(p.codigo!.startsWith('burger-teste')).toBe(true);
    expect((await q(`select unidade_id from vaga_pagina where tenant_id = $1`, [T2])).map((x) => x.unidade_id)).toEqual([lojaC]);
    expect((await svc.qrs(T2, null)).map((x: any) => x.codigo)).toEqual(['instagram', 'anuncios', 'salao']);
    // Loja de OUTRA empresa ou id inválido: 404, nunca erro de chave no banco (500).
    await expect(svc.pagina(T, lojaC)).rejects.toThrow(NotFoundException);
    await expect(svc.salvarPagina(gerente(T), lojaC, { ligada: true })).rejects.toThrow(NotFoundException);
    await expect(svc.pagina(T, 'nao-e-um-id')).rejects.toThrow(NotFoundException);
  });

  let idMaria = '';
  it('recebe a ficha: grava experiências, cursos e histórico, e responde só o protocolo', async () => {
    const r = await svc.receberFicha(codigo, { ...fichaValida(), origem: 'salao' });
    expect(Object.keys(r).sort()).toEqual(['protocolo', 'reenvio']);
    expect(r.reenvio).toBe(false);
    expect(r.protocolo).toMatch(/^[A-Z2-9]{6}$/);

    const lista = await svc.lista(T, lojaA);
    expect(lista).toHaveLength(1);
    const l = lista[0];
    idMaria = l.id;
    expect([l.telefone, l.experiencias, l.temCarteira, l.jaLiderou, l.valorIda, l.valorVolta, l.origem, l.origemNome]).toEqual([
      '2133330000', 1, true, true, 4.7, 18, 'salao', 'Salão',
    ]);
    expect(l.funcoes).toEqual(['chapeiro', 'supervisao']);
    expect(l.meios).toEqual(['publico', 'uber']);

    // CI-14: a lista não leva idade, nascimento, sexo, endereço nem distância
    for (const k of ['idade', 'nascimento', 'sexo', 'cep', 'rua', 'numero', 'cidade', 'bairro', 'distanciaKm', 'minutosCarro']) expect(l).not.toHaveProperty(k);
    expect([l.situacao, l.parouNa, l.preCompleta, l.contato, l.noBanco]).toEqual(['novo', null, false, null, false]);
    expect(l.pendencias).toEqual([]); // a ficha da página não tem as respostas da pré-entrevista: nada a cobrar por elas

    const f: any = await svc.ficha(T, lojaA, idMaria);
    expect(f.maiorDe18).toBe(true);
    expect(f.bairro).toBe('Centro');
    for (const k of ['idade', 'nascimento', 'sexo', 'endereco', 'distancia', 'cep', 'cidade']) expect(f).not.toHaveProperty(k);
    const [gravada] = await q(`select nascimento, sexo, cep, numero, cidade, maior_de_18, banco_aceito_em from candidato where id = $1`, [idMaria]);
    expect(gravada).toEqual({ nascimento: null, sexo: null, cep: null, numero: null, cidade: null, maior_de_18: true, banco_aceito_em: null });
    expect(f.experiencias.map((x: any) => x.tipo).sort()).toEqual(['lideranca', 'trabalho']);
    expect(f.cursos).toEqual([{ nome: 'Barista', onde: 'SENAC', situacao: 'fazendo' }]);
    expect(f.historico.map((h: any) => h.tipo)).toEqual(['recebida']);
    expect(f.comunicacao.aceitaEm).toBeNull();
    const [{ esperado }] = await q(`select (($1::date + interval '12 months')::date)::text as esperado`, [hojeISO()]);
    expect(f.expurgoEm).toBe(esperado);
    expect((await svc.qrs(T, lojaA)).find((x: any) => x.codigo === 'salao')?.fichas).toBe(1);
  });

  it('o reenvio com o mesmo WhatsApp (com o 55) atualiza a MESMA ficha e troca as experiências', async () => {
    const antes = (await svc.ficha(T, lojaA, idMaria)) as any;
    const r = await svc.receberFicha(codigo, fichaValida({
      whatsapp: '+55 21 3333-0000',
      exps: [
        { empresa: 'A', funcao: 'Chapeiro', tempo: '2a', vinculo: 'carteira', atual: true },
        { empresa: 'B', funcao: 'Atendente', tempo: 'ate6m', vinculo: 'informal' },
      ],
      comunicacao: true,
    }));
    expect(r).toEqual({ protocolo: antes.protocolo, reenvio: true });
    const f: any = await svc.ficha(T, lojaA, idMaria);
    expect(f.experiencias.filter((x: any) => x.tipo === 'trabalho').map((x: any) => x.empresa)).toEqual(['A', 'B']);
    expect(f.historico.map((h: any) => h.tipo)).toEqual(['recebida', 'reenviada', 'comunicacao']);
    expect(f.comunicacao.aceitaEm).not.toBeNull();
    expect(f.origem).toBe('salao'); // o reenvio sem marca não apaga de onde veio

    await svc.receberFicha(codigo, fichaValida({ comunicacao: false }));
    const g: any = await svc.ficha(T, lojaA, idMaria);
    expect(g.comunicacao.canceladaEm).not.toBeNull();
    expect(g.historico.filter((h: any) => h.tipo === 'comunicacao').map((h: any) => h.texto)).toEqual([
      'Autorizou receber mensagens e e-mails',
      'Cancelou o recebimento de mensagens e e-mails',
    ]);
    expect(await svc.lista(T, lojaA)).toHaveLength(1);
  });

  it('pede o "18 anos ou mais?" e o consentimento; a menor de 18 manda a ficha (a decisão é que trava — CI-17); o campo-isca não grava', async () => {
    await expect(svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0101', maior_de_18: undefined }))).rejects.toThrow(
      BadRequestException,
    );
    await expect(svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0102', consentimento: false }))).rejects.toThrow(
      BadRequestException,
    );
    // o formulário antigo (com o nascimento): só o "18 ou mais" sai dele, a data não é guardada
    await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0101', maior_de_18: undefined, nascimento: '2012-01-01' }));
    const [menor] = await q(`select id, maior_de_18, nascimento from candidato where tenant_id = $1 and telefone = '2133330101'`, [T]);
    expect([menor.maior_de_18, menor.nascimento]).toEqual([false, null]);
    await q(`delete from candidato where id = $1`, [menor.id]);
    const isca = await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0103', site: 'http://spam' }));
    expect(isca.protocolo).toMatch(/^[A-Z2-9]{6}$/);
    expect(await svc.lista(T, lojaA)).toHaveLength(1);
    await expect(svc.receberFicha('nao-existe', fichaValida())).rejects.toThrow(NotFoundException);
  });

  it('com o módulo desligado na loja, a página pública some', async () => {
    await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, $2, 'vagas', false)`, [T, lojaA]);
    try {
      await expect(svc.paginaPublica(codigo)).rejects.toThrow(NotFoundException);
      await expect(svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0104' }))).rejects.toThrow(NotFoundException);
    } finally {
      await q(`delete from modulo_ativacao where tenant_id = $1 and modulo = 'vagas'`, [T]);
    }
    await expect(svc.paginaPublica(codigo)).resolves.toBeTruthy();
  });

  // F3: no assunto "vaga" em "Explica as vagas e manda o link", o robô explica a página da loja e manda o link — a mesma
  // régua da página pública (ligada e com o módulo ligado). Sem página, null: o robô deixa o recado.
  it('F3: a página que o robô explica — a ligada da loja, com o resumo e o link; desligada, sem módulo ou ambígua = null', async () => {
    const modulos = new ModuloService(db, { registrar: async () => {} } as any);
    const ligado = (t: string, u: string) => modulos.ativo(t, u, 'vagas');
    const p = await paginaParaORobo(db, T, lojaA, ligado);
    expect(p?.url).toBe(`${baseDoApp()}/v/${codigo}`);
    expect(p?.resumo).toContain('Funções abertas: Chapeiro(a) (R$ 1.900,00)');
    expect(p?.resumo).not.toContain('Gerência'); // fechada na página
    expect(p?.resumo).toContain('Benefícios: Vale-refeição: R$ 150,00.');
    // O cardápio da empresa inteira: a única página ligada da empresa. A loja B não tem página.
    expect((await paginaParaORobo(db, T, null, ligado))?.url).toBe(p?.url);
    expect(await paginaParaORobo(db, T, lojaB, ligado)).toBeNull();
    // A outra empresa tem a página dela (lojaC): nunca a desta.
    expect((await paginaParaORobo(db, T2, null, ligado))?.url).not.toBe(p?.url);
    // Módulo desligado na loja.
    await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, $2, 'vagas', false)`, [T, lojaA]);
    try {
      expect(await paginaParaORobo(db, T, lojaA, ligado)).toBeNull();
    } finally {
      await q(`delete from modulo_ativacao where tenant_id = $1 and modulo = 'vagas'`, [T]);
    }
    // Duas páginas ligadas na empresa e o cardápio da empresa inteira: o robô não escolhe a loja.
    await svc.salvarPagina(gerente(), lojaB, { ligada: true });
    try {
      expect(await paginaParaORobo(db, T, null, ligado)).toBeNull();
      expect((await paginaParaORobo(db, T, lojaA, ligado))?.url).toBe(p?.url);
    } finally {
      await q(`delete from vaga_qr where tenant_id = $1 and unidade_id = $2`, [T, lojaB]);
      await q(`delete from vaga_pagina where tenant_id = $1 and unidade_id = $2`, [T, lojaB]);
    }
    // Desligada: null; ligada de novo, volta.
    await svc.salvarPagina(gerente(), lojaA, { ligada: false });
    try {
      expect(await paginaParaORobo(db, T, lojaA, ligado)).toBeNull();
    } finally {
      await svc.salvarPagina(gerente(), lojaA, { ligada: true });
    }
    expect((await paginaParaORobo(db, T, lojaA, ligado))?.url).toBe(p?.url);
  });

  it('cada loja só vê as próprias fichas; o presidente na rede vê todas as da empresa', async () => {
    expect((await svc.lista(T2, null)).map((l: any) => l.id)).not.toContain(idMaria);
    await expect(svc.ficha(T, lojaB, idMaria)).rejects.toThrow(NotFoundException);
    await expect(svc.ficha(T2, null, idMaria)).rejects.toThrow(NotFoundException);
    await expect(svc.mudarSituacao(gerente(T2), null, idMaria, { situacao: 'analise' })).rejects.toThrow(NotFoundException);
    const rede = await svc.lista(T, null);
    expect(rede.map((l: any) => l.id)).toContain(idMaria);
    expect(rede.find((l: any) => l.id === idMaria)?.loja).toBe('Loja A');
  });

  it('situação, anotação e entrevista entram no histórico; a situação vai à auditoria', async () => {
    await svc.mudarSituacao(gerente(), lojaA, idMaria, { situacao: 'analise' });
    await svc.mudarSituacao(gerente(), lojaA, idMaria, { situacao: 'analise' }); // a mesma: nada novo
    await expect(svc.mudarSituacao(gerente(), lojaA, idMaria, { situacao: 'demitido' })).rejects.toThrow(BadRequestException);
    expect(auditoria.map((a) => [a.acao, a.detalhe])).toEqual([['candidato.situacao', { de: 'novo', para: 'analise' }]]);
    await svc.anotar(gerente(), lojaA, idMaria, { texto: 'Comunicativa, já usou chapa a gás.' });
    await svc.marcarEntrevista(gerente(), lojaA, idMaria, { quando: '2026-11-14T18:00:00.000Z' });
    const f: any = await svc.ficha(T, lojaA, idMaria);
    expect(f.situacao).toBe('entrevista');
    expect(new Date(f.entrevistaEm).toISOString()).toBe('2026-11-14T18:00:00.000Z');
    const ultimos = f.historico.slice(-4).map((h: any) => [h.tipo, h.de, h.para, h.autorNome]);
    expect(ultimos).toEqual([
      ['situacao', 'novo', 'analise', 'Ana Gerente'],
      ['anotacao', null, null, 'Ana Gerente'],
      ['situacao', 'analise', 'entrevista', 'Ana Gerente'],
      ['entrevista', null, '2026-11-14T18:00:00.000Z', 'Ana Gerente'],
    ]);
  });

  // F4: Contratar cria o colaborador com o que a ficha tem, pelo MESMO cadastro de Cadastros › Colaboradores.
  it('F4: Contratar cria o colaborador e liga a ficha — com "Cadastros", uma vez só; a recusa do cadastro devolve a situação', async () => {
    const funcoes: string[] = [];
    const fichas: string[] = [];
    const colaboradores: string[] = [];
    const comCadastros = () => ({ ...gerente(), permissoes: { candidatos: true, cadastros: true } }) as any;
    try {
      const [{ id: chapeiro }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Chapeiro', 'execucao') returning id`, [T]);
      const [{ id: gerencia }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Supervisor de cozinha', 'gerente') returning id`, [T]);
      funcoes.push(chapeiro, gerencia);
      const r = await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0150', nome: 'Joana Contratada Teste' }));
      const [{ id }] = await q(`select id from candidato where tenant_id = $1 and protocolo = $2`, [T, r.protocolo]);
      fichas.push(id);

      // "Contratado" pela situação comum: não — é o Contratar que cria o colaborador.
      await expect(svc.mudarSituacao(gerente(), lojaA, id, { situacao: 'contratado' })).rejects.toThrow('use "Contratar"');
      // Gerente sem "Cadastros": recusa, e a ficha fica como estava.
      await expect(svc.contratar(gerente(), lojaA, id)).rejects.toThrow(ForbiddenException);
      expect((await q(`select situacao from candidato where id = $1`, [id]))[0].situacao).toBe('novo');

      auditoria.length = 0;
      const c = await svc.contratar(comCadastros(), lojaA, id);
      colaboradores.push(c.colaboradorId);
      // A ficha de exemplo: Chapeiro e Supervisão, "tanto faz" na 12x36 → CLT na 12x36, com a função Chapeiro da loja.
      expect(c).toMatchObject({ ok: true, funcao: 'Chapeiro(a)', funcaoAchada: true, vinculo: 'clt', jornadaTipo: '12x36' });
      const [col] = await q(`select nome, vinculo, jornada_tipo, unidade_id from colaborador where id = $1`, [c.colaboradorId]);
      expect(col).toEqual({ nome: 'Joana Contratada Teste', vinculo: 'clt', jornada_tipo: '12x36', unidade_id: lojaA });
      expect((await q(`select funcao_id from colaborador_funcao where colaborador_id = $1`, [c.colaboradorId])).map((x) => x.funcao_id)).toEqual([chapeiro]);
      expect((await q(`select situacao, colaborador_id from candidato where id = $1`, [id]))[0]).toEqual({ situacao: 'contratado', colaborador_id: c.colaboradorId });
      expect(auditoria.map((a) => a.acao)).toContain('candidato.contratado');
      const f: any = await svc.ficha(T, lojaA, id);
      expect(f.historico.at(-1)).toMatchObject({ tipo: 'situacao', de: 'novo', para: 'contratado' });
      // Uma vez só: a segunda vez recusa e não cria outro colaborador.
      await expect(svc.contratar(comCadastros(), lojaA, id)).rejects.toThrow(ConflictException);
      expect((await q(`select count(*)::int as n from colaborador where tenant_id = $1 and nome = 'Joana Contratada Teste'`, [T]))[0].n).toBe(1);

      // A recusa do cadastro (gerente não cadastra gerente): a ficha volta à situação de antes e nenhum colaborador nasce.
      const r2 = await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0151', nome: 'Paulo Gerente Teste', funcoes: ['supervisao'], tipo: 'fixa', escala: '5x2' }));
      const [{ id: id2 }] = await q(`select id from candidato where tenant_id = $1 and protocolo = $2`, [T, r2.protocolo]);
      fichas.push(id2);
      // Aprovado vem da decisão com o PIN (frente 1); aqui, direto no banco — o Contratar é o que se testa.
      await q(`update candidato set situacao = 'aprovado' where id = $1`, [id2]);
      await expect(svc.contratar(comCadastros(), lojaA, id2)).rejects.toThrow(ForbiddenException);
      expect((await q(`select situacao, colaborador_id from candidato where id = $1`, [id2]))[0]).toEqual({ situacao: 'aprovado', colaborador_id: null });
      expect((await q(`select count(*)::int as n from colaborador where tenant_id = $1 and nome = 'Paulo Gerente Teste'`, [T]))[0].n).toBe(0);
    } finally {
      for (const c of colaboradores) {
        await q(`delete from colaborador_funcao where colaborador_id = $1`, [c]).catch(() => {});
        await q(`delete from colaborador where id = $1`, [c]).catch(() => {});
      }
      for (const id of fichas) await q(`delete from candidato where id = $1`, [id]).catch(() => {});
      for (const id of funcoes) await q(`delete from funcao where id = $1`, [id]).catch(() => {});
    }
  });

  // F5b: a condução dos aprovados (protótipo aprovado em 15/11/2026): o valor que informaram × os dias da escala.
  it('F5b: a condução soma os aprovados e os contratados nos últimos 30 dias da loja; sem valor ou escala a definir, fora da soma', async () => {
    const fichas: string[] = [];
    const colaboradores: string[] = [];
    const nova = async (extra: Record<string, any>) => {
      const r = await svc.receberFicha(codigo, fichaValida(extra));
      const [{ id }] = await q(`select id from candidato where tenant_id = $1 and protocolo = $2`, [T, r.protocolo]);
      fichas.push(id);
      return id as string;
    };
    const contratadoHa = async (id: string, dias: number, colaborador: string | null = null) => {
      await q(`update candidato set situacao = 'contratado', colaborador_id = $2 where id = $1`, [id, colaborador]);
      await q(
        `insert into candidato_evento (candidato_id, tenant_id, tipo, de, para, texto, criado_em)
         values ($1, $2, 'situacao', 'aprovado', 'contratado', 'Contratado', now() - make_interval(days => $3::int))`,
        [id, T, dias],
      );
    };
    try {
      // 12x36 (a ficha de exemplo: R$ 4,70 + R$ 18,00 = R$ 22,70 por dia) → 15 dias = R$ 340,50.
      const doze = await nova({ whatsapp: '(21) 3333-0160', nome: 'Ana Doze Teste' });
      // Horista de sexta, sábado e domingo, R$ 5 + R$ 5 → 3 × 4,3 = 12,9 dias = R$ 129,00.
      const horista = await nova({ whatsapp: '(21) 3333-0161', nome: 'Bruno Horista Teste', tipo: 'horista', dias: ['sex', 'sab', 'dom'], valor_ida: '5,00', valor_volta: '5,00' });
      // Vaga fixa "12x36 ou 5x2": a escala ainda é a definir — aparece, fora da soma.
      const tanto = await nova({ whatsapp: '(21) 3333-0162', nome: 'Carla Tanto Teste', tipo: 'fixa', escala: 'tanto' });
      // A pé, sem valor informado — aparece, fora da soma.
      const ape = await nova({ whatsapp: '(21) 3333-0163', nome: 'Davi Ape Teste', meio: ['pe'], conducoes: null, uber_motivo: '', valor_ida: '', valor_volta: '' });
      // Aprovado vem da decisão com o PIN (frente 1); aqui, direto no banco — a conta da condução é o que se testa.
      await q(`update candidato set situacao = 'aprovado' where id = any($1::uuid[])`, [[doze, horista, tanto, ape]]);
      // Contratado há 10 dias, com o colaborador na 5x2 (a jornada combinada vale sobre a escala da ficha): 22 dias.
      const [{ id: col }] = await q(`insert into colaborador (tenant_id, nome, jornada_tipo, unidade_id) values ($1, 'Eva Contratada Teste', '5x2', $2) returning id`, [T, lojaA]);
      colaboradores.push(col);
      const contratado = await nova({ whatsapp: '(21) 3333-0164', nome: 'Eva Contratada Teste' });
      await contratadoHa(contratado, 10, col);
      // Contratado há 40 dias e ficha nova: não entram.
      const antigo = await nova({ whatsapp: '(21) 3333-0165', nome: 'Fabio Antigo Teste' });
      await contratadoHa(antigo, 40);
      const novo = await nova({ whatsapp: '(21) 3333-0166', nome: 'Gil Novo Teste' });

      const r: any = await svc.conducao(T, lojaA);
      const ids = r.pessoas.map((p: any) => p.id);
      expect(ids).toEqual(expect.arrayContaining([doze, horista, tanto, ape, contratado]));
      expect(ids).not.toContain(antigo);
      expect(ids).not.toContain(novo);
      const de = (id: string) => r.pessoas.find((p: any) => p.id === id);
      expect(de(doze)).toMatchObject({ porDia: 22.7, diasNoMes: 15, porMes: 340.5, escala: '12x36', motivo: null });
      expect(de(horista)).toMatchObject({ porDia: 10, diasNoMes: 12.9, porMes: 129, escala: 'horista', motivo: null });
      expect(de(tanto)).toMatchObject({ porMes: null, motivo: 'escala_a_definir' });
      expect(de(ape)).toMatchObject({ porDia: null, porMes: null, motivo: 'sem_valor' });
      expect(de(contratado)).toMatchObject({ situacao: 'contratado', diasNoMes: 22, porMes: 499.4, escala: '5x2' });
      expect(r).toMatchObject({ porMes: 968.9, porDia: 55.4, somadas: 3, foraDaSoma: 2 });
      // Outra loja e outra empresa não veem; o presidente na rede vê as da empresa.
      expect((await svc.conducao(T, lojaB)).pessoas.map((p: any) => p.id)).not.toContain(doze);
      expect((await svc.conducao(T2, null)).pessoas.map((p: any) => p.id)).not.toContain(doze);
      expect((await svc.conducao(T, null)).pessoas.map((p: any) => p.id)).toContain(doze);
    } finally {
      for (const id of fichas) await q(`delete from candidato where id = $1`, [id]).catch(() => {});
      for (const c of colaboradores) await q(`delete from colaborador where id = $1`, [c]).catch(() => {});
    }
  });

  // F4c: o resumo das fichas novas pelo Mister. A leitura (`fichasDaPessoa`) mora no serviço dos relatórios, mas o banco é o
  // das vagas: o teste fica nesta spec, que já aplica a cadeia 389 → 397 → 427 (ERR-451). O escopo do Mister e o módulo de
  // vagas são dublês — o fluxo do relatório (a vez, o convite, o toque) está na spec do Mister.
  it('F4c: as fichas novas da janela, só das lojas que a pessoa vê, com a permissão e o módulo; nome com a inicial, sem telefone', async () => {
    const fichas: string[] = [];
    const paginaAntes = (await q(`select funcoes from vaga_pagina where tenant_id = $1 and unidade_id = $2`, [T, lojaA]))[0].funcoes;
    const nova = async (whatsapp: string, nome: string, recebido: string, extra: Record<string, any> = {}, onde: { tenant?: string; loja?: string } = {}) => {
      const r = await svc.receberFicha(codigo, fichaValida({ whatsapp, nome, ...extra }));
      const [{ id }] = await q(`select id from candidato where tenant_id = $1 and protocolo = $2`, [T, r.protocolo]);
      fichas.push(id);
      await q(
        `update candidato set recebido_em = ($2::timestamp at time zone 'America/Sao_Paulo'), tenant_id = $3, unidade_id = $4 where id = $1`,
        [id, recebido, onde.tenant ?? T, onde.loja ?? lojaA],
      );
      return id as string;
    };
    let escopo: any = null;
    let desligada = '';
    const relatorios = new MisterRelatoriosService(
      db,
      null as any,
      null as any,
      { escopo: async () => escopo } as any,
      null as any,
      undefined,
      // Os dois caminhos do módulo com a mesma regra: o de uma loja e o de várias de uma vez (DES-R1-18).
      {
        ativo: async (_t: string, loja: string, modulo: string) => modulo === 'vagas' && loja !== desligada,
        ativoNasLojas: async (_t: string, lojas: string[], modulo: string) => new Map(lojas.map((l) => [l, modulo === 'vagas' && l !== desligada])),
      } as any,
    );
    const devido = { referencia: '2026-03-11', ate: '2026-03-11', hora: '09:00' };
    const presidente = { nivel: 'presidente', nome: 'Ana Paula', semLoja: false, permissoes: {}, lojas: [{ id: lojaA, nome: 'Loja A' }, { id: lojaB, nome: 'Loja B' }] };
    try {
      const a1 = await nova('(21) 3333-0170', 'Bruno Silva Santos', '2026-03-10 10:00', { funcoes: ['chapeiro'], tipo: 'fixa', escala: '12x36', comeca: 'imediato' });
      await q(`update candidato set distancia_km = 4.2 where id = $1`, [a1]);
      await nova('(21) 3333-0171', 'Larissa Moura', '2026-03-11 08:59', { funcoes: ['auxiliar'], tipo: 'horista', dias: ['sex', 'sab'] });
      await nova('(21) 3333-0172', 'Fora Depois Teste', '2026-03-11 09:00'); // = o fim da janela: fica para o dia seguinte
      await nova('(21) 3333-0173', 'Fora Antes Teste', '2026-03-10 08:59');
      await nova('(21) 3333-0174', 'Kaua Pereira', '2026-03-10 12:00', { funcoes: ['chapeiro'], tipo: 'fixa', escala: '5x2' }, { loja: lojaB });
      await nova('(21) 3333-0175', 'Outra Empresa Teste', '2026-03-10 12:00', {}, { tenant: T2, loja: lojaC });
      // A página da loja A passa a chamar o chapeiro de outro jeito: o nome dela vence o de fábrica (a "auxiliar", que
      // sai da página, fica com o nome de fábrica).
      await q(`update vaga_pagina set funcoes = $3::jsonb where tenant_id = $1 and unidade_id = $2`, [
        T, lojaA, JSON.stringify([{ codigo: 'chapeiro', nome: 'Chapeiro de lanche', salario: '', lideranca: false, aberta: true }]),
      ]);

      // Presidente: as duas lojas, na ordem de chegada, com a loja em cada linha.
      escopo = presidente;
      const r1 = await relatorios.fichasDaPessoa(T, 'c', 't', devido);
      expect(r1?.total).toBe(3);
      const linhas1 = r1!.texto.split('\n');
      expect(linhas1[0]).toBe('Bom dia, Ana! Chegaram *3 fichas novas* nas Páginas de vagas das suas lojas desde ontem às 9h:');
      expect(linhas1.filter((l) => l.startsWith('• '))).toEqual([
        '• Bruno S. — Chapeiro de lanche · 12x36 · começa já · Loja A',
        '• Kaua P. — Chapeiro(a) · 5x2 · Loja B',
        '• Larissa M. — Auxiliar de cozinha · horista · Loja A',
      ]);
      expect(r1!.texto).toMatch(/Ver as fichas: https?:\/\/\S+\/candidatos$/);
      // Telefone e endereço ficam no Regem.
      expect(r1!.texto).not.toMatch(/3333|0170|Rua|rua /);

      // O módulo de vagas desligado na loja B: só a loja A.
      desligada = lojaB;
      const r2 = await relatorios.fichasDaPessoa(T, 'c', 't', devido);
      expect(r2?.total).toBe(2);
      expect(r2!.texto).toContain('Chegaram *2 fichas novas* na Página de vagas da Loja A desde ontem às 9h:');
      desligada = '';

      // Gerente da loja A: com a permissão Candidatos vê as dela; sem, nada.
      escopo = { ...presidente, nivel: 'gerente', nome: 'Carlos', lojas: [{ id: lojaA, nome: 'Loja A' }], permissoes: { candidatos: true } };
      expect((await relatorios.fichasDaPessoa(T, 'c', 't', devido))?.total).toBe(2);
      escopo = { ...escopo, permissoes: { candidatos: false } };
      expect(await relatorios.fichasDaPessoa(T, 'c', 't', devido)).toBeNull();
      // Sem acesso ao Mister ou sem loja: nada.
      escopo = null;
      expect(await relatorios.fichasDaPessoa(T, 'c', 't', devido)).toBeNull();
      escopo = { ...presidente, semLoja: true };
      expect(await relatorios.fichasDaPessoa(T, 'c', 't', devido)).toBeNull();

      // Dia sem ficha: nada (o resumo não sai).
      escopo = presidente;
      expect(await relatorios.fichasDaPessoa(T, 'c', 't', { referencia: '2026-03-20', ate: '2026-03-20', hora: '09:00' })).toBeNull();
      // Em UTC a janela é a mesma: o horário é o da operação, escrito na consulta (V46).
      const c = await pool.connect();
      try {
        await c.query(`set timezone = 'UTC'`);
        const dbUtc = drizzle(c as any, { schema });
        const ligados = { ativo: async () => true, ativoNasLojas: async (_t: string, lojas: string[]) => new Map(lojas.map((l) => [l, true])) };
        const emUtc = new MisterRelatoriosService(dbUtc, null as any, null as any, { escopo: async () => presidente } as any, null as any, undefined, ligados as any);
        expect((await emUtc.fichasDaPessoa(T, 'c', 't', devido))?.total).toBe(3);
      } finally {
        await c.query(`reset timezone`).catch(() => {});
        c.release();
      }

      // Frente 1: a pré-entrevista que ainda não terminou fica de fora; a que começou antes da janela e terminou dentro
      // dela conta pela hora em que terminou (senão não sairia em resumo nenhum); a que terminou depois fica para amanhã.
      const emCurso = await nova('(21) 3333-0176', 'Em Curso Teste', '2026-03-10 15:00', { funcoes: ['chapeiro'] });
      await q(`update candidato set situacao = 'pre_entrevista' where id = $1`, [emCurso]);
      const terminou = await nova('(21) 3333-0177', 'Rita Alves', '2026-03-10 08:50', { funcoes: ['chapeiro'], tipo: 'horista', dias: ['sex'] });
      await q(`update candidato set pre_concluida_em = ('2026-03-10 09:10'::timestamp at time zone 'America/Sao_Paulo') where id = $1`, [terminou]);
      const depois = await nova('(21) 3333-0178', 'Fora Concluida Teste', '2026-03-11 08:00', { funcoes: ['chapeiro'] });
      await q(`update candidato set pre_concluida_em = ('2026-03-11 09:05'::timestamp at time zone 'America/Sao_Paulo') where id = $1`, [depois]);
      const r3 = await relatorios.fichasDaPessoa(T, 'c', 't', devido);
      expect(r3?.total).toBe(4);
      expect(r3!.texto.split('\n').filter((l) => l.startsWith('• '))[0]).toBe('• Rita A. — Chapeiro de lanche · horista · Loja A');
      expect(r3!.texto).not.toMatch(/Em C\.|Fora C\./);
    } finally {
      for (const id of fichas) await q(`delete from candidato where id = $1`, [id]).catch(() => {});
      await q(`update vaga_pagina set funcoes = $3::jsonb where tenant_id = $1 and unidade_id = $2`, [T, lojaA, JSON.stringify(paginaAntes)]);
    }
  });

  // DES-R1-18 (auditoria de Desempenho R1, 04/12/2026): o resumo das fichas conferia o módulo de vagas LOJA POR LOJA — 2 a 3
  // consultas por loja (o plano, a linha da loja e, sem ela, a da rede): 100 lojas = 275. Agora uma consulta só, pela regra
  // do `ModuloService` (`ativoNasLojas`). O módulo de verdade com o acesso ao banco contado (sem relógio); 25% das lojas com
  // escolha própria; a rede desligada e depois sem escolha (o padrão). As fichas saem iguais às da régua (o `ativo` loja a loja).
  it('DES-R1-18: o módulo de vagas das lojas da pessoa numa consulta só (antes 2 a 3 por loja), com as mesmas fichas', async () => {
    const poolContado = new Pool({ connectionString: URL_PG });
    const consultas: string[] = [];
    const queryOriginal = poolContado.query.bind(poolContado) as any;
    (poolContado as any).query = (...args: any[]) => {
      const a = args[0];
      consultas.push(typeof a === 'string' ? a : String(a?.text ?? ''));
      return queryOriginal(...args);
    };
    const registrar = { registrar: async () => {} } as any;
    const contado = new ModuloService(drizzle(poolContado, { schema }) as any, registrar);
    const regua = new ModuloService(db, registrar);
    // A régua: o `ativo` loja por loja (o caminho de antes), nos dois formatos que o serviço pode chamar.
    const pelaRegua = {
      ativo: (t: string, u: string, m: string) => regua.ativo(t, u, m),
      ativoNasLojas: async (t: string, lojas: string[], m: string) => {
        const r = new Map<string, boolean>();
        for (const l of lojas) r.set(l, await regua.ativo(t, l, m));
        return r;
      },
    };
    let escopo: any = null;
    const relatorios = (m: any) => new MisterRelatoriosService(db, null as any, null as any, { escopo: async () => escopo } as any, null as any, undefined, m);
    const fichas: string[] = [];
    const extras: string[] = [];
    const devido = { referencia: '2026-03-11', ate: '2026-03-11', hora: '09:00' };
    const nova = async (whatsapp: string, nome: string, loja: string) => {
      const r = await svc.receberFicha(codigo, fichaValida({ whatsapp, nome }));
      const [{ id }] = await q(`select id from candidato where tenant_id = $1 and protocolo = $2`, [T, r.protocolo]);
      fichas.push(id);
      await q(`update candidato set recebido_em = ('2026-03-10 15:00'::timestamp at time zone 'America/Sao_Paulo'), unidade_id = $2 where id = $1`, [id, loja]);
    };
    try {
      extras.push(
        ...(await q(`insert into unidade (tenant_id, nome) select $1, 'Loja extra ' || lpad(g::text, 3, '0') from generate_series(1, 100) g returning id`, [T])).map(
          (r) => r.id as string,
        ),
      );
      const escolhidas = extras.filter((_, i) => i % 4 === 0); // 25 lojas
      await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) select $1, u, 'vagas', a from unnest($2::uuid[], $3::bool[]) x(u, a)`, [
        T,
        escolhidas,
        escolhidas.map((_, i) => i % 2 === 0),
      ]);
      // Uma ficha na Loja A (sem escolha), numa extra ligada pela escolha e numa extra desligada pela escolha.
      await nova('(21) 3333-0285', 'Ana Loja A', lojaA);
      await nova('(21) 3333-0286', 'Beto Ligada', escolhidas[0]);
      await nova('(21) 3333-0287', 'Caio Desligada', escolhidas[1]);
      escopo = { nivel: 'presidente', nome: 'Ana Paula', semLoja: false, permissoes: {}, lojas: [{ id: lojaA, nome: 'Loja A' }, ...extras.map((id, i) => ({ id, nome: `Extra ${i + 1}` }))] };
      const doModulo = () => consultas.filter((s) => /\b(modulo_ativacao|ativacao)\b/.test(s)).length;

      // Sem a linha da rede (o padrão: ligado): só a extra desligada pela escolha fica de fora.
      consultas.length = 0;
      const r1 = await relatorios(contado).fichasDaPessoa(T, 'c', 't', devido);
      expect(doModulo()).toBe(1); // antes: 101 + 101 + 76 = 278
      expect(r1).toEqual(await relatorios(pelaRegua).fichasDaPessoa(T, 'c', 't', devido));
      expect(r1?.total).toBe(2);
      expect(r1!.texto).toContain('Beto L.');
      expect(r1!.texto).not.toContain('Caio D.');

      // A rede desligada: só as lojas com escolha "ligada" (a Loja A sai também).
      await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, null, 'vagas', false)`, [T]);
      consultas.length = 0;
      const r2 = await relatorios(contado).fichasDaPessoa(T, 'c', 't', devido);
      expect(doModulo()).toBe(1);
      expect(r2).toEqual(await relatorios(pelaRegua).fichasDaPessoa(T, 'c', 't', devido));
      expect(r2?.total).toBe(1);

      // Nenhuma loja ligada: nada.
      escopo = { ...escopo, lojas: [{ id: escolhidas[1], nome: 'Extra desligada' }] };
      consultas.length = 0;
      expect(await relatorios(contado).fichasDaPessoa(T, 'c', 't', devido)).toBeNull();
      expect(doModulo()).toBe(1);
      // Sem loja nenhuma no escopo: nenhuma consulta ao módulo.
      escopo = { ...escopo, lojas: [] };
      consultas.length = 0;
      expect(await relatorios(contado).fichasDaPessoa(T, 'c', 't', devido)).toBeNull();
      expect(doModulo()).toBe(0);
    } finally {
      for (const id of fichas) await q(`delete from candidato where id = $1`, [id]).catch(() => {});
      await q(`delete from modulo_ativacao where tenant_id = $1 and modulo = 'vagas'`, [T]).catch(() => {});
      if (extras.length) await q(`delete from unidade where id = any($1::uuid[])`, [extras]).catch(() => {});
      await poolContado.end();
    }
  });

  // F5a (mig 430): de onde vêm as fichas — a página aberta soma; a tela lê o período por origem.
  it('F5a: as aberturas somam certo ao mesmo tempo, na origem que conta; a tela lê aberturas e fichas do período por origem', async () => {
    const fichas: string[] = [];
    const hoje = hojeISO();
    const diaHa = (n: number) => {
      const d = new Date(`${hoje}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() - n);
      return d.toISOString().slice(0, 10);
    };
    try {
      await q(`delete from vaga_abertura where tenant_id = $1`, [T]);
      // 20 aberturas ao mesmo tempo pelo QR do salão somam 20 (uma gravação só, sem ler antes); o canal do robô conta no
      // dele; a origem inventada e a sem origem caem no "link sem origem".
      await Promise.all(Array.from({ length: 20 }, () => svc.contarAbertura(codigo, { origem: 'salao' })));
      await svc.contarAbertura(codigo, { origem: 'whatsapp' });
      await svc.contarAbertura(codigo, { origem: 'nao-existe' });
      await svc.contarAbertura(codigo, {});
      expect(await q(`select origem, aberturas, dia::text as dia from vaga_abertura where tenant_id = $1 order by origem`, [T])).toEqual([
        { origem: '', aberturas: 2, dia: hoje },
        { origem: 'salao', aberturas: 20, dia: hoje },
        { origem: 'whatsapp', aberturas: 1, dia: hoje },
      ]);
      // Página desconhecida ou desligada: "não encontrada", nada grava.
      await expect(svc.contarAbertura('nao-existe-esta', { origem: 'salao' })).rejects.toThrow(NotFoundException);
      await svc.salvarPagina(gerente(), lojaA, { ligada: false });
      await expect(svc.contarAbertura(codigo, { origem: 'salao' })).rejects.toThrow(NotFoundException);
      await svc.salvarPagina(gerente(), lojaA, { ligada: true });
      expect(Number((await q(`select sum(aberturas)::int as n from vaga_abertura where tenant_id = $1`, [T]))[0].n)).toBe(23);

      // Dias passados: 10 dias atrás entra nos 30; 40 dias atrás, só nos 90.
      await q(`insert into vaga_abertura (tenant_id, unidade_id, dia, origem, aberturas) values ($1, $2, $3::date, 'salao', 5), ($1, $2, $4::date, 'salao', 100)`, [
        T, lojaA, diaHa(10), diaHa(40),
      ]);
      const antes: any = await svc.aberturas(T, lojaA, 30);
      const salaoAntes = antes.origens.find((o: any) => o.origem === 'salao').fichas;
      // Duas fichas novas pelo salão (uma de hoje, uma de 40 dias atrás) e uma pelo robô.
      for (const [tel, origem, dias] of [['(21) 3333-0180', 'salao', 0], ['(21) 3333-0181', 'salao', 40], ['(21) 3333-0182', 'whatsapp', 0]] as const) {
        const r = await svc.receberFicha(codigo, { ...fichaValida({ whatsapp: tel, nome: 'Origem Teste' }), origem });
        const [{ id }] = await q(`select id from candidato where tenant_id = $1 and protocolo = $2`, [T, r.protocolo]);
        fichas.push(id);
        if (dias) await q(`update candidato set recebido_em = now() - make_interval(days => $2::int) where id = $1`, [id, dias]);
      }
      const r30: any = await svc.aberturas(T, lojaA, 30);
      expect(r30).toMatchObject({ dias: 30, desde: diaHa(29), contandoDesde: diaHa(40) });
      const de = (r: any, o: string) => r.origens.find((x: any) => x.origem === o);
      expect(de(r30, 'salao')).toMatchObject({ nome: 'Salão', tipo: 'qr', aberturas: 25, fichas: salaoAntes + 1 });
      expect(de(r30, 'whatsapp')).toMatchObject({ nome: 'Robô no WhatsApp', tipo: 'robo', aberturas: 1 });
      expect(de(r30, '')).toMatchObject({ nome: 'Link sem origem', tipo: 'link', aberturas: 2 });
      expect(de(r30, 'instagram')).toMatchObject({ tipo: 'qr' }); // todo QR da loja aparece, mesmo zerado
      expect(r30.totais.aberturas).toBe(28);
      expect(r30.totais.fichas).toBe(r30.origens.reduce((s: number, o: any) => s + o.fichas, 0));
      const r90: any = await svc.aberturas(T, lojaA, 90);
      expect(de(r90, 'salao')).toMatchObject({ aberturas: 125, fichas: salaoAntes + 2 });

      // Frente 1 (ERR-1811): a ficha da pré-entrevista. A que ainda responde não conta; a que começou há 40 dias e terminou
      // hoje conta nos 30 dias (pela hora em que terminou), numa linha própria, sem aberturas e fora do "link sem origem".
      const preAntes = de(await svc.aberturas(T, lojaA, 30), 'pre_entrevista')?.fichas ?? 0;
      const semLinkAntes = de(r30, '').fichas;
      for (const [tel, situacao, terminou] of [['21333301830', 'pre_entrevista', false], ['21333301840', 'novo', true]] as const) {
        const [{ id }] = await q(
          `insert into candidato (tenant_id, unidade_id, protocolo, situacao, telefone, origem, consentimento_em, consentimento_versao, expurgo_em,
                                  recebido_em, pre_concluida_em)
           values ($1, $2, $3, $4, $5, 'pre_entrevista', now(), 'teste', current_date + 30,
                   now() - interval '40 days', case when $6::boolean then now() end)
           returning id`,
          [T, lojaA, `PRE-${randomUUID().slice(0, 8)}`, situacao, tel, terminou],
        );
        fichas.push(id);
      }
      const comPre: any = await svc.aberturas(T, lojaA, 30);
      expect(de(comPre, 'pre_entrevista')).toMatchObject({ nome: 'Pré-entrevista no WhatsApp', tipo: 'conversa', aberturas: 0, fichas: preAntes + 1 });
      expect(de(comPre, '').fichas).toBe(semLinkAntes);
      expect(comPre.totais.fichas).toBe(comPre.origens.reduce((s: number, o: any) => s + o.fichas, 0));
      // Período fora da lista vira 30; os ajustes pedem uma loja; outra empresa não vê nada desta.
      expect((await svc.aberturas(T, lojaA, '365')).dias).toBe(30);
      await expect(svc.aberturas(T, null, 30)).rejects.toThrow(BadRequestException);
      const outraEmpresa: any = await svc.aberturas(T2, lojaC, 30).catch(() => ({ totais: { aberturas: 0 } }));
      expect(outraEmpresa.totais.aberturas).toBe(0);
    } finally {
      for (const id of fichas) await q(`delete from candidato where id = $1`, [id]).catch(() => {});
      await q(`delete from vaga_abertura where tenant_id = $1`, [T]).catch(() => {});
    }
  });

  // F4b, parte 1: avisar o banco de talentos pelo WhatsApp de quem avisa; "Marquei como avisado" no histórico.
  it('F4b: quem recebe o aviso da função aberta e quem não (com o motivo); marcar avisado vale 30 dias e não duplica', async () => {
    const fichas: string[] = [];
    const nova = async (whatsapp: string, nome: string, extra: Record<string, any> = {}) => {
      const r = await svc.receberFicha(codigo, fichaValida({ whatsapp, nome, funcoes: ['chapeiro'], ...extra }));
      const [{ id }] = await q(`select id from candidato where tenant_id = $1 and protocolo = $2`, [T, r.protocolo]);
      fichas.push(id);
      await q(`update candidato set situacao = 'banco' where id = $1`, [id]);
      return id as string;
    };
    try {
      const juliana = await nova('(21) 3333-0190', 'Juliana Souza', { comunicacao: true });
      const marcos = await nova('(21) 3333-0191', 'Marcos Teste', { comunicacao: true });
      const sem = await nova('(21) 3333-0192', 'Sem Autorizacao Teste', { comunicacao: false });
      const atendente = await nova('(21) 3333-0193', 'Outra Funcao Teste', { comunicacao: true, funcoes: ['atendimento'] });
      await q(`update candidato set comunicacao_cancelada_em = now() - interval '2 days' where id = $1`, [marcos]);
      // Ficha que não está no banco não aparece.
      const novoNaoBanco = await nova('(21) 3333-0194', 'Nao Banco Teste', { comunicacao: true });
      await q(`update candidato set situacao = 'novo' where id = $1`, [novoNaoBanco]);

      const r: any = await svc.avisoDoBanco(T, lojaA, 'chapeiro');
      expect(r.funcao).toBe('chapeiro');
      expect(r.funcoes.find((f: any) => f.codigo === 'chapeiro')).toMatchObject({ dentro: 1, detalhe: expect.stringContaining('12x36') });
      expect(r.dentro.map((p: any) => p.id)).toEqual([juliana]);
      expect(r.dentro[0].link).toMatch(/^https:\/\/wa\.me\/552133330190\?text=Ol%C3%A1%2C%20Juliana!/);
      expect(r.dentro[0].mensagem).toContain(`A ${NOME_LOJA} abriu vaga de`);
      const fora = Object.fromEntries(r.fora.map((p: any) => [p.id, p.motivo]));
      expect(fora[marcos]).toMatch(/^pediu para não receber mensagens em \d\d\/\d\d$/);
      expect(fora[sem]).toBe('não autorizou mensagens na ficha');
      expect(Object.keys(fora)).not.toContain(atendente); // quer outra função
      expect(Object.keys(fora)).not.toContain(novoNaoBanco);

      // "Marquei como avisado": grava no histórico uma vez; dois cliques juntos não duplicam; depois a pessoa sai da lista.
      const [a, b] = await Promise.all([
        svc.marcarAvisado(gerente(), lojaA, { candidatoId: juliana, funcao: 'chapeiro' }),
        svc.marcarAvisado(gerente(), lojaA, { candidatoId: juliana, funcao: 'chapeiro' }),
      ]);
      expect([a.jaAvisado, b.jaAvisado].sort()).toEqual([false, true]);
      const eventos = await q(`select tipo, de, para, texto from candidato_evento where candidato_id = $1 and de = 'aviso_vaga'`, [juliana]);
      expect(eventos).toEqual([{ tipo: 'comunicacao', de: 'aviso_vaga', para: 'chapeiro', texto: 'Avisada da vaga de Chapeiro(a) pelo WhatsApp de quem avisou' }]);
      const r2: any = await svc.avisoDoBanco(T, lojaA, 'chapeiro');
      expect(r2.dentro).toEqual([]);
      expect(r2.fora.find((p: any) => p.id === juliana).motivo).toMatch(/^já foi avisada desta função em \d\d\/\d\d \(de novo a partir de \d\d\/\d\d\)$/);
      // 31 dias depois, pode de novo.
      await q(`update candidato_evento set criado_em = now() - interval '31 days' where candidato_id = $1 and de = 'aviso_vaga'`, [juliana]);
      expect((await svc.avisoDoBanco(T, lojaA, 'chapeiro')).dentro.map((p: any) => p.id)).toEqual([juliana]);

      // As recusas: sem autorização, função fechada, ficha de outra loja.
      await expect(svc.marcarAvisado(gerente(), lojaA, { candidatoId: sem, funcao: 'chapeiro' })).rejects.toThrow(BadRequestException);
      await expect(svc.marcarAvisado(gerente(), lojaA, { candidatoId: juliana, funcao: 'gerencia' })).rejects.toThrow('não está aberta');
      await expect(svc.marcarAvisado(gerente(), lojaB, { candidatoId: juliana, funcao: 'chapeiro' })).rejects.toThrow();
      await expect(svc.marcarAvisado(gerente(T2), lojaC, { candidatoId: juliana, funcao: 'chapeiro' })).rejects.toThrow();
    } finally {
      for (const id of fichas) await q(`delete from candidato where id = $1`, [id]).catch(() => {});
    }
  });

  it('F4b parte 2: o aviso pelo número de marketing — a via, a fila na régua da parte 1, uma por vez no ritmo, a conferência na hora de mandar e o histórico', async () => {
    const fichas: string[] = [];
    const nova = async (whatsapp: string, nome: string, extra: Record<string, any> = {}) => {
      const r = await svc.receberFicha(codigo, fichaValida({ whatsapp, nome, funcoes: ['chapeiro'], ...extra }));
      const [{ id }] = await q(`select id from candidato where tenant_id = $1 and protocolo = $2`, [T, r.protocolo]);
      fichas.push(id);
      await q(`update candidato set situacao = 'banco' where id = $1`, [id]);
      return id as string;
    };
    const registrar = { registrar: async (e: any) => void auditoria.push(e) } as any;
    let numero: any = { provedor: 'evolution', vinculado: true, instancia: 'loja-mkt', phoneId: null, numero: '5521977771234' };
    const enviados: any[] = [];
    const numeros: any = { resolver: async () => numero };
    const cloud: any = {
      enviarTemplate: async (_t: string, para: string, nome: string, _i: string, params: string[], opts: any) => {
        enviados.push({ via: 'oficial', para, nome, params, phoneId: opts?.phoneId });
        return { ok: true, id: `wamid.${enviados.length}` };
      },
      garantirModeloRelacionamento: async () => 'pendente',
    };
    const whatsapp: any = { enviarPorInstancia: async (_t: string, instancia: string, para: string, texto: string) => void enviados.push({ via: 'evolution', instancia, para, texto }) };
    const aviso = new VagasAvisoService(db, svc, numeros, cloud, whatsapp, registrar);
    const situacoes = async () => (await q(`select candidato_id, situacao, motivo from vaga_aviso where tenant_id = $1 order by criado_em, id`, [T])) as any[];
    const ritmoPassou = () => q(`update vaga_aviso set enviado_em = enviado_em - interval '1 minute' where tenant_id = $1 and enviado_em is not null`, [T]);
    try {
      const juliana = await nova('(21) 3333-0290', 'Juliana Lima', { comunicacao: true });
      const pedro = await nova('(21) 3333-0291', 'Pedro Teste', { comunicacao: true });
      const sem = await nova('(21) 3333-0292', 'Sem Autorizacao Dois', { comunicacao: false });

      // ── A via: o Evolution manda, com o final do número; a leitura da gaveta diz quem já espera.
      expect(await aviso.via(T)).toEqual({ via: 'evolution', final: '1234', motivo: null, motivoDaMeta: null });
      let lida: any = await aviso.comAFila(T, lojaA, await svc.avisoDoBanco(T, lojaA, 'chapeiro'));
      expect(lida.dentro.filter((p: any) => [juliana, pedro].includes(p.id)).map((p: any) => p.naFila)).toEqual([false, false]);

      // ── A fila: a mesma régua da parte 1 (quem não autorizou fica de fora), uma vez enquanto espera.
      expect(await aviso.enfileirar(gerente(), lojaA, { funcao: 'chapeiro', candidatoIds: [juliana, pedro, sem, 'nao-e-id'] })).toMatchObject({ entraram: 2, ficaramDeFora: 1 });
      expect((await aviso.enfileirar(gerente(), lojaA, { funcao: 'chapeiro', candidatoIds: [juliana] })).entraram).toBe(0);
      await expect(aviso.enfileirar(gerente(), lojaA, { funcao: 'gerencia', candidatoIds: [juliana] })).rejects.toThrow('não está aberta');
      // A ficha de outra empresa não entra na fila dela (nada vaza, mesmo com a vaga aberta lá).
      expect(await aviso.enfileirar(gerente(T2), lojaC, { funcao: 'chapeiro', candidatoIds: [juliana] })).toMatchObject({ entraram: 0, ficaramDeFora: 1 });
      expect(await q(`select 1 from vaga_aviso where tenant_id = $1`, [T2])).toEqual([]);
      expect(auditoria.filter((a) => a.acao === 'vaga.aviso_na_fila').map((a) => [a.tenantId, a.detalhe.entraram])).toEqual([
        [T, 2],
        [T, 0],
        [T2, 0],
      ]);
      lida = await aviso.comAFila(T, lojaA, await svc.avisoDoBanco(T, lojaA, 'chapeiro'));
      expect(lida.naFila).toBe(2);

      // ── A rotina: uma por vez; a segunda espera o ritmo (20 s no Evolution).
      expect(await aviso.mandarUm(T)).toBe('enviado');
      expect(await aviso.mandarUm(T)).toBeNull();
      expect(enviados).toEqual([{ via: 'evolution', instancia: 'loja-mkt', para: '552133330290', texto: expect.stringContaining('Responda *Tenho interesse* para participar, ou SAIR') }]);
      expect(enviados[0].texto).toMatch(new RegExp(`^Olá, Juliana! A ${NOME_LOJA} abriu vaga de Chapeiro\\(a\\)`));
      // O histórico da ficha guarda quem avisou e por onde — e conta os 30 dias, como a parte 1.
      expect(await q(`select texto, autor_nome from candidato_evento where candidato_id = $1 and de = 'aviso_vaga'`, [juliana])).toEqual([
        { texto: 'Avisada da vaga de Chapeiro(a) pelo número de marketing da loja', autor_nome: 'Ana Gerente' },
      ]);
      expect((await svc.avisoDoBanco(T, lojaA, 'chapeiro')).dentro.map((p: any) => p.id)).not.toContain(juliana);
      // E a fila tem a mesma régua dos 30 dias: avisada agora, não entra de novo.
      expect((await aviso.enfileirar(gerente(), lojaA, { funcao: 'chapeiro', candidatoIds: [juliana] })).entraram).toBe(0);
      auditoria.length = 0;

      // ── Conferido na hora: o Pedro pediu para sair antes da vez dele — não sai, com o motivo.
      await q(`update candidato set comunicacao_cancelada_em = now() where id = $1`, [pedro]);
      await ritmoPassou();
      expect(await aviso.mandarUm(T)).toBe('nao_enviado');
      expect((await situacoes()).map((s) => [s.candidato_id, s.situacao, s.motivo])).toEqual([
        [juliana, 'enviado', null],
        [pedro, 'nao_enviado', 'a pessoa pediu para não receber mensagens'],
      ]);
      expect(enviados).toHaveLength(1);

      // ── A oficial: sem o modelo aprovado não entra na fila; o pedido do modelo vai pelo caminho dos outros modelos.
      numero = { provedor: 'cloud', vinculado: true, instancia: null, phoneId: 'PHONE-MKT', numero: '5521988885678' };
      expect(await aviso.via(T)).toMatchObject({ via: 'oficial_sem_modelo', final: '5678', motivo: expect.stringContaining('ainda não foi enviado à Meta') });
      const carla = await nova('(21) 3333-0293', 'Carla Teste', { comunicacao: true });
      await expect(aviso.enfileirar(gerente(), lojaA, { funcao: 'chapeiro', candidatoIds: [carla] })).rejects.toThrow('ainda não foi enviado à Meta');
      await q(`insert into whatsapp_template (tenant_id, nome, idioma, categoria, corpo, status) values ($1, 'vaga_aberta', 'pt_BR', 'MARKETING', 'x', 'pendente')`, [T]);
      expect((await aviso.via(T)).via).toBe('oficial_analise');
      expect((await aviso.pedirModelo(gerente())).via).toBe('oficial_analise');
      expect(auditoria.some((a) => a.acao === 'vaga.modelo_pedido')).toBe(true);
      await q(`update whatsapp_template set status = 'aprovado' where tenant_id = $1 and nome = 'vaga_aberta'`, [T]);
      expect(await aviso.enfileirar(gerente(), lojaA, { funcao: 'chapeiro', candidatoIds: [carla] })).toMatchObject({ entraram: 1 });
      await ritmoPassou();
      expect(await aviso.mandarUm(T)).toBe('enviado');
      expect(enviados[1]).toEqual({ via: 'oficial', para: '552133330293', nome: 'vaga_aberta', params: ['Carla', NOME_LOJA, 'Chapeiro(a)', expect.stringContaining('12x36')], phoneId: 'PHONE-MKT' });
      expect((await q(`select wamid from vaga_aviso where candidato_id = $1`, [carla]))[0].wamid).toBe('wamid.2');

      // ── Quem respondeu SAIR à loja não recebe; o WhatsApp que recusa vira "não enviado" com o que ele disse.
      const dora = await nova('(21) 3333-0294', 'Dora Teste', { comunicacao: true });
      const eli = await nova('(21) 3333-0295', 'Eli Teste', { comunicacao: true });
      await q(`insert into marketing_optout (tenant_id, telefone, motivo) values ($1, '2133330294', 'palavra_chave')`, [T]);
      await aviso.enfileirar(gerente(), lojaA, { funcao: 'chapeiro', candidatoIds: [dora, eli] });
      await ritmoPassou();
      expect(await aviso.mandarUm(T)).toBe('nao_enviado');
      cloud.enviarTemplate = async () => {
        throw new Error('Falha ao enviar pela Cloud API (400): janela fechada');
      };
      await ritmoPassou();
      expect(await aviso.mandarUm(T)).toBe('nao_enviado');
      const fim = Object.fromEntries((await situacoes()).map((s) => [s.candidato_id, s.motivo]));
      expect(fim[dora]).toBe('a pessoa respondeu SAIR às mensagens da loja');
      expect(fim[eli]).toMatch(/^o WhatsApp recusou o envio \(Falha ao enviar pela Cloud API \(400\): janela fechada\)$/);
      expect(await q(`select 1 from candidato_evento where candidato_id = any($1::uuid[]) and de = 'aviso_vaga'`, [[dora, eli, pedro]])).toEqual([]);
    } finally {
      await q(`delete from vaga_aviso where tenant_id = $1`, [T]).catch(() => {});
      await q(`delete from whatsapp_template where tenant_id = $1`, [T]).catch(() => {});
      await q(`delete from marketing_optout where tenant_id = $1`, [T]).catch(() => {});
      for (const id of fichas) await q(`delete from candidato where id = $1`, [id]).catch(() => {});
    }
  });

  it('F4b parte 2: as respostas ao aviso — "Tenho interesse" leva a Em análise, "Não quero mais receber" e SAIR tiram das mensagens, uma vez por aviso, e o que não é resposta a aviso segue o caminho de sempre', async () => {
    const fichas: string[] = [];
    const nova = async (whatsapp: string, nome: string) => {
      const r = await svc.receberFicha(codigo, fichaValida({ whatsapp, nome, funcoes: ['chapeiro'], comunicacao: true }));
      const [{ id }] = await q(`select id from candidato where tenant_id = $1 and protocolo = $2`, [T, r.protocolo]);
      fichas.push(id);
      await q(`update candidato set situacao = 'banco' where id = $1`, [id]);
      return id as string;
    };
    const registrar = { registrar: async (e: any) => void auditoria.push(e) } as any;
    const aviso = new VagasAvisoService(db, svc, {} as any, {} as any, {} as any, registrar);
    /** Um aviso já enviado a esta ficha (como a rotina deixa). */
    const enviado = (id: string, telefone: string, haDias = 0) =>
      q(
        `insert into vaga_aviso (tenant_id, unidade_id, candidato_id, funcao, telefone, situacao, enviado_em)
         values ($1, $2, $3, 'chapeiro', $4, 'enviado', now() - make_interval(days => $5::int))`,
        [T, lojaA, id, telefone, haDias],
      );
    const respostas: string[] = [];
    const responder = (telefone: string, texto: string) => aviso.responderAoAviso({ tenantId: T, telefone, texto, responder: async (t) => void respostas.push(t) });
    const ficha = async (id: string) => (await q(`select situacao, comunicacao_cancelada_em, expurgo_em from candidato where id = $1`, [id]))[0];
    try {
      const juliana = await nova('(21) 3333-0390', 'Juliana Nova');
      const marcos = await nova('(21) 3333-0391', 'Marcos Novo');
      const rita = await nova('(21) 3333-0392', 'Rita Nova');
      const velho = await nova('(21) 3333-0393', 'Aviso Velho');
      await enviado(juliana, '2133330390');
      await enviado(marcos, '2133330391');
      await enviado(rita, '2133330392');
      await enviado(velho, '2133330393', 31);

      // "Tenho interesse" (o botão; o telefone chega com o 55 e sem o nono dígito também vale — ERR-134): Em análise, com a
      // linha no histórico e a resposta da cena 3.
      expect(await responder('552133330390', 'Tenho interesse')).toBe(true);
      expect((await ficha(juliana)).situacao).toBe('analise');
      expect(await q(`select tipo, de, para, texto, autor_nome from candidato_evento where candidato_id = $1 and texto like 'Respondeu%'`, [juliana])).toEqual([
        { tipo: 'situacao', de: 'banco', para: 'analise', texto: 'Respondeu "Tenho interesse" ao aviso da vaga de Chapeiro(a)', autor_nome: 'WhatsApp da pessoa' },
      ]);
      expect(respostas.at(-1)).toBe(`Obrigado, Juliana! Avisamos a equipe da ${NOME_LOJA}. Eles chamam você por aqui para combinar a entrevista.`);
      // O mesmo aviso não responde duas vezes: o segundo "sim" segue o caminho de sempre (não é mais resposta a aviso).
      expect(await responder('552133330390', 'sim')).toBe(false);

      // "Não quero mais receber": sai das mensagens, a situação NÃO muda, e NÃO entra na lista de saída das ofertas.
      expect(await responder('552133330391', 'Não quero mais receber')).toBe(true);
      const m = await ficha(marcos);
      expect([m.situacao, !!m.comunicacao_cancelada_em]).toEqual(['banco', true]);
      const dia = new Date(m.expurgo_em).toISOString().slice(0, 10);
      expect(respostas.at(-1)).toBe(`Pronto, Marcos. Você não recebe mais avisos de vaga da ${NOME_LOJA}. Sua ficha fica guardada até ${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)} e depois é apagada.`);
      expect(await q(`select 1 from marketing_optout where tenant_id = $1 and telefone like '%33330391'`, [T])).toEqual([]);
      // SAIR: o mesmo, e sai também das ofertas da loja.
      expect(await responder('552133330392', 'SAIR')).toBe(true);
      expect(!!(await ficha(rita)).comunicacao_cancelada_em).toBe(true);
      expect((await q(`select motivo from marketing_optout where tenant_id = $1 and telefone like '%33330392'`, [T])).map((x: any) => x.motivo)).toEqual(['palavra_chave']);
      expect((await q(`select resposta from vaga_aviso where candidato_id = any($1::uuid[]) order by enviado_em`, [[juliana, marcos, rita]])).map((x: any) => x.resposta)).toEqual([
        'interesse',
        'saiu',
        'saiu',
      ]);

      // O que não é resposta a um aviso: o aviso de mais de 30 dias, um telefone sem aviso, outra empresa e outra frase.
      expect(await responder('552133330393', 'Tenho interesse')).toBe(false);
      expect(await responder('552199990000', 'Tenho interesse')).toBe(false);
      expect(await aviso.responderAoAviso({ tenantId: T2, telefone: '552133330391', texto: 'sim', responder: async () => undefined })).toBe(false);
      await enviado(velho, '2133330393');
      expect(await responder('552133330393', 'quanto paga?')).toBe(false);
      expect(auditoria.filter((a) => a.acao === 'candidato.respondeu_aviso').map((a) => a.detalhe.resposta)).toEqual(['interesse', 'nao_quero', 'sair']);
    } finally {
      await q(`delete from vaga_aviso where tenant_id = $1`, [T]).catch(() => {});
      await q(`delete from marketing_optout where tenant_id = $1`, [T]).catch(() => {});
      for (const id of fichas) await q(`delete from candidato where id = $1`, [id]).catch(() => {});
    }
  });

  it('"Apagar dados" leva a ficha e tudo dela, com a entrevista e os avisos de vaga; a auditoria não guarda nome nem telefone', async () => {
    const [entrevista] = await q(
      `insert into pre_entrevista (tenant_id, unidade_id, telefone, candidato_id, passo, canal, situacao, expurgo_em)
       select tenant_id, unidade_id, telefone, id, 'fim', 'cloud', 'concluida', current_date + 90 from candidato where id = $1 returning id`, [idMaria]);
    await q(`insert into vaga_aviso (tenant_id, unidade_id, candidato_id, funcao, telefone) select tenant_id, unidade_id, id, 'Atendente', telefone from candidato where id = $1`, [idMaria]);
    await svc.apagar(gerente(), lojaA, idMaria);
    expect(await q(`select id from candidato where id = $1`, [idMaria])).toEqual([]);
    expect(await q(`select id from pre_entrevista where id = $1`, [entrevista.id])).toEqual([]);
    for (const tab of ['candidato_experiencia', 'candidato_curso', 'candidato_evento', 'vaga_aviso']) expect(await contar(tab, idMaria)).toBe(0);
    expect(auditoria.map((a) => a.acao)).toEqual(['candidato.apagar']);
    const registro = JSON.stringify(auditoria[0]);
    expect(registro).not.toContain('Maria');
    expect(registro).not.toContain('33330000');
    await expect(svc.ficha(T, lojaA, idMaria)).rejects.toThrow(NotFoundException);
  });

  it('o expurgo apaga só o vencido e não contratado, e só das empresas pedidas', async () => {
    const nova = async (tel: string, cod = codigo) => {
      await svc.receberFicha(cod, fichaValida({ whatsapp: tel }));
      const [l] = await q(`select id from candidato where telefone = $1 order by criado_em desc limit 1`, [tel.replace(/\D/g, '')]);
      return l.id as string;
    };
    const vencida = await nova('(21) 3333-0201');
    const contratada = await nova('(21) 3333-0202');
    const emDia = await nova('(21) 3333-0203');
    const [{ codigo: codigoC }] = await q(`select codigo from vaga_pagina where tenant_id = $1`, [T2]);
    const outraEmpresa = await nova('(21) 3333-0204', codigoC);
    await q(`update candidato set expurgo_em = '2020-01-01' where id = any($1::uuid[])`, [[vencida, contratada, outraEmpresa]]);
    await q(`update candidato set situacao = 'contratado' where id = $1`, [contratada]);

    const r = await svc.expurgar({ tenantIds: [T] });
    expect(r.apagadas).toBe(1);
    const sobrou = (await q(`select id from candidato where id = any($1::uuid[])`, [[vencida, contratada, emDia, outraEmpresa]])).map((l) => l.id);
    expect(sobrou.sort()).toEqual([contratada, emDia, outraEmpresa].sort());
    expect(auditoria.map((a) => [a.tenantId, a.acao, a.detalhe.apagadas])).toEqual([[T, 'candidato.expurgo', 1]]);
    expect((await svc.expurgar({ tenantIds: [T] })).apagadas).toBe(0); // idempotente
  });

  // ── F2: a distância até a loja (mig 397) — o mapa é o OSRM da VPS; aqui o Nominatim e o OSRM são de mentira ─────────
  describe('F2 · a distância até a loja', () => {
    const PONTO_DA_LOJA = { lat: -22.9, lng: -43.2 };
    const PONTO_DO_CANDIDATO = { lat: -22.95, lng: -43.25 };
    let localizar: jest.SpyInstance;
    let rota: jest.SpyInstance;
    const idDe = async (tel: string) => (await q(`select id from candidato where tenant_id = $1 and telefone = $2`, [T, tel.replace(/\D/g, '')]))[0].id as string;
    // Roda a rotina até não sobrar o que medir agora (cada volta reserva antes de medir).
    const medirTudo = async () => {
      for (let i = 0; i < 6; i++) {
        const r = await svc.medirPendentes(50);
        if (!r.medidas && !r.falhas) return;
      }
    };
    const daLista = async (id: string) => (await svc.lista(T, lojaA)).find((l: any) => l.id === id);

    beforeAll(async () => {
      await q(`update cardapio_config set end_lat = $3, end_lng = $4 where tenant_id = $1 and unidade_id = $2`, [T, lojaA, PONTO_DA_LOJA.lat, PONTO_DA_LOJA.lng]);
      // o que já estava na base (as outras specs desta empresa) sai da frente: medido de mentira
      await q(`update candidato set distancia_em = now() where distancia_em is null`);
    });
    beforeEach(() => {
      localizar = jest.spyOn(svc as any, 'localizar').mockResolvedValue(PONTO_DO_CANDIDATO);
      rota = jest.spyOn(svc as any, 'rotaDeCarro').mockResolvedValue({ metros: 12345, segundos: 1490 });
    });
    afterEach(() => jest.restoreAllMocks());

    it('a 397 é idempotente e a conferência vem toda ok', async () => {
      const r: any = await aplicar('397_candidato_distancia.sql');
      const conferencia = (Array.isArray(r) ? r[r.length - 1] : r).rows;
      expect(conferencia.length).toBe(3);
      expect(conferencia.filter((l: any) => l.ok !== true)).toEqual([]);
    });

    // CI-14 (frente 1 da contratação): a ficha nova não pede o endereço — só o bairro — e a tela não mostra a distância. A
    // rotina segue medindo só a ficha ANTIGA, que ainda tem o endereço guardado (até o expurgo dela), e nada disso sai na lista
    // nem na ficha. O endereço antigo é posto direto no banco (o formulário não manda mais).
    const comEnderecoAntigo = async (id: string, numero = '120') =>
      q(
        `update candidato set cep = '20000-000', rua = 'Rua Teste', numero = $2, cidade = 'Rio de Janeiro – RJ', distancia_em = null,
                distancia_km = null, minutos_carro = null, distancia_falha = null, distancia_tentativas = 0, distancia_tentada_em = null
          where id = $1`,
        [id, numero],
      );
    const semDistanciaNaTela = async (id: string) => {
      const l: any = await daLista(id);
      for (const k of ['distanciaKm', 'minutosCarro', 'distanciaMedindo', 'distanciaFalha', 'cidade', 'cep', 'rua', 'numero']) expect(l).not.toHaveProperty(k);
      const f: any = await svc.ficha(T, lojaA, id);
      for (const k of ['distancia', 'endereco', 'cep', 'rua', 'numero', 'cidade', 'nascimento', 'idade', 'sexo']) expect(f).not.toHaveProperty(k);
    };
    const distanciaNoBanco = async (id: string) =>
      (await q(`select distancia_km::float8 as km, minutos_carro as minutos, distancia_falha as falha, distancia_tentativas as tentativas from candidato where id = $1`, [id]))[0];

    it('a ficha nova (CI-14) não tem endereço: a rotina não mede, e nem a lista nem a ficha falam de distância', async () => {
      await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0300' }));
      const id = await idDe('(21) 3333-0300');
      const [c] = await q(`select cep, rua, numero, cidade, nascimento, sexo, bairro from candidato where id = $1`, [id]);
      expect(c).toEqual({ cep: null, rua: null, numero: null, cidade: null, nascimento: null, sexo: null, bairro: 'Centro' });
      await medirTudo();
      expect(localizar).not.toHaveBeenCalled();
      expect(await distanciaNoBanco(id)).toMatchObject({ km: null, tentativas: 0 });
      await semDistanciaNaTela(id);
    });

    it('a ficha antiga, com o endereço guardado, ainda é medida — só no banco; o reenvio pela ficha nova não zera a medida', async () => {
      await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0301' }));
      const id = await idDe('(21) 3333-0301');
      await comEnderecoAntigo(id);
      await medirTudo();
      expect(rota).toHaveBeenCalledWith(PONTO_DO_CANDIDATO, PONTO_DA_LOJA);
      expect(await distanciaNoBanco(id)).toMatchObject({ km: 12.3, minutos: 25, falha: null });
      const [p] = await q(`select lat, lng from candidato where id = $1`, [id]);
      expect([p.lat, p.lng]).toEqual([PONTO_DO_CANDIDATO.lat, PONTO_DO_CANDIDATO.lng]);
      await semDistanciaNaTela(id);
      // o reenvio pela ficha nova não traz endereço: o guardado e a medida ficam (somem com o expurgo)
      await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0301', numero: '999', cep: '21000-000' }));
      expect(await distanciaNoBanco(id)).toMatchObject({ km: 12.3 });
      expect((await q(`select numero from candidato where id = $1`, [id]))[0].numero).toBe('120');
    });

    it('sem o ponto da loja: o motivo fica no banco, para em 3 tentativas; "Medir de novo" depois do ponto mede na hora', async () => {
      await q(`update cardapio_config set end_lat = null, end_lng = null where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
      try {
        await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0302' }));
        const id = await idDe('(21) 3333-0302');
        await comEnderecoAntigo(id);
        for (let i = 0; i < 4; i++) {
          await medirTudo();
          await q(`update candidato set distancia_tentada_em = now() - interval '1 hour' where id = $1`, [id]); // passa a espera
        }
        expect(await distanciaNoBanco(id)).toMatchObject({ km: null, falha: 'sem_ponto_da_loja', tentativas: 3 });
        expect(localizar).not.toHaveBeenCalled(); // sem a loja no mapa nem busca o endereço

        await q(`update cardapio_config set end_lat = $3, end_lng = $4 where tenant_id = $1 and unidade_id = $2`, [T, lojaA, PONTO_DA_LOJA.lat, PONTO_DA_LOJA.lng]);
        expect(await svc.medirDeNovo(T, lojaA, id)).toMatchObject({ km: 12.3, minutos: 25, falha: null, medindo: false });
        await expect(svc.medirDeNovo(T2, null, id)).rejects.toThrow(NotFoundException); // outra empresa não mexe
      } finally {
        await q(`update cardapio_config set end_lat = $3, end_lng = $4 where tenant_id = $1 and unidade_id = $2`, [T, lojaA, PONTO_DA_LOJA.lat, PONTO_DA_LOJA.lng]);
      }
    });

    it('endereço que o mapa não acha e mapa fora: cada um com o seu motivo (o ponto achado fica)', async () => {
      localizar.mockResolvedValueOnce(null);
      await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0303' }));
      const id3 = await idDe('(21) 3333-0303');
      await comEnderecoAntigo(id3);
      await medirTudo();
      expect(await distanciaNoBanco(id3)).toMatchObject({ km: null, falha: 'endereco_nao_achado' });

      rota.mockResolvedValueOnce(null);
      await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0304' }));
      const id = await idDe('(21) 3333-0304');
      await comEnderecoAntigo(id);
      await medirTudo();
      expect(await distanciaNoBanco(id)).toMatchObject({ km: null, falha: 'mapa_fora' });
      const [p] = await q(`select lat from candidato where id = $1`, [id]);
      expect(p.lat).toBe(PONTO_DO_CANDIDATO.lat);
    });

    it('o endereço muda enquanto a rotina mede: a medida do endereço velho não grava', async () => {
      await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0305' }));
      const id = await idDe('(21) 3333-0305');
      await comEnderecoAntigo(id);
      localizar.mockImplementationOnce(async () => {
        await q(`update candidato set numero = '777' where id = $1`, [id]); // mudou no meio
        return PONTO_DO_CANDIDATO;
      });
      await svc.medirPendentes(50);
      expect(await distanciaNoBanco(id)).toMatchObject({ km: null, falha: null });
      await q(`update candidato set distancia_tentada_em = now() - interval '1 hour' where id = $1`, [id]); // passa a espera
      await medirTudo(); // a rotina mede o endereço novo
      const [c] = await q(`select numero, distancia_km::float8 as km from candidato where id = $1`, [id]);
      expect([c.numero, c.km]).toEqual(['777', 12.3]);
    });
  });

  // ── Frente 1 da contratação (migs 580 e 581): a decisão com o PIN, o retorno ao candidato, a lista com a pré-entrevista,
  // "Já respondi", o banco de talentos da ficha pública e o expurgo. Na MESMA spec que já aplica a cadeia só da nuvem das
  // vagas (ERR-451): nada de outra spec reaplicando a 389. O envio do WhatsApp é de mentira (o retorno sai depois do commit).
  describe('frente 1 · a decisão sobre o candidato', () => {
    let decisoes: DecisaoService;
    const cloud = { enviarTexto: jest.fn(async () => ({})), enviarOpcoes: jest.fn(async () => ({})) };
    const evolution = { enviar: jest.fn(async () => ({})) };
    const gente: Record<string, string> = {};
    const vagas: Record<string, string> = {};
    const fichas: string[] = [];
    const PIN = { Paula: '2468', Sara: '1357', Rui: '8642' };
    const quem = (nome: keyof typeof PIN, categoria = 'gerente') => ({ tenantId: T, colaboradorId: gente[nome], categoria, nome }) as any;
    const erro = (p: Promise<unknown>) => p.then(() => null, (e: any) => e);
    const status = (e: any) => (e?.getStatus ? e.getStatus() : null);
    const corpo = (e: any) => (e?.getResponse ? e.getResponse() : null);
    let tel = 500;
    // Uma ficha pronta para decidir: a da página, com as respostas da pré-entrevista postas direto no banco.
    const ficha = async (o: { situacao?: string; maior?: boolean; turno?: string; banco?: boolean; loja?: string } = {}) => {
      tel += 1;
      const numero = `213333${String(tel).padStart(4, '0')}`;
      await svc.receberFicha(codigo, fichaValida({ whatsapp: numero, nome: `Carla Decisao ${tel} Teste`, banco: o.banco === true }));
      const [{ id }] = await q(`select id from candidato where tenant_id = $1 and telefone = $2`, [T, numero]);
      await q(`update candidato set situacao = $2, maior_de_18 = $3, turno = $4, unidade_id = $5 where id = $1`, [
        id, o.situacao ?? 'analise', o.maior ?? true, o.turno ?? 'dia', o.loja ?? lojaA,
      ]);
      fichas.push(id);
      return { id: id as string, telefone: numero };
    };
    const naJanela = (telefone: string) =>
      q(`insert into whatsapp_mensagem (tenant_id, telefone, direcao, texto) values ($1, $2, 'entrada', 'oi')`, [T, `55${telefone}`]);
    const daDecisao = async (candidato: string) =>
      (await q(`select decisao, motivo, vaga_id, retorno, decidido_por_nome, expurgo_em::text as expurgo from candidato_decisao where candidato_id = $1 order by decidido_em`, [candidato]));
    const zerarTravas = () => q(`delete from senha_tentativa where chave like $1`, [`%${T}%`]);

    beforeAll(async () => {
      decisoes = new DecisaoService(db, {
        registrar: async (e: any) => void auditoria.push(e),
        registrarNaTransacao: async (_tx: any, e: any) => void auditoria.push(e),
      } as any, cloud as any, evolution as any);
      for (const [nome, cat] of [['Paula', 'gerente'], ['Sara', 'supervisao'], ['Rui', 'gerente']] as const) {
        const [{ id: f }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [T, `F decisao ${nome}`, cat]);
        const [{ id }] = await q(
          `insert into colaborador (tenant_id, nome, funcao_id, unidade_id, pin_hash, status) values ($1, $2, $3, $4, $5, 'ativo') returning id`,
          [T, `${nome} Teste`, f, lojaA, await bcrypt.hash(PIN[nome], 4)],
        );
        gente[nome] = id;
      }
      const vaga = async (loja: string, escala: '12x36' | '5x2', entrada: string, saida: string) =>
        (await q(
          `insert into vaga (tenant_id, unidade_id, funcao_nome, escala, dias, primeiro_dia, entrada, saida, intervalo_min, salario_mes, divisor, hora_valor)
           values ($1, $2, $3, $4, $5::text[], $6::date, $7::time, $8::time, 60, 2100, 220, 9.55) returning id`,
          [T, loja, escala === '5x2' ? 'Atendimento (salão)' : 'Chapeiro(a)', escala, escala === '5x2' ? ['seg', 'ter', 'qua', 'qui', 'sex'] : [],
            escala === '12x36' ? hojeISO() : null, entrada, saida],
        ))[0].id as string;
      vagas.noite12 = await vaga(lojaA, '12x36', '19:00', '07:00');
      vagas.dia5 = await vaga(lojaA, '5x2', '08:00', '16:20');
      vagas.outraLoja = await vaga(lojaB, '12x36', '07:00', '19:00');
      // o WhatsApp da empresa pela API oficial (a janela de 24 h conta pela conversa guardada)
      await q(
        `insert into cardapio_config (tenant_id, unidade_id, token, ativo, provedor, wa_cloud_phone_id) values ($1, null, $2, true, 'cloud', $3)`,
        [T, `tok-vagas-emp-${randomUUID()}`, `phone-${randomUUID()}`],
      );
    });
    beforeEach(async () => {
      cloud.enviarTexto.mockClear();
      cloud.enviarOpcoes.mockClear();
      evolution.enviar.mockClear();
      await zerarTravas();
    });
    afterAll(async () => {
      await zerarTravas().catch(() => {});
      await q(`delete from candidato_decisao where tenant_id = $1`, [T]).catch(() => {});
      for (const id of fichas) await q(`delete from candidato where id = $1`, [id]).catch(() => {});
      await q(`delete from vaga where tenant_id = $1`, [T]).catch(() => {});
      await q(`delete from cardapio_config where tenant_id = $1 and unidade_id is null`, [T]).catch(() => {});
      for (const id of Object.values(gente)) await q(`delete from colaborador where id = $1`, [id]).catch(() => {});
      await q(`delete from funcao where tenant_id = $1 and nome like 'F decisao %'`, [T]).catch(() => {});
    });

    it('a 580 é idempotente (forçada aqui; a 581, na vaga-clt-pg)', async () => {
      await aplicar('580_pre_entrevista.sql', true);
    });

    it('intermitente: a decisão, a ficha em Aprovado, o histórico e a auditoria numa vez; o retorno sai na janela de 24 h', async () => {
      const f = await ficha();
      await naJanela(f.telefone);
      auditoria.length = 0;
      const r: any = await decisoes.decidir(quem('Paula'), lojaA, f.id, { decisao: 'intermitente', pin: PIN.Paula });
      expect(r).toMatchObject({ ok: true, repetida: false, decisao: { decisao: 'intermitente', motivo: null, vagaId: null, situacao: 'aprovado', decididoPorNome: 'Paula Teste', retorno: 'enviado' } });
      const [d] = await daDecisao(f.id);
      const [{ esperado }] = await q(`select (($1::date + interval '2 years')::date)::text as esperado`, [hojeISO()]);
      expect(d).toEqual({ decisao: 'intermitente', motivo: null, vaga_id: null, retorno: 'enviado', decidido_por_nome: 'Paula Teste', expurgo: esperado });
      const [c] = await q(`select situacao, decisao, decisao_id from candidato where id = $1`, [f.id]);
      expect([c.situacao, c.decisao, c.decisao_id]).toEqual(['aprovado', 'intermitente', r.decisao.id]);
      const ev = await q(`select tipo, de, para, texto, autor_nome from candidato_evento where candidato_id = $1 and tipo in ('decisao', 'comunicacao') order by criado_em, id`, [f.id]);
      expect(ev.map((e) => [e.tipo, e.de, e.para, e.texto])).toEqual([
        ['decisao', 'analise', 'aprovado', 'Decisão: seguir — Intermitente.'],
        ['comunicacao', null, null, 'Retorno da decisão enviado pelo WhatsApp.'],
      ]);
      expect(auditoria.map((a) => [a.acao, a.atorId, a.detalhe.decisao, a.detalhe.para])).toEqual([['candidato.decisao', gente.Paula, 'intermitente', 'aprovado']]);
      expect(cloud.enviarTexto).toHaveBeenCalledTimes(1);
      const [[tenant, para, texto]] = cloud.enviarTexto.mock.calls as any[];
      expect([tenant, para]).toEqual([T, `55${f.telefone}`]);
      expect(texto).toContain('Boa notícia: Paula, gerente da loja, quer seguir com você no trabalho intermitente');
      // a ficha mostra a decisão que vale, sem link (o retorno saiu)
      const g: any = await svc.ficha(T, lojaA, f.id);
      expect(g.decisaoVale).toBe(true);
      expect(g.decisoes.map((x: any) => [x.decisao, x.retorno, x.link])).toEqual([['intermitente', 'enviado', null]]);
    });

    it('o duplo toque devolve a decisão gravada; outra decisão depois é 409 — não volta atrás', async () => {
      const f = await ficha();
      const um: any = await decisoes.decidir(quem('Paula'), lojaA, f.id, { decisao: 'nao_seguir', motivo: 'horario', pin: PIN.Paula });
      const dois: any = await decisoes.decidir(quem('Paula'), lojaA, f.id, { decisao: 'nao_seguir', motivo: 'horario', pin: PIN.Paula });
      expect(dois).toMatchObject({ repetida: true, decisao: { id: um.decisao.id, decisao: 'nao_seguir', motivo: 'horario' } });
      expect(await daDecisao(f.id)).toHaveLength(1);
      const outra = await erro(decisoes.decidir(quem('Paula'), lojaA, f.id, { decisao: 'intermitente', pin: PIN.Paula }));
      expect(outra).toBeInstanceOf(ConflictException);
      expect(corpo(outra).code).toBe('DECISAO_JA_GRAVADA');
      // nem o PATCH da situação mexe na ficha decidida
      await expect(svc.mudarSituacao(gerente(), lojaA, f.id, { situacao: 'analise' })).rejects.toThrow(ConflictException);
      expect((await q(`select situacao from candidato where id = $1`, [f.id]))[0].situacao).toBe('reprovado');
    });

    it('não seguir: sem o banco vai a Não seguiu, com o banco fica no Banco de talentos; o retorno leva "Pedir explicação"', async () => {
      const sem = await ficha();
      const com = await ficha({ banco: true });
      for (const f of [sem, com]) await naJanela(f.telefone);
      await decisoes.decidir(quem('Paula'), lojaA, sem.id, { decisao: 'nao_seguir', motivo: 'vaga_preenchida', pin: PIN.Paula });
      await decisoes.decidir(quem('Paula'), lojaA, com.id, { decisao: 'nao_seguir', motivo: 'vaga_preenchida', pin: PIN.Paula });
      const sit = await q(`select id, situacao from candidato where id = any($1::uuid[])`, [[sem.id, com.id]]);
      expect(Object.fromEntries(sit.map((s) => [s.id, s.situacao]))).toEqual({ [sem.id]: 'reprovado', [com.id]: 'banco' });
      expect(cloud.enviarOpcoes).toHaveBeenCalledTimes(2);
      const [, , texto, botoes] = (cloud.enviarOpcoes.mock.calls as any[])[1];
      expect(botoes).toEqual([{ id: 'pre:explicar', titulo: 'Pedir explicação' }]);
      expect(texto).toContain('Motivo: a vaga foi preenchida. Quem decidiu foi uma pessoa: Paula, gerente da loja.');
      expect(texto).toContain('Você está no banco de talentos');
    });

    it('vaga CLT: só a aberta da loja da ficha e da escala escolhida; a escolhida fica na ficha', async () => {
      const f = await ficha();
      const semVaga = async (dto: any) => {
        const e = await erro(decisoes.decidir(quem('Paula'), lojaA, f.id, { ...dto, pin: PIN.Paula }));
        expect(e).toBeInstanceOf(BadRequestException);
        return corpo(e).code;
      };
      expect(await semVaga({ decisao: 'clt_12x36', vagaId: vagas.outraLoja })).toBe('DECISAO_SEM_VAGA'); // outra loja
      expect(await semVaga({ decisao: 'clt_5x2', vagaId: vagas.noite12 })).toBe('DECISAO_SEM_VAGA'); // outra escala
      expect(await semVaga({ decisao: 'clt_5x2', vagaId: randomUUID() })).toBe('DECISAO_SEM_VAGA'); // não existe
      expect(await semVaga({ decisao: 'clt_5x2' })).toBe('DECISAO_INVALIDA'); // sem a vaga
      // as recusas de regra não gastam a vez do PIN
      expect(await q(`select 1 from senha_tentativa where chave like $1`, [`%${gente.Paula}%`])).toEqual([]);
      const r: any = await decisoes.decidir(quem('Paula'), lojaA, f.id, { decisao: 'clt_5x2', vagaId: vagas.dia5, pin: PIN.Paula });
      expect(r.decisao).toMatchObject({ decisao: 'clt_5x2', vagaId: vagas.dia5, situacao: 'aprovado', retorno: 'fora_da_janela' });
      expect((await q(`select vaga_id, decisao from candidato where id = $1`, [f.id]))[0]).toEqual({ vaga_id: vagas.dia5, decisao: 'clt_5x2' });
      expect((await q(`select texto from candidato_evento where candidato_id = $1 and tipo = 'decisao'`, [f.id]))[0].texto).toBe('Decisão: seguir — Vaga CLT 5x2 (Atendimento (salão)).');
    });

    it('CI-17 nos 3 casos: a menor de 18 com o turno da noite, na página de 18 anos ou na vaga da noite — só "Não seguir" com "Impedimento legal"', async () => {
      const travada = async (id: string, dto: any) => {
        const e = await erro(decisoes.decidir(quem('Paula'), lojaA, id, { ...dto, pin: PIN.Paula }));
        return e ? corpo(e).code : 'gravou';
      };
      await q(`update vaga_pagina set idade_minima = 16 where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
      try {
        const noite = await ficha({ maior: false, turno: 'noite' });
        expect(await travada(noite.id, { decisao: 'intermitente' })).toBe('DECISAO_TRAVADA_IDADE');
        expect(await travada(noite.id, { decisao: 'nao_seguir', motivo: 'horario' })).toBe('DECISAO_TRAVADA_IDADE');
        const dia = await ficha({ maior: false, turno: 'dia' });
        expect(await travada(dia.id, { decisao: 'clt_12x36', vagaId: vagas.noite12 })).toBe('DECISAO_TRAVADA_IDADE'); // a vaga da noite
        expect(await travada(dia.id, { decisao: 'clt_5x2', vagaId: vagas.dia5 })).toBe('gravou'); // de dia, a página de 16: pode
        await q(`update vaga_pagina set idade_minima = 18 where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
        const pagina18 = await ficha({ maior: false, turno: 'dia' });
        expect(await travada(pagina18.id, { decisao: 'intermitente' })).toBe('DECISAO_TRAVADA_IDADE');
        // a tela mostra a trava (a mesma regra)
        expect(((await svc.ficha(T, lojaA, noite.id)) as any).travaDoIntermitente).toBe(true);
        expect(await travada(noite.id, { decisao: 'nao_seguir', motivo: 'impedimento_legal' })).toBe('gravou');
        // 18 ou mais na mesma vaga da noite: segue
        const maior = await ficha({ maior: true, turno: 'noite' });
        expect(await travada(maior.id, { decisao: 'clt_12x36', vagaId: vagas.noite12 })).toBe('gravou');
      } finally {
        await q(`update vaga_pagina set idade_minima = 18 where tenant_id = $1 and unidade_id = $2`, [T, lojaA]);
      }
    });

    it('o PIN: errado conta por pessoa e a 6ª vez trava com 423 (mesmo certo); supervisão não decide; outra empresa ou loja: 404', async () => {
      const f = await ficha();
      for (let i = 0; i < 5; i++) {
        const e = await erro(decisoes.decidir(quem('Rui'), lojaA, f.id, { decisao: 'intermitente', pin: '0000' }));
        expect([status(e), e?.message]).toEqual([403, 'PIN inválido.']);
      }
      const travado = await erro(decisoes.decidir(quem('Rui'), lojaA, f.id, { decisao: 'intermitente', pin: PIN.Rui }));
      expect([status(travado), corpo(travado).code]).toEqual([423, 'SENHA_TRAVADA']);
      expect(await daDecisao(f.id)).toEqual([]); // nada gravado
      // a trava é da pessoa: a Paula decide
      expect((await decisoes.decidir(quem('Paula'), lojaA, f.id, { decisao: 'intermitente', pin: PIN.Paula })).ok).toBe(true);

      const g = await ficha();
      // supervisão pela porta: o serviço confere o nível de novo (V96)
      const sup = await erro(decisoes.decidir(quem('Sara', 'supervisao'), lojaA, g.id, { decisao: 'intermitente', pin: PIN.Sara }));
      expect([status(sup), sup?.message]).toEqual([403, 'Só o presidente e o gerente decidem sobre o candidato.']);
      // o token dizendo gerente, o cadastro dizendo supervisão: o PIN recusa
      const supComoGerente = await erro(decisoes.decidir(quem('Sara'), lojaA, g.id, { decisao: 'intermitente', pin: PIN.Sara }));
      expect([status(supComoGerente), supComoGerente?.message]).toEqual([403, 'Só gerente e presidente respondem. Chame o gerente.']);
      expect(await daDecisao(g.id)).toEqual([]);
      // outra empresa, outra loja ou id inválido: 404
      await expect(decisoes.decidir({ ...quem('Paula'), tenantId: T2 }, null, g.id, { decisao: 'intermitente', pin: PIN.Paula })).rejects.toThrow(NotFoundException);
      await expect(decisoes.decidir(quem('Paula'), lojaB, g.id, { decisao: 'intermitente', pin: PIN.Paula })).rejects.toThrow(NotFoundException);
      await expect(decisoes.decidir(quem('Paula'), lojaA, 'x', { decisao: 'intermitente', pin: PIN.Paula })).rejects.toThrow(NotFoundException);
    });

    it('a pré-entrevista em andamento e a ficha já aprovada não se decidem (409); o PATCH recusa as situações de outra porta', async () => {
      const pre = await ficha({ situacao: 'pre_entrevista' });
      const e = await erro(decisoes.decidir(quem('Paula'), lojaA, pre.id, { decisao: 'intermitente', pin: PIN.Paula }));
      expect([status(e), corpo(e).code, corpo(e).message]).toEqual([409, 'DECISAO_FORA_DA_SITUACAO', 'A pré-entrevista ainda não terminou: a decisão vem depois da última resposta.']);
      const aprovada = await ficha({ situacao: 'aprovado' });
      expect(corpo(await erro(decisoes.decidir(quem('Paula'), lojaA, aprovada.id, { decisao: 'intermitente', pin: PIN.Paula }))).code).toBe('DECISAO_FORA_DA_SITUACAO');
      const g = await ficha();
      for (const s of ['aprovado', 'reprovado', 'contratado', 'pre_entrevista']) {
        const r = await erro(svc.mudarSituacao(gerente(), lojaA, g.id, { situacao: s }));
        expect([status(r), corpo(r).code]).toEqual([400, 'SITUACAO_POR_OUTRA_PORTA']);
      }
      await expect(svc.mudarSituacao(gerente(), lojaA, pre.id, { situacao: 'analise' })).rejects.toThrow(ConflictException);
      expect((await q(`select situacao from candidato where id = $1`, [g.id]))[0].situacao).toBe('analise');
    });

    it('o retorno: fora da janela vira link na ficha; com a equipe na conversa não sai; pelo QR Code só com a pré-entrevista nas 24 h; falhou, link', async () => {
      // fora da janela (API oficial sem conversa nas 24 h)
      const fora = await ficha();
      const r1: any = await decisoes.decidir(quem('Paula'), lojaA, fora.id, { decisao: 'nao_seguir', motivo: 'horario', pin: PIN.Paula });
      expect(r1.decisao.retorno).toBe('fora_da_janela');
      const link = ((await svc.ficha(T, lojaA, fora.id)) as any).decisoes[0].link as string;
      expect(link.startsWith(`https://wa.me/55${fora.telefone}?text=`)).toBe(true);
      expect(decodeURIComponent(link.split('text=')[1])).toContain('é só pedir explicação por aqui.');

      // alguém da equipe na conversa: a pessoa decide como dar a notícia
      const equipe = await ficha();
      await naJanela(equipe.telefone);
      await q(`insert into robo_pausa (tenant_id, telefone, telefone_chave, ate, motivo) values ($1, $2, $3, now() + interval '1 hour', 'manual')`, [
        T, `55${equipe.telefone}`, chaveTelefone(equipe.telefone),
      ]);
      const r2: any = await decisoes.decidir(quem('Paula'), lojaA, equipe.id, { decisao: 'intermitente', pin: PIN.Paula });
      expect(r2.decisao.retorno).toBe('equipe_na_conversa');
      expect(cloud.enviarTexto).not.toHaveBeenCalled();

      // o envio que falha: marcado, com o link
      const falha = await ficha();
      await naJanela(falha.telefone);
      cloud.enviarTexto.mockRejectedValueOnce(new Error('Meta fora'));
      const r3: any = await decisoes.decidir(quem('Paula'), lojaA, falha.id, { decisao: 'intermitente', pin: PIN.Paula });
      expect(r3.decisao.retorno).toBe('falhou');
      expect(((await svc.ficha(T, lojaA, falha.id)) as any).decisoes[0].link).toMatch(/^https:\/\/wa\.me\//);

      // pela conexão por QR Code: só com a pré-entrevista nas últimas 24 h (a conversa da Evolution não fica no Regem)
      await q(`update cardapio_config set provedor = 'evolution' where tenant_id = $1 and unidade_id is null`, [T]);
      try {
        const semPre = await ficha();
        expect(((await decisoes.decidir(quem('Paula'), lojaA, semPre.id, { decisao: 'intermitente', pin: PIN.Paula })) as any).decisao.retorno).toBe('fora_da_janela');
        const comPre = await ficha();
        await q(`insert into pre_entrevista (tenant_id, unidade_id, telefone, candidato_id, passo, canal, situacao, expurgo_em) values ($1, $2, $3, $4, 'fim', 'evolution', 'concluida', $5::date + 90)`, [
          T, lojaA, comPre.telefone, comPre.id, hojeISO(),
        ]);
        const r4: any = await decisoes.decidir(quem('Paula'), lojaA, comPre.id, { decisao: 'nao_seguir', motivo: 'horario', pin: PIN.Paula });
        expect(r4.decisao.retorno).toBe('enviado');
        const [[, para, texto]] = evolution.enviar.mock.calls as any[];
        expect(para).toBe(`55${comPre.telefone}`);
        expect(texto).toContain('Pedir explicação'); // o botão vira opção numerada
      } finally {
        await q(`update cardapio_config set provedor = 'cloud' where tenant_id = $1 and unidade_id is null`, [T]);
      }
    });

    it('a lista: "Em pré-entrevista" com o contato mascarado, a pergunta em que parou e as pendências; nada de idade nem endereço', async () => {
      const [{ id }] = await q(
        `insert into candidato (tenant_id, unidade_id, protocolo, telefone, situacao, origem, consentimento_em, consentimento_versao, expurgo_em,
                                maior_de_18, turno, ctps_digital, volta_noite)
         values ($1, $2, $3, '21912345678', 'pre_entrevista', 'pre_entrevista', now(), 'pre-entrevista-v1', $4::date + 90, false, 'noite', 'nao_tem', 'nao_sei')
         returning id`,
        [T, lojaA, `PRE${String(Date.now()).slice(-3)}`, hojeISO()],
      );
      fichas.push(id);
      await q(`insert into pre_entrevista (tenant_id, unidade_id, telefone, candidato_id, passo, canal, expurgo_em) values ($1, $2, '21912345678', $3, 'tempo', 'cloud', $4::date + 90)`, [
        T, lojaA, id, hojeISO(),
      ]);
      const l: any = (await svc.lista(T, lojaA)).find((x: any) => x.id === id);
      expect(l).toMatchObject({ situacao: 'pre_entrevista', nome: null, telefone: null, contato: '(21) 9****-5678', parouNa: 10, preCompleta: false });
      expect(l.pendencias.map((p: any) => p.codigo)).toEqual(expect.arrayContaining(['menor_noite', 'sem_ctps']));
      for (const k of ['idade', 'nascimento', 'sexo', 'bairro', 'cep', 'cidade', 'distanciaKm', 'maiorDe18']) expect(l).not.toHaveProperty(k);
      const f: any = await svc.ficha(T, lojaA, id);
      expect([f.parouNa, f.contato, f.maiorDe18, f.travaDoIntermitente]).toEqual([10, '(21) 9****-5678', false, true]);
      expect(JSON.stringify(f.pendencias)).toEqual(JSON.stringify(l.pendencias)); // a mesma regra na lista e na gaveta (V74)
    });

    it('"Já respondi": só com o pedido aberto, uma vez; o histórico e a auditoria', async () => {
      const f = await ficha();
      await expect(svc.pessoaRespondida(gerente(), lojaA, f.id)).rejects.toThrow(ConflictException);
      await q(`update candidato set pessoa_pedida_em = now(), pessoa_pedida_motivo = 'explicacao' where id = $1`, [f.id]);
      expect(((await svc.ficha(T, lojaA, f.id)) as any).pessoa.aberta).toBe(true);
      auditoria.length = 0;
      const r = await svc.pessoaRespondida(gerente(), lojaA, f.id);
      expect(r.ok).toBe(true);
      await svc.pessoaRespondida(gerente(), lojaA, f.id); // o segundo toque não grava de novo
      expect(auditoria.map((a) => a.acao)).toEqual(['candidato.pessoa_respondida']);
      expect((await q(`select texto from candidato_evento where candidato_id = $1 and tipo = 'pessoa'`, [f.id])).map((e) => e.texto)).toEqual(['Explicação da decisão dada pela loja']);
      expect(((await svc.ficha(T, lojaA, f.id)) as any).pessoa.aberta).toBe(false);
      await expect(svc.pessoaRespondida(gerente(T2), null, f.id)).rejects.toThrow(NotFoundException);
    });

    it('a conversa da ficha: sem o leitor do WhatsApp diz "não li", nunca "sem mensagens" (V37)', async () => {
      const f = await ficha();
      expect(await svc.conversa(T, lojaA, f.id)).toEqual({ lida: false, guardaDias: 90, mensagens: [] });
      const leitor = { mensagens: jest.fn(async () => [
        { id: 'm1', fromMe: false, texto: 'Oi, vi a vaga', timestamp: Math.floor(Date.now() / 1000) - 60 },
        { id: 'm0', fromMe: true, texto: 'antiga', timestamp: Math.floor(Date.now() / 1000) - 100 * 86400 },
      ]) };
      const comLeitor = new VagasService(db, { registrar: async () => {} } as any, new ModuloService(db, {} as any), new ColaboradorService(db, {} as any), leitor as any);
      const r: any = await comLeitor.conversa(T, lojaA, f.id);
      expect(r.lida).toBe(true);
      expect(r.mensagens.map((m: any) => [m.id, m.deLoja, m.texto])).toEqual([['m1', false, 'Oi, vi a vaga']]); // só os 90 dias
      expect(String((leitor.mensagens.mock.calls as any[])[0][1])).toContain(`55${f.telefone}@s.whatsapp.net`);
    });

    it('a ficha pública: o banco de talentos só marcado, por 12 meses; o reenvio sem marcar tira (a última escolha vale)', async () => {
      await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0690', banco: true }));
      const [c] = await q(`select id, banco_aceito_em, banco_versao, banco_cancelado_em, expurgo_em::text as expurgo from candidato where tenant_id = $1 and telefone = '2133330690'`, [T]);
      fichas.push(c.id);
      const [{ doze }] = await q(`select (($1::date + interval '12 months')::date)::text as doze`, [hojeISO()]);
      expect([!!c.banco_aceito_em, c.banco_versao, c.banco_cancelado_em, c.expurgo >= doze]).toEqual([true, 'banco-ficha-v1', null, true]);
      await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0690' }));
      const [d] = await q(`select banco_cancelado_em from candidato where id = $1`, [c.id]);
      expect(d.banco_cancelado_em).not.toBeNull();
      expect((await q(`select texto from candidato_evento where candidato_id = $1 and tipo = 'banco' order by criado_em, id`, [c.id])).map((e) => e.texto)).toEqual([
        'Quis ficar no banco de talentos por 12 meses (ficha da página)',
        'Saiu do banco de talentos (ficha da página reenviada sem marcar)',
      ]);
      // sem marcar desde o começo: nada de banco nem evento
      await svc.receberFicha(codigo, fichaValida({ whatsapp: '(21) 3333-0691' }));
      const [s] = await q(`select id, banco_aceito_em from candidato where tenant_id = $1 and telefone = '2133330691'`, [T]);
      fichas.push(s.id);
      expect(s.banco_aceito_em).toBeNull();
      expect(await q(`select 1 from candidato_evento where candidato_id = $1 and tipo = 'banco'`, [s.id])).toEqual([]);
    });

    it('o expurgo leva também a pré-entrevista e a decisão vencidas — só das empresas pedidas', async () => {
      const f = await ficha();
      await q(`insert into pre_entrevista (tenant_id, unidade_id, telefone, passo, canal, situacao, expurgo_em) values ($1, $2, '21900000001', 'nome', 'cloud', 'vencida', '2020-01-01')`, [T, lojaA]);
      await q(`insert into candidato_decisao (tenant_id, unidade_id, candidato_id, decisao, motivo, expurgo_em) values ($1, $2, $3, 'nao_seguir', 'horario', '2020-01-01')`, [T, lojaA, f.id]);
      await q(`insert into pre_entrevista (tenant_id, unidade_id, telefone, passo, canal, situacao, expurgo_em) values ($1, $2, '21900000002', 'nome', 'cloud', 'vencida', '2020-01-01')`, [T2, lojaC]);
      auditoria.length = 0;
      const r = await svc.expurgar({ tenantIds: [T] });
      expect(r).toMatchObject({ preEntrevistas: 1, decisoes: 1 });
      expect(await q(`select 1 from pre_entrevista where tenant_id = $1 and expurgo_em < '2021-01-01'`, [T])).toEqual([]);
      expect(await q(`select 1 from pre_entrevista where tenant_id = $1 and expurgo_em < '2021-01-01'`, [T2])).toHaveLength(1);
      expect(auditoria.filter((a) => a.acao === 'candidato.expurgo').map((a) => [a.tenantId, a.detalhe.preEntrevistas, a.detalhe.decisoes])).toEqual([[T, 1, 1]]);
      await q(`delete from pre_entrevista where tenant_id = $1`, [T2]);
    });
  });
});

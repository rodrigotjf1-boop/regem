import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  INestApplication,
  Module,
  NotFoundException,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import * as schema from '../../db/schema';
import { DRIZZLE } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { ColaboradorService } from '../colaborador/colaborador.service';
import { ModuloService } from '../modulo/modulo.service';
import { VagasService } from '../vagas/vagas.service';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { decifrar, decifrarBytes } from '../../common/cifra-segredo';
import { hojeISO, somarDias } from '../../common/data';
import { PONTO_OFICIAL_LEITURA, PONTO_SEM_RELOGIO, type PontoOficialLeitura, type TipoDoRelogio } from '../../common/ponto-oficial-leitura';
import * as servidores from '../../common/servidores-da-empresa';
import { AdmissaoService } from './admissao.service';
import { AdmissaoPublicoService } from './admissao-publico.service';
import { AdmissaoPublicoController } from './admissao-publico.controller';
import { AdmissaoRotinaService } from './admissao-rotina.service';
import { LIMITE_DA_ADMISSAO } from './arquivo-da-admissao';
import { MSG_CI2 } from './contratar';
import { hashDoCodigo, novoCodigo } from './link-da-admissao';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A admissão (frente 2 da contratação; migs 582 a 585) contra Postgres de verdade: o "Contratar" com o vínculo (o módulo
// desligado = como antes; quem pode; a prévia e a conferência de novo no servidor — a hora da noite, o piso, os colegas, a
// vaga CLT, o acordo da 12x36, a CI-2, o servidor da loja —; o duplo toque), o link seguro pelo HTTP com a rota de verdade
// (o GET sem dado; o documento cifrado, 5 MB passa e 5 MB + 1 é recusado pelo limite do envio, o arquivo falso pelos bytes;
// cada campo errado com o nome; menor de 16; a chave Pix de outro CPF; o CPF repetido; já enviado; vencido), a gestão (a
// lista com a contagem, a gaveta mascarada, o isolamento por empresa e loja, a supervisão recusada), as conferências, o ASO,
// o link novo, o encerramento, a marca "Menor de 18" e a pendência que descem à Escala e a rotina (o vencido uma vez só, a
// marca que sai no aniversário de 18, o expurgo). As tabelas são só da nuvem: a spec aplica a cadeia com a trava da
// empresa (ERR-329, ERR-377, ERR-451). Os CPFs são GERADOS com o dígito certo; os telefones, fixos de mentira.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('admissao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);
const MIG = (arq: string) => join(__dirname, '../../../../database/migrations', arq);

/** Um CPF com os dígitos verificadores certos a partir de 9 números (gerado, nunca de uma pessoa). */
function cpfCom(base9: string): string {
  const d = base9.split('').map(Number);
  const dv = (n: number[]) => {
    let soma = 0;
    for (let i = 0; i < n.length; i++) soma += n[i] * (n.length + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = dv(d);
  return `${base9}${d1}${dv([...d, d1])}`;
}
const CPF_CARLA = cpfCom('286174935');
const CPF_EDU = cpfCom('473920618');
const CPF_GABI = cpfCom('615283740');
const CPF_IVO = cpfCom('530617294');

const jpeg = (n = 2048) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(n)]);
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

descrever('admissão · contratar, link seguro, gestão e rotina (Postgres)', () => {
  let pool: Pool;
  let db: any;
  let vagas: VagasService;
  let adm: AdmissaoService;
  let rotina: AdmissaoRotinaService;
  let colaboradores: ColaboradorService;
  let app: INestApplication;
  let base = '';
  const auditoria: any[] = [];
  const T = randomUUID();
  const T2 = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let lojaC = '';
  let funcaoA = '';
  let funcaoB = '';
  const HOJE = hojeISO();
  const ANO = Number(HOJE.slice(0, 4));
  const chaveAntes = process.env.SEGREDOS_CHAVE;
  let atrasados: any[] = [];
  /** O relógio de ponto da loja que a leitura simulada devolve (frente 3): `null` = a loja sem ponto oficial. */
  let tipoDoRelogio: TipoDoRelogio = null;

  const presidente = (t = T) => ({ tenantId: t, colaboradorId: randomUUID(), categoria: 'presidente', nome: 'Paulo Presidente', permissoes: {} }) as any;
  const gerente = (permissoes: Record<string, boolean> = { candidatos: true, admissoes: true }) =>
    ({ tenantId: T, colaboradorId: randomUUID(), categoria: 'gerente', nome: 'Ana Gerente', permissoes }) as any;
  const supervisao = () => ({ ...gerente(), categoria: 'supervisao' }) as any;

  const q = async (texto: string, params: unknown[] = []) => (await pool.query(texto, params)).rows as any[];
  const aplicar = (arq: string) =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const r: any = (await migrationJaCriada(c, arq)) ? { pulada: true } : await c.query(comTravaDaEmpresa(readFileSync(MIG(arq), 'utf8')));
        await c.query('commit');
        return r;
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    });
  const erroDe = async (p: Promise<unknown>): Promise<any> => {
    try {
      await p;
    } catch (e) {
      return e;
    }
    throw new Error('não recusou');
  };

  let seq = 100;
  /** Um telefone fixo de mentira, um por ficha (a CI-2 compara pelo telefone). */
  const tel = () => `(21) 3333-${String(seq++).padStart(4, '0')}`;
  /** A ficha do candidato, direto no banco (a pré-entrevista e a decisão são da frente 1; aqui se testa o "Contratar"). */
  async function ficha(extra: Record<string, any> = {}): Promise<{ id: string; telefone: string }> {
    const c = {
      tenant: T,
      unidade: lojaA,
      nome: 'Carla Teste de Souza',
      telefone: tel(),
      funcoes: ['Auxiliar de cozinha'],
      situacao: 'aprovado',
      decisao: 'intermitente',
      maior: true,
      turno: 'dia',
      vagaId: null,
      ...extra,
    };
    const [{ id }] = await q(
      `insert into candidato (tenant_id, unidade_id, protocolo, situacao, nome, telefone, funcoes, consentimento_em, consentimento_versao,
                              expurgo_em, maior_de_18, turno, decisao, vaga_id)
       values ($1, $2, $3, $4, $5, $6, $7, now(), 'v1', $8::date, $9, $10, $11, $12) returning id`,
      [c.tenant, c.unidade, `B1-${randomUUID().slice(0, 8)}`, c.situacao, c.nome, c.telefone, c.funcoes, somarDias(HOJE, 180), c.maior, c.turno, c.decisao, c.vagaId],
    );
    return { id: String(id), telefone: c.telefone };
  }
  const INTERMITENTE = { vinculo: 'intermitente', horaDiaCentavos: 3000, horaNoiteCentavos: 3600 };
  const contratar = (f: { id: string }, dto: any = INTERMITENTE, quem: any = presidente(), loja: string | null = lojaA) =>
    vagas.contratar(quem, loja, f.id, dto) as Promise<any>;
  /** O código do link, tirado do `wa.me` que o "Contratar" devolve quando o WhatsApp da loja não manda. */
  const codigoDo = (r: any): string => {
    const m = decodeURIComponent(String(r?.link?.waMe ?? r?.waMe ?? '')).match(/\/a\/([A-Za-z0-9_-]{32})/);
    if (!m) throw new Error('o wa.me não trouxe o link');
    return m[1];
  };

  // ── o HTTP da página pública (a rota de verdade, com o mesmo envio do arquivo) ──
  const ver = async (codigo: string) => {
    const r = await fetch(`${base}/api/v1/publico/admissao/${codigo}`);
    return { status: r.status, cache: r.headers.get('cache-control'), corpo: (await r.json()) as any };
  };
  const mandarDoc = async (codigo: string, tipo: string, bytes: Buffer | null, extra: Record<string, string> = {}) => {
    const fd = new FormData();
    fd.append('tipo', tipo);
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    if (bytes) fd.append('arquivo', new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }), 'foto.jpg');
    const r = await fetch(`${base}/api/v1/publico/admissao/${codigo}/documento`, { method: 'POST', body: fd });
    return { status: r.status, corpo: (await r.json()) as any };
  };
  const mandarDados = async (codigo: string, corpo: unknown) => {
    const r = await fetch(`${base}/api/v1/publico/admissao/${codigo}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
    });
    return { status: r.status, corpo: (await r.json()) as any };
  };
  const dados = (cpf: string, extra: Record<string, any> = {}) => ({
    cpf,
    nomeCivil: 'Carla Teste de Souza',
    nomeSocial: null,
    sexo: 'F',
    nascimento: '2000-05-10',
    racaCor: 3,
    grauInstr: '07',
    estadoCivil: null,
    paisNascimento: '105',
    paisNacionalidade: '105',
    endereco: { cep: '20000-000', logradouro: 'Rua Teste', numero: '10', complemento: '', bairro: 'Centro', cidade: 'Rio de Janeiro', codMunicipio: '3304557', uf: 'RJ' },
    deficiencia: null,
    dependentes: [],
    pix: { tipo: 'cpf', chave: cpf, consentimento: true },
    vt: { quer: true, meios: ['ônibus'] },
    termoImagem: false,
    ...extra,
  });
  const eventos = async (admissaoId: string) =>
    (await q(`select tipo, texto from admissao_evento where admissao_id = $1 order by criado_em, id`, [admissaoId])) as Array<{ tipo: string; texto: string }>;
  const regra = async (colaboradorId: string) =>
    (await q(`select menor_18, admissao_pendente from colaborador_regra_trabalho where id = $1`, [colaboradorId]))[0];

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    // A chave de segredos desta "máquina" (o CI não tem uma): o documento e a chave Pix vão cifrados.
    if (!process.env.SEGREDOS_CHAVE) process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    for (const arq of [
      '389_vagas_e_candidatos.sql',
      '397_candidato_distancia.sql',
      '427_candidato_confirmacao.sql',
      '430_vaga_abertura.sql',
      '580_pre_entrevista.sql',
      '581_vaga_clt.sql',
      '576_colaborador_dados_pessoais.sql',
      '583_admissao.sql',
      // A lista e a gaveta leem o envelope do contrato (584) e o envio ao eSocial (585) — a cadeia inteira da frente 2.
      '584_contrato.sql',
      '585_esocial.sql',
      // Frente 3: o link grava o PIS em `colaborador_dados_pessoais` (a coluna vem da 590, que pede a 589) — ERR-273.
      '589_turno_oferecido.sql',
      '590_convocacao.sql',
      '591_conta_do_dia.sql',
      '600_vale_transporte_calculo.sql',
    ])
      await aplicar(arq);
    const registrar = {
      registrar: async (e: any) => void auditoria.push(e),
      registrarNaTransacao: async (_tx: any, e: any) => void auditoria.push(e),
    } as any;
    colaboradores = new ColaboradorService(db, registrar);
    vagas = new VagasService(db, registrar, new ModuloService(db, registrar), colaboradores);
    adm = new AdmissaoService(db, registrar, colaboradores);
    rotina = new AdmissaoRotinaService(db);
    await q(`insert into empresa (id, nome) values ($1, 'teste admissao'), ($2, 'outra empresa da admissao')`, [T, T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Burger da Praça') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Burger da Praça · Centro') returning id`, [T]);
    [{ id: lojaC }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Burger da Praça') returning id`, [T2]);
    [{ id: funcaoA }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Auxiliar de cozinha', 'execucao') returning id`, [T]);
    [{ id: funcaoB }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Chapeiro', 'execucao') returning id`, [T]);
    await q(`insert into funcao (tenant_id, nome, categoria) values ($1, 'Auxiliar de cozinha', 'execucao')`, [T2]);
    // O módulo "Contratação" ligado só na loja A (e na loja da outra empresa); a loja B fica com o padrão (desligado).
    await q(`insert into modulo_ativacao (tenant_id, unidade_id, modulo, ativo) values ($1, $2, 'contratacao', true), ($3, $4, 'contratacao', true)`, [T, lojaA, T2, lojaC]);

    // O ponto oficial (frente 3): a leitura do tipo do relógio da loja, simulada — o REP-C da Portaria 1.510 faz o link pedir o PIS.
    const ponto: PontoOficialLeitura = { ...PONTO_SEM_RELOGIO, tipoDoRelogioDaLoja: async () => tipoDoRelogio };
    @Module({
      controllers: [AdmissaoPublicoController],
      providers: [
        AdmissaoPublicoService,
        { provide: DRIZZLE, useValue: db },
        { provide: AuditoriaService, useValue: registrar },
        { provide: PONTO_OFICIAL_LEITURA, useValue: ponto },
      ],
    })
    class ModuloDoTeste {}
    app = await NestFactory.create(ModuloDoTeste, { logger: false });
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
  });
  afterAll(async () => {
    await app?.close();
    if (chaveAntes === undefined) delete process.env.SEGREDOS_CHAVE;
    else process.env.SEGREDOS_CHAVE = chaveAntes;
    if (!pool) return;
    for (const t of [T, T2]) {
      for (const tab of [
        'admissao_evento', 'admissao_documento', 'contrato_envelope', 'esocial_envio', 'admissao', 'colaborador_dados_pessoais',
        'colaborador_regra_trabalho', 'candidato_evento', 'candidato', 'vaga', 'funcao_piso', 'acordo_coletivo',
      ])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from colaborador_funcao where colaborador_id in (select id from colaborador where tenant_id = $1)`, [t]).catch(() => {});
      for (const tab of ['colaborador', 'funcao', 'modulo_ativacao', 'unidade'])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(() => {
    auditoria.length = 0;
    // O servidor da loja: nenhum atrasado, a não ser no teste que pede (a tabela `edge_status` muda de forma entre as specs
    // que dividem o banco do CI — a leitura de verdade é do `servidores-da-empresa`, testada lá).
    atrasados = [];
    jest.spyOn(servidores, 'servidoresAtrasados').mockImplementation(async () => atrasados);
  });
  afterEach(() => jest.restoreAllMocks());

  // Os que os testes seguintes usam (a ordem dos testes é a do arquivo).
  let carla: { ficha: string; admissao: string; colaborador: string; codigo: string } = { ficha: '', admissao: '', colaborador: '', codigo: '' };
  let edu = '';

  // ── O "Contratar" ────────────────────────────────────────────────────────────────────────────────────────────────
  it('o módulo desligado na loja da ficha: o "Contratar" é o de antes, sem admissão; com o vínculo no corpo, 409', async () => {
    const f = await ficha({ unidade: lojaB, nome: 'Davi Teste Antigo' });
    expect(await erroDe(contratar(f, INTERMITENTE, presidente(), lojaB))).toBeInstanceOf(ConflictException);
    expect((await q(`select situacao from candidato where id = $1`, [f.id]))[0].situacao).toBe('aprovado');
    const r = await contratar(f, {}, presidente(), lojaB);
    expect(r).toMatchObject({ ok: true, vinculo: 'horista', jornadaTipo: 'horista', funcaoAchada: true });
    expect(await q(`select id from admissao where candidato_id = $1`, [f.id])).toEqual([]);
  });

  it('com o módulo ligado: só o presidente ou o gerente com "Admissões" (a supervisão nunca); a ficha de outra loja ou empresa é 404', async () => {
    const f = await ficha({ nome: 'Rui Teste Recusado' });
    expect(await erroDe(contratar(f, INTERMITENTE, gerente({ candidatos: true, cadastros: true })))).toBeInstanceOf(ForbiddenException);
    expect(await erroDe(contratar(f, INTERMITENTE, supervisao()))).toBeInstanceOf(ForbiddenException);
    expect(await erroDe(contratar(f, INTERMITENTE, presidente(), lojaB))).toBeInstanceOf(NotFoundException);
    expect(await erroDe(contratar(f, INTERMITENTE, presidente(T2), lojaC))).toBeInstanceOf(NotFoundException);
    expect(await erroDe(adm.previa(supervisao(), lojaA, { ...INTERMITENTE, candidatoId: f.id }))).toBeInstanceOf(ForbiddenException);
    expect((await q(`select situacao, colaborador_id from candidato where id = $1`, [f.id]))[0]).toEqual({ situacao: 'aprovado', colaborador_id: null });
  });

  it('o intermitente: a prévia ✓, o colaborador e a admissão numa transação, o link que não saiu com o wa.me, a pendência na Escala; o duplo toque devolve o mesmo', async () => {
    const f = await ficha({ nome: 'Carla Teste de Souza' });
    const pv: any = await adm.previa(gerente(), lojaA, { ...INTERMITENTE, candidatoId: f.id });
    expect(pv).toMatchObject({ candidato: { nome: 'Carla Teste de Souza', funcao: 'Auxiliar de cozinha', decisao: 'intermitente' }, vinculoSugerido: 'intermitente', horaNoiteMinimaCentavos: 3600 });
    expect(pv.itens.map((i: any) => [i.codigo, i.ok])).toEqual([['hora_noite', true], ['piso', true], ['colegas', true]]);
    // A prévia sem as horas (a tela pergunta antes de digitar): a hora da noite sai ✕ com o mínimo.
    const sem: any = await adm.previa(gerente(), lojaA, { vinculo: 'intermitente', candidatoId: f.id });
    expect(sem.itens.find((i: any) => i.codigo === 'hora_noite').ok).toBe(false);

    const r = await contratar(f, INTERMITENTE, gerente());
    expect(r).toMatchObject({ ok: true, vinculo: 'intermitente', link: { resultado: 'fora_da_janela' } });
    expect(r.link.waMe).toMatch(/^https:\/\/wa\.me\/552133330\d{3}\?text=/);
    const codigo = codigoDo(r);
    const texto = decodeURIComponent(r.link.waMe);
    expect(texto).toContain('Boa notícia, Carla! A Burger da Praça vai contratar você como auxiliar de cozinha, no contrato intermitente.');
    expect(texto).toContain('a sua chave Pix');

    const [a] = await q(
      `select colaborador_id, candidato_id, unidade_id, vinculo, funcao_id, funcao_nome, hora_dia_centavos, hora_noite_centavos,
              salario_mes_centavos, situacao, link_envio, link_enviado_em, link_hash, link_vence_em, vaga_pede_18, contratada_por_nome
         from admissao where id = $1`,
      [r.admissaoId],
    );
    expect(a).toMatchObject({
      colaborador_id: r.colaboradorId,
      candidato_id: f.id,
      unidade_id: lojaA,
      vinculo: 'intermitente',
      funcao_id: funcaoA,
      funcao_nome: 'Auxiliar de cozinha',
      hora_dia_centavos: 3000,
      hora_noite_centavos: 3600,
      salario_mes_centavos: null,
      situacao: 'em_andamento',
      link_envio: 'fora_da_janela',
      link_enviado_em: null,
      // A página de vagas da loja pede 18 anos (o padrão): a trava volta a ser conferida quando a data de nascimento chegar.
      vaga_pede_18: true,
      contratada_por_nome: 'Ana Gerente',
    });
    // No banco, só o resumo do código; vale 7 dias.
    expect(a.link_hash).toBe(hashDoCodigo(codigo));
    expect(Math.abs(new Date(a.link_vence_em).getTime() - (Date.now() + 7 * 86_400_000))).toBeLessThan(5 * 60_000);
    expect((await q(`select nome, vinculo::text, jornada_tipo, unidade_id from colaborador where id = $1`, [r.colaboradorId]))[0]).toEqual({
      nome: 'Carla Teste de Souza',
      vinculo: 'intermitente',
      jornada_tipo: 'horista',
      unidade_id: lojaA,
    });
    expect((await q(`select funcao_id from colaborador_funcao where colaborador_id = $1`, [r.colaboradorId])).map((x) => x.funcao_id)).toEqual([funcaoA]);
    expect((await q(`select situacao, colaborador_id from candidato where id = $1`, [f.id]))[0]).toEqual({ situacao: 'contratado', colaborador_id: r.colaboradorId });
    expect((await eventos(r.admissaoId)).map((e) => e.tipo)).toEqual(['contratada', 'link_nao_saiu']);
    expect((await eventos(r.admissaoId))[0].texto).toBe('Ana Gerente contratou: intermitente, R$ 30,00 a hora');
    // A pendência desce à Escala (a pessoa não entra num turno antes de a admissão ficar pronta).
    expect(await regra(r.colaboradorId)).toEqual({ menor_18: false, admissao_pendente: true });
    // A auditoria diz o QUE aconteceu, sem o telefone nem o valor da hora.
    const contratada = auditoria.find((x) => x.acao === 'admissao.contratada');
    expect(contratada.detalhe).toEqual({ candidatoId: f.id, colaboradorId: r.colaboradorId, vinculo: 'intermitente', funcaoAchada: true });
    expect(JSON.stringify(auditoria)).not.toContain(f.telefone.replace(/\D/g, ''));

    // O duplo toque: o MESMO pedido devolve a mesma admissão, sem outro link; outro pedido é 409.
    const r2 = await contratar(f, INTERMITENTE, gerente());
    expect(r2).toMatchObject({ ok: true, repetido: true, admissaoId: r.admissaoId, colaboradorId: r.colaboradorId, link: { resultado: null, waMe: null } });
    expect(await erroDe(contratar(f, { ...INTERMITENTE, horaDiaCentavos: 3100, horaNoiteCentavos: 3720 }, gerente()))).toBeInstanceOf(ConflictException);
    expect(Number((await q(`select count(*)::int as n from admissao where candidato_id = $1`, [f.id]))[0].n)).toBe(1);
    expect(Number((await q(`select count(*)::int as n from colaborador where tenant_id = $1 and telefone = $2`, [T, f.telefone]))[0].n)).toBe(1);
    expect((await eventos(r.admissaoId)).length).toBe(2);
    carla = { ficha: f.id, admissao: r.admissaoId, colaborador: r.colaboradorId, codigo };
  });

  it('a conferência de novo no servidor: a hora da noite, o piso e os colegas recusam com os itens, e nada é gravado', async () => {
    const f = await ficha({ nome: 'Bruno Teste Noite' });
    const e1 = await erroDe(contratar(f, { ...INTERMITENTE, horaNoiteCentavos: 3599 }));
    expect(e1).toBeInstanceOf(BadRequestException);
    expect(e1.getResponse()).toMatchObject({ code: 'CONTRATAR_CONFERENCIA' });
    expect(e1.getResponse().itens.find((i: any) => i.codigo === 'hora_noite').ok).toBe(false);
    // A Carla, da mesma função e loja, ganha R$ 30,00 a hora: R$ 29,00 fica abaixo dos colegas (CLT, art. 452-A).
    const e2 = await erroDe(contratar(f, { vinculo: 'intermitente', horaDiaCentavos: 2900, horaNoiteCentavos: 3480 }));
    const colegas = e2.getResponse().itens.find((i: any) => i.codigo === 'colegas');
    expect(colegas).toMatchObject({ ok: false });
    expect(colegas.detalhe).toContain('R$ 30,00 a hora');
    // O piso da função Chapeiro (R$ 8.000,00 por mês ÷ 220 = R$ 36,36 a hora).
    await q(`insert into funcao_piso (tenant_id, unidade_id, funcao_id, valor_mes, vigencia_inicio, fonte) values ($1, $2, $3, 8000.00, $4, 'Convenção de teste')`, [
      T, lojaA, funcaoB, somarDias(HOJE, -30),
    ]);
    const chapeiro = await ficha({ nome: 'Caio Teste Chapeiro', funcoes: ['Chapeiro'] });
    const e3 = await erroDe(contratar(chapeiro));
    const piso = e3.getResponse().itens.find((i: any) => i.codigo === 'piso');
    expect(piso).toMatchObject({ ok: false });
    expect(piso.detalhe).toContain('Convenção de teste');
    for (const id of [f.id, chapeiro.id])
      expect((await q(`select situacao, colaborador_id from candidato where id = $1`, [id]))[0]).toEqual({ situacao: 'aprovado', colaborador_id: null });
    expect(await q(`select id from admissao where candidato_id = any($1::uuid[])`, [[f.id, chapeiro.id]])).toEqual([]);
    // Na mesma hora dos colegas, passa.
    const ok = await contratar(f);
    expect(ok).toMatchObject({ ok: true, vinculo: 'intermitente' });
  });

  it('a CI-2 (quem já é CLT não vira intermitente), o servidor da loja atrasado, a pré-entrevista e o "Não seguir" recusam', async () => {
    const telefoneEdu = tel();
    const criado: any = await colaboradores.create(T, { nome: 'Edu Teste CLT', telefone: telefoneEdu, vinculo: 'clt', jornadaTipo: '5x2', unidadeId: lojaA } as any, 'presidente', lojaA);
    edu = String(criado.id);
    const f = await ficha({ nome: 'Edu Teste CLT', telefone: telefoneEdu });
    const e = await erroDe(contratar(f));
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.message).toBe(MSG_CI2);
    const pv: any = await adm.previa(presidente(), lojaA, { ...INTERMITENTE, candidatoId: f.id });
    expect(pv.itens[0]).toMatchObject({ codigo: 'ci2', ok: false });

    atrasados = [{ id: 'e1', nome: 'Servidor do balcão', versao: '1.30.21', vistoEm: null, pronto: false }];
    const g = await ficha({ nome: 'Fred Teste Servidor' });
    const e2 = await erroDe(contratar(g));
    expect(e2).toBeInstanceOf(ConflictException);
    expect(e2.message).toContain('"Servidor do balcão" (versão 1.30.21)');
    expect(e2.message).toContain('1.30.22');
    expect(await q(`select id from admissao where candidato_id = $1`, [g.id])).toEqual([]);
    atrasados = [];

    const pre = await ficha({ nome: 'Ota Teste Pre', situacao: 'pre_entrevista', decisao: null });
    expect(await erroDe(contratar(pre))).toBeInstanceOf(ConflictException);
    const nao = await ficha({ nome: 'Gil Teste Nao', decisao: 'nao_seguir', situacao: 'reprovado' });
    expect(await erroDe(contratar(nao))).toBeInstanceOf(ConflictException);
  });

  it('a CLT: a 5x2 pela vaga aberta (o salário da vaga); sem a vaga, 400; a 12x36 sem acordo coletivo, 400, e com ele, passa', async () => {
    const [{ id: vaga5 }] = await q(
      `insert into vaga (tenant_id, unidade_id, funcao_id, funcao_nome, escala, dias, entrada, saida, intervalo_min, salario_mes, divisor, hora_valor)
       values ($1, $2, $3, 'Auxiliar de cozinha', '5x2', array['seg','ter','qua','qui','sex'], '09:00', '17:00', 60, 2100.00, 220, 9.55) returning id`,
      [T, lojaA, funcaoA],
    );
    const f5 = await ficha({ nome: 'Hana Teste Cinco', decisao: 'clt_5x2', vagaId: vaga5 });
    const pv: any = await adm.previa(presidente(), lojaA, { vinculo: 'clt_5x2', candidatoId: f5.id });
    expect(pv.itens).toEqual([{ codigo: 'vaga', ok: true, titulo: 'Vaga CLT aberta', detalhe: 'Auxiliar de cozinha, 5x2, R$ 2.100,00 por mês, das 09:00 às 17:00.' }]);
    expect(pv.vaga).toMatchObject({ id: vaga5, escala: '5x2', salarioMesCentavos: 210_000 });
    // A hora não vai na CLT.
    expect(await erroDe(contratar(f5, { vinculo: 'clt_5x2', horaDiaCentavos: 3000 }))).toBeInstanceOf(BadRequestException);
    const r = await contratar(f5, { vinculo: 'clt_5x2' });
    expect(r).toMatchObject({ ok: true, vinculo: 'clt_5x2' });
    expect(texto(r)).not.toContain('Pix');
    expect((await q(`select vinculo::text, jornada_tipo from colaborador where id = $1`, [r.colaboradorId]))[0]).toEqual({ vinculo: 'clt', jornada_tipo: '5x2' });
    expect((await q(`select salario_mes_centavos, hora_dia_centavos, vaga_id from admissao where id = $1`, [r.admissaoId]))[0]).toEqual({
      salario_mes_centavos: 210_000,
      hora_dia_centavos: null,
      vaga_id: vaga5,
    });
    expect((await eventos(r.admissaoId))[0].texto).toBe('Paulo Presidente contratou: CLT 5x2, R$ 2.100,00 por mês');
    // A vaga vira PREENCHIDA na mesma transação (e a auditoria diz qual); outra ficha pela mesma vaga não acha vaga aberta.
    expect((await q(`select situacao, fechada_em is not null as fechada from vaga where id = $1`, [vaga5]))[0]).toEqual({ situacao: 'preenchida', fechada: true });
    expect(auditoria.filter((x) => x.acao === 'admissao.contratada').at(-1).detalhe).toMatchObject({ vinculo: 'clt_5x2', vagaPreenchidaId: vaga5 });
    const outra = await ficha({ nome: 'Kai Teste Mesma Vaga', decisao: 'clt_5x2', vagaId: vaga5 });
    const eOutra = await erroDe(contratar(outra, { vinculo: 'clt_5x2' }));
    expect(eOutra).toBeInstanceOf(BadRequestException);
    expect(eOutra.getResponse().code).toBe('CONTRATAR_CONFERENCIA');
    // O duplo toque da primeira continua devolvendo a mesma admissão (V149), com a vaga já preenchida.
    expect(await contratar(f5, { vinculo: 'clt_5x2' })).toMatchObject({ admissaoId: r.admissaoId, repetido: true });

    // Dois "Contratar" pela MESMA vaga ao mesmo tempo: o que chega depois à gravação condicional recebe 409 e não grava nada.
    // A vaga fica travada por esta conexão; o "Contratar" lê a vaga aberta (a leitura não trava), para na gravação e, quando
    // a vaga fecha e a trava sai, a gravação condicional não acha mais a vaga aberta.
    const [{ id: vagaCorrida }] = await q(
      `insert into vaga (tenant_id, unidade_id, funcao_id, funcao_nome, escala, dias, entrada, saida, intervalo_min, salario_mes, divisor, hora_valor)
       values ($1, $2, $3, 'Auxiliar de cozinha', '5x2', array['seg','ter','qua','qui','sex'], '09:00', '17:00', 60, 2100.00, 220, 9.55) returning id`,
      [T, lojaA, funcaoA],
    );
    const lia = await ficha({ nome: 'Lia Teste Corrida', decisao: 'clt_5x2', vagaId: vagaCorrida });
    const trava = await pool.connect();
    try {
      await trava.query('begin');
      await trava.query(`select id from vaga where id = $1 for update`, [vagaCorrida]);
      const [{ pid }] = (await trava.query('select pg_backend_pid() as pid')).rows;
      const pedido = erroDe(contratar(lia, { vinculo: 'clt_5x2' }));
      // Espera o "Contratar" ficar preso ATRÁS desta conexão (V72), nunca "qualquer espera de trava".
      let preso = false;
      for (let i = 0; i < 400 && !preso; i++) {
        const [{ n }] = (await pool.query(`select count(*)::int as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`, [pid])).rows;
        preso = n > 0;
        if (!preso) await new Promise((ok) => setTimeout(ok, 25));
      }
      expect(preso).toBe(true);
      await trava.query(`update vaga set situacao = 'fechada', fechada_em = clock_timestamp() where id = $1`, [vagaCorrida]);
      await trava.query('commit');
      const eCorrida = await pedido;
      expect(eCorrida).toBeInstanceOf(ConflictException);
      expect(eCorrida.getResponse()).toMatchObject({ code: 'VAGA_NAO_ESTA_ABERTA' });
      expect(eCorrida.message).toMatch(/preenchida ou fechada/);
    } finally {
      await trava.query('rollback').catch(() => {});
      trava.release();
    }
    expect(await q(`select id from admissao where candidato_id = $1`, [lia.id])).toEqual([]);
    expect(await q(`select id from colaborador where tenant_id = $1 and nome = 'Lia Teste Corrida'`, [T])).toEqual([]);
    expect((await q(`select situacao from candidato where id = $1`, [lia.id]))[0].situacao).toBe('aprovado');

    const semVaga = await ficha({ nome: 'Ivo Teste Sem Vaga', decisao: 'clt_5x2' });
    const e = await erroDe(contratar(semVaga, { vinculo: 'clt_5x2' }));
    expect(e).toBeInstanceOf(BadRequestException);
    expect(e.getResponse().message).toContain('abra a vaga pela Escala');

    const [{ id: vaga12 }] = await q(
      `insert into vaga (tenant_id, unidade_id, funcao_id, funcao_nome, escala, primeiro_dia, entrada, saida, intervalo_min, salario_mes, divisor, hora_valor)
       values ($1, $2, $3, 'Auxiliar de cozinha', '12x36', $4, '07:00', '19:00', 60, 2400.00, 210, 11.43) returning id`,
      [T, lojaA, funcaoA, HOJE],
    );
    const f12 = await ficha({ nome: 'Jade Teste Doze', decisao: 'clt_12x36', vagaId: vaga12 });
    const e12 = await erroDe(contratar(f12, { vinculo: 'clt_12x36' }));
    expect(e12.getResponse().itens.map((i: any) => [i.codigo, i.ok])).toEqual([['vaga', true], ['acordo', false]]);
    const pdf = Buffer.from('%PDF-1.7 convencao de teste');
    await q(
      `insert into acordo_coletivo (tenant_id, unidade_id, tipo, permite_12x36, vigencia_inicio, arquivo, arquivo_nome, arquivo_bytes, arquivo_sha256)
       values ($1, null, 'convencao', true, $2, $3, 'convencao.pdf', $4, $5)`,
      [T, somarDias(HOJE, -10), pdf, pdf.length, sha256(pdf)],
    );
    const r12 = await contratar(f12, { vinculo: 'clt_12x36' });
    expect((await q(`select vinculo::text, jornada_tipo from colaborador where id = $1`, [r12.colaboradorId]))[0]).toEqual({ vinculo: 'clt', jornada_tipo: '12x36' });
  });
  const texto = (r: any) => decodeURIComponent(String(r?.link?.waMe ?? ''));

  // ── O link seguro (a página pública pelo HTTP) ──────────────────────────────────────────────────────────────────
  it('o GET do link: só o que a página precisa (nunca os dados), a 1ª abertura no histórico uma vez; o código que não vale = "vencido"', async () => {
    const p = await ver(carla.codigo);
    expect(p.status).toBe(200);
    expect(p.cache).toBe('no-store');
    expect(p.corpo).toEqual({
      situacao: 'aberto',
      loja: 'Burger da Praça',
      primeiroNome: 'Carla',
      venceEm: expect.any(String),
      vinculo: 'intermitente',
      pedePix: true,
      documentosEnviados: [],
      frenteEmPdf: false,
      pedeConducao: false,
    });
    await ver(carla.codigo);
    expect((await eventos(carla.admissao)).filter((e) => e.tipo === 'link_aberto').map((e) => e.texto)).toEqual(['Carla abriu o link']);
    const vencido = { situacao: 'vencido', loja: null, primeiroNome: null, venceEm: null, vinculo: null, pedePix: false, documentosEnviados: [], frenteEmPdf: false, pedeConducao: false };
    for (const outro of [novoCodigo(), 'abc', `${carla.codigo.slice(0, 31)}!`]) expect((await ver(encodeURIComponent(outro))).corpo).toEqual(vencido);
  });

  it('o documento: cifrado (o decifrado é igual ao enviado), o tipo pelos bytes, 5 MB passa e 5 MB + 1 é recusado pelo envio; o novo do mesmo tipo troca o anterior', async () => {
    expect((await mandarDoc(carla.codigo, 'aso', jpeg())).status).toBe(400);
    expect((await mandarDoc(carla.codigo, 'doc_frente', jpeg(), { nome: 'x' })).status).toBe(400);
    expect((await mandarDoc(carla.codigo, 'doc_frente', null)).status).toBe(400);
    const falso = await mandarDoc(carla.codigo, 'doc_frente', Buffer.from('isto é um texto com o nome foto.jpg'));
    expect(falso).toMatchObject({ status: 400 });
    expect(falso.corpo.message).toContain('JPG, PNG ou WebP');
    const grande = await mandarDoc(carla.codigo, 'doc_frente', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(LIMITE_DA_ADMISSAO - 2)]));
    expect(grande.status).toBe(413);
    expect(grande.corpo.code).toBe('ADMISSAO_ARQUIVO_GRANDE');
    const cinco = await mandarDoc(carla.codigo, 'doc_frente', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(LIMITE_DA_ADMISSAO - 3)]));
    expect(cinco).toEqual({ status: 200, corpo: { ok: true, tipo: 'doc_frente' } });
    expect(await q(`select id from admissao_documento where admissao_id = $1`, [carla.admissao])).toHaveLength(1);

    const frente = jpeg(4096);
    expect((await mandarDoc(carla.codigo, 'doc_frente', frente)).status).toBe(200);
    const docs = await q(`select tipo, mime, bytes, sha256, conteudo_cifrado, enviado_por from admissao_documento where admissao_id = $1`, [carla.admissao]);
    expect(docs).toHaveLength(1); // o de 5 MB saiu (a loja ainda não tinha visto)
    expect(docs[0]).toMatchObject({ tipo: 'doc_frente', mime: 'image/jpeg', bytes: frente.length, sha256: sha256(frente), enviado_por: 'pessoa' });
    expect(docs[0].conteudo_cifrado).toMatch(/^v1:/);
    expect(decifrarBytes(docs[0].conteudo_cifrado).equals(frente)).toBe(true);
    carlaFrente = frente;
    // Sem o verso (a frente é foto, não PDF), o "Mandar tudo" pede o verso.
    const semVerso = await mandarDados(carla.codigo, dados(CPF_CARLA));
    expect(semVerso).toMatchObject({ status: 400, corpo: { campo: 'documento', code: 'DADOS_INVALIDOS' } });
    expect((await mandarDoc(carla.codigo, 'doc_verso', jpeg())).status).toBe(200);
    expect((await ver(carla.codigo)).corpo.documentosEnviados).toEqual(['doc_frente', 'doc_verso']);
  });
  let carlaFrente: Buffer = Buffer.alloc(0);

  it('os dados: cada campo errado volta com o nome; menor de 16; a chave Pix de outro CPF; o CPF de outra pessoa da empresa; nada gravado na recusa', async () => {
    const campo = async (corpo: unknown) => {
      const r = await mandarDados(carla.codigo, corpo);
      expect(r.status).toBe(400);
      expect(r.corpo.code).toBe('DADOS_INVALIDOS');
      return r.corpo.campo;
    };
    expect(await campo(dados('123.456.789-00'))).toBe('cpf');
    expect(await campo({ ...dados(CPF_CARLA), salario: 1 })).toBe('salario');
    expect(await campo(dados(CPF_CARLA, { nascimento: `${ANO - 15}-01-01` }))).toBe('nascimento');
    expect(await campo(dados(CPF_CARLA, { racaCor: 9 }))).toBe('racaCor');
    expect(await campo(dados(CPF_CARLA, { endereco: { ...dados(CPF_CARLA).endereco, codMunicipio: '' } }))).toBe('endereco.cep');
    expect(await campo(dados(CPF_CARLA, { dependentes: [{ tipo: '02', nome: 'Lia Teste', nascimento: '2018-03-01', cpf: null, irrf: true, salarioFamilia: false, incapaz: false }] }))).toBe('dependentes.0.tipo');
    expect(await campo(dados(CPF_CARLA, { vt: { quer: true, meios: [] } }))).toBe('vt.meios');
    // O PIS (frente 3): o dígito errado sempre; sem ele, só com o relógio REP-C da Portaria 1.510 na loja (a leitura simulada).
    expect(await campo(dados(CPF_CARLA, { pis: '100.00000.00-7' }))).toBe('pis');
    tipoDoRelogio = 'rep_c_1510';
    try {
      expect(await mandarDados(carla.codigo, dados(CPF_CARLA))).toEqual({
        status: 400,
        corpo: { message: 'Informe o PIS: o relógio desta loja pede.', campo: 'pis', code: 'DADOS_INVALIDOS' },
      });
    } finally {
      tipoDoRelogio = null;
    }
    const outro = await mandarDados(carla.codigo, dados(CPF_CARLA, { pix: { tipo: 'cpf', chave: CPF_EDU, consentimento: true } }));
    expect(outro.corpo).toMatchObject({ campo: 'pix.chave', message: 'A chave tem de ser do seu CPF.' });
    // O CPF que já é de outra pessoa da empresa (o Edu): 409, sem dizer de quem.
    await q(`insert into colaborador_dados_pessoais (colaborador_id, tenant_id, cpf) values ($1, $2, $3)`, [edu, T, CPF_EDU]);
    const repetido = await mandarDados(carla.codigo, dados(CPF_EDU));
    expect(repetido.status).toBe(409);
    expect(repetido.corpo).toEqual({ message: 'Este CPF já está cadastrado na loja. Fale com a loja pelo WhatsApp.', code: 'CPF_JA_CADASTRADO' });
    expect(JSON.stringify(repetido.corpo)).not.toContain('Edu');
    expect(await q(`select 1 from colaborador_dados_pessoais where colaborador_id = $1`, [carla.colaborador])).toEqual([]);
    expect((await q(`select dados_recebidos_em from admissao where id = $1`, [carla.admissao]))[0].dados_recebidos_em).toBeNull();
  });

  it('o "Mandar tudo": os dados gravados (a chave Pix cifrada), a página "enviado", a auditoria sem valor; o mesmo pedido repete a resposta, outro é 409', async () => {
    const corpo = dados(CPF_CARLA);
    const r = await mandarDados(carla.codigo, corpo);
    expect(r).toEqual({ status: 200, corpo: { ok: true, situacao: 'enviado', primeiroNome: 'Carla' } });
    const [dp] = await q(
      `select cpf, pis, sexo, to_char(data_nascimento, 'YYYY-MM-DD') as nascimento, raca_cor, grau_instr, end_cep, end_cod_municipio, end_uf,
              deficiencia, dependentes, pix_tipo, pix_chave_cifrada, pix_consentimento_em
         from colaborador_dados_pessoais where colaborador_id = $1`,
      [carla.colaborador],
    );
    expect(dp).toMatchObject({ cpf: CPF_CARLA, pis: null, sexo: 'F', nascimento: '2000-05-10', raca_cor: 3, grau_instr: '07', end_cep: '20000000', end_cod_municipio: '3304557', end_uf: 'RJ', deficiencia: {}, dependentes: [], pix_tipo: 'cpf' });
    expect(dp.pix_chave_cifrada).toMatch(/^v1:/);
    expect(decifrar(dp.pix_chave_cifrada)).toBe(CPF_CARLA);
    expect(dp.pix_consentimento_em).not.toBeNull();
    expect((await q(`select vt_quer, vt_meios, termo_imagem_pedido, dados_recebidos_em is not null as chegou from admissao where id = $1`, [carla.admissao]))[0]).toEqual({
      vt_quer: true,
      vt_meios: ['ônibus'],
      termo_imagem_pedido: false,
      chegou: true,
    });
    expect((await eventos(carla.admissao)).at(-1)).toEqual({ tipo: 'dados_recebidos', texto: 'Carla mandou os dados, 2 fotos e a chave Pix' });
    // A Escala: o domingo de folga quinzenal da empregada (CLT, art. 386); adulta, sem a marca de menor.
    expect((await q(`select domingo_quinzenal, menor_18, admissao_pendente from colaborador_regra_trabalho where id = $1`, [carla.colaborador]))[0]).toEqual({
      domingo_quinzenal: true,
      menor_18: false,
      admissao_pendente: true,
    });
    const recebidos = auditoria.find((x) => x.acao === 'admissao.dados_recebidos');
    expect(recebidos).toMatchObject({ detalhe: { fotos: 2, chavePix: true, termoImagem: false }, origem: 'link', atorId: null });
    const tudo = JSON.stringify(auditoria);
    for (const sensivel of [CPF_CARLA, '2000-05-10', '20000000', 'Rua Teste']) expect(tudo).not.toContain(sensivel);

    expect(await mandarDados(carla.codigo, corpo)).toEqual({ status: 200, corpo: { ok: true, situacao: 'enviado', primeiroNome: 'Carla' } });
    const outro = await mandarDados(carla.codigo, dados(CPF_CARLA, { endereco: { ...corpo.endereco, numero: '11' } }));
    expect(outro).toMatchObject({ status: 409, corpo: { code: 'DADOS_JA_ENVIADOS' } });
    // O relógio virou REP-C depois do envio (V149): a repetição do MESMO pedido devolve a mesma resposta, sem pedir o PIS;
    // o pedido com o PIS a mais é outro pedido (409 — corrigir é com a loja).
    tipoDoRelogio = 'rep_c_1510';
    try {
      expect(await mandarDados(carla.codigo, corpo)).toEqual({ status: 200, corpo: { ok: true, situacao: 'enviado', primeiroNome: 'Carla' } });
      expect(await mandarDados(carla.codigo, dados(CPF_CARLA, { pis: '123.45678.90-0' }))).toMatchObject({ status: 409, corpo: { code: 'DADOS_JA_ENVIADOS' } });
    } finally {
      tipoDoRelogio = null;
    }
    expect((await q(`select pis from colaborador_dados_pessoais where colaborador_id = $1`, [carla.colaborador]))[0].pis).toBeNull();
    expect((await ver(carla.codigo)).corpo).toMatchObject({ situacao: 'enviado', documentosEnviados: ['doc_frente', 'doc_verso'] });
    expect(await mandarDoc(carla.codigo, 'doc_verso', jpeg())).toMatchObject({ status: 409, corpo: { code: 'DADOS_JA_ENVIADOS' } });
  });

  it('a condução, com as vagas em ordem: a página a pede a quem a ficha não diz, e o que chega vai para onde o vale já lê', async () => {
    const CONDUCAO = { tempo: '30_60', conducoes: 2, gastoCentavos: 1120, volta: 'nao_tem' };
    const antes = process.env.VAGAS_EM_ORDEM;
    try {
      delete process.env.VAGAS_EM_ORDEM;
      const f = await ficha({ nome: 'Lia Teste da Condução' });
      const codigo = codigoDo(await contratar(f));
      expect((await ver(codigo)).corpo.pedeConducao).toBe(false);
      process.env.VAGAS_EM_ORDEM = '1';
      expect((await ver(codigo)).corpo.pedeConducao).toBe(true);
      await q(`update candidato set gasto_dia = 9.50 where id = $1`, [f.id]);
      expect((await ver(codigo)).corpo.pedeConducao).toBe(false);
      await q(`update candidato set gasto_dia = null where id = $1`, [f.id]);

      await mandarDoc(codigo, 'doc_frente', jpeg());
      await mandarDoc(codigo, 'doc_verso', jpeg());
      const corpo = dados(cpfCom('741852963'), { nomeCivil: 'Lia Teste da Condução', vt: { quer: true, meios: ['ônibus'], conducao: CONDUCAO } });
      expect((await mandarDados(codigo, corpo)).status).toBe(200);
      const [c] = await q(`select tempo_ate_loja, conducoes, gasto_dia, volta_noite from candidato where id = $1`, [f.id]);
      expect({ ...c, gasto_dia: Number(c.gasto_dia) }).toEqual({ tempo_ate_loja: '30_60', conducoes: 2, gasto_dia: 11.2, volta_noite: 'nao_tem' });
      // O mesmo pedido outra vez é o mesmo; com outra condução, é outro.
      expect((await mandarDados(codigo, corpo)).status).toBe(200);
      expect(await mandarDados(codigo, { ...corpo, vt: { ...corpo.vt, conducao: { ...CONDUCAO, conducoes: 3 } } })).toMatchObject({ status: 409, corpo: { code: 'DADOS_JA_ENVIADOS' } });
    } finally {
      if (antes === undefined) delete process.env.VAGAS_EM_ORDEM;
      else process.env.VAGAS_EM_ORDEM = antes;
    }
  });

  // ── A gestão: a lista, a gaveta, o arquivo ──────────────────────────────────────────────────────────────────────
  it('a lista da loja com a conta e a contagem; os filtros; o isolamento por loja e empresa; a supervisão e o gerente sem "Admissões" recusados', async () => {
    const l: any = await adm.lista(gerente(), lojaA, {});
    const linha = l.itens.find((x: any) => x.id === carla.admissao);
    expect(linha).toMatchObject({
      nome: 'Carla Teste de Souza',
      funcao: 'Auxiliar de cozinha',
      vinculo: 'intermitente',
      horaDiaCentavos: 3000,
      horaNoiteCentavos: 3600,
      situacao: 'em_andamento',
      proximo: 'conferir o documento e a chave Pix',
      linkVencido: false,
    });
    expect(linha.total).toBe(7);
    expect(l.contagem.todas).toBe(l.itens.length);
    expect(l.contagem.faltam + l.contagem.prontas + l.contagem.vencido).toBe(l.contagem.todas);
    const clt: any = await adm.lista(gerente(), lojaA, { vinculo: 'clt_5x2' });
    expect(clt.itens.length).toBeGreaterThan(0);
    expect(clt.itens.every((x: any) => x.vinculo === 'clt_5x2')).toBe(true);
    expect((await adm.lista(gerente(), lojaA, { situacao: 'prontas' })).itens).toEqual([]);
    expect(await erroDe(adm.lista(gerente(), lojaA, { situacao: 'todas as lojas' }))).toBeInstanceOf(BadRequestException);
    expect(await erroDe(adm.lista(gerente(), lojaA, { vinculo: 'horista' }))).toBeInstanceOf(BadRequestException);
    // A loja B (outra loja da empresa) e a outra empresa não veem a admissão da loja A.
    expect((await adm.lista(presidente(), lojaB, {})).itens.map((x: any) => x.id)).not.toContain(carla.admissao);
    expect((await adm.lista(presidente(T2), null, {})).itens).toEqual([]);
    expect(await erroDe(adm.lista(supervisao(), lojaA, {}))).toBeInstanceOf(ForbiddenException);
    expect(await erroDe(adm.lista(gerente({ candidatos: true, cadastros: true }), lojaA, {}))).toBeInstanceOf(ForbiddenException);
  });

  it('a gaveta: o CPF e a chave só mascarados, nada de nascimento, raça/cor, deficiência; o arquivo decifrado só da empresa e da loja dele', async () => {
    const g: any = await adm.gaveta(gerente(), lojaA, carla.admissao);
    const mascara = `***.${CPF_CARLA.slice(3, 6)}.${CPF_CARLA.slice(6, 9)}-**`;
    expect(g).toMatchObject({
      nome: 'Carla Teste de Souza',
      vinculo: 'intermitente',
      cpfMascarado: mascara,
      pixMascarado: mascara,
      contratadaPorNome: 'Ana Gerente',
      vt: { quer: true, meios: ['ônibus'] },
      termoImagemPedido: false,
      link: { envio: 'fora_da_janela', abertoEm: expect.any(String) },
    });
    expect(g.documentos.map((d: any) => d.tipo).sort()).toEqual(['doc_frente', 'doc_verso']);
    expect(g.conta.itens.find((i: any) => i.codigo === 'dados').estado).toBe('feito');
    const json = JSON.stringify(g);
    for (const sensivel of [CPF_CARLA, '2000-05-10', 'v1:', '3304557']) expect(json).not.toContain(sensivel);
    for (const chave of ['cpf', 'nascimento', 'racaCor', 'deficiencia', 'dependentes', 'pix', 'asoResultado']) expect(g).not.toHaveProperty(chave);

    const frente = g.documentos.find((d: any) => d.tipo === 'doc_frente');
    const arq = await adm.arquivo(gerente(), lojaA, carla.admissao, frente.id);
    expect(arq.mime).toBe('image/jpeg');
    expect(arq.bytes.equals(carlaFrente)).toBe(true);
    for (const [quem, loja] of [[presidente(T2), lojaC], [gerente(), lojaB]] as const) {
      expect(await erroDe(adm.gaveta(quem, loja, carla.admissao))).toBeInstanceOf(NotFoundException);
      expect(await erroDe(adm.arquivo(quem, loja, carla.admissao, frente.id))).toBeInstanceOf(NotFoundException);
    }
    expect(await erroDe(adm.gaveta(gerente(), lojaA, 'nao-e-um-id'))).toBeInstanceOf(NotFoundException);
    expect(await erroDe(adm.gaveta(supervisao(), lojaA, carla.admissao))).toBeInstanceOf(ForbiddenException);
  });

  // ── As conferências, o ASO e o link novo ───────────────────────────────────────────────────────────────────────
  it('as conferências do documento e da chave Pix e o ASO (data no futuro, arquivo falso e sem arquivo recusados; a auditoria sem o resultado)', async () => {
    expect(await erroDe(adm.conferir(gerente(), lojaA, carla.admissao, 'documento', { conferencia: 'talvez' }))).toBeInstanceOf(BadRequestException);
    expect(await erroDe(adm.conferir(gerente(), lojaA, carla.admissao, 'documento', { conferencia: 'ok', nota: 'x' }))).toBeInstanceOf(BadRequestException);
    const d: any = await adm.conferir(gerente(), lojaA, carla.admissao, 'documento', { conferencia: 'ok' });
    expect(d.conta.itens.find((i: any) => i.codigo === 'documento').estado).toBe('feito');
    const p: any = await adm.conferir(gerente(), lojaA, carla.admissao, 'pix', { conferencia: 'ok' });
    expect(p.conta.itens.find((i: any) => i.codigo === 'pix').estado).toBe('feito');
    expect(auditoria.filter((x) => x.acao.endsWith('_conferido')).map((x) => [x.acao, x.detalhe])).toEqual([
      ['admissao.documento_conferido', { conferencia: 'ok' }],
      ['admissao.pix_conferido', { conferencia: 'ok' }],
    ]);
    // A admissão sem os dados ainda (a do Bruno, no teste da conferência) não confere.
    const [{ id: semDados }] = await q(`select id from admissao where tenant_id = $1 and dados_recebidos_em is null and situacao = 'em_andamento' and vinculo = 'intermitente' order by created_at limit 1`, [T]);
    expect(await erroDe(adm.conferir(gerente(), lojaA, semDados, 'documento', { conferencia: 'ok' }))).toBeInstanceOf(ConflictException);

    const aso = (dto: any, arquivo?: Buffer) => adm.aso(gerente(), lojaA, carla.admissao, dto, arquivo ? { buffer: arquivo, size: arquivo.length } : undefined);
    expect((await erroDe(aso({ resultado: 'apto', data: somarDias(HOJE, 1) }, jpeg()))).message).toContain('futuro');
    expect(await erroDe(aso({ resultado: 'apto', data: '2026-02-30' }, jpeg()))).toBeInstanceOf(BadRequestException);
    expect(await erroDe(aso({ resultado: 'talvez', data: HOJE }, jpeg()))).toBeInstanceOf(BadRequestException);
    expect(await erroDe(aso({ resultado: 'apto', data: HOJE }))).toBeInstanceOf(BadRequestException);
    expect(await erroDe(aso({ resultado: 'apto', data: HOJE }, Buffer.from('não é um exame')))).toBeInstanceOf(BadRequestException);
    expect(await erroDe(aso({ resultado: 'apto', data: HOJE, cid: 'J00' }, jpeg()))).toBeInstanceOf(BadRequestException);
    auditoria.length = 0;
    const r: any = await aso({ resultado: 'apto', data: HOJE }, jpeg());
    expect(r.conta.itens.find((i: any) => i.codigo === 'aso').estado).toBe('feito');
    // O segundo ASO troca o primeiro (fica o histórico).
    await aso({ resultado: 'apto', data: somarDias(HOJE, -1) }, jpeg());
    expect(await q(`select substituido_em is null as vale from admissao_documento where admissao_id = $1 and tipo = 'aso' order by created_at`, [carla.admissao])).toEqual([
      { vale: false },
      { vale: true },
    ]);
    expect(auditoria.filter((x) => x.acao === 'admissao.aso_registrado').map((x) => x.detalhe)).toEqual([{ arquivo: true }, { arquivo: true }]);
    expect(JSON.stringify(auditoria)).not.toContain('apto');
  });

  it('o link novo: sem nada recusado, 409; com o documento recusado, o código antigo morre e a página começa em branco — e aceita os dados de novo', async () => {
    expect(await erroDe(adm.linkNovo(gerente(), lojaA, carla.admissao))).toBeInstanceOf(ConflictException);
    await adm.conferir(gerente(), lojaA, carla.admissao, 'documento', { conferencia: 'recusado' });
    const n: any = await adm.linkNovo(gerente(), lojaA, carla.admissao);
    expect(n).toMatchObject({ resultado: 'fora_da_janela', venceEm: expect.any(String) });
    const novo = codigoDo(n);
    expect(novo).not.toBe(carla.codigo);
    expect((await ver(carla.codigo)).corpo.situacao).toBe('vencido');
    expect((await ver(novo)).corpo).toMatchObject({ situacao: 'aberto', documentosEnviados: [] });
    expect((await q(`select dados_recebidos_em, documento_conferencia, pix_conferencia from admissao where id = $1`, [carla.admissao]))[0]).toEqual({
      dados_recebidos_em: null,
      documento_conferencia: null,
      pix_conferencia: null,
    });
    // As fotos de antes saem do caminho (o arquivo fica até o expurgo); o ASO, que é da loja, fica.
    expect(
      await q(`select tipo from admissao_documento where admissao_id = $1 and substituido_em is null order by tipo`, [carla.admissao]),
    ).toEqual([{ tipo: 'aso' }]);
    expect((await eventos(carla.admissao)).map((e) => e.tipo)).toContain('link_novo');
    expect((await mandarDoc(novo, 'doc_frente', jpeg())).status).toBe(200);
    expect((await mandarDoc(novo, 'doc_verso', jpeg())).status).toBe(200);
    // Agora com o relógio REP-C na loja (frente 3): o PIS vem com os pontos e o traço e fica gravado com os 11 dígitos.
    tipoDoRelogio = 'rep_c_1510';
    try {
      const r = await mandarDados(novo, dados(CPF_CARLA, { endereco: { ...dados(CPF_CARLA).endereco, numero: '11' }, pis: '123.45678.90-0' }));
      expect(r.status).toBe(200);
    } finally {
      tipoDoRelogio = null;
    }
    expect((await q(`select end_numero, pis from colaborador_dados_pessoais where colaborador_id = $1`, [carla.colaborador]))[0]).toEqual({
      end_numero: '11',
      pis: '12345678900',
    });
    carla.codigo = novo;
  });

  // ── A marca "Menor de 18" e a trava da idade ─────────────────────────────────────────────────────────────────────
  it('menor de 18 pelo link: a marca vai à loja e a trava da idade bloqueia; no aniversário de 18 a rotina tira a marca e a trava', async () => {
    const f = await ficha({ nome: 'Gabi Teste Menor' });
    const r = await contratar(f);
    const codigo = codigoDo(r);
    await mandarDoc(codigo, 'doc_frente', Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(64)]));
    // A frente em PDF: o verso pode faltar.
    expect((await ver(codigo)).corpo).toMatchObject({ frenteEmPdf: true, documentosEnviados: ['doc_frente'] });
    const nascimento = `${ANO - 17}-01-01`;
    const ok = await mandarDados(codigo, dados(CPF_GABI, { nomeCivil: 'Gabi Teste Menor', nascimento }));
    expect(ok.status).toBe(200);
    expect(await regra(r.colaboradorId)).toEqual({ menor_18: true, admissao_pendente: true });
    const ev = (await eventos(r.admissaoId)).map((e) => e.tipo);
    expect(ev).toEqual(expect.arrayContaining(['dados_recebidos', 'idade', 'menor_18']));
    expect((await eventos(r.admissaoId)).find((e) => e.tipo === 'idade')!.texto).toContain('17 anos');
    const g: any = await adm.gaveta(presidente(), lojaA, r.admissaoId);
    expect(g).toMatchObject({ menor18: true, vagaPede18: true, conta: { bloqueio: 'idade', pronta: false } });

    // O aniversário de 18 é hoje: a rotina tira a marca (a mesma conta da `menorDe18`) e refaz a conta da admissão viva.
    await q(`update colaborador_dados_pessoais set data_nascimento = ($2::date - interval '18 years')::date where colaborador_id = $1`, [r.colaboradorId, HOJE]);
    const v = await rotina.umaVolta(T);
    expect(v.marcas).toBeGreaterThanOrEqual(1);
    expect(v.admissoes).toBeGreaterThanOrEqual(1);
    expect((await regra(r.colaboradorId)).menor_18).toBe(false);
    expect((await q(`select menor_18 from admissao where id = $1`, [r.admissaoId]))[0].menor_18).toBe(false);
    expect((await adm.gaveta(presidente(), lojaA, r.admissaoId) as any).conta.bloqueio).toBeNull();
    // A contraprova: um dia antes do aniversário de 18, a marca volta.
    await q(`update colaborador_dados_pessoais set data_nascimento = ($2::date - interval '18 years' + interval '1 day')::date where colaborador_id = $1`, [r.colaboradorId, HOJE]);
    await rotina.umaVolta(T);
    expect((await regra(r.colaboradorId)).menor_18).toBe(true);
    // Quem já era adulto (a Carla) não muda.
    expect((await regra(carla.colaborador)).menor_18).toBe(false);
  });

  // ── O encerramento, o vencido e o expurgo ────────────────────────────────────────────────────────────────────────
  it('encerrar: o motivo conferido; a admissão fecha, o link morre, o colaborador fica inativo e a pendência sai da Escala; não volta', async () => {
    const f = await ficha({ nome: 'Ivo Teste Encerrado' });
    const r = await contratar(f);
    const codigo = codigoDo(r);
    expect((await mandarDoc(codigo, 'doc_frente', jpeg())).status).toBe(200);
    expect(await erroDe(adm.encerrar(gerente(), lojaA, r.admissaoId, { motivo: 'sumiu' }))).toBeInstanceOf(BadRequestException);
    expect(await erroDe(adm.encerrar(gerente(), lojaA, r.admissaoId, { motivo: 'outro' }))).toBeInstanceOf(BadRequestException);
    expect(await erroDe(adm.encerrar(gerente(), lojaA, r.admissaoId, { motivo: 'outro', detalhe: 'x'.repeat(301) }))).toBeInstanceOf(BadRequestException);
    expect(await erroDe(adm.encerrar(gerente(), lojaA, r.admissaoId, { motivo: 'desistiu', cpf: CPF_IVO }))).toBeInstanceOf(BadRequestException);
    expect(await erroDe(adm.encerrar(gerente(), lojaB, r.admissaoId, { motivo: 'desistiu' }))).toBeInstanceOf(NotFoundException);
    // A pessoa com nível de gerente: outro gerente não encerra (a régua do editar e do excluir de Cadastros); nada muda.
    const [{ id: perfilDeGerente }] = await q(
      `insert into perfil_acesso (tenant_id, nome, nivel, login_web, permissoes) values ($1, 'Gerente da admissão', 'gerente', true, '{}'::jsonb) returning id`,
      [T],
    );
    const [{ perfil: perfilDeAntes }] = await q(`select perfil_acesso_id as perfil from colaborador where id = $1`, [r.colaboradorId]);
    await q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [r.colaboradorId, perfilDeGerente]);
    expect(await erroDe(adm.encerrar(gerente(), lojaA, r.admissaoId, { motivo: 'desistiu' }))).toBeInstanceOf(ForbiddenException);
    expect((await q(`select a.situacao, c.status from admissao a join colaborador c on c.id = a.colaborador_id where a.id = $1`, [r.admissaoId]))[0]).toEqual({
      situacao: 'em_andamento',
      status: 'ativo',
    });
    await q(`update colaborador set perfil_acesso_id = $2 where id = $1`, [r.colaboradorId, perfilDeAntes]);
    const e: any = await adm.encerrar(gerente(), lojaA, r.admissaoId, { motivo: 'desistiu' });
    expect(e).toEqual({ ok: true, expurgoEm: somarDias(HOJE, 90) });
    expect((await q(`select situacao, link_hash, link_vence_em, encerramento_motivo from admissao where id = $1`, [r.admissaoId]))[0]).toEqual({
      situacao: 'encerrada',
      link_hash: null,
      link_vence_em: null,
      encerramento_motivo: 'desistiu',
    });
    expect((await q(`select status from colaborador where id = $1`, [r.colaboradorId]))[0].status).toBe('bloqueado');
    expect(await regra(r.colaboradorId)).toEqual({ menor_18: false, admissao_pendente: false });
    expect((await eventos(r.admissaoId)).at(-1)).toEqual({ tipo: 'encerrada', texto: 'Ana Gerente encerrou a admissão: a pessoa desistiu' });
    expect(await erroDe(adm.encerrar(gerente(), lojaA, r.admissaoId, { motivo: 'desistiu' }))).toBeInstanceOf(ConflictException);
    expect(await erroDe(adm.linkNovo(gerente(), lojaA, r.admissaoId))).toBeInstanceOf(ConflictException);
    expect((await ver(codigo)).corpo.situacao).toBe('vencido');
    expect((await adm.lista(gerente(), lojaA, {})).itens.map((x: any) => x.id)).not.toContain(r.admissaoId);
    expect(((await adm.gaveta(gerente(), lojaA, r.admissaoId)) as any).encerrada).toMatchObject({ motivo: 'desistiu' });

    // O expurgo: com o prazo vencido, os arquivos saem; a admissão e o histórico ficam.
    await q(`update admissao set expurgo_em = $2::date where id = $1`, [r.admissaoId, somarDias(HOJE, -1)]);
    const v = await rotina.umaVolta(T);
    expect(v.expurgados).toBeGreaterThanOrEqual(1);
    expect(await q(`select id from admissao_documento where admissao_id = $1`, [r.admissaoId])).toEqual([]);
    expect((await eventos(r.admissaoId)).length).toBeGreaterThan(0);
  });

  it('o link vencido: a página diz "vencido", o envio é 409, a lista marca; a rotina anota "venceu sem resposta" uma vez só', async () => {
    const f = await ficha({ nome: 'Lia Teste Vencida' });
    const r = await contratar(f);
    const codigo = codigoDo(r);
    await q(`update admissao set link_vence_em = now() - interval '1 minute' where id = $1`, [r.admissaoId]);
    expect((await ver(codigo)).corpo.situacao).toBe('vencido');
    expect(await mandarDados(codigo, dados(CPF_IVO))).toMatchObject({ status: 409, corpo: { code: 'LINK_VENCIDO' } });
    expect(await mandarDoc(codigo, 'doc_frente', jpeg())).toMatchObject({ status: 409, corpo: { code: 'LINK_VENCIDO' } });
    const l: any = await adm.lista(gerente(), lojaA, { situacao: 'vencido' });
    expect(l.itens.find((x: any) => x.id === r.admissaoId)).toMatchObject({ linkVencido: true, proximo: 'mandar um link novo' });
    const v1 = await rotina.umaVolta(T);
    expect(v1.vencidos).toBe(1);
    const v2 = await rotina.umaVolta(T);
    expect(v2.vencidos).toBe(0);
    expect((await eventos(r.admissaoId)).filter((e) => e.tipo === 'link_vencido').map((e) => e.texto)).toEqual(['O link venceu sem resposta']);
    // A outra empresa não entra na volta desta (a rotina de teste é só da empresa — V32).
    expect((await rotina.umaVolta(T2)).vencidos).toBe(0);
    // O link novo vale de novo.
    const n: any = await adm.linkNovo(presidente(), lojaA, r.admissaoId);
    expect((await ver(codigoDo(n))).corpo.situacao).toBe('aberto');
  });
});

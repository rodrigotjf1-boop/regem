import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import * as schema from '../../db/schema';
import { CaixasService } from '../governo/caixas.service';
import { CertidoesService } from '../governo/certidoes.service';
import { DiarioService } from '../governo/diario.service';
import { GovernoMisterService } from '../governo/governo-mister.service';
import { GovernoTarefasService } from '../governo/governo-tarefas.service';
import { RelatorioLeituraService } from '../governo/relatorio-leitura.service';
import { VencimentoRegrasService } from '../vencimento-regras/vencimento-regras.service';
import { pdfDeTeste } from '../vencimentos/leitor/papeis.teste-spec';
import { VencimentoLeituraService } from '../vencimentos/vencimento-leitura.service';
import { MisterAcoesService } from './mister-acoes.service';
import { MisterAvisosConfigService } from './mister-avisos-config.service';
import { MARCA_DE_QUEM_PEDIU } from './mister-avisos-governo';
import { MisterAvisosService } from './mister-avisos.service';
import type { QuemTocou } from './mister-entrada.service';
import { MisterFerramentasService, type EscopoDoMister } from './mister-ferramentas.service';
import { MisterGovernoAvisosService } from './mister-governo-avisos.service';
import { TEXTOS_DO_PAPEL_DO_GOVERNO as P } from './mister-governo-foto';
import { MisterGovernoPapelService } from './mister-governo-papel.service';
import { as, HOJE } from './mister-governo.teste-spec';
import { MisterGovernoService, TEXTOS_DO_TOQUE_DO_GOVERNO as D } from './mister-governo.service';
import { MisterMidiaService } from './mister-midia.service';
import { MisterPreferenciaService } from './mister-preferencia.service';
import { TEXTOS_DA_PROPOSTA } from './mister-procedimentos';
import { MisterPropostasService } from './mister-propostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CERTIDÕES, AS CAIXAS DO GOVERNO E O DIÁRIO NA CONVERSA, contra Postgres de verdade (fase G3; a mig 621 é só da nuvem). O governo, as
// propostas, os avisos e as ferramentas são os serviços de verdade; de mentira, só a IA (responde o que cada arquivo de teste diz) e o
// WhatsApp (guarda o que sairia). As regras e as frases, uma a uma, estão nas specs sem banco: aqui vale o que fica gravado, o segundo toque,
// uma empresa contra a outra e o aviso que se fecha sozinho. Tudo inventado.
//
// O relógio do Regem para no meio-dia de uma terça, 22/12/2026, em Brasília; o do banco corre, em UTC, como na nuvem (V46). Por isso nada
// aqui conta quantos avisos saíram "hoje": cada teste olha o do assunto dele.
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('mister-governo-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);

const MEIO_DIA = as(HOJE, '12:00');
const SO_O_RELOGIO: any[] = ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask', 'hrtime', 'performance'];
const MIGRATIONS = [
  '415_ia_por_empresa.sql', '417_mister_numero_e_entrada.sql', '418_mister_perguntas.sql', '419_mister_avisos.sql', '424_mister_avaliacao.sql', '428_mister_proposta.sql',
  '433_mister_proposta_link.sql', '440_mister_conversa_config.sql', '446_mister_aviso_valores.sql', '472_mister_regra.sql', '476_mister_sessao_pin.sql', '478_mister_padrao.sql',
  '484_mister_aparelho.sql', '507_mister_pin_falado.sql', '592_mister_diario.sql', '595_mister_para_voce.sql', '598_mister_pin_de_aprovacao.sql', '621_certidoes_e_caixas.sql',
];
const AMBIENTE: Readonly<Record<string, string>> = { CERTIDOES_E_CAIXAS: '1', MISTER_AVISOS_LIGADOS: '1', MISTER_MIDIA: '1', JWT_SECRET: 'segredo-de-teste-do-governo-na-conversa' };

const CNPJ = '12.345.678/0001-95';
const PDF_DA_FEDERAL = pdfDeTeste([['CERTIDAO NEGATIVA DE DEBITOS RELATIVOS AOS TRIBUTOS FEDERAIS', 'Codigo de controle: ABCD.1234']]);
const TELA_DO_FGTS = pdfDeTeste([['Consulta Regularidade do Empregador', 'As informacoes disponiveis sao insuficientes para a emissao da certidao.']]);
const PDF_DO_BC = pdfDeTeste([['Registrato', 'Relatorio de Contas e Relacionamentos em Bancos']]);
const FEDERAL = { especie: 'certidao', tipo: 'federal', resultado: 'negativa', cnpj: CNPJ, emitidaEm: HOJE, valeAte: '2027-06-20', numero: 'ABCD.1234', motivo: '' };
const conta = (banco: string, desde: string) => ({ especie: 'conta', banco, tipo: 'Conta corrente', desde, encerrada: false });
const relatorio = (...itens: ReturnType<typeof conta>[]) => ({ especie: 'relatorio', titular: 'empresa', cnpj: CNPJ, traz: ['contas'], itens, motivo: '' });

type Pessoa = { id: string; tel: string; nivel: 'presidente' | 'gerente'; loja: string | null };
type Casa = { t: string; centro: string; norte: string; paula: Pessoa; gil: Pessoa };
type Botao = { id: string; titulo: string };
type Dita = { para: string; texto: string; botoes?: Botao[]; link?: { titulo: string; url: string }; modelo?: string; memoria?: string };

const titulos = (d: { botoes?: readonly Botao[] } | undefined): string[] => (d?.botoes ?? []).map((b) => b.titulo);
const textos = (l: readonly Dita[]): string[] => l.map((d) => d.texto);
const botao = (d: { botoes?: readonly Botao[] } | undefined, titulo: string): string => {
  const achado = d?.botoes?.find((b) => b.titulo === titulo);
  if (!achado) throw new Error(`a mensagem não tem o botão "${titulo}": ${titulos(d).join(', ') || 'nenhum'}`);
  return achado.id;
};

descrever('as certidões, as caixas do governo e o Diário na conversa (Postgres)', () => {
  const SCHEMA = `teste_governo_na_conversa_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const casas: string[] = [];
  const ditas: Dita[] = [];
  const midias = new Map<string, Buffer>();
  const envDeAntes: Record<string, string | undefined> = {};
  let admin: Pool;
  let pool: Pool;
  let naIa: Record<string, unknown> = {};
  let de: ReturnType<typeof montar>;
  const q = async (t: string, p: unknown[] = []): Promise<any[]> => (await pool.query(t, p)).rows;

  // ── o WhatsApp e a IA de mentira ──
  const numero: any = {
    semJanela: async () => false,
    ler: async () => ({ ligado: true, provedor: 'oficial' }),
    baixarMidia: async (id: string) => (midias.has(id) ? { buffer: midias.get(id), mime: 'application/pdf' } : null),
    enviar: async (para: string, m: Omit<Dita, 'para'>, guardar?: { texto: string }) => void ditas.push({ para, ...m, ...(guardar ? { memoria: guardar.texto } : {}) }),
    enviarModelo: async (para: string, _modelo: unknown, partes: string[]) => void ditas.push({ para, texto: partes.join(' · '), modelo: 'modelo' }),
  };
  const ia: any = { temAcesso: async () => true, pedir: async () => ({ texto: JSON.stringify(naIa), parou: 'end_turn', recusou: false }) };
  const donos = new Map<string, (id: string, quem: QuemTocou) => Promise<boolean>>();
  const entrada: any = {
    registrarBotao: (prefixo: string, f: (id: string, quem: QuemTocou) => Promise<boolean>) => void donos.set(prefixo, f),
    registrarDocumento: () => undefined, registrarMidia: () => undefined, registrarToque: () => undefined, dizerFotosParadas: async () => undefined, misterParado: async () => false,
  };
  const modulos: any = { ativo: async () => true };
  const auditoria: any = { registrar: async () => undefined };

  /** Tudo o que a proposta autorizada faz depois da resposta ao toque. */
  const executando = new Set<Promise<unknown>>();
  function montar() {
    const db: any = drizzle(pool, { schema });
    const leitura = new VencimentoLeituraService(db, ia);
    const governo = new GovernoMisterService(
      db, new CertidoesService(db, auditoria, new VencimentoRegrasService(db), leitura), new CaixasService(db, auditoria), new DiarioService(db, auditoria),
      new GovernoTarefasService(db, auditoria), new RelatorioLeituraService(db, leitura),
    );
    const moduleRef: any = {
      get: (peca: unknown) => {
        if (peca !== GovernoMisterService) throw new Error('fora do teste');
        return governo;
      },
    };
    const ferramentas: MisterFerramentasService = new (MisterFerramentasService as any)(db, modulos, ...Array(9).fill({}));
    const propostas = new MisterPropostasService(db, numero, entrada, undefined, auditoria, modulos);
    const executar = propostas.executar.bind(propostas);
    propostas.executar = (id) => {
      const tarefa = executar(id);
      executando.add(tarefa);
      void tarefa.catch(() => undefined).finally(() => executando.delete(tarefa));
      return tarefa;
    };
    const papel = new MisterGovernoPapelService(db, ferramentas, propostas, numero, moduleRef);
    const conversa = new MisterGovernoService(db, ferramentas, propostas, numero, papel, entrada, new MisterPreferenciaService(db), modulos, moduleRef);
    // As ações têm 27 peças (o governo é a última) e os avisos, 19; aqui, só as que esta parte usa.
    const acoes: MisterAcoesService = new (MisterAcoesService as any)(db, ferramentas, propostas, numero, undefined, undefined, auditoria, ...Array(19).fill(undefined), conversa);
    const fonte = new MisterGovernoAvisosService(db, moduleRef);
    class AvisosSoDoGoverno extends MisterAvisosService {
      override situacoes(soEmpresas?: string[], agora: Date = new Date()): ReturnType<MisterAvisosService['situacoes']> {
        return fonte.situacoes(soEmpresas, agora);
      }
    }
    const avisos: MisterAvisosService = new (AvisosSoDoGoverno as any)(
      db, new MisterAvisosConfigService(db, auditoria), numero, modulos, undefined, undefined, entrada, propostas, ...Array(10).fill(undefined), fonte,
    );
    const midia: MisterMidiaService = new (MisterMidiaService as any)(numero, ia, entrada, { ligacaoParaFoto: async () => ({}), analisar: async () => null }, ...Array(5).fill(undefined), papel);
    for (const s of [propostas, conversa, acoes]) s.onModuleInit();
    return { governo, ferramentas, propostas, conversa, avisos, fonte, midia };
  }

  const aplicar = (arq: string): Promise<unknown> =>
    repetirNaCorridaDeCatalogo(async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(comTravaDaEmpresa(readFileSync(join(__dirname, '../../../../database/migrations', arq), 'utf8')));
        await c.query('commit');
      } catch (e) {
        await c.query('rollback').catch(() => undefined);
        throw e;
      } finally {
        c.release();
      }
    });

  let telefones = 0;
  const pessoa = async (t: string, nome: string, nivel: Pessoa['nivel'], loja: string | null, ligada = true): Promise<Pessoa> => {
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome, categoria) values ($1, $2, $3) returning id`, [t, `Função de ${nome}`, nivel]);
    const [{ id }] = await q(`insert into colaborador (tenant_id, nome, unidade_id, funcao_id) values ($1, $2, $3, $4) returning id::text as id`, [t, nome, loja, funcao]);
    const tel = `55000${String(++telefones).padStart(8, '0')}`;
    if (ligada) await q(`insert into mister_vinculo (tenant_id, colaborador_id, telefone, ligado_em, ultima_entrada_em) values ($1, $2, $3, now() - interval '1 minute', $4)`, [t, id, tel, MEIO_DIA]);
    return { id, tel, nivel, loja };
  };
  /** Uma empresa de duas lojas, com a presidente e o gerente da Loja Norte ligados ao Mister. */
  const casa = async ({ ligada = true }: { ligada?: boolean } = {}): Promise<Casa> => {
    const t = randomUUID();
    casas.push(t);
    await q(`insert into empresa (id, nome) values ($1, 'Exemplo Alimentos')`, [t]);
    const loja = async (nome: string, tipo: 'matriz' | 'filial', cnpj: string): Promise<string> => {
      const [{ id }] = await q(`insert into unidade (tenant_id, nome, tipo) values ($1, $2, $3) returning id::text as id`, [t, nome, tipo]);
      await q(
        `insert into fiscal_config (tenant_id, unidade_id, cnpj, razao_social, nome_fantasia, uf, codigo_municipio, municipio) values ($1, $2, $3, 'Exemplo Alimentos Ltda.', 'Exemplo', 'SP', 3550308, 'São Paulo')`,
        [t, id, cnpj],
      );
      return id;
    };
    const centro = await loja('Loja Centro', 'matriz', '12345678000195');
    const norte = await loja('Loja Norte', 'filial', '12345678000276');
    await q(`insert into contador (tenant_id, nome, whatsapp) values ($1, 'Rita Exemplo', '(11) 99999-0001')`, [t]);
    return { t, centro, norte, paula: await pessoa(t, 'Paula Dona', 'presidente', null, ligada), gil: await pessoa(t, 'Gil Souza', 'gerente', norte, ligada) };
  };
  /** Quem usa esta parte: uma olhada de verdade, marcada pela tela, no dia dado. */
  const jaOlhou = (c: Casa, caixa = 'receita', dia = HOJE) =>
    de.governo.caixas.olhada({ tenantId: c.t, colaboradorId: c.paula.id, categoria: 'presidente', unidadeId: null, nome: 'Paula Dona' } as any, caixa, { chave: randomUUID(), resultado: 'nada' }, as(dia));
  let fontes = 0;
  const publicada = async (c: Casa, mais: Record<string, unknown> = {}): Promise<string> => {
    const l = {
      tenant_id: c.t, fonte_id: 700_000 + ++fontes, dia: '2026-12-21', tribunal: 'TRT1', tipo: 'Intimação', processo: '0000001-11.2026.5.01.0001', nome_achado: 'EXEMPLO ALIMENTOS LTDA',
      nome_procurado: 'razao_social', igual: true, porque: 'O nome é igual.', trecho: 'Fica intimada a empresa.', ...mais,
    };
    const [{ id }] = await q(`insert into diario_publicacao (${Object.keys(l).join(', ')}) values (${Object.keys(l).map((_, i) => `$${i + 1}`).join(', ')}) returning id::text as id`, Object.values(l));
    return id;
  };

  // ── o que a pessoa faz ──
  /** O que o Mister disse enquanto `fazer` corria, e o que ele disse até acabar o que começou. */
  const dizendo = async (fazer: () => Promise<unknown>): Promise<Dita[]> => {
    const antes = ditas.length;
    await fazer();
    while (executando.size) await Promise.allSettled([...executando]);
    return ditas.slice(antes);
  };
  let mandadas = 0;
  const manda = (c: Casa, p: Pessoa, arquivo: Buffer, leitura: Record<string, unknown>): Promise<Dita[]> => {
    const id = `midia-${++mandadas}`;
    midias.set(id, arquivo);
    naIa = leitura;
    const quem: any = { telefone: p.tel, tenantId: c.t, colaboradorId: p.id, unidadeId: p.loja, nivel: p.nivel, nome: 'Pessoa' };
    return dizendo(() => de.midia.olhar(quem, { tipo: 'documento', id, mime: 'application/pdf', legenda: null, encaminhada: false } as any, `wamid.${id}`));
  };
  const toca = (c: Casa, p: Pessoa, id: string): Promise<Dita[]> =>
    dizendo(async () => {
      const dono = [...donos.entries()].find(([prefixo]) => id.startsWith(prefixo))?.[1];
      const quem: QuemTocou = { telefone: p.tel, vinculos: [{ tenantId: c.t, colaboradorId: p.id, unidadeId: p.loja, nivel: p.nivel, empresa: 'Exemplo Alimentos' }], wamid: `wamid.toque-${++mandadas}` };
      if (!(await dono?.(id, quem))) throw new Error(`ninguém cuidou do botão ${id}`);
    });
  const escopo = async (c: Casa, p: Pessoa): Promise<EscopoDoMister> => (await de.ferramentas.escopo(c.t, p.id, p.tel))!;
  /** A IA chama uma ferramenta, com o que a pessoa disse nesta conversa. */
  const chama = async (c: Casa, p: Pessoa, ferramenta: string, en: Record<string, unknown>, falas: string[] = []): Promise<any> =>
    de.ferramentas.executar(await escopo(c, p), ferramenta, { loja: '', ...en, __origem: { resultados: [], falas } });
  /** A volta dos avisos, só desta empresa, com todos dentro das 24 horas da conversa. */
  const volta = async (c: Casa, quando = MEIO_DIA): Promise<Dita[]> => {
    jest.setSystemTime(quando);
    await q(`update mister_vinculo set ultima_entrada_em = $2 where tenant_id = $1`, [c.t, quando]);
    return dizendo(() => de.avisos.volta([c.t], quando));
  };
  const sobre = (l: readonly Dita[], assunto: RegExp): Dita[] => l.filter((d) => assunto.test(d.texto));

  // ── o que ficou no banco ──
  const contar = async (c: Casa, tabela: string): Promise<number> => (await q(`select count(*)::int as n from ${tabela} where tenant_id = $1`, [c.t]))[0].n;
  const propostasDe = (c: Casa): Promise<any[]> =>
    q(`select procedimento, situacao, parametros, round(extract(epoch from vence_em - criada_em) / 3600)::int as horas from mister_proposta where tenant_id = $1 order by criada_em, id`, [c.t]);
  const avisosDe = (c: Casa, chave: string): Promise<any[]> => q(`select situacao, dados from mister_aviso where tenant_id = $1 and chave like $2 order by aberto_em`, [c.t, `${chave}%`]);

  beforeAll(async () => {
    for (const k of [...Object.keys(AMBIENTE), 'EDGE_MODE', 'APP_URL']) envDeAntes[k] = process.env[k];
    for (const k of ['EDGE_MODE', 'APP_URL']) delete process.env[k];
    Object.assign(process.env, AMBIENTE);
    admin = new Pool({ connectionString: URL_PG, max: 2 });
    await admin.query(`create schema ${SCHEMA}`);
    pool = new Pool({ connectionString: URL_PG, max: 8, application_name: SCHEMA, options: `-c search_path=${SCHEMA},public -c timezone=UTC` });
    for (const arq of MIGRATIONS) await aplicar(arq);
    de = montar();
    jest.useFakeTimers({ doNotFake: SO_O_RELOGIO, now: MEIO_DIA });
  });
  afterAll(async () => {
    jest.useRealTimers();
    for (const [k, v] of Object.entries(envDeAntes))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    await pool?.end();
    if (!admin) return;
    await admin.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => undefined);
    for (const t of ['contador', 'fiscal_config', 'colaborador', 'perfil_acesso', 'funcao', 'unidade']) await admin.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [casas]).catch(() => undefined);
    await admin.query('delete from empresa where id = any($1::uuid[])', [casas]).catch(() => undefined);
    await admin.end();
  });
  beforeEach(() => {
    jest.setSystemTime(MEIO_DIA);
    ditas.length = 0;
  });

  // ─── O arquivo que chega ─────────────────────────────────────────────────────────────

  describe('o arquivo que a pessoa manda', () => {
    it('a certidão: nada se guarda antes do toque; ele guarda uma vez só, e o que foi lido sai da proposta', async () => {
      const c = await casa();
      const [d, ...mais] = await manda(c, c.paula, PDF_DA_FEDERAL, FEDERAL);
      expect(mais).toEqual([]);
      expect(d.texto).toContain(`Li: certidão federal negativa, CNPJ ${CNPJ}, emitida hoje, vale até 20/06/2027.`);
      expect(titulos(d)).toEqual(['Guardar', 'Corrigir']);
      expect(await contar(c, 'certidao_documento')).toBe(0);
      const [antes] = await propostasDe(c);
      expect(antes).toMatchObject({ procedimento: 'guardar_certidao', situacao: 'proposta', horas: 72, parametros: { lido: { numero: 'ABCD.1234' } } });

      const [guardando, feito, ...outras] = await toca(c, c.paula, botao(d, 'Guardar'));
      expect([guardando.texto, outras]).toEqual(['Guardando agora…', []]);
      expect(feito.texto).toMatch(/^✅ Feito às \d\d:\d\d\. Guardei em Vencimentos: certidão federal, vale até 20\/06\/2027\.$/);
      const [guardada] = await q(`select emitida_em::text as emitida, vale_ate::text as vale, numero, resultado, arquivo from certidao_documento where tenant_id = $1`, [c.t]);
      expect(guardada).toMatchObject({ emitida: HOJE, vale: '2027-06-20', numero: 'ABCD.1234', resultado: 'negativa' });
      const [depois] = await propostasDe(c);
      expect([depois.situacao, 'lido' in depois.parametros]).toEqual(['feita', false]);

      expect(textos(await toca(c, c.paula, botao(d, 'Guardar')))).toEqual([TEXTOS_DA_PROPOSTA.jaRespondida]);
      expect(await contar(c, 'certidao_documento')).toBe(1);
    });

    it('a tela que diz que não saiu: o toque anota a pendência, e a empresa ao lado não autoriza o botão', async () => {
      const [c, vizinha] = [await casa(), await casa()];
      const [d] = await manda(c, c.paula, TELA_DO_FGTS, { ...FEDERAL, especie: 'nao_saiu', tipo: 'fgts', resultado: 'nao_diz', valeAte: '', numero: '' });
      expect(d.texto).toMatch(/^Li: a certidão do FGTS não foi emitida, na consulta de hoje\.\nA tela não diz o motivo, e eu não vou adivinhar\./);
      await expect(toca(vizinha, vizinha.paula, botao(d, 'Anotar'))).rejects.toThrow('ninguém cuidou do botão');
      expect(await contar(c, 'certidao_pendencia')).toBe(0);
      const [, feito] = await toca(c, c.paula, botao(d, 'Anotar'));
      expect(feito.texto).toContain('Anotado: ela não saiu em 22/12/2026. A pergunta pronta para o contador está na gaveta dela');
      expect(await q(`select dia::text as dia, motivo from certidao_pendencia where tenant_id = $1`, [c.t])).toEqual([{ dia: HOJE, motivo: 'A tela do órgão não disse o motivo.' }]);
    });

    it('o relatório do Banco Central: "Não conheço uma" pergunta qual, e só a lista fica; na outra vez, só a conta nova pergunta', async () => {
      const c = await casa();
      const [d] = await manda(c, c.paula, PDF_DO_BC, relatorio(conta('Banco Exemplo', '2020-03-10'), conta('Financeira Exemplo', '2026-10-04')));
      expect([titulos(d), await contar(c, 'governo_bc_item')]).toEqual([['São nossas', 'Não conheço uma'], 0]);
      expect(textos(await toca(c, c.paula, botao(d, 'Não conheço uma')))).toEqual([P.qualDelas]);
      expect(await de.conversa.emAndamento(await escopo(c, c.paula))).toHaveLength(1);

      const r = await chama(c, c.paula, 'propor_acao', { acao: 'guardar_lista_do_bc', contasDesconhecidas: ['Financeira Exemplo'] }, ['a da Financeira Exemplo eu não conheço']);
      expect(titulos(r.mensagens[0])).toEqual(['Guardar', 'Agora não']);
      // A mensagem de antes não vale mais: a lista agora tem a resposta dela.
      expect(textos(await toca(c, c.paula, botao(d, 'São nossas')))).toEqual([P.venceu]);
      expect(await contar(c, 'governo_bc_item')).toBe(0);
      const [, feito] = await toca(c, c.paula, botao(r.mensagens[0], 'Guardar'));
      expect(feito.texto).toContain('Do relatório, guardei só a lista das contas e das dívidas, sem os saldos. O PDF não ficou.');
      const lista = () => q(`select banco, conhecida from governo_bc_item where olhada_id = (select id from governo_caixa_olhada where tenant_id = $1 order by criado_em desc limit 1) order by posicao`, [c.t]);
      expect(await lista()).toEqual([{ banco: 'Banco Exemplo', conhecida: true }, { banco: 'Financeira Exemplo', conhecida: false }]);

      const [outra] = await manda(c, c.paula, PDF_DO_BC, relatorio(conta('Banco Exemplo', '2020-03-10'), conta('Financeira Exemplo', '2026-10-04'), conta('Cooperativa Modelo', '2026-12-01')));
      expect(outra.texto).toMatch(/Não estava na última lista:\n• Cooperativa Modelo: .+\nVocê já disse que não conhece:\n• Financeira Exemplo: /);
      expect(titulos(outra)).toEqual(['É nossa', 'Não conheço']);
      await toca(c, c.paula, botao(outra, 'É nossa'));
      expect((await lista()).map((i) => i.conhecida)).toEqual([true, false, true]);
      expect(textos(await toca(c, c.paula, botao(outra, 'Não conheço')))).toEqual([P.venceu]);
      expect(await contar(c, 'governo_bc_item')).toBe(5);
    });

    it('do gerente, nada se lê nem se guarda', async () => {
      const c = await casa();
      expect(textos(await manda(c, c.gil, PDF_DA_FEDERAL, FEDERAL))).toEqual([P.gerente]);
      expect([await contar(c, 'mister_proposta'), await contar(c, 'certidao_documento')]).toEqual([0, 0]);
    });
  });

  // ─── O que a pessoa conta ────────────────────────────────────────────────────────────

  it('"já olhei, pede resposta até 08/01": o toque anota a olhada e abre a tarefa; o lembrete vem antes do prazo e fecha com "Já cuidei"', async () => {
    const c = await casa();
    const pedido = { acao: 'caixa_olhada', caixaDoGoverno: 'receita', resultadoDaOlhada: 'abri', prazoDaMensagem: '2027-01-08' };
    const r = await chama(c, c.paula, 'propor_acao', pedido, ['abri a da Receita, pede resposta até 08/01']);
    expect(r.mensagens[0].texto).toContain('A mensagem foi aberta, e pede resposta até sexta, 08/01/2027.');
    expect([await contar(c, 'governo_caixa_olhada'), await contar(c, 'governo_tarefa')]).toEqual([0, 0]);

    const [, feito] = await toca(c, c.paula, botao(r.mensagens[0], 'Anotar'));
    expect(feito.texto).toContain('Abri uma tarefa com você, até sexta, 08/01/2027.');
    expect(await de.conversa.emAndamento(await escopo(c, c.paula))).toEqual([]);
    const tarefa = () => q(`select origem, prazo::text as prazo, situacao from governo_tarefa where tenant_id = $1`, [c.t]);
    expect(await tarefa()).toEqual([{ origem: 'caixa', prazo: '2027-01-08', situacao: 'aberta' }]);

    const PRAZO = /o prazo é/;
    expect(sobre(await volta(c, as('2027-01-04')), PRAZO)).toEqual([]);
    const [lembrete] = sobre(await volta(c, as('2027-01-05')), PRAZO);
    expect(titulos(lembrete)).toEqual(['Já cuidei', 'Ver na tela', 'Agora não']);
    expect(textos(await toca(c, c.paula, botao(lembrete, 'Já cuidei')))).toEqual([D.feita]);
    expect((await tarefa())[0].situacao).toBe('feita');
    expect(sobre(await volta(c, as('2027-01-06')), PRAZO)).toEqual([]);
    expect(await avisosDe(c, 'prazo:')).toMatchObject([{ situacao: 'resolvido' }]);
  });

  // ─── Os avisos ───────────────────────────────────────────────────────────────────────

  it('o Diário: "É a minha" abre a tarefa, "Não é" só vale com o motivo, e cada aviso se fecha na volta seguinte', async () => {
    const c = await casa();
    await jaOlhou(c);
    const [minha, dela] = [await publicada(c, { processo: '0000001-11.2026.5.01.0001' }), await publicada(c, { processo: '0000002-22.2026.5.01.0001', tribunal: 'TRT2' })];
    const DIARIO = /Diário da Justiça/;
    const perguntas = sobre(await volta(c), DIARIO);
    expect(perguntas.map((d) => titulos(d))).toEqual(Array(2).fill(['É a minha', 'Não é', 'Ver na tela']));
    const [aDoTrt1, aDoTrt2] = ['TRT1', 'TRT2'].map((t) => perguntas.find((d) => d.texto.includes(t))!);
    expect(sobre(await volta(c), DIARIO)).toEqual([]);

    const [anotada] = await toca(c, c.paula, botao(aDoTrt1, 'É a minha'));
    expect([anotada.texto.slice(0, 26), anotada.link?.url]).toEqual(['Anotado: é da empresa. Abr', `https://app.dmsregem.com/vencimentos?parte=diario&abrir=${minha}`]);
    expect(await q(`select origem, origem_id::text as de from governo_tarefa where tenant_id = $1`, [c.t])).toEqual([{ origem: 'publicacao', de: minha }]);

    const [pergunta] = await toca(c, c.paula, botao(aDoTrt2, 'Não é'));
    expect(titulos(pergunta)).toEqual(['Agora não']);
    const situacoes = () => q(`select situacao, motivo from diario_publicacao where tenant_id = $1 order by fonte_id`, [c.t]);
    expect(await situacoes()).toEqual([{ situacao: 'da_empresa', motivo: null }, { situacao: 'a_confirmar', motivo: null }]);
    const naoE = (motivo: string, falas: string[]) => chama(c, c.paula, 'propor_acao', { acao: 'publicacao_nao_e', publicacaoDoDiario: dela, motivoDoNaoE: motivo }, falas);
    // O motivo que ela não disse não entra.
    expect((await naoE('é de um homônimo', ['não é'])).ok).toBe(false);
    const r = await naoE('é outra empresa, com o nome parecido', ['é outra empresa, com o nome parecido']);
    await toca(c, c.paula, botao(r.mensagens[0], 'Anotar'));
    expect((await situacoes())[1]).toEqual({ situacao: 'nao_e', motivo: 'é outra empresa, com o nome parecido' });

    expect(sobre(await volta(c), DIARIO)).toEqual([]);
    expect((await avisosDe(c, 'diario:')).map((a) => a.situacao)).toEqual(['resolvido', 'resolvido']);
    expect(textos(await toca(c, c.paula, botao(aDoTrt2, 'Não é')))).toEqual([D.jaResolvido]);
  });

  it('a caixa que ninguém olha: o caminho vem da tela, "Agora não" cala até o dia de voltar, e "Nada novo" anota e fecha', async () => {
    const c = await casa();
    await jaOlhou(c, 'receita', '2026-12-01');
    const RECEITA = /ninguém marca que olhou a caixa postal da Receita/;
    const [d] = sobre(await volta(c), RECEITA);
    expect(titulos(d)).toEqual(['Já olhei', 'Ver o caminho', 'Agora não']);
    const [caminho] = await toca(c, c.paula, botao(d, 'Ver o caminho'));
    expect([caminho.texto.split('\n')[0], caminho.link?.titulo]).toEqual(['Como olhar a caixa postal da Receita:', 'Abrir o site oficial']);

    await toca(c, c.paula, botao(d, 'Agora não'));
    const [calado] = await q(`select escopo, alvo, motivo, to_char(ate at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI') as ate from mister_calado where tenant_id = $1`, [c.t]);
    const [aviso] = await q(`select id::text as id from mister_aviso where tenant_id = $1 and chave = 'caixa:receita:2026-12-01'`, [c.t]);
    expect([calado.escopo, calado.motivo, calado.alvo]).toEqual(['caso', 'agora_nao', aviso.id]);
    // Três dias depois, às 9h30 no horário de Brasília.
    expect(calado.ate).toBe('2026-12-25T12:30');
    expect(await q(`select sinal, onde, assunto from mister_sinal where tenant_id = $1`, [c.t])).toEqual([{ sinal: 'adiou', onde: 'whatsapp', assunto: 'governo_caixa' }]);

    const [tinha] = await toca(c, c.paula, botao(d, 'Já olhei'));
    expect(titulos(tinha)).toEqual(['Nada novo', 'Tinha e eu abri', 'O contador abre']);
    // Sem o prazo nada fica anotado: a conversa sabe o que falta, e só a de quem tocou.
    expect((await toca(c, c.paula, botao(tinha, 'Tinha e eu abri')))[0].texto).toMatch(/^Até que dia a mensagem pede resposta\?/);
    expect(await de.conversa.emAndamento(await escopo(c, c.paula))).toEqual([expect.stringContaining('até que dia pede resposta')]);
    expect(await de.conversa.emAndamento(await escopo(c, c.gil))).toEqual([]);
    expect(await contar(c, 'governo_caixa_olhada')).toBe(1);
    expect((await toca(c, c.paula, botao(tinha, 'Nada novo')))[0].texto).toMatch(/^Anotado: olhada hoje, 12:00, nada novo\./);
    // O segundo toque é o mesmo pedido.
    expect(textos(await toca(c, c.paula, botao(tinha, 'Nada novo')))).toEqual(['Isto já estava anotado hoje.']);
    expect(await contar(c, 'governo_caixa_olhada')).toBe(2);
    expect(sobre(await volta(c), RECEITA)).toEqual([]);
    expect(await avisosDe(c, 'caixa:receita:')).toMatchObject([{ situacao: 'resolvido' }]);
  });

  it('o gerente: a recusa com a oferta, dois toques deixam um pedido só, e a presidente fica sabendo', async () => {
    const c = await casa();
    const perguntar = () => chama(c, c.gil, 'certidoes_e_caixas', { assuntoDoGoverno: 'certidoes', certidaoDoGoverno: 'federal' }, ['a federal está em dia?']);
    // Sem ninguém usar esta parte, o aviso não sairia: não se oferece.
    expect((await perguntar()).mensagens).toBeUndefined();
    await jaOlhou(c);
    const r = await perguntar();
    expect([r.ok, titulos(r.mensagens[0])]).toEqual([false, ['Avisar o presidente', 'Não precisa']]);
    const avisar = botao(r.mensagens[0], 'Avisar o presidente');
    expect((await Promise.all([toca(c, c.gil, avisar), toca(c, c.gil, avisar)])).flat().map((d) => d.para)).toEqual(expect.arrayContaining([c.gil.tel]));
    expect(await avisosDe(c, MARCA_DE_QUEM_PEDIU)).toMatchObject([{ situacao: 'resolvido', dados: { pessoa: c.gil.id, loja: 'Loja Norte', tipo: 'federal' } }]);

    const pediu = sobre(await volta(c), /pediu a certidão federal/);
    expect(pediu.map((d) => [d.para, titulos(d)])).toEqual([[c.paula.tel, ['Ver na tela']]]);
    expect(pediu[0].texto).toMatch(/Gil Souza, da Loja Norte, pediu a certidão federal/);
    expect(sobre(await volta(c), /pediu a certidão federal/)).toEqual([]);
    // A certidão que a presidente liberou, ele vê; e só ela.
    const u: any = { tenantId: c.t, colaboradorId: c.paula.id, categoria: 'presidente', unidadeId: null, nome: 'Paula Dona' };
    const daCidade = (await de.governo.certidoes.listar(u, null, {})).itens.find((x: any) => x.tipo === 'cidade' && x.loja === 'Loja Norte')!;
    await de.governo.certidoes.liberar(u, daCidade.id, { versao: daCidade.versao, liberar: true });
    expect((await perguntar()).ok).toBe(false);
    const liberada = await chama(c, c.gil, 'certidoes_e_caixas', { assuntoDoGoverno: 'certidoes', certidaoDoGoverno: 'cidade' });
    expect([liberada.ok, liberada.dados.liberadas]).toEqual([true, 'Você tem liberada a certidão da cidade da Loja Norte, que ninguém guardou ainda.']);
  });

  // ─── Quem é lido a cada volta ────────────────────────────────────────────────────────

  it('a volta lê só quem usa esta parte e tem alguém ligado, e só relê quem mudou', async () => {
    const [usa, semUso, semMister] = [await casa(), await casa(), await casa({ ligada: false })];
    await jaOlhou(usa);
    await jaOlhou(semMister);
    const todas = [usa, semUso, semMister].map((c) => c.t);
    const lidas = jest.spyOn(de.governo, 'retrato');
    const ler = async (soEstas: string[] | undefined = todas): Promise<[string[], number]> => {
      lidas.mockClear();
      const { retratos, naoLidas } = await de.governo.paraOMister(soEstas, MEIO_DIA);
      expect(naoLidas).toEqual([]);
      return [retratos.map((r) => r.tenantId).filter((t) => todas.includes(t)), lidas.mock.calls.length];
    };
    try {
      expect(await ler()).toEqual([[usa.t], 1]);
      expect(await ler()).toEqual([[usa.t], 0]);
      await jaOlhou(usa, 'justica');
      expect(await ler()).toEqual([[usa.t], 1]);
      await publicada(usa);
      expect(await ler()).toEqual([[usa.t], 1]);
      await q(`update unidade set nome = 'Loja do Centro' where id = $1`, [usa.centro]);
      expect(await ler()).toEqual([[usa.t], 1]);
      await q(`update contador set ativo = false where tenant_id = $1`, [usa.t]);
      expect(await ler()).toEqual([[usa.t], 1]);
      expect(await ler()).toEqual([[usa.t], 0]);
    } finally {
      lidas.mockRestore();
    }
    expect([await de.governo.olha(usa.t), await de.governo.olha(semUso.t), await de.governo.olha(semMister.t)]).toEqual([true, false, false]);
    // A caixa do Trabalho é lembrada por aqui, menos na empresa que desligou os avisos das caixas.
    expect([...(await de.fonte.lembramDoTrabalho(todas))]).toEqual([usa.t]);
    await q(`insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) values ($1, 'governo_caixa', false, '{presidente}')`, [usa.t]);
    expect([...(await de.fonte.lembramDoTrabalho(todas))]).toEqual([]);
  });

  it('a publicação de outra empresa não existe para esta, e a respondida deixa de perguntar', async () => {
    const [c, vizinha] = [await casa(), await casa()];
    const id = await publicada(c);
    expect(await de.governo.publicacao(c.t, id)).toMatchObject({ id, tribunal: 'TRT1' });
    expect(await de.governo.publicacao(vizinha.t, id)).toBeNull();
    const daVizinha = await chama(vizinha, vizinha.paula, 'propor_acao', { acao: 'publicacao_da_empresa', publicacaoDoDiario: id }, ['é minha']);
    expect([daVizinha.ok, daVizinha.mensagens]).toEqual([false, undefined]);
    const r = await chama(c, c.paula, 'propor_acao', { acao: 'publicacao_da_empresa', publicacaoDoDiario: id }, ['é minha']);
    await toca(c, c.paula, botao(r.mensagens[0], 'Anotar'));
    expect(await de.governo.publicacao(c.t, id)).toBeNull();
  });

  it('a consulta da presidente sai das mesmas leituras da tela, e a da outra empresa não entra', async () => {
    const [c, vizinha] = [await casa(), await casa()];
    await jaOlhou(vizinha, 'justica');
    const r = await chama(c, c.paula, 'certidoes_e_caixas', { assuntoDoGoverno: 'caixas' }, ['alguém olhou a caixa da Justiça?']);
    expect(r.ok).toBe(true);
    expect(r.dados.caixas.find((x: any) => x.caixaDoGoverno === 'justica').ultimaOlhada).toBe('ninguém marcou ainda');
    const daVizinha = await chama(vizinha, vizinha.paula, 'certidoes_e_caixas', { assuntoDoGoverno: 'caixas' });
    expect(daVizinha.dados.caixas.find((x: any) => x.caixaDoGoverno === 'justica').ultimaOlhada).toMatch(/22\/12.*, marcada por você: nada novo$/);
  });

  it('com a frente desligada, a ferramenta recusa, o arquivo segue o caminho comum e nenhum aviso sai', async () => {
    const c = await casa();
    await jaOlhou(c);
    await publicada(c);
    delete process.env.CERTIDOES_E_CAIXAS;
    try {
      expect((await chama(c, c.paula, 'certidoes_e_caixas', {})).ok).toBe(false);
      expect(await volta(c)).toEqual([]);
      expect([await contar(c, 'mister_aviso'), await contar(c, 'mister_proposta')]).toEqual([0, 0]);
      expect([...(await de.fonte.lembramDoTrabalho([c.t]))]).toEqual([]);
    } finally {
      process.env.CERTIDOES_E_CAIXAS = '1';
    }
  });
});

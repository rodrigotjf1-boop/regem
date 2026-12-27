import { readFileSync } from 'fs';
import { join } from 'path';
import { randomBytes, randomUUID } from 'crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import * as schema from '../../db/schema';
import { cifrar } from '../../common/cifra-segredo';
import { apagarEsquemaDeTeste, comTravaDaEmpresa, repetirNaCorridaDeCatalogo } from '../../common/corrida-de-catalogo';
import { PublicarIntegracoesService } from './publicar-integracoes.service';
import { PublicarIntegracoesLojaController } from './publicar-integracoes.controller';
import { respostaDaPublicacao } from '../gogem/gogem-publish.service';
import { OrzuniEnvioService } from '../orzuni/orzuni-envio.service';
import {
  FRASE_TOTEM_GUARDADO,
  publicacaoNoTotem,
  linhaDoGogemPublicado,
  linhaDoIfood,
  motivoDoProblema,
  oQueDoEnvio,
  linhaDoLeitor,
  ordenarLinhas,
  podePublicar,
  resumoDoPublicar,
} from './publicar-integracoes.regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "PUBLICAR NAS INTEGRAÇÕES" (Cadastros › Cardápio — pedido do dono de 06/11/2026): a situação de cada integração que
// usa o cardápio e o "Publicar" (GoGeM na hora; quem lê pela porta recebe o pedido de ler de novo; o iFood só mostra a
// fila, que já vai sozinha). Contra Postgres (TEST_PG_URL): a fila do iFood é a da 370 (no `public`, como a spec do
// Orzuni); as tabelas de token, aviso e mudança do cardápio (só nuvem, 295/304/316) são cópias MÍNIMAS num schema só
// deste teste, com as colunas conferidas na nuvem em 06/11/2026 — sem FK e sem gatilho em tabela compartilhada.

const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('publicar-integracoes.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

const MIGS = join(__dirname, '..', '..', '..', '..', 'database', 'migrations');
const ENV = {
  ORZUNI_LIGADO: 'true',
  ORZUNI_MCP_URL: 'https://orzuni.exemplo.test/v1/mcp',
  DMS_ID_EMISSOR: 'https://id.exemplo.test/oidc',
  HUB_APLICATIVO: 'app-regem-teste',
  HUB_SEGREDO: 'segredo-de-teste-1234567',
};

describe('regras do "Publicar nas integrações" (sem banco)', () => {
  it('iFood: em dia, a caminho e com problema — com o motivo de cada item', () => {
    expect(linhaDoIfood({ aCaminho: 0, comProblema: 0, problemas: [] })).toMatchObject({ tom: 'ok', modo: 'automatico' });
    expect(linhaDoIfood({ aCaminho: 0, comProblema: 0, problemas: [] }).frase).toMatch(/Tudo em dia/);
    const caminho = linhaDoIfood({ aCaminho: 2, comProblema: 0, problemas: [] });
    expect(caminho.tom).toBe('atencao');
    expect(caminho.frase).toMatch(/2 envios a caminho/);
    const prob = linhaDoIfood({
      aCaminho: 1,
      comProblema: 1,
      problemas: [{ nome: 'X-Burguer', situacao: 'feito', resultado: 'nao_encontrado', oQue: 'preco' }],
    });
    expect(prob.tom).toBe('problema');
    expect(prob.frase).toMatch(/1 envio a caminho\. 1 item com problema/);
    expect(prob.detalhes).toEqual(['X-Burguer (preço): o código PDV não existe no iFood desta loja']);
  });

  it('INT-R1-66: o rótulo do problema sai do tipo da operação da fila (cadastro e código não são "pausa")', () => {
    expect(['preco_item', 'preco_opcao', 'status_item', 'status_opcao', 'cadastro_item', 'codigo_item', 'outro'].map(oQueDoEnvio)).toEqual([
      'preco',
      'preco',
      'pausa',
      'pausa',
      'cadastro',
      'codigo',
      null,
    ]);
    const l = linhaDoIfood({
      aCaminho: 0,
      comProblema: 3,
      problemas: [
        { nome: 'A', situacao: 'feito', resultado: 'recusado', oQue: 'cadastro' },
        { nome: 'B', situacao: 'feito', resultado: 'recusado', oQue: 'codigo' },
        { nome: 'C', situacao: 'feito', resultado: 'recusado', oQue: null },
      ],
    });
    expect(l.detalhes).toEqual(['A (cadastro): recusado pelo iFood', 'B (código): recusado pelo iFood', 'C: recusado pelo iFood']);
  });

  it('INT-R1-88: o "não enviado" que pede a loja diz o motivo gravado na fila, com a frase do "Último envio ao iFood"', () => {
    const encurte = 'o nome tem 112 caracteres e o iFood aceita até 100: encurte o nome';
    expect(motivoDoProblema({ situacao: 'feito', resultado: 'dispensado', motivo: encurte })).toBe(`não enviado: ${encurte}`);
    expect(motivoDoProblema({ situacao: 'feito', resultado: 'dispensado', motivo: null })).toBe('não enviado: corrija o produto e salve de novo');
    // A ligação é com o suporte (a mesma frase da tela do produto).
    expect(motivoDoProblema({ situacao: 'feito', resultado: 'dispensado', motivo: 'o segredo da ligação não abre' })).toBe(
      'não enviado: A ligação desta loja com o iFood precisa ser refeita pelo suporte do Regem.',
    );
    const l = linhaDoIfood({ aCaminho: 0, comProblema: 1, problemas: [{ nome: 'X', situacao: 'feito', resultado: 'dispensado', oQue: 'cadastro', motivo: encurte }] });
    expect(l).toMatchObject({ tom: 'problema', detalhes: [`X (cadastro): não enviado: ${encurte}`] });
    expect(l.frase).not.toMatch(/Tudo em dia/);
  });

  it('GoGeM: o resultado do publicar em palavras; a recusa vira a frase do serviço', () => {
    expect(linhaDoGogemPublicado({ ok: true, alterados: 3 }).frase).toBe('Publicado: 3 produtos atualizados no totem.');
    expect(linhaDoGogemPublicado({ ok: true, alterados: 0 }).frase).toBe('Publicado: o totem já estava em dia.');
    expect(linhaDoGogemPublicado({ erro: 'O GoGeM ainda não se identificou' })).toMatchObject({ tom: 'problema', frase: 'O GoGeM ainda não se identificou' });
  });

  it('INT-R1-20: o GoGeM responde 2xx SEM a contagem (204, texto, −1, 2,5, lista) — a tela não diz "publicado"', () => {
    // A linha e o resumo: atenção, nunca "Publicado"/"atualiza o totem agora" (antes: "recebeu o pedido e atualiza o
    // totem agora" e "Publicado: -1 produtos atualizados").
    for (const r of [{ ok: true as const, semConfirmacao: true }, { ok: true as const }, { ok: true as const, alterados: -1 }]) {
      const l = linhaDoGogemPublicado(r as any);
      expect(l.tom).toBe('atencao');
      expect(l.frase).toMatch(/não confirmou a atualização/);
      expect(l.frase).not.toMatch(/Publicado|atualiza o totem agora|-1/);
      expect(resumoDoPublicar([l])).toBe('Pedido enviado. Sem confirmação de: GoGeM (totem).');
    }
    // A leitura do corpo (contrato §5: 200 { "alterados": N }).
    expect(respostaDaPublicacao('{"alterados":2}')).toEqual({ ok: true, alterados: 2 });
    expect(respostaDaPublicacao('{"alterados":0}')).toEqual({ ok: true, alterados: 0 });
    for (const corpo of ['', 'ok', '{"alterados":-1}', '{"alterados":2.5}', '{"alterados":"3"}', '[1]', '{}'])
      expect(respostaDaPublicacao(corpo)).toEqual({ ok: true, semConfirmacao: true });
  });

  it('quem lê pela porta: avisado sozinho, sem aviso, pausado; o botão só faz algo com GoGeM ou aviso', () => {
    const farol = { cliente: 'farol', comAviso: true, pausado: false, ultimoAviso: null };
    expect(linhaDoLeitor(farol)).toMatchObject({ rotulo: 'Farol', tom: 'ok' });
    expect(linhaDoLeitor(farol, true).frase).toMatch(/Pedido para ler de novo/);
    expect(linhaDoLeitor({ ...farol, comAviso: false }).frase).toMatch(/Lê o cardápio direto/);
    expect(linhaDoLeitor({ ...farol, comAviso: false, pausado: true }).tom).toBe('problema');
    expect(linhaDoLeitor({ ...farol, cliente: 'app_x' }).rotulo).toBe('Aplicativo parceiro');
    const ifood = linhaDoIfood({ aCaminho: 0, comProblema: 0, problemas: [] });
    expect(podePublicar([ifood], [])).toBe(false);
    expect(podePublicar([ifood], [{ ...farol, comAviso: false }])).toBe(false);
    expect(podePublicar([ifood], [farol])).toBe(true);
    expect(podePublicar([ifood, linhaDoGogemPublicado({ ok: true })], [])).toBe(true);
    expect(ordenarLinhas([linhaDoLeitor(farol), linhaDoGogemPublicado({ ok: true }), ifood]).map((l) => l.chave)).toEqual([
      'ifood',
      'gogem',
      'porta:farol',
    ]);
    // INT-R4-13: o GoGeM sozinho fora = nada foi publicado (antes: "Publicado, menos em: GoGeM (totem).").
    expect(resumoDoPublicar([linhaDoGogemPublicado({ erro: 'x' })])).toBe('Nada foi publicado: GoGeM (totem) não recebeu o pedido. Tente de novo em instantes.');
    expect(resumoDoPublicar([linhaDoGogemPublicado({ ok: true, alterados: 1 })])).toBe('Publicado nas integrações.');
  });

  it('INT-R4-13: o pedido de ler de novo que não entrou — a linha do Farol diz que falhou e o resumo não diz "Publicado"', () => {
    const farol = { cliente: 'farol', comAviso: true, pausado: false, ultimoAviso: null };
    const falhou = linhaDoLeitor(farol, 'falhou');
    expect(falhou).toMatchObject({ chave: 'porta:farol', tom: 'problema', publicacao: 'falhou' });
    expect(falhou.frase).toMatch(/Não deu para pedir a leitura de novo/);
    expect(resumoDoPublicar([falhou])).toBe('Nada foi publicado: Farol não recebeu o pedido. Tente de novo em instantes.');
    // Com outro destino que recebeu: o parcial.
    expect(resumoDoPublicar([linhaDoGogemPublicado({ ok: true, alterados: 2 }), falhou])).toBe('Publicado, menos em: Farol.');
    // Os dois fora.
    expect(resumoDoPublicar([linhaDoGogemPublicado({ erro: 'x' }), falhou])).toBe(
      'Nada foi publicado: GoGeM (totem), Farol não receberam o pedido. Tente de novo em instantes.',
    );
    // O que deu certo e a situação sem "Publicar" não mudam.
    expect(linhaDoLeitor(farol, true)).toMatchObject({ tom: 'ok', publicacao: 'feita' });
    expect(linhaDoLeitor(farol).publicacao).toBeUndefined();
    expect(resumoDoPublicar([linhaDoLeitor(farol, true)])).toBe('Publicado nas integrações.');
  });

  it('INT-R1-43: o GoGeM sem confirmação e o Farol que não recebeu — nenhum destino confirmou, o aviso nunca diz "Publicado"', () => {
    const farol = { cliente: 'farol', comAviso: true, pausado: false, ultimoAviso: null };
    const semConfirmar = linhaDoGogemPublicado({ ok: true, semConfirmacao: true });
    const falhou = linhaDoLeitor(farol, 'falhou');
    const r = resumoDoPublicar([semConfirmar, falhou]);
    // Antes: "Publicado, menos em: Farol. Sem confirmação de: GoGeM (totem)." — com zero confirmações.
    expect(r).not.toMatch(/Publicado/);
    expect(r).toBe('Nada foi confirmado: Farol não recebeu o pedido. Sem confirmação de: GoGeM (totem). Tente de novo em instantes.');
    // O controle do PDF: a falha do Farol sozinha.
    expect(resumoDoPublicar([falhou])).toBe('Nada foi publicado: Farol não recebeu o pedido. Tente de novo em instantes.');
    // Com UM destino que confirmou, o parcial — e o que não confirmou aparece.
    expect(resumoDoPublicar([linhaDoGogemPublicado({ ok: true, alterados: 1 }), falhou])).toBe('Publicado, menos em: Farol.');
    expect(resumoDoPublicar([linhaDoLeitor(farol, true), linhaDoGogemPublicado({ erro: 'x' })])).toBe('Publicado, menos em: GoGeM (totem).');
    // Nenhum destino acionado (só a situação do iFood, que vai sozinho): nada foi publicado — antes, "Publicado nas integrações.".
    expect(resumoDoPublicar([linhaDoIfood({ aCaminho: 0, comProblema: 0, problemas: [] })])).toBe(
      'Nada foi publicado: nenhuma integração recebe o cardápio pelo botão agora.',
    );
    expect(resumoDoPublicar([])).not.toMatch(/Publicado/);
  });
});

descrever('"Publicar nas integrações" (Postgres real)', () => {
  const SCHEMA = `teste_publicar_${process.pid}_${Date.now()}`;
  const publico = new Pool({ connectionString: URL_PG, max: 2 });
  const pool = new Pool({ connectionString: URL_PG, options: `-c search_path=${SCHEMA},public`, max: 6 });
  const db = drizzle(pool, { schema }) as any;
  const auditados: any[] = [];
  const auditoria = { registrar: async (e: any) => void auditados.push(e) } as any;
  let gogemChamadas: Array<[string, string | null]> = [];
  let gogemResposta: () => Promise<any> = async () => ({ ok: true, alterados: 3 });
  const gogem = {
    publicar: async (t: string, u: string | null) => {
      gogemChamadas.push([t, u]);
      return gogemResposta();
    },
  } as any;
  // O envio rápido do servidor da loja (só o caminho do totem o usa): o teste diz o que ele responde.
  const flash = {
    ligado: true,
    resposta: 'enviado' as string,
    enviados: [] as Array<[string, string[]]>,
    enviarAgora: async (tabela: string, ids: string[]) => {
      flash.enviados.push([tabela, ids]);
      return flash.resposta;
    },
  };
  const svc = new PublicarIntegracoesService(db, gogem, auditoria, flash as any);
  const empresas: string[] = [];
  const q = (s: string, p: any[] = []) => pool.query(s, p).then((r) => r.rows);
  const envAntes: Record<string, string | undefined> = {};

  beforeAll(async () => {
    for (const k of [...Object.keys(ENV), 'SEGREDOS_CHAVE', 'EDGE_MODE', 'CLOUD_API', 'SYNC_TOKEN']) envAntes[k] = process.env[k];
    Object.assign(process.env, ENV);
    delete process.env.EDGE_MODE;
    if (!process.env.SEGREDOS_CHAVE) process.env.SEGREDOS_CHAVE = randomBytes(32).toString('base64');
    // A fila do iFood (370/371/399/400/403), no `public`, pela conexão sem schema próprio — como a spec do Orzuni (ERR-377).
    for (const n of ['370_orzuni_envio.sql', '371_orzuni_ocultar_pausa.sql', '399_onde_vende_sem_ocultar_no_ifood.sql', '400_orzuni_nome_descricao_codigo.sql', '542_orzuni_marcar_soma.sql', '403_opcao_pausa_por_canal.sql', '406_ligar_produto_ao_app.sql']) {
      const texto = readFileSync(join(MIGS, n), 'utf8');
      await repetirNaCorridaDeCatalogo(() => publico.query(comTravaDaEmpresa(texto)));
    }
    // As só-nuvem da porta: cópias mínimas (colunas como na nuvem), sem FK para empresa/unidade.
    await publico.query(`create schema ${SCHEMA}`);
    await publico.query(`
      create table ${SCHEMA}.integracao_token_loja (
        id uuid primary key default gen_random_uuid(), tenant_id uuid not null, unidade_id uuid, cliente text not null,
        prefixo text not null default 'rgm_it_teste', escopos text[] not null, expira_em timestamptz, revogado_em timestamptz);
      create table ${SCHEMA}.integracao_webhook (
        token_id uuid primary key, tenant_id uuid not null, unidade_id uuid, cliente text not null,
        url text not null default 'https://farol.exemplo.test/avisos', segredo_cifrado text not null default 'v1:x',
        registrado_em timestamptz not null default now(), ultimo_envio_em timestamptz, ultimo_status_http integer,
        entregues bigint not null default 0, pausado_em timestamptz, motivo_pausa text);
      create table ${SCHEMA}.integracao_retrato_mudanca (
        id uuid primary key default gen_random_uuid(), tenant_id uuid not null, unidade_id uuid, recurso text not null,
        criado_em timestamptz not null default clock_timestamp(),
        constraint ck_integracao_retrato_mudanca_recurso check (recurso in ('catalogo', 'fichas')));`);
  });

  afterAll(async () => {
    for (const [k, v] of Object.entries(envAntes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (empresas.length) {
      for (const t of ['orzuni_envio', 'orzuni_ligacao', 'opcao', 'produto', 'entitlement', 'equipamento', 'unidade'])
        await publico.query(`delete from ${t} where tenant_id = any($1::uuid[])`, [empresas]).catch(() => {});
      await publico.query('delete from empresa where id = any($1::uuid[])', [empresas]).catch(() => {});
    }
    await publico.query(apagarEsquemaDeTeste(SCHEMA)).catch(() => {});
    await pool.end();
    await publico.end();
  }, 120_000);

  beforeEach(() => {
    auditados.length = 0;
    gogemChamadas = [];
    gogemResposta = async () => ({ ok: true, alterados: 3 });
  });

  async function empresa(lojas = 2) {
    const t = (await q(`insert into empresa (nome) values ('teste publicar integracoes') returning id`))[0].id as string;
    empresas.push(t);
    const us: string[] = [];
    for (let i = 0; i < lojas; i++) us.push((await q(`insert into unidade (tenant_id, nome) values ($1, $2) returning id`, [t, `Loja ${i + 1}`]))[0].id);
    return { t, us };
  }
  const direito = (t: string) =>
    q(`insert into entitlement (id, tenant_id, modulo, ativo) values (md5('entitlement' || $1 || 'ifood_pelo_orzuni')::uuid, $2, 'ifood_pelo_orzuni', true)`, [t, t]);
  const ligar = (t: string, u: string) =>
    q(`insert into orzuni_ligacao (tenant_id, unidade_id, segredo_cifrado, prefixo) values ($1, $2, $3, 'dms_lg_orzuni_teste')`, [
      t,
      u,
      cifrar(`dms_lg_orzuni_${randomBytes(12).toString('base64url')}`),
    ]);
  const envio = (t: string, u: string, tipo: string, ref: string, situacao: string, resultado: string | null = null) =>
    q(`insert into orzuni_envio (tenant_id, unidade_id, tipo, ref_id, situacao, resultado, enviado_em) values ($1,$2,$3,$4,$5,$6, now())`, [
      t,
      u,
      tipo,
      ref,
      situacao,
      resultado,
    ]);
  const produto = async (t: string, nome: string) =>
    (await q(`insert into produto (tenant_id, nome, preco_venda) values ($1, $2, 10) returning id`, [t, nome]))[0].id as string;
  const token = async (t: string, u: string | null, cliente: string, escopos: string[], extra: Record<string, any> = {}) => {
    const id = (await q(`insert into integracao_token_loja (tenant_id, unidade_id, cliente, escopos) values ($1,$2,$3,$4) returning id`, [t, u, cliente, escopos]))[0]
      .id as string;
    if (extra.revogado) await q(`update integracao_token_loja set revogado_em = now() where id = $1`, [id]);
    return id;
  };
  const aviso = (tokenId: string, t: string, u: string | null, cliente: string, extra: { pausado?: boolean; ultimo?: boolean } = {}) =>
    q(`insert into integracao_webhook (token_id, tenant_id, unidade_id, cliente, pausado_em, ultimo_envio_em) values ($1,$2,$3,$4,$5,$6)`, [
      tokenId,
      t,
      u,
      cliente,
      extra.pausado ? new Date() : null,
      extra.ultimo ? new Date() : null,
    ]);
  const gogemMarcado = (t: string, u: string | null) =>
    q(`insert into equipamento (tenant_id, unidade_id, nome, tipo, token, ativo, integrador, integrador_visto_em)
       values ($1,$2,'GoGeM','servidor_local',$3,true,'gogem', now())`, [t, u, randomBytes(24).toString('hex')]);
  /**
   * O GoGeM registrou os avisos da empresa (fase 4: é o que liga a linha) — o token dele (de venda, não de leitura do
   * cardápio, para não entrar em "quem lê pela porta") e o registro com o segredo cifrado, lido pelo `registroDoGogem`.
   */
  const gogemRegistrado = async (t: string) => {
    const tk = await token(t, null, 'gogem', ['totem.vendas.lancar']);
    await q(`insert into integracao_webhook (token_id, tenant_id, unidade_id, cliente, url, segredo_cifrado) values ($1, $2, null, 'gogem', $3, $4)`, [
      tk,
      t,
      'https://api.gogem.com.br/api/v1/sync/regem/avisos/teste',
      cifrar(`whsec_${randomBytes(32).toString('base64')}`),
    ]);
  };

  it('empresa sem integração do cardápio: nenhuma linha, nada a publicar (o botão não aparece)', async () => {
    const { t, us } = await empresa();
    // O Liame lê pedidos e cupons — não o cardápio: não conta.
    const liame = await token(t, us[0], 'liame', ['pedidos.ler', 'cupons.ler']);
    await aviso(liame, t, us[0], 'liame');
    const s = await svc.situacao(t, us[0]);
    expect(s).toEqual({ linhas: [], podePublicar: false, semConexao: false });
  });

  it('iFood: conta a caminho e com problema DA LOJA, com nome e motivo; sem loja, a empresa toda', async () => {
    const { t, us } = await empresa();
    const [p1, p2, p3, p4] = [await produto(t, 'X-Burguer'), await produto(t, 'X-Salada'), await produto(t, 'Batata'), await produto(t, 'Suco')];
    const o1 = (await q(`insert into opcao (tenant_id, nome, codigo_pdv) values ($1, 'Bacon', '501') returning id`, [t]))[0].id as string;
    await direito(t);
    await ligar(t, us[0]);
    await ligar(t, us[1]);
    await envio(t, us[0], 'preco_item', p1, 'pendente');
    await envio(t, us[0], 'preco_item', p2, 'feito', 'nao_encontrado');
    await envio(t, us[0], 'status_opcao', o1, 'desistiu');
    await envio(t, us[0], 'status_item', p3, 'feito', 'aplicado');
    await envio(t, us[1], 'preco_item', p4, 'feito', 'recusado');

    const loja1 = await svc.situacao(t, us[0]);
    expect(loja1.linhas.map((l) => l.chave)).toEqual(['ifood']);
    expect(loja1.podePublicar).toBe(false); // o iFood já vai sozinho
    expect(loja1.linhas[0].tom).toBe('problema');
    expect(loja1.linhas[0].frase).toMatch(/1 envio a caminho\. 2 itens com problema/);
    expect([...(loja1.linhas[0].detalhes ?? [])].sort()).toEqual([
      'Bacon (pausa): não enviado (o iFood não respondeu por 24 h)',
      'X-Salada (preço): o código PDV não existe no iFood desta loja',
    ]);
    const todas = await svc.situacao(t, null);
    expect(todas.linhas[0].frase).toMatch(/1 envio a caminho\. 3 itens com problema/);
    const loja2 = await svc.situacao(t, us[1]);
    expect(loja2.linhas[0].detalhes).toEqual(['Suco (preço): recusado pelo iFood']);
  });

  it('INT-R1-66: o cadastro e a troca de código recusados aparecem como "cadastro" e "código" — nunca como "pausa"', async () => {
    const { t, us } = await empresa();
    const [pc, pk, pp, ps] = [await produto(t, 'Novo no iFood'), await produto(t, 'Código trocado'), await produto(t, 'Preço recusado'), await produto(t, 'Pausa recusada')];
    await direito(t);
    await ligar(t, us[0]);
    await envio(t, us[0], 'cadastro_item', pc, 'feito', 'recusado');
    await envio(t, us[0], 'codigo_item', pk, 'feito', 'recusado');
    await envio(t, us[0], 'preco_item', pp, 'feito', 'recusado');
    await envio(t, us[0], 'status_item', ps, 'feito', 'recusado');
    const r = await svc.situacao(t, us[0]);
    // Antes: "Novo no iFood (pausa)" e "Código trocado (pausa)".
    expect([...(r.linhas[0].detalhes ?? [])].sort()).toEqual([
      'Código trocado (código): recusado pelo iFood',
      'Novo no iFood (cadastro): recusado pelo iFood',
      'Pausa recusada (pausa): recusado pelo iFood',
      'Preço recusado (preço): recusado pelo iFood',
    ]);
  });

  it('INT-R1-88: o nome de 112 caracteres que o despachante não manda ("encurte o nome") — a linha do iFood diz o problema com o motivo, nunca "Tudo em dia"', async () => {
    const { t, us } = await empresa(1);
    await direito(t);
    await ligar(t, us[0]);
    await q(`update orzuni_ligacao set permissoes = '["catalogo.ler","catalogo.escrever","preco.escrever","status.escrever"]'::jsonb where tenant_id = $1`, [t]);
    const p = (await q(`insert into produto (tenant_id, nome, codigo, preco_venda, no_ifood) values ($1, 'X-Burguer', 'CAT1', 10, true) returning id`, [t]))[0].id as string;
    await q(`delete from orzuni_envio where tenant_id = $1`, [t]); // só o que o nome novo marca
    const nomeLongo = 'X'.repeat(112);
    await q(`update produto set nome = $2 where id = $1`, [p, nomeLongo]);
    expect((await svc.situacao(t, us[0])).linhas[0].frase).toMatch(/1 envio a caminho\./);
    // O despachante de verdade: dispensa pelo limite do iFood, sem chamar nada lá fora.
    const chamadas: string[] = [];
    const despachante = new OrzuniEnvioService(db, auditoria);
    despachante.buscar = (async (url: any) => {
      chamadas.push(String(url));
      throw new Error('nenhuma chamada externa neste teste');
    }) as any;
    expect(await despachante.processar({ tenantIds: [t] })).toMatchObject({ enviados: 0, dispensados: 1 });
    expect(chamadas).toEqual([]);
    const motivo = 'o nome tem 112 caracteres e o iFood aceita até 100: encurte o nome';
    // Antes: verde, "Tudo em dia." — o nome continuava o antigo no iFood e ninguém via que precisava encurtar.
    let linha = (await svc.situacao(t, us[0])).linhas[0];
    expect(linha.frase).not.toMatch(/Tudo em dia/);
    expect(linha).toMatchObject({ tom: 'problema', detalhes: [`${nomeLongo} (cadastro): não enviado: ${motivo}`] });
    expect(linha.frase).toMatch(/1 item com problema/);
    expect(await q(`select tipo, situacao, resultado, resposta from orzuni_envio where tenant_id = $1`, [t])).toEqual([
      { tipo: 'cadastro_item', situacao: 'feito', resultado: 'dispensado', resposta: { motivo, pedeAcao: true } },
    ]);
    // A linha gravada antes desta versão (só o motivo, sem a marca) também conta.
    await q(`update orzuni_envio set resposta = resposta - 'pedeAcao' where tenant_id = $1`, [t]);
    expect((await svc.situacao(t, us[0])).linhas[0]).toMatchObject({ tom: 'problema' });
    // O nome encurtado: a mesma linha da fila volta a "pendente" — a caminho, não problema.
    await q(`update produto set nome = 'X-Burguer da casa' where id = $1`, [p]);
    linha = (await svc.situacao(t, us[0])).linhas[0];
    expect(linha).toMatchObject({ tom: 'atencao' });
    expect(linha.frase).toMatch(/1 envio a caminho\./);
    // A dispensa ESPERADA não é problema: o produto marcado fora do cardápio do iFood.
    await q(`update orzuni_envio set situacao = 'feito', resultado = 'dispensado', resposta = '{"motivo": "produto marcado fora do cardápio do iFood"}' where tenant_id = $1`, [t]);
    expect((await svc.situacao(t, us[0])).linhas[0]).toMatchObject({ tom: 'ok' });
    // E o "encurte o nome" de um produto que saiu do cardápio do iFood depois: não pede mais nada à loja.
    await q(`update orzuni_envio set resposta = jsonb_build_object('motivo', $2::text, 'pedeAcao', true) where tenant_id = $1`, [t, motivo]);
    await q(`update produto set no_ifood = false where id = $1`, [p]);
    await q(`delete from orzuni_envio where tenant_id = $1 and situacao = 'pendente'`, [t]); // a pausa que a marca nova pede
    expect(await q(`select tipo, resposta ->> 'pedeAcao' as pede from orzuni_envio where tenant_id = $1 and situacao = 'feito'`, [t])).toEqual([
      { tipo: 'cadastro_item', pede: 'true' },
    ]);
    expect((await svc.situacao(t, us[0])).linhas[0]).toMatchObject({ tom: 'ok' });
  });

  it('iFood: sem o envio ligado, sem o direito ou sem ligação viva da loja, a linha não aparece', async () => {
    const { t, us } = await empresa();
    await ligar(t, us[0]);
    expect((await svc.situacao(t, us[0])).linhas).toEqual([]); // sem direito
    await direito(t);
    expect((await svc.situacao(t, us[0])).linhas.map((l) => l.chave)).toEqual(['ifood']);
    expect((await svc.situacao(t, us[1])).linhas).toEqual([]); // a outra loja não tem ligação
    await q(`update orzuni_ligacao set revogada_em = now() where tenant_id = $1`, [t]);
    expect((await svc.situacao(t, us[0])).linhas).toEqual([]);
    await q(`update orzuni_ligacao set revogada_em = null where tenant_id = $1`, [t]);
    delete process.env.ORZUNI_LIGADO;
    try {
      expect((await svc.situacao(t, us[0])).linhas).toEqual([]);
    } finally {
      process.env.ORZUNI_LIGADO = 'true';
    }
  });

  it('GoGeM registrado: aparece, e o Publicar chama o GoGeM com a loja em uso; a recusa vira a frase', async () => {
    const { t, us } = await empresa();
    // Fase 4 (P-7): só o equipamento marcado (o token antigo) não liga mais a linha.
    await gogemMarcado(t, null);
    expect((await svc.situacao(t, us[0])).linhas).toEqual([]);
    await gogemRegistrado(t);
    const s = await svc.situacao(t, us[0]);
    expect(s.linhas.map((l) => l.chave)).toEqual(['gogem']);
    expect(s.podePublicar).toBe(true);
    expect(gogemChamadas).toEqual([]); // ler não publica

    const r = await svc.publicar(t, us[0]);
    expect(gogemChamadas).toEqual([[t, us[0]]]);
    expect(r.linhas[0]).toMatchObject({ chave: 'gogem', tom: 'ok', frase: 'Publicado: 3 produtos atualizados no totem.' });
    expect(r.resumo).toBe('Publicado nas integrações.');

    gogemResposta = async () => {
      throw new BadRequestException('Não foi possível conectar ao GoGeM (ENOTFOUND api.gogem.com.br).');
    };
    const falha = await svc.publicar(t, us[0]);
    expect(falha.linhas[0]).toMatchObject({ tom: 'problema', frase: 'Não foi possível conectar ao GoGeM (ENOTFOUND api.gogem.com.br).' });
    // INT-R4-13: o GoGeM era o único destino — nada foi publicado.
    expect(falha.resumo).toBe('Nada foi publicado: GoGeM (totem) não recebeu o pedido. Tente de novo em instantes.');
  });

  it('INT-R1-43: o GoGeM que nem deu para ler no "Publicar" é falha deste clique — o resumo não diz "Publicado" e a tela avisa como erro', async () => {
    const { t, us } = await empresa();
    await gogemRegistrado(t);
    const antes = (svc as any).gogemLigado;
    (svc as any).gogemLigado = async () => {
      throw new Error('leitura do GoGeM caiu');
    };
    try {
      const r = await svc.publicar(t, us[0]);
      expect(r.linhas.find((l) => l.chave === 'gogem-erro')).toMatchObject({ tom: 'problema', publicacao: 'falhou' });
      // Antes: "Publicado nas integrações." — sem nenhum destino acionado.
      expect(r.resumo).toBe('Nada foi publicado: GoGeM (totem) não recebeu o pedido. Tente de novo em instantes.');
      // A situação (sem "Publicar") não ganha o resultado.
      expect((await svc.situacao(t, us[0])).linhas.find((l) => l.chave === 'gogem-erro')?.publicacao).toBeUndefined();
    } finally {
      (svc as any).gogemLigado = antes;
    }
  });

  it('Farol (lê cardápio e fichas): avisado sozinho; o Publicar anota catálogo e fichas na fila da 316, da loja em uso', async () => {
    const { t, us } = await empresa();
    const tk = await token(t, us[0], 'farol', ['catalogo.ler', 'fichas.ler', 'producao.ler']);
    await aviso(tk, t, us[0], 'farol', { ultimo: true });
    const s = await svc.situacao(t, us[0]);
    expect(s.linhas.map((l) => [l.chave, l.tom])).toEqual([['porta:farol', 'ok']]);
    expect(s.linhas[0].frase).toMatch(/Avisado sozinho .* Último aviso: /);
    expect(s.podePublicar).toBe(true);
    // A outra loja não tem o Farol.
    expect((await svc.situacao(t, us[1])).linhas).toEqual([]);

    const r = await svc.publicar(t, us[0]);
    expect(r.linhas[0].frase).toMatch(/Pedido para ler de novo enviado/);
    const fila = await q(`select unidade_id, recurso from integracao_retrato_mudanca where tenant_id = $1 order by recurso`, [t]);
    expect(fila).toEqual([
      { unidade_id: us[0], recurso: 'catalogo' },
      { unidade_id: us[0], recurso: 'fichas' },
    ]);
  });

  it('INT-R4-13: o Farol é o único destino e o Postgres recusa (transitório) as marcas de releitura — a resposta diz que falhou, o parcial com o GoGeM se preserva', async () => {
    const { t, us } = await empresa();
    const tk = await token(t, us[0], 'farol', ['catalogo.ler', 'fichas.ler']);
    await aviso(tk, t, us[0], 'farol', { ultimo: true });
    const marcas = async () => Number((await q(`select count(*)::int as n from integracao_retrato_mudanca where tenant_id = $1`, [t]))[0].n);
    // A recusa de verdade, no Postgres (só no schema deste teste): a gravação das marcas desta empresa falha com 40001.
    const recusar = async (sim: boolean) => {
      await publico.query(`
        create or replace function ${SCHEMA}.recusar_marca() returns trigger language plpgsql as $f$
        begin
          if new.tenant_id = '${t}'::uuid and ${sim ? 'true' : 'false'} then
            raise exception 'could not serialize access due to concurrent update' using errcode = '40001';
          end if;
          return new;
        end $f$;
        create or replace trigger trg_recusar_marca before insert on ${SCHEMA}.integracao_retrato_mudanca
          for each row execute function ${SCHEMA}.recusar_marca();`);
    };
    try {
      // Antes da recusa: o clique grava as duas marcas.
      const antes = await svc.publicar(t, us[0]);
      expect([antes.linhas[0].tom, antes.resumo, await marcas()]).toEqual(['ok', 'Publicado nas integrações.', 2]);

      await recusar(true);
      const r = await svc.publicarDaTela(t, us[0], { id: randomUUID(), perfil: 'gerente' });
      // Antes: "Publicado nas integrações." com o Farol verde e ZERO marcas novas.
      expect(await marcas()).toBe(2);
      expect(r.linhas.map((l) => [l.chave, l.tom, l.publicacao])).toEqual([['porta:farol', 'problema', 'falhou']]);
      expect(r.resumo).toBe('Nada foi publicado: Farol não recebeu o pedido. Tente de novo em instantes.');
      // A auditoria registra o que o destino recebeu de fato.
      expect(auditados[auditados.length - 1]?.detalhe).toEqual({ resultados: [{ integracao: 'porta:farol', tom: 'problema', publicacao: 'falhou' }] });

      // Com outro destino (o GoGeM) que recebeu: o resultado parcial.
      await gogemRegistrado(t);
      const parcial = await svc.publicar(t, us[0]);
      expect(parcial.linhas.map((l) => [l.chave, l.publicacao])).toEqual([
        ['gogem', 'feita'],
        ['porta:farol', 'falhou'],
      ]);
      expect(parcial.resumo).toBe('Publicado, menos em: Farol.');
      expect(await marcas()).toBe(2);

      // Depois da recusa: o mesmo clique grava as duas marcas de novo.
      await recusar(false);
      const depois = await svc.publicar(t, us[0]);
      expect([depois.linhas.find((l) => l.chave === 'porta:farol')?.publicacao, depois.resumo, await marcas()]).toEqual([
        'feita',
        'Publicado nas integrações.',
        4,
      ]);
    } finally {
      await publico.query(`drop trigger if exists trg_recusar_marca on ${SCHEMA}.integracao_retrato_mudanca`).catch(() => {});
    }
  });

  it('a régua da porta: token revogado não conta; aviso pausado vira problema; sem aviso, nada se anota', async () => {
    const { t, us } = await empresa();
    const revogado = await token(t, us[0], 'farol', ['catalogo.ler'], { revogado: true });
    await aviso(revogado, t, us[0], 'farol');
    expect((await svc.situacao(t, us[0])).linhas).toEqual([]);

    const pausado = await token(t, us[0], 'parceiro_x', ['fichas.ler']);
    await aviso(pausado, t, us[0], 'parceiro_x', { pausado: true });
    const s = await svc.situacao(t, us[0]);
    expect(s.linhas).toEqual([expect.objectContaining({ chave: 'porta:parceiro_x', rotulo: 'Aplicativo parceiro', tom: 'problema' })]);
    expect(s.podePublicar).toBe(false);
    await svc.publicar(t, us[0]);
    expect(await q(`select 1 from integracao_retrato_mudanca where tenant_id = $1`, [t])).toEqual([]);
  });

  it('uma fonte que falha vira "não deu para ler" e as outras seguem (V37)', async () => {
    const { t, us } = await empresa();
    await gogemRegistrado(t);
    const espiao = jest.spyOn(svc, 'leitoresDaPorta').mockRejectedValueOnce(Object.assign(new Error('boom'), { code: '57014' }));
    try {
      const s = await svc.situacao(t, us[0]);
      expect(s.linhas.map((l) => [l.chave, l.tom])).toEqual([
        ['gogem', 'neutro'],
        ['porta-erro', 'problema'],
      ]);
    } finally {
      espiao.mockRestore();
    }
  });

  it('publicar pela tela audita quem publicou e o resultado de cada integração', async () => {
    const { t, us } = await empresa();
    await gogemRegistrado(t);
    const ator = { id: randomUUID(), perfil: 'gerente' };
    await svc.publicarDaTela(t, us[0], ator);
    expect(auditados).toEqual([
      expect.objectContaining({
        tenantId: t,
        unidadeId: us[0],
        atorId: ator.id,
        atorPerfil: 'gerente',
        acao: 'publicou_nas_integracoes',
        detalhe: { resultados: [{ integracao: 'gogem', tom: 'ok', publicacao: 'feita' }] },
      }),
    ]);
  });

  it('servidor da loja: pede à nuvem; resposta de outra empresa, erro ou rede fora = sem conexão (e o Publicar recusa)', async () => {
    const { t } = await empresa(1);
    process.env.CLOUD_API = 'https://nuvem.exemplo.test/api/v1';
    process.env.SYNC_TOKEN = 'token-de-sync-teste';
    const json = (corpo: any, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
    const pedidos: Array<{ url: string; init: any }> = [];
    const ok = (async (url: any, init: any) => {
      pedidos.push({ url: String(url), init });
      return json({ tenantId: t, linhas: [{ chave: 'gogem' }], podePublicar: true, semConexao: false });
    }) as any;
    const u = randomUUID();
    const r = await svc.pelaNuvem(t, u, 'GET', ok);
    expect(r).toEqual({ linhas: [{ chave: 'gogem' }], podePublicar: true, semConexao: false });
    expect(pedidos[0].url).toBe(`https://nuvem.exemplo.test/api/v1/integracoes/loja/publicar?unidade=${u}`);
    expect(pedidos[0].init.headers['x-sync-token']).toBe('token-de-sync-teste');
    await svc.pelaNuvem(t, null, 'POST', ok);
    expect(pedidos[1]).toMatchObject({ url: 'https://nuvem.exemplo.test/api/v1/integracoes/loja/publicar', init: { method: 'POST', body: '{}' } });

    const outra = (async () => json({ tenantId: randomUUID(), linhas: [] })) as any;
    expect((await svc.pelaNuvem(t, null, 'GET', outra)).semConexao).toBe(true);
    const erro = (async () => json({}, 500)) as any;
    expect((await svc.pelaNuvem(t, null, 'GET', erro)).semConexao).toBe(true);
    const caiu = (async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    }) as any;
    expect((await svc.pelaNuvem(t, null, 'GET', caiu)).semConexao).toBe(true);

    process.env.EDGE_MODE = 'true';
    const espiao = jest.spyOn(svc, 'pelaNuvem').mockResolvedValueOnce({ linhas: [], podePublicar: false, semConexao: true, resumo: '' } as any);
    try {
      await expect(svc.publicarDaTela(t, null, { id: null, perfil: 'gerente' })).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(auditados).toEqual([]); // nada publicado, nada auditado
    } finally {
      espiao.mockRestore();
      delete process.env.EDGE_MODE;
    }
  });

  it('rota da nuvem para a loja: a loja pedida precisa ser da empresa do token', async () => {
    const a = await empresa(1);
    const b = await empresa(1);
    const ctl = new PublicarIntegracoesLojaController(svc);
    const ctx = { tenantId: a.t, unidadeId: null, equipamentoId: randomUUID(), token: 'x' };
    await expect(ctl.situacao(ctx, b.us[0])).rejects.toBeInstanceOf(BadRequestException);
    await expect(ctl.situacao(ctx, 'nao-e-uuid')).rejects.toBeInstanceOf(BadRequestException);
    await expect(ctl.situacao(ctx, a.us[0])).resolves.toMatchObject({ tenantId: a.t, linhas: [] });
    await q(`update unidade set deleted_at = now() where id = $1`, [a.us[0]]);
    await expect(ctl.publicar(ctx, a.us[0])).rejects.toBeInstanceOf(BadRequestException);
    // As rotas do totem e da TV conferem a loja do mesmo jeito.
    await expect(ctl.canais(ctx, b.us[0])).rejects.toBeInstanceOf(BadRequestException);
    await expect(ctl.totem(ctx, b.us[0])).rejects.toBeInstanceOf(BadRequestException);
    await expect(ctl.canais(ctx, undefined)).resolves.toMatchObject({ tenantId: a.t, totem: false, tv: false, semConexao: false });
  });

  // ── O totem e a TV na Gestão do catálogo (protótipo `regem-catalogo-totem-tv.html`, TT-1 e TT-3) ──

  it('TT-1: as colunas aparecem só com a ligação viva NESTA loja — o totem pelo registro do GoGeM, a TV pelo token com a disponibilidade', async () => {
    const { t, us } = await empresa(2);
    expect(await svc.canais(t, us[0])).toEqual({ totem: false, tv: false, semConexao: false });
    // A TV sem a permissão da disponibilidade não lê a pausa: não conta.
    await token(t, us[0], 'regemboard', ['catalogo.ler']);
    expect((await svc.canais(t, us[0])).tv).toBe(false);
    // Revogado não conta; o da OUTRA loja também não.
    await token(t, us[0], 'regemboard', ['catalogo.ler', 'catalogo.disponibilidade.ler'], { revogado: true });
    await token(t, us[1], 'regemboard', ['catalogo.ler', 'catalogo.disponibilidade.ler']);
    expect((await svc.canais(t, us[0])).tv).toBe(false);
    expect((await svc.canais(t, us[1])).tv).toBe(true);
    // Sem loja (todas): vale se alguma tem.
    expect((await svc.canais(t, null)).tv).toBe(true);
    // Outro aplicativo com a mesma permissão não é a TV.
    const { t: t2, us: us2 } = await empresa(1);
    await token(t2, us2[0], 'farol', ['catalogo.ler', 'catalogo.disponibilidade.ler']);
    expect((await svc.canais(t2, us2[0])).tv).toBe(false);
    // O totem: o registro dos avisos do GoGeM (da empresa inteira, aqui).
    await gogemRegistrado(t);
    expect(await svc.canais(t, us[0])).toEqual({ totem: true, tv: false, semConexao: false, naoFecham: {} });
  });

  // Pergunta do dono (26/12/2026): "por que alguns combos no totem estão como esgotado? … no gestor do catálogo, no totem, está
  // no ar". A Gestão só olhava a pausa e o estoque; o totem tira de venda o produto com etapa que não dá para completar.
  it('com o totem ligado, diz os produtos que ele mostra como esgotado porque a etapa não tem opções que bastem', async () => {
    const { t, us } = await empresa(1);
    const { t: outra } = await empresa(1);
    let n = 0;
    const monta = async (
      emp: string,
      nome: string,
      etapas: { nome: string; regra?: string; min?: number; max?: number; obrigatorio?: boolean; opcoes: ('à venda' | 'esgotada' | 'apagada')[] }[],
      ativo = true,
    ) => {
      const p = await produto(emp, nome);
      if (!ativo) await q(`update produto set ativo = false where id = $1`, [p]);
      for (const [i, e] of etapas.entries()) {
        const origem = e.regra
          ? (await q(`insert into complemento (tenant_id, nome, regra) values ($1, $2, $3) returning id`, [emp, e.nome, e.regra]))[0].id
          : null;
        const g = (
          await q(
            `insert into complemento_grupo (tenant_id, produto_id, nome, tipo, min, max, obrigatorio, ordem, origem_complemento_id)
             values ($1, $2, $3, 'adicionar', $4, $5, $6, $7, $8) returning id`,
            [emp, p, e.nome, e.min ?? 0, e.max ?? null, e.obrigatorio ?? false, i, origem],
          )
        )[0].id;
        for (const o of e.opcoes) {
          n += 1;
          const orig = (await q(`insert into opcao (tenant_id, nome, esgotado) values ($1, $2, $3) returning id`, [emp, `Opção ${n}`, o === 'esgotada']))[0].id;
          await q(
            `insert into complemento_opcao (tenant_id, grupo_id, nome, origem_opcao_id, deleted_at) values ($1, $2, $3, $4, case when $5 then now() end)`,
            [emp, g, `Opção ${n}`, orig, o === 'apagada'],
          );
        }
      }
      return p;
    };
    const v = 'à venda' as const;
    // Pede 4 diferentes e tem 3 à venda (uma esgotada, uma apagada): ninguém completa.
    const trava = await monta(t, 'Quatro diferentes', [{ nome: 'Sanduíches', regra: 'varias_sem_repeticao', min: 4, max: 4, opcoes: [v, v, v, 'esgotada', 'apagada'] }]);
    // A mesma conta com repetição: com uma opção já dá.
    await monta(t, 'Quatro com repetição', [{ nome: 'Sanduíches', regra: 'varias_com_repeticao', min: 4, max: 4, opcoes: [v] }]);
    // Com repetição e nenhuma à venda; e a 1ª etapa que trava, na ordem, é a que aparece.
    const semNada = await monta(t, 'Nenhuma à venda', [
      { nome: 'Extras', opcoes: ['esgotada'] },
      { nome: 'Bebida', regra: 'varias_com_repeticao', obrigatorio: true, max: 2, opcoes: ['esgotada'] },
      { nome: 'Molho', regra: 'uma', obrigatorio: true, max: 1, opcoes: ['esgotada'] },
    ]);
    // Exatamente o que pede; o opcional; o inativo; e o de outra empresa: fora da lista.
    await monta(t, 'Bastam', [{ nome: 'Dois sabores', min: 2, max: 2, opcoes: [v, v] }]);
    await monta(t, 'Opcional', [{ nome: 'Extras', max: 5, opcoes: [] }]);
    await monta(t, 'Inativo', [{ nome: 'Bebida', obrigatorio: true, opcoes: [] }], false);
    await monta(outra, 'De outra empresa', [{ nome: 'Bebida', obrigatorio: true, opcoes: [] }]);
    // Sem o totem ligado, a lista nem vai.
    expect(await svc.canais(t, us[0])).toEqual({ totem: false, tv: false, semConexao: false });
    await gogemRegistrado(t);
    expect((await svc.canais(t, us[0])).naoFecham).toEqual({
      [trava]: { etapa: 'Sanduíches', pede: 4, tem: 3 },
      [semNada]: { etapa: 'Bebida', pede: 1, tem: 0 },
    });
  });

  it('TT-3, na nuvem: o GoGeM registrado recebe o "leia agora"; sem registro, nada sai; a recusa e a falta de confirmação ficam "guardado"', async () => {
    const { t, us } = await empresa(1);
    const p = await produto(t, 'X-Bacon');
    expect(await svc.publicarNoTotemDaTela(t, us[0], { produtoIds: [p] })).toEqual({
      publicado: false,
      frase: 'O totem não está ligado nesta loja: a mudança vale no Regem.',
      semConexao: false,
    });
    expect(gogemChamadas).toEqual([]);
    await gogemRegistrado(t);
    expect(await svc.publicarNoTotemDaTela(t, us[0], { produtoIds: [p] })).toEqual({ publicado: true, frase: 'Publicado no totem.', semConexao: false });
    expect(gogemChamadas).toEqual([[t, us[0]]]);
    gogemResposta = async () => {
      throw new BadRequestException('O GoGeM recusou: token inválido.');
    };
    expect(await svc.publicarNoTotemDaTela(t, us[0], { produtoIds: [p] })).toMatchObject({ publicado: false, frase: FRASE_TOTEM_GUARDADO });
    gogemResposta = async () => ({ ok: true, semConfirmacao: true });
    expect(await svc.publicarNoTotemDaTela(t, us[0], { produtoIds: [p] })).toMatchObject({ publicado: false, frase: /não confirmou/ });
    // Nada disso audita: a pausa já foi auditada pela rota dela.
    expect(auditados).toEqual([]);
  });

  it('TT-3, o corpo: só `produtoIds`, de 1 a 500 uuids; o produto de OUTRA empresa sai da lista (V158, V130)', async () => {
    const a = await empresa(1);
    const b = await empresa(1);
    const pa = await produto(a.t, 'Da A');
    const pb = await produto(b.t, 'Da B');
    await expect(svc.publicarNoTotemDaTela(a.t, null, { produtoIds: [pa], canal: 'gogem' })).rejects.toThrow(/Campo não aceito: canal/);
    await expect(svc.publicarNoTotemDaTela(a.t, null, { produtoIds: [] })).rejects.toThrow(/de 1 a 500/);
    await expect(svc.publicarNoTotemDaTela(a.t, null, {})).rejects.toThrow(/de 1 a 500/);
    await expect(svc.publicarNoTotemDaTela(a.t, null, { produtoIds: ['1 or 1=1'] })).rejects.toThrow(/Produto inválido/);
    await expect(svc.publicarNoTotemDaTela(a.t, null, [pa])).rejects.toThrow(/Corpo inválido/);
    await expect(svc.publicarNoTotemDaTela(a.t, null, { produtoIds: Array(501).fill(pa) })).rejects.toThrow(/de 1 a 500/);
    // No servidor da loja, só o da empresa sobe antes.
    process.env.EDGE_MODE = 'true';
    process.env.CLOUD_API = 'https://nuvem.exemplo.test/api/v1';
    process.env.SYNC_TOKEN = 'token-de-sync-teste';
    flash.enviados.length = 0;
    flash.resposta = 'enviado';
    const nuvem = (async () =>
      new Response(JSON.stringify({ tenantId: a.t, publicado: true, frase: 'Publicado no totem.', semConexao: false }), { status: 200 })) as any;
    try {
      await svc.publicarNoTotemDaTela(a.t, null, { produtoIds: [pa, pb, pa] }, nuvem);
      expect(flash.enviados).toEqual([['produto', [pa]]]);
    } finally {
      delete process.env.EDGE_MODE;
    }
  });

  it('TT-3, no servidor da loja: sobe o produto ANTES e só com a nuvem confirmando pede a publicação; o resto é "guardado"', async () => {
    const { t, us } = await empresa(1);
    const p = await produto(t, 'X-Tudo');
    process.env.CLOUD_API = 'https://nuvem.exemplo.test/api/v1';
    process.env.SYNC_TOKEN = 'token-de-sync-teste';
    const pedidos: Array<{ url: string; init: any }> = [];
    let corpoDaNuvem: any = { tenantId: t, publicado: true, frase: 'Publicado no totem.', semConexao: false };
    const nuvem = (async (url: any, init: any) => {
      pedidos.push({ url: String(url), init });
      return new Response(JSON.stringify(corpoDaNuvem), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
    process.env.EDGE_MODE = 'true';
    flash.enviados.length = 0;
    try {
      // Subiu: pede à nuvem, na rota do totem, com a loja e o token de sync.
      flash.resposta = 'enviado';
      expect(await svc.publicarNoTotemDaTela(t, us[0], { produtoIds: [p] }, nuvem)).toEqual({
        publicado: true,
        frase: 'Publicado no totem.',
        semConexao: false,
      });
      expect(pedidos[0].url).toBe(`https://nuvem.exemplo.test/api/v1/integracoes/loja/publicar/totem?unidade=${us[0]}`);
      expect(pedidos[0].init).toMatchObject({ method: 'POST', headers: { 'x-sync-token': 'token-de-sync-teste' } });
      // Não subiu (espera o pai, relógio travado, falhou): nem chama a nuvem — o GoGeM leria o cardápio sem a mudança.
      for (const resposta of ['pendente', 'esperou', 'falhou']) {
        flash.resposta = resposta;
        expect(await svc.publicarNoTotemDaTela(t, us[0], { produtoIds: [p] }, nuvem)).toMatchObject({ publicado: false, frase: /ainda está subindo/ });
      }
      expect(pedidos).toHaveLength(1);
      // A nuvem de outra empresa ou sem o resultado: sem conexão, nunca "publicado".
      flash.resposta = 'enviado';
      corpoDaNuvem = { tenantId: randomUUID(), publicado: true, frase: 'Publicado no totem.' };
      expect(await svc.publicarNoTotemDaTela(t, us[0], { produtoIds: [p] }, nuvem)).toMatchObject({ publicado: false, semConexao: true });
      corpoDaNuvem = { tenantId: t };
      expect(await svc.publicarNoTotemDaTela(t, us[0], { produtoIds: [p] }, nuvem)).toMatchObject({ publicado: false, semConexao: true });
      // Sem o envio rápido ligado (sem nuvem configurada): guardado, sem chamar ninguém.
      flash.ligado = false;
      const antes = pedidos.length;
      expect(await svc.publicarNoTotemDaTela(t, us[0], { produtoIds: [p] }, nuvem)).toMatchObject({ publicado: false, semConexao: true });
      expect(pedidos).toHaveLength(antes);
      // As colunas no servidor da loja: pela nuvem; sem ela, "não lido" (nunca "não ligado").
      corpoDaNuvem = { tenantId: t, totem: true, tv: false, semConexao: false };
      expect(await svc.canaisDaTela(t, us[0], nuvem)).toEqual({ totem: true, tv: false, semConexao: false });
      expect(pedidos[pedidos.length - 1].url).toBe(`https://nuvem.exemplo.test/api/v1/integracoes/loja/publicar/canais?unidade=${us[0]}`);
      // Os produtos que o totem mostra como esgotado passam como a nuvem disse; forma errada não entra.
      corpoDaNuvem = { tenantId: t, totem: true, tv: false, naoFecham: { [p]: { etapa: 'Bebida', pede: 1, tem: 0 } } };
      expect(await svc.canaisDaTela(t, us[0], nuvem)).toEqual({ totem: true, tv: false, semConexao: false, naoFecham: { [p]: { etapa: 'Bebida', pede: 1, tem: 0 } } });
      corpoDaNuvem = { tenantId: t, totem: true, tv: false, naoFecham: ['x'] };
      expect(await svc.canaisDaTela(t, us[0], nuvem)).toEqual({ totem: true, tv: false, semConexao: false });
      const caiu = (async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
      }) as any;
      expect(await svc.canaisDaTela(t, us[0], caiu)).toEqual({ totem: null, tv: null, semConexao: true });
      corpoDaNuvem = { tenantId: t, totem: 'sim' };
      expect(await svc.canaisDaTela(t, us[0], nuvem)).toEqual({ totem: null, tv: null, semConexao: true });
    } finally {
      flash.ligado = true;
      flash.resposta = 'enviado';
      delete process.env.EDGE_MODE;
    }
  });
});

describe('o totem na Gestão do catálogo — a frase da célula (sem banco)', () => {
  it('só o envio confirmado é "Publicado no totem"; o resto diz que ficou guardado e quando o totem pega', () => {
    expect(publicacaoNoTotem({ ok: true, alterados: 0 })).toEqual({ publicado: true, frase: 'Publicado no totem.', semConexao: false });
    expect(publicacaoNoTotem({ ok: true, alterados: 4 }).publicado).toBe(true);
    for (const r of [{ ok: true, semConfirmacao: true }, { ok: true }, { ok: true, alterados: -1 }, { ok: true, alterados: 2.5 }] as const)
      expect(publicacaoNoTotem(r as any)).toMatchObject({ publicado: false, frase: /não confirmou/ });
    expect(publicacaoNoTotem({ erro: 'GoGeM fora' })).toEqual({ publicado: false, frase: FRASE_TOTEM_GUARDADO, semConexao: false });
    expect(publicacaoNoTotem('sem_nuvem')).toMatchObject({ publicado: false, semConexao: true, frase: /Sem conexão com a nuvem/ });
    expect(publicacaoNoTotem('nao_subiu')).toMatchObject({ publicado: false, semConexao: false, frase: /ainda está subindo/ });
    expect(publicacaoNoTotem('sem_totem')).toMatchObject({ publicado: false, frase: /não está ligado/ });
  });
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import * as schema from '../../../db/schema';
import { comTravaDaEmpresa, migrationJaCriada, repetirNaCorridaDeCatalogo } from '../../../common/corrida-de-catalogo';
import { juntarNaGravacao } from '../../../common/juntar-na-gravacao';
import { chaveTelefone } from '../../../common/telefone-chave';
import { MisterAvisosService } from '../../mister/mister-avisos.service';
import type { Situacao } from '../../mister/mister-avisos.regras';
import * as P from './perguntas';
import { DepsDoPortao, EntradaDoPortao, ResultadoDoPortao, iniciarPreEntrevista, podeSerPedidoDeExplicacao, portaoDaPreEntrevista } from './portao';
import { PreEntrevistaResumoService } from './resumo.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PRÉ-ENTREVISTA contra Postgres de verdade (frente 1 da contratação, migs 580 e 581; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Pré-entrevista"): as 16 respostas pelo toque e pelo texto, o "1/2" da
// conexão por QR Code, o documento oferecido, a pessoa dentro e fora do horário, o banco de talentos, o "Pedir explicação",
// a retomada depois de 24 h, a ficha que já existe, o isolamento por empresa, a corrida de duas mensagens (V141), o resumo
// pela IA e os três avisos do Mister. As migrations são @cloud-only: a spec aplica com a trava da empresa (ERR-329, ERR-377).
const URL_PG = process.env.TEST_PG_URL;
const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('portao-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(120_000);
const MIG = (arq: string) => join(__dirname, '../../../../../database/migrations', arq);

/** Os avisos da contratação sem a cadeia do Mister (a 419 mora no `mister-pg.teste-spec` — ERR-451): os abertos, à mão. */
class AvisosDoTeste extends MisterAvisosService {
  abertos = new Set<string>();
  protected async abertosDaContratacao(): Promise<Set<string>> {
    return this.abertos;
  }
  ler(so: (col: string) => ReturnType<typeof sql>, agora: Date): Promise<Situacao[]> {
    return this.avisosDaContratacao(so, agora);
  }
}

descrever('pré-entrevista · o portão, a ficha e os avisos (Postgres)', () => {
  let pool: Pool;
  let db: any;
  const T = randomUUID();
  const T2 = randomUUID();
  let lojaA = '';
  let lojaB = '';
  let lojaC = '';
  const sufixo = randomUUID().slice(0, 6);
  let moduloLigado = true;
  let equipeAtende = true;
  const deps: DepsDoPortao = {
    moduloLigado: async () => moduloLigado,
    equipe: async () => ({ atendendo: equipeAtende, voltaTexto: 'amanhã às 11:00' }),
  };
  let n = 0;
  /** Um celular novo de teste (5521 9 7xxx-xxxx), um por cenário. */
  const novoTelefone = () => `55219${String(70000000 + Math.floor(Math.random() * 9_000_000) + ++n).slice(0, 8)}`;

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

  const entrada = (de: string, x: Partial<EntradaDoPortao>): EntradaDoPortao => ({ tenantId: T, unidadeId: lojaA, canal: 'cloud', de, tipo: 'text', ...x });
  const fala = (de: string, texto: string, x: Partial<EntradaDoPortao> = {}) => portaoDaPreEntrevista(db, entrada(de, { texto, ...x }), deps);
  const toca = (de: string, opcaoId: string, x: Partial<EntradaDoPortao> = {}) =>
    portaoDaPreEntrevista(db, entrada(de, { opcaoId, texto: '', tipo: 'interactive', ...x }), deps);
  const iniciar = (de: string, x: { canal?: 'cloud' | 'evolution'; tenantId?: string; unidadeId?: string | null } = {}) =>
    iniciarPreEntrevista(db, { tenantId: x.tenantId ?? T, unidadeId: x.unidadeId === undefined ? lojaA : x.unidadeId, canal: x.canal ?? 'cloud', de, nomeDaLoja: 'Burger da Praça' }, deps);
  const ficha = async (de: string, tenant = T) => (await q(`select * from candidato where tenant_id = $1 and telefone = $2`, [tenant, chaveTelefone(de)]))[0];
  const andamento = async (de: string, tenant = T) =>
    (await q(`select * from pre_entrevista where tenant_id = $1 and telefone = $2 order by iniciada_em desc limit 1`, [tenant, chaveTelefone(de)]))[0];
  const eventos = async (candidatoId: string) => q(`select tipo, de, para, texto from candidato_evento where candidato_id = $1 order by criado_em, id`, [candidatoId]);
  const textos = (r: ResultadoDoPortao) => r.mensagens.map((m) => m.texto);
  /** Uma ficha de candidato pronta, numa situação (sem passar pela conversa). */
  const fichaPronta = async (de: string, situacao: string, extra: Record<string, unknown> = {}, loja = lojaA) => {
    const campos = { nome: 'Ficha Pronta', ...extra };
    const cols = Object.keys(campos);
    const [c] = await q(
      `insert into candidato (tenant_id, unidade_id, protocolo, situacao, telefone, consentimento_em, consentimento_versao, expurgo_em, ${cols.join(', ')})
       values ($1, $2, $3, $4, $5, now(), 'teste', current_date + 90, ${cols.map((_, i) => `$${i + 6}`).join(', ')})
       returning id::text as id`,
      [T, loja, randomUUID().slice(0, 6).toUpperCase(), situacao, chaveTelefone(de), ...Object.values(campos)],
    );
    return c.id as string;
  };

  beforeAll(async () => {
    delete process.env.EDGE_MODE; // como NUVEM (V44)
    pool = new Pool({ connectionString: URL_PG });
    db = drizzle(pool, { schema });
    for (const arq of [
      '389_vagas_e_candidatos.sql',
      '397_candidato_distancia.sql',
      '427_candidato_confirmacao.sql',
      '430_vaga_abertura.sql',
      '438_vaga_aviso.sql',
      '580_pre_entrevista.sql',
      '581_vaga_clt.sql',
    ])
      await aplicar(arq);
    await q(`insert into empresa (id, nome) values ($1, 'teste pré-entrevista'), ($2, 'outra empresa da pré-entrevista')`, [T, T2]);
    [{ id: lojaA }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja A') returning id`, [T]);
    [{ id: lojaB }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja B') returning id`, [T]);
    [{ id: lojaC }] = await q(`insert into unidade (tenant_id, nome) values ($1, 'Loja C') returning id`, [T2]);
    const funcoes = JSON.stringify([
      { codigo: 'atendimento', nome: 'Atendimento (salão)', aberta: true },
      { codigo: 'cozinha', nome: 'Auxiliar de cozinha', aberta: true },
      { codigo: 'caixa', nome: 'Caixa', aberta: false },
    ]);
    for (const [t, loja, ligada] of [
      [T, lojaA, true],
      [T, lojaB, false],
      [T2, lojaC, true],
    ] as const)
      await q(`insert into vaga_pagina (tenant_id, unidade_id, codigo, ligada, funcoes) values ($1, $2, $3, $4, $5::jsonb)`, [
        t,
        loja,
        `pre-${sufixo}-${String(loja).slice(0, 6)}`,
        ligada,
        funcoes,
      ]);
  });
  afterAll(async () => {
    if (!pool) return;
    for (const t of [T, T2]) {
      for (const tab of [
        'turno_em_aberto', 'etiqueta', 'turno', 'setor', 'funcao', 'candidato_decisao', 'pre_entrevista', 'candidato_evento',
        'candidato', 'contratacao_ajuste', 'vaga', 'vaga_pagina', 'unidade',
      ])
        await q(`delete from ${tab} where tenant_id = $1`, [t]).catch(() => {});
      await q(`delete from empresa where id = $1`, [t]).catch(() => {});
    }
    await pool.end();
  });
  beforeEach(() => {
    moduloLigado = true;
    equipeAtende = true;
  });

  it('as 16 perguntas pelo toque e pelo texto: a ficha nasce no Começar, cada resposta grava, o fim e o banco de talentos', async () => {
    const de = novoTelefone();
    const inicio = await iniciar(de);
    expect(inicio.ok).toBe(true);
    if (!inicio.ok) return;
    expect(inicio.mensagens).toHaveLength(4);
    expect(inicio.mensagens[0].texto).toMatch(/assistente virtual da Burger da Praça, um robô/);
    expect(await ficha(de)).toBeUndefined(); // a ficha só nasce no "Começar"
    expect(await andamento(de)).toMatchObject({ passo: 'abertura', situacao: 'ativa', candidato_id: null, canal: 'cloud' });

    let r = await toca(de, P.ID_COMECAR);
    expect(textos(r)).toEqual(['Para começar, qual é o seu nome?']);
    const c0 = await ficha(de);
    expect(c0).toMatchObject({ situacao: 'pre_entrevista', origem: 'pre_entrevista', consentimento_versao: P.VERSAO_DO_CONSENTIMENTO, unidade_id: lojaA });
    expect((await andamento(de)).candidato_id).toBe(c0.id);

    r = await fala(de, 'Oi, meu nome é Carla Souza.');
    expect(r.mensagens[0].texto).toBe('Prazer, Carla! Para qual função?');
    // Só as funções ABERTAS da página (o "Caixa" fechado não aparece).
    expect(r.mensagens[0].opcoes!.map((o) => o.titulo)).toEqual(['Atendimento (salão)', 'Auxiliar de cozinha']);
    r = await toca(de, 'pre:funcao:f:atendimento');
    expect(textos(r)).toEqual(['Já trabalhou nessa função?']);
    r = await fala(de, 'Já trabalhei');
    expect(textos(r)[0]).toMatch(/^Se quiser, conte em poucas palavras/);
    r = await fala(de, 'Dois anos numa lanchonete do bairro');
    expect(textos(r)).toEqual(['Anotado! Que dias você pode trabalhar?']);
    r = await toca(de, 'pre:dias:todos');
    expect(textos(r)).toEqual(['E em que turno?']);
    r = await fala(de, 'noite');
    expect(textos(r)).toEqual(['Você tem 18 anos ou mais?']);
    r = await toca(de, 'pre:maior_18:sim');
    expect(textos(r)[0]).toMatch(/^Que tipo de vaga você quer\?/);
    r = await fala(de, 'intermitente');
    expect(textos(r)).toEqual(['Em que bairro você mora? Só o bairro, sem o endereço.']);
    // O bairro com rua e número: a dica e a pergunta de novo — nada gravado.
    r = await fala(de, 'Rua das Flores, 120');
    expect(textos(r)[0]).toMatch(new RegExp(`^${P.TEXTO_SO_O_BAIRRO}`));
    expect((await ficha(de)).bairro).toBeNull();
    r = await fala(de, 'Jardim América');
    expect(textos(r)).toEqual(['Quanto tempo leva até a loja?']);
    r = await fala(de, 'uns 20 minutos');
    expect(textos(r)).toEqual(['Quantas conduções?']);
    r = await toca(de, 'pre:conducoes:1');
    expect(textos(r)).toEqual(['Quanto você gasta por dia para ir e voltar?']);
    r = await fala(de, 'R$ 10,00');
    expect(textos(r)[0]).toMatch(/^Tem ônibus na volta do turno da noite/);
    r = await toca(de, 'pre:volta:nao_tem');
    expect(textos(r)).toEqual(['Você já tem a Carteira de Trabalho Digital?']);
    // O documento oferecido no meio: o aviso e a pergunta de novo — o número NUNCA é guardado.
    r = await fala(de, 'meu cpf é 123.456.789-09');
    expect(textos(r)).toEqual([P.TEXTO_DO_DOCUMENTO, 'Você já tem a Carteira de Trabalho Digital?']);
    expect(JSON.stringify(await ficha(de))).not.toMatch(/123\.456\.789|12345678909/);
    r = await toca(de, 'pre:ctps:tem');
    expect(textos(r)).toEqual(['E conta em banco no seu nome?']);
    r = await fala(de, 'tenho');
    expect(textos(r)).toEqual(['Precisa de alguma adaptação para a entrevista na loja?']);
    r = await toca(de, 'pre:adaptacao:nao');
    expect(textos(r)).toEqual([P.textoDoFim('Carla Souza'), P.perguntaDoPasso('banco').texto]);

    const c = await ficha(de);
    expect(c).toMatchObject({
      situacao: 'novo',
      nome: 'Carla Souza',
      funcoes: ['atendimento'],
      experiencia: 'sim',
      dias: ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'],
      turno: 'noite',
      maior_de_18: true,
      tipo_vaga: 'horista',
      bairro: 'Jardim América',
      tempo_ate_loja: '15_30',
      conducoes: 1,
      volta_noite: 'nao_tem',
      ctps_digital: 'tem',
      conta_banco: true,
      adaptacao: null,
    });
    expect(Number(c.gasto_dia)).toBe(10);
    expect(c.pre_respostas).toMatchObject({ experiencia: 'Dois anos numa lanchonete do bairro', gasto: 'R$ 10,00', tempo: 'uns 20 minutos' });
    expect(c.pre_concluida_em).not.toBeNull();
    expect(await andamento(de)).toMatchObject({ situacao: 'concluida', passo: 'banco' });
    expect((await eventos(c.id)).map((e) => [e.tipo, e.para])).toEqual([
      ['pre_entrevista', 'pre_entrevista'],
      ['pre_entrevista', 'concluida'],
    ]);

    // O banco de talentos: "Sim, quero" grava o aceite (12 meses) e a conversa acaba; o segundo toque não faz nada.
    r = await toca(de, P.ID_BANCO_SIM);
    expect(textos(r)).toEqual([P.TEXTO_BANCO_SIM]);
    const b = await ficha(de);
    expect(b.banco_aceito_em).not.toBeNull();
    expect(b.banco_versao).toBe(P.VERSAO_DO_BANCO);
    expect((await andamento(de)).passo).toBe(P.PASSO_FIM);
    expect((await toca(de, P.ID_BANCO_SIM)).tratou).toBe(false);
    // Depois do fim, o texto vai ao atendente.
    expect((await fala(de, 'obrigada!')).tratou).toBe(false);
  });

  it('com as vagas em ordem, da vaga vai direto à carteira: nada sobre onde a pessoa mora; a pergunta que já tinha saído ainda vale', async () => {
    const antes = process.env.VAGAS_EM_ORDEM;
    process.env.VAGAS_EM_ORDEM = '1';
    try {
      const responder = async (de: string, passos: string[]) => {
        let r = await toca(de, P.ID_COMECAR);
        r = await fala(de, 'Bia Teste');
        for (const p of passos) r = p.startsWith('pre:') ? await toca(de, p) : await fala(de, p);
        return r;
      };
      const ateAVaga = ['pre:funcao:f:atendimento', 'Primeiro emprego', 'Pular', 'pre:dias:todos', 'noite', 'pre:maior_18:sim', 'intermitente'];
      const de = novoTelefone();
      await iniciar(de);
      expect(textos(await responder(de, ateAVaga))).toEqual(['Você já tem a Carteira de Trabalho Digital?']);
      await toca(de, 'pre:ctps:tem');
      await fala(de, 'tenho');
      expect(textos(await toca(de, 'pre:adaptacao:nao'))[0]).toBe(P.textoDoFim('Bia Teste'));
      expect(await ficha(de)).toMatchObject({ situacao: 'novo', bairro: null, tempo_ate_loja: null, conducoes: null, gasto_dia: null, volta_noite: null, ctps_digital: 'tem', conta_banco: true });

      // A conversa que estava no bairro quando a loja ligou: a resposta é guardada, e a seguinte já é a de depois da condução.
      delete process.env.VAGAS_EM_ORDEM;
      const outra = novoTelefone();
      await iniciar(outra);
      expect(textos(await responder(outra, ateAVaga))[0]).toMatch(/^Em que bairro/);
      process.env.VAGAS_EM_ORDEM = '1';
      expect(textos(await fala(outra, 'Jardim América'))).toEqual(['Você já tem a Carteira de Trabalho Digital?']);
      expect(await ficha(outra)).toMatchObject({ bairro: 'Jardim América', tempo_ate_loja: null });
    } finally {
      if (antes === undefined) delete process.env.VAGAS_EM_ORDEM;
      else process.env.VAGAS_EM_ORDEM = antes;
    }
  });

  it('o banco de talentos: "Agora não" não grava o aceite; o "sim" escrito só nas 24 h; o toque a qualquer hora', async () => {
    const umaConcluida = async () => {
      const de = novoTelefone();
      const id = await fichaPronta(de, 'novo', { pre_concluida_em: new Date() });
      await q(
        `insert into pre_entrevista (tenant_id, unidade_id, telefone, candidato_id, passo, canal, situacao, concluida_em, expurgo_em)
         values ($1, $2, $3, $4, 'banco', 'cloud', 'concluida', now(), current_date + 90)`,
        [T, lojaA, chaveTelefone(de), id],
      );
      return { de, id };
    };
    const a = await umaConcluida();
    expect(textos(await toca(a.de, P.ID_BANCO_NAO))).toEqual([P.TEXTO_BANCO_NAO]);
    expect((await ficha(a.de)).banco_aceito_em).toBeNull();
    expect((await andamento(a.de)).passo).toBe(P.PASSO_FIM);

    const b = await umaConcluida();
    await q(`update pre_entrevista set concluida_em = now() - interval '25 hours' where candidato_id = $1`, [b.id]);
    expect((await fala(b.de, 'sim')).tratou).toBe(false); // passou das 24 h: o "sim" pode ser de outra conversa
    expect((await ficha(b.de)).banco_aceito_em).toBeNull();
    expect(textos(await toca(b.de, P.ID_BANCO_SIM))).toEqual([P.TEXTO_BANCO_SIM]);

    const c = await umaConcluida();
    expect(textos(await fala(c.de, 'Sim, quero'))).toEqual([P.TEXTO_BANCO_SIM]);
  });

  it('a conexão por QR Code: o "1/2" do menu, o "Pular", os dias escritos, a menor de 18 e o "Falar com uma pessoa" com o "2" de Esperar', async () => {
    const de = novoTelefone();
    const ev = { canal: 'evolution' as const };
    const inicio = await iniciar(de, ev);
    expect(inicio.ok && inicio.mensagens.length).toBe(4);
    expect((await andamento(de)).canal).toBe('evolution');
    expect(textos(await fala(de, '1', ev))).toEqual(['Para começar, qual é o seu nome?']);
    expect(textos(await fala(de, 'Gustavo Pires', ev))).toEqual(['Prazer, Gustavo! Para qual função?']);
    expect(textos(await fala(de, '2', ev))).toEqual(['Já trabalhou nessa função?']);
    expect((await ficha(de)).funcoes).toEqual(['cozinha']);
    expect(textos(await fala(de, '2', ev))[0]).toMatch(/^Se quiser, conte/);
    expect((await ficha(de)).experiencia).toBe('primeiro');
    expect(textos(await fala(de, 'Pular', ev))).toEqual(['Que dias você pode trabalhar?']);
    expect(textos(await fala(de, 'de quinta a domingo', ev))).toEqual(['E em que turno?']);
    expect((await ficha(de)).dias).toEqual(['qui', 'sex', 'sab', 'dom']);
    expect(textos(await fala(de, '1', ev))).toEqual(['Você tem 18 anos ou mais?']);
    expect((await ficha(de)).turno).toBe('dia');
    // A menor de 18 de DIA: sem o aviso da noite.
    let r = await fala(de, 'tenho 17', ev);
    expect(textos(r)).toHaveLength(1);
    expect(textos(r)[0]).toMatch(/^Que tipo de vaga/);
    expect((await ficha(de)).maior_de_18).toBe(false);

    // "Falar com uma pessoa" no meio, no horário da equipe: a ficha guarda o pedido e o histórico diz "no horário".
    r = await fala(de, 'quero falar com a gerente', ev);
    expect(r.mensagens).toEqual([{ texto: P.textoDaPessoa(true, null), opcoes: P.opcoesDaPessoa() }]);
    const c = await ficha(de);
    expect(c.pessoa_pedida_em).not.toBeNull();
    expect(c.pessoa_pedida_motivo).toBe('pre_entrevista');
    expect((await eventos(c.id)).filter((e) => e.tipo === 'pessoa').map((e) => e.para)).toEqual(['no_horario']);
    expect((await andamento(de)).passo).toBe(`${P.PREFIXO_DA_PESSOA}tipo_vaga`);
    // O "2" é o "Esperar a gerente" do menu — NÃO o "Só vaga fixa" da pergunta da vez.
    expect(textos(await fala(de, '2', ev))).toEqual([P.TEXTO_ESPERAR]);
    expect((await ficha(de)).tipo_vaga).toBeNull();
    expect((await andamento(de)).passo).toBe(`${P.PREFIXO_DA_ESPERA}tipo_vaga`);
    // A mensagem seguinte traz a pergunta de volta; o pedido de novo em 72 h não grava outro evento.
    expect(textos(await fala(de, 'oi', ev))[0]).toMatch(/^Que tipo de vaga/);
    await fala(de, 'quero falar com uma pessoa', ev);
    expect((await eventos(c.id)).filter((e) => e.tipo === 'pessoa')).toHaveLength(1);
    // O "1" é o "Continuar": a pergunta da vez com o "Combinado!".
    expect(textos(await fala(de, '1', ev))[0]).toMatch(/^Combinado! Que tipo de vaga/);
    expect(textos(await fala(de, '1', ev))).toEqual(['Em que bairro você mora? Só o bairro, sem o endereço.']);
    expect((await ficha(de)).tipo_vaga).toBe('horista');
  });

  it('"Falar com uma pessoa" na abertura, fora do horário: a ficha nasce com o pedido, o "Continuar" segue do nome', async () => {
    equipeAtende = false;
    const de = novoTelefone();
    await iniciar(de);
    const r = await toca(de, P.ID_PESSOA);
    expect(r.mensagens).toEqual([{ texto: P.textoDaPessoa(false, 'amanhã às 11:00'), opcoes: P.opcoesDaPessoa() }]);
    expect(r.mensagens[0].texto).toMatch(/responde por aqui amanhã, a partir das 11:00\./);
    const c = await ficha(de);
    expect(c).toMatchObject({ situacao: 'pre_entrevista', pessoa_pedida_motivo: 'pre_entrevista' });
    expect((await eventos(c.id)).filter((e) => e.tipo === 'pessoa').map((e) => e.para)).toEqual(['fora_do_horario']);
    expect(textos(await toca(de, P.ID_CONTINUAR))).toEqual(['Combinado! Para começar, qual é o seu nome?']);
    expect((await andamento(de)).passo).toBe('nome');
  });

  it('o documento por foto e o que não é resposta (áudio, pergunta, 3ª resposta que não casa) seguem como devem', async () => {
    const de = novoTelefone();
    await iniciar(de);
    await toca(de, P.ID_COMECAR);
    await fala(de, 'Paula Lima');
    await toca(de, 'pre:funcao:f:cozinha');
    await fala(de, 'Ainda não');
    await toca(de, 'pre:experiencia:pular');
    await toca(de, 'pre:dias:fim');
    // A foto (pode ser documento): o aviso e a pergunta da vez — nada guardado.
    const foto = await fala(de, '', { tipo: 'image' });
    expect(textos(foto)).toEqual([P.TEXTO_DO_DOCUMENTO, 'E em que turno?']);
    // O áudio e a pergunta da pessoa vão ao atendente (sem contar repetição).
    expect((await fala(de, '', { tipo: 'audio' })).tratou).toBe(false);
    expect((await fala(de, 'quanto paga a hora?')).tratou).toBe(false);
    expect((await andamento(de)).repeticoes).toBe(0);
    // Duas respostas que não casam: a pergunta de novo com o "toque numa das opções"; a 3ª vai ao atendente.
    for (let i = 1; i <= 2; i++) {
      const r = await fala(de, 'talvez');
      expect(textos(r)).toEqual([`E em que turno?\n\n${P.TEXTO_PARA_SEGUIR}`]);
      expect(r.mensagens[0].opcoes).toHaveLength(3);
    }
    expect((await fala(de, 'talvez')).tratou).toBe(false);
    expect((await andamento(de)).repeticoes).toBe(P.REPETICOES_SOLTA);
    expect((await fala(de, 'sei lá')).tratou).toBe(false);
    // A resposta que casa segue de onde estava.
    expect(textos(await fala(de, 'Dia e noite'))).toEqual(['Você tem 18 anos ou mais?']);
    expect(await andamento(de)).toMatchObject({ passo: 'maior_18', repeticoes: 0 });
    // A menor que quer a noite: a regra das 22h e SEGUE (quem decide é a gerente).
    const r = await toca(de, 'pre:maior_18:nao');
    expect(textos(r)[0]).toMatch(/quem tem menos de 18 anos não trabalha depois/);
    expect(textos(r)[1]).toMatch(/^Que tipo de vaga/);
  });

  it('duas mensagens ao mesmo tempo (V141): uma grava e responde, a outra nem grava nem responde', async () => {
    const de = novoTelefone();
    await iniciar(de);
    // Os dois "Começar" juntos: uma ficha só.
    const comecos = await Promise.all([toca(de, P.ID_COMECAR), toca(de, P.ID_COMECAR)]);
    expect(comecos.filter((r) => r.mensagens.length).length).toBe(1);
    expect(comecos.every((r) => r.tratou)).toBe(true);
    expect(Number((await q(`select count(*)::int as n from candidato where tenant_id = $1 and telefone = $2`, [T, chaveTelefone(de)]))[0].n)).toBe(1);
    await fala(de, 'Rafa Gomes');
    await toca(de, 'pre:funcao:f:atendimento');
    await toca(de, 'pre:ja_trabalhou:sim');
    await toca(de, 'pre:experiencia:pular');
    await toca(de, 'pre:dias:semana');
    const turnos = await Promise.all([toca(de, 'pre:turno:dia'), toca(de, 'pre:turno:noite')]);
    expect(turnos.filter((r) => r.mensagens.length).length).toBe(1);
    expect(turnos.every((r) => r.tratou)).toBe(true);
    const c = await ficha(de);
    expect(['dia', 'noite']).toContain(c.turno);
    expect(await andamento(de)).toMatchObject({ passo: 'maior_18', repeticoes: 0 });
  });

  it('a retomada: o texto solto depois de 24 h vai ao atendente; o toque vale; a ferramenta retoma com "Vamos continuar"', async () => {
    const de = novoTelefone();
    await iniciar(de);
    await toca(de, P.ID_COMECAR);
    await fala(de, 'Bruno Alves');
    await q(`update pre_entrevista set atividade_em = now() - interval '25 hours' where tenant_id = $1 and telefone = $2`, [T, chaveTelefone(de)]);
    expect((await fala(de, 'Atendimento')).tratou).toBe(false);
    const r = await iniciar(de);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.mensagens).toHaveLength(1);
    expect(r.mensagens[0].texto).toBe(`${P.TEXTO_RETOMADA}\n\nPara qual função?`);
    expect(textos(await fala(de, 'Atendimento'))).toEqual(['Já trabalhou nessa função?']);
    // Parada na abertura há pouco: só o convite com os botões (a pessoa já leu o resto); há mais de 24 h, a abertura inteira.
    const outro = novoTelefone();
    await iniciar(outro);
    const recente = await iniciar(outro);
    expect(recente.ok && recente.mensagens.map((m) => m.opcoes?.length ?? 0)).toEqual([3]);
    await q(`update pre_entrevista set atividade_em = now() - interval '25 hours' where tenant_id = $1 and telefone = $2`, [T, chaveTelefone(outro)]);
    const velha = await iniciar(outro);
    expect(velha.ok && velha.mensagens).toHaveLength(4);
    // Duas chamadas da ferramenta ao mesmo tempo, sem andamento: uma conversa só. O cruzamento é forçado — as duas leem "sem
    // andamento" antes da 1ª gravar (V98): sem isso, no CI a 1ª às vezes terminava antes de a 2ª ler, e a 2ª ia para o
    // "parada há pouco" (1 mensagem), que é o caso provado acima.
    const junto = novoTelefone();
    const desfazer = juntarNaGravacao(pool, 'pre_entrevista', 2, 3000, /^\s*insert\s+into\s+pre_entrevista/i);
    const duas = await Promise.all([iniciar(junto), iniciar(junto)]).finally(desfazer);
    expect(duas.map((x) => (x.ok ? x.mensagens.length : -1)).sort()).toEqual([0, 4]);
    expect(await q(`select 1 from pre_entrevista where tenant_id = $1 and telefone = $2 and situacao = 'ativa'`, [T, chaveTelefone(junto)])).toHaveLength(1);
  });

  it('a ficha que já existe: com a gerente não recomeça; do banco e reprovada recomeçam na mesma; em pré-entrevista retoma da 1ª sem resposta', async () => {
    // Com a gerente ("Nova", "Em análise"): o aviso, sem conversa nova.
    for (const situacao of ['novo', 'analise']) {
      const de = novoTelefone();
      await fichaPronta(de, situacao);
      const r = await iniciar(de);
      expect(r.ok && r.mensagens).toEqual([{ texto: P.TEXTO_FICHA_COM_A_GERENTE }]);
      expect(await andamento(de)).toBeUndefined();
    }
    // A ficha chegou com a gerente DEPOIS da abertura (pela página): o "Começar" não mexe nela.
    const g = novoTelefone();
    await iniciar(g);
    const gid = await fichaPronta(g, 'novo', { nome: 'Pela Página' });
    expect(textos(await toca(g, P.ID_COMECAR))).toEqual([P.TEXTO_FICHA_COM_A_GERENTE]);
    expect(await ficha(g)).toMatchObject({ id: gid, situacao: 'novo', nome: 'Pela Página' });
    expect(await andamento(g)).toMatchObject({ situacao: 'desistiu', candidato_id: gid });
    // Do banco e reprovada: a abertura, e o "Começar" recomeça a MESMA ficha.
    for (const situacao of ['banco', 'reprovado']) {
      const de = novoTelefone();
      const id = await fichaPronta(de, situacao, { pre_concluida_em: new Date(), pre_resumo: 'antigo' });
      const r = await iniciar(de);
      expect(r.ok && r.mensagens).toHaveLength(4);
      await toca(de, P.ID_COMECAR);
      expect(await ficha(de)).toMatchObject({ id, situacao: 'pre_entrevista', pre_concluida_em: null, pre_resumo: null });
      expect((await eventos(id)).map((e) => [e.tipo, e.de, e.para])).toEqual([['pre_entrevista', situacao, 'pre_entrevista']]);
    }
    // Em pré-entrevista sem andamento ativo: retoma na 1ª pergunta sem resposta.
    const p = novoTelefone();
    const pid = await fichaPronta(p, 'pre_entrevista', { nome: 'Lia Rocha', funcoes: ['atendimento'] });
    const r = await iniciar(p);
    expect(r.ok && r.mensagens.map((m) => m.texto)).toEqual([`${P.TEXTO_RETOMADA}\n\nJá trabalhou nessa função?`]);
    expect(await andamento(p)).toMatchObject({ passo: 'ja_trabalhou', candidato_id: pid, situacao: 'ativa' });
    // A ficha de OUTRA loja da empresa não conta: a conversa desta loja nasce do zero.
    const o = novoTelefone();
    await fichaPronta(o, 'novo', {}, lojaB);
    const daOutra = await iniciar(o);
    expect(daOutra.ok && daOutra.mensagens).toHaveLength(4);
  });

  it('a ferramenta recusa sem a página ligada, sem o módulo e sem saber a loja; o "Agora não" encerra', async () => {
    expect(await iniciar(novoTelefone(), { unidadeId: lojaB })).toEqual({ ok: false, motivo: 'pagina' });
    moduloLigado = false;
    expect(await iniciar(novoTelefone())).toEqual({ ok: false, motivo: 'pagina' });
    moduloLigado = true;
    expect(await iniciar(novoTelefone(), { unidadeId: null })).toEqual({ ok: false, motivo: 'loja' }); // duas lojas na empresa
    expect(await iniciar('')).toEqual({ ok: false, motivo: 'telefone' });
    const de = novoTelefone();
    await iniciar(de);
    expect(textos(await fala(de, 'agora não'))).toEqual([P.TEXTO_AGORA_NAO]);
    expect(await andamento(de)).toMatchObject({ situacao: 'desistiu' });
    expect(await ficha(de)).toBeUndefined();
    // O módulo desligado no meio: o "Começar" não cria a ficha e a mensagem vai ao atendente.
    const m = novoTelefone();
    await iniciar(m);
    moduloLigado = false;
    expect((await toca(m, P.ID_COMECAR)).tratou).toBe(false);
    expect(await ficha(m)).toBeUndefined();
    expect(await andamento(m)).toMatchObject({ situacao: 'desistiu' });
  });

  it('o isolamento: o mesmo telefone em outra empresa não vê nem mexe na conversa desta', async () => {
    const de = novoTelefone();
    await iniciar(de);
    await toca(de, P.ID_COMECAR);
    // Na outra empresa, sem conversa: a mensagem vai ao atendente de lá.
    expect((await portaoDaPreEntrevista(db, { tenantId: T2, unidadeId: lojaC, canal: 'cloud', de, texto: 'Carla', tipo: 'text' }, deps)).tratou).toBe(false);
    expect((await toca(de, P.ID_BANCO_SIM, { tenantId: T2, unidadeId: lojaC })).tratou).toBe(false);
    // A conversa de lá é outra; a daqui segue onde estava.
    const la = await iniciar(de, { tenantId: T2, unidadeId: lojaC });
    expect(la.ok && la.mensagens).toHaveLength(4);
    expect(await andamento(de)).toMatchObject({ passo: 'nome', situacao: 'ativa' });
    expect(await andamento(de, T2)).toMatchObject({ passo: 'abertura', situacao: 'ativa' });
    expect(await ficha(de, T2)).toBeUndefined();
  });

  it('o "Pedir explicação": o toque nos 7 dias; o "1" da conexão por QR Code só nas 24 h; com o robô desligado só ele passa', async () => {
    const decisao = async (de: string, candidatoId: string, horasAtras: number) =>
      (
        await q(
          `insert into candidato_decisao (tenant_id, unidade_id, candidato_id, telefone, decisao, motivo, retorno, retorno_em, expurgo_em)
           values ($1, $2, $3, $4, 'nao_seguir', 'horario', 'enviado', now() - make_interval(hours => $5::int), current_date + 730)
           returning id::text as id`,
          [T, lojaA, candidatoId, chaveTelefone(de), horasAtras],
        )
      )[0].id as string;
    const de = novoTelefone();
    const cid = await fichaPronta(de, 'reprovado');
    const did = await decisao(de, cid, 48);
    expect(podeSerPedidoDeExplicacao({ canal: 'cloud', opcaoId: P.ID_EXPLICAR })).toBe(true);
    expect(podeSerPedidoDeExplicacao({ canal: 'cloud', texto: 'Pedir explicação' })).toBe(true);
    expect(podeSerPedidoDeExplicacao({ canal: 'evolution', texto: '1' })).toBe(true);
    expect(podeSerPedidoDeExplicacao({ canal: 'cloud', texto: '1' })).toBe(false);
    expect(podeSerPedidoDeExplicacao({ canal: 'cloud', texto: 'bom dia' })).toBe(false);
    // O "1" da conexão por QR Code depois de 24 h: pode ser de outro menu — vai ao atendente.
    expect((await fala(de, '1', { canal: 'evolution' })).tratou).toBe(false);
    expect((await q(`select explicacao_pedida_em from candidato_decisao where id = $1`, [did]))[0].explicacao_pedida_em).toBeNull();
    // Com o robô desligado, só o pedido passa: o resto, nem lido.
    expect((await fala(de, 'bom dia', { soExplicar: true })).tratou).toBe(false);
    expect(textos(await toca(de, P.ID_EXPLICAR, { soExplicar: true }))).toEqual([P.TEXTO_EXPLICACAO_ANOTADA]);
    expect((await q(`select explicacao_pedida_em from candidato_decisao where id = $1`, [did]))[0].explicacao_pedida_em).not.toBeNull();
    const c = await ficha(de);
    expect(c).toMatchObject({ pessoa_pedida_motivo: 'explicacao', pessoa_respondida_em: null });
    expect((await eventos(cid)).filter((e) => e.tipo === 'pessoa').map((e) => e.para)).toEqual(['explicacao']);
    // O toque de novo: a mesma resposta, sem outro evento; o texto de novo vai ao atendente.
    expect(textos(await toca(de, P.ID_EXPLICAR))).toEqual([P.TEXTO_EXPLICACAO_ANOTADA]);
    expect((await fala(de, 'Pedir explicação')).tratou).toBe(false);
    expect((await eventos(cid)).filter((e) => e.tipo === 'pessoa')).toHaveLength(1);
    // O "1" nas 24 h vale.
    const um = novoTelefone();
    const uid = await fichaPronta(um, 'reprovado');
    await decisao(um, uid, 2);
    expect(textos(await fala(um, '1', { canal: 'evolution' }))).toEqual([P.TEXTO_EXPLICACAO_ANOTADA]);
    // Decisão de mais de 7 dias: o toque não acha nada.
    const velho = novoTelefone();
    const vid = await fichaPronta(velho, 'reprovado');
    await decisao(velho, vid, 24 * 8);
    expect((await toca(velho, P.ID_EXPLICAR)).tratou).toBe(false);
  });

  it('o resumo pela IA: só com o ajuste ligado, uma vez por ficha, sem telefone, bairro nem o texto da adaptação', async () => {
    const pedidos: any[] = [];
    const ia = { pedir: async (_t: string, p: any) => (pedidos.push(p), { texto: 'Lia quer o intermitente, à noite.' }) } as any;
    const resumo = new PreEntrevistaResumoService(db, ia);
    const de = novoTelefone();
    const id = await fichaPronta(de, 'novo', {
      nome: 'Lia Rocha',
      funcoes: ['atendimento'],
      turno: 'noite',
      bairro: 'Bairro Secreto',
      adaptacao: 'cadeira por causa da coluna',
      pre_concluida_em: new Date(),
    });
    expect(await resumo.rodada({ soDaEmpresa: T, limite: 20 })).toBe(0); // o ajuste nasce desligado
    await q(`insert into contratacao_ajuste (tenant_id, unidade_id, resumo_ia) values ($1, $2, true)`, [T, lojaA]);
    // As fichas concluídas dos outros cenários (na mesma loja) também ganham o resumo: o limite cobre todas.
    expect(await resumo.rodada({ soDaEmpresa: T, limite: 20 })).toBeGreaterThanOrEqual(1);
    expect((await q(`select pre_resumo from candidato where id = $1`, [id]))[0].pre_resumo).toBe('Lia quer o intermitente, à noite.');
    const meu = pedidos.find((p) => /Lia/.test(p.messages[0].content))!;
    expect(meu.messages[0].content).toMatch(/Função: Atendimento \(salão\)/);
    expect(meu.messages[0].content).not.toMatch(new RegExp(`${chaveTelefone(de)}|Bairro Secreto|coluna|cadeira`));
    const antes = pedidos.length;
    expect(await resumo.rodada({ soDaEmpresa: T, limite: 20 })).toBe(0);
    expect(pedidos.length).toBe(antes);
  });

  it('os avisos do Mister: a pré-entrevista concluída, o pedido de pessoa e o turno em aberto — sem telefone, das 8h à meia-noite', async () => {
    const avisos = new AvisosDoTeste(db, {} as any, {} as any, {} as any);
    const so = (col: string) => sql`and ${sql.raw(col)} in (${sql`${T}::uuid`})`;
    const DIA = new Date('2026-12-18T15:00:00Z'); // 12h na loja
    const MADRUGADA = new Date('2026-12-19T06:00:00Z'); // 3h na loja

    const concluida = novoTelefone();
    const cid = await fichaPronta(concluida, 'novo', {
      nome: 'Nina Costa',
      funcoes: ['atendimento'],
      tipo_vaga: 'tanto',
      turno: 'noite',
      dias: ['sab', 'dom'],
      experiencia: 'primeiro',
      maior_de_18: true,
      volta_noite: 'nao_tem',
      ctps_digital: 'nao_tem',
      conta_banco: true,
      bairro: 'Bairro Secreto',
      pre_concluida_em: new Date(),
    });
    const pede = novoTelefone();
    const pid = await fichaPronta(pede, 'pre_entrevista', { nome: 'Otávio Reis', funcoes: ['cozinha'], pessoa_pedida_em: new Date(), pessoa_pedida_motivo: 'pre_entrevista' });
    await q(`insert into candidato_evento (candidato_id, tenant_id, tipo, para, texto) values ($1, $2, 'pessoa', 'fora_do_horario', 'x')`, [pid, T]);
    // O que NÃO avisa: a ficha que a gerente já abriu, a concluída há mais de 24 h, o pedido já respondido e o de mais de 72 h.
    const fora = [
      await fichaPronta(novoTelefone(), 'analise', { pre_concluida_em: new Date() }),
      await fichaPronta(novoTelefone(), 'novo', { pre_concluida_em: new Date(Date.now() - 25 * 3600_000) }),
      await fichaPronta(novoTelefone(), 'novo', { pessoa_pedida_em: new Date(), pessoa_respondida_em: new Date() }),
      await fichaPronta(novoTelefone(), 'novo', { pessoa_pedida_em: new Date(Date.now() - 73 * 3600_000) }),
    ];
    // O turno em aberto (a faixa da Escala).
    const [{ id: setor }] = await q(`insert into setor (tenant_id, unidade_id, nome) values ($1, $2, 'Cozinha') returning id`, [T, lojaA]);
    const [{ id: funcao }] = await q(`insert into funcao (tenant_id, nome) values ($1, 'Auxiliar de cozinha') returning id`, [T]);
    const [{ id: etiqueta }] = await q(`insert into etiqueta (tenant_id, unidade_id, setor_id, funcao_id, sigla) values ($1, $2, $3, $4, 'AUX') returning id`, [T, lojaA, setor, funcao]);
    const [{ id: turno }] = await q(
      `insert into turno (tenant_id, unidade_id, nome, hora_inicio, hora_fim) values ($1, $2, 'Dia', '10:00', '19:00') returning id`,
      [T, lojaA],
    );
    const [{ id: aberto }] = await q(
      `insert into turno_em_aberto (tenant_id, unidade_id, etiqueta_id, turno_id, dias, aberto_desde, semanas, visto_em)
       values ($1, $2, $3, $4, array['ter','qua','qui','sex','sab'], current_date - 28, 4, current_date) returning id::text as id`,
      [T, lojaA, etiqueta, turno],
    );

    // As fichas dos outros cenários (na mesma empresa) também avisam: cada conferência olha as fichas DESTE cenário.
    const daFicha = (lista: Situacao[], tipo: string, id: string) => lista.filter((s) => s.tipo === tipo && s.chave.includes(`:${id}:`));
    const deDia = await avisos.ler(so, DIA);
    const pre = daFicha(deDia, 'pre_entrevista_concluida', cid);
    expect(pre).toHaveLength(1);
    expect(pre[0]).toMatchObject({ tenantId: T, unidadeId: lojaA, titulo: 'Pré-entrevista concluída · loja Loja A' });
    expect(pre[0].chave.startsWith(`pre:${cid}:`)).toBe(true);
    expect(pre[0].detalhe).toBe(
      'Nina Costa · Atendimento (salão)\nQuer: intermitente ou vaga fixa, à noite, no fim de semana. Ainda não trabalhou na função.\n' +
        '⚠️ Pendências: sem ônibus na volta do turno da noite; falta a Carteira de Trabalho Digital.\nA ficha está em Pessoas › Candidatos.',
    );
    const pessoa = daFicha(deDia, 'candidato_quer_pessoa', pid);
    expect(pessoa).toHaveLength(1);
    expect(pessoa[0]).toMatchObject({ titulo: 'Fora do horário: um candidato pediu para falar com uma pessoa · loja Loja A' });
    expect(pessoa[0].chave.startsWith(`pessoa:${pid}:`)).toBe(true);
    expect(pessoa[0].detalhe.split('\n')[0]).toBe('Otávio Reis · Auxiliar de cozinha');
    // Só a concluída que ainda está "Nova" e há menos de 24 h; só o pedido sem resposta e de menos de 72 h.
    for (const id of fora) expect(deDia.filter((s) => s.chave.includes(`:${id}:`))).toEqual([]);
    const turnoAviso = deDia.filter((s) => s.tipo === 'turno_em_aberto_repete');
    expect(turnoAviso).toEqual([
      expect.objectContaining({
        chave: `turno:${aberto}`,
        titulo: 'Turno em aberto há 4 semanas · loja Loja A',
        detalhe: 'Auxiliar de cozinha, de ter. a sáb., das 10h às 19h. Dá para abrir uma vaga CLT pela Escala.',
      }),
    ]);
    // Nunca o telefone, o bairro ou o protocolo.
    const tudo = JSON.stringify(deDia);
    for (const segredo of [chaveTelefone(concluida), chaveTelefone(pede), 'Bairro Secreto']) expect(tudo).not.toContain(segredo);

    // De madrugada não abre aviso novo; o que já está aberto continua.
    expect(await avisos.ler(so, MADRUGADA)).toEqual([]);
    avisos.abertos = new Set([`${T}|${pre[0].chave}`, `${T}|turno:${aberto}`]);
    expect((await avisos.ler(so, MADRUGADA)).map((s) => s.tipo).sort()).toEqual(['pre_entrevista_concluida', 'turno_em_aberto_repete']);

    // A ficha que a gerente abriu, o pedido respondido e o turno resolvido: somem (o aviso fecha calado).
    await q(`update candidato set situacao = 'analise' where id = $1`, [cid]);
    await q(`update candidato set pessoa_respondida_em = now() where id = $1`, [pid]);
    await q(`update turno_em_aberto set situacao = 'resolvido' where id = $1`, [aberto]);
    const depois = await avisos.ler(so, DIA);
    expect(depois.filter((s) => s.chave.includes(`:${cid}:`) || s.chave.includes(`:${pid}:`) || s.chave === `turno:${aberto}`)).toEqual([]);
    // Outra empresa: nada daqui.
    const so2 = (col: string) => sql`and ${sql.raw(col)} in (${sql`${T2}::uuid`})`;
    expect(await avisos.ler(so2, DIA)).toEqual([]);
  });
});

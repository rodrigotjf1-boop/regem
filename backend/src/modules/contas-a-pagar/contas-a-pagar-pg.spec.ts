import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import type { BoletoLido } from '../../common/boleto';
import { uuidDeChave } from '../../common/id-deterministico';
import { juntarNaGravacao } from '../../common/juntar-na-gravacao';
import {
  boletoDeTeste, cnpjDeTeste, codigo, DIA, emDias, lerMigration, montarContas, PIN, PIN_DO_GERENTE, PIN_ERRADO, URL_PG, type ContasDeTeste, type EmpresaDeTeste,
} from './contas-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CONTAS A PAGAR: CONFERIR QUEM RECEBE E SEGURAR (fase C1) — a cadeia inteira contra o Postgres: a cobrança chega, é comparada com como cada
// um recebe de verdade, e só então vira conta a pagar. O PORTÃO 4 da AG8 está aqui: o boleto com quem recebe trocado é barrado; o CNPJ
// certo com um banco novo é barrado; o "sim" de uma conta não libera a próxima; dois toques juntos não dão duas baixas; outra loja e
// outra empresa não veem; o PIN errado conta a tentativa e não grava. Sem TEST_PG_URL fica pulada. Dados inventados.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('⚠️  TEST_PG_URL ausente — contas-a-pagar-pg.spec PULADO');
jest.setTimeout(180_000);

/** Um telefone que não existe (não há DDD 00). */
const FONE = '(00) 3000-0001';
const TABELAS = ['conta_pagar', 'conta_pagar_ajuste', 'conta_pagar_baixa', 'conta_pagar_evento', 'conta_pagar_pin', 'conta_todo_mes', 'fornecedor_recebe', 'fornecedor_recebe_historico', 'quem_cobra'];

/** O que a gaveta "Lançar conta" manda quando a pessoa digita a linha do boleto. */
const doBoleto = (x: BoletoLido) => ({ valor: (x.valorCentavos as number) / 100, vencimento: x.vencimento as string, linhaDigitavel: x.linhaDigitavel });
const tipos = (conta: any): string[] => conta.motivos.map((m: any) => m.tipo);
/** Como o pedido terminou: a situação da conta, ou o código da recusa. */
const fim = (p: Promise<any>): Promise<string> => p.then((r) => String(r?.situacao ?? 'ok'), (x) => String(x?.response?.code ?? x));

descrever('Contas a pagar — conferir quem recebe antes de lançar (Postgres)', () => {
  let b: ContasDeTeste;
  beforeAll(async () => {
    b = montarContas('contas');
    await b.subir();
  });
  afterAll(() => b?.descer());
  beforeEach(() => {
    delete process.env.EDGE_MODE;
    process.env.CONTAS_CONFERIDAS = '1';
  });

  /** A foto do boleto, como o Mister a deixa depois de ler. */
  const foto = async (e: EmpresaDeTeste, o: { nome: string | null; cnpj?: string | null; boleto: BoletoLido; lojaId?: string }) => {
    const documento = await b.documento(e, { beneficiario: o.nome, cnpj: o.cnpj, boleto: o.boleto, lojaId: o.lojaId });
    const resposta = await b.peloMister.conferirODocumento(e.paulo, documento, randomUUID());
    return { documento, resposta, conta: await b.contaDoDocumento(documento) };
  };
  /** Uma cobrança de quem ainda não está no cadastro: espera o "sim" de alguém. */
  const aConferir = async (e: EmpresaDeTeste, o: { centavos: number; lojaId?: string; vencimento?: string } = { centavos: 12_300 }) => {
    const r = await foto(e, { nome: 'Gelo Norte Ltda', cnpj: cnpjDeTeste(50), boleto: boletoDeTeste({ centavos: o.centavos, vencimento: o.vencimento ?? emDias(4) }), lojaId: o.lojaId });
    expect(r.resposta.como).toBe('conferir');
    return { documento: r.documento, id: String(r.conta.id) };
  };
  /** Uma conta digitada, sem código, que já entrou nas contas. */
  const nasContas = async (e: EmpresaDeTeste, o: { centavos: number; vencimento?: string; descricao?: string; loja?: string }) => {
    const r = await b.lancar(e.paulo, null, { lojaId: o.loja ?? e.centro, valor: o.centavos / 100, vencimento: o.vencimento ?? emDias(2), descricao: o.descricao ?? 'Conserto da coifa', categoria: 'outra' });
    expect(r.tituloId).toBeTruthy();
    return { id: r.id, tituloId: r.tituloId as string, versao: await b.versao(e.paulo, r.id) };
  };
  const daConta = async (e: EmpresaDeTeste, tituloId: string) => (await b.caixa(e.t)).filter((l) => l.titulo_id === tituloId);

  // ── a migration e a chave ──

  it('613: só da nuvem, sem drop, aplicada duas vezes sem mudar as linhas da DMS, com a trava de linha nas nove tabelas', async () => {
    const texto = lerMigration('613_contas_a_pagar_conferencia.sql');
    expect(texto.startsWith('-- @cloud-only')).toBe(true);
    expect(texto.replace(/--.*$/gm, '')).not.toMatch(/\bdrop\b/i);
    const daDms = async () => (await b.q(`select * from quem_cobra where tenant_id is null`)).sort((x, y) => (x.chave < y.chave ? -1 : 1));
    const antes = await daDms();
    expect(antes.map((l) => l.chave)).toEqual(['ecad', 'sao-paulo-tfa', 'sao-paulo-tfe', 'vigilancia-rio']);
    // Cada linha da DMS diz de onde saiu e em que dia foi lida.
    for (const l of antes) {
      expect(l.conferida_em).toBeTruthy();
      expect(l.fontes.length).toBeGreaterThan(0);
      for (const f of l.fontes) expect(f.url).toMatch(/^https:\/\//);
    }
    await b.aplicar(['613_contas_a_pagar_conferencia.sql']);
    expect(await daDms()).toEqual(antes);
    const comTrava = await b.q(`select relname from pg_class where relnamespace = $1::regnamespace and relkind = 'r' and relrowsecurity and relname = any($2)`, [b.SCHEMA, TABELAS]);
    expect(comTrava.map((l) => l.relname).sort()).toEqual(TABELAS);
  });

  it.each([
    ['sem a variável (o padrão)', () => { delete process.env.CONTAS_CONFERIDAS; }],
    ['com a variável em outro valor', () => { process.env.CONTAS_CONFERIDAS = 'true'; }],
    ['no servidor da loja', () => { process.env.EDGE_MODE = 'true'; }],
  ])('desligada %s: o Financeiro segue como hoje, nenhuma porta responde e nada se grava', async (_quando, desligar) => {
    const e = await b.novaEmpresa({ comecada: false });
    desligar();
    const id = randomUUID();
    const portas: Record<string, () => unknown> = {
      primeiro: () => b.leitura.primeiro(e.paulo, null), naoChegaram: () => b.leitura.naoChegaram(e.paulo, null), ver: () => b.leitura.ver(e.paulo, null, id),
      lancarAMao: () => b.contas.lancarAMao(e.paulo, null, {}), lancar: () => b.contas.lancar(e.paulo, null, id, {}), liberar: () => b.contas.liberar(e.paulo, null, id, {}),
      descartar: () => b.contas.descartar(e.paulo, null, id, {}), desfazerLancamento: () => b.contas.desfazerLancamento(e.paulo, null, id, {}),
      jaPaguei: () => b.contas.jaPaguei(e.paulo, null, id, {}), desfazerJaPaguei: () => b.contas.desfazerJaPaguei(e.paulo, null, id, {}),
      baixaPeloExtrato: () => b.contas.baixaPeloExtrato(e.paulo, null, id, {}), baixaComPin: () => b.contas.baixaComPin(e.paulo, null, id, {}),
      desfazerBaixa: () => b.contas.desfazerBaixa(e.paulo, null, id, {}), abrirFoto: () => b.contas.abrirFoto(e.paulo, null, id, {}), pagina: () => b.contas.pagina(e.paulo),
      comoRecebe: () => b.recebe.ver(e.paulo, id), mudarComoRecebe: () => b.recebe.mudar(e.paulo, id, {}), mudarContato: () => b.recebe.mudarContato(e.paulo, id, {}),
      quemCobra: () => b.quemCobra.listar(e.paulo), incluirQuemCobra: () => b.quemCobra.incluir(e.paulo, {}), mudarQuemCobra: () => b.quemCobra.mudar(e.paulo, id, {}),
      deTodoMes: () => b.deTodoMes.listar(e.paulo, null), incluirDeTodoMes: () => b.deTodoMes.incluir(e.paulo, null, {}), naoVemMais: () => b.deTodoMes.naoVemMais(e.paulo, null, id),
    };
    const respostas: Record<string, string> = {};
    for (const [nome, porta] of Object.entries(portas)) respostas[nome] = await fim(Promise.resolve().then(porta));
    expect(respostas).toEqual(Object.fromEntries(Object.keys(portas).map((nome) => [nome, 'CONTAS_DESLIGADAS'])));
    // A tela pergunta por aqui se está ligada, para saber qual mostrar.
    expect(await b.leitura.listar(e.paulo, null, {})).toEqual({ ligada: false });

    const t: any = await b.financeiro.criar(e.t, e.paulo.colaboradorId, 'presidente', { tipo: 'pagar', descricao: 'Compra de sempre', valor: 80, vencimento: emDias(3) } as any, e.centro);
    await b.financeiro.pagar(e.t, e.paulo.colaboradorId, 'presidente', t.id, { valor: 80 } as any, e.centro);
    expect(await b.titulos(e.t)).toEqual([expect.objectContaining({ id: t.id, status: 'pago', valor: '80.00', origem: 'manual' })]);
    expect((await b.q(`select (select count(*) from conta_pagar where tenant_id = $1)::int + (select count(*) from conta_pagar_pin where tenant_id = $1)::int as n`, [e.t]))[0].n).toBe(0);
  });

  // ── o portão 4 ──

  describe('portão 4 da AG8', () => {
    it('o boleto com quem recebe trocado é barrado: nada é lançado, nem com o PIN certo', async () => {
      const e = await b.novaEmpresa();
      const f = await b.fornecedor(e, { nome: 'Frigorífico Sul', cnpj: cnpjDeTeste(1), telefone: FONE });
      await b.pagou(e, f, { centavos: 64_000 });
      const { resposta, conta, documento } = await foto(e, { nome: 'Frigorífico Sul Ltda', cnpj: cnpjDeTeste(2), boleto: boletoDeTeste({ centavos: 64_000, vencimento: emDias(4) }) });

      expect(resposta).toMatchObject({ como: 'segurada', tituloId: null });
      expect(resposta.texto).toContain('Quem recebe é outro CNPJ');
      // Por onde confirmar: o telefone do cadastro, nunca o da cobrança.
      expect(resposta.texto).toContain(FONE);
      expect(conta).toMatchObject({ situacao: 'segurada', titulo_id: null, fornecedor_id: f });
      expect(tipos(conta)).toEqual(['cnpj_diferente']);
      expect(await b.titulos(e.t)).toHaveLength(1);

      const vista = await b.leitura.ver(e.paulo, null, conta.id);
      expect(vista).toMatchObject({ situacao: 'segurada', acoes: ['descartar', 'liberar'], liberar: { telefone: FONE, temCadastro: true } });
      expect(vista.porQueSegurei).toHaveLength(1);
      expect(await fim(b.contas.lancar(e.paulo, null, conta.id, { categoria: 'fornecedor', versao: vista.versao, pin: PIN }))).toBe('CONTA_MUDOU');
      // Fora de "O que paga primeiro", e a foto repetida não a solta.
      expect((await b.leitura.primeiro(e.paulo, null)).contas).toEqual([]);
      expect((await b.peloMister.conferirODocumento(e.paulo, documento, randomUUID())).texto).toContain('já estava segurada');
      expect(await b.titulos(e.t)).toHaveLength(1);
    });

    it('o CNPJ certo com um banco que ele nunca usou é barrado, na foto e digitado; o do banco de sempre passa', async () => {
      const e = await b.novaEmpresa();
      const cnpj = cnpjDeTeste(3);
      const f = await b.fornecedor(e, { nome: 'Frigorífico Sul', cnpj, telefone: FONE });
      await b.pagou(e, f, { banco: '001', centavos: 64_000 });

      const daFoto = await foto(e, { nome: 'Frigorífico Sul', cnpj, boleto: boletoDeTeste({ banco: '341', centavos: 64_000, vencimento: emDias(4) }) });
      expect(daFoto.resposta.como).toBe('segurada');
      expect(tipos(daFoto.conta)).toEqual(['banco_nunca_usado']);
      const digitada = await b.lancar(e.paulo, null, { fornecedorId: f, lojaId: e.centro, ...doBoleto(boletoDeTeste({ banco: '341', centavos: 63_000, vencimento: emDias(6) })) });
      expect(digitada).toMatchObject({ situacao: 'segurada', tituloId: null, motivos: ['O banco 341 nunca apareceu no boleto pago de Frigorífico Sul, que veio do 001.'] });
      expect(await b.titulos(e.t)).toHaveLength(1);

      // A mesma empresa, o mesmo CNPJ e o banco de sempre: a foto do presidente entra sozinha (D-AG-62).
      const deSempre = await foto(e, { nome: 'Frigorífico Sul', cnpj, boleto: boletoDeTeste({ banco: '001', centavos: 65_000, vencimento: emDias(4) }) });
      expect(deSempre.resposta).toMatchObject({ como: 'lancada', valorCentavos: 65_000, dele: true });
      expect(await b.titulos(e.t)).toHaveLength(2);
    });

    it('o "sim" de uma conta não libera a próxima: nem o banco nem a média aprendem com ele', async () => {
      const e = await b.novaEmpresa();
      const f = await b.fornecedor(e, { nome: 'Frios Oeste', cnpj: cnpjDeTeste(4), telefone: FONE });
      await b.pagou(e, f, { banco: '001', centavos: 10_000, vezes: 3 });
      const chega = (boleto: BoletoLido) => b.lancar(e.paulo, null, { fornecedorId: f, lojaId: e.centro, ...doBoleto(boleto) });
      const liberarEPagar = async (boleto: BoletoLido) => {
        const { id } = await chega(boleto);
        const r = await b.contas.liberar(e.paulo, null, id, { liguei: true, motivo: 'Liguei, e ele confirmou o boleto novo.', versao: await b.versao(e.paulo, id), pin: PIN });
        expect(r.tituloId).toBeTruthy();
        await b.contas.baixaComPin(e.paulo, null, id, { chave: `baixa-${randomUUID()}`, pagoEm: DIA, versao: await b.versao(e.paulo, id), pin: PIN });
        // Quem liberou, por quê e para que número ligou: o do cadastro.
        expect(await b.conta(id)).toMatchObject({ situacao: 'lancada', liberada_por: e.paulo.colaboradorId, liberada_liguei: FONE, liberada_motivo: 'Liguei, e ele confirmou o boleto novo.' });
      };

      await liberarEPagar(boletoDeTeste({ banco: '341', centavos: 10_000, vencimento: emDias(3) }));
      expect((await b.quemRecebe.bancosUsados(b.db, e.t, f)).usados).toEqual(['001']);
      expect(await chega(boletoDeTeste({ banco: '341', centavos: 10_000, vencimento: emDias(3) }))).toMatchObject({ situacao: 'segurada', tituloId: null });

      // A média continua R$ 100,00: a conta de R$ 500,00 liberada não faz a de R$ 250,00 parecer normal.
      await liberarEPagar(boletoDeTeste({ banco: '001', centavos: 50_000, vencimento: emDias(3) }));
      const alta = await chega(boletoDeTeste({ banco: '001', centavos: 25_000, vencimento: emDias(3) }));
      expect(alta).toMatchObject({ situacao: 'segurada', tituloId: null });
      expect(tipos(await b.conta(alta.id))).toEqual(['valor_acima']);
      expect(await chega(boletoDeTeste({ banco: '001', centavos: 19_900, vencimento: emDias(3) }))).toMatchObject({ situacao: 'vencelogo', tituloId: expect.any(String) });
    });

    it('dois toques juntos não dão duas baixas: com o PIN, pelo extrato, e um de cada', async () => {
      const e = await b.novaEmpresa();
      const segura = `select 1 from titulo_financeiro where id = $1 for update`;
      const comPin = (c: { id: string; versao: string }, chave: string) => () => b.contas.baixaComPin(e.paulo, null, c.id, { chave, pagoEm: DIA, versao: c.versao, pin: PIN });
      const peloExtrato = (c: { id: string; versao: string }, linhaId: string) => () => b.contas.baixaPeloExtrato(e.paulo, null, c.id, { linhaId, versao: c.versao });
      const como = (r: PromiseSettledResult<any>[]) => r.map((x) => (x.status === 'fulfilled' ? (x.value.repetido ? 'repetido' : 'feita') : x.reason?.response?.code)).sort();

      // O mesmo toque, duas vezes: os dois respondem, e um diz que é repetição.
      const um = await nasContas(e, { centavos: 10_000 });
      expect(como(await b.juntos(segura, [um.tituloId], [comPin(um, 'mesmo-toque'), comPin(um, 'mesmo-toque')]))).toEqual(['feita', 'repetido']);
      expect(await daConta(e, um.tituloId)).toHaveLength(1);
      // Dois diálogos abertos: o segundo vê que a conta mudou.
      const dois = await nasContas(e, { centavos: 11_000 });
      expect(como(await b.juntos(segura, [dois.tituloId], [comPin(dois, 'dialogo-um'), comPin(dois, 'dialogo-dois')]))).toEqual(['CONTA_MUDOU', 'feita']);
      expect(await daConta(e, dois.tituloId)).toHaveLength(1);
      // A mesma linha do extrato, duas vezes.
      const tres = await nasContas(e, { centavos: 12_000 });
      const [linhaTres] = await b.extrato(e, e.centro, [{ centavos: 12_000, data: DIA, descricao: 'PIX ENVIADO CONSERTO' }]);
      expect(como(await b.juntos(segura, [tres.tituloId], [peloExtrato(tres, linhaTres), peloExtrato(tres, linhaTres)]))).toEqual(['feita', 'repetido']);
      expect(await daConta(e, tres.tituloId)).toHaveLength(1);
      // Um pelo extrato e um com o PIN.
      const quatro = await nasContas(e, { centavos: 13_000 });
      const [linhaQuatro] = await b.extrato(e, e.centro, [{ centavos: 13_000, data: DIA, descricao: 'PIX ENVIADO CONSERTO' }]);
      expect(como(await b.juntos(segura, [quatro.tituloId], [comPin(quatro, 'um-de-cada'), peloExtrato(quatro, linhaQuatro)]))).toEqual(['CONTA_MUDOU', 'feita']);
      expect(await daConta(e, quatro.tituloId)).toHaveLength(1);
      expect((await b.baixas(quatro.id)).filter((x) => x.situacao === 'feita')).toHaveLength(1);
      // A linha que já fechou uma conta não fecha outra do mesmo valor.
      const cinco = await nasContas(e, { centavos: 12_000 });
      expect((await b.leitura.ver(e.paulo, null, cinco.id)).pagamento.achado).toBeNull();
      expect(await fim(peloExtrato(cinco, linhaTres)())).toBe('LINHA_NAO_SERVE');
      expect(await daConta(e, cinco.tituloId)).toHaveLength(0);
    });

    it('outra empresa e outra loja não veem a conta, não mexem nela e não gastam PIN', async () => {
      const [e, outra] = [await b.novaEmpresa(), await b.novaEmpresa()];
      const boleto = boletoDeTeste({ centavos: 45_000, vencimento: emDias(4) });
      const esperando = await foto(e, { nome: 'Gelo Norte', cnpj: cnpjDeTeste(5), boleto });
      const lancada = await nasContas(e, { centavos: 22_000 });
      const pessoas: [string, AuthUser, string | null, string][] = [['outra empresa', outra.paulo, null, PIN], ['outra loja', e.greta, e.praia, PIN_DO_GERENTE]];
      for (const [quem, u, unidade, pin] of pessoas)
        for (const id of [esperando.conta.id, lancada.id, lancada.tituloId]) {
          const respostas = {
            ver: await fim(b.leitura.ver(u, unidade, id)),
            lancar: await fim(b.contas.lancar(u, unidade, id, { categoria: 'fornecedor', versao: lancada.versao, pin })),
            foto: await fim(b.contas.abrirFoto(u, unidade, id, {})),
          };
          expect({ quem, ...respostas }).toEqual({ quem, ver: 'CONTA_NAO_ENCONTRADA', lancar: 'CONTA_NAO_ENCONTRADA', foto: 'CONTA_NAO_ENCONTRADA' });
        }
      for (const escrita of [
        b.contas.baixaComPin(outra.paulo, null, lancada.tituloId, { chave: 'de-outra-empresa', pagoEm: DIA, versao: lancada.versao, pin: PIN }),
        b.contas.jaPaguei(outra.paulo, null, lancada.id, { versao: lancada.versao }),
        b.contas.descartar(outra.paulo, null, esperando.conta.id, { motivo: 'golpe', versao: lancada.versao }),
        b.contas.desfazerLancamento(outra.paulo, null, lancada.id, { versao: lancada.versao }),
      ])
        expect(await fim(escrita)).toBe('CONTA_NAO_ENCONTRADA');
      expect(await b.leitura.listar(outra.paulo, null, {})).toMatchObject({ ligada: true, total: 0, itens: [] });
      expect(await b.leitura.listar(e.greta, e.praia, {})).toMatchObject({ ligada: true, total: 0, itens: [], lojas: [{ id: e.praia, nome: 'Praia' }] });
      expect(await b.q(`select 1 from conta_pagar_pin where tenant_id = $1 or colaborador_id = $2`, [outra.t, e.greta.colaboradorId])).toHaveLength(0);

      // Pelo Mister de outra empresa: nem confere, nem anota.
      expect((await b.peloMister.conferirODocumento(outra.paulo, esperando.documento, randomUUID())).como).toBe('respondido');
      expect(await b.peloMister.jaPaguei(outra.paulo, lancada.tituloId)).toMatchObject({ esperando: false });
      expect(await b.baixas(lancada.id)).toHaveLength(0);

      // O mesmo boleto na outra loja: a gerente sabe que ele já chegou, e não de quem nem onde. Em outra empresa, é outra conta.
      const recusa: any = await b.lancar(e.greta, e.praia, doBoleto(boleto)).catch((x) => x.response);
      expect(recusa).toEqual({ message: 'Esta cobrança já está nas contas a pagar.', code: 'CONTA_JA_CHEGOU' });
      expect(await b.lancar(e.paulo, null, { lojaId: e.centro, ...doBoleto(boleto) }).catch((x) => x.response)).toMatchObject({ code: 'CONTA_JA_CHEGOU', details: { id: esperando.conta.id } });
      expect((await b.lancar(outra.paulo, null, { lojaId: outra.centro, ...doBoleto(boleto) })).tituloId).toBeTruthy();
      expect(await b.titulos(e.t)).toHaveLength(1);
    });

    it('o PIN errado conta a tentativa e não grava; depois do quinto, nem o certo entra', async () => {
      const e = await b.novaEmpresa();
      const { id } = await aConferir(e);
      const versao = await b.versao(e.paulo, id);
      const tentar = (u: AuthUser, pin: string) => b.contas.lancar(u, null, id, { categoria: 'fornecedor', versao, pin }).then((r) => r.situacao as string, (x) => `${x.response?.code} · ${x.message}`);
      const respostas: string[] = [];
      for (let i = 0; i < 5; i++) respostas.push(await tentar(e.paulo, PIN_ERRADO));
      expect(respostas).toEqual([
        'PIN_ERRADO · PIN incorreto. Restam 4 tentativas.', 'PIN_ERRADO · PIN incorreto. Restam 3 tentativas.', 'PIN_ERRADO · PIN incorreto. Restam 2 tentativas.',
        'PIN_ERRADO · PIN incorreto. Resta 1 tentativa.', 'PIN_BLOQUEADO · O PIN foi errado 5 vezes aqui. Tente de novo amanhã.',
      ]);
      expect(await tentar(e.paulo, PIN)).toMatch(/^PIN_BLOQUEADO/);
      expect(await b.titulos(e.t)).toHaveLength(0);
      expect(await b.conta(id)).toMatchObject({ situacao: 'conferir', titulo_id: null });
      expect(b.auditados.filter((a) => a.tenantId === e.t && a.acao === 'conta_pagar_pin_errado').map((a) => a.detalhe)).toEqual([4, 3, 2, 1, 0].map((restam) => ({ em: 'conta', restam })));
      // O PIN nunca fica escrito em lugar nenhum.
      const tudo = JSON.stringify([await b.q(`select detalhe from audit_log where tenant_id = $1`, [e.t]), await b.q(`select alvo, erros from conta_pagar_pin where tenant_id = $1`, [e.t]), await b.q(`select detalhe from conta_pagar_evento where tenant_id = $1`, [e.t])]);
      expect(tudo).not.toContain(PIN_ERRADO);
      // Quem ainda não criou o PIN não gasta tentativa, e o teto é de cada pessoa.
      for (let i = 0; i < 6; i++) expect(await tentar(e.pia, PIN)).toMatch(/^SEM_PIN/);
      expect(await tentar(e.pedro, PIN)).toBe('vencelogo');
    });

    it('dez palpites juntos não passam do quinto', async () => {
      const e = await b.novaEmpresa();
      const { id } = await aConferir(e);
      const versao = await b.versao(e.paulo, id);
      const soltar = juntarNaGravacao(b.pool, 'conta_pagar_pin', 10, 5000, /^\s*insert\s+into\s+conta_pagar_pin/i);
      let respostas: string[];
      try {
        respostas = await Promise.all(Array.from({ length: 10 }, () => fim(b.contas.lancar(e.paulo, null, id, { categoria: 'fornecedor', versao, pin: PIN_ERRADO }))));
      } finally {
        soltar();
      }
      expect(respostas.filter((r) => r === 'PIN_ERRADO')).toHaveLength(4);
      expect(respostas.filter((r) => r === 'PIN_BLOQUEADO')).toHaveLength(6);
      expect((await b.q(`select erros from conta_pagar_pin where tenant_id = $1`, [e.t]))[0].erros).toBe(5);
      expect(b.auditados.filter((a) => a.tenantId === e.t && a.acao === 'conta_pagar_pin_errado')).toHaveLength(5);
    });
  });

  // ── a cadeia ──

  it('a cadeia inteira: a foto de quem é novo, o gerente lança com o PIN dele, "já paguei", o extrato fecha, e tudo se desfaz', async () => {
    const e = await b.novaEmpresa();
    const boleto = boletoDeTeste({ centavos: 64_000, vencimento: emDias(4) });
    const { documento, resposta, conta } = await foto(e, { nome: 'Gelo Norte Ltda', cnpj: cnpjDeTeste(40), boleto });
    expect(resposta).toMatchObject({ como: 'conferir', tituloId: null, valorCentavos: 64_000, dele: true });
    const id = String(conta.id);
    expect(await b.titulos(e.t)).toHaveLength(0);

    // O gerente do Centro vê a conta, sem o valor nem o código, e só pode lançar.
    const doGerente = await b.leitura.ver(e.gerson, e.centro, id);
    expect(doGerente).toMatchObject({ situacao: 'conferir', veValores: false, valorCentavos: null, acoes: ['lancar'], lancar: { cadastra: false, semValor: false }, liberar: null, deOndeVeio: { foto: null } });
    const textoDele = JSON.stringify([doGerente, await b.leitura.listar(e.gerson, e.centro, {}), await b.leitura.primeiro(e.gerson, e.centro)]);
    for (const escondido of ['640,00', boleto.linhaDigitavel, boleto.codigoDeBarras]) expect(textoDele).not.toContain(escondido);
    const lancada = await b.contas.lancar(e.gerson, e.centro, id, { categoria: 'fornecedor', versao: doGerente.versao, pin: PIN_DO_GERENTE });
    expect(lancada).toMatchObject({ ok: true, id, situacao: 'vencelogo', tituloId: expect.any(String) });
    const tituloId = lancada.tituloId as string;
    expect(await b.titulos(e.t)).toEqual([expect.objectContaining({ id: tituloId, status: 'aberto', valor: '640.00', vencimento: emDias(4), unidade_id: e.centro, origem: 'mister' })]);
    expect((await b.q(`select situacao, titulo_id::text as titulo from mister_documento where id = $1`, [documento]))[0]).toEqual({ situacao: 'lancado', titulo: tituloId });
    // O reenvio do mesmo toque não gasta o PIN nem lança de novo.
    expect(await b.contas.lancar(e.gerson, e.centro, id, { categoria: 'fornecedor', versao: doGerente.versao, pin: PIN_ERRADO })).toMatchObject({ repetido: true, tituloId });

    // Daqui em diante é do presidente.
    const versaoDele = await b.versao(e.gerson, id, e.centro);
    for (const escrita of [
      b.contas.jaPaguei(e.gerson, e.centro, id, { versao: versaoDele }), b.contas.desfazerLancamento(e.gerson, e.centro, id, { versao: versaoDele }), b.contas.descartar(e.gerson, e.centro, id, { motivo: 'golpe', versao: versaoDele }),
      b.contas.baixaComPin(e.gerson, e.centro, id, { chave: 'do-gerente', pagoEm: DIA, versao: versaoDele, pin: PIN_DO_GERENTE }), b.contas.desfazerBaixa(e.gerson, e.centro, id, { versao: versaoDele }),
      b.contas.baixaPeloExtrato(e.gerson, e.centro, id, { linhaId: randomUUID(), versao: versaoDele }), b.contas.liberar(e.gerson, e.centro, id, { liguei: true, motivo: 'Liguei e confirmou.', versao: versaoDele, pin: PIN_DO_GERENTE }),
    ])
      expect(await fim(escrita)).toBe('SO_PRESIDENTE');

    // "Já paguei" não é baixa: nada entra no livro.
    expect(await b.contas.jaPaguei(e.paulo, null, id, { versao: await b.versao(e.paulo, id) })).toMatchObject({ situacao: 'comprovante' });
    expect(await b.caixa(e.t)).toHaveLength(0);
    expect((await b.leitura.ver(e.paulo, null, id)).pagamento).toMatchObject({ achado: null, extratoAte: null, espera: expect.stringContaining('Não há extrato importado') });

    // O extrato chega: o pagamento é achado, e um toque fecha.
    const [linha] = await b.extrato(e, e.centro, [{ centavos: 64_000, data: DIA, descricao: 'PIX ENVIADO GELO NORTE' }]);
    expect((await b.leitura.listar(e.paulo, null, { situacao: 'comprovante' }) as any).itens).toEqual([expect.objectContaining({ id, chips: [{ tipo: 'extrato', nome: 'Achado no extrato' }] })]);
    const achada = await b.leitura.ver(e.paulo, null, id);
    expect(achada.pagamento.achado).toEqual({ linhaId: linha, descricao: 'PIX ENVIADO GELO NORTE', dia: DIA, valorCentavos: 64_000 });
    // A linha do banco é do presidente: o gerente não a recebe.
    expect(JSON.stringify(await b.leitura.ver(e.gerson, e.centro, id))).not.toContain('PIX ENVIADO');
    expect(await b.contas.baixaPeloExtrato(e.paulo, null, id, { linhaId: linha, versao: achada.versao })).toMatchObject({ situacao: 'paga', tituloId });
    expect(await b.caixa(e.t)).toEqual([{ titulo_id: tituloId, tipo: 'saida', forma: 'pix', centavos: 64_000, estorno: false }]);
    expect(await b.baixas(id)).toEqual([{ situacao: 'feita', prova: 'extrato', linha, centavos: 64_000, dia: DIA }]);
    expect((await b.titulos(e.t))[0].status).toBe('pago');

    // Desfeita a baixa, a mesma linha volta a servir.
    expect(await b.contas.desfazerBaixa(e.paulo, null, id, { versao: await b.versao(e.paulo, id) })).toMatchObject({ situacao: 'vencelogo' });
    expect((await b.titulos(e.t))[0].status).toBe('aberto');
    expect(await b.contas.baixaPeloExtrato(e.paulo, null, id, { linhaId: linha, versao: await b.versao(e.paulo, id) })).toMatchObject({ situacao: 'paga' });
    // Com baixa, o lançamento não se desfaz: a baixa sai antes.
    expect(await fim(b.contas.desfazerLancamento(e.paulo, null, id, { versao: await b.versao(e.paulo, id) }))).toBe('CONTA_MUDOU');
    await b.contas.desfazerBaixa(e.paulo, null, id, { versao: await b.versao(e.paulo, id) });
    expect(await b.contas.desfazerLancamento(e.paulo, null, id, { versao: await b.versao(e.paulo, id) })).toMatchObject({ situacao: 'desfeita' });
    expect((await b.titulos(e.t))[0].status).toBe('cancelado');
    expect((await b.q(`select situacao from mister_documento where id = $1`, [documento]))[0].situacao).toBe('desfeito');
    expect((await b.caixa(e.t)).reduce((s, l) => s + (l.estorno ? -l.centavos : l.centavos), 0)).toBe(0);
    expect(await fim(b.leitura.ver(e.paulo, null, id))).toBe('CONTA_FORA');

    expect(await b.trilha(id)).toEqual(['chegou', 'conferida', 'lancada', 'ja_paguei', 'baixa_extrato', 'desfez_baixa', 'baixa_extrato', 'desfez_baixa', 'desfeita']);
    const auditadas = b.auditados.filter((a) => a.tenantId === e.t && String(a.acao).startsWith('conta_pagar_'));
    expect(auditadas.map((a) => a.acao)).toEqual(['lancada', 'ja_paguei', 'baixa_extrato', 'desfez_baixa', 'baixa_extrato', 'desfez_baixa', 'desfeita'].map((a) => `conta_pagar_${a}`));
    expect(auditadas[0]).toMatchObject({ atorId: e.gerson.colaboradorId, atorPerfil: 'gerente', entidadeId: id });
  });

  it('o presidente cadastra o fornecedor junto do lançamento; o gerente, só com a permissão de cadastros', async () => {
    const e = await b.novaEmpresa();
    const cnpj = cnpjDeTeste(50);
    const { id } = await aConferir(e, { centavos: 12_300 });
    const versao = await b.versao(e.gerson, id, e.centro);
    const corpo = { categoria: 'fornecedor', cadastrarFornecedor: true, versao };
    // A gaveta oferece "Cadastrar e lançar" pela mesma régua da gravação: quem não mexe nos cadastros só vê "Lançar".
    const oferece = async (u: AuthUser, loja: string | null) => (await b.leitura.ver(u, loja, id)).lancar;
    expect(await oferece(e.gerson, e.centro)).toEqual({ cadastra: false, semValor: false });
    expect(await oferece({ ...e.gerson, permissoes: { cadastros: { ver: true } } } as unknown as AuthUser, e.centro)).toEqual({ cadastra: true, semValor: false });
    expect(await oferece(e.paulo, null)).toEqual({ cadastra: true, semValor: false });
    expect(await fim(b.contas.lancar(e.gerson, e.centro, id, { ...corpo, pin: PIN_DO_GERENTE }))).toBe('SEM_CADASTROS');
    expect(await b.contas.lancar(e.paulo, null, id, { ...corpo, pin: PIN })).toMatchObject({ situacao: 'vencelogo' });
    const [f] = await b.q(`select id::text as id, nome, regexp_replace(cnpj, '\\D', '', 'g') as cnpj from fornecedor where tenant_id = $1`, [e.t]);
    expect(f).toMatchObject({ nome: 'Gelo Norte Ltda', cnpj });
    expect((await b.titulos(e.t))[0].fornecedor_id).toBe(f.id);
    // Agora ele é conhecido, mas o banco ainda não foi pago nenhuma vez: a próxima foto pede o PIN.
    const proxima = await foto(e, { nome: 'Gelo Norte Ltda', cnpj, boleto: boletoDeTeste({ centavos: 12_400, vencimento: emDias(9) }) });
    expect(proxima.resposta.como).toBe('conferir');
    expect(proxima.conta).toMatchObject({ fornecedor_id: f.id, porque: 'sem_historico' });
  });

  it('"Lançar" confere de novo na hora: o que deixou de bater no meio fica segurado, e nada é lançado', async () => {
    const e = await b.novaEmpresa();
    const cnpj = cnpjDeTeste(60);
    const f = await b.fornecedor(e, { nome: 'Frios Oeste', cnpj });
    const { resposta, conta } = await foto(e, { nome: 'Frios Oeste', cnpj, boleto: boletoDeTeste({ banco: '341', centavos: 30_000, vencimento: emDias(4) }) });
    expect(resposta.como).toBe('conferir');
    const versao = await b.versao(e.paulo, conta.id);
    await b.pagou(e, f, { banco: '001', centavos: 30_000 });
    expect(await b.contas.lancar(e.paulo, null, conta.id, { categoria: 'fornecedor', versao, pin: PIN }).catch((x) => x.response)).toMatchObject({
      code: 'CONTA_SEGURADA', details: { motivos: ['O banco 341 nunca apareceu no boleto pago de Frios Oeste, que veio do 001.'] },
    });
    expect(await b.conta(conta.id)).toMatchObject({ situacao: 'segurada', titulo_id: null });
    expect(await b.titulos(e.t)).toHaveLength(1);
    expect((await b.trilha(conta.id)).slice(-1)).toEqual(['segurada']);
  });

  it('liberar pede o motivo, a marca e o PIN; só o presidente; e a repetição não lança de novo', async () => {
    const e = await b.novaEmpresa();
    const f = await b.fornecedor(e, { nome: 'Frios Oeste', cnpj: cnpjDeTeste(61) });
    await b.pagou(e, f, { banco: '001', centavos: 30_000 });
    const { id } = await b.lancar(e.paulo, null, { fornecedorId: f, lojaId: e.centro, ...doBoleto(boletoDeTeste({ banco: '341', centavos: 30_000, vencimento: emDias(3) })) });
    const versao = await b.versao(e.paulo, id);
    const corpo = { liguei: true, motivo: 'Liguei no número de sempre e confirmou.', versao, pin: PIN };
    expect(await fim(b.contas.liberar(e.gerson, e.centro, id, { ...corpo, pin: PIN_DO_GERENTE }))).toBe('SO_PRESIDENTE');
    for (const falta of [{ liguei: false }, { motivo: 'curto' }, { motivo: '     ok     ' }, { pin: undefined }, { aMais: 1 }]) expect(await fim(b.contas.liberar(e.paulo, null, id, { ...corpo, ...falta }))).toBe('CORPO_INVALIDO');
    expect(await fim(b.contas.liberar(e.paulo, null, id, { ...corpo, versao: '1.1' }))).toBe('CONTA_MUDOU');
    expect(await fim(b.contas.liberar(e.paulo, null, id, { ...corpo, pin: PIN_ERRADO }))).toBe('PIN_ERRADO');
    expect(await b.titulos(e.t)).toHaveLength(1);
    const feita = await b.contas.liberar(e.paulo, null, id, corpo);
    expect(feita).toMatchObject({ situacao: 'vencelogo', tituloId: expect.any(String) });
    expect(await b.contas.liberar(e.paulo, null, id, { ...corpo, pin: PIN_ERRADO })).toEqual({ ...feita, repetido: true });
    // Sem telefone no cadastro, o que ficou gravado é que conferiu pelo caminho oficial.
    expect((await b.conta(id)).liberada_liguei).toBe('caminho_oficial');
    expect(await b.titulos(e.t)).toHaveLength(2);
  });

  // ── o mesmo pedido outra vez (V149) ──

  it('a gaveta reenviada devolve a conta que já existe, sem gastar o PIN; com outro conteúdo, recusa', async () => {
    const e = await b.novaEmpresa();
    const corpo = { chave: `gaveta-${randomUUID()}`, lojaId: e.centro, valor: 99.9, vencimento: emDias(9), descricao: 'Conserto da coifa', categoria: 'outra' };
    const um = await b.lancar(e.paulo, null, corpo);
    expect(um).toMatchObject({ situacao: 'lancada', tituloId: expect.any(String) });
    expect(await b.lancar(e.paulo, null, { ...corpo, pin: PIN_ERRADO })).toEqual({ ...um, repetido: true });
    for (const outro of [{ valor: 100 }, { vencimento: emDias(10) }, { categoria: 'taxa' }, { descricao: 'Outra coisa' }, { lojaId: e.praia }, { recorrencia: 'mensal' }])
      expect(await fim(b.lancar(e.paulo, null, { ...corpo, ...outro }))).toBe('CONTA_JA_CADASTRADA');
    expect(await b.titulos(e.t)).toEqual([expect.objectContaining({ valor: '99.90', vencimento: emDias(9), origem: 'manual' })]);
    expect(await b.q(`select 1 from conta_pagar_pin where tenant_id = $1 and erros > 0`, [e.t])).toHaveLength(0);
  });

  it('dois envios juntos da mesma gaveta, e dois presidentes na mesma conta: uma conta só', async () => {
    const e = await b.novaEmpresa();
    const chave = `gaveta-${randomUUID()}`;
    const corpo = { chave, lojaId: e.centro, valor: 50, vencimento: emDias(9), descricao: 'Troca do vidro', categoria: 'outra' };
    const trava = `conta-a-mao|${uuidDeChave('conta-a-mao', e.t, chave)}`;
    const r = await b.juntos(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [trava], [() => b.lancar(e.paulo, null, corpo), () => b.lancar(e.paulo, null, corpo)]);
    expect(r.map((x: any) => (x.status === 'fulfilled' ? !!x.value.repetido : x.reason)).sort()).toEqual([false, true]);
    expect(await b.titulos(e.t)).toHaveLength(1);

    const { id } = await aConferir(e);
    const versao = await b.versao(e.paulo, id);
    const lancar = (u: AuthUser) => () => fim(b.contas.lancar(u, null, id, { categoria: 'fornecedor', versao, pin: PIN }));
    const dois = await b.juntos(`select 1 from ${b.SCHEMA}.conta_pagar where id = $1 for update`, [id], [lancar(e.paulo), lancar(e.pedro)]);
    expect(dois.map((x: any) => x.value).sort()).toEqual(['CONTA_MUDOU', 'vencelogo']);
    expect(await b.titulos(e.t)).toHaveLength(2);
  });

  it('a baixa com o PIN: o reenvio é a mesma baixa, outro dia é recusado, e o futuro não vale', async () => {
    const e = await b.novaEmpresa();
    const c = await nasContas(e, { centavos: 31_000 });
    const corpo = { chave: `baixa-${randomUUID()}`, pagoEm: emDias(-1), versao: c.versao, pin: PIN };
    expect(await fim(b.contas.baixaComPin(e.paulo, null, c.id, { ...corpo, pagoEm: emDias(1) }))).toBe('DIA_NO_FUTURO');
    expect(await b.contas.baixaComPin(e.paulo, null, c.id, corpo)).toMatchObject({ situacao: 'paga' });
    expect(await b.contas.baixaComPin(e.paulo, null, c.id, { ...corpo, pin: PIN_ERRADO })).toMatchObject({ situacao: 'paga', repetido: true });
    expect(await fim(b.contas.baixaComPin(e.paulo, null, c.id, { ...corpo, pagoEm: DIA }))).toBe('BAIXA_JA_REGISTRADA');
    expect(await b.baixas(c.id)).toEqual([{ situacao: 'feita', prova: 'pin', linha: null, centavos: 31_000, dia: emDias(-1) }]);
    expect(await daConta(e, c.tituloId)).toHaveLength(1);
    // Desfeita, a mesma chave não dá a baixa de novo: é outra intenção.
    await b.contas.desfazerBaixa(e.paulo, null, c.id, { versao: await b.versao(e.paulo, c.id) });
    expect(await fim(b.contas.baixaComPin(e.paulo, null, c.id, corpo))).toBe('CONTA_MUDOU');
  });

  it('a cobrança descartada como golpe volta marcada, e só o presidente descarta', async () => {
    const e = await b.novaEmpresa();
    const boleto = boletoDeTeste({ centavos: 15_000, vencimento: emDias(4) });
    const um = await foto(e, { nome: 'Cobrança Avulsa', cnpj: cnpjDeTeste(70), boleto });
    const id = String(um.conta.id);
    expect(await fim(b.contas.descartar(e.gerson, e.centro, id, { motivo: 'golpe', versao: await b.versao(e.gerson, id, e.centro) }))).toBe('SO_PRESIDENTE');
    const versao = await b.versao(e.paulo, id);
    expect(await b.contas.descartar(e.paulo, null, id, { motivo: 'golpe', versao })).toMatchObject({ situacao: 'descartada', tituloId: null });
    expect(await b.contas.descartar(e.paulo, null, id, { motivo: 'golpe', versao })).toMatchObject({ situacao: 'descartada', repetido: true });
    expect((await b.q(`select situacao, motivo from mister_documento where id = $1`, [um.documento]))[0]).toEqual({ situacao: 'recusado', motivo: 'descartado' });

    const dois = await foto(e, { nome: 'Cobrança Avulsa', cnpj: cnpjDeTeste(70), boleto });
    expect(dois.resposta.como).toBe('segurada');
    expect(dois.resposta.texto).toContain('já foi descartada como golpe');
    // É a mesma cobrança, e a mesma linha.
    expect(dois.conta.id).toBe(id);
    expect(tipos(dois.conta)).toContain('ja_foi_golpe');
    expect(await b.titulos(e.t)).toHaveLength(0);
  });

  // ── o que a tela lê ──

  it('a lista: as situações com a contagem, os filtros, a busca e "O que paga primeiro"', async () => {
    const e = await b.novaEmpresa();
    const f = await b.fornecedor(e, { nome: 'Frigorífico Sul', cnpj: cnpjDeTeste(80) });
    const [paga] = await b.pagou(e, f, { banco: '001', centavos: 40_000 });
    const segurada = (await b.lancar(e.paulo, null, { fornecedorId: f, lojaId: e.centro, ...doBoleto(boletoDeTeste({ banco: '341', centavos: 40_000, vencimento: emDias(1) })) })).id;
    const conferir = (await aConferir(e, { centavos: 7_000, vencimento: emDias(5) })).id;
    const vencida = (await nasContas(e, { centavos: 1_000, vencimento: emDias(-2), descricao: 'Dedetização' })).id;
    const vencelogo = (await nasContas(e, { centavos: 2_000, vencimento: emDias(3), descricao: 'Toalhas', loja: e.praia })).id;
    const depois = (await nasContas(e, { centavos: 3_000, vencimento: emDias(20), descricao: 'Extintor' })).id;
    const espera = await nasContas(e, { centavos: 4_000, vencimento: emDias(2), descricao: 'Uniforme' });
    await b.contas.jaPaguei(e.paulo, null, espera.id, { versao: espera.versao });
    const luz = (await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 480, vencimento: emDias(6), descricao: 'Conta de luz', categoria: 'luz' })).id;
    const aluguel = (await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 9000, vencimento: emDias(4), descricao: 'Aluguel do Centro', categoria: 'aluguel' })).id;

    const lista: any = await b.leitura.listar(e.paulo, null, {});
    expect(Object.fromEntries(lista.filtros.map((x: any) => [x.situacao, x.n]))).toEqual({ todas: 9, segurada: 1, conferir: 1, vencida: 1, vencelogo: 3, lancada: 1, comprovante: 1, paga: 1 });
    expect(lista.itens.map((x: any) => x.id)).toEqual([segurada, conferir, vencida, vencelogo, aluguel, luz, espera.id, depois, paga]);
    expect(lista).toMatchObject({ ligada: true, veValores: true, total: 9, pagina: 1, lojas: [{ nome: 'Centro' }, { nome: 'Praia' }] });
    expect(lista.itens[0]).toMatchObject({ situacao: 'segurada', rotulo: 'Segurada por suspeita', valorCentavos: 40_000, loja: 'Centro' });
    expect(lista.itens.find((x: any) => x.id === luz).chips).toEqual([{ tipo: 'corta', nome: 'Corta a loja' }]);
    const ids = async (u: AuthUser, unidade: string | null, consulta: object) => ((await b.leitura.listar(u, unidade, consulta)) as any).itens.map((x: any) => x.id);
    expect(await ids(e.paulo, null, { situacao: 'vencida' })).toEqual([vencida]);
    expect(await ids(e.paulo, null, { busca: 'dedetizacao' })).toEqual([vencida]);
    expect(await ids(e.paulo, null, { unidadeId: e.praia })).toEqual([vencelogo]);
    expect(await ids(e.paulo, e.praia, {})).toEqual([vencelogo]);
    expect(await fim(b.leitura.listar(e.paulo, null, { situacao: 'inventada' }))).toBe('CORPO_INVALIDO');

    // A que corta a loja vem na frente; a segurada por suspeita nunca entra; a que já foi paga também não.
    const primeiro = await b.leitura.primeiro(e.paulo, null);
    expect(primeiro.contas.map((x) => x.id)).toEqual([luz, vencida, vencelogo, aluguel, conferir]);
    expect(primeiro.frase).toMatch(/^Até \d{2}\/\d{2}\/\d{4}, 5 contas somam R\$ 9\.580,00\. Se não der para todas, primeiro o que corta a loja\.$/);

    // O gerente do Centro: a loja dele, sem o aluguel e sem os valores.
    const dele: any = await b.leitura.listar(e.gerson, e.centro, {});
    expect(dele.itens.map((x: any) => x.id)).toEqual([segurada, conferir, vencida, luz, espera.id, depois, paga]);
    expect(dele).toMatchObject({ veValores: false, lojas: [{ nome: 'Centro' }] });
    expect(dele.itens.every((x: any) => x.valorCentavos === null)).toBe(true);
    expect(dele.categorias.map((x: any) => x.id)).not.toContain('aluguel');
    expect((await b.leitura.primeiro(e.gerson, e.centro)).frase).toMatch(/, 3 contas pedem pagamento\./);
    expect(await fim(b.leitura.ver(e.gerson, e.centro, aluguel))).toBe('CONTA_NAO_ENCONTRADA');
    expect(await fim(b.lancar(e.gerson, e.centro, { valor: 10, descricao: 'Aluguel do depósito', categoria: 'aluguel' }))).toBe('SO_PRESIDENTE');
    // Empresa de duas lojas, sem a loja escolhida: o gerente não recebe lista nenhuma.
    expect(await b.leitura.listar(e.gerson, null, {})).toMatchObject({ total: 0, itens: [] });
  });

  it('a lista diz até quando vai o extrato: o da loja mais atrasada, as lojas sem nenhum, e só ao presidente', async () => {
    const e = await b.novaEmpresa();
    const extrato = async (u: AuthUser, unidade: string | null, consulta: object = {}) => ((await b.leitura.listar(u, unidade, consulta)) as any).extrato;
    expect(await extrato(e.paulo, null)).toEqual({ ate: null, semExtrato: ['Centro', 'Praia'] });
    await b.extrato(e, e.centro, [], emDias(-4));
    await b.extrato(e, e.centro, [], emDias(-1));
    expect(await extrato(e.paulo, null)).toEqual({ ate: emDias(-1), semExtrato: ['Praia'] });
    await b.extrato(e, e.praia, [], emDias(-9));
    expect(await extrato(e.paulo, null)).toEqual({ ate: emDias(-9), semExtrato: [] });
    expect(await extrato(e.paulo, null, { unidadeId: e.centro })).toEqual({ ate: emDias(-1), semExtrato: [] });
    expect(await extrato(e.gerson, e.centro)).toBeNull();
    // O extrato de outra empresa não conta.
    const outra = await b.novaEmpresa();
    expect((await extrato(outra.paulo, null)).ate).toBeNull();
  });

  it('a conta de antes da conferência continua na lista, sem prova que julgue o passado', async () => {
    const e = await b.novaEmpresa({ comecada: false });
    delete process.env.CONTAS_CONFERIDAS;
    const antiga: any = await b.financeiro.criar(e.t, e.paulo.colaboradorId, 'presidente', { tipo: 'pagar', descricao: 'Compra antiga', valor: 70, vencimento: emDias(2) } as any, e.centro);
    const pagaAntes: any = await b.financeiro.criar(e.t, e.paulo.colaboradorId, 'presidente', { tipo: 'pagar', descricao: 'Compra paga antes', valor: 71, vencimento: emDias(2) } as any, e.centro);
    await b.financeiro.pagar(e.t, e.paulo.colaboradorId, 'presidente', pagaAntes.id, {} as any, e.centro);
    process.env.CONTAS_CONFERIDAS = '1';
    await b.volta.volta(e.t);
    const lista: any = await b.leitura.listar(e.paulo, null, {});
    expect(lista.itens.map((x: any) => [x.id, x.situacao, x.chips])).toEqual([[antiga.id, 'vencelogo', []], [pagaAntes.id, 'paga', []]]);
    // A ação cai na própria conta: a linha da conferência nasce nessa hora.
    const vista = await b.leitura.ver(e.paulo, null, antiga.id);
    expect(vista).toMatchObject({ situacao: 'vencelogo', acoes: ['desfazer_lancamento', 'ja_paguei', 'baixa_com_pin'] });
    expect(await b.contas.baixaComPin(e.paulo, null, antiga.id, { chave: `baixa-${randomUUID()}`, pagoEm: DIA, versao: vista.versao, pin: PIN })).toMatchObject({ situacao: 'paga', tituloId: antiga.id });
    const adotada = await b.contaDoTitulo(antiga.id);
    expect(adotada).toMatchObject({ situacao: 'lancada', titulo_id: antiga.id });
    expect(await b.trilha(adotada.id)).toEqual(['adotada', 'baixa_pin']);
    // Só as contas pagas depois ensinam o banco e a média: a antiga, sem código, não ensina nada.
    expect((await b.titulos(e.t)).every((t) => t.status === 'pago')).toBe(true);
  });

  it('a foto só abre para quem vê valores, e quem abriu fica anotado', async () => {
    const e = await b.novaEmpresa();
    const url = `https://arquivos.exemplo.test/${e.t}/${randomUUID()}.jpg`;
    const { id } = await b.lancar(e.paulo, null, { lojaId: e.praia, valor: 25, descricao: 'Lâmpadas', categoria: 'outra', fotoRef: url });
    expect(await b.contas.abrirFoto(e.greta, e.praia, id, {})).toEqual({ url });
    expect(await fim(b.contas.abrirFoto(e.paulo, null, id, { qual: 'comprovante' }))).toBe('SEM_FOTO');
    const doCentro = await b.lancar(e.paulo, null, { lojaId: e.centro, valor: 25, descricao: 'Lâmpadas', categoria: 'outra', fotoRef: url });
    expect(await fim(b.contas.abrirFoto(e.gerson, e.centro, doCentro.id, {}))).toBe('SEM_VALORES');
    expect(await b.trilha(id)).toEqual(['chegou', 'conferida', 'lancada', 'abriu_a_foto']);
    // A foto é da empresa: o endereço de outra, ou de fora, não entra.
    for (const fora of [`https://arquivos.exemplo.test/${randomUUID()}/${randomUUID()}.jpg`, 'http://exemplo.test/x.jpg', 'https://exemplo.test/foto.jpg'])
      expect(await fim(b.lancar(e.paulo, null, { lojaId: e.centro, valor: 26, descricao: 'Lâmpadas', categoria: 'outra', fotoRef: fora }))).toMatch(/^(FOTO_INVALIDA|CORPO_INVALIDO)$/);
  });
});

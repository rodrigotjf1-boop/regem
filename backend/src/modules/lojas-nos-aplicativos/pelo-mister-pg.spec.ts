import type { AuthUser } from '../../auth/auth-user';
import { AplicativosParaAvisarService } from './aplicativos-para-avisar.service';
import { AplicativosPeloMisterService } from './aplicativos-pelo-mister.service';
import { abrirABancada, as, DIA_DA_SEMANA, doZero, portasDa, recusado, SEMANA, turnosDoIfood, URL_PG, type Bancada, type Casa, type Portas } from './aplicativos.semente.teste-spec';
import { BebidaPelaInternetService } from './bebida/bebida.service';
import { AGORA, osDezDoDesenho } from './cancelamentos/cancelados.semente.teste-spec';
import { CancelamentosService } from './cancelamentos/cancelamentos.service';
import { LojasNosAplicativosController } from './lojas-nos-aplicativos.controller';
import type { Pronto, SemPronto } from './na-conversa';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE O MISTER LÊ, AVISA E FAZ nas lojas dos aplicativos, no Postgres de verdade: os mesmos serviços das telas, com as mesmas recusas. O que se prova
// aqui é a ponte; as frases estão em `na-conversa.spec.ts` e em `avisos-dos-aplicativos.spec.ts`, e cada serviço tem a spec dele.

const descrever = URL_PG ? describe : describe.skip;
if (!URL_PG) console.warn('pelo-mister-pg.spec: sem TEST_PG_URL — PULADO');
jest.setTimeout(180_000);

descrever('as lojas nos aplicativos pelo Mister (Postgres, aplicativos falsos)', () => {
  let b: Bancada;
  let p: Portas;
  let casa: Casa;
  let loja: string;
  let ana: AuthUser;
  let gil: AuthUser;
  let avisar: AplicativosParaAvisarService;
  let mister: AplicativosPeloMisterService;
  let cancelamentos: CancelamentosService;

  beforeAll(async () => {
    b = await abrirABancada('aplicativos_pelo_mister');
  }, 180_000);
  afterAll(() => b?.fechar());
  const pelaConversa = (u: AuthUser, mais: object = {}): AuthUser => ({ ...u, origem: 'mister', ...mais }) as AuthUser;
  beforeEach(async () => {
    Object.assign(b.falsos, doZero());
    p = portasDa(b);
    casa = await b.novaEmpresa({ lojas: ['Loja Norte', 'Loja Centro'] });
    [loja] = casa.lojas;
    ana = pelaConversa(await casa.pessoa('Ana', 'presidente', { pin: true }));
    gil = pelaConversa(await casa.pessoa('Gil', 'gerente', { unidade: loja }), { unidadeId: loja, permissoes: { loja: true, pedidos: true } });
    cancelamentos = new CancelamentosService(b.db, b.auditoria);
    const bebida = new BebidaPelaInternetService(b.db, b.auditoria, p.produto, null as any, p.pin, p.doPresidente);
    avisar = new AplicativosParaAvisarService(b.db, p.quadro, bebida);
    mister = new AplicativosPeloMisterService(p.quadro, p.arrumar, p.escolhas, p.comPin, cancelamentos, bebida);
  });

  const olhar = async (hhmm = '11:06'): Promise<string[]> => {
    await p.quadro.reler(ana, loja, as(hhmm));
    return casa.vivos(loja);
  };
  const fechadaNoIfood = async (): Promise<void> => {
    b.falsos.aberta.ifood = false;
    b.falsos.pausas = [{ id: 'p1', descricao: 'Pausa', inicio: as('08:00').toISOString(), fim: as('23:00').toISOString() }];
    expect(await olhar()).toEqual(['loja_fechada:ifood:aberto']);
  };
  const precoDiferente = async (): Promise<string> => {
    await casa.produto({ nome: 'Parmegiana', codigo: '30', ifood: 46.9, na99: 46.9 });
    await casa.filasAndaram();
    b.falsos.cardapio = { ifood: { 30: { preco: 46.9 } }, '99food': { 30: { preco: 44.9 } } };
    expect(await olhar()).toEqual(['preco:99food:aberto']);
    return (await casa.achado('preco', '99food')).id;
  };
  const pronto = (x: Pronto | SemPronto): Pronto => {
    if ('erro' in x) throw new Error(x.erro);
    return x;
  };
  const precosNaFila = async (): Promise<number> => (await b.q(`select 1 from food99_envio where tenant_id = $1 and tipo = 'preco_item' and situacao = 'pendente'`, [casa.t])).length;

  describe('o que vira aviso', () => {
    it('a loja fechada vira aviso enquanto pede alguém; "hoje não abre" e "não usa por enquanto" nunca', async () => {
      await fechadaNoIfood();
      expect([...(await avisar.comAlgoAberto([casa.t])).keys()]).toEqual([casa.t]);
      const [a, ...resto] = await avisar.achados(casa.t, as('11:07'));
      expect(resto).toEqual([]);
      expect(a.ids).toEqual([(await casa.achado('loja_fechada', 'ifood')).id]);
      expect(await avisar.aindaPedem(casa.t, [{ ids: a.ids }, {}])).toEqual([true, true]);

      // A loja que não usa o aplicativo por enquanto: nem na leitura, nem no aviso que já estava pronto para sair.
      await mister.fazer(gil, pronto(await mister.pelosAchados(gil, loja, a.ids, 'ate_eu_dizer', as('11:08'))).ditado, as('11:08'));
      expect(await casa.vivos(loja)).toEqual(['loja_fechada:ifood:proposito']);
      expect((await avisar.comAlgoAberto([casa.t])).size).toBe(0);
      expect(await avisar.achados(casa.t, as('11:09'))).toEqual([]);
      expect(await avisar.aindaPedem(casa.t, [{ ids: a.ids }])).toEqual([false]);

      // De volta, e agora só por hoje.
      expect(await mister.fazer(gil, pronto(await mister.pelosAchados(gil, loja, a.ids, 'voltar_a_avisar', as('11:10'))).ditado, as('11:10'))).toEqual({ como: 'feito', texto: 'Combinado. Volto a avisar.' });
      expect(await avisar.achados(casa.t, as('11:11'))).toHaveLength(1);
      await mister.fazer(gil, pronto(await mister.pelosAchados(gil, loja, a.ids, 'hoje_nao_abre', as('11:12'))).ditado, as('11:12'));
      expect(await avisar.achados(casa.t, as('11:13'))).toEqual([]);
    });

    it('o que não é da loja nem da empresa não entra, e arrumado na tela o aviso não pede mais ninguém', async () => {
      await fechadaNoIfood();
      const { ids } = (await avisar.achados(casa.t, as('11:07')))[0];
      const outra = await b.novaEmpresa();
      expect(await avisar.achados(outra.t, as('11:07'))).toEqual([]);
      expect(await avisar.aindaPedem(outra.t, [{ ids }])).toEqual([false]);
      await p.arrumar.arrumar(gil, loja, { ids }, as('11:12'));
      expect(await avisar.aindaPedem(casa.t, [{ ids }])).toEqual([false]);
    });

    it('os cancelamentos: por loja, e o que já foi contestado ou deixado não pede mais', async () => {
      const id = await osDezDoDesenho(b, casa);
      const lojas = await avisar.contestar(casa.t, AGORA);
      expect(lojas.map((l) => l.lojaId).sort()).toEqual([...casa.lojas].sort());
      expect(lojas.every((l) => l.lembrar === 1)).toBe(true);
      const dela = [{ pedidos: [id['4755']] }, { pedidos: [id['4755'], id['4821']] }, { pergunta: { id: id['4801'], qual: 'resposta' } }];
      expect(await avisar.aindaPedem(casa.t, dela)).toEqual([true, true, true]);
      const antes = (await avisar.mudouNaContestacao([casa.t])).get(casa.t)!;
      await cancelamentos.contestei(ana, null, id['4755'], { versao: 0, dia: '2027-01-11' }, AGORA);
      await cancelamentos.respondeu(ana, null, id['4801'], { versao: (await cancelamentos.abrir(ana, null, id['4801'], AGORA)).versao, resposta: 'aceitou' }, AGORA);
      expect(await avisar.aindaPedem(casa.t, dela)).toEqual([false, true, false]);
      expect((await avisar.mudouNaContestacao([casa.t])).get(casa.t)!).toBeGreaterThanOrEqual(antes);
    });
  });

  describe('a pergunta', () => {
    it('o presidente recebe os dois preços; o gerente, só a loja dele e nenhum valor', async () => {
      await precoDiferente();
      const doDono: any = await mister.consultar(ana, null, { assunto: 'arrumar', pedido: '', aplicativo: null }, as('11:07'));
      expect(doDono.dados.diferente).toEqual([expect.objectContaining({ item: 'Parmegiana', precoNoCadastro: 46.9, precoNoAplicativo: 44.9, moeda: 'BRL' })]);
      const doGerente: any = await mister.consultar(gil, loja, { assunto: 'arrumar', pedido: '', aplicativo: null }, as('11:07'));
      expect(doGerente.dados.quantos).toBe(1);
      expect(semSorteio(doGerente)).not.toMatch(/R\$|46[.,]9|44[.,]9|BRL/);
      expect((await recusado(mister.consultar(gil, casa.lojas[1], { assunto: 'arrumar', pedido: '', aplicativo: null }))).status).toBe(403);
    });

    it('um cancelamento pelo número traz a prova e o texto; o de outra loja não existe para o gerente', async () => {
      await osDezDoDesenho(b, casa);
      const q = (u: AuthUser, onde: string | null, pedido: string) => mister.consultar(u, onde, { assunto: 'cancelamentos', pedido, aplicativo: null }, AGORA) as Promise<any>;
      expect((await q(ana, null, '4755')).dados).toMatchObject({ pedido: '4755', prova: expect.arrayContaining([['19:16', 'A loja recusou o acordo']]), textoProntoParaCopiar: expect.stringContaining('4755') });
      expect((await q(ana, null, '')).dados.pedidosQueEsperam).toHaveLength(5);
      expect((await q(gil, loja, '2207')).erro).toMatch(/Não achei o pedido 2207/);
    });

    it('cada assunto pede a permissão da tela dele, e quem não é gestor não entra em nenhum', async () => {
      const so = (permissoes: object, categoria = 'gerente') => pelaConversa(gil, { permissoes, categoria });
      const q = (u: AuthUser, assunto: 'arrumar' | 'cancelamentos' | 'bebida') => mister.consultar(u, loja, { assunto, pedido: '', aplicativo: null }, as('11:07'));
      expect(await recusado(q(so({ pedidos: true }), 'arrumar'))).toMatchObject({ status: 403, code: 'SEM_PERMISSAO' });
      expect(await recusado(q(so({ pedidos: true }), 'bebida'))).toMatchObject({ status: 403 });
      expect(await recusado(q(so({ loja: true, pedidos: false }), 'cancelamentos'))).toMatchObject({ status: 403 });
      expect(await recusado(q(so({ loja: true, pedidos: true }, 'supervisao'), 'arrumar'))).toMatchObject({ status: 403 });
      expect(await q(so({ loja: true }), 'arrumar')).toMatchObject({ ok: true });
    });
  });

  describe('o pedido', () => {
    it('abrir no iFood: o que a mensagem mostra não chama ninguém, e feito é só com a resposta do iFood', async () => {
      await fechadaNoIfood();
      b.falsos.chamadas = [];
      const x = pronto(await mister.preparar(gil, loja, { faz: 'arrumar', oQue: 'arrumar', item: 'a loja', aplicativo: 'iFood' }, as('11:11')));
      expect(x).toMatchObject({ titulo: 'Abrir a Loja Norte no iFood', lojaId: loja });
      expect(b.falsos.chamadas.filter((c) => /remover|abrir/.test(c))).toEqual([]);
      expect(await mister.fazer(gil, x.ditado, as('11:12'))).toEqual({ como: 'feito', texto: 'Aberta. O iFood confirmou às 11:12.' });
      expect(await recusado(mister.fazer(gil, x.ditado, as('11:13')))).toMatchObject({ status: 409, code: 'JA_ARRUMADO' });
    });

    it('o iFood demora: fica "indo", e perguntar de novo não pede de novo', async () => {
      await fechadaNoIfood();
      const { ditado } = pronto(await mister.preparar(ana, loja, { faz: 'arrumar', oQue: 'arrumar', item: '', aplicativo: null }, as('11:11')));
      const remover = p.orzuni.remover;
      p.orzuni.remover = async () => ((b.falsos.pausas = []), { ok: true }) as any;
      expect(await mister.fazer(ana, ditado, as('11:12'))).toMatchObject({ como: 'indo' });
      p.orzuni.remover = remover;
      b.falsos.chamadas = [];
      b.falsos.aberta.ifood = true;
      expect(await mister.acompanhar(ana, ditado, as('11:13'))).toEqual({ como: 'feito', texto: 'Aberta. O iFood confirmou às 11:13.' });
      expect(b.falsos.chamadas.filter((c) => /remover/.test(c))).toEqual([]);
    });

    it('preço: só com o PIN já conferido pelo Mister, só o presidente, e o que vai é o do cadastro', async () => {
      const id = await precoDiferente();
      const x = pronto(await mister.preparar(ana, loja, { faz: 'acertar', item: 'parmegiana', aplicativo: '99' }, as('11:11')));
      expect(x.ditado).toEqual({ faz: 'preco', id, de: 4490, para: 4690, lojaId: loja });
      // O gerente é recusado antes do toque, e o ditado do presidente na mão dele também não serve.
      expect(await mister.preparar(gil, loja, { faz: 'acertar', item: 'parmegiana', aplicativo: '99' }, as('11:11'))).toMatchObject({ erro: expect.stringMatching(/com o presidente/) });
      expect(await mister.preparar(gil, loja, { faz: 'arrumar', oQue: 'de_proposito', item: 'parmegiana', aplicativo: '99' }, as('11:11'))).toMatchObject({ erro: expect.stringMatching(/com o presidente/) });
      expect((await recusado(mister.fazer(gil, x.ditado, as('11:12')))).status).toBe(403);
      // Quem não veio do Mister não passa sem o PIN.
      expect(await recusado(Promise.resolve().then(() => p.comPin.acertarAutorizado({ ...ana, origem: undefined } as AuthUser, loja, { id, de: 4490, para: 4690 }, as('11:12'))))).toMatchObject({ status: 403, code: 'FALTA_O_PIN' });
      expect(await recusado(Promise.resolve().then(() => p.comPin.fotoAutorizada({ ...ana, origem: undefined } as AuthUser, loja, [id], as('11:12'))))).toMatchObject({ status: 403, code: 'FALTA_O_PIN' });
      // O preço mudou depois da mensagem: nada vai.
      expect(await recusado(mister.fazer(ana, { ...x.ditado, para: 4990 } as any, as('11:12')))).toMatchObject({ status: 409, code: 'MUDOU' });
      expect(await precosNaFila()).toBe(0);
      expect(await mister.fazer(ana, x.ditado, as('11:12'))).toMatchObject({ como: 'indo' });
      expect(await precosNaFila()).toBe(1);
    });

    it('nenhuma rota chega ao que o Mister autoriza', () => {
      expect(Object.getOwnPropertyNames(LojasNosAplicativosController.prototype).filter((m) => /autorizad/i.test(m))).toEqual([]);
      expect(LojasNosAplicativosController.toString()).not.toMatch(/acertarAutorizado|fotoAutorizada/);
    });

    it('feriado: o passo a passo do Portal, e "já mudei" só anota', async () => {
      b.falsos.turnos = turnosDoIfood(SEMANA.map((h) => (h.dia === DIA_DA_SEMANA ? { ...h, fecha: '21:00' } : h)));
      await olhar();
      const vivos = await casa.vivos(loja);
      if (!vivos.includes('horario:ifood:aberto')) throw new Error(`esperava o horário diferente, e veio ${vivos.join(', ')}`);
      const { id } = await casa.achado('horario', 'ifood');
      expect((await mister.passos(gil, loja, [id], as('11:08')))!.passos.length).toBeGreaterThan(2);
      const x = pronto(await mister.pelosAchados(gil, loja, [id], 'ja_mudei', as('11:08')));
      expect(await mister.fazer(gil, x.ditado, as('11:09'))).toMatchObject({ como: 'feito', texto: expect.stringMatching(/^Anotado\./) });
    });

    it('"contestei o 4755": anota o dia de hoje, uma vez, e a versão que mudou no meio recusa', async () => {
      await osDezDoDesenho(b, casa);
      const pedido = { faz: 'anotar', oQue: 'contestei', pedido: '4755', aplicativo: null, dia: null, protocolo: null, motivo: null } as const;
      const x = pronto(await mister.preparar(ana, null, pedido, AGORA));
      expect(x.titulo).toBe('Anotar que você contestou o pedido 4755 hoje');
      expect(await mister.fazer(ana, x.ditado, AGORA)).toMatchObject({ como: 'feito', texto: expect.stringMatching(/Em análise/) });
      expect(await recusado(mister.fazer(ana, { ...x.ditado, oQue: 'deixar_para_la' } as any, AGORA))).toMatchObject({ status: 409 });
      expect((await b.q(`select contestado_em::text as dia from aplicativo_contestacao where tenant_id = $1 and versao = 1`, [casa.t])).map((l) => l.dia)).toContain('2027-01-11');
    });
  });
});

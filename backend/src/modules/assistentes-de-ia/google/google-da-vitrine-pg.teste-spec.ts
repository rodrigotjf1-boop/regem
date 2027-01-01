import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ROLES_KEY } from '../../../auth/roles.decorator';
import { cifrar } from '../../../common/cifra-segredo';
import { hojeISO, somarDias } from '../../../common/data';
import { diaCurto } from '../../../common/horario-da-data';
import { semSorteio } from '../../../common/sem-sorteio.teste-spec';
import { CLIENTE, GoogleDeMentira, RECUSA, SEGREDO } from '../../avaliacoes-resposta/google/google-de-mentira.teste-spec';
import { GoogleLigacaoService } from '../../avaliacoes-resposta/google/google-ligacao.service';
import { comPin, PIN } from '../../mister/autorizacoes/semente.teste-spec';
import type { Bancada, CasaDeTeste } from '../../mister/quadro/bancada.teste-spec';
import { AssistentesDeIaController } from '../assistentes-de-ia.controller';
import { comCardapio, naPortaDosAssistentes } from '../assistentes-pg.teste-spec';
import { GoogleDaVitrineRotina } from './google-da-vitrine.rotina';
import { GoogleDaVitrineService } from './google-da-vitrine.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS da comparação com o Google (não roda sozinho): as portas de verdade e a rotina, com o aplicativo inteiro e um Google de mentira.

export const PERFIL_DE_TESTE = 'accounts/11/locations/21';
const LOCAL = 'locations/21';
const DIA_MS = 86_400_000;
const DIAS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
/** A semana como o Google a devolve: a hora zero vem omitida, e quem passa da meia-noite fecha no dia seguinte. */
export const semanaNoGoogle = (abre: string, fecha: string) => {
  const hora = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return { ...(h ? { hours: h } : {}), ...(m ? { minutes: m } : {}) };
  };
  return { periods: DIAS.map((d, i) => ({ openDay: d, openTime: hora(abre), closeDay: fecha <= abre ? DIAS[(i + 1) % 7] : d, closeTime: hora(fecha) })) };
};
export const dataNoGoogle = (iso: string) => ({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)), day: Number(iso.slice(8, 10)) });

/** As chaves da comparação, e o Google de mentira no lugar do de verdade. Devolve quem desfaz. */
export function comOGoogleDeMentira(b: Bancada, g: GoogleDeMentira): () => void {
  const novas: Record<string, string> = {
    AVALIACOES_COM_RESPOSTA: '1', GOOGLE_AVALIACOES: '1', GOOGLE_AVALIACOES_CLIENT_ID: CLIENTE, GOOGLE_AVALIACOES_CLIENT_SECRET: SEGREDO, SEGREDOS_CHAVE: Buffer.alloc(32, 7).toString('base64'),
  };
  const antes = Object.fromEntries(Object.keys(novas).map((c) => [c, process.env[c]]));
  Object.assign(process.env, novas);
  const { google } = b.peca(GoogleLigacaoService);
  const deVerdade = google.buscar;
  google.buscar = g.buscar;
  return () => {
    google.buscar = deVerdade;
    for (const [c, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[c];
      else process.env[c] = v;
    }
  };
}
export const ligarAoGoogle = (b: Bancada, casa: CasaDeTeste, i = 0, o: Record<string, unknown> = {}): Promise<any> =>
  b.inserir('avaliacao_google', {
    unidade_id: casa.lojas[i].id, tenant_id: casa.tenantId, situacao: 'ligada', acesso_cifrado: cifrar('renovacao-de-mentira'), perfil: PERFIL_DE_TESTE, perfil_nome: 'Bar do Teste', ...o,
  });

const recusou = async (fazer: () => Promise<unknown>): Promise<any> => {
  const e: any = await fazer().then(() => null, (x) => x);
  if (typeof e?.getResponse !== 'function') throw e ?? new Error('não recusou');
  return { status: e.getStatus(), ...e.getResponse() };
};

export function provaDoGoogleDaVitrine(bancada: () => Bancada): void {
  describe('a loja ao lado do que o Google mostra', () => {
    let b: Bancada, g: GoogleDeMentira, p: ReturnType<typeof naPortaDosAssistentes>, desfazer: () => void, avisos: string[];
    const volta = (casa: CasaDeTeste, agora = Date.now()) => b.peca(GoogleDaVitrineRotina).volta(agora, casa.tenantId);
    const linha = async (casa: CasaDeTeste) => (await b.q('select * from assistente_google where tenant_id = $1', [casa.tenantId]))[0];
    const correcoes = (casa: CasaDeTeste) => b.q('select * from assistente_google_correcao where tenant_id = $1 order by criado_em', [casa.tenantId]);
    const item = (cartao: any, qual: string) => cartao.fatos.find((f: any) => f.item === qual);
    /** Uma loja com o cadastro inteiro, ligada ao Google, que mostra o que o teste disser. */
    const pronta = async (noGoogle: any, o: { lojas?: number; cardapio?: Record<string, unknown> } = {}): Promise<CasaDeTeste> => {
      const casa = await b.novaCasa(o.lojas ?? 1);
      await comCardapio(b, casa, casa.lojas[0].id, { whatsapp: '21 95555-0140', ...o.cardapio });
      await ligarAoGoogle(b, casa);
      g.mostrados[LOCAL] = noGoogle;
      return casa;
    };
    const igualAoCadastro = () => ({ location: { regularHours: semanaNoGoogle('18:00', '23:30'), phoneNumbers: { primaryPhone: '+55 21 95555-0140' } } });

    beforeEach(() => {
      b = bancada();
      p = naPortaDosAssistentes(b);
      g = new GoogleDeMentira();
      desfazer = comOGoogleDeMentira(b, g);
      avisos = [];
      jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: any) => void avisos.push(String(m)));
    });
    afterEach(() => {
      jest.restoreAllMocks();
      desfazer();
      expect(avisos.join('\n')).not.toMatch(/renovacao-de-mentira|acesso-de-uma-hora|segredo-de-mentira|5555/);
    });

    it('sem a peça ligada o cartão é o de sempre, e ninguém pergunta nada ao Google', async () => {
      const casa = await pronta(igualAoCadastro());
      delete process.env.GOOGLE_AVALIACOES;
      expect(await volta(casa)).toEqual({ lidas: 0 });
      const c = await p.cartao(casa.presidente);
      expect(c.google).toBeNull();
      expect(c.fatos.some((f: any) => 'google' in f)).toBe(false);
      expect((await recusou(async () => p.previa(casa.presidente, { unidadeId: casa.lojas[0].id, item: 'telefone' }))).code).toBe('GOOGLE_ESPERANDO');
      expect(g.pedidos).toEqual([]);
    });

    it('a loja sem o Google diz que não está ligada; a ligada é lida uma vez, e abrir a tela não lê de novo', async () => {
      const casa = await pronta({ location: { ...igualAoCadastro().location, phoneNumbers: { primaryPhone: '(21) 95555-0188' } }, diffMask: 'phoneNumbers.primaryPhone' }, { lojas: 2 });
      await comCardapio(b, casa, casa.lojas[1].id);
      const antes = await p.cartao(casa.presidente);
      expect(Object.fromEntries(antes.google.map((x: any) => [x.unidadeId, [x.situacao, x.lidaEm]]))).toEqual({ [casa.lojas[0].id]: ['ligada', null], [casa.lojas[1].id]: ['nao_ligada', null] });
      expect(antes.fatos.some((f: any) => 'google' in f)).toBe(false);
      expect(g.pedidos).toEqual([]);

      expect(await volta(casa)).toEqual({ lidas: 1 });
      expect(await volta(casa)).toEqual({ lidas: 0 });
      expect(g.pedidosA(':getGoogleUpdated')).toHaveLength(1);
      const c = await p.cartao(casa.presidente, casa.lojas[0].id);
      expect([item(c, 'horario').situacao, item(c, 'horario').google]).toEqual(['certo', 'Das 18:00 às 23:30']);
      expect(item(c, 'telefone')).toMatchObject({ situacao: 'diferente', noRegem: '(21) 95555-0140', google: '(21) 95555-0188', nota: expect.stringContaining('Foi o Google que trocou') });
      expect('google' in item(c, 'link')).toBe(false); // o que o Google não mostra não se compara
      expect(c.contagem.diferente).toBe(1);
      expect(c.proxima.dia > hojeISO()).toBe(true);
      // Nada do cadastro mudou pelo que se leu lá.
      expect((await b.q('select whatsapp from cardapio_config where tenant_id = $1 and unidade_id = $2', [casa.tenantId, casa.lojas[0].id]))[0].whatsapp).toBe('21 95555-0140');
      expect(await correcoes(casa)).toEqual([]);
      expect(g.mudancas).toEqual([]);
    });

    it('a meia-noite omitida e quem fecha de madrugada são o mesmo horário; em branco no Google também se diz', async () => {
      const casa = await pronta(
        { location: { regularHours: { periods: DIAS.map((d, i) => ({ openDay: d, openTime: { hours: 18 }, closeDay: DIAS[(i + 1) % 7], closeTime: {} })) } } },
        { cardapio: { horarios: JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '18:00', fecha: '00:00', ativo: true }))) } },
      );
      await volta(casa);
      const c = await p.cartao(casa.presidente);
      expect(item(c, 'horario').situacao).toBe('certo');
      expect([item(c, 'telefone').situacao, item(c, 'telefone').google]).toEqual(['branco', null]);
      expect(c.contagem.branco).toBe(1);
    });

    it('o que veio do Google some em 30 dias, mesmo com a peça desligada, e a tela fica sem comparação', async () => {
      const casa = await pronta(igualAoCadastro());
      await volta(casa);
      const agora = Date.now();
      g.recusar = { parte: ':getGoogleUpdated', com: RECUSA.fora };
      expect(await volta(casa, agora + 29 * DIA_MS)).toEqual({ lidas: 0 });
      expect((await linha(casa)).visto).not.toBeNull();
      expect((await linha(casa)).falha).toBe('fora');
      await b.q('update assistente_google set lida_em = lida_em - interval \'31 days\' where tenant_id = $1', [casa.tenantId]);
      // Antes de a limpeza passar, a tela já não mostra.
      const c = await p.cartao(casa.presidente);
      expect([c.google[0].lidaEm, c.fatos.some((f: any) => 'google' in f)]).toEqual([null, false]);
      delete process.env.GOOGLE_AVALIACOES;
      await volta(casa, agora);
      expect(await linha(casa)).toMatchObject({ visto: null, lida_em: null });
    });

    it('a recusa do Google fica nesta leitura: a ligação das avaliações continua como estava', async () => {
      const casa = await pronta(igualAoCadastro());
      const ligacao = async () => (await b.q('select situacao, falha, tentada_em from avaliacao_google where tenant_id = $1', [casa.tenantId]))[0];
      const antes = await ligacao();
      let agora = Date.now();
      for (const [com, falha] of [[{ status: 401, corpo: {} }, 'acesso'], [RECUSA.semPermissao, 'acesso'], [RECUSA.cotaZero, 'esperando'], [RECUSA.fora, 'fora'], ['cai', 'fora']] as const) {
        g.recusar = { parte: ':getGoogleUpdated', com: com as any };
        expect(await volta(casa, agora)).toEqual({ lidas: 0 });
        expect((await linha(casa)).falha).toBe(falha);
        // Só na hora seguinte ele tenta de novo.
        const pedidos = g.pedidos.length;
        await volta(casa, agora + 30 * 60_000);
        expect(g.pedidos).toHaveLength(pedidos);
        agora += 61 * 60_000;
      }
      expect(await ligacao()).toEqual(antes);
      const c = await p.cartao(casa.presidente);
      expect(c.google[0]).toMatchObject({ situacao: 'ligada', falha: 'fora', lidaEm: null });
      const [dito] = [await recusou(async () => p.previa(casa.presidente, { unidadeId: casa.lojas[0].id, item: 'telefone' }))];
      expect([dito.status, dito.code]).toEqual([502, 'GOOGLE_FORA']);
      g.recusar = { parte: ':getGoogleUpdated', com: RECUSA.semPermissao };
      expect((await recusou(async () => p.previa(casa.presidente, { unidadeId: casa.lojas[0].id, item: 'telefone' }))).code).toBe('GOOGLE_RECUSOU');
      expect(await ligacao()).toEqual(antes);
      g.recusar = null;
      expect(await volta(casa, agora)).toEqual({ lidas: 1 });
      expect((await linha(casa)).falha).toBeNull();
    });

    it('corrigir pede o PIN, mostra o antes e o depois, e preserva os outros telefones da loja', async () => {
      const casa = await pronta({ location: { ...igualAoCadastro().location, phoneNumbers: { primaryPhone: '(21) 95555-0188', additionalPhones: ['(21) 3555-0101', '(21) 95555-0140'] } } });
      const ana = casa.presidente, alvo = { unidadeId: casa.lojas[0].id, item: 'telefone' };
      const previa = await p.previa(ana, alvo);
      expect(previa).toMatchObject({ item: 'telefone', nome: 'Telefone', loja: casa.lojas[0].nome, de: '(21) 95555-0188', para: '(21) 95555-0140' });
      expect(previa.marca).toMatch(/^[0-9a-f]{32}$/);
      expect(g.mudancas.map((m) => m.soConferir)).toEqual([true]); // a prévia só pergunta se ele aceitaria
      const mandar = (o: Record<string, unknown> = {}) => p.corrigir(ana, { ...alvo, chave: randomUUID(), marca: previa.marca, pin: PIN, ...o });

      expect((await recusou(async () => mandar())).code).toBe('SEM_PIN');
      await comPin(b, ana);
      expect((await recusou(async () => mandar({ pin: undefined }))).code).toBe('FALTA_PIN');
      expect(await recusou(async () => mandar({ pin: '111222' }))).toMatchObject({ status: 403, code: 'PIN_ERRADO' });
      expect((await recusou(async () => mandar({ marca: 'f'.repeat(32) })))).toMatchObject({ code: 'MUDOU', details: { de: '(21) 95555-0188', para: '(21) 95555-0140' } });
      expect((await recusou(async () => mandar({ chave: 'x' }))).code).toBe('FALTA_A_CHAVE');
      expect(await correcoes(casa)).toEqual([]);
      expect(g.mudancas.filter((m) => !m.soConferir)).toEqual([]);

      const chave = randomUUID();
      expect(await mandar({ chave })).toEqual({ id: chave, situacao: 'mandada', mensagem: 'Mandado ao Google. Confiro amanhã se mudou.', repetido: false });
      expect(g.mudancas.filter((m) => !m.soConferir)).toEqual([
        { local: LOCAL, mascara: 'phoneNumbers', corpo: { phoneNumbers: { primaryPhone: '+5521955550140', additionalPhones: ['(21) 3555-0101'] } }, soConferir: false },
      ]);
      // A mesma tentativa, repetida pela rede, não manda de novo. A chave não serve para outra coisa.
      expect(await mandar({ chave })).toMatchObject({ id: chave, situacao: 'mandada', repetido: true });
      expect((await recusou(async () => mandar({ chave, item: 'horario' }))).code).toBe('CHAVE_USADA');
      expect(g.mudancas.filter((m) => !m.soConferir)).toHaveLength(1);
      // O que estava no Google não fica escrito: nem na correção, nem na trilha.
      const [feita] = await correcoes(casa);
      expect(feita).toMatchObject({ situacao: 'mandada', item: 'telefone', dito: '(21) 95555-0140', por: ana.colaboradorId });
      const trilha = await b.q(`select acao, detalhe from audit_log where tenant_id = $1 and entidade_id = $2`, [casa.tenantId, chave]);
      expect(trilha).toEqual([{ acao: 'assistentes_google_corrigido', detalhe: { item: 'telefone', para: '(21) 95555-0140' } }]);
      expect(semSorteio([feita, trilha])).not.toContain('0188');
    });

    it('a leitura do dia seguinte confere: a que pegou, e a que o Google não publicou', async () => {
      const casa = await pronta({ location: { ...igualAoCadastro().location, phoneNumbers: { primaryPhone: '(21) 95555-0188' } } });
      const ana = await comPin(b, casa.presidente), alvo = { unidadeId: casa.lojas[0].id, item: 'telefone' };
      const mandar = async () => p.corrigir(ana, { ...alvo, chave: randomUUID(), marca: (await p.previa(ana, alvo)).marca, pin: PIN });
      const agora = Date.now();
      g.publicaNaHora = false;
      await mandar();
      expect((await p.cartao(ana)).fatos.find((f: any) => f.item === 'telefone').correcao).toMatchObject({ situacao: 'mandada', dito: '(21) 95555-0140', quem: ana.nome });
      // O Google diz que ainda está vendo: a correção espera.
      g.mostrados[LOCAL].pendingMask = 'phoneNumbers';
      expect(await volta(casa, agora + 2 * DIA_MS)).toEqual({ lidas: 1 });
      expect((await correcoes(casa))[0].situacao).toBe('mandada');
      delete g.mostrados[LOCAL].pendingMask;
      expect(await volta(casa, agora + 4 * DIA_MS)).toEqual({ lidas: 1 });
      expect((await correcoes(casa))[0]).toMatchObject({ situacao: 'nao_mudou' });

      g.publicaNaHora = true;
      await b.q(`delete from assistente_google_correcao where tenant_id = $1`, [casa.tenantId]);
      await mandar();
      await b.q(`update assistente_google set avaliar_em = clock_timestamp() - interval '1 minute' where tenant_id = $1`, [casa.tenantId]);
      expect(await volta(casa, agora + 7 * DIA_MS)).toEqual({ lidas: 1 });
      expect((await correcoes(casa))[0].situacao).toBe('confirmada');
      expect((await recusou(async () => p.previa(ana, alvo))).code).toBe('JA_ESTA_IGUAL');
    });

    it('a resposta que se perdeu é dúvida, e a recusa diz por quê', async () => {
      const casa = await pronta({ location: { ...igualAoCadastro().location, phoneNumbers: { primaryPhone: '(21) 95555-0188' } } });
      const ana = await comPin(b, casa.presidente), alvo = { unidadeId: casa.lojas[0].id, item: 'telefone' };
      const { marca } = await p.previa(ana, alvo);
      const mandar = (chave: string) => p.corrigir(ana, { ...alvo, chave, marca, pin: PIN });
      const [perdida, negada] = [randomUUID(), randomUUID()];
      g.recusar = { parte: '?updateMask=phoneNumbers', com: 'cai' };
      expect(await mandar(perdida)).toMatchObject({ situacao: 'incerta', mensagem: 'O Google não respondeu depois de receber o pedido. Confiro amanhã se mudou.' });
      expect(await mandar(perdida)).toMatchObject({ situacao: 'incerta', repetido: true });
      expect(g.pedidos.filter((x) => x.metodo === 'PATCH' && !x.url.searchParams.get('validateOnly'))).toHaveLength(1);
      g.recusar = { parte: '?updateMask=phoneNumbers', com: RECUSA.texto };
      expect(await mandar(negada)).toMatchObject({ situacao: 'recusada', mensagem: expect.stringContaining('não aceitou esta mudança') });
      expect((await correcoes(casa)).map((k) => [k.situacao, k.motivo])).toEqual([['incerta', null], ['recusada', 'texto']]);
      // A que ficou no meio do caminho (o processo morreu) também vira dúvida.
      await b.q(`update assistente_google_correcao set situacao = 'mandando', motivo = null, criado_em = criado_em - interval '20 minutes' where id = $1`, [negada]);
      g.recusar = null;
      expect((await recusou(async () => mandar(randomUUID()))).code).toBe('JA_ESTA_INDO');
      await volta(casa);
      expect((await correcoes(casa)).map((k) => k.situacao)).toEqual(['incerta', 'incerta']);
    });

    it('duas correções juntas do mesmo item: uma vai, e a outra é avisada', async () => {
      const casa = await pronta({ location: { ...igualAoCadastro().location, phoneNumbers: { primaryPhone: '(21) 95555-0188' } } });
      const ana = await comPin(b, casa.presidente), alvo = { unidadeId: casa.lojas[0].id, item: 'telefone' };
      const { marca } = await p.previa(ana, alvo);
      g.publicaNaHora = false;
      let soltar!: () => void;
      const presa = new Promise<void>((ok) => (soltar = ok));
      const { google } = b.peca(GoogleLigacaoService);
      google.buscar = (async (u: any, i: any) => {
        if (i?.method === 'PATCH') await presa;
        return g.buscar(u, i);
      }) as any;
      const primeira = p.corrigir(ana, { ...alvo, chave: randomUUID(), marca, pin: PIN });
      for (let i = 0; i < 200 && !(await correcoes(casa)).length; i++) await new Promise((ok) => setTimeout(ok, 20));
      const segunda = await recusou(async () => p.corrigir(ana, { ...alvo, chave: randomUUID(), marca, pin: PIN })).finally(() => soltar());
      expect(segunda).toMatchObject({ status: 409, code: 'JA_ESTA_INDO' });
      expect(await primeira).toMatchObject({ situacao: 'mandada' });
      expect(g.mudancas.filter((m) => !m.soConferir)).toHaveLength(1);
    });

    it('o feriado: só a data dele muda, e as outras datas voltam como estavam', async () => {
      const hoje = hojeISO(), longe = somarDias(hoje, 40);
      const outra = { startDate: dataNoGoogle(longe), openTime: { hours: 12 }, endDate: dataNoGoogle(longe), closeTime: { hours: 16 } };
      const casa = await pronta({ location: { ...igualAoCadastro().location, specialHours: { specialHourPeriods: [outra] } } });
      // De hoje até depois de amanhã: nenhum feriado do calendário fica na frente deste, em nenhum dia do ano.
      await b.inserir('horario_especial', { tenant_id: casa.tenantId, unidade_id: casa.lojas[0].id, data: hoje, data_fim: somarDias(hoje, 2), nome: 'Folga da casa', funcionamento: 'fechada' });
      const ana = await comPin(b, casa.presidente), alvo = { unidadeId: casa.lojas[0].id, item: 'feriado' };
      await volta(casa);
      expect(item(await p.cartao(ana), 'feriado')).toMatchObject({ situacao: 'branco', noRegem: 'Fechada', google: null });
      const previa = await p.previa(ana, alvo);
      expect([previa.de, previa.para]).toEqual([null, 'Fechada']);
      await p.corrigir(ana, { ...alvo, chave: randomUUID(), marca: previa.marca, pin: PIN });
      expect(g.mudancas.pop()).toMatchObject({
        mascara: 'specialHours', soConferir: false,
        corpo: { specialHours: { specialHourPeriods: [outra, ...[0, 1, 2].map((d) => ({ startDate: dataNoGoogle(somarDias(hoje, d)), closed: true }))] } },
      });
      // Sem o horário da semana lá, o Google não aceita feriado: dito antes de pedir o PIN.
      g.mostrados[LOCAL] = { location: { phoneNumbers: { primaryPhone: '(21) 95555-0140' } } };
      expect((await recusou(async () => p.previa(ana, alvo))).code).toBe('SEM_HORARIO');
    });

    it('deixar assim: o Google com a hora do balcão e o cadastro com a da entrega; a diferença sai da conta até um dos dois mudar', async () => {
      const casa = await pronta({ location: { regularHours: semanaNoGoogle('18:00', '02:00'), phoneNumbers: { primaryPhone: '(21) 95555-0188' } } });
      const ana = casa.presidente, loja = casa.lojas[0].id;
      const gerente = await b.pessoa(casa, 'gerente', { loja });
      const horario = async (u = ana) => item(await p.cartao(u), 'horario');
      const deixar = (o: Record<string, unknown>, u = ana) => p.deixar(u, { unidadeId: loja, item: 'horario', deixar: true, ...o });
      const cadastro = (fecha: string) =>
        b.q('update cardapio_config set horarios = $2::jsonb where tenant_id = $1', [casa.tenantId, JSON.stringify([0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, abre: '18:00', fecha, ativo: true })))]);
      const noGoogle = async (fecha: string) => {
        g.mostrados[LOCAL].location.regularHours = semanaNoGoogle('18:00', fecha);
        await b.q(`update assistente_google set avaliar_em = clock_timestamp() - interval '1 minute', lida_em = lida_em - interval '29 days' where tenant_id = $1`, [casa.tenantId]);
        expect(await volta(casa)).toEqual({ lidas: 1 });
      };
      await volta(casa);
      const antes = await horario();
      expect([antes.situacao, antes.marca]).toEqual(['diferente', expect.stringMatching(/^[0-9a-f]{32}$/)]);
      expect(item(await p.cartao(ana), 'telefone').marca).toBeUndefined();
      // Quem decide é o presidente: o gerente vê, sem a marca, e a porta é só dele.
      expect('marca' in (await horario(gerente))).toBe(false);
      for (const rota of ['previa', 'corrigir', 'deixar'] as const) expect(Reflect.getMetadata(ROLES_KEY, AssistentesDeIaController.prototype[rota])).toEqual(['presidente']);

      const jaLidas = g.pedidos.length;
      expect(await deixar({ marca: antes.marca })).toEqual({ item: 'horario', deixado: true, mudou: true });
      expect(await deixar({ marca: antes.marca })).toEqual({ item: 'horario', deixado: true, mudou: false });
      const c = await p.cartao(ana), hoje = diaCurto(hojeISO());
      expect(item(c, 'horario')).toMatchObject({ situacao: 'certo', deixado: true, google: 'Das 18:00 às 02:00', noRegem: 'Das 18:00 às 23:30', nota: `Você deixou assim em ${hoje}: no Google está o horário do balcão.` });
      expect([c.contagem.diferente, item(c, 'telefone').situacao]).toEqual([1, 'diferente']); // o telefone continua na conta
      expect((await horario(gerente)).nota).toBe(`O presidente deixou assim em ${hoje}: no Google está o horário do balcão.`);
      // Ninguém foi perguntar ao Google, nada mudou lá, e o que ele mostra não ficou escrito.
      expect([g.pedidos.length, g.mudancas]).toEqual([jaLidas, []]);
      const trilha = await b.q(`select acao, detalhe from audit_log where tenant_id = $1 and acao like 'assistentes_google%'`, [casa.tenantId]);
      expect(trilha).toEqual([{ acao: 'assistentes_google_deixado', detalhe: { item: 'horario', noRegem: 'Das 18:00 às 23:30' } }]);
      expect((await linha(casa)).deixados).toEqual({ horario: { marca: antes.marca, por: ana.colaboradorId, em: expect.any(String) } });
      // A leitura que sai em 30 dias não leva a decisão junto.
      await b.q(`update assistente_google set lida_em = lida_em - interval '31 days' where tenant_id = $1`, [casa.tenantId]);
      await b.peca(GoogleDaVitrineService).limpar(Date.now(), casa.tenantId);
      expect(await linha(casa)).toMatchObject({ visto: null, deixados: { horario: { marca: antes.marca } } });
      await b.q(`update assistente_google set avaliar_em = clock_timestamp() - interval '1 minute' where tenant_id = $1`, [casa.tenantId]);
      expect(await volta(casa)).toEqual({ lidas: 1 });
      expect((await horario()).situacao).toBe('certo');

      // Mudou o cadastro: volta. De novo como era, a decisão ainda serve. Mudou o Google: volta.
      await cadastro('23:00');
      const mudou = await horario();
      expect([mudou.situacao, mudou.deixado, mudou.marca === antes.marca]).toEqual(['diferente', undefined, false]);
      expect(await recusou(async () => deixar({ marca: antes.marca }))).toMatchObject({ status: 409, code: 'MUDOU' });
      await cadastro('23:30');
      expect((await horario()).situacao).toBe('certo');
      await noGoogle('03:00');
      expect(await horario()).toMatchObject({ situacao: 'diferente', google: 'Das 18:00 às 03:00' });
      await noGoogle('02:00');
      expect((await horario()).situacao).toBe('certo');

      // "Voltar a comparar".
      expect(await deixar({ deixar: false })).toEqual({ item: 'horario', deixado: false, mudou: true });
      expect(await deixar({ deixar: false })).toEqual({ item: 'horario', deixado: false, mudou: false });
      expect(await horario()).toMatchObject({ situacao: 'diferente', marca: antes.marca });

      // O que não se deixa: o telefone, a marca de outra hora, a loja de outra empresa e o corpo com mais do que isto.
      const naoPode = async (o: Record<string, unknown>, u = ana) => (await recusou(async () => deixar(o, u))).code;
      expect(await naoPode({ item: 'telefone', marca: antes.marca })).toBe('ITEM_INVALIDO');
      expect(await naoPode({ marca: 'f'.repeat(32) })).toBe('MUDOU');
      expect(await naoPode({})).toBe('MUDOU');
      expect(await naoPode({ marca: antes.marca }, (await b.novaCasa(1)).presidente)).toBe('LOJA_NAO_ENCONTRADA');
      expect(await naoPode({ marca: antes.marca, texto: 'x' })).toBe('CAMPO_A_MAIS');
      expect((await recusou(async () => deixar({ marca: antes.marca, deixar: undefined }))).status).toBe(400);
      expect((await linha(casa)).deixados).toEqual({});

      // O perfil trocado na ligação começa do zero, com a decisão também.
      await deixar({ marca: antes.marca });
      await b.q(`update avaliacao_google set perfil = 'accounts/11/locations/22' where tenant_id = $1`, [casa.tenantId]);
      g.mostrados['locations/22'] = g.mostrados[LOCAL];
      expect(await volta(casa)).toEqual({ lidas: 1 });
      expect((await linha(casa)).deixados).toEqual({});
      expect((await horario()).situacao).toBe('diferente');
    });

    it('deixar assim um feriado vale para aquele feriado, nos dias que ainda faltam', async () => {
      const hoje = hojeISO(), dias = [0, 1, 2].map((d) => somarDias(hoje, d));
      const noite = (d: string) => ({ startDate: dataNoGoogle(d), openTime: { hours: 18 }, endDate: dataNoGoogle(somarDias(d, 1)), closeTime: { hours: 3 } });
      const casa = await pronta({ location: { ...igualAoCadastro().location, specialHours: { specialHourPeriods: dias.map(noite) } } });
      const especial = await b.inserir('horario_especial', {
        tenant_id: casa.tenantId, unidade_id: casa.lojas[0].id, data: hoje, data_fim: dias[2], nome: 'Festa da casa', funcionamento: 'horario', abre: '18:00', fecha: '23:00',
      });
      await volta(casa);
      const feriado = async () => item(await p.cartao(casa.presidente), 'feriado');
      const { marca, situacao } = await feriado();
      expect(situacao).toBe('diferente');
      await p.deixar(casa.presidente, { unidadeId: casa.lojas[0].id, item: 'feriado', deixar: true, marca });
      expect(await feriado()).toMatchObject({ situacao: 'certo', deixado: true });
      // Encurtou, mas o começo e a hora são os mesmos: continua a mesma decisão. Outra hora, é outra.
      await b.q('update horario_especial set data_fim = $2 where id = $1', [especial.id, dias[1]]);
      expect((await feriado()).situacao).toBe('certo');
      await b.q(`update horario_especial set fecha = '22:00' where id = $1`, [especial.id]);
      expect((await feriado()).situacao).toBe('diferente');
    });

    it('a loja de outra empresa, a que não está ligada, a que caiu e o item que não é do Google', async () => {
      const casa = await pronta(igualAoCadastro(), { lojas: 2 });
      await comCardapio(b, casa, casa.lojas[1].id);
      const outra = await b.novaCasa(1);
      const previa = (u: any, unidadeId: string, qual = 'telefone') => recusou(async () => p.previa(u, { unidadeId, item: qual }));
      expect(await previa(outra.presidente, casa.lojas[0].id)).toMatchObject({ status: 404, code: 'LOJA_NAO_ENCONTRADA' });
      expect((await previa(casa.presidente, casa.lojas[1].id)).code).toBe('GOOGLE_DESLIGADO');
      expect((await previa(casa.presidente, casa.lojas[0].id, 'preco')).code).toBe('ITEM_INVALIDO');
      expect((await recusou(async () => p.previa(casa.presidente, { unidadeId: casa.lojas[0].id, item: 'telefone', texto: 'x' }))).code).toBe('CAMPO_A_MAIS');
      await b.q(`update avaliacao_google set situacao = 'caiu' where tenant_id = $1`, [casa.tenantId]);
      expect((await previa(casa.presidente, casa.lojas[0].id)).code).toBe('GOOGLE_CAIU');
      expect(await volta(casa)).toEqual({ lidas: 0 });
      expect(g.pedidos).toEqual([]);
    });

    it('desligar o Google apaga o que se leu, e o perfil trocado começa do zero', async () => {
      const casa = await pronta(igualAoCadastro());
      await volta(casa);
      await b.q(`update avaliacao_google set perfil = 'accounts/11/locations/22' where tenant_id = $1`, [casa.tenantId]);
      expect((await p.cartao(casa.presidente)).google[0].lidaEm).toBeNull(); // o de outro perfil não vale para este
      g.mostrados['locations/22'] = { location: {} };
      expect(await volta(casa)).toEqual({ lidas: 1 });
      expect((await linha(casa)).perfil).toBe('accounts/11/locations/22');
      await b.q(`delete from avaliacao_google where tenant_id = $1`, [casa.tenantId]);
      expect(await linha(casa)).toBeUndefined();
    });
  });
}

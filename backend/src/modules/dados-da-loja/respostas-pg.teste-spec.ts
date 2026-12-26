import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import type { AuthUser } from '../../auth/auth-user';
import { FOTO, HOJE, LojaDeTeste, PIN, PIN_ERRADO, abrirALoja, insere, novo } from './a-loja-de-teste.teste-spec';
import { OsSeis, conferirPeloCodigo, semearOsSeis } from './os-seis-pedidos.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS QUE A TELA RECEBE: os seis pedidos do protótipo e mais três, do começo ao fim, cada passo dado pelo serviço de verdade. O roteiro de
// tela (`frontend/roteiros/dados-da-loja.mjs`) responde no lugar do servidor com o que está guardado aqui, e nada além. A cada rodada esta prova
// confere que os campos continuam os mesmos; para gravar de novo, ver `common/respostas-do-roteiro.teste-spec.ts`.

/** Números que não existem: o arquivo das respostas vai junto com o código. */
const FONES: OsSeis['fones'] = { renato: '11900000001', caio: '11900000002', bruna: '11900000003', talita: '11900000004', joao: '11900000005' };
const [FONE_DA_LIA, FONE_DO_RUI, FONE_DA_INES] = ['11900000006', '11900000007', '11900000008'];
/** O endereço e o código do link são sorteados a cada cópia. No arquivo, sempre estes. */
const [LINK, CODIGO_DO_LINK] = [{ url: 'https://regem.exemplo/d/abcdefghjkmnpqrstuvwxyz23456789a' }, 'ABCD-2345'];

/** O que a tela recebe quando o servidor recusa. */
async function recusa(chamada: Promise<unknown>): Promise<unknown> {
  const e: any = await chamada.then(() => new Error('era para recusar'), (x) => x);
  if (typeof e.getResponse !== 'function') throw e;
  const { code, message, details } = e.getResponse();
  return { status: e.getStatus(), code, message, ...(details ? { details } : {}) };
}

export function provaDasRespostas(url: () => string): void {
  describe('as respostas que o roteiro de tela usa', () => {
    const doRoteiro = respostasDoRoteiro('dados-da-loja-respostas.json');
    let l: LojaDeTeste;
    let s: OsSeis;
    beforeAll(async () => {
      l = await abrirALoja(url());
    });
    afterAll(() => l?.fechar());
    afterEach(() => l.limpar());

    const lista = (u: AuthUser = l.paulo, unidade: string | null = null) => l.leitura.listar(u, unidade, {}, HOJE);
    /** A gaveta como fica depois do passo, com o que acabou de ser gravado às 9h20 de 19/05. */
    const aberto = async (nome: string, id: string): Promise<void> => {
      await l.naHora(id, HOJE);
      doRoteiro(`aberto · ${nome}`, await l.leitura.abrir(l.paulo, null, id, HOJE));
    };
    const versao = async (id: string): Promise<number> => (await l.pedido(id)).versao;
    const numero = async (id: string): Promise<number> => (await l.pedido(id)).numero;
    const criar = (d: Parameters<typeof novo>[0]) => l.pedidos.criar(l.paulo, l.CENTRO, novo({ porOnde: 'loja', ...d }), HOJE);
    const pelaVersao = async <D extends object>(id: string, d: D) => ({ versao: await versao(id), ...d });

    it('sem pedido nenhum, para o presidente, para a gerência e para quem ainda não escolheu a loja', async () => {
      doRoteiro('hoje', '2027-05-19');
      doRoteiro('lista · vazia', await lista());
      doRoteiro('lista · gerente, vazia', await lista(l.marina, l.CENTRO));
      doRoteiro('lista · gerente, sem loja', await lista(l.marina, null));
      doRoteiro('recusa · só da loja', await recusa(lista(l.suporte)));
      doRoteiro('recusa · pedido não encontrado', await recusa(l.leitura.abrir(l.paulo, null, l.T, HOJE)));
      doRoteiro('ajustes', await l.ajustes.ver(l.paulo, HOJE));
      doRoteiro('pin', await l.pin.pagina(l.paulo));
      doRoteiro('pin · sem PIN', await l.pin.pagina(l.sonia));
    });

    it('os seis do protótipo: a lista, a parte de cada gerente, as gavetas e a faixa de Atendimento', async () => {
      s = await semearOsSeis(l, FONES);
      doRoteiro('lista', await lista());
      doRoteiro('lista · gerente', await lista(l.marina, l.CENTRO));
      doRoteiro('lista · gerente da outra loja', await lista(l.nilo, l.NORTE));
      const { renato, caio, bruna, fabi, talita, joao } = s.ids;
      for (const [nome, id] of Object.entries({ renato, caio, bruna, fabi, talita })) doRoteiro(`aberto · ${nome}`, await l.leitura.abrir(l.paulo, null, id, HOJE));
      doRoteiro('aberto · joao', await l.leitura.abrirSaida(l.paulo, joao, HOJE));
      doRoteiro('no atendimento', await l.leitura.noAtendimento(l.paulo, null, HOJE));
      doRoteiro('no atendimento · gerente', await l.leitura.noAtendimento(l.marina, l.CENTRO, HOJE));
      doRoteiro('equipe', await l.leitura.equipe(l.paulo, null, 'moura'));
    });

    it('a parte da gerência: o código, o documento e a gravação separada', async () => {
      const { caio, fabi } = s.ids;
      const gerencia = () => lista(l.marina, l.CENTRO);
      doRoteiro('codigo · gerente', await l.quemE.mandar(l.marina, l.CENTRO, caio, await versao(caio), HOJE));
      doRoteiro('recusa · código há pouco', await recusa(l.quemE.mandar(l.marina, l.CENTRO, caio, await versao(caio), HOJE)));
      await l.naHora(caio, HOJE);
      doRoteiro('lista · gerente, código mandado', await gerencia());
      await aberto('caio, código mandado', caio);

      const certo = l.mandadas[l.mandadas.length - 1].codigo;
      const errado = certo === '123456' ? '654321' : '123456';
      doRoteiro('recusa · código errado', await recusa(l.quemE.conferir(l.marina, l.CENTRO, caio, errado, HOJE)));
      await aberto('caio, código errado', caio);
      doRoteiro('conferir · gerente', await l.quemE.conferir(l.marina, l.CENTRO, caio, certo, HOJE));
      await aberto('caio, conferido', caio);
      doRoteiro('lista · gerente, documento visto', await gerencia());

      doRoteiro('lembrar · ninguém ligado', await l.pedidos.lembrar(l.paulo, null, fabi, await versao(fabi), HOJE));
      await aberto('fabi, lembrada', fabi);
      doRoteiro('separei · gerente', await l.pedidos.separei(l.marina, l.CENTRO, fabi, await pelaVersao(fabi, { onde: 'pendrive' as const, dia: '2027-05-19' }), HOJE));
      await aberto('fabi, separada', fabi);
      doRoteiro('lista · gerente, tudo feito', await gerencia());
    });

    it('com o WhatsApp ligado ao Mister, a tela diz que o aviso sai', async () => {
      await insere(l.pool, 'modulo_ativacao', { tenant_id: l.T, modulo: 'mister', ativo: true });
      for (const [n, u] of [l.paulo, l.marina].entries()) {
        await insere(l.pool, 'mister_vinculo', { tenant_id: l.T, colaborador_id: u.colaboradorId, telefone: `551190000001${n}`, ligado_em: new Date('2026-01-01T12:00:00Z') });
      }
      const antes = process.env.MISTER_AVISOS_LIGADOS;
      process.env.MISTER_AVISOS_LIGADOS = '1';
      try {
        const g = await criar({ nome: 'Otto Braga', quer: 'gravacao', gravadoDia: '2027-05-18', gravadoDe: '12:00', gravadoAte: '13:00', gravadoOnde: 'caixa', guardaDias: 30 });
        doRoteiro('lembrar · alguém recebe', await l.pedidos.lembrar(l.paulo, null, g.id, g.versao, HOJE));
        doRoteiro('separei · o presidente recebe', await l.pedidos.separei(l.marina, l.CENTRO, g.id, await pelaVersao(g.id, { onde: 'computador' as const, dia: '2027-05-19' }), HOJE));
        await l.q(`delete from dados_pedido where id = $1`, [g.id]);
      } finally {
        if (antes === undefined) delete process.env.MISTER_AVISOS_LIGADOS;
        else process.env.MISTER_AVISOS_LIGADOS = antes;
      }
    });

    it('a cópia impressa e a gravação entregue', async () => {
      const { caio, fabi } = s.ids;
      doRoteiro('copia · impressa', await l.copia.entregar(l.paulo, null, caio, await pelaVersao(caio, { como: 'impressa' as const, escrito: `entregar ${await numero(caio)}`, pin: PIN }), HOJE));
      await aberto('caio, cópia impressa', caio);
      const entrega = await pelaVersao(fabi, { a: 'policia' as const, papel: 'Ofício 1234/2027', recebeu: 'Investigador Nunes', dia: '2027-05-19', pin: PIN });
      doRoteiro('entregar gravação', await l.gravacao.entregar(l.paulo, null, fabi, entrega, { buffer: FOTO }, HOJE));
      await aberto('fabi, entregue', fabi);
    });

    it('apagar: o pedido em andamento segura, o cashback é avisado, e a resposta vai ou não vai', async () => {
      const { bruna, talita } = s.ids;
      const visto = (id: string) => l.leitura.abrir(l.paulo, null, id, HOJE).then((g) => g.contagem!);
      const corpo = async (id: string, mais: object = {}) => pelaVersao(id, { visto: await visto(id), escrito: `apagar ${await numero(id)}`, pin: PIN, ...mais }) as Promise<any>;
      const apagar = async (id: string, mais: object = {}) => l.apagar.apagar(l.paulo, null, id, await corpo(id, mais), HOJE);

      const andando = await insere(l.pool, 'pedido_externo', {
        tenant_id: l.T, unidade_id: l.CENTRO, canal: 'cardapio', status: 'novo', numero: 84, cliente_id: s.pessoas.bruna, cliente_nome: 'Bruna Teles', cliente_telefone: FONES.bruna, itens: '[]', total: 30,
      });
      await aberto('bruna, com pedido andando', bruna);
      doRoteiro('recusa · pedido em andamento', await recusa(apagar(bruna)));
      await l.q(`delete from pedido_externo where id = $1`, [andando.id]);
      doRoteiro('recusa · PIN errado', await recusa(apagar(bruna, { pin: PIN_ERRADO })));
      const outra = { ...(await visto(bruna)), enderecos: 9 };
      doRoteiro('recusa · a contagem mudou', await recusa(apagar(bruna, { visto: outra })));
      doRoteiro('recusa · mudou', await recusa(apagar(bruna, { versao: 1 })));

      const { cashback } = (await l.leitura.abrir(l.paulo, null, bruna, HOJE)).textos;
      const avisar = async () => l.apagar.avisarDoCashback(l.paulo, null, bruna, await pelaVersao(bruna, { texto: cashback!, escrito: `enviar ${await numero(bruna)}` }), HOJE);
      l.envio.cloud = 'nao_sai';
      doRoteiro('cashback · não foi', await avisar());
      l.envio.cloud = 'sai';
      doRoteiro('cashback · foi', await avisar());
      await aberto('bruna, avisada', bruna);
      doRoteiro('apagar · a resposta foi', await apagar(bruna));
      await aberto('bruna, apagada', bruna);
      l.envio.cloud = 'nao_sai';
      doRoteiro('apagar · a resposta não foi', await apagar(talita));
      await aberto('talita, apagada', talita);
      doRoteiro('lista · depois', await lista());
    });

    it('alguém pediu: com o cadastro achado, até a cópia por link; e a página que ela abre', async () => {
      await insere(l.pool, 'cliente', { tenant_id: l.T, nome: 'Eulália Campos', telefone: FONE_DA_LIA });
      const feito = await criar({ nome: 'Lia Campos', quer: 'copia', telefone: FONE_DA_LIA });
      const { id } = feito;
      doRoteiro('criar · achou', feito);
      doRoteiro('recusa · já aberto', await recusa(criar({ nome: 'Lia Campos', quer: 'copia', telefone: FONE_DA_LIA })));
      await aberto('lia', id);
      Object.assign(l.envio, { cloud: 'nao_sai', qr: 'nao_sai', cardapio: 'nao_sai' });
      doRoteiro('codigo · não foi', await l.quemE.mandar(l.paulo, null, id, await versao(id), HOJE));
      doRoteiro('documento · não é ela', await l.pedidos.documento(l.paulo, null, id, await pelaVersao(id, { ehEla: false, dia: '2027-05-19' }), HOJE));
      await aberto('lia, sem conferir', id);
      doRoteiro('documento · é ela', await l.pedidos.documento(l.paulo, null, id, await pelaVersao(id, { ehEla: true, dia: '2027-05-19' }), HOJE));
      await aberto('lia, conferida', id);

      const entrega = await pelaVersao(id, { como: 'link' as const, escrito: `entregar ${await numero(id)}`, pin: PIN });
      const { link } = await l.copia.entregar(l.paulo, null, id, entrega, HOJE);
      const endereco = link!.url.split('/d/')[1];
      await l.naHora(id, HOJE);
      // Repetido, o mesmo link e o mesmo código, já com o prazo contado de 19/05.
      const repetida = await l.copia.entregar(l.paulo, null, id, entrega, HOJE);
      const comOLinkDoArquivo = { ...repetida.link!, url: LINK.url, codigo: CODIGO_DO_LINK, texto: repetida.link!.texto.replace(repetida.link!.url, LINK.url) };
      expect(repetida.link).toMatchObject({ url: link!.url, codigo: link!.codigo });
      doRoteiro('copia · por link', { ...repetida, link: comOLinkDoArquivo });
      await aberto('lia, cópia por link', id);

      doRoteiro('link', await l.copiaPublica.ver(endereco, HOJE));
      const errar = () => recusa(l.copiaPublica.abrir(endereco, { codigo: 'ZZZZ-9999' }));
      doRoteiro('recusa · código do link', await errar());
      for (let n = 0; n < 3; n++) await errar();
      doRoteiro('recusa · o link travou', await errar());
      doRoteiro('recusa · o link não abre', await recusa(l.copiaPublica.ver(endereco, HOJE)));
      await aberto('lia, link travado', id);
    });

    it('alguém pediu: sem o cadastro, que se acha depois, e o pedido que se encerra', async () => {
      await insere(l.pool, 'cliente', { tenant_id: l.T, nome: 'Rui Barros', telefone: FONE_DO_RUI });
      const feito = await criar({ nome: 'Rui Barros', quer: 'apagar', telefone: '11900000099' });
      const { id } = feito;
      doRoteiro('criar · não achou', feito);
      await aberto('rui', id);
      doRoteiro('recusa · cadastro não achado', await recusa(l.pedidos.ligar(l.paulo, null, id, await pelaVersao(id, { telefone: '11900000098' }), HOJE)));
      doRoteiro('cadastro', await l.pedidos.ligar(l.paulo, null, id, await pelaVersao(id, { telefone: FONE_DO_RUI }), HOJE));
      await aberto('rui, achado', id);
      doRoteiro('codigo · foi', await l.quemE.mandar(l.paulo, null, id, await versao(id), HOJE));
      await l.naHora(id, HOJE);
      doRoteiro('conferir', await l.quemE.conferir(l.paulo, null, id, l.mandadas[l.mandadas.length - 1].codigo, HOJE));
      await aberto('rui, conferido', id);
      doRoteiro('fechar', await l.pedidos.fechar(l.paulo, null, id, await pelaVersao(id, { como: 'desistiu' as const }), HOJE));
      await aberto('rui, encerrado', id);
    });

    it('corrigir: o nome certo vai para o cadastro', async () => {
      await insere(l.pool, 'cliente', { tenant_id: l.T, nome: 'Ines Prates', telefone: FONE_DA_INES });
      const { id } = await criar({ nome: 'Inês Prates', quer: 'corrigir', telefone: FONE_DA_INES });
      await conferirPeloCodigo(l, id, HOJE);
      await aberto('ines, conferida', id);
      doRoteiro('corrigi', await l.pedidos.fechar(l.paulo, null, id, await pelaVersao(id, { como: 'corrigido' as const, nome: 'Inês Prates' }), HOJE));
      await aberto('ines, corrigida', id);
    });

    it('os ajustes salvos, o que outra pessoa mudou antes, e o PIN que travou', async () => {
      const { versao: v } = await l.ajustes.ver(l.paulo, HOJE);
      const salvar = (d: object) => l.ajustes.salvar(l.paulo, { versao: v, ...d } as any, HOJE);
      await salvar({ folgaDias: 3, porOnde: 'dois', email: 'dados@loja.exemplo' });
      await l.q(`update dados_ajuste set updated_at = $2 where tenant_id = $1`, [l.T, HOJE]);
      doRoteiro('ajustes · salvos', await l.ajustes.ver(l.paulo, HOJE));
      doRoteiro('recusa · ajustes mudaram', await recusa(salvar({ folgaDias: 7 })));

      const { pin_hash, frase } = (await l.q(`select pin_hash, frase from mister_aprovacao where tenant_id = $1`, [l.T]))[0];
      await insere(l.pool, 'mister_aprovacao', { tenant_id: l.T, colaborador_id: l.sonia.colaboradorId, pin_hash, frase });
      const errar = (pedido: string) => recusa(l.pin.conferir(l.sonia, `pedido:${pedido}`, PIN_ERRADO));
      for (let n = 0; n < 4; n++) await errar(s.ids.bruna);
      doRoteiro('recusa · PIN bloqueado neste pedido', await errar(s.ids.bruna));
      for (let n = 0; n < 5; n++) await errar(s.ids.talita);
      doRoteiro('recusa · PIN travado no dia', await errar(s.ids.caio));
    });
  });
}

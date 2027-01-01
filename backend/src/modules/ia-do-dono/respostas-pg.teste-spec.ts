import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { hojeISO, somarDias } from '../../common/data';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { comCardapio, naPortaDosAssistentes } from '../assistentes-de-ia/assistentes-pg.teste-spec';
import { comOGoogleDeMentira, ligarAoGoogle, semanaNoGoogle } from '../assistentes-de-ia/google/google-da-vitrine-pg.teste-spec';
import { GoogleDaVitrineRotina } from '../assistentes-de-ia/google/google-da-vitrine.rotina';
import { GoogleDeMentira, RECUSA } from '../avaliacoes-resposta/google/google-de-mentira.teste-spec';
import { comPin } from '../mister/autorizacoes/semente.teste-spec';
import type { Bancada } from '../mister/quadro/bancada.teste-spec';
import { batizar, DUAS_LOJAS, pelaPorta } from '../mister/respostas-pg.teste-spec';
import { abrirAChave, clienteDaIa, pedidoDe, PIN, provaNova, type ClienteDaIa, type LigacaoDeTeste, type PortaDeTeste } from './a-porta.teste-spec';
import { as, semente } from './semente-da-loja.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS RESPOSTAS DO ROTEIRO DE TELA `ia-do-dono.mjs`: o que as rotas do cartão "Assistentes de IA" e da IA do dono devolvem num banco de verdade, com
// nomes inventados. Com GRAVAR_RESPOSTAS=1 grava; sem isso, reprova se um campo mudou de um lado só (V47). Para gravar: `ia-do-dono-pg.spec` com
// `-t "respostas do roteiro"`.

const GERENTE = { relatorios_vendas: true, estoque: true } as any;
/** O endereço da ligação e o código da volta nascem sorteados: no arquivo vão dois textos que não abrem nada. */
const semSegredo = (resposta: unknown): unknown =>
  JSON.parse(JSON.stringify(resposta).replace(/\/conector\/[\w-]{43}/g, '/conector/endereco-de-exemplo').replace(/([?&])code=[\w-]+/g, '$1code=codigo-de-exemplo'));

export function provaDasRespostas(bancada: () => Bancada, porta: () => PortaDeTeste): void {
  describe('respostas do roteiro: os assistentes de IA e a IA do dono', () => {
    let b: Bancada, c: ClienteDaIa, fechar: () => void, guardar: (nome: string, resposta: unknown) => void;
    const hoje = hojeISO(), ontem = somarDias(hoje, -1);
    beforeAll(() => {
      fechar = abrirAChave();
      b = bancada();
      c = clienteDaIa(b, porta);
      const noArquivo = respostasDoRoteiro('ia-do-dono-respostas.json');
      guardar = (nome, resposta) => noArquivo(nome, semSegredo(resposta));
    });
    afterAll(() => fechar());

    const recusa = async (nome: string, fazer: () => Promise<unknown>) => {
      const e = await fazer().then(() => null, (x) => x);
      if (typeof e?.getResponse !== 'function') throw e ?? new Error(`${nome}: não recusou`);
      guardar(`recusa · ${nome}`, pelaPorta(e));
    };

    it('o cartão "Assistentes de IA"', async () => {
      const casa = await batizar(b, await b.novaCasa(2), DUAS_LOJAS), ana = casa.presidente;
      const p = naPortaDosAssistentes(b);
      const [centro, vila] = [await comCardapio(b, casa, casa.lojas[0].id), await comCardapio(b, casa, casa.lojas[1].id, { horarios: '[]', contato_loja: '(11) 90000-0000' })];
      for (const [nome, descricao] of [['X-salada', 'Pão, carne, queijo e salada'], ['X-bacon', null], ['Suco de laranja', null]])
        await b.inserir('produto', { tenant_id: casa.tenantId, nome, descricao, ativo: true, preco_venda: '20.00' });
      const marina = await b.pessoa(casa, 'gerente', { loja: casa.lojas[1].id, nome: 'Marina Lopes' });
      guardar('cartão · ninguém chegou', await p.cartao(ana));
      for (const [k, assistente, vezes] of [[centro, 'chatgpt', 5], [vila, 'muse', 2]] as const) for (let i = 0; i < vezes; i++) await p.chegou(k.token, { assistente });
      guardar('cartão · gerente', await p.cartao(marina));
      guardar('pedido · feito', await p.pedir(marina, { item: 'horario' }));
      guardar('pedido · repetido', await p.pedir(marina, { item: 'horario' }));
      guardar('cartão · gerente, já pediu', await p.cartao(marina));
      const doPresidente = await p.cartao(ana);
      guardar('cartão · presidente', doPresidente);
      guardar('leem · tirou', await p.mudar(ana, centro.id, { leem: false }));
      guardar('cartão · uma loja fora', await p.cartao(ana));
      guardar('pedido · resolvido', await p.responder(ana, doPresidente.pedidos[0].id, { situacao: 'feito' }));
      await recusa('o pedido já foi respondido', () => p.responder(ana, doPresidente.pedidos[0].id, { situacao: 'agora_nao' }));
    });

    it('o cartão com o Google ao lado, e as correções', async () => {
      const g = new GoogleDeMentira(), desfazer = comOGoogleDeMentira(b, g);
      try {
        const casa = await batizar(b, await b.novaCasa(2), DUAS_LOJAS), ana = casa.presidente, [centro, vila] = casa.lojas;
        const p = naPortaDosAssistentes(b), ler = (agora = Date.now()) => b.peca(GoogleDaVitrineRotina).volta(agora, casa.tenantId);
        const cartao = async (nome: string, u: AuthUser = ana) => guardar(`cartão · Google, ${nome}`, await p.cartao(u));
        await comCardapio(b, casa, centro.id, { whatsapp: '(21) 5555-0140' });
        await comCardapio(b, casa, vila.id, { whatsapp: '(21) 5555-0172' });
        // De hoje até depois de amanhã: o feriado do cartão é sempre este, em qualquer dia do ano em que se grave.
        for (const loja of [centro, vila])
          await b.inserir('horario_especial', { tenant_id: casa.tenantId, unidade_id: loja.id, data: hoje, data_fim: somarDias(hoje, 2), nome: 'Folga da casa', funcionamento: 'fechada' });
        const marina = await b.pessoa(casa, 'gerente', { loja: vila.id, nome: 'Marina Lopes' });

        await cartao('nenhuma ligada');
        await ligarAoGoogle(b, casa, 0);
        await ligarAoGoogle(b, casa, 1, { perfil: 'accounts/11/locations/22' });
        await cartao('ainda sem leitura');
        g.recusar = { parte: ':getGoogleUpdated', com: RECUSA.cotaZero };
        await ler();
        await cartao('esperando');
        g.recusar = null;

        const semana = semanaNoGoogle('18:00', '23:30');
        semana.periods[4].closeTime = { hours: 22 };
        g.mostrados['locations/21'] = { location: { regularHours: semana, phoneNumbers: { primaryPhone: '(21) 5555-0140' } } };
        g.mostrados['locations/22'] = { location: { regularHours: semanaNoGoogle('18:00', '23:30'), phoneNumbers: { primaryPhone: '(21) 5555-0199' } }, diffMask: 'phoneNumbers' };
        await b.q(`update assistente_google set avaliar_em = clock_timestamp() - interval '1 minute' where tenant_id = $1`, [casa.tenantId]);
        await ler();
        await cartao('presidente');
        await cartao('gerente', marina);

        const horario = { unidadeId: centro.id, item: 'horario' }, feriado = { unidadeId: centro.id, item: 'feriado' }, telefone = { unidadeId: vila.id, item: 'telefone' };
        const { marca } = (await p.cartao(ana)).fatos.find((x: any) => x.item === 'horario' && x.unidadeId === centro.id);
        guardar('deixar · assim', await p.deixar(ana, { ...horario, deixar: true, marca }));
        await cartao('deixado');
        await recusa('a diferença mudou', () => p.deixar(ana, { ...horario, deixar: true, marca: 'f'.repeat(32) }));
        guardar('deixar · voltou a comparar', await p.deixar(ana, { ...horario, deixar: false }));
        const ver = async (nome: string, alvo: object): Promise<any> => {
          const r = await p.previa(ana, alvo);
          guardar(`google · prévia, ${nome}`, r);
          return r;
        };
        await ver('sem o PIN', telefone);
        await comPin(b, ana);
        const [h, f, t] = [await ver('o horário', horario), await ver('o feriado', feriado), await ver('o telefone', telefone)];
        const mandar = (alvo: object, previa: any, o: object = {}) => p.corrigir(ana, { ...alvo, chave: randomUUID(), marca: previa.marca, pin: PIN, ...o });
        await recusa('o PIN errado no Google', () => mandar(telefone, t, { pin: '730952' }));
        await recusa('o Google mudou no meio', () => mandar(telefone, h));
        g.publicaNaHora = false;
        const chave = randomUUID();
        guardar('google · mandou', await mandar(telefone, t, { chave }));
        guardar('google · mandou, de novo', await mandar(telefone, t, { chave }));
        g.recusar = { parte: '?updateMask=regularHours', com: 'cai' };
        guardar('google · não se sabe', await mandar(horario, h));
        g.recusar = { parte: '?updateMask=specialHours', com: RECUSA.texto };
        guardar('google · o Google não aceitou', await mandar(feriado, f));
        await cartao('depois de corrigir');
        g.recusar = { parte: ':getGoogleUpdated', com: RECUSA.fora };
        await recusa('o Google fora do ar', () => p.previa(ana, telefone));
        g.recusar = null;
        // Dois dias depois, ele ainda mostra o de antes.
        await ler(Date.now() + 2 * 86_400_000);
        await cartao('não mudou');
        g.mostrados['locations/22'].location.phoneNumbers.primaryPhone = '(21) 5555-0172';
        await recusa('o Google já está igual', () => p.previa(ana, telefone));
        await b.q(`update avaliacao_google set situacao = 'caiu' where tenant_id = $1 and unidade_id = $2`, [casa.tenantId, centro.id]);
        await cartao('uma caiu');
        await recusa('a ligação com o Google caiu', () => p.previa(ana, horario));
      } finally {
        desfazer();
      }
    });

    it('as ligações, as decisões e o que ela leu', async () => {
      const casa = await batizar(b, await b.novaCasa(2), DUAS_LOJAS), ana = casa.presidente, [centro, vila] = casa.lojas;
      const quadro = async (nome: string, u: AuthUser = ana) => guardar(`quadro · ${nome}`, await c.naTela('quadro', u));
      const na = (metodo: string, l: { id: string }, body?: unknown) => c.naTela(metodo, ana, { params: { id: l.id }, body });
      const versao = async (l: { id: string }): Promise<number> => (await c.linha(l.id)).versao;

      await quadro('sem o PIN');
      await comPin(b, ana);
      await quadro('nenhuma ainda');
      guardar('consultas · nenhuma', await c.naTela('consultas', ana, { query: {} }));

      const marina = await b.pessoa(casa, 'gerente', { loja: vila.id, nome: 'Marina Lopes', permissoes: GERENTE });
      const carlos = await b.pessoa(casa, 'gerente', { loja: centro.id, nome: 'Carlos Lima', permissoes: GERENTE });
      const paulo = await b.pessoa(casa, 'gerente', { loja: centro.id, nome: 'Paulo Dias', permissoes: GERENTE });
      const corpo = { id: randomUUID(), ia: 'claude', pessoaId: ana.colaboradorId, assuntos: ['vendas', 'pedidos', 'estoque'], entendi: true, pin: PIN };
      const criada = await c.naTela('criar', ana, { body: corpo });
      guardar('feito · ligou', criada);
      guardar('feito · já estava ligada', await c.naTela('criar', ana, { body: corpo }));
      const daAna: LigacaoDeTeste = { id: criada.id, ia: 'claude', endereco: criada.endereco, dona: ana };

      // Um dia de loja, e a IA perguntando de tudo.
      const s = semente(b, casa), queijo = await s.produto('Queijo quente');
      for (const [canal, total] of [[undefined, 420], [undefined, 185], ['cardapio', 96], ['ifood', 310], ['99food', 74]] as const) await s.venda({ loja: centro.id, quando: as(ontem, '20:15'), total, canal, produtos: [[queijo, 2]] });
      await s.venda({ loja: vila.id, quando: as(ontem, '19:40'), total: 260, produtos: [[queijo, 3]] });
      await s.insumo('Queijo prato', centro.id, 1, 5);
      await s.insumo('Pão de hambúrguer', centro.id, 200, 80, 'un');
      await s.conta(centro.id, somarDias(hoje, 3), 480);
      const acesso = (await c.entrar(daAna)).access_token;
      const perguntar = (nome: string, args: Record<string, unknown> = {}) => c.consultar(daAna, acesso, nome, args);
      for (let i = 0; i < 26; i++) await perguntar('estoque');
      for (const [nome, args] of [['clientes', {}], ['cancelar_pedido', {}], ['contas', {}], ['pedidos', { periodo: 'ontem', ver: 'mais_vendidos' }], ['pedidos', { periodo: 'ontem' }], ['vendas', { periodo: 'ontem' }]] as const) await perguntar(nome, args);

      const daMarina = await c.ligar(ana, { dona: marina, assuntos: ['pedidos', 'estoque'] });
      await c.consultar(daMarina, (await c.entrar(daMarina)).access_token, 'pedidos', { loja: centro.nome });
      const parada = await c.ligar(ana, { ia: 'chatgpt', assuntos: ['vendas'] }), daParada = (await c.entrar(parada)).access_token;
      await b.q(`update ia_dono_ligacao set usos = array(select clock_timestamp() - interval '9 minutes' from generate_series(1, 60)) where id = $1`, [parada.id]);
      await c.consultar(parada, daParada, 'vendas');
      const peloCodigo = await c.ligar(ana, { assuntos: ['estoque'] }), a = await c.autorizar(peloCodigo);
      for (let i = 0; i < 2; i++) await c.trocar(peloCodigo, a.codigo, a.verificador);
      const vencendo = await c.ligar(ana, { ia: 'chatgpt', assuntos: ['vendas', 'contas'] }), vencida = await c.ligar(ana, { assuntos: ['pedidos'] });
      await c.noPrazo(vencendo.id, -83, 7);
      await c.noPrazo(vencida.id, -100, -10);
      await c.ligar(ana, { dona: paulo, assuntos: ['pedidos'] });
      await b.q(`update colaborador set status = 'bloqueado' where id = $1`, [paulo.colaboradorId]);
      // Uma que não terminou, e outra de dias atrás: a hora de cada uma é a do banco, e só aqui ela muda.
      await b.inserir('ia_dono_consulta', { tenant_id: casa.tenantId, ligacao_id: daMarina.id, assunto: 'estoque', titulo: 'Uma consulta que não terminou', desfecho: 'falhou' });
      await b.q(`begin; set local session_replication_role = replica; update ia_dono_consulta set em = em - interval '3 days' where ligacao_id = '${daMarina.id}' and desfecho = 'nao'; commit`);

      await quadro('gerente, nada pedido', carlos);
      guardar('feito · pediu', await c.naTela('pedir', carlos, { body: { ia: 'claude' } }));
      await quadro('gerente, já pediu', carlos);
      await quadro('presidente');
      const ver = async (nome: string, query: Record<string, string> = {}) => guardar(`consultas · ${nome}`, await c.naTela('consultas', ana, { query }));
      await ver('todas');
      await ver('a segunda página', { pagina: '2' });
      for (const situacao of ['ok', 'parte', 'nao', 'parada', 'falhou']) await ver(situacao, { situacao });
      await ver('só as da Marina', { ligacao: daMarina.id });
      await ver('busca por queijo', { busca: 'queijo que não existe' });
      await ver('busca pelo que mais saiu', { busca: 'mais saiu' });

      // A página de autorizar, com a conta da pessoa.
      const pedido = pedidoDe('claude', daAna.endereco, provaNova().desafio);
      guardar('autorizar · o pedido', await c.naTela('ler', ana, { body: pedido }));
      guardar('autorizar · sim', await c.naTela('autorizar', ana, { body: { ...pedido, resposta: 'autorizar' } }));
      guardar('autorizar · não', await c.naTela('autorizar', ana, { body: { ...pedido, resposta: 'nao' } }));
      await recusa('o pedido não vale', () => c.naTela('ler', ana, { body: { ...pedido, redirect_uri: 'https://exemplo.com/volta' } }));
      await recusa('a ligação é de outra pessoa', () => c.naTela('ler', marina, { body: pedido }));
      await recusa('a ligação está parada', () => c.naTela('ler', ana, { body: pedidoDe('chatgpt', parada.endereco, provaNova().desafio) }));

      // As recusas que a tela resolve sem sair do lugar, e depois cada decisão.
      await recusa('PIN errado', async () => na('renovar', vencendo, { versao: await versao(vencendo), pin: '730952' }));
      await recusa('a tela está velha', () => na('mudar', daMarina, { assuntos: ['estoque'], versao: 99, pin: PIN }));
      guardar('feito · renovou', await na('renovar', vencendo, { versao: await versao(vencendo), pin: PIN }));
      guardar('feito · mudou', await na('mudar', daMarina, { assuntos: ['estoque'], versao: await versao(daMarina), pin: PIN }));
      guardar('feito · religou', await na('religar', parada, { porque: 'pergunta', versao: await versao(parada), pin: PIN }));
      guardar('feito · religou, e autoriza de novo', await na('religar', peloCodigo, { versao: await versao(peloCodigo), pin: PIN }));
      guardar('feito · desligou', await na('desligar', daMarina));
      const { pedidos } = await c.naTela('quadro', ana);
      guardar('feito · agora não', await c.naTela('recusar', ana, { params: { id: pedidos[0].id } }));
      await recusa('os ajustes mudaram', () => c.naTela('ajustar', ana, { body: { valeDias: 90, limiteHora: 60, venda99: false, versao: 7 } }));
      guardar('feito · ajustou', await c.naTela('ajustar', ana, { body: { valeDias: 90, limiteHora: 60, venda99: true, versao: 0, pin: PIN } }));
      await quadro('depois das decisões');
    }, 120_000);

    it('com a porta fechada, a tela recebe o mesmo 404 de sempre', async () => {
      const casa = await b.novaCasa(1), antes = process.env.IA_DO_DONO;
      delete process.env.IA_DO_DONO;
      try {
        await recusa('a porta fechada', () => c.naTela('quadro', casa.presidente));
      } finally {
        process.env.IA_DO_DONO = antes;
      }
    });
  });
}

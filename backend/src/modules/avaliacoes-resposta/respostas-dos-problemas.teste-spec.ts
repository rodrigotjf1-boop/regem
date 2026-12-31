// SÓ PARA SPECS — as respostas que o roteiro de tela de quem teve problema, do registro do mês e dos ajustes (`frontend/roteiros/quem-teve-problema.mjs`)
// usa no lugar do servidor. Para gravar tudo de novo, a spec inteira (`avaliacoes-pg.spec.ts`) com GRAVAR_RESPOSTAS=1.
//
// Sete mundos: as pessoas do desenho, os casos à parte, o que o WhatsApp não confirmou, sem limite nem WhatsApp, a lista comprida, o registro do mês
// e os ajustes.
import { randomUUID } from 'node:crypto';
import { somarDias } from '../../common/data';
import type { Como } from './api-das-avaliacoes.teste-spec';
import { HOJE, naLoja, type BancoDasAvaliacoes } from './banco-das-avaliacoes.teste-spec';
import { comLimite as doFiltro, passarOsMundos, type Mundo } from './mundos-do-roteiro.teste-spec';
import { comCardapio, comLimite, comWhatsapp, desculpaJaDada, osDoDesenho, pessoa, vendeu, type PessoaDoTeste } from './problemas/cenario-dos-problemas.teste-spec';
import { registroDoDesenho } from './registro/registro-pg.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const P = '/quem-teve-problema';
const TELA = `GET ${P}`;
const UMA = `GET ${P}/:id`;
const BRINDES = `GET ${P}/:id/brindes`;
const MANDAR = `POST ${P}/:id/mandar`;
const REGISTRO = 'GET /reclamacoes-do-mes';
const ANOTADA = `${REGISTRO}/anotadas/:id`;
const ANOTAR = 'POST /reclamacoes-do-mes/anotadas';
const AJUSTES = '/avaliacoes-ajustes';
const PIN = '482913';
const FILTROS = ['', 'sit=mandar', 'sit=conferir', 'sit=fechada', 'sit=mandada', 'sit=voltou', 'sit=nao', 'motivo=atraso', 'busca=helena', 'busca=nada disso'];

export function provaDoRoteiroDosProblemas(banco: BancoDasAvaliacoes): void {
  it('as respostas do roteiro de quem teve problema, do registro e dos ajustes são as que a porta devolve', () =>
    passarOsMundos(banco, {
      arquivo: 'quem-teve-problema-respostas.json', areas: { delivery: true, pedidos: true }, frases: 150,
      mundos: [asPessoasDoDesenho, osCasosAParte, oWhatsappQueNaoConfirma, semLimiteNemWhatsapp, aPagaComOGerente, aListaComprida, oRegistroDoMes, osAjustes],
    }));
}

const em = (x: PessoaDoTeste, corpo?: object): Como => ({ vai: [x.pedidoId], ...(corpo ? { corpo } : {}) });
const agir = (qual: string): string => `POST ${P}/:id/${qual}`;
/** O toque em "Mandar" como a tela o faz, com o que a gaveta mostrava. */
const toque = (g: any, o: object = {}): object => ({ pedido: randomUUID(), versao: g.versao, texto: g.mensagem?.texto ?? '', brinde: '', marca: '', paga: false, ...o });
const comBrinde = (g: any, o: object = {}): object => toque(g, { brinde: g.junto.brinde.chave, marca: g.junto.brinde.marca, pin: PIN, ...o });

// ─── 1. as pessoas do desenho, e a desculpa que sai ─────────────────────────────

async function asPessoasDoDesenho(m: Mundo): Promise<void> {
  const { banco, quem, certo, recusa, varias } = m;
  const { presidente: PR, gerente: G, gerenteDoNorte: N } = quem;
  await comWhatsapp(banco, { modelo: 'aprovado' });
  await comLimite(banco);
  const produtos = await comCardapio(banco);
  await vendeu(banco, banco.norte, produtos.batata, 9);
  await vendeu(banco, banco.norte, produtos.pudim, 5);
  const { de } = await osDoDesenho(banco, { Marina: G.colaboradorId, Paulo: N.colaboradorId });
  await banco.comPin(PR, PIN);

  const telas = await varias('telas', PR, TELA, FILTROS.map((f) => [f, doFiltro(f)] as const));
  expect(telas[''].contagem).toEqual({ todos: 9, mandar: 2, conferir: 1, fechada: 1, mandada: 2, voltou: 3, nao: 0 });
  await certo('tela · gerente', N, TELA, doFiltro(''));
  const g = await varias('gavetas', PR, UMA, Object.entries(de).map(([apelido, x]) => [apelido, em(x)] as const));
  const daNara = Object.entries(de).filter(([apelido]) => ['1', '3'].includes(apelido));
  await varias('gavetas · gerente', N, UMA, daNara.map(([apelido, x]) => [apelido, em(x)] as const));
  await certo('brindes', PR, BRINDES, em(de['1']));
  await certo('brindes · gerente', N, BRINDES, em(de['1']));
  await certo('pin · com o PIN', PR, `GET ${P}/aprovacao`);
  await certo('pin · sem o PIN', N, `GET ${P}/aprovacao`);
  await recusa('recusa · não existe mais', 'PROBLEMA_NAO_ENCONTRADO', PR, UMA, { vai: [randomUUID()] });

  // Com o brinde: o PIN errado, o texto que promete, a tela velha, a que saiu e a que outra pessoa já tinha mandado.
  await recusa('recusa · PIN errado', 'PIN_ERRADO', PR, MANDAR, em(de['1'], comBrinde(g['1'], { pin: '111111' })));
  await recusa('recusa · texto que promete', 'TEXTO_RECUSADO', PR, MANDAR, em(de['1'], comBrinde(g['1'], { texto: 'Desculpe pelo atraso. Você ganha R$ 50,00 no próximo pedido.' })));
  await recusa('recusa · mudou', 'PROBLEMA_MUDOU', PR, MANDAR, em(de['1'], comBrinde(g['1'], { versao: 9 })));
  await recusa('recusa · o brinde mudou', 'BRINDE_MUDOU', PR, MANDAR, em(de['1'], comBrinde(g['1'], { marca: '0'.repeat(16) })));
  expect((await certo('mandada · com o brinde', PR, MANDAR, em(de['1'], comBrinde(g['1'])))).sit).toBe('mandada');
  await recusa('recusa · já mandada', 'JA_MANDADA', PR, MANDAR, em(de['1'], comBrinde(g['1'], { versao: 2 })));
  await certo('tela · depois da Helena', PR, TELA, doFiltro(''));
  expect((await certo('mandada · só a desculpa', PR, MANDAR, em(de['2'], toque(g['2'])))).desculpa.brinde).toBeNull();

  // Falta conferir: a foto, e o que a cozinha disse.
  const foto = await certo('foto pedida', PR, agir('pedir-foto'), em(de['6'], { versao: g['6'].versao }));
  expect(foto.podePedirFoto).toBe(false);
  expect((await certo('cozinha · o erro foi nosso', PR, agir('conferir'), em(de['6'], { versao: foto.versao, resposta: 'saiu_sem' }))).sit).toBe('mandar');

  // A conversa que fechou: o gerente pede ao presidente, que espera, e depois manda a paga.
  const pedida = await certo('pedido ao presidente', N, agir('pedir-ao-presidente'), em(de['3'], { versao: g['3'].versao }));
  await certo('tela · o gerente pediu', PR, TELA, doFiltro(''));
  await certo('fechada · o gerente pediu', PR, UMA, em(de['3']));
  const esperando = await certo('esperando', PR, agir('esperar'), em(de['3'], { versao: pedida.versao }));
  expect((await certo('mandada · paga', PR, MANDAR, em(de['3'], toque(esperando, { texto: '', paga: true })))).desculpa.via).toBe('modelo');
  await certo('tela · depois de todas', PR, TELA, doFiltro(''));

  // O limite, na janela dele.
  const { versao } = telas[''].limite;
  const novo = { caso: 2500, diasPorCliente: 60, dia: 10000, mes: 80000 };
  await recusa('recusa · o limite mudou', 'AJUSTE_MUDOU', PR, `POST ${P}/limite`, { corpo: { ...novo, versao: 9, pin: PIN } });
  await certo('limite · guardado', PR, `POST ${P}/limite`, { corpo: { ...novo, versao, pin: PIN } });
  await certo('tela · com o limite novo', PR, TELA, doFiltro(''));
}

// ─── 2. os casos à parte ──────────────────────────────────────────────────

const COMPRIDO = `<b>Péssimo</b> ${'demorou demais e ninguém avisou nada, '.repeat(4)}https://exemplo.example/${'x'.repeat(70)} <script>alert(1)</script>`;

async function osCasosAParte(m: Mundo): Promise<void> {
  const { banco, quem, certo, varias } = m;
  const { presidente: PR } = quem;
  const { T, centro, norte } = banco;
  await comWhatsapp(banco);
  await comLimite(banco);
  await comCardapio(banco);
  const de: Record<string, PessoaDoTeste> = {
    certo: await pessoa(banco, centro, { nome: 'Vera', pedido: '3101', motivo: 'faltou', hora: '21:01' }),
    ninguem: await pessoa(banco, centro, { nome: 'Caio', pedido: '3102', motivo: 'faltou', hora: '21:02' }),
    naoMandar: await pessoa(banco, centro, { nome: 'Bia', pedido: '3103', hora: '21:03' }),
    semAnalise: await pessoa(banco, norte, { nome: 'Otília', pedido: '3104', hora: '21:04' }),
    sair: await pessoa(banco, norte, { nome: 'Ivo', pedido: '3105', hora: '21:05', telefone: '21987661234' }),
    vencida: await pessoa(banco, centro, { nome: 'Lia', pedido: '3106', dia: somarDias(HOJE, -6) }),
    jaGanhou: await pessoa(banco, centro, { nome: 'Davi', pedido: '3107', hora: '21:07' }),
    comprida: await pessoa(banco, norte, { nome: `Maximiliana ${'Albuquerque '.repeat(5)}${'z'.repeat(40)}`, pedido: '3108', hora: '21:08', texto: COMPRIDO }),
    semModelo: await pessoa(banco, centro, { nome: 'Nina', pedido: '3109', dia: somarDias(HOJE, -2), motivo: 'murcha' }),
    saude: await pessoa(banco, centro, { nome: 'Enzo', pedido: '3110', hora: '21:10', caso: { mensagem: 'Passei mal depois de comer.' } }),
  };
  await banco.novo('cliente_escolha', { tenant_id: T, cliente_id: de.semAnalise.clienteId, escolha: 'nao_analisar', valor: true, origem: 'cardapio_perfil', em: naLoja('2027-01-05', '10:00') });
  await banco.novo('marketing_optout', { tenant_id: T, telefone: de.sair.telefone });
  await desculpaJaDada(banco, centro, { pedidoId: randomUUID(), clienteId: de.jaGanhou.clienteId, telefone: de.jaGanhou.telefone }, { dia: '2027-01-04', nome: 'Refrigerante lata', valor: 750 });
  const { deSaude, contagem } = await certo('tela · os casos à parte', PR, TELA, doFiltro(''));
  expect([deSaude, contagem.nao, contagem.conferir]).toEqual([1, 2, 2]);
  const g = await varias('à parte', PR, UMA, Object.entries(de).filter(([a]) => a !== 'saude').map(([a, x]) => [a, em(x)] as const));
  expect([g.semAnalise.quemE, g.sair.sit, g.vencida.podeEncerrar, g.semModelo.paga.modelo, g.jaGanhou.junto.brinde]).toEqual([null, 'nao', true, null, null]);

  await certo('cozinha · o pedido saiu certo', PR, agir('conferir'), em(de.certo, { versao: 0, resposta: 'saiu_certo' }));
  await certo('cozinha · ninguém lembra', PR, agir('conferir'), em(de.ninguem, { versao: 0, resposta: 'ninguem_lembra' }));
  const nao = await certo('não mandar', PR, agir('nao-mandar'), em(de.naoMandar, { versao: 0, motivo: 'nao_foi_erro' }));
  await certo('tela · depois do não mandar', PR, TELA, doFiltro(''));
  await certo('voltou atrás', PR, agir('voltar-atras'), em(de.naoMandar, { versao: nao.versao }));
  await certo('já falei', PR, agir('nao-mandar'), em(de.vencida, { versao: 0, motivo: 'falei' }));
  expect(await certo('modelo · pedido', PR, `POST ${P}/modelo`, { corpo: {} })).toEqual({ modelo: 'pendente' });
  await banco.novo('whatsapp_template', { tenant_id: T, nome: 'desculpa_do_pedido', categoria: 'UTILITY', idioma: 'pt_BR', corpo: 'x', status: 'pendente' });
  await certo('fechada · a Meta está lendo', PR, UMA, em(de.semModelo));
}

// ─── 3. o que o WhatsApp não confirmou ─────────────────────────────────────

async function oWhatsappQueNaoConfirma(m: Mundo): Promise<void> {
  const { banco, api, quem, certo, passo, recusa } = m;
  const { presidente: PR } = quem;
  await comWhatsapp(banco);
  const [recusada, chegou, naoChegou, fechou] = [
    await pessoa(banco, banco.centro, { nome: 'Joana', pedido: '3201', hora: '21:01' }), await pessoa(banco, banco.centro, { nome: 'Hugo', pedido: '3202', hora: '21:02' }),
    await pessoa(banco, banco.centro, { nome: 'Alice', pedido: '3203', hora: '21:03' }), await pessoa(banco, banco.centro, { nome: 'Raul', pedido: '3204', hora: '21:04' }),
  ];
  const ver = (nome: string, x: PessoaDoTeste) => certo(nome, PR, UMA, em(x));
  await certo('tela · por mandar', PR, TELA, doFiltro(''));
  const [a, b, c, d] = [await ver('por mandar · Joana', recusada), await ver('por mandar · Hugo', chegou), await passo(PR, UMA, em(naoChegou)), await ver('por mandar · Raul', fechou)];
  api.zap.diz = 'recusa';
  expect((await certo('não saiu', PR, MANDAR, em(recusada, toque(a)))).naoSaiu.motivo).toBe('O WhatsApp não aceitou a mensagem.');
  api.zap.diz = 'cai';
  const incerta = await certo('não confirmou', PR, MANDAR, em(chegou, toque(b)));
  expect(incerta.incerta).toBe(true);
  await certo('tela · não confirmou', PR, TELA, doFiltro(''));
  await certo('chegou', PR, agir('chegou'), em(chegou, { versao: incerta.versao, chegou: true }));
  const outra = await passo(PR, MANDAR, em(naoChegou, toque(c)));
  guardarAIncerta(m, outra);
  await certo('não chegou', PR, agir('chegou'), em(naoChegou, { versao: outra.versao, chegou: false }));
  // A conversa fechou com a gaveta aberta.
  jest.setSystemTime(new Date(naLoja(HOJE, '21:30')));
  await recusa('recusa · a conversa fechou', 'CONVERSA_FECHOU', PR, MANDAR, em(fechou, toque(d)));
}
const guardarAIncerta = ({ guardar }: Mundo, g: unknown): void => guardar('não confirmou · Alice', g);

// ─── 4. sem limite, sem WhatsApp, e só o presidente manda ────────────────────────

async function semLimiteNemWhatsapp(m: Mundo): Promise<void> {
  const { banco, quem, certo } = m;
  const { presidente: PR, gerenteDoNorte: N } = quem;
  await certo('tela · vazia', PR, TELA, doFiltro(''));
  const x = await pessoa(banco, banco.norte, { nome: 'Helena', pedido: '3301' });
  await certo('tela · sem o WhatsApp', PR, TELA, doFiltro(''));
  await comWhatsapp(banco);
  expect((await certo('tela · sem o limite', PR, TELA, doFiltro(''))).limite.definido).toBe(false);
  await certo('tela · gerente, sem o limite', N, TELA, doFiltro(''));
  await certo('gaveta · sem o limite', PR, UMA, em(x));
  await certo('brindes · nenhum', PR, BRINDES, em(x));
  await comLimite(banco, { quemManda: 'presidente' });
  await certo('tela · só o presidente manda', N, TELA, doFiltro(''));
  const g = await certo('gaveta · só o presidente manda', N, UMA, em(x));
  expect([g.podeMandar, g.podePedirAoPresidente]).toEqual([false, true]);
  await certo('gaveta · o gerente pediu', N, agir('pedir-ao-presidente'), em(x, { versao: g.versao }));
}

/** O presidente deixou o gerente mandar também com a conversa fechada: ele manda, e o preço não chega a ele. */
async function aPagaComOGerente({ banco, quem, certo }: Mundo): Promise<void> {
  await comWhatsapp(banco, { modelo: 'aprovado' });
  await comLimite(banco, { soConversaAberta: false });
  const x = await pessoa(banco, banco.norte, { nome: 'Helena', pedido: '3401', dia: somarDias(HOJE, -2), motivo: 'murcha' });
  await certo('tela · a paga com o gerente', quem.gerenteDoNorte, TELA, doFiltro(''));
  const g = await certo('fechada · a paga com o gerente', quem.gerenteDoNorte, UMA, em(x));
  expect([g.sit, g.podeMandar, g.paga.modelo, g.paga.preco]).toEqual(['fechada', true, 'aprovado', null]);
}

// ─── 5. a lista comprida ────────────────────────────────────────────────────

async function aListaComprida({ banco, quem, certo }: Mundo): Promise<void> {
  await comWhatsapp(banco);
  for (let i = 0; i < 53; i++) await pessoa(banco, banco.centro, { nome: `Pessoa ${String(i).padStart(2, '0')}`, pedido: String(4000 + i), dia: '2026-12-20', hora: `21:${String(i).padStart(2, '0')}`, falou: null });
  const primeira = await certo('tela · comprida', quem.presidente, TELA, doFiltro(''));
  const inteira = await certo('tela · comprida, até 100', quem.presidente, TELA, doFiltro('', 100));
  expect([primeira.itens.length, primeira.mais, inteira.itens.length, inteira.mais]).toEqual([50, true, 53, false]);
}

// ─── 6. o registro do mês ──────────────────────────────────────────────────

const DO_REGISTRO = ['', 'mes=anterior', 'sit=aberta', 'sit=resolvida', 'lugar=ifood', 'busca=cozinha', 'busca=nada disso'];

async function oRegistroDoMes(m: Mundo): Promise<void> {
  const { banco, quem, certo, passo, recusa, varias } = m;
  const { presidente: PR, gerenteDoNorte: N } = quem;
  await certo('registro · vazio', PR, REGISTRO, doFiltro(''));
  const anotar = (o: object): Como => ({ corpo: { tentativa: randomUUID(), lojaId: banco.centro.id, lugar: 'balcao', dia: '2027-01-12', hora: '12:40', oQue: 'Esperou na fila sem ser atendido', feito: '', resolvida: '', ...o } });
  await registroDoDesenho(banco, (o) => passo(PR, ANOTAR, anotar(o)));
  const telas = await varias('registro', PR, REGISTRO, DO_REGISTRO.map((f) => [f, doFiltro(f)] as const));
  await certo('registro · gerente', N, REGISTRO, doFiltro(''));
  const abrir = (t: any, tipo: string): { vai: string[] } => ({ vai: [t.itens.find((x: any) => x.tipo === tipo).id] });
  await certo('registro · a anotada', PR, ANOTADA, abrir(telas[''], 'anotada'));
  await certo('registro · o problema', PR, UMA, abrir(telas[''], 'problema'));
  await certo('registro · a avaliação', PR, 'GET /avaliacoes/:id', abrir(telas[''], 'avaliacao'));

  // A que a equipe anota: a aberta, a mudada, a que outra pessoa mudou no meio e a que saiu.
  await recusa('recusa · o nome no texto', 'RECLAMACAO_INVALIDA', PR, ANOTAR, anotar({ oQue: 'Ligar para 21 99999-0000' }));
  const nova = await certo('registro · anotada', PR, ANOTAR, anotar({}));
  await certo('registro · depois de anotar', PR, REGISTRO, doFiltro(''));
  await certo('registro · a nova', PR, ANOTADA, { vai: [nova.id] });
  const { lugar, dia, hora, oQue } = nova;
  const mudar = (versao: number): Como => ({ vai: [nova.id], corpo: { versao, lugar, dia, hora, oQue, feito: 'O gerente pediu desculpa na hora', resolvida: '2027-01-12' } });
  await certo('registro · mudada', PR, 'POST /reclamacoes-do-mes/anotadas/:id/mudar', mudar(nova.versao));
  await recusa('recusa · a reclamação mudou', 'RECLAMACAO_MUDOU', PR, 'POST /reclamacoes-do-mes/anotadas/:id/mudar', { vai: [nova.id], corpo: { ...(mudar(nova.versao).corpo as object), feito: 'A loja respondeu' } });
  await certo('registro · depois de mudar', PR, REGISTRO, doFiltro(''));
  const antiga = await certo('registro · anotada no mês passado', PR, ANOTAR, anotar({ dia: '2026-12-20', lugar: 'telefone' }));
  await certo('registro · o mês passado, com a nova', PR, REGISTRO, doFiltro('mes=anterior'));
  await certo('registro · tirada', PR, 'POST /reclamacoes-do-mes/anotadas/:id/tirar', { vai: [antiga.id], corpo: { versao: antiga.versao } });
}

// ─── 7. os ajustes ───────────────────────────────────────────────────────

async function osAjustes(m: Mundo): Promise<void> {
  const { banco, quem, certo } = m;
  const { presidente: PR } = quem;
  await certo('ajustes · de fábrica', PR, `GET ${AJUSTES}`);
  await banco.novo('integracao', { tenant_id: banco.T, unidade_id: banco.centro.id, canal: 'ifood', ativo: true, client_id: 'cliente-do-teste', config: JSON.stringify({ atendimentoIfood: { avaliacoes: true } }) });
  await comLimite(banco);
  await banco.comPin(PR, PIN);
  await certo('ajustes', PR, `GET ${AJUSTES}`);
  const salvos = await certo('ajustes · salvos', PR, `POST ${AJUSTES}`, { corpo: { tom: 'formal', avisarAte: 3, resumoSemanal: false } });
  expect(salvos.valores).toMatchObject({ tom: 'formal', avisarAte: 3, resumoSemanal: false, lerIfood: true });
}

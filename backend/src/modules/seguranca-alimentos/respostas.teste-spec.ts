// SÓ PARA SPECS — as respostas que os roteiros de tela da segurança dos alimentos (`frontend/roteiros/alimentos-*.mjs`) usam no lugar do
// servidor (ERR-1919; `common/respostas-do-roteiro.teste-spec.ts`). Cada uma é o que a porta da API devolveu de verdade, com os guardas e a
// conferência do corpo no meio. Para gravar tudo de novo, a spec inteira (`seguranca-alimentos-pg.spec.ts`) com GRAVAR_RESPOSTAS=1.
//
// Quatro mundos, cada um começando do banco vazio: a equipe do desenho, os recolhidos, os pratos fora de venda e o caso.
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { respostasDoRoteiro } from '../../common/respostas-do-roteiro.teste-spec';
import { semSorteio } from '../../common/sem-sorteio.teste-spec';
import { envio, type ApiDosAlimentos, type Como } from './api-dos-alimentos.teste-spec';
import { AGORA, type BancoDosAlimentos } from './banco-dos-alimentos.teste-spec';
import { O_QUE_NINGUEM_ESCREVE } from './caso-contas';
import { cenarioDoCaso, ESCREVEU } from './caso-do-desenho.teste-spec';
import { comoQuem, gravarAEquipe, PIN, RESPOSTAS, turnoDe, type CenarioDaCozinha } from './equipe-da-cozinha.teste-spec';
import { comALista, DO_DESENHO, foraDoAr, lista } from './lista-da-anvisa.teste-spec';
import { oQueNaoPodeDizer, semAsExcecoes } from './textos-proibidos.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

const P = '/seguranca-alimentos';
const MIN = 60_000;
const CURSO_ONDE = 'https://curso.exemplo.org.br/boas-praticas';
/** "Téo" vira "teo": é por ele que o roteiro acha a gaveta. */
const apelido = (nome: string): string => nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(' ')[0];

interface Gravador {
  /** A porta respondeu que sim, e a resposta fica guardada com este nome. */
  certo: (nome: string, u: AuthUser, rota: string, como?: Como) => Promise<any>;
  /** A porta recusou: a tela decide pelo código do HTTP e pelo `code`, então os dois ficam guardados. */
  recusa: (nome: string, code: string, u: AuthUser, rota: string, como?: Como) => Promise<any>;
  /** Várias leituras da mesma rota, cada uma com a chave dela. */
  varias: (nome: string, u: AuthUser, rota: string, quais: ReadonlyArray<readonly [string, Como]>) => Promise<Record<string, any>>;
  /** Só para seguir: não fica guardada. */
  passo: (u: AuthUser, rota: string, como?: Como) => Promise<any>;
}

export async function gravarRespostas(banco: BancoDosAlimentos, api: ApiDosAlimentos, primeiro: CenarioDaCozinha): Promise<void> {
  const doRoteiro = respostasDoRoteiro('alimentos-respostas.json');
  const frases = new Set<string>();
  const guardar = (nome: string, resposta: unknown): void => {
    doRoteiro(nome, resposta);
    const colher = (v: unknown): void => {
      if (typeof v === 'string') frases.add(v);
      else if (v && typeof v === 'object') Object.values(v).forEach(colher);
    };
    colher(resposta);
  };
  const passo: Gravador['passo'] = async (u, rota, como) => {
    const { status, corpo } = await api.pedir(u, rota, como);
    expect([rota, status, corpo?.code ?? null]).toEqual([rota, 200, null]);
    return corpo;
  };
  const g: Gravador = {
    passo,
    certo: async (nome, u, rota, como) => {
      const corpo = await passo(u, rota, como);
      guardar(nome, corpo);
      return corpo;
    },
    recusa: async (nome, code, u, rota, como) => {
      const { status, corpo } = await api.pedir(u, rota, como);
      expect([nome, status < 400, corpo?.code]).toEqual([nome, false, code]);
      guardar(nome, { status, corpo });
      return corpo;
    },
    varias: async (nome, u, rota, quais) => {
      const lidas: Record<string, any> = {};
      for (const [chave, como] of quais) lidas[chave] = await passo(u, rota, como);
      guardar(nome, lidas);
      return lidas;
    },
  };
  const antes = process.env.LEITOR_DE_PAPEIS;
  try {
    await aEquipe(banco, api, g, primeiro);
    for (const mundo of [aPrimeiraVez, osRecolhidos, osForaDeVenda, oCaso]) {
      await banco.limpar();
      api.limpar();
      jest.setSystemTime(AGORA);
      await mundo(banco, api, g);
    }
  } finally {
    if (antes === undefined) delete process.env.LEITOR_DE_PAPEIS;
    else process.env.LEITOR_DE_PAPEIS = antes;
  }

  // O que a tela mostra, com os valores já dentro: português simples, sem travessão, sem o dia como o banco guarda, e nada do que a peça nunca diz.
  const ditas = [...frases].filter((t) => /\s/.test(t) && !O_QUE_NINGUEM_ESCREVE.includes(t));
  expect(ditas.length).toBeGreaterThan(250);
  expect(ditas.filter((t) => /[—–]|undefined|null|NaN|\[object|\d{4}-\d{2}-\d{2}/.test(semSorteio(t)))).toEqual([]);
  expect(ditas.flatMap((t) => oQueNaoPodeDizer(semAsExcecoes(t)).map((x) => `${x} · ${t}`))).toEqual([]);
}

// ─── 1. A equipe, os procedimentos, as pias, os ajustes e Tarefas ─────────────

async function aEquipe(banco: BancoDosAlimentos, api: ApiDosAlimentos, g: Gravador, c: CenarioDaCozinha): Promise<void> {
  const { T, centro, norte } = banco;
  const { presidente: PR, gerente: G } = c;
  const { Bia, Diego, Luana, Rafael, Marina } = c.gente;
  const doCentro = { lojaId: centro.id };
  const doNorte = { lojaId: norte.id };
  const pedido = () => ({ pedido: randomUUID() });
  await banco.comPin(PR, PIN);
  await banco.produto('X-bacon especial');
  await banco.produto('Batata com queijo');
  await banco.novo('vencimento_papel', {
    tenant_id: T, unidade_id: centro.id, tipo: 'pragas', categoria: 'higiene', nome: 'Controle de pragas', vence_em: '2027-06-30', folga_dias: 15, quem_abre: 'loja', situacao: 'guardado',
    arquivo: Buffer.from('%PDF-1.4 teste'), arquivo_nome: 'pragas.pdf', arquivo_mime: 'application/pdf', arquivo_bytes: 14,
  });
  // Quem lê em Tarefas trabalha hoje.
  await turnoDe(banco, Bia, centro, '2027-01-19');

  // As leituras, sem o leitor de fotos (o gerente) e com ele (o presidente).
  delete process.env.LEITOR_DE_PAPEIS;
  await g.certo('aba · gerente', G, `GET ${P}/equipe`);
  process.env.LEITOR_DE_PAPEIS = '1';
  const abas = await g.varias('abas', PR, `GET ${P}/equipe`, [['centro', {}], ['norte', { consulta: doNorte }]]);
  const lojaDe = { centro: doCentro, norte: doNorte };
  const deTodos = (['centro', 'norte'] as const).flatMap((l) => abas[l].pessoas.map((p: any) => [apelido(p.nome), { vai: [p.id], consulta: lojaDe[l] }] as const));
  const gavetas = await g.varias('gavetas', PR, `GET ${P}/pessoas/:id`, deTodos);
  await g.certo('gaveta · gerente, de quem é do nível dele', G, `GET ${P}/pessoas/:id`, { vai: [Marina], consulta: doCentro });

  // O curso: anotado com a foto lida, a tela velha e desfeito.
  const ler = (nome: string, certificado: object) => {
    api.fora.certificado = { texto: JSON.stringify(certificado) };
    return g.certo(nome, PR, `POST ${P}/cursos/ler`, { corpo: envio(doNorte) });
  };
  await ler('certificado · lido', { especie: 'certificado', dia: '2027-01-12', horas: 8, escola: 'Escola de Teste' });
  await ler('certificado · pela metade', { especie: 'certificado', dia: '', horas: 8, escola: '' });
  await ler('certificado · papel de saúde', { especie: 'saude', dia: '', horas: 0, escola: '' });
  api.fora.certificado = { motivo: 'A leitura demorou demais.' };
  await g.certo('certificado · não leu', PR, `POST ${P}/cursos/ler`, { corpo: envio(doNorte) });
  const curso = { ...doNorte, dia: '2027-01-12', horas: 8, certificado: 'sim', escola: 'Escola de Teste', versao: gavetas.diego.versao };
  const doDiego = await g.certo('feito · curso', PR, `POST ${P}/pessoas/:id/curso`, { vai: [Diego], corpo: { ...curso, ...pedido() } });
  await g.certo('aba · depois do curso', PR, `GET ${P}/equipe`, { consulta: doNorte });
  await g.recusa('recusa · pessoa mudou', 'PESSOA_MUDOU', PR, `POST ${P}/pessoas/:id/curso`, { vai: [Diego], corpo: { ...curso, dia: '2027-01-11', ...pedido() } });
  await g.certo('desfeito · curso', PR, `POST ${P}/cursos/:id/desfazer`, { vai: [doDiego.gaveta.curso.todos[0].id], corpo: { ...doNorte, versao: doDiego.gaveta.versao } });

  // Mandado para Tarefas.
  const mandar = { ...doNorte, onde: CURSO_ONDE, prazo: '2027-01-29' };
  await g.certo('feito · curso mandado', PR, `POST ${P}/cursos/mandar`, { corpo: { ...mandar, pessoas: [Diego], ...pedido() } });
  await g.certo('gaveta · curso mandado', PR, `GET ${P}/pessoas/:id`, { vai: [Diego], consulta: doNorte });
  await g.recusa('recusa · endereço do curso', 'ENDERECO_INVALIDO', PR, `POST ${P}/cursos/mandar`, { corpo: { ...mandar, onde: 'https://localhost/x', pessoas: [Luana], ...pedido() } });
  await g.passo(PR, `POST ${P}/cursos/mandar`, { corpo: { ...mandar, ...doCentro, pessoas: [Bia], ...pedido() } });

  // Longe da comida, só hoje.
  const fora = await g.certo('feito · fora da comida', PR, `POST ${P}/pessoas/:id/fora-da-comida`, { vai: [Rafael], corpo: { ...doCentro, ...pedido() } });
  await g.certo('aba · com alguém fora', PR, `GET ${P}/equipe`, { consulta: doCentro });
  jest.setSystemTime(new Date(AGORA.getTime() + MIN));
  await g.certo('feito · voltou', PR, `POST ${P}/pessoas/:id/voltou`, { vai: [Rafael], corpo: { ...doCentro, fora: fora.gaveta.hoje.fora.id } });
  jest.setSystemTime(AGORA);

  // O manual e os procedimentos das duas lojas.
  await g.certo('pin', PR, `GET ${P}/fora-de-venda/aprovacao`);
  await g.certo('pin · sem', G, `GET ${P}/fora-de-venda/aprovacao`);
  const pecas: Record<string, any> = {};
  for (const l of ['centro', 'norte'] as const) {
    const { manual, lista: as9 } = abas[l].procedimentos;
    pecas[l] = await g.varias(`procedimentos · ${l}`, PR, `GET ${P}/procedimentos/:peca`, [manual, ...as9].map((x: any) => [x.peca, { vai: [x.peca], consulta: lojaDe[l] }] as const));
  }
  const naPeca = (peca: string, oque: string, corpo: object): [string, Como] => [`POST ${P}/procedimentos/:peca/${oque}`, { vai: [peca], corpo: { ...doCentro, ...corpo } }];
  await g.certo('feito · respondeu uma', PR, ...naPeca('limpeza', 'respostas', { versao: pecas.centro.limpeza.versao, respostas: { quem: 'A equipe da cozinha' } }));
  const meio = await g.passo(PR, `GET ${P}/procedimentos/:peca`, { vai: ['limpeza'], consulta: doCentro });
  const pronto = await g.certo('feito · respondeu tudo', PR, ...naPeca('limpeza', 'respostas', { versao: meio.versao, respostas: RESPOSTAS.limpeza }));
  const meu = pronto.gaveta.texto.map((s: any, i: number) => (i === 2 ? { ...s, itens: ['Comece pela pia do fundo.', ...s.itens] } : s));
  const mudado = await g.certo('feito · texto mudado', PR, ...naPeca('limpeza', 'texto', { versao: pronto.gaveta.versao, texto: meu }));
  const volta = await g.certo('feito · texto pronto', PR, ...naPeca('limpeza', 'texto', { versao: mudado.gaveta.versao, texto: null }));
  await g.recusa('recusa · procedimento mudou', 'MUDOU', PR, ...naPeca('limpeza', 'assinar', { versao: mudado.gaveta.versao, pin: PIN, ...pedido() }));
  await g.recusa('recusa · PIN errado', 'PIN_ERRADO', PR, ...naPeca('limpeza', 'assinar', { versao: volta.gaveta.versao, pin: '000000', ...pedido() }));
  await g.certo('feito · assinou', PR, ...naPeca('limpeza', 'assinar', { versao: volta.gaveta.versao, pin: PIN, ...pedido() }));
  await g.certo('feito · mandou para quem falta', PR, ...naPeca('limpeza', 'mandar', pedido()));
  await g.certo('aba · depois de assinar', PR, `GET ${P}/equipe`, { consulta: doCentro });

  // Em Tarefas, de cada pessoa.
  const bia = comoQuem(banco, Bia, 'Bia', centro);
  const tarefas = await g.certo('para mim', bia, `GET ${P}/para-mim`);
  const [leitura] = tarefas.leituras;
  await g.certo('feito · li', bia, `POST ${P}/para-mim/li`, { corpo: { documento: leitura.documento, versao: leitura.versao } });
  await g.certo('para mim · nada', comoQuem(banco, c.gente['Caíque'], 'Caíque', norte), `GET ${P}/para-mim`);

  // As pias e a foto do cartaz.
  await g.certo('feito · pia', PR, `POST ${P}/pias`, { corpo: { ...doCentro, nome: 'Cozinha' } });
  jest.setSystemTime(new Date(AGORA.getTime() + MIN)); // a lista sai na ordem em que cada uma entrou
  const duas = await g.certo('feito · outra pia', PR, `POST ${P}/pias`, { corpo: { ...doCentro, nome: 'Banheiro da equipe' } });
  jest.setSystemTime(AGORA);
  const [cozinha, banheiro] = duas.pias.lista;
  const naPia = (pia: any, oque: string, corpo: object = {}): [string, Como] => [`POST ${P}/pias/:id${oque}`, { vai: [pia.id], corpo: { ...doCentro, versao: pia.versao, ...corpo } }];
  await g.recusa('recusa · nome da pia repetido', 'NOME_REPETIDO', PR, ...naPia(banheiro, '', { nome: 'Cozinha' }));
  await g.certo('feito · nome da pia', PR, ...naPia(banheiro, '', { nome: 'Vestiário' }));
  await g.recusa('recusa · pia mudou', 'MUDOU', PR, ...naPia(banheiro, '/tirar'));
  const comFoto = await g.certo('feito · foto da pia', PR, ...naPia(cozinha, '/foto', { fotoRef: `https://fotos.exemplo/${T}/${randomUUID()}.jpg` }));
  await g.certo('feito · pia tirada', PR, ...naPia(comFoto.pias.lista[1], '/tirar'));
  await g.certo('aba · com a pia', PR, `GET ${P}/equipe`, { consulta: doCentro });

  // As funções e os ajustes.
  const { funcoes } = await g.certo('funcoes', PR, `GET ${P}/funcoes`);
  const semResposta = funcoes.filter((f: any) => f.mexe === null).map((f: any) => ({ id: f.id, mexe: f.nome === 'Gerente' ? 'sim' : 'nao' }));
  await g.certo('feito · funções', PR, `POST ${P}/funcoes`, { corpo: { funcoes: semResposta } });
  const ajustes = await g.varias('ajustes', PR, `GET ${P}/ajustes`, [['centro', {}], ['norte', { consulta: doNorte }]]);
  await g.certo('ajustes · gerente', G, `GET ${P}/ajustes`);
  const salvar = { ...doCentro, versao: ajustes.centro.versao, responsavelId: Rafael, repetir: 24, cursoOnde: 'https://outro.exemplo.org.br/curso', lerAnvisa: false, quemChama: 'os_dois' };
  await g.certo('feito · ajustes', PR, `POST ${P}/ajustes`, { corpo: salvar });
  await g.recusa('recusa · ajustes mudaram', 'MUDOU', PR, `POST ${P}/ajustes`, { corpo: { ...salvar, repetir: 6 } });

  delete process.env.SEGURANCA_DOS_ALIMENTOS;
  try {
    await g.recusa('recusa · desligada', 'ALIMENTOS_INDISPONIVEL', PR, `GET ${P}/equipe`);
  } finally {
    process.env.SEGURANCA_DOS_ALIMENTOS = '1';
  }
}

/** Ninguém disse ainda que função mexe com a comida. */
async function aPrimeiraVez(banco: BancoDosAlimentos, _api: ApiDosAlimentos, g: Gravador): Promise<void> {
  const c = await gravarAEquipe(banco, { funcoes: false });
  await g.certo('primeira vez', c.presidente, `GET ${P}/equipe`);
  await g.certo('primeira vez · gerente', c.gerente, `GET ${P}/equipe`);
}

// ─── 2. Os recolhidos ─────────────────────────────────────────────────────────

/** As fichas do desenho: a pimenta vai em três pratos, um deles pelo molho; o orégano, na batata; o leite de coco, na batida. */
async function osPratosDoDesenho(banco: BancoDosAlimentos, itens: { pimenta: string; oregano: string; coco: string }): Promise<{ xbacon: string; batata: string }> {
  const { T } = banco;
  const ficha = async (nome: string, ...leva: Record<string, unknown>[]): Promise<string> => {
    const id = await banco.novo('ficha_tecnica', { tenant_id: T, nome });
    for (const l of leva) await banco.novo('ficha_ingrediente', { tenant_id: T, ficha_id: id, insumo_nome: 'x', quantidade: 1, ...l });
    return id;
  };
  const molho = await ficha('Molho picante', { item_id: itens.pimenta });
  const xbacon = await banco.produto('X-bacon especial', { ficha: await ficha('X-bacon especial', { sub_ficha_id: molho }), codigo: 'XB1' });
  const batata = await banco.produto('Batata com queijo', { ficha: await ficha('Batata com queijo', { item_id: itens.pimenta }, { item_id: itens.oregano }), codigo: 'BQ1' });
  await banco.produto('Molho picante', { ficha: molho });
  await banco.produto('Batida de coco', { ficha: await ficha('Batida de coco', { item_id: itens.coco }) });
  return { xbacon, batata };
}

async function osRecolhidos(banco: BancoDosAlimentos, api: ApiDosAlimentos, g: Gravador): Promise<void> {
  const { q, T, norte } = banco;
  const R = `${P}/recolhidos`;
  const { presidente: PR, gerente: G } = await banco.quemMexe();
  const itens = await banco.estoqueDoDesenho();
  const { xbacon } = await osPratosDoDesenho(banco, itens);
  const { pimenta, oregano, coco } = DO_DESENHO;
  const aDeHoje = comALista(lista(pimenta, oregano, coco));

  // Antes da primeira leitura, e a que a pessoa pediu enquanto ela não chega.
  await g.certo('recolhidos · sem leitura', PR, `GET ${R}`);
  let chegou: () => void = () => undefined;
  api.fora.site.porta = new Promise((r) => (chegou = r));
  api.fora.site.passaAResponder(aDeHoje);
  await g.certo('feito · lendo', PR, `POST ${R}/ler-agora`, { corpo: {} });
  chegou();
  api.fora.site.porta = null;
  for (let n = 0; n < 100 && !(await g.passo(PR, `GET ${R}`)).leitura.emDia; n++) await new Promise((r) => setTimeout(r, 50));

  const { centro: l } = await g.varias('recolhidos', PR, `GET ${R}`, [['centro', {}], ['norte', { consulta: { lojaId: norte.id } }]]);
  await g.certo('recolhidos · gerente', G, `GET ${R}`);
  const chaves: Record<string, string> = { 'Pimenta-do-reino moída': 'pimenta', Orégano: 'oregano', 'Leite de coco': 'coco' };
  const gavetas = await g.varias('gavetas dos recolhidos', PR, `GET ${R}/:id`, l.itens.map((i: any) => [chaves[i.nome], { vai: [i.id] }]));

  // Conferir o lote, com a foto: não é o recolhido.
  api.fora.escritoNoPote = 'ORÉGANO 10 g\nLOTE CF-2211 VAL 12/2027';
  const lido = await g.certo('lote · lido', PR, `POST ${R}/:id/lote/ler`, { vai: [gavetas.oregano.id], corpo: envio() });
  api.fora.escritoNoPote = 'INGREDIENTES: orégano';
  await g.certo('lote · não leu', PR, `POST ${R}/:id/lote/ler`, { vai: [gavetas.oregano.id], corpo: envio() });
  const conferir = (qual: string, corpo: object): [string, Como] => [`POST ${R}/:id/lote`, { vai: [gavetas[qual].id], corpo: { versao: gavetas[qual].versao, pedido: randomUUID(), ...corpo } }];
  await g.certo('feito · outro lote', PR, ...conferir('oregano', { resposta: 'outro', lote: lido.lote, fotoRef: lido.fotoRef }));
  await g.recusa('recusa · lote mudou', 'MUDOU', PR, ...conferir('oregano', { resposta: 'recolhido', lote: 'CF-2309' }));
  // A pimenta: não dá para ler, e depois é o recolhido.
  const naoLe = await g.certo('feito · não dá para ler', PR, ...conferir('pimenta', { resposta: 'ilegivel' }));
  jest.setSystemTime(new Date(AGORA.getTime() + MIN));
  await g.certo('feito · é o recolhido', PR, ...conferir('pimenta', { resposta: 'recolhido', lote: 'SS-0457', versao: naoLe.gaveta.versao }));
  jest.setSystemTime(AGORA);
  await g.certo('recolhidos · depois de conferir', PR, `GET ${R}`);

  await g.certo('feito · etiquetas', PR, `POST ${R}/:id/etiquetas`, { vai: [gavetas.pimenta.id], corpo: { quantas: 3 } });
  api.fora.impressora = false;
  await g.recusa('recusa · sem impressora', 'SEM_IMPRESSORA', PR, `POST ${R}/:id/etiquetas`, { vai: [gavetas.pimenta.id], corpo: { quantas: 3 } });

  // Tirar um prato de venda daqui: sai no balcão, no cardápio e no totem; no iFood, a caminho; na 99, falta a pessoa.
  Object.assign(api.fora, { impressora: true, totem: true, ifood: true });
  await q(`update produto set no_ifood = true where id = $1`, [xbacon]);
  await banco.novo('integracao', { tenant_id: T, unidade_id: banco.centro.id, canal: '99food', ativo: true });
  await banco.novo('produto_combo_item', { tenant_id: T, combo_produto_id: await banco.produto('Trio X-bacon', { tipo: 'combo' }), componente_produto_id: xbacon, quantidade: 1 });
  const de = { origem: 'recolhido', origemId: gavetas.pimenta.id };
  await g.certo('retrato', PR, `GET ${P}/fora-de-venda/:produtoId`, { vai: [xbacon], consulta: de });
  await g.certo('feito · tirou de venda', PR, `POST ${P}/fora-de-venda`, { corpo: { ...de, produtoId: xbacon, pedido: randomUUID() } });
  await g.certo('retrato · já fora', PR, `GET ${P}/fora-de-venda/:produtoId`, { vai: [xbacon], consulta: de });
  await g.certo('gaveta do recolhido · com o prato fora', PR, `GET ${R}/:id`, { vai: [gavetas.pimenta.id] });

  // A de hoje não abriu: a tela diz de quando é a última.
  await q(`update anvisa_leitura set leu_em = leu_em - interval '1 day', tentou_em = tentou_em - interval '1 day'`);
  api.fora.site.passaAResponder(foraDoAr);
  await api.rotina.volta(Date.now(), T);
  await g.certo('recolhidos · não abriu hoje', PR, `GET ${R}`);
  await g.certo('feito · espere', PR, `POST ${R}/ler-agora`, { corpo: {} });
}

// ─── 3. Os pratos fora de venda ───────────────────────────────────────────────

async function osForaDeVenda(banco: BancoDosAlimentos, _api: ApiDosAlimentos, g: Gravador): Promise<void> {
  const F = `${P}/fora-de-venda`;
  const { presidente: PR, gerente: G, gerenteDoNorte: GN } = await banco.quemMexe();
  await banco.comPin(PR, PIN);
  const xbacon = await banco.produto('X-bacon especial');
  const batata = await banco.produto('Batata com queijo');
  const trio = await banco.produto('Trio X-bacon', { tipo: 'combo' });
  await banco.novo('produto_combo_item', { tenant_id: banco.T, combo_produto_id: trio, componente_produto_id: xbacon, quantidade: 1 });
  await g.certo('fora de venda · nenhum', PR, `GET ${F}`);
  const tirar = (u: AuthUser, produtoId: string, o: object) => g.passo(u, `POST ${F}`, { corpo: { produtoId, pedido: randomUUID(), ...o } });
  await tirar(G, xbacon, { origem: 'caso', origemId: await banco.caso({ numero: '4821' }) });
  await tirar(GN, xbacon, { origem: 'a_mao' });
  await tirar(G, batata, { origem: 'a_mao' });

  const l = await g.certo('fora de venda', PR, `GET ${F}`);
  await g.certo('fora de venda · gerente', G, `GET ${F}`);
  const [aBatata, oBacon] = l.itens;
  expect(l.itens.map((i: any) => [i.produto.id, i.lojas.length])).toEqual([[batata, 1], [xbacon, 2]]);
  const voltar = (i: any, corpo: object = {}): [string, Como] => [`POST ${F}/:produtoId/voltar`, { vai: [i.produto.id], corpo: { lojaIds: i.lojas.map((x: any) => x.id), visto: i.visto, pin: PIN, ...corpo } }];
  await g.recusa('recusa · PIN errado ao voltar', 'PIN_ERRADO', PR, ...voltar(aBatata, { pin: '000000' }));
  await g.certo('feito · voltou a vender', PR, ...voltar(aBatata));
  await g.certo('fora de venda · depois de um voltar', PR, `GET ${F}`);
  await g.recusa('recusa · a lista mudou', 'MUDOU', PR, ...voltar(oBacon, { visto: 'a'.repeat(24) }));
  await g.certo('feito · voltou numa loja', PR, ...voltar(oBacon, { lojaIds: [banco.centro.id] }));
  await g.certo('fora de venda · falta uma loja', PR, `GET ${F}`);
}

// ─── 4. O caso "passei mal" ───────────────────────────────────────────────────

async function oCaso(banco: BancoDosAlimentos, api: ApiDosAlimentos, g: Gravador): Promise<void> {
  const { T, q } = banco;
  const C = `${P}/casos/:id`;
  const { presidente: PR, gerente: G, supervisora: S } = await banco.quemMexe();
  const cena = cenarioDoCaso(banco);
  const { bacon, batata } = await cena.preparar();
  const id = await cena.doDesenho();
  await cena.pedido({ numero: 4822, telefone: null });
  await cena.pedido({ numero: 4823, telefone: null, itens: [[batata, 'Batata com queijo', 1]] });
  await cena.equipamento('Geladeira de carnes', [['17:00', 3.3]]);
  await cena.equipamento('Geladeira dos molhos', [['19:30', 8, true]]);
  await cena.naEscala('Ana Souza', 'Cozinheira', { mexe: true });
  await cena.naEscala('Téo Lima', 'Chapeiro', { mexe: true });

  const abrir = (nome: string, u: AuthUser, caso = id) => g.certo(nome, u, `GET ${C}`, { vai: [caso] });
  await abrir('caso', G);
  await abrir('caso · supervisão', S);
  // Cada passo que se marca com um toque, e o desfazer de um.
  const marcar = (nome: string, passo: string) => g.certo(nome, G, `POST ${C}/passos`, { vai: [id], corpo: { passo, pedido: randomUUID() } });
  const falou = await marcar('feito · já falei', 'responder');
  const marca = falou.caso.fazer.find((x: any) => x.passo === 'responder').marca;
  await g.certo('desfeito · já falei', G, `POST ${C}/passos/:marca/desfazer`, { vai: [id, marca], corpo: {} });
  await marcar('feito · já separei', 'separar');
  await marcar('feito · já avisei', 'vigilancia');
  const deMais = await marcar('feito · mais de uma pessoa', 'mais_de_uma');
  await g.certo('desfeito · mais de uma pessoa', G, `POST ${C}/passos/:marca/desfazer`, { vai: [id, deMais.caso.maisDeUma.marca], corpo: {} });
  await g.certo('feito · etiquetas do caso', S, `POST ${C}/etiquetas`, { vai: [id], corpo: { copias: 2 } });
  await g.certo('retrato · pelo caso', G, `GET ${P}/fora-de-venda/:produtoId`, { vai: [bacon], consulta: { origem: 'caso', origemId: id } });
  await g.certo('feito · tirou pelo caso', G, `POST ${P}/fora-de-venda`, { corpo: { origem: 'caso', origemId: id, produtoId: bacon, pedido: randomUUID() } });
  await abrir('caso · com o prato fora', G);

  // O telefone da cidade, conferido pela distribuição.
  const tecnico = { sub: randomUUID(), nome: 'Técnico de teste', perfil: 'tecnico' } as any;
  const regra: any = await api.regras.criar(
    {
      tipo: 'telefone_da_vigilancia', abrangencia: 'cidade', uf: 'RJ', codigoMunicipio: '3304557', municipio: 'Rio de Janeiro', prazoTipo: 'texto', prazoTexto: '(00) 0000-0000', norma: 'Página de teste',
      normaUrl: 'https://exemplo.gov.br/fone',
    } as any,
    tecnico,
  );
  await api.regras.conferir(regra.id, { versao: regra.versao } as any, tecnico);
  await abrir('caso · com o telefone', G);

  // O segundo cliente, com o mesmo lanche.
  const outroFone = '5521900000038';
  const doOutro = await cena.pedido({ numero: 4830, telefone: outroFone });
  const segundo = await cena.caso({ pedidoId: doOutro.id, telefone: outroFone, em: '2027-01-19T13:31:00Z', mensagem: 'Eu passei mal depois do hambúrguer de ontem.' });
  await abrir('caso · surto', G);

  // O que não diz o pedido, o que não tem loja, o fechado e o que não existe mais.
  const semPedido = await cena.caso({ telefone: null, em: ESCREVEU });
  await abrir('caso · sem o pedido', G, semPedido);
  await abrir('caso · sem a loja', PR, await cena.caso({ telefone: null, loja: null, em: ESCREVEU }));
  await q(`update atendimento_chamado set status = 'resolvido', resolvido_em = $2 where tenant_id = $1 and id = $3`, [T, AGORA.toISOString(), segundo]);
  await abrir('caso · fechado', G, segundo);
  await g.recusa('recusa · caso não encontrado', 'CASO_NAO_ENCONTRADO', G, `GET ${C}`, { vai: [randomUUID()] });
  api.fora.impressora = false;
  await g.recusa('recusa · sem impressora, no caso', 'SEM_IMPRESSORA', G, `POST ${C}/etiquetas`, { vai: [id], corpo: { copias: 1 } });
}

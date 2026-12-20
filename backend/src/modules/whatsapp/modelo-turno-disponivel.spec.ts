import * as respostaPeloWhatsapp from '../convocacao/resposta-pelo-whatsapp';
import { CORPO_DO_MODELO_TURNO_DISPONIVEL } from '../convocacao/textos';
import { papelDoModelo } from './modelos-por-conta';
import { CATALOGO_UTILIDADE, componentesDoModelo, WhatsappCloudService } from './whatsapp-cloud.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O MODELO `turno_disponivel` E O ENVIO COM BOTÕES (contratação, frente 3, fase 6): o modelo do catálogo de utilidade (o corpo
// do protótipo, A:96–99; "Posso", "Não posso" e "Ver meus turnos"), a montagem dos botões na CRIAÇÃO (a URL da página do
// trabalhador com o código no `{{1}}`), os componentes do ENVIO pela doc da Meta ("Send template messages": um parâmetro por
// botão, pelo índice dele no modelo — `payload` na resposta rápida, `text` no final da URL), o `enviarInterno` com e sem botões,
// o pedido do modelo na 1ª oferta (`garantirModeloUtilidade`) e o toque que chega pelo webhook. Banco falso — sem Postgres.

type Passo = any[];
function bancoFalso(selects: Passo[]) {
  const fila = [...selects];
  const inseridos: any[] = [];
  const consulta = () => {
    const p: any = Promise.resolve(fila.length ? fila.shift() : []);
    p.from = () => p;
    p.where = () => p;
    p.orderBy = () => p;
    p.limit = () => p;
    return p;
  };
  return {
    inseridos,
    select: () => ({ from: () => consulta() }),
    insert: () => ({
      values: (v: any) => {
        inseridos.push(v);
        const p: any = Promise.resolve();
        p.returning = () => Promise.resolve([{ id: `tpl-${inseridos.length}` }]);
        return p;
      },
    }),
  } as any;
}

function servico(db: any) {
  const svc = new WhatsappCloudService(db);
  (svc as any).logger = { log() {}, warn() {}, error() {}, debug() {} };
  return svc;
}

const AVISO = '0b6f7a52-3c1d-4e8f-9a2b-5c6d7e8f9a0b';
const CODIGO = 'Q7kP2xZ9aB3cD4eF5gH6iJ7kL8mN9oP0';

describe('o modelo turno_disponivel e o envio com botões', () => {
  const fetchOriginal = global.fetch;
  const envOriginal = { app: process.env.APP_URL, token: process.env.WA_CLOUD_TOKEN };
  beforeEach(() => {
    process.env.APP_URL = 'https://app.exemplo/';
    process.env.WA_CLOUD_TOKEN = 'token-falso';
  });
  afterEach(() => {
    global.fetch = fetchOriginal;
    jest.restoreAllMocks();
    for (const [k, v] of [['APP_URL', envOriginal.app], ['WA_CLOUD_TOKEN', envOriginal.token]] as const)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });

  it('o catálogo: utilidade do número principal, o corpo do protótipo nas regras da Meta, 4 exemplos e os 3 botões', () => {
    const m = CATALOGO_UTILIDADE.find((x) => x.nome === 'turno_disponivel')!;
    expect(m).toBeDefined();
    expect(m.evento).toBe('turno_disponivel');
    expect(papelDoModelo({ nome: m.nome, categoria: 'UTILITY', evento: m.evento })).toBe('principal');
    expect(m.corpo).toBe(CORPO_DO_MODELO_TURNO_DISPONIVEL);
    expect((servico(bancoFalso([])) as any).validarCorpoTemplate(m.corpo, 'corpo')).toBeNull();
    expect(m.exemplo).toHaveLength((m.corpo.match(/\{\{\d\}\}/g) ?? []).length);
    for (const ex of m.exemplo ?? []) expect(ex).not.toMatch(/[\n\t]| {5,}/);
    expect(m.botoes).toEqual([
      { tipo: 'quick_reply', texto: 'Posso' },
      { tipo: 'quick_reply', texto: 'Não posso' },
      { tipo: 'trabalhador', texto: 'Ver meus turnos' },
    ]);
    // nenhum outro modelo do catálogo usa o mesmo evento (o roteador dos avisos de pedido procura pelo evento)
    expect(CATALOGO_UTILIDADE.filter((x) => x.evento === 'turno_disponivel')).toHaveLength(1);
  });

  it('na criação: as duas respostas rápidas e o link da página do trabalhador com o código no {{1}}', () => {
    const m = CATALOGO_UTILIDADE.find((x) => x.nome === 'turno_disponivel')!;
    expect((servico(bancoFalso([])) as any).montarBotoesTemplate(m.botoes)).toEqual([
      { type: 'QUICK_REPLY', text: 'Posso' },
      { type: 'QUICK_REPLY', text: 'Não posso' },
      { type: 'URL', text: 'Ver meus turnos', url: 'https://app.exemplo/t/{{1}}', example: ['https://app.exemplo/t/exemplo'] },
    ]);
  });

  it('no envio: um componente por botão, pelo índice do modelo (doc da Meta); sem botões, só o corpo; sem nada, nenhum', () => {
    expect(componentesDoModelo(['Loja', 'sáb., 23/01'], { payloads: [`of:${AVISO}:p`, `of:${AVISO}:n`], urlSufixo: CODIGO })).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: 'Loja' }, { type: 'text', text: 'sáb., 23/01' }] },
      { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: `of:${AVISO}:p` }] },
      { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: `of:${AVISO}:n` }] },
      { type: 'button', sub_type: 'url', index: '2', parameters: [{ type: 'text', text: CODIGO }] },
    ]);
    expect(componentesDoModelo(['Loja'])).toEqual([{ type: 'body', parameters: [{ type: 'text', text: 'Loja' }] }]);
    expect(componentesDoModelo([], null)).toEqual([]);
    expect(componentesDoModelo([], { payloads: [], urlSufixo: CODIGO })).toEqual([
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: CODIGO }] },
    ]);
  });

  it('enviarInterno: o modelo com os botões vai ao número principal; o aviso ao gestor (sem botões) sai como antes', async () => {
    const cfg = { tenantId: 't-1', waCloudPhoneId: 'PH-PRINCIPAL' };
    const db = bancoFalso([[cfg], [cfg], [cfg]]);
    const svc = servico(db);
    const pedidos: Array<{ url: string; corpo: any }> = [];
    global.fetch = (async (url: string, init: any) => {
      pedidos.push({ url, corpo: JSON.parse(init.body) });
      return { ok: true, json: async () => ({ messages: [{ id: `wamid.${pedidos.length}` }] }) };
    }) as any;

    const r = await svc.enviarInterno('t-1', '5521987650001', {
      modelo: 'turno_disponivel',
      variaveis: ['Burger da Praça · Centro', 'sáb., 23/01', '19h às 3h', 'atendente de salão'],
      botoes: { payloads: [`of:${AVISO}:p`, `of:${AVISO}:n`], urlSufixo: CODIGO },
    });
    expect(r).toEqual({ ok: true, id: 'wamid.1' });
    expect(pedidos[0].url).toMatch(/\/PH-PRINCIPAL\/messages$/);
    expect(pedidos[0].corpo).toEqual({
      messaging_product: 'whatsapp',
      to: '5521987650001',
      type: 'template',
      template: {
        name: 'turno_disponivel',
        language: { code: 'pt_BR' },
        components: [
          {
            type: 'body',
            parameters: ['Burger da Praça · Centro', 'sáb., 23/01', '19h às 3h', 'atendente de salão'].map((text) => ({ type: 'text', text })),
          },
          { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: `of:${AVISO}:p` }] },
          { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: `of:${AVISO}:n` }] },
          { type: 'button', sub_type: 'url', index: '2', parameters: [{ type: 'text', text: CODIGO }] },
        ],
      },
    });

    // o chamador antigo (o aviso ao gestor, mig 375): só o corpo, como antes
    await svc.enviarInterno('t-1', '5521987650001', { modelo: 'aviso_gestor', variaveis: ['Pedido 12'] });
    expect(pedidos[1].corpo.template.components).toEqual([{ type: 'body', parameters: [{ type: 'text', text: 'Pedido 12' }] }]);
    await svc.enviarInterno('t-1', '5521987650001', { texto: 'Tudo bem, anotado.' });
    expect(pedidos[2].corpo).toEqual({ messaging_product: 'whatsapp', to: '5521987650001', type: 'text', text: { body: 'Tudo bem, anotado.' } });
  });

  it('"garantirModeloUtilidade": cria do catálogo e submete; o já pedido não reenvia; o rascunho reenvia o mesmo', async () => {
    const novo = bancoFalso([[], [{ nomePublico: 'Burger da Praça', cidade: 'Niterói' }], [{ nome: 'Empresa X' }]]);
    const svc1 = servico(novo);
    const submetidos: string[] = [];
    (svc1 as any).submeterTemplate = async (_t: string, id: string) => void submetidos.push(id);
    expect(await svc1.garantirModeloUtilidade('t-1', 'turno_disponivel')).toBe('pendente');
    expect(novo.inseridos[0]).toMatchObject({
      nome: 'turno_disponivel',
      categoria: 'UTILITY',
      idioma: 'pt_BR',
      evento: 'turno_disponivel',
      corpo: CORPO_DO_MODELO_TURNO_DISPONIVEL,
      exemplo: ['Burger da Praça · Centro', 'sáb., 23/01', '19h às 3h', 'atendente de salão'],
      status: 'rascunho',
    });
    expect(novo.inseridos[0].botoes).toHaveLength(3);
    expect(submetidos).toEqual(['tpl-1']);

    const pedido = bancoFalso([[{ id: 'tpl-9', status: 'aprovado' }]]);
    const svc2 = servico(pedido);
    (svc2 as any).submeterTemplate = async () => {
      throw new Error('não devia submeter');
    };
    expect(await svc2.garantirModeloUtilidade('t-1', 'turno_disponivel')).toBe('aprovado');
    expect(pedido.inseridos).toHaveLength(0);

    const rascunho = bancoFalso([[{ id: 'tpl-7', status: 'rascunho' }]]);
    const svc3 = servico(rascunho);
    const sub3: string[] = [];
    (svc3 as any).submeterTemplate = async (_t: string, id: string) => void sub3.push(id);
    expect(await svc3.garantirModeloUtilidade('t-1', 'turno_disponivel')).toBe('pendente');
    expect(sub3).toEqual(['tpl-7']);

    await expect(servico(bancoFalso([])).garantirModeloUtilidade('t-1', 'outro')).rejects.toThrow('desconhecido');
  });

  it('o toque que chega: o payload do modelo e o id do botão da mensagem com botões vão ao portão; a frase volta como interna', async () => {
    const svc = servico(bancoFalso([]));
    const enviados: any[] = [];
    (svc as any).enviarInterno = async (_t: string, para: string, conteudo: any) => void enviados.push({ para, conteudo });
    const portao = jest
      .spyOn(respostaPeloWhatsapp, 'respostaDoTrabalhador')
      .mockImplementation(async (_db: any, p: any) =>
        p.toque === `of:${AVISO}:p`
          ? { tratou: true, responder: 'Anotado: você pode.' }
          : p.toque === `cv:${AVISO}:a`
            ? { tratou: true, responder: 'Anotado: você aceitou.' }
            : { tratou: false },
      );
    const cfg = { tenantId: 't-1' };
    const de = '5521987650001';

    // a resposta rápida do MODELO (fora da janela): `button.payload`
    expect(await (svc as any).respostaATrabalhador(cfg, de, { type: 'button', button: { payload: `of:${AVISO}:p`, text: 'Posso' } })).toBe(true);
    // o botão da mensagem com botões (dentro da janela): `interactive.button_reply.id`
    expect(
      await (svc as any).respostaATrabalhador(cfg, de, { type: 'interactive', interactive: { button_reply: { id: `of:${AVISO}:p`, title: 'Posso' } } }),
    ).toBe(true);
    // o "Aceito" da convocação (fase 7, modelo `convocacao_turno`): o mesmo portão, com o `cv:`
    expect(await (svc as any).respostaATrabalhador(cfg, de, { type: 'button', button: { payload: `cv:${AVISO}:a`, text: 'Aceito' } })).toBe(true);
    expect(portao).toHaveBeenCalledTimes(3);
    // sem o serviço da auditoria (o teste monta só com o banco): a resposta segue sem ela
    expect(portao.mock.calls[0][1]).toEqual({ tenantId: 't-1', telefone: de, toque: `of:${AVISO}:p`, auditoria: null });
    expect(portao.mock.calls[2][1]).toEqual({ tenantId: 't-1', telefone: de, toque: `cv:${AVISO}:a`, auditoria: null });
    expect(enviados).toEqual([
      { para: de, conteudo: { texto: 'Anotado: você pode.' } },
      { para: de, conteudo: { texto: 'Anotado: você pode.' } },
      { para: de, conteudo: { texto: 'Anotado: você aceitou.' } },
    ]);

    // o portão não reconheceu (outra pessoa, outro número): segue o caminho de sempre
    expect(await (svc as any).respostaATrabalhador(cfg, de, { type: 'button', button: { payload: `of:${AVISO}:n` } })).toBe(false);
    // outro botão, texto ou o "Cheguei": nem consulta
    portao.mockClear();
    for (const m of [{ type: 'text', text: { body: 'Posso' } }, { type: 'button', button: { payload: 'cheguei', text: 'Cheguei' } }, {}])
      expect(await (svc as any).respostaATrabalhador(cfg, de, m)).toBe(false);
    expect(portao).not.toHaveBeenCalled();

    // a conferência falhou (o banco): não lança e segue o caminho de sempre
    portao.mockRejectedValueOnce(new Error('banco fora'));
    expect(await (svc as any).respostaATrabalhador(cfg, de, { type: 'button', button: { payload: `of:${AVISO}:p` } })).toBe(false);
  });
});

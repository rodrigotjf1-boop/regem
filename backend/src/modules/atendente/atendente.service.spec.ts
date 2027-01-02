// O executor das ferramentas importa os controladores das rotas do robô (todo o cardápio): fora do teste do orquestrador.
jest.mock('./atendente-ferramentas.service', () => ({ AtendenteFerramentasService: class {} }));

import { FalhaDaIa, RespostaDaIa } from '../ia/ia-empresa.service';
import { definirMotorDoAtendente, entregarAoRobo } from '../whatsapp/entregar-ao-robo';
import { andamentoDe, entregarSegurando, esquecerAndamentos, fimDaResposta } from '../whatsapp/resposta-em-andamento';
import { AVISO_DO_QUE_CHEGOU } from './atendente-laco';
import { AVISO_DA_RETOMADA, AtendenteService } from './atendente.service';
import { TITULO_DO_CONHECIMENTO } from '../cardapio/conhecimento-do-atendente';
import { pisoDaResposta, trocarDormirDoPiso } from './piso-da-resposta';
import { chaveDoTeste } from '../../common/conversa-do-robo';
import { INSTRUCAO_DO_ASSUNTO, LINHA_DO_TESTE_CALADO, SISTEMA_DA_CONFERENCIA } from './fora-do-assunto';
import { __testeDaConversaCalada, estaCalada, marcarCalada } from '../whatsapp/conversa-calada';
import { AGENTE_ATENDENTE } from '../agentes/agentes.regras';
import { AgentesService } from '../agentes/agentes.service';
import { anotado, oferecerOCardapio, semAnotar } from '../dados-da-loja/pela-conversa';
import { ANOTOU, SO_OFERECEU } from './os-dados-na-vez';
import * as dataDaOperacao from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O orquestrador do atendente dentro do Regem (A1 do `docs/plano-atendente-no-regem.md`) com as peças de mentira: a mesma
// ordem do fluxo 2.9.2 do n8n, UMA chamada ao `responder` por resposta, a trava, o caminho de falha, o áudio e a memória.

const EMPRESA = '4b324104-f283-4685-96c0-add58e362391';
const msg = { provedor: 'cloud', tenantId: EMPRESA, de: '5521999990000', nome: 'Ana', tipo: 'text', texto: 'tem coca?', phoneNumberId: '123', mensagemId: 'w1', cardapioToken: 'tok', conversa: 'ficha' };

const r = (conteudo: any[], parou: string): RespostaDaIa => ({
  texto: conteudo
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n'),
  recusou: false,
  origem: 'lojista',
  uso: { entrada: 10, cacheEscrita: 0, cacheLeitura: 0, saida: 5 },
  conteudo,
  parou,
});
const texto = (t: string) => r([{ type: 'text', text: t }], 'end_turn');

/** Um OGG/Opus mínimo com a duração lida do próprio arquivo (o motor confere como o Mister: sem duração, não ouve). */
function oggDeSegundos(s: number): Buffer {
  const b = Buffer.alloc(80);
  b.write('OggS', 0, 'ascii');
  b.write('OpusHead', 28, 'ascii');
  b.writeUInt16LE(312, 38);
  b.write('OggS', 50, 'ascii');
  b.writeBigUInt64LE(BigInt(Math.round(s * 48_000) + 312), 56);
  return b;
}
const usar = (name: string, input: any = {}) => r([{ type: 'tool_use', id: `id-${name}`, name, input }], 'tool_use');

function montar(
  respostas: Array<RespostaDaIa | Error>,
  extra: {
    contexto?: any;
    ouvido?: any;
    voz?: string | null;
    memoria?: any[];
    audio?: Buffer;
    instrucoes?: string;
    dados?: (nome: string) => any;
    limite?: number;
    ultimasFalas?: string[];
    depois?: string;
    recusa?: string[];
  } = {},
) {
  const executadas: string[] = [];
  const entradas: any[] = [];
  const encerradas: any[] = [];
  const desfeitas: any[] = [];
  const digitandoDeVolta: any[] = [];
  const anotados: any[] = [];
  let i = 0;
  const perguntas: any[] = [];
  const respondidos: any[] = [];
  const gravando: any[] = [];
  const guardados: any[] = [];
  const chamados: any[] = [];
  const ia: any = {
    pedir: async (_t: string, p: any) => {
      perguntas.push(p);
      const x = respostas[i++];
      if (x instanceof Error) throw x;
      if (!x) throw new Error('a IA de mentira não tem mais respostas');
      return x;
    },
  };
  const ferramentas: any = {
    estaPronto: true,
    instrucoes: async () => extra.instrucoes ?? 'INSTRUCOES DO REGEM',
    contexto: async () => extra.contexto ?? { cliente: { conhecido: true, nome: 'Ana' } },
    ligacaoDoGraph: async () => ({ id: 'lig' }),
    midia: async () => ({ buffer: extra.audio ?? oggDeSegundos(6), mime: 'audio/ogg; codecs=opus' }),
    ouvir: async () => extra.ouvido ?? null,
    falar: async () => (extra.voz === undefined ? 'BASE64' : extra.voz),
    // Q7: o "gravando…" antes da voz (quem decide se a via tem esse indicador é o `RoboRespostaService`)
    mostrarGravando: (t: string, c: any) => void gravando.push([t, c]),
    responder: async (dto: any) => {
      respondidos.push(dto);
      return { ok: true };
    },
    chamarAEquipe: async (_c: any, corpo: any) => {
      chamados.push(corpo);
      return { ok: true, id: 'caso-1' };
    },
    executar: async (nome: string, entrada: any) => {
      executadas.push(nome);
      entradas.push([nome, entrada]);
      if (extra.recusa?.includes(nome)) return { ok: false, dados: { erro: 'recusado' } };
      return { ok: true, dados: extra.dados?.(nome) ?? { de: nome } };
    },
    // ERR-2158: o "1" era de outro menu — a confirmação anotada sai.
    naoEraConfirmacao: async (...a: any[]) => {
      desfeitas.push(a);
      return true;
    },
    // Q3: a vez que termina sem mensagem (o Regem já mandou a do passo).
    encerrarSemTexto: async (corpo: any) => void encerradas.push(corpo),
    // O papo fora do assunto: o "digitando" de volta e a linha da conversa de teste.
    voltarODigitando: (t: string, c: any) => void digitandoDeVolta.push([t, c]),
    anotarNoTeste: async (c: any, t: string) => void anotados.push([c, t]),
  };
  const calados: any[] = [];
  const memoria: any = {
    ler: async () => extra.memoria ?? [],
    guardar: async (...a: any[]) => {
      guardados.push(a);
    },
    // O papo fora do assunto (mig 575): o ajuste da loja, as últimas falas da conferência e a vez calada.
    limiteDoPapo: async () => extra.limite ?? 3,
    // O que a loja fez depois da última resposta (26/12/2026).
    oQueAconteceuDepois: async () => extra.depois ?? '',
    ultimasFalas: async () => extra.ultimasFalas ?? [],
    guardarCalado: async (...a: any[]) => {
      calados.push(a);
    },
  };
  // O registro das respostas (mig 522) de mentira: sem nada parado, cada mensagem registra e fecha.
  const registro = { comecados: [] as any[], terminados: [] as any[], antes: [] as string[], paradas: [] as any[] };
  const respostasRegistradas: any = {
    juntarAsQueMorreram: async () => registro.antes,
    comecar: async (m: any) => {
      if (registro.comecados.some((x) => x.mensagemId === m.mensagemId)) return 'repetida';
      registro.comecados.push(m);
      return { id: `r${registro.comecados.length}`, pegaEm: 'agora' };
    },
    terminar: async (r: any, situacao: string) => {
      registro.terminados.push([r.id, situacao]);
      return true;
    },
    pegarAsParadas: async () => registro.paradas.splice(0),
  };
  return {
    servico: new AtendenteService(ia, ferramentas, memoria, respostasRegistradas),
    perguntas,
    respondidos,
    gravando,
    guardados,
    chamados,
    ferramentas,
    registro,
    executadas,
    entradas,
    encerradas,
    desfeitas,
    calados,
    digitandoDeVolta,
    anotados,
  };
}

describe('o atendente dentro do Regem', () => {
  it('texto: instruções + conversa, ferramenta, UMA resposta pela porta de sempre e a vez na memória com as consultas', async () => {
    const m = montar([usar('buscar_no_cardapio', { busca: 'coca' }), texto('Temos sim! *Coca 2L* R$ 12\nOPCOES: Quero | Não')]);
    const trilha = await m.servico.responder(msg);
    // O trecho fixo (em cache): as instruções da loja e, no fim, a marca do papo fora do assunto (texto fixo, o mesmo sempre).
    expect(m.perguntas[0].system[0]).toMatchObject({ text: `INSTRUCOES DO REGEM\n\n${INSTRUCAO_DO_ASSUNTO}`, cache_control: { type: 'ephemeral' } });
    expect(m.perguntas[0].system[1].text).toContain('O cliente se chama Ana.');
    expect(m.perguntas[0].system[1].text).toContain('- Cliente conhecido: Ana.');
    expect(m.respondidos).toEqual([
      {
        instancia: undefined,
        phoneNumberId: '123',
        para: msg.de,
        texto: 'Temos sim! *Coca 2L* R$ 12',
        opcoes: [{ titulo: 'Quero' }, { titulo: 'Não' }],
        opcoesComo: 'numerado',
        responderA: 'w1',
        jid: undefined,
      },
    ]);
    expect(m.guardados).toHaveLength(1);
    const [tenant, conversa, vez] = m.guardados[0];
    expect(tenant).toBe(EMPRESA);
    expect(conversa).toBe(`${EMPRESA}:${msg.de}`);
    expect(vez).toEqual({ pergunta: 'tem coca?', resposta: 'Temos sim! *Coca 2L* R$ 12\nOPCOES: Quero | Não', consultas: ['buscar_no_cardapio'] });
    expect(trilha).toMatchObject({ chamadas: 2, trava: null, falha: null, falou: false });
  });

  it('ERR-1707: no chat do iFood e da 99, o campo pedido da mensagem chega ao que a IA lê (antes, só o texto da fala)', async () => {
    // A recusa das ferramentas de pedido no chat (`chat_da_plataforma`) é o contexto que o motor lê ali.
    const recusa = { ok: false, motivo: 'chat_da_plataforma', mensagem: 'Use o campo pedido da mensagem para dizer a situação' };
    const m = montar([texto('Seu pedido saiu às 20h05 com o entregador da loja e chega por volta de 20h32.')], { contexto: recusa });
    const doChat = {
      provedor: 'instagram',
      tenantId: EMPRESA,
      instancia: 'chat:6f1c2a9e-1d2b-4c3d-8e9f-0a1b2c3d4e5f',
      de: 'chat:6f1c2a9e-1d2b-4c3d-8e9f-0a1b2c3d4e5f',
      nome: 'Ana',
      tipo: 'text',
      texto: 'já saiu?',
      mensagemId: 'c1',
      cardapioToken: 'tok',
      conversa: null,
      plataforma: 'ifood',
      pedido: { numero: '6838', status: 'despachado', situacao: 'saiu para entrega com o entregador da loja', quemEntrega: 'loja', saiuAs: '20h05', previsao: '20h32', respostaPronta: null },
    };
    await m.servico.responder(doChat);
    const daConversa = m.perguntas[0].system[1].text;
    expect(daConversa).toContain('O PEDIDO DESTA CONVERSA');
    expect(daConversa).toContain('"situacao":"saiu para entrega com o entregador da loja"');
    expect(daConversa).toContain('"previsao":"20h32"');
    // O WhatsApp de telefone segue sem o bloco (o pedido dele vem das ferramentas).
    const w = montar([texto('Temos sim!')]);
    await w.servico.responder({ ...msg, pedido: doChat.pedido });
    expect(w.perguntas[0].system[1].text).not.toContain('O PEDIDO DESTA CONVERSA');
  });
  it('D-AG-33: no chat do iFood e da 99, o nome, o telefone e o endereço não chegam à IA; a resposta e o recado saem inteiros', async () => {
    const pedido = {
      numero: '6838',
      status: 'despachado',
      situacao: 'saiu para entrega com o entregador da loja',
      quemEntrega: 'loja',
      saiuAs: '20h05',
      previsao: '20h32',
      respostaPronta: 'Ana, o seu pedido saiu às 20h05',
      observacao: 'deixar na Rua das Flores, 120',
    };
    const doChat = {
      provedor: 'instagram',
      tenantId: EMPRESA,
      instancia: 'chat:6f1c2a9e-1d2b-4c3d-8e9f-0a1b2c3d4e5f',
      de: 'chat:6f1c2a9e-1d2b-4c3d-8e9f-0a1b2c3d4e5f',
      nome: 'Ana',
      tipo: 'text',
      texto: 'aqui é a Ana, moro na rua das flores 120, avisa o entregador',
      mensagemId: 'c1',
      cardapioToken: 'tok',
      conversa: null,
      plataforma: 'ifood',
      pedido,
    };
    const respostas = () => [
      usar('recado_para_a_entrega', { recado: 'A [nome] mora na [endereço 1]', querFalar: false, pedido: '' }),
      texto('Prontinho, [nome]! Avisei quem entrega: [endereço 1] 😊'),
    ];
    const memoria = [{ pergunta: 'me liga no 21 99876-5432', resposta: 'Por aqui eu resolvo, Ana!', consultas: [], hora: '20:01' }];
    const m = montar(respostas(), {
      memoria,
      contexto: { ok: false, motivo: 'chat_da_plataforma', mensagem: 'Use o campo pedido da mensagem' },
      dados: () => ({ ok: true, foiPara: 'entregador', mensagem: 'Passei: "A Ana mora na rua das flores 120"' }),
    });
    await m.servico.responder(doChat);

    // Tudo o que foi à IA nas duas chamadas: a conversa, a memória, o pedido e o retorno da ferramenta.
    const lido = JSON.stringify(m.perguntas);
    expect(m.perguntas).toHaveLength(2);
    expect(lido).not.toMatch(/\bAna\b|flores|99876/i);
    expect(lido).toContain('moro na [endereço 1], avisa o entregador');
    expect(lido).toContain('me liga no [telefone 1]');
    expect(m.perguntas[0].system[1].text).toContain('O cliente se chama [nome].');
    expect(m.perguntas[0].system[1].text).toContain('"numero":"6838"');
    expect(m.perguntas[0].system[1].text).toContain('escreva a marca igual');
    // O que sai do Regem leva o dado do cliente.
    expect(m.entradas[0]).toEqual(['recado_para_a_entrega', { recado: 'A Ana mora na rua das flores 120', querFalar: false, pedido: '' }]);
    expect(m.respondidos[0].texto).toBe('Prontinho, Ana! Avisei quem entrega: rua das flores 120 😊');
    expect(m.guardados[0][2]).toMatchObject({ pergunta: doChat.texto, resposta: 'Prontinho, Ana! Avisei quem entrega: rua das flores 120 😊' });

    // O WhatsApp da loja segue como era: o atendente monta o pedido com o endereço.
    const w = montar([texto('Anotei!')], { memoria });
    await w.servico.responder({ ...msg, nome: 'Ana', texto: 'moro na rua das flores 120' });
    expect(JSON.stringify(w.perguntas)).toContain('moro na rua das flores 120');
    expect(JSON.stringify(w.perguntas)).not.toContain('escreva a marca igual');
  });

  // G5 da rodada de 01/01/2027, 01h58: no chat da plataforma a IA não lê o nome. Ela inventou "Ana" e pensou em inglês na própria resposta.
  it('no chat do iFood e da 99, o nome que a IA inventou vira o do cliente, e o raciocínio dela não sai', async () => {
    const doChat = (nome: string) => ({
      provedor: 'instagram',
      tenantId: EMPRESA,
      instancia: 'chat:6f1c2a9e-1d2b-4c3d-8e9f-0a1b2c3d4e5f',
      de: 'chat:6f1c2a9e-1d2b-4c3d-8e9f-0a1b2c3d4e5f',
      nome,
      tipo: 'text',
      texto: 'troco para 100',
      mensagemId: 'c2',
      cardapioToken: 'tok',
      conversa: null,
      plataforma: 'ifood',
      pedido: { numero: '6838', status: 'em_producao', situacao: 'em preparo' },
    });
    const g5 =
      'Pode deixar, Ana! O troco para R$ 100,00 já está registrado no seu pedido. Obrigada e bom pedido!\n\nWait, I should not invent the name; the placeholder [nome] should be used. Corrected reply below.';
    const contexto = { ok: false, motivo: 'chat_da_plataforma', mensagem: 'Use o campo pedido da mensagem' };
    const m = montar([texto(g5)], { contexto });
    await m.servico.responder(doChat('Fernanda'));
    expect(m.respondidos[0].texto).toBe('Pode deixar, Fernanda! O troco para R$ 100,00 já está registrado no seu pedido. Obrigada e bom pedido!');
    // A plataforma não mandou o nome: sai sem nome nenhum.
    const s = montar([texto(g5)], { contexto });
    await s.servico.responder(doChat('Cliente'));
    expect(s.respondidos[0].texto).toBe('Pode deixar! O troco para R$ 100,00 já está registrado no seu pedido. Obrigada e bom pedido!');
  });

  it('Q1 (a avaliação): a IA da resposta pode vir de fora — a chave da distribuição, sem passar pela IA da empresa', async () => {
    const m = montar([]); // a IA da empresa não tem resposta nenhuma: se fosse chamada, lançaria
    const pedidas: any[] = [];
    const trilha = await m.servico.responder(msg, {
      pedir: async (p: any) => {
        pedidas.push(p);
        return texto('Temos sim!');
      },
    });
    expect(pedidas).toHaveLength(1);
    expect(m.perguntas).toHaveLength(0);
    expect(m.respondidos).toEqual([expect.objectContaining({ texto: 'Temos sim!' })]);
    expect(trilha).toMatchObject({ chamadas: 1, falha: null });
  });

  it('a trava do 2.9.2: pedido aberto e resposta sem ferramenta → 2ª tentativa com o aviso; sai a 2ª', async () => {
    const m = montar([texto('Anotado!'), usar('ver_pedido'), texto('Pus 1 X-Bacon no seu pedido.')], { contexto: { emCurso: true } });
    const trilha = await m.servico.responder({ ...msg, texto: 'quero um x-bacon' });
    expect(m.perguntas).toHaveLength(3);
    const segunda = m.perguntas[1].messages[m.perguntas[1].messages.length - 1].content[0].text;
    expect(segunda).toContain('quero um x-bacon');
    expect(segunda).toContain('[aviso do sistema: há um pedido sendo montado');
    expect(m.respondidos).toHaveLength(1);
    expect(m.respondidos[0].texto).toBe('Pus 1 X-Bacon no seu pedido.');
    expect(trilha.trava).toBe('sem_ferramenta');
    // A5: com o pedido sendo montado, o raciocínio vai em esforço médio (o baixo pula consulta em prompt longo).
    expect(m.perguntas.every((p) => p.esforco === 'medium')).toBe(true);
    expect(trilha.esforco).toBe('medium');
    // Na memória vai a pergunta do cliente (sem o aviso) e as consultas das duas tentativas.
    expect(m.guardados[0][2]).toEqual({ pergunta: 'quero um x-bacon', resposta: 'Pus 1 X-Bacon no seu pedido.', consultas: ['ver_pedido'] });
  });

  it('vazia duas vezes → o caminho de falha: chama a equipe e avisa o cliente (UMA resposta), sem memória', async () => {
    const m = montar([texto(''), texto('  ')]);
    const trilha = await m.servico.responder(msg);
    expect(m.chamados).toHaveLength(1);
    expect(m.chamados[0]).toMatchObject({ tipo: 'outro', telefone: msg.de });
    expect(m.respondidos).toHaveLength(1);
    expect(m.respondidos[0].texto).toContain('Já chamei alguém da equipe');
    expect(m.guardados).toHaveLength(0);
    expect(trilha.falha).toBe('vazia');
  });

  it('a IA falhou (limite, fora do ar) → o caminho de falha direto, sem segunda tentativa', async () => {
    const m = montar([new FalhaDaIa('indisponivel', 'lojista')]);
    const trilha = await m.servico.responder(msg);
    expect(m.perguntas).toHaveLength(1);
    expect(m.respondidos).toHaveLength(1);
    expect(trilha.falha).toBe('falha_da_ia');
  });

  it('áudio: a transcrição é a pergunta, o tom escolhe a voz, a resposta vai em áudio com o texto que acompanha', async () => {
    const m = montar([usar('buscar_no_cardapio', { busca: 'x-bacon' }), texto('Temos sim, o X-Bacon sai vinte e seis reais.\nOPCOES: Quero | Não')], {
      ouvido: { transcricao: 'tem x-bacon?', inaudivel: false, tom: 'animado' },
    });
    const trilha = await m.servico.responder({ ...msg, tipo: 'audio', texto: '', midiaId: 'm1' });
    expect(m.perguntas[0].messages[0].content[0].text).toBe('tem x-bacon?');
    expect(m.perguntas[0].system[1].text).toContain('falou por ÁUDIO');
    expect(m.respondidos).toHaveLength(1);
    expect(m.respondidos[0]).toMatchObject({ texto: 'Escolha uma opção 👇', audio: { base64: 'BASE64', mime: 'audio/ogg' }, opcoes: [{ titulo: 'Quero' }, { titulo: 'Não' }] });
    expect(trilha).toMatchObject({ audio: true, falou: true });
    // Q7: o "gravando…" pedido UMA vez, antes da voz, para a conversa da resposta
    expect(m.gravando).toEqual([[EMPRESA, { instancia: undefined, phoneNumberId: '123', para: m.respondidos[0].para }]]);
  });

  it('Q7: sem resposta em áudio, nada de "gravando…"', async () => {
    const m = montar([texto('Temos sim.')]);
    await m.servico.responder(msg);
    expect(m.respondidos).toHaveLength(1);
    expect(m.gravando).toEqual([]);
  });

  it('áudio sem voz (o Graph não falou) → a resposta vai por escrito', async () => {
    const m = montar([texto('Temos sim.')], { ouvido: { transcricao: 'tem?', inaudivel: false }, voz: null });
    await m.servico.responder({ ...msg, tipo: 'audio', texto: '' });
    expect(m.respondidos[0]).toMatchObject({ texto: 'Temos sim.' });
    expect(m.respondidos[0].audio).toBeUndefined();
  });

  it('áudio que não deu para ouvir vira o aviso para a IA (ela pede para repetir do jeito dela)', async () => {
    const m = montar([texto('Não consegui ouvir seu áudio, pode mandar de novo?')], { ouvido: null });
    await m.servico.responder({ ...msg, tipo: 'audio', texto: '' });
    expect(m.perguntas[0].messages[0].content[0].text).toBe('[o cliente mandou um áudio que não deu para entender]');
  });

  it('áudio de mais de 3 minutos (ou sem duração legível) não vai ao Graph: vira o aviso', async () => {
    const m = montar([texto('Pode resumir por escrito?')], { ouvido: { transcricao: 'não deveria chegar aqui', inaudivel: false }, audio: oggDeSegundos(200) });
    const ouvir = jest.spyOn(m.ferramentas, 'ouvir');
    await m.servico.responder({ ...msg, tipo: 'audio', texto: '' });
    expect(ouvir).not.toHaveBeenCalled();
    expect(m.perguntas[0].messages[0].content[0].text).toBe('[o cliente mandou um áudio que não deu para entender]');
  });

  it('a memória volta ao modelo antes da pergunta, com as consultas de cada vez', async () => {
    const m = montar([texto('Claro!')], { memoria: [{ pergunta: 'tem coca?', resposta: 'Tem!', consultas: ['buscar_no_cardapio'], hora: '20:01' }] });
    await m.servico.responder({ ...msg, texto: 'quero' });
    const ms = m.perguntas[0].messages;
    expect(ms[0].content[0].text).toBe('[mensagem das 20:01 · consultas feitas naquela hora: buscar_no_cardapio]\ntem coca?');
    expect(ms[1].content[0].text).toBe('Tem!');
    expect(ms[2].content[0].text).toBe('quero');
  });
});

describe('Q3 (o jeito): a mensagem do passo que o Regem já mandou — a 3ª rodada da avaliação, 02/12/2026', () => {
  const REGISTRO = '✅ *Pedido nº 21 registrado!*\nObrigado, Roberto!\n\n*1x X-Bacon* — R$ 25,90\n💰 *Total: R$ 25,90*\n\n👨‍🍳 *Seu pedido foi aceito e já está em produção!*';
  const comRegistro = (nome: string) => (nome === 'registrar_pedido' ? { ok: true, numero: '21', resumoEnviado: true, jaMandou: REGISTRO } : { de: nome });
  const pediu = { ...msg, texto: 'Pode registrar' };

  it('a resposta que só repete o registro NÃO sai: a vez encerra sem texto e a memória guarda "👆"', async () => {
    const m = montar([usar('registrar_pedido'), texto('Pronto! Pedido nº 21 registrado 🎉 Ele já foi aceito e está em produção. Obrigado, Roberto!')], { dados: comRegistro });
    const trilha = await m.servico.responder(pediu);
    expect(m.respondidos).toEqual([]);
    expect(m.encerradas).toEqual([{ instancia: undefined, phoneNumberId: '123', para: msg.de }]);
    expect(m.chamados).toEqual([]);
    expect(trilha.falha).toBeNull();
    expect(m.guardados[0][2]).toEqual({ pergunta: 'Pode registrar', resposta: '👆', consultas: ['registrar_pedido'] });
  });

  it('a IA que termina SEM texto depois do passo não tenta de novo nem cai no caminho de falha', async () => {
    const m = montar([usar('registrar_pedido'), texto('')], { dados: comRegistro });
    const trilha = await m.servico.responder(pediu);
    expect(m.perguntas).toHaveLength(2); // a ferramenta e o fim — nenhuma 2ª tentativa
    expect(trilha.trava).toBeNull();
    expect(trilha.falha).toBeNull();
    expect(m.respondidos).toEqual([]);
    expect(m.encerradas).toHaveLength(1);
  });

  it('o que a resposta tem de novo sai sozinho (o eco cai); sem a marca do passo, a resposta vai inteira', async () => {
    const m = montar([usar('registrar_pedido'), texto('Pronto! Pedido nº 21 registrado 🎉 Bom lanche! 🍔')], { dados: comRegistro });
    await m.servico.responder(pediu);
    expect(m.respondidos.map((d: any) => d.texto)).toEqual(['Bom lanche! 🍔']);
    expect(m.guardados[0][2].resposta).toBe('Bom lanche! 🍔');

    const sem = montar([usar('buscar_no_cardapio'), texto('Pronto! Temos Coca por R$ 6,00.')]);
    await sem.servico.responder(msg);
    expect(sem.respondidos.map((d: any) => d.texto)).toEqual(['Pronto! Temos Coca por R$ 6,00.']);
    expect(sem.encerradas).toEqual([]);
  });
});

// ERR-2005 (25/12/2026): o cliente se despediu e o atendente respondeu só "REACAO: 👋". O emoji não estava na lista: nada saía, e
// o envio recusado ("Nada para enviar") virava erro no registro.
describe('a resposta que é só uma reação', () => {
  const tchau = { ...msg, texto: 'valeu, até mais' };

  it('o tchau (👋) sai como reação', async () => {
    const m = montar([texto('REACAO: 👋')]);
    const trilha = await m.servico.responder(tchau);
    expect(m.respondidos.map((d: any) => d.texto)).toEqual(['REACAO: 👋']);
    expect(m.encerradas).toEqual([]);
    expect(trilha.falha).toBeNull();
  });

  it('a reação que não vale não vai ao envio nem vira erro: a vez encerra sem texto', async () => {
    const m = montar([texto('REACAO: 🤝')]);
    const erros: string[] = [];
    (m.servico as any).logger.error = (t: string) => void erros.push(t);
    const trilha = await m.servico.responder(tchau);
    expect(m.respondidos).toEqual([]);
    expect(m.encerradas).toEqual([{ instancia: undefined, phoneNumberId: '123', para: msg.de }]);
    expect(erros).toEqual([]);
    expect(m.chamados).toEqual([]);
    expect(trilha.falha).toBeNull();
  });

  it('com uma frase junto, a frase sai (o emoji que não vale fica de fora no envio)', async () => {
    const m = montar([texto('REACAO: 🤝 Combinado, até mais!')]);
    await m.servico.responder(tchau);
    expect(m.respondidos).toHaveLength(1);
    expect(m.respondidos[0].texto).toContain('Combinado, até mais!');
    expect(m.encerradas).toEqual([]);
  });
});

// ERR-2056 (a noite de 26/12/2026): o botão do Anota AI manda "Quero acompanhar meu pedido!" segundos antes de o pedido entrar no Regem.
describe('"Quero acompanhar meu pedido!" com o pedido ainda entrando', () => {
  const FRASE = 'Quero acompanhar meu pedido!';
  const falaParaAIa = (p: any) => String(p.messages[p.messages.length - 1].content[0].text);
  /** A lista vazia até a volta `chegaNa`; a pausa entre as procuras anda o relógio, sem esperar de verdade. */
  const comEspera = (respostas: any[], chegaNa: number) => {
    let procuras = 0;
    const pedido = { displayId: '1234', status: 'novo', acompanhar: { quemEntrega: 'retirada', avisaAqui: false, linkAcompanhar: 'https://app.dmsregem.com/r/t1' } };
    const m = montar(respostas, { dados: (nome) => (nome === 'pedidos_do_cliente' ? (++procuras >= chegaNa ? [pedido] : []) : { de: nome }) });
    let agora = Date.now();
    const relogio = jest.spyOn(Date, 'now').mockImplementation(() => agora);
    const pausas: number[] = [];
    (m.servico as any).dormir = async (ms: number) => {
      pausas.push(ms);
      agora += ms;
    };
    return { m, pausas, fim: () => relogio.mockRestore() };
  };

  it('procura de novo até o pedido aparecer e só então a IA responde, sem o aviso de "não achei"', async () => {
    const { m, pausas, fim } = comEspera([usar('pedidos_do_cliente', {}), texto('Achei o seu pedido nº 1234! Quando estiver pronto, você recebe o aviso aqui.')], 7);
    try {
      await m.servico.responder({ ...msg, texto: FRASE });
    } finally {
      fim();
    }
    expect(pausas).toEqual([5000, 5000, 5000, 5000, 5000, 5000]);
    expect(m.digitandoDeVolta).toHaveLength(1); // o "digitando" volta uma vez, aos 20 s
    expect(falaParaAIa(m.perguntas[0])).not.toContain('nenhum pedido recente apareceu');
    // ERR-2055: o pedido do Anota AI não recebe o aviso de pronto por aqui — a promessa sai da resposta.
    // …e, como ele pediu para acompanhar, o link do pedido vai junto (ERR-2104).
    expect(m.respondidos.map((d: any) => d.texto)).toEqual(['Achei o seu pedido nº 1234!\n\nAcompanhe por este link:\nhttps://app.dmsregem.com/r/t1']);
  });

  it('não apareceu nem esperando: a IA fica sabendo, e a espera acaba no teto', async () => {
    const { m, pausas, fim } = comEspera([texto('O pedido ainda não apareceu aqui. Me diz o número dele e o seu nome?')], 99);
    try {
      await m.servico.responder({ ...msg, texto: FRASE });
    } finally {
      fim();
    }
    expect(pausas).toHaveLength(8);
    expect(falaParaAIa(m.perguntas[0])).toContain('nenhum pedido recente apareceu neste telefone');
    expect(m.respondidos).toHaveLength(1);
  });

  it('com o pedido já na lista, nada espera; outra pergunta nem procura antes', async () => {
    const pronto = comEspera([texto('Está em preparo.')], 1);
    const outra = comEspera([texto('Está em preparo.')], 99);
    try {
      await pronto.m.servico.responder({ ...msg, texto: FRASE });
      await outra.m.servico.responder({ ...msg, texto: 'meu pedido demora?' });
    } finally {
      outra.fim();
      pronto.fim();
    }
    expect(pronto.pausas).toEqual([]);
    expect(outra.pausas).toEqual([]);
    expect(outra.m.executadas).toEqual([]);
  });
});

// Pedido do dono de 24/12/2026: "assim que o cliente faz o pedido e vem para o whatsapp, enviar o resumo do pedido dele". O botão
// da confirmação do cardápio abre a conversa com a frase pronta: o Regem manda o resumo ANTES da IA, pela ferramenta dela.
describe('o resumo na chegada: quem acabou de pedir no cardápio recebe o resumo antes da resposta da IA', () => {
  const CHEGADA = 'Olá, acabei de fazer o pedido Nº 98 e queria saber sobre o pedido.';
  const RESUMO = '🧾 *Resumo do seu pedido nº 98*\n\n*1x X-Bacon* — R$ 25,90\n\n💰 *Total: R$ 25,90*\n\n📍 *Situação:* aceito e em produção';
  const mandou = (nome: string) => (nome === 'resumo_do_pedido' ? { ok: true, numero: '98', situacao: 'aceito e em produção', jaMandou: RESUMO } : { de: nome });
  const falaParaAIa = (p: any) => String(p.messages[p.messages.length - 1].content[0].text);

  it('o resumo sai antes da IA, ela fica sabendo, e a resposta vazia dela não vira "tive um problema"', async () => {
    const m = montar([texto('')], { dados: mandou });
    const ordem: string[] = [];
    const executar = m.ferramentas.executar;
    m.ferramentas.executar = async (nome: string, e: any) => (ordem.push(`${nome} com ${m.perguntas.length} pedidos à IA`), executar(nome, e));
    const trilha = await m.servico.responder({ ...msg, texto: CHEGADA });
    expect(ordem).toEqual(['resumo_do_pedido com 0 pedidos à IA']);
    expect(m.entradas).toEqual([['resumo_do_pedido', { numero: '98', chegada: true }]]);
    const dita = falaParaAIa(m.perguntas[0]);
    expect(dita).toContain('JÁ MANDOU a ele o resumo completo');
    expect(dita).toContain('aceito e em produção');
    expect(dita).toContain(CHEGADA);
    // Nada a mais: uma pergunta à IA (sem a 2ª tentativa), nenhuma mensagem de falha, ninguém chamado, a vez encerrada.
    expect(m.perguntas).toHaveLength(1);
    expect(m.respondidos).toEqual([]);
    expect(m.chamados).toEqual([]);
    expect(m.encerradas).toHaveLength(1);
    expect(trilha.falha).toBeNull();
    // A memória guarda a fala como veio e que o resumo saiu.
    expect(m.guardados[0][2]).toMatchObject({ pergunta: CHEGADA, consultas: ['resumo_do_pedido'] });
  });

  it('o que o cliente perguntou além disso é respondido', async () => {
    const m = montar([texto('Fica pronto em até 40 minutos 😊')], { dados: mandou });
    await m.servico.responder({ ...msg, texto: 'acabei de fazer o pedido Nº 98, demora muito?' });
    expect(m.entradas[0]).toEqual(['resumo_do_pedido', { numero: '98', chegada: true }]);
    expect(m.respondidos.map((d: any) => d.texto)).toEqual(['Fica pronto em até 40 minutos 😊']);
  });

  it('não achou o pedido neste telefone: a IA sabe que nada foi mandado e responde', async () => {
    const m = montar([texto('Não achei esse pedido neste número. Foi feito por outro telefone?')], {
      dados: (nome) => (nome === 'resumo_do_pedido' ? { ok: false, motivo: 'sem_pedido', mensagem: 'Não há pedido nº 98 deste telefone nos últimos 3 dias: nada foi mandado.' } : { de: nome }),
    });
    await m.servico.responder({ ...msg, texto: CHEGADA });
    const dita = falaParaAIa(m.perguntas[0]);
    expect(dita).toContain('não achou esse pedido neste telefone — nenhum resumo foi mandado');
    expect(dita).toContain('Não há pedido nº 98 deste telefone');
    expect(m.respondidos).toHaveLength(1);
    expect(m.guardados[0][2].consultas).toEqual([]);
  });

  it('a ferramenta falhou: a IA segue como antes, sem aviso nenhum, e responde', async () => {
    const m = montar([texto('Oi! Já vou ver o seu pedido.')], { recusa: ['resumo_do_pedido'] });
    await m.servico.responder({ ...msg, texto: CHEGADA });
    expect(falaParaAIa(m.perguntas[0])).toBe(CHEGADA);
    expect(m.respondidos).toHaveLength(1);
  });

  it('só no WhatsApp e só por escrito: o chat da plataforma, o Direct e o áudio não mandam o resumo sozinhos', async () => {
    const noChat = montar([texto('Oi!')], { dados: mandou });
    await noChat.servico.responder({ ...msg, provedor: 'interno', instancia: 'chat:ifood:abc', texto: CHEGADA });
    expect(noChat.perguntas).toHaveLength(1); // a IA foi ouvida: não é que a conversa nem chegou a ela
    expect(noChat.executadas).toEqual([]);
    const noDirect = montar([texto('Oi!')], { dados: mandou });
    await noDirect.servico.responder({ ...msg, provedor: 'interno', instancia: 'ig:123', texto: CHEGADA });
    expect(noDirect.perguntas).toHaveLength(1);
    expect(noDirect.executadas).toEqual([]);
    const emAudio = montar([texto('Oi!')], { dados: mandou, ouvido: { transcricao: 'acabei de fazer o pedido 98', inaudivel: false } });
    await emAudio.servico.responder({ ...msg, tipo: 'audio', texto: '', midiaId: 'm1' });
    expect(falaParaAIa(emAudio.perguntas[0])).toBe('acabei de fazer o pedido 98');
    expect(emAudio.executadas).toEqual([]);
  });

  it('quem ainda vai pedir, ou reclama do pedido, não recebe o resumo; a fala delicada é da equipe', async () => {
    for (const fala of ['quero fazer um pedido', 'fiz um pedido e até agora não chegou']) {
      const m = montar([texto('Oi!')], { dados: mandou });
      await m.servico.responder({ ...msg, texto: fala });
      expect([fala, m.executadas]).toEqual([fala, []]);
    }
    const delicada = montar([texto('Sinto muito. Já chamei a equipe.')], { dados: (nome) => (nome === 'chamar_atendente' ? { ok: true, id: 'caso-1' } : mandou(nome)) });
    await delicada.servico.responder({ ...msg, texto: 'acabei de fazer o pedido 98 e passei mal' });
    expect(delicada.executadas).toEqual(['chamar_atendente']);
  });
});

describe('o menu repetido não sai de novo (6ª rodada, 03/12/2026)', () => {
  it('a mesma linha OPCOES da resposta anterior sai do envio; a memória guarda o menu (o número seguinte ainda acha a opção)', async () => {
    const memoria = [{ pergunta: 'vocês tão abertos?', resposta: 'Sim, até as 23:59.\nOPCOES: Ver o cardápio | Não, obrigada', consultas: ['consultar_loja'], hora: '03:18', em: new Date(Date.now() - 60_000) }];
    const m = montar([usar('consultar_loja'), texto('Isso, até as 23:59 mesmo.\nOPCOES: Ver o cardápio | Não, obrigada')], { memoria });
    await m.servico.responder({ ...msg, texto: 'fecham 23:59 né?' });
    expect(m.respondidos).toHaveLength(1);
    expect(m.respondidos[0]).toMatchObject({ texto: 'Isso, até as 23:59 mesmo.', opcoes: [] });
    expect(m.guardados[0][2].resposta).toBe('Isso, até as 23:59 mesmo.\nOPCOES: Ver o cardápio | Não, obrigada');
  });
});

describe('o link na resposta (A9 e A10 da 9ª rodada, 03/12/2026)', () => {
  const LINK = 'https://app.dmsregem.com/c/tok?u=EtQR100y';
  const comLink = (nome: string) =>
    nome === 'link_personalizado' ? { slug: 'EtQR100y', url: LINK } : nome === 'consultar_loja' ? { linkCardapio: 'https://app.dmsregem.com/c/tok' } : { de: nome };

  it('ERR-1252: a IA buscou o link e escreveu "por este link 👇" sem ele — o link sai junto, e a memória guarda o que saiu', async () => {
    const m = montar([usar('link_personalizado'), texto('Combinado! Pode montar por este link 👇\nOPCOES: Ver no cardápio | Prefiro falar com alguém')], { dados: comLink });
    const trilha = await m.servico.responder({ ...msg, texto: 'pode seguir comigo' });
    expect(m.respondidos).toHaveLength(1);
    expect(m.respondidos[0].texto).toBe(`Combinado! Pode montar por este link 👇\n${LINK}`);
    expect(m.guardados[0][2].resposta).toBe(`Combinado! Pode montar por este link 👇\n${LINK}\nOPCOES: Ver no cardápio | Prefiro falar com alguém`);
    expect(trilha.falha).toBeNull();
  });

  // 25/12/2026: "https://app.dmsregem.com/cardapio" — a IA inventou o caminho e o cliente abriu uma página que não existe.
  it('o link inventado do nosso site é trocado pelo do cliente, buscado na hora; o que o Regem devolveu fica', async () => {
    const m = montar([usar('buscar_no_cardapio'), texto('Dá uma olhada aqui: https://app.dmsregem.com/cardapio')], { dados: comLink });
    await m.servico.responder({ ...msg, texto: 'o que tem?' });
    expect(m.executadas).toEqual(['buscar_no_cardapio', 'link_personalizado']);
    expect(m.respondidos[0].texto).toBe(`Dá uma olhada aqui: ${LINK}`);
    const certo = montar([usar('consultar_loja'), texto('Dá uma olhada aqui: https://app.dmsregem.com/c/tok')], { dados: comLink });
    await certo.servico.responder({ ...msg, texto: 'o que tem?' });
    expect(certo.executadas).toEqual(['consultar_loja']);
    expect(certo.respondidos[0].texto).toBe('Dá uma olhada aqui: https://app.dmsregem.com/c/tok');
  });

  it('o que a loja fez depois da última resposta vai à IA no bloco da conversa (depois das instruções em cache)', async () => {
    const m = montar([texto('Que bom que resolveram!')], { depois: 'DEPOIS DA SUA ÚLTIMA RESPOSTA (…)\n- 21:14, a loja: "Já troquei"' });
    await m.servico.responder({ ...msg, texto: 'obrigada' });
    const pedido = JSON.stringify(m.perguntas[0]);
    expect(pedido).toContain('a loja: \\"Já troquei\\"');
  });

  it('o link do cliente vale mais que o da loja; sem link buscado nesta resposta, nada entra', async () => {
    const m = montar([usar('consultar_loja'), usar('link_personalizado'), texto('Aqui está o cardápio com os seus dados 👇')], { dados: comLink });
    await m.servico.responder({ ...msg, texto: 'quero pedir' });
    expect(m.respondidos[0].texto).toBe(`Aqui está o cardápio com os seus dados 👇\n${LINK}`);
    const sem = montar([usar('buscar_no_cardapio'), texto('Pode montar por este link 👇')]);
    await sem.servico.responder({ ...msg, texto: 'quero pedir' });
    expect(sem.respondidos[0].texto).toBe('Pode montar por este link 👇');
  });

  it('F6 da 15ª rodada: o link de acompanhamento do pedidos_do_cliente entra onde a resposta o anuncia, e a opção que só o abre sai', async () => {
    const ACOMPANHAR = 'https://app.dmsregem.com/r/tok-35';
    const pedidos = (nome: string) =>
      nome === 'pedidos_do_cliente'
        ? [
            { numero: 36, status: 'entregue' },
            { numero: 35, status: 'despachado', acompanhar: { linkAcompanhar: ACOMPANHAR } },
          ]
        : { de: nome };
    const ia = 'Pelo link de acompanhamento você vê a posição do pedido: 👇\n\nVale descer quando ele estiver perto.\nOPCOES: Ver acompanhamento do pedido';
    const m = montar([usar('pedidos_do_cliente'), texto(ia)], { dados: pedidos });
    await m.servico.responder({ ...msg, texto: 'e se eu não puder descer na hora?' });
    expect(m.respondidos[0].texto).toBe(`Pelo link de acompanhamento você vê a posição do pedido: 👇\n${ACOMPANHAR}\n\nVale descer quando ele estiver perto.`);
    expect(m.respondidos[0].opcoes ?? []).toEqual([]);
  });

  it('C26 (ERR-2144): a consulta só com o nome não é procura — a frase que a conta não sai; com o produto e o valor, ela fica', async () => {
    const ia = 'Procurei pelo nome Roberto e não apareceu nenhum pedido.\n\nMe diga um produto e o valor total.';
    const dados = (nome: string) => (nome === 'pedidos_do_cliente' ? { achado: null, achadoPor: null, pedidosDesteTelefone: [] } : { de: nome });
    const soNome = montar([usar('pedidos_do_cliente', { numero: '', nome: 'Roberto', telefoneDoPedido: '', produto: '', valorTotal: '' }), texto(ia)], { dados });
    await soNome.servico.responder({ ...msg, texto: 'procura pelo nome, é Roberto' });
    expect(soNome.respondidos[0].texto).toBe('Só com o nome eu não consigo localizar o pedido.\n\nMe diga um produto e o valor total.');
    const comDetalhe = montar([usar('pedidos_do_cliente', { nome: 'Roberto', produto: 'x-bacon', valorTotal: '29,90' }), texto(ia)], { dados });
    await comDetalhe.servico.responder({ ...msg, texto: 'foi um x-bacon de 29,90, no nome Roberto' });
    expect(comDetalhe.respondidos[0].texto).toBe(ia);
  });

  it('C18 da rodada de 25/12 (ERR-1984): com o pedido consultado, "pelo link você vê a situação" leva o de acompanhar — nunca o do cardápio', async () => {
    const ACOMPANHAR = 'https://app.dmsregem.com/r/tok-56';
    const dados = (nome: string) => (nome === 'pedidos_do_cliente' ? [{ numero: 56, status: 'despachado', acompanhar: { linkAcompanhar: ACOMPANHAR } }] : comLink(nome));
    const ia = 'Sim, o seu pedido nº 56 já saiu e está com o entregador.\n\nEnquanto isso, pelo link você vê a situação do pedido.';
    const m = montar([usar('pedidos_do_cliente'), texto(ia)], { dados });
    await m.servico.responder({ ...msg, texto: 'quanto tempo mais ou menos?' });
    expect(m.executadas).toEqual(['pedidos_do_cliente']); // o link do cardápio nem é buscado
    expect(m.respondidos[0].texto).toBe(`${ia}\n${ACOMPANHAR}`);
    // A loja consultada na mesma resposta (o horário) traz o link do cardápio: ele não entra na resposta sobre o pedido.
    const comALoja = montar([usar('consultar_loja'), usar('pedidos_do_cliente'), texto('Já saiu! É só abrir o link 👇')], { dados });
    await comALoja.servico.responder({ ...msg, texto: 'cadê meu lanche?' });
    expect(comALoja.respondidos[0].texto).toBe(`Já saiu! É só abrir o link 👇\n${ACOMPANHAR}`);
    // O de acompanhar que já foi nesta conversa não se repete, e o do cardápio não entra no lugar.
    const memoria = [{ pergunta: 'cadê meu lanche?', resposta: `Já está com o entregador.\n${ACOMPANHAR}`, consultas: ['pedidos_do_cliente'], hora: '12:50', em: new Date(Date.now() - 60_000) }];
    const deNovo = montar([usar('pedidos_do_cliente'), texto(ia)], { dados, memoria });
    await deNovo.servico.responder({ ...msg, texto: 'quanto tempo mais ou menos?' });
    expect(deNovo.respondidos[0].texto).toBe(ia);
  });

  it('C17 (ERR-2145): a previsão que já passou não sai como hora que ainda vale; a que ainda vale sai como veio', async () => {
    const relogio = jest.spyOn(dataDaOperacao, 'horaAgora');
    try {
      const ia = 'Já chamei alguém da equipe.\n\nEnquanto isso, o pedido segue em produção, com previsão até as 16h27.';
      for (const [agora, sai] of [
        ['16:32', 'Já chamei alguém da equipe.\n\nEnquanto isso, o pedido segue em produção, e a previsão, que era até as 16h27, já passou.'],
        ['16:20', ia],
      ]) {
        relogio.mockReturnValue(agora);
        const m = montar([usar('pedidos_do_cliente'), texto(ia)]);
        await m.servico.responder({ ...msg, texto: 'não tem um horário mais certo?' });
        expect([agora, m.respondidos[0].texto]).toEqual([agora, sai]);
      }
    } finally {
      relogio.mockRestore();
    }
  });

  it('C1 (ERR-2169): "a loja já tem o código para informar ao entregador" sai como "diga a ele o código"', async () => {
    const m = montar([usar('pedidos_do_cliente'), texto('Quando ele sair para a entrega, a loja já tem o código de entrega 6983 para informar ao entregador.')]);
    await m.servico.responder({ ...msg, texto: 'cadê meu pedido?' });
    expect(m.respondidos[0].texto).toBe('Quando o entregador chegar, diga a ele o código de entrega 6983.');
  });

  // A noite de 29/12/2026: o cliente tocou em "Quero acompanhar meu pedido!" e recebeu dois botões e nenhum link.
  it('quem pede para acompanhar recebe o link do pedido, e a opção que só o abria sai', async () => {
    // A hora da previsão desta conversa ainda vale, a qualquer hora em que o teste rode (ERR-2145).
    const relogio = jest.spyOn(dataDaOperacao, 'horaAgora').mockReturnValue('21:40');
    const ACOMPANHAR = 'https://app.dmsregem.com/r/tok-142';
    const dados = (nome: string) => (nome === 'pedidos_do_cliente' ? [{ numero: 142, status: 'em_preparo', acompanhar: { linkAcompanhar: ACOMPANHAR } }] : comLink(nome));
    const ia = 'O pedido *142* está em produção 👨‍🍳. A previsão é até as 21h55.\n\nPode acompanhar por aqui:\n\nOPCOES: Acompanhar pedido | Ver resumo do pedido';
    const m = montar([usar('pedidos_do_cliente'), texto(ia)], { dados });
    await m.servico.responder({ ...msg, texto: 'Quero acompanhar meu pedido!' });
    relogio.mockRestore();
    expect(m.executadas).not.toContain('link_personalizado'); // o do cardápio nem é buscado
    expect(m.respondidos[0].texto).toBe(`O pedido *142* está em produção 👨‍🍳. A previsão é até as 21h55.\n\nPode acompanhar por aqui:\n${ACOMPANHAR}`);
    expect((m.respondidos[0].opcoes ?? []).map((o: any) => o.titulo)).toEqual(['Ver resumo do pedido']);
    // Só a situação, sem falar de link: vai no fim. Pediu de novo na mesma conversa: vai de novo.
    const memoria = [{ pergunta: 'Quero acompanhar meu pedido!', resposta: `Já foi aceito.\n${ACOMPANHAR}`, consultas: ['pedidos_do_cliente'], hora: '12:50', em: new Date(Date.now() - 60_000) }];
    for (const extra of [{}, { memoria }]) {
      const n = montar([usar('pedidos_do_cliente'), texto('Seu pedido nº 142 continua em produção.')], { dados, ...extra });
      await n.servico.responder({ ...msg, texto: 'Quero acompanhar meu pedido!' });
      expect(n.respondidos[0].texto).toBe(`Seu pedido nº 142 continua em produção.\n\nAcompanhe por este link:\n${ACOMPANHAR}`);
    }
    // Quem não pediu para acompanhar não recebe o link por conta própria.
    const q = montar([usar('pedidos_do_cliente'), texto('Seu pedido nº 142 continua em produção.')], { dados });
    await q.servico.responder({ ...msg, texto: 'quanto falta?' });
    expect(q.respondidos[0].texto).toBe('Seu pedido nº 142 continua em produção.');
  });

  // O pedido pelo número que o cliente disse (22/12/2026): o link de acompanhar é só o do pedido achado NESTE telefone — nunca
  // o de outro pedido deste telefone numa resposta sobre o pedido de outro telefone.
  it('com o número do pedido: o link é o do achado neste telefone; o achado de outro telefone não leva link nenhum', async () => {
    const ACHADO = 'https://app.dmsregem.com/r/tok-98';
    const OUTRO_DESTE = 'https://app.dmsregem.com/r/tok-55';
    const ia = 'Pelo link de acompanhamento você vê a posição do pedido: 👇';
    const resposta = (achadoPor: string | null) => (nome: string) =>
      nome === 'pedidos_do_cliente'
        ? {
            numeroProcurado: '98',
            achadoPor,
            achado: achadoPor === 'deste_telefone' ? { displayId: '98', acompanhar: { linkAcompanhar: ACHADO } } : achadoPor ? { displayId: '98', deOutroTelefone: true } : null,
            pedidosDesteTelefone: [{ displayId: '55', acompanhar: { linkAcompanhar: OUTRO_DESTE } }],
            comoResponder: '…',
          }
        : { de: nome };
    const deste = montar([usar('pedidos_do_cliente'), texto(ia)], { dados: resposta('deste_telefone') });
    await deste.servico.responder({ ...msg, texto: 'cadê o pedido 98?' });
    expect(deste.respondidos[0].texto).toContain(ACHADO);
    expect(deste.respondidos[0].texto).not.toContain(OUTRO_DESTE);
    for (const achadoPor of ['outro_telefone', null]) {
      const m = montar([usar('pedidos_do_cliente'), texto(ia)], { dados: resposta(achadoPor) });
      await m.servico.responder({ ...msg, texto: 'cadê o pedido 98?' });
      expect(m.respondidos[0].texto).not.toContain('/r/');
    }
  });

  // ERR-2175: a resposta seguinte, sem consulta nenhuma, usa o que a última consulta da conversa disse sobre os avisos.
  it('a promessa de aviso: a do pedido do cardápio fica, a do pedido de outro telefone vira a verdade, também sem consulta nova', async () => {
    const verdadeira = 'Pode deixar, Jô! Assim que ele sair para a entrega, te aviso por aqui.';
    const pedido = (acompanhar: any) => (nome: string) =>
      nome === 'pedidos_do_cliente' ? [{ displayId: '98', acompanhar: { linkAcompanhar: 'https://app.dmsregem.com/r/tok-98', ...acompanhar } }] : { de: nome };
    const nosso = montar([usar('pedidos_do_cliente'), texto(verdadeira)], { dados: pedido({ avisaAqui: true, avisoDeChegada: { situacao: 'semAviso', minutosAntes: null } }) });
    await nosso.servico.responder({ ...msg, texto: 'me avisa quando sair?' });
    expect(nosso.respondidos[0].texto).toContain(verdadeira);
    expect(nosso.guardados[0][3].avisos).toEqual({ semAviso: true, semAvisoDoPronto: false, avisaDaSaida: true, avisaNaVez: false, deOutroTelefone: false });

    const achado = { numeroProcurado: '98', achadoPor: 'outro_telefone', achado: { displayId: '98', deOutroTelefone: true }, pedidosDesteTelefone: [], comoResponder: '…' };
    const deOutro = montar([usar('pedidos_do_cliente'), texto('O pedido 98 está em produção.')], { dados: (nome) => (nome === 'pedidos_do_cliente' ? achado : { de: nome }) });
    await deOutro.servico.responder({ ...msg, texto: 'cadê o pedido 98 da Ana?' });
    const avisos = deOutro.guardados[0][3].avisos;
    expect(avisos.deOutroTelefone).toBe(true);

    const vezes = [{ pergunta: 'cadê o pedido 98 da Ana?', resposta: 'O pedido 98 está em produção.', consultas: ['pedidos_do_cliente'], hora: '20:00', em: new Date(), avisos }];
    const depois = montar([texto('Claro, Ana! Quando ele sair, você recebe o aviso por aqui.')], { memoria: vezes });
    await depois.servico.responder({ ...msg, texto: 'me avisa quando sair?' });
    expect(depois.respondidos[0].texto).toBe('Ana, por aqui eu não consigo avisar sobre esse pedido: ele foi feito por outro telefone.');
    expect(depois.guardados[0][3].avisos).toBeNull();
  });

  it('C12 da 15ª rodada: a frase que desdiz o valor já dito, sem o certo no lugar, não chega ao cliente nem à memória', async () => {
    const ia =
      'Juliana, o pedido nº 22 foi cancelado e a cozinha já foi avisada. Também corrijo o que eu disse antes: não consultei o valor, então não confirme aquele R$ 36,90 que mencionei. Quando quiser, é só me chamar.';
    const m = montar([usar('mexer_no_pedido'), texto(ia)]);
    await m.servico.responder({ ...msg, texto: 'Sim, cancelar' });
    const esperado = 'Juliana, o pedido nº 22 foi cancelado e a cozinha já foi avisada. Quando quiser, é só me chamar.';
    expect(m.respondidos[0].texto).toBe(esperado);
    expect(m.guardados[0][2].resposta).toBe(esperado);
  });

  it('A10 da 16ª rodada: o link do cardápio anunciado sem ferramenta de link nesta resposta — o Regem busca o do cliente e ele vai junto', async () => {
    const ia = 'O X-Bacon é um dos carros-chefes. Você pode ver as fotos e montar o pedido por este link:\nOPCOES: Quero o X-Bacon | Quero o trio';
    const m = montar([usar('buscar_no_cardapio'), texto(ia)], { dados: comLink });
    await m.servico.responder({ ...msg, texto: 'qual o que mais sai na sexta?' });
    expect(m.executadas).toEqual(['buscar_no_cardapio', 'link_personalizado']);
    expect(m.respondidos[0].texto).toBe(`O X-Bacon é um dos carros-chefes. Você pode ver as fotos e montar o pedido por este link:\n${LINK}`);
    // Sem anúncio, nenhuma busca a mais; e o link que já veio nesta resposta não é buscado de novo.
    const semAnuncio = montar([usar('buscar_no_cardapio'), texto('O X-Bacon custa R$ 25,90.')], { dados: comLink });
    await semAnuncio.servico.responder({ ...msg, texto: 'quanto é o x-bacon?' });
    expect(semAnuncio.executadas).toEqual(['buscar_no_cardapio']);
    const jaVeio = montar([usar('link_personalizado'), texto('Pode montar por este link 👇')], { dados: comLink });
    await jaVeio.servico.responder({ ...msg, texto: 'quero pedir' });
    expect(jaVeio.executadas).toEqual(['link_personalizado']);
    // No chat da plataforma a ferramenta não funciona: nada é buscado.
    const noChat = montar([usar('buscar_no_cardapio'), texto(ia)], { dados: comLink });
    await noChat.servico.responder({ ...msg, provedor: 'interno', instancia: 'chat:ifood:abc', texto: 'qual o que mais sai?' }).catch(() => null);
    expect(noChat.executadas).not.toContain('link_personalizado');
  });

  // A noite de 30/12/2026 (ERR-2133): a loja ensinou o link do cardápio antigo para os pontos de lá, e ele foi no "Fazer outro pedido".
  it('o link ensinado de outro lugar, mandado como o cardápio, é trocado pelo do cliente; no assunto dele, fica', async () => {
    const ANTIGO = 'https://pedido.anota.ai/loja/burger-da-praca';
    const instrucoes = `INSTRUCOES DO REGEM\n\n${TITULO_DO_CONHECIMENTO}\n- Pergunta: "e os meus pontos do Anota AI?"\n  Responda: Valem até 15/01, só por lá: ${ANTIGO}\n\nFIM`;
    const ia = `Claro! Pelo cardápio online você vê as fotos e monta o pedido. Aqui está o link:\n\n${ANTIGO}`;
    const m = montar([texto(ia)], { dados: comLink, instrucoes });
    await m.servico.responder({ ...msg, texto: 'Fazer outro pedido' });
    expect(m.executadas).toEqual(['link_personalizado']);
    expect(m.respondidos[0].texto).toBe(ia.replace(ANTIGO, LINK));
    expect(m.guardados[0][2].resposta).toBe(ia.replace(ANTIGO, LINK));
    const doAssunto = montar([texto(`Os pontos do Anota AI valem lá até 15/01, pelo cardápio de lá:\n${ANTIGO}`)], { dados: comLink, instrucoes });
    await doAssunto.servico.responder({ ...msg, texto: 'e os meus pontos?' });
    expect(doAssunto.respondidos[0].texto).toContain(ANTIGO);
    expect(doAssunto.executadas).toEqual([]);
  });

  it('ERR-1254: o link que já saiu nesta conversa não sai de novo sem o cliente pedir; pedindo, sai', async () => {
    const memoria = [{ pergunta: 'qual o mais pedido?', resposta: `Temos X-Bacon e X-Salada.\nPara pedir: ${LINK}`, consultas: ['link_personalizado'], hora: '10:00', em: new Date(Date.now() - 60_000) }];
    const ia = `Eu ficaria com o X-Bacon 🍔.\n\nPelo cardápio online você fecha o pedido: https://app.dmsregem.com/c/tok`;
    const m = montar([usar('buscar_no_cardapio'), texto(ia)], { memoria });
    await m.servico.responder({ ...msg, texto: 'qual vocês recomendam?' });
    expect(m.respondidos[0].texto).toBe('Eu ficaria com o X-Bacon 🍔.');
    expect(m.guardados[0][2].resposta).toBe('Eu ficaria com o X-Bacon 🍔.');
    const pediu = montar([usar('buscar_no_cardapio'), texto(ia)], { memoria });
    await pediu.servico.responder({ ...msg, texto: 'cadê o link?' });
    expect(pediu.respondidos[0].texto).toBe(ia);
  });
});

describe('a opção escolhida pelo número no serviço (10ª rodada, 03/12/2026)', () => {
  const LINK = 'https://app.dmsregem.com/c/tok?u=EtQR100y';
  const antes = (resposta: string, min = 1) => ({ pergunta: 'x', resposta, consultas: [], hora: '10:00', em: new Date(Date.now() - min * 60_000) });

  it('B11 e A8: o "1" chega ao mexer_no_pedido com o horário como o Regem ofereceu, e o menu que sobrou do anterior não sai', async () => {
    const memoria = [antes('Para quando?\nOPCOES: Amanhã 10:45 da manhã | Amanhã 11:00 da manhã')];
    const m = montar([usar('mexer_no_pedido', { acao: 'agendar', observacao: 'amanhã 10:45' }), texto('Combinado, fica para amanhã.\nOPCOES: Amanhã 11:00 da manhã')], { memoria });
    const entradas: any[] = [];
    m.ferramentas.executar = async (nome: string, entrada: any) => {
      entradas.push([nome, entrada]);
      return { ok: true, dados: {} };
    };
    await m.servico.responder({ ...msg, texto: '1' });
    expect(entradas).toEqual([['mexer_no_pedido', { acao: 'agendar', observacao: 'Amanhã 10:45 da manhã' }]]);
    expect(m.respondidos[0]).toMatchObject({ texto: 'Combinado, fica para amanhã.', opcoes: [] });
  });

  it('A11: o "1" de "Ver cardápio" pede o link — o link já mandado fica; "ok" não pede, e ele sai', async () => {
    const memoria = [antes(`Aqui está: ${LINK}`, 3), antes('A loja fica na Avenida das Palmeiras, 500.\nOPCOES: Ver cardápio | Só queria o endereço')];
    const ia = `Aqui está o cardápio de novo 👇\n${LINK}`;
    const m = montar([usar('link_personalizado'), texto(ia)], { memoria, dados: () => ({ slug: 'EtQR100y', url: LINK }) });
    await m.servico.responder({ ...msg, texto: '1' });
    expect(m.respondidos[0].texto).toBe(ia);
    const ok = montar([usar('buscar_no_cardapio'), texto(`Perfeito!\nPara pedir: ${LINK}`)], { memoria });
    await ok.servico.responder({ ...msg, texto: 'ok' });
    expect(ok.respondidos[0].texto).toBe('Perfeito!');
  });
});

describe('A2: os ajustes medidos na primeira noite', () => {
  afterEach(() => esquecerAndamentos());

  it('a situação de agora (com a hora) sai do trecho em cache e vai antes do bloco da conversa', async () => {
    const instrucoes = 'REGRAS DA LOJA\n\nSITUAÇÃO DA LOJA AGORA (lida do sistema nesta mensagem: domingo, 16:52).\n- Entrega: aberta.';
    const m = montar([texto('Oi!')], { instrucoes });
    await m.servico.responder(msg);
    const [fixo, conversa] = m.perguntas[0].system;
    expect(fixo).toEqual({ type: 'text', text: `REGRAS DA LOJA\n\n${INSTRUCAO_DO_ASSUNTO}`, cache_control: { type: 'ephemeral' } });
    expect(conversa.text.startsWith('SITUAÇÃO DA LOJA AGORA (lida do sistema nesta mensagem: domingo, 16:52).\n- Entrega: aberta.\n\nO cliente se chama Ana.')).toBe(true);
  });

  it('o ver_pedido devolve o contexto já lido nesta resposta; depois de uma ação, consulta de novo', async () => {
    const contexto = { cliente: { conhecido: true, nome: 'Ana' }, emCurso: true, pedido: { itens: [] } };
    const m = montar([usar('ver_pedido'), usar('mexer_no_pedido', { acao: 'adicionar' }), usar('ver_pedido'), texto('Pus 1 X-Bacon.')], { contexto });
    await m.servico.responder({ ...msg, texto: 'quero um x-bacon' });
    expect(m.executadas).toEqual(['mexer_no_pedido', 'ver_pedido']);
    // O 1º ver_pedido voltou ao modelo com o contexto (uma cópia), o 2º com o que a rota devolveu.
    const primeiro = m.perguntas[1].messages[m.perguntas[1].messages.length - 1].content[0];
    expect(JSON.parse(primeiro.content)).toEqual(contexto);
  });

  it('o cliente escreveu no meio: o ver_pedido seguinte consulta de novo (um "sim" pode ter anotado a confirmação)', async () => {
    const m = montar([usar('ver_pedido'), usar('ver_pedido'), texto('Pronto!')], { contexto: { emCurso: true } });
    await entregarSegurando(msg, async () => true);
    await entregarSegurando({ ...msg, texto: 'sim', mensagemId: 'w2' }, async () => true);
    await m.servico.responder(msg);
    expect(m.executadas).toEqual(['ver_pedido']);
  });
});

describe('A3: o que chega no meio, a resposta que morreu e a retomada', () => {
  afterEach(() => esquecerAndamentos());

  it('a mensagem que chega enquanto a IA pensa entra na MESMA resposta (sem jogar a rodada fora) e a resposta cita a última', async () => {
    const m = montar([texto('Temos coca sim!'), texto('Temos coca e guaraná!')]);
    // A "resposta em andamento" de verdade: a 1ª mensagem abre, a 2ª chega no meio e espera na fila.
    await entregarSegurando(msg, async () => true);
    await entregarSegurando({ ...msg, texto: 'tem guaraná também?', mensagemId: 'w2' }, async () => true);
    const trilha = await m.servico.responder(msg);
    expect(m.perguntas).toHaveLength(2);
    const ultima = m.perguntas[1].messages[m.perguntas[1].messages.length - 1].content[0].text;
    expect(ultima).toContain(AVISO_DO_QUE_CHEGOU);
    expect(ultima).toContain('tem guaraná também?');
    expect(m.respondidos).toHaveLength(1);
    expect(m.respondidos[0]).toMatchObject({ texto: 'Temos coca e guaraná!', responderA: 'w2' });
    expect(m.guardados[0][2].pergunta).toBe('tem coca?\ntem guaraná também?');
    expect(trilha.chegaramNoMeio).toBe(1);
    // A fila ficou vazia: no fim da resposta, nada é jogado fora nem mandado de novo ao robô.
    expect(fimDaResposta(EMPRESA, msg.de, true)).toBe('enviar');
  });

  it('a entrega repetida da mesma mensagem (a Meta repete depois de um reinício) não vira outra resposta', async () => {
    const m = montar([texto('Oi!')]);
    expect(await m.servico.atenderComRegistro(msg)).not.toBeNull();
    expect(await m.servico.atenderComRegistro(msg)).toBeNull();
    expect(m.respondidos).toHaveLength(1);
    expect(m.registro.terminados).toEqual([['r1', 'respondida']]);
  });

  // A noite simulada (A2, 29/11/2026): a entrega repetida abre a "resposta em andamento" e nenhum `responder` a fecha — a mensagem
  // seguinte do cliente esperava os 90 s do prazo. Agora a vez se fecha na hora e o que esperava vai ao robô sozinho.
  it('a entrega repetida fecha a vez que abriu: a mensagem que o cliente mandou depois não espera o prazo', async () => {
    const m = montar([texto('Oi!')]);
    expect(await m.servico.atenderComRegistro(msg)).not.toBeNull();
    const entregues: any[] = [];
    const reentregues: any[] = [];
    const entregar = async (x: any) => (entregues.push(x), true);
    const reentregar = async (x: any) => (reentregues.push(x), true);
    // A plataforma reenvia a mesma mensagem: a "resposta em andamento" abre a vez e a mensagem vai ao motor…
    await entregarSegurando(msg, entregar, reentregar);
    // …e o cliente escreve de novo enquanto o motor confere o registro: espera na fila.
    await entregarSegurando({ ...msg, texto: 'e guaraná?', mensagemId: 'w9' }, entregar, reentregar);
    expect(andamentoDe(EMPRESA, msg.de)).toMatchObject({ fila: 1 });
    expect(await m.servico.atenderComRegistro(msg)).toBeNull();
    expect(andamentoDe(EMPRESA, msg.de)).toBeNull();
    // O que esperava vai ao robô SOZINHO, sem a marca de "a resposta anterior não foi enviada" (não havia resposta).
    expect(reentregues).toHaveLength(1);
    expect(reentregues[0]).toMatchObject({ texto: 'e guaraná?', textosDoCliente: ['e guaraná?'] });
    expect(m.respondidos).toHaveLength(1);
  });

  it('o texto da resposta que morreu num reinício vai antes da mensagem nova', async () => {
    const m = montar([texto('Certo!')]);
    m.registro.antes.push('quero um x-bacon');
    await m.servico.atenderComRegistro({ ...msg, texto: 'e uma coca' });
    expect(m.perguntas[0].messages[0].content[0].text).toBe('quero um x-bacon\ne uma coca');
    expect(m.guardados[0][2].pergunta).toBe('quero um x-bacon\ne uma coca');
  });

  it('a rotina retoma a resposta parada com o aviso de não refazer nada; na tentativa seguinte, chama a equipe', async () => {
    const m = montar([usar('ver_pedido'), texto('Seu pedido está com 1 X-Bacon.')]);
    m.registro.paradas.push({ id: 'p1', pegaEm: 'x', tentativas: 2, msg, antes: [] });
    expect(await m.servico.retomarAsParadas()).toBe(1);
    expect(m.perguntas[0].messages[0].content[0].text).toBe(`tem coca?${AVISO_DA_RETOMADA}`);
    expect(m.respondidos[0].texto).toBe('Seu pedido está com 1 X-Bacon.');
    expect(m.registro.terminados).toEqual([['p1', 'respondida']]);
    // Na memória vai a pergunta do cliente, sem o aviso.
    expect(m.guardados[0][2].pergunta).toBe('tem coca?');

    m.registro.paradas.push({ id: 'p2', pegaEm: 'y', tentativas: 3, msg, antes: [] });
    await m.servico.retomarAsParadas();
    expect(m.chamados).toHaveLength(1);
    expect(m.respondidos[1].texto).toContain('Já chamei alguém da equipe');
    expect(m.registro.terminados).toContainEqual(['p2', 'falhou']);
  });
});

// Os agentes do hub, fase 3: com o atendente parado, a conversa é da equipe (um caso, pela porta do "chamar atendente", que soma
// o que vier depois) e o cliente não lê nada sobre isso.
describe('o atendente parado', () => {
  afterEach(() => esquecerAndamentos());
  const LOJA = '11111111-1111-4111-8111-111111111111';
  /** As contas de verdade (sem banco: a loja da conta é a empresa), com a parada como o hub a manda. */
  const comContas = (m: ReturnType<typeof montar>) => {
    const contas = new AgentesService({ execute: async () => ({ rows: [{ empresa: 'Teste', id: LOJA, nome: 'Loja' }] }) } as any);
    (m.servico as any).agentes = contas;
    let versao = 0;
    const parar = (itens: any[] = [{ alvo: AGENTE_ATENDENTE }]) => contas.doHub()!.aoLerLista({ versao: ++versao, itens: itens.map((i) => ({ nivel: 'agente', produto: 'regem', ...i })) } as any);
    return { contas, parar };
  };

  it('antes de começar: nem a IA nem o áudio, um caso para a equipe com o que o cliente escreveu, e nenhuma mensagem ao cliente', async () => {
    const m = montar([]);
    const { parar } = comContas(m);
    parar();
    const trilha = await m.servico.atenderComRegistro(msg);
    expect(m.perguntas).toEqual([]);
    expect(m.respondidos).toEqual([]);
    expect(m.guardados).toEqual([]);
    expect(m.chamados).toHaveLength(1);
    expect(m.chamados[0]).toMatchObject({ tipo: 'outro', urgente: false, telefone: msg.de, cliente: 'Ana' });
    expect(m.chamados[0].mensagem).toBe('Motivo: o atendente virtual está parado, e esta conversa é com a equipe\nQuer: tem coca?\nJá fiz: nada, o atendente não respondeu');
    // A vez se encerra (o "digitando" para) e o registro fecha sem contar como resposta.
    expect(m.encerradas).toHaveLength(1);
    expect(m.registro.terminados).toEqual([['r1', 'calada']]);
    expect(trilha).toMatchObject({ parado: 'caso', falha: null, chamadas: 0 });
  });

  it('a fala que não espera entra com a urgência dela, não como um caso comum', async () => {
    const m = montar([], { dados: () => ({ ok: true, id: 'caso-2' }) });
    comContas(m).parar();
    await m.servico.responder({ ...msg, texto: 'passei mal com o lanche' });
    expect(m.entradas).toEqual([['chamar_atendente', expect.objectContaining({ nivel: 1 })]]);
    expect(m.chamados).toEqual([]);
    expect(m.respondidos).toEqual([]);
  });

  it('o caso que não abriu não some: a resposta registrada fica em aberto e a rotina tenta de novo', async () => {
    const m = montar([]);
    comContas(m).parar();
    let vezes = 0;
    m.ferramentas.chamarAEquipe = async (_c: any, corpo: any) => {
      if (vezes++ === 0) throw new Error('banco fora');
      m.chamados.push(corpo);
      return { ok: true, id: 'caso-1' };
    };
    expect(await m.servico.atenderComRegistro(msg)).toMatchObject({ parado: 'sem_caso' });
    expect(m.registro.terminados).toEqual([]);
    m.registro.paradas.push({ id: 'r1', pegaEm: 'x', tentativas: 2, msg, antes: [] });
    await m.servico.retomarAsParadas();
    expect(m.chamados).toHaveLength(1);
    expect(m.registro.terminados).toEqual([['r1', 'calada']]);
    expect(m.respondidos).toEqual([]);
  });

  it('parou no meio, sem nada feito: a próxima ferramenta não roda, a resposta não sai e a conversa é da equipe', async () => {
    const m = montar([r([{ type: 'tool_use', id: 't1', name: 'mexer_no_pedido', input: {} }, { type: 'tool_use', id: 't2', name: 'mexer_no_pedido', input: { x: 1 } }], 'tool_use'), texto('Pronto!')], {
      dados: () => {
        throw new Error('trocado abaixo');
      },
    });
    const { parar } = comContas(m);
    // A 1ª ferramenta é recusada pela rota (nada feito), e a parada chega enquanto ela roda.
    const rodadas: string[] = [];
    m.ferramentas.executar = async (nome: string) => {
      rodadas.push(nome);
      parar();
      return { ok: false, dados: { erro: 'recusado' } };
    };
    const trilha = await m.servico.responder(msg);
    expect(rodadas).toEqual(['mexer_no_pedido']);
    expect(m.perguntas).toHaveLength(1);
    expect(m.respondidos).toEqual([]);
    expect(m.chamados).toHaveLength(1);
    expect(trilha.parado).toBe('caso');
  });

  it('parou enquanto a IA escrevia, com o pedido do cliente já gravado: a resposta que diz o que foi feito sai', async () => {
    const m = montar([usar('registrar_pedido', { a: 1 }), texto('Pedido registrado! São R$ 30.')]);
    const { parar } = comContas(m);
    const pedir = (m.servico as any).ia.pedir;
    let n = 0;
    (m.servico as any).ia.pedir = async (...a: any[]) => {
      const resp = await pedir(...a);
      if (++n === 2) parar();
      return resp;
    };
    const trilha = await m.servico.responder(msg);
    expect(m.executadas).toEqual(['registrar_pedido']);
    expect(m.respondidos).toHaveLength(1);
    expect(m.respondidos[0].texto).toBe('Pedido registrado! São R$ 30.');
    expect(m.chamados).toEqual([]);
    expect(trilha.parado).toBeUndefined();
  });

  it('parou depois de o pedido ser gravado e antes de a IA responder: o caso diz o que já foi feito', async () => {
    const m = montar([usar('registrar_pedido', { a: 1 }), texto('nunca chega')]);
    const { parar } = comContas(m);
    m.ferramentas.executar = async (nome: string) => {
      m.executadas.push(nome);
      parar();
      return { ok: true, dados: { ok: true } };
    };
    await m.servico.responder(msg);
    expect(m.perguntas).toHaveLength(1);
    expect(m.respondidos).toEqual([]);
    expect(m.chamados[0].mensagem).toContain('Já fiz: registrar_pedido; confira o pedido antes de continuar');
  });

  it('a porta da IA que diz "parado" não vira falha técnica: a conversa vai para a equipe, sem a mensagem de falha', async () => {
    const m = montar([new FalhaDaIa('agente_parado', null)]);
    comContas(m);
    const trilha = await m.servico.responder(msg);
    expect(m.respondidos).toEqual([]);
    expect(m.chamados).toHaveLength(1);
    expect(trilha).toMatchObject({ falha: null, parado: 'caso' });
  });

  it('cada ferramenta entra na conta com a conversa: vinte clientes pedindo a mesma coisa não param o atendente; um laço, sim', async () => {
    const uma = async (de: string, contas: AgentesService) => {
      const m = montar([usar('buscar_no_cardapio', { busca: 'coca' }), texto('Temos sim!')]);
      (m.servico as any).agentes = contas;
      await m.servico.responder({ ...msg, de });
      return m;
    };
    const { contas } = comContas(montar([]));
    for (let i = 0; i < 25; i++) await uma(`55219999900${10 + i}`, contas);
    expect((await uma('5521999990099', contas)).respondidos).toHaveLength(1);
    expect(contas.doHub()!.relatorio().numeros[0]).toMatchObject({ agente: 'atendente', loja: LOJA, chamadas: 26, repetidas: 0 });
    // Agora a MESMA conversa, vinte vezes: na seguinte, a conversa vai para a equipe.
    for (let i = 0; i < 20; i++) await uma(msg.de, contas);
    const depois = await uma(msg.de, contas);
    expect(depois.respondidos).toEqual([]);
    expect(depois.chamados).toHaveLength(1);
  });

  it('a avaliação (a chave da distribuição) não conta e a parada não a toca', async () => {
    const m = montar([]);
    const { contas, parar } = comContas(m);
    parar();
    await m.servico.responder(msg, { pedir: async () => texto('Oi!') });
    expect(m.respondidos).toHaveLength(1);
    expect(contas.doHub()!.relatorio().numeros).toEqual([]);
  });
});

describe('a entrega ao robô com o motor registrado', () => {
  afterEach(() => definirMotorDoAtendente(null));

  it('empresa ligada: o motor atende e nada vai ao n8n', async () => {
    const atendidas: any[] = [];
    definirMotorDoAtendente({ aceita: () => true, atender: (m) => atendidas.push(m) });
    const buscar = jest.fn();
    process.env.N8N_ROBO_WEBHOOK_URL = 'https://n8n.exemplo/webhook/x';
    expect(await entregarAoRobo(msg, buscar as any)).toBe(true);
    expect(atendidas).toEqual([msg]);
    expect(buscar).not.toHaveBeenCalled();
  });

  it('empresa não ligada (ou o motor falhou ao decidir): segue para o n8n como antes', async () => {
    const buscar = jest.fn(async () => ({ ok: true }) as any);
    process.env.N8N_ROBO_WEBHOOK_URL = 'https://n8n.exemplo/webhook/x';
    definirMotorDoAtendente({ aceita: () => false, atender: () => undefined });
    expect(await entregarAoRobo(msg, buscar as any)).toBe(true);
    definirMotorDoAtendente({
      aceita: () => {
        throw new Error('quebrou');
      },
      atender: () => undefined,
    });
    expect(await entregarAoRobo(msg, buscar as any)).toBe(true);
    expect(buscar).toHaveBeenCalledTimes(2);
    delete process.env.N8N_ROBO_WEBHOOK_URL;
  });
});

describe('Q7: nunca instantâneo — o piso pelo tamanho, contado da mensagem do cliente (o dono, 09/12/2026)', () => {
  afterEach(() => {
    trocarDormirDoPiso(null);
    esquecerAndamentos();
  });

  /** A espera de mentira: anota quanto esperou e quantas respostas já tinham saído naquela hora. */
  function comEspera(m: ReturnType<typeof montar>) {
    const esperas: Array<{ ms: number; jaSaiu: number }> = [];
    trocarDormirDoPiso(async (ms) => void esperas.push({ ms, jaSaiu: m.respondidos.length }));
    return esperas;
  }
  const agoraEmSegundos = () => Math.floor(Date.now() / 1000);

  it('a resposta de texto pronta cedo espera o que falta do piso ANTES de sair (o "digitando" segue no ar), e a trilha separa a espera', async () => {
    const m = montar([texto('Temos sim! A Coca 2L sai R$ 12. Quer que eu ponha no pedido?')]);
    const esperas = comEspera(m);
    const trilha = await m.servico.responder({ ...msg, timestamp: agoraEmSegundos() });
    expect(m.respondidos).toHaveLength(1);
    const piso = pisoDaResposta(m.respondidos[0].texto, false);
    expect(esperas).toHaveLength(1);
    expect(esperas[0].jaSaiu).toBe(0); // esperou antes do envio
    // a hora da Meta vem cortada no segundo: falta entre o piso − 1 s (e o tempo do teste) e o piso inteiro
    expect(esperas[0].ms).toBeGreaterThan(piso - 1_500);
    expect(esperas[0].ms).toBeLessThanOrEqual(piso);
    expect(trilha.msPiso).toBe(esperas[0].ms);
    expect(trilha.msResposta).toBeLessThan(esperas[0].ms); // a espera não entra no tempo de envio
  });

  it('o cliente impaciente espera o piso menor', async () => {
    const m = montar([texto('Já está saindo, uns 10 minutos!')]);
    const esperas = comEspera(m);
    await m.servico.responder({ ...msg, timestamp: agoraEmSegundos(), impaciente: { seguidas: 3, audio: false } });
    expect(esperas).toHaveLength(1);
    expect(esperas[0].ms).toBeLessThanOrEqual(pisoDaResposta(m.respondidos[0].texto, true));
    expect(esperas[0].ms).toBeLessThan(pisoDaResposta(m.respondidos[0].texto, false) - 1_500);
  });

  it('a resposta em áudio não espera o piso (a voz já leva o tempo, com o "gravando")', async () => {
    const m = montar([texto('Temos sim, o X-Bacon sai vinte e seis reais.')], { ouvido: { transcricao: 'tem x-bacon?', inaudivel: false, tom: 'animado' } });
    const esperas = comEspera(m);
    const trilha = await m.servico.responder({ ...msg, tipo: 'audio', texto: '', midiaId: 'm1', timestamp: agoraEmSegundos() });
    expect(m.respondidos[0].audio).toBeDefined();
    expect(esperas).toEqual([]);
    expect(trilha.msPiso).toBe(0);
  });

  it('a conversa de TESTE do atendente e a mensagem sem a hora saem sem piso', async () => {
    const teste = montar([texto('Temos sim.')]);
    const esperasDoTeste = comEspera(teste);
    await teste.servico.responder({ ...msg, instancia: chaveDoTeste('t1'), timestamp: agoraEmSegundos() });
    expect(teste.respondidos).toHaveLength(1);
    expect(esperasDoTeste).toEqual([]);

    const semHora = montar([texto('Temos sim.')]);
    const esperasSemHora = comEspera(semHora);
    await semHora.servico.responder(msg);
    expect(semHora.respondidos).toHaveLength(1);
    expect(esperasSemHora).toEqual([]);
  });
});

describe('o papo fora do assunto (o dono, 12/12/2026): responde, se despede na 3ª seguida e depois fica calado', () => {
  afterEach(() => {
    esquecerAndamentos();
    __testeDaConversaCalada.limpar();
  });

  const vez = (assunto?: string, pergunta = 'kkkk') => ({ pergunta, resposta: 'Haha 😄 Por aqui eu cuido dos pedidos!', consultas: [], hora: '20:00', ...(assunto ? { assunto } : {}) });
  const ultimaFala = (p: any) => {
    const c = p.messages[p.messages.length - 1].content;
    return Array.isArray(c) ? c.map((b: any) => String(b?.text ?? b?.content ?? '')).join('\n') : String(c);
  };

  it('a 1ª fora do assunto: responde como sempre, a marca nunca chega ao cliente e a vez fica "fora"', async () => {
    const m = montar([texto('Haha, essa foi boa! 😄 Por aqui eu cuido dos pedidos e das dúvidas da loja.\nASSUNTO: fora')]);
    const trilha = await m.servico.responder({ ...msg, texto: 'me conta uma piada' });
    expect(m.respondidos).toHaveLength(1);
    expect(m.respondidos[0].texto).toBe('Haha, essa foi boa! 😄 Por aqui eu cuido dos pedidos e das dúvidas da loja.');
    expect(m.respondidos[0].texto).not.toContain('ASSUNTO');
    expect(m.guardados[0][2].resposta).not.toContain('ASSUNTO');
    expect(m.guardados[0][3]).toMatchObject({ assunto: 'fora' });
    expect(trilha.assunto).toBe('fora');
    // Sem a despedida ainda: nenhuma dica vai junto.
    expect(ultimaFala(m.perguntas[0])).not.toContain('aviso do sistema');
  });

  it('a mensagem da loja depois de duas fora do assunto zera a contagem (a vez sem marca)', async () => {
    const m = montar([texto('Temos sim! A Coca 2L sai R$ 12.')], { memoria: [vez('fora'), vez('fora')] });
    const trilha = await m.servico.responder(msg);
    expect(m.respondidos[0].texto).toBe('Temos sim! A Coca 2L sai R$ 12.');
    expect(trilha.assunto).toBeNull();
    // A dica foi (as duas anteriores eram fora do assunto), mas a mensagem era da loja: só a resposta de sempre.
    expect(ultimaFala(m.perguntas[0])).toContain('as 2 últimas mensagens do cliente não foram sobre a loja');
  });

  it('a 3ª seguida: a dica da despedida VERDADEIRA vai junto, a vez fica "encerrou" e a conversa fica calada', async () => {
    const m = montar([texto('Foi bom conversar! 😊 Por aqui eu cuido dos pedidos e das dúvidas da loja — quando quiser pedir, é só mandar.\nASSUNTO: fora')], {
      memoria: [vez('fora', 'oi sumido'), vez('fora', 'kkkk')],
    });
    const trilha = await m.servico.responder({ ...msg, texto: 'você gosta de futebol?' });
    const pergunta = ultimaFala(m.perguntas[0]);
    expect(pergunta).toContain('despeça-se do papo com simpatia');
    expect(pergunta).toContain('Não diga que está ocupado, que tem outros atendimentos');
    expect(m.respondidos[0].texto).toBe('Foi bom conversar! 😊 Por aqui eu cuido dos pedidos e das dúvidas da loja — quando quiser pedir, é só mandar.');
    expect(trilha.assunto).toBe('encerrou');
    expect(m.guardados[0][3]).toMatchObject({ assunto: 'encerrou' });
    // A memória guarda o que o cliente disse, sem a dica.
    expect(m.guardados[0][2].pergunta).toBe('você gosta de futebol?');
    expect(estaCalada(EMPRESA, msg.de)).toBe(true);
  });

  it('depois da despedida, a conferência leve diz FORA: nada sai, a vez calada fica guardada e a resposta registrada fecha "calada"', async () => {
    const m = montar([texto('FORA')], { memoria: [vez('fora'), vez('fora'), vez('encerrou')], ultimasFalas: ['kkkk', 'você gosta de futebol?'] });
    const trilha = await m.servico.atenderComRegistro({ ...msg, texto: 'e de vôlei?' });
    // UMA chamada à IA: a conferência (uma palavra, sem as instruções, sem o cardápio, sem ferramentas).
    expect(m.perguntas).toHaveLength(1);
    // O teto cabe o raciocínio do Haiku 5.5 e a palavra (ERR-593); o esforço baixo deixa o raciocínio curto.
    expect(m.perguntas[0]).toMatchObject({ recurso: 'atendente', maxTokens: 1500, esforco: 'low', system: SISTEMA_DA_CONFERENCIA });
    expect(m.perguntas[0].tools).toBeUndefined();
    expect(ultimaFala(m.perguntas[0])).toContain('- você gosta de futebol?');
    expect(ultimaFala(m.perguntas[0])).toContain('"""e de vôlei?"""');
    expect(m.respondidos).toEqual([]);
    expect(m.guardados).toEqual([]);
    expect(m.calados).toHaveLength(1);
    expect(m.calados[0][2]).toBe('e de vôlei?');
    expect(m.calados[0][3]).toMatchObject({ assunto: 'calado', chamadas: 1, falha: null });
    // O "digitando" para e o que chegou no meio é solto (a vez termina sem mensagem).
    expect(m.encerradas).toEqual([{ instancia: undefined, phoneNumberId: '123', para: msg.de }]);
    expect(m.registro.terminados).toEqual([['r1', 'calada']]);
    expect(trilha).toMatchObject({ assunto: 'calado', falha: null });
    expect(estaCalada(EMPRESA, msg.de)).toBe(true);
  });

  it('depois da despedida, a mensagem volta à loja: a conferência diz LOJA, o atendente responde e o "digitando" volta na hora', async () => {
    marcarCalada(EMPRESA, msg.de);
    const m = montar([texto('LOJA'), texto('Temos sim! A Coca 2L sai R$ 12.')], { memoria: [vez('fora'), vez('fora'), vez('encerrou')] });
    const trilha = await m.servico.responder(msg);
    expect(m.perguntas).toHaveLength(2);
    expect(m.respondidos[0].texto).toBe('Temos sim! A Coca 2L sai R$ 12.');
    expect(m.digitandoDeVolta).toEqual([[EMPRESA, { instancia: undefined, phoneNumberId: '123', para: msg.de, mensagemId: 'w1' }]]);
    expect(estaCalada(EMPRESA, msg.de)).toBe(false);
    expect(trilha.assunto).toBeNull();
    expect(m.calados).toEqual([]);
  });

  it('a conferência que falha (ou se recusa) vale LOJA: o cliente nunca fica sem resposta por um erro nosso', async () => {
    const m = montar([new Error('a IA caiu'), texto('Oi! Quer ver o cardápio?')], { memoria: [vez('fora'), vez('fora'), vez('encerrou')] });
    await m.servico.responder({ ...msg, texto: 'oi' });
    expect(m.respondidos).toHaveLength(1);
    expect(m.calados).toEqual([]);

    const recusa = montar([{ ...texto(''), recusou: true }, texto('Oi!')], { memoria: [vez('fora'), vez('fora'), vez('encerrou')] });
    await recusa.servico.responder({ ...msg, texto: 'oi' });
    expect(recusa.respondidos).toHaveLength(1);
  });

  it('nunca conta (nem cala) com pedido feito, pedido sendo montado, foto, contexto não lido ou no chat do iFood e da 99', async () => {
    const depoisDaDespedida = [vez('fora'), vez('fora'), vez('encerrou')];
    const casos: Array<{ nome: string; msg: any; contexto?: any; semContexto?: boolean }> = [
      { nome: 'pedido feito', msg, contexto: { cliente: { conhecido: true, nome: 'Ana' }, pedidoFeito: { numero: '84', situacao: 'em produção' } } },
      { nome: 'pedido sendo montado', msg, contexto: { cliente: { conhecido: true, nome: 'Ana' }, emCurso: true } },
      { nome: 'foto', msg: { ...msg, tipo: 'image', texto: '' } },
      { nome: 'contexto não lido', msg, semContexto: true },
      { nome: 'chat do iFood', msg: { ...msg, provedor: undefined, instancia: 'chat:ifood:abc' } },
    ];
    for (const c of casos) {
      // Com o pedido sendo montado, a resposta sem ferramenta é refeita (V131): a IA de mentira tem respostas para as tentativas.
      const m = montar([texto('Haha 😄\nASSUNTO: fora'), texto('Haha 😄\nASSUNTO: fora'), texto('Haha 😄\nASSUNTO: fora')], { memoria: depoisDaDespedida, contexto: c.contexto });
      if (c.semContexto) m.ferramentas.contexto = async () => Promise.reject(new Error('o banco caiu'));
      const trilha = await m.servico.responder(c.msg);
      // A primeira chamada já é a do atendente (com as ferramentas), nunca a conferência; e a vez não leva marca.
      expect([c.nome, m.perguntas[0].system === SISTEMA_DA_CONFERENCIA]).toEqual([c.nome, false]);
      expect([c.nome, trilha.assunto]).toEqual([c.nome, null]);
      expect([c.nome, m.calados.length]).toEqual([c.nome, 0]);
    }
  });

  it('com o ajuste desligado (0), nunca se despede nem cala', async () => {
    const m = montar([texto('Haha 😄 Por aqui eu cuido dos pedidos!\nASSUNTO: fora')], { limite: 0, memoria: [vez('fora'), vez('fora'), vez('encerrou')] });
    const trilha = await m.servico.responder({ ...msg, texto: 'kkkk' });
    expect(m.perguntas[0].system).not.toBe(SISTEMA_DA_CONFERENCIA);
    expect(ultimaFala(m.perguntas[0])).not.toContain('aviso do sistema');
    expect(m.respondidos[0].texto).toBe('Haha 😄 Por aqui eu cuido dos pedidos!');
    expect(trilha.assunto).toBeNull();
  });

  it('com o ajuste em 5, a despedida espera a 5ª seguida', async () => {
    const m = montar([texto('Haha 😄\nASSUNTO: fora')], { limite: 5, memoria: [vez('fora'), vez('fora')] });
    const trilha = await m.servico.responder({ ...msg, texto: 'kkkk' });
    expect(ultimaFala(m.perguntas[0])).not.toContain('aviso do sistema');
    expect(trilha.assunto).toBe('fora');
  });

  it('na conversa de TESTE, a vez calada deixa a linha do sistema (nada sai)', async () => {
    const instancia = chaveDoTeste('t1');
    const m = montar([texto('FORA')], { memoria: [vez('fora'), vez('fora'), vez('encerrou')] });
    await m.servico.responder({ ...msg, provedor: undefined, instancia, de: instancia, texto: 'kkkk' });
    expect(m.respondidos).toEqual([]);
    expect(m.anotados).toEqual([[{ instancia, para: instancia }, LINHA_DO_TESTE_CALADO]]);
    expect(m.calados).toHaveLength(1);
  });
});

// AG5 do plano dos agentes: alguém passou mal, menor de 18 com bebida alcoólica e os dados pessoais (`atendimento/fala-delicada.ts`).
describe('a fala que não espera a IA: o Regem chama a equipe antes de ela responder', () => {
  afterEach(() => {
    esquecerAndamentos();
    __testeDaConversaCalada.limpar();
  });

  const naFila = (nome: string) => (nome === 'chamar_atendente' ? { ok: true, id: 'caso-1', posicao: 1, comAlguem: false } : undefined);
  const falaParaAIa = (p: any) => String(p.messages[p.messages.length - 1].content[0].text);
  const chamadas = (m: any) => m.entradas.filter(([nome]: any[]) => nome === 'chamar_atendente').map(([, e]: any[]) => e);

  it('"passei mal": a equipe é chamada com o nível Imediato mesmo que a IA não chame, e a IA responde já sabendo', async () => {
    const m = montar([texto('Sinto muito por isso. Já chamei uma pessoa da loja. Procure atendimento médico.')], { dados: naFila });
    const ordem: string[] = [];
    const executar = m.ferramentas.executar;
    m.ferramentas.executar = async (nome: string, e: any) => (ordem.push(`${nome} com ${m.perguntas.length} pedidos à IA`), executar(nome, e));
    await m.servico.responder({ ...msg, texto: 'comi aí ontem e passei mal' });
    expect(ordem).toEqual(['chamar_atendente com 0 pedidos à IA']);
    expect(chamadas(m)).toEqual([expect.objectContaining({ tipo: 'humano', nivel: 1, urgente: false, mensagem: expect.stringContaining('"comi aí ontem e passei mal"') })]);
    const dita = falaParaAIa(m.perguntas[0]);
    expect(dita).toContain('JÁ chamou a equipe');
    expect(dita).toContain('"posicao":1');
    expect(dita).toContain('192 (SAMU)');
    expect(m.respondidos).toHaveLength(1);
    // A memória guarda a fala do cliente como veio (sem o aviso) e que a equipe foi chamada.
    expect(m.guardados[0][2]).toMatchObject({ pergunta: 'comi aí ontem e passei mal', consultas: ['chamar_atendente'] });
  });

  it('a IA que chama de novo recebe o mesmo retorno: uma segunda chamada calaria a resposta no chat e no Direct (V83)', async () => {
    const m = montar([usar('chamar_atendente', { tipo: 'humano', mensagem: 'x' }), texto('Sinto muito. Já chamei a equipe.')], { dados: naFila });
    await m.servico.responder({ ...msg, texto: 'minha filha passou mal com o lanche' });
    expect(chamadas(m)).toHaveLength(1);
    expect(JSON.stringify(m.perguntas[1].messages)).toContain('caso-1');
    expect(m.respondidos).toHaveLength(1);
  });

  it('com um pedido sendo montado, a chamada da equipe conta como ação: a resposta não é refeita', async () => {
    const m = montar([texto('Sinto muito. Já chamei a equipe.')], { dados: naFila, contexto: { cliente: { conhecido: true, nome: 'Ana' }, emCurso: true } });
    const trilha = await m.servico.responder({ ...msg, texto: 'tô com falta de ar depois do camarão' });
    expect(m.perguntas).toHaveLength(1);
    expect(trilha.trava).toBeNull();
  });

  it('não deu para chamar: a IA fica sabendo e chama ela mesma', async () => {
    const m = montar([usar('chamar_atendente', { tipo: 'humano', mensagem: 'x' }), texto('Sinto muito.')], { recusa: ['chamar_atendente'] });
    await m.servico.responder({ ...msg, texto: 'vomitei a noite toda' });
    expect(falaParaAIa(m.perguntas[0])).toContain('use chamar_atendente AGORA');
    expect(chamadas(m)).toHaveLength(2);
  });

  it('a IA caiu: o cliente recebe a mensagem de falha e a equipe não é chamada duas vezes', async () => {
    const m = montar([new FalhaDaIa('indisponivel', 'lojista')], { dados: naFila });
    await m.servico.responder({ ...msg, texto: 'passei mal com o pastel' });
    expect(chamadas(m)).toHaveLength(1);
    expect(m.chamados).toEqual([]);
    expect(m.respondidos[0].texto).toContain('Já chamei alguém da equipe');
  });

  it('nunca é "papo fora do assunto": a conversa já encerrada volta a ter resposta, sem a conferência', async () => {
    const vez = (assunto: string) => ({ pergunta: 'kkkk', resposta: 'Haha', consultas: [], hora: '20:00', assunto });
    const m = montar([texto('Sinto muito. Já chamei a equipe.\nASSUNTO: fora')], { dados: naFila, memoria: [vez('fora'), vez('fora'), vez('encerrou')] });
    const trilha = await m.servico.responder({ ...msg, texto: 'passei mal' });
    expect(m.perguntas[0].system).not.toBe(SISTEMA_DA_CONFERENCIA);
    expect(m.respondidos).toHaveLength(1);
    expect(trilha.assunto).toBeNull();
  });

  it('o que chega ENQUANTO a IA responde também conta: se ela não chamou, o Regem chama', async () => {
    const m = montar([texto('Temos coca sim!'), texto('Puxa, sinto muito!')], { dados: naFila });
    await entregarSegurando(msg, async () => true);
    await entregarSegurando({ ...msg, texto: 'ah, e ontem eu passei mal com o lanche', mensagemId: 'w2' }, async () => true);
    await m.servico.responder(msg);
    expect(chamadas(m)).toEqual([expect.objectContaining({ nivel: 1 })]);
    expect(m.respondidos).toHaveLength(1);
  });

  it('menor de 18 e bebida: vale com a idade dita antes; depois, só o aviso, sem chamar de novo', async () => {
    const antes = { pergunta: 'tenho 16 anos', resposta: 'Oi! O que vai ser?', consultas: [], hora: '20:00' };
    const m = montar([texto('A loja não vende bebida alcoólica para menores de 18 anos.')], { dados: naFila, memoria: [antes] });
    await m.servico.responder({ ...msg, texto: 'manda duas heineken' });
    expect(chamadas(m)).toEqual([expect.objectContaining({ nivel: 2 })]);
    expect(falaParaAIa(m.perguntas[0])).toContain('Não monte, não mude e não registre pedido com bebida alcoólica');

    const depois = montar([texto('Certo!')], { memoria: [antes, { pergunta: 'manda duas heineken', resposta: 'Não vendemos.', consultas: [], hora: '20:01' }] });
    await depois.servico.responder({ ...msg, texto: 'então só o x-bacon' });
    expect(chamadas(depois)).toEqual([]);
    expect(falaParaAIa(depois.perguntas[0])).toContain('Continua valendo');
  });

  it('a conversa comum segue igual: ninguém é chamado e nenhum aviso vai à IA', async () => {
    const m = montar([texto('Anotei: rua 12!')]);
    await m.servico.responder({ ...msg, texto: 'passei mal o endereço, é rua 12' });
    expect(m.executadas).toEqual([]);
    expect(falaParaAIa(m.perguntas[0])).toBe('passei mal o endereço, é rua 12');
  });

  it('os dados pessoais fora do WhatsApp: a equipe é chamada na hora, como sempre, e a ferramenta não entra', async () => {
    for (const instancia of ['ig:178414', 'fb:102030', 'cm:179001', 'chat:6f1c2a9e-1d2b-4c3d-8e9f-0a1b2c3d4e5f']) {
      const m = montar([texto('Passei à loja, e uma pessoa vai responder.')], { dados: naFila });
      await m.servico.responder({ ...msg, provedor: 'instagram', instancia, de: instancia, phoneNumberId: undefined, conversa: null, texto: 'apaga os meus dados' });
      expect([instancia, chamadas(m).length]).toEqual([instancia, 1]);
      expect(falaParaAIa(m.perguntas[0])).toContain('JÁ chamou a equipe');
      expect([instancia, m.executadas]).toEqual([instancia, ['chamar_atendente']]);
    }
  });
});

// CD4 (`mockups/regem-dados-da-loja.html`): no WhatsApp, quem atende o pedido sobre os dados é a IA, com a ferramenta `pedido_dos_dados`; o Regem
// confere no fim, e a equipe só é chamada quando isso não aconteceu.
describe('os dados pessoais, no WhatsApp: a ferramenta atende e o Regem confere', () => {
  afterEach(() => {
    esquecerAndamentos();
    __testeDaConversaCalada.limpar();
  });

  const LINK = 'https://app.exemplo.com/c/tok';
  const oferta = { ...oferecerOCardapio(), link: LINK };
  const falaParaAIa = (p: any) => String(p.messages[p.messages.length - 1].content[0].text);
  const chamadas = (m: any) => m.entradas.filter(([nome]: any[]) => nome === 'chamar_atendente').map(([, e]: any[]) => e);
  const que = (daFerramenta: any) => (nome: string) => (nome === 'pedido_dos_dados' ? daFerramenta : nome === 'chamar_atendente' ? { ok: true, id: 'caso-1' } : undefined);
  const apaga = { ...msg, texto: 'quero que vocês apaguem os meus dados' };
  const ofereceu = { pergunta: apaga.texto, resposta: `${oferta.paraOCliente}\n${LINK}`, consultas: [SO_OFERECEU], hora: '20:00' };
  const pedir = (aLojaFaz = false) => usar('pedido_dos_dados', { quer: 'apagar', aLojaFaz, quem: 'cliente', nome: '' });

  it('a oferta: a equipe não é chamada antes, a IA recebe o aviso, e o link sai mesmo quando ela o esquece', async () => {
    for (const dita of [`${oferta.paraOCliente}\n${LINK}`, oferta.paraOCliente!]) {
      const m = montar([pedir(), texto(dita)], { dados: que(oferta) });
      const trilha = await m.servico.responder(apaga);
      expect(m.executadas).toEqual(['pedido_dos_dados']);
      expect(falaParaAIa(m.perguntas[0])).toContain('A equipe NÃO foi chamada por isto');
      expect(m.respondidos).toHaveLength(1);
      expect(m.respondidos[0].texto).toBe(`${oferta.paraOCliente}\n${LINK}`);
      expect(m.guardados[0][2].consultas).toEqual([SO_OFERECEU]);
      expect(trilha).toMatchObject({ trava: null, falha: null });
    }
  });

  it('o link vai de novo mesmo já tendo ido antes na conversa: é ele o caminho para apagar', async () => {
    const antes = { pergunta: 'oi', resposta: `Oi! O cardápio está aqui: ${LINK}`, consultas: ['consultar_loja'], hora: '19:00' };
    const m = montar([pedir(), texto(`${oferta.paraOCliente}\n${LINK}`)], { dados: que(oferta), memoria: [antes] });
    await m.servico.responder(apaga);
    expect(m.respondidos[0].texto).toContain(LINK);
  });

  it('"façam vocês": a mensagem seguinte leva o lembrete, e o pedido fica anotado', async () => {
    const m = montar([pedir(true), texto(anotado('apagar').paraOCliente!)], { dados: que(anotado('apagar')), memoria: [ofereceu] });
    const trilha = await m.servico.responder({ ...msg, texto: 'façam vocês' });
    expect(falaParaAIa(m.perguntas[0])).toContain('nada foi anotado ainda');
    expect(m.entradas).toEqual([['pedido_dos_dados', { quer: 'apagar', aLojaFaz: true, quem: 'cliente', nome: '' }]]);
    expect(m.respondidos[0].texto).toBe(anotado('apagar').paraOCliente);
    expect(m.guardados[0][2].consultas).toEqual([ANOTOU]);
    expect(trilha.trava).toBeNull();
  });

  it('disse "anotei" sem chamar a ferramenta: o rascunho não sai, e a segunda tentativa anota de verdade', async () => {
    const m = montar([texto(anotado('apagar').paraOCliente!), pedir(true), texto(anotado('apagar').paraOCliente!)], { dados: que(anotado('apagar')), memoria: [ofereceu] });
    const trilha = await m.servico.responder({ ...msg, texto: 'pode ser vocês' });
    expect(falaParaAIa(m.perguntas[1])).toContain('não passou por pedido_dos_dados');
    expect(m.executadas).toEqual(['pedido_dos_dados']);
    expect(m.respondidos).toHaveLength(1);
    expect(trilha).toMatchObject({ trava: 'dados_sem_ferramenta', falha: null });
  });

  it('nem na segunda: a equipe é chamada com o assunto certo, e o cliente nunca lê "já apaguei"', async () => {
    const m = montar([texto('Claro!'), texto('Pronto, já apaguei os seus dados!')], { dados: que(oferta) });
    const trilha = await m.servico.responder(apaga);
    expect(chamadas(m)).toEqual([expect.objectContaining({ tipo: 'humano', mensagem: expect.stringContaining(`"${apaga.texto}"`) })]);
    expect(m.respondidos).toHaveLength(1);
    expect(m.respondidos[0].texto).toContain('Já chamei alguém da equipe');
    expect(trilha).toMatchObject({ trava: 'dados_sem_ferramenta', falha: 'dados_sem_ferramenta' });
    expect(m.guardados).toEqual([]);
  });

  it('a ferramenta não deu e a IA chamou a equipe: a resposta dela sai, sem segunda chamada', async () => {
    const m = montar([pedir(true), usar('chamar_atendente', { tipo: 'humano', mensagem: 'x' }), texto('Passei os seus dados à equipe, que responde por aqui.')], { dados: que(semAnotar('falha')) });
    const trilha = await m.servico.responder(apaga);
    expect(chamadas(m)).toHaveLength(1);
    expect(m.respondidos[0].texto).toBe('Passei os seus dados à equipe, que responde por aqui.');
    expect(trilha).toMatchObject({ trava: null, falha: null });
  });

  it('a IA caiu: a equipe é chamada com o assunto dos dados, uma vez só', async () => {
    const m = montar([new FalhaDaIa('indisponivel', 'lojista')], { dados: que(oferta) });
    await m.servico.responder(apaga);
    expect(chamadas(m)).toEqual([expect.objectContaining({ mensagem: expect.stringContaining('dados') })]);
    expect(m.chamados).toEqual([]);
    expect(m.respondidos[0].texto).toContain('Já chamei alguém da equipe');
  });

  it('chegou ENQUANTO a IA respondia: a ferramenta cuidou, ninguém é chamado; não cuidou, a equipe é', async () => {
    for (const cuidou of [true, false]) {
      esquecerAndamentos();
      const m = montar(cuidou ? [texto('Temos coca sim!'), pedir(), texto(`${oferta.paraOCliente}\n${LINK}`)] : [texto('Temos coca sim!'), texto('Temos coca sim!')], { dados: que(oferta) });
      await entregarSegurando(msg, async () => true);
      await entregarSegurando({ ...msg, texto: 'e apaga os meus dados por favor', mensagemId: 'w2' }, async () => true);
      await m.servico.responder(msg);
      expect([cuidou, chamadas(m).length]).toEqual([cuidou, cuidou ? 0 : 1]);
      expect(m.respondidos).toHaveLength(1);
    }
  });

  it('na conversa de teste do WhatsApp, o mesmo caminho', async () => {
    const instancia = chaveDoTeste('6f1c2a9e-1d2b-4c3d-8e9f-0a1b2c3d4e5f');
    const m = montar([pedir(), texto(`${oferta.paraOCliente}\n${LINK}`)], { dados: que(oferta) });
    await m.servico.responder({ ...msg, provedor: 'evolution', instancia, de: instancia, conversa: null, texto: apaga.texto });
    expect(m.executadas).toEqual(['pedido_dos_dados']);
  });

  it('a mensagem seguinte sobre outra coisa segue normal: nada é refeito e ninguém é chamado', async () => {
    const m = montar([usar('buscar_no_cardapio', { busca: 'coca' }), texto('Temos coca sim! Anotei aqui: 1 Coca.')], { memoria: [ofereceu] });
    const trilha = await m.servico.responder(msg);
    expect(m.executadas).toEqual(['buscar_no_cardapio']);
    expect(trilha).toMatchObject({ trava: null, falha: null });
  });
});

// B1 da rodada das 19h37 de 31/12/2026 (ERR-2158): o cliente escolheu o troco para R$ 100, viu o resumo e mandou "1" — e o troco virou R$ 50.
describe('ERR-2158: o "1" depois do resumo', () => {
  const BOTOES = ['Pode registrar', 'Pôr observação', 'Quero mudar algo'];
  const RESUMO = '🧾 *Confere o seu pedido:*\n\n*1x X-Bacon* — R$ 25,90\n\n1) Pode registrar\n2) Pôr observação\n3) Quero mudar algo';
  const comResumo = (nome: string) =>
    nome === 'definir_pagamento'
      ? { ok: true, pedido: { jaMandou: RESUMO, resumoEnviado: true, proximo: { campo: 'confirmar', opcoes: BOTOES } } }
      : nome === 'registrar_pedido'
        ? { ok: true, numero: '21', resumoEnviado: true, jaMandou: '✅ *Pedido nº 21 registrado!*' }
        : { de: nome };
  const vez = (pergunta: string, resposta: string) => ({ pergunta, resposta, consultas: [], hora: '20:01', em: new Date() });
  const DO_TROCO = vez('dinheiro', 'Troco para quanto?\nOPCOES: R$ 50 | R$ 100 | Não preciso de troco');
  const confirmado = { cliente: { conhecido: true, nome: 'Ana' }, emCurso: true, pedido: { proximo: { campo: 'confirmar', opcoes: BOTOES, confirmado: true } } };
  const daIa = (m: any) => m.perguntas[0].messages[m.perguntas[0].messages.length - 1].content[0].text;

  it('a vez que mandou o resumo guarda os botões dele, e o "1" seguinte vai à IA como "Pode registrar"', async () => {
    const m = montar([usar('definir_pagamento', { troco: 'R$ 100' }), texto('Confere aí 👆')], { dados: comResumo, memoria: [DO_TROCO] });
    await m.servico.responder({ ...msg, texto: '2' });
    const guardada = m.guardados[0][2];
    expect(guardada).toEqual({ pergunta: '2', resposta: '👆\nOPCOES: Pode registrar | Pôr observação | Quero mudar algo', consultas: ['definir_pagamento'] });

    const d = montar([usar('registrar_pedido'), texto('')], { dados: comResumo, contexto: confirmado, memoria: [DO_TROCO, vez('2', guardada.resposta)] });
    await d.servico.responder({ ...msg, texto: '1' });
    expect(daIa(d)).toMatch(/^Pode registrar\n/);
    expect(daIa(d)).not.toContain('R$ 50');
    expect(d.executadas).toEqual(['registrar_pedido']);
    expect(d.desfeitas).toEqual([]);
  });

  it('quem só confirmou o resumo não muda o pedido: a ferramenta não roda até o registro', async () => {
    const m = montar([usar('definir_pagamento', { troco: 'R$ 50' }), usar('registrar_pedido'), texto('')], {
      dados: comResumo,
      contexto: confirmado,
      memoria: [vez('2', '👆\nOPCOES: Pode registrar | Pôr observação | Quero mudar algo')],
    });
    await m.servico.responder({ ...msg, texto: '1' });
    expect(m.executadas).toEqual(['registrar_pedido']);
    const recebeu = JSON.stringify(m.perguntas[1].messages);
    expect(recebeu).toContain('cliente_so_confirmou');
  });

  it('com mudança na mesma mensagem, ou depois do registro recusado, a ferramenta roda', async () => {
    const memoria = [vez('2', '👆\nOPCOES: Pode registrar | Pôr observação | Quero mudar algo')];
    const m = montar([usar('mexer_no_pedido', { acao: 'remover' }), texto('Tirei a cebola!')], { contexto: confirmado, memoria });
    await m.servico.responder({ ...msg, texto: 'Pode registrar, mas tira a cebola' });
    expect(m.executadas).toEqual(['mexer_no_pedido']);
    const d = montar([usar('registrar_pedido'), usar('definir_pagamento', { forma: 'cartão' }), texto('Troquei para cartão.')], { contexto: confirmado, memoria });
    await d.servico.responder({ ...msg, texto: 'sim' });
    expect(d.executadas).toEqual(['registrar_pedido', 'definir_pagamento']);
  });

  it('o "1" de OUTRO menu não é o sim: a confirmação anotada sai, e o pedido se lê de novo', async () => {
    const m = montar([usar('ver_pedido'), texto('Qual item você quer trocar?')], {
      contexto: confirmado,
      memoria: [vez('3', 'O que você quer mudar?\nOPCOES: Os itens | O endereço | O pagamento')],
    });
    await m.servico.responder({ ...msg, texto: '1' });
    expect(m.desfeitas).toEqual([[EMPRESA, msg.de]]);
    expect(daIa(m)).toMatch(/^Os itens\n/);
    expect(m.executadas).toEqual(['ver_pedido']); // o contexto do começo dizia "já confirmou": não serve mais
  });
});

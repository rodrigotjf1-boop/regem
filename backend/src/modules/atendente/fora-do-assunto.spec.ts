import { BadRequestException } from '@nestjs/common';
import {
  FORA_DO_ASSUNTO_PADRAO,
  OPCOES_DO_FORA_DO_ASSUNTO,
  dicaDaDespedida,
  lerLimiteDoForaDoAssunto,
  lerMarca,
  leituraDaConferencia,
  limiteGravado,
  mensagensDaConferencia,
  momentoDoPapo,
  papoPodeContar,
  separarOAssunto,
} from './fora-do-assunto';
import { __testeDaConversaCalada, desmarcarCalada, estaCalada, marcarCalada } from '../whatsapp/conversa-calada';
import { AtendenteRespostasService } from './atendente-respostas.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O papo fora do assunto (o dono, 12/12/2026): as regras puras — a marca na resposta, o momento da conversa, o "nunca cala",
// a despedida verdadeira, a conferência leve e o ajuste da loja.

describe('o ajuste da loja (V158: só um número da lista)', () => {
  it('aceita as opções da lista e recusa o resto com o motivo, antes de gravar', () => {
    for (const n of OPCOES_DO_FORA_DO_ASSUNTO) expect(lerLimiteDoForaDoAssunto(n)).toBe(n);
    for (const ruim of [1, 2, 7, 11, -3, 3.5, '3', null, undefined, NaN, true, {}]) {
      expect(() => lerLimiteDoForaDoAssunto(ruim)).toThrow(BadRequestException);
    }
    expect(() => lerLimiteDoForaDoAssunto(2)).toThrow('Papo fora do assunto: escolha uma das opções (0, 3, 4, 5, 6, 8, 10; 0 = não encerra).');
  });

  it('o valor gravado fora da lista (ou sem a coluna) vale o padrão — a 3ª mensagem', () => {
    expect(FORA_DO_ASSUNTO_PADRAO).toBe(3);
    expect(limiteGravado(5)).toBe(5);
    expect(limiteGravado('8')).toBe(8);
    expect(limiteGravado(0)).toBe(0);
    for (const v of [null, undefined, 7, 'x', 2]) expect(limiteGravado(v)).toBe(3);
  });
});

describe('a marca na resposta da IA (nunca chega ao cliente)', () => {
  it('tira a linha sozinha no fim e diz que é fora do assunto', () => {
    expect(separarOAssunto('Haha, boa! Por aqui eu cuido dos pedidos.\nASSUNTO: fora')).toEqual({ texto: 'Haha, boa! Por aqui eu cuido dos pedidos.', fora: true });
  });

  it('tira a marca com negrito, ponto, espaço, depois do texto na mesma linha e no meio (antes das OPCOES)', () => {
    expect(separarOAssunto('Haha!\n**ASSUNTO:** fora.')).toEqual({ texto: 'Haha!', fora: true });
    expect(separarOAssunto('Haha! ASSUNTO: FORA')).toEqual({ texto: 'Haha!', fora: true });
    expect(separarOAssunto('Haha!\nASSUNTO: fora\nOPCOES: Ver cardápio')).toEqual({ texto: 'Haha!\nOPCOES: Ver cardápio', fora: true });
    expect(separarOAssunto('Haha!\n\nASSUNTO : *fora*  ')).toEqual({ texto: 'Haha!', fora: true });
  });

  it('a marca "loja" sai sem contar; texto sem marca fica igual; a frase comum com "assunto:" não casa', () => {
    expect(separarOAssunto('Temos sim!\nASSUNTO: loja')).toEqual({ texto: 'Temos sim!', fora: false });
    expect(separarOAssunto('Temos sim!\nOPCOES: Quero | Não')).toEqual({ texto: 'Temos sim!\nOPCOES: Quero | Não', fora: false });
    expect(separarOAssunto('Sobre esse assunto: fora do horário não entregamos.')).toEqual({ texto: 'Sobre esse assunto: fora do horário não entregamos.', fora: false });
    expect(separarOAssunto('ASSUNTO: fora')).toEqual({ texto: '', fora: true });
    expect(separarOAssunto(undefined as any)).toEqual({ texto: '', fora: false });
  });
});

describe('o momento da conversa', () => {
  const v = (assunto?: string) => ({ ...(assunto ? { assunto: lerMarca(assunto) } : {}) });

  it('conta só as SEGUIDAS fora do assunto do fim para trás; a da loja zera', () => {
    expect(momentoDoPapo([], 3)).toEqual({ fase: 'normal' });
    expect(momentoDoPapo([v('fora')], 3)).toEqual({ fase: 'normal' });
    expect(momentoDoPapo([v('fora'), v('fora')], 3)).toEqual({ fase: 'despedir', seguidas: 2 });
    expect(momentoDoPapo([v('fora'), v(), v('fora')], 3)).toEqual({ fase: 'normal' });
    expect(momentoDoPapo([v(), v('fora'), v('fora'), v('fora')], 3)).toEqual({ fase: 'despedir', seguidas: 3 });
  });

  it('com a despedida na sequência, encerrado; a calada não conta nem quebra; a da loja depois da despedida reabre', () => {
    expect(momentoDoPapo([v('fora'), v('fora'), v('encerrou')], 3)).toEqual({ fase: 'encerrado' });
    expect(momentoDoPapo([v('encerrou'), v('calado'), v('calado')], 3)).toEqual({ fase: 'encerrado' });
    expect(momentoDoPapo([v('encerrou'), v('fora')], 3)).toEqual({ fase: 'encerrado' });
    expect(momentoDoPapo([v('encerrou'), v()], 3)).toEqual({ fase: 'normal' });
  });

  it('o limite muda o ponto; 0 desliga', () => {
    expect(momentoDoPapo([v('fora'), v('fora')], 5)).toEqual({ fase: 'normal' });
    expect(momentoDoPapo([v('fora'), v('fora'), v('fora'), v('fora')], 5)).toEqual({ fase: 'despedir', seguidas: 4 });
    expect(momentoDoPapo([v('fora'), v('fora'), v('encerrou')], 0)).toEqual({ fase: 'normal' });
  });

  it('a marca lida do banco: só as três conhecidas', () => {
    expect(lerMarca('fora')).toBe('fora');
    expect(lerMarca('calado')).toBe('calado');
    expect(lerMarca('loja')).toBeUndefined();
    expect(lerMarca(null)).toBeUndefined();
  });
});

describe('o "nunca cala" (e o "não conta")', () => {
  const base = { canal: 'whatsapp', tipo: 'text', contextoLido: true, emCurso: false, pedidoFeito: false, retomada: false };

  it('conta no WhatsApp, Direct, Messenger e no teste, em texto, figurinha, reação e áudio ouvido', () => {
    for (const canal of ['whatsapp', 'direct', 'messenger', 'teste']) expect(papoPodeContar({ ...base, canal })).toBe(true);
    for (const tipo of ['text', 'texto', 'sticker', 'reaction', 'audio', '', undefined]) expect(papoPodeContar({ ...base, tipo })).toBe(true);
  });

  it('nunca no chat do iFood e da 99 nem nos comentários; nunca com foto, documento, vídeo, localização, contato ou botão', () => {
    for (const canal of ['chat', 'comentarios', null]) expect(papoPodeContar({ ...base, canal })).toBe(false);
    for (const tipo of ['image', 'document', 'video', 'location', 'contacts', 'interactive', 'button', 'poll']) expect(papoPodeContar({ ...base, tipo })).toBe(false);
  });

  it('nunca com pedido sendo montado, pedido feito, contexto não lido, áudio que não deu para ouvir ou na retomada', () => {
    expect(papoPodeContar({ ...base, emCurso: true })).toBe(false);
    expect(papoPodeContar({ ...base, pedidoFeito: true })).toBe(false);
    expect(papoPodeContar({ ...base, contextoLido: false })).toBe(false);
    expect(papoPodeContar({ ...base, tipo: 'audio', audioSemEntender: true })).toBe(false);
    expect(papoPodeContar({ ...base, retomada: true })).toBe(false);
  });
});

describe('a despedida e a conferência leve', () => {
  it('a despedida é verdadeira: sem "ocupado", sem "outros atendimentos", sem pergunta nem OPCOES', () => {
    const d = dicaDaDespedida(2);
    expect(d).toContain('as 2 últimas mensagens do cliente não foram sobre a loja');
    expect(d).toContain('por aqui você cuida dos pedidos e das dúvidas da loja');
    expect(d).toContain('Não diga que está ocupado, que tem outros atendimentos nem que vai demorar');
    expect(d).toContain('não ponha OPCOES');
    expect(d).toContain('Se a mensagem for sobre a loja, responda normalmente.');
  });

  it('a conferência lê as últimas 3 falas (a nova por último), cada uma cortada em 400 letras', () => {
    const [m] = mensagensDaConferencia(['a', 'b', 'c', 'x'.repeat(900)]);
    expect(m.role).toBe('user');
    expect(m.content).toContain('Mensagens anteriores do cliente (para o contexto):\n- b\n- c');
    expect(m.content).not.toContain('- a');
    expect(m.content).toContain(`"""${'x'.repeat(400)}"""`);
    expect(m.content).not.toContain('x'.repeat(401));
    expect(mensagensDaConferencia(['só esta'])[0].content.startsWith('Mensagem NOVA do cliente:')).toBe(true);
  });

  it('só FORA sem LOJA cala; LOJA, vazio, as duas ou outra coisa respondem', () => {
    expect(leituraDaConferencia('FORA')).toBe('fora');
    expect(leituraDaConferencia(' fora.')).toBe('fora');
    expect(leituraDaConferencia('LOJA')).toBe('loja');
    expect(leituraDaConferencia('LOJA ou FORA')).toBe('loja');
    expect(leituraDaConferencia('')).toBe('loja');
    expect(leituraDaConferencia(undefined)).toBe('loja');
    expect(leituraDaConferencia('foram')).toBe('loja');
  });
});

describe('a conversa calada (só o "digitando" da chegada)', () => {
  afterEach(() => __testeDaConversaCalada.limpar());

  it('marca, confere pelo número sem formatação e desmarca (dizendo se estava)', () => {
    marcarCalada('e1', '+55 (21) 99999-0000');
    expect(estaCalada('e1', '5521999990000')).toBe(true);
    expect(estaCalada('e2', '5521999990000')).toBe(false);
    expect(desmarcarCalada('e1', '5521999990000')).toBe(true);
    expect(estaCalada('e1', '5521999990000')).toBe(false);
    expect(desmarcarCalada('e1', '5521999990000')).toBe(false);
  });

  it('vence em 6 horas (a mesma janela da memória) e ignora chave vazia', () => {
    let agora = 1_000_000;
    __testeDaConversaCalada.usarRelogio(() => agora);
    marcarCalada('e1', '5521999990000');
    agora += 6 * 60 * 60 * 1000 - 1;
    expect(estaCalada('e1', '5521999990000')).toBe(true);
    agora += 2;
    expect(estaCalada('e1', '5521999990000')).toBe(false);
    marcarCalada('', '5521999990000');
    marcarCalada('e1', '');
    expect(__testeDaConversaCalada.tamanho()).toBe(0);
  });
});

describe('o registro da resposta calada antes da migration 575 (a regra antiga recusa: 23514)', () => {
  const comBanco = (falhas: number) => {
    const chamadas: number[] = [];
    let n = 0;
    const db: any = {
      execute: async () => {
        chamadas.push(++n);
        if (n <= falhas) throw Object.assign(new Error('viola a regra'), { code: '23514' });
        return { rows: [{ id: 'r1' }] };
      },
    };
    return { servico: new AtendenteRespostasService(db), chamadas };
  };
  const reg = { id: '00000000-0000-0000-0000-000000000001', pegaEm: '2026-12-12 10:00:00+00' };

  it("a 'calada' recusada fecha como 'respondida' — a linha nunca fica 'respondendo' (a rotina a retomaria e responderia o papo)", async () => {
    const m = comBanco(1);
    expect(await m.servico.terminar(reg, 'calada')).toBe(true);
    expect(m.chamadas).toHaveLength(2);
  });

  it('as outras situações não repetem (o erro de verdade não se esconde)', async () => {
    const m = comBanco(1);
    expect(await m.servico.terminar(reg, 'respondida')).toBe(false);
    expect(m.chamadas).toHaveLength(1);
  });
});

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { MOTIVOS_QUE_NAO_SAO_DO_CANAL, caixaNaFrente, canalDaChaveDoMudo, chaveDoMudo } from './canal-mudo';
import { resumoDaRespostaPerdida } from './resposta-que-nao-saiu';
import { naoRespondeu } from './robo-do-chat';

// As regras puras do canal que parou de enviar (ERR-1942) e da resposta que não saiu (ERR-1944). A conta sobre as mensagens,
// com o Postgres, está em `atendente-no-chat-pg.spec.ts`.

const PONTE = join(__dirname, '../../../../ponte-chat/src');
const programa = readdirSync(PONTE)
  .filter((a) => a.endsWith('.js'))
  .map((a) => readFileSync(join(PONTE, a), 'utf8'))
  .join('\n');

describe('canal mudo: as frases do programa da ponte', () => {
  // A ponte no PC da loja e a nuvem se atualizam em dias diferentes: se a frase mudar lá, a falha que é da MENSAGEM passa a
  // contar como o canal parado, e a loja recebe um aviso à toa.
  it.each(MOTIVOS_QUE_NAO_SAO_DO_CANAL)('"%s…" existe no programa da ponte', (comeco) => {
    expect(programa).toContain(comeco);
  });

  it('a caixa da 99 na frente do chat é reconhecida pela frase que a ponte manda', () => {
    expect(programa).toContain('há uma caixa da 99 aberta na frente do botão do chat: "');
    expect(programa).toContain('há algo na frente do botão do chat (');
    const daPonte = (titulo: string, botoes: string[]) =>
      `há uma caixa da 99 aberta na frente do botão do chat: "${titulo}" [${botoes.join(' | ')}]`;
    expect(caixaNaFrente(daPonte('Novidades da 99Food', ['Ver depois', 'Entendi']))).toBe('Novidades da 99Food');
    expect(caixaNaFrente(daPonte(' Pesquisa ', []))).toBe('Pesquisa');
    expect(caixaNaFrente('há algo na frente do botão do chat (div.message-box__wrapper)')).toBe(''); // há uma, sem o nome
  });

  it.each([null, undefined, '', 'o resumo do pedido não abriu', 'a busca da 99 não achou o pedido 1234 entre os em andamento'])(
    'outro motivo (%s) não é a caixa',
    (erro) => expect(caixaNaFrente(erro)).toBeNull(),
  );
});

describe('canal mudo: a chave do aviso', () => {
  it('leva o canal e a loja, e o canal volta dela', () => {
    const loja = randomUUID();
    for (const canal of ['ifood', '99food'] as const) {
      expect(chaveDoMudo({ canal, unidadeId: loja })).toBe(`chat-mudo:${canal}:${loja}`);
      expect(canalDaChaveDoMudo(chaveDoMudo({ canal, unidadeId: loja }))).toBe(canal);
      expect(canalDaChaveDoMudo(chaveDoMudo({ canal, unidadeId: null }))).toBe(canal); // pedidos sem loja
    }
  });

  it.each([null, undefined, '', 'chat:ifood', 'chat-mudo:', 'chat-mudo:keeta:x', 'whatsapp:chat-mudo:ifood:x'])('"%s" é a chave de outro aviso', (chave) =>
    expect(canalDaChaveDoMudo(chave)).toBeNull(),
  );
});

describe('a resposta que não saiu: o que a equipe lê no caso', () => {
  const base = { canal: 'ifood' as const, autor: 'robo', texto: 'Oi, Maria! Seu pedido saiu às 20h10.', erro: 'o resumo do pedido não abriu', fala: 'Cadê meu\n  pedido?' };

  it('do robô: não chegou, o que ia dizer e por onde responder', () => {
    expect(resumoDaRespostaPerdida(base)).toEqual({
      urgente: false,
      resumo: {
        motivo: 'A resposta do robô não saiu pelo chat do iFood',
        quer: 'Cadê meu pedido?',
        jaFez:
          'Não respondeu: a mensagem não chegou ao cliente. Ia dizer: "Oi, Maria! Seu pedido saiu às 20h10.". Responda pelo Gestor de Pedidos do iFood.',
        humor: null,
      },
    });
  });

  it('da loja pelo Regem, na 99, com o cliente chateado: urgente, e o portal da 99', () => {
    const r = resumoDaRespostaPerdida({ ...base, canal: '99food', autor: 'equipe', fala: 'Que absurdo, ninguém responde!' });
    expect(r.urgente).toBe(true);
    expect(r.resumo).toMatchObject({ motivo: 'A resposta da loja não saiu pelo chat da 99', humor: 'chateado' });
    expect(r.resumo.jaFez).toMatch(/Responda pelo portal da 99\.$/);
  });

  // A ponte digitou, apertou "Enviar" e a plataforma não confirmou: pode ter chegado. Dizer "não chegou" faria a equipe repetir.
  it('"envio incerto" não vira "não chegou": manda conferir', () => {
    const r = resumoDaRespostaPerdida({ ...base, erro: 'envio incerto: o programa apertou "Enviar" e a mensagem não voltou pelo chat' });
    expect(r.resumo.jaFez).toMatch(/^Escreveu a resposta, mas não deu para confirmar se ela chegou ao cliente\. /);
    expect(r.resumo.jaFez).toMatch(/Confira e responda pelo Gestor de Pedidos do iFood\.$/);
    expect(r.resumo.jaFez).not.toContain('não chegou ao cliente');
  });

  it('sem nenhuma fala do cliente, "quer" fica vazio; o texto longo sai cortado, com reticências', () => {
    const r = resumoDaRespostaPerdida({ ...base, fala: null, texto: 'a'.repeat(900) });
    expect(r.resumo.quer).toBeNull();
    expect(r.resumo.jaFez!.length).toBeLessThan(500);
    expect(r.resumo.jaFez).toContain('…');
  });
});

describe('o robô com o canal mudo', () => {
  it('diz por que não respondeu: as mensagens não saem × nenhum PC da ponte', () => {
    expect(naoRespondeu('ifood', 'mudo')).toBe(
      'Não respondeu: as mensagens do Regem não estão saindo pelo chat do iFood agora. Responda pelo Gestor de Pedidos do iFood.',
    );
    expect(naoRespondeu('99food', 'mudo')).toBe('Não respondeu: as mensagens do Regem não estão saindo pelo chat da 99 agora. Responda pelo portal da 99.');
    expect(naoRespondeu('99food', 'sem_ponte')).toBe('Não respondeu: nenhum PC da ponte envia pelo chat da 99 agora');
  });
});

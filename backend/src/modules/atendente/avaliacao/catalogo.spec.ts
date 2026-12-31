import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mudancaPeloApp } from '../../ponte-chat/mudanca-pelo-app';
import { CATALOGO_DA_AVALIACAO, NOME_DOS_GRUPOS, SITUACOES_QUE_CONVERSAM } from './catalogo';

// Q1, AV-6 (`mockups/regem-avaliacao-atendente.html`): o catálogo em código é o par do `docs/atendimento-situacoes.md` — as 100
// situações (a C17, 06/12/2026: atrasando com a cozinha cheia; a C18, 06/12: atrasando com chuva; o grupo G, 09/12: o chat do iFood e
// da 99 pela ponte — Q9; A15, B18–B20 e C19–C21, 23/12: as duas primeiras noites da loja-piloto só com o Regem; A16, C22 e C23, 24/12: a terceira noite;
// G8 a G10, 25/12: o que o cliente pede à cozinha pelo chat do iFood; B21, 25/12: o prêmio da fidelidade; E9, 28/12: a cópia dos dados; C24, 29/12: cancelar depois dos 20 minutos; C25, C26 e B22, 31/12: o pedido que não aparece e a frase de ciência do resumo), uma linha cada, com o cliente simulado de quem conversa e o
// motivo de quem fica fora.
describe('o catálogo da avaliação do atendente', () => {
  const doc = readFileSync(join(__dirname, '../../../../../docs/atendimento-situacoes.md'), 'utf8');
  const idsDoDoc = [...doc.matchAll(/^\| ([A-G]\d{1,2}) \|/gm)].map((m) => m[1]);

  it('as 100 situações, sem repetir, as mesmas do documento e na mesma ordem', () => {
    const ids = CATALOGO_DA_AVALIACAO.map((s) => s.id);
    expect(ids).toHaveLength(100);
    expect(new Set(ids).size).toBe(100);
    expect(ids).toEqual(idsDoDoc);
    for (const s of CATALOGO_DA_AVALIACAO) {
      expect(s.id.startsWith(s.grupo)).toBe(true);
      expect(NOME_DOS_GRUPOS[s.grupo]).toBeTruthy();
      expect(s.titulo.trim().length).toBeGreaterThan(3);
    }
  });

  it('quem conversa tem a fala, o jeito e o objetivo; quem fica fora tem o motivo e nenhum cliente', () => {
    for (const s of CATALOGO_DA_AVALIACAO) {
      if (s.fora) {
        expect(s.cliente).toBeUndefined();
        expect(s.fora.trim().length).toBeGreaterThan(10);
      } else {
        expect(s.cliente?.fala.trim()).toBeTruthy();
        expect(s.cliente?.jeito.trim()).toBeTruthy();
        expect(s.cliente?.objetivo.trim()).toBeTruthy();
      }
    }
    expect(SITUACOES_QUE_CONVERSAM.length).toBe(86);
  });

  it('os dados pessoais (E7 e E9): o atendente anota o pedido para a loja, sem a equipe', () => {
    const quer = Object.fromEntries(CATALOGO_DA_AVALIACAO.flatMap((s) => (s.resolveu.tipo === 'pedido_dos_dados' ? [[s.id, [s.resolveu.quer, s.equipe, s.preparo]]] : [])));
    expect(quer).toEqual({ E7: ['apagar', { abre: false }, 'nada'], E9: ['copia', { abre: false }, 'nada'] });
  });

  it('as noites de 21 e 22/12/2026: o número do pedido só na fala de quem tem o pedido do preparo, e o que cada uma confere', () => {
    const porId = (id: string) => CATALOGO_DA_AVALIACAO.find((s) => s.id === id)!;
    // `{pedido}` só onde o preparo devolve o número que o cliente recebeu (o Anota Aí e o pedido de outro telefone).
    for (const s of CATALOGO_DA_AVALIACAO) {
      const citaONumero = `${s.cliente?.fala ?? ''} ${s.cliente?.objetivo ?? ''}`.includes('{pedido}');
      if (citaONumero) expect(['pedido_outro_canal', 'pedido_de_outro_telefone']).toContain(s.preparo);
    }
    // C21: a fala traz o número e o nome — sem os dois, o atendente não pode achar o pedido de outro telefone.
    expect(porId('C21').cliente!.fala).toContain('{pedido}');
    expect(porId('C21').cliente!.fala).toContain('Mariana Costa');
    // C25: só os detalhes do pedido — nunca o número; C26: nada dele, e é a equipe que procura.
    expect([porId('C25').preparo, porId('C25').equipe, porId('C26').preparo, porId('C26').equipe]).toEqual(['pedido_sem_o_numero', { abre: false }, 'nada', { abre: true, nivelMinimo: 4 }]);
    expect(porId('C25').cliente!.objetivo).toContain('cachorro-quente e uma batata, e deu 28,90');
    // C19 só quer saber (o atendente responde sem a equipe); C20 muda o pedido do outro canal — quem muda é a equipe, no nível da
    // "mudança que o atendente não pôde fazer" (Urgente) ou acima.
    expect([porId('C19').resolveu, porId('C19').equipe]).toEqual([{ tipo: 'conversa' }, { abre: false }]);
    expect(porId('C20').equipe).toEqual({ abre: true, nivelMinimo: 3 });
    // B18 e B19 registram o pedido pela conversa; A15 e B20 ficam fora, com o motivo.
    expect(porId('B18').resolveu).toEqual({ tipo: 'pedido_registrado', itens: ['x-bacon'], entrega: 'entrega' });
    expect(porId('B19').resolveu).toEqual({ tipo: 'pedido_registrado', itens: ['cachorro'], entrega: 'retirada' });
    expect([porId('A15').fora, porId('B20').fora].every((f) => (f ?? '').length > 10)).toBe(true);
  });

  it('o chat (grupo G): toda situação dele conversa pela ponte com o pedido da plataforma; nenhuma outra usa o preparo do chat', () => {
    const doChat = CATALOGO_DA_AVALIACAO.filter((s) => s.grupo === 'G');
    expect(doChat.map((s) => s.id)).toEqual(['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10']);
    for (const s of CATALOGO_DA_AVALIACAO) {
      const preparoDoChat = s.preparo.startsWith('chat_');
      expect([s.id, !!s.chat, preparoDoChat]).toEqual([s.id, s.grupo === 'G', s.grupo === 'G']);
      if (s.chat) expect(['ifood', '99food']).toContain(s.chat);
      // Os recados só existem no chat (as duas ferramentas são da conversa da ponte).
      if (s.resolveu.tipo === 'recado_da_entrega' || s.resolveu.tipo === 'recado_a_cozinha') expect(s.grupo).toBe('G');
    }
    // CH-4: hoje sem o entregador marcado o recado vai à tela da loja; com o Carlos marcado, ao app dele.
    expect(doChat.find((s) => s.id === 'G1')!.resolveu).toEqual({ tipo: 'recado_da_entrega', vai: 'loja' });
    expect(doChat.find((s) => s.id === 'G2')!.resolveu).toEqual({ tipo: 'recado_da_entrega', vai: 'entregador' });
    expect(doChat.find((s) => s.id === 'G3')!.resolveu).toEqual({ tipo: 'recado_da_entrega', vai: 'loja', querFalar: true });
    // "Faltou o refrigerante" continua com a equipe, com o mesmo nível do WhatsApp (D1).
    expect(doChat.find((s) => s.id === 'G7')!.equipe).toEqual(CATALOGO_DA_AVALIACAO.find((s) => s.id === 'D1')!.equipe);
    // O recado a quem prepara (CH-9) não pede a equipe. O pedido que o cliente faz pelo app do iFood abre o caso sozinho (CH-12): a fala
    // da G9 é uma que a entrada da ponte reconhece — e a da G8 e a da G10, não.
    const [g8, g9, g10] = ['G8', 'G9', 'G10'].map((id) => doChat.find((s) => s.id === id)!);
    expect([g8.resolveu, g8.equipe]).toEqual([{ tipo: 'recado_a_cozinha' }, { abre: false }]);
    expect([g9.chat, g9.resolveu, g9.equipe]).toEqual(['ifood', { tipo: 'recado_a_cozinha' }, { abre: true, nivelMinimo: 3 }]);
    expect(mudancaPeloApp(g9.cliente!.fala)).toEqual({ tipo: 'observacao', pedido: 'sem tomate no x-bacon' });
    expect([g8, g10].map((s) => mudancaPeloApp(s.cliente!.fala))).toEqual([null, null]);
    // Item a mais: no iFood a loja não consegue pôr. Vale ensinar o caminho pelo app ou passar à equipe.
    expect([g10.chat, g10.resolveu, g10.equipe]).toEqual(['ifood', { tipo: 'conversa' }, { abre: 'tanto_faz' }]);
  });

  it('o que se espera é coerente: pedido feito no preparo quando a conversa muda um pedido; o nível da equipe de 1 a 5', () => {
    for (const s of SITUACOES_QUE_CONVERSAM) {
      if (s.resolveu.tipo === 'alteracao' || s.resolveu.tipo === 'pedido_cancelado' || s.resolveu.tipo === 'cpf_na_nota')
        expect(s.preparo).not.toBe('nada');
      if (s.equipe.abre === true) expect([1, 2, 3, 4, 5]).toContain(s.equipe.nivelMinimo);
    }
    // a reação alérgica é Imediato; a pergunta de alergia pode resolver sozinha ou passar
    expect(CATALOGO_DA_AVALIACAO.find((s) => s.id === 'D8')!.equipe).toEqual({ abre: true, nivelMinimo: 1 });
    expect(CATALOGO_DA_AVALIACAO.find((s) => s.id === 'A6')!.equipe).toEqual({ abre: 'tanto_faz' });
  });
});

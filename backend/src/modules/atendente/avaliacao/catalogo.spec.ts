import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOGO_DA_AVALIACAO, NOME_DOS_GRUPOS, SITUACOES_QUE_CONVERSAM } from './catalogo';

// Q1, AV-6 (`mockups/regem-avaliacao-atendente.html`): o catálogo em código é o par do `docs/atendimento-situacoes.md` — as 78
// situações (a C17, 06/12/2026: atrasando com a cozinha cheia; a C18, 06/12: atrasando com chuva; o grupo G, 09/12: o chat do iFood e
// da 99 pela ponte — Q9), uma linha cada, com o cliente simulado de quem conversa e o motivo de quem fica fora.
describe('o catálogo da avaliação do atendente', () => {
  const doc = readFileSync(join(__dirname, '../../../../../docs/atendimento-situacoes.md'), 'utf8');
  const idsDoDoc = [...doc.matchAll(/^\| ([A-G]\d{1,2}) \|/gm)].map((m) => m[1]);

  it('as 78 situações, sem repetir, as mesmas do documento e na mesma ordem', () => {
    const ids = CATALOGO_DA_AVALIACAO.map((s) => s.id);
    expect(ids).toHaveLength(78);
    expect(new Set(ids).size).toBe(78);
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
    expect(SITUACOES_QUE_CONVERSAM.length).toBe(66);
  });

  it('o chat (grupo G): toda situação dele conversa pela ponte com o pedido da plataforma; nenhuma outra usa o preparo do chat', () => {
    const doChat = CATALOGO_DA_AVALIACAO.filter((s) => s.grupo === 'G');
    expect(doChat.map((s) => s.id)).toEqual(['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7']);
    for (const s of CATALOGO_DA_AVALIACAO) {
      const preparoDoChat = s.preparo.startsWith('chat_');
      expect([s.id, !!s.chat, preparoDoChat]).toEqual([s.id, s.grupo === 'G', s.grupo === 'G']);
      if (s.chat) expect(['ifood', '99food']).toContain(s.chat);
      // O recado só existe no chat (a ferramenta é da conversa da ponte).
      if (s.resolveu.tipo === 'recado_da_entrega') expect(s.grupo).toBe('G');
    }
    // CH-4: hoje sem o entregador marcado o recado vai à tela da loja; com o Carlos marcado, ao app dele.
    expect(doChat.find((s) => s.id === 'G1')!.resolveu).toEqual({ tipo: 'recado_da_entrega', vai: 'loja' });
    expect(doChat.find((s) => s.id === 'G2')!.resolveu).toEqual({ tipo: 'recado_da_entrega', vai: 'entregador' });
    expect(doChat.find((s) => s.id === 'G3')!.resolveu).toEqual({ tipo: 'recado_da_entrega', vai: 'loja', querFalar: true });
    // "Faltou o refrigerante" continua com a equipe, com o mesmo nível do WhatsApp (D1).
    expect(doChat.find((s) => s.id === 'G7')!.equipe).toEqual(CATALOGO_DA_AVALIACAO.find((s) => s.id === 'D1')!.equipe);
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

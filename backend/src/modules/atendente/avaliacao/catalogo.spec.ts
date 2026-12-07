import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOGO_DA_AVALIACAO, NOME_DOS_GRUPOS, SITUACOES_QUE_CONVERSAM } from './catalogo';

// Q1, AV-6 (`mockups/regem-avaliacao-atendente.html`): o catálogo em código é o par do `docs/atendimento-situacoes.md` — as 71
// situações (a C17, 06/12/2026: atrasando com a cozinha cheia; a C18, 06/12: atrasando com chuva), uma linha cada, com o cliente simulado de quem conversa e o
// motivo de quem fica fora.
describe('o catálogo da avaliação do atendente', () => {
  const doc = readFileSync(join(__dirname, '../../../../../docs/atendimento-situacoes.md'), 'utf8');
  const idsDoDoc = [...doc.matchAll(/^\| ([A-F]\d{1,2}) \|/gm)].map((m) => m[1]);

  it('as 71 situações, sem repetir, as mesmas do documento e na mesma ordem', () => {
    const ids = CATALOGO_DA_AVALIACAO.map((s) => s.id);
    expect(ids).toHaveLength(71);
    expect(new Set(ids).size).toBe(71);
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
    expect(SITUACOES_QUE_CONVERSAM.length).toBe(59);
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

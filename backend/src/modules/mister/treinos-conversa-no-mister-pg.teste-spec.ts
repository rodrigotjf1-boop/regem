import { AULA, CONTA, MONTAGEM } from '../treino-equipe/os-treinos.teste-spec';
import { TEXTOS_DO_SALAO_NO_MISTER as T_ } from './mister-acoes-salao';
import { titulos, type Dita, type Passo } from './mister-da-saude.teste-spec';
import { diz, ditas, type ACasa, type MisterDoSalao } from './mister-do-salao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS AULAS DE 2 MINUTOS NO WHATSAPP (fase ST5; chamada pela `mister-salao-pg.spec.ts`): ela sai só do procedimento da casa, só vai depois do toque, só aparece no turno de
// cada pessoa, e quem errou a pergunta não se sabe por porta nenhuma.

/** A resposta da IA que escreve a aula: ela conta os passos a partir de 1. */
const ESCRITA = { ...AULA, passoCerto: AULA.passoCerto + 1 };
const NO_TURNO_DO_CAIO = new Date('2027-01-23T18:06:00-03:00');

export function provaDasAulasPelaConversa(m: MisterDoSalao): void {
  const { doSalao: banco, treinos: t } = m;
  const { q, T } = banco;
  const prepara = (procedimento: string, o: object = {}): Passo => ({ usa: 'preparar_aula', com: { procedimento, ...o } });
  const manda = (daAula: object = {}): Passo => ({ usa: 'propor_acao', com: { acao: 'aula_mandar', daAula } });
  const le = (com: object = {}): Passo => ({ usa: 'treinos_da_equipe', com: com as any });
  const ultima = (l: Dita[]): Dita => l[l.length - 1];
  let c: ACasa;

  describe('as aulas da equipe, no WhatsApp', () => {
    beforeEach(async () => {
      c = await m.aCasa();
    });

    it('sem procedimento, nada é escrito: ela pede o procedimento, e a IA nem é chamada', async () => {
      await m.escreve(c.quem.gerente, 'Prepara uma aula sobre a chapa', prepara('chapa'), diz('Falta o procedimento.'));
      expect(m.oQueAIaLeu().erro).toMatch(/ainda não escreveu nenhum procedimento/);
      await t.guia(MONTAGEM);
      await m.escreve(c.quem.gerente, 'Prepara uma aula sobre o cliente celíaco', prepara('cliente celíaco'), diz('Falta o procedimento.'));
      expect(m.oQueAIaLeu().erro).toMatch(/não invente o conteúdo.*Montagem dos lanches/);
      expect([t.ia.pedidos, await q(`select 1 from treino_aula where tenant_id = $1`, [T])]).toEqual([[], []]);
    });

    it('escrita do procedimento, ela espera: ninguém recebe antes do toque; mandada, só aparece no turno de cada um', async () => {
      const g = c.quem.gerente;
      await t.guia(MONTAGEM);
      t.ia.respostas.push(ESCRITA);
      await m.escreve(g, 'Prepara uma aula sobre a montagem', prepara('montagem dos lanches'), diz('Está pronta para você ler.'));
      expect(m.oQueAIaLeu()).toMatchObject({ aula: AULA.nome, situacao: 'espera alguém ler e mandar', texto: { respostaCerta: AULA.certa } });
      jest.setSystemTime(NO_TURNO_DO_CAIO);
      expect(await t.dela(c.caio)).toEqual([]);

      const p = ultima(await m.escreve(g, 'Pode mandar para o Caio e a Ana', manda({ paraQuem: ['Caio', 'Ana'] }), diz('Confira logo abaixo.')));
      expect(titulos(p)).toEqual(['Mandar a aula', 'Agora não']);
      for (const passo of [...AULA.passos, AULA.pergunta, AULA.certa, ...AULA.erradas]) expect(p.texto).toContain(passo);
      expect(await t.dela(c.caio)).toEqual([]);
      expect(ditas(await m.toca(g, p, 'Mandar a aula')).pop()).toMatch(/✅ Feito às \d\d:\d\d\. Mandada: "Montar o lanche de duas carnes"\.\n/);
      expect((await t.dela(c.caio)).map((a) => a.nome)).toEqual([AULA.nome]);
      expect(await t.dela(c.duda)).toEqual([]); // não foi escolhida, e está de folga
      jest.setSystemTime(new Date('2027-01-24T12:00:00-03:00'));
      expect(await t.dela(c.caio)).toEqual([]);
    });

    it('"o pão agora fica 30 segundos": a aula muda, a mensagem avisa que o procedimento diz o de antes, e ele não muda sozinho', async () => {
      const g = c.quem.gerente;
      const guia = await t.guia(MONTAGEM);
      t.ia.respostas.push(ESCRITA);
      await m.escreve(g, 'Prepara a aula da montagem', prepara('montagem'), diz('Está pronta.'));
      const p = ultima(await m.escreve(g, 'Manda, mas agora são 30 segundos', manda({ qualAula: 'duas carnes', trocar: '40 segundos', por: '30 segundos', paraQuem: ['Caio'] }), diz('Confira logo abaixo.')));
      expect(p.texto).toMatch(/por 30 segundos[^]*Recebe: Caio \(sábado, 23\/01, às 18:05\)\.[^]*procedimento "Montagem dos lanches" não diz isto: 30 segundos\. Ele continua como está\.[^]*POP & Guias\./);
      expect((await q(`select array_to_string(passos, ' ') as x from treino_aula where tenant_id = $1`, [T]))[0].x).toContain('40 segundos'); // antes do toque, a de antes
      await m.toca(g, p, 'Mandar a aula');
      jest.setSystemTime(NO_TURNO_DO_CAIO);
      expect((await t.dela(c.caio))[0].passos[0]).toContain('30 segundos');
      expect((await q(`select descricao from guia_passo where guia_id = $1 order by ordem limit 1`, [guia]))[0].descricao).toContain('40 segundos');
      // O pedaço que a aula não diz não troca nada.
      await m.escreve(g, 'E o molho em 5 gramas', manda({ qualAula: 'duas carnes', trocar: '9 gramas', por: '5 gramas' }), diz('Não achei isso na aula.'));
      expect(m.oQueAIaLeu().erro).toEqual(expect.any(String));
    });

    it('o procedimento mudou depois da pergunta: o toque não manda, e ninguém recebe o texto velho', async () => {
      const g = c.quem.gerente;
      const guia = await t.guia(MONTAGEM);
      t.ia.respostas.push(ESCRITA);
      await m.escreve(g, 'Prepara a aula da montagem', prepara('montagem'), diz('Está pronta.'));
      const p = ultima(await m.escreve(g, 'Manda para o Caio', manda({ paraQuem: ['Caio'] }), diz('Confira logo abaixo.')));
      await t.passos(guia, ['O pão vai na chapa por 20 segundos.', ...MONTAGEM.passos.slice(1)]);
      expect(ditas(await m.toca(g, p, 'Mandar a aula')).pop()).toContain('Não deu: ');
      jest.setSystemTime(NO_TURNO_DO_CAIO);
      expect(await t.dela(c.caio)).toEqual([]);
    });

    it('"quem errou?": o Mister só recebe quem já fez; a resposta errada não está em lugar nenhum', async () => {
      const g = c.quem.gerente;
      const aula = await t.noAr(g, 'guia', await t.guia(MONTAGEM), [c.caio, c.ana]);
      jest.setSystemTime(NO_TURNO_DO_CAIO);
      await t.responder(c.caio, aula.id, AULA.erradas[0]);
      await m.escreve(g, 'Quem errou a pergunta?', le({ qualAula: 'duas carnes' }), diz('Isso eu não sei, e o Regem não guarda.'));
      const antes = m.oQueAIaLeu();
      expect([antes.jaFizeram, antes.quem.every((x: string) => x.includes('ainda não fez'))]).toEqual(['0 de 2', true]);
      expect(JSON.stringify(antes)).not.toMatch(/err(ou|aram|ad[oa] )|tentativa|tentou/i);
      await t.responder(c.caio, aula.id, AULA.certa);
      await m.escreve(g, 'E agora?', le({ qualAula: 'duas carnes' }), diz('O Caio já fez.'));
      expect([m.oQueAIaLeu().jaFizeram, m.oQueAIaLeu().quem.filter((x: string) => x.startsWith('Caio: já fez'))]).toEqual(['1 de 2', [expect.any(String)]]);
      const tudo = await q(`select (select coalesce(string_agg(x::text, ' '), '') from treino_quem x where x.tenant_id = $1) || (select coalesce(string_agg(detalhe::text, ' '), '') from audit_log where tenant_id = $1 and seq > $2) as t`, [T, banco.trilhaAte]);
      expect(tudo[0].t).not.toContain(AULA.erradas[0]);
    });

    it('desligadas, as aulas não respondem e o salão continua; a IA fora do ar é dita, e nada fica pela metade', async () => {
      const g = c.quem.gerente;
      await t.documento(CONTA);
      process.env.TREINO_DA_EQUIPE = '';
      try {
        await m.escreve(g, 'Tem aula?', le(), diz('Ainda não está disponível.'));
        expect(m.oQueAIaLeu().erro).toBe(T_.treinosIndisponivel);
        await m.escreve(g, 'E o show?', { usa: 'salao_da_loja', com: { assuntoDoSalao: 'show' } }, diz('Faltam três coisas.'));
        expect(m.oQueAIaLeu().noites).toHaveLength(1);
      } finally {
        process.env.TREINO_DA_EQUIPE = '1';
      }
      t.ia.respostas.push(new Error('fora do ar'));
      await m.escreve(g, 'Prepara a aula da conta', prepara('fechamento da conta'), diz('Não consegui escrever agora.'));
      expect(m.oQueAIaLeu().erro).toEqual(expect.any(String));
      await m.escreve(g, 'Tem aula?', le({ qualAula: 'fechamento' }), diz('Ela ainda não tem texto.'));
      expect(m.oQueAIaLeu()).toMatchObject({ semTexto: expect.stringContaining('ainda não tem texto') });
    });

    it('o gerente de uma loja não vê a aula da outra', async () => {
      await t.noAr(c.quem.gerente, 'guia', await t.guia(MONTAGEM), [c.caio]);
      await m.escreve(c.quem.gerenteDoNorte, 'Que aulas há?', le(), diz('Nenhuma.'));
      expect([JSON.stringify(m.oQueAIaLeu()).includes('duas carnes'), m.oQueAIaLeu().nota]).toEqual([false, expect.stringContaining('Ainda não há aula')]);
    });
  });
}

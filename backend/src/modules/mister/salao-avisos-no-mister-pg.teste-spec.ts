import { randomUUID } from 'node:crypto';
import { onde } from '../regras-do-salao/banco-do-salao.teste-spec';
import { MONTAGEM } from '../treino-equipe/os-treinos.teste-spec';
import type { Dita } from './mister-da-saude.teste-spec';
import type { ACasa, MisterDoSalao } from './mister-do-salao.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DO SALÃO E DOS TREINOS NO WHATSAPP (fase ST5; chamada pela `mister-salao-pg.spec.ts`): cada um uma vez, na hora dele e a quem pode ler. O que se resolve fecha
// calado, e o que não deu para ler fica como está.

export function provaDosAvisosDoSalao(m: MisterDoSalao): void {
  const banco = m.doSalao;
  const { q, T } = banco;
  const as = (dia: string, hora: string): Date => new Date(`${dia}T${hora}:00-03:00`);
  /** Quem recebeu e o título de cada um. */
  const quais = (l: Dita[]): string[] => l.map((d) => `${d.para}: ${d.texto.split('\n')[0].replace(/^⚠️ /, '')}`).sort();
  const abertos = async (): Promise<string[]> => (await banco.avisos()).filter((a) => a.aberto).map((a) => a.tipo);
  /** Só este tipo ligado em Avisos e relatórios. */
  const so = async (...ficam: string[]): Promise<void> => {
    for (const tipo of ['salao_show', 'salao_cobrancas', 'salao_som', 'salao_curso', 'aula_esperando'])
      await q(`insert into mister_aviso_regra (tenant_id, tipo, ligado, destinos) values ($1, $2, $3, '{presidente,gerente}') on conflict (tenant_id, tipo) do update set ligado = excluded.ligado`, [T, tipo, ficam.includes(tipo)]);
  };
  let c: ACasa;

  describe('os avisos do salão e dos treinos, no WhatsApp', () => {
    beforeEach(async () => {
      c = await m.aCasa();
    });

    it('a noite de show: na véspera e 2 horas antes de abrir, uma vez cada, ao presidente e ao gerente da loja', async () => {
      await so('salao_show');
      expect(await m.volta(as('2027-01-21', '10:00'))).toEqual([]);
      const vespera = await m.volta(as('2027-01-22', '09:05'));
      expect(quais(vespera)).toEqual(['Gil: Show amanhã na Loja Centro: faltam três coisas.', 'Paula: Show amanhã na Loja Centro: faltam três coisas.']);
      expect(vespera[0].texto).toMatch(/1\. Placa do couvert na entrada[^]*2\. Alguém com o curso, das 22:00 à 01:00[^]*3\. Quem conta as pessoas na porta/);
      expect(await m.volta(as('2027-01-22', '15:00'))).toEqual([]);
      expect(await m.volta(as('2027-01-23', '15:55'))).toEqual([]);
      // Alguém pôs a placa: a mensagem que sai é a de agora, mesmo com a leitura guardada.
      jest.setSystemTime(as('2027-01-23', '15:58'));
      await banco.foto(c.quem.gerente, banco.centro, 'couvert');
      const antes = await m.volta(as('2027-01-23', '16:00'));
      expect(quais(antes)).toEqual(['Gil: Show hoje na Loja Centro: faltam duas coisas.', 'Paula: Show hoje na Loja Centro: faltam duas coisas.']);
      expect(await m.volta(as('2027-01-23', '16:10'))).toEqual([]);
      expect(await m.volta(as('2027-01-23', '23:10'))).toEqual([]);
      expect(await abertos()).toEqual([]);
    });

    it('o show desmarcado fecha calado', async () => {
      await so('salao_show');
      await m.volta(as('2027-01-22', '09:05'));
      expect(await abertos()).toEqual(['salao_show']);
      jest.setSystemTime(as('2027-01-22', '09:30'));
      await banco.porta.desmarcar(c.quem.gerente, onde(c.quem.gerente), c.noite.id, { lojaId: banco.centro.id, naoTeve: false, versao: c.noite.versao });
      expect([await m.volta(as('2027-01-22', '09:40')), await abertos()]).toEqual([[], []]);
    });

    it('as cobranças: na segunda, uma vez, sem valor; na terça não; o que alguém resolveu fecha', async () => {
      await so('salao_cobrancas');
      expect(await m.volta(as('2027-01-19', '10:00'))).toEqual([]);
      const l = await m.volta(as('2027-01-25', '09:05'));
      expect(quais(l)).toEqual(['Gil: Há uma cobrança para conferir na Loja Centro.', 'Paula: Há uma cobrança para conferir na Loja Centro.'].map((x) => expect.stringContaining(x.split(':')[0])));
      for (const d of l) {
        expect(d.texto).toMatch(/balcão/);
        expect(d.texto).not.toMatch(/R\$|9,00|quem lançou/);
      }
      expect(await m.volta(as('2027-01-26', '10:00'))).toEqual([]);
      const g = c.quem.gerente;
      const [caso] = ((await banco.porta.asCobrancas(g, onde(g), {})) as any).cobrancas;
      await banco.porta.decidir(g, onde(g), { lojaId: banco.centro.id, id: randomUUID(), tipo: caso.tipo, chave: caso.chave, situacao: 'resolvida', ate: caso.ate });
      expect([await m.volta(as('2027-01-26', '10:20')), await abertos()]).toEqual([[], []]);
    });

    it('o som: na manhã seguinte, só ao presidente, com a vez e sem dizer quem anotou', async () => {
      await so('salao_som');
      const g = c.quem.gerente;
      jest.setSystemTime(as('2027-01-20', '22:24'));
      await banco.porta.reclamouDoSom(g, onde(g), { lojaId: banco.centro.id, id: randomUUID(), hora: '22:20' });
      expect(await m.volta(as('2027-01-20', '22:30'))).toEqual([]);
      const [d, ...mais] = await m.volta(as('2027-01-21', '09:05'));
      expect([mais, d.para]).toEqual([[], 'Paula']);
      expect(d.texto).toMatch(/22:20, a primeira vez em 30 dias/);
      expect(d.texto).not.toContain('Gil');
      expect(await m.volta(as('2027-01-21', '11:00'))).toEqual([]);
    });

    it('o curso que vence, e a hora sem ninguém com ele, com a troca que resolve', async () => {
      await so('salao_curso');
      const g = c.quem.gerente;
      await banco.porta.anotarCurso(g, onde(g), c.duda, { lojaId: banco.centro.id, id: randomUUID(), dia: '2026-02-10' });
      const l = (await m.volta(as('2027-01-19', '10:00'))).filter((d) => d.para === 'Gil').map((d) => d.texto);
      expect(l).toEqual(expect.arrayContaining([expect.stringMatching(/curso de Duda[^]*10\/02/i), expect.stringMatching(/sábado, 23\/01[^]*Trocar Ana com Caio resolve: é só uma sugestão, e eu não mexo na escala/i)]));
      expect(l).toHaveLength(2);
      expect(await m.volta(as('2027-01-20', '10:00'))).toEqual([]);
    });

    it('a aula: a que o procedimento deixou velha avisa uma vez por mudança; a que a pessoa pediu na tela não avisa', async () => {
      await so('aula_esperando');
      const g = c.quem.gerente;
      const guia = await m.treinos.guia(MONTAGEM);
      const nova = await m.treinos.nova(g, 'guia', guia);
      await m.treinos.texto(g, nova);
      expect(await m.volta(as('2027-01-19', '11:00'))).toEqual([]);
      await m.treinos.mandar(g, await m.treinos.gaveta(g, nova.id), [c.caio]);
      await m.treinos.passos(guia, ['O pão vai na chapa por 20 segundos.', ...MONTAGEM.passos.slice(1)]);
      m.novaLeitura();
      const l = await m.volta(as('2027-01-19', '12:00'));
      expect(l.map((d) => d.para).sort()).toEqual(['Gil', 'Paula']);
      expect(l[0].texto).toMatch(/Montar o lanche de duas carnes \(Loja Centro\)[^]*O procedimento mudou\.[^]*A aula espera você ler e mandar de novo\./);
      expect(await m.volta(as('2027-01-19', '13:00'))).toEqual([]);
      expect(await abertos()).toEqual(['aula_esperando']);
    });

    it('o gerente sem Checklist & registros não recebe; o tipo desligado em Avisos e relatórios não sai', async () => {
      await so('salao_show');
      await banco.semOChecklist(c.quem.gerente);
      expect(quais(await m.volta(as('2027-01-22', '09:05'))).map((x) => x.split(':')[0])).toEqual(['Paula']);
      await so();
      expect(await m.volta(as('2027-01-23', '16:00'))).toEqual([]);
    });

    it('a leitura que falha não fecha o que está aberto; desligadas no servidor, tudo fecha calado', async () => {
      await so('salao_show');
      await m.volta(as('2027-01-22', '09:05'));
      const falha = jest.spyOn(m.paraAvisar, 'ler').mockRejectedValueOnce(new Error('o banco caiu'));
      expect([await m.volta(as('2027-01-22', '09:20')), await abertos()]).toEqual([[], ['salao_show']]);
      falha.mockRestore();
      Object.assign(process.env, { REGRAS_DO_SALAO: '', TREINO_DA_EQUIPE: '' });
      try {
        expect([await m.volta(as('2027-01-22', '09:40')), await abertos()]).toEqual([[], []]);
      } finally {
        Object.assign(process.env, { REGRAS_DO_SALAO: '1', TREINO_DA_EQUIPE: '1' });
      }
    });

    it('o banco sem as tabelas daqui ainda: nada sai e nada quebra', async () => {
      await so('salao_show', 'salao_som');
      await q('alter table salao_som rename to salao_som_fora');
      try {
        expect(await m.volta(as('2027-01-22', '09:05'))).toEqual([]);
      } finally {
        await q('alter table salao_som_fora rename to salao_som');
      }
    });
  });
}

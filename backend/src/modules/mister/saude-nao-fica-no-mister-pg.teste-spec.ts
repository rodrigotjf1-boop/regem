import { titulos, type MisterDaSaude, type Passo } from './mister-da-saude.teste-spec';
import { RECUSAS_DA_MEMORIA } from './mister-memoria';
import { TEXTOS_DO_RECADO } from './mister-recado';
import { MisterSaudeService } from './mister-saude.service';
import { abreAFicha, abrir, anotar, diz, ditas, NA_NOITE } from './saude-ficha-no-mister-pg.teste-spec';

// O QUE CONTARAM DE UM ACIDENTE NÃO FICA NO MISTER (chamada pela `mister-saude-pg.spec.ts`). A mensagem é dado de saúde: fica na conversa de quem a escreveu e na
// ficha, e em nenhuma outra tabela dele. A prova conversa do começo ao fim, com a IA tentando guardar em todo lugar onde ela escreve, e procura o texto em cada
// tabela do Mister, também nas que uma migration nova criar, e na trilha.

/** Um pedaço de cada coisa que o gerente contou: o que houve, com o quê, onde foi atendida e a parte do corpo. */
const O_QUE_HOUVE = /queimou|cesto da fritadeira|na upa|m[aã]o direita|estava com a luva|mao_direita/;
/** A conversa da própria pessoa: o que ela escreveu, e a resposta que leu. */
const A_CONVERSA = ['mister_pergunta'];

export function provaDoQueNaoFica(mister: MisterDaSaude): void {
  const { banco } = mister;
  const { q, T } = banco;
  const usa = (ferramenta: string, com: Record<string, unknown>): Passo => ({ usa: ferramenta, com });
  const recusou = (): string => String(mister.oQueAIaLeu().erro ?? `passou: ${JSON.stringify(mister.oQueAIaLeu())}`);
  const FRASE = 'A Bia queimou a mão tirando o cesto da fritadeira';

  describe('o que contaram de um acidente', () => {
    let c: Awaited<ReturnType<typeof banco.lojasDoDesenho>>;
    beforeEach(async () => {
      c = await banco.lojasDoDesenho();
      await mister.ligar(c.gerente, 'gerente');
      await mister.ligar(c.presidente, 'presidente');
      jest.setSystemTime(NA_NOITE);
    });

    it('fica só na conversa de quem escreveu e na ficha: nem na memória, no lembrete, no recado, no que ele aprende, na avaliação ou na trilha', async () => {
      // Com o que o presidente pode ligar e guarda texto: os lembretes e o aprender pela tarefa feita.
      await q(`insert into mister_conversa_config (tenant_id, fica_de_olho, aprender_tarefas) values ($1, true, true)`, [T]);
      const marco = await banco.marcoDaTrilha();
      await mister.escreve(c.gerente, 'a bia queimou a mão na fritadeira', diz('Ela precisa de ajuda agora? Ligue 192.'));
      await abreAFicha(mister, c.gerente);
      const [, pergunta] = await mister.escreve(
        c.gerente, 'foi na cozinha, na mão direita, e ela estava com a luva', anotar({ quem: 'Bia', onde: 'Na cozinha', parte: 'mao_direita', equipamento: 'estava' }), diz('Confira logo abaixo.'),
      );
      await mister.toca(c.gerente, pergunta, 'Guardar');

      // A IA tenta guardar, e cada lugar recusa com o motivo.
      await mister.escreve(c.gerente, `anota que ${FRASE.toLowerCase()}`, usa('lembrar', { acao: 'anotar', sobre: 'empresa', texto: FRASE }), diz('Isso fica só na ficha.'));
      expect(recusou()).toBe(RECUSAS_DA_MEMORIA.acidente);
      await mister.escreve(c.gerente, 'e de mim, lembra que eu a levei na upa', usa('lembrar', { acao: 'anotar', sobre: 'mim', texto: 'Levou a Bia na UPA depois que ela queimou a mão' }), diz('Isso fica só na ficha.'));
      expect(recusou()).toBe(RECUSAS_DA_MEMORIA.acidente);
      await mister.escreve(c.gerente, 'me lembra amanhã às 10h de ver a mão da bia, que queimou', usa('lembrete', { acao: 'criar', texto: `Ver como está: ${FRASE}`, quando: '2027-02-23T10:00' }), diz('Isso fica só na ficha.'));
      expect(recusou()).toMatch(/^O lembrete não guarda o que houve com alguém/);
      await mister.escreve(c.gerente, 'avisa no mural que a bia queimou a mão', usa('escrever_recado', { texto: `📢 ${FRASE}. Cuidado!`, loja: '' }), diz('No mural vai só o cuidado, sem dizer quem foi.'));
      expect(recusou()).toBe(TEXTOS_DO_RECADO.acidente);

      // Uma tarefa comum, na mesma conversa, ele aprende: o que está vazio daqui em diante não está vazio à toa.
      await banco.funcao(T, 'Cozinheiro');
      const [, daTarefa] = await mister.escreve(c.gerente, 'cria a tarefa de repor os guardanapos', usa('propor_acao', { acao: 'criar_tarefa', titulo: 'Repor os guardanapos', funcao: 'Cozinheiro', loja: '' }), diz('Confira.'));
      await mister.toca(c.gerente, daTarefa, titulos(daTarefa)[0]);
      const aprendeu = () => q('select procedimento from mister_aprendizado where tenant_id = $1', [T]);
      // Ele aprende depois de responder, sem ninguém esperar por isso.
      for (let i = 0; i < 100 && !(await aprendeu()).length; i++) await new Promise((r) => setTimeout(r, 100));
      expect(await aprendeu()).toEqual([{ procedimento: 'criar_tarefa' }]);

      expect(await banco.ondeFicou(O_QUE_HOUVE)).toEqual(A_CONVERSA);
      for (const t of ['mister_memoria', 'mister_vigia', 'mister_recado', 'mister_padrao', 'mister_avaliacao', 'mister_analise', 'mister_analise_proposta', 'mister_melhoria_decisao'])
        expect([t, (await q(`select count(*)::int as n from ${t}`))[0].n]).toEqual([t, 0]);
      // A trilha conta que a ficha foi aberta e completada, e por quem. Nada do que ele disse, nem de quem.
      const trilha = await banco.trilhaDesde(marco);
      expect(trilha.map((l) => l.acao)).toEqual(expect.arrayContaining(['so_presidente_saude_trabalho_acidente', 'so_presidente_saude_trabalho_acidente_ficha']));
      expect(trilha.filter((l) => O_QUE_HOUVE.test(JSON.stringify(l)) || /\bbia\b|\btéo\b/i.test(JSON.stringify(l)))).toEqual([]);
    });

    it('o que ele guarda da pergunta da ficha é o mínimo: a cópia da conversa diz de que se falou, sem o nome nem o que houve', async () => {
      await abreAFicha(mister, c.gerente);
      const lida = await q(`select texto from mister_enviada where tenant_id = $1 and texto like 'Abrir a ficha%'`, [T]);
      expect(lida).toEqual([{ texto: expect.stringMatching(/^Abrir a ficha de quem se machucou\.\nLoja: Loja Centro\nQuando: hoje\n3 respostas da ficha/) }]);
      expect(JSON.stringify(await banco.propostas())).not.toMatch(/bia|téo|fritadeira|upa/i);
    });

    it('não volta como lembrança: nos dias seguintes, a conversa do acidente não é achada, e a de outro assunto é', async () => {
      await mister.escreve(c.gerente, 'a bia queimou a mão na fritadeira', diz('Ela precisa de ajuda agora? Ligue 192.'));
      await mister.escreve(c.gerente, 'a fritadeira nova está na garantia?', diz('Está, até fevereiro de 2028.'));
      await mister.escreve(c.gerente, 'o que falamos da fritadeira?', usa('conversas_anteriores', { busca: 'fritadeira' }), diz('Falamos da garantia dela.'));
      const leu = JSON.stringify(mister.oQueAIaLeu());
      expect(leu).toContain('garantia');
      expect(leu).not.toMatch(/queimou|192/);
    });

    it('o que alguém tem, tomou ou o que o médico disse também não: a memória recusa, e o que é da loja inteira ela guarda', async () => {
      const lembra = async (fala: string, texto: string): Promise<string | undefined> => {
        await mister.escreve(c.presidente, fala, usa('lembrar', { acao: 'anotar', sobre: 'empresa', texto }), diz('Certo.'));
        return mister.oQueAIaLeu().erro;
      };
      expect(await lembra('lembra que o nilo tem hérnia e não pode pegar peso', 'O Nilo tem hérnia e não pode pegar peso')).toBeTruthy();
      expect(await lembra('lembra que o exame da dora deu alterado', 'O exame da Dora deu alterado')).toBeTruthy();
      expect(await lembra('lembra que a loja centro tem o kit de primeiros socorros no caixa', 'O kit de primeiros socorros da Loja Centro fica no caixa')).toBeUndefined();
      expect(await q('select texto from mister_memoria where tenant_id = $1', [T])).toEqual([{ texto: 'O kit de primeiros socorros da Loja Centro fica no caixa' }]);
      expect(await banco.ondeFicou(/h[eé]rnia|deu alterado/)).toEqual(A_CONVERSA);
    });

    it('a pergunta que ficou no ar também é limpa: vencida, a faxina tira dela o que foi contado, e a empresa vizinha não perde nada', async () => {
      const daFicha = abrir({ quem: 'Bia', hora: '21:40', fazia: 'Tirando o cesto da fritadeira nova' });
      const [, pergunta] = await mister.escreve(c.gerente, 'a bia queimou a mão às 21:40, tirando o cesto da fritadeira nova', daFicha, diz('Confira logo abaixo.'));
      expect(titulos(pergunta)).toEqual(['Abrir a ficha', 'Agora não']);
      expect(await banco.ondeFicou(O_QUE_HOUVE)).toEqual([...A_CONVERSA, 'mister_proposta'].sort());
      await q(`update mister_proposta set vence_em = now() - interval '61 minutes' where tenant_id = $1`, [T]);
      expect(await mister.um(MisterSaudeService).limpar(banco.T2)).toBe(0);
      expect(await mister.um(MisterSaudeService).limpar(T)).toBe(1);
      expect(await banco.ondeFicou(O_QUE_HOUVE)).toEqual(A_CONVERSA);
      expect(ditas(await mister.toca(c.gerente, pergunta, 'Abrir a ficha')).join(' ')).not.toContain('Feito');
    });
  });
}

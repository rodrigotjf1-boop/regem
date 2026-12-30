import { fotoDe } from '../saude-trabalho/loja-gravar-pg.teste-spec';
import { asTarefasDoDia } from '../saude-trabalho/tarefa-da-maquina-pg.teste-spec';
import { LIGUE_192 } from './mister-acidente-agora';
import { titulos, type MisterDaSaude, type Passo } from './mister-da-saude.teste-spec';
import { TEXTOS_DA_MIDIA } from './mister-midia.regras';
import { TEXTOS_DA_FOTO } from './mister-saude-foto';
import { abreAFicha, abrir, diz, ditas, NA_NOITE } from './saude-ficha-no-mister-pg.teste-spec';

// A FOTO DO LUGAR, O 192 E A TAREFA CRIADA PELA CONVERSA (chamada pela `mister-saude-pg.spec.ts`): a foto que chega depois da ficha não passa por IA nenhuma, o
// número sai mesmo quando a IA esquece ou não responde, e a tarefa da máquina não nasce no nome de quem não tem o treino.

export function provaDaFotoEDo192(mister: MisterDaSaude): void {
  const { banco } = mister;
  const { q, T } = banco;
  const fotos = (): Promise<unknown[]> => q(`select f.acidente_id is not null as "doCaso", f.enviado_por_nome as por from sst_foto f where f.tenant_id = $1 order by f.enviado_em`, [T]);
  const lugar = fotoDe('a cozinha, sem ninguém').buffer;

  describe('a foto do lugar do acidente, pelo WhatsApp', () => {
    let c: Awaited<ReturnType<typeof banco.lojasDoDesenho>>;
    beforeEach(async () => {
      c = await banco.lojasDoDesenho();
      await mister.ligar(c.gerente, 'gerente');
      await mister.ligar(c.presidente, 'presidente');
      jest.setSystemTime(NA_NOITE);
    });
    /** Aberta a ficha, daqui em diante só a foto. */
    const comAFicha = async (): Promise<void> => {
      await abreAFicha(mister, c.gerente);
      mister.pedidos.length = 0;
    };

    it('vira a pergunta "guardo na ficha?", e entra só no toque; nenhuma IA a vê, e a repetida não entra duas vezes', async () => {
      await comAFicha();
      const [pergunta] = await mister.manda(c.gerente, lugar);
      expect(pergunta.texto).toMatch(/^Guardo esta foto na ficha do acidente\?\nDe quem: Bia\b.*, hoje\n\nSó entra a foto do lugar, sem ninguém nela\. O papel do médico não entra\.$/);
      expect([titulos(pergunta), await fotos()]).toEqual([['Guardar no caso', 'Não é do caso'], []]);
      const [feito] = await mister.toca(c.gerente, pergunta, 'Guardar no caso');
      expect(feito.texto).toContain('Se alguém aparece nela, tire pela tela: https://');
      expect(await fotos()).toEqual([{ doCaso: true, por: 'Gil Gerente' }]);
      const [deNovo] = await mister.toca(c.gerente, pergunta, 'Guardar no caso');
      expect([deNovo.texto.length > 0, await fotos()]).toEqual([true, [{ doCaso: true, por: 'Gil Gerente' }]]);
      expect([mister.pedidos, mister.olhadas]).toEqual([[], []]);
    });

    it('com algo escrito junto, a IA responde ao que foi escrito sabendo que ninguém leu a foto', async () => {
      await comAFicha();
      const r = await mister.manda(c.gerente, lugar, 'o chão estava molhado, já secaram', diz('Anotado que já secaram? Toque em "Guardar no caso" para a foto entrar.'));
      expect(titulos(r[0])).toEqual(['Guardar no caso', 'Não é do caso']);
      expect(JSON.stringify(mister.pedidos[0].messages)).toContain('Ninguém leu esta foto');
      // O que chega à IA é texto: nem a foto, nem o endereço dela.
      expect(JSON.stringify(mister.pedidos)).not.toMatch(/"type":"image"|base64|midia-/);
      expect(mister.olhadas).toEqual([]);
    });

    it('"Não é do caso": não entra, e a próxima segue o caminho de sempre', async () => {
      await comAFicha();
      const [pergunta] = await mister.manda(c.gerente, lugar);
      expect(ditas(await mister.toca(c.gerente, pergunta, 'Não é do caso'))).toEqual([TEXTOS_DA_FOTO.outraCoisa]);
      expect([await fotos(), mister.pedidos, mister.olhadas]).toEqual([[], [], []]);
      expect(ditas(await mister.manda(c.gerente, fotoDe('a nota do fornecedor').buffer, null, 'cai'))).toEqual([TEXTOS_DA_MIDIA.naoViu]);
      expect(mister.olhadas).toHaveLength(1);
    });

    it('a nota do fornecedor, a foto de quem não mexeu na ficha e a que chega uma hora depois não são dela', async () => {
      await comAFicha();
      const deSempre = [TEXTOS_DA_MIDIA.naoViu];
      expect(ditas(await mister.manda(c.gerente, lugar, 'nota do fornecedor de carne', 'cai')).filter((t) => t.includes('na ficha do acidente'))).toEqual([]);
      expect(ditas(await mister.manda(c.presidente, lugar, null, 'cai'))).toEqual(deSempre);
      await q(`update mister_proposta set concluida_em = now() - interval '61 minutes' where tenant_id = $1`, [T]);
      expect(ditas(await mister.manda(c.gerente, lugar, null, 'cai'))).toEqual(deSempre);
      expect([mister.olhadas.length, await fotos()]).toEqual([3, []]);
    });

    it('a que já saiu do WhatsApp na hora do toque: ele diz que não guardou, e o que fazer', async () => {
      await comAFicha();
      const [pergunta] = await mister.manda(c.gerente, lugar);
      mister.semAsMidias();
      expect(ditas(await mister.toca(c.gerente, pergunta, 'Guardar no caso'))).toEqual([TEXTOS_DA_FOTO.naoChegou]);
      expect(await fotos()).toEqual([]);
    });
  });

  describe('o 192 e a tarefa da máquina, sem depender da IA', () => {
    let c: Awaited<ReturnType<typeof banco.lojasDoDesenho>>;
    beforeEach(async () => {
      c = await banco.lojasDoDesenho();
      await mister.ligar(c.gerente, 'gerente');
      jest.setSystemTime(NA_NOITE);
    });

    it('a IA esqueceu: o número vai na frente, uma vez; o segundo acidente, mais tarde na mesma conversa, leva o número de novo', async () => {
      expect(ditas(await mister.escreve(c.gerente, 'a bia queimou a mão na fritadeira', diz('Me conte: a que horas foi?')))).toEqual([`${LIGUE_192}\n\nMe conte: a que horas foi?`]);
      expect(ditas(await mister.escreve(c.gerente, 'a bia queimou a mão às 21:40', diz('E quem viu?')))).toEqual(['E quem viu?']);
      await mister.escreve(c.gerente, 'foi o téo', diz('Certo.'));
      await mister.escreve(c.gerente, 'obrigado', diz('Disponha.'));
      expect(ditas(await mister.escreve(c.gerente, 'a dora caiu da escada', diz('O que houve com ela?')))).toEqual([`${LIGUE_192}\n\nO que houve com ela?`]);
    });

    it('a IA não respondeu: quem contou um acidente lê o número e onde a ficha se abre sem ela; quem perguntou outra coisa, só o aviso de sempre', async () => {
      const [r] = await mister.escreve(c.gerente, 'a dora caiu da escada', 'cai');
      expect(r.texto).toMatch(/^Se a pessoa precisa de ajuda agora, ligue 192\. Depois, abra a ficha em Pessoas › Saúde e segurança, na parte Acidentes, ou avise o presidente: o prazo para comunicar é o dia útil seguinte\.\n\n/);
      const [outra] = await mister.escreve(c.gerente, 'quanto vendi ontem?', 'cai');
      expect(outra.texto).not.toContain('192');
      expect(r.texto.endsWith(outra.texto)).toBe(true);
    });

    it('a ficha que a IA propõe na hora também leva o número antes da pergunta', async () => {
      const r = await mister.escreve(c.gerente, 'a bia queimou a mão agora', abrir({ quem: 'Bia' }), diz('Confira a ficha logo abaixo.'));
      expect(ditas(r)).toEqual([`${LIGUE_192}\n\nConfira a ficha logo abaixo.`, expect.stringMatching(/^Abrir a ficha de quem se machucou\./)]);
    });

    it('a tarefa da máquina: no nome de quem não tem o treino a IA lê o motivo e quem pode; sem ninguém, a pergunta já diz', async () => {
      const { noTurno } = asTarefasDoDia(banco);
      jest.setSystemTime(new Date('2027-02-23T15:00:00Z'));
      await noTurno(c.gente.ana, banco.centro, '10:00', '18:00');
      await banco.funcao(T, 'Cozinheiro');
      const criar = (responsavel: string): Passo => ({ usa: 'propor_acao', com: { acao: 'criar_tarefa', titulo: 'Limpar o moedor', funcao: 'Cozinheiro', responsavel, loja: '' } });
      const r = await mister.escreve(c.gerente, 'cria a tarefa de limpar o moedor pro teo', criar('Téo'), diz('O Téo não tem o treino do moedor. Pode ser a Ana?'));
      expect([r.length, mister.oQueAIaLeu().erro]).toEqual([1, 'Téo não tem o treino do moedor. Quem tem o treino e está no turno: Ana. Diga outra pessoa, ou crie a tarefa sem responsável.']);
      const [, pergunta] = await mister.escreve(c.gerente, 'então deixa sem ninguém', criar(''), diz('Confira logo abaixo.'));
      expect(pergunta.texto).toContain('Quem tem o treino do moedor e está no turno: Ana.');
      const [, feito] = await mister.toca(c.gerente, pergunta, titulos(pergunta)[0]);
      expect(feito.texto).toContain('Ela ficou sem ninguém.');
      expect(await q(`select colaborador_resolvido_id as dono, estado from tarefa_instancia i join tarefa_def d on d.id = i.tarefa_def_id where i.tenant_id = $1 and d.titulo = 'Limpar o moedor'`, [T])).toEqual([
        { dono: null, estado: 'pendente' },
      ]);
    });
  });
}

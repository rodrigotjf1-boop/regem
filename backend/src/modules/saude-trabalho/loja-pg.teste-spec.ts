import { servicoDaEquipe } from './acidente-pg.teste-spec';
import { recusou, type BancoDaSaude } from './banco-da-saude.teste-spec';
import { itensDaLoja, type ItemDaLoja } from './contas-da-loja';
import type { GavetaDoItem, LojaNaTela } from './loja-na-tela';
import { LOJAS_DO_DESENHO } from './loja-do-desenho.teste-spec';
import { suporteDe } from './lista-pg.teste-spec';
import { SaudeLojaService } from './saude-loja.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A PARTE "LOJA" (fase SS2): as duas lojas do desenho lidas do banco, item a item, a gaveta de cada um, e quem vê o quê.

export const item = (l: LojaNaTela, chave: string): LojaNaTela['itens'][number] => l.itens.find((x) => x.chave === chave)!;
const semGaveta = ({ chave, nome, sub, tom, selo }: ItemDaLoja): ItemDaLoja => ({ chave, nome, sub, tom, selo });
const linhasDe = (g: GavetaDoItem): string[] => g.partes.flatMap((p) => p.linhas.map((x) => `${p.titulo} | ${x.titulo} | ${x.texto}${x.selo ? ` [${x.selo.texto}]` : ''}`));
const dadosDe = (g: GavetaDoItem): string[] => g.partes.flatMap((p) => p.dados.map((x) => `${x.rotulo}: ${x.valor}${x.sub ? ` (${x.sub})` : ''}`));
export const botoesDe = (g: GavetaDoItem): string[] => [...g.partes.flatMap((p) => p.linhas.flatMap((x) => x.botoes)), ...g.pe].map((b) => `${b.rotulo}${b.destaque ? ' *' : ''}`);

export function provaDaLoja(banco: BancoDaSaude): void {
  const { q, T } = banco;
  const servico = (): SaudeLojaService => new SaudeLojaService(banco.db);

  describe('a parte Loja', () => {
    it('a Centro, para o presidente: os itens do desenho, sem dizer quem se machucou', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      const l = await servico().ver(presidente, null, { loja: banco.centro.id });
      expect(l).toMatchObject({ hoje: '2027-02-23', presidente: true, podeGravar: true, loja: { nome: 'Loja Centro' } });
      expect(l.lojas.map((x) => x.nome)).toEqual(['Loja Centro', 'Loja Norte']);
      // As palavras do desenho, com as nossas no que mudou: o aparelho pelo nome da ficha e, sem caso aberto ainda, nada do acidente.
      const doDesenho = itensDaLoja({ ...LOJAS_DO_DESENHO.centro, mudou: [{ dia: '2027-02-18', tipo: 'aparelho', texto: 'aparelho novo: Fritadeira nova' }] });
      expect(l.itens.map(semGaveta)).toEqual(doDesenho);
      expect(item(l, 'programa').sub).toBe('Aparelho novo: Fritadeira nova, falta a parte da saúde mental e vale até 14/04/2027');
      expect(l.faixa).toEqual({ tom: 'crit', titulo: 'Programa de riscos e moedor de carne: resolver agora', texto: 'E mais 2 itens que pedem atenção.' });
      expect(l.acoes.conta).toBe('2 de 5 feitas.');
      expect(l.acoes.linhas.map((x) => `${x.titulo} | ${x.texto}${x.selo ? ` [${x.selo.texto}]` : ''} ${x.botoes.map((b) => b.rotulo).join(', ')}`)).toEqual([
        'Piso antiderrapante na lavagem | Marina. Até domingo, 31/01 [Atrasada] Já foi feita, Tirar', 'Grade na quina da chapa | Rafael. Até segunda, 15/03 Já foi feita, Tirar',
        'Duas pessoas na lavagem em dia de pico | Marina. Até quarta, 31/03 Já foi feita, Tirar', 'Revisar o exaustor da fritadeira | Rafael. Feita em 18/12/2026 [Feita] Tirar',
        'Luva de aço para quem corta | Marina. Feita em 28/10/2026 [Feita] Tirar',
      ]);
      expect(l.cresce.texto).toBe('Loja Centro: 8 pessoas.');
      expect(l.cresce.linhas.map((x) => [x.titulo, x.selo!.texto, x.selo!.tom])).toEqual([['Com 11 pessoas', 'Faltam 3', 'warn'], ['Com 21 pessoas', 'Faltam 13', 'neu'], ['Com 51 pessoas', 'Faltam 43', 'neu']]);
    });

    it('a gaveta do programa: por que rever, o que ele é e o texto a quem o fez', async () => {
      const { presidente } = await banco.lojasDoDesenho();
      const l = await servico().ver(presidente, null, { loja: banco.centro.id });
      const { gaveta } = item(l, 'programa');
      expect(gaveta.topo).toMatchObject({ tom: 'crit', titulo: 'Rever agora' });
      expect(linhasDe(gaveta)).toEqual([
        'Por que rever | Aparelho novo: Fritadeira nova | Quinta, 18/02', 'Por que rever | Falta a parte da saúde mental | Entrou na norma em 26/05/2026, depois deste programa',
        'Por que rever | O prazo está chegando | Vale até 14/04/2027',
      ]);
      expect(dadosDe(gaveta)).toEqual([
        'Feito em: 14/04/2025', 'Vale até: 14/04/2027 (2 anos, se nada mudar)', 'A parte da saúde mental: Não está', 'O papel: Não está guardado', 'Ações: 3 abertas, 1 atrasada',
      ]);
      expect(botoesDe(gaveta)).toEqual(['Escrever a quem fez *', 'Já foi revisto', 'Ver os aparelhos', 'Anotei errado']);
      expect(l.dialogos!.escrever!.texto).toBe(
        'Olá. Aqui é da Loja Centro.\n\nO programa de riscos é de 14/04/2025 e precisa ser revisto:\n- Aparelho novo: Fritadeira nova, na quinta, 18/02\n- Falta a parte da saúde mental, que entrou em 26/05/2026\n'
        + '- O prazo de 2 anos termina em 14/04/2027\n\nQuando você pode vir olhar a cozinha?',
      );
    });

    it('as outras gavetas da Centro: o moedor, a pessoa da prevenção, a moto, a saída e o mural', async () => {
      const { presidente, gente } = await banco.lojasDoDesenho();
      const l = await servico().ver(presidente, null, { loja: banco.centro.id });
      const moedor = item(l, 'maquina:moedor').gaveta;
      expect(linhasDe(moedor)).toEqual([
        'Quem pode usar | Téo | Usou no domingo, 21/02 [Sem treino]', 'Quem pode usar | Ana | Treino em 02/09/2026. Refazer até 02/09/2027 [Pode]',
        'Quem pode usar | Rafael | Treino em 18/03/2026. Refazer até 18/03/2027 [Pode]',
      ]);
      expect(moedor.partes[0].dica).toBe('O treino é antes de usar e fica registrado. A tarefa do moedor não cai para quem não tem.');
      expect(moedor.partes[0].linhas[0].botoes).toEqual([{ fazer: 'treino', rotulo: 'Registrar o treino', alvo: `moedor/${gente.teo}`, destaque: true }]);
      const pessoa = item(l, 'nomeacao').gaveta;
      expect(dadosDe(pessoa)).toEqual([
        'Pessoa: Téo (Chapeiro)', 'Nomeação de: 02/03/2026 (Confirmou em 02/03/2026)', 'Renovar até: Terça, 02/03',
        'Treino de 12 horas: Vale até 15/03/2027 (O curso feito há menos de 2 anos ainda vale)',
      ]);
      expect(botoesDe(pessoa)).toEqual(['Renovar a nomeação *', 'Anotar o treino de 12 horas', 'Nomeei errado']);
      expect(l.dialogos!.nomear).toEqual({
        atual: gente.teo, de: '2027-03-02', ate: '2028-03-01', frase: 'Loja Centro nomeia esta pessoa para ajudar na prevenção de acidentes, de 02/03/2027 a 01/03/2028.',
      });
      const moto = item(l, 'moto').gaveta;
      expect(moto.partes[0]).toMatchObject({ titulo: 'O texto que segurei', frase: { texto: 'Passou de 40 minutos, o lanche é grátis!', sub: 'Campanha, ontem' } });
      expect(botoesDe(moto)).toEqual(['Abrir Delivery › Marketing *', 'Não vai mais ao ar', 'Publicar assim mesmo']);
      expect(dadosDe(moto)).toEqual([
        'Adicional de 30%: Entra na folha (Quem calcula é o contador)', 'Laudo: Não está em Vencimentos (Guarde como "Laudo do entregador de moto")', 'Se a atividade mudar: O laudo é refeito',
      ]);
      const saida = item(l, 'saida').gaveta;
      expect(dadosDe(saida)).toEqual(['Quando: Hoje, às 08:52', 'Quem: Marina']);
      expect(botoesDe(saida)).toEqual(['Pedir a foto de hoje', 'Ver a foto']);
      const mural = item(l, 'mural').gaveta;
      expect(dadosDe(mural)).toEqual(['Publicado em: 08/02/2027', 'Leram: 6 de 8']);
      expect(botoesDe(mural)).toEqual(['Lembrar quem não leu *', 'Publicar de novo']);
      expect(botoesDe(item(l, 'banheiro').gaveta)).toEqual(['Pôr na vistoria']);
      expect(l.itens.some((x) => x.chave === 'frio')).toBe(false);
    });

    it('a Norte, para o gerente dela: a câmara fria, a foto velha, o aviso que falta, e nada da outra loja', async () => {
      const { gerenteDoNorte, gerente } = await banco.lojasDoDesenho();
      const l = await servico().ver(gerenteDoNorte, banco.norte.id, {});
      expect(l).toMatchObject({ presidente: false, podeGravar: true, loja: { nome: 'Loja Norte' }, lojas: [] });
      // O texto segurado é da empresa inteira: a Norte, sem entregador de moto, também o vê.
      expect(l.itens.map(semGaveta)).toEqual(itensDaLoja({ ...LOJAS_DO_DESENHO.norte, moto: { segurados: 1, noAr: 0 } }));
      const frio = item(l, 'frio').gaveta;
      expect(dadosDe(frio)).toEqual(['Quem: Diego e Sofia', 'Entraram às: 08:00 (Hoje)', 'Pausa: Das 09:40 às 10:00 (Depois de 1 hora e 40. Conta como trabalho)']);
      expect(botoesDe(frio)).toEqual(['Entraram na câmara *']);
      expect(botoesDe(item(l, 'saida').gaveta)).toEqual(['Pedir a foto de hoje *', 'Ver a foto']);
      expect(botoesDe(item(l, 'mural').gaveta)).toEqual(['Publicar no mural *']);
      // Quem publica assim mesmo é só o presidente.
      expect(botoesDe(item(l, 'moto').gaveta)).toEqual(['Abrir Delivery › Marketing *', 'Não vai mais ao ar']);
      // A gerente que a loja tem é do nível dele: quem anota o treino dela é o presidente.
      expect(l.dialogos!.pessoas.filter((x) => !x.anota).map((x) => x.nome)).toEqual(['Paulo']);
      // O treino da máquina se anota por aqui com os mesmos dias, a mesma versão e o mesmo jeito de confirmar da gaveta de cada pessoa.
      for (const x of l.dialogos!.pessoas.filter((y) => y.anota)) {
        const g = await servicoDaEquipe(banco).gaveta(gerenteDoNorte, banco.norte.id, x.id);
        expect({ nome: g.nome, versao: g.versao, de: g.dialogos!.treino.de, confirma: g.dialogos!.confirma }).toEqual({ nome: x.nome, versao: x.versao, de: x.de, confirma: l.dialogos!.confirma });
      }
      expect(await recusou(servico().ver(gerenteDoNorte, banco.norte.id, { loja: banco.centro.id }))).toEqual([404, 'LOJA_NAO_ENCONTRADA', 'Esta loja não está na sua lista.']);
      expect((await servico().ver(gerente, banco.centro.id, {})).loja.nome).toBe('Loja Centro');
    });

    it('a loja de outra empresa não abre, a de quem lê não tem botão que grava, e o dado da outra empresa não aparece', async () => {
      const { presidente, gerente } = await banco.lojasDoDesenho();
      const outra = await banco.loja(banco.T2, 'Loja da vizinha');
      expect((await recusou(servico().ver(presidente, null, { loja: outra.id })))[1]).toBe('LOJA_NAO_ENCONTRADA');
      const deFora = await banco.usuario(banco.T2, 'Outro Presidente', 'presidente', null);
      const dela = await servico().ver(deFora, null, {});
      expect(dela).toMatchObject({ loja: { nome: 'Loja da vizinha' }, acoes: { conta: 'Nenhuma ação anotada.' }, cresce: { texto: 'Loja da vizinha: 0 pessoas.' } });
      expect(dela.itens.map((x) => [x.chave, x.selo])).toEqual([
        ['programa', 'Falta a data'], ['nomeacao', 'Falta nomear'], ['saida', 'Falta o item'], ['mural', 'Falta publicar'], ['banheiro', 'Em dia'],
      ]);
      expect(botoesDe(item(dela, 'saida').gaveta)).toEqual(['Pedir a foto de hoje', 'Pedir todo dia *']);
      const suporte = await servico().ver(suporteDe(gerente), banco.centro.id, {});
      expect(suporte).toMatchObject({ podeGravar: false, dialogos: null, acoes: { nova: null } });
      expect([...new Set(suporte.itens.flatMap((x) => botoesDe(x.gaveta)))]).toEqual(['Ver os aparelhos', 'Abrir Delivery › Marketing *', 'Ver a foto']);
    });

    it('o acidente entra no "por que rever" só para quem vê os casos', async () => {
      const { presidente, gerente, gente } = await banco.lojasDoDesenho();
      await banco.novo('sst_acidente', { tenant_id: T, unidade_id: banco.centro.id, colaborador_id: gente.bia, dia: '2027-02-22', hora: '21:40', pedido: '11111111-1111-4111-8111-111111111111' });
      const sub = async (u: any, unidade: string | null) => item(await servico().ver(u, unidade, { loja: banco.centro.id }), 'programa').sub;
      const com = 'Aparelho novo: Fritadeira nova, houve um acidente, falta a parte da saúde mental e vale até 14/04/2027';
      expect([await sub(presidente, null), await sub(gerente, banco.centro.id)]).toEqual([com, com]);
      await banco.novo('sst_ajuste', { tenant_id: T, gerente_ve_acidentes: false });
      expect([await sub(presidente, null), await sub(gerente, banco.centro.id)]).toEqual([com, 'Aparelho novo: Fritadeira nova, falta a parte da saúde mental e vale até 14/04/2027']);
      expect(JSON.stringify(await servico().ver(presidente, null, { loja: banco.centro.id }))).not.toMatch(/Bia[^"]*machuc|machucou/);
    });

    it('a nomeada que saiu da loja não vale mais, e três aparelhos novos viram uma conta só', async () => {
      const { presidente, gente } = await banco.lojasDoDesenho();
      await q('update colaborador set unidade_id = $2 where id = $1', [gente.teo, banco.norte.id]);
      for (const nome of ['Chapa', 'Coifa']) await banco.aparelho(banco.centro, nome, 'outro', '2027-02-19');
      const l = await servico().ver(presidente, null, { loja: banco.centro.id });
      expect(item(l, 'nomeacao')).toMatchObject({ selo: 'Falta nomear' });
      expect(item(l, 'nomeacao').gaveta.partes[0].dica).toContain('Téo era a pessoa nomeada, e não está mais nesta loja.');
      expect(item(l, 'programa').sub).toMatch(/^3 aparelhos novos, falta a parte da saúde mental/);
      expect(item(l, 'programa').gaveta.partes[0].linhas).toHaveLength(5);
    });
  });
}

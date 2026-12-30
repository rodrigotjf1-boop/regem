import { servicosDoAcidente } from '../saude-trabalho/acidente-pg.teste-spec';
import { NUMERO_DO_DESENHO } from '../saude-trabalho/loja-do-desenho.teste-spec';
import { asTarefasDoDia, MOER } from '../saude-trabalho/tarefa-da-maquina-pg.teste-spec';
import { naHoraDaLoja as as } from '../saude-trabalho/volta-de-teste.teste-spec';
import { titulos, type Dita, type MisterDaSaude, type Passo } from './mister-da-saude.teste-spec';
import { abreAFicha, diz, ditas, NA_NOITE } from './saude-ficha-no-mister-pg.teste-spec';

// OS AVISOS DA SAÚDE E SEGURANÇA NO WHATSAPP, e o que se resolve dali (chamada pela `mister-saude-pg.spec.ts`): o exame na clínica com o "enviar" digitado, a
// tarefa da máquina, o texto do programa de riscos e o prazo do acidente. Quem recebe e quantas vezes está em `saude-trabalho/{avisos,aviso-do-acidente}-pg`.

const HOJE = '2027-02-23';
const DA_TELA = /^https:\/\/[^/]+\/saude-trabalho/;

export function provaDosAvisosPelaConversa(mister: MisterDaSaude): void {
  const { banco } = mister;
  const { q, T } = banco;
  const { noTurno, nova, gravada } = asTarefasDoDia(banco);
  const marcadas = (): Promise<unknown[]> => q(`select distinct numero, clinica, por_onde as onde, mandado_por_nome as por from sst_marcacao where tenant_id = $1 order by numero`, [T]);
  const doExame = (examesDeQuem: string[], diaDoExame = ''): Passo => ({ usa: 'pedir_exame_a_clinica', com: { examesDeQuem, diaDoExame, loja: '' } });
  const passar = (tarefa: string, paraQuem: string): Passo => ({ usa: 'propor_acao', com: { acao: 'passar_tarefa_da_maquina', loja: '', tarefaDaMaquina: { tarefa, paraQuem } } });

  describe('os avisos da saúde e segurança, no WhatsApp', () => {
    let c: Awaited<ReturnType<typeof banco.lojasDoDesenho>>;
    beforeEach(async () => {
      c = await banco.lojasDoDesenho();
      await mister.ligar(c.gerente, 'gerente');
      await mister.ligar(c.presidente, 'presidente');
      await banco.novo('modulo_ativacao', { tenant_id: T, modulo: 'mister', ativo: true });
      await banco.novo('sst_clinica', { unidade_id: banco.centro.id, tenant_id: T, nome: 'Clínica da Praça', telefone: '5521900000005' });
      await q(`insert into sst_ajuste (tenant_id, lembrar, avisar) values ($1, true, '45_15_3') on conflict (tenant_id) do update set lembrar = true, avisar = '45_15_3'`, [T]);
    });
    /** O aviso que chegou a esta pessoa com este começo. */
    const oAviso = (l: Dita[], para: string, comeco: string): Dita => {
      const d = l.find((x) => x.para === para && x.texto.includes(comeco));
      if (!d) throw new Error(`não saiu "${comeco}" para ${para}: ${l.map((x) => `${x.para}: ${x.texto.split('\n')[0]}`).join(' | ')}`);
      return d;
    };

    it('o moedor usado sem o treino: "Passar a tarefa" mostra o nome, e a tarefa só troca de pessoa no segundo toque', async () => {
      await noTurno(c.gente.ana, banco.centro, '10:00', '18:00');
      const { id } = await nova(banco.centro, MOER, c.gente.teo);
      const aviso = oAviso(await mister.volta(as(HOJE, '09:05')), 'gerente', 'Téo usou o moedor no domingo, 21/02, sem o treino.');
      expect(aviso.texto).toContain('Ana está no turno e pode ficar com ela.');
      expect(titulos(aviso)).toEqual(['Passar a tarefa', 'Anotar o treino', 'Me lembra amanhã']);

      const [pergunta] = await mister.toca(c.gerente, aviso, 'Passar a tarefa');
      expect(pergunta.texto.split('\n').filter(Boolean)).toEqual([
        'Passar a tarefa da máquina.', `Tarefa: "${MOER}", de hoje`, 'Loja: Loja Centro', 'Está sem dono', 'Vai para: Ana', 'Ana tem o treino do moedor e está no turno', 'Passo assim? A pergunta vale por 10 minutos.',
      ]);
      expect((await gravada(id)).dono).toBeNull();
      expect(ditas(await mister.toca(c.gerente, pergunta, 'Passar'))).toEqual(['Passando agora…', expect.stringMatching(/^✅ Feito às \d\d:\d\d\. Passei "Moer a carne no moedor" para Ana\.$/)]);
      expect(await gravada(id)).toMatchObject({ dono: c.gente.ana, estado: 'pendente' });
      expect(ditas(await mister.toca(c.gerente, pergunta, 'Passar'))).toEqual(['Essa pergunta já foi respondida.']);

      const [ondeAnotar] = await mister.toca(c.gerente, aviso, 'Anotar o treino');
      expect([ondeAnotar.texto, ondeAnotar.link!.url.split('/saude-trabalho')[1]]).toEqual(['Está em Pessoas › Saúde e segurança.', `?pessoa=${c.gente.teo}`]);
      expect(ditas(await mister.toca(c.gerente, aviso, 'Me lembra amanhã'))).toEqual(['Certo. Volto a falar disso amanhã, às 09:30, se ainda estiver assim.']);
    });

    it('"passa pra ana", escrito: a mesma pergunta; para quem não tem o treino, o motivo e quem pode, e nada muda', async () => {
      await noTurno(c.gente.ana, banco.centro, '10:00', '18:00');
      const { id } = await nova(banco.centro, MOER, null);
      const r = await mister.escreve(c.gerente, 'passa a tarefa do moedor pro teo', passar(MOER, 'Téo'), diz('O Téo não tem o treino. A Ana tem.'));
      expect([r.length, mister.oQueAIaLeu().erro]).toEqual([1, 'Essa pessoa não tem o treino dessa máquina. Quem tem o treino do moedor e está no turno: Ana.']);
      const [, pergunta] = await mister.escreve(c.gerente, 'passa pra ana', passar(MOER, 'Ana'), diz('Confira logo abaixo.'));
      expect([titulos(pergunta), (await gravada(id)).dono]).toEqual([['Passar', 'Agora não'], null]);
      await mister.toca(c.gerente, pergunta, 'Passar');
      expect((await gravada(id)).dono).toBe(c.gente.ana);
    });

    it('"Pedir o horário": a mensagem inteira para conferir, e só o "enviar 1" abre o WhatsApp da clínica; de novo, a mesma, sem outro pedido', async () => {
      const saiu = await mister.volta(as(HOJE, '09:05'));
      const aviso = oAviso(saiu, 'gerente', 'Dora e Nilo: o exame vence na quarta, 10/03.');
      const [mensagem] = await mister.toca(c.gerente, aviso, 'Pedir o horário');
      for (const parte of ['*Exame na clínica: mensagem 1*', 'Vai para Clínica da Praça, pelo WhatsApp:', 'Dora, auxiliar de limpeza: exame de rotina\nNilo, entregador, de moto: exame de rotina', 'Para mandar, digite *enviar 1*.'])
        expect(mensagem.texto).toContain(parte);
      expect([titulos(mensagem), await marcadas()]).toEqual([[], []]);

      const [pronta] = await mister.escreve(c.gerente, 'Enviar 1');
      expect([mister.fez, pronta.texto, pronta.link!.titulo]).toEqual(['enviar_digitado', 'Mensagem 1 pronta. Falta você apertar enviar no WhatsApp.', 'Abrir o WhatsApp']);
      expect(pronta.link!.url).toMatch(/^https:\/\/wa\.me\/5521900000005\?text=/);
      expect(decodeURIComponent(pronta.link!.url)).toContain('Queremos marcar:\n\nDora, auxiliar de limpeza');
      expect(await mister.escreve(c.gerente, 'enviar 1')).toEqual([pronta]);
      expect(await marcadas()).toEqual([{ numero: 1, clinica: 'Clínica da Praça', onde: 'whatsapp', por: 'Gil Gerente' }]);

      // O exame que tem de sair antes de a pessoa voltar não se deixa para amanhã, e a loja sem a clínica no cadastro diz onde pôr.
      const doCaique = oAviso(saiu, 'presidente', 'Caíque: o exame é antes de quinta, 25/02.');
      expect(titulos(doCaique)).toEqual(['Pedir o horário', 'Abrir no Regem']);
      const [semClinica] = await mister.toca(c.presidente, doCaique, 'Pedir o horário');
      expect([semClinica.texto.includes('Clínica da Praça'), semClinica.texto.includes('digite *enviar')]).toEqual([false, false]);
      expect(await marcadas()).toHaveLength(1);
      // Nenhuma IA leu nada disto: do aviso ao "enviar", é o Regem.
      expect(mister.pedidos).toEqual([]);
    });

    it('"marca o exame do nilo", escrito: a IA prepara, a frase digitada na tela também vale, e o que mudou no meio se mostra de novo', async () => {
      const r = await mister.escreve(c.gerente, 'marca o exame do nilo e da dora', doExame(['Nilo', 'Dora']), diz('A mensagem à clínica chega logo abaixo.'));
      expect(ditas(r)).toEqual(['A mensagem à clínica chega logo abaixo.', expect.stringContaining('Para mandar, digite *enviar 1*.')]);
      expect(mister.oQueAIaLeu()).toMatchObject({ mostrada: true, numero: 1, clinica: 'Clínica da Praça', exameDe: ['Nilo', 'Dora'] });
      // Trocaram o telefone da clínica: a frase valia para a mensagem que ela viu.
      await q(`update sst_clinica set telefone = '5521900000006' where tenant_id = $1`, [T]);
      const [deNovo] = await mister.escreve(c.gerente, 'enviar 1');
      expect([deNovo.link, deNovo.texto.includes('*Exame na clínica: mensagem 1*'), await marcadas()]).toEqual([undefined, true, []]);
      expect(await mister.naTela(c.gerente, 'enviar 1')).toEqual(['Mensagem 1 pronta. Falta você apertar enviar no WhatsApp.']);
      expect(await marcadas()).toEqual([{ numero: 1, clinica: 'Clínica da Praça', onde: 'whatsapp', por: 'Gil Gerente' }]);
      // O que não é comando segue como pergunta, e a frase de quem não viu mensagem nenhuma não manda nada.
      expect(await mister.naTela(c.gerente, 'bom dia')).toBeNull();
      expect(await mister.naTela(c.presidente, 'enviar 1')).toBeNull();
      expect(await marcadas()).toHaveLength(1);
    });

    it('o programa de riscos: "Ver o texto" manda o texto sozinho, para copiar, e o Mister diz que não manda pela pessoa', async () => {
      const aviso = oAviso(await mister.volta(as(HOJE, '09:05')), 'gerente', 'o programa de riscos precisa ser revisto.');
      expect(titulos(aviso)).toEqual(['Ver o texto', 'Abrir no Regem', 'Me lembra amanhã']);
      const [antes, texto] = await mister.toca(c.gerente, aviso, 'Ver o texto');
      expect(antes.texto).toBe('Confira e mande a quem fez o programa de riscos. Eu não mando por você:');
      expect(texto.texto).toMatch(/^Olá\. Aqui é da Loja Centro\.\n\nO programa de riscos é de 14\/04\/2025 e precisa ser revisto:\n- Aparelho novo: Fritadeira nova/);
      const [onde] = await mister.toca(c.gerente, aviso, 'Abrir no Regem');
      expect([onde.texto, onde.link!.url]).toEqual(['Está em Pessoas › Saúde e segurança, na parte Loja.', expect.stringMatching(DA_TELA)]);
    });

    it('o prazo do acidente: o presidente sabe na hora, sem o nome nem o que houve; o botão leva à tela, com o PIN lá, e o número anotado fecha calado', async () => {
      await q('update sst_ajuste set lembrar = false where tenant_id = $1', [T]);
      jest.setSystemTime(NA_NOITE);
      await abreAFicha(mister, c.gerente);
      const na = await mister.volta(as('2027-02-22', '22:33'));
      // Quem abriu não lê de volta o que acabou de escrever.
      expect(na.map((d) => [d.para, titulos(d)])).toEqual([['presidente', ['Ver e mandar']]]);
      expect(na[0].texto).toMatch(/alguém se machucou hoje: comunicar até amanhã, terça, 23\/02\.\n\nSe a pessoa precisar de ajuda agora, ligue 192\./);
      expect(await mister.volta(as('2027-02-22', '22:40'))).toEqual([]);
      const cobrou = await mister.volta(as(HOJE, '09:01'));
      expect(cobrou.map((d) => d.para).sort()).toEqual(['gerente', 'presidente']);
      for (const d of [...na, ...cobrou]) expect(d.texto).not.toMatch(/bia|téo|fritadeira|queim|upa/i);

      const [abrir] = await mister.toca(c.presidente, na[0], 'Ver e mandar');
      const [{ id }] = await q('select id::text as id from sst_acidente where tenant_id = $1', [T]);
      expect(abrir.texto).toBe('Está em Pessoas › Saúde e segurança, na parte Acidentes. O texto ao contador leva dado de uma pessoa, e por isso sai de lá, com o seu PIN.');
      expect(abrir.link!.url).toMatch(new RegExp(`\\?parte=acidentes&caso=${id}$`));

      const { versao } = await servicosDoAcidente(banco).acidentes().ver(c.presidente, null, id);
      await servicosDoAcidente(banco).contador().numero(c.presidente, null, id, { numero: NUMERO_DO_DESENHO, dia: HOJE, versao });
      expect(await mister.volta(as(HOJE, '17:01'))).toEqual([]);
      expect(await q('select situacao from mister_aviso where tenant_id = $1', [T])).toEqual([{ situacao: 'resolvido' }]);
    });
  });
}

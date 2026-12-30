import { casoNaLista, casoNaTela, oAcidentePede, type CasoNaTela, type LinhaNoCaso, type QuemOlha } from './acidente-na-tela';
import type { OCaso } from './acidentes.leitura';
import { em, FUSO, NADA, oCaso, papel, type Muda } from './caso-do-desenho.teste-spec';
import { quandoPergunto, type Caso } from './contas-do-acidente';
import { EQUIPE_DO_DESENHO, HOJE_DO_DESENHO, lida } from './equipe-do-desenho.teste-spec';
import type { LojaLida } from './loja.leitura';
import { CASO_DO_DESENHO, NUMERO_DO_DESENHO, PROGRAMAS } from './loja-do-desenho.teste-spec';
import { comArtigo, pecaDaParte } from './peca-do-corpo';
import { DE_FABRICA } from './regras-da-saude';
import { falaDeSaude } from './so-datas';

// OS QUATRO MOMENTOS DO CASO DO DESENHO (`renderAc`, no script de `mockups/regem-saude-e-seguranca.html`): na hora, no dia seguinte, depois
// de mandar e depois do número. As mesmas linhas, na mesma ordem.

const DIA = CASO_DO_DESENHO.dia;
const HOJE = HOJE_DO_DESENHO;
const loja = (muda: Partial<LojaLida> = {}): LojaLida =>
  ({
    programa: { ...PROGRAMAS.centro, id: 'pg' }, pessoas: EQUIPE_DO_DESENHO.filter((p) => p.loja === 'centro').map((p) => lida(p)), acoes: [],
    conta: { mudou: [{ dia: '2027-02-18', tipo: 'aparelho', texto: 'aparelho novo: Fritadeira' }, { dia: DIA, tipo: 'acidente', texto: 'houve um acidente' }] }, ...muda,
  }) as unknown as LojaLida;

const olha = (agora: Date, muda: Partial<QuemOlha> = {}): QuemOlha => ({ presidente: true, grava: true, agora, ...muda });
const DE_MANHA = olha(em(HOJE, '10:30'));
const botoes = (l: LinhaNoCaso): string[] => l.botoes.map((b) => `${b.destaque ? '*' : ''}${b.rotulo}`);
const fazer = (t: CasoNaTela) => t.fazer.map((l) => [l.titulo, l.texto, ...botoes(l)]);
const ficha = (t: CasoNaTela) => t.ficha.dados.map((d) => [d.rotulo, d.valor, ...(d.sub ? [d.sub] : [])]);
const linhaDe = (t: CasoNaTela, chave: string) => t.fazer.find((l) => l.chave === chave);

describe('no alto da Equipe', () => {
  const pede = (muda: Muda): string[] => (({ titulo, texto }) => [titulo, texto])(oAcidentePede(oCaso(muda).x));
  it('até quando comunicar, ou o número que falta; e nada sobre o que a pessoa teve', () => {
    expect(oAcidentePede(oCaso().x)).toEqual({
      chave: 'acidente:a1', titulo: 'Bia se machucou ontem', texto: 'Comunicar até terça, 23/02, que é hoje', fazer: 'acidente', pessoas: [], loja: 'centro', caso: 'a1',
    });
    expect(pede({ hoje: DIA })).toEqual(['Bia se machucou hoje', 'Comunicar até terça, 23/02']);
    expect(pede({ hoje: '2027-02-25' })).toEqual(['Bia se machucou na segunda, 22/02', 'O prazo para comunicar passou na terça, 23/02. Comunique hoje']);
    expect(pede({ papeis: [papel()] })).toEqual(['Falta o número da comunicação de Bia', 'O contador já recebeu. Só acaba com o número']);
    expect(pede({ papeis: [papel()], hoje: '2027-02-24' })).toEqual(['Falta o número da comunicação de Bia', 'O prazo passou na terça, 23/02. Cobre o contador']);
  });
});

describe('os quatro momentos do desenho', () => {
  it('na hora: o 192 primeiro, três perguntas, a foto e a máquina, que ele não desliga', () => {
    const t = casoNaTela(oCaso({ hoje: DIA, caso: { ...NADA, hora: null }, resto: { fotos: [] } }), olha(em(DIA, '21:55')));
    expect(t.momento).toBe('ficha');
    expect(t.faixa).toEqual({ tom: 'crit', titulo: 'A pessoa precisa de ajuda agora? Ligue 192', texto: 'A ficha pode esperar. O prazo para comunicar vai até terça, 23/02.' });
    expect(fazer(t)).toEqual([
      ['Cuidar da pessoa', 'Eu não dou orientação médica'], ['Responder três perguntas', 'A hora, o que a pessoa fazia e quem viu', '*Responder'], ['Uma foto do lugar', 'Sem a pessoa na foto', 'Mandar'],
      ['Parar a máquina?', 'Quem decide é quem está na loja. Eu não desligo máquina'],
    ]);
    expect(t.prazos.linhas.map((l) => [l.titulo, l.selo?.texto ?? '', ...botoes(l)])).toEqual([
      ['Comunicar', 'É amanhã'], ['A loja paga os dias parados', 'Não sei ainda', 'Anotar no ponto'], ['Exame da volta', ''], ['Um ano de emprego garantido', ''],
    ]);
    // Com a hora já dita, o que falta é o do desenho.
    expect(ficha(casoNaTela(oCaso({ hoje: DIA, caso: NADA }), olha(em(DIA, '21:55')))).slice(0, 3)).toEqual([
      ['Quem', 'Bia', 'Auxiliar de cozinha'], ['Quando', 'Segunda, 22/02, às 21:40'], ['O que falta', 'Onde foi, o que a pessoa fazia e quem viu'],
    ]);
  });

  it('no dia seguinte: o prazo é hoje, está tudo escrito, e só falta saber da luva', () => {
    const t = casoNaTela(oCaso(), DE_MANHA);
    expect([t.momento, t.sub]).toEqual(['comunicar', 'Auxiliar de cozinha · Loja Centro']);
    expect(t.faixa).toEqual({ tom: 'warn', titulo: 'Comunicar até hoje, terça, 23/02', texto: 'Mesmo que a pessoa não fique fora. Está tudo escrito para o contador.' });
    expect(fazer(t)).toEqual([
      ['Mandar ao contador', 'Ele envia a comunicação. Sai com o seu PIN', '*Ver e mandar'], ['Estava com a luva térmica?', 'É a única resposta que falta. Não é para achar culpado', 'Responder'],
      ['O papel do médico', 'Peça à pessoa que mande direto ao contador', 'Ver o recado'],
    ]);
    expect(ficha(t)).toEqual([
      ['Quem', 'Bia', 'Auxiliar de cozinha'], ['Quando', 'Segunda, 22/02, às 21:40'], ['Já tinha trabalhado', '4h38', 'Pelo ponto: entrou às 16:02, com 1 hora de intervalo'],
      ['Onde', 'Cozinha, na fritadeira nova'], ['O que fazia', 'Tirava o cesto do óleo'], ['Parte do corpo', 'Mão direita'], ['Quem viu', 'Téo'], ['Foi atendida', 'Sim, na UPA, às 22:25'],
      ['Luva térmica', 'Entregue em 04/11/2026', 'Falta saber se estava usando'], ['Foto do lugar', '1 foto'],
    ]);
    expect(t.dialogos.mandar).toMatchObject({ titulo: 'Acidente de trabalho para comunicar até 23/02/2027', pessoas: [{ id: 'c1', nome: 'Célia Contadora' }], impede: null });
    expect(t.dialogos.mandar!.texto).toContain('Pessoa: Bia, auxiliar de cozinha, Loja Centro\nQuando: segunda, 22/02, às 21:40\nJá tinha trabalhado: 4h38');
    expect(t.dialogos.equipamento).toEqual({
      titulo: 'Estava com a luva térmica?', dica: 'Serve para mudar o que falhou. Não vai para o mural nem para o ranking.',
      opcoes: [
        { valor: 'estava', titulo: 'Estava com a luva térmica', sub: '' }, { valor: 'sem', titulo: 'Estava sem', sub: 'Não estava à mão, ou atrapalhava?' },
        { valor: 'nao_sei', titulo: 'Não sei', sub: 'A pergunta continua na ficha' },
      ],
    });
    // Antes do número não há cópia nenhuma para mandar.
    expect(Object.keys(t.dialogos.recados)).toEqual(['papel']);
    expect(t.dialogos.recados.papel!.texto).toBe('Bia, melhoras. Mande a foto do papel do médico direto para o contador, neste número: (11) 5555-0100.\n\nNão precisa mandar para a loja.');
  });

  it('mandado às 10:20: o número é o que falta, e às 15:00 ele pergunta', () => {
    const t = casoNaTela(oCaso({ papeis: [papel()] }), DE_MANHA);
    expect(t.momento).toBe('com_contador');
    expect(t.faixa).toEqual({ tom: 'ok', titulo: 'Mandado ao contador às 10:20', texto: 'Só acaba quando o número da comunicação voltar. Pergunto a ele às 15:00.' });
    expect(fazer(t)).toEqual([
      ['Guardar o número da comunicação', 'O contador manda', '*Anotar'], ['As cópias', 'Uma para a pessoa e uma para o sindicato, depois do número'],
      ['Estava com a luva térmica?', 'Ainda falta responder', 'Responder'],
    ]);
    expect(t.papeis).toEqual([
      { chave: 'p1', titulo: 'Para Célia Contadora', texto: 'Chegou às 10:20', selo: { tom: 'info', texto: 'Chegou' }, botoes: [{ fazer: 'ver_papel', rotulo: 'Ver a cópia', alvo: 'p1', destaque: false }] },
    ]);
    // Depois das 15:00 a hora já passou, e a frase não a promete.
    expect(casoNaTela(oCaso({ papeis: [papel()] }), olha(em(HOJE, '15:01'))).faixa.texto).toBe('Só acaba quando o número da comunicação voltar.');
  });

  it('depois do número: por que aconteceu, o programa, o treino da cozinha e as duas cópias', () => {
    const t = casoNaTela(
      oCaso({ hoje: '2027-03-04', fora: { primeiroDia: HOJE, dias: 5 }, papeis: [papel()], caso: { numero: NUMERO_DO_DESENHO, numeroEm: HOJE, equipamento: 'estava' }, resto: { loja: loja() } }),
      olha(em('2027-03-04', '09:00')),
    );
    expect(t.momento).toBe('comunicado');
    expect(t.faixa).toEqual({ tom: 'ok', titulo: 'Comunicado em terça, 23/02', texto: 'Número 2027.0223.0091. A pessoa voltou no domingo, 28/02.' });
    expect(fazer(t)).toEqual([
      ['Entender por que aconteceu', 'A norma pede por escrito', '*Escrever'], ['Avisar quem fez o programa de riscos', 'Depois de um acidente, ele é revisto', 'Ver o texto'],
      // O desenho diz "6 pessoas"; a cozinha dele tem cinco, e a conta sai do cadastro.
      ['Treinar a cozinha no aparelho novo', '5 pessoas. Fritadeira', 'Marcar'], ['As cópias', 'Uma para a pessoa e uma para o sindicato', 'Para a pessoa', 'Para o sindicato'],
    ]);
    expect(t.prazos.linhas.map((l) => l.selo?.texto)).toEqual(['Comunicado', 'Foram 5 dias', 'Não precisou', 'Não foi o caso']);
    expect(ficha(t).slice(-4)).toEqual([
      ['Luva térmica', 'Entregue em 04/11/2026', 'Estava usando'], ['Foto do lugar', '1 foto'], ['Ficou fora', '5 dias, desde terça, 23/02', 'Pelo que está no ponto'],
      ['Número da comunicação', NUMERO_DO_DESENHO, 'Saiu na terça, 23/02. Anotado por Paula'],
    ]);
    expect(t.dialogos.mandar).toBeNull();
    expect(t.dialogos.recados.programa!.texto).toContain('- Aparelho novo: Fritadeira, na quinta, 18/02\n- Houve um acidente, na segunda, 22/02');
    expect(t.dialogos.causa).toMatchObject({ de: '2027-03-04', ate: '2029-03-04' });
    expect(t.dialogos.causa!.pessoas.map((p) => p.nome)).toContain('Marina');
  });
});

describe('o que muda em cada caso', () => {
  it('com o prazo hoje e as perguntas sem resposta, dá para mandar assim mesmo', () => {
    const t = casoNaTela(oCaso({ caso: { viu: null, onde: null } }), DE_MANHA);
    expect(fazer(t).slice(1)).toEqual([
      ['Responder duas perguntas', 'Onde foi e quem viu', '*Responder'], ['Parar a máquina?', 'Quem decide é quem está na loja. Eu não desligo máquina'],
      ['Mandar ao contador assim mesmo', 'O prazo é hoje. O que falta vai como "não sei"', 'Ver e mandar'],
    ]);
    expect(linhaDe(casoNaTela(oCaso({ hoje: '2027-02-24', caso: { viu: null } }), olha(em('2027-02-24', '09:00'))), 'mandar')!.texto).toBe('O prazo passou. O que falta vai como "não sei"');
  });

  it('sem quem receba no escritório: o motivo, o texto para copiar e o número que volta por fora', () => {
    const quemRecebe = { pessoas: [], impede: { code: 'SEM_QUEM_RECEBA', frase: 'Ninguém do escritório tem o contato conferido.' } };
    const t = casoNaTela(oCaso({ resto: { quemRecebe } }), DE_MANHA);
    expect(fazer(t)[0]).toEqual(['Mandar ao contador', 'Ninguém do escritório tem o contato conferido.', '*Ver o texto']);
    expect(fazer(t).slice(-1)[0]).toEqual(['Guardar o número da comunicação', 'O contador manda', 'Anotar']);
    expect(t.dialogos.mandar!.impede).toEqual({ frase: quemRecebe.impede.frase, onde: { texto: 'Financeiro › Pacote do contador › Ajustes', rota: '/financeiro?pacote=ajustes' } });
    // Quem não abre o Financeiro não recebe o caminho dele, e com o pacote desligado não há o que abrir.
    expect(casoNaTela(oCaso({ resto: { quemRecebe } }), olha(DE_MANHA.agora, { presidente: false })).dialogos.mandar!.impede!.onde).toBeNull();
    const desligado = { pessoas: [], impede: { code: 'PACOTE_INDISPONIVEL', frase: 'x' } };
    expect(casoNaTela(oCaso({ resto: { quemRecebe: desligado } }), DE_MANHA).dialogos.mandar!.impede!.onde).toBeNull();
  });

  it('o envio que não saiu não vira "mandado": a frase diz o porquê, e dá para mandar de novo', () => {
    const naoSaiu = papel({ situacao: 'nao_saiu', frase: 'O e-mail voltou. Confira o endereço.', mandadoEm: null });
    const t = casoNaTela(oCaso({ papeis: [naoSaiu] }), DE_MANHA);
    expect(t.momento).toBe('comunicar');
    expect(t.fazer[0]).toMatchObject({ texto: 'O e-mail voltou. Confira o endereço.', selo: { tom: 'crit', texto: 'Não saiu' } });
    expect(botoes(t.fazer[0])).toEqual(['*Mandar de novo']);
    const saindo = casoNaTela(oCaso({ papeis: [papel({ situacao: 'saindo', frase: 'O e-mail ainda não saiu. O Regem tenta de novo sozinho.', mandadoEm: null })] }), DE_MANHA);
    expect(saindo.fazer[0]).toMatchObject({ texto: 'Para Célia Contadora: o e-mail ainda não saiu. O Regem tenta de novo sozinho', selo: { texto: 'Saindo' } });
    // O papel que outro substituiu não conta como o de agora.
    expect(casoNaTela(oCaso({ papeis: [papel({ id: 'p2', situacao: 'saindo', mandadoEm: null }), papel({ situacao: 'nao_saiu', mandadoEm: null, parado: 'outro' })] }), DE_MANHA).fazer[0].selo!.texto).toBe('Saindo');
  });

  it('a ficha que mudou depois de ir, o link que não abre mais e a correção que não chegou', () => {
    const mudou = casoNaTela(oCaso({ papeis: [papel()], lido: { mudouEm: em(HOJE, '11:00') } }), DE_MANHA);
    expect(linhaDe(mudou, 'de_novo')).toMatchObject({ titulo: 'Mandar a ficha corrigida', texto: 'Ela mudou depois que foi ao contador' });
    const pediu = casoNaTela(oCaso({ papeis: [papel({ vale: false, pediuOutroEm: em(HOJE, '12:00').toISOString() })] }), DE_MANHA);
    expect(linhaDe(pediu, 'de_novo')).toMatchObject({ titulo: 'Célia Contadora pediu outro link', texto: 'O de antes não abre mais' });
    const naoChegou = casoNaTela(oCaso({ papeis: [papel({ id: 'p2', em: em(HOJE, '12:00').toISOString(), situacao: 'nao_saiu', frase: 'O e-mail voltou.', mandadoEm: null }), papel({ parado: 'outro' })] }), DE_MANHA);
    expect(naoChegou.momento).toBe('com_contador');
    expect(linhaDe(naoChegou, 'de_novo')).toMatchObject({ titulo: 'A ficha corrigida ainda não chegou', texto: 'O e-mail voltou.' });
    expect(linhaDe(casoNaTela(oCaso({ papeis: [papel()] }), DE_MANHA), 'de_novo')).toBeUndefined();
  });

  it('os dias parados saem do ponto: sem nenhum, a tela leva até lá; com um, a pessoa diz se é dele', () => {
    const [, dias] = casoNaTela(oCaso({ resto: { afastamentos: [{ id: 'af1', primeiroDia: HOJE, dias: 5 }] } }), DE_MANHA).prazos.linhas;
    expect([dias.selo!.texto, ...botoes(dias)]).toEqual(['Não sei ainda', 'Dizer quais']);
    const t = casoNaTela(oCaso({ fora: { primeiroDia: HOJE, dias: 5 }, resto: { afastamentos: [{ id: 'af1', primeiroDia: HOJE, dias: 5 }] } }), DE_MANHA);
    expect([t.prazos.linhas[1].selo!.texto, ...botoes(t.prazos.linhas[1])]).toEqual(['São 5 dias', 'Mudar']);
    expect(t.dialogos.afastamento).toEqual([{ id: 'af1', texto: '5 dias, desde terça, 23/02' }]);
    expect(t.respostas.afastamento).toBe('af1');
  });

  it('sem batida, a ficha diz que não sabe, com o porquê, e nunca zero', () => {
    const t = casoNaTela(oCaso({ resto: { horas: { sabe: false, porque: 'sem_batida' } } }), DE_MANHA);
    expect(ficha(t)[2]).toEqual(['Já tinha trabalhado', 'Não sei', 'O ponto não tem batida dessa pessoa nesse turno']);
    expect(t.dialogos.mandar!.texto).toContain('Já tinha trabalhado: não sei');
  });

  it('o treino da cozinha some quando a loja já marcou um; e sem o programa anotado, a linha pede ele', () => {
    const fechado = (l: LojaLida) => casoNaTela(oCaso({ hoje: '2027-03-04', papeis: [papel()], caso: { numero: NUMERO_DO_DESENHO, numeroEm: HOJE, equipamento: 'sem' }, resto: { loja: l } }), olha(em('2027-03-04', '09:00')));
    const acao = { id: 'x', oQue: 'Treinar todos na fritadeira', quem: 'Marina', ate: '2027-03-20', feitaEm: null, em: em(HOJE, '18:00') };
    expect(linhaDe(fechado(loja()), 'treinar')!.botoes[0]).toMatchObject({ fazer: 'acao_nova', alvo: 'Treinar a cozinha: Fritadeira' });
    expect(linhaDe(fechado(loja({ acoes: [acao] as unknown as LojaLida['acoes'] })), 'treinar')).toBeUndefined();
    // O treino marcado antes do acidente não conta.
    expect(linhaDe(fechado(loja({ acoes: [{ ...acao, em: em('2027-02-01', '10:00') }] as unknown as LojaLida['acoes'] })), 'treinar')).toBeDefined();
    expect(linhaDe(fechado(loja({ programa: null })), 'programa')).toMatchObject({ titulo: 'O programa de riscos', botoes: [{ fazer: 'abrir_loja' }] });
    // O que falhou, depois de escrito, não é mais pedido, e dá para mudar.
    const escrito = casoNaTela(
      oCaso({ hoje: '2027-03-04', papeis: [papel()], caso: { numero: NUMERO_DO_DESENHO, numeroEm: HOJE, oQueFalhou: 'O cesto prende na borda' }, resto: { loja: loja(), acoes: [{ id: 'x', oQue: 'Trocar o cesto', quem: 'Marina', ate: '2027-03-01', feitaEm: null }] } }),
      olha(em('2027-03-04', '09:00')),
    );
    expect(linhaDe(escrito, 'causa')).toBeUndefined();
    expect(escrito.ficha.botoes.map((b) => b.rotulo)).toContain('Mudar o que falhou');
    expect(escrito.acoes).toMatchObject({ conta: '0 de 1 feita.', linhas: [{ titulo: 'Trocar o cesto', texto: 'Marina. Até segunda, 01/03', selo: { tom: 'crit', texto: 'Atrasada' } }] });
  });

  it('quem só lê abre o texto e a cópia, e não grava nada; o aberto por engano não tem o que fazer', () => {
    const t = casoNaTela(oCaso({ papeis: [papel()] }), olha(DE_MANHA.agora, { grava: false }));
    expect(t.podeGravar).toBe(false);
    expect([...t.fazer, ...t.prazos.linhas].flatMap((l) => l.botoes).map((b) => b.fazer)).toEqual(['abrir_ponto']);
    expect(t.ficha.botoes).toEqual([]);
    const desfeito = casoNaTela(oCaso({ lido: { desfeito: { em: em(HOJE, '09:00'), por: 'Paula' } } }), DE_MANHA);
    expect(desfeito.faixa).toEqual({ tom: 'warn', titulo: 'Este caso foi aberto por engano', texto: 'Paula tirou da lista em 23/02/2027. Só você vê.' });
    expect([desfeito.fazer, desfeito.ficha.botoes, desfeito.prazos.linhas.flatMap((l) => l.botoes)]).toEqual([[], [], []]);
  });

  it('a lista: o selo do prazo, a frase e quantas respostas faltam', () => {
    const naLista = (m: Muda) => {
      const { quando, situacao, selo, frase } = casoNaLista(oCaso(m).x);
      return [quando, situacao, selo.texto, frase];
    };
    expect(naLista({ caso: { ...NADA, hora: null } })).toEqual(['Segunda, 22/02', 'comunicar', 'É hoje', 'Comunicar até terça, 23/02. Faltam 3 respostas']);
    expect(naLista({ caso: { viu: null } })[3]).toBe('Comunicar até terça, 23/02. Falta 1 resposta');
    expect(naLista({})).toEqual(['Segunda, 22/02, às 21:40', 'comunicar', 'É hoje', 'Comunicar até terça, 23/02']);
    expect(naLista({ papeis: [papel()] })).toEqual(['Segunda, 22/02, às 21:40', 'com_contador', 'Com o contador', 'Falta o número da comunicação']);
    expect(naLista({ caso: { numero: NUMERO_DO_DESENHO, numeroEm: HOJE } }).slice(1)).toEqual(['comunicado', 'Comunicado', 'Comunicado em terça, 23/02']);
    expect(naLista({ lido: { desfeito: { em: em(HOJE, '09:00'), por: null } } }).slice(1)).toEqual(['desfeito', 'Aberto por engano', 'Saiu da lista em 23/02/2027']);
  });

  it('às 15:00 de que dia ele pergunta: o do prazo, ou o dia útil depois da entrega', () => {
    const pergunta = (chegou: Date, comunicar = HOJE, cidade: string[] = []) => quandoPergunto(chegou, comunicar, cidade, FUSO).dia;
    expect(pergunta(em(HOJE, '10:20'))).toBe('2027-02-23');
    expect(pergunta(em(HOJE, '15:00'))).toBe('2027-02-24');
    expect(pergunta(em(HOJE, '10:20'), '2027-02-24')).toBe('2027-02-24');
    // Depois do prazo, no sábado à noite: o domingo não conta. E o feriado da cidade também não.
    expect(pergunta(em('2027-02-27', '20:00'))).toBe('2027-03-01');
    expect(pergunta(em(HOJE, '16:00'), HOJE, ['2027-02-24'])).toBe('2027-02-25');
    expect(quandoPergunto(em(HOJE, '10:20'), HOJE, [], 'America/Manaus').em.toISOString()).toBe('2027-02-23T19:00:00.000Z');
    const t = (agora: Date) => casoNaTela(oCaso({ papeis: [papel({ mandadoEm: em(HOJE, '16:10').toISOString() })] }), olha(agora)).faixa.texto;
    expect(t(em(HOJE, '16:30'))).toBe('Só acaba quando o número da comunicação voltar. Pergunto a ele amanhã, às 15:00.');
  });
});

describe('a peça que protege aquela parte do corpo', () => {
  const cozinha = DE_FABRICA.cozinha.equipamento;
  it('a que a pessoa recebeu; sem entrega, a que a loja pede; e nenhuma, quando nenhuma protege ali', () => {
    expect(pecaDaParte('mao_direita', [{ peca: 'Luva térmica', dia: '2026-11-04' }], cozinha)).toEqual({ nome: 'Luva térmica', comArtigo: 'a luva térmica', entregueEm: '2026-11-04' });
    expect(pecaDaParte('mao_direita', [], cozinha)).toEqual({ nome: 'Luva térmica', comArtigo: 'a luva térmica', entregueEm: null });
    expect(pecaDaParte('pe_esquerdo', [], cozinha)).toMatchObject({ nome: 'Bota antiderrapante' });
    expect([pecaDaParte('olho', [], cozinha), pecaDaParte(null, [], cozinha)]).toEqual([null, null]);
  });
  it('com duas luvas, a que o grupo pede vem primeiro, mesmo que a outra tenha sido entregue antes', () => {
    const duas = [{ peca: 'Luva de aço', dia: '2027-01-10' }, { peca: 'Luva térmica', dia: '2026-11-04' }];
    expect(pecaDaParte('mao_direita', duas, cozinha)!.nome).toBe('Luva térmica');
    expect(pecaDaParte('mao_direita', duas, [])!.nome).toBe('Luva de aço');
  });
  it('o artigo combina com a peça', () => {
    expect(['Luva térmica', 'Avental', 'Óculos de proteção', 'Bota antiderrapante', 'Capacete'].map(comArtigo)).toEqual(['a luva térmica', 'o avental', 'os óculos de proteção', 'a bota antiderrapante', 'o capacete']);
  });
});

it('nenhum momento fala da saúde da pessoa nem de culpado, e "comunicado" só com o número', () => {
  const fechado = { numero: NUMERO_DO_DESENHO, numeroEm: HOJE };
  const semNumero = [
    casoNaTela(oCaso({ hoje: DIA, caso: { ...NADA, hora: null }, resto: { fotos: [], peca: null } }), olha(em(DIA, '21:55'))), casoNaTela(oCaso(), DE_MANHA), casoNaTela(oCaso({ papeis: [papel()] }), DE_MANHA),
    casoNaTela(oCaso({ hoje: '2027-03-10', papeis: [papel()] }), olha(em('2027-03-10', '09:00'))),
  ];
  const todos = [...semNumero, casoNaTela(oCaso({ hoje: '2027-03-04', papeis: [papel()], caso: fechado, resto: { loja: loja() } }), olha(em('2027-03-04', '09:00')))];
  const textos = (t: unknown): string[] => (typeof t === 'string' ? [t] : t && typeof t === 'object' ? Object.values(t).flatMap(textos) : []);
  for (const t of todos) for (const x of textos(t)) expect([x, falaDeSaude(x)]).toEqual([x, null]);
  for (const t of semNumero) expect(JSON.stringify([t.faixa, t.fazer, t.prazos, t.papeis])).not.toMatch(/comunicado/i);
  // Sem travessão, em nenhum texto que a pessoa lê.
  for (const t of todos) expect(textos({ ...t, prazos: { ...t.prazos, fontes: [] } }).filter((x) => x.includes('—'))).toEqual([]);
});

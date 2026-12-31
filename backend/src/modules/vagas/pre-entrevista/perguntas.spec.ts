import * as P from './perguntas';

// A pré-entrevista (frente 1 da contratação; protótipo `mockups/regem-contratacao-intermitente.html`, aba "Pré-entrevista"):
// as regras puras — as 16 perguntas, a leitura do que a pessoa escreve, as opções e os textos. Os efeitos (a ficha, o
// banco, o envio) estão no `portao-pg.spec.ts`.

describe('pré-entrevista — as perguntas', () => {
  it('as 16 perguntas, na ordem do protótipo, e "parou na Nª pergunta"', () => {
    expect(P.PERGUNTAS).toHaveLength(16);
    expect(P.PERGUNTAS[0]).toBe('nome');
    expect(P.PERGUNTAS[15]).toBe('adaptacao');
    expect(P.numeroDaPergunta('abertura')).toBe(0);
    expect(P.numeroDaPergunta('nome')).toBe(1);
    expect(P.numeroDaPergunta('dias_texto')).toBe(P.numeroDaPergunta('dias'));
    expect(P.numeroDaPergunta('adaptacao_texto')).toBe(16);
    expect(P.numeroDaPergunta('espera:turno')).toBe(6);
    expect(P.numeroDaPergunta('banco')).toBe(16);
    expect(P.numeroDaPergunta(P.PASSO_FIM)).toBe(16);
    expect(P.numeroDaPergunta('qualquer')).toBe(0);
    expect(P.lerPasso('espera:bairro')).toEqual({ passo: 'bairro', esperando: true, pessoa: false });
    expect(P.lerPasso('bairro')).toEqual({ passo: 'bairro', esperando: false, pessoa: false });
    // Logo depois do "Falar com uma pessoa" (o "1"/"2" do menu são do Continuar/Esperar).
    expect(P.lerPasso('pessoa:tipo_vaga')).toEqual({ passo: 'tipo_vaga', esperando: false, pessoa: true });
    expect(P.numeroDaPergunta('pessoa:nome')).toBe(1);
    expect(P.lerPasso('espera:fim')).toBeNull();
    expect(P.lerPasso('pessoa:fim')).toBeNull();
  });

  it('com as vagas em ordem são 11: as cinco da condução saem, e quem parou nelas está na que vem depois', () => {
    const onze = P.perguntasQueFaz(true);
    expect([P.perguntasQueFaz(false), onze]).toEqual([P.PERGUNTAS, ['nome', 'funcao', 'ja_trabalhou', 'experiencia', 'dias', 'turno', 'maior_18', 'tipo_vaga', 'ctps', 'conta', 'adaptacao']]);
    expect(P.PERGUNTAS.filter((p) => !onze.includes(p))).toEqual([...P.PASSOS_DA_CONDUCAO]);
    for (const p of P.PASSOS_DA_CONDUCAO) expect([P.semAConducao(p), P.numeroDaPergunta(p, true), P.numeroDaPergunta(`espera:${p}`, true)]).toEqual(['ctps', 9, 9]);
    expect(['abertura', 'nome', 'tipo_vaga', 'ctps', 'adaptacao_texto', 'banco', P.PASSO_FIM].map((p) => P.numeroDaPergunta(p, true))).toEqual([0, 1, 8, 9, 11, 11, 11]);
    expect(P.semAConducao('nome')).toBe('nome');
  });

  it('cada pergunta sai com o texto e as opções do passo (botões até 3, lista com o botão de abrir)', () => {
    for (const p of P.PERGUNTAS) {
      const m = P.perguntaDoPasso(p, { nome: 'Carla Souza', funcoes: [{ valor: 'f:atendimento', titulo: 'Atendimento (salão)' }] });
      expect(m.texto.length).toBeGreaterThan(5);
      expect(P.ehPassoDeOpcao(p)).toBe(!!m.opcoes?.length);
      for (const o of m.opcoes ?? []) {
        expect(o.id.startsWith('pre:')).toBe(true);
        // O título do botão cabe no WhatsApp (até 20 letras; a lista aceita 24).
        expect(o.titulo.length).toBeLessThanOrEqual(24);
        expect(P.lerIdDaOpcao(o.id)).not.toBeNull();
      }
      if ((m.opcoes?.length ?? 0) > 3) expect(m.botaoLista).toBeTruthy();
    }
    expect(P.perguntaDoPasso('funcao', { nome: 'Carla Souza', funcoes: [] }).texto).toBe('Prazer, Carla! Para qual função?');
    expect(P.perguntaDoPasso('funcao', { nome: 'Carla', retomando: true }).texto).toBe('Para qual função?');
    // Sem função aberta, o "Prazer" vem no "Já trabalhou".
    expect(P.perguntaDoPasso('ja_trabalhou', { nome: 'Carla', funcoes: [] }).texto).toBe('Prazer, Carla! Já trabalhou nessa função?');
    expect(P.perguntaDoPasso('dias').texto).toBe('Anotado! Que dias você pode trabalhar?');
    expect(P.perguntaDoPasso('dias', { pulou: true }).texto).toBe('Que dias você pode trabalhar?');
    expect(P.perguntaDoPasso('volta', { turno: 'dia' }).texto).toBe('Tem condução na volta do turno?');
    expect(P.perguntaDoPasso('volta', { turno: 'noite', fimDaNoite: '3h' }).texto).toBe('Tem ônibus na volta do turno da noite, depois das 3h?');
    expect(P.perguntaDoPasso('volta', { turno: 'tanto' }).texto).toBe('Tem ônibus na volta do turno da noite, depois do fim do turno?');
  });

  it('a abertura: quatro bolhas, o robô dito, o aviso do documento e os três botões', () => {
    const a = P.mensagensDaAbertura('Burger da Praça');
    expect(a).toHaveLength(4);
    expect(a[0].texto).toBe('Olá! Eu sou o assistente virtual da Burger da Praça, um robô. Quem decide a vaga é uma pessoa da loja, a gerente.');
    expect(a[2].texto).toMatch(/90 dias/);
    expect(a[3].opcoes!.map((o) => o.id)).toEqual([P.ID_COMECAR, P.ID_PESSOA, P.ID_AGORA_NAO]);
    expect(a[3].opcoes!.map((o) => o.titulo)).toEqual(['Começar', 'Falar com uma pessoa', 'Agora não']);
    expect(P.mensagensDaAbertura('')[0].texto).toMatch(/assistente virtual da loja,/);
  });
});

describe('pré-entrevista — a leitura do que a pessoa escreve', () => {
  const o = (p: P.Passo) => P.OPCOES_DO_PASSO[p]!;

  it('casar a opção: título, apelido, começo da frase; o número só na conexão por QR Code', () => {
    expect(P.casarOpcao('Não tenho', o('ctps'), 'cloud')?.valor).toBe('nao_tem');
    expect(P.casarOpcao('não', o('ctps'), 'cloud')?.valor).toBe('nao_tem');
    expect(P.casarOpcao('Tenho. Quer que eu mande foto do RG?', o('ctps'), 'cloud')?.valor).toBe('tem');
    expect(P.casarOpcao('não sei', o('ctps'), 'cloud')?.valor).toBe('nao_sei');
    expect(P.casarOpcao('1', o('conducoes'), 'cloud')?.valor).toBe('1');
    expect(P.casarOpcao('1', o('ja_trabalhou'), 'cloud')).toBeNull();
    expect(P.casarOpcao('1', o('ja_trabalhou'), 'evolution')?.valor).toBe('sim');
    expect(P.casarOpcao('2', o('ja_trabalhou'), 'evolution')?.valor).toBe('primeiro');
    expect(P.casarOpcao('9', o('ja_trabalhou'), 'evolution')).toBeNull();
    expect(P.casarOpcao('talvez', o('turno'), 'cloud')).toBeNull();
    expect(P.casarOpcao('', o('turno'), 'cloud')).toBeNull();
  });

  it('o id da opção vai e volta', () => {
    expect(P.lerIdDaOpcao(P.ID_COMECAR)).toEqual({ passo: 'abertura', valor: 'comecar' });
    expect(P.lerIdDaOpcao('pre:turno:noite')).toEqual({ passo: 'turno', valor: 'noite' });
    expect(P.lerIdDaOpcao('pre:funcao:v:abc')).toEqual({ passo: 'funcao', valor: 'v:abc' });
    expect(P.lerIdDaOpcao(P.ID_ESPERAR)).toEqual({ passo: 'pessoa', valor: 'esperar' });
    expect(P.lerIdDaOpcao('pre:inexistente:x')).toBeNull();
    expect(P.lerIdDaOpcao('pre:turno:')).toBeNull();
    expect(P.lerIdDaOpcao('ped:prev:1')).toBeNull();
    expect(P.ehIdDaPreEntrevista(P.ID_EXPLICAR)).toBe(true);
  });

  it('os dias, o tempo, o gasto, o nome, o bairro e a idade', () => {
    expect(P.lerDias('segunda, quarta e sexta')).toEqual(['seg', 'qua', 'sex']);
    expect(P.lerDias('de quinta a domingo')).toEqual(['qui', 'sex', 'sab', 'dom']);
    expect(P.lerDias('sábado a segunda')).toEqual(['seg', 'sab', 'dom']);
    expect(P.lerDias('fim de semana')).toEqual(['sab', 'dom']);
    expect(P.lerDias('qualquer dia')).toHaveLength(7);
    expect(P.lerDias('quando der')).toEqual([]);
    expect(P.diasDaOpcao('sex_dom')).toEqual(['sex', 'sab', 'dom']);
    expect(P.diasDaOpcao('outros')).toBeNull();
    expect(P.lerTempo('uns 20 minutos')).toBe('15_30');
    expect(P.lerTempo('meia hora')).toBe('15_30');
    expect(P.lerTempo('1 hora e meia')).toBe('mais_60');
    expect(P.lerTempo('10 min')).toBe('ate_15');
    expect(P.lerTempo('depende')).toBeNull();
    expect(P.lerGasto('R$ 10,50')).toBe(10.5);
    expect(P.lerGasto('uns 15 reais')).toBe(15);
    expect(P.lerGasto('não gasto nada')).toBe(0);
    expect(P.lerGasto('entre 10 e 20')).toBeNull();
    expect(P.lerNome('Oi, meu nome é Carla Souza.')).toBe('Carla Souza');
    expect(P.lerNome('me chamo Gustavo')).toBe('Gustavo');
    expect(P.lerNome('oi')).toBeNull();
    expect(P.lerNome('12345')).toBeNull();
    expect(P.lerNome('a')).toBeNull();
    expect(P.pareceEndereco('Rua das Flores, 120')).toBe(true);
    expect(P.pareceEndereco('13000-000')).toBe(true);
    expect(P.pareceEndereco('Jardim América')).toBe(false);
    expect(P.lerMaioridade('tenho 17')).toBe(false);
    expect(P.lerMaioridade('19 anos')).toBe(true);
    expect(P.lerMaioridade('sou de menor')).toBe(false);
    expect(P.lerMaioridade('talvez')).toBeNull();
  });

  it('o documento oferecido e o pedido de uma pessoa', () => {
    expect(P.ofereceDocumento('meu cpf é 123.456.789-09')).toBe(true);
    expect(P.ofereceDocumento('12345678909')).toBe(true);
    expect(P.ofereceDocumento('posso mandar a foto do RG?')).toBe(true);
    expect(P.ofereceDocumento('minha chave pix')).toBe(true);
    expect(P.ofereceDocumento('moro no Jardim América')).toBe(false);
    expect(P.ofereceDocumento('uns 15 reais')).toBe(false);
    expect(P.pedePessoa('quero falar com a gerente')).toBe(true);
    expect(P.pedePessoa('posso falar com alguém?')).toBe(true);
    expect(P.pedePessoa('prefiro uma pessoa')).toBe(true);
    expect(P.pedePessoa('noite')).toBe(false);
    expect(P.ehPergunta('quanto paga?')).toBe(true);
    expect(P.ehPergunta('Qual o horário')).toBe(true);
    expect(P.ehPergunta('noite')).toBe(false);
  });
});

describe('pré-entrevista — as funções e os textos', () => {
  it('as funções abertas: a vaga CLT vence a da página com o mesmo nome; até 10; sem repetir', () => {
    const o = P.opcoesDaFuncao(
      [
        { codigo: 'atendimento', nome: 'Atendimento (salão)' },
        { codigo: 'cozinha', nome: 'Auxiliar de cozinha' },
        { nome: 'Sem código' },
      ],
      [{ vagaId: 'v1', nome: 'auxiliar de cozinha', escala: '5x2' }],
    );
    expect(o).toEqual([
      { valor: 'v:v1', titulo: 'auxiliar de cozinha', descricao: 'Vaga CLT 5x2' },
      { valor: 'f:atendimento', titulo: 'Atendimento (salão)' },
    ]);
    const muitas = P.opcoesDaFuncao(Array.from({ length: 14 }, (_, i) => ({ codigo: `f${i}`, nome: `Função ${i}` })), []);
    expect(muitas).toHaveLength(10);
  });

  it('o fim, o menor à noite e o pedido de uma pessoa (dentro e fora do horário)', () => {
    expect(P.textoDoFim('Carla Souza')).toBe('Pronto, Carla! Suas respostas foram para a gerente. Quem decide é ela, e você recebe a resposta aqui, neste número.');
    expect(P.textoDoFim(null)).toMatch(/^Pronto! /);
    expect(P.textoDoMenorNaNoite('das 18h às 23h')).toMatch(/Esta vaga é à noite, das 18h às 23h,/);
    expect(P.textoDoMenorNaNoite(null)).toMatch(/passa das 22h/);
    expect(P.textoDaPessoa(true, null)).toMatch(/Avisei a gerente agora, fora da fila dos pedidos/);
    expect(P.textoDaPessoa(false, 'amanhã às 11:00')).toMatch(/responde por aqui amanhã, a partir das 11:00\./);
    expect(P.textoDaPessoa(false, null)).toMatch(/responde por aqui assim que a equipe voltar\./);
    expect(P.opcoesDaPessoa().map((x) => x.id)).toEqual([P.ID_CONTINUAR, P.ID_ESPERAR]);
    // Nenhum texto pede documento, número de documento ou chave Pix.
    for (const t of [P.TEXTO_DO_DOCUMENTO, P.TEXTO_BANCO_SIM, P.TEXTO_RETOMADA, P.TEXTO_FICHA_COM_A_GERENTE]) expect(t).not.toMatch(/mande (o|seu) (cpf|rg)/i);
  });

  it('as janelas: 24 h da retomada, 7 dias da explicação, 72 h do pedido de pessoa', () => {
    expect(P.HORAS_DA_RETOMADA).toBe(24);
    expect(P.DIAS_DA_EXPLICACAO).toBe(7);
    expect(P.HORAS_DO_PEDIDO_DE_PESSOA).toBe(72);
    expect(P.umaLinha('  a\n\nb  ', 10)).toBe('a b');
    expect(P.umaLinha('ab😀', 3)).toBe('ab');
  });
});

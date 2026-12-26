// Confere as regras do dia especial do horário na tela (`src/lib/dia-especial.ts`, H1b da mig 512) contra a regra do
// servidor (`backend/src/common/horario-da-data.ts`), lado a lado (V74): a escolha do dia especial de um dia pelo tipo do
// pedido (o "Para quando?"), a próxima abertura depois de um dia fechado (a prévia da gaveta = a faixa do cardápio), o
// horário da semana de um dia e as frases; e a loja com um horário para o delivery e outro para a retirada (ERR-1980): o
// normal com os dois, igual ao da pergunta do feriado (`feriados-sem-resposta.ts`), e o que o "outro horário" muda em cada
// um. O frontend não tem runner de testes: este script transpila os arquivos com o TypeScript do projeto e roda asserts do Node.
// Uso: npm run check:dias-especiais
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'check-dias-especiais-'));
const carregar = async (arquivo, nome) => {
  writeFileSync(
    join(tmp, nome),
    ts
      .transpileModule(readFileSync(arquivo, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } })
      .outputText.replace("'../../common/horario-da-data'", "'./servidor.mjs'"),
  );
  return import(pathToFileURL(join(tmp, nome)).href);
};
const tela = await carregar(join(aqui, '..', 'src', 'lib', 'dia-especial.ts'), 'tela.mjs');
const servidor = await carregar(join(aqui, '..', '..', 'backend', 'src', 'common', 'horario-da-data.ts'), 'servidor.mjs');
const feriados = await carregar(join(aqui, '..', '..', 'backend', 'src', 'modules', 'cardapio', 'feriados-sem-resposta.ts'), 'feriados.mjs');

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

// A semana de exemplo (a do protótipo): segunda fechada, terça a quinta 18:00–23:00, sexta e sábado 18:00–00:00, domingo
// 18:00–23:00. `dia` = 0 domingo … 6 sábado, como o `Horarios` das configurações grava.
const SEMANA = [
  { dia: 0, abre: '18:00', fecha: '23:00', ativo: true },
  { dia: 1, abre: '18:00', fecha: '23:00', ativo: false },
  { dia: 2, abre: '18:00', fecha: '23:00', ativo: true },
  { dia: 3, abre: '18:00', fecha: '23:00', ativo: true },
  { dia: 4, abre: '18:00', fecha: '23:00', ativo: true },
  { dia: 5, abre: '18:00', fecha: '00:00', ativo: true },
  { dia: 6, abre: '18:00', fecha: '00:00', ativo: true },
];
const especial = (p) => ({ id: p.nome, dataFim: null, abre: null, fecha: null, conjunto: 'todos', avisoAntes: true, pausarCanais: true, ...p });
// Meio-dia em São Paulo do dia (o servidor lê a hora de São Paulo).
const meioDiaSP = (d) => new Date(`${d}T15:00:00Z`);

caso('o horário da semana de um dia é o mesmo dos dois lados (fechado, aberto, ativo ausente, duas aberturas)', () => {
  const comDuas = [...SEMANA.filter((h) => h.dia !== 3), { dia: 3, abre: '19:00', fecha: '23:00' }, { dia: 3, abre: '11:00', fecha: '14:00' }];
  for (const [semana, dia] of [[SEMANA, '2026-12-21'], [SEMANA, '2026-12-25'], [comDuas, '2026-12-23'], [SEMANA, '2026-12-27']]) {
    const ab = servidor.aberturasDoDia(semana, [], dia);
    assert.deepEqual(tela.normalDoDia(semana, dia), ab === 'dia_inteiro' ? null : ab[0] ?? null, `dia ${dia}`);
  }
  assert.deepEqual(tela.normalDoDia(comDuas, '2026-12-23'), { abre: '11:00', fecha: '14:00' });
});

caso('a próxima abertura depois do dia fechado é a do servidor visto no primeiro dia (prévia = faixa do cardápio)', () => {
  const casos = [
    { nome: 'Natal', data: '2026-12-25', dataFim: null, semana: SEMANA, espera: 'sáb 18:00' },
    { nome: 'Domingo fechado, segunda já fechada', data: '2026-12-27', dataFim: null, semana: SEMANA, espera: 'ter 18:00' },
    { nome: 'Reforma da cozinha', data: '2027-01-12', dataFim: '2027-01-14', semana: SEMANA, espera: 'sex 18:00' },
    { nome: 'Férias coletivas', data: '2027-01-04', dataFim: '2027-01-12', semana: SEMANA, espera: '13/01 18:00' },
    { nome: 'Loja sem horário da semana', data: '2026-12-25', dataFim: null, semana: [], espera: 'sáb 00:00' },
  ];
  for (const c of casos) {
    const e = especial({ nome: c.nome, data: c.data, dataFim: c.dataFim, funcionamento: 'fechada' });
    const doServidor = servidor.proximaAberturaDaData(c.semana, [e], meioDiaSP(c.data));
    assert.equal(doServidor, c.espera, `servidor, ${c.nome}`);
    assert.equal(tela.proximaAberturaDepois(c.data, c.dataFim ?? c.data, c.semana), doServidor, `tela, ${c.nome}`);
  }
});

caso('o dia especial de um dia pelo tipo do pedido é o mesmo dos dois lados (o "Para quando?")', () => {
  const lista = [
    especial({ nome: 'Natal', data: '2026-12-25', funcionamento: 'fechada' }),
    especial({ nome: 'Véspera de Natal', data: '2026-12-24', funcionamento: 'horario', abre: '18:00', fecha: '21:00' }),
    especial({ nome: 'Só a entrega fechada', data: '2026-12-31', funcionamento: 'fechada', conjunto: 'entrega' }),
    especial({ nome: 'Só a retirada mais cedo', data: '2027-01-02', funcionamento: 'horario', abre: '17:00', fecha: '20:00', conjunto: 'retirada' }),
    especial({ nome: 'Reforma da cozinha', data: '2027-01-12', dataFim: '2027-01-14', funcionamento: 'fechada' }),
  ];
  const dias = ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-31', '2027-01-02', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'];
  for (const tipo of ['entrega', 'retirada'])
    for (const dia of dias) {
      const doServidor = servidor.especialDaData(servidor.especiaisDoTipo(lista, tipo), dia);
      assert.equal(tela.especialDoDia(lista, dia, tipo)?.nome ?? null, doServidor?.nome ?? null, `${tipo} ${dia}`);
    }
  assert.equal(tela.especialDoDia(lista, '2026-12-31', 'retirada'), null);
  assert.equal(tela.especialDoDia(lista, '2026-12-31', 'entrega')?.nome, 'Só a entrega fechada');
  assert.equal(tela.especialDoDia(null, '2026-12-25', 'entrega'), null);
});

caso('as frases: a faixa de horas (com a virada da meia-noite), a volta e o outro horário', () => {
  assert.equal(tela.faixaDeHoras('18:00', '21:00'), 'das 18:00 às 21:00');
  assert.equal(tela.faixaDeHoras('20:00', '02:00'), 'das 20:00 às 02:00 do dia seguinte');
  assert.equal(tela.fraseDaVolta('18:00'), 'Voltamos às 18:00.');
  assert.equal(tela.fraseDaVolta('sáb 18:00'), 'Voltamos sáb às 18:00.');
  assert.equal(tela.fraseDaVolta('13/01 18:00'), 'Voltamos 13/01 às 18:00.');
  assert.deepEqual(tela.textosDoOutroHorario('Véspera de Natal', '18:00', '21:00'), {
    titulo: 'Hoje abrimos das 18:00 às 21:00',
    texto: 'Horário especial de Véspera de Natal.',
  });
});

// A loja com dois horários: a retirada vai até mais tarde, abre na segunda (sem delivery), não atende na quarta e é igual
// ao delivery no domingo. 21/12/2026 é segunda; 23, quarta; 24, quinta; 25, sexta; 26, sábado; 27, domingo.
const RETIRADA = [
  { dia: 0, abre: '18:00', fecha: '23:00', ativo: true },
  { dia: 1, abre: '18:00', fecha: '22:00', ativo: true },
  { dia: 2, abre: '18:00', fecha: '02:00', ativo: true },
  { dia: 3, abre: '18:00', fecha: '02:00', ativo: false },
  { dia: 4, abre: '18:00', fecha: '02:00', ativo: true },
  { dia: 5, abre: '18:00', fecha: '02:00', ativo: true },
  { dia: 6, abre: '18:00', fecha: '02:00', ativo: true },
];
const DOIS = { horarios: SEMANA, horariosRetirada: RETIRADA, horarioUnico: false };

caso('o normal com os dois horários: um só quando são iguais, e igual ao da pergunta do feriado no servidor', () => {
  const normal = (conjunto, dia, s = DOIS) => tela.textoDoNormal(s, conjunto, dia);
  assert.equal(normal('todos', '2026-12-25'), 'das 18:00 às 00:00 no delivery e das 18:00 às 02:00 na retirada');
  assert.equal(normal('entrega', '2026-12-25'), 'das 18:00 às 00:00 do dia seguinte');
  assert.equal(normal('retirada', '2026-12-25'), 'das 18:00 às 02:00 do dia seguinte');
  assert.equal(normal('todos', '2026-12-21'), 'das 18:00 às 22:00 na retirada, sem delivery');
  assert.equal(normal('todos', '2026-12-23'), 'das 18:00 às 23:00 no delivery, sem retirada');
  assert.equal(normal('todos', '2026-12-27'), 'das 18:00 às 23:00');
  // O horário único: como sempre foi, mesmo com um da retirada guardado de antes.
  const unico = { ...DOIS, horarioUnico: true };
  assert.equal(normal('todos', '2026-12-25', unico), 'das 18:00 às 00:00 do dia seguinte');
  assert.equal(normal('todos', '2026-12-21', unico), 'fechada');
  assert.equal(normal('todos', '2026-12-25', {}), 'o dia inteiro');
  const semVirada = (t) => t.replace(/(^| )das /g, '$1').replace(/ do dia seguinte/g, '');
  for (const s of [DOIS, unico, { ...DOIS, horariosRetirada: [] }, {}])
    for (const dia of ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'])
      assert.equal(semVirada(normal('todos', dia, s)), feriados.normalDaSemana(s, dia) ?? 'fechada', `${dia} ${JSON.stringify(s).length}`);
});

caso('o "outro horário" para os dois diz o que muda em cada um, e a saída quando só um muda', () => {
  const aviso = (abre, fecha, p = {}, s = DOIS) => tela.avisoDosDoisHorarios(s, { data: '2026-12-25', dataFim: null, abre, fecha, conjunto: 'todos', ...p });
  // O caso que originou: o Natal salvo com o horário do delivery cortou a retirada.
  assert.deepEqual(aviso('18:00', '00:00'), {
    encurta: ['retirada'],
    texto: 'Nesse dia, a retirada fecha às 00:00 (o normal é 02:00).',
    dica: 'O delivery não muda. Se a loja abre como sempre, marque "Horário normal".',
  });
  assert.deepEqual(aviso('18:00', '21:00'), {
    encurta: ['entrega', 'retirada'],
    texto: 'Nesse dia, o delivery fecha às 21:00 (o normal é 00:00), e a retirada fecha às 21:00 (o normal é 02:00).',
    dica: '',
  });
  assert.equal(aviso('19:00', '21:00').texto, 'Nesse dia, o delivery fica das 19:00 às 21:00 (o normal é das 18:00 às 00:00), e a retirada fica das 19:00 às 21:00 (o normal é das 18:00 às 02:00).');
  // Com o horário da retirada, é o delivery que passa a ir até mais tarde: muda, mas não encurta.
  assert.deepEqual(aviso('18:00', '02:00'), {
    encurta: [],
    texto: 'Nesse dia, o delivery fecha às 02:00 (o normal é 00:00).',
    dica: 'A retirada não muda. Se a loja abre como sempre, marque "Horário normal".',
  });
  assert.deepEqual(aviso('18:00', '22:00', { data: '2026-12-21' }), {
    encurta: [],
    texto: 'Nesse dia, o delivery abre das 18:00 às 22:00 (o normal é não abrir).',
    dica: 'A retirada não muda. Se a loja abre como sempre, marque "Horário normal".',
  });
  assert.equal(aviso('17:00', '02:00', {}).encurta.length, 0);
  // O período: o primeiro dia em que os dois são diferentes e quantos mais. Domingo, 27/12, é igual nos dois.
  const periodo = aviso('18:00', '23:00', { data: '2026-12-24', dataFim: '2026-12-27' });
  assert.equal(periodo.texto, 'Na quinta, 24/12, a retirada fecha às 23:00 (o normal é 02:00). Muda em mais 2 dias do período.');
  assert.equal(periodo.dica, ''); // na sexta e no sábado o delivery também muda
  assert.match(aviso('18:00', '23:00', { data: '2026-12-26', dataFim: '2026-12-27' }).texto, /^No sábado, 26\/12, o delivery .*\(o normal é 02:00\)\.$/);
  // A retirada sem horário cadastrado vale o dia inteiro; a de duas aberturas perde a tarde.
  assert.deepEqual(aviso('18:00', '00:00', {}, { ...DOIS, horariosRetirada: [] }).encurta, ['retirada']);
  assert.equal(aviso('18:00', '00:00', {}, { ...DOIS, horariosRetirada: [] }).texto, 'Nesse dia, a retirada fica das 18:00 às 00:00 (o normal é o dia inteiro).');
  const duas = { ...DOIS, horariosRetirada: [{ dia: 5, abre: '11:00', fecha: '14:00' }, { dia: 5, abre: '18:00', fecha: '00:00' }] };
  assert.equal(aviso('18:00', '00:00', {}, duas).texto, 'Nesse dia, a retirada fica das 18:00 às 00:00 (o normal é das 11:00 às 14:00 e das 18:00 às 00:00).');
  assert.deepEqual(aviso('11:00', '00:00', {}, duas).encurta, []);
  // Nada a avisar: um horário só, os dois iguais no dia, a pessoa já escolheu um dos dois, ou faltam as horas.
  assert.equal(aviso('18:00', '00:00', {}, { ...DOIS, horarioUnico: true }), null);
  assert.equal(aviso('18:00', '21:00', { data: '2026-12-27' }), null);
  assert.equal(aviso('18:00', '00:00', { conjunto: 'entrega' }), null);
  assert.equal(aviso('18:00', ''), null);
  assert.equal(aviso('18:00', '00:00', { data: '' }), null);
});

caso('uma hora para cada na mesma caixa: começa pelas de sempre e só avisa o que mudou (26/12/2026)', () => {
  // As horas de sempre de cada um; quem não abre no dia começa pelas do outro; sem horário nenhum, 18:00 às 22:00.
  assert.deepEqual(tela.horasDeSempre(DOIS, '2026-12-25'), { entrega: { abre: '18:00', fecha: '00:00' }, retirada: { abre: '18:00', fecha: '02:00' } });
  assert.deepEqual(tela.horasDeSempre(DOIS, '2026-12-21'), { entrega: { abre: '18:00', fecha: '22:00' }, retirada: { abre: '18:00', fecha: '22:00' } });
  assert.deepEqual(tela.horasDeSempre(DOIS, '2026-12-23'), { entrega: { abre: '18:00', fecha: '23:00' }, retirada: { abre: '18:00', fecha: '23:00' } });
  assert.deepEqual(tela.horasDeSempre({ ...DOIS, horarioUnico: true }, '2026-12-25').retirada, { abre: '18:00', fecha: '00:00' });
  assert.deepEqual(tela.horasDeSempre({}, '').entrega, { abre: '18:00', fecha: '22:00' });
  const aviso = (fecha, daRetirada, p = {}) => tela.avisoDosDoisHorarios(DOIS, { data: '2026-12-25', dataFim: null, abre: '18:00', fecha, conjunto: 'todos', retirada: { abre: '18:00', fecha: daRetirada }, ...p });
  assert.equal(aviso('00:00', '02:00'), null, 'as de sempre: nada muda');
  assert.deepEqual(aviso('00:00', '01:00'), { encurta: ['retirada'], texto: 'Nesse dia, a retirada fecha às 01:00 (o normal é 02:00).', dica: 'O delivery não muda. Se a loja abre como sempre, marque "Horário normal".' });
  assert.equal(aviso('22:00', '02:00').texto, 'Nesse dia, o delivery fecha às 22:00 (o normal é 00:00).');
  assert.equal(aviso('22:00', '01:00').texto, 'Nesse dia, o delivery fecha às 22:00 (o normal é 00:00), e a retirada fecha às 01:00 (o normal é 02:00).');
  // As duas iguais: o aviso de sempre. Falta uma hora: nada a dizer ainda.
  assert.equal(aviso('00:00', '00:00').texto, 'Nesse dia, a retirada fecha às 00:00 (o normal é 02:00).');
  assert.equal(aviso('00:00', ''), null);
  // O domingo é igual nos dois na semana: com uma hora para cada, o que mudou aparece.
  assert.equal(aviso('21:00', '23:00', { data: '2026-12-27' }).texto, 'Nesse dia, o delivery fecha às 21:00 (o normal é 23:00).');
});

caso('o cardápio de um dia especial só da entrega (ou só da retirada) diz qual (ERR-1981)', () => {
  assert.deepEqual(tela.textosDoOutroHorario('Natal', '18:00', '21:00', 'entrega'), { titulo: 'Hoje entregamos das 18:00 às 21:00', texto: 'Horário especial de Natal.' });
  assert.deepEqual(tela.textosDoOutroHorario('Natal', '18:00', '02:00', 'retirada'), { titulo: 'Hoje a retirada é das 18:00 às 02:00 do dia seguinte', texto: 'Horário especial de Natal.' });
  assert.equal(tela.textosDoOutroHorario('Natal', '18:00', '21:00', 'entrega', { nome: 'Natal', funcionamento: 'horario', abre: '18:00', fecha: '23:00' }).texto, 'A retirada é das 18:00 às 23:00. Horário especial de Natal.');
  assert.equal(tela.textosDoOutroHorario('Natal', '18:00', '21:00', 'entrega', { nome: 'Natal', funcionamento: 'fechada' }).texto, 'Hoje sem retirada. Horário especial de Natal.');
  assert.deepEqual(tela.textosDoDiaFechado('Natal', 'todos', { entrega: 'sáb 18:00', retirada: 'sáb 19:00' }), { titulo: 'Fechado hoje · Natal', texto: 'Voltamos sáb às 18:00.' });
  assert.deepEqual(tela.textosDoDiaFechado('Natal', 'entrega', { entrega: 'sáb 18:00', retirada: '18:00' }), {
    titulo: 'Hoje sem entrega · Natal',
    texto: 'A retirada abre às 18:00. A entrega volta sáb às 18:00.',
  });
  assert.deepEqual(tela.textosDoDiaFechado('Natal', 'retirada', { entrega: null, retirada: 'sáb 18:00' }), { titulo: 'Hoje sem retirada · Natal', texto: 'A retirada volta sáb às 18:00.' });
  assert.deepEqual(tela.textosDoDiaFechado('Natal', 'todos', {}), { titulo: 'Fechado hoje · Natal', texto: '' });
});

caso('as datas: dia da semana, por extenso, somar dias (virada de mês e de ano) e a contagem do período', () => {
  assert.equal(tela.porExtenso('2026-12-25'), 'Sexta, 25/12');
  assert.equal(tela.somarDias('2026-12-30', 3), '2027-01-02');
  assert.equal(tela.somarDias('2026-03-01', -1), '2026-02-28');
  assert.equal(tela.diasEntre('2027-01-12', '2027-01-14'), 3);
  assert.equal(tela.dataValida('2026-12-25'), true);
  assert.equal(tela.dataValida('25/12/2026'), false);
  for (const d of ['2026-12-21', '2026-12-25', '2027-01-03']) assert.equal(tela.diaDaSemana(d), servidor.diaDaSemanaDe(d), d);
});

rmSync(tmp, { recursive: true, force: true });
console.log(`check:dias-especiais — ${n} casos ok`);

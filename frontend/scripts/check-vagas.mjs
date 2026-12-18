// Confere as regras da ficha do candidato no navegador (`src/lib/vagas-ficha.ts`, mig 389) e que as LISTAS de opções
// da tela são as mesmas que o servidor aceita (`backend/src/modules/vagas/vagas.ts`, lidas como texto — o arquivo do
// servidor importa o Nest). Mudou uma lista lá, este script reprova até mudar aqui. Uso: npm run check:vagas
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const raiz = join(aqui, '..', 'src', 'lib');
const tmp = mkdtempSync(join(tmpdir(), 'check-vagas-'));
writeFileSync(
  join(tmp, 'vagas-ficha.mjs'),
  ts.transpileModule(readFileSync(join(raiz, 'vagas-ficha.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText,
);
const v = await import(pathToFileURL(join(tmp, 'vagas-ficha.mjs')).href);
const servidor = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'vagas', 'vagas.ts'), 'utf8');
const listaDoServidor = (nome) => {
  const m = servidor.match(new RegExp(`export const ${nome} = \\[([^\\]]*)\\] as const`));
  assert.ok(m, `lista ${nome} não achada no servidor`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
};

let n = 0;
const caso = (nome, fn) => {
  fn();
  n++;
  console.log('  ✓', nome);
};

const pagina = {
  loja: { nome: 'Loja Teste', logoRef: null, logoEmoji: null },
  cores: { principal: null, destaque: null },
  pagina: {
    titulo: 't', frase: 'f',
    funcoes: [
      { codigo: 'chapeiro', nome: 'Chapeiro(a)', salario: 'R$ 1.900,00', lideranca: false },
      { codigo: 'gerencia', nome: 'Gerência', salario: 'R$ 2.500,00', lideranca: true },
    ],
    beneficios: [], vagaFixa: true, horista: true,
    horarios: { '12x36': { ativa: true, inicio: '15:00', fim: '03:00' }, '5x2': { ativa: true, inicio: '19:00', fim: '03:00' }, horista: { ativa: true, inicio: '19:00', fim: '03:00', dias: ['sex', 'sab', 'dom'] } },
    idadeMinima: 18, guardaMeses: 12, perguntas: { cnh: true, feriados: true, ja_trabalhou: true, indicacao: true, sobre: true },
  },
  termos: { guarda: '', comunicacao: { resumo: '', texto: [] } },
};
const ficha = (extra = {}) => ({ ...v.fichaVazia('qr_loja'), ...extra });
const campos = (n, f) => v.errosDaEtapa(n, f, pagina).map((e) => e.campo);

try {
  caso('as listas da tela são as do servidor', () => {
    // CI-14 (frente 1 da contratação): o sexo e a distância saíram da ficha e da tela — as listas deles também.
    const pares = [
      ['SETORES', v.SETOR_ROTULO], ['DIAS', v.DIA_ROTULO], ['TEMPOS', v.TEMPO_ROTULO], ['VINCULOS', v.VINCULO_ROTULO],
      ['CARGOS', v.CARGO_ROTULO], ['EQUIPES', v.EQUIPE_ROTULO], ['GRAU_ATUAL', v.GRAU_ATUAL_ROTULO], ['GRAU_FINAL', v.GRAU_FINAL_ROTULO],
      ['TURNOS_ESTUDO', v.TURNO_ESTUDO_ROTULO], ['MEIOS', v.MEIO_ROTULO], ['UBER_MOTIVOS', v.UBER_ROTULO], ['COMECA', v.COMECA_ROTULO],
      ['ORIGENS_DECLARADAS', v.ORIGEM_ROTULO], ['SITUACOES', v.SITUACAO_ROTULO],
    ];
    for (const [nome, mapa] of pares) assert.deepEqual(Object.keys(mapa).sort(), listaDoServidor(nome).sort(), nome);
    assert.equal(v.SEXO_ROTULO, undefined);
    assert.equal(v.distanciaTexto, undefined);
  });

  caso('frente 1: a ordem das situações é a do servidor, e a mão só põe as que o servidor aceita pela mão', () => {
    assert.deepEqual(v.ORDEM_DAS_SITUACOES, listaDoServidor('SITUACOES'));
    assert.equal(v.SITUACAO_ROTULO.pre_entrevista, 'Em pré-entrevista');
    const soPorOutra = listaDoServidor('SITUACOES_SO_POR_OUTRA_PORTA');
    assert.deepEqual(v.SITUACOES_DA_MAO, listaDoServidor('SITUACOES').filter((s) => !soPorOutra.includes(s)));
  });

  caso('etapa 1: nome com sobrenome, "18 anos ou mais?" respondido, WhatsApp com DDD (com ou sem o 55)', () => {
    assert.deepEqual(campos(1, ficha({ nome: 'Maria', whatsapp: '123' })), ['nome', 'maior_de_18', 'whatsapp']);
    assert.deepEqual(campos(1, ficha({ nome: 'Maria Silva', maior_de_18: 'sim', whatsapp: '+55 21 3333-0000' })), []);
    // CI-17: o "Não" não barra o envio — quem decide é a loja (a vaga da noite trava na decisão).
    assert.deepEqual(campos(1, ficha({ nome: 'Maria Silva', maior_de_18: 'nao', whatsapp: '(21) 3333-0000' })), []);
    assert.equal(v.idadeEm, undefined);
  });

  caso('etapa 3: o horista pede os dias; a vaga fixa pede a escala', () => {
    assert.deepEqual(campos(3, ficha({ tipo: 'horista' })), ['dias']);
    assert.deepEqual(campos(3, ficha({ tipo: 'fixa' })), ['escala']);
    assert.deepEqual(campos(3, ficha({ tipo: 'tanto', escala: '12x36', dias: ['sex'] })), []);
  });

  caso('etapa 4: cargo de liderança marcado pede a liderança com descrição', () => {
    const f = ficha({ funcoes: ['gerencia'], experiencia: 'primeiro', liderou: 'sim', lids: [{ id: 'a', cargo: 'gerente', empresa: 'X', equipe: 'ate5', tempo: '2a', vinculo: 'carteira', descricao: '' }] });
    assert.deepEqual(campos(4, f), ['lids']);
    assert.deepEqual(campos(4, ficha({ funcoes: ['chapeiro'], experiencia: 'primeiro' })), []);
  });

  caso('etapa 6: só o bairro (CI-14); transporte público pede conduções; Uber pede o motivo; os dois pedem o valor', () => {
    const base = { bairro: 'Centro' };
    assert.deepEqual(campos(6, ficha({ meio: ['pe'] })), ['bairro']);
    assert.deepEqual(campos(6, ficha({ ...base, meio: ['publico', 'uber'] })), ['conducoes', 'uber_motivo', 'valor']);
    assert.deepEqual(campos(6, ficha({ ...base, meio: ['pe'] })), []);
    assert.deepEqual(campos(6, ficha({ ...base, meio: ['uber'], uber_motivo: 'outro', valor_ida: '4,70', valor_volta: '18,00' })), ['uber_motivo']);
  });

  caso('etapa 7: o consentimento da guarda é obrigatório; o termo de mensagens não', () => {
    assert.deepEqual(campos(7, ficha({ trabalhando: 'nao', comeca: 'imediato' })), ['consentimento']);
    assert.deepEqual(campos(7, ficha({ trabalhando: 'nao', comeca: 'imediato', consentimento: true, comunicacao: false })), []);
  });

  caso('valor em reais pela máscara e o corpo do envio no formato do servidor', () => {
    assert.equal(v.mascaraReais('470'), '4,70');
    assert.equal(v.mascaraReais('1800'), '18,00');
    assert.equal(v.brl(v.reais('4,70') + v.reais('18,00')), 'R$ 22,70');
    const c = v.corpoDoEnvio(
      ficha({ tipo: 'fixa', escala: '12x36', dias: ['sex'], experiencia: 'primeiro', estuda: 'nao', grau_final: 'medio', meio: ['pe'], valor_ida: '9,99', exps: [{ id: 'x', empresa: 'A' }] }),
      'balcao',
    );
    assert.equal(c.escala, '12x36');
    assert.deepEqual(c.dias, []); // vaga fixa não manda os dias
    assert.deepEqual(c.exps, []); // primeiro emprego não manda experiência
    assert.equal(c.valor_ida, undefined); // a pé não manda valor
    assert.equal(c.estuda, false);
    assert.equal(c.origem, 'balcao');
  });

  caso('frente 1: o corpo leva o "18 anos ou mais?" e o bairro, nunca nascimento, sexo, CEP nem endereço; o banco só marcado', () => {
    const c = v.corpoDoEnvio(ficha({ nome: 'Maria Silva', maior_de_18: 'nao', bairro: ' Centro ', meio: ['pe'] }), null);
    assert.equal(c.maior_de_18, false);
    assert.equal(c.bairro, 'Centro');
    for (const proibido of ['nascimento', 'sexo', 'cep', 'rua', 'numero', 'complemento', 'cidade']) assert.equal(proibido in c, false, proibido);
    // a caixa do banco nasce desmarcada e é separada do consentimento da guarda
    assert.equal(v.fichaVazia().banco, false);
    assert.equal(c.banco, false);
    assert.equal(v.corpoDoEnvio(ficha({ maior_de_18: 'sim', banco: true }), null).banco, true);
    assert.equal(v.corpoDoEnvio(ficha({ maior_de_18: 'sim', banco: true }), null).maior_de_18, true);
    assert.equal(v.corpoDoEnvio(ficha({ banco: 'sim' }), null).banco, false);
  });

  caso('a origem do link vira "como ficou sabendo"', () => {
    assert.equal(v.origemDeclaradaDoLink('balcao'), 'qr_loja');
    assert.equal(v.origemDeclaradaDoLink('salao'), 'qr_loja');
    assert.equal(v.origemDeclaradaDoLink('anuncios'), ''); // o link dos anúncios: o candidato escolhe
    assert.equal(v.origemDeclaradaDoLink('instagram'), 'instagram');
    assert.equal(v.origemDeclaradaDoLink('robo'), 'whatsapp');
    assert.equal(v.origemDeclaradaDoLink(null), '');
    assert.equal(v.horarioTexto({ ativa: true, inicio: '15:00', fim: '03:00' }), 'das 15h às 3h');
  });

  // Frente 1 da contratação: os nomes das respostas da pré-entrevista são os códigos que a mig 580 aceita (as `check` das
  // colunas), e a decisão é a do servidor (`decisao/decisao.ts`). Mudou lá, este caso reprova até mudar aqui (V74).
  caso('frente 1: as respostas da pré-entrevista e a decisão com os códigos do servidor', () => {
    const mig = readFileSync(join(aqui, '..', '..', 'database', 'migrations', '580_pre_entrevista.sql'), 'utf8');
    const daCheck = (coluna) => {
      const m = mig.match(new RegExp(`check \\(${coluna} is null or ${coluna} in \\(([^)]*)\\)\\)`));
      assert.ok(m, `a check da coluna ${coluna} não achada na mig 580`);
      return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
    };
    for (const coluna of ['turno', 'tempo_ate_loja', 'volta_noite', 'ctps_digital']) assert.deepEqual(Object.keys(v.RESPOSTA_DA_PRE[coluna]).sort(), daCheck(coluna), coluna);
    assert.deepEqual(Object.keys(v.RESPOSTA_DA_PRE.tipo_vaga).sort(), ['fixa', 'horista', 'tanto']);
    const decisao = readFileSync(join(aqui, '..', '..', 'backend', 'src', 'modules', 'vagas', 'decisao', 'decisao.ts'), 'utf8');
    const daDecisao = (nome) => {
      const m = decisao.match(new RegExp(`export const ${nome} = \\[([^\\]]*)\\] as const`));
      assert.ok(m, `lista ${nome} não achada na decisão`);
      return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
    };
    assert.deepEqual([...v.DECISOES], daDecisao('DECISOES'));
    assert.deepEqual([...v.MOTIVOS_DO_NAO], daDecisao('MOTIVOS_DO_NAO'));
    // os rótulos da tela são os do servidor, letra por letra (o retorno no WhatsApp usa os de lá)
    for (const [cod, rot] of Object.entries(v.MOTIVO_DO_NAO_ROTULO)) assert.match(decisao, new RegExp(`${cod}: '${rot}'`), cod);
    for (const [cod, rot] of Object.entries(v.DECISAO_ROTULO)) assert.match(decisao, new RegExp(`${cod}: '${rot}'`), cod);
  });

  caso('frente 1: dias, conduções, hora e "quando" como a ficha mostra', () => {
    assert.equal(v.diasDaPre(['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom']), 'Qualquer dia');
    assert.equal(v.diasDaPre(['dom', 'sab']), 'Sábado e domingo');
    assert.equal(v.diasDaPre(['sex', 'sab', 'dom']), 'Sexta a domingo');
    assert.equal(v.diasDaPre(['qua', 'seg']), 'Seg, Qua');
    assert.equal(v.diasDaPre([]), '—');
    assert.equal(v.conducoesDaPre(0), 'A pé ou de bicicleta');
    assert.equal(v.conducoesDaPre(1), '1');
    assert.equal(v.conducoesDaPre(3), '2 ou mais');
    assert.equal(v.diasDaVaga(['ter', 'qua', 'qui', 'sex', 'sab'], '5x2'), 'ter. a sáb.');
    assert.equal(v.diasDaVaga(['seg', 'qua', 'sex'], '5x2'), 'seg., qua., sex.');
    assert.equal(v.diasDaVaga(null, '12x36'), 'dia sim, dia não');
    assert.equal(v.horaCurta('03:00'), '3h');
    assert.equal(v.horaCurta('19:30:00'), '19h30');
    assert.equal(v.parouNaTexto(1), 'parou na 1ª pergunta');
    // o "quando" pelo dia da loja: 01h30 em UTC de 19/01 ainda é 18/01 em São Paulo (V46)
    assert.equal(v.quandoNaFicha('2027-01-19T01:30:00Z', '2027-01-18'), 'hoje, 22:30');
    assert.equal(v.quandoNaFicha('2027-01-17T13:42:00Z', '2027-01-18'), 'ontem, 10:42');
    assert.equal(v.quandoNaFicha('2027-01-10T12:15:00Z', '2027-01-18'), '10/01, 09:15');
    assert.equal(v.quandoNaFicha('2026-12-10T12:15:00Z', '2027-01-18'), '10/12/2026, 09:15');
    assert.equal(v.quandoNaFicha(null, '2027-01-18'), '—');
  });

  console.log(`check-vagas: ${n} casos OK`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

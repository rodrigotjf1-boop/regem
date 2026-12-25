// Confere as regras do tempo estimado na tela (`src/lib/tempo-estimado.ts`, F2b — protótipo `regem-tempo-estimado`) contra as
// do servidor (`backend/src/common/tempo-estimado-ajustes.ts` e `tempo-estimado-niveis.ts`), lado a lado (V74): a conta do
// prazo ("Como fica agora"), o mínimo que vale, o extra da chuva, as recusas do salvar dos ajustes e da causa do episódio, o
// corpo que a tela manda (só o que mudou; nunca as chaves de publicar, que o servidor recusa até a F3), o "Pausar o iFood 15
// min" (o motivo e o tempo que a pausa aceita), a faixa do painel e as horas no fuso da loja. O frontend não tem runner de
// testes: o script transpila os arquivos com o TypeScript do projeto e roda asserts do Node.
// Uso: npm run check:tempo-estimado
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const aqui = dirname(fileURLToPath(import.meta.url));
const front = join(aqui, '..', 'src');
const back = join(aqui, '..', '..', 'backend', 'src');
const tmp = mkdtempSync(join(tmpdir(), 'check-tempo-estimado-'));

/** Transpila um arquivo e troca os imports pelos arquivos desta pasta temporária. */
const gravar = (arquivo, nome, trocas = []) => {
  let js = ts.transpileModule(readFileSync(arquivo, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  for (const [de, para] of trocas) js = js.split(de).join(para);
  writeFileSync(join(tmp, nome), js);
};
// O servidor usa só a exceção do Nest nestes arquivos: uma imitação basta (a mensagem é o que se compara).
writeFileSync(join(tmp, 'nest.mjs'), 'export class BadRequestException extends Error {}\nexport class Logger { log() {} warn() {} error() {} }\n');
gravar(join(back, 'modules', 'cardapio', 'tempo-de-espera.ts'), 'espera.mjs');
gravar(join(back, 'common', 'exigir.ts'), 'exigir.mjs', [["'@nestjs/common'", "'./nest.mjs'"]]);
gravar(join(back, 'common', 'tempo-estimado-niveis.ts'), 'niveis.mjs', [["'../modules/cardapio/tempo-de-espera'", "'./espera.mjs'"]]);
gravar(join(back, 'common', 'tempo-estimado-ajustes.ts'), 'servidor.mjs', [
  ["'@nestjs/common'", "'./nest.mjs'"],
  ["'./exigir'", "'./exigir.mjs'"],
  ["'./tempo-estimado-niveis'", "'./niveis.mjs'"],
]);
gravar(join(front, 'lib', 'hoje-na-loja.ts'), 'hoje-na-loja.mjs');
gravar(join(front, 'lib', 'tempo-estimado.ts'), 'tela.mjs', [["'./hoje-na-loja'", "'./hoje-na-loja.mjs'"]]);
const s = await import(pathToFileURL(join(tmp, 'servidor.mjs')).href);
const niveis = await import(pathToFileURL(join(tmp, 'niveis.mjs')).href);
const t = await import(pathToFileURL(join(tmp, 'tela.mjs')).href);
const textoDoServidor = (...partes) => readFileSync(join(back, ...partes), 'utf8').replace(/\r\n/g, '\n');

let n = 0;
const falhas = [];
const caso = (nome, fn) => {
  try {
    fn();
    n++;
    console.log('  ✓', nome);
  } catch (e) {
    falhas.push(nome);
    console.log('  ✗', nome, '\n     ', String(e?.message ?? e).split('\n')[0]);
  }
};
/** O que o servidor faz com o corpo: `null` = aceitou; senão a mensagem da recusa. */
const recusa = (fn) => {
  try {
    fn();
    return null;
  } catch (e) {
    return String(e?.message ?? e);
  }
};

caso('os limites e o padrão dos ajustes são os do servidor', () => {
  assert.deepEqual(t.LIMITES_DO_TEMPO, s.LIMITES_DO_TEMPO);
  assert.deepEqual({ ...t.AJUSTES_DO_TEMPO_PADRAO }, { ...s.AJUSTES_DO_TEMPO_PADRAO });
});

caso('o mínimo que vale: o da loja; sem ele, o configurado − 10 (nunca abaixo de 5); sem configurado, 20', () => {
  let k = 0;
  for (const minimoMin of [null, 5, 30, 120])
    for (const configurado of [null, 5, 8, 15, 40, 90]) {
      assert.equal(t.minimoQueVale({ minimoMin }, configurado), s.minimoQueVale({ ...s.AJUSTES_DO_TEMPO_PADRAO, minimoMin }, configurado));
      k++;
    }
  assert.equal(t.minimoQueVale({ minimoMin: null }, 40), 30);
  assert.equal(t.minimoQueVale({ minimoMin: null }, 8), 5);
  assert.equal(t.minimoQueVale({ minimoMin: null }, null), 20);
  assert.equal(k, 24);
});

caso('o extra da chuva que entra: só com chuva e só o que o trajeto medido ainda não mostra', () => {
  for (const chovendo of [true, false])
    for (const extra of [0, 5, 10, 30])
      for (const lentidao of [undefined, -3, 0, 4.5, 12, Number.NaN])
        assert.equal(t.extraDaChuvaQueEntra(chovendo, extra, lentidao), s.extraDaChuvaQueEntra(chovendo, extra, lentidao));
  assert.equal(t.extraDaChuvaQueEntra(true, 10, 4.5), 5.5);
});

caso('a conta do prazo ("Como fica agora") é a do servidor em todas as combinações', () => {
  let k = 0;
  const ajustes = [
    s.AJUSTES_DO_TEMPO_PADRAO,
    { margemMin: 5, minimoMin: null, maximoMin: 180, extraChuvaMin: 0, avisoNoInicio: false },
    { margemMin: 30, minimoMin: 45, maximoMin: 60, extraChuvaMin: 30, avisoNoInicio: true },
  ];
  for (const preparoMin of [0, 7.5, 14, 23, 41.5])
    for (const trajetoMin of [5, 12, 18.5])
      for (const chovendo of [false, true])
        for (const aj of ajustes)
          for (const configuradoMin of [null, 40])
            for (const lentidaoNoTrajetoMin of [undefined, 3]) {
              const e = { preparoMin, trajetoMin, chovendo, ajustes: { ...aj }, configuradoMin, lentidaoNoTrajetoMin };
              assert.equal(t.prazoDaConta(e), s.prazoDaConta(e), JSON.stringify(e));
              k++;
            }
  assert.equal(k, 360);
});

// As recusas do salvar: a tela recusa (erro no campo, "Salvar" desligado) exatamente o que o servidor recusaria.
const MARGEM = ['', '4', '5', '15', '30', '31', '7.5', 'x'];
const MINIMO = ['', '4', '5', '30', '90', '181'];
const MAXIMO = ['', '4', '5', '30', '90', '180', '181'];
const CHUVA = ['', '-1', '0', '10', '30', '31'];
caso('as recusas dos ajustes na tela são as do servidor (2.016 combinações)', () => {
  let k = 0;
  for (const margemMin of MARGEM)
    for (const minimoMin of MINIMO)
      for (const maximoMin of MAXIMO)
        for (const extraChuvaMin of CHUVA) {
          const v = { margemMin, minimoMin, maximoMin, extraChuvaMin, avisoNoInicio: false };
          const naTela = Object.keys(t.errosDosAjustes(v)).length === 0;
          const { avisoNoInicio, ...numeros } = t.ajustesDosValores(v);
          void avisoNoInicio;
          const noServidor = recusa(() => s.conferirAjustesDoTempo(numeros, { ...s.AJUSTES_DO_TEMPO_PADRAO }, true)) === null;
          assert.equal(naTela, noServidor, JSON.stringify(v));
          k++;
        }
  assert.equal(k, 2016);
});

caso('o corpo do salvar leva só o que mudou, nunca as chaves de publicar, e o servidor grava o mesmo', () => {
  const antes = { ...s.AJUSTES_DO_TEMPO_PADRAO };
  assert.deepEqual(t.corpoDosAjustes(t.valoresDosAjustes(antes), antes), {});
  const v = { ...t.valoresDosAjustes(antes), margemMin: '20', minimoMin: '35' };
  const corpo = t.corpoDosAjustes(v, antes);
  assert.deepEqual(corpo, { margemMin: 20, minimoMin: 35 });
  const r = s.conferirAjustesDoTempo(corpo, antes, false);
  assert.deepEqual(r.novos, t.ajustesDosValores(v));
  assert.deepEqual([...r.mudou].sort(), ['margemMin', 'minimoMin']);
  // Esvaziar o mínimo volta ao padrão (null), e o servidor aceita o null.
  const deVolta = t.corpoDosAjustes({ ...v, minimoMin: '' }, r.novos);
  assert.deepEqual(deVolta, { minimoMin: null });
  assert.equal(s.conferirAjustesDoTempo(deVolta, r.novos, false).novos.minimoMin, null);
  // As chaves que a tela pode mandar são as que o servidor aceita; as de publicar, recusadas até a F3.
  for (const margemMin of MARGEM.slice(1, 6))
    for (const maximoMin of MAXIMO.slice(2, 6))
      for (const k of Object.keys(t.corpoDosAjustes({ ...t.valoresDosAjustes(antes), margemMin, maximoMin, avisoNoInicio: true }, antes)))
        assert.ok(s.CAMPOS_DOS_AJUSTES.includes(k), k);
  for (const k of s.CAMPOS_DA_PUBLICACAO) assert.match(recusa(() => s.conferirAjustesDoTempo({ [k]: true }, antes, true)) ?? '', /ainda não está disponível/);
});

caso('"Avisar no início" só liga com a curva da carga pronta (a tela trava a chave; o servidor recusa o mesmo)', () => {
  const antes = { ...s.AJUSTES_DO_TEMPO_PADRAO };
  const corpo = t.corpoDosAjustes({ ...t.valoresDosAjustes(antes), avisoNoInicio: true }, antes);
  assert.deepEqual(corpo, { avisoNoInicio: true });
  assert.match(recusa(() => s.conferirAjustesDoTempo(corpo, antes, false)) ?? '', /curva da carga/);
  assert.equal(recusa(() => s.conferirAjustesDoTempo(corpo, antes, true)), null);
  // Já ligado, desliga mesmo sem a curva.
  assert.equal(recusa(() => s.conferirAjustesDoTempo({ avisoNoInicio: false }, { ...antes, avisoNoInicio: true }, false)), null);
});

caso('a causa do episódio: a mesma lista, o mesmo limite e as mesmas recusas, com a mesma frase', () => {
  assert.deepEqual(t.CAUSAS_DO_EPISODIO.map((c) => c.v), [...s.CAUSAS_DO_EPISODIO]);
  assert.equal(t.CAUSA_TEXTO_MAX, s.CAUSA_TEXTO_MAX);
  let k = 0;
  const textos = ['', '   ', 'faltou o chapeiro', 'a'.repeat(200), 'a'.repeat(201), ` ${'a'.repeat(200)} `];
  for (const causa of [...s.CAUSAS_DO_EPISODIO, '', 'xyz'])
    for (const texto of textos)
      for (const tipo of s.TIPOS_COM_CAUSA) {
        const naTela = t.erroDaCausa(causa, texto);
        const corpo = t.corpoDaCausa(causa, texto);
        assert.deepEqual(Object.keys(corpo).filter((x) => x !== 'causa' && x !== 'texto'), []);
        assert.equal(naTela, recusa(() => s.conferirCausa(corpo, tipo)), JSON.stringify({ causa, texto, tipo }));
        k++;
      }
  assert.equal(k, 8 * 6 * s.TIPOS_COM_CAUSA.length);
});

caso('"Pausar o iFood 15 min": o motivo pronto e o tempo que a pausa do servidor aceita', () => {
  const corpo = t.corpoDaPausaDoIfood();
  assert.deepEqual(corpo, { canais: ['ifood'], motivo: 'cozinha', tempo: { minutos: 15 } });
  const pausa = textoDoServidor('common', 'pausa-do-canal.ts');
  assert.match(pausa, new RegExp(`\\n  ${corpo.motivo}: \\{ rotulo: `));
  const tempos = pausa.match(/TEMPOS_DO_CARDAPIO = \[([^\]]+)\]/)?.[1].split(',').map(Number) ?? [];
  assert.ok(tempos.includes(corpo.tempo.minutos), String(tempos));
  // Quando o botão aparece: só com o iFood ligado nesta loja; pausado, desligado com a hora.
  const as21h = Date.parse('2026-12-25T21:00:00-03:00');
  const ate = '2026-12-25T21:25:00-03:00';
  assert.deepEqual(t.pausaDoIfood(null, as21h), { mostrar: false });
  assert.deepEqual(t.pausaDoIfood([{ canal: 'cardapio', nome: 'Cardápio digital', disponivel: true, pausa: null }], as21h), { mostrar: false });
  assert.deepEqual(t.pausaDoIfood([{ canal: 'ifood', nome: 'iFood', disponivel: false, pausa: null }], as21h), { mostrar: false });
  assert.deepEqual(t.pausaDoIfood([{ canal: 'ifood', nome: 'iFood', disponivel: true, pausa: null }], as21h), { mostrar: true, impedido: null });
  assert.deepEqual(t.pausaDoIfood([{ canal: 'ifood', nome: 'iFood', disponivel: true, pausa: { ate, volta: { hora: '21:25' } } }], as21h), {
    mostrar: true,
    impedido: 'iFood pausado até 21:25',
  });
});

caso('ERR-1939: o botão dos 15 min e "Ver os canais" pelo que está valendo no iFood — sem encurtar a pausa longa que não pegou', () => {
  const hora = (hhmm) => Date.parse(`2026-12-25T${hhmm}:00-03:00`);
  const canal = (externo, disponivel = true) => [
    { canal: 'ifood', nome: 'iFood', disponivel, pausa: { ate: '2026-12-25T21:25:00-03:00', volta: { hora: '21:25' }, externo } },
  ];
  const oferece = { mostrar: true, impedido: null };
  const pausado = { mostrar: true, impedido: 'iFood pausado até 21:25' };
  const naoPegou = { mostrar: true, impedido: 'iFood: a pausa não pegou lá' };
  const porFora = { mostrar: true, impedido: 'iFood já pausado por fora' };
  const casos = [
    // [o que a API manda, o botão às 20:00 (a pausa ainda vai longe), o botão às 21:15 (acaba antes dos 15 min), "Ver os canais"]
    [{ situacao: 'aplicada', erro: null }, pausado, pausado, 'iFood pausado pelo Regem até 21:25'],
    [{ situacao: 'pausando', erro: null }, pausado, pausado, 'iFood pausado pelo Regem até 21:25'],
    [{ situacao: 'pausando', erro: 'O iFood não respondeu agora.' }, pausado, pausado, 'iFood pausado pelo Regem até 21:25'],
    [{ situacao: 'aplicada', erro: 'O iFood aceitou a pausa, mas a loja continua ABERTA lá', problema: true }, naoPegou, oferece, 'iFood: a pausa do Regem até 21:25 não pegou lá'],
    [{ situacao: 'pausando', erro: 'O iFood não confirmou a pausa há mais de 10 minutos', problema: true }, naoPegou, oferece, 'iFood: a pausa do Regem até 21:25 não pegou lá'],
    [{ situacao: 'erro', erro: 'O canal não aceitou a pausa.' }, naoPegou, oferece, 'iFood: a pausa do Regem até 21:25 não pegou lá'],
    // a equipe reabriu lá: os 15 min são uma pausa nova; já parado por fora: o Regem não tem o que pausar
    [{ situacao: 'aplicada', erro: 'A pausa do Regem não está mais no iFood', reaberto: true }, oferece, oferece, 'iFood reaberto pela equipe no Gestor de Pedidos'],
    [{ situacao: 'erro', erro: 'o iFood já está pausado até 23:30 por uma pausa feita fora do Regem', parado: true }, porFora, porFora, 'iFood pausado por fora do Regem'],
  ];
  for (const [externo, longe, perto, texto] of casos) {
    assert.deepEqual(t.pausaDoIfood(canal(externo), hora('20:00')), longe, JSON.stringify(externo));
    assert.deepEqual(t.pausaDoIfood(canal(externo), hora('21:15')), perto, JSON.stringify(externo));
    assert.equal(t.textoDosCanais(canal(externo)), `Agora: ${texto}. Confira também no app de cada canal se a loja está aberta lá.`);
  }
  // Os 15 min em ponto não encurtam nada; um minuto a mais de pausa, sim.
  const recusada = { situacao: 'erro', erro: 'O canal não aceitou a pausa.' };
  assert.deepEqual(t.pausaDoIfood(canal(recusada), hora('21:10')), oferece);
  assert.deepEqual(t.pausaDoIfood(canal(recusada), hora('21:09')), naoPegou);
  // A 99 tem o app dela: nem "Gestor de Pedidos", nem "não pegou" com a loja fechada lá.
  const na99 = (externo) => [{ canal: 'food99', nome: '99', disponivel: true, pausa: { ate: '2026-12-25T21:25:00-03:00', volta: { hora: '21:25' }, externo } }];
  assert.match(t.textoDosCanais(na99({ situacao: 'erro', erro: 'a loja já está FECHADA no app da 99', parado: true })), /^Agora: 99 fechada no app dela\. /);
  assert.match(t.textoDosCanais(na99({ situacao: 'aplicada', erro: 'A pausa do Regem não está mais na 99', reaberto: true })), /^Agora: 99 aberta de novo no app dela\. /);
  // Com o iFood indisponível agora (sem a nuvem, sem a loja escolhida), não há o que oferecer: a pausa boa continua com a hora.
  assert.deepEqual(t.pausaDoIfood(canal(recusada, false), hora('21:15')), { mostrar: false });
  assert.deepEqual(t.pausaDoIfood(canal({ situacao: 'aplicada', erro: null }, false), hora('20:00')), pausado);
});

caso('os níveis da tela são as medidas do servidor, com as réguas dele no texto', () => {
  const doServidor = [...textoDoServidor('common', 'tempo-estimado-niveis.ts').matchAll(/chave: '([a-z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual(t.NIVEIS_DO_TEMPO.map((x) => x.chave).filter(Boolean), doServidor);
  const R = niveis.REGUAS;
  const texto = (nivel) => t.NIVEIS_DO_TEMPO.find((x) => x.nivel === nivel).precisa;
  assert.match(texto(1), new RegExp(`${R.recentePedidos} pedidos que saíram nos últimos ${R.recenteJanelaMin} min e ${R.historicoPedidos} no histórico`));
  assert.match(texto(2), new RegExp(`^${R.trajetoEntregas} entregas`));
  assert.match(texto(3), new RegExp(`^${R.curvaSemanas} semanas de pedidos, com ${R.curvaPorFaixa} pedidos`));
  assert.match(texto(4), new RegExp(`^${R.padraoSemanas} semanas`));
  assert.match(texto(5), new RegExp(`^${R.chuvaHoras} h de chuva`));
  // A medida que não veio fica "aprendendo", sem número; a pronta, pronta.
  const e = t.estadoDosNiveis([{ chave: 'trajeto', nivel: 2, pronta: true, tem: 30, precisa: 30, unidade: 'entregas', falta: null }]);
  assert.deepEqual(e.map((x) => x.pronta), [true, false, true, false, false, false]);
  assert.equal(t.progressoDaMedida({ chave: 'trajeto', nivel: 2, pronta: false, tem: 0, precisa: 30, unidade: 'entregas', falta: '' }), 3);
  assert.equal(t.progressoDaMedida({ chave: 'trajeto', nivel: 2, pronta: false, tem: 45, precisa: 30, unidade: 'entregas', falta: '' }), 100);
});

const foto = (x = {}) => ({
  instante: '2026-12-07T00:10:00.000Z', nivel: 3, regime: 'normal', motivo: null, carga: 8, emAndamento: 5, atrasados: 0,
  preparoMin: 14, preparoMedidoMin: 14, preparoNormalMin: 12, preparoEsperadoMin: 12, trajetoMin: 12, trajetoFonte: 'medido',
  chuva: 'nao', ultimaHora: 10, margemMin: 15, chuvaExtraMin: 0, prazoConfiguradoMin: 40, prazoCalculadoMin: 45, prazoSombraMin: 45,
  prazoSombraDesde: null, ...x,
});
const agora = (x = {}) => ({
  unidadeId: 'u1', foto: foto(), chuva: null, episodios: [], ajustes: { ...s.AJUSTES_DO_TEMPO_PADRAO },
  aprendizado: { nivel: 3, curvaPronta: true, faltaCurva: null }, demanda: null, publicado: false, ...x,
});

caso('a faixa do painel: não li × sem conexão × escolha a loja × sem medida × aprendendo × modo sombra', () => {
  assert.equal(t.situacaoDaFaixa(null, false), 'lendo');
  assert.equal(t.situacaoDaFaixa(null, true), 'erro');
  assert.equal(t.situacaoDaFaixa(agora({ semConexao: true, foto: null }), false), 'sem_conexao');
  assert.equal(t.situacaoDaFaixa(agora({ escolhaALoja: true, unidadeId: null, foto: null }), false), 'escolha');
  assert.equal(t.situacaoDaFaixa(agora({ foto: null }), false), 'sem_medida');
  assert.equal(t.situacaoDaFaixa(agora({ aprendizado: { nivel: 2, curvaPronta: false, faltaCurva: 'falta 1' } }), false), 'aprendendo');
  assert.equal(t.situacaoDaFaixa(agora({ foto: foto({ prazoSombraMin: null }) }), false), 'aprendendo');
  assert.equal(t.situacaoDaFaixa(agora(), false), 'sombra');
  // Uma leitura velha que deu certo vale mesmo com a seguinte falhando (a faixa não pisca).
  assert.equal(t.situacaoDaFaixa(agora(), true), 'sombra');
  // A medida suspeita nunca vira faixa (T6): só a cozinha lenta e o pouco pedido.
  const ep = (tipo) => ({ id: tipo, tipo, canal: 'todos', inicio: '2026-12-07T00:05:00Z', pedeCausa: true, causa: null, causaTexto: null, picoCarga: null, picoPreparoMin: 27, esperadoMin: 12, pedidos: 9, atrasados: 4 });
  const comEp = agora({ episodios: [ep('medida_suspeita'), ep('alta_demanda')] });
  assert.equal(t.episodioLento(comEp), null);
  assert.equal(t.episodioPouco(comEp), null);
  assert.equal(t.episodioLento(agora({ episodios: [ep('atraso_fora_padrao')] }))?.tipo, 'atraso_fora_padrao');
  assert.equal(t.episodioPouco(agora({ episodios: [ep('demanda_abaixo_pico')] }))?.tipo, 'demanda_abaixo_pico');
});

caso('a conta da faixa soma o que a foto usou (com décimo), e a foto sem a margem gravada não mostra conta', () => {
  assert.equal(t.contaDaFoto(foto()), 'Preparo 14 + trajeto 12 + margem 15 = 41');
  assert.equal(t.contaDaFoto(foto({ preparoMin: 23.5, chuvaExtraMin: 7.5, chuva: 'sim' })), 'Preparo 23,5 + trajeto 12 + chuva 7,5 + margem 15 = 58');
  assert.equal(t.contaDaFoto(foto({ margemMin: null })), null);
  assert.equal(t.contaDaFoto(foto({ trajetoMin: null })), null);
  assert.equal(t.minutos(12), '12');
  assert.equal(t.minutos(23.46), '23,5');
  assert.equal(t.minutos(null), '—');
  assert.equal(t.motivoDaFoto(foto({ regime: 'alta' })), 'muitos pedidos');
  assert.equal(t.motivoDaFoto(foto({ carga: 3 })), 'movimento tranquilo');
});

caso('as horas da faixa e da chuva saem no fuso da loja, seja qual for o relógio do computador', () => {
  assert.equal(t.hhmm('2026-12-07T00:10:00.000Z'), '21:10');
  assert.equal(t.ddmm('2026-12-07T01:00:00.000Z'), '06/12');
  const chuva = { id: 'c', desde: '2026-12-07T00:10:00.000Z', ate: '2026-12-07T02:10:00.000Z', fonte: 'botao' };
  assert.equal(t.textoDaChuva(chuva, 10), 'Chovendo desde 21:10 · vale até 23:10 · +10 min no trajeto');
  assert.match(t.textoDaChuva({ ...chuva, fonte: 'inmet' }, 10), /^Chuva medida pela estação do INMET desde 21:10 · \+10 min no trajeto/);
  assert.equal(t.textoDaChuva(null, 10), null);
  // O botão vale o que o servidor diz (2 h): a tela só escreve o "vale até" que veio.
  assert.equal(s.CHUVA_VALE_MIN, 120);
});

caso('"Ver os canais" diz só o que o Regem sabe (a pausa dele), sem dizer que o canal está aberto', () => {
  assert.equal(
    t.textoDosCanais([
      { canal: 'cardapio', nome: 'Cardápio digital', disponivel: true, pausa: null },
      { canal: 'ifood', nome: 'iFood', disponivel: true, pausa: { volta: { hora: '21:25' } } },
    ]),
    'Agora: Cardápio digital sem pausa do Regem · iFood pausado pelo Regem até 21:25. Confira também no app de cada canal se a loja está aberta lá.',
  );
  assert.match(t.textoDosCanais(null), /Não deu para ler os canais/);
});

rmSync(tmp, { recursive: true, force: true });
if (falhas.length) {
  console.log(`\n${falhas.length} caso(s) reprovado(s): ${falhas.join('; ')}`);
  process.exit(1);
}
console.log(`\ncheck:tempo-estimado — ${n} casos ok`);

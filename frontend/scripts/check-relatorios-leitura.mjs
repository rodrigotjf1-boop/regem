// Confere as correções da auditoria de Relatórios, rodada 1, frente E (leitura na tela), nas TELAS de verdade, sem
// navegador — cada componente roda com um React falso que guarda o estado dos ganchos (`scripts/tela-falsa.mjs`):
//  · REL-R1-14 — o CSV da Curva ABC sai das linhas que a tabela mostra: a busca, a classe e a ordem escolhidas.
//  · REL-R1-15 — o Mapa de calor: cada leitura presa ao período e à loja que a pediram; a resposta atrasada de outro período
//    é descartada; até a 1ª resposta do período novo, "carregando" (nunca os números velhos sob o título novo); o CSV também.
//  · REL-R1-16 — Relatórios de entrega: carregando × erro × vazio; a 1ª leitura com 503 mostra o erro com "Tentar de novo"
//    (nunca "Sem entregas" nem indicadores zerados); o "Atualizar" que falha fica com os números de antes e o aviso.
//  · REL-R1-17 — Relatórios de entrega: Hoje, Semana e Mês pelo dia da LOJA, o mesmo instante em três fusos de navegador.
//  · REL-R1-18 — o leitor compartilhado das abas (`useLeitura`): a atualização da MESMA chave que falha de passagem guarda a
//    última leitura boa e avisa; outra chave ou uma recusa (403/404) esquecem; a resposta velha não pinta a nova. E o
//    `Parte` (as 11 abas) mostra o aviso sem tirar o conteúdo do lugar.
// Uso: npm run check:relatorios-leitura
import assert from 'node:assert/strict';
import {
  ARQUIVO_DAS_ENTREGAS,
  ApiError,
  React,
  ROTEADOR,
  acharPeloTexto,
  comRelogio,
  criarTela,
  elementos,
  esvaziar,
  ganchos,
  leiturasFalsas,
  lerFonte,
  modulo,
  semAcento,
  telaDeEntregas,
  textoDe,
  useLeitura,
} from './tela-falsa.mjs';

let n = 0;
const falhas = [];
async function caso(nome, fn) {
  try {
    await fn();
    n++;
  } catch (e) {
    falhas.push(nome);
    console.error(`✗ ${nome}\n  ${e instanceof Error ? e.message : e}`);
  }
}

const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const { rs, plural } = modulo('components/relatorios/formatos.ts', ['rs', 'plural'], { brl });
const indisponivel = () => new ApiError({ status: 503, message: 'Serviço indisponível.' });

// ═══ REL-R1-18 — o leitor compartilhado das abas ══════════════════════════════════════════════════════════════════════
/** Um componente que só usa o leitor e devolve o que ele dá. */
const Sonda = (p) => useLeitura(p.buscar, p.chave, p.ligada ?? true, p.versao ?? 0);

await caso('REL-R1-18: o "Atualizar" do mesmo período e loja que falha (503) fica com os números da última leitura e avisa', async () => {
  const api = leiturasFalsas();
  const tela = criarTela().montar(Sonda, { buscar: api.ler, chave: 'p1|loja', versao: 0 });
  api.pedidos[0].resolver({ total: 6 });
  await esvaziar();
  assert.deepEqual(tela.arvore().dados, { total: 6 });

  tela.mudarProps({ buscar: api.ler, chave: 'p1|loja', versao: 1 }); // "Atualizar"
  assert.equal(api.pedidos.length, 2);
  assert.deepEqual(tela.arvore().dados, { total: 6 }, 'enquanto atualiza, os números continuam');
  assert.equal(tela.arvore().carregando, true);
  api.pedidos[1].recusar(indisponivel());
  await esvaziar();
  const l = tela.arvore();
  assert.deepEqual(l.dados, { total: 6 }, 'a falha não apaga os números confirmados');
  assert.equal(l.erro, '', 'não é o erro de "não veio" — há o que mostrar');
  assert.equal(l.falhaAoAtualizar, 'Serviço indisponível.', 'o aviso de que não conseguiu atualizar');
  assert.equal(l.carregando, false);

  // "Tentar de novo" (o botão do aviso): enquanto tenta, o aviso e os números ficam; deu certo, o aviso sai.
  l.recarregar();
  assert.equal(tela.arvore().falhaAoAtualizar, 'Serviço indisponível.');
  assert.equal(tela.arvore().carregando, true);
  api.pedidos[2].resolver({ total: 7 });
  await esvaziar();
  assert.deepEqual(tela.arvore().dados, { total: 7 });
  assert.equal(tela.arvore().falhaAoAtualizar, '');

  // Sem rede (status 0) também é de passagem.
  tela.mudarProps({ buscar: api.ler, chave: 'p1|loja', versao: 2 });
  api.pedidos[3].recusar(new ApiError({ status: 0, code: 'NETWORK', message: 'Sem conexão com o servidor. Verifique a internet.' }));
  await esvaziar();
  assert.deepEqual(tela.arvore().dados, { total: 7 });
  assert.match(tela.arvore().falhaAoAtualizar, /Sem conexão/);
});

await caso('REL-R1-18: outro período ou loja (outra chave) esquece a leitura anterior — e a falha dele é erro, não os números velhos', async () => {
  const api = leiturasFalsas();
  const tela = criarTela().montar(Sonda, { buscar: api.ler, chave: 'p1|loja' });
  api.pedidos[0].resolver({ total: 6 });
  await esvaziar();
  tela.mudarProps({ buscar: api.ler, chave: 'p1|total' }); // "Somar todas as lojas"
  assert.equal(tela.arvore().dados, null, 'outra loja: nada de antes na tela');
  assert.equal(tela.arvore().carregando, true);
  api.pedidos[1].recusar(indisponivel());
  await esvaziar();
  assert.equal(tela.arvore().dados, null);
  assert.equal(tela.arvore().erro, 'Serviço indisponível.');
  assert.equal(tela.arvore().falhaAoAtualizar, '');
});

await caso('REL-R1-18: uma RECUSA ao atualizar (403 sem acesso, 404) invalida os números guardados', async () => {
  for (const [status, semAcesso] of [[403, true], [404, false]]) {
    const api = leiturasFalsas();
    const tela = criarTela().montar(Sonda, { buscar: api.ler, chave: 'p1|loja', versao: 0 });
    api.pedidos[0].resolver({ total: 6 });
    await esvaziar();
    tela.mudarProps({ buscar: api.ler, chave: 'p1|loja', versao: 1 });
    api.pedidos[1].recusar(new ApiError({ status, message: 'Seu perfil de acesso não permite esta ação.' }));
    await esvaziar();
    assert.equal(tela.arvore().dados, null, `${status}: nada de antes na tela`);
    assert.equal(tela.arvore().semAcesso, semAcesso, `${status}: sem acesso`);
    assert.equal(tela.arvore().falhaAoAtualizar, '');
  }
});

await caso('REL-R1-18: só a leitura mais nova vale — a resposta (ou a falha) atrasada de outra chave não pinta a tela', async () => {
  const api = leiturasFalsas();
  const tela = criarTela().montar(Sonda, { buscar: api.ler, chave: 'p30' });
  tela.mudarProps({ buscar: api.ler, chave: 'p7' });
  api.pedidos[1].resolver({ total: 7 });
  await esvaziar();
  api.pedidos[0].resolver({ total: 30 });
  await esvaziar();
  assert.deepEqual(tela.arvore().dados, { total: 7 });
  tela.mudarProps({ buscar: api.ler, chave: 'p90' });
  tela.mudarProps({ buscar: api.ler, chave: 'p1' });
  api.pedidos[3].resolver({ total: 1 });
  await esvaziar();
  api.pedidos[2].recusar(indisponivel());
  await esvaziar();
  assert.deepEqual(tela.arvore().dados, { total: 1 });
  assert.equal(tela.arvore().erro, '');
});

await caso('REL-R1-18: o `Parte` (as 11 abas) mostra o aviso em cima do conteúdo, no mesmo lugar, com "Tentar de novo"', () => {
  const { Parte } = modulo('components/relatorios/bloco.tsx', ['Parte'], {
    React,
    ...ganchos,
    ErroDeLeitura: 'ErroDeLeitura',
    AvisoDeAtualizacao: 'AvisoDeAtualizacao',
    SkeletonList: 'SkeletonList',
  });
  const recarregar = () => {};
  const base = { dados: { total: 6 }, erro: '', semAcesso: false, carregando: false, falhaAoAtualizar: '', recarregar };
  const filho = (d) => React.createElement('Conteudo', { total: d.total });
  const comAviso = Parte({ leitura: { ...base, falhaAoAtualizar: 'Serviço indisponível.' }, oQue: 'as vendas do período', children: filho });
  const aviso = elementos(comAviso).find((e) => e.type === 'AvisoDeAtualizacao');
  assert.ok(aviso, 'o aviso de que não atualizou');
  assert.equal(aviso.props.oQue, 'as vendas do período');
  assert.equal(aviso.props.motivo, 'Serviço indisponível.');
  assert.equal(aviso.props.aoTentar, recarregar, '"Tentar de novo" relê');
  assert.ok(!elementos(comAviso).some((e) => e.type === 'ErroDeLeitura'), 'não é o erro de "não veio"');
  assert.equal(elementos(comAviso).find((e) => e.type === 'Conteudo')?.props.total, 6, 'os números da última leitura continuam');
  // O conteúdo na MESMA posição com e sem o aviso: o React não remonta (a busca e os filtros da Curva ABC ficam).
  const semAviso = Parte({ leitura: base, oQue: 'as vendas do período', children: filho });
  assert.equal(comAviso.filhos[1]?.type, 'Conteudo');
  assert.equal(semAviso.filhos[1]?.type, 'Conteudo');
  assert.equal(semAviso.filhos[0], null);
});

await caso('REL-R1-18: Turnos, Fidelidades e Cashbacks (que leem sem o `Parte`) também avisam', () => {
  assert.match(lerFonte('components/relatorios/abas/aba-turnos.tsx'), /\{leitura\.falhaAoAtualizar && <AvisoDeAtualizacao oQue="os turnos" motivo=\{leitura\.falhaAoAtualizar\} aoTentar=\{leitura\.recarregar\}/);
  assert.match(lerFonte('components/relatorios/abas/aba-resgates.tsx'), /\{leitura\.falhaAoAtualizar && <AvisoDeAtualizacao oQue=\{tipo\.oQue\} motivo=\{leitura\.falhaAoAtualizar\} aoTentar=\{leitura\.recarregar\}/);
});

// ═══ REL-R1-14 — o CSV da Curva ABC ═══════════════════════════════════════════════════════════════════════════════════
function telaDaCurva(itens, verFin = true) {
  const { CurvaAbc } = modulo('components/relatorios/curva-abc.tsx', ['CurvaAbc'], {
    React,
    ...ganchos,
    FiltroBusca: 'FiltroBusca',
    FiltroSelect: 'FiltroSelect',
    Filtros: 'Filtros',
    Situacoes: 'Situacoes',
    Vazio: 'Vazio',
    semAcento,
    texto2: '',
    Bloco: 'Bloco',
    BotaoCsv: 'BotaoCsv',
    SemDados: 'SemDados',
    TabelaCurta: 'TabelaCurta',
    plural,
    rs,
  });
  const tela = criarTela().montar(CurvaAbc, { itens, verFin });
  const achar = (tipo, id) => elementos(tela.arvore()).find((e) => e.type === tipo && (!id || e.props.id === id));
  return {
    tela,
    buscar: (t) => achar('FiltroBusca', 'abc-busca').props.aoMudar(t),
    classe: (i) => achar('Situacoes').props.aoMudar(i),
    ordem: (o) => achar('FiltroSelect', 'abc-ordem').props.aoMudar(o),
    csv: () => achar('BotaoCsv')?.props.linhas ?? [],
    tabela: () => (achar('TabelaCurta')?.props.linhas ?? []).map((p) => p.descricao),
    situacoes: () => achar('Situacoes').props.base.length,
  };
}
const produto = (descricao, classe, qtd, faturamento, pct) => ({
  descricao, classe, qtd, bruto: faturamento, desconto: 0, faturamento, custo: faturamento / 2, lucro: faturamento / 2, margemPct: 50, pct,
});

await caso('REL-R1-14: com "Hambúrguer A" e "Suco B", a busca "hambúrguer" exporta UMA linha (a da tabela)', () => {
  const c = telaDaCurva([produto('Hambúrguer A', 'A', 2, 80, 72.7), produto('Suco B', 'C', 3, 30, 27.3)]);
  assert.deepEqual(c.csv().map((l) => l.produto), ['Hambúrguer A', 'Suco B'], 'sem busca: as duas');
  c.buscar('hambúrguer');
  assert.deepEqual(c.tabela(), ['Hambúrguer A']);
  assert.deepEqual(c.csv().map((l) => l.produto), ['Hambúrguer A'], 'o CSV com a busca da tela');
  assert.equal(c.csv()[0].faturamento, 80);
});

await caso('REL-R1-14: o CSV segue a classe escolhida e a ordem da tabela (faturamento, quantidade, nome)', () => {
  const c = telaDaCurva([
    produto('Suco B', 'C', 30, 30, 10),
    produto('Hambúrguer A', 'A', 2, 180, 60),
    produto('Hambúrguer Duplo', 'B', 9, 90, 30),
  ]);
  const igual = (msg) => assert.deepEqual(c.csv().map((l) => l.produto), c.tabela(), `${msg}: o CSV na ordem da tabela`);
  assert.deepEqual(c.tabela(), ['Hambúrguer A', 'Hambúrguer Duplo', 'Suco B']);
  igual('faturamento');
  c.buscar('hamburguer'); // sem acento também acha
  assert.deepEqual(c.tabela(), ['Hambúrguer A', 'Hambúrguer Duplo']);
  igual('busca');
  c.ordem('qtd');
  assert.deepEqual(c.tabela(), ['Hambúrguer Duplo', 'Hambúrguer A']);
  igual('quantidade');
  c.classe(1); // B
  assert.deepEqual(c.tabela(), ['Hambúrguer Duplo']);
  igual('classe B');
  assert.equal(c.csv()[0].classe, 'B');
  assert.equal(c.situacoes(), 2, 'a contagem das situações é a da busca (a classe não entra nela)');
  c.classe(-1);
  c.buscar('');
  c.ordem('produto');
  assert.deepEqual(c.tabela(), ['Hambúrguer A', 'Hambúrguer Duplo', 'Suco B']);
  igual('nome');
});

await caso('REL-R1-14: sem "Ver valores em R$", o CSV filtrado continua sem as colunas de valor', () => {
  const c = telaDaCurva([produto('Hambúrguer A', 'A', 2, 80, 72.7), produto('Suco B', 'C', 3, 30, 27.3)], false);
  c.buscar('suco');
  assert.deepEqual(c.csv(), [{ classe: 'C', produto: 'Suco B', quantidade: 3, '% do total': 27.3 }]);
});

// ═══ REL-R1-15 — o Mapa de calor ══════════════════════════════════════════════════════════════════════════════════════
function telaDoMapa() {
  const api = leiturasFalsas();
  const csv = [];
  const { MapaCalorDeliveryPage } = modulo('app/relatorios/delivery/page.tsx', ['MapaCalorDeliveryPage'], {
    React,
    ...ganchos,
    Link: 'Link',
    useRouter: () => ROTEADOR,
    ArrowLeft: 'ArrowLeft',
    Download: 'Download',
    api: { deliveryMapaCalor: (...a) => api.ler(...a) },
    getCategoria: () => 'presidente',
    getToken: () => 'token',
    baixarCsv: (nome, linhas) => csv.push({ nome, linhas }),
    Shell: 'Shell',
    Button: 'Button',
    Card: 'Card',
    SkeletonList: 'SkeletonList',
    FiltroBusca: 'FiltroBusca',
    Filtros: 'Filtros',
    ListaDados: 'ListaDados',
    TituloLista: 'TituloLista',
    Vazio: 'Vazio',
    brl,
    semAcento,
    texto2: '',
    ErroDeLeitura: 'ErroDeLeitura',
    Indicadores: 'Indicadores',
    useEscopoDeLoja: () => ({ podeTotal: false, total: false, mudarTotal() {}, texto: 'loja Matriz', opcao: undefined }),
    useLeitura,
    SemDados: 'SemDados',
  });
  const tela = criarTela().montar(MapaCalorDeliveryPage, {});
  const ver = () => {
    const a = tela.arvore();
    const indicadores = elementos(a).find((e) => e.type === 'Indicadores');
    return {
      pedidos: indicadores?.props.itens.find((k) => k?.rotulo === 'Pedidos no período')?.valor ?? null,
      status: textoDe(elementos(a).find((e) => e.type === 'p' && e.props.role === 'status')),
      esqueleto: elementos(a).some((e) => e.type === 'SkeletonList'),
      erro: elementos(a).find((e) => e.type === 'ErroDeLeitura') ?? null,
    };
  };
  return { tela, pedidos: api.pedidos, csv, ver, tocar: (texto) => acharPeloTexto(tela.arvore(), 'button', texto).props.onClick() };
}
const mapa = (pedidos, bairro) => ({
  geral: { pedidos, bairros: 1, ticketMedio: 50, taxaMedia: 7 },
  bairros: [{ bairro, pedidos, pct: 100, receita: pedidos * 50, ticketMedio: 50, taxaMedia: 7 }],
});

await caso('REL-R1-15: 30 dias → 7 dias com a 1ª leitura no caminho: a resposta de 7 chega antes e a de 30 depois — fica 7', async () => {
  const m = telaDoMapa();
  assert.deepEqual(m.pedidos.map((p) => p.args), [[30, false]]);
  m.tocar('7 dias');
  assert.deepEqual(m.pedidos.map((p) => p.args), [[30, false], [7, false]]);
  // Nada respondeu ainda: o título novo, "carregando…", e nenhum número na tela.
  assert.equal(m.ver().pedidos, null);
  assert.ok(m.ver().esqueleto);
  assert.match(m.ver().status, /últimos 7 dias · loja Matriz · carregando…/);
  m.pedidos[1].resolver(mapa(7, 'Centro'));
  await esvaziar();
  assert.equal(m.ver().pedidos, '7');
  assert.doesNotMatch(m.ver().status, /carregando/);
  m.pedidos[0].resolver(mapa(30, 'Bairro de 30 dias')); // a resposta atrasada do período anterior
  await esvaziar();
  assert.equal(m.ver().pedidos, '7', 'a resposta de 30 dias chegou depois e foi descartada');
  assert.match(m.ver().status, /últimos 7 dias/);
  // O CSV leva o que a tela mostra: o recorte de 7 dias.
  acharPeloTexto(m.tela.arvore(), 'Button', 'Exportar CSV').props.onClick();
  assert.deepEqual(m.csv.at(-1).linhas.map((l) => [l.bairro, l.pedidos]), [['Centro', 7]]);
});

await caso('REL-R1-15: trocar para 90 dias com 7 na tela — até a resposta de 90, "carregando", nunca os números de 7 sob "90 dias"', async () => {
  const m = telaDoMapa();
  m.pedidos[0].resolver(mapa(30, 'Centro'));
  await esvaziar();
  assert.equal(m.ver().pedidos, '30');
  m.tocar('90 dias');
  assert.equal(m.ver().pedidos, null, 'os números de 30 dias saem da tela');
  assert.ok(m.ver().esqueleto);
  assert.match(m.ver().status, /últimos 90 dias · loja Matriz · carregando…/);
  assert.equal(elementos(m.tela.arvore()).some((e) => e.type === 'Button' && textoDe(e).includes('Exportar CSV')), false, 'sem CSV de outro recorte');
  // A leitura de 90 falha: o erro com "Tentar de novo" (a de 30 que estava na tela não volta).
  m.pedidos[1].recusar(indisponivel());
  await esvaziar();
  assert.ok(m.ver().erro, 'o erro com "Tentar de novo"');
  assert.equal(m.ver().pedidos, null);
  m.ver().erro.props.aoTentar();
  m.pedidos[2].resolver(mapa(90, 'Centro'));
  await esvaziar();
  assert.equal(m.ver().pedidos, '90');
  assert.equal(m.ver().erro, null);
});

// ═══ REL-R1-16 — Relatórios de entrega: carregando, erro, vazio ═══════════════════════════════════════════════════════
const entregas = (n) => ({
  periodo: { inicio: '2026-12-02', fim: '2026-12-02' },
  verFinanceiro: true,
  entregadores: n ? [{ colaboradorId: 'm1', nome: 'Moto Um', entregas: n, dias: 1, ganhosCentavos: 800 * n, tempoMedioSeg: 1200, ciclos: 1, bairros: [] }] : [],
  totais: { entregadores: n ? 1 : 0, entregas: n, ganhosCentavos: 800 * n, tempoMedioSeg: n ? 1200 : null },
});
/** O número grande de um indicador (o cartão cujo primeiro texto é `rotulo`). */
function cartao(arvore, rotulo) {
  for (const c of elementos(arvore).filter((e) => e.type === 'Card')) {
    const ps = c.filhos.filter((f) => f && typeof f === 'object' && f.type === 'p');
    if (ps.length >= 2 && textoDe(ps[0]).trim() === rotulo) return textoDe(ps[1]).trim();
  }
  return null;
}

await caso('REL-R1-16: a 1ª leitura com 503 mostra o erro com "Tentar de novo" — nunca "Sem entregas" nem indicadores zerados', async () => {
  const e = telaDeEntregas();
  assert.equal(e.pedidos.length, 1);
  // Esperando: nada de zero nem de "Sem entregas".
  assert.equal(cartao(e.tela.arvore(), 'Entregas'), '—');
  assert.match(textoDe(e.tela.arvore()), /Carregando…/);
  assert.doesNotMatch(textoDe(e.tela.arvore()), /Sem entregas no período selecionado\./);
  e.pedidos[0].recusar(indisponivel());
  await esvaziar();
  const a = e.tela.arvore();
  const erro = elementos(a).find((x) => x.type === 'ErroDeLeitura');
  assert.ok(erro, 'o erro com "Tentar de novo"');
  assert.equal(erro.props.motivo, 'Serviço indisponível.');
  assert.doesNotMatch(textoDe(a), /Sem entregas no período selecionado\./, 'falha não é "vazio"');
  assert.equal(cartao(a, 'Entregas'), '—', 'sem contagem confirmada, nada de 0');
  assert.equal(cartao(a, 'Ganhos no período'), '—');
  assert.deepEqual(e.toasts, []);
  // "Tentar de novo" relê; deu certo, os números.
  erro.props.aoTentar();
  assert.equal(e.pedidos.length, 2);
  e.pedidos[1].resolver(entregas(3));
  await esvaziar();
  assert.equal(cartao(e.tela.arvore(), 'Entregas'), '3');
  assert.ok(!elementos(e.tela.arvore()).some((x) => x.type === 'ErroDeLeitura'));
});

await caso('REL-R1-16: o "Atualizar" do mesmo período que falha fica com os números de antes, com o aviso', async () => {
  const e = telaDeEntregas();
  e.pedidos[0].resolver(entregas(3));
  await esvaziar();
  acharPeloTexto(e.tela.arvore(), 'Button', 'Atualizar').props.onClick();
  assert.equal(e.pedidos.length, 2);
  e.pedidos[1].recusar(indisponivel());
  await esvaziar();
  const a = e.tela.arvore();
  assert.equal(cartao(a, 'Entregas'), '3', 'os números confirmados ficam');
  assert.ok(elementos(a).some((x) => x.type === 'AvisoDeAtualizacao' && x.props.motivo === 'Serviço indisponível.'), 'o aviso de que não atualizou');
  assert.ok(!elementos(a).some((x) => x.type === 'ErroDeLeitura'));
});

await caso('REL-R1-16: o vazio só com a leitura confirmada — "Sem entregas" e 0', async () => {
  const e = telaDeEntregas();
  e.pedidos[0].resolver(entregas(0));
  await esvaziar();
  const a = e.tela.arvore();
  assert.match(textoDe(a), /Sem entregas no período selecionado\./);
  assert.equal(cartao(a, 'Entregas'), '0');
  assert.ok(!elementos(a).some((x) => x.type === 'ErroDeLeitura' || x.type === 'AvisoDeAtualizacao'));
});

// ═══ REL-R1-17 — Hoje, Semana e Mês pelo dia da loja ══════════════════════════════════════════════════════════════════
const FUSOS = ['UTC', 'America/Sao_Paulo', 'Asia/Tokyo'];
async function periodoPedido(instante, fuso, atalho) {
  return comRelogio(instante, fuso, async () => {
    const e = telaDeEntregas();
    if (atalho !== 'Hoje') acharPeloTexto(e.tela.arvore(), 'button', atalho).props.onClick();
    return e.pedidos.at(-1)?.args;
  });
}

await caso('REL-R1-17: 03/12/2026 01:30 UTC (22:30 de 02/12 em São Paulo): "Hoje" pede 02/12 — em UTC, em São Paulo e em Tóquio', async () => {
  for (const fuso of FUSOS) {
    assert.deepEqual(await periodoPedido('2026-12-03T01:30:00Z', fuso, 'Hoje'), ['2026-12-02', '2026-12-02', false], `navegador em ${fuso}`);
    assert.deepEqual(await periodoPedido('2026-12-03T01:30:00Z', fuso, 'Mês'), ['2026-12-01', '2026-12-02', false], `Mês, navegador em ${fuso}`);
  }
});

await caso('REL-R1-17: Semana e Mês na virada — domingo à noite em São Paulo e o último dia do mês', async () => {
  for (const fuso of FUSOS) {
    // 07/12/2026 01:30 UTC = domingo, 06/12, 22:30 em São Paulo: a semana de segunda 30/11 a domingo 06/12.
    assert.deepEqual(await periodoPedido('2026-12-07T01:30:00Z', fuso, 'Semana'), ['2026-11-30', '2026-12-06', false], `Semana, ${fuso}`);
    // 01/12/2026 01:30 UTC = 30/11, 22:30 em São Paulo: o mês é novembro.
    assert.deepEqual(await periodoPedido('2026-12-01T01:30:00Z', fuso, 'Mês'), ['2026-11-01', '2026-11-30', false], `Mês, ${fuso}`);
  }
});

await caso('REL-R1-17: a tela não monta a data pelo relógio do computador', () => {
  // A parte "Por entregador" mora no componente (AE-15); a página das partes também não monta data nenhuma.
  const fonte = lerFonte(ARQUIVO_DAS_ENTREGAS);
  assert.doesNotMatch(fonte, /\.getFullYear\(\)|\.getMonth\(\)|\.getDate\(\)|\.getDay\(\)|toISOString\(\)/);
  assert.match(fonte, /atalhoDePeriodoNaLoja\(preset, agora\)/);
  assert.doesNotMatch(lerFonte('app/delivery/relatorios/page.tsx'), /\.getFullYear\(\)|\.getMonth\(\)|\.getDate\(\)|\.getDay\(\)|toISOString\(\)|new Date\(/);
});

if (falhas.length) {
  console.error(`check-relatorios-leitura: ${falhas.length} caso(s) reprovado(s), ${n} ok`);
  process.exitCode = 1;
} else console.log(`check-relatorios-leitura: ${n} casos ok`);

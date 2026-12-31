// ROTEIRO — Mister › Para você (AG2, mig 595; protótipo mockups/regem-mister-para-voce.html, aprovado pelo dono em 20/12/2026 com as
// recomendadas, CP-1 a CP-9). Com a API simulada (o filtro, a contagem e o que cada botão grava como o servidor faz):
//  • o Mister ABRE em "Para você" (presidente e gerente), com o número ao lado do nome da parte; o gerente vê só a loja dele, sem
//    "O que o Mister faz por você" (e a tela nem pede), e em "Jeito e memória" só o que é dele ("O que ele aprendeu de mim" e "Quando
//    ele pode falar"); o quadro das áreas e o perfil têm o roteiro deles (`mister-quadro-e-perfil.mjs`);
//  • o cartão: até quando responder, o que acontece sem resposta, "um toque" × "pede o PIN", o obrigatório sem "Agora não" nem "Não me
//    mande isso", o instante e o dia escritos no fuso da loja;
//  • cada ação com o CORPO que sai: o toque (resposta curta = aviso rápido; comprida = diálogo, com o botão da continuação), Ciente,
//    "Agora não" (o "último dia" só com folga), "Não me mande isso" ("Só este caso" não existe na sugestão), "Fez falta", "Montar de
//    novo", e o PIN de aprovação (errado, certo, fazendo → feito), com o campo que o navegador não guarda e a frase secreta antes dele;
//  • quem não criou o PIN de aprovação (D-AG-63): cria dali mesmo, com a senha, e a autorização continua; sem a frase, o campo não abre;
//  • filtros no servidor (a busca espera parar de digitar), os vazios, o erro com "Tentar de novo", a releitura que falha guardando a
//    lista, a resposta atrasada de um filtro que não pinta o outro (V64), os avisos pausados e a pessoa sem WhatsApp ligado;
//  • "Quando ele pode falar": ligar, mudar a hora, horas iguais, desligar e "Voltar a mandar";
//  • a conversa com o Mister na tela: abrir, mandar com Enter (Shift+Enter quebra a linha), esperar a resposta, a falha que guarda o
//    texto e repete com a MESMA chave (V149), os botões, o PIN na própria tela, o gráfico e o PDF com o login, as mais antigas, "Falar
//    disto" com o assunto do cartão, a conversa vazia, o Mister fora do ar, sem WhatsApp ligado e o erro com "Tentar de novo";
//  • o pedido de plano ao Liame (P55, mig 603): montando, pronto com "Abrir no Liame" (só o endereço https, fora do Regem), não deu,
//    vencido e "já havia", com o toque que sai em cada botão;
//  • o número no Painel, que só aparece com algo esperando e com o módulo ligado;
//  • em 16 larguras: a tela, os três diálogos, a gaveta, o PIN, a conversa e "Quando ele pode falar", cada um ABERTO, sem barra para o lado, nada fora
//    da janela, nenhum texto vazando ou esmagado (V45, ERR-1748, ERR-1822) e o Esc fechando.
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { R as DO_QUADRO_E_DO_PERFIL } from './mister-quadro-e-perfil-simulado.mjs';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Ana Souza', sub: 'c1', colaboradorId: 'c1' });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Carlos Lima', sub: 'c2', colaboradorId: 'c2' });
const FOTOS = [375, 1440];

const agora = Date.now();
const emMin = (m) => new Date(agora + m * 60000).toISOString();
const diaSP = (n) => new Date(Date.parse(`${new Date(agora).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LOJAS = [{ id: 'l1', nome: 'Loja Centro' }, { id: 'l2', nome: 'Loja Vila Nova' }];

const cartao = (n, fonte, o) => ({
  id: `${fonte}:${uuid(n)}`, fonte, situacao: 'espera', tipo: 'x', area: null, unidadeId: 'l1', loja: 'Loja Centro', obrigatorio: false, titulo: '', porque: null,
  desde: emMin(-90), ate: null, semResposta: null, nota: null, botoes: [], podeCiente: false, podeAgoraNao: false, podeCalar: false, podeRefazer: false, perguntaSeFezFalta: false, ...o,
});
const SERVIDOR = `aviso:${uuid(1)}`;
const PIN = `proposta:${uuid(2)}`;
const BOLETO = `aviso:${uuid(3)}`;
const PARADO = `aviso:${uuid(4)}`;
const NOTA = `documento:${uuid(5)}`;
const SUGESTAO = `sugestao:${uuid(6)}`;
const GUARDADO = `aviso:${uuid(9)}`;
const CARTOES = () => [
  cartao(1, 'aviso', { tipo: 'servidor_sem_sinal', area: 'Tecnologia e dados', obrigatorio: true, titulo: 'O computador do Regem na loja parou de responder', porque: 'Há 3 pedidos esperando. Veja se ele está ligado e com internet.', semResposta: 'às 23:40 vai também para Suporte da DMS', botoes: [{ id: `av:${uuid(1)}:como`, titulo: 'Como resolver', nivel: 'toque' }], podeCiente: true }),
  cartao(2, 'proposta', { tipo: 'cancelar_pedido', area: 'Delivery e aplicativos', titulo: 'Cancelar o pedido 1034 e devolver o Pix', porque: 'A Carla Mendes pediu pela conversa. O valor volta para o cliente.', ate: emMin(12), semResposta: 'o pedido vence e nada é feito', botoes: [{ id: `pin:${uuid(2)}`, titulo: 'Conferir e autorizar', nivel: 'pin' }] }),
  cartao(3, 'aviso', { tipo: 'boleto_vencendo', area: 'Financeiro', titulo: 'O boleto da Frios Serra Azul vence na sexta', porque: 'R$ 1.240,00. A linha digitável foi no WhatsApp.', ate: diaSP(5), semResposta: 'continua aberto até se resolver', botoes: [{ id: `pg:${uuid(3)}`, titulo: 'Já paguei', nivel: 'toque' }], podeCiente: true, podeAgoraNao: true, podeCalar: true }),
  cartao(4, 'aviso', { tipo: 'pedido_parado', area: 'Delivery e aplicativos', unidadeId: 'l2', loja: 'Loja Vila Nova', titulo: 'Pedido 2051 parado há 24 minutos na produção', semResposta: 'continua aberto até se resolver', botoes: [{ id: `av:${uuid(4)}:ver`, titulo: 'Ver o pedido', nivel: 'toque' }], podeCiente: true, podeAgoraNao: true, podeCalar: true }),
  cartao(5, 'documento', { tipo: 'nota', area: 'Compras', titulo: 'Confira antes de eu lançar: a nota de Distribuidora Modelo, R$ 3.480,00', porque: 'É a foto que você mandou. Nada entra nas contas nem no estoque sem o seu toque.', semResposta: 'a nota continua fora do estoque e das contas a pagar', botoes: [{ id: `doc:lancar:${uuid(5)}`, titulo: 'Lançar', nivel: 'toque' }, { id: `doc:outra:${uuid(5)}`, titulo: 'Não lançar', nivel: 'toque' }] }),
  cartao(6, 'sugestao', { tipo: 'descarte_no_dia_da_semana', area: 'Estoque', titulo: 'Toda segunda a loja descarta pão brioche', porque: 'Foram 4 segundas seguidas, cerca de 18 unidades cada.', semResposta: 'nada muda', botoes: [{ id: `pd:${uuid(6)}:sim`, titulo: 'Me lembre no domingo', nivel: 'toque' }], podeCalar: true }),
  cartao(7, 'aviso', { situacao: 'andamento', tipo: 'impressora', area: 'Tecnologia e dados', titulo: 'Impressora Cozinha parada', nota: 'Volto a falar disto em 21/12, às 08:30.' }),
  cartao(8, 'proposta', { situacao: 'feita', tipo: 'imprimir_teste', area: 'Tecnologia e dados', titulo: 'Imprimir um teste na Cozinha', porque: 'A folha de teste saiu. Respondido às 10:12 de 19/12.' }),
  cartao(9, 'aviso', { situacao: 'guardado', tipo: 'canal_desconectado', area: 'Delivery e aplicativos', titulo: 'A 99 ficou 40 minutos fora do ar', nota: 'Aconteceu no seu horário de ficar quieto.', perguntaSeFezFalta: true }),
  cartao(10, 'proposta', { situacao: 'vencida', tipo: 'criar_cupom', area: 'Marketing', titulo: 'Criar o cupom VOLTA10', nota: 'Venceu sem resposta, e nada foi feito. Se ainda fizer sentido, peça de novo pela conversa.' }),
];
// O pedido do próximo plano de conteúdo (P55, mig 603), como `cartaoDoPedido` (backend, `mister-pedido-plano.ts`) monta cada situação.
const LINK_DO_PLANO = 'https://liame.exemplo.test/planos/novo-plano-de-conteudo-de-fevereiro';
const PLANO_PRONTO = `plano:${uuid(21)}`;
const PLANO_NAO_DEU = `plano:${uuid(22)}`;
const PLANO_VENCIDO = `plano:${uuid(23)}`;
const PLANO_MONTANDO = `plano:${uuid(24)}`;
const PLANO_JA_HAVIA = `plano:${uuid(25)}`;
const doPlano = (n, o) => cartao(n, 'plano', { tipo: 'marketing_pedido_plano', area: 'Marketing', ...o });
const PLANOS = () => [
  doPlano(21, { titulo: 'O plano novo está pronto para aprovar', porque: '12 postagens, de 01/02 a 28/02. Faltam 2 fotos. A aprovação é no Liame.', ate: diaSP(3), semResposta: 'nada é publicado sem a sua aprovação', botoes: [{ id: `pla:nao:${uuid(21)}`, titulo: 'Agora não', nivel: 'toque' }], link: { titulo: 'Abrir no Liame', url: LINK_DO_PLANO } }),
  doPlano(22, { unidadeId: 'l2', loja: 'Loja Vila Nova', titulo: 'O plano novo não ficou pronto', porque: 'O limite de pedidos do mês no Liame acabou. Nada mudou nas postagens de hoje.', semResposta: 'o plano de agora acaba sem o próximo', botoes: [{ id: `pla:n:${uuid(22)}`, titulo: 'Pedir de novo', nivel: 'toque' }, { id: `pla:nao:${uuid(22)}`, titulo: 'Deixar para lá', nivel: 'toque' }] }),
  doPlano(23, { titulo: 'O pedido do plano venceu', porque: 'O Liame não respondeu a tempo, e o Mister cancelou o pedido para o plano não sair fora de hora.', semResposta: 'o plano de agora acaba sem o próximo', botoes: [{ id: `pla:n:${uuid(23)}`, titulo: 'Pedir de novo', nivel: 'toque' }, { id: `pla:nao:${uuid(23)}`, titulo: 'Deixar para lá', nivel: 'toque' }] }),
  doPlano(24, { situacao: 'andamento', titulo: 'Plano de postagens: o Liame está montando', porque: 'Você pediu às 14:20, de 01/02 a 28/02. O Mister avisa quando ficar pronto.' }),
  doPlano(25, { situacao: 'feita', titulo: 'Já havia um plano esperando aprovação', porque: 'O Mister não pediu outro. A aprovação é no Liame.', link: { titulo: 'Abrir no Liame', url: 'http://liame.exemplo.test/sem-cadeado' } }),
];
const FAZ = () => ({
  tarefas: [
    { id: 'aviso:pedido_parado', titulo: 'Avisa do pedido parado na cozinha', detalhe: 'Neste mês: 6 avisos, 5 já resolvidos.', ligado: true },
    { id: 'aviso:feriado_chegando', titulo: 'Pergunta como a loja fica no feriado', detalhe: 'Desligado.', ligado: false },
    { id: 'relatorio:resumo_dia', titulo: 'Manda o resumo do dia', detalhe: 'Às 23:30, em uma mensagem só.', ligado: true },
  ],
  obrigatorios: [
    { texto: 'O computador do Regem na loja parou de responder', aQualquerHora: true },
    { texto: 'Um celular novo foi ligado ao Mister', aQualquerHora: true },
    { texto: 'O acesso de alguém foi encerrado', aQualquerHora: false },
    { texto: 'O certificado digital está vencendo', aQualquerHora: false },
    { texto: 'O Mister ficou sem a IA', aQualquerHora: false },
  ],
  iaDoMesUsd: 1.234,
});
const CALADOS = () => [
  { id: uuid(70), escopo: 'area', motivo: 'nao_mande', texto: 'Tudo de Marketing', ate: null, desde: emMin(-60 * 24 * 12) },
  { id: uuid(71), escopo: 'caso', motivo: 'agora_nao', texto: 'O boleto da Gráfica Modelo vence na terça', ate: emMin(60 * 20), desde: emMin(-60) },
];
const FRASE = 'café com pão de queijo';
const VISTA = (o = {}) => ({
  pin: { tipo: 'aprovacao', frase: FRASE }, // D-AG-63: nesta tela só vale o PIN de aprovação, com a frase secreta antes
  estado: 'proposta', empresa: 'Burger da Praça', titulo: 'Cancelar o pedido 1034', itens: ['O pedido sai da cozinha', 'O Pix de R$ 62,80 volta para o cliente'], detalhe: 'Pix pago às 20:41', valor: 62.8, botao: 'Cancelar e devolver',
  pedidoPor: 'Pedido por Ana Souza, pela conversa.', valeAte: emMin(12), valeAteHora: '21:15', restam: 5, resultado: null, concluidaHora: null, respondida: null, erro: null, versao: 'v1', ...o,
});

// O gráfico da conversa: um PNG de 1×1, entregue só a quem manda o login.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const DITA = (n, de, texto, o = {}) => ({ id: `t:${uuid(n)}`, de, onde: 'tela', em: emMin(-200 + n).replace('Z', '000Z'), texto, ...o });
const CONVERSA = () => [
  DITA(101, 'pessoa', 'Como foi ontem?', { onde: 'whatsapp' }),
  DITA(102, 'mister', 'Ontem a loja fez *61 pedidos*, 8 a mais que a sexta passada. O pico foi às 20h. Veja no Regem: https://app.exemplo.com/relatorios/vendas?de=2026-12-19&ate=2026-12-19&loja=loja-centro.', { onde: 'whatsapp' }),
  DITA(103, 'mister', '', { arquivo: { id: uuid(103), nome: 'grafico.png', tipo: 'image/png' } }),
  DITA(104, 'mister', 'O relatório do insumo.', { arquivo: { id: uuid(104), nome: 'relatorio-do-insumo-mucarela-fatiada-dezembro.pdf', tipo: 'application/pdf' } }),
  DITA(105, 'mister', 'Posso mandar uma via de teste para a impressora da Cozinha?', { botoes: [{ id: 'prop:1:sim', titulo: 'Autorizar' }, { id: 'prop:1:nao', titulo: 'Não agora' }] }),
  DITA(106, 'mister', 'Para cancelar o pedido 1034, confira e responda com o seu PIN.', { pin: PIN }),
];

/** Nenhuma barra lateral, nada fora da janela, nenhum texto vazando da própria caixa (ERR-1748), na `main` e nos painéis. */
const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        if (el.classList.contains('faixa-abas') && window.innerWidth < 640) continue; // desliza de propósito, sem barra à mostra
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    for (const el of document.querySelectorAll('main *, [role="dialog"] *')) {
      if (!el.getClientRects().length || el.closest('.faixa-abas')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.right > window.innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}" ${Math.round(r.right)}>${window.innerWidth}`);
      const cs = getComputedStyle(el);
      if (/^(SPAN|P|B|DD|DT|LABEL|H1|H2|H3|A|LI|BUTTON)$/.test(el.tagName) && el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && cs.overflowX === 'visible' && cs.display !== 'inline' && el.clientWidth > 0 && (el.textContent ?? '').trim())
        achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 24)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    // Nada passa da borda do próprio balão da conversa (o botão comprido no celular).
    for (const balao of document.querySelectorAll('[data-mensagem] > div')) {
      const borda = balao.getBoundingClientRect().right;
      for (const el of balao.querySelectorAll('button, a, img, p'))
        if (el.getBoundingClientRect().right > borda + 0.5) achados.push(`passa do balão "${(el.textContent ?? '').trim().slice(0, 24)}"`);
    }
    // Toque: botão, campo e link de ação com 40 px ou mais de altura.
    for (const el of document.querySelectorAll('main button, main input, main select, main summary, [role="dialog"] button, [role="dialog"] input')) {
      if (!el.getClientRects().length || el.closest('.faixa-abas')) continue;
      const h = el.getBoundingClientRect().height;
      if (h < 39.5) achados.push(`toque ${Math.round(h)} px em "${(el.textContent || el.id || '').trim().slice(0, 24)}"`);
    }
    return [...new Set(achados)];
  });

/** Palavra partida em duas linhas, ou 3 linhas com até 2 palavras cada (ERR-1822): as linhas contadas pelo `Range` do texto. */
const esmagados = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    for (const raiz of document.querySelectorAll(s)) {
      const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode;
        const el = t.parentElement;
        if (!el || !t.textContent.trim() || !el.getClientRects().length || el.closest('.sr-only')) continue;
        const r = document.createRange();
        r.selectNodeContents(t);
        const topos = [...new Set([...r.getClientRects()].filter((c) => c.width > 0 && c.height > 0).map((c) => Math.round(c.top)))];
        const palavras = t.textContent.trim().split(/\s+/).length;
        if (topos.length >= 3 && palavras / topos.length <= 2) achados.push(`esmagado "${t.textContent.trim().slice(0, 30)}" ${topos.length} linhas`);
        for (const m of t.textContent.matchAll(/\S+/g)) {
          const limpo = m[0].replace(/^[("“'«]+|[)"”'».,;:!?]+$/g, '');
          if (!/^[A-Za-zÀ-ÿ-]{4,}$/.test(limpo)) continue;
          const ini = m.index + m[0].indexOf(limpo);
          const rr = document.createRange();
          rr.setStart(t, ini);
          rr.setEnd(t, ini + limpo.length);
          if (new Set([...rr.getClientRects()].filter((c) => c.width > 0).map((c) => Math.round(c.top))).size > 1) achados.push(`palavra partida "${limpo}"`);
        }
      }
    }
    return [...new Set(achados)];
  }, sel);

const texto = (page, sel = 'main') => page.evaluate((s) => document.querySelector(s)?.innerText.replace(/\s+/g, ' ') ?? '', sel);
const espera = async (condicao, prazo = 6000) => {
  const fim = Date.now() + prazo;
  for (;;) {
    if (await condicao()) return true;
    if (Date.now() > fim) return false;
    await new Promise((r) => setTimeout(r, 60));
  }
};
const iguais = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export default async function roteiroMisterParaVoce({ nav, base, ok, foto, larguras }) {
  async function abrir(w, caminho, o = {}) {
    const S = {
      gerente: o.token === GERENTE, modulo: o.modulo ?? true, cartoes: o.cartoes ?? CARTOES(), lojas: o.lojas ?? LOJAS, whatsapp: o.whatsapp ?? { ligado: true, pausadoEm: null },
      falhar: o.falhar ?? 0, atraso: {}, pedidos: [], corpos: [], faz: FAZ(), quieto: o.quieto === undefined ? null : o.quieto, calados: o.calados ?? CALADOS(), vista: VISTA(), respostas: null,
      conversa: o.conversa ?? CONVERSA(), antigas: o.antigas ?? [], foraDoAr: !!o.foraDoAr, falharConversa: 0, falharMandar: 0, respondendo: 0, semArquivo: false, semLogin: 0,
    };
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), o.token ?? PRESIDENTE);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    const lista = (q) => {
      const daLoja = q.get('loja') ? S.cartoes.filter((c) => c.unidadeId === q.get('loja')) : S.cartoes;
      const sit = q.get('situacao') ?? 'espera';
      const t = (q.get('busca') ?? '').toLowerCase();
      const contagens = Object.fromEntries(['espera', 'andamento', 'feita', 'guardado', 'vencida'].map((s) => [s, daLoja.filter((c) => c.situacao === s).length]));
      return {
        nivel: S.gerente ? 'gerente' : 'presidente', nome: 'Ana', lidoEm: new Date().toISOString(), lojas: S.lojas, whatsapp: S.whatsapp, contagens,
        areas: [...new Set(daLoja.map((c) => c.area))].filter(Boolean), cortado: !!o.cortado,
        itens: daLoja.filter((c) => c.situacao === sit && (!q.get('area') || c.area === q.get('area')) && (!t || `${c.titulo} ${c.porque ?? ''}`.toLowerCase().includes(t))),
      };
    };
    const quando = () => ({ quieto: S.quieto, sugerido: { das: '22:00', as: '07:00' }, whatsapp: S.whatsapp, calados: S.calados });
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const p = decodeURIComponent(url.pathname.replace(/^.*\/api\/v1/, ''));
      const metodo = req.method();
      const corpo = req.postData() ? JSON.parse(req.postData()) : null;
      if (p.startsWith('/mister/para-voce')) {
        S.pedidos.push(`${metodo} ${p}${url.search}`);
        if (metodo !== 'GET') S.corpos.push({ p, corpo });
      }
      if (p.startsWith('/mister/conversar')) {
        S.pedidos.push(`${metodo} ${p}${url.search}`);
        if (metodo !== 'GET') S.corpos.push({ p, corpo });
        if (p.startsWith('/mister/conversar/arquivo/')) {
          if (!/^Bearer /.test(req.headers().authorization ?? '')) S.semLogin += 1;
          if (S.semArquivo) return responder(route, { statusCode: 404, message: 'Este arquivo não está mais aqui.' }, 404);
          return p.endsWith(uuid(104)) ? route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4' }) : route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
        }
        const novaEm = () => new Date().toISOString().replace('Z', '000Z');
        if (metodo === 'GET') {
          if (S.falharConversa > 0) return (S.falharConversa -= 1), responder(route, { statusCode: 500, message: 'Erro interno' }, 500);
          const antes = url.searchParams.get('antes');
          if (antes) return responder(route, { nome: 'Ana', ligado: true, disponivel: true, mensagens: S.antigas, haMais: false, respondendo: false });
          const aberta = S.respondendo > 0;
          if (aberta) {
            S.respondendo -= 1;
            if (S.respondendo === 0) S.conversa.push({ ...DITA(0, 'mister', 'Hoje já são 12 pedidos.'), id: `t:${uuid(900 + S.conversa.length)}`, em: novaEm() });
          }
          return responder(route, { nome: 'Ana', ligado: S.whatsapp.ligado, disponivel: !S.foraDoAr, mensagens: S.whatsapp.ligado ? S.conversa : [], haMais: S.antigas.length > 0, respondendo: S.respondendo > 0 });
        }
        if (p === '/mister/conversar') {
          if (S.falharMandar > 0) return (S.falharMandar -= 1), responder(route, { statusCode: 500, message: 'Erro interno' }, 500);
          S.conversa.push({ ...DITA(0, 'pessoa', corpo.texto), id: `p:${corpo.chave}`, em: novaEm() });
          S.respondendo = 2;
          return responder(route, { ok: true }, 201);
        }
        if (p === '/mister/conversar/tocar') {
          S.conversa.push({ ...DITA(0, 'pessoa', 'Autorizar'), id: `t:${uuid(950)}`, em: novaEm() }, { ...DITA(0, 'mister', 'Autorizado. Mandei a via de teste.'), id: `t:${uuid(951)}`, em: new Date(Date.now() + 5).toISOString().replace('Z', '000Z') });
          return responder(route, { ok: true }, 201);
        }
      }
      if (p === '/modulos/meus') return responder(route, { mister: S.modulo, mesas: true, kds: true });
      if (p === '/mister/pessoas') return responder(route, { disponivel: true, numeroDoMister: '5521900000000', souPresidente: true, total: 0, pessoas: [] });
      if (p === '/mister/whatsapp') return responder(route, { disponivel: true, numeroDoMister: '5521900000000', ligado: S.whatsapp.ligado, final: '4321', ligadoEm: emMin(-9000), pausado: false, codigo: null });
      if (p === '/mister/avisos/abertos') return responder(route, { avisos: [] });
      if (p === '/mister/para-voce') {
        const sit = url.searchParams.get('situacao') ?? 'espera';
        const dado = lista(url.searchParams);
        if (S.falhar > 0) {
          S.falhar -= 1;
          return responder(route, { statusCode: 500, message: 'Erro interno' }, 500);
        }
        if (S.atraso[sit]) await new Promise((r) => setTimeout(r, S.atraso[sit]));
        return responder(route, dado).catch(() => undefined);
      }
      if (p === '/mister/para-voce/areas') return responder(route, DO_QUADRO_E_DO_PERFIL[S.gerente ? 'quadro · gerente' : 'quadro · todas']);
      if (p === '/mister/perfil') return responder(route, DO_QUADRO_E_DO_PERFIL[S.gerente ? 'perfil · gerente' : 'perfil · cheio']);
      if (p === '/mister/para-voce/contagem') return responder(route, { espera: S.cartoes.filter((c) => c.situacao === 'espera').length });
      if (p === '/mister/para-voce/quando') return responder(route, quando());
      if (p === '/mister/para-voce/quieto') {
        S.quieto = corpo.ligado ? { das: corpo.das, as: corpo.as } : null;
        return responder(route, quando());
      }
      const voltar = /^\/mister\/para-voce\/calados\/([^/]+)\/voltar$/.exec(p);
      if (voltar) {
        S.calados = S.calados.filter((c) => c.id !== voltar[1]);
        return responder(route, quando(), 201);
      }
      if (p === '/mister/para-voce/voltar-avisos') {
        S.whatsapp = { ligado: true, pausadoEm: null };
        return responder(route, { ok: true }, 201);
      }
      if (p === '/mister/pin-de-aprovacao' && metodo === 'PATCH') {
        S.corpos.push({ p, corpo });
        if (S.recusaDoPin) return responder(route, { statusCode: 400, message: S.recusaDoPin }, 400);
        S.vista = VISTA();
        return responder(route, { disponivel: true, criadoEm: emMin(0), trocadoEm: emMin(0) });
      }
      if (p === '/mister/para-voce/faz') return S.gerente ? responder(route, { statusCode: 403, message: 'Sem acesso' }, 403) : responder(route, S.faz);
      const faz = /^\/mister\/para-voce\/faz\/(.+)$/.exec(p);
      if (faz) {
        S.faz.tarefas = S.faz.tarefas.map((t) => (t.id === faz[1] ? { ...t, ligado: corpo.ligado } : t));
        return responder(route, S.faz);
      }
      const item = /^\/mister\/para-voce\/itens\/([^/]+)(?:\/(.+))?$/.exec(p);
      if (item) {
        const c = S.cartoes.find((x) => x.id === item[1]);
        const acao = item[2];
        const vai = (situacao, extra = {}) => Object.assign(c, { situacao, botoes: [], podeCiente: false, podeAgoraNao: false, podeCalar: false }, extra);
        if (!acao) return responder(route, { cartao: c, porQue: 'Em "Avisos e relatórios", este aviso vai para: WhatsApp do presidente.', caminho: [{ quando: c.desde, texto: 'O Regem percebeu' }, { quando: emMin(-89), texto: 'Avisou: WhatsApp do presidente' }] });
        if (acao === 'tocar') {
          const r = S.respostas ?? [{ texto: 'Certo, anotei.' }];
          S.respostas = null;
          if (!r[0].botoes) vai('feita');
          return responder(route, { respostas: r }, 201);
        }
        if (acao === 'ciente') return vai('andamento'), responder(route, { ok: true }, 201);
        if (acao === 'agora-nao') return vai(corpo.quando === 'nunca' ? 'vencida' : 'andamento'), responder(route, { volta: corpo.quando === 'nunca' ? null : emMin(60 * 20) }, 201);
        if (acao === 'calar') return vai('guardado'), responder(route, { ok: true }, 201);
        if (acao === 'fez-falta') return (S.cartoes = S.cartoes.filter((x) => x !== c)), responder(route, { texto: corpo.sim ? 'Anotado. Voltei a mandar isso no seu WhatsApp.' : 'Certo. Esse tipo de coisa continua só aqui.' }, 201);
        if (acao === 'de-novo') return (c.podeRefazer = false), responder(route, { ok: true }, 201);
        if (acao === 'pin' && metodo === 'GET') {
          if (S.vista.estado === 'fazendo') S.vista = VISTA({ estado: 'feito', resultado: 'o pedido 1034 foi cancelado e o Pix devolvido', concluidaHora: '21:06', respondida: { hora: '21:05', nome: 'Ana', final: null } });
          return responder(route, S.vista);
        }
        if (acao === 'pin/nao') return (S.vista = VISTA({ estado: 'recusou', respondida: { hora: '21:05', nome: 'Ana', final: null } })), vai('feita'), responder(route, S.vista, 201);
        if (acao === 'pin') {
          if (corpo.pin !== '482135') return responder(route, VISTA({ restam: 4, erro: 'PIN errado. Faltam 4 tentativas.' }), 201);
          S.vista = VISTA({ estado: 'fazendo', respondida: { hora: '21:05', nome: 'Ana', final: null } });
          vai('feita');
          return responder(route, S.vista, 201);
        }
      }
      if (p === '/dashboard') return responder(route, { tarefas: { pctConclusao: 80, feitas: 8, total: 10, pendentes: 2 }, escala: { preenchidas: 4, vagas: 5 }, vendas: { total: 12 }, producaoHoje: {}, desperdicio: { total: 1, quantidade: 2 }, estoqueAbaixoMinimo: 0 });
      if (/^\/(tarefa|ocorrencias|ponto|dashboard)/.test(p)) return responder(route, o.vazioDoPainel ?? []);
      return responder(route, {});
    });
    await page.goto(base + caminho, { waitUntil: 'domcontentloaded' });
    return { ctx, page, erros, S };
  }
  const doCartao = (page, id) => page.locator(`[data-cartao="${id}"]`);
  const ultimo = (S) => S.corpos.at(-1);
  const aviso = (page, t) => page.locator(`[role="status"]:has-text("${t}")`).first().waitFor({ timeout: 6000 }).then(() => true, () => false);
  const pronta = (page) => page.waitForSelector('[data-cartao]', { timeout: 20000 });
  const conferir = async (page, w, oque, sel) => {
    const m = await medir(page);
    ok(m.length === 0, `${w}px: ${oque} sem barra lateral, nada fora da janela, toque grande (${umaLinha(m.join(' | '), 400)})`);
    const e = await esmagados(page, sel);
    ok(e.length === 0, `${w}px: ${oque} sem texto esmagado (${umaLinha(e.join(' | '), 300)})`);
  };

  // ── 1. O Mister abre em "Para você": o que aparece e o que cada cartão diz ──
  {
    const { ctx, page, erros, S } = await abrir(1280, '/mister');
    await pronta(page);
    const partes = page.locator('[aria-label="Partes do Mister"] button');
    ok((await partes.first().getAttribute('aria-pressed')) === 'true' && /^Para você\s*6$/.test((await partes.first().innerText()).replace(/\s+/g, ' ').trim()), `abre em "Para você", com 6 ao lado (${umaLinha(await partes.first().innerText())})`);
    const t = await texto(page);
    ok(t.includes('O que o Mister viu nas suas lojas e depende de uma resposta sua. Nada muda sem o seu "sim".'), 'o texto de abertura do presidente');
    ok(/O que espera por você \(6\)/.test(t) && t.includes('Responder aqui ou no WhatsApp dá no mesmo: respondeu num lugar, o outro já sabe.'), 'o título com a contagem e a frase do protótipo');
    const situacoes = (await page.locator('[role="group"][aria-label="Situação"] button').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()).join('|');
    ok(situacoes === 'Esperando você 6|Em andamento 1|Feitas 1|Só aqui 1|Sem resposta 1', `as cinco situações, com quantos em cada (${situacoes})`);
    const obr = (await doCartao(page, SERVIDOR).innerText()).replace(/\s+/g, ' ');
    ok(/🔒 Aviso obrigatório/.test(obr) && /Se ninguém responder: às 23:40 vai também para Suporte da DMS/.test(obr) && /Como resolver um toque/.test(obr), `o obrigatório: o cadeado, o que acontece sem resposta e o botão (${umaLinha(obr, 300)})`);
    ok(!/Agora não|Não me mande isso/.test(obr), 'o obrigatório não tem "Agora não" nem "Não me mande isso"');
    const pin = (await doCartao(page, PIN).innerText()).replace(/\s+/g, ' ');
    ok(/Responder até: hoje, às \d\d:\d\d|Responder até: amanhã, às \d\d:\d\d/.test(pin) && /Conferir e autorizar 🔒 pede o PIN/.test(pin), `o que pede o PIN diz até que horas e que pede o PIN (${umaLinha(pin, 300)})`);
    const bol = (await doCartao(page, BOLETO).innerText()).replace(/\s+/g, ' ');
    const d5 = diaSP(5);
    ok(new RegExp(`Responder até: \\S+ ${d5.slice(8)}/${d5.slice(5, 7)}`).test(bol), `o prazo em dia sai com o dia da semana e a data (${umaLinha(bol, 300)})`);
    ok(await page.getByText('As 17 áreas da loja', { exact: true }).waitFor({ timeout: 15000 }).then(() => true, () => false), 'embaixo da lista, o quadro das 17 áreas');
    ok(/Neste mês o Mister gastou cerca de US\$ 1,23 da chave de IA da empresa/.test(t), 'o que o Mister custou no mês');
    await page.click('summary:has-text("Avisos obrigatórios (5): esses não desligam")');
    const det = (await page.locator('details').innerText()).replace(/\s+/g, ' ');
    ok(/parou de responder \(a qualquer hora\)/.test(det) && /O Mister ficou sem a IA/.test(det) && /Só "PARAR AVISOS" tira esses avisos do WhatsApp/.test(det), 'a lista dos obrigatórios e quais passam a qualquer hora');
    ok((await page.locator('details [role="switch"]').count()) === 0, 'os obrigatórios não têm chave');
    await page.click('button[role="switch"][aria-label="Pergunta como a loja fica no feriado"]');
    ok(await aviso(page, 'Ligado: pergunta como a loja fica no feriado.'), 'ligar vale na hora, com o aviso');
    ok(iguais(ultimo(S), { p: '/mister/para-voce/faz/aviso:feriado_chegando', corpo: { ligado: true } }), `ligar manda só o "ligado" (${JSON.stringify(ultimo(S))})`);
    ok(erros.length === 0, `sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── 2. Responder: o que sai para o servidor em cada ação ──
  {
    const { ctx, page, erros, S } = await abrir(1280, '/mister?parte=para-voce');
    await pronta(page);
    // Resposta curta: aviso rápido, e o cartão sai da espera.
    await doCartao(page, NOTA).locator('button:has-text("Não lançar")').click();
    ok(await aviso(page, 'Certo, anotei.'), 'resposta curta do Mister: aviso rápido');
    ok(iguais(ultimo(S), { p: `/mister/para-voce/itens/${NOTA}/tocar`, corpo: { botao: `doc:outra:${uuid(5)}` } }), `o toque manda o botão (${JSON.stringify(ultimo(S))})`);
    ok(await espera(async () => (await doCartao(page, NOTA).count()) === 0), 'respondido: o cartão sai de "Esperando você"');
    ok(/O que espera por você \(5\)/.test(await texto(page)), 'a contagem acompanha');
    // Resposta comprida com botão: diálogo, e a continuação usa o MESMO cartão.
    S.respostas = [{ texto: '*Pedido 2051*\nEle está na chapa há 24 minutos.', botoes: [{ id: 'av:ligar', titulo: 'Avisar a cozinha' }], link: { titulo: 'Abrir o painel', url: 'https://app.dmsregem.com/delivery' } }];
    await doCartao(page, PARADO).locator('button:has-text("Ver o pedido")').click();
    const dlg = page.locator('[role="dialog"]');
    await dlg.waitFor({ timeout: 6000 });
    const td = await dlg.innerText();
    ok(/O Mister respondeu/.test(td) && /Pedido 2051/.test(td) && !/\*/.test(td), `resposta comprida: diálogo, sem os asteriscos do WhatsApp (${umaLinha(td)})`);
    ok((await dlg.locator('a:has-text("Abrir o painel")').getAttribute('rel')) === 'noopener noreferrer', 'o link da resposta abre à parte');
    await dlg.locator('button:has-text("Avisar a cozinha")').click();
    ok(await espera(() => iguais(ultimo(S), { p: `/mister/para-voce/itens/${PARADO}/tocar`, corpo: { botao: 'av:ligar' } })), `o botão da continuação vai pelo mesmo cartão (${JSON.stringify(ultimo(S))})`);
    ok(await espera(async () => (await page.locator('[role="dialog"]').count()) === 0), 'depois da continuação curta, o diálogo fecha');
    // Ciente no obrigatório.
    await doCartao(page, SERVIDOR).locator('button:text-is("Ciente")').click();
    ok(await aviso(page, 'Fica em andamento até se resolver'), '"Ciente" diz que fica em andamento');
    ok(await espera(async () => (await page.evaluate(() => document.activeElement?.id)) === 't-espera'), 'o botão sumiu: o foco volta ao título da lista');
    // Agora não: o último dia com folga existe (daqui a 5 dias).
    await doCartao(page, BOLETO).locator('button:text-is("Agora não")').click();
    await page.waitForSelector('[role="dialog"] >> text=Quando eu volto a falar disto?');
    ok((await page.locator('[role="dialog"] button').allInnerTexts()).map((x) => x.trim()).filter(Boolean).join('|') === 'Amanhã de manhã|No último dia com folga|Não falar mais deste caso|Voltar', 'as três escolhas do "Agora não"');
    await page.click('[role="dialog"] button:has-text("No último dia com folga")');
    ok(await aviso(page, 'Volto a falar disto'), 'diz quando volta');
    ok(iguais(ultimo(S)?.corpo, { quando: 'ultimo_dia' }), `"no último dia com folga" vai ao servidor (${JSON.stringify(ultimo(S))})`);
    // Não me mande isso, na sugestão: sem "Só este caso".
    await doCartao(page, SUGESTAO).locator('button:text-is("Não me mande isso")').click();
    await page.waitForSelector('[role="dialog"] >> text=O que eu paro de mandar?');
    const op = (await page.locator('[role="dialog"] button').allInnerTexts()).map((x) => x.trim()).filter(Boolean).join('|');
    ok(op === 'Só hoje|Tudo de Estoque|Voltar', `na sugestão não há "Só este caso" (${op})`);
    await page.click('[role="dialog"] button:has-text("Tudo de Estoque")');
    ok(await aviso(page, 'Parei com Estoque. Uma vez por mês eu lembro que está parado.'), 'calar a área inteira diz o que acontece');
    ok(iguais(ultimo(S)?.corpo, { oque: 'area' }), `calar manda a área (${JSON.stringify(ultimo(S))})`);
    // Só aqui: "Fez falta".
    await page.click('[role="group"][aria-label="Situação"] button:has-text("Só aqui")');
    await doCartao(page, GUARDADO).waitFor({ timeout: 6000 });
    ok(/Aconteceu no seu horário de ficar quieto\./.test(await doCartao(page, GUARDADO).innerText()), '"Só aqui" diz por que não foi ao WhatsApp');
    await doCartao(page, GUARDADO).locator('button:text-is("Fez falta")').click();
    ok(await aviso(page, 'Anotado. Voltei a mandar isso no seu WhatsApp.'), '"Fez falta" mostra a frase do servidor');
    ok(iguais(ultimo(S)?.corpo, { sim: true }), `"Fez falta" manda o sim (${JSON.stringify(ultimo(S))})`);
    ok(erros.length === 0, `sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── 3. O PIN ──
  {
    const { ctx, page, erros, S } = await abrir(1280, '/mister');
    await pronta(page);
    await doCartao(page, PIN).locator('button:has-text("Conferir e autorizar")').click();
    await page.waitForSelector('#pv-pin', { timeout: 6000 });
    const t = (await page.locator('[role="dialog"]').innerText()).replace(/\s+/g, ' ');
    ok(/Confirme com o seu PIN/.test(t) && /Cancelar o pedido 1034/.test(t) && /O Pix de R\$ 62,80 volta para o cliente/.test(t) && /Vale até 21:15/.test(t), `o diálogo mostra o que vai acontecer antes do PIN (${umaLinha(t, 300)})`);
    const campo = await page.locator('#pv-pin').evaluate((e) => ({ tipo: e.type, auto: e.autocomplete, foco: document.activeElement === e }));
    ok(new RegExp(`A sua frase secreta ${FRASE} Se esta não for a sua frase, não digite o PIN\\. Digite o seu PIN de aprovação`).test(t), `a frase secreta aparece antes do campo (${umaLinha(t, 400)})`);
    ok(/o do ponto e do caixa não vale aqui/.test(t), 'a nota diz que o PIN do ponto e do caixa não vale');
    ok(campo.tipo === 'text' && campo.foco, `o PIN não é campo de senha (o navegador não oferece guardar) e já tem o foco (${JSON.stringify(campo)})`);
    const confirmar = page.locator('[role="dialog"] button:has-text("Cancelar e devolver")');
    ok(await confirmar.isDisabled(), 'sem o PIN inteiro, o botão não anda');
    await page.fill('#pv-pin', '99a9 9');
    ok((await page.inputValue('#pv-pin')) === '9999' && (await confirmar.isDisabled()), 'só entram os dígitos; com 4, o do dia a dia, o botão não anda');
    await page.fill('#pv-pin', '1234567890');
    ok((await page.inputValue('#pv-pin')) === '12345678', 'no máximo 8 dígitos');
    await page.fill('#pv-pin', '999999');
    await confirmar.click();
    ok(await espera(async () => /PIN errado\. Faltam 4 tentativas\./.test(await page.locator('[role="dialog"]').innerText())), 'PIN errado: quantas tentativas faltam');
    ok(iguais(ultimo(S), { p: `/mister/para-voce/itens/${PIN}/pin`, corpo: { versao: 'v1', pin: '999999' } }), `vão a versão que a pessoa viu e o PIN (${JSON.stringify(ultimo(S))})`);
    ok((await page.inputValue('#pv-pin')) === '', 'o PIN digitado some do campo');
    await page.fill('#pv-pin', '482135');
    await page.keyboard.press('Enter');
    ok(await espera(async () => (await page.locator('[data-estado-do-pin]').getAttribute('data-estado-do-pin')) === 'fazendo'), 'certo: fazendo agora');
    ok(await espera(async () => /Feito às 21:06/.test(await page.locator('[role="dialog"]').innerText()), 8000), 'a tela acompanha até o feito, com o resultado');
    ok(/O pedido 1034 foi cancelado e o Pix devolvido/.test(await page.locator('[role="dialog"]').innerText()), 'o resultado conferido abre a frase');
    await page.keyboard.press('Escape');
    ok(await espera(async () => (await doCartao(page, PIN).count()) === 0), 'autorizado: sai de "Esperando você"');
    ok(erros.length === 0, `sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── 3b. Sem o PIN de aprovação: cria dali mesmo, e a autorização continua (D-AG-63) ──
  {
    const { ctx, page, erros, S } = await abrir(1280, '/mister');
    S.vista = VISTA({ pin: { tipo: 'criar', frase: null } });
    await pronta(page);
    await doCartao(page, PIN).locator('button:has-text("Conferir e autorizar")').click();
    const d = page.locator('[role="dialog"]');
    ok(await espera(async () => /Crie antes o seu PIN de aprovação/.test(await d.innerText())), 'sem o PIN de aprovação: o diálogo pede para criar antes');
    ok((await page.locator('#pv-pin').count()) === 0 && (await d.locator('button:has-text("Cancelar e devolver")').count()) === 0, 'sem ele, não há campo do PIN nem o botão que autoriza');
    ok((await d.locator('button:has-text("Não autorizar")').count()) === 1, '"Não autorizar" continua, sem PIN');
    const pedidosAntes = S.corpos.length;
    await d.locator('button:has-text("Criar o PIN de aprovação")').click();
    await page.waitForSelector('#pa-senha', { timeout: 6000 });
    const campos = await page.evaluate(() => ['pa-senha', 'pa-pin', 'pa-de-novo'].map((id) => { const e = document.getElementById(id); return e.type + (getComputedStyle(e).webkitTextSecurity ?? ''); }));
    ok(campos.every((c) => /^text/.test(c) && /disc/.test(c)), `senha e PIN com máscara, sem o navegador oferecer guardar (V54: ${campos.join(', ')})`);
    const salvar = d.locator('button:has-text("Salvar o PIN")');
    const alerta = d.locator('form [role="alert"]');
    const preencher = async (senha, pin, deNovo, frase) => {
      await page.fill('#pa-senha', senha);
      await page.fill('#pa-pin', pin);
      await page.fill('#pa-de-novo', deNovo);
      await page.fill('#pa-frase', frase);
      await salvar.click();
    };
    for (const [nome, ...v] of [
      ['PIN curto', 'senha-da-ana', '4821', '4821', FRASE],
      ['os dois diferentes', 'senha-da-ana', '482135', '482136', FRASE],
      ['sem a frase', 'senha-da-ana', '482135', '482135', ''],
      ['sem a senha', '', '482135', '482135', FRASE],
    ]) {
      await preencher(...v);
      ok(await espera(async () => (await alerta.count()) === 1), `criar o PIN, ${nome}: a tela diz o que falta (${umaLinha(await alerta.innerText().catch(() => '?'))})`);
    }
    ok(S.corpos.length === pedidosAntes, 'nada disso chegou ao servidor');
    S.recusaDoPin = 'Este PIN é fácil de adivinhar. Escolha outro.';
    await preencher('senha-da-ana', '123456', '123456', FRASE);
    ok(await espera(async () => /Este PIN é fácil de adivinhar\. Escolha outro\./.test(await d.innerText())), 'a recusa do servidor aparece na gaveta');
    ok((await page.inputValue('#pa-senha')) === '', 'recusado: a senha some do campo');
    S.recusaDoPin = null;
    await preencher('senha-da-ana', '482135', '482135', `  ${FRASE} `);
    ok(await espera(async () => (await page.locator('#pv-pin').count()) === 1), 'criado: volta para a autorização, agora com o campo do PIN');
    ok(iguais(ultimo(S), { p: '/mister/pin-de-aprovacao', corpo: { senha: 'senha-da-ana', pin: '482135', frase: FRASE } }), `vão a senha, o PIN e a frase arrumada (${Object.keys(ultimo(S).corpo).join(', ')})`);
    ok(await espera(async () => (await page.evaluate(() => document.activeElement?.id)) === 'pv-pin'), 'e o foco já está no PIN');
    ok(new RegExp(FRASE).test(await d.innerText()), 'com a frase secreta à vista');
    // O servidor não conseguiu ler a frase: o campo não abre (a página sem a frase não é de confiança).
    await page.keyboard.press('Escape');
    S.vista = VISTA({ pin: { tipo: 'aprovacao', frase: null } });
    await doCartao(page, PIN).locator('button:has-text("Conferir e autorizar")').click();
    await page.waitForSelector('[data-sem-frase]', { timeout: 6000 });
    ok((await page.locator('#pv-pin').count()) === 0 && (await d.locator('button:has-text("Cancelar e devolver")').isDisabled()), 'sem a frase: "não digite", sem o campo e sem o botão');
    ok(erros.length === 0, `criar o PIN: sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── 4. Filtros, vazios, erro e a resposta atrasada ──
  {
    const { ctx, page, erros, S } = await abrir(1280, '/mister');
    await pronta(page);
    const antes = S.pedidos.length;
    await page.locator('#pv-busca').pressSequentially('serra azul', { delay: 25 });
    ok(await espera(async () => (await page.locator('[data-cartao]').count()) === 1 && (await doCartao(page, BOLETO).count()) === 1), 'a busca acha pelo fornecedor');
    ok(S.pedidos.length - antes === 1, `a busca espera parar de digitar: um pedido só (${S.pedidos.length - antes})`);
    await page.fill('#pv-busca', 'nada disso existe');
    ok(await espera(async () => /Nada com esse filtro\. Tente outra área ou limpe a busca\./.test(await texto(page))), 'filtro sem resultado: o vazio do filtro');
    await page.click('button:has-text("Limpar filtros")');
    ok(await espera(async () => (await page.locator('[data-cartao]').count()) === 6), '"Limpar filtros" traz a lista de volta');
    await page.selectOption('#pv-area', 'Financeiro');
    ok(await espera(async () => (await page.locator('[data-cartao]').count()) === 1), 'a área filtra');
    await page.selectOption('#pv-area', '');
    await page.selectOption('#pv-loja', 'l2');
    ok(await espera(async () => (await page.locator('[data-cartao]').count()) === 1 && /O que espera por você \(1\)/.test(await texto(page))), 'a loja filtra a lista e as contagens');
    await page.selectOption('#pv-loja', '');
    await espera(async () => (await page.locator('[data-cartao]').count()) === 6);
    // A resposta atrasada de "Feitas" chega depois da de "Esperando você": não pinta a lista errada (V64).
    S.atraso.feita = 900;
    await page.click('[role="group"][aria-label="Situação"] button:has-text("Feitas")');
    ok(await espera(async () => (await page.locator('[data-cartao]').count()) === 0, 700), 'trocou de situação: a lista velha sai na hora');
    await page.click('[role="group"][aria-label="Situação"] button:has-text("Esperando você")');
    await espera(async () => (await page.locator('[data-cartao]').count()) === 6);
    await page.waitForTimeout(1200);
    ok((await page.locator('[data-cartao]').count()) === 6 && /Conferir e autorizar/.test(await texto(page)), 'a resposta atrasada de "Feitas" não aparece sob "Esperando você"');
    // A releitura que falha guarda a lista e diz de quando ela é.
    S.falhar = 1;
    await doCartao(page, BOLETO).locator('button:text-is("Ciente")').click();
    ok(await espera(async () => /Não consegui atualizar agora\. O que você vê é de hoje, às/.test(await texto(page))), 'releitura com falha: guarda a lista e diz de quando ela é');
    ok((await page.locator('[data-cartao]').count()) === 6, 'a lista continua na tela');
    ok(erros.length === 0, `sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();

    const e = await abrir(1280, '/mister', { falhar: 1 });
    await e.page.waitForSelector('text=Não consegui ler agora o que espera por você.', { timeout: 20000 });
    const te = await texto(e.page);
    ok(/Isso não quer dizer que não há nada\. O que for obrigatório continua saindo no WhatsApp\./.test(te) && !/Nada espera por você/.test(te), 'erro na primeira leitura: não diz que não há nada');
    await e.page.click('[role="alert"] button:has-text("Tentar de novo")');
    ok(await espera(async () => (await e.page.locator('[data-cartao]').count()) === 6), '"Tentar de novo" lê');
    await e.ctx.close();

    const v = await abrir(1280, '/mister', { cartoes: [], cortado: true });
    await v.page.waitForSelector('text=Nada espera por você agora.', { timeout: 20000 });
    ok(/O Mister leu tudo hoje, às \d\d:\d\d\. Quando aparecer algo que precise da sua resposta, ele chama\./.test(await texto(v.page)), 'nada esperando: quando leu e o que acontece');
    ok(/Há mais do que cabe aqui/.test(await texto(v.page)), 'a lista cortada é dita');
    await v.ctx.close();
  }

  // ── 5. Avisos pausados e a pessoa sem o WhatsApp ligado ──
  {
    const { ctx, page, S } = await abrir(1280, '/mister', { whatsapp: { ligado: true, pausadoEm: emMin(-600) } });
    await pronta(page);
    ok(/Você pausou os avisos no WhatsApp em .+, às \d\d:\d\d\. Enquanto isso, tudo aparece só aqui, também os avisos obrigatórios\./.test(await texto(page)), 'pausado: a faixa diz desde quando');
    await page.click('button:has-text("Voltar a receber")');
    ok(await aviso(page, 'Avisos ligados de novo no WhatsApp.'), '"Voltar a receber" liga de novo');
    ok(await espera(async () => !/Você pausou os avisos/.test(await texto(page))) && ultimo(S).p === '/mister/para-voce/voltar-avisos', 'e a faixa sai');
    await ctx.close();

    const s = await abrir(1280, '/mister', { whatsapp: { ligado: false, pausadoEm: null } });
    await pronta(s.page);
    ok(/Falta ligar o seu WhatsApp ao Mister\./.test(await texto(s.page)), 'sem WhatsApp ligado: a tela diz o que falta');
    ok(await doCartao(s.page, NOTA).locator('button:has-text("Lançar")').first().isDisabled(), 'sem WhatsApp: não responde por aqui');
    ok(await doCartao(s.page, BOLETO).locator('button:text-is("Ciente")').isEnabled(), 'mas dá "Ciente"');
    await s.page.click('button:has-text("Conversar com o Mister")');
    const semLigar = s.page.locator('[role="dialog"]');
    ok(await espera(async () => /Falta ligar o seu WhatsApp ao Mister\. É por ele que o Mister conhece você/.test((await semLigar.innerText().catch(() => '')).replace(/\s+/g, ' '))), 'sem WhatsApp: a conversa diz o que falta');
    ok((await semLigar.locator('textarea').count()) === 0, 'e não há onde escrever');
    await semLigar.locator('button:has-text("Ligar em Pessoas")').click();
    ok(await espera(async () => (await s.page.locator('h1').first().innerText()).includes('Pessoas')), '"Ligar em Pessoas" leva à parte');
    await s.ctx.close();
  }

  // ── 6. O gerente: a mesma tela, só com a loja dele ──
  {
    const { ctx, page, erros, S } = await abrir(1280, '/mister', { token: GERENTE, lojas: [LOJAS[1]], cartoes: CARTOES().filter((c) => c.unidadeId === 'l2').concat(cartao(20, 'aviso', { tipo: 'ponto_esquecido', area: 'Pessoas', unidadeId: 'l2', loja: 'Loja Vila Nova', titulo: 'Bruno esqueceu de bater a saída', podeCiente: true })) });
    await pronta(page);
    ok((await page.locator('[aria-label="Partes do Mister"] button').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()).join('|') === 'Para você 2|Pessoas|Regras|Jeito e memória', 'gerente: as quatro partes dele, começando por "Para você"');
    const t = await texto(page);
    ok(/O que o Mister viu na loja Loja Vila Nova e depende de uma resposta sua\./.test(t), 'gerente: o texto é o da loja dele');
    ok(!/O que o Mister faz por você/.test(t) && !S.pedidos.some((x) => x.includes('/faz')), 'gerente: sem o bloco de ligar e desligar, e a tela nem pede');
    ok((await page.locator('#pv-loja').count()) === 0, 'gerente: uma loja só, sem o filtro de loja');
    ok(await page.getByText('As 11 áreas da loja que são com você', { exact: true }).waitFor({ timeout: 15000 }).then(() => true, () => false), 'gerente: o quadro só com as 11 áreas dele');
    await page.click('[aria-label="Partes do Mister"] button:has-text("Jeito e memória")');
    await page.waitForSelector('#t-hora', { timeout: 10000 });
    const tj = await texto(page);
    ok(/O que ele aprendeu de mim/.test(tj) && /Quando ele pode falar/.test(tj) && !/O jeito do Mister/.test(tj) && !/O que o Mister sabe/.test(tj), 'gerente: em "Jeito e memória", só o que é dele');
    ok(erros.length === 0, `gerente: sem erro (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── 7. "Quando ele pode falar" ──
  {
    const { ctx, page, erros, S } = await abrir(1280, '/mister?parte=jeito', { token: GERENTE });
    await page.waitForSelector('#pv-das', { timeout: 20000 });
    ok((await page.inputValue('#pv-das')) === '22:00' && (await page.inputValue('#pv-as')) === '07:00' && /Desligado: ele fala a qualquer hora/.test(await texto(page)), 'nasce desligado, com 22:00 às 07:00 sugeridos');
    await page.click('button[role="switch"][aria-label="Ficar quieto"]');
    ok(await aviso(page, 'Certo. Fico quieto das 22:00 às 07:00.'), 'ligar confirma o horário');
    ok(iguais(ultimo(S), { p: '/mister/para-voce/quieto', corpo: { ligado: true, das: '22:00', as: '07:00' } }), `ligar manda as duas horas (${JSON.stringify(ultimo(S))})`);
    await page.fill('#pv-das', '07:00');
    ok(await espera(async () => /A hora de começar e a de terminar precisam ser diferentes\./.test(await texto(page))) && (await page.locator('button:has-text("Salvar o horário")').isDisabled()), 'horas iguais: diz por quê e não salva');
    await page.fill('#pv-das', '23:30');
    await page.click('button:has-text("Salvar o horário")');
    ok(await espera(async () => /Das 23:30 às 07:00, todos os dias/.test(await texto(page))), 'mudar a hora e salvar');
    ok(await espera(async () => (await page.locator('button:has-text("Salvar o horário")').count()) === 0), 'salvo: o botão sai');
    ok(/Tudo de Marketing só na tela, até você mudar · desde/.test(await texto(page)) && /O que você pediu para ele não mandar \(2\)/.test(await texto(page)), 'a lista do que a pessoa calou');
    await page.click('button[aria-label="Voltar a mandar: Tudo de Marketing"]');
    ok(await espera(async () => !/Tudo de Marketing/.test(await page.locator('[aria-labelledby="t-calados"]').innerText())), '"Voltar a mandar" tira da lista');
    await page.click('button[role="switch"][aria-label="Ficar quieto"]');
    ok(await espera(() => iguais(ultimo(S), { p: '/mister/para-voce/quieto', corpo: { ligado: false } })), `desligar manda só o desligado (${JSON.stringify(ultimo(S))})`);
    ok(erros.length === 0, `quando pode falar: sem erro (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }

  // ── 8. O número no Painel ──
  {
    const { ctx, page } = await abrir(1280, '/painel');
    const link = page.locator('main a[href="/mister?parte=para-voce"]');
    ok(await link.waitFor({ timeout: 20000 }).then(() => true, () => false), 'Painel: o número do Mister aparece');
    ok(/Mister\s*6 esperando você/.test((await link.innerText()).replace(/\s+/g, ' ')), 'Painel: "6 esperando você"');
    await ctx.close();
    for (const [o, nome] of [[{ cartoes: [] }, 'nada esperando'], [{ modulo: false }, 'módulo desligado']]) {
      const x = await abrir(1280, '/painel', o);
      await x.page.waitForSelector('text=Escalados hoje', { timeout: 20000 });
      await x.page.waitForTimeout(500);
      ok((await x.page.locator('main a[href="/mister?parte=para-voce"]').count()) === 0, `Painel, ${nome}: sem número`);
      if (o.modulo === false) ok(x.S.pedidos.length === 0, 'Painel, módulo desligado: nem pergunta ao Mister');
      await x.ctx.close();
    }
  }

  // ── 8b. A conversa com o Mister na tela ──
  {
    const antigas = [DITA(1, 'pessoa', 'Qual o telefone da Frios Serra Azul?'), DITA(2, 'mister', 'Está no cadastro do fornecedor.')];
    const { ctx, page, erros, S } = await abrir(1280, '/mister', { antigas });
    await pronta(page);
    await page.click('button:has-text("Conversar com o Mister")');
    const d = page.locator('[role="dialog"]');
    await d.locator('[data-mensagem]').first().waitFor({ timeout: 8000 });
    const t = async () => (await d.innerText()).replace(/\s+/g, ' ');
    ok(/Conversa com o Mister/.test(await t()) && /É a mesma conversa do WhatsApp\./.test(await t()), 'a gaveta diz que é a mesma conversa do WhatsApp');
    ok((await d.locator('a:has-text("Abrir no WhatsApp")').getAttribute('href')) === 'https://wa.me/5521900000000', 'o WhatsApp dele continua a um toque');
    ok(await d.locator('#conversa-texto').evaluate((el) => el === document.activeElement), 'o foco já está no campo');
    ok((await d.locator('label[for="conversa-texto"]').innerText()) === 'Escreva para o Mister', 'o campo tem rótulo ligado');
    ok((await d.locator('b:text-is("61 pedidos")').count()) === 1, 'o negrito do WhatsApp aparece como negrito');
    ok((await d.locator('li a[href^="https://app.exemplo.com/relatorios"]').getAttribute('href')).endsWith('loja=loja-centro'), 'o endereço no texto vira link, sem o ponto final');
    ok(await espera(async () => (await d.locator('img[src^="blob:"]').count()) === 1) && S.semLogin === 0, 'o gráfico aparece na conversa, pedido com o login');
    ok((await d.locator('[data-mensagem]').first().innerText()).includes('WhatsApp ·'), 'o que veio do WhatsApp diz de onde veio');

    // Mandar com Enter; Shift+Enter quebra a linha. O corpo leva só o texto e a chave da tentativa.
    await d.locator('#conversa-texto').fill('como está');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('hoje?');
    await page.keyboard.press('Enter');
    ok(await espera(() => ultimo(S)?.p === '/mister/conversar'), 'Enter manda');
    ok(ultimo(S).corpo.texto === 'como está\nhoje?' && /^[0-9a-f-]{36}$/.test(ultimo(S).corpo.chave) && iguais(Object.keys(ultimo(S).corpo).sort(), ['chave', 'texto']), `o corpo: o texto e a chave (${JSON.stringify(ultimo(S).corpo)})`);
    ok(await espera(async () => /O Mister está respondendo…/.test(await t())), 'enquanto espera, diz que está respondendo');
    ok(await espera(async () => /Hoje já são 12 pedidos\./.test(await t()), 8000), 'a resposta chega sozinha');
    ok(await espera(async () => !/O Mister está respondendo…/.test(await t())), 'e a espera sai');
    ok((await d.locator('#conversa-texto').inputValue()) === '', 'o campo volta vazio');

    // Falhou: o texto fica, e mandar de novo repete a mesma chave.
    S.falharMandar = 1;
    const antesDaFalha = S.corpos.length;
    await d.locator('#conversa-texto').fill('e amanhã?');
    await d.locator('button:has-text("Mandar")').click();
    ok(await espera(() => S.corpos.length === antesDaFalha + 1) && (await espera(async () => await d.locator('button:has-text("Mandar")').isEnabled())), 'a falha devolve o botão');
    ok((await d.locator('#conversa-texto').inputValue()) === 'e amanhã?', 'a falha guarda o texto');
    await d.locator('button:has-text("Mandar")').click();
    ok(await espera(() => S.corpos.length === antesDaFalha + 2) && S.corpos.at(-1).corpo.chave === S.corpos.at(-2).corpo.chave, 'mandar de novo repete a mesma chave');

    // O botão e o PIN.
    await d.locator('button:text-is("Autorizar")').click();
    ok(await espera(() => ultimo(S).p === '/mister/conversar/tocar') && iguais(ultimo(S).corpo, { mensagem: `t:${uuid(105)}`, botao: 'prop:1:sim' }), `o toque leva a mensagem e o botão (${JSON.stringify(ultimo(S))})`);
    ok(await espera(async () => /Autorizado\. Mandei a via de teste\./.test(await t())), 'e o resultado aparece na conversa');
    await d.locator('button:has-text("Conferir e responder com o PIN")').click();
    const pin = page.locator('[role="dialog"]:has-text("Digite o seu PIN de aprovação")');
    await pin.waitFor({ timeout: 6000 });
    ok(S.pedidos.includes(`GET /mister/para-voce/itens/${PIN}/pin`), 'o PIN é conferido na própria tela, pelo pedido certo');
    await page.keyboard.press('Escape');
    ok(await espera(async () => (await page.locator('[role="dialog"]').count()) === 1), 'o Esc fecha só o PIN (ERR-275)');

    // O PDF abre com o login; o que não está mais lá diz o que fazer.
    const [aba] = await Promise.all([ctx.waitForEvent('page', { timeout: 8000 }).catch(() => null), d.locator('button:has-text("Abrir relatorio-do-insumo")').click()]);
    ok(!!aba && S.semLogin === 0, 'o PDF abre noutra aba, pedido com o login');
    await aba?.close().catch(() => undefined);
    S.semArquivo = true;
    await d.locator('button:has-text("Abrir relatorio-do-insumo")').click();
    ok(await espera(async () => /Este arquivo não está mais aqui\. Peça de novo ao Mister\./.test(await t())), 'o arquivo que saiu diz o que fazer');

    // As mais antigas entram na frente, e a leitura seguinte não as tira.
    await d.locator('button:has-text("Ver mais antigas")').click();
    ok(await espera(async () => (await d.locator('[data-mensagem]').first().innerText()).includes('Frios Serra Azul')), 'as mais antigas entram na frente');
    ok(S.pedidos.some((x) => x.startsWith('GET /mister/conversar?antes=')), 'pedidas pela marca da primeira mensagem');
    ok((await d.locator('button:has-text("Ver mais antigas")').count()) === 0, 'sem mais antigas, o botão sai');
    const leituras = S.pedidos.filter((x) => x === 'GET /mister/conversar').length;
    await d.locator('#conversa-texto').fill('obrigada');
    await page.keyboard.press('Enter');
    ok(await espera(() => S.pedidos.filter((x) => x === 'GET /mister/conversar').length > leituras + 1, 8000) && (await d.locator('[data-mensagem]').first().innerText()).includes('Frios Serra Azul'), 'a leitura nova guarda as antigas abertas');
    await d.locator('#conversa-texto').fill('x'.repeat(1001));
    ok(/Passou 1 letras do limite/.test(await t()) && (await d.locator('button:has-text("Mandar")').isDisabled()), 'passou do limite: diz quanto e não manda');
    await page.keyboard.press('Escape');
    ok(await espera(async () => (await d.count()) === 0), 'o Esc fecha a conversa');

    // "Falar disto": o assunto do cartão vai junto, e dá para tirar.
    await doCartao(page, PARADO).locator('button:text-is("Falar disto")').click();
    await d.waitFor({ timeout: 6000 });
    ok(await espera(async () => /Sobre isto: Pedido 2051 parado há 24 minutos na produção\. O que muda\?/.test(await t())), '"Falar disto" abre com o assunto do cartão');
    await d.locator('#conversa-texto').fill('quem está com ele?');
    await page.keyboard.press('Enter');
    ok(await espera(() => ultimo(S).corpo?.texto === 'quem está com ele?') && ultimo(S).corpo.sobre === PARADO, `o assunto vai pelo id do cartão (${JSON.stringify(ultimo(S).corpo)})`);
    ok(await espera(async () => !/O que muda\?/.test(await t())), 'depois de mandar, o assunto sai do campo');
    await page.keyboard.press('Escape');
    await espera(async () => (await d.count()) === 0);
    await doCartao(page, BOLETO).locator('button:text-is("Falar disto")').click();
    await d.locator('button:has-text("Falar de outra coisa")').click();
    await d.locator('#conversa-texto').fill('outra coisa');
    await page.keyboard.press('Enter');
    ok(await espera(() => ultimo(S).corpo?.texto === 'outra coisa') && ultimo(S).corpo.sobre === undefined, '"Falar de outra coisa" tira o assunto');
    ok(erros.length === 0, `conversa: sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }
  {
    // Vazia, com erro e fora do ar.
    const { ctx, page, S } = await abrir(1280, '/mister', { conversa: [] });
    await pronta(page);
    S.falharConversa = 1;
    await page.click('button:has-text("Conversar com o Mister")');
    const d = page.locator('[role="dialog"]');
    await d.locator('button:has-text("Tentar de novo")').waitFor({ timeout: 8000 });
    ok((await d.locator('textarea').count()) === 0, 'com erro, não há onde escrever');
    await d.locator('button:has-text("Tentar de novo")').click();
    ok(await espera(async () => /Pergunte o que quiser sobre a loja\./.test(await d.innerText())), '"Tentar de novo" lê; a conversa vazia convida a perguntar');
    S.falharConversa = 1;
    await d.locator('button:has-text("Como foi ontem?")').click();
    ok(await espera(() => ultimo(S)?.corpo?.texto === 'Como foi ontem?'), 'a pergunta pronta é mandada como está');
    ok(await espera(async () => /Não consegui atualizar agora\./.test(await d.innerText())), 'a leitura que falha depois avisa, e a conversa fica');
    S.foraDoAr = true;
    ok(await espera(async () => /O Mister está fora do ar agora\. O que já foi dito continua aqui\./.test(await d.innerText()), 20000), 'fora do ar: diz, e o que foi dito continua');
    ok((await d.locator('textarea').count()) === 0, 'fora do ar, não há onde escrever');
    await ctx.close();
  }

  // ── 8b. O pedido do próximo plano de conteúdo (P55): cada situação, o link do Liame e o toque de cada botão ──
  {
    const { ctx, page, erros, S } = await abrir(1280, '/mister?parte=para-voce', { cartoes: PLANOS() });
    await pronta(page);
    const de = async (id) => (await doCartao(page, id).innerText()).replace(/\s+/g, ' ');
    const situacao = (nome) => page.locator(`[role="group"][aria-label="Situação"] button:has-text("${nome}")`).click();
    const d3 = diaSP(3);
    const pr = await de(PLANO_PRONTO);
    ok(/Marketing/.test(pr) && /12 postagens, de 01\/02 a 28\/02\. Faltam 2 fotos\. A aprovação é no Liame\./.test(pr), `plano pronto: o que veio e onde se aprova (${umaLinha(pr, 300)})`);
    ok(new RegExp(`Responder até: \\S+ ${d3.slice(8)}/${d3.slice(5, 7)}`).test(pr) && /Se ninguém responder: nada é publicado sem a sua aprovação/.test(pr), 'plano pronto: até quando decidir e que nada sai sem a aprovação');
    const abre = doCartao(page, PLANO_PRONTO).locator('a:has-text("Abrir no Liame")');
    ok((await abre.getAttribute('href')) === LINK_DO_PLANO && (await abre.getAttribute('target')) === '_blank' && /noopener/.test((await abre.getAttribute('rel')) ?? ''), 'plano pronto: "Abrir no Liame" leva ao endereço que o servidor mandou, em outra aba');
    ok(!/pede o PIN|Aprovar/.test(pr), 'plano pronto: o Regem não aprova o plano daqui');
    const nd = await de(PLANO_NAO_DEU);
    ok(/Nada mudou nas postagens de hoje\./.test(nd) && /Pedir de novo um toque/.test(nd) && /Deixar para lá um toque/.test(nd), `não ficou pronto: o motivo e os dois botões (${umaLinha(nd, 300)})`);
    ok(/O Liame não respondeu a tempo/.test(await de(PLANO_VENCIDO)), 'vencido: diz que o Liame não respondeu a tempo');
    // O que sai para o servidor em cada toque.
    S.respostas = [{ texto: 'Pedi ao Liame. Eu aviso quando ficar pronto.' }];
    await doCartao(page, PLANO_NAO_DEU).locator('button:has-text("Pedir de novo")').click();
    ok(await aviso(page, 'Pedi ao Liame. Eu aviso quando ficar pronto.'), '"Pedir de novo": a resposta do Mister em aviso rápido');
    ok(iguais(ultimo(S), { p: `/mister/para-voce/itens/${PLANO_NAO_DEU}/tocar`, corpo: { botao: `pla:n:${uuid(22)}` } }), `"Pedir de novo" manda o botão do pedido (${JSON.stringify(ultimo(S))})`);
    await doCartao(page, PLANO_PRONTO).locator('button:has-text("Agora não")').click();
    ok(await espera(() => iguais(ultimo(S), { p: `/mister/para-voce/itens/${PLANO_PRONTO}/tocar`, corpo: { botao: `pla:nao:${uuid(21)}` } })), `"Agora não" do plano é um toque, sem perguntar quando voltar (${JSON.stringify(ultimo(S))})`);
    ok(await espera(async () => (await doCartao(page, PLANO_PRONTO).count()) === 0), 'respondido: o plano sai de "Esperando você"');
    await situacao('Em andamento');
    ok(await espera(async () => (await doCartao(page, PLANO_MONTANDO).count()) === 1), 'o pedido que o Liame está montando fica em "Em andamento"');
    const mo = await de(PLANO_MONTANDO);
    ok(/Você pediu às 14:20, de 01\/02 a 28\/02\. O Mister avisa quando ficar pronto\./.test(mo) && !/um toque/.test(mo) && !/Abrir no Liame/.test(mo), `montando: diz o que foi pedido, sem botão nem link (${umaLinha(mo, 300)})`);
    await situacao('Feitas');
    ok(await espera(async () => (await doCartao(page, PLANO_JA_HAVIA).count()) === 1), 'o "já havia um plano" fica em "Feitas"');
    ok(!/Abrir no Liame/.test(await de(PLANO_JA_HAVIA)), 'endereço sem https não vira link');
    ok(erros.length === 0, `sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }
  // Sem o WhatsApp ligado, o botão do cartão espera, e o link do Liame continua valendo.
  {
    const { ctx, page } = await abrir(1280, '/mister?parte=para-voce', { cartoes: PLANOS(), whatsapp: { ligado: false, pausadoEm: null } });
    await pronta(page);
    ok(await doCartao(page, PLANO_NAO_DEU).locator('button:has-text("Pedir de novo")').isDisabled(), 'sem WhatsApp ligado: "Pedir de novo" espera');
    ok((await doCartao(page, PLANO_PRONTO).locator('a:has-text("Abrir no Liame")').count()) === 1, 'sem WhatsApp ligado: "Abrir no Liame" continua');
    await ctx.close();
  }

  // ── 9. As 16 larguras: cada peça aberta ──
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/mister', { whatsapp: { ligado: true, pausadoEm: emMin(-600) }, cartoes: [...CARTOES(), ...PLANOS()] });
    await pronta(page);
    await page.waitForSelector('#t-faz ~ *, [aria-labelledby="t-faz"] li', { timeout: 10000 });
    await page.click('summary');
    await conferir(page, w, '"Para você"', 'main');
    // O link do plano também é toque de celular (a medida acima olha botão e campo).
    const doLiame = await doCartao(page, PLANO_PRONTO).locator('a:has-text("Abrir no Liame")').boundingBox();
    ok(!!doLiame && doLiame.height >= 39.5, `${w}px: "Abrir no Liame" com 40 px ou mais (${Math.round(doLiame?.height ?? 0)})`);
    if (FOTOS.includes(w)) await doCartao(page, PLANO_PRONTO).screenshot({ path: foto(`${w}-plano-pronto.png`) });
    if (FOTOS.includes(w)) await doCartao(page, PLANO_NAO_DEU).screenshot({ path: foto(`${w}-plano-nao-deu.png`) });
    if (FOTOS.includes(w)) {
      // a lista é mais alta que a janela: a foto inteira pede a janela da altura dela (o topo da tela rola por dentro)
      const antes = page.viewportSize();
      const alta = (await page.locator('[aria-labelledby="t-espera"]').first().boundingBox())?.height ?? 0;
      await page.setViewportSize({ width: w, height: Math.ceil(alta) + 500 });
      await page.locator('[aria-labelledby="t-espera"]').first().screenshot({ path: foto(`${w}-lista.png`) });
      await page.setViewportSize(antes);
      await page.locator('[aria-labelledby="t-faz"]').first().screenshot({ path: foto(`${w}-faz.png`) });
    }
    const aberto = async (abrirPeca, titulo, nome, voltaPara = null) => {
      await abrirPeca();
      const d = page.locator('[role="dialog"]');
      await d.waitFor({ timeout: 6000 });
      await espera(async () => (await d.innerText()).includes(titulo));
      await conferir(page, w, nome, '[role="dialog"]');
      // O fundo escuro cobre a tela inteira: o espaçamento da página (`space-y`) empurrava a janela 20 px para baixo.
      const fundo = await d.evaluate((e) => {
        const r = e.closest('.fixed').getBoundingClientRect();
        return { topo: r.top, sobra: Math.round(innerHeight - r.bottom) };
      });
      ok(fundo.topo === 0 && fundo.sobra === 0, `${w}px: o fundo de ${nome} cobre a tela inteira (${JSON.stringify(fundo)})`);
      if (FOTOS.includes(w)) await page.screenshot({ path: foto(`${w}-${nome.replace(/\W+/g, '-')}.png`) });
      await page.keyboard.press('Escape');
      // A peça aberta de dentro de outra: o primeiro Esc volta à de antes, e o segundo fecha (Esc fecha só a de cima).
      if (voltaPara) {
        ok(await espera(async () => (await d.count()) === 1 && (await d.innerText()).includes(voltaPara), 2000), `${w}px: o Esc em ${nome} volta para "${voltaPara}"`);
        await page.keyboard.press('Escape');
      }
      ok(await espera(async () => (await d.count()) === 0, 2000), `${w}px: o Esc fecha ${nome}`);
    };
    await aberto(() => doCartao(page, BOLETO).locator('button:text-is("Agora não")').click(), 'No último dia com folga', 'agora-nao');
    await aberto(() => doCartao(page, BOLETO).locator('button:text-is("Não me mande isso")').click(), 'Só este caso', 'calar');
    await aberto(() => doCartao(page, SERVIDOR).locator('button:text-is("Ver de onde veio")').click(), 'O caminho', 'de-onde-veio');
    await aberto(() => doCartao(page, PIN).locator('button:has-text("Conferir e autorizar")').click(), 'Digite o seu PIN de aprovação', 'pin');
    S.vista = VISTA({ pin: { tipo: 'criar', frase: null } });
    await aberto(() => doCartao(page, PIN).locator('button:has-text("Conferir e autorizar")').click(), 'Crie antes o seu PIN de aprovação', 'pin-crie-antes');
    await aberto(async () => {
      await doCartao(page, PIN).locator('button:has-text("Conferir e autorizar")').click();
      await page.locator('[role="dialog"] button:has-text("Criar o PIN de aprovação")').click();
      await page.waitForSelector('#pa-frase');
    }, 'A sua frase secreta', 'pin-criar', 'Crie antes o seu PIN de aprovação');
    S.vista = VISTA();
    S.respostas = [{ texto: 'Confira estas três coisas:\n1. o computador está ligado;\n2. o cabo da internet está no lugar;\n3. a luz do roteador está acesa.', botoes: [{ id: 'x:1', titulo: 'Já conferi' }, { id: 'x:2', titulo: 'Chamar o suporte' }] }];
    await aberto(() => doCartao(page, SERVIDOR).locator('button:has-text("Como resolver")').click(), 'Chamar o suporte', 'resposta');
    await aberto(() => doCartao(page, PARADO).locator('button:text-is("Falar disto")').click(), 'Falar de outra coisa', 'conversa');
    await page.click('[aria-label="Partes do Mister"] button:has-text("Jeito e memória")');
    await page.waitForSelector('#pv-das', { timeout: 10000 });
    const b = page.locator('[aria-labelledby="t-hora"]').first();
    await b.scrollIntoViewIfNeeded();
    const m = (await medir(page)).filter((x) => !/^toque/.test(x));
    ok(m.length === 0, `${w}px: "Quando ele pode falar" sem barra lateral (${umaLinha(m.join(' | '), 300)})`);
    const e2 = await esmagados(page, '[aria-labelledby="t-hora"]');
    ok(e2.length === 0, `${w}px: "Quando ele pode falar" sem texto esmagado (${umaLinha(e2.join(' | '), 300)})`);
    if (FOTOS.includes(w)) await b.screenshot({ path: foto(`${w}-quando.png`) });
    ok(erros.length === 0, `${w}px: sem erro na página (${umaLinha(erros.join(' | '))})`);
    await ctx.close();
  }
}

// ROTEIRO — o ponto oficial pela Secullum (fase P1; protótipo mockups/regem-ponto-secullum.html, aprovado pelo dono em 19/12/2026
// com as recomendadas, PS-1 a PS-12). Com a API simulada:
//  • o menu (PS-3, ERR-213 pelos dois lados): sem o módulo "Terminal de ponto", "Gerenciamento de ponto" aparece para o
//    presidente e some para a supervisão; com o módulo, a supervisão vê;
//  • "Ligar a Secullum" em 3 passos: o usuário (o corpo leva só o e-mail e a senha; a senha some da tela), o banco (mais de
//    um), as lojas (a de mesmo CNPJ nasce marcada, a sem CNPJ não se marca, o "Entendi" libera o botão) e o corpo das lojas;
//    a recusa da Secullum aparece como o servidor escreveu;
//  • o gerente não vê os botões nem o usuário da Secullum (PS-2);
//  • em 16 larguras, com a Secullum ligada: o cartão, o Ponto de hoje e do mês (tabela no largo, cartões no estreito), a gaveta
//    da pessoa, Pessoas na Secullum e a gaveta de quem não casou, "Desligar" e "Trocar o usuário" — cada um ABERTO, sem barra
//    para o lado, nada fora da janela, nenhum texto vazando ou esmagado (V45, ERR-1748, ERR-1822: as linhas contadas pelo
//    Range), e o Esc fechando só o de cima;
//  • a leitura atrasada ("Sem leitura desde 08:12", nunca "Ainda não bateu" — V37), precisa religar, a primeira leitura, as
//    pessoas casando, a lista vazia e os erros com "Tentar de novo";
//  • "Desligar" manda a escolha do terminal (PS-5);
//  • a parte 2 (PS-4): o "Meu ponto" e o terminal numa loja da Secullum em cada largura (o aviso no lugar dos botões, a
//    marcação guardada sem internet que não foi gravada, a tela de descanso), a recusa 409 com os botões e a faixa da gestão
//    com as marcações não gravadas;
//  • o Console da DMS › Ponto oficial: só contagens (PS-10), a gaveta da ligação, 16 larguras.
import { fotoDoComoFaco, responder, tokenFalso, umaLinha } from './comum.mjs';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Marcos Teixeira', perm: { ponto_gerencial: { ver: true, editar: true } } });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Elaine Prado', perm: { ponto_gerencial: { ver: true, editar: true } } });
const SUPERVISAO = tokenFalso({ cat: 'supervisao', perfil: 'supervisao', nome: 'Sara', perm: { ponto_gerencial: { ver: true } } });
const DIRETORIA = tokenFalso({ escopo: 'distribuicao', perfil: 'diretoria', nome: 'Rodrigo' });
const TECNICO = tokenFalso({ escopo: 'distribuicao', perfil: 'tecnico', nome: 'Técnica' });
const FOTOS = [375, 1440];
const SENHA = 'Senha-De-Exemplo-9x';

const agora = Date.now();
const haMin = (m) => new Date(agora - m * 60000).toISOString();
const diaSP = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const HOJE = diaSP(agora);
const somarDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const COMP = HOJE.slice(0, 7);
const [anoH, mesH] = HOJE.split('-').map(Number);
const COMP_PASSADA = mesH === 1 ? `${anoH - 1}-12` : `${anoH}-${String(mesH - 1).padStart(2, '0')}`;
const NOME_COMPRIDO = 'Maria Aparecida dos Santos Albuquerque Figueiredo';

const LOJAS = [
  { unidadeId: 'u1', nome: 'Centro', empresaNome: 'BURGER DA PRAÇA CENTRO', tipoRelogio: 'rep_c_1510' },
  { unidadeId: 'u2', nome: 'Norte', empresaNome: 'BURGER DA PRAÇA NORTE', tipoRelogio: 'rep_c_1510' },
];
const situacao = (estado, o = {}) => ({
  estado,
  frase:
    {
      nao_ligado: 'A Secullum não está ligada. O presidente liga em "Ligar a Secullum".',
      configurando: 'A ligação com a Secullum ainda não terminou: falta escolher o banco ou as lojas.',
      ligado: 'Ligado. O ponto da Secullum chega aqui sozinho.',
      precisa_religar: 'O ponto parou de chegar porque a senha da Secullum mudou. Peça a quem cuida da Secullum para religar.',
      desligado: 'A Secullum foi desligada. O que já foi lido fica para consulta.',
    }[estado] ?? '',
  banco: ['ligado', 'precisa_religar', 'configurando'].includes(estado) ? { id: 7, nome: 'BURGER DA PRAÇA' } : null,
  usuario: null,
  ligadoEm: ['ligado', 'precisa_religar'].includes(estado) ? haMin(95) : null,
  lojas: ['ligado', 'precisa_religar'].includes(estado) ? LOJAS : [],
  ultimaLeitura: { em: haMin(3), emDia: true },
  // As marcações do Regem recusadas em 30 dias (PS-4, parte 2): a faixa da gestão com a lista.
  naoGravadas: ['ligado', 'precisa_religar'].includes(estado) ? 4 : 0,
  ...o,
});
// PS-4 (parte 2 do servidor, seção 15 do plano): a loja na Secullum desde 50 min atrás, como o PIN e o "Meu ponto" leem.
const DESDE = haMin(50);
const MARCACAO_NAO_GRAVADA = { id: 'r1', colaboradorId: 'c2', unidadeId: 'u1', tipo: 'entrada', marcadoEm: haMin(20), desde: DESDE };
const PONTO_NA_SECULLUM = {
  unidadeId: 'u1',
  pontoNaSecullum: true,
  pontoNaSecullumDesde: DESDE,
  pontoDoRegemDesligado: false,
  codigo: 'PONTO_NA_SECULLUM',
  frase: 'O ponto desta loja é batido no relógio da Secullum.',
  marcacoesNaoGravadas: [MARCACAO_NAO_GRAVADA],
  marcacoesNaoGravadasLidas: true,
};
const PIN_NA_SECULLUM = {
  access_token: tokenFalso({ cat: 'execucao', perfil: 'execucao', nome: 'Bruno Lima' }),
  nome: 'Bruno Lima',
  matricula: '0042',
  user: { colaboradorId: 'c2' },
  pontoNaSecullum: true,
  pontoNaSecullumDesde: DESDE,
  pontoDoRegemDesligado: false,
  codigoDoPonto: 'PONTO_NA_SECULLUM',
  fraseDoPonto: 'O ponto desta loja é batido no relógio da Secullum.',
  marcacoesNaoGravadas: [MARCACAO_NAO_GRAVADA],
  marcacoesNaoGravadasLidas: true,
};
// O PIN de um servidor que não leu a loja (os campos nulos): os botões ficam, e a recusa 409 da marcação liga o aviso.
const PIN_SEM_LEITURA = { ...PIN_NA_SECULLUM, pontoNaSecullum: null, pontoNaSecullumDesde: null, pontoDoRegemDesligado: null, codigoDoPonto: null, fraseDoPonto: null, marcacoesNaoGravadas: [], marcacoesNaoGravadasLidas: false };
const NAO_GRAVADAS = {
  total: 4,
  maisDeCem: false,
  itens: [
    { id: 'r1', colaboradorId: 'c2', nome: 'Bruno Lima', unidadeId: 'u1', loja: 'Centro', tipo: 'entrada', origem: 'terminal', marcadoEm: haMin(20), dia: HOJE, desde: DESDE, recusadaEm: haMin(15), batidasNaSecullum: ['10:12'] },
    { id: 'r2', colaboradorId: 'c3', nome: 'Carla Mendes', unidadeId: 'u1', loja: 'Centro', tipo: 'intervalo_inicio', origem: 'web', marcadoEm: haMin(30), dia: HOJE, desde: DESDE, recusadaEm: haMin(15), batidasNaSecullum: [] },
    { id: 'r3', colaboradorId: 'c9', nome: 'Paulo Viana', unidadeId: 'u2', loja: 'Norte', tipo: 'saida', origem: 'terminal', marcadoEm: haMin(35), dia: HOJE, desde: DESDE, recusadaEm: haMin(15), batidasNaSecullum: null },
    { id: 'r4', colaboradorId: 'c8', nome: NOME_COMPRIDO, unidadeId: 'u1', loja: 'Centro', tipo: 'intervalo_fim', origem: 'app', marcadoEm: haMin(40), dia: HOJE, desde: DESDE, recusadaEm: haMin(15), batidasNaSecullum: ['09:58', '14:00'] },
  ],
};
const pessoaHoje = (id, nome, unidadeId, situacaoP, batidas, extra = {}) => ({
  colaboradorId: id,
  nome,
  unidadeId,
  escala: { inicio: '10:00:00', fim: '18:00:00' },
  batidas,
  situacao: situacaoP,
  atrasoMin: 0,
  saiu: batidas.length > 0 && batidas.length % 2 === 0,
  ...extra,
});
const HOJE_PESSOAS = [
  pessoaHoje('c1', 'Ana Paula Souza', 'u1', 'atraso', ['10:07'], { atrasoMin: 7 }),
  pessoaHoje('c2', 'Bruno Lima', 'u1', 'atraso', ['10:12'], { atrasoMin: 12 }),
  pessoaHoje('c3', 'Carla Mendes', 'u1', 'bateu', ['09:58']),
  pessoaHoje('c4', 'João Pedro Reis', 'u1', 'nao_bateu', []),
  pessoaHoje('c5', 'Karen Duarte', 'u1', 'entra_mais_tarde', [], { escala: { inicio: '17:00:00', fim: '23:00:00' } }),
  pessoaHoje('c6', 'Lucas Moreira', 'u1', 'sem_escala', ['10:20'], { escala: null }),
  pessoaHoje('c7', 'Fábio Nunes', 'u1', 'bateu', ['05:58', '10:02']),
  pessoaHoje('c8', NOME_COMPRIDO, 'u1', 'folga', [], { escala: null }),
  pessoaHoje('c9', 'Paulo Viana', 'u2', 'sem_ligacao', []),
  pessoaHoje('c10', 'Tiago Freitas', 'u2', 'bateu', ['10:00']),
];
const contagens = (ps) => ps.reduce((a, p) => ({ ...a, [p.situacao]: (a[p.situacao] ?? 0) + 1 }), {});
const pessoaMes = (id, nome, unidadeId, o = {}) => ({
  colaboradorId: id,
  nome,
  unidadeId,
  situacao: 'ligado',
  horas: { normais: 7200, noturnas: 0, extras: 150 },
  calculadoEm: haMin(60 * 7),
  atrasos: 1,
  faltas: 0,
  ...o,
});
const MES_PESSOAS = [
  pessoaMes('c1', 'Ana Paula Souza', 'u1', { atrasos: 3, horas: { normais: 7020, noturnas: 0, extras: 250 } }),
  pessoaMes('c2', 'Bruno Lima', 'u1', { atrasos: 5, faltas: 1 }),
  pessoaMes('c3', 'Carla Mendes', 'u1', { atrasos: 0, horas: { normais: 6800, noturnas: 95, extras: 0 } }),
  pessoaMes('c4', 'João Pedro Reis', 'u1', { atrasos: 4, faltas: 2, horas: null, calculadoEm: null }),
  pessoaMes('c8', NOME_COMPRIDO, 'u1'),
  pessoaMes('c9', 'Paulo Viana', 'u2', { situacao: 'sem_ligacao', horas: null, calculadoEm: null, atrasos: 0, faltas: 0 }),
];
// Os dias do cartão de uma pessoa (o mês do pedido, até hoje).
function diasDoMes(comp) {
  const dias = [];
  for (let d = `${comp}-01`; d.startsWith(comp) && d <= HOJE; d = somarDias(d, 1)) {
    const semana = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (semana === 1) {
      dias.push({ data: d, escala: null, situacao: 'sem_batida', batidas: [], horas: null, previa: null, falta: false });
      continue;
    }
    const inst = (h) => `${d}T${h}:00-03:00`;
    dias.push({
      data: d,
      escala: { inicio: '10:00', fim: '18:00' },
      situacao: d === HOJE ? 'incompleto' : 'lido',
      batidas:
        d === HOJE
          ? [{ tipo: 'entrada', instante: inst('10:07') }]
          : [
              { tipo: 'entrada', instante: inst('10:09') },
              { tipo: 'saida_intervalo', instante: inst('14:02') },
              { tipo: 'volta', instante: inst('15:00') },
              { tipo: 'saida', instante: inst('18:30') },
            ],
      horas: d === HOJE ? null : { normais: 420, noturnas: 0, extras: 30 },
      previa: d === HOJE ? { atrasoMin: 7, saidaAntesMin: 0, extraMin: 0 } : { atrasoMin: 9, saidaAntesMin: 0, extraMin: 30 },
      falta: false,
    });
  }
  return dias;
}
const PESSOAS = {
  estado: 'ligado',
  listaLidaEm: haMin(4),
  noRegem: [
    { colaboradorId: 'c1', nome: 'Ana Paula Souza', unidadeId: 'u1', cpf: '***.418.276-**', situacao: 'casado', naSecullum: { nome: 'ANA PAULA SOUZA', admissao: '2025-03-02', demissao: null }, semPis: false },
    { colaboradorId: 'c2', nome: 'Bruno Lima', unidadeId: 'u1', cpf: '***.902.114-**', situacao: 'casado', naSecullum: { nome: 'BRUNO LIMA', admissao: '2024-11-10', demissao: null }, semPis: true },
    { colaboradorId: 'c8', nome: NOME_COMPRIDO, unidadeId: 'u1', cpf: '***.198.456-**', situacao: 'casado', naSecullum: { nome: 'MARIA APARECIDA DOS SANTOS ALBUQUERQUE FIGUEIREDO', admissao: '2023-01-15', demissao: null }, semPis: false },
    { colaboradorId: 'c9', nome: 'Paulo Viana', unidadeId: 'u2', cpf: null, situacao: 'sem_cpf', naSecullum: null, semPis: false },
    { colaboradorId: 'c11', nome: 'Rita Gomes', unidadeId: 'u2', cpf: '***.733.105-**', situacao: 'nao_esta_na_secullum', naSecullum: null, semPis: false },
  ],
  soNaSecullum: [{ nome: 'SERGIO M COSTA', cpf: '***.552.903-**', empresaNome: 'BURGER DA PRAÇA NORTE', admissao: '2026-02-01', demissao: null }],
};
const LOJAS_DA_LIGACAO = [
  { unidadeId: 'u1', nome: 'Centro', cnpj: '12345678000190', cnpjOrigem: 'fiscal_loja', empresa: { documento: '12345678000190', nome: 'BURGER DA PRAÇA CENTRO', desativada: false }, usa: false, tipoRelogio: 'rep_c_1510' },
  { unidadeId: 'u2', nome: 'Norte', cnpj: null, cnpjOrigem: null, empresa: null, usa: false, tipoRelogio: null },
];
const CONSOLE = {
  totais: { empresas: 3, ligadas: 1, precisamReligar: 0, suspensas: 1, configurando: 0, desligadas: 1, comFalha24h: 1 },
  empresas: [
    { tenantId: 't-cafe', empresa: 'Café da Esquina', estado: 'precisa_religar', recusas: 3, bancoId: 12, erroTipo: 'senha', erroTecnico: 'HTTP 401 invalid_grant', erroEm: haMin(60 * 11), ligadoEm: haMin(60 * 24 * 20), desligadoEm: null, proximaLeitura: null, fonteLidaEm: haMin(60 * 12), lojas: 1, pessoas: 6, ultimaOk: haMin(60 * 12), falhas24h: 3, filaPendente: 6, desistiu7d: 0, chamadasNaHora: 0, suspensa: true, tetoPorHora: 100 },
    { tenantId: 't-burger', empresa: 'Burger da Praça Restaurantes e Lanchonetes Reunidas do Brasil', estado: 'ligado', recusas: 0, bancoId: 7, erroTipo: null, erroTecnico: null, erroEm: null, ligadoEm: haMin(95), desligadoEm: null, proximaLeitura: new Date(agora + 2 * 60000).toISOString(), fonteLidaEm: haMin(3), lojas: 2, pessoas: 19, ultimaOk: haMin(3), falhas24h: 0, filaPendente: 0, desistiu7d: 0, chamadasNaHora: 16, suspensa: false, tetoPorHora: 100 },
    { tenantId: 't-sorv', empresa: 'Sorveteria Sol', estado: 'desligado', recusas: 0, bancoId: 3, erroTipo: null, erroTecnico: null, erroEm: null, ligadoEm: haMin(60 * 24 * 40), desligadoEm: haMin(60 * 24 * 17), proximaLeitura: null, fonteLidaEm: haMin(60 * 24 * 17), lojas: 3, pessoas: 22, ultimaOk: haMin(60 * 24 * 17), falhas24h: 0, filaPendente: 0, desistiu7d: 0, chamadasNaHora: 0, suspensa: false, tetoPorHora: 100 },
  ],
};

// ── as medidas (V45) ─────────────────────────────────────────────────────────────────────────────────────────────────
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
        // A faixa das partes desliza no celular sem barra à mostra (`.faixa-abas`): é o desenho dela, não rolagem da página.
        if (el.classList.contains('faixa-abas') && window.innerWidth < 640) continue;
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    for (const el of document.querySelectorAll('main *, [role="dialog"] *, [role="alertdialog"] *')) {
      if (!el.getClientRects().length || el.closest('.faixa-abas')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.right > window.innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}" ${Math.round(r.right)}>${window.innerWidth}`);
      const cs = getComputedStyle(el);
      if (
        /^(SPAN|P|B|STRONG|DD|DT|TD|TH|LABEL|H1|H2|H3|A|LI|LEGEND|BUTTON)$/.test(el.tagName) &&
        el.children.length === 0 &&
        el.scrollWidth > el.clientWidth + 1 &&
        cs.overflowX === 'visible' &&
        cs.display !== 'inline' &&
        el.clientWidth > 0 &&
        (el.textContent ?? '').trim()
      )
        achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 24)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    return [...new Set(achados)];
  });

/**
 * Texto esmagado (ERR-1822, LIC-958): (a) a palavra de letras partida em duas linhas (o pedaço com algarismo, "/", "." ou "@"
 * é código ou endereço, que quebra de propósito); (b) 3 linhas ou mais com até 2 palavras por linha — as linhas contadas pelos
 * topos dos retângulos de um `Range` sobre o TEXTO, nunca pela altura da caixa (a célula e o `dd` esticam).
 */
const esmagados = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    for (const raiz of document.querySelectorAll(s)) {
      const porElemento = new Map();
      const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode;
        const el = t.parentElement;
        if (!el || !t.textContent.trim() || !el.getClientRects().length || el.closest('.sr-only')) continue;
        if (!porElemento.has(el)) porElemento.set(el, []);
        porElemento.get(el).push(t);
      }
      for (const [el, nos] of porElemento) {
        const topos = [];
        let palavras = 0;
        for (const t of nos) {
          const r = document.createRange();
          r.selectNodeContents(t);
          for (const c of r.getClientRects()) if (c.width > 0 && c.height > 0) topos.push(c.top);
          const texto = t.textContent;
          for (const m of texto.matchAll(/\S+/g)) {
            palavras++;
            const limpo = m[0].replace(/^[("“'«]+|[)"”'».,;:!?]+$/g, '');
            if (!/^[A-Za-zÀ-ÿ-]{4,}$/.test(limpo)) continue;
            const ini = m.index + m[0].indexOf(limpo);
            const rr = document.createRange();
            rr.setStart(t, ini);
            rr.setEnd(t, ini + limpo.length);
            const tops = [...rr.getClientRects()].filter((c) => c.width > 0).map((c) => Math.round(c.top));
            if (new Set(tops).size > 1) achados.push(`palavra partida "${limpo}"`);
          }
        }
        const altura = parseFloat(getComputedStyle(el).lineHeight) || 18;
        topos.sort((a, b) => a - b);
        let linhas = topos.length ? 1 : 0;
        for (let i = 1; i < topos.length; i++) if (topos[i] - topos[i - 1] > altura / 2) linhas++;
        if (linhas >= 3 && palavras / linhas <= 2) achados.push(`esmagado "${(el.textContent ?? '').trim().slice(0, 30)}" ${linhas} linhas em ${Math.round(el.getBoundingClientRect().width)} px`);
      }
    }
    return [...new Set(achados)];
  }, sel);

const texto = (page, sel = 'main') => page.evaluate((s) => document.querySelector(s)?.innerText.replace(/\s+/g, ' ') ?? '', sel);
const chega = async (page, trechos, sel = 'main', prazo = 8000) => {
  const fim = Date.now() + prazo;
  let t = '';
  for (;;) {
    t = await texto(page, sel);
    const faltam = trechos.filter((x) => !t.includes(x));
    if (!faltam.length) return { ok: true, t, faltam };
    if (Date.now() > fim) return { ok: false, t, faltam };
    await new Promise((r) => setTimeout(r, 150));
  }
};

// As lacunas da PR: a gaveta do console (o detalhe, só contagens e a trilha) e as minhas batidas no "Meu ponto".
const DETALHE = {
  tenantId: 't-burger', empresa: 'Burger da Praça', situacao: 'lendo', estado: 'ligado', recusas: 0, bancoNome: 'BURGER DA PRAÇA',
  ligadoEm: haMin(60 * 3), desligadoEm: null, cursor: '1204388', fonteLidaEm: haMin(3), proximaLeitura: haMin(-2), proximaTentativa: null,
  erroTipo: null, erroTecnico: null, erroEm: null, recusadaDesde: null, credencialGuardada: true, pausadaEm: null, pausaMotivo: null,
  lojas: 2, pessoasNaSecullum: 19, pessoasCasadas: 16, ultimaLeitura: haMin(3), falhas24h: 0, filaPendente: 0, desistiu7d: 0,
  chamadasNaHora: 0, tetoPorHora: 100, divergencias: { semCpf: 1, cpfNaoAchado: 1, soNaSecullum: 1 },
  trilha: [{ em: haMin(60 * 3), texto: 'Ligação começada: o usuário da Secullum foi conferido (pelo presidente).' }, { em: haMin(3), texto: 'Última leitura das batidas: 37 registros.' }],
  acoes: ['ler_agora', 'pausar'],
};
const MINHAS = {
  ligado: true,
  motivo: null,
  lidoEm: haMin(4),
  dias: [0, 1, 2, 3, 4, 5, 6].map((n) => {
    const d = new Date(Date.now() - n * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    return n === 6
      ? { data: d, escala: null, situacao: 'nao_lido', batidas: [], lidoEm: null }
      : { data: d, escala: { inicio: '10:00', fim: '18:00' }, situacao: n === 0 ? 'incompleto' : 'lido', batidas: [{ tipo: 'entrada', instante: `${d}T10:07:00-03:00` }, ...(n === 0 ? [] : [{ tipo: 'saida', instante: `${d}T18:02:00-03:00` }])], lidoEm: haMin(4) };
  }),
};

export default async function roteiroPontoOficial({ nav, base, ok, foto, larguras }) {
  /** Abre uma tela com a API simulada. `S` guarda o que a tela pediu e o que cada rota devolve agora. */
  async function abrir(w, caminho, o = {}) {
    const token = o.token ?? PRESIDENTE;
    const dist = !!o.dist;
    const S = {
      pedidos: [],
      corpos: {},
      modulos: o.modulos ?? { terminal_ponto: true },
      situacao: o.situacao ?? situacao('ligado'),
      hoje: o.hoje ?? null,
      pessoas: o.pessoas ?? PESSOAS,
      falharSituacao: o.falharSituacao ?? 0,
      falharPessoas: o.falharPessoas ?? 0,
      ligarRecusa: o.ligarRecusa ?? null,
      // PS-4: o que o "Meu ponto" lê antes ('falha' = 500), o PIN do terminal e a recusa 409 da marcação.
      pontoNaLoja: o.pontoNaLoja ?? PONTO_NA_SECULLUM,
      pin: o.pin ?? PIN_NA_SECULLUM,
      marcarRecusa: o.marcarRecusa ?? true,
    };
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript(([jwt, ehDist]) => localStorage.setItem(ehDist ? 'regem_dist_token' : 'regen_token', jwt), [token, dist]);
    // O terminal de ponto pareado com a loja Centro (o pareamento guarda só a loja).
    if (o.terminal) await ctx.addInitScript(() => localStorage.setItem('regen_terminal', JSON.stringify({ unidadeId: 'u1', unidadeNome: 'Loja Centro' })));
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      S.pedidos.push(`${metodo} ${p}${u.search}`);
      const corpo = () => {
        const c = JSON.parse(req.postData() || '{}');
        S.corpos[p] = [...(S.corpos[p] ?? []), c];
        return c;
      };
      if (p === '/modulos/meus') return responder(route, S.modulos);
      if (p === '/ping') return responder(route, { ok: true, versao: 'roteiro' });
      if (p === '/ponto-oficial/marcacoes-nao-gravadas') return responder(route, NAO_GRAVADAS);
      if (p === '/ponto/situacao') return S.pontoNaLoja === 'falha' ? responder(route, { statusCode: 500, message: 'Falha de exemplo' }, 500) : responder(route, S.pontoNaLoja);
      if (p === '/auth/pin' && metodo === 'POST') {
        corpo();
        return responder(route, S.pin, 201);
      }
      if (p === '/ponto/marcar' && metodo === 'POST') {
        corpo();
        if (S.marcarRecusa) return responder(route, { statusCode: 409, code: 'PONTO_NA_SECULLUM', message: 'O ponto desta loja é batido no relógio da Secullum.', desde: DESDE }, 409);
        return responder(route, { tipo: 'entrada', nsr: 7, marcadoEm: new Date().toISOString(), colaboradorNome: 'Bruno Lima', hash: 'abc' }, 201);
      }
      if (p === '/distribuicao/me') return responder(route, { sub: 'u1', nome: 'Rodrigo', perfil: JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).perfil });
      if (p === '/distribuicao/ponto-oficial') return responder(route, o.console ?? CONSOLE);
      // As lacunas da PR: a gaveta do console (o detalhe e as ações), o "Conferir de novo" e as minhas batidas.
      if (p.startsWith('/distribuicao/ponto-oficial/') && metodo === 'GET') return responder(route, { ...DETALHE, tenantId: p.split('/').at(-1) });
      if (p.startsWith('/distribuicao/ponto-oficial/') && metodo === 'POST') {
        corpo();
        return responder(route, { ok: true, jaEstava: false, situacao: p.endsWith('/pausar') ? 'pausada' : 'lendo' });
      }
      if (p === '/ponto-oficial/pessoas/conferir' && metodo === 'POST') {
        corpo();
        return responder(route, { pedido: true });
      }
      if (p === '/ponto-oficial/meu/batidas') return responder(route, o.minhas ?? MINHAS);
      if (p === '/ponto-oficial/situacao') {
        if (S.falharSituacao > 0) {
          S.falharSituacao--;
          return responder(route, { statusCode: 500, message: 'Falha de exemplo' }, 500);
        }
        const s = { ...S.situacao, usuario: token === PRESIDENTE && ['ligado', 'precisa_religar'].includes(S.situacao.estado) ? 'ponto.regem@burgerdapraca.com.br' : null };
        return responder(route, s);
      }
      if (p === '/ponto-oficial/hoje') {
        const ps = S.hoje ?? HOJE_PESSOAS;
        return responder(route, { estado: S.situacao.estado, ultimaLeitura: S.situacao.ultimaLeitura, pessoas: ps, contagens: contagens(ps) });
      }
      if (p === '/ponto-oficial/mes') {
        const comp = u.searchParams.get('competencia');
        const col = u.searchParams.get('colaboradorId');
        if (col) {
          const base = MES_PESSOAS.find((x) => x.colaboradorId === col) ?? pessoaMes(col, 'Pessoa', 'u1');
          return responder(route, { competencia: comp, estado: S.situacao.estado, pessoas: [{ ...base, dias: base.situacao === 'ligado' ? diasDoMes(comp) : undefined }] });
        }
        return responder(route, { competencia: comp, estado: S.situacao.estado, pessoas: MES_PESSOAS });
      }
      if (p === '/ponto-oficial/pessoas') {
        if (S.falharPessoas > 0) {
          S.falharPessoas--;
          return responder(route, { statusCode: 500, message: 'Falha de exemplo' }, 500);
        }
        return responder(route, S.pessoas);
      }
      if (p === '/ponto-oficial/ligacao/lojas' && metodo === 'GET') return responder(route, { estado: 'configurando', banco: { id: 7, nome: 'BURGER DA PRAÇA' }, lojas: LOJAS_DA_LIGACAO });
      if (p === '/ponto-oficial/ligacao' && metodo === 'POST') {
        corpo();
        if (S.ligarRecusa) return responder(route, { statusCode: 400, message: S.ligarRecusa }, 400);
        return responder(route, {
          estado: 'configurando',
          passo: 'banco',
          bancos: [
            { id: 7, nome: 'BURGER DA PRAÇA', empresas: 2, funcionarios: 17 },
            { id: 8, nome: 'BURGER DA PRAÇA — TESTE', empresas: 1, funcionarios: 3 },
          ],
        });
      }
      if (p === '/ponto-oficial/ligacao/banco' && metodo === 'POST') {
        corpo();
        return responder(route, { estado: 'configurando', passo: 'lojas', banco: { id: 8, nome: 'BURGER DA PRAÇA — TESTE' }, lojas: LOJAS_DA_LIGACAO });
      }
      if (p === '/ponto-oficial/ligacao/lojas' && metodo === 'POST') {
        corpo();
        S.situacao = situacao('ligado', { lojas: [LOJAS[0]], ultimaLeitura: { em: null, emDia: false } });
        return responder(route, { estado: 'ligado', lojas: LOJAS_DA_LIGACAO.map((l) => ({ ...l, usa: l.unidadeId === 'u1' })) });
      }
      if (p === '/ponto-oficial/ligacao/religar' && metodo === 'POST') {
        corpo();
        S.situacao = situacao('ligado');
        return responder(route, { estado: 'ligado' });
      }
      if (p === '/ponto-oficial/ligacao/desligar' && metodo === 'POST') {
        corpo();
        S.situacao = situacao('desligado');
        return responder(route, { estado: 'desligado' });
      }
      // O cartão "Afastamentos", no alto de Pessoas (mig 617): ninguém fora.
      if (p === '/ponto/afastamentos') return responder(route, { de: somarDias(HOJE, -60), ate: null, quantos: 0, itens: [] });
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(base + caminho);
    await page.waitForSelector(dist ? 'nav button:has-text("Frota")' : 'main', { timeout: 20000 });
    return { ctx, page, erros, S };
  }

  const gaveta = (page) => page.locator('[role="dialog"]').last();
  const fecharComEsc = async (page, peca, fundoVisivel, rotulo, w) => {
    await page.keyboard.press('Escape');
    await peca.waitFor({ state: 'detached', timeout: 4000 }).catch(() => null);
    ok((await peca.count()) === 0 && (await fundoVisivel()), `${w}: o Esc fecha só ${rotulo}`);
  };
  const conferirAberto = async (page, w, rotulo, sel) => {
    const m = await medir(page);
    ok(m.length === 0, `${w}: ${rotulo} aberto — nenhuma barra lateral e nada fora da janela ${umaLinha(m.slice(0, 3).join(' | '))}`);
    const e = await esmagados(page, sel);
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${umaLinha(e.slice(0, 3).join(' | '))}`);
  };
  const noCartao = (page) => page.locator('[aria-labelledby="ponto-oficial-titulo"]');
  // O Shell e a gaveta rolam por dentro: a foto da tela mostra só o começo. Para a foto, a janela fica alta (3.000 px) — o
  // conteúdo inteiro cabe sem rolar — e volta ao tamanho de antes (a largura não muda, então as medidas de lado continuam
  // valendo).
  const fotoAlta = async (page, nome) => {
    const v = page.viewportSize();
    await page.setViewportSize({ width: v.width, height: 3000 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: foto(`${nome}.png`) }).catch(() => null);
    await page.setViewportSize(v);
    await page.waitForTimeout(150);
  };
  const fotosDaGaveta = fotoAlta;

  // ── o menu (PS-3; ERR-213: o liga/desliga pelos dois lados) ──
  for (const [rotulo, token, modulos, deveVer] of [
    ['presidente sem o módulo', PRESIDENTE, { terminal_ponto: false }, true],
    ['supervisão sem o módulo', SUPERVISAO, { terminal_ponto: false }, false],
    ['supervisão com o módulo', SUPERVISAO, { terminal_ponto: true }, true],
  ]) {
    const { ctx, page } = await abrir(1280, '/pessoas', { token, modulos });
    await page.waitForResponse((x) => x.url().includes('/modulos/meus'), { timeout: 8000 }).catch(() => null);
    await page.waitForTimeout(400);
    const grupo = page.locator('aside button:has-text("Pessoas")').first();
    if (await grupo.count()) {
      if ((await grupo.getAttribute('aria-expanded')) === 'false') await grupo.click();
    }
    const vis = await page.locator('aside a:has-text("Gerenciamento de ponto")').count();
    ok(deveVer ? vis > 0 : vis === 0, `menu: ${rotulo} ${deveVer ? 'vê' : 'não vê'} "Gerenciamento de ponto" (achei ${vis})`);
    await ctx.close();
  }

  // ── a supervisão não pede o ponto oficial (o servidor recusaria) ──
  {
    const { ctx, page, S } = await abrir(1280, '/pessoas', { token: SUPERVISAO });
    await page.waitForTimeout(1200);
    ok(!S.pedidos.some((x) => x.includes('/ponto-oficial')), 'supervisão: a tela não pede o ponto oficial');
    await ctx.close();
  }

  // ── a situação fora do formato (ERR-1828): o cartão diz que não leu e a página segue de pé ──
  {
    const { ctx, page, S, erros } = await abrir(1280, '/pessoas', { situacao: [] });
    const r = await chega(page, ['Não consegui ler o ponto oficial agora.', 'Ponto de hoje']);
    ok(r.ok, `situação fora do formato: o erro no cartão e o resto da página (falta: ${r.faltam.join(' | ')})`);
    ok((await page.locator('text=Algo deu errado').count()) === 0 && erros.length === 0, `situação fora do formato: a página não cai${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    S.situacao = situacao('nao_ligado');
    await page.locator('main button:has-text("Tentar de novo")').first().click();
    ok((await chega(page, ['Não ligado'])).ok, 'situação fora do formato: "Tentar de novo" volta ao cartão');
    await ctx.close();
  }

  // ── ligar a Secullum: os 3 passos, os corpos e a recusa ──
  {
    const { ctx, page, S } = await abrir(1280, '/pessoas', { situacao: situacao('nao_ligado'), ligarRecusa: 'A Secullum recusou o e-mail ou a senha. Nada foi gravado.' });
    const r0 = await chega(page, ['Ponto oficial · Secullum', 'Não ligado', 'Precisa de um usuário da Secullum só para o Regem.']);
    ok(r0.ok, `não ligado: o cartão com o que precisa (falta: ${r0.faltam.join(' | ')})`);
    await noCartao(page).locator('button:has-text("Ligar a Secullum")').click();
    await gaveta(page).waitFor({ state: 'visible', timeout: 6000 });
    const r1 = await chega(page, ['Passo 1 de 3', 'Manutenções › Usuários › Cadastro', 'Manutenções › Integração com Sistemas', 'O que o Regem vai ler'], '[role="dialog"]');
    ok(r1.ok, `passo 1: os caminhos da Secullum confirmados na tela dela (falta: ${r1.faltam.join(' | ')})`);
    ok(await page.locator('[role="dialog"] button:has-text("Conferir e continuar")').isDisabled(), 'passo 1: sem e-mail e senha, "Conferir e continuar" fica desligado');
    await page.fill('#ligar-email', 'ponto.regem@burgerdapraca.com.br');
    await page.fill('#ligar-senha', SENHA);
    ok((await page.getAttribute('#ligar-senha', 'autocomplete')) === 'new-password', 'a senha não é preenchida pelo navegador (V54: new-password)');
    await page.click('[role="dialog"] button:has-text("Conferir e continuar")');
    const r2 = await chega(page, ['A Secullum recusou o e-mail ou a senha. Nada foi gravado.'], '[role="dialog"]');
    ok(r2.ok, 'a recusa da Secullum aparece como o servidor escreveu');
    S.ligarRecusa = null;
    await page.click('[role="dialog"] button:has-text("Conferir e continuar")');
    await page.waitForSelector('[role="dialog"] >> text=Qual banco de dados?', { timeout: 6000 });
    const corpoLigar = S.corpos['/ponto-oficial/ligacao']?.at(-1) ?? {};
    ok(JSON.stringify(Object.keys(corpoLigar).sort()) === '["email","senha"]' && corpoLigar.senha === SENHA, `o "Ligar" manda só o e-mail e a senha (${umaLinha(Object.keys(corpoLigar).join(','))})`);
    ok(!(await page.content()).includes(SENHA), 'depois do "Ligar", a senha não está mais na tela');
    await page.click('[role="dialog"] label:has-text("BURGER DA PRAÇA — TESTE")');
    await page.click('[role="dialog"] button:has-text("Continuar")');
    await page.waitForSelector('[role="dialog"] >> text=Cada loja com a empresa da Secullum', { timeout: 6000 });
    ok(JSON.stringify(S.corpos['/ponto-oficial/ligacao/banco']?.at(-1)) === '{"bancoId":8}', 'o banco escolhido vai como bancoId');
    const r3 = await chega(page, ['CNPJ 12.345.678/0001-90', 'na Secullum: BURGER DA PRAÇA CENTRO', 'Mesmo CNPJ', 'Sem CNPJ no Regem'], '[role="dialog"]');
    ok(r3.ok, `passo 3: o CNPJ e a empresa da Secullum de cada loja (falta: ${r3.faltam.join(' | ')})`);
    const chaveNorte = page.locator('[role="dialog"] button[role="switch"][aria-label="Usar o ponto oficial na loja Norte"]');
    ok((await chaveNorte.isDisabled()) && (await chaveNorte.getAttribute('aria-checked')) === 'false', 'a loja sem CNPJ não se marca');
    ok((await page.locator('[role="dialog"] button[role="switch"][aria-label="Usar o ponto oficial na loja Centro"]').getAttribute('aria-checked')) === 'true', 'a loja de mesmo CNPJ nasce marcada');
    ok(await page.locator('[role="dialog"] button:has-text("Ligar o ponto oficial")').isDisabled(), 'sem o "Entendi", o botão de ligar fica desligado');
    await page.check('#ligar-ciente');
    await page.click('[role="dialog"] button:has-text("Ligar o ponto oficial")');
    await page.locator('[role="dialog"]').waitFor({ state: 'detached', timeout: 6000 }).catch(() => null);
    const corpoLojas = S.corpos['/ponto-oficial/ligacao/lojas']?.at(-1) ?? {};
    ok(
      JSON.stringify(corpoLojas) === JSON.stringify({ lojas: [{ unidadeId: 'u1', usar: true, tipoRelogio: 'rep_c_1510' }, { unidadeId: 'u2', usar: false, tipoRelogio: null }], ciente: true }),
      `as lojas vão com o uso, o tipo do relógio e o ciente (${umaLinha(JSON.stringify(corpoLojas))})`,
    );
    const r4 = await chega(page, ['Ligado', 'Lendo pela primeira vez', 'Lendo o ponto da Secullum pela primeira vez']);
    ok(r4.ok, `ligado: o cartão relê e a primeira leitura aparece (falta: ${r4.faltam.join(' | ')})`);
    await ctx.close();
  }

  // ── o gerente: sem botões, sem o usuário da Secullum (PS-2) ──
  {
    const { ctx, page } = await abrir(1280, '/pessoas', { token: GERENTE });
    const r = await chega(page, ['Ponto oficial · Secullum', 'Só o presidente muda a ligação.']);
    ok(r.ok, `gerente: a frase no lugar dos botões (falta: ${r.faltam.join(' | ')})`);
    const t = await texto(page, '[aria-labelledby="ponto-oficial-titulo"]');
    ok(!t.includes('Trocar o usuário') && !t.includes('Desligar') && !t.includes('ponto.regem@'), `gerente: o cartão sem "Trocar o usuário", sem "Desligar" e sem o e-mail do usuário (${umaLinha(t)})`);
    await ctx.close();
  }

  // ── as 16 larguras, com a Secullum ligada ──
  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w, '/pessoas');
    const r = await chega(page, ['Ponto oficial · Secullum', 'Ligado', 'Ponto de hoje', 'Ana Paula Souza']);
    ok(r.ok, `${w}: o cartão e o ponto de hoje (falta: ${r.faltam.join(' | ')})`);
    await conferirAberto(page, w, 'a página com o ponto de hoje', 'main');
    const t = await texto(page);
    ok(t.includes('Atrasou 7 min') && t.includes('Ainda não bateu · escala às 10:00') && t.includes('Bateu sem escala') && t.includes('Folga hoje'), `${w}: os selos de hoje`);
    ok(t.includes('Na escala até agora') && t.includes('Destes, já bateram'), `${w}: os totais de hoje`);
    ok(t.includes('O ponto oficial das lojas Centro e Norte é o da Secullum'), `${w}: a faixa do ponto de gestão diz onde está o ponto oficial`);
    if (FOTOS.includes(w)) await fotoAlta(page, `hoje-${w}`);

    // as marcações do Regem que não foram gravadas (PS-4): a faixa com 3 e a gaveta com as 4
    const rn = await chega(page, [
      '4 marcações do Regem não foram gravadas nos últimos 30 dias',
      'Bruno Lima marcou a entrada às',
      'no terminal do Regem, sem internet, depois de o ponto oficial ligar',
      'Na Secullum, as batidas da pessoa nesse dia: 10:12.',
      'Na Secullum, nenhuma batida da pessoa nesse dia.',
      'Se a pessoa chegou na hora que marcou, o ajuste é na Secullum, com o motivo.',
    ]);
    ok(rn.ok, `${w}: a faixa das marcações não gravadas (falta: ${rn.faltam.join(' | ')})`);
    await page.locator('main button:has-text("Ver as 4")').click();
    const gn = gaveta(page);
    await gn.waitFor({ state: 'visible', timeout: 6000 });
    const rgn = await chega(page, ['Marcações que não foram gravadas', NOME_COMPRIDO, 'marcou a volta do intervalo', 'Loja Norte'], '[role="dialog"]');
    ok(rgn.ok, `${w}: a gaveta com as 4 marcações não gravadas (falta: ${rgn.faltam.join(' | ')})`);
    await conferirAberto(page, w, 'a gaveta das marcações não gravadas', '[role="dialog"]');
    if (FOTOS.includes(w)) await fotosDaGaveta(page, `nao-gravadas-${w}`);
    await fecharComEsc(page, gn, () => page.locator('main').isVisible(), 'a gaveta das marcações não gravadas', w);

    // a gaveta da pessoa
    await page.locator('main button[aria-label="Ver: Ana Paula Souza"]:visible').first().click();
    const g = gaveta(page);
    await g.waitFor({ state: 'visible', timeout: 6000 });
    const rg = await chega(page, ['Os últimos 7 dias · o cartão da Secullum', 'Ajustar uma batida', 'Abrir a Secullum', 'Cadastro', '***.418.276-**', 'Saída para o intervalo'], '[role="dialog"]');
    ok(rg.ok, `${w}: a gaveta da pessoa com o cartão, os meses, o ajuste e o cadastro (falta: ${rg.faltam.join(' | ')})`);
    await conferirAberto(page, w, 'a gaveta da pessoa', '[role="dialog"]');
    if (FOTOS.includes(w)) await fotosDaGaveta(page, `gaveta-pessoa-${w}`);
    await fecharComEsc(page, g, () => page.locator('main').isVisible(), 'a gaveta da pessoa', w);

    // este mês
    await page.click('main [aria-label="Período"] button:has-text("Este mês")');
    const rm = await chega(page, ['Os totais do mês são da Secullum', 'Sem o cálculo da Secullum', 'Com falta']);
    ok(rm.ok, `${w}: o mês com os totais da Secullum (falta: ${rm.faltam.join(' | ')})`);
    await conferirAberto(page, w, 'o ponto do mês', 'main');
    if (FOTOS.includes(w)) await fotoAlta(page, `mes-${w}`);

    // pessoas na Secullum e a gaveta de quem não casou
    await page.click('main [aria-label="Partes do ponto oficial"] button:has-text("Pessoas na Secullum")');
    const rp = await chega(page, ['Pessoas na Secullum', 'Casou pelo CPF', 'Sem CPF no Regem', 'CPF não achado na Secullum', 'Só na Secullum', 'Sem o PIS na Secullum']);
    ok(rp.ok, `${w}: as pessoas com as situações (falta: ${rp.faltam.join(' | ')})`);
    await conferirAberto(page, w, 'as pessoas na Secullum', 'main');
    if (FOTOS.includes(w)) await fotoAlta(page, `pessoas-${w}`);
    await page.locator('main button[aria-label="Ver: Paulo Viana"]:visible').first().click();
    const gp = gaveta(page);
    await gp.waitFor({ state: 'visible', timeout: 6000 });
    const rgp = await chega(page, ['Falta o CPF no cadastro do Regem', 'Cadastros › Colaboradores › Dados pessoais', 'Abrir Cadastros'], '[role="dialog"]');
    ok(rgp.ok, `${w}: a gaveta de quem não tem CPF diz o que fazer (falta: ${rgp.faltam.join(' | ')})`);
    await conferirAberto(page, w, 'a gaveta de quem não casou', '[role="dialog"]');
    await fecharComEsc(page, gp, () => page.locator('main').isVisible(), 'a gaveta da pessoa da Secullum', w);

    // desligar (o diálogo) e trocar o usuário (a gaveta)
    await noCartao(page).locator('button:has-text("Desligar")').click();
    const d = page.locator('[role="alertdialog"]');
    await d.waitFor({ state: 'visible', timeout: 6000 });
    const rd = await chega(page, ['Desligar a Secullum?', 'fica para consulta por 70 dias', 'Continua sem marcar', 'Volta a marcar'], '[role="alertdialog"]');
    ok(rd.ok, `${w}: o diálogo de desligar com a escolha do terminal (falta: ${rd.faltam.join(' | ')})`);
    await conferirAberto(page, w, 'o diálogo de desligar', '[role="alertdialog"]');
    if (FOTOS.includes(w)) await page.screenshot({ path: foto(`desligar-${w}.png`) });
    await fecharComEsc(page, d, () => page.locator('main').isVisible(), 'o diálogo de desligar', w);
    await noCartao(page).locator('button:has-text("Trocar o usuário")').click();
    const gr = gaveta(page);
    await gr.waitFor({ state: 'visible', timeout: 6000 });
    const rr = await chega(page, ['Religar a Secullum', 'O usuário de agora é ponto.regem@burgerdapraca.com.br', 'Conferir e religar'], '[role="dialog"]');
    ok(rr.ok, `${w}: a gaveta de religar mostra o usuário de agora (falta: ${rr.faltam.join(' | ')})`);
    await conferirAberto(page, w, 'a gaveta de religar', '[role="dialog"]');
    await fecharComEsc(page, gr, () => page.locator('main').isVisible(), 'a gaveta de religar', w);
    ok(erros.length === 0, `${w}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();

    // os 3 passos de ligar, abertos nesta largura
    const l = await abrir(w, '/pessoas', { situacao: situacao('nao_ligado') });
    await chega(l.page, ['Não ligado']);
    await conferirAberto(l.page, w, 'o cartão "Não ligado"', 'main');
    await noCartao(l.page).locator('button:has-text("Ligar a Secullum")').click();
    await gaveta(l.page).waitFor({ state: 'visible', timeout: 6000 });
    await conferirAberto(l.page, w, 'o passo 1 de ligar', '[role="dialog"]');
    if (FOTOS.includes(w)) await fotosDaGaveta(l.page, `ligar-1-${w}`);
    await l.page.fill('#ligar-email', 'ponto.regem@burgerdapraca.com.br');
    await l.page.fill('#ligar-senha', SENHA);
    await l.page.click('[role="dialog"] button:has-text("Conferir e continuar")');
    await l.page.waitForSelector('[role="dialog"] >> text=Qual banco de dados?', { timeout: 6000 });
    await conferirAberto(l.page, w, 'o passo 2 de ligar', '[role="dialog"]');
    await l.page.click('[role="dialog"] button:has-text("Continuar")');
    await l.page.waitForSelector('[role="dialog"] >> text=Cada loja com a empresa da Secullum', { timeout: 6000 });
    await conferirAberto(l.page, w, 'o passo 3 de ligar', '[role="dialog"]');
    if (FOTOS.includes(w)) await fotosDaGaveta(l.page, `ligar-3-${w}`);
    ok(l.erros.length === 0, `${w}: ligar sem erro na página${l.erros.length ? ` (${umaLinha(l.erros.join(' | '))})` : ''}`);
    await l.ctx.close();

    // o "Meu ponto" numa loja da Secullum (PS-4): o aviso no lugar dos botões e a marcação dela que não foi gravada
    const mp = await abrir(w, '/meu-ponto', { token: GERENTE });
    const rmp = await chega(mp.page, ['O ponto desta loja é marcado no aparelho de ponto', 'Aqui você só confere as suas marcações.', '1 marcação guardada sem internet não foi gravada', 'Bata no aparelho de ponto da loja; se já bateu lá, não precisa fazer nada.']);
    ok(rmp.ok, `${w}: o "Meu ponto" com o aviso e a não gravada (falta: ${rmp.faltam.join(' | ')})`);
    ok((await mp.page.locator('main button:has-text("Entrada")').count()) === 0, `${w}: o "Meu ponto" sem os botões de marcar na loja da Secullum`);
    await conferirAberto(mp.page, w, 'o "Meu ponto" na loja da Secullum', 'main');
    if (FOTOS.includes(w)) await fotoAlta(mp.page, `meu-ponto-${w}`);
    ok(mp.erros.length === 0, `${w}: o "Meu ponto" sem erro na página${mp.erros.length ? ` (${umaLinha(mp.erros.join(' | '))})` : ''}`);
    await mp.ctx.close();

    // o terminal de ponto: o PIN traz a loja na Secullum — o aviso no lugar dos botões; na volta, a tela de descanso guarda o aviso
    const tm = await abrir(w, '/terminal/ponto', { terminal: true });
    await tm.page.waitForSelector('main button:has-text("OK")', { timeout: 15000 });
    for (const d of ['1', '2', '3', '4']) await tm.page.click(`main button:text-is("${d}")`);
    await tm.page.click('main button:has-text("OK")');
    const rtm = await chega(tm.page, ['Bruno Lima', 'O ponto desta loja é marcado no aparelho de ponto', 'Bata o ponto no relógio de ponto da loja.', 'Este terminal não marca o ponto nesta loja desde', '1 marcação guardada sem internet não foi gravada', 'Bruno Lima · Entrada às']);
    ok(rtm.ok, `${w}: o terminal com o aviso e a não gravada depois do PIN (falta: ${rtm.faltam.join(' | ')})`);
    ok((await tm.page.locator('main button:has-text("ENTRADA")').count()) === 0, `${w}: o terminal sem os botões de marcar na loja da Secullum`);
    ok(JSON.stringify(Object.keys(tm.S.corpos['/auth/pin']?.at(-1) ?? {}).sort()) === '["pin","unidadeId"]', `${w}: o PIN vai com a loja do terminal`);
    await conferirAberto(tm.page, w, 'o terminal com o aviso', 'main');
    if (FOTOS.includes(w)) await tm.page.screenshot({ path: foto(`terminal-${w}.png`), fullPage: true });
    await tm.page.click('main button:has-text("Voltar")');
    const rdesc = await chega(tm.page, ['O ponto desta loja é marcado no aparelho de ponto', 'Digite seu PIN para conferir as suas marcações guardadas']);
    ok(rdesc.ok, `${w}: a tela de descanso guarda o aviso e mantém o PIN (falta: ${rdesc.faltam.join(' | ')})`);
    await conferirAberto(tm.page, w, 'a tela de descanso do terminal', 'main');
    if (FOTOS.includes(w)) await tm.page.screenshot({ path: foto(`terminal-descanso-${w}.png`), fullPage: true });
    ok(tm.erros.length === 0, `${w}: o terminal sem erro na página${tm.erros.length ? ` (${umaLinha(tm.erros.join(' | '))})` : ''}`);
    await tm.ctx.close();
  }

  // ── o terminal guarda o aviso no aparelho (o contrato recomenda): a tela de descanso o mostra depois de recarregar ──
  {
    const tm = await abrir(1280, '/terminal/ponto', { terminal: true });
    await tm.page.waitForSelector('main button:has-text("OK")', { timeout: 15000 });
    ok(!(await texto(tm.page)).includes('O ponto desta loja é marcado no aparelho de ponto'), 'terminal: sem PIN nenhum ainda, a tela de descanso não inventa o aviso');
    for (const d of ['1', '2', '3', '4']) await tm.page.click(`main button:text-is("${d}")`);
    await tm.page.click('main button:has-text("OK")');
    await chega(tm.page, ['Bata o ponto no relógio de ponto da loja.']);
    await tm.page.reload();
    await tm.page.waitForSelector('main button:has-text("OK")', { timeout: 15000 });
    const r = await chega(tm.page, ['O ponto desta loja é marcado no aparelho de ponto', 'Digite seu PIN para conferir as suas marcações guardadas']);
    ok(r.ok, `terminal: depois de recarregar, a tela de descanso mostra o aviso guardado e mantém o PIN (falta: ${r.faltam.join(' | ')})`);
    await tm.page.click('header button:has-text("Desparear")');
    await tm.page.waitForTimeout(300);
    ok((await tm.page.evaluate(() => localStorage.getItem('regen_terminal_aviso'))) === null, 'terminal: desparear apaga o aviso guardado');
    await tm.ctx.close();
  }

  // ── PS-4: sem a leitura da loja, os botões ficam; a recusa 409 da marcação liga o aviso (terminal e "Meu ponto") ──
  {
    const mp = await abrir(375, '/meu-ponto', { token: GERENTE, pontoNaLoja: 'falha' });
    await mp.page.waitForSelector('main button:has-text("Entrada")', { timeout: 15000 });
    ok(true, '"Meu ponto": a leitura da loja falhou e os botões ficam (a porta confere de novo)');
    await mp.page.click('main button:has-text("Entrada")');
    const r = await chega(mp.page, ['O ponto desta loja é marcado no aparelho de ponto', 'Aqui você só confere as suas marcações.']);
    ok(r.ok && (await mp.page.locator('main button:has-text("Entrada")').count()) === 0, '"Meu ponto": a recusa 409 PONTO_NA_SECULLUM troca os botões pelo aviso');
    ok(JSON.stringify(mp.S.corpos['/ponto/marcar']?.at(-1)) === '{"tipo":"entrada"}', '"Meu ponto": a marcação foi tentada uma vez, com o tipo');
    await mp.ctx.close();

    const tm = await abrir(1280, '/terminal/ponto', { terminal: true, pin: PIN_SEM_LEITURA });
    await tm.page.waitForSelector('main button:has-text("OK")', { timeout: 15000 });
    for (const d of ['1', '2', '3', '4']) await tm.page.click(`main button:text-is("${d}")`);
    await tm.page.click('main button:has-text("OK")');
    await tm.page.waitForSelector('main button:has-text("ENTRADA")', { timeout: 10000 });
    ok(true, 'terminal: o PIN que não leu a loja deixa os botões');
    await tm.page.click('main button:has-text("ENTRADA")');
    const rt = await chega(tm.page, ['O ponto desta loja é marcado no aparelho de ponto', 'Bata o ponto no relógio de ponto da loja.']);
    ok(rt.ok && (await tm.page.locator('main button:has-text("ENTRADA")').count()) === 0, 'terminal: a recusa 409 troca os botões pelo aviso');
    ok(!(await texto(tm.page)).includes('Erro ao marcar'), 'terminal: a recusa do ponto não aparece como erro');
    const cm = tm.S.corpos['/ponto/marcar']?.at(-1) ?? {};
    ok(cm.unidadeId === 'u1' && cm.origem === 'terminal' && cm.tipo === 'entrada', `terminal: a marcação leva a loja pareada (${umaLinha(JSON.stringify(cm))})`);
    await tm.ctx.close();
  }

  // ── a leitura atrasada: "Sem leitura desde", nunca "Ainda não bateu" (V37) ──
  {
    const atrasada = { em: haMin(150), emDia: false };
    // A hora sai do MESMO instante que a API simulada devolve (com o relógio de agora, o minuto virava no meio do roteiro).
    const hora = new Date(atrasada.em).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false });
    // Rodado até as 02:30, a leitura de 150 min atrás é de ontem: a tela diz "ontem às HH:MM" (V46).
    const desde = diaSP(atrasada.em) === HOJE ? hora : `ontem às ${hora}`;
    const ps = [pessoaHoje('c1', 'Ana Paula Souza', 'u1', 'bateu', ['09:58']), pessoaHoje('c4', 'João Pedro Reis', 'u1', 'sem_leitura', [])];
    const { ctx, page } = await abrir(375, '/pessoas', { situacao: situacao('ligado', { ultimaLeitura: atrasada }), hoje: ps });
    const r = await chega(page, [`Sem leitura desde ${desde}`, 'Ainda não recebi o ponto de hoje depois', 'não quer dizer falta', 'Depois disso, ainda não sei.']);
    ok(r.ok, `leitura atrasada: a faixa e o "Sem leitura desde" (falta: ${r.faltam.join(' | ')})`);
    ok(!(await texto(page)).includes('Ainda não bateu'), 'leitura atrasada: ninguém aparece como "Ainda não bateu"');
    await ctx.close();
  }

  // ── precisa religar: o presidente religa pela faixa; o gerente lê "Só o presidente religa" ──
  {
    const s = situacao('precisa_religar', { ultimaLeitura: { em: haMin(150), emDia: false } });
    const { ctx, page, S } = await abrir(390, '/pessoas', { situacao: s });
    const r = await chega(page, ['Precisa religar', 'O ponto parou de chegar porque a senha da Secullum mudou.']);
    ok(r.ok, `precisa religar: o cartão e a faixa (falta: ${r.faltam.join(' | ')})`);
    await conferirAberto(page, 390, 'precisa religar', 'main');
    await page.locator('main [role="alert"] button:has-text("Religar")').click();
    await gaveta(page).waitFor({ state: 'visible', timeout: 6000 });
    await page.fill('#ligar-email', 'ponto.regem@burgerdapraca.com.br');
    await page.fill('#ligar-senha', SENHA);
    await page.click('[role="dialog"] button:has-text("Conferir e religar")');
    await page.locator('[role="dialog"]').waitFor({ state: 'detached', timeout: 6000 }).catch(() => null);
    const c = S.corpos['/ponto-oficial/ligacao/religar']?.at(-1) ?? {};
    ok(JSON.stringify(Object.keys(c).sort()) === '["email","senha"]', 'o "Religar" manda só o e-mail e a senha');
    const r2 = await chega(page, ['Ligado', 'Trocar o usuário']);
    ok(r2.ok, 'depois de religar, o cartão volta a "Ligado"');
    await ctx.close();
    // O "como faço" do Mister (o "Como religar?" do aviso da senha): 1 o item do menu, 2 o cartão, 3 o botão "Religar".
    {
      const cf = await abrir(1280, '/pessoas', { situacao: s });
      await chega(cf.page, ['Precisa religar']);
      const cartao = cf.page.locator('main [role="region"][aria-labelledby="ponto-oficial-titulo"]').first();
      const rc = await fotoDoComoFaco(cf.page, 'religar-a-secullum', [
        cf.page.locator('aside a[href="/pessoas"] >> visible=true').first(),
        cartao.locator('#ponto-oficial-titulo'),
        cartao.locator('button:text-is("Religar")').first(),
      ]);
      ok(rc.achou.every(Boolean), `como faço (religar-a-secullum): as marcas estão na tela (${rc.achou.join(', ')})${rc.gerou ? ' — imagem gerada' : ''}${(rc.motivos ?? []).filter(Boolean).length ? ` — ${rc.motivos.join(' | ')}` : ''}`);
      await cf.ctx.close();
    }
    const gG = await abrir(390, '/pessoas', { token: GERENTE, situacao: s });
    const rG = await chega(gG.page, ['Só o presidente religa.']);
    ok(rG.ok && !(await texto(gG.page)).includes('Conferir e religar'), 'gerente com a senha vencida: "Só o presidente religa", sem o botão');
    await gG.ctx.close();
  }

  // ── desligar manda a escolha do terminal (PS-5) ──
  {
    const { ctx, page, S } = await abrir(1280, '/pessoas');
    await chega(page, ['Trocar o usuário']);
    await noCartao(page).locator('button:has-text("Desligar")').click();
    await page.locator('[role="alertdialog"]').waitFor({ state: 'visible', timeout: 6000 });
    ok(await page.locator('#desligar-terminal-sem').isChecked(), 'desligar: "Continua sem marcar" vem escolhido');
    await page.check('#desligar-terminal-volta');
    await page.click('[role="alertdialog"] button:has-text("Desligar")');
    await page.locator('[role="alertdialog"]').waitFor({ state: 'detached', timeout: 6000 }).catch(() => null);
    ok(JSON.stringify(S.corpos['/ponto-oficial/ligacao/desligar']?.at(-1)) === '{"terminalVoltaAMarcar":true}', `desligar manda a escolha do terminal (${umaLinha(JSON.stringify(S.corpos['/ponto-oficial/ligacao/desligar']))})`);
    const r = await chega(page, ['Desligado', 'A Secullum foi desligada.']);
    ok(r.ok, 'desligado: o cartão relê');
    await ctx.close();
  }

  // ── os estados: vazio, as pessoas casando, os erros com "Tentar de novo" ──
  {
    const { ctx, page } = await abrir(375, '/pessoas', { hoje: [] });
    const r = await chega(page, ['Nenhum colaborador nas lojas com o ponto oficial']);
    ok(r.ok, 'vazio: a frase de quem não tem colaborador nas lojas ligadas');
    await ctx.close();
  }
  {
    const { ctx, page } = await abrir(375, '/pessoas', { pessoas: { ...PESSOAS, listaLidaEm: null, noRegem: [], soNaSecullum: [] } });
    await chega(page, ['Pessoas na Secullum']);
    await page.click('main [aria-label="Partes do ponto oficial"] button:has-text("Pessoas na Secullum")');
    const r = await chega(page, ['Casando as pessoas pelo CPF…']);
    ok(r.ok, 'as pessoas casando: a faixa no lugar da lista');
    await ctx.close();
  }
  {
    const { ctx, page, S } = await abrir(375, '/pessoas', { falharSituacao: 1 });
    const r = await chega(page, ['Não consegui ler o ponto oficial agora.']);
    ok(r.ok, 'erro da situação: a frase com "Tentar de novo"');
    await page.locator('main button:has-text("Tentar de novo")').first().click();
    const r2 = await chega(page, ['Ligado', 'Ponto de hoje']);
    ok(r2.ok && S.falharSituacao === 0, 'o "Tentar de novo" lê de novo e a tela volta');
    await ctx.close();
  }
  {
    const { ctx, page } = await abrir(375, '/pessoas', { falharPessoas: 1 });
    await chega(page, ['Pessoas na Secullum']);
    await page.click('main [aria-label="Partes do ponto oficial"] button:has-text("Pessoas na Secullum")');
    const r = await chega(page, ['Não consegui abrir a lista das pessoas agora.']);
    ok(r.ok, 'erro das pessoas: a frase com "Tentar de novo"');
    await page.locator('main button:has-text("Tentar de novo")').first().click();
    const r2 = await chega(page, ['Casou pelo CPF']);
    ok(r2.ok, 'o "Tentar de novo" das pessoas lê de novo');
    await ctx.close();
  }

  // ── o Console da DMS › Ponto oficial (PS-10) ──
  {
    const { ctx, page } = await abrir(1280, '/distribuicao', { token: TECNICO, dist: true });
    ok((await page.locator('nav button:has-text("Ponto oficial")').count()) > 0, 'console: o Técnico vê a aba "Ponto oficial"');
    await ctx.close();
  }
  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w, '/distribuicao', { token: DIRETORIA, dist: true });
    await page.click('nav button:has-text("Ponto oficial")');
    const r = await chega(page, ['Ponto oficial · Secullum', 'Suspensa (3 recusas)', 'Em dia', 'Desligada', '16 de 100'], 'main', 10000);
    ok(r.ok, `${w}: console com as ligações (falta: ${r.faltam.join(' | ')})`);
    const t = await texto(page);
    ok(!t.includes('ponto.regem@') && !/\*\*\*\.\d{3}\.\d{3}-\*\*/.test(t), `${w}: console sem e-mail nem CPF`);
    await conferirAberto(page, w, 'o console do ponto', 'main');
    if (FOTOS.includes(w)) await fotoAlta(page, `console-${w}`);
    await page.locator('main button[aria-label="Ver a ligação de Café da Esquina"]:visible').first().click();
    const g = gaveta(page);
    await g.waitFor({ state: 'visible', timeout: 6000 });
    const rg = await chega(page, ['A credencial', 'Nunca', 'O último erro técnico', 'HTTP 401 invalid_grant', '100 chamadas por hora, no banco inteiro'], '[role="dialog"]');
    ok(rg.ok, `${w}: a gaveta da ligação com o erro técnico e as contagens (falta: ${rg.faltam.join(' | ')})`);
    await conferirAberto(page, w, 'a gaveta da ligação', '[role="dialog"]');
    if (FOTOS.includes(w)) await fotosDaGaveta(page, `console-gaveta-${w}`);
    await fecharComEsc(page, g, () => page.locator('main').isVisible(), 'a gaveta da ligação', w);
    ok(erros.length === 0, `${w}: console sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();
  }

  // ── As lacunas da PR (as telas aprovadas): o console age pela situação mostrada; o "Meu ponto" mostra as minhas batidas ──
  for (const w of [375, 1280]) {
    // O console: a gaveta com as divergências e a trilha; "Pausar a leitura" pede o motivo e manda só a situação e o motivo.
    const { ctx, page, S, erros } = await abrir(w, '/distribuicao', { token: DIRETORIA, dist: true });
    await page.click('nav button:has-text("Ponto oficial")');
    await chega(page, ['Ponto oficial · Secullum', 'Em dia'], 'main', 10000);
    await page.locator('main button[aria-label="Ver a ligação de Burger da Praça Restaurantes e Lanchonetes Reunidas do Brasil"]:visible').first().click();
    const g = gaveta(page);
    await g.waitFor({ state: 'visible', timeout: 6000 });
    const rg = await chega(page, ['As divergências (só contagens)', 'O que aconteceu', '16 de 19 casadas pelo CPF', 'Ler agora', 'Pausar a leitura'], '[role="dialog"]');
    ok(rg.ok, `${w}: a gaveta do console com as divergências, a trilha e as ações (falta: ${rg.faltam.join(' | ')})`);
    await page.locator('[role="dialog"] button:text-is("Pausar a leitura")').first().click();
    const dlg = page.locator('[role="dialog"]').last();
    await dlg.locator('#pausar-motivo').waitFor({ state: 'visible', timeout: 6000 });
    await conferirAberto(page, w, 'o diálogo de pausar', '[role="dialog"]');
    const confirmar = dlg.locator('button:text-is("Pausar a leitura")');
    ok(await confirmar.isDisabled(), `${w}: "Pausar a leitura" fica desligado sem o motivo`);
    await dlg.locator('#pausar-motivo').fill('Suporte investigando a conta');
    await confirmar.click();
    const rp = await chega(page, ['Leitura pausada. A auditoria guardou o motivo.'], '[role="dialog"]');
    ok(rp.ok, `${w}: a pausa confirmada na gaveta`);
    const corpoP = Object.entries(S.corpos).find(([k]) => k.endsWith('/pausar'))?.[1]?.at(-1) ?? {};
    ok(JSON.stringify(corpoP) === JSON.stringify({ situacaoVista: 'lendo', motivo: 'Suporte investigando a conta' }), `${w}: o pausar manda só a situação vista e o motivo (${JSON.stringify(corpoP)})`);
    ok(erros.length === 0, `${w}: a gaveta do console sem erro${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();
    // O "Meu ponto" na loja da Secullum: as minhas batidas no lugar das marcações do Regem.
    const mp = await abrir(w, '/meu-ponto', { token: GERENTE });
    const rm = await chega(mp.page, ['As suas batidas na Secullum', 'Hoje ·', 'Escala', '10:00 às 18:00', 'Entrada', 'Ainda não lido da Secullum']);
    ok(rm.ok, `${w}: o "Meu ponto" mostra as minhas batidas da Secullum (falta: ${rm.faltam.join(' | ')})`);
    ok(!(await texto(mp.page)).includes('Nenhuma marcação registrada hoje'), `${w}: sem o "Nenhuma marcação registrada hoje" do Regem na loja da Secullum`);
    await conferirAberto(mp.page, w, 'o Meu ponto com as batidas da Secullum', 'main');
    await mp.ctx.close();
  }
}

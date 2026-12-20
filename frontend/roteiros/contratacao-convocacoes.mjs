// Roteiro de tela da CONVOCAÇÃO, frente 3 (fases 6 e 7) — a Escala com o turno oferecido, as gavetas "Oferecer aos
// intermitentes" e "Convocar", e Pessoas › Contratação › Convocações (protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Convocação"). A API simulada devolve os corpos no formato do servidor (`backend/src/modules/convocacao`); os dados
// são de exemplo (a loja "Burger da Praça · Centro"), nenhum dado real.
//  • A Escala (16 larguras): a vaga aberta com "Oferecer aos intermitentes" e a oferecida com as contagens e "Convocar",
//    dentro da célula da grade (a compacta) e do cartão do dia — sem alargar a grade da semana; a gaveta "Oferecer" (o
//    turno, o prazo, quem recebe, a mensagem e o custo) aberta e medida, o corpo exato do "Oferecer o turno", o resultado
//    com o que não saiu e "Mandar pelo meu WhatsApp", e a faixa na Escala; a gaveta "Convocar" com as duas pessoas que
//    podem, as nove conferências, a mensagem que vai, a troca de pessoa que pede o motivo da repetição, o botão que só liga
//    com o motivo, o corpo exato do "Convocar o Otávio" (a chave da tentativa) e o "Convocação mandada".
//  • A lista (16 larguras): as situações com a contagem, a busca e o período que vão ao servidor, as linhas com "Ver"
//    (a trabalhada, com "Ver a conta do dia"),
//    "Desmarcar" e "Registrar o motivo", o bloco "Pede revisão"; por cima, a gaveta "Ver" (o histórico e as conferências), o
//    diálogo "Desmarcar o turno aceito?" (a conta e a multa do servidor, o corpo exato, o "Turno desmarcado") e o
//    "Registrar o motivo" — cada um ABERTO, medido (V45) e o Esc fechando só o de cima (ERR-275).
//  • Os blocos: a recusa da antecedência na gaveta (só "Fechar"); a lista com erro e "Tentar de novo"; a lista vazia; o
//    módulo desligado; a gerente sem "Admissões" sem os botões na Escala.
// Nenhuma resposta 401/429 (V47); nenhum erro de página.
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { chega, medir } from './contratacao-admissoes.mjs';
import { esmagadosPeloTexto } from './contratacao-trabalhador.mjs';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: { admissoes: { ver: true, editar: true }, candidatos: { ver: true, editar: true } } });
const GERENTE_SEM = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { escalas: { ver: true } } });
const FOTOS = [320, 375, 768, 1920];
const diaISO = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const somarDias = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const HOJE = diaISO(new Date());
const agoraMenos = (min) => new Date(Date.now() - min * 60000).toISOString();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── a Escala (`app/escala/page.tsx`: Aloc com `oferecido`) ──────────────────────────────────────────────────────────
const ETIQUETAS = [
  { id: 'e1', sigla: 'AT', contador: 1, cor: null, setorId: 's1', setorNome: 'Salão', setorCor: '#E2A340', categoria: 'execucao', funcaoId: 'f1' },
  { id: 'e3', sigla: 'AT', contador: 2, cor: null, setorId: 's1', setorNome: 'Salão', setorCor: '#E2A340', categoria: 'execucao', funcaoId: 'f1' },
  { id: 'e2', sigla: 'CH', contador: 1, cor: null, setorId: 's2', setorNome: 'Cozinha', setorCor: '#0E7C66', categoria: 'execucao', funcaoId: 'f2' },
];
const COLABS = [{ id: 'c1', nome: 'Fernanda Exemplo' }];
function semanaDaEscala(inicio, S) {
  const linhas = [];
  for (let n = 0; n < 7; n++) {
    const data = somarDias(inicio, n);
    linhas.push({ id: `x2-${data}`, data, tipo: 'turno', etiquetaId: 'e2', etiquetaSigla: 'CH', etiquetaContador: 1, categoria: 'execucao', setorNome: 'Cozinha', setorCor: '#0E7C66', turnoNome: 'Noite', colaboradorId: 'c1', colaboradorNome: 'Fernanda Exemplo', oferecido: null });
    if (data !== HOJE) continue;
    // A vaga oferecida (alguém pode) e a vaga aberta sem oferta, as duas no dia de hoje (a visão do dia do celular mostra hoje).
    linhas.push({ id: 'v-of', data, tipo: 'turno', etiquetaId: 'e1', etiquetaSigla: 'AT', etiquetaContador: 1, categoria: 'execucao', setorNome: 'Salão', setorCor: '#E2A340', turnoNome: 'Noite', colaboradorId: null, colaboradorNome: null, oferecido: { id: 'of1', em: agoraMenos(2 * 24 * 60), avisados: 3, pode: 2, naoPode: 0 } });
    linhas.push({ id: 'v-sem', data, tipo: 'turno', etiquetaId: 'e3', etiquetaSigla: 'AT', etiquetaContador: 2, categoria: 'execucao', setorNome: 'Salão', setorCor: '#E2A340', turnoNome: 'Noite', colaboradorId: null, colaboradorNome: null, oferecido: S.oferecida ? { id: 'of2', em: new Date().toISOString(), avisados: 2, pode: 0, naoPode: 0 } : null });
  }
  return linhas;
}

const TURNO = {
  alocacaoId: 'v-sem', unidadeId: 'u1', data: '2027-01-30', dia: 'sáb., 30/01/2027', horario: '19h às 3h, com 1 h de intervalo (21h às 22h)',
  titulo: 'sáb., 30/01/2027 · 19h às 3h', inicio: '19:00', fim: '03:00', pausaInicio: '21:00', pausaFim: '22:00', funcao: 'Atendente de salão', setor: 'Salão',
};
const PREVIA = {
  turno: TURNO,
  antecedencia: { dias: 10, ok: true, texto: '10 dias corridos', frase: null },
  prazo: { texto: 'Ofereça com pelo menos 5 dias corridos: até 2 dias para a base dizer se pode e os 3 dias corridos da convocação. Para sáb., 30/01: oferecer até seg., 25/01 e convocar até qua., 27/01.', oferecerAte: '2027-01-25', convocarAte: '2027-01-27' },
  quemRecebe: [
    { colaboradorId: 'p-ana', nome: 'Ana Lima', detalhe: 'intermitente · atendente de salão · o WhatsApp da admissão', temCelular: true },
    { colaboradorId: 'p-bruno', nome: 'Bruno Costa', detalhe: 'intermitente · atendente de salão · o WhatsApp da admissão', temCelular: true },
  ],
  nota: 'Só quem já é intermitente da loja, com a função no contrato. Não recebe quem não pode pegar o turno: quem está no mês de férias, ou o menor de 18 num turno que passa das 22h.',
  mensagem: '📅 Turno disponível · Burger da Praça · Centro\nsáb., 30/01, 19h às 3h · atendente de salão\nVocê pode? Isso ainda não é a convocação.',
  botoes: ['Posso', 'Não posso'],
  custo: 'Vai pelo número principal da loja, como modelo de mensagem da Meta. Cerca de R$ 0,04 por aviso como mensagem de serviço.',
  rodape: 'O aviso sai para 2 pessoas.',
  aviso: null,
  bloqueio: null,
  podeOferecer: true,
};
const WAME_BRUNO = 'https://wa.me/5521999990002?text=Turno%20de%20exemplo';
const RESULTADO_DA_OFERTA = {
  id: 'of2', avisados: 2, nomes: ['Ana Lima', 'Bruno Costa'], enviadoEm: new Date().toISOString(),
  faixa: 'O aviso saiu para 1 pessoa (Ana Lima) às 10h20. As respostas aparecem aqui no turno e em Pessoas › Contratação › Convocações.',
  envios: [
    { colaboradorId: 'p-ana', nome: 'Ana Lima', resultado: 'enviado', motivo: null, waMe: null },
    { colaboradorId: 'p-bruno', nome: 'Bruno Costa', resultado: 'fora_da_janela', motivo: 'O modelo do aviso ainda espera a aprovação da Meta, e Bruno não falou com a loja nas últimas 24 horas. Mande pelo seu WhatsApp.', waMe: WAME_BRUNO },
  ],
};
const OFERTA_VISTA = {
  id: 'of1', alocacaoId: 'v-of', unidadeId: 'u1', oferecidoEm: agoraMenos(2 * 24 * 60), oferecidoPorNome: 'Paula Nunes', avisados: 3, pode: 2, naoPode: 0, semResposta: 1,
  quemPode: [
    { colaboradorId: 'p-ana', nome: 'Ana Lima', respondidoEm: agoraMenos(2000) },
    { colaboradorId: 'p-otavio', nome: 'Otávio Pronto', respondidoEm: agoraMenos(1900) },
  ],
  pessoas: [],
};
const ok9 = (repeticao = true) => [
  { codigo: 'antecedencia', ok: true, titulo: 'Antecedência: 10 dias corridos', detalhe: 'O último dia para convocar é qua., 27/01.', frase: null },
  { codigo: 'contrato', ok: true, titulo: 'Contrato intermitente assinado', detalhe: 'A hora é de R$ 50,00; das 22h às 5h, a hora tem 52 min 30 s e vale 20% a mais. Com o valor da hora de dia e de noite.', frase: null },
  { codigo: 'esocial', ok: true, titulo: 'Registro no eSocial com o recibo', detalhe: 'A admissão foi aceita pelo eSocial, o sistema do governo que recebe admissões e folhas.', frase: null },
  { codigo: 'aso', ok: true, titulo: 'ASO "apto" registrado', detalhe: 'O ASO é o atestado de saúde ocupacional, o resultado do exame admissional.', frase: null },
  { codigo: 'ferias', ok: true, titulo: 'Fora do mês de férias', detalhe: 'A cada 12 meses de contrato, um mês sem convocação (CLT, art. 452-A §9º). O Regem confere pelas férias marcadas na Escala.', frase: null },
  { codigo: 'idade', ok: true, titulo: '18 anos ou mais', detalhe: 'Menor de 18 não pega turno que passa das 22h, e este vai até as 3h.', frase: null },
  { codigo: 'piso', ok: true, titulo: 'A hora acima do piso (÷210)', detalhe: 'R$ 50,00 contra R$ 7,72, o mínimo-hora na data (pelo divisor 210). A função não tem piso cadastrado.', frase: null },
  { codigo: 'escala', ok: true, titulo: 'Regras da Escala', detalhe: '11 h de descanso entre os dias, intervalo antes de 6 h seguidas e nenhum turno ao mesmo tempo.', frase: null },
  repeticao
    ? { codigo: 'repeticao', ok: 'aviso', titulo: 'A mesma pessoa nos mesmos dias', detalhe: 'Seria o 3º sábado seguido à noite no salão (16 e 23/01). Escala fixa com o rótulo de intermitente já anulou contrato na Justiça do Trabalho (TRT15, o Tribunal Regional do Trabalho da 15ª Região, em 2025). Para convocar, registre o motivo, ou ofereça a vaga CLT.', frase: 'Não trava: pede o motivo e oferece a vaga CLT.' }
    : { codigo: 'repeticao', ok: true, titulo: 'Sem repetição', detalhe: 'Seria o 2º sábado seguido. O alerta da mesma pessoa nos mesmos dias vem a partir da 3ª semana seguida (proposta).', frase: null },
];
const MENSAGEM_QUE_VAI = {
  texto: '📋 Convocação · Burger da Praça · Centro\nTurno: sáb., 30/01/2027, das 19h às 3h, com 1 h de intervalo (21h às 22h).\nFunção: atendente de salão.\nHora: R$ 50,00; das 22h às 5h, a hora tem 52 min 30 s e vale 20% a mais.\nResponda até o fim de qui., 28/01 (1 dia útil). Sem resposta, vale como recusa. Recusar não muda nada no seu contrato.',
  botoes: ['Aceito', 'Não aceito'],
  nota: 'O WhatsApp é o meio de convocar e de responder que o contrato diz (Portaria 671, art. 35). Custa como o aviso do turno.',
};
function gavetaDeConvocar(pessoa, S) {
  const otavio = pessoa === 'p-otavio';
  const nome = otavio ? 'Otávio Pronto' : 'Ana Lima';
  const tarde = S.tarde;
  return {
    turno: { ...TURNO, alocacaoId: 'v-of' },
    pessoa: { id: pessoa, nome },
    linhas: tarde
      ? [{ codigo: 'antecedencia', ok: false, titulo: 'Antecedência: 2 dias corridos', detalhe: 'A convocação precisa de pelo menos 3.', frase: 'Faltam 2 dias corridos. A convocação precisa de pelo menos 3.' }, ...ok9(false).slice(1)]
      : ok9(otavio),
    pode: !tarde,
    pedeMotivo: otavio && !tarde,
    mensagem: tarde ? 'O Regem recusa: menos de 3 dias corridos.' : otavio ? 'Para convocar, registre o motivo, ou ofereça a vaga CLT.' : 'Tudo certo para convocar a Ana.',
    recusa: tarde ? 'Faltam 2 dias corridos para sáb., 30/01. A convocação precisa de pelo menos 3 dias corridos (CLT, art. 452-A §1º): o último dia para convocar este turno foi qua., 27/01. Sem convocação, o turno fica em aberto na Escala.' : null,
    perguntaDoMotivo: otavio && !tarde ? 'Por que o Otávio de novo no sábado? (fica gravado)' : null,
    notaDoMotivo: null,
    botao: otavio ? 'Convocar o Otávio' : 'Convocar a Ana',
    antecedencia: tarde ? '2 dias corridos · menos que os 3 da convocação' : '10 dias corridos · dá para convocar até qua., 27/01',
    prazo: { diaUtil: '2027-01-28', texto: 'até o fim de qui., 28/01 (1 dia útil)' },
    quemDissePode: [
      { colaboradorId: 'p-ana', nome: 'Ana Lima', texto: 'Ana Lima, em seg., 18/01, 19h12' },
      { colaboradorId: 'p-otavio', nome: 'Otávio Pronto', texto: 'Otávio Pronto, em seg., 18/01, 20h31' },
    ],
    mensagemQueVai: MENSAGEM_QUE_VAI,
    aviso: null,
  };
}
const RESULTADO_DE_CONVOCAR = {
  id: 'cv9', situacao: 'esperando', convocadaEm: new Date().toISOString(), prazoRespostaEm: '2027-01-29T03:00:00.000Z', envio: 'enviado', motivo: null, waMe: null,
  estado: 'Mandada às 10h40.',
  resumo: 'O Otávio recebeu às 10h40. Ele responde até o fim de qui., 28/01 (1 dia útil); sem resposta, vale como recusa. O Regem guarda o envio, a leitura e a resposta.',
  prazo: { diaUtil: '2027-01-28', texto: 'até o fim de qui., 28/01 (1 dia útil)' },
  repetida: false,
};

// ── a lista (`ListaDeConvocacoes`) ──────────────────────────────────────────────────────────────────────────────────
const linha = (id, nome, situacao, rotulo, extra = {}) => ({
  id, alocacaoId: `a-${id}`, unidadeId: 'u1', colaboradorId: `p-${id}`, nome, data: '2027-01-23', inicio: '19:00', fim: '03:00',
  titulo: `${nome} · sáb., 23/01/2027 · 19h às 3h`, detalhe: 'Atendente de salão · convocada qua., 20/01, 10h40 · responder até o fim de qui., 21/01',
  rotulo, situacao, envio: 'enviado', motivoDoEnvio: null, podeDesmarcar: false, motivoRepeticao: null, pedeMotivo: false, ...extra,
});
const LINHAS = [
  linha('cv1', 'Ana Lima', 'esperando', 'Esperando resposta'),
  linha('cv2', 'Priscila Multa', 'aceita', 'Aceita em 20/01, 11h03', { podeDesmarcar: true, pedeMotivo: true }),
  linha('cv3', 'Igor Campos', 'nao_aceita', 'Não aceita'),
  linha('cv4', 'Sara Recusa', 'sem_resposta', 'Sem resposta: vale como recusa'),
  linha('cv5', 'Otávio Pronto', 'trabalhada', 'Trabalhada', { detalhe: 'Atendente de salão · convocado qui., 14/01 · trabalhou; a conta está em Contas do dia', verConta: true }),
];
const SITUACOES = [
  { id: 'esperando', rotulo: 'Esperando resposta' }, { id: 'aceita', rotulo: 'Aceitas' }, { id: 'nao_aceita', rotulo: 'Não aceitas' },
  { id: 'sem_resposta', rotulo: 'Sem resposta' }, { id: 'desmarcada', rotulo: 'Desmarcadas' },
  { id: 'trabalhada', rotulo: 'Trabalhadas' },
];
const VAZIO = { titulo: 'Nenhuma convocação neste período', texto: 'Convoque pela Escala: no turno oferecido, toque em "Convocar".' };
function listaDoServidor(q, S) {
  const contagens = { esperando: 1, aceita: 1, nao_aceita: 1, sem_resposta: 1, desmarcada: 0, trabalhada: 1 };
  if (S.listaVazia) return { periodo: { de: HOJE, ate: somarDias(HOJE, 13) }, situacoes: SITUACOES, contagens: { esperando: 0, aceita: 0, nao_aceita: 0, sem_resposta: 0, desmarcada: 0, trabalhada: 0 }, total: 0, linhas: [], vazio: VAZIO, limite: 200 };
  const busca = (q.get('busca') ?? '').toLowerCase();
  const sit = q.get('situacao');
  const linhas = LINHAS.filter((l) => (!sit || l.situacao === sit) && (!busca || l.nome.toLowerCase().includes(busca)));
  return { periodo: { de: HOJE, ate: somarDias(HOJE, 13) }, situacoes: SITUACOES, contagens, total: LINHAS.length, linhas, vazio: VAZIO, limite: 200 };
}
const CONVOCACAO_VISTA = {
  ...LINHAS[1],
  sexo: 'F', pausaInicio: '21:00', pausaFim: '22:00', funcao: 'Atendente de salão', convocadaPorNome: 'Paula Nunes', prazoRespostaEm: '2027-01-22T03:00:00.000Z', diaUtil: '2027-01-21',
  respondidaPor: 'whatsapp', conferencias: ok9(false), repeticaoSemanas: 3, desmarcarMotivo: null, desmarcarTexto: null, justoMotivo: null, multaBaseCentavos: null, multaCentavos: null,
  historico: [
    { tipo: 'mandada', em: '2027-01-20T13:40:00.000Z', dia: '20/01', hora: '10h40', texto: 'Convocação mandada por Paula Nunes (gerente), com a jornada' },
    { tipo: 'entregue', em: '2027-01-20T13:40:05.000Z', dia: '20/01', hora: '10h40', texto: 'Entregue no WhatsApp da Priscila' },
    { tipo: 'aceita', em: '2027-01-20T14:03:00.000Z', dia: '20/01', hora: '11h03', texto: 'Aceito, pelo botão. O turno entra na Escala com a Priscila.' },
    { tipo: 'prazo', em: '2027-01-22T02:59:59.999Z', dia: '21/01', hora: '', texto: 'Prazo da resposta: até o fim do dia (1 dia útil)' },
  ],
  desmarcar: {
    texto: 'A Priscila Multa aceitou o turno de sáb., 23/01/2027, das 19h às 3h. Desmarcar avisa a Priscila no WhatsApp e não volta atrás.',
    contaCentavos: 61713, baseCentavos: 61713, multaCentavos: 30857, baseAlternativa: { centavos: 44285, multaCentavos: 22143 },
    motivos: [
      { id: 'loja_fecha', rotulo: 'A loja vai fechar no dia (falta de luz, obra, enchente)' },
      { id: 'evento_cancelado', rotulo: 'O evento do dia foi cancelado' },
      { id: 'movimento_menor', rotulo: 'Movimento menor que o previsto' },
      { id: 'outro', rotulo: 'Outro (escrever)' },
    ],
  },
};
const REPETICOES = {
  linhas: [
    { colaboradorId: 'p-igor', nome: 'Igor Campos', funcao: 'Auxiliar de cozinha', noite: true, datas: ['2027-01-02', '2027-01-09', '2027-01-16'], titulo: 'Igor Campos · auxiliar de cozinha', detalhe: '3 sábados seguidos à noite: 02, 09 e 16/01 · o motivo de cada um fica gravado', semMotivo: [{ convocacaoId: 'cv7', data: '2027-01-16' }] },
  ],
};

export default async function roteiroContratacaoConvocacoes({ nav, base, ok, foto, larguras }) {
  async function abrir(w, caminho, { token = PRESIDENTE, modulos = { contratacao: true }, espera = 'main' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    const S = {
      pedidos: [], recusas: 0, modulos, oferecida: false, tarde: false, listaFalha: false, listaVazia: false,
      corposOferecer: [], corposConferir: [], corposConvocar: [], corposDesmarcar: [], corposMotivo: [],
    };
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    page.on('response', (r) => {
      if ([401, 429].includes(r.status())) S.recusas++;
    });
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      const corpo = () => JSON.parse(req.postData() || '{}');
      S.pedidos.push(`${metodo} ${p}${u.search}`);
      if (p === '/modulos/meus') return responder(route, S.modulos);
      // a Escala
      if (p === '/escala/semana') return responder(route, semanaDaEscala(u.searchParams.get('inicio') ?? HOJE, S));
      if (p === '/escala/regras-das-pessoas') return responder(route, []);
      if (p === '/etiquetas') return responder(route, ETIQUETAS);
      if (p === '/colaboradores') return responder(route, COLABS);
      // o turno oferecido
      if (p === '/turnos-oferecidos/previa' && metodo === 'GET') return responder(route, PREVIA);
      if (p === '/turnos-oferecidos' && metodo === 'POST') {
        S.corposOferecer.push(corpo());
        S.oferecida = true;
        return responder(route, RESULTADO_DA_OFERTA);
      }
      if (p === '/turnos-oferecidos/of1' && metodo === 'GET') return responder(route, OFERTA_VISTA);
      // a convocação
      if (p === '/convocacoes/conferir' && metodo === 'POST') {
        const c = corpo();
        S.corposConferir.push(c);
        return responder(route, gavetaDeConvocar(c.colaboradorId, S));
      }
      if (p === '/convocacoes' && metodo === 'POST') {
        S.corposConvocar.push(corpo());
        return responder(route, RESULTADO_DE_CONVOCAR);
      }
      if (p === '/convocacoes' && metodo === 'GET') {
        if (S.listaFalha) return responder(route, { message: 'Falha de exemplo' }, 500);
        return responder(route, listaDoServidor(u.searchParams, S));
      }
      if (p === '/convocacoes/repeticoes') return responder(route, REPETICOES);
      if (p === '/convocacoes/cv2' && metodo === 'GET') return responder(route, CONVOCACAO_VISTA);
      if (p === '/convocacoes/cv2/desmarcar' && metodo === 'POST') {
        S.corposDesmarcar.push(corpo());
        return responder(route, { situacao: 'desmarcada', multaCentavos: 30857, multaBaseCentavos: 61713, aviso: 'A Priscila recebeu o aviso no WhatsApp', envio: 'enviado', motivo: null, waMe: null, contaDaMulta: true });
      }
      const mm = p.match(/^\/convocacoes\/(cv\d)\/motivo$/);
      if (mm && metodo === 'POST') {
        S.corposMotivo.push({ id: mm[1], ...corpo() });
        return responder(route, { ok: true });
      }
      return responder(route, metodo === 'GET' ? [] : {});
    });
    await page.goto(base + caminho);
    await page.waitForSelector(espera, { timeout: 20000 });
    await page.waitForTimeout(250);
    return { ctx, page, erros, S };
  }

  const dlg = (page, nome) => page.getByRole('dialog', { name: nome, exact: true });
  const alerta = (page, nome) => page.getByRole('alertdialog', { name: nome, exact: true });
  /** A grade da semana da Escala (de antes desta frente: pode rolar dentro do próprio cartão) — medida à parte. */
  const GRADE = '[data-roteiro-grade]';

  async function medirAberto(page, w, rotulo, raiz, nomeDaFoto, ignorar = null) {
    // A grade da semana se monta de novo a cada releitura da Escala: a marca volta antes de cada medida. O "Oferecer o
    // turno" e o "Convocação mandada" releem a Escala ao fundo (`aoConvocado` → `carregar()`), e a grade montada DEPOIS da
    // marca saía sem ela (720, 768 e 834 caíram assim, ao acaso, em 19 e 20/12; o `waitForLoadState('networkidle')` não
    // segura, porque volta na hora depois da 1ª carga). A medida só vale com a grade AINDA marcada no fim; senão, marca e mede de novo.
    let m = [];
    for (let vez = 0; vez < 8; vez++) {
      if (ignorar === GRADE) await marcarGrade(page);
      m = await medir(page, ignorar);
      if (ignorar !== GRADE || !m.length || (await gradeMarcada(page))) break;
      await page.waitForTimeout(150);
    }
    ok(m.length === 0, `${w}: ${rotulo} — nenhuma barra lateral, nada fora da janela, nenhum texto vazando ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagadosPeloTexto(page, raiz);
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (nomeDaFoto && FOTOS.includes(w)) await page.screenshot({ path: foto(`convocacao-${nomeDaFoto}-${w}.png`) });
  }

  /** Abre uma peça por cima, confere o texto, mede aberta e confere que o Esc fecha só ela (ERR-275). */
  async function porCima(page, w, rotulo, { abrirCom, peca, fundo, trechos = [], nomeDaFoto }) {
    await abrirCom();
    await peca.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    ok(await peca.isVisible(), `${w}: ${rotulo} abre por cima`);
    if (trechos.length) {
      const r = await chega(peca, trechos);
      ok(r.ok, `${w}: ${rotulo} com o texto esperado (falta: ${r.faltam.join(' | ')}) ${r.ok ? '' : umaLinha(r.t)}`);
    }
    await medirAberto(page, w, `${rotulo} aberto`, '[role="dialog"], [role="alertdialog"]', nomeDaFoto);
    await page.keyboard.press('Escape');
    await peca.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(!(await peca.isVisible()) && (await fundo.isVisible()), `${w}: o Esc fecha só ${rotulo}`);
  }

  /** As peças da frente 3 numa célula da grade ou no cartão do dia: dentro da caixa, sem texto vazando. */
  const pecasDaVaga = (page) =>
    page.evaluate(() => {
      const res = { oferecer: 0, convocar: 0, contagem: 0, fora: [] };
      for (const el of document.querySelectorAll('main button, main span')) {
        const t = (el.textContent ?? '').trim();
        const ehOferecer = el.tagName === 'BUTTON' && /^Oferecer( aos intermitentes)?$/.test(t);
        const ehConvocar = el.tagName === 'BUTTON' && t === 'Convocar';
        const ehContagem = el.tagName === 'SPAN' && !el.children.length && /^Oferecido/.test(t);
        if (!(ehOferecer || ehConvocar || ehContagem) || !el.getClientRects().length) continue;
        if (ehOferecer) res.oferecer++;
        if (ehConvocar) res.convocar++;
        if (ehContagem) res.contagem++;
        const caixa = el.closest('td') ?? el.closest('[style*="border-left"]');
        const c = el.getBoundingClientRect();
        const k = caixa?.getBoundingClientRect();
        if (!k || c.left < k.left - 1 || c.right > k.right + 1) res.fora.push(`"${t}" ${Math.round(c.left)}–${Math.round(c.right)} fora de ${k ? `${Math.round(k.left)}–${Math.round(k.right)}` : 'nenhuma caixa'}`);
        if (el.scrollWidth > el.clientWidth + 1) res.fora.push(`"${t}" vaza ${el.scrollWidth}>${el.clientWidth}`);
      }
      return res;
    });
  const gradeMarcada = (page) => page.evaluate(() => !!document.querySelector('main table')?.parentElement?.hasAttribute('data-roteiro-grade'));
  const marcarGrade = (page) =>
    page.evaluate(() => {
      const t = document.querySelector('main table');
      if (!t?.parentElement) return null;
      t.parentElement.setAttribute('data-roteiro-grade', '');
      return t.parentElement.getClientRects().length ? t.parentElement.scrollWidth : null;
    });

  // ══ 1. A Escala: as peças da vaga e as duas gavetas, nas 16 larguras ════════════════════════════════════════════════
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/escala', { espera: 'main' });
    const fim = Date.now() + 8000;
    let v = { oferecer: 0, convocar: 0, contagem: 0, fora: [] };
    while (Date.now() < fim) {
      v = await pecasDaVaga(page);
      if (v.oferecer >= 1 && v.convocar >= 1 && v.contagem >= 1) break;
      await page.waitForTimeout(150);
    }
    ok(v.oferecer === 1 && v.convocar === 1 && v.contagem === 1, `${w}: a vaga aberta com "Oferecer" e a oferecida com a contagem e "Convocar" (${JSON.stringify({ ...v, fora: v.fora.length })})`);
    ok(v.fora.length === 0, `${w}: as peças dentro da célula, sem texto vazando ${v.fora.slice(0, 3).join(' | ')}`);
    if (w < 700) {
      const r = await chega(page.locator('main'), ['2 pode', '0 não pode', '1 sem resposta', 'Oferecido em']);
      ok(r.ok, `${w}: no cartão do dia, as contagens do turno oferecido (falta: ${r.faltam.join(' | ')})`);
    }
    const grade = await marcarGrade(page);
    if (grade !== null) {
      // As peças da frente 3 não alargam a grade da semana (ela é de antes desta frente e pode rolar dentro do cartão).
      const semAsPecas = await page.evaluate(() => {
        const pecas = [...document.querySelectorAll('main table button, main table span')].filter((s) => /^(Oferecer|Convocar|Oferecido)/.test((s.textContent ?? '').trim()));
        pecas.forEach((s) => (s.style.display = 'none'));
        const c = document.querySelector('[data-roteiro-grade]');
        const largura = c ? c.scrollWidth : null;
        pecas.forEach((s) => (s.style.display = ''));
        return largura;
      });
      ok(grade === semAsPecas, `${w}: "Oferecer", "Convocar" e a contagem não alargam a grade da semana (${grade} com, ${semAsPecas} sem)`);
    }
    await medirAberto(page, w, 'Escala', 'main', 'escala', GRADE);

    // a gaveta "Oferecer aos intermitentes"
    await page.getByRole('button', { name: /^Oferecer aos intermitentes a vaga AT2/ }).first().click();
    const go = dlg(page, 'Oferecer aos intermitentes');
    await go.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    let r = await chega(go, [
      'O turno', 'sáb., 30/01/2027 · 19h às 3h', 'Dia', 'Horário', '19h às 3h, com 1 h de intervalo (21h às 22h)', 'Função', 'Atendente de salão', 'Antecedência', '10 dias corridos',
      'O prazo', 'proposta', 'oferecer até seg., 25/01 e convocar até qua., 27/01.', 'Quem recebe o aviso', 'Ana Lima', 'Bruno Costa', 'Só quem já é intermitente da loja',
      'A mensagem', 'Turno disponível', 'Você pode? Isso ainda não é a convocação.', 'Posso', 'Não posso', 'O aviso sai para 2 pessoas.', 'Cancelar', 'Oferecer o turno',
    ], 8000);
    ok(r.ok, `${w}: a gaveta "Oferecer" com o turno, o prazo, quem recebe, a mensagem e o rodapé (falta: ${r.faltam.join(' | ')})`);
    await medirAberto(page, w, 'gaveta "Oferecer" aberta', '[role="dialog"]', 'gaveta-oferecer', GRADE);
    await go.getByRole('button', { name: 'Oferecer o turno', exact: true }).click();
    r = await chega(go, ['Turno oferecido', 'O aviso saiu para 1 pessoa (Ana Lima) às 10h20.', 'Mande pelo seu WhatsApp', 'Bruno Costa', 'O modelo do aviso ainda espera a aprovação da Meta', 'Mandar pelo meu WhatsApp para Bruno', 'Fechar'], 6000);
    ok(r.ok, `${w}: o resultado na gaveta, com o que não saiu e o link do WhatsApp (falta: ${r.faltam.join(' | ')})`);
    ok(S.corposOferecer.length === 1 && JSON.stringify(S.corposOferecer[0]) === JSON.stringify({ alocacaoId: 'v-sem' }), `${w}: o "Oferecer o turno" manda só o id do turno (${JSON.stringify(S.corposOferecer)})`);
    const href = await go.getByRole('link', { name: 'Mandar pelo meu WhatsApp para Bruno' }).getAttribute('href').catch(() => null);
    ok(href === WAME_BRUNO, `${w}: o link do WhatsApp é o wa.me que o servidor montou (${href})`);
    await medirAberto(page, w, 'gaveta "Oferecer" com o resultado', '[role="dialog"]', 'gaveta-oferecida', GRADE);
    await go.getByRole('button', { name: 'Fechar', exact: true }).last().click();
    await go.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    r = await chega(page.locator('main'), ['Turno oferecido', 'O aviso saiu para 1 pessoa (Ana Lima) às 10h20.', 'Fechar o aviso'], 6000);
    ok(r.ok, `${w}: a faixa "Turno oferecido" na Escala (falta: ${r.faltam.join(' | ')})`);
    await medirAberto(page, w, 'Escala com a faixa', 'main', null, GRADE);

    // a gaveta "Convocar": duas pessoas que podem; a Ana, tudo certo; o Otávio, a repetição pede o motivo
    await page.getByRole('button', { name: /^Convocar para a vaga AT1/ }).first().click();
    const gc = dlg(page, 'Convocar · atendente de salão');
    await gc.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    r = await chega(gc, [
      'Quem convocar', 'Ana Lima', 'Otávio Pronto', 'O turno', 'Antecedência', '10 dias corridos · dá para convocar até qua., 27/01', 'Quem disse que pode', 'Ana Lima, em seg., 18/01, 19h12',
      'O que o Regem confere', 'Contrato intermitente assinado', 'Registro no eSocial com o recibo', 'ASO "apto" registrado', 'Fora do mês de férias', '18 anos ou mais',
      'A hora acima do piso (÷210)', 'Regras da Escala', 'Sem repetição', 'A mensagem que vai', 'Responda até o fim de qui., 28/01 (1 dia útil).', 'Aceito', 'Não aceito',
      'Tudo certo para convocar a Ana.', 'Convocar a Ana',
    ], 8000);
    ok(r.ok, `${w}: a gaveta "Convocar" com quem pode, as conferências e a mensagem (falta: ${r.faltam.join(' | ')})`);
    ok(S.corposConferir.length >= 1 && JSON.stringify(S.corposConferir[0]) === JSON.stringify({ alocacaoId: 'v-of', colaboradorId: 'p-ana' }), `${w}: a conferência pede o turno e a 1ª pessoa que disse que pode (${JSON.stringify(S.corposConferir[0])})`);
    const sinais = await gc.locator('.sr-only').allTextContents();
    ok(sinais.filter((x) => x === 'confere:').length === 9, `${w}: cada conferência diz o sinal em texto, não só na cor (${sinais.join(' ')})`);
    await medirAberto(page, w, 'gaveta "Convocar" aberta', '[role="dialog"]', 'gaveta-convocar', GRADE);

    await gc.locator('label', { hasText: 'Otávio Pronto' }).click();
    r = await chega(gc, ['A mesma pessoa nos mesmos dias', 'Para convocar, registre o motivo, ou ofereça a vaga CLT.', 'O motivo da repetição', 'Por que o Otávio de novo no sábado? (fica gravado)', 'Convocar o Otávio'], 6000);
    ok(r.ok, `${w}: trocar para o Otávio pede o motivo da repetição (falta: ${r.faltam.join(' | ')})`);
    const botao = gc.getByRole('button', { name: 'Convocar o Otávio', exact: true });
    ok(await botao.isDisabled(), `${w}: sem o motivo, "Convocar o Otávio" fica desligado`);
    await gc.locator('#convocar-motivo-texto').fill('Reforço do verão');
    ok(await botao.isEnabled(), `${w}: com o motivo, o botão liga`);
    await medirAberto(page, w, 'gaveta "Convocar" com o motivo', '[role="dialog"]', 'gaveta-convocar-motivo', GRADE);
    await botao.click();
    r = await chega(gc, ['Convocação mandada', 'O Otávio recebeu às 10h40. Ele responde até o fim de qui., 28/01 (1 dia útil)', 'Mandada às 10h40.', 'Pessoas › Contratação › Convocações'], 6000);
    ok(r.ok, `${w}: o "Convocação mandada" com o resumo do servidor (falta: ${r.faltam.join(' | ')})`);
    const c = S.corposConvocar[0] ?? {};
    ok(S.corposConvocar.length === 1 && Object.keys(c).sort().join(',') === 'alocacaoId,chave,colaboradorId,motivoRepeticao' && c.alocacaoId === 'v-of' && c.colaboradorId === 'p-otavio' && UUID.test(c.chave) && c.motivoRepeticao === 'Reforço do verão',
      `${w}: o "Convocar" manda o turno, a pessoa, a chave da tentativa e o motivo (${JSON.stringify(c)})`);
    await medirAberto(page, w, 'gaveta "Convocar" mandada', '[role="dialog"]', 'gaveta-convocada', GRADE);
    await page.keyboard.press('Escape');
    await gc.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(!(await gc.isVisible()), `${w}: o Esc fecha a gaveta`);
    ok(S.recusas === 0 && erros.length === 0, `${w}: Escala — sem 401/429 e sem erro (${S.recusas}; ${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 2. A lista de Convocações, com a gaveta, o desmarcar e o motivo por cima, nas 16 larguras ══════════════════════
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/contratacao?parte=convocacoes', { espera: '#convocacoes-titulo' });
    const main = page.locator('main');
    let r = await chega(main, [
      'Admissões', 'Convocações', 'Contas do dia', 'Ajustes', '5 convocações no período', 'Todas', 'Esperando resposta', 'Aceitas', 'Não aceitas', 'Sem resposta', 'Desmarcadas', 'Trabalhadas',
      'Trabalhada', 'trabalhou; a conta está em Contas do dia', 'Ver a conta do dia',
      'Período', 'Ana Lima · sáb., 23/01/2027 · 19h às 3h', 'Atendente de salão · convocada qua., 20/01, 10h40 · responder até o fim de qui., 21/01',
      'Aceita em 20/01, 11h03', 'Não aceita', 'Sem resposta: vale como recusa', 'Falta o motivo da repetição', 'Desmarcar', 'Ver', 'Registrar o motivo',
      'Pede revisão: a mesma pessoa nos mesmos dias', 'Igor Campos · auxiliar de cozinha', '3 sábados seguidos à noite: 02, 09 e 16/01', 'Sem o motivo',
    ], 8000);
    ok(r.ok, `${w}: a lista com as situações, as linhas, as ações e a revisão (falta: ${r.faltam.join(' | ')})`);
    ok((await page.locator('#convocacao-busca').getAttribute('placeholder')) === 'Buscar pessoa', `${w}: a busca diz "Buscar pessoa"`);
    const contagens = await page.locator('[role="group"][aria-label="Situação"] button').allTextContents();
    ok(contagens.length === 7, `${w}: "Todas" e as 6 situações com a contagem (${contagens.join(' | ')})`);
    ok(S.pedidos.some((x) => x === 'GET /convocacoes?periodo=esta_e_proxima'), `${w}: a lista pede "esta semana e a próxima" ao servidor (${S.pedidos.filter((x) => x.includes('/convocacoes')).join(' | ')})`);
    await medirAberto(page, w, 'lista', 'main', 'lista');

    // a gaveta "Ver" (o histórico e as conferências), o desmarcar e o motivo — cada um por cima, medido aberto
    const gv = dlg(page, 'Priscila Multa · sáb., 23/01/2027 · 19h às 3h');
    await porCima(page, w, 'a gaveta da convocação', {
      abrirCom: () => page.getByRole('button', { name: 'Ver Priscila Multa · sáb., 23/01/2027 · 19h às 3h', exact: true }).click(),
      peca: gv,
      fundo: page.locator('#convocacoes-titulo'),
      trechos: ['Aceita em 20/01, 11h03', 'Horário', '19h às 3h, intervalo das 21h às 22h', 'Convocada por', 'Paula Nunes', 'O que o Regem guarda', '20/01 10h40', 'Convocação mandada por Paula Nunes (gerente), com a jornada', 'Entregue no WhatsApp da Priscila', 'Prazo da resposta: até o fim do dia (1 dia útil)', 'O que o Regem conferiu ao mandar', 'Registrar o motivo', 'Desmarcar'],
      nomeDaFoto: 'gaveta-ver',
    });
    const dd = alerta(page, 'Desmarcar o turno aceito?');
    await page.getByRole('button', { name: 'Desmarcar Priscila Multa · sáb., 23/01/2027 · 19h às 3h', exact: true }).click();
    await dd.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    r = await chega(dd, ['A Priscila Multa aceitou o turno de sáb., 23/01/2027, das 19h às 3h.', 'Motivo', 'Tem justo motivo?', 'Sim, tem justo motivo', 'Não tem justo motivo', 'Voltar', 'Escolha se há justo motivo'], 6000);
    ok(r.ok, `${w}: o diálogo do desmarcar com o motivo e o "Tem justo motivo?" (falta: ${r.faltam.join(' | ')})`);
    await dd.locator('#desmarcar-motivo').selectOption('movimento_menor');
    await dd.getByRole('button', { name: /^Não tem justo motivo/ }).click();
    ok((await dd.getByRole('button', { name: /^Não tem justo motivo/ }).getAttribute('aria-pressed')) === 'true', `${w}: a escolha marca aria-pressed`);
    r = await chega(dd, ['A conta do turno, a que seria devida', 'R$ 617,13', 'Multa de 50%, para Priscila', 'R$ 308,57', 'R$ 442,85', 'R$ 221,43', 'Desmarcar e registrar a multa'], 6000);
    ok(r.ok, `${w}: sem justo motivo, a conta e a multa do servidor (falta: ${r.faltam.join(' | ')})`);
    await medirAberto(page, w, 'diálogo do desmarcar com a multa', '[role="alertdialog"]', 'desmarcar');
    await dd.getByRole('button', { name: 'Desmarcar e registrar a multa', exact: true }).click();
    const feito = dlg(page, 'Turno desmarcado');
    await feito.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    r = await chega(feito, ['A Priscila recebeu o aviso no WhatsApp', 'O motivo, quem desmarcou e a multa, quando houver, ficam na convocação.', 'A multa entra na conta da Priscila para pagar em até 30 dias: R$ 308,57.', 'Ver em Contas do dia'], 6000);
    ok(r.ok, `${w}: o "Turno desmarcado" com o aviso (falta: ${r.faltam.join(' | ')})`);
    ok(S.corposDesmarcar.length === 1 && JSON.stringify(S.corposDesmarcar[0]) === JSON.stringify({ motivo: 'movimento_menor', justoMotivo: false, situacaoVista: 'aceita' }), `${w}: o desmarcar manda o motivo, o justo motivo e a situação vista (${JSON.stringify(S.corposDesmarcar)})`);
    await medirAberto(page, w, 'turno desmarcado', '[role="dialog"]', 'desmarcado');
    await feito.locator('footer').getByRole('button', { name: 'Fechar', exact: true }).click();
    await feito.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);

    const dm = dlg(page, 'Registrar o motivo');
    await page.getByRole('button', { name: 'Registrar o motivo de Igor Campos em 16/01', exact: true }).click();
    await dm.waitFor({ state: 'visible', timeout: 6000 }).catch(() => null);
    r = await chega(dm, ['Igor Campos · 16/01', 'Por que a mesma pessoa de novo neste dia? (fica gravado)', 'Gravar o motivo'], 6000);
    ok(r.ok, `${w}: o "Registrar o motivo" da revisão (falta: ${r.faltam.join(' | ')})`);
    ok(await dm.getByRole('button', { name: 'Gravar o motivo', exact: true }).isDisabled(), `${w}: sem o motivo, "Gravar o motivo" fica desligado`);
    await dm.locator('#motivo-repeticao').fill('Ele é o único da cozinha que pode à noite');
    await medirAberto(page, w, 'diálogo do motivo', '[role="dialog"]', 'motivo');
    await dm.getByRole('button', { name: 'Gravar o motivo', exact: true }).click();
    await dm.waitFor({ state: 'hidden', timeout: 4000 }).catch(() => null);
    ok(S.corposMotivo.length === 1 && JSON.stringify(S.corposMotivo[0]) === JSON.stringify({ id: 'cv7', motivo: 'Ele é o único da cozinha que pode à noite' }), `${w}: o motivo vai à convocação certa (${JSON.stringify(S.corposMotivo)})`);

    // os filtros vão ao servidor: a situação, a busca e o período
    await page.locator('[role="group"][aria-label="Situação"]').getByRole('button', { name: /^Aceitas\b/ }).click();
    r = await chega(main, ['1 de 5 convocações no período'], 6000);
    ok(r.ok && S.pedidos.some((x) => x.includes('situacao=aceita')), `${w}: a situação vai ao servidor e filtra (${umaLinha(r.t)})`);
    await page.locator('[role="group"][aria-label="Situação"]').getByRole('button', { name: /^Todas\b/ }).click();
    await page.fill('#convocacao-busca', 'sara');
    r = await chega(main, ['Sara Recusa'], 6000);
    const fimB = Date.now() + 4000;
    while (Date.now() < fimB && !S.pedidos.some((x) => x.includes('busca=sara'))) await page.waitForTimeout(100);
    ok(S.pedidos.some((x) => x.includes('busca=sara')), `${w}: a busca vai ao servidor depois de uma pausa (${S.pedidos.filter((x) => x.includes('busca')).join(' | ')})`);
    await page.fill('#convocacao-busca', '');
    await page.locator('#convocacao-periodo').selectOption('este_mes');
    const fimP = Date.now() + 4000;
    while (Date.now() < fimP && !S.pedidos.some((x) => x.includes('periodo=este_mes'))) await page.waitForTimeout(100);
    ok(S.pedidos.some((x) => x.includes('periodo=este_mes')), `${w}: o período vai ao servidor`);
    ok(S.recusas === 0 && erros.length === 0, `${w}: lista — sem 401/429 e sem erro (${S.recusas}; ${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 3. Os blocos: a recusa da antecedência, a lista com erro e vazia, o módulo desligado, a gerente sem "Admissões" ═══
  {
    const w = 375;
    const { ctx, page, erros, S } = await abrir(w, '/escala', { espera: 'main' });
    S.tarde = true;
    await page.getByRole('button', { name: /^Convocar para a vaga AT1/ }).first().click();
    const gc = dlg(page, 'Convocar · atendente de salão');
    await gc.waitFor({ state: 'visible', timeout: 8000 }).catch(() => null);
    const r = await chega(gc, ['O Regem recusa esta convocação', 'Faltam 2 dias corridos para sáb., 30/01.', 'Antecedência: 2 dias corridos', 'O Regem recusa: menos de 3 dias corridos.', 'Fechar'], 8000);
    ok(r.ok, `recusa: a faixa da antecedência e o rodapé (falta: ${r.faltam.join(' | ')})`);
    ok((await gc.getByRole('button', { name: /^Convocar a/ }).count()) === 0 && !(await gc.locator('text=A mensagem que vai').count()), 'recusa: sem o botão de convocar e sem a mensagem que vai');
    await medirAberto(page, w, 'gaveta com a recusa', '[role="dialog"]', 'recusa', GRADE);
    ok(erros.length === 0, `recusa: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  for (const w of [320, 1280]) {
    const { ctx, page, erros, S } = await abrir(w, '/contratacao?parte=convocacoes', { espera: '#convocacoes-titulo' });
    S.listaFalha = true;
    await page.locator('#convocacao-periodo').selectOption('mes_passado');
    let r = await chega(page.locator('main'), ['Não deu para ler as convocações.', 'Tentar de novo'], 6000);
    ok(r.ok, `lista ${w}: a falha diz que não leu, nunca "nenhuma convocação" (${umaLinha(r.t)})`);
    await medirAberto(page, w, 'lista com erro', 'main', 'lista-erro');
    S.listaFalha = false;
    S.listaVazia = true;
    await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    r = await chega(page.locator('main'), ['Nenhuma convocação neste período', 'Convoque pela Escala: no turno oferecido, toque em "Convocar".'], 6000);
    ok(r.ok, `lista ${w}: "Tentar de novo" traz a lista vazia com o texto do servidor (${umaLinha(r.t)})`);
    await medirAberto(page, w, 'lista vazia', 'main', 'lista-vazia');
    ok(erros.length === 0, `lista ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros } = await abrir(375, '/contratacao?parte=convocacoes', { modulos: { contratacao: false }, espera: 'main' });
    const r = await chega(page.locator('main'), ['A convocação pelo Regem está desligada nesta empresa.'], 8000);
    ok(r.ok, `módulo desligado: a parte Convocações diz que está desligada (${umaLinha(r.t)})`);
    ok(erros.length === 0, `módulo desligado: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
  {
    const { ctx, page, erros, S } = await abrir(1280, '/escala', { token: GERENTE_SEM, espera: 'main' });
    await chega(page.locator('main'), ['Fernanda Exemplo'], 8000);
    await page.waitForTimeout(400);
    const v = await pecasDaVaga(page);
    ok(v.oferecer === 0 && v.convocar === 0 && v.contagem === 1, `gerente sem "Admissões": vê a contagem e não vê os botões (${JSON.stringify({ ...v, fora: v.fora.length })})`);
    ok(S.recusas === 0 && erros.length === 0, `gerente sem "Admissões": sem 401/429 e sem erro (${S.recusas}; ${erros.join(' | ')})`);
    await ctx.close();
  }
}

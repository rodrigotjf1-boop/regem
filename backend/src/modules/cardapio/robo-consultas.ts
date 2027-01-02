/* eslint-disable @typescript-eslint/no-explicit-any */
import { agoraEmSaoPaulo as dataEmSaoPaulo, diaCurto, diaDaSemanaDe, especialDaData, somarDias, type DiaEspecialDoHorario } from '../../common/horario-da-data';
import { faixaDeHoras, linhaDoAtendente, type SituacaoDosDiasEspeciais } from './dias-especiais';

// AS CONSULTAS DO ROBÔ (Fase 2 do robô de WhatsApp, 29/10/2026) — resumos do cardápio público (`CardapioService.menu`)
// no tamanho que um modelo de linguagem lê sem se perder: a mesma fonte do cardápio online, então preço, esgotado,
// horário e taxa são os que o cliente veria. Funções puras (o controller busca o cardápio e chama).

/** "R$ 12,90" — o robô repete o preço como está aqui, sem fazer conta (evita o "R$ 12,9"). */
export function reais(v: unknown): string | null {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
}

/**
 * Sem acento, em minúsculas e sem pontuação, para casar "Hamburguer" com "hambúrguer" e "x-bacon" com "X bacon" (o
 * cliente escreve com hífen, o cardápio sem — no teste de 29/10 o robô não achava o X bacon e dava o preço do trio).
 */
export function normalizar(s: unknown): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** O dia da semana e a hora em São Paulo — o robô precisa saber o que é "hoje" e "amanhã". */
export function agoraEmSaoPaulo(agora: Date = new Date()): { diaDaSemana: string; hora: string } {
  const sp = new Date(agora.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  const p2 = (n: number) => String(n).padStart(2, '0');
  return { diaDaSemana: DIAS[sp.getDay()], hora: `${p2(sp.getHours())}:${p2(sp.getMinutes())}` };
}

/**
 * Os horários da semana, como o cardápio guarda (`dia` 0 = domingo). Janela que passa da meia-noite (fecha antes de
 * abrir) é do dia em que ABRE — `fechaNoDiaSeguinte` avisa o robô para não dizer "abre às 03:00".
 */
export function horariosDaSemana(horarios: unknown): { dia: string; abre: string; fecha: string; fechaNoDiaSeguinte: boolean }[] {
  const hs: any[] = Array.isArray(horarios) ? horarios : [];
  return hs
    .filter((h) => h && h.ativo && h.abre && h.fecha && DIAS[Number(h.dia)])
    .sort((a, b) => Number(a.dia) - Number(b.dia) || String(a.abre).localeCompare(String(b.abre)))
    .map((h) => ({ dia: DIAS[Number(h.dia)], abre: String(h.abre), fecha: String(h.fecha), fechaNoDiaSeguinte: String(h.fecha) <= String(h.abre) }));
}

/** Uma linha da semana; a do dia especial traz a data dela e como são as outras semanas. */
export type LinhaDaSemana = {
  dia: string;
  abre?: string;
  fecha?: string;
  fechaNoDiaSeguinte?: boolean;
  fechada?: true;
  /** "25/12 (Natal)": o horário da linha vale só nesta data. */
  soNestaData?: string;
  /** Como é este dia da semana nas outras semanas. */
  nasOutrasSemanas?: string;
  /** O dia especial de um horário só, numa tabela que vale para a entrega e a retirada. */
  atencao?: string;
};

/**
 * A SEMANA COM O DIA ESPECIAL DENTRO (a noite de 25/12/2026). O Natal foi até 00:30 e a sexta comum vai até 02:30: a consulta trazia a
 * tabela da semana e, ao lado, a lista dos dias especiais, e a IA leu a linha da sexta — 25 conversas ouviram "retirada até 02:30".
 * Agora a linha do dia da semana que cai num dia especial (hoje e os 6 dias seguintes) já é a do dia especial, com a data e o horário
 * das outras semanas ao lado. Até o meio-dia, a noite de ontem também conta: quem pergunta às 00:50 fala dela. `conjunto` = de
 * quem é a tabela; null = vale para a entrega e a retirada (o dia especial de um só vira `atencao`).
 */
export function semanaComOsDiasEspeciais(
  horarios: unknown,
  situacao: Pick<SituacaoDosDiasEspeciais, 'proximos' | 'ontem'> | null | undefined,
  conjunto: 'entrega' | 'retirada' | null,
  agora: Date = new Date(),
): LinhaDaSemana[] {
  const semana = horariosDaSemana(horarios);
  const especiais = [...(situacao?.ontem ?? []), ...(Array.isArray(situacao?.proximos) ? situacao!.proximos : [])] as DiaEspecialDoHorario[];
  if (!semana.length || !especiais.length) return semana;
  const { dia: hoje } = dataEmSaoPaulo(agora);
  const inicio = situacao?.ontem?.length ? -1 : 0;
  const porDia = new Map<number, LinhaDaSemana[]>(DIAS.map((nome, i) => [i, semana.filter((l) => l.dia === nome)]));
  for (let i = 0; i < 7; i++) {
    const data = somarDias(hoje, inicio + i);
    const d = diaDaSemanaDe(data);
    const normais = porDia.get(d) as LinhaDaSemana[];
    const e = especialDaData(especiais.filter((x) => x.conjunto === 'todos' || (conjunto != null && x.conjunto === conjunto)), data);
    if (e) {
      const quando = `${diaCurto(data)} (${e.nome})`;
      const nasOutrasSemanas = normais.length ? normais.map((n) => faixaDeHoras(String(n.abre), String(n.fecha))).join(' e ') : 'fechada';
      porDia.set(d, [
        e.funcionamento === 'fechada'
          ? { dia: DIAS[d], fechada: true, soNestaData: quando, nasOutrasSemanas }
          : { dia: DIAS[d], abre: String(e.abre), fecha: String(e.fecha), fechaNoDiaSeguinte: String(e.fecha) <= String(e.abre), soNestaData: quando, nasOutrasSemanas },
      ]);
      continue;
    }
    const deUmSo = conjunto == null ? especialDaData(especiais.filter((x) => x.conjunto !== 'todos'), data) : null;
    if (deUmSo && normais.length) porDia.set(d, normais.map((n) => ({ ...n, atencao: linhaDoAtendente(deUmSo) })));
  }
  return DIAS.flatMap((_, i) => porDia.get(i) as LinhaDaSemana[]);
}

// ───────────────────────── o bairro que a loja atende só em parte ─────────────────────────

/**
 * A loja escreve no NOME do bairro que só entrega em parte dele ("Ramos (Parcial Consultar area)"): 3 bairros da loja-piloto, um deles
 * com a taxa zerada — em 25/12/2026 o cliente ouviu "R$ 0,00" para um lugar que a equipe tinha de conferir.
 */
export function bairroSoEmParte(nome: unknown): boolean {
  return /\b(parcial|parcialmente|em parte|so parte|uma parte|consultar|consulte)\b/.test(normalizar(nome));
}

/** "Ramos (Parcial Consultar area)" → "Ramos". O nome sem a marca fica como está. */
export function nomeDoBairroLimpo(nome: unknown): string {
  const cru = String(nome ?? '').replace(/\s+/g, ' ').trim();
  if (!bairroSoEmParte(cru)) return cru;
  const limpo = cru
    .replace(/[([][^)\]]*[)\]]?/g, ' ')
    .split(/\s[-–—:/]\s|\b(?:parcial|parcialmente|em parte|s[oó] parte|uma parte|consultar|consulte)\b/i)[0]
    .replace(/\s+/g, ' ')
    .trim();
  return limpo || cru;
}

/** O bairro como o atendente o lê na lista: o de parte sem a marca no nome e, com a taxa zerada, sem dizer "R$ 0,00". */
function bairroDaListaDoRobo(b: any): { nome: string; taxa: string | null; soEmParte?: true } {
  if (!bairroSoEmParte(b?.nome)) return { nome: b.nome, taxa: reais(b.taxa) };
  return { nome: nomeDoBairroLimpo(b.nome), taxa: Number(b.taxa) > 0 ? reais(b.taxa) : 'a equipe confirma', soEmParte: true };
}

/** Entrega por distância: as faixas (até X km → taxa), da menor para a maior; taxa zero vira "grátis". */
export function faixasDeEntrega(raios: unknown): { ateKm: number; taxa: string | null }[] {
  const rs: any[] = Array.isArray(raios) ? raios : [];
  return rs
    .filter((r) => r && Number.isFinite(Number(r.ateKm)))
    .sort((a, b) => Number(a.ateKm) - Number(b.ateKm))
    .map((r) => ({ ateKm: Number(r.ateKm), taxa: Number(r.taxa) === 0 ? 'grátis' : reais(r.taxa) }));
}

const COMO_FUNCIONA_A_DISTANCIA =
  'A taxa é pela distância da loja até o endereço do cliente. O cardápio online calcula a taxa certa quando o cliente informa o endereço; fora da última faixa a loja não entrega.';

const COMO_FUNCIONA_O_MAPA =
  'A loja entrega em áreas desenhadas no mapa, cada uma com a sua taxa. A taxa certa sai do endereço do cliente (o cardápio online calcula quando ele informa o endereço, ou a localização pelo WhatsApp); fora das áreas a loja não entrega.';

/** Modo mapa: as taxas que existem (do menor ao maior, sem repetir) e como funciona — sem os desenhos. */
function taxasDasAreas(areas: unknown) {
  const valores = [...new Set((Array.isArray(areas) ? areas : []).map((a: any) => Number(a?.taxa)).filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  return { taxas: valores.map((v) => (v === 0 ? 'grátis' : reais(v))), comoFunciona: COMO_FUNCIONA_O_MAPA };
}

const curto = (s: unknown, max: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
};

/** O que o robô precisa saber da loja AGORA: aberta, até quando, como atende, taxas, pagamento e o link. */
/** Coordenadas que servem para o mapa (as mesmas regras de `whatsapp/formato-da-resposta.ts` › `localizacaoDaLoja`). */
function temCoordenadas(lat: unknown, lng: unknown): boolean {
  if (lat == null || lng == null || lat === '' || lng === '') return false;
  const a = Number(lat);
  const b = Number(lng);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 && !(a === 0 && b === 0);
}

/**
 * O PEDIDO DURANTE A PAUSA DA LOJA (teste do dono em 02/12/2026, a loja pausada por falta de energia): "Não monte pedido até lá"
 * barrava também o AGENDADO — "amanhã às 23:00", dentro do horário, foi recusado "porque a loja está pausada". O sistema já aceita
 * (o cardápio deixa o agendado passar na pausa e confere o horário depois da volta — `conferirHorario` com `pausaAte`). A regra do
 * atendente, com o raciocínio do dono: para agora ou para HOJE, não (a volta é uma previsão — falta de luz não tem hora certa);
 * para OUTRO DIA, dentro do horário daquele dia, sim, pela conversa como sempre. A mesma frase no `consultar_loja` e na situação
 * de agora das instruções (`situacao-agora.ts`).
 */
export function regraDaPausa(agendadoAtivo: boolean): string {
  const regra = agendadoAtivo
    ? 'Pedido para agora ou para HOJE: não monte até reabrirmos (a volta é uma previsão). Pedido AGENDADO para OUTRO DIA (amanhã ou depois), dentro do horário daquele dia, pode: monte pela conversa e marque o horário com mexer_no_pedido acao = agendar — o sistema confere. Nunca diga que não dá para agendar outro dia por causa da pausa.'
    : 'Não monte pedido até lá.';
  // Quem já estava montando quando a loja pausou termina até 10 min depois (02/01/2027, `terminaDepoisDaPausa`): o Regem decide.
  return `${regra} O pedido que o cliente JÁ estava montando quando pausamos: siga com as ferramentas do pedido; se ainda der para terminar, a resposta traz até quando (terminaDepoisDoFechamento, no pedido).`;
}

/** De quando conta o tempo de entrega e o de retirada (a mesma conta do `common/prazo-do-pedido.ts`). */
export const CONTA_DA_ENTREGA = 'da entrada do pedido (quando é registrado), já com o preparo, até chegar ao cliente';
export const CONTA_DA_RETIRADA = 'da entrada do pedido (quando é registrado) até ficar pronto para retirar';

/**
 * Cada tipo AGORA, por escrito (a noite de 26/12/2026 — ERR-2052): o `abertaAgora` e o `horario` do cardápio são os da ENTREGA. À
 * 01h53, com a retirada recebendo pedido até 02:30, o atendente leu "abertaAgora: false" e "Abre às 19:00" e disse que a retirada
 * também só abria às 19h. Só na loja que tem os dois tipos e horário próprio da retirada (com um horário só, os dois coincidem).
 */
export function abertaAgoraPorTipo(menu: any): string | null {
  const tipos = menu?.tipos ?? {};
  if (!tipos.retirada || tipos.delivery === false || !Array.isArray(menu?.horariosRetirada)) return null;
  const de = (rotulo: string, t: 'entrega' | 'retirada') => {
    if (menu?.abertoPorTipo?.[t]) return `${rotulo}: ABERTA agora${menu?.fechaAs?.[t] ? `, recebe pedido até ${menu.fechaAs[t]}` : ''}`;
    const volta = String(menu?.proximaAbertura?.[t] ?? '');
    return `${rotulo}: fechada agora${volta ? `, abre ${volta.includes(' ') ? volta : `às ${volta}`}` : ''}`;
  };
  return `${de('Entrega', 'entrega')}. ${de('Retirada', 'retirada')}. O abertaAgora e o horario são só os da entrega.`;
}

export function resumoDaLoja(menu: any, linkCardapio: string, agora: Date = new Date()) {
  const porTipoPorEscrito = abertaAgoraPorTipo(menu);
  const loja = menu?.loja ?? {};
  const tipos = menu?.tipos ?? {};
  const porTipo = menu?.abertoPorTipo ?? {};
  const porDistancia = loja.areaModo === 'raio';
  const porArea = loja.areaModo === 'mapa';
  return {
    nome: loja.nome ?? null,
    agora: agoraEmSaoPaulo(agora),
    abertaAgora: !!menu?.abertaAgora,
    abertaAgoraPorTipo: porTipoPorEscrito,
    horario: menu?.horarioLabel ? `${menu.horarioLabel}${porTipoPorEscrito ? ' (entrega)' : ''}` : null,
    proximaAbertura: menu?.proximaAbertura ?? null,
    // Com o dia especial dentro da linha dele (`semanaComOsDiasEspeciais`): o que vale nesta semana, e como são as outras.
    horariosDaSemana: semanaComOsDiasEspeciais(
      menu?.horarios,
      menu?.diasEspeciais,
      Array.isArray(menu?.horariosRetirada) ? 'entrega' : null,
      agora,
    ),
    // A retirada com horário próprio (03/12/2026, teste do dono — ERR-1245): o `horariosDaSemana` é o da ENTREGA e a hora em que
    // a retirada fecha só chegava com ela aberta (a "situação agora"); fechada, o atendente dizia "também vai até 00:30, igual à
    // entrega" — o cadastro dizia 03:00. `horariosValem` diz qual vale para quê.
    horariosDaRetirada:
      tipos.retirada && Array.isArray(menu?.horariosRetirada) ? semanaComOsDiasEspeciais(menu.horariosRetirada, menu?.diasEspeciais, 'retirada', agora) : null,
    horariosValem: !tipos.retirada
      ? 'horariosDaSemana é o horário da entrega'
      : Array.isArray(menu?.horariosRetirada)
        ? 'horariosDaSemana é o horário da ENTREGA; a retirada (e o consumo no local) tem horário próprio: horariosDaRetirada'
        : 'horariosDaSemana vale para a entrega e para a retirada (o mesmo horário)',
    // Os dias especiais dos próximos 30 dias (H1, mig 512): nestas datas vale este horário, não o da semana.
    diasEspeciais: (Array.isArray(menu?.diasEspeciais?.proximos) ? menu.diasEspeciais.proximos : []).map(linhaDoAtendente),
    // Fechada à mão OU com os pedidos pausados no painel do Delivery (mig 392).
    pausadaPelaLoja: loja.aberto === false || !!menu?.pausa,
    // A pausa dos pedidos (mig 392): o motivo e a volta, para o atendente explicar ao cliente — sem ela, null. `frase` vem
    // com o destaque do WhatsApp ("Estamos com *muitos pedidos agora*"); `volta` é "às 21:40" ou "amanhã às 00:30".
    // F3 (mig 394): `mensagem` é a mensagem pronta da loja (sem o nome do cliente) — o Regem já a mandou na 1ª mensagem do
    // cliente na pausa; o atendente lamenta com gentileza, diz o motivo e a volta, e não monta pedido até reabrir.
    pausa: menu?.pausa
      ? {
          motivo: menu.pausa.rotulo ?? null,
          frase: menu.pausa.frase ?? null,
          volta: menu.pausa.volta?.texto ?? null,
          ate: menu.pausa.ate ?? null,
          mensagem: menu.pausa.mensagem ? String(menu.pausa.mensagem).replace(/\*/g, '') : null,
          comoResponder: `Os pedidos estão pausados agora. Lamente com gentileza, diga o motivo e a hora em que voltamos, e convide o cliente a pedir quando reabrirmos. ${regraDaPausa(!!loja.agendado?.ativo)}`,
        }
      : null,
    // De quando conta o tempo (a 3ª rodada da avaliação, 02/12/2026 — A4: "conta da confirmação ou da saída?" ia à equipe): a
    // MESMA conta do prazo do pedido e do aviso de atraso (`common/prazo-do-pedido.ts`, mig 347) — da entrada do pedido; na
    // entrega até chegar, na retirada até ficar pronto (o aviso para no "pronto").
    atende: {
      entrega: tipos.delivery !== false ? { abertaAgora: !!porTipo.entrega, tempoMin: loja.tempoEntregaMin ?? null, contaDe: CONTA_DA_ENTREGA } : null,
      retirada: tipos.retirada ? { abertaAgora: !!porTipo.retirada, tempoMin: loja.tempoRetiradaMin ?? null, contaDe: CONTA_DA_RETIRADA } : null,
      noLocal: tipos.local ? { abertaAgora: !!porTipo.local } : null,
    },
    pedidoMinimo: reais(loja.pedidoMinimo),
    // O mínimo é só da ENTREGA (a 6ª rodada da avaliação, 03/12/2026 — A1 e B10: "o mínimo vale na retirada?" virava "não consigo
    // confirmar" ou um "não há mínimo" sem saber). A loja o cadastra como "Pedido mínimo p/ delivery" (Delivery › Configurações) e o
    // pedido pela conversa só o cobra na entrega (`conducaoDoPedido`).
    ...(reais(loja.pedidoMinimo) ? { pedidoMinimoVale: 'só na entrega — a retirada não tem pedido mínimo' } : {}),
    freteGratisAcima: reais(loja.freteGratisAcima),
    pagamentos: Array.isArray(loja.pagamentos) ? loja.pagamentos : [],
    endereco: loja.endereco?.texto ?? null,
    referencia: loja.endereco?.referencia ?? null,
    // D5: a loja tem as coordenadas no cadastro — o atendente pode mandar o alfinete do mapa (a linha `LOCAL: loja`).
    localizacaoNoMapa: temCoordenadas(loja.lojaLat, loja.lojaLng),
    // D4c: a loja aceita pedido agendado (mig 455) — fechada agora, o atendente oferece agendar para quando abrir; o Pix
    // na hora (G5) quando a loja tem o Pix online no cardápio.
    pedidoAgendado: loja.agendado?.ativo
      ? { aceita: true, janelaMin: Number(loja.agendado.janelaMin) || 15, pixNaHora: loja.agendado.pixObrigatorio === true }
      : null,
    contatos: { instagram: loja.instagram ?? null, site: loja.site ?? null },
    taxaPor: porDistancia ? 'distancia' : porArea ? 'mapa' : 'bairro',
    bairros: porArea ? [] : (Array.isArray(menu?.bairros) ? menu.bairros : []).map(bairroDaListaDoRobo),
    // Por distância não há bairro: o robô lê as faixas e explica que o cardápio calcula pelo endereço (no teste de
    // 29/10 ele dizia "não entregamos em Copacabana" sem saber disso).
    entregaPorDistancia: porDistancia ? { faixas: faixasDeEntrega(loja.raios), comoFunciona: COMO_FUNCIONA_A_DISTANCIA } : null,
    // Área DESENHADA no mapa (mig 425): também sem bairro — as taxas das áreas e como funciona (a taxa exata sai do endereço).
    entregaPorArea: porArea ? taxasDasAreas(menu?.areas) : null,
    linkCardapio,
    categorias: (Array.isArray(menu?.categorias) ? menu.categorias : []).map((c: any) => c.nome),
    robo: {
      saudacao: menu?.robo?.saudacao ?? null,
      // Durante a pausa a "mensagem de ausência" é a da pausa (F3): o atendente do n8n já usa a de ausência com a loja
      // fechada (regra 4 do prompt) — assim ele fala da pausa sem mudar o fluxo. Sem o destaque (ele escreve sem markdown).
      ausencia: menu?.pausa?.mensagem ? String(menu.pausa.mensagem).replace(/\*/g, '') : menu?.robo?.ausencia ?? null,
      baseDeConhecimento: menu?.robo?.prompt ?? null,
      respostasProntas: Array.isArray(menu?.robo?.mensagens) ? menu.robo.mensagens : [],
    },
  };
}

function itemDoRobo(p: any, categoria: string | null) {
  const adicionais: string[] = [];
  for (const g of Array.isArray(p?.grupos) ? p.grupos : []) {
    for (const o of Array.isArray(g?.opcoes) ? g.opcoes : []) {
      if (adicionais.length >= 8) break;
      const delta = Number(o?.precoDelta) || 0;
      adicionais.push(delta > 0 ? `${o.nome} (+${reais(delta)})` : String(o.nome));
    }
  }
  return {
    nome: p.nome,
    preco: reais(p.precoVenda),
    precoAntes: p.precoDe != null ? reais(p.precoDe) : null,
    categoria,
    esgotado: !!p.esgotado,
    descricao: p.descricao ? curto(p.descricao, 160) : null,
    variacoes: (Array.isArray(p?.variacoes) ? p.variacoes : []).slice(0, 8).map((v: any) => ({ nome: v.nome, preco: reais(v.precoVenda) })),
    opcoes: adicionais,
  };
}

/**
 * Busca no cardápio: os itens que casam com o texto (nome primeiro, depois categoria e descrição), até `limite`. Sem
 * texto: as categorias com até 8 itens cada (nome, preço, esgotado) — o "o que tem aí?".
 */
export function buscarNoCardapio(menu: any, busca: string, limite = 15) {
  const produtos: any[] = Array.isArray(menu?.produtos) ? menu.produtos : [];
  const cats = new Map<string, string>((Array.isArray(menu?.categorias) ? menu.categorias : []).map((c: any) => [c.id, c.nome]));
  const q = normalizar(busca);
  // "Também aparece em" (mig 610): o produto aparece em cada categoria do menu — a principal e as extras abertas.
  const categoriasDe = (p: any): string[] => [p.categoriaId, ...(Array.isArray(p.categoriasExtras) ? p.categoriasExtras : [])];
  if (!q) {
    const porCategoria = new Map<string, any[]>();
    // O mesmo produto entra UMA vez em cada categoria (a extra repetida, ou a que cai no mesmo "Outros", não o repete) — pelo
    // próprio produto da lista, nunca pelo `id`: o menu sem `id` (o de teste, o de fora) comparava `undefined === undefined` e o
    // 2º produto de cada categoria sumia.
    const vistos = new Map<string, Set<unknown>>();
    for (const p of produtos) {
      for (const c of categoriasDe(p)) {
        const nome = cats.get(c) ?? 'Outros';
        const lista = porCategoria.get(nome) ?? [];
        const ja = vistos.get(nome) ?? new Set<unknown>();
        if (lista.length < 8 && !ja.has(p)) {
          lista.push({ nome: p.nome, preco: reais(p.precoVenda), esgotado: !!p.esgotado });
          ja.add(p);
        }
        porCategoria.set(nome, lista);
        vistos.set(nome, ja);
      }
    }
    return { busca: '', total: produtos.length, categorias: [...porCategoria].map(([nome, itens]) => ({ nome, itens })) };
  }
  const palavras = q.split(' ').filter((w) => w.length > 1);
  const pontos = (p: any) => {
    const nome = normalizar(p.nome);
    const cat = normalizar(categoriasDe(p).map((c) => cats.get(c) ?? '').join(' '));
    const desc = normalizar(p.descricao);
    let s = 0;
    if (nome === q) s += 100;
    if (nome.startsWith(q)) s += 40;
    if (nome.includes(q)) s += 30;
    if (cat.includes(q)) s += 15;
    for (const w of palavras) {
      if (nome.includes(w)) s += 10;
      else if (cat.includes(w)) s += 5;
      else if (desc.includes(w)) s += 3;
    }
    return s;
  };
  const achados = produtos
    .map((p) => ({ p, s: pontos(p) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || String(a.p.nome).localeCompare(String(b.p.nome)));
  return {
    busca,
    total: achados.length,
    itens: achados.slice(0, limite).map((x) => itemDoRobo(x.p, cats.get(x.p.categoriaId) ?? null)),
  };
}

/**
 * Taxa de entrega por bairro: o bairro exato; senão os parecidos (até 5); sem bairro, a lista (até 60). Loja que entrega
 * por DISTÂNCIA não tem bairro: devolve as faixas e como funciona (o cardápio calcula pelo endereço).
 */
/**
 * "TEM PROMOÇÃO? TEM CUPOM?" (item 5 do plano das leituras do Mister para o atendente — o "pode" do dono, 27/11/2026): os
 * cupons que ESTE cliente pode usar agora, como ele entende ("10% de desconto, até R$ 15", "frete grátis") — da lista que o
 * Regem já filtrou (`cuponsDisponiveis`: sem os pessoais e os "só aniversariantes", com as condições do cliente) — e os
 * planos da fidelidade. O robô só lista quando o cliente PERGUNTA (instruções).
 */
/** O que o cardápio da loja mostra como promoção: os produtos com preço de promoção e os banners com texto. */
export type VitrineDaLoja = {
  produtosEmPromocao: { nome: string; preco: string; precoAntes: string }[];
  banners: { chamada: string; abre?: string }[];
};

/**
 * A VITRINE DO CARDÁPIO para o "tem promoção?" (pedido do dono, 04/12/2026 — "o cliente ao perguntar das promoções… o atendente
 * já consegue consultar?"): o `promocoes_da_loja` só trazia cupons e fidelidade; o produto com preço de promoção e o banner do
 * topo do cardápio ficavam de fora. Do menu público (o que o cliente vê): os produtos com `precoDe` (o preço cheio; o `precoVenda`
 * já é o da promoção), sem os esgotados, até 10; os banners que o cardápio mostra (ativos, com imagem, no período) com algum texto
 * — o título e as chamadas escritas na imagem — e o que o toque abre (o produto ou a categoria, pelo nome). A `descricao` do banner
 * é o pedido feito à IA que criou a imagem: nunca vai ao cliente.
 */
export function vitrineDoCardapio(menu: any): VitrineDaLoja {
  const produtos: any[] = Array.isArray(menu?.produtos) ? menu.produtos : [];
  const categorias: any[] = Array.isArray(menu?.categorias) ? menu.categorias : [];
  const nomeDoProduto = new Map(produtos.map((p) => [String(p.id), String(p.nome ?? '')]));
  const nomeDaCategoria = new Map(categorias.map((c) => [String(c.id), String(c.nome ?? '')]));
  const produtosEmPromocao = produtos
    .filter((p) => p?.precoDe != null && Number(p.precoDe) > Number(p.precoVenda) && !p.esgotado)
    .slice(0, 10)
    .map((p) => ({ nome: String(p.nome), preco: reais(Number(p.precoVenda)) ?? '', precoAntes: reais(Number(p.precoDe)) ?? '' }));
  const abreDoLink = (link: unknown): string | undefined => {
    const m = /^(item|category):(.+)$/.exec(String(link ?? ''));
    if (!m) return undefined;
    const nome = m[1] === 'item' ? nomeDoProduto.get(m[2]) : nomeDaCategoria.get(m[2]);
    return nome ? (m[1] === 'item' ? `o produto ${nome}` : `a categoria ${nome}`) : undefined;
  };
  const banners = (Array.isArray(menu?.banners) ? menu.banners : [])
    .map((b: any) => {
      const textos = [b?.textoTitulo, b?.textoChamada, b?.titulo].map((t) => String(t ?? '').trim()).filter(Boolean);
      const chamada = [...new Set(textos)].join(' · ').slice(0, 160);
      const abre = abreDoLink(b?.link);
      return chamada ? { chamada, ...(abre ? { abre } : {}) } : null;
    })
    .filter(Boolean)
    .slice(0, 5) as VitrineDaLoja['banners'];
  return { produtosEmPromocao, banners };
}

export function promocoesParaOCliente(
  cupons: { codigo: string; tipo: string; valor: number; tetoDesconto?: number | null; minimo?: number | null }[],
  fidelidade: { ativa: boolean; planos: { nome: string; pontosMeta?: number | null; recompensa?: string | null; produtosDoPremio?: string[] }[] },
  vitrine: VitrineDaLoja = { produtosEmPromocao: [], banners: [] },
) {
  const desconto = (c: (typeof cupons)[number]) =>
    c.tipo === 'fretegratis'
      ? 'frete grátis'
      : c.tipo === 'percentual'
        ? `${Number(c.valor)}% de desconto${c.tetoDesconto ? ` (até ${reais(c.tetoDesconto)})` : ''}`
        : `${reais(c.valor)} de desconto`;
  // A condição de cada um, escrita (a 5ª rodada da avaliação, 03/12/2026 — A7: "esse cupom vale pra qualquer pedido?" virou
  // "não tenho essa informação, posso chamar a equipe"). A lista já vem conferida para ESTE cliente (`cuponsDisponiveis`: só novos,
  // dias sem comprar, limite por cliente): o que sobra é o pedido mínimo.
  const lista = cupons.slice(0, 10).map((c) => ({
    codigo: c.codigo,
    desconto: desconto(c),
    ...(c.minimo ? { pedidoMinimo: reais(c.minimo) } : {}),
    condicao: c.minimo ? `vale para este cliente em pedido a partir de ${reais(c.minimo)}` : 'vale para este cliente em qualquer pedido, sem pedido mínimo',
  }));
  const planos = fidelidade.ativa
    ? fidelidade.planos.slice(0, 5).map((p) => ({
        nome: p.nome,
        ...(p.pontosMeta ? { pontosMeta: p.pontosMeta } : {}),
        ...(p.recompensa ? { recompensa: p.recompensa } : {}),
        // Entre quais produtos o cliente escolhe o prêmio (ERR-1977): "1 trio à sua escolha" sem dizer quais não respondia.
        ...(p.produtosDoPremio?.length ? { escolhaEntre: p.produtosDoPremio } : {}),
      }))
    : [];
  const { produtosEmPromocao, banners } = vitrine;
  const temAlgo = lista.length || planos.length || produtosEmPromocao.length || banners.length;
  return {
    cupons: lista,
    ...(produtosEmPromocao.length ? { produtosEmPromocao } : {}),
    ...(banners.length ? { banners } : {}),
    fidelidade: planos,
    comoResponder: temAlgo
      ? 'Liste o que veio: os produtos em promoção com o preço de agora e o de antes, as chamadas dos banners (e o que cada um abre), os cupons com o código e o pedido mínimo quando houver, e os planos da fidelidade. O prêmio de cada plano se diz como veio em recompensa ("1 trio à sua escolha, por nossa conta"), nunca virado em um valor em reais; com escolhaEntre, o cliente escolhe um deles: cite dois ou três. O cupom se usa no fechamento do pedido (no cardápio ou aqui pela conversa). Os cupons da lista já foram conferidos para este cliente: "vale para qualquer pedido?" se responde pela condicao de cada um — nunca chame a equipe para confirmar um cupom. Não invente outro desconto.'
      : 'Não há promoção nem cupom para este cliente agora: diga isso com gentileza, sem prometer.',
  };
}

/** A localização que o cliente mandou pelo WhatsApp ("[localização] -22.9,-43.2" ou "-22.9,-43.2"), ou null. */
export function pontoDaLocalizacao(v: unknown): { lat: number; lng: number } | null {
  const m = String(v ?? '').match(/(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  return { lat, lng };
}

/**
 * "ENTREGA NO MEU ENDEREÇO? QUANTO FICA?" FORA DO PEDIDO (item 4 do plano das leituras do Mister para o atendente — o "pode"
 * do dono, 27/11/2026). Na loja que cobra por DISTÂNCIA ou por ÁREA DESENHADA no mapa, o robô só tinha as faixas e mandava o
 * link; agora o endereço (rua e número) ou a localização que o cliente mandou passa pela MESMA conta do cardápio e do
 * `definir_entrega` (`CardapioService.taxaDeEntrega`), sem montar pedido. Nunca devolve coordenadas nem o desenho das áreas.
 */
export function taxaDoEndereco(
  menu: any,
  t: {
    taxaCheia: number;
    alemDaUltimaFaixa: boolean;
    semLocalizacao: boolean;
    km: number | null;
    area?: { tempoMin?: number | null; tempoMax?: number | null; pedidoMinimo?: number | null; freteGratisAcima?: number | null } | null;
    peloBairro?: { nome: string } | null;
    // Quanto do bairro dito as áreas cobrem (22/12/2026, `coberturaDoBairro`): `parte` e `varias` mudam a frase.
    coberturaDoBairro?: 'inteiro' | 'varias' | 'parte' | 'fora' | null;
  },
  // O bairro que o cliente disse (ERR-1873): sem ele e sem a rua no mapa, a resposta pede o bairro junto da localização.
  bairroDito?: string | null,
  // `soOBairro`: a pergunta veio só com o bairro ("entregam no bairro X?"), sem a rua — a conta foi a da área do bairro.
  opcoes: { soOBairro?: boolean } = {},
) {
  const modo = menu?.loja?.areaModo === 'raio' ? 'distancia' : 'mapa';
  if (t.semLocalizacao) {
    // O bairro cortado pelas áreas (22/12/2026 — o dono: "tem bairro que entrega porém está cortado ao meio, o que define
    // isso são os desenhos das áreas") e o bairro com taxas diferentes por rua: a frase diz isso, sem nunca "não entregamos".
    const sobreOBairro = bairroDito ? fraseDaCoberturaDoBairro(t.coberturaDoBairro, bairroDito) : null;
    return {
      modo,
      encontrado: false,
      precisa: opcoes.soOBairro ? ['endereco', 'localizacao'] : bairroDito ? 'localizacao' : ['bairro', 'localizacao'],
      ...(t.coberturaDoBairro === 'parte' || t.coberturaDoBairro === 'varias' ? { coberturaDoBairro: t.coberturaDoBairro } : {}),
      comoResponder: opcoes.soOBairro
        ? sobreOBairro
          ? `${sobreOBairro} Diga isso ao cliente e peça a rua e o número (com o bairro) para conferir, ou a localização. ${PEDIR_LOCALIZACAO_PELO_BOTAO} Nunca diga que entregamos no bairro todo, nem que não entregamos.`
          : `Pelo bairro "${bairroDito}" não dá para confirmar a área. Peça a rua e o número (com o bairro) para conferir, ou a localização. ${PEDIR_LOCALIZACAO_PELO_BOTAO} Nunca diga que não entregamos só pelo bairro.`
        : bairroDito
          ? `Não achei essa rua no mapa, e ${sobreOBairro ? sobreOBairro.charAt(0).toLowerCase() + sobreOBairro.slice(1) : `pelo bairro "${bairroDito}" não dá para confirmar a área.`} ${PEDIR_LOCALIZACAO_PELO_BOTAO} Nunca diga que não entregamos: se o cliente não conseguir mandar a localização, chame a equipe.`
          : `Não achei essa rua no mapa. Pergunte o bairro (com ele a área se confere) e peça a localização. ${PEDIR_LOCALIZACAO_PELO_BOTAO}`,
    };
  }
  if (t.alemDaUltimaFaixa) return { modo, encontrado: true, atende: false, mensagem: 'Infelizmente nosso delivery não cobre a região.' };
  const area = t.area ?? null;
  const tempo =
    area?.tempoMin != null
      ? area.tempoMax != null && area.tempoMax > area.tempoMin
        ? `${area.tempoMin} a ${area.tempoMax} min`
        : `${area.tempoMin} min`
      : null;
  return {
    modo,
    encontrado: true,
    atende: true,
    taxa: reais(t.taxaCheia),
    ...(t.km != null ? { distanciaKm: Math.round(t.km * 10) / 10 } : {}),
    ...(tempo ? { tempo } : {}),
    ...(area?.pedidoMinimo ? { pedidoMinimo: reais(area.pedidoMinimo) } : {}),
    freteGratisAcima: reais(area?.freteGratisAcima ?? menu?.loja?.freteGratisAcima),
    // A rua não está no mapa e a área saiu do bairro (ERR-1873): atende, mas o pedido vai pedir o ponto de referência.
    ...(t.peloBairro
      ? {
          pelaAreaDoBairro: t.peloBairro.nome,
          comoResponder: opcoes.soOBairro
            ? 'O bairro está na nossa área de entrega (a taxa é a do bairro; com a rua e o número ela se confirma). Para o pedido, peça a rua, o número e um ponto de referência.'
            : 'Atendemos pelo bairro (a rua não aparece no mapa). No pedido, o ponto de referência é obrigatório.',
        }
      : {}),
  };
}

/**
 * A frase do bairro que as áreas não cobrem inteiro (22/12/2026): `parte` — a área pega só uma parte do bairro; `varias` —
 * o bairro todo está na área, mas a taxa muda conforme a rua. Outro caso → null (a frase de sempre). A mesma frase na
 * pergunta "entregam no bairro X?" e na recusa do `definir_entrega` (`recusaDaLocalizacao`).
 */
export function fraseDaCoberturaDoBairro(cobertura: unknown, bairro: string): string | null {
  if (cobertura === 'parte') return `A nossa área de entrega pega só uma parte do bairro "${bairro}": pelo bairro não dá para confirmar.`;
  if (cobertura === 'varias') return `O bairro "${bairro}" está na nossa área de entrega, mas a taxa muda conforme a rua.`;
  return null;
}

/** Como pedir a localização (a mesma frase do `definir_entrega` — robo-pedido.service.ts). */
export const PEDIR_LOCALIZACAO_PELO_BOTAO =
  'Peça a localização pelo botão: escreva, como ÚLTIMA linha da resposta, exatamente LOCAL: pedir (o sistema troca a linha pelo botão "Enviar localização"; nunca explique a linha). Diga para tocar no botão e escolher "Enviar localização atual" — a "localização em tempo real" não chega até nós.';

export function taxaDoBairro(menu: any, bairro: string, tem: { localizacao?: boolean; rua?: boolean } = {}) {
  const bairros: any[] = Array.isArray(menu?.bairros) ? menu.bairros : [];
  const modo = menu?.loja?.areaModo === 'raio' ? 'distancia' : menu?.loja?.areaModo === 'mapa' ? 'mapa' : 'bairro';
  if (modo === 'distancia') {
    return { modo, encontrado: false, faixas: faixasDeEntrega(menu?.loja?.raios), comoFunciona: COMO_FUNCIONA_A_DISTANCIA };
  }
  if (modo === 'mapa') return { modo, encontrado: false, ...taxasDasAreas(menu?.areas) };
  const q = normalizar(bairro);
  if (!q)
    return {
      modo,
      encontrado: false,
      // A localização (ou só a rua) numa loja que cobra por bairro: três clientes a mandaram em 25/12/2026 e ouviram "não consegui
      // confirmar". O ponto não diz a taxa da lista; o bairro, sim — e é só perguntar.
      ...(tem.localizacao || tem.rua
        ? {
            precisa: 'bairro',
            comoResponder: `A taxa desta loja é por bairro. ${tem.localizacao ? 'Agradeça a localização e pergunte' : 'Pergunte'} só em que bairro fica: com ele, consulte de novo e a taxa sai na hora. A localização ajuda o entregador no pedido.`,
          }
        : {}),
      bairros: bairros.slice(0, 60).map(bairroDaListaDoRobo),
    };
  const exato = bairros.find((b) => normalizar(b.nome) === q) ?? bairros.find((b) => normalizar(nomeDoBairroLimpo(b.nome)) === q);
  if (exato && bairroSoEmParte(exato.nome)) {
    const b = bairroDaListaDoRobo(exato);
    const comTaxa = Number(exato.taxa) > 0;
    return {
      modo,
      encontrado: true,
      bairro: b.nome,
      soEmParte: true,
      taxa: b.taxa,
      comoResponder: comTaxa
        ? `A loja entrega só em parte do bairro ${b.nome}, com a taxa de ${b.taxa}. Diga as duas coisas e peça só a rua e o número: quem confere se o endereço está na parte atendida é a equipe. Nunca pergunte ao cliente se ele fica dentro ou fora da área (ele não tem como saber) nem diga que a mensagem dele está confusa.`
        : `A loja entrega só em parte do bairro ${b.nome}, e a taxa é a equipe que confirma. Diga isso, peça a rua e o número e chame a equipe (chamar_atendente) com o endereço. Nunca pergunte ao cliente se ele fica dentro ou fora da área (ele não tem como saber).`,
    };
  }
  if (exato) return { modo, encontrado: true, bairro: exato.nome, taxa: reais(exato.taxa) };
  const parecidos = bairros
    .filter((b) => {
      const n = normalizar(b.nome);
      return n.includes(q) || q.includes(n);
    })
    .slice(0, 5)
    .map(bairroDaListaDoRobo);
  if (parecidos.length || !bairros.length) return { modo, encontrado: false, parecidos };
  // Nada parecido na lista: a resposta diz o que fazer. Sem isso, o atendente seguia montando o pedido e a recusa só vinha no endereço (B9).
  return {
    modo,
    encontrado: false,
    parecidos,
    bairrosAtendidos: [...new Set(bairros.map((b) => nomeDoBairroLimpo(b.nome)))].slice(0, 80),
    comoResponder:
      'Esse nome não está na lista de bairros da loja. Se for ladeira, morro, comunidade, rua ou um lugar conhecido, pergunte uma vez em que bairro fica. Se for mesmo um bairro fora da lista, diga já "Infelizmente nosso delivery não cobre a região" e ofereça retirar na loja ou outro endereço, antes de continuar o pedido.',
  };
}

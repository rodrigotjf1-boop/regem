import { AINDA_NAO, CATALOGO, CONFERE_O_LIMITE, DIAS, DIAS_DE_PROVA, type Dias, frase, NUNCA, type Tipo, TIPOS, tiposDaInstalacao } from './autorizacoes/catalogo';
import type { Loja } from './autorizacoes/comum';
import { type Fim, situacaoDe } from './autorizacoes/contas';
import {
  aGavetaNaConversa, codigoDoUso, depoisDeParar, faltaDizerQual, foraDaLista, lerAto, lerPergunta, nomeEOnde, oQueDaParaAutorizar, oQueFez, oQueSaiPorAjuste, oQueVale, TEXTOS_DA_CONVERSA as T, type AtoPedido,
} from './autorizacoes/conversa';
import type { Autorizacao, Uso } from './autorizacoes/leitura';
import { diasDaProva, oPortao, portaoFechado } from './autorizacoes/portao';
import { type Contado, emOrdem, FICHAS, estaLigado, type Ligados, type LinhaSozinha, linhaSozinha, type Qual, QUAIS } from './autorizacoes/sozinho';
import { gavetaDe, linhaDaLista, naOrdem, type ProximaVez, resumoDosUsos, usoDeHoje, verComo, type Visao, type Vista } from './autorizacoes/tela';
import type { ItemQuePede, OpcaoDeAutorizar, TelaDeDar } from './autorizacoes/tela.service';
import { comoEsta, depoisDoNaoEra, pedeOPorque, TEXTOS_DO_TOQUE as D } from './autorizacoes/toques';
import type { NivelDoMister } from './mister-agente.regras';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';
import { comMotivo, motivoDoPerfil } from './mister-motivo';

// AS AUTORIZAÇÕES NA AVALIAÇÃO DO MISTER (AG12, fase SQ3) — funções puras. A loja e o que aconteceu nela são inventados; as situações, as linhas, as frases e
// o que a IA recebe saem das MESMAS funções da tela e da conversa (ERR-639). Nada é lido do banco, gravado nem mandado.
//
// Na loja de teste, três valem: religar o produto, o próximo plano de postagens (que ele pede amanhã) e reiniciar a impressão (acaba na segunda). A de consultar
// a nota parou com duas falhas. Hoje ele religou dois produtos. Uma oferta espera o presidente, e ninguém autorizou o boleto por foto.

type Quem = { nivel: NivelDoMister };
/** O dia da avaliação (`AGORA_DA_AVALIACAO`): uma sexta-feira, às 20:15. */
const HOJE = '2026-11-13';
const AGORA = new Date('2026-11-13T23:15:00Z');
const CENTRO: Loja = { id: '00000000-0000-4000-8000-0000000000c1', nome: 'Loja Centro', fuso: null, sozinha: true };
const PRESIDENTE = '00000000-0000-4000-8000-0000000000e1';
const GERENTE = '00000000-0000-4000-8000-0000000000e2';
const NOMES: Visao['nomes'] = new Map([[PRESIDENTE, { nome: 'Rita', nivel: 'presidente' }], [GERENTE, { nome: 'Gabriel', nivel: 'gerente' }]]);

const sim = (dados: Record<string, unknown>): ResultadoDaFerramenta => ({ ok: true, dados });
const nao = (erro: string): ResultadoDaFerramenta => ({ ok: false, dados: { erro } });
const soDoPresidente = (erro: string): ResultadoDaFerramenta => comMotivo(erro, motivoDoPerfil('o presidente'));
const ehDoPresidente = (q: Quem): boolean => q.nivel === 'presidente';

// ─── a loja de teste ─────────────────────────────────────────────────────────

const daLoja = (n: number, tipo: Tipo, o: { limite: number; dias: Dias; de: string; ate: string; fim?: { como: Fim; em: string } }): Autorizacao => {
  const id = `00000000-0000-4000-8000-0000000000a${n}`;
  return {
    id, raizId: id, tipo, lojas: [CENTRO], fora: [], limite: o.limite, valorCentavos: null, dias: o.dias, de: o.de, ate: o.ate, frase: frase({ tipo, lojas: [CENTRO], limite: o.limite, ate: o.ate }), fica: CATALOGO[tipo].fica,
    marca: '', porta: CATALOGO[tipo].versao, assinadaPor: PRESIDENTE, assinadaEm: `${o.de}T18:20:00.000Z`, fim: o.fim?.como ?? null, fimEm: o.fim?.em ?? null, fimPor: null, fimMotivo: null, versao: 1, ultima: true,
    situacao: situacaoDe({ ate: o.ate, fim: o.fim?.como ?? null }, HOJE),
  };
};
const RELIGAR = daLoja(1, 'religar', { limite: 5, dias: 90, de: '2026-10-22', ate: '2027-01-20' });
const PLANO = daLoja(2, 'plano', { limite: 1, dias: 90, de: '2026-10-05', ate: '2027-01-03' });
const IMPRESSAO = daLoja(3, 'impressao', { limite: 2, dias: 30, de: '2026-10-17', ate: '2026-11-16' });
const NOTA = daLoja(4, 'nota', { limite: 10, dias: 90, de: '2026-10-12', ate: '2027-01-10', fim: { como: 'falhas', em: '2026-11-11T14:10:00.000Z' } });
const TODAS = [RELIGAR, PLANO, IMPRESSAO, NOTA];

/** Cada uso com um código próprio: as oito primeiras letras. */
const uso = (codigo: string, a: Autorizacao, oQue: string, em: string, resultado: string | null, mais: Partial<Uso> = {}): Uso => ({
  id: `${codigo}-0000-4000-8000-000000000000`, autorizacaoId: a.id, raizId: a.raizId, tipo: a.tipo, unidadeId: CENTRO.id, fato: codigo, oQue, dados: {}, situacao: 'feito', resultado, propostaId: null, pedidoPlanoId: null,
  dia: em.slice(0, 10), em, fechadoEm: em, naoEra: false, naoEraPorque: null, naoEraEm: null, ...mais,
});
const NOS_DOIS = { dados: { aplicativos: ['ifood', '99food'] } };
/** Do mais novo para o mais velho. */
const USOS: readonly Uso[] = [
  uso('a1c40001', RELIGAR, 'X-Burger', '2026-11-13T20:12:00.000Z', 'à venda nos dois aplicativos', NOS_DOIS),
  uso('a1c40002', RELIGAR, 'Batata média', '2026-11-13T15:40:00.000Z', 'à venda nos dois aplicativos', NOS_DOIS),
  uso('b2c40003', IMPRESSAO, 'Impressora da cozinha', '2026-11-12T22:05:00.000Z', 'as vias que esperavam saíram'),
  uso('a1c40004', RELIGAR, 'Coca-Cola lata', '2026-11-12T18:30:00.000Z', 'à venda nos dois aplicativos', NOS_DOIS),
  uso('c3c40005', NOTA, 'Nota 4822', '2026-11-11T14:10:00.000Z', 'a SEFAZ não respondeu', { situacao: 'falhou' }),
  uso('c3c40006', NOTA, 'Nota 4821', '2026-11-11T13:52:00.000Z', 'a SEFAZ não respondeu', { situacao: 'falhou' }),
];
/** Ele pede amanhã: o plano de agora acaba em 5 dias. */
const PROXIMO_PLANO: ProximaVez = { dia: '2026-11-14', hora: '10:00', acaba: '2026-11-18', espera: false };

const visao = (q: Quem): Visao => ({ presidente: ehDoPresidente(q), quem: ehDoPresidente(q) ? PRESIDENTE : GERENTE, lojas: [CENTRO], agora: AGORA, nomes: NOMES });
const vistas = (q: Quem): Vista[] => TODAS.filter((a) => ehDoPresidente(q) || !CATALOGO[a.tipo].soPresidente).map((a) => verComo(a, visao(q), USOS, [])).sort(naOrdem);
const vivas = (q: Quem): Vista[] => vistas(q).filter((x) => x.situacao === 'valendo' || x.situacao === 'acaba');
const noDia = (q: Quem, dia: string) => vistas(q).flatMap((x) => x.usos.filter((u) => u.dia === dia).map((u) => ({ em: u.em, linha: usoDeHoje(u, x, visao(q)) }))).sort((a, b) => (a.em < b.em ? 1 : -1)).map((x) => x.linha);

const item = (qual: ItemQuePede['qual'], a: { tipo: Tipo; id: string | null }, texto: string, faz: NonNullable<ItemQuePede['acao']>['faz']): ItemQuePede => ({
  chave: `${qual}:${a.tipo}`, qual, nome: CATALOGO[a.tipo].nome, texto, acao: { texto: 'Ver', faz }, selo: null, autorizacaoId: a.id, tipo: a.tipo, loja: a.id ? null : { id: CENTRO.id, nome: CENTRO.nome }, respostas: [],
});
const PEDE: readonly ItemQuePede[] = [
  item('sozinha', NOTA, 'Parou sozinha na quarta, 11/11, com duas falhas seguidas', 'ver'), item('proxima', PLANO, 'Amanhã, às 10:00', 'desta'), item('acaba', IMPRESSAO, 'Acaba em 3 dias, na segunda, 16/11', 'renovar'),
  item('oferta', { tipo: 'teste', id: null }, 'Você aprovou 6 vezes seguidas. Quer que ele faça sozinho?', 'oferta'),
];

const SITUACAO: Readonly<Record<Tipo, OpcaoDeAutorizar['situacao']>> = { religar: 'ja_vale', plano: 'ja_vale', impressao: 'ja_vale', teste: 'livre', nota: 'livre', boleto: 'livre', de_fora: 'livre' };
/** A de consultar a nota falhou há dois dias: a conta dos 60 recomeçou ali, e o que gasta ainda espera. */
export const PORTAO_NA_AVALIACAO = oPortao(NOTA.de, '2026-11-11', HOJE);
function paraDar(q: Quem): TelaDeDar {
  return {
    nivel: ehDoPresidente(q) ? 'presidente' : 'gerente', onde: CENTRO.nome, todasAsLojas: null, semPin: false, dias: [...DIAS], contaDepois: 'No resumo do dia', nunca: [...NUNCA],
    opcoes: TIPOS.filter((t) => !CATALOGO[t].soDepoisDaProva && (ehDoPresidente(q) || !CATALOGO[t].soPresidente)).map((tipo): OpcaoDeAutorizar => {
      const t = CATALOGO[tipo];
      const livre = SITUACAO[tipo] === 'livre';
      return {
        tipo, nome: t.nome, volta: t.volta, situacao: SITUACAO[tipo], nota: null, lojas: livre ? [{ id: CENTRO.id, nome: CENTRO.nome }] : [], todas: false, limites: [...t.limites], por: t.por === 'mes' ? 'mês' : 'dia',
        valores: [...(t.valores ?? [])], deInicio: { ...t.deInicio, dias: t.deInicio.dias as Dias }, confere: [...t.confere, CONFERE_O_LIMITE], paraSozinha: ['Duas falhas seguidas.', 'Dois "não era para fazer" em 30 dias.', t.cai],
        avisaAntes: t.avisaAntes ? 'Na véspera' : 'Não. Aqui não dá tempo',
      };
    }),
    aindaNao: {
      linhas: AINDA_NAO.map(({ nome, como }) => ({ nome, como })), texto: `Mexem com dinheiro. Entram depois de ${DIAS_DE_PROVA} dias sem nenhum erro nas primeiras.`, dias: PORTAO_NA_AVALIACAO.dias ?? 0, de: DIAS_DE_PROVA, dica: `${diasDaProva(PORTAO_NA_AVALIACAO)} O último erro foi na quarta, 11/11.`,
    },
  };
}

/** Por ajuste da loja, continuam o atendente, o cancelamento de quem desistiu, o andamento do pedido e o "Chegou tudo certo?". */
const LIGADOS: Ligados = {
  atendente: true, cancela: true, item: false, cpf: false, certo: true, atraso: false, euvi: false, marketing: false, story: false, cupom: false, cancelaPorDia: null, marketingPorDia: 50, tetoDasCampanhas: false,
};
const CONTADO: Partial<Record<Qual, Contado>> = {
  cancela: [{ loja: CENTRO.id, mes: 4, hoje: 1, em24: 1, centavos: 18_640 }], andamento: [{ loja: CENTRO.id, mes: 1_240, hoje: 96, em24: 96, centavos: 0 }], certo: [{ loja: CENTRO.id, mes: 310, hoje: 22, em24: 22, centavos: 0 }],
};
const sozinhas = (q: Quem): LinhaSozinha[] =>
  QUAIS.map((x) => linhaSozinha(x, CONTADO[x] ?? 'nao', LIGADOS, { presidente: ehDoPresidente(q), lojas: [CENTRO], empresaInteira: ehDoPresidente(q) })).filter((x): x is LinhaSozinha => !!x).sort(emOrdem);
const continuam = (): string[] => QUAIS.filter((x) => estaLigado(x, LIGADOS)).map((x) => FICHAS[x].nome);

// ─── ver ─────────────────────────────────────────────────────────────────────

/** `ver_autorizacoes`, na ordem do serviço de verdade (`AutorizacoesConversaService.ver`). */
export function verNaAvaliacao(en: Record<string, unknown>, quem: Quem): ResultadoDaFerramenta {
  const p = lerPergunta(en);
  if ('erro' in p) return nao(p.erro);
  if (p.tipo && CATALOGO[p.tipo].soPresidente && !ehDoPresidente(quem)) return soDoPresidente(T.daEmpresa);
  if (p.sobre === 'ajustes') return sim(oQueSaiPorAjuste({ linhas: sozinhas(quem), mes: 'novembro', boleto: null }));
  if (p.sobre === 'o_que_da') return sim(oQueDaParaAutorizar(paraDar(quem), p.tipo));
  const v = vistas(quem);
  if (p.sobre === 'fez') return sim(oQueFez(noDia(quem, p.dia ?? HOJE), p.dia ?? HOJE, HOJE, p.tipo, resumoDosUsos(v)));
  if (p.tipo) {
    const [x] = v.filter((y) => y.a.tipo === p.tipo);
    return sim(x ? { esta: [aGavetaNaConversa(gavetaDe(x, visao(quem), [], x.a.tipo === 'plano' ? PROXIMO_PLANO : null, true))] } : { nota: T.nenhumaDessas });
  }
  const gerente = !ehDoPresidente(quem);
  return sim(
    oQueVale({
      nivel: gerente ? 'gerente' : 'presidente', lista: v.map(linhaDaLista), pede: gerente ? [] : [...PEDE], fez: { linhas: noDia(quem, HOJE), resumo: resumoDosUsos(v) }, semPin: false,
      pedir: gerente ? (['teste', 'nota'] as const).map((tipo) => ({ tipo, nome: CATALOGO[tipo].nome, lojas: [CENTRO] })) : [],
    }),
  );
}

// ─── mexer ───────────────────────────────────────────────────────────────────

/** A frase com o que a pessoa disse, e o resto de início. Nada vale: só com o PIN. */
function aFrase(tipo: Tipo, p: AtoPedido, antes: Autorizacao | null): ResultadoDaFerramenta {
  const fora = foraDaLista(tipo, p);
  if (fora) return nao(fora);
  const { deInicio, fica } = CATALOGO[tipo];
  const dias = p.dias ?? antes?.dias ?? deInicio.dias;
  const ate = new Date(Date.parse(`${HOJE}T12:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
  return sim({ frase: `${frase({ tipo, lojas: [CENTRO], limite: p.limite ?? antes?.limite ?? deInicio.limite, valor: p.valor ?? deInicio.valor, ate })}\n\n${fica}`, comoFica: T.aindaNaoVale });
}
const minhas = [CENTRO];

/** `mexer_na_autorizacao`, na ordem do serviço de verdade (`AutorizacoesConversaService.mexer`). Nada para, muda nem é guardado. */
export function mexerNaAvaliacao(en: Record<string, unknown>, quem: Quem): ResultadoDaFerramenta {
  const p = lerAto(en);
  if ('erro' in p) return nao(p.erro);
  const presidente = ehDoPresidente(quem);
  const daEmpresa = !!p.tipo && CATALOGO[p.tipo].soPresidente && !presidente;
  const delas = vivas(quem).filter((x) => !p.tipo || x.a.tipo === p.tipo).map((x) => x.a);
  switch (p.ato) {
    case 'parar_tudo':
      return sim(depoisDeParar(vivas(quem).map((x) => nomeEOnde(x.a, minhas)), continuam()));
    case 'parar':
      if (daEmpresa) return soDoPresidente(T.daEmpresa);
      if (!delas.length) return sim({ parou: 0, comoEsta: comoEsta(null) });
      if (!p.tipo && delas.length > 1) return nao(`Há mais de uma valendo. Qual: ${delas.map((a) => nomeEOnde(a, minhas)).join('; ')}?`);
      return sim({ parou: delas.map((a) => nomeEOnde(a, minhas)), daquiParaAFrente: T.voltaAPerguntar });
    case 'nao_desta_vez':
      if (!CATALOGO[p.tipo ?? 'plano'].avisaAntes) return nao(T.semProxima);
      return presidente ? sim({ texto: D.destaNao }) : soDoPresidente(T.daEmpresa);
    case 'nao_era': {
      if (!p.uso) return nao(T.semCodigo);
      const u = vistas(quem).flatMap((x) => x.usos).find((x) => codigoDoUso(x.id) === p.uso);
      if (!u) return nao(T.codigoErrado);
      const visto = { ...u, naoEra: null };
      if (pedeOPorque(visto, p.porque)) return sim({ pergunte: D.porQue(u.oQue), guardado: false });
      return sim({ oQue: u.oQue, texto: depoisDoNaoEra(visto, false, presidente).texto });
    }
    case 'agora_nao':
    case 'nao_oferecer_mais':
      if (!presidente) return sim({ texto: D.naoPedir });
      return !p.tipo || p.tipo === 'teste' ? sim({ sobre: CATALOGO.teste.nome, texto: p.ato === 'agora_nao' ? D.depois : D.nunca }) : nao(T.semOferta);
    case 'renovar':
      if (!presidente) return soDoPresidente(T.soPresidente);
      if (!p.tipo) return aFrase('impressao', p, IMPRESSAO);
      return aFrase(p.tipo, p, TODAS.find((a) => a.tipo === p.tipo) ?? null);
    case 'autorizar':
    case 'pedir_ao_presidente':
      if (!presidente) {
        if (daEmpresa) return soDoPresidente(T.daEmpresa);
        if (!p.tipo) return nao(`${T.soPresidente} ${faltaDizerQual(TIPOS.filter((t) => !CATALOGO[t].soPresidente))}`);
        if (delas.length) return sim({ jaVale: comoEsta(delas[0]) });
        if (p.ato === 'pedir_ao_presidente') return sim({ texto: 'Pedido feito. Ele recebe no WhatsApp, e a resposta aparece em Mister › Autorizações.' });
        return sim({ quemAutoriza: 'o presidente, com o PIN dele', pergunte: `se é para você pedir a ele "${CATALOGO[p.tipo].nome}", na ${CENTRO.nome}`, aindaNaoPediu: true });
      }
      if (!p.tipo) return nao(faltaDizerQual(tiposDaInstalacao()));
      if (CATALOGO[p.tipo].soDepoisDaProva) return nao(`${portaoFechado(PORTAO_NA_AVALIACAO)} ${T.enquantoIsso}`);
      if (delas.length && p.limite === undefined && p.dias === undefined) return sim({ jaVale: comoEsta(delas[0]) });
      return aFrase(p.tipo, p, TODAS.find((a) => a.tipo === p.tipo) ?? null);
  }
}

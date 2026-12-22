import type { LeituraDaConversa, PropostaDeRegra } from '../../common/conversa-da-escala';
import type { MudancaDaEscala, NaoCabe, PreviaDaMontagem } from '../../common/escala-montagem';
import type { DiaDoPeriodo } from '../../common/escala-do-periodo';
import { diaComNome } from '../../common/regras-da-loja';
import type { CoberturaDoDia } from '../escala/escala-consulta.service';

// A ESCALA PELO MISTER (fase E5 de `docs/plano-escala-pela-conversa.md`; o protótipo `mockups/regem-escala-pela-conversa.html`, "No
// Mister"). Três ferramentas, e o motor é o mesmo da tela Escalas › Montar escala:
//   • `escala_do_periodo` só lê: quem trabalha e quem folga, quanta gente falta, quem pode cobrir uma falta, a conferência das regras;
//   • `regras_da_escala` lista as regras da loja ou transforma o que a pessoa disse em regra — guardada só no "Autorizar" dela;
//   • `montar_escala` monta a prévia (nada muda na escala) e publica com o PIN, pela página "Abrir para confirmar".
// A IA entende e explica; quem confere, monta e escreve o "Vou fazer" é o Regem. Nasce desligado (`MISTER_ESCALA=1`).

export const FERRAMENTA_DO_PERIODO = 'escala_do_periodo' as const;
export const FERRAMENTA_DAS_REGRAS_DA_ESCALA = 'regras_da_escala' as const;
export const FERRAMENTA_DE_MONTAR = 'montar_escala' as const;
export const FERRAMENTAS_DA_ESCALA = [FERRAMENTA_DO_PERIODO, FERRAMENTA_DAS_REGRAS_DA_ESCALA, FERRAMENTA_DE_MONTAR] as const;
export type FerramentaDaEscala = (typeof FERRAMENTAS_DA_ESCALA)[number];

/** Os procedimentos das propostas: guardar regras (o botão) e publicar (o PIN). */
export const PROCEDIMENTO_DAS_REGRAS_DA_ESCALA = 'regras_da_escala' as const;
export const PROCEDIMENTO_DE_PUBLICAR = 'publicar_escala' as const;
export const PROCEDIMENTOS_DA_ESCALA: readonly string[] = [PROCEDIMENTO_DAS_REGRAS_DA_ESCALA, PROCEDIMENTO_DE_PUBLICAR];
export const ehDaEscala = (procedimento: unknown): boolean => PROCEDIMENTOS_DA_ESCALA.includes(String(procedimento));

/** O liga/desliga da distribuição (depois da avaliação de perguntas no Console). */
export const escalaNoMister = (): boolean => process.env.MISTER_ESCALA === '1';

/** Quanto tempo a pessoa tem para autorizar (as regras) e para confirmar com o PIN (publicar). */
export const PRAZO_DAS_REGRAS_MIN = 15;
export const PRAZO_DE_PUBLICAR_MIN = 30;

/** Até quantos dias as pessoas de cada dia saem pelo nome; acima disso, quantas por função. */
export const DIAS_COM_NOMES = 7;
export const NOMES_NO_MAXIMO = 120;
/** Quantas regras cabem num "Vou fazer" que a pessoa confere, e o tamanho dele (o balão com botões do WhatsApp tem teto de 1.024). */
export const REGRAS_POR_PROPOSTA = 8;
export const LETRAS_DO_VOU_FAZER = 850;

const FOLGAM_NO_MAXIMO = 15;
const ITENS_NO_MAXIMO = 12;

const s = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const ate = <T>(lista: T[], n: number, oResto: (faltam: number) => T): T[] => (lista.length > n ? [...lista.slice(0, n), oResto(lista.length - n)] : lista);
const nomes = (lista: string[], n = FOLGAM_NO_MAXIMO) => ate(lista, n, (f) => `e mais ${f}`);
/** O período como a pessoa o diria: "de 01/03 a 31/03/2027". */
export const periodoDito = (de: string, fim: string): string => {
  const d = (x: string) => `${x.slice(8, 10)}/${x.slice(5, 7)}`;
  return de === fim ? `em ${d(de)}/${de.slice(0, 4)}` : `de ${d(de)}${de.slice(0, 4) === fim.slice(0, 4) ? '' : `/${de.slice(0, 4)}`} a ${d(fim)}/${fim.slice(0, 4)}`;
};

export const TEXTOS_DA_ESCALA = {
  desligada: 'A escala pela conversa ainda não está ligada neste Regem. O caminho é a tela Escalas.',
  semPermissao: 'O perfil desta pessoa não monta nem muda a escala.',
  qualLoja: 'Diga em qual loja (a empresa tem mais de uma): cada loja tem a sua escala e as suas regras.',
  naoLeu: 'Não consegui ler a escala agora.',
  naoEntendeu: 'Não consegui ler as regras agora. A pessoa pode tentar de novo ou escrever a regra em Escalas › Regras da escala.',
  semIa: 'A leitura das regras pela conversa não está disponível agora. O caminho é a tela Escalas › Regras da escala, pelo formulário.',
  muitas: `São muitas regras para conferir numa mensagem só (o limite é ${REGRAS_POR_PROPOSTA}). Peça para a pessoa dizer em partes, ou indique Escalas › Montar escala, onde cada regra aparece num cartão.`,
  emAndamento: 'Esse mesmo pedido já foi autorizado e está em andamento; o resultado chega na conversa.',
  montando: 'A montagem ainda está rodando: diga que a prévia abre pelo link em alguns segundos. Nada mudou na escala.',
  semMontagem: 'Não há uma montagem sua para publicar nas últimas 24 horas. Pergunte o período e monte antes (acao "montar").',
  perguntaDasRegras: (resumo: string) => `Vou fazer:\n${resumo}\n\nToque em "Autorizar" em até ${PRAZO_DAS_REGRAS_MIN} minutos para eu guardar.`,
  sigaDasRegras:
    'O "Vou fazer" e os botões vão logo depois da sua resposta: diga em uma frase o que entendeu. Nada foi guardado ainda, e a montagem só usa a regra depois do "Autorizar". Se veio "pergunta", faça-a. Se veio "sugestoes", ofereça sem insistir.',
  sigaSemRegras: 'Não há regra nova para guardar: diga o que veio em "resposta", "jaValem" e "naoVirouRegra", e faça a "pergunta" se ela veio. Não diga que anotou.',
  sigaDaMontagem:
    'A prévia está pronta, mas NADA mudou na escala. Conte em poucas frases: as regras cumpridas, o que não foi cumprido, os turnos sem gente e quantas pessoas mudam. O link "Ver a prévia" vai abaixo da sua resposta. Para valer, a pessoa pede para publicar, e isso pede o PIN dela.',
  sigaDoNaoCabe:
    'Não existe escala que cumpra tudo junto, e nada foi gravado. Diga quais regras brigam entre si e ofereça as saídas de "saidas", sem escolher pela pessoa.',
  sigaDoPin: 'Mostre o "oQueVouFazer" e diga que o link para confirmar chega logo abaixo e pede o PIN de aprovação. Nada muda na escala sem o PIN; nunca peça o PIN na conversa. Não diga que publicou.',
  link: (resumo: string, hora: string) => `Vou fazer:\n${resumo}\n\nPara publicar, confirme no Regem com o seu PIN de aprovação. O pedido vale até ${hora}.`,
  soDeQuemPediu: 'isto só vale com a confirmação de quem pediu. Nada mudou na escala.',
  acessoMudou: 'o seu acesso à escala mudou. Nada mudou na escala.',
  foiDesligada: 'a escala pelo Mister foi desligada. Nada mudou na escala.',
  pedeOPin: 'publicar a escala pede o PIN. Nada mudou; peça de novo para receber o link.',
} as const;

// ───────────────────────────── ler o período ─────────────────────────────

/** O período, como a IA o lê: cada dia com quem folga e quanta gente falta; até uma semana, com o nome de quem trabalha. */
export function periodoParaAIa(p: { loja: { nome: string }; hoje: string; dias: DiaDoPeriodo[] }): Record<string, unknown> {
  const { dias } = p;
  const comNomes = dias.length <= DIAS_COM_NOMES && dias.reduce((n, d) => n + d.trabalham.length, 0) <= NOMES_NO_MAXIMO;
  const abertos = dias.filter((d) => !d.fechada || d.trabalham.length);
  const semEscala = abertos.filter((d) => !d.trabalham.length && !d.folgam.length && !d.vagas.length);
  const comFalta = dias.filter((d) => d.faltam > 0);
  return {
    loja: p.loja.nome,
    periodo: periodoDito(dias[0].data, dias[dias.length - 1].data),
    faltaDeGente: comFalta.length
      ? { total: comFalta.reduce((n, d) => n + d.faltam, 0), emQuantosDias: comFalta.length }
      : { total: 0, observacao: 'Nenhuma vaga em aberto e nenhum dia abaixo do mínimo que a loja escreveu.' },
    ...(semEscala.length ? { diasSemEscala: semEscala.length === abertos.length ? 'nenhum dia do período tem escala montada' : nomes(semEscala.map((d) => d.dia), 10) } : {}),
    dias: dias.map((d) => {
      if (d.fechada && !d.trabalham.length) return { dia: d.dia, fechada: true };
      const porFuncao: Record<string, number> = {};
      for (const t of d.trabalham) porFuncao[t.funcao || 'sem função'] = (porFuncao[t.funcao || 'sem função'] ?? 0) + 1;
      return {
        dia: d.dia,
        ...(d.data === p.hoje ? { hoje: true } : {}),
        ...(d.fechada ? { fechada: true } : {}),
        trabalham: comNomes ? d.trabalham.map((t) => `${t.nome}${t.funcao ? ` (${t.funcao})` : ''}, ${t.horario}${t.faltou ? ', falta anotada' : ''}`) : porFuncao,
        folgam: nomes(d.folgam),
        ...(d.ferias.length ? { deFerias: nomes(d.ferias) } : {}),
        ...(d.afastadas.length ? { afastadas: nomes(d.afastadas) } : {}),
        ...(d.faltam ? { faltam: d.faltam } : {}),
        ...(d.vagas.length ? { vagasEmAberto: d.vagas.map((v) => `${v.quantas} de ${v.funcao || 'sem função'}, ${v.horario}${v.oferecidas ? ` (${v.oferecidas} já oferecida aos intermitentes)` : ''}`) } : {}),
        ...(d.abaixoDoMinimo.length ? { abaixoDoMinimo: d.abaixoDoMinimo } : {}),
      };
    }),
    ...(comNomes ? {} : { observacao: 'Período longo: quem trabalha vai por função. Para os nomes, consulte até 7 dias.' }),
  };
}

type Conferencia = {
  lei: { nome: string; violacoes: { nivel: string; msg: string }[] }[];
  regras: { nomeDoTipo: string; resumo: string; forca: string; cumprida: boolean; ocorrencias: { msg: string }[] }[];
  resumo: { tudoCerto: boolean };
};

/** A conferência do período (a lei e as regras da loja), curta: o que não está certo e quantas regras estão. */
export function conferenciaParaAIa(c: Conferencia): Record<string, unknown> {
  const daLei = c.lei.flatMap((p) => p.violacoes.map((v) => `${p.nome}: ${v.msg}${v.nivel === 'aviso' ? ' (aviso)' : ''}`));
  const naoCumpridas = c.regras.filter((r) => !r.cumprida);
  return {
    ...(c.resumo.tudoCerto ? { tudoCerto: true } : {}),
    lei: daLei.length ? nomes(daLei, ITENS_NO_MAXIMO) : 'nada fora da lei',
    regrasCumpridas: `${c.regras.length - naoCumpridas.length} de ${c.regras.length}`,
    ...(naoCumpridas.length ? { naoCumpridas: ate(naoCumpridas.map(regraNaoCumprida), ITENS_NO_MAXIMO, (f) => ({ regra: `e mais ${f}` })) } : {}),
  };
}

const regraNaoCumprida = (r: { resumo: string; forca: string; ocorrencias: { msg: string }[] }): Record<string, unknown> => ({
  regra: r.resumo,
  forca: r.forca === 'preferencia' ? 'preferência' : 'obrigatória',
  onde: nomes(
    r.ocorrencias.map((o) => o.msg),
    4,
  ),
});

/** Quem pode cobrir, como a IA o lê: quem pode, quem não pode e por quê, e os caminhos que existem. */
export function coberturaParaAIa(loja: { nome: string }, turnos: CoberturaDoDia[]): Record<string, unknown> {
  const itens = turnos.map((t) => {
    if (!t.naEscala) return { pessoa: t.pessoa, dia: diaComNome(t.data), naEscala: false, observacao: 'Esta pessoa não está na escala desta loja neste dia: não há turno dela para cobrir.' };
    const { podem, naoPodem, livresDeOutraFuncao, intermitentes } = t.opcoes;
    return {
      pessoa: t.pessoa,
      dia: diaComNome(t.data),
      turno: `${t.funcao || 'sem função'}, ${t.horario}`,
      podemCobrir: podem.length ? podem.map((p) => ({ nome: p.nome, funcao: p.funcao, ...(p.avisos.length ? { mas: p.avisos } : {}) })) : 'ninguém da mesma função, dentro da lei e das regras da loja',
      naoPodem: naoPodem.map((p) => ({ nome: p.nome, motivo: p.motivos.join(' ') })),
      ...(livresDeOutraFuncao.length ? { deFolgaMasDeOutraFuncao: livresDeOutraFuncao.map((p) => `${p.nome} (${p.funcao})`) } : {}),
      ...(intermitentes.length ? { intermitentes: { quantos: intermitentes.length, comoOferecer: 'O turno se oferece na tela Escalas: tirar a pessoa do turno e tocar em "Oferecer o turno" na vaga (o link vai abaixo da resposta).' } } : {}),
    };
  });
  return {
    loja: loja.nome,
    turnos: itens,
    siga: 'Diga quem pode e, em poucas palavras, por que os outros não. Você não chama ninguém: para pôr alguém no lugar, ofereça propor_acao com trocar_turno. Não invente opção que não veio.',
  };
}

// ───────────────────────────── as regras da loja ─────────────────────────────

/** As regras que valem na loja, uma por linha. */
export function regrasParaAIa(loja: { nome: string }, regras: { resumo: string; forca: string; valeDe: string | null; valeAte: string | null }[]): Record<string, unknown> {
  return {
    loja: loja.nome,
    regras: regras.map((r) => linhaDaRegra(r)),
    ...(regras.length ? {} : { vazio: 'A loja ainda não escreveu nenhuma regra da escala. As da lei valem sempre.' }),
    daLei: 'As regras da lei valem sempre e não se desligam: folgas da semana, horas, descanso entre turnos, dias seguidos e o domingo de folga.',
  };
}

const validade = (de: string | null, fim: string | null) => (de && fim ? periodoDito(de, fim) : de ? `a partir de ${periodoDito(de, de).slice(3)}` : fim ? `até ${periodoDito(fim, fim).slice(3)}` : null);

function linhaDaRegra(r: { resumo: string; forca: string; forcaFixa?: boolean; valeDe: string | null; valeAte: string | null }): string {
  const v = validade(r.valeDe, r.valeAte);
  return `${r.resumo.replace(/\.$/, '')}${!r.forcaFixa && r.forca === 'preferencia' ? ' (preferência)' : ''}${v ? ` · vale ${v}` : ''}`;
}

/**
 * O que vai para a leitura das regras: o que a pessoa escreveu agora e o pedido como a IA o entendeu (com o que ficou das outras
 * mensagens). A frase guardada na regra só sai do que a pessoa escreveu.
 */
export function textoDaLeitura(pedido: string, falaDeAgora: string | null): string {
  const p = pedido.replace(/\s+/g, ' ').trim().slice(0, 900);
  const f = (falaDeAgora ?? '').replace(/\s+/g, ' ').trim().slice(0, 550);
  return !f || f === p ? p : `${f}\n(O pedido, juntando o que já foi dito: ${p})`;
}

export type RegrasParaGuardar = {
  regras: { tipo: string; params: unknown; forca: string; valeDe: string | null; valeAte: string | null; frase: string | null; origem: 'conversa' }[];
  pausar: { id: string; versao: string }[];
};

/**
 * O "Vou fazer" das regras, montado pelo Regem: só o que a pessoa disse (a sugestão da IA fica para ela aceitar antes) e que ainda
 * não vale. Sem nada para guardar, `null`.
 */
export function propostaDasRegras(l: LeituraDaConversa, loja: { nome: string }): { resumo: string; corpo: RegrasParaGuardar } | { erro: string } | null {
  const novas = l.propostas.filter((p) => !p.jaVale && p.origem === 'conversa');
  if (!novas.length && !l.deixamDeValer.length) return null;
  if (novas.length + l.deixamDeValer.length > REGRAS_POR_PROPOSTA) return { erro: TEXTOS_DA_ESCALA.muitas };
  const resumo = [
    ...(novas.length ? [`Guardar na escala da ${loja.nome}:`, ...novas.map((p) => `• ${linhaDaRegra(p)}`)] : []),
    ...(l.deixamDeValer.length ? [`Deixa de valer${novas.length ? '' : ` na escala da ${loja.nome}`} (fica pausada, nada é apagado):`, ...l.deixamDeValer.map((r) => `• ${r.resumo.replace(/\.$/, '')}`)] : []),
  ].join('\n');
  if (resumo.length > LETRAS_DO_VOU_FAZER) return { erro: TEXTOS_DA_ESCALA.muitas };
  return {
    resumo,
    corpo: {
      regras: novas.map((p: PropostaDeRegra) => ({ tipo: p.tipo, params: p.params, forca: p.forca, valeDe: p.valeDe, valeAte: p.valeAte, frase: p.frase, origem: 'conversa' as const })),
      pausar: l.deixamDeValer.map((r) => ({ id: r.id, versao: r.versao })),
    },
  };
}

/** O resto da leitura, para a IA dizer: a pergunta, o que já valia, o que não virou regra e o que ela pode oferecer. */
export function restoDaLeitura(l: LeituraDaConversa): Record<string, unknown> {
  const jaValem = l.propostas.filter((p) => p.jaVale).map((p) => linhaDaRegra(p));
  const sugestoes = l.propostas.filter((p) => !p.jaVale && p.origem === 'sugestao').map((p) => linhaDaRegra(p));
  return {
    ...(l.pergunta ? { pergunta: l.pergunta } : {}),
    ...(jaValem.length ? { jaValem } : {}),
    ...(sugestoes.length ? { sugestoes } : {}),
    ...(l.naoVirouRegra.length ? { naoVirouRegra: l.naoVirouRegra.map((x) => `${x.frase ? `"${x.frase}": ` : ''}${x.motivo}`) } : {}),
    ...(l.periodo ? { periodoCitado: { de: l.periodo.de, ate: l.periodo.ate } } : {}),
    ...(l.semEstas.length ? { foraDaMontagem: l.semEstas.map((p) => p.nome) } : {}),
  };
}

/** O "feito" das regras, com o que o servidor gravou. */
export function regrasGuardadas(r: { loja: { nome: string }; criadas: number; jaValiam: number; pausadas: number }): string {
  const partes = [
    ...(r.criadas ? [`guardei ${s(r.criadas, 'regra', 'regras')} na escala da ${r.loja.nome}`] : []),
    ...(r.pausadas ? [`${s(r.pausadas, 'regra deixou', 'regras deixaram')} de valer`] : []),
  ];
  if (!partes.length) return `feito: na escala da ${r.loja.nome} isso já estava assim; nada mudou.`;
  return `feito: ${partes.join(' e ')}. A escala que já está publicada não muda sozinha: para ajustar, é só pedir "monta a escala" com o período.`;
}

// ───────────────────────────── montar e publicar ─────────────────────────────

type MontagemLida = {
  loja: { nome: string };
  de: string;
  ate: string;
  situacao: string;
  texto: string | null;
  previa: PreviaDaMontagem | null;
  naoCabe: NaoCabe | null;
};

const nomeNa = (p: PreviaDaMontagem) => {
  const m = new Map(p.pessoas.map((x) => [x.id, x.nome]));
  return (id: string) => m.get(id) ?? 'Pessoa sem nome';
};

/** Cada pessoa que muda e quantos dias, com os primeiros dias de antes para depois. */
function quemMuda(mudancas: MudancaDaEscala[], nome: (id: string) => string): string[] {
  const por = new Map<string, MudancaDaEscala[]>();
  for (const m of mudancas) por.set(m.p, [...(por.get(m.p) ?? []), m]);
  return [...por]
    .map(([p, ms]) => ({ nome: nome(p), ms }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
    .map(({ nome: n, ms }) => `${n}, ${s(ms.length, 'dia', 'dias')}: ${ms.slice(0, 3).map((m) => `${diaComNome(m.d)}: ${m.antes ?? 'folga'} → ${m.depois ?? 'folga'}`).join('; ')}${ms.length > 3 ? '; …' : ''}`);
}

/** A montagem pronta (ou que não coube, ou que deu erro), como a IA a conta. */
export function montagemParaAIa(m: MontagemLida): Record<string, unknown> {
  const cabeca = { loja: m.loja.nome, periodo: periodoDito(m.de, m.ate) };
  if (m.situacao === 'montando') return { ...cabeca, situacao: 'montando', siga: TEXTOS_DA_ESCALA.montando };
  if (m.situacao === 'nao_cabe' && m.naoCabe) {
    const c = m.naoCabe;
    return {
      ...cabeca,
      situacao: 'não cabe',
      regrasQueBrigam: c.conflito.map((r) => `${r.resumo.replace(/\.$/, '')}${r.frase ? ` ("${r.frase}")` : ''}`),
      ...(c.lei.length ? { comALei: c.lei } : {}),
      ...(c.fora.length ? { foraDaMontagem: c.fora.map((f) => `${f.nome}: ${f.motivos.join(' ')}`) } : {}),
      saidas: [
        ...(c.conflito.some((r) => r.podeSerPreferencia) ? ['uma destas regras virar preferência (em regras_da_escala, com a frase da pessoa)'] : []),
        ...(c.conflito.some((r) => r.solta) ? ['uma destas regras deixar de valer (em regras_da_escala)'] : []),
        'pôr mais gente na montagem ou mudar o período',
        'abrir a tela Escalas › Montar escala, que mostra as mesmas saídas com os botões',
      ],
      siga: TEXTOS_DA_ESCALA.sigaDoNaoCabe,
    };
  }
  if (m.situacao !== 'pronta' || !m.previa) return { ...cabeca, situacao: 'não montou', motivo: m.texto ?? 'A montagem não terminou. Nada mudou na escala.' };
  const p = m.previa;
  const nome = nomeNa(p);
  const naoCumpridas = p.regras.filter((r) => !r.cumprida && !r.semConferencia);
  const minimo = new Map(p.minimos.map((x) => [x.regraId, x.nome]));
  const emCima = p.mudancas.filter((x) => x.d <= p.perto).length;
  return {
    ...cabeca,
    situacao: 'prévia pronta (nada mudou na escala)',
    pessoas: p.pessoas.length,
    turnos: p.turnos.length,
    regrasCumpridas: `${p.regras.filter((r) => r.cumprida).length} de ${p.regras.filter((r) => !r.semConferencia).length}`,
    lei: 'tudo dentro da lei',
    ...(naoCumpridas.length ? { naoCumpridas: ate(naoCumpridas.map(regraNaoCumprida), ITENS_NO_MAXIMO, (f) => ({ regra: `e mais ${f}` })) } : {}),
    turnosSemGente: p.semGente.length
      ? {
          total: p.semGente.reduce((n, x) => n + (x.pede - x.tem), 0),
          quais: ate(
            p.semGente.map((x) => ({ dia: diaComNome(x.data), onde: minimo.get(x.regraId) ?? '', falta: `tem ${x.tem} de ${x.pede}`, porque: x.porque.slice(0, 3).map((q) => `${q.nome}: ${q.motivo}`) })),
            ITENS_NO_MAXIMO,
            (f) => ({ dia: `e mais ${s(f, 'dia', 'dias')}`, onde: '', falta: '', porque: [] }),
          ),
        }
      : 'nenhum',
    ...(p.haviaEscala
      ? { mudancas: p.mudancas.length ? { pessoas: new Set(p.mudancas.map((x) => x.p)).size, dias: p.mudancas.length, ...(emCima ? { emCimaDaHora: emCima } : {}), quem: nomes(quemMuda(p.mudancas, nome), ITENS_NO_MAXIMO) } : 'nenhuma: a escala de hoje já cumpre tudo' }
      : { mudancas: 'o período ainda não tinha escala' }),
    ...(p.fora.length ? { foraDaMontagem: p.fora.map((f) => `${f.nome}: ${f.motivos.join(' ')}`) } : {}),
    ...(p.provada ? {} : { observacao: 'É uma escala que cumpre as regras; o Regem parou de procurar uma ainda melhor pelo tempo.' }),
    siga: TEXTOS_DA_ESCALA.sigaDaMontagem,
  };
}

/** O "Vou fazer" de publicar, com o que muda (a página do PIN mostra estas mesmas linhas). */
export function resumoDePublicar(m: MontagemLida & { previa: PreviaDaMontagem }): string {
  const p = m.previa;
  const naoCumpridas = p.regras.filter((r) => !r.cumprida && !r.semConferencia).length;
  const vagas = p.semGente.reduce((n, x) => n + (x.pede - x.tem), 0);
  const emCima = p.mudancas.filter((x) => x.d <= p.perto).length;
  const mudam = new Set(p.mudancas.map((x) => x.p)).size;
  return [
    `Publicar a escala da ${m.loja.nome} ${periodoDito(m.de, m.ate)}.`,
    `• ${s(p.pessoas.length, 'pessoa', 'pessoas')}, ${s(p.turnos.length, 'turno', 'turnos')}`,
    p.haviaEscala ? `• Muda o dia de ${s(mudam, 'pessoa', 'pessoas')} (${s(p.mudancas.length, 'dia', 'dias')} ao todo)` : '• O período ainda não tinha escala',
    ...(p.haviaEscala && emCima ? [`• ${s(emCima, 'mudança', 'mudanças')} em cima da hora (até ${p.perto.slice(8, 10)}/${p.perto.slice(5, 7)})`] : []),
    ...(vagas ? [`• ${s(vagas, 'turno fica', 'turnos ficam')} sem gente, como vaga em aberto`] : ['• Nenhum turno sem gente']),
    ...(naoCumpridas ? [`• ${s(naoCumpridas, 'regra da loja não cumprida', 'regras da loja não cumpridas')} (a prévia mostra quais)`] : []),
  ].join('\n');
}

/** A página do PIN de publicar: o título e as linhas do "Vou fazer" gravado. */
export function apresentacaoDaEscala(par: { resumo?: unknown }): { titulo: string; itens: string[]; detalhe: string | null; valor: number | null; botao: string } {
  const [primeira, ...resto] = String(par.resumo ?? '').split('\n');
  const itens = resto.map((l) => l.replace(/^\s*•\s*/, '').trim()).filter(Boolean);
  return {
    titulo: primeira ? `${primeira.replace(/\.$/, '')}?` : 'Publicar a escala?',
    itens,
    detalhe: 'Ao confirmar, a escala do período passa a ser esta. O app do colaborador mostra a escala nova; avisar cada pessoa é com a loja.',
    valor: null,
    botao: 'Publicar',
  };
}

type PublicacaoFeita = { de: string; ate: string; turnos: number; vagas: number; vagasSemPosto: number; repetido: boolean; quemPrecisaSaber: { nome: string; dias: { d: string; antes: string | null; depois: string | null }[] }[] };

/** O "feito" de publicar: o que ficou valendo e quem precisa saber (EC-9: a loja avisa). */
export function publicada(loja: { nome: string }, r: PublicacaoFeita): string {
  const comeco = `feito: a escala da ${loja.nome} ${periodoDito(r.de, r.ate)} ${r.repetido ? 'já estava publicada' : 'está publicada'}, com ${s(r.turnos, 'turno', 'turnos')}${r.vagas ? ` e ${s(r.vagas, 'vaga em aberto', 'vagas em aberto')}` : ''}.`;
  const semPosto = r.vagasSemPosto ? `\n${s(r.vagasSemPosto, 'turno sem gente não virou vaga', 'turnos sem gente não viraram vaga')}: a loja não tem um posto livre para eles.` : '';
  if (!r.quemPrecisaSaber.length) return `${comeco}${semPosto}`;
  const quem = ate(
    r.quemPrecisaSaber.map((q) => `• ${q.nome}: ${q.dias.slice(0, 4).map((d) => `${diaComNome(d.d)}, ${d.antes ?? 'folga'} → ${d.depois ?? 'folga'}`).join('; ')}${q.dias.length > 4 ? `; e mais ${q.dias.length - 4}` : ''}`),
    8,
    (f) => `• e mais ${s(f, 'pessoa', 'pessoas')} (a lista inteira está em Escalas)`,
  );
  return `${comeco}${semPosto}\n\nQuem precisa saber:\n${quem.join('\n')}`;
}

import { sql } from 'drizzle-orm';
import { somarDias } from '../../../common/data';
import type { DrizzleDB } from '../../../db/drizzle.module';
import { minuscula } from '../../cozinha/cozinha-contas';
import { comPonto, diaDito, diaInteiro } from '../../cozinha/cozinha-textos';
import { nomeDaLoja } from '../../manutencao/manutencao-tela';
import { juntar, reais } from '../../manutencao/manutencao-textos';
import { type Executor, instante, linhas, listaPg } from '../../manutencao/manutencao.comum';
import type { AparelhoNaConta } from '../consertos/aparelhos-na-conta';
import { A_DECISAO_E_SUA } from '../consertos/consertos.tela';
import { faixaDoCaso, oQuePedeOCaso, SE_NINGUEM_VIER, ultimoPasso } from '../luz/caso.tela';
import type { CasoComEstado, PerguntaDaQueda } from '../luz/luz.leitura';
import { FOI_QUEDA_DE_LUZ, oQueSeViu, POR_QUE_PERGUNTO } from '../luz/luz.tela';
import { papelEmAberto } from '../luz/passos.regras';
import { limiteDe, type MomentoDoCaso } from '../luz/prazos-da-distribuidora';
import { lerHorarioNoInstante } from '../luz/queda.leitura';
import { comoEstava, PERGUNTA_VALE_MS } from '../luz/queda.regras';
import { QUEM_MANDA_E_UMA_PESSOA } from '../luz/textos-prontos';
import { type LojaNaNuvem, lojasNaNuvem } from '../manutencao-nuvem.comum';
import type { OrcamentoDePe } from '../orcamentos/orcamentos-de-pe';
import { responderam } from '../orcamentos/orcamentos.regras';
import { semResposta } from '../orcamentos/orcamentos.tela';
import { oQuePedeOOrcamento, type ParaPedir, type QuePede } from './pede.regras';
import { lerParaPedir } from './pede.service';

// O QUE DESTA PARTE VIRA AVISO DO MISTER (M4; protótipo `mockups/regem-manutencao-preventiva.html`, "No celular"): a pergunta da queda, o prazo da
// distribuidora, o dia em que a empresa vem, o orçamento que chegou e a conta que passou do limite. É a mesma decisão de "O que pede você": aqui
// só se diz com as palavras de uma mensagem. A quem vai, a que horas e com que botões é do lado do Mister.
//
//  • O VALOR VAI À PARTE. O texto de cada um sai sem valor e sem porcentagem, porque fica gravado; `comValor` é só para quem vê quanto custou.
//  • UM AVISO POR EPISÓDIO: o caso que muda de momento, mais um orçamento que chega e a conta que sobe depois da decisão são outros. A mesma
//    situação que continua não é lembrada.
//  • O QUE ALGUÉM ACABOU DE ANOTAR, essa pessoa já sabe: a novidade do caso sai na manhã seguinte, e a do orçamento não vai a quem a anotou.

/** "Quanto custou o conserto?" fica só na tela: não tem prazo, e nada muda hoje. */
export type QueAvisa = Exclude<QuePede, 'sem_preco'>;

export interface ParaAvisar {
  lojaId: string;
  fuso: string | null;
  que: QueAvisa;
  /** A queda, o caso, o orçamento ou o aparelho. */
  id: string;
  episodio: string;
  /** Sem o ponto final, que é da mensagem. */
  titulo: string;
  /** Sem valor em reais nem porcentagem. */
  texto: string;
  comValor: string | null;
  /** O dia da loja a partir do qual sai; nulo = já. */
  desde: string | null;
  /** Até quando faz diferença responder. */
  ate: string | null;
  /** Só no caso da luz: em que pé está, ou o papel que falta entregar. */
  momento: MomentoDoCaso | 'papel' | null;
  /** O gerente desta loja vê quanto custou (MT-13). */
  gerenteVe: boolean;
  /** Quem anotou o que fez este aviso existir. */
  anotou: string | null;
  /** Só na pergunta da queda: a loja está aberta agora, e há quem olhe os aparelhos. */
  lojaAberta: boolean;
}

const ONDE = 'Tarefas › Manutenção';
const COM_O_TEXTO = `O texto está pronto. ${QUEM_MANDA_E_UMA_PESSOA}`;
const DEPOIS_DA_FAIXA: Partial<Record<MomentoDoCaso, string>> = {
  pedir: COM_O_TEXTO,
  passou: 'Guarde as fotos, o orçamento e as peças trocadas: eles podem pedir.',
  sem_resposta: COM_O_TEXTO,
  negou: COM_O_TEXTO,
  sem_pagamento: COM_O_TEXTO,
};

type Resto = Omit<ParaAvisar, 'lojaId' | 'fuso' | 'gerenteVe' | 'lojaAberta'>;
const NADA = { comValor: null, desde: null, ate: null, momento: null, anotou: null } as const;
/** Com mais de uma loja, o nome dela vem na frente. */
const comALoja = (loja: string | null, titulo: string): string => (loja ? `${loja} · ${titulo}` : titulo);

const daQueda = ({ queda, loja }: PerguntaDaQueda, nome: string | null): Resto => {
  const viu = oQueSeViu(queda, loja).replace(/\.$/, '');
  return { ...NADA, que: 'queda', id: queda.id, episodio: `queda:${queda.id}`, titulo: comALoja(nome, nome ? minuscula(viu) : viu), texto: `${FOI_QUEDA_DE_LUZ}\n\n${POR_QUE_PERGUNTO}` };
};

function doCaso(x: CasoComEstado, nome: string | null): Resto | null {
  const { caso, estado, loja, aparelho } = x;
  const { hoje } = loja;
  const pede = oQuePedeOCaso(estado, aparelho.nome, hoje);
  if (!pede) return null;
  const faixa = faixaDoCaso(estado, hoje).texto;
  // "Disseram não" vence o papel que faltava: é a mesma ordem da faixa da gaveta.
  const momento = papelEmAberto(estado) && estado.momento !== 'negou' ? 'papel' : estado.momento;
  const eHoje = momento === 'vistoria';
  const ultimo = ultimoPasso(estado.valem)?.em ?? caso.criadoEm;
  return {
    ...NADA,
    que: 'caso',
    id: caso.id,
    episodio: ['caso', caso.id, momento, ...(pede.dia ? [pede.dia] : [])].join(':'),
    titulo: comALoja(nome, pede.titulo),
    texto: eHoje
      ? `Hoje é o último dia para a distribuidora olhar o aparelho. ${faixa}\n\n${SE_NINGUEM_VIER}`
      : [faixa, momento === 'papel' ? `Quando entregarem, anote o dia em ${ONDE}: a conta deles volta a andar.` : DEPOIS_DA_FAIXA[momento]].filter(Boolean).join('\n\n'),
    desde: eHoje ? null : somarDias(loja.relogio.dia(ultimo), 1),
    ate: eHoje ? limiteDe(estado.prazos.vistoria) : null,
    momento,
  };
}

/** O preço e o dia de cada uma, para comparar. O que a empresa escreveu fica na tela: aqui é só o que a loja anotou. */
function osPrecos({ o, de }: OrcamentoDePe): string {
  const mudas = o.empresas.filter(semResposta).map((e) => e.nome);
  return [
    responderam(o.empresas)
      .map((e) => `• ${e.nome}: ${e.precoCentavos === 0 ? 'não cobra' : reais(e.precoCentavos!)}${e.vemEm ? `, pode vir em ${diaDito(e.vemEm, de.loja.hoje)}` : ''}`)
      .join('\n'),
    [mudas.length ? `${juntar(mudas)} ainda não ${mudas.length === 1 ? 'respondeu' : 'responderam'}.` : '', o.ate ? `O prazo é ${diaDito(o.ate, de.loja.hoje)}.` : '', 'Quem escolhe é você.'].filter(Boolean).join(' '),
  ].join('\n\n');
}

function doOrcamento(x: OrcamentoDePe, envios: ParaPedir['envios'], nome: string | null): Resto | null {
  const { o, de } = x;
  const pede = oQuePedeOOrcamento(x, envios, { ve: true, muda: true });
  if (!pede) return null;
  const { que, novidade } = pede;
  const parte = `${ONDE} › ${de.que === 'servico' ? 'Agenda' : 'Aparelhos'}`;
  const tem = { ...NADA, que, id: o.id, episodio: `orcamento:${o.id}:${que}:${novidade}`, titulo: comALoja(nome, pede.titulo), texto: comPonto(pede.texto) };
  if (que === 'dia_marcado') return { ...tem, ate: novidade };
  if (que === 'falta_anotar') return { ...tem, texto: `Leia a resposta e anote o preço e o dia em ${parte}.` };
  if (que === 'sem_resposta') return tem;
  const [ultima] = [...responderam(o.empresas)].sort((a, b) => (b.anotadoEm ?? 0) - (a.anotadoEm ?? 0));
  return { ...tem, texto: `Compare e escolha em ${parte}.`, comValor: osPrecos(x), ate: o.ate, anotou: ultima.anotadoPor };
}

/** Quem anotou a última peça da conta: a tela já lhe mostrou que passou do limite. */
function quemFezAConta({ historia, orcamento }: AparelhoNaConta): string | null {
  const pecas = [
    ...historia.consertos,
    ...(historia.novo ? [historia.novo] : []),
    ...(orcamento?.empresas ?? []).flatMap((e) => (e.anotadoEm === null ? [] : [{ por: e.anotadoPor, em: e.anotadoEm }])),
  ];
  return pecas.sort((a, b) => b.em - a.em)[0]?.por ?? null;
}

function daConta(a: AparelhoNaConta, nome: string | null): Resto | null {
  const { conta, historia, aparelho } = a;
  if (!a.pergunta || conta.pct === null || conta.novoCentavos === null) return null;
  const aSoma = `${a.agora ? 'Com o conserto de agora, os' : 'Os'} consertos de 2 anos somam ${reais(conta.somaCentavos)}`;
  const doNovo = `do preço de um novo igual, ${reais(conta.novoCentavos)}.`;
  // Sem o preço de algum conserto, a soma é "pelo menos", e a porcentagem também.
  const contaDita = conta.semValor ? `${aSoma} ou mais, porque falta o preço de algum. É pelo menos ${conta.pct}% ${doNovo}` : `${aSoma}. É ${conta.pct}% ${doNovo}`;
  const velho = conta.precoVelho && historia.novo ? ` Este preço é de ${diaInteiro(historia.novo.dia)}. Ainda é esse?` : '';
  return {
    ...NADA,
    que: 'conta',
    id: aparelho.id,
    episodio: `conta:${aparelho.id}:${historia.decisao?.id ?? 'sem'}`,
    titulo: comALoja(nome, `${aparelho.nome}: consertar ou trocar`),
    texto: `Os consertos de 2 anos chegaram ao limite que a loja marcou. A conta está na ficha do aparelho, em ${ONDE} › Aparelhos.\n\n${A_DECISAO_E_SUA}`,
    comValor: `${contaDita}${velho}\n\n${A_DECISAO_E_SUA}`,
    anotou: quemFezAConta(a),
  };
}

/** Função pura: tudo o que esta empresa tem a avisar no momento desta leitura. `abertas` = as lojas abertas agora. */
export function paraAvisar(p: ParaPedir, abertas: ReadonlySet<string> = new Set()): ParaAvisar[] {
  const pronto = (loja: LojaNaNuvem, monta: (nome: string | null) => Resto | null): ParaAvisar[] => {
    const resto = monta(nomeDaLoja(p.lojas, loja.id));
    return resto ? [{ lojaId: loja.id, fuso: loja.fuso, gerenteVe: loja.ajustes.gerenteVeValor, lojaAberta: resto.que === 'queda' && abertas.has(loja.id), ...resto }] : [];
  };
  return [
    ...p.perguntas.flatMap((x) => pronto(x.loja, (nome) => daQueda(x, nome))),
    ...p.casos.flatMap((x) => pronto(x.loja, (nome) => doCaso(x, nome))),
    ...p.orcamentos.flatMap((x) => pronto(x.de.loja, (nome) => doOrcamento(x, p.envios, nome))),
    ...p.aparelhos.flatMap((x) => pronto(x.loja, (nome) => daConta(x, nome))),
  ];
}

/** As empresas com algo daqui que ainda pode virar aviso. Quem não usa esta parte nem é lido. */
export async function empresasParaAvisar(ex: Executor, so: readonly string[] | null, agora: number): Promise<string[]> {
  const desde = instante(agora - PERGUNTA_VALE_MS);
  return linhas(
    await ex.execute(sql`
      select e.id::text as id
        from empresa e
       where e.deleted_at is null ${so ? sql`and e.id = any(${listaPg(so)}::uuid[])` : sql``}
         and (exists (select 1 from queda_de_luz q where q.tenant_id = e.id and q.origem = 'servidor' and q.resposta is null and coalesce(q.voltou_em, q.caiu_em) >= ${desde})
           or exists (select 1 from manutencao_orcamento o where o.tenant_id = e.id and o.encerrado_em is null)
           or exists (select 1 from aparelho_anotacao a where a.tenant_id = e.id and a.tipo = 'preco_novo')
           or exists (select 1 from caso_de_luz c
                       where c.tenant_id = e.id
                         and not exists (select 1 from caso_de_luz_passo p
                                          where p.caso_id = c.id and p.tipo in ('fim', 'pago') and not exists (select 1 from caso_de_luz_passo d where d.desfaz_id = p.id))))
       order by e.id`),
  ).map((l) => String(l.id));
}

/** Uma empresa, com todas as lojas dela, pela mesma leitura da tela. O horário de agora só é lido onde há uma pergunta de pé. */
export async function lerParaAvisar(db: DrizzleDB, tenantId: string, agora: number): Promise<ParaAvisar[]> {
  const lojas = await lojasNaNuvem(db, { tenantId, categoria: 'presidente' }, null, agora);
  if (!lojas.length) return [];
  const p = await lerParaPedir(db, tenantId, lojas, agora);
  const abertas = new Set<string>();
  for (const { id: lojaId, fuso } of new Set(p.perguntas.map((x) => x.loja)))
    if (comoEstava(await lerHorarioNoInstante(db, { tenantId, lojaId, fuso }, agora), agora)) abertas.add(lojaId);
  return paraAvisar(p, abertas);
}

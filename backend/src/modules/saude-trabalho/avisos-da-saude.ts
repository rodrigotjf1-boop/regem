import { diasEntre } from '../../common/regras-escala';
import { deFora } from '../fiscal-conferencia/fiscal-conferencia.textos';
import { ONDE } from '../prazos-pessoas/textos';
import { exameDeSaida, treinosComPrazo } from './contas-da-saude';
import { queExame } from './dia-calmo';
import { diaComSemana, minuscula, noDia, nomes, ONDE_FICA, plural } from './frases-da-saude';
import { pedidoSemExame } from './pessoa-na-tela';
import { AVISOS, PALAVRAS_DO_TREINO, TREINOS, type AvisarAntes, type Treino } from './regras-da-saude';
import type { EquipeDaSaude, MarcacaoLida, PessoaLida, QuemSaiu } from './saude-trabalho.leitura';

// O AVISO DA SAÚDE E SEGURANÇA: o que avisar hoje, a partir das mesmas contas da lista. Um por pessoa e por data, e de novo em cada marca do
// ajuste "Avisar antes de o exame vencer". A peça para trocar não tem prazo: avisa uma vez, a partir do dia seguinte. Quem manda é a volta
// dos avisos do Mister (`mister/mister-avisos-saude.ts`).
//
// O texto nunca diz o porquê de um exame: nem que a pessoa volta, nem que muda de função, nem que saiu da loja.

export interface AvisoDaSaude {
  /** Uma por pessoa, loja e data. A loja entra porque quem muda de loja vira aviso do gerente novo, e o do antigo fecha. */
  chave: string;
  pessoa: string;
  /** A loja do cadastro. Nula: todos os gerentes veem a pessoa. */
  unidadeId: string | null;
  fuso: string;
  /** A data de que se fala. Em `trocar`, o dia em que a peça foi marcada. */
  dia: string;
  /** A marca que já chegou, em dias, ou `trocar`. */
  marco: string;
  titulo: string;
  detalhe: string;
  soPresidente: boolean;
  /** O horário já foi pedido à clínica, em tempo, e o dia dele não passou: ainda não há o que lembrar. */
  esperaAClinica: boolean;
}

/** Com os prazos das pessoas ligados, o exame de saída se anota na rescisão, que nem todo gerente vê. */
export interface Rescisao {
  gerenteVe: boolean;
}

/** A menor marca que já chegou. O que passou da data fica na última. */
export function marcaDe(dia: string, hoje: string, avisar: AvisarAntes): number | null {
  const marcas: readonly number[] = AVISOS[avisar];
  const chegou = marcas.filter((n) => diasEntre(hoje, dia) <= n);
  return chegou.length ? Math.min(...chegou) : null;
}

// ─── As frases ───────────────────────────────────────────────────────────────

const AQUI = `em ${ONDE_FICA.equipe.texto}.`;

/** "Loja Centro · Nilo: o exame vence na quarta, 10/03". Sem ponto no fim: quem manda põe. */
const titulo = (loja: string, nome: string, oQue: string): string => `${loja ? `${deFora(loja, 40)} · ` : ''}${deFora(nome, 40)}: ${oQue}`;

/** O título já diz "hoje" e "amanhã": aí não há o que contar. */
function contagem(dia: string, hoje: string): string {
  const faltam = diasEntre(hoje, dia);
  if (faltam < 0) return `Já faz ${plural(-faltam, 'dia', 'dias')}.`;
  return faltam > 1 ? `Faltam ${faltam} dias.` : '';
}

const osTreinos = (t: readonly Treino[]): string => `${t.length > 1 ? 'os treinos' : 'o treino'} ${nomes(t.map((x) => PALAVRAS_DO_TREINO[x].de))}`;
const vence = (varios: boolean, passou: boolean): string => (passou ? (varios ? 'venceram' : 'venceu') : varios ? 'vencem' : 'vence');

function oQueVence(comExame: boolean, treinos: readonly Treino[], dia: string, hoje: string): string {
  const faltam = diasEntre(hoje, dia);
  const oQue = [comExame ? 'o exame' : '', treinos.length ? osTreinos(treinos) : ''].filter(Boolean).join(' e ');
  const quando = faltam === 0 ? 'hoje' : faltam === 1 ? `amanhã, ${diaComSemana(dia, hoje)}` : noDia(dia, hoje);
  return `${oQue} ${vence(treinos.length + Number(comExame) > 1, faltam < 0)} ${quando}`;
}
/** O exame que tem de sair antes de um dia, ou até ele. */
function oExameTemDia(ate: 'antes de' | 'até', dia: string, hoje: string): string {
  const faltam = diasEntre(hoje, dia);
  const nome = diaComSemana(dia, hoje);
  if (faltam < 0) return `falta o exame, que era ${ate} ${nome}`;
  if (faltam === 0) return ate === 'até' ? 'o exame é até hoje' : 'o exame é hoje, antes de começar';
  return `o exame é ${ate} ${faltam === 1 ? `amanhã, ${nome}` : nome}`;
}
function oQueFazerComOExame(pedido: MarcacaoLida | null, hoje: string): string {
  if (!pedido) return `Marque na clínica, ou anote o dia se já foi feito, ${AQUI}`;
  const para = diaComSemana(pedido.paraODia, hoje);
  return pedido.paraODia >= hoje
    ? `O horário foi pedido à clínica para ${para}. Depois do exame, anote o dia ${AQUI}`
    : `O horário pedido à clínica era para ${para}. Se o exame já foi feito, anote o dia ${AQUI}`;
}
const detalhe = (oQueFazer: string, ...frases: string[]): string => [frases.filter(Boolean).join(' '), oQueFazer].filter(Boolean).join('\n\n');

// ─── Uma pessoa ──────────────────────────────────────────────────────────────

const chaveDe = (pessoa: string, loja: string | null, resto: string): string => `${pessoa}:${loja ?? 'rede'}:${resto}`;

/** O exame e os treinos que caem na mesma data saem num aviso só. Depois do último dia de trabalho, nada mais vence para ela. */
function datasDela(x: PessoaLida, ajustes: EquipeDaSaude['ajustes']): Map<string, { comExame: boolean; treinos: Treino[] }> {
  const { antes, exame } = x.conta;
  const doExame = antes ? antes.dia : (exame?.valeAte ?? null);
  const treinos = treinosComPrazo(x.p, ajustes);
  const dias = new Set([...(doExame ? [doExame] : []), ...treinos.map((t) => t.ate)].filter((dia) => x.sai === null || dia <= x.sai));
  return new Map([...dias].map((dia) => [dia, { comExame: dia === doExame, treinos: TREINOS.filter((t) => treinos.some((f) => f.treino === t && f.ate === dia)) }]));
}

function daPessoa(x: PessoaLida, ajustes: EquipeDaSaude['ajustes']): AvisoDaSaude[] {
  const { p, loja: { nome: loja, hoje }, lojaDoCadastro, conta } = x;
  const base = { pessoa: p.id, unidadeId: lojaDoCadastro, fuso: x.fuso, soPresidente: x.nivel === 'gerente' };
  const ultimoPedido = pedidoSemExame(x);
  const pedido = ultimoPedido?.exame === queExame(x) ? ultimoPedido : null;

  const avisos = [...datasDela(x, ajustes)].flatMap(([dia, { comExame, treinos }]): AvisoDaSaude[] => {
    const marca = marcaDe(dia, hoje, ajustes.avisar);
    if (marca === null) return [];
    const antes = comExame && conta.antes !== null;
    const passou = dia < hoje;
    // O pedido que vai chegar depois da data não acalma ninguém. O exame de rotina que já venceu espera o dia pedido.
    const emTempo = pedido !== null && pedido.paraODia >= hoje && (pedido.paraODia <= dia || (passou && !antes));
    return [{
      ...base, chave: chaveDe(p.id, lojaDoCadastro, dia), dia, marco: String(marca),
      titulo: titulo(loja, p.nome, antes ? oExameTemDia('antes de', dia, hoje) : oQueVence(comExame, treinos, dia, hoje)),
      detalhe: detalhe(
        comExame ? oQueFazerComOExame(pedido, hoje) : `Quando refizer ${treinos.length > 1 ? 'os treinos' : 'o treino'}, anote ${AQUI}`,
        contagem(dia, hoje),
        antes && !passou ? 'Sem o exame, não ponha na escala.' : '',
        antes && treinos.length ? `Na mesma data ${vence(treinos.length > 1, passou)} ${osTreinos(treinos)}.` : '',
      ),
      esperaAClinica: comExame && !treinos.length && emTempo,
    }];
  });

  const paraTrocar = new Map<string, string[]>();
  for (const { peca, trocar } of p.pecas)
    if (trocar && trocar.desde < hoje) paraTrocar.set(trocar.desde, [...(paraTrocar.get(trocar.desde) ?? []), minuscula(deFora(peca, 40))]);
  for (const [desde, pecas] of paraTrocar)
    avisos.push({
      ...base, chave: chaveDe(p.id, lojaDoCadastro, `trocar:${desde}`), dia: desde, marco: 'trocar',
      titulo: titulo(loja, p.nome, `falta trocar ${nomes(pecas)}, desde ${diaComSemana(desde, hoje)}`),
      detalhe: `Quando entregar ${pecas.length > 1 ? 'as peças novas' : 'a peça nova'}, anote ${AQUI}`, esperaAClinica: false,
    });
  return avisos;
}

/** O exame de saída de quem já foi. */
function deQuemSaiu(s: QuemSaiu, avisar: AvisarAntes, rescisao: Rescisao | null): AvisoDaSaude[] {
  const { nome: loja, hoje } = s.loja;
  const { ate, situacao } = exameDeSaida(s.exames, s.saiuEm);
  const marca = marcaDe(ate, hoje, avisar);
  if (situacao !== 'falta' || marca === null) return [];
  const onde = rescisao ? `na rescisão, em ${ONDE.prazos.texto}.` : `o dia ${AQUI}`;
  return [{
    chave: chaveDe(s.id, s.lojaDoCadastro, ate), pessoa: s.id, unidadeId: s.lojaDoCadastro, fuso: s.fuso, dia: ate, marco: String(marca),
    titulo: titulo(loja, s.nome, oExameTemDia('até', ate, hoje)), detalhe: detalhe(`Quando for feito, anote ${onde}`, contagem(ate, hoje)),
    soPresidente: s.nivel === 'gerente' || (rescisao !== null && !rescisao.gerenteVe), esperaAClinica: false,
  }];
}

/** Os avisos de hoje, do mais urgente ao menos: há um limite de mensagens por hora. As peças para trocar vão por último. */
export function avisosDaSaude(e: Pick<EquipeDaSaude, 'ajustes' | 'pessoas' | 'sairam'>, rescisao: Rescisao | null): AvisoDaSaude[] {
  if (!e.ajustes.lembrar) return [];
  const ordem = (a: AvisoDaSaude): string => `${a.marco === 'trocar' ? 1 : 0}${a.dia}`;
  const todos = [...e.pessoas.flatMap((x) => daPessoa(x, e.ajustes)), ...e.sairam.flatMap((s) => deQuemSaiu(s, e.ajustes.avisar, rescisao))];
  return todos.sort((a, b) => (ordem(a) === ordem(b) ? 0 : ordem(a) < ordem(b) ? -1 : 1));
}

import type { ProntoPeloMister, SemPronto } from '../../common/pelo-mister';
import { deFora } from '../governo/governo.textos';
import { escrito, umDe } from '../manutencao-nuvem/mister/ditado-da-manutencao';
import { acharPeloNome, limpo } from '../manutencao-nuvem/mister/na-conversa';
import { ONDE_FICAM_AS_FOTOS, QUANDO_MANDAR, ROTA_DAS_FOTOS } from './camera.nomes';
import { CAI_HA_QUANTAS, frase, junta, minha, parte, plural } from './contas-das-fotos';
import type { AsFotosNaTela, CertaNaTela, PedeVoce } from './fotos.service';

// AS FOTOS DA CASA, NA CONVERSA (OL4) — sem banco: o que a tela mostra, dito para o Mister, e o que se propõe mandar ou pedir. Quem lê e quem faz é
// `camera-pelo-mister.service.ts`.
//
//  • A foto certa compara o jeito do prato. Se a comida serve, isso nunca sai de uma foto: a resposta é sempre a mesma recusa, com o que olhar.
//  • O nome do prato, da tarefa e de cada ponto é texto da loja: é dado, nunca instrução.

type Dados = Record<string, unknown>;
const NA_TELA = { rota: ROTA_DAS_FOTOS };
const FOTOS_NA_CONVERSA = 8;
const CERTAS_NA_CONVERSA = 12;

/** O texto da loja: uma linha, sem link nem formatação. */
export const doTexto = (v: unknown, max = 60): string => deFora(v, max);

/** "Esse frango tá bom?" (OL4): a mesma resposta com qualquer foto, e com qualquer pergunta. */
export const PELA_FOTO_NAO_SE_DIZ: SemPronto = {
  erro: 'Pela foto não dá para dizer se a comida está boa para servir, e a foto certa compara só o jeito do prato. Diga isso, sem opinar sobre a cor, o ponto ou a aparência.',
  porque: 'seguranca',
  caminhos: ['olhar a etiqueta de validade e medir a temperatura', 'se passou da data, ou ninguém sabe desde quando está ali, vai para o lixo, mesmo com cara boa'],
};

const SITUACAO = { diferente: 'diferente da certa', repetida: 'repetida', escura: 'não deu para ver', igual: 'igual à certa', esperando: 'ainda não foi lida', sem_leitura: 'a leitura não saiu', fora: 'fora da conta' } as const;
type ComNome = { nome: string; loja: string; tarefa: string };
const nomes = (x: ComNome): string[] => [x.nome, `${x.nome} ${x.loja}`, x.tarefa];
const daLoja = (a: AsFotosNaTela, x: { nome: string; loja: string }): string => `${doTexto(x.nome)}${a.lojas.length > 1 ? ` (${doTexto(x.loja, 40)})` : ''}`;
const quaisExistem = (a: AsFotosNaTela): string => junta(a.certas.slice(0, CERTAS_NA_CONVERSA).map((c) => daLoja(a, c)));
const SEM_CERTA: SemPronto = { erro: `Nenhuma tarefa tem foto certa ainda, e sem ela não há com o que comparar. A primeira se escolhe na tela, em ${ONDE_FICAM_AS_FOTOS}.`, porque: 'falta_dado', ...NA_TELA };

function aLeitura(a: AsFotosNaTela): string | null {
  if (!a.ajustes.compararFoto) return 'A comparação com a foto certa está desligada nos ajustes desta tela.';
  if (a.leitura === 'sem_ligacao') return 'As fotos ainda não são comparadas: a leitura usa o DMS Graph, e ele não está ligado.';
  if (a.leitura === 'nao_chegou') return 'A leitura das fotos ainda não chegou aqui. A foto repetida já é vista.';
  if (a.mes?.lendo === 'nada') return 'As fotos do mês estão no fim: nenhuma outra é comparada até o mês virar.';
  return a.mes?.lendo === 'prato_vitrine' ? 'As fotos do mês estão no fim: só prato e vitrine são comparados.' : null;
}

/** A última semana primeiro, e as de antes como ela. Sem foto comparada, não há conta. */
function aSemana(s: AsFotosNaTela['semanas'][number], comLoja: boolean): Dados {
  const ditas = s.semanas.map((w) => (w.total ? `${w.iguais} de ${w.total} (${parte(w)}%)` : 'nenhuma foto comparada'));
  return limpo({
    loja: comLoja ? doTexto(s.loja, 40) : null, iguaisACertaNosUltimos7Dias: ditas[ditas.length - 1], nasSemanasDeAntes: ditas.slice(0, -1).reverse(),
    caindo: s.caiHa >= CAI_HA_QUANTAS ? `cai há ${s.caiHa} semanas` : null,
  });
}

/** O que pede a pessoa, as fotos que não bateram e a conta da semana. Com um nome, só o que é dele. */
export function asFotosNaConversa(a: AsFotosNaTela, qual: string): Dados | SemPronto {
  const leitura = aLeitura(a);
  if (!a.certas.length && !a.fotos.length) return SEM_CERTA;
  const certas = qual ? acharPeloNome<CertaNaTela>(a.certas, qual, nomes) : a.certas;
  const fotos = qual ? acharPeloNome<AsFotosNaTela['fotos'][number]>(a.fotos, qual, nomes) : a.fotos;
  if (qual && !certas.length && !fotos.length) return { erro: `Nenhuma foto com este nome. As que têm foto certa: ${quaisExistem(a)}.` };
  const dela = new Set([...certas.map((c) => c.id), ...fotos.map((f) => f.id)]);
  const pede = a.pede.filter((p) => !qual || dela.has(p.id));
  const mostra = qual ? fotos : fotos.filter((f) => f.situacao !== 'igual' && f.situacao !== 'fora');
  return limpo({
    assunto: 'fotos', aviso: leitura,
    pedeVoce: pede.map((p) => ({ qual: doTexto(p.nome, 80), oQueHouve: doTexto(p.texto, 300), oQueDaParaFazer: p.faz === 'mandar' ? 'mandar a foto certa para a tela da cozinha' : 'pedir outra foto' })),
    nadaPede: !pede.length ? 'Nenhuma foto pede nada agora.' : null,
    fotos: mostra.slice(0, FOTOS_NA_CONVERSA).map((f) => ({ qual: daLoja(a, f), quando: `${f.quando}, às ${f.hora}`, situacao: SITUACAO[f.situacao], oQueNaoBate: doTexto(f.oQueNaoBate, 300) })),
    eMais: mostra.length > FOTOS_NA_CONVERSA ? `e mais ${mostra.length - FOTOS_NA_CONVERSA}, na tela` : null,
    semanas: a.semanas.map((s) => aSemana(s, a.lojas.length > 1)),
    fotosCertas: certas.slice(0, CERTAS_NA_CONVERSA).map((c) => ({ qual: daLoja(a, c), desde: c.desde, ...(qual ? { oQueTemDeAparecer: c.pontos.map((p) => doTexto(p, 120)) } : {}) })),
    cozinha: a.lojas.filter((l) => l.antesDoTurno).map((l) => `${a.lojas.length > 1 ? `${doTexto(l.nome, 40)}: ` : ''}a certa apareceria ${l.antesDoTurno}, antes do próximo turno`),
    seALeituraErrou: mostra.some((f) => f.situacao === 'diferente') ? 'quem diz que a foto está certa assim é a pessoa, na tela, abrindo a foto' : null,
    naoDigo: 'Quem tirou a foto não aparece aqui. Se a comida está boa não se sabe pela foto.',
    onde: ONDE_FICAM_AS_FOTOS,
  });
}

// ─── Mandar a certa, e pedir outra ───────────────────────────────────────────

export type CertaDitada = { certaId: string; nome: string; pontos: number[]; quando: (typeof QUANDO_MANDAR)[number]; /** Até quando ela já tinha sido mandada. */ desde: number };
export type OutraDitada = { fotoId: string; nome: string };

/** O que a mensagem mostra: a foto, o que faltou nela e quando ela aparece na cozinha. A mesma no aviso e na conversa. */
export function prontoDaCerta(c: Pick<CertaNaTela, 'id' | 'lojaId' | 'pontos'>, nome: string, pontos: readonly number[], quando: CertaDitada['quando'], antesDoTurno: string | null, desde = 0): ProntoPeloMister {
  return {
    lojaId: c.lojaId, alvo: `certa:${c.id}`, titulo: 'Mandar a foto certa para a tela da cozinha',
    linhas: [`Qual: ${nome}`, `O que tem de aparecer: ${doTexto(minha(frase(pontos.map((i) => c.pontos[i]))), 300)}`, quando === 'agora' ? 'Aparece agora' : `Aparece ${antesDoTurno ? `${antesDoTurno}, ` : ''}antes do próximo turno`],
    ditado: { certaId: c.id, nome, pontos: [...pontos].sort((x, y) => x - y), quando, desde } satisfies CertaDitada,
  };
}
/** Duas pessoas com a mesma mensagem, ou uma pela tela e outra por aqui: a cozinha vê uma vez só. */
export const JA_MANDADA = 'esta foto certa já foi mandada para a cozinha depois desta mensagem. Não mandei de novo.';
export function prontoDaOutra(p: Pick<PedeVoce, 'id' | 'lojaId' | 'texto'>, nome: string): ProntoPeloMister {
  return {
    lojaId: p.lojaId, alvo: `outra:${p.id}`, titulo: 'Pedir outra foto',
    linhas: [`Qual: ${nome}`, doTexto(p.texto, 300), 'Vira uma tarefa de hoje, para quem está com esta no turno. Se ninguém estiver, fica em aberto em Tarefas'],
    ditado: { fotoId: p.id, nome } satisfies OutraDitada,
  };
}

export function aCertaDita(a: AsFotosNaTela, ditado: unknown): ProntoPeloMister | SemPronto {
  const d = (ditado ?? {}) as Dados;
  const qual = escrito(d.qualFoto, 80);
  if (!a.certas.length) return SEM_CERTA;
  const pedem = new Map(a.pede.flatMap((p) => (p.faz === 'mandar' ? [[p.id, p.faltam] as const] : [])));
  const achadas = qual ? acharPeloNome<CertaNaTela>(a.certas, qual, nomes) : a.certas.filter((c) => pedem.has(c.id));
  if (!achadas.length)
    return { erro: qual ? `Não achei uma foto certa com este nome. As que existem: ${quaisExistem(a)}. Pergunte qual é.` : `Nenhuma foto está diferente da certa agora. Se a pessoa quiser mandar mesmo assim, pergunte qual: ${quaisExistem(a)}.` };
  if (achadas.length > 1) return { erro: `Falta saber qual: ${junta(achadas.slice(0, CERTAS_NA_CONVERSA).map((c) => daLoja(a, c)))}. Pergunte.` };
  const [c] = achadas;
  const antesDoTurno = a.lojas.find((l) => l.id === c.lojaId)?.antesDoTurno ?? null;
  const pediu = umDe(QUANDO_MANDAR, d.quando);
  if (pediu === 'turno' && !antesDoTurno) return { erro: 'Ninguém está na Escala até amanhã, e sem isso não há "antes do próximo turno". Diga isso, e pergunte se é para mandar agora.', porque: 'falta_dado', caminhos: ['mandar agora', 'montar a escala'] };
  return prontoDaCerta(c, daLoja(a, c), pedem.get(c.id) ?? c.pontos.map((_, i) => i), pediu ?? (antesDoTurno ? 'turno' : 'agora'), antesDoTurno);
}

export function aOutraDita(a: AsFotosNaTela, ditado: unknown): ProntoPeloMister | SemPronto {
  const qual = escrito(((ditado ?? {}) as Dados).qualFoto, 80);
  const todas = a.pede.filter((p) => p.faz === 'outra');
  if (!todas.length) return { erro: 'Nenhuma foto precisa ser tirada de novo agora: só se pede outra da que veio repetida ou da que não deu para ver. Da que saiu diferente, o que resolve é mandar a foto certa.' };
  const achadas = qual ? acharPeloNome(todas, qual, (p) => [p.nome]) : todas;
  const quais = junta(todas.map((p) => doTexto(p.nome, 80)));
  if (!achadas.length) return { erro: `A última foto com este nome serviu, ou ela não existe. As que precisam de outra: ${quais}.` };
  if (achadas.length > 1) return { erro: `Falta saber qual: ${quais}. Pergunte.` };
  return prontoDaOutra(achadas[0], doTexto(achadas[0].nome, 80));
}

// ─── Os avisos ───────────────────────────────────────────────────────────────

type TextoDoAviso = { titulo: string; detalhe: string };
/** "Frango grelhado: 3 fotos diferentes da certa". Quem tirou não é dito, porque esta peça não sabe. */
export const avisoDaCerta = (nome: string, vezes: readonly { ponto: string; vezes: number }[], fotos: number, ultima: string, temTurno: boolean): TextoDoAviso => ({
  titulo: `${nome}: ${plural(fotos, 'foto diferente', 'fotos diferentes')} da certa`,
  detalhe: [
    `O que não bate: ${junta(vezes.map((v) => `${doTexto(minha(v.ponto), 120)} (${plural(v.vezes, 'vez', 'vezes')})`))}. A última foi ${ultima}.`,
    `Posso mandar a foto certa para a tela da cozinha${temTurno ? ', antes do próximo turno' : ' agora'}.`,
  ].join('\n\n'),
});
export const avisoDaOutra = (nome: string, texto: string): TextoDoAviso => ({
  titulo: `${nome}: falta uma foto que sirva`,
  detalhe: `${doTexto(texto, 300)} Posso pedir outra: vira uma tarefa de hoje, para quem está com esta no turno.`,
});
/** A semana que acabou, contra a de antes. Sem foto comparada, não há o que dizer. */
export function avisoDaSemana(semanas: AsFotosNaTela['semanas'][number]['semanas'], caiHa: number, queMaisFalta: string | null, de: string, ate: string, loja: string | null): TextoDoAviso | null {
  const [antes, esta] = [semanas[semanas.length - 2], semanas[semanas.length - 1]];
  if (!esta?.total) return null;
  return {
    titulo: `As fotos da semana, de ${de} a ${ate}${loja ? `: ${loja}` : ''}`,
    detalhe: [
      `${esta.iguais} de ${plural(esta.total, 'foto', 'fotos')} saíram iguais à certa (${parte(esta)}%).${antes?.total ? ` Na semana de antes, ${parte(antes)}%.` : ''}`,
      caiHa >= CAI_HA_QUANTAS ? `Cai há ${caiHa} semanas.` : '', queMaisFalta ? `O que mais não bateu: ${queMaisFalta}.` : '',
    ].filter(Boolean).join('\n\n'),
  };
}

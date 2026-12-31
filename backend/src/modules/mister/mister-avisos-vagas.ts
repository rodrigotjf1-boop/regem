import { agoraNaLoja } from '../compras-prontas/compras-prontas.comum';
import { emLista } from '../compras-prontas/quanto-pedir.textos';
import { plural } from '../governo/governo.textos';
import { ONDE_FICAM_AS_VAGAS } from '../vagas-em-ordem/vagas-na-conversa';
import type { FatoDaVaga } from '../vagas-em-ordem/vagas-para-avisar';
import { diasEntre } from '../vagas-em-ordem/vagas.contas';
import { naHoraDeAvisar } from './mister-avisos-saude';
import type { Situacao } from './mister-avisos.regras';
import type { VistoDaEmpresa } from './mister-fiscal-avisos.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// OS AVISOS DAS VAGAS EM ORDEM (CV5; protótipo `mockups/regem-campanhas-e-vagas.html`, "No celular"). Regras puras: os fatos vêm de
// `vagas-em-ordem/vagas-para-avisar.ts`, e quem lê é `mister-avisos-vagas.leitura.ts`.
//
//  • Um tipo só, `vagas_fichas`, com três assuntos: gente esperando resposta, a pessoa que escolheu o horário e a que avisou que não pode ir.
//  • Leva o PRIMEIRO nome e nada mais dela: só ao WhatsApp do presidente e do gerente da loja que vê Candidatos.
//  • Quem espera resposta: fala de novo quando chega alguém de quem ele ainda não falou, e nunca antes dos dias do ajuste.
//  • O aviso não chama, não aprova e não recusa ninguém. Nenhum é obrigatório: a empresa desliga, e a pessoa cala.

export const TIPOS_DAS_VAGAS = ['vagas_fichas'] as const;
export type TipoDasVagas = (typeof TIPOS_DAS_VAGAS)[number];
export const ehAvisoDasVagas = (t: unknown): t is TipoDasVagas => (TIPOS_DAS_VAGAS as readonly unknown[]).includes(t);

type AvisoGravado = { tipo: string; dados?: any };
type AssuntoDaVaga = FatoDaVaga['de'];

export const vagasPodeIrA = (a: AvisoGravado, nivel: string | null | undefined): boolean => !ehAvisoDasVagas(a.tipo) || nivel === 'presidente' || nivel === 'gerente';

/**
 * O horário escolhido e o "não posso ir" são de quem convidou e da gerência da loja. Com um gerente que recebe, o presidente só recebe o de quem ele mesmo
 * convidou; sem ninguém na gerência, recebe todos.
 */
export const esteEDaGerencia = (a: AvisoGravado, colaboradorId: string): boolean => ehAvisoDasVagas(a.tipo) && a.dados?.de !== 'espera' && a.dados?.convidou !== colaboradorId;

// ─── o que avisar agora ────────────────────────────────────────────────────

const daVaga = (f: Pick<FatoDaVaga, 'vaga' | 'loja'>): string => (f.vaga ? `Vaga de ${f.vaga.toLowerCase()}, na ${f.loja.nome}.` : `Na ${f.loja.nome}.`);
/** Das 8h à meia-noite: a pessoa escolhe à noite, e a loja quer saber no mesmo dia. */
const naHoraDaEscolha = (f: FatoDaVaga, agora: Date): boolean => agoraNaLoja(f.loja.fuso, agora).hora >= '08:00';

type Espera = Extract<FatoDaVaga, { de: 'espera' }>;
function textoDaEspera(f: Espera): { titulo: string; detalhe: string } {
  const partes = [
    `${f.fichas === 1 ? 'É 1 ficha' : `São ${f.fichas} fichas`} nesta vaga.`,
    f.prontas ? `${f.prontas} ${f.prontas === 1 ? 'tem experiência e pode' : 'têm experiência e podem'} no horário inteiro.` : 'Nenhuma tem a experiência e o horário inteiro.',
    f.comEntrevista ? `${f.comEntrevista} já ${f.comEntrevista === 1 ? 'tem' : 'têm'} entrevista.` : null,
    f.chamar.length ? `Falta chamar ${f.chamar.length > 6 ? `${f.chamar.slice(0, 6).join(', ')} e mais ${f.chamar.length - 6}` : emLista(f.chamar)}.` : null,
  ];
  const horarios = !f.chamar.length
    ? `A ordem e o porquê de cada uma estão em ${ONDE_FICAM_AS_VAGAS}.`
    : f.livres
      ? `Há ${plural(f.livres, 'horário livre', 'horários livres')} de entrevista: ${emLista(f.diasLivres.slice(0, 4))}.`
      : `Falta abrir horários de entrevista em ${ONDE_FICAM_AS_VAGAS}: sem eles, a pessoa não tem o que escolher.`;
  return { titulo: `${plural(f.esperam, 'ficha espera', 'fichas esperam')} resposta na vaga de ${f.vaga.toLowerCase()}, na ${f.loja.nome}`, detalhe: `${partes.filter(Boolean).join(' ')}\n\n${horarios}` };
}

function daEspera(f: Espera, dela: readonly VistoDaEmpresa[], agora: Date): Situacao | null {
  const hoje = agoraNaLoja(f.loja.fuso, agora).dia;
  const destaVaga = dela.filter((v) => v.dados.de === 'espera' && v.dados.vagaId === f.vagaId).sort((a, b) => b.abertoEm.localeCompare(a.abertoEm));
  const aberto = destaVaga.find((v) => v.aberto);
  const ultimo = aberto ?? destaVaga[0];
  const ditos: string[] = Array.isArray(ultimo?.dados.ditos) ? ultimo.dados.ditos : [];
  const passaram = !ultimo || diasEntre(String(ultimo.dados.marco), hoje) >= f.dias;
  const fala = naHoraDeAvisar(agora, f.loja.fuso) && passaram && (!aberto || f.quem.some((id) => !ditos.includes(id)));
  if (!aberto && !fala) return null;
  return {
    tenantId: f.tenantId, unidadeId: f.loja.id, tipo: 'vagas_fichas', chave: aberto?.chave ?? `espera:${f.vagaId}:${hoje}`, ...textoDaEspera(f),
    dados: { de: f.de, marco: fala ? hoje : aberto!.dados.marco, ditos: fala ? f.quem : ditos, vagaId: f.vagaId, vaga: f.vaga, convida: f.chamar.length > 0 && f.livres > 0, semResolvido: true },
  };
}

function daNovidade(f: Exclude<FatoDaVaga, Espera>, dela: readonly VistoDaEmpresa[], agora: Date): Situacao | null {
  const chave = f.de === 'escolheu' ? `escolheu:${f.conviteId}:${f.inicio}` : `naopode:${f.conviteId}`;
  if (!dela.some((v) => v.aberto && v.chave === chave) && !naHoraDaEscolha(f, agora)) return null;
  const texto =
    f.de === 'escolheu'
      ? { titulo: `${f.nome} escolheu o horário da entrevista: ${f.quando}`, detalhe: daVaga(f) }
      : { titulo: `${f.nome} avisou que não pode ir à entrevista`, detalhe: `${daVaga(f)} Para oferecer outros horários, convide de novo em ${ONDE_FICAM_AS_VAGAS}.` };
  return {
    tenantId: f.tenantId, unidadeId: f.loja.id, tipo: 'vagas_fichas', chave, ...texto,
    dados: { de: f.de, marco: chave, ...(f.de === 'escolheu' ? { dia: f.dia } : {}), ...(f.convidou ? { convidou: f.convidou } : {}), semResolvido: true },
  };
}

/** `vistos`: os avisos daqui que já existem, os abertos e os que fecharam. */
export const situacoesDasVagas = (fatos: readonly FatoDaVaga[], vistos: readonly VistoDaEmpresa[], agora: Date): Situacao[] =>
  fatos.flatMap((f) => {
    const dela = vistos.filter((v) => v.tenantId === f.tenantId);
    return (f.de === 'espera' ? daEspera(f, dela, agora) : daNovidade(f, dela, agora)) ?? [];
  });

// ─── em Mister › Para você ─────────────────────────────────────────────────

const SEM_RESPOSTA: Readonly<Record<AssuntoDaVaga, string>> = {
  espera: 'as pessoas continuam esperando: o Regem não chama, não aprova e não recusa ninguém',
  escolheu: 'a entrevista continua marcada',
  nao_pode: 'a ficha continua na lista, esperando outro convite',
};
export const semRespostaDasVagas = (a: AvisoGravado): string | null => (ehAvisoDasVagas(a.tipo) ? (SEM_RESPOSTA[a.dados?.de as AssuntoDaVaga] ?? 'continua aberto até alguém responder') : null);
/** O dia da entrevista que a pessoa escolheu. */
export const prazoDasVagas = (a: AvisoGravado): unknown => (ehAvisoDasVagas(a.tipo) ? a.dados?.dia : null);

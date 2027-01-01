import { diaCurto } from '../../common/horario-da-data';
import type { Fato } from './vitrine.contas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE OS ASSISTENTES ENCONTRAM DE UMA LOJA (fase VI1). Sai do MESMO cardápio público que a página `/c/<token>` lê (o JSON de
// `GET /publico/cardapio/:token`), com as mesmas regras de `frontend/src/lib/cardapio-para-assistentes.ts`: o telefone que não vale lá não
// vale aqui. A conferência `check:assistentes` (frontend) compara os dois lados com a mesma loja.
//
// Função pura. Nada de cliente, pedido ou equipe: o cardápio público não tem.

export type FeriadoSemResposta = { data: string; nome: string; normal: string | null };
export type LojaNaVitrine = { unidadeId: string | null; nome: string; cardapioId: string };

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const texto = (v: unknown, max = 160): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/** O horário da semana como a página diz: os dias com o mesmo horário, juntos. Vazio = a loja não cadastrou. */
export function horarioDaSemana(horarios: unknown): string {
  const porHora = new Map<string, number[]>();
  for (const h of (Array.isArray(horarios) ? horarios : []) as any[]) {
    if (h?.ativo === false || !Number.isInteger(h?.dia) || !DIAS[h.dia] || !HORA.test(h?.abre ?? '') || !HORA.test(h?.fecha ?? '')) continue;
    const chave = `das ${h.abre} às ${h.fecha}`;
    const dias = porHora.get(chave) ?? [];
    if (!dias.includes(h.dia)) porHora.set(chave, [...dias, h.dia]);
  }
  if (!porHora.size) return '';
  // Segunda primeiro, domingo por último, como a loja fala.
  const ordem = (d: number): number => (d + 6) % 7;
  const grupos = [...porHora.entries()].map(([quando, dias]) => ({ quando, dias: [...dias].sort((a, b) => ordem(a) - ordem(b)) }));
  grupos.sort((a, b) => ordem(a.dias[0]) - ordem(b.dias[0]) || (a.quando < b.quando ? -1 : 1));
  if (grupos.length === 1 && grupos[0].dias.length === 7) return maiuscula(grupos[0].quando);
  return maiuscula(grupos.map((g) => `${nomesDosDias(g.dias.map(ordem))} ${g.quando}`).join('; '));
}

/** "de segunda a sexta", "sábado e domingo", "quinta". Recebe a posição na semana, com a segunda no zero. */
function nomesDosDias(posicoes: number[]): string {
  const nome = (p: number): string => DIAS[(p + 1) % 7];
  const seguidos = posicoes.length > 2 && posicoes.every((p, i) => !i || p === posicoes[i - 1] + 1);
  if (seguidos) return `de ${nome(posicoes[0])} a ${nome(posicoes[posicoes.length - 1])}`;
  const nomes = posicoes.map(nome);
  return nomes.length === 1 ? nomes[0] : `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`;
}

/** O telefone que a página entrega: o WhatsApp da loja ou, sem ele, o contato. Só o que tem de 10 a 14 dígitos. */
export function telefoneDaPagina(loja: any): string {
  for (const v of [loja?.whatsapp, loja?.contatoLoja]) {
    const t = texto(v, 40).replace(/[\s().-]/g, '');
    if (/^\+?\d{10,14}$/.test(t)) return t;
  }
  return '';
}
/** "(21) 5555-0140". O que não é um número daqui sai como está. */
export function telefoneEscrito(t: string): string {
  const d = t.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  return d.length === 10 || d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : t;
}

export function enderecoDaPagina(e: any): string {
  const rua = [texto(e?.rua), texto(e?.numero, 20)].filter(Boolean).join(', ');
  const cidade = texto(e?.cidade, 80);
  return rua && cidade ? [rua, texto(e?.bairro, 80), cidade].filter(Boolean).join(', ') : '';
}

const vale = (d: any): boolean => DATA.test(d?.data ?? '') && d?.conjunto !== 'retirada' && (d?.funcionamento === 'fechada' || (d?.funcionamento === 'horario' && HORA.test(d?.abre ?? '') && HORA.test(d?.fecha ?? '')));

/** O primeiro que vem: o dia especial que a página já diz, ou o feriado que a loja ainda não respondeu. */
export function proximoFeriado(menu: any, semResposta: readonly FeriadoSemResposta[]): { data: string; regem: string | null; nota?: string } | null {
  const proximos = ((menu?.diasEspeciais?.proximos ?? []) as any[]).filter(vale).sort((a, b) => (a.data < b.data ? -1 : 1));
  const falta = [...semResposta].sort((a, b) => (a.data < b.data ? -1 : 1))[0];
  const dito = proximos[0];
  if (falta && (!dito || falta.data < dito.data)) {
    const normal = falta.normal ? `o horário de sempre (${falta.normal})` : 'que a loja está fechada';
    return { data: falta.data, regem: null, nota: `Falta dizer como a loja fica. Sem resposta, o assistente diz ${normal}.` };
  }
  return dito ? { data: dito.data, regem: dito.funcionamento === 'fechada' ? 'Fechada' : `Das ${dito.abre} às ${dito.fecha}` } : null;
}

/** O que os assistentes encontram desta loja, item a item. */
export function fatosDaLoja(loja: LojaNaVitrine, menu: any, semResposta: readonly FeriadoSemResposta[]): { fatos: Fato[]; feriado: string | null } {
  const base = { unidadeId: loja.unidadeId, loja: loja.nome };
  const id = (item: string): string => `${loja.cardapioId}:${item}`;
  const fatos: Fato[] = [];

  const semana = horarioDaSemana(menu?.horarios);
  const outroNaRetirada = Array.isArray(menu?.horariosRetirada) && horarioDaSemana(menu.horariosRetirada) !== semana;
  fatos.push({
    ...base, id: id('horario'), item: 'horario', nome: 'Horário da semana', muda: 'horarios', regem: semana || null,
    ...(semana ? (outroNaRetirada ? { nota: 'A página diz o horário da entrega. O da retirada é outro.' } : {}) : { nota: 'Sem o horário, o assistente não sabe quando a loja abre.' }),
  });

  const f = proximoFeriado(menu, semResposta);
  if (f) fatos.push({ ...base, id: id('feriado'), item: 'feriado', nome: `Feriado de ${diaCurto(f.data)}`, muda: 'horarios', regem: f.regem, ...(f.nota ? { nota: f.nota } : {}) });

  const fone = telefoneDaPagina(menu?.loja);
  fatos.push({
    ...base, id: id('telefone'), item: 'telefone', nome: 'Telefone', muda: 'loja', regem: fone ? telefoneEscrito(fone) : null, contato: true,
    ...(fone ? {} : { nota: 'Sem o telefone, o assistente pode dar um que achou em outro lugar.' }),
  });
  const endereco = enderecoDaPagina(menu?.loja?.endereco);
  fatos.push({
    ...base, id: id('endereco'), item: 'endereco', nome: 'Endereço', muda: 'loja', regem: endereco || null,
    ...(endereco ? {} : { nota: 'Faltam a rua ou a cidade: o assistente não sabe onde a loja fica.' }),
  });
  fatos.push({ ...base, id: id('link'), item: 'link', nome: 'Link para pedir', muda: 'loja', regem: 'Cardápio do Regem' });

  const pratos = new Map<string, any>();
  for (const p of (menu?.produtos ?? []) as any[]) if (p?.id && !pratos.has(String(p.id))) pratos.set(String(p.id), p);
  const de = pratos.size;
  if (de) {
    const conta = (tem: (p: any) => boolean): number => [...pratos.values()].filter(tem).length;
    fatos.push({ ...base, id: id('descricao'), item: 'descricao', nome: 'Descrição dos pratos', muda: 'cardapio', regem: null, tem: conta((p) => !!texto(p.descricao)), de });
    // `null` é "ninguém respondeu", nunca "não contém".
    fatos.push({ ...base, id: id('alergenos'), item: 'alergenos', nome: 'Alérgenos', muda: 'cardapio', regem: null, tem: conta((p) => p.alergenos !== null && p.alergenos !== undefined), de });
  }
  return { fatos, feriado: f?.data ?? null };
}

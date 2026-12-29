import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { LojaDoFiscal, em, insere, umPapel } from './a-loja-do-fiscal.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// SÓ PARA AS SPECS: o que a Loja Norte do protótipo tem para mostrar ao fiscal, cada coisa onde ela já mora no Regem (Vencimentos, a cozinha, o cardápio de papel, o
// recebimento e o ponto). A Loja Centro fica sem nada guardado, menos uma nota.

const FOLHA = { tipo: 'mesa', letra: 'normal', descricao: false, adicionais: false, alergenos: false, taxaServico: true, pausados: false, categorias: null };

export interface OQueALojaTem {
  /** O id do alvará. */
  alvara: string;
  /** Guarda um papel da Loja Norte em Vencimentos. */
  guardar: (tipo: string, nome: string, venceEm: string, mudar?: Record<string, unknown>) => Promise<string>;
}

export async function semearOQueALojaTem(l: LojaDoFiscal): Promise<OQueALojaTem> {
  const guardar: OQueALojaTem['guardar'] = async (tipo, nome, venceEm, mudar = {}) =>
    (await l.vencimentos.guardar(l.sergio, null, { unidadeId: l.NORTE, tipo, nome, venceEm, folgaDias: 30, ...mudar } as any, umPapel())).id;
  await guardar('licenca_sanitaria', 'Licença sanitária', '2027-09-30');
  await guardar('pragas', 'Dedetização', '2027-06-01');
  await guardar('caixa_dagua', "Caixa-d'água", '2027-07-10');
  await guardar('avcb', 'AVCB', '2028-11-12');
  await guardar('extintores', 'Extintores', '2027-10-20');
  const alvara = await guardar('alvara', 'Alvará', '2027-12-10');

  // A cozinha: 30 e 31/03 com uma medida só das quatro; abril, todas as que já passaram.
  const camara = randomUUID();
  await insere(l.pool, 'aparelho', { id: camara, tenant_id: l.T, unidade_id: l.NORTE, nome: 'Câmara fria', tipo: 'frio' });
  await insere(l.pool, 'cozinha_config', { id: randomUUID(), tenant_id: l.T, unidade_id: l.NORTE, ligada: true });
  await insere(l.pool, 'cozinha_rotina', { id: randomUUID(), tenant_id: l.T, unidade_id: l.NORTE, aparelho_id: camara, desde: em('2027-03-30', '00:00'), horas: JSON.stringify(['10:00', '17:00']), limite: 5 });
  await l.q(
    `insert into cozinha_medida (id, tenant_id, unidade_id, aparelho_id, valor, limite, medido_em)
     select gen_random_uuid(), $1, $2, $3, 3.4, 5, (d::date::text || ' ' || h || ':00-03')::timestamptz
       from generate_series('2027-03-30'::date, '2027-04-07'::date, interval '1 day') d, unnest(array['10:00', '17:00']) h where d::date <> '2027-03-31' and not (d::date = '2027-03-30' and h = '17:00')`,
    [l.T, l.NORTE, camara],
  );

  await insere(l.pool, 'cardapio_papel', { tenant_id: l.T, tipo: 'mesa', chave: 'mesa|todas', opcoes: JSON.stringify(FOLHA), precos: '[]', criado_em: em('2027-03-02', '23:30') });
  await insere(l.pool, 'comanda', { tenant_id: l.T, unidade_id: l.NORTE, status: 'fechada', taxa_servico_pct: 10, fechada_em: em('2027-04-01', '22:00') });
  for (const [loja, data] of [[l.NORTE, '2027-03-01'], [l.NORTE, '2027-04-05'], [l.NORTE, '2027-02-28'], [l.CENTRO, '2027-04-05']]) await insere(l.pool, 'recebimento', { tenant_id: l.T, unidade_id: loja, data });
  let nsr = 0;
  for (const [quem, quando] of [[l.paulo, em('2027-03-01', '00:10')], [l.paulo, em('2027-04-02')], [l.marina, em('2027-04-02')], [l.sonia, em('2027-02-28', '23:50')]] as [AuthUser, Date][])
    await insere(l.pool, 'ponto_marcacao', { tenant_id: l.T, unidade_id: l.NORTE, colaborador_id: quem.colaboradorId, nsr: ++nsr, tipo: 'entrada', marcado_em: quando });
  return { alvara, guardar };
}

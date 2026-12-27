import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../auth/auth-user';
import { LojaDoFiscal, em, insere, outraFoto } from './a-loja-do-fiscal.teste-spec';

// SÓ PARA AS SPECS: os seis papéis do protótipo (`mockups/regem-quando-o-fiscal-chega.html`), cada um pela porta de verdade, no dia e na hora do desenho, com
// o que a loja arrumou. Servem à lista, à gaveta, à parte do gerente e às respostas que o roteiro de tela usa.

export type Papel = 'procon' | 'vigi' | 'trab' | 'bomb' | 'dez' | 'bal';
export interface OsSeis {
  ids: Record<Papel, string>;
  /** O que a loja arruma, pelo texto do desenho. */
  pontos: Record<'nota' | 'ponto' | 'procedimento' | 'carnes' | 'borracha' | 'luz' | 'etiqueta' | 'selo', string>;
}

/** Põe na lista da loja, uma coisa por linha, e devolve o id de cada uma. */
async function pedir(l: LojaDoFiscal, casoId: string, textos: string[], ate?: string): Promise<string[]> {
  await l.pontos.criar(l.sergio, null, casoId, { chave: randomUUID(), texto: textos.join('\n'), ...(ate ? { ate } : {}) });
  const daqui = await l.pontosDe(casoId);
  return textos.map((t) => daqui.find((p) => p.texto === t)!.id);
}
const arrumou = (l: LojaDoFiscal, u: AuthUser, pontoId: string, dia: string, hora = '09:00') =>
  l.noDia(em(dia, hora), () => l.pontos.feito(u, u.unidadeId ?? null, pontoId, { dia }, outraFoto()));

/** A visita que só orientou: a gerente abre, o fiscal vai embora sem deixar papel, e o presidente escreve o assunto. */
async function aDaBalanca(l: LojaDoFiscal): Promise<string> {
  const dia = '2027-02-16';
  const { id } = await l.noDia(em(dia, '11:30'), () => l.visitas.comecar(l.marina, l.CENTRO, { chave: randomUUID(), orgao: 'balanca' }));
  await l.noDia(em(dia, '12:05'), () => l.visitas.orientou(l.marina, l.CENTRO, id, { versao: 1, texto: 'Trocar o selo da balança', ate: '2027-03-16' }));
  await l.noDia(em(dia, '12:10'), () => l.papeis.editar(l.sergio, null, id, { versao: 1, assunto: 'Selo da balança' }));
  return id;
}

export async function semearOsSeis(l: LojaDoFiscal): Promise<OsSeis> {
  for (const loja of [l.CENTRO, l.NORTE]) await insere(l.pool, 'fiscal_config', { tenant_id: l.T, unidade_id: loja, cnpj: '12345678000195', crt: 1, uf: 'SP', codigo_municipio: 3550308 });

  // O auto de dezembro, pelo caminho do leitor de documentos: a gerente fotografa, o presidente confere a ficha lida.
  const { id: dez } = await l.noDia(em('2026-12-21', '15:31'), () => l.peloLeitor(l.marina));
  const [etiqueta] = await l.noDia(em('2026-12-21', '16:00'), async () => {
    const [caso] = await l.q(`select versao from fiscalizacao_caso where id = $1`, [dez]);
    await l.papeis.editar(l.sergio, null, dez, { versao: caso.versao, assunto: 'Comida preparada sem etiqueta' });
    return pedir(l, dez, ['Etiqueta em tudo o que é preparado']);
  });
  await arrumou(l, l.marina, etiqueta, '2026-12-22');
  await l.noDia(em('2026-12-30', '16:10'), async () => {
    const [caso] = await l.q(`select versao from fiscalizacao_caso where id = $1`, [dez]);
    await l.respostas.protocolo(l.sergio, null, dez, { versao: caso.versao, dia: '2026-12-30', numero: '2026/88120', quem: 'advogado' }, outraFoto());
  });

  const bal = await aDaBalanca(l);
  const [{ id: selo }] = await l.pontosDe(bal);
  await arrumou(l, l.marina, selo, '2027-03-02');

  const daNorte = { loja: l.NORTE, quemManda: l.paulo } as const;
  const bomb = (
    await l.guardar({
      ...daNorte, quando: em('2027-03-10', '10:40'), chegou: '2027-03-10', orgao: 'bombeiros', tipo: 'auto', numero: '5520/2027', prazoComo: 'dias_uteis', prazoQuantos: 30, responde: 'advogado',
      assunto: 'Luz de emergência apagada', multa: 0,
    })
  ).id;
  const [luz] = await l.noDia(em('2027-03-10', '10:45'), () => pedir(l, bomb, ['Trocar a luz de emergência do corredor']));
  await arrumou(l, l.paulo, luz, '2027-03-12', '17:20');

  const trab = (
    await l.guardar({
      quando: em('2027-04-05', '11:00'), chegou: '2027-04-05', caixaDia: '2027-03-22', orgao: 'trabalho', tipo: 'informacao', numero: 'DET 0098', prazoComo: 'dias', prazoQuantos: 10, responde: 'contadora',
      assunto: 'Os papéis de março',
    })
  ).id;
  const [ponto] = await l.noDia(em('2027-04-05', '11:10'), () => pedir(l, trab, ['Nilo conferir o ponto de março'], '2027-04-09'));

  const vigi = (
    await l.guardar({
      ...daNorte, quando: em('2027-04-06', '14:43'), chegou: '2027-04-06', hora: '14:40', orgao: 'vigilancia', tipo: 'auto', numero: '0112/2027', prazoComo: 'dias', prazoQuantos: 10, responde: 'advogado',
      assunto: 'Câmara fria e etiqueta de validade',
    })
  ).id;
  const [procedimento, carnes, borracha] = await l.noDia(em('2027-04-06', '14:50'), async () => [
    ...(await pedir(l, vigi, ['Assinar o procedimento da temperatura'], '2027-04-09')), ...(await pedir(l, vigi, ['Etiquetar as 2 carnes', 'Trocar a borracha da porta da câmara'])),
  ]);
  await arrumou(l, l.paulo, carnes, '2027-04-06', '14:57');
  await arrumou(l, l.paulo, borracha, '2027-04-07', '11:30');

  const procon = (
    await l.guardar({
      quando: em('2027-04-07', '15:20'), chegou: '2027-04-07', hora: '15:00', orgao: 'procon', tipo: 'informacao', numero: '233/2027', prazoComo: 'horas', prazoQuantos: 48, responde: 'advogado',
      assunto: 'Destilados vendidos de janeiro a março',
    })
  ).id;
  const [nota] = await l.noDia(em('2027-04-07', '15:30'), () => pedir(l, procon, ['Achar a nota das 2 garrafas de gin'], '2027-04-08'));

  return { ids: { procon, vigi, trab, bomb, dez, bal }, pontos: { nota, ponto, procedimento, carnes, borracha, luz, etiqueta, selo } };
}

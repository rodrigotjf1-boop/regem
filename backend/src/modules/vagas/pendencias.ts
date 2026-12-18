// AS PENDÊNCIAS DA FICHA (frente 1 da contratação, mig 580; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Pré-entrevista"): saem das respostas, por REGRA — nunca da IA. A lista de Pessoas › Candidatos mostra o rótulo curto;
// a gaveta, o rótulo e o que fazer; o aviso do Mister ("📝 Pré-entrevista concluída"), a frase. Uma regra só para os três:
// a tela recebe as pendências prontas do servidor (V74 — a mesma régua em todo lugar).
//
// Nenhuma pendência é critério de corte por si: quem decide é a gerente. A do menor de 18 à noite é a única que TRAVA uma
// decisão (CI-17 — a conferência da decisão mora no serviço da decisão, com a mesma `menorNaNoite`).

export type CodigoDaPendencia = 'menor_noite' | 'sem_volta_noite' | 'sem_ctps' | 'so_fixa' | 'sem_conta' | 'adaptacao';

export interface Pendencia {
  codigo: CodigoDaPendencia;
  /** O rótulo curto do chip na lista. */
  curto: string;
  /** O rótulo da gaveta e do aviso do Mister. */
  rotulo: string;
  /** O que a gerente faz (a linha de baixo na gaveta); nulo quando não há o que fazer além de saber. */
  fazer: string | null;
}

/** O que a regra lê da ficha (os nomes das colunas da mig 580, em camelCase). */
export interface RespostasParaPendencias {
  maiorDe18?: boolean | null;
  turno?: string | null;
  voltaNoite?: string | null;
  ctpsDigital?: string | null;
  tipoVaga?: string | null;
  contaBanco?: boolean | null;
  adaptacao?: string | null;
}

/** Trabalha à noite: o turno da noite ou "Dia e noite". */
export function querANoite(turno: string | null | undefined): boolean {
  return turno === 'noite' || turno === 'tanto';
}

/** CI-17: o menor de 18 nunca trabalha à noite (CLT art. 404; CF art. 7º, XXXIII). Sem a resposta, não presume. */
export function menorNaNoite(r: Pick<RespostasParaPendencias, 'maiorDe18' | 'turno'>): boolean {
  return r.maiorDe18 === false && querANoite(r.turno);
}

/** As pendências da ficha, na ordem em que aparecem (a que trava primeiro). */
export function pendenciasDoCandidato(r: RespostasParaPendencias): Pendencia[] {
  const lista: Pendencia[] = [];
  if (menorNaNoite(r))
    lista.push({
      codigo: 'menor_noite',
      curto: 'Menor de 18: não pode à noite',
      rotulo: 'Menor de 18 anos: não pode trabalhar à noite',
      fazer: 'Só turnos de dia. A lei proíbe o trabalho noturno antes dos 18 anos.',
    });
  if (querANoite(r.turno) && r.voltaNoite === 'nao_tem')
    lista.push({
      codigo: 'sem_volta_noite',
      curto: 'Sem ônibus na volta',
      rotulo: 'Sem ônibus na volta do turno da noite',
      fazer: 'Combine como a pessoa volta de madrugada antes de convocar.',
    });
  if (r.ctpsDigital === 'nao_tem' || r.ctpsDigital === 'nao_sei')
    lista.push({
      codigo: 'sem_ctps',
      curto: 'Falta a Carteira de Trabalho Digital',
      rotulo: 'Falta a Carteira de Trabalho Digital',
      fazer: 'Ela é feita no aplicativo Carteira de Trabalho Digital, com a conta gov.br, antes da admissão.',
    });
  if (r.tipoVaga === 'fixa')
    lista.push({ codigo: 'so_fixa', curto: 'Só vaga fixa', rotulo: 'Quer só vaga fixa (CLT)', fazer: null });
  if (r.contaBanco === false)
    lista.push({
      codigo: 'sem_conta',
      curto: 'Sem conta em banco',
      rotulo: 'Sem conta em banco no nome dela',
      fazer: 'O pagamento vai para conta no nome da pessoa. Ela pode abrir uma conta digital sem custo antes da admissão.',
    });
  if (typeof r.adaptacao === 'string' && r.adaptacao.trim())
    lista.push({ codigo: 'adaptacao', curto: 'Pediu adaptação', rotulo: 'Pediu adaptação para a entrevista', fazer: r.adaptacao.trim() });
  return lista;
}

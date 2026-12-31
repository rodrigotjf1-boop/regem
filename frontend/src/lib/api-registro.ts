// CLIENTE DA API DO REGISTRO DO MÊS (fase RC4; mig 662). Só existe na nuvem, com a peça ligada (`avaliacoes_com_resposta`, em `/modulos/meus`), e
// só para o presidente e o gerente da loja. Os corpos levam só os campos que a porta lê (`backend/src/modules/avaliacoes-resposta/registro/registro.dto.ts`).
import { baixar, consulta, enviar, pedir } from './api-cozinha';
import { naConsulta, type Anotada, type FiltrosDoRegistro, type ParaAnotar, type QueMes, type TelaDoRegistro } from './registro-do-mes';

const BASE = '/reclamacoes-do-mes';
const id = encodeURIComponent;

export const apiRegistro = {
  tela: (f: FiltrosDoRegistro, limite: number) => pedir<TelaDoRegistro>(`${BASE}${consulta({ ...naConsulta(f), limite: String(limite) })}`),
  /** O mês inteiro, sem os filtros da tela. */
  lista: (mes: QueMes) => baixar(`${BASE}/lista.pdf${consulta({ mes: mes === 'este' ? '' : mes })}`, 'reclamacoes-do-mes.pdf'),
  anotada: (qual: string) => pedir<Anotada>(`${BASE}/anotadas/${id(qual)}`),
  anotar: (corpo: ParaAnotar & { tentativa: string; lojaId: string }) => enviar<Anotada>('POST', `${BASE}/anotadas`, corpo),
  mudar: (qual: string, corpo: ParaAnotar & { versao: number }) => enviar<Anotada>('POST', `${BASE}/anotadas/${id(qual)}/mudar`, corpo),
  tirar: (qual: string, versao: number) => enviar<{ tirada: true }>('POST', `${BASE}/anotadas/${id(qual)}/tirar`, { versao }),
};

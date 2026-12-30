// CLIENTE DA API DO SALÃO (fases ST1 e ST2; mig 649): as placas, o show, o curso, as cobranças para conferir e os ajustes. Só existe na nuvem, e
// só com o recurso ligado: sem ele, a porta recusa com `SALAO_INDISPONIVEL`. A chamada, o prazo e a sessão são os do cliente da cozinha.
import { baixar, consulta, enviar, pedir } from './api-cozinha';
import type {
  AbaDasCobrancas, AbaDoSalao, AjustesDoSalao, corpoDasRespostas, GavetaDaNoite, GavetaDaPlaca, horasDaNoite, MarcaDoItem, PessoaDoSalao, TipoDeCobranca, ValoresDosAjustes,
} from './regras-do-salao';

const BASE = '/regras-do-salao';
const id = encodeURIComponent;
const mandar = <T>(caminho: string, corpo: unknown) => enviar<T>('POST', `${BASE}${caminho}`, corpo);

type DaLoja = { lojaId: string };
type ComVersao = DaLoja & { versao: number };

export const apiSalao = {
  aba: () => pedir<AbaDoSalao>(BASE),
  responder: (corpo: ComVersao & ReturnType<typeof corpoDasRespostas>) => mandar<AbaDoSalao>('/respostas', corpo),

  placa: (placa: string, lojaId: string) => pedir<GavetaDaPlaca>(`${BASE}/placas/${id(placa)}${consulta({ lojaId })}`),
  arte: (placa: string, lojaId: string) => baixar(`${BASE}/placas/${id(placa)}/arte.pdf${consulta({ lojaId })}`, `placa-${placa}.pdf`),
  /** O arquivo já subiu: aqui vai o endereço dele. */
  porFoto: (placa: string, corpo: DaLoja & { id: string; fotoRef: string }) => mandar<GavetaDaPlaca>(`/placas/${id(placa)}/foto`, corpo),
  fotoVelha: (foto: string, corpo: DaLoja & { motivo: string }) => mandar<GavetaDaPlaca>(`/fotos/${id(foto)}/velha`, corpo),
  tirarFoto: (foto: string, corpo: DaLoja) => mandar<GavetaDaPlaca>(`/fotos/${id(foto)}/tirar`, corpo),

  marcarNoite: (corpo: DaLoja & { id: string; dia: string } & ReturnType<typeof horasDaNoite>) => mandar<GavetaDaNoite>('/noites', corpo),
  noite: (noite: string, lojaId: string) => pedir<GavetaDaNoite>(`${BASE}/noites/${id(noite)}${consulta({ lojaId })}`),
  mudarNoite: (noite: string, corpo: ComVersao & ReturnType<typeof horasDaNoite>) => mandar<GavetaDaNoite>(`/noites/${id(noite)}`, corpo),
  naPorta: (noite: string, corpo: ComVersao & { pessoaId: string | null }) => mandar<GavetaDaNoite>(`/noites/${id(noite)}/na-porta`, corpo),
  /** `naoTeve`: estava marcado, e a banda não veio. */
  desmarcar: (noite: string, corpo: ComVersao & { naoTeve: boolean }) => mandar<{ feito: true }>(`/noites/${id(noite)}/desmarcar`, corpo),

  pessoa: (pessoa: string, lojaId: string) => pedir<PessoaDoSalao>(`${BASE}/pessoas/${id(pessoa)}${consulta({ lojaId })}`),
  anotarCurso: (pessoa: string, corpo: DaLoja & { id: string; dia: string }) => mandar<PessoaDoSalao>(`/pessoas/${id(pessoa)}/curso`, corpo),
  desfazerCurso: (curso: string, corpo: DaLoja) => mandar<PessoaDoSalao>(`/cursos/${id(curso)}/desfazer`, corpo),

  cobrancas: () => pedir<AbaDasCobrancas>(`${BASE}/cobrancas`),
  decidir: (corpo: DaLoja & { id: string; tipo: TipoDeCobranca; chave: string; ate: string | null; situacao: 'resolvida' | 'naoera'; motivo?: string }) => mandar<AbaDasCobrancas>('/cobrancas', corpo),
  desfazerDecisao: (decisao: string, corpo: DaLoja) => mandar<AbaDasCobrancas>(`/cobrancas/${id(decisao)}/desfazer`, corpo),
  dizerItens: (corpo: ComVersao & { itens: { id: string; tipo: MarcaDoItem | null }[] }) => mandar<AbaDasCobrancas>('/itens', corpo),

  ajustes: (lojaId?: string | null) => pedir<AjustesDoSalao>(`${BASE}/ajustes${consulta({ lojaId })}`),
  mudarAjustes: (corpo: ComVersao & Partial<ValoresDosAjustes>) => mandar<AjustesDoSalao>('/ajustes', corpo),
};

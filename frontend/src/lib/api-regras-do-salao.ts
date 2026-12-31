// CLIENTE DA API DO SALÃO (fases ST1, ST2, ST4 e ST5; migs 649 e 663): as placas, o show, o curso, as cobranças para conferir, os recados a um
// colega, o som e os ajustes. Só existe na nuvem, e
// só com o recurso ligado: sem ele, a porta recusa com `SALAO_INDISPONIVEL`. A chamada, o prazo e a sessão são os do cliente da cozinha.
import { baixar, consulta, enviar, pedir, PRAZO_DA_FOTO } from './api-cozinha';
import type { CertificadoLido, CursoNaTela, RecadoNaTela, RecadosParaMim, SomNaTela } from './curso-e-recados';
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
  /** `fotoRef`: a foto do certificado já subiu, e aqui vai o endereço dela. */
  anotarCurso: (pessoa: string, corpo: DaLoja & { id: string; dia: string; fotoRef?: string }) => mandar<PessoaDoSalao>(`/pessoas/${id(pessoa)}/curso`, corpo),
  desfazerCurso: (curso: string, corpo: DaLoja) => mandar<PessoaDoSalao>(`/cursos/${id(curso)}/desfazer`, corpo),
  curso: () => pedir<CursoNaTela>(`${BASE}/curso`),
  /** Só propõe o dia. Nada é gravado, nem a foto. */
  lerCertificado: (lojaId: string, arquivo: File) => pedir<CertificadoLido>(`${BASE}/curso/ler`, { metodo: 'POST', arquivo, campos: { lojaId }, prazo: PRAZO_DA_FOTO }),
  avisarDoCurso: (pessoa: string, corpo: DaLoja & { id: string; cursoId: string | null; texto: string }) => mandar<RecadoNaTela>(`/pessoas/${id(pessoa)}/avisar`, corpo),

  /** O texto de agora, com o número. Nada sai. */
  prepararRecado: (corpo: DaLoja & { id: string; tipo: 'lista' | 'cobrancas'; noiteId: string | null; paraId: string }) => mandar<RecadoNaTela>('/recados', corpo),
  /** Só com a frase que a pessoa digitou. Mudou no meio: volta o texto novo, e nada sai. */
  enviarRecado: (recado: string, corpo: DaLoja & { escrito: string }) => mandar<RecadoNaTela>(`/recados/${id(recado)}/enviar`, corpo),

  /** Sem a hora, é agora. */
  reclamouDoSom: (corpo: DaLoja & { id: string; hora?: string }) => mandar<SomNaTela[]>('/sons', corpo),
  baixouOSom: (som: string, corpo: DaLoja) => mandar<SomNaTela[]>(`/sons/${id(som)}/baixou`, corpo),
  desfazerOSom: (som: string, corpo: DaLoja) => mandar<SomNaTela[]>(`/sons/${id(som)}/desfazer`, corpo),

  cobrancas: () => pedir<AbaDasCobrancas>(`${BASE}/cobrancas`),
  decidir: (corpo: DaLoja & { id: string; tipo: TipoDeCobranca; chave: string; ate: string | null; situacao: 'resolvida' | 'naoera'; motivo?: string }) => mandar<AbaDasCobrancas>('/cobrancas', corpo),
  desfazerDecisao: (decisao: string, corpo: DaLoja) => mandar<AbaDasCobrancas>(`/cobrancas/${id(decisao)}/desfazer`, corpo),
  perguntar: (corpo: DaLoja & { id: string; tipo: TipoDeCobranca; chave: string; paraId: string; texto: string }) => mandar<RecadoNaTela>('/cobrancas/perguntar', corpo),
  dizerItens: (corpo: ComVersao & { itens: { id: string; tipo: MarcaDoItem | null }[] }) => mandar<AbaDasCobrancas>('/itens', corpo),

  ajustes: (lojaId?: string | null) => pedir<AjustesDoSalao>(`${BASE}/ajustes${consulta({ lojaId })}`),
  mudarAjustes: (corpo: ComVersao & Partial<ValoresDosAjustes>) => mandar<AjustesDoSalao>('/ajustes', corpo),

  /** Os recados de quem entrou, em Tarefas. */
  paraMim: () => pedir<RecadosParaMim>(`${BASE}/para-mim`),
  vi: (recado: string) => mandar<RecadosParaMim>(`/para-mim/${id(recado)}/vi`, {}),
};

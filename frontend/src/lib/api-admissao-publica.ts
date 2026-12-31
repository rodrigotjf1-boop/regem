// CLIENTE DA PÁGINA DO LINK SEGURO DA ADMISSÃO (`/a/<código>`; frente 2 da contratação, migs 582 e 583; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Admissão", linhas 2631–2745). A pessoa contratada abre o link que
// chegou no WhatsApp dela — sem login: a prova é o código do link. Fica fora do `api.ts` (arquivo de todos) e repete o
// essencial do `pub` dele: a origem da API pela MESMA função (`apiBase`, V58), sem cookie nem cabeçalho de sessão
// (`credentials: 'omit'` — a página não é de quem está logado no Regem), sem cache, o 429 em português (ERR-514) e o erro
// com o `code` e o CAMPO do servidor (`details.campo`) para a página apontar onde corrigir.
//
// Nada fica guardado no aparelho (CI-16, CI-18): nem localStorage nem IndexedDB — os dados vão direto à nuvem no
// "Mandar tudo para a loja", e as fotos do documento uma a uma, cada uma na hora em que é escolhida.
import { ApiError, MSG_MUITAS_CHAMADAS, apiBase } from './api';

export type VinculoDaAdmissao = 'intermitente' | 'clt_12x36' | 'clt_5x2';
export type TipoDoDocumentoDaPessoa = 'doc_frente' | 'doc_verso';
export type TipoDaChavePix = 'celular' | 'cpf' | 'email' | 'aleatoria';

/** O que a página precisa para abrir (`GET /publico/admissao/:codigo`). Nunca traz os dados da pessoa. */
export type PaginaDoLink = {
  /** `vencido` também para o código errado, o que não existe e a admissão encerrada (o servidor não diz se existe). */
  situacao: 'aberto' | 'enviado' | 'vencido';
  loja: string | null;
  primeiroNome: string | null;
  venceEm: string | null;
  vinculo: VinculoDaAdmissao | null;
  /** Só o intermitente recebe por Pix (o passo da chave some na CLT). */
  pedePix: boolean;
  documentosEnviados: TipoDoDocumentoDaPessoa[];
  /** A frente chegou em PDF (pelos bytes): o verso pode faltar. */
  frenteEmPdf: boolean;
  /** Com as vagas em ordem (CV-14), a conversa não perguntou da condução: quem quer o vale responde aqui. */
  pedeConducao?: boolean;
};

/** Como a pessoa vai até a loja: o tempo, quantas conduções, o gasto do dia em centavos e a volta à noite. */
export type ConducaoDoLink = {
  tempo: 'ate_15' | '15_30' | '30_60' | 'mais_60';
  conducoes: number;
  gastoCentavos: number;
  volta: 'tem' | 'nao_tem' | 'nao_sei';
};

export type EnderecoDoLink = {
  cep: string;
  logradouro: string;
  numero: string;
  complemento: string | null;
  bairro: string | null;
  cidade: string;
  /** O código do município do IBGE (7 números) — vem do CEP; o eSocial exige. */
  codMunicipio: string;
  uf: string;
};

/** Os tipos de deficiência do S-2200 (`infoDeficiencia`): física, visual, auditiva, mental, intelectual e reabilitado. */
export type DeficienciaDoLink = {
  fisica: boolean;
  visual: boolean;
  auditiva: boolean;
  mental: boolean;
  intelectual: boolean;
  reabilitado: boolean;
  observacao?: string;
};

/** O dependente do S-2200 (`dependente`): o tipo da Tabela 07 (01, 03 ou 99), o nome, o nascimento e as três respostas. */
export type DependenteDoLink = {
  tipo: '01' | '03' | '99';
  nome: string;
  nascimento: string;
  cpf: string | null;
  irrf: boolean;
  salarioFamilia: boolean;
  incapaz: boolean;
  /** Só no "99" (agregado/outros): quem é. */
  descricao?: string;
};

/** O corpo do "Mandar tudo para a loja" (`POST /publico/admissao/:codigo`) — só os campos que o servidor lê (V158). */
export type CorpoDoLink = {
  cpf: string;
  /** O PIS (11 números), `null` sem ele — o servidor o pede só com o relógio REP-C da Portaria 1.510 na loja. */
  pis: string | null;
  nomeCivil: string;
  nomeSocial: string | null;
  sexo: 'M' | 'F';
  nascimento: string;
  racaCor: number;
  grauInstr: string;
  estadoCivil: number | null;
  paisNascimento: string;
  paisNacionalidade: string;
  endereco: EnderecoDoLink;
  /** `null` = não tem. */
  deficiencia: DeficienciaDoLink | null;
  dependentes: DependenteDoLink[];
  /** Só no intermitente; na CLT o campo não vai. */
  pix?: { tipo: TipoDaChavePix; chave: string; consentimento: boolean };
  vt: { quer: boolean; meios: string[]; conducao?: ConducaoDoLink };
  termoImagem: boolean;
};

export type RespostaDoEnvio = { ok: true; situacao: 'enviado'; primeiroNome: string | null };

/** O campo que o servidor apontou na recusa (400 `{ message, campo, code }`), ou nulo. */
export function campoDoErro(e: unknown): string | null {
  const d = e instanceof ApiError ? (e.details as { campo?: unknown } | undefined) : undefined;
  return d && typeof d.campo === 'string' && d.campo ? d.campo : null;
}

const MSG_SEM_CONEXAO = 'Sem conexão com o Regem. Confira a internet e tente de novo.';
const MSG_ARQUIVO_GRANDE = 'O arquivo passa de 5 MB. Tire a foto de novo ou mande um arquivo menor.';

async function pedir<T>(caminho: string, opcoes: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/publico/admissao/${caminho}`, {
      ...opcoes,
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new ApiError({ status: 0, code: 'NETWORK', message: MSG_SEM_CONEXAO });
  }
  if (res.status === 429) throw new ApiError({ status: 429, code: 'MUITAS_CHAMADAS', message: MSG_MUITAS_CHAMADAS });
  if (!res.ok) {
    const corpo: any = await res.json().catch(() => ({}));
    if (res.status === 413) throw new ApiError({ status: 413, code: 'ADMISSAO_ARQUIVO_GRANDE', message: MSG_ARQUIVO_GRANDE });
    const msg = Array.isArray(corpo?.message) ? corpo.message.join('; ') : corpo?.message;
    throw new ApiError({
      status: res.status,
      message: typeof msg === 'string' && msg ? msg : `Erro ${res.status}`,
      code: typeof corpo?.code === 'string' ? corpo.code : undefined,
      details: { campo: typeof corpo?.campo === 'string' ? corpo.campo : undefined },
    });
  }
  return (await res.json()) as T;
}

const doCodigo = (codigo: string) => encodeURIComponent(codigo);

/** Abre a página: a loja, o primeiro nome, o vínculo e o que já foi mandado. A 1ª abertura fica no histórico da loja. */
export function lerPagina(codigo: string): Promise<PaginaDoLink> {
  return pedir<PaginaDoLink>(doCodigo(codigo));
}

/** A frente ou o verso do documento, na hora em que a pessoa escolhe (o servidor confere os bytes e guarda cifrado). */
export function mandarDocumento(codigo: string, tipo: TipoDoDocumentoDaPessoa, arquivo: File): Promise<{ ok: true; tipo: TipoDoDocumentoDaPessoa }> {
  const corpo = new FormData();
  corpo.append('tipo', tipo);
  corpo.append('arquivo', arquivo);
  // Sem o Content-Type: o navegador põe o `multipart/form-data` com a fronteira.
  return pedir(`${doCodigo(codigo)}/documento`, { method: 'POST', body: corpo });
}

/** O "Mandar tudo para a loja": os dados de uma vez. 400 traz o campo; 409, o código (vencido, já chegou, CPF da loja). */
export function mandarDados(codigo: string, corpo: CorpoDoLink): Promise<RespostaDoEnvio> {
  return pedir<RespostaDoEnvio>(doCodigo(codigo), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
  });
}

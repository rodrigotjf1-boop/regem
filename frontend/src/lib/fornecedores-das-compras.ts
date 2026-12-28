// O FORNECEDOR, COM AS COMPRAS LIGADAS (fase F4; protótipo `mockups/regem-compras-e-fornecedores.html`, "Fornecedores", CF-13 a CF-15): o que a
// porta `/compras-prontas/fornecedores` devolve e as regras puras de Cadastros › Fornecedores. O atraso, a licença e as frases são contas do servidor
// (V74), e nada daqui tem valor em R$. O `npm run check:compras-entrega` compara com a porta.
import { emailValido, telefoneValido } from './br';
import type { DiferencaNaLista } from './diferencas-da-entrega';
import type { EnvioNaTela } from './envio-ao-fornecedor';

// ─── O que a porta devolve ───────────────────────────────────────────────────

export type SituacaoNoCadastro = 'atrasa' | 'errado' | 'licenca' | 'ok';
export type FornecedorNaLista = {
  id: string;
  nome: string;
  /** Nulo: nenhum produto do estoque está ligado a ele. */
  vende: string | null;
  /** "segunda, quarta e sexta, às 08:00". Nulo: ninguém disse. */
  entrega: string | null;
  como: string;
  licenca: { nome: string; tom: 'neutral' | 'gold' | 'warn' | 'crit' | 'ok'; sub: string };
  situacoes: SituacaoNoCadastro[];
  selos: { nome: string; tom: 'warn' | 'gold' | 'ok' | 'neutral' }[];
};
export type ListaDeFornecedores = { faixa: { titulo: string; texto: string } | null; itens: FornecedorNaLista[] };
export type AcaoNoFornecedor = 'pedir_licenca' | 'guardar_licenca' | 'tirar_licenca' | 'pedir_hora' | 'ficha' | 'contato';
export type FornecedorNaGaveta = FornecedorNaLista & {
  topo: { tom: 'warn' | 'gold' | 'ok'; titulo: string; texto: string };
  /** Da mais nova para a mais antiga. `loja`: só para quem olha mais de uma. */
  entregas: { itens: { dia: string; hora: string; selo: string; atrasou: boolean; loja: string | null }[]; frase: string };
  diferencas: Pick<DiferencaNaLista, 'id' | 'titulo' | 'produto' | 'dia' | 'selo' | 'tom'>[];
  licencaGuardada: { id: string; numero: string | null; validade: string | null; vale: string; foto: string; guardou: string } | null;
  /** `disse`: a pessoa respondeu. Senão, é a conta que olha o que ele vende. */
  alimento: { vende: boolean; disse: boolean };
  /** Nula para quem não vende alimento. */
  regraDaLicenca: string | null;
  outraHora: { combinado: string; proposta: string } | null;
  ficha: { versao: number; criterio: string | null };
  contato: { versao: string; nome: string | null; email: string | null; telefone: string | null };
  /** Por onde o pedido vai hoje. Nulo: por nenhum canal, e `semCanal` diz por quê. */
  recebePor: { quem: string; onde: string } | null;
  semCanal: string[];
  recados: { licenca: EnvioNaTela | null; hora: EnvioNaTela | null };
  acoes: AcaoNoFornecedor[];
};
/** O contato antigo recebeu o aviso? A frase já vem inteira. */
export type AvisoDaTroca = { saiu: boolean; texto: string };
export type ContatoMudado = { fornecedor: FornecedorNaGaveta; aviso: AvisoDaTroca | null };

// ─── A lista ─────────────────────────────────────────────────────────────────

/** As situações, na ordem da tela. */
export const SITUACOES_NO_CADASTRO: readonly { id: SituacaoNoCadastro; rotulo: string; tom?: 'aviso' }[] = [
  { id: 'atrasa', rotulo: 'Costuma atrasar', tom: 'aviso' },
  { id: 'errado', rotulo: 'Entrega errado', tom: 'aviso' },
  { id: 'licenca', rotulo: 'Licença pede você', tom: 'aviso' },
  { id: 'ok', rotulo: 'Em dia' },
];
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
/** "Segunda, quarta e sexta, às 08:00" */
export const entregaNaLista = (f: Pick<FornecedorNaLista, 'entrega'>): string => (f.entrega ? maiuscula(f.entrega) : 'Sem dia de entrega');

/** A linha do cadastro: a leitura das compras, ou só o nome, para quem ela ainda não trouxe (o que acabou de ser cadastrado). */
export type LinhaDoCadastro = { id: string; nome: string; f: FornecedorNaLista | null };
/** O cadastro manda em quem aparece: o excluído some na hora, e o novo aparece antes de a leitura das compras voltar. */
export function comOCadastro(itens: readonly FornecedorNaLista[], cadastrados: readonly { id: string; nome: string }[]): LinhaDoCadastro[] {
  const nomes = new Map(cadastrados.map((c) => [c.id, c.nome]));
  const lidos = new Set(itens.map((f) => f.id));
  return [
    ...itens.filter((f) => nomes.has(f.id)).map((f) => ({ id: f.id, nome: nomes.get(f.id) as string, f })),
    ...cadastrados.filter((c) => !lidos.has(c.id)).map((c) => ({ id: c.id, nome: c.nome, f: null })),
  ];
}
/** O texto que a busca da lista lê. */
export const textoDoFornecedor = (l: LinhaDoCadastro): string => [l.nome, l.f?.vende].filter(Boolean).join(' ');

// ─── A licença ───────────────────────────────────────────────────────────────

export const NUMERO_DA_LICENCA_MAXIMO = 60;
export const CRITERIO_MAXIMO = 500;
export type CamposDaLicenca = { numero: string; validade: string; semPrazo: boolean; foto: string };
export type ErrosDaLicenca = Partial<Record<'validade' | 'foto', string>>;

/** O diálogo abre com a que está guardada: quem corrige muda um campo, e quem recebeu a nova troca a foto e o dia. */
export const licencaDeInicio = (l: FornecedorNaGaveta['licencaGuardada']): CamposDaLicenca => ({
  numero: l?.numero ?? '', validade: l?.validade ?? '', semPrazo: !!l && l.validade === null, foto: l?.foto ?? '',
});
export function corpoDaLicenca(c: CamposDaLicenca, vista: string | null) {
  const erros: ErrosDaLicenca = {};
  if (!c.foto) erros.foto = 'Ponha a foto da licença.';
  if (!c.semPrazo && !c.validade) erros.validade = 'Diga até quando ela vale, ou marque que ela não tem prazo escrito.';
  if (Object.keys(erros).length) return { erros };
  return { corpo: { licencaVista: vista, numero: c.numero.trim() || null, validade: c.semPrazo ? null : c.validade, foto: c.foto } };
}
export type CorpoDaLicenca = NonNullable<ReturnType<typeof corpoDaLicenca>['corpo']>;
export const mesmaLicenca = (l: FornecedorNaGaveta['licencaGuardada'], c: CamposDaLicenca): boolean =>
  !!l && l.foto === c.foto && (l.numero ?? '') === c.numero.trim() && l.validade === (c.semPrazo ? null : c.validade);
/** Guardar a que já venceu não resolve: a tela diz antes. */
export const licencaJaVenceu = (c: Pick<CamposDaLicenca, 'validade' | 'semPrazo'>, hoje: string): boolean => !c.semPrazo && !!c.validade && c.validade < hoje;

// ─── O contato ───────────────────────────────────────────────────────────────

export type CamposDoContato = { nome: string; telefone: string; email: string };
export type ErrosDoContato = Partial<Record<'telefone' | 'email', string>>;
const digitos = (t: string | null | undefined): string => (t ?? '').replace(/\D/g, '');

export const contatoDeInicio = (f: Pick<FornecedorNaGaveta, 'contato'>): CamposDoContato => ({
  nome: f.contato.nome ?? '', telefone: f.contato.telefone ?? '', email: f.contato.email ?? '',
});
/** O telefone se compara pelos números: a máscara não é mudança. */
export const mesmoContato = (f: Pick<FornecedorNaGaveta, 'contato'>, c: CamposDoContato): boolean =>
  (f.contato.nome ?? '').trim() === c.nome.trim() && digitos(f.contato.telefone) === digitos(c.telefone) && (f.contato.email ?? '').trim().toLowerCase() === c.email.trim().toLowerCase();
export function errosDoContato(c: CamposDoContato): ErrosDoContato {
  const erros: ErrosDoContato = {};
  if (c.telefone.trim() && !telefoneValido(c.telefone)) erros.telefone = 'Confira o número, com o DDD.';
  if (c.email.trim() && !emailValido(c.email)) erros.email = 'Confira o e-mail.';
  return erros;
}
/** O formulário inteiro vai: o que ficou em branco se tira do cadastro. */
export const corpoDoContato = (c: CamposDoContato, versao: string, pin: string) => ({
  versao, nome: c.nome.trim(), telefone: c.telefone.trim(), email: c.email.trim(), ...(pin ? { pin } : {}),
});
export type CorpoDoContato = ReturnType<typeof corpoDoContato>;

// ─── O que se pede a ele ─────────────────────────────────────────────────────

export type PedidoAoFornecedor = Extract<AcaoNoFornecedor, 'pedir_licenca' | 'pedir_hora'>;
/** O que vai no pé da gaveta: a licença que falta vem antes da hora, e o outro fica na parte dele. */
export const pedidoDoPe = (f: Pick<FornecedorNaGaveta, 'acoes'>): PedidoAoFornecedor | null =>
  f.acoes.includes('pedir_licenca') ? 'pedir_licenca' : f.acoes.includes('pedir_hora') ? 'pedir_hora' : null;

const foi = (e: EnvioNaTela | null): boolean => !!e && e.situacao !== 'nao_saiu' && e.situacao !== 'nao_entregue';
export function nomeDoPedido(qual: PedidoAoFornecedor, f: Pick<FornecedorNaGaveta, 'licencaGuardada' | 'recados'>): string {
  if (qual === 'pedir_hora') return foi(f.recados.hora) ? 'Pedir outra hora de novo' : 'Pedir outra hora';
  if (f.licencaGuardada) return 'Pedir a licença nova';
  return foi(f.recados.licenca) ? 'Pedir a licença de novo' : 'Pedir a licença';
}

// ─── O formulário do cadastro ────────────────────────────────────────────────

/** `contas`: a conferência das contas a pagar está ligada, e com ela "Como ele recebe". */
type OQueEstaLigado = { contas: boolean; compras: boolean };
/** O que o formulário não muda: com isto se confere uma cobrança, e é para onde vão os pedidos. O servidor recusa a troca feita por ali. */
export const camposForaDoFormulario = ({ contas, compras }: OQueEstaLigado): string[] => [...(contas ? ['cnpj'] : []), ...(contas || compras ? ['telefone', 'email'] : [])];
export function ondeMudam({ contas, compras }: OQueEstaLigado): string | null {
  if (compras)
    return `O telefone e o e-mail são para onde vão os pedidos: só o presidente muda, em "Mudar o contato", com o PIN de aprovação.${contas ? ' O CNPJ muda em "Como ele recebe".' : ''}`;
  return contas ? 'O CNPJ, o telefone e o e-mail mudam em "Como ele recebe", com o PIN de aprovação: é com eles que o Regem confere cada cobrança.' : null;
}

// ─── O que a recusa traz junto ───────────────────────────────────────────────

/** O fornecedor de agora, quando alguém mexeu nele enquanto a pessoa lia. */
export function fornecedorDaRecusa(details: unknown): FornecedorNaGaveta | null {
  const f = (details as { fornecedor?: FornecedorNaGaveta } | null | undefined)?.fornecedor;
  return f && typeof f === 'object' && Array.isArray(f.acoes) && !!f.entregas ? f : null;
}

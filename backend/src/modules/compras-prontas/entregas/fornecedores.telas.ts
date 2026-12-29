import type { AuthUser } from '../../../auth/auth-user';
import { pode } from '../../../auth/permissoes';
import { agoraNaLoja, ehPresidente, type Loja } from '../compras-prontas.comum';
import { DE_PE } from '../envio/envio';
import type { EnvioNaTela } from '../envio/envio.telas';
import { diaBr } from '../quanto-pedir.textos';
import { diaComAno } from './diferenca.textos';
import type { DiferencaNaLista } from './diferencas.telas';
import type { EntregaLida } from './entregas.leitura';
import {
  atrasadas, LICENCA_PEDE, medirAsEntregas, situacaoDaLicenca, situacoesDoFornecedor, umaHoraAntes, ULTIMAS_PARA_ERRADAS, veioErrada, vendeAlimento,
  type EntregaMedida, type OQueEleVende, type SituacaoDoFornecedor,
} from './fornecedor';
import {
  combinado, COMO_CONTO, comoEntrega, entregaPorExtenso, faixaDasLicencas, licencaPorExtenso, oQueVende, REGRA_DA_LICENCA, SELO_DO_FORNECEDOR, semMedida, topoDoFornecedor,
  type Licenca,
} from './fornecedor.textos';
import type { Diferente, FornecedorLido, RecadoMandado } from './fornecedores.leitura';

// O FORNECEDOR COMO A PESSOA O VÊ, na lista e na gaveta de Cadastros › Fornecedores, e o que ela pode fazer agora. Sem banco e sem valor em reais: a
// mesma função decide a situação, os botões e a recusa da porta (V74).

/** O que o banco tem deste fornecedor. As entregas vêm da mais antiga para a mais nova. */
export type DoFornecedor = {
  f: FornecedorLido;
  itens: readonly OQueEleVende[];
  entregas: readonly EntregaLida[];
  diferentes: readonly Diferente[];
  recados: readonly RecadoMandado[];
};

export type Vista = DoFornecedor & {
  alimento: boolean;
  medidas: (EntregaMedida & { lojaId: string })[];
  entregou: boolean;
  /** Quantas das últimas `de` entregas vieram diferentes. */
  erradas: number;
  de: number;
  licenca: Licenca;
  /** Quando a licença foi pedida pela última vez, se ninguém a guardou depois disso. */
  pedidaEm: string | null;
  situacoes: SituacaoDoFornecedor[];
};

const documento = (d: { origem: string; documentoId: string }): string => `${d.origem} ${d.documentoId}`;

export function olhar(d: DoFornecedor, o: { hoje: string; pedeLicenca: boolean }): Vista {
  const { f } = d;
  const medidas = medirAsEntregas(d.entregas, f.entrega, f.entregaDesde);
  const ultimas = d.entregas.slice(-ULTIMAS_PARA_ERRADAS);
  const ruins = new Set(d.diferentes.filter(veioErrada).map(documento));
  const erradas = ultimas.filter((e) => ruins.has(documento(e))).length;
  const alimento = vendeAlimento(f.alimento, d.itens);
  const licenca: Licenca = { ...situacaoDaLicenca({ vendeAlimento: alimento, licenca: f.licenca, hoje: o.hoje }), validade: alimento ? (f.licenca?.validade ?? null) : null };
  const pedida = d.recados.find((r) => r.recado === 'licenca' && DE_PE.includes(r.situacao));
  return {
    ...d, alimento, medidas, erradas, de: ultimas.length, licenca,
    entregou: f.vendeu || d.entregas.length > 0,
    pedidaEm: pedida && (!f.licenca || pedida.em > f.licenca.em) ? pedida.em : null,
    situacoes: situacoesDoFornecedor({ atrasos: atrasadas(medidas).length, erradas, licenca: licenca.situacao, pedeLicenca: o.pedeLicenca }),
  };
}

/** Quem pede alguém vem antes. Entre as licenças, a que vence primeiro. */
const ORDEM: Readonly<Record<SituacaoDoFornecedor, number>> = { atrasa: 0, licenca: 1, errado: 2, ok: 3 };
const peso = (v: Vista): number => Math.min(...v.situacoes.map((s) => ORDEM[s]));
const prazo = (v: Vista): number => (peso(v) === ORDEM.licenca ? (v.licenca.dias ?? Number.MAX_SAFE_INTEGER) : 0);
export const porUrgencia = (a: Vista, b: Vista): number => peso(a) - peso(b) || prazo(a) - prazo(b) || a.f.nome.localeCompare(b.f.nome, 'pt-BR') || (a.f.id < b.f.id ? -1 : 1);

// ─── O que a pessoa pode fazer ───────────────────────────────────────────────

export type Acao = 'pedir_licenca' | 'guardar_licenca' | 'tirar_licenca' | 'pedir_hora' | 'ficha' | 'contato';

export function acoesDoFornecedor(v: Vista, u: Pick<AuthUser, 'categoria' | 'permissoes'>): Acao[] {
  const presidente = ehPresidente(u);
  if (!presidente && u.categoria !== 'gerente') return [];
  // O recado sai pelo caminho dos pedidos, e pede a mesma permissão dele.
  const manda = presidente || pode(u.permissoes, 'estoque', 'criar');
  return [
    ...(manda && LICENCA_PEDE.includes(v.licenca.situacao) ? (['pedir_licenca'] as const) : []),
    ...(manda && v.situacoes.includes('atrasa') && v.f.entrega?.entregaAs ? (['pedir_hora'] as const) : []),
    ...(v.alimento ? (['guardar_licenca'] as const) : []),
    ...(v.f.licenca ? (['tirar_licenca'] as const) : []),
    'ficha' as const,
    ...(presidente ? (['contato'] as const) : []),
  ];
}

// ─── A lista ─────────────────────────────────────────────────────────────────

type Selo = { nome: string; tom: 'warn' | 'gold' | 'ok' | 'neutral' };
export type FornecedorNaLista = {
  id: string;
  nome: string;
  /** Nulo: nenhum produto do estoque está ligado a ele. */
  vende: string | null;
  /** "segunda, quarta e sexta, às 08:00". Nulo: ninguém disse. */
  entrega: string | null;
  como: string;
  licenca: { nome: string; tom: 'neutral' | 'gold' | 'warn' | 'crit' | 'ok'; sub: string };
  situacoes: SituacaoDoFornecedor[];
  selos: Selo[];
};

function licencaNaLista(v: Vista, fuso: string | null): FornecedorNaLista['licenca'] {
  const l = licencaPorExtenso(v.licenca);
  return v.licenca.situacao === 'nao_mandou' && v.pedidaEm ? { ...l, sub: `Pedida em ${diaBr(agoraNaLoja(fuso, new Date(v.pedidaEm)).dia)}` } : l;
}

export const naLista = (v: Vista, fuso: string | null): FornecedorNaLista => ({
  id: v.f.id, nome: v.f.nome, vende: oQueVende(v.itens), entrega: v.f.entrega ? combinado(v.f.entrega) : null, como: comoEntrega(v), licenca: licencaNaLista(v, fuso),
  situacoes: v.situacoes, selos: [...v.situacoes.map((s) => SELO_DO_FORNECEDOR[s]), ...(v.entregou ? [] : [{ nome: 'Novo', tom: 'neutral' as const }])],
});

export type ListaDeFornecedores = { faixa: { titulo: string; texto: string } | null; itens: FornecedorNaLista[] };
export function listaNaTela(vistas: readonly Vista[], fuso: string | null): ListaDeFornecedores {
  const emOrdem = [...vistas].sort(porUrgencia);
  return {
    faixa: faixaDasLicencas(emOrdem.filter((v) => v.situacoes.includes('licenca')).map((v) => ({ nome: v.f.nome, licenca: v.licenca }))),
    itens: emOrdem.map((v) => naLista(v, fuso)),
  };
}

// ─── A gaveta ────────────────────────────────────────────────────────────────

export type FornecedorNaGaveta = FornecedorNaLista & {
  topo: { tom: 'warn' | 'gold' | 'ok'; titulo: string; texto: string };
  entregas: {
    /** Da mais nova para a mais antiga. `loja`: só para quem olha mais de uma. */
    itens: { dia: string; hora: string; selo: string; atrasou: boolean; loja: string | null }[];
    /** Como a conta é feita; sem entrega medida, o que falta para medir. */
    frase: string;
  };
  diferencas: Pick<DiferencaNaLista, 'id' | 'titulo' | 'produto' | 'dia' | 'selo' | 'tom'>[];
  licencaGuardada: { id: string; numero: string | null; validade: string | null; vale: string; foto: string; guardou: string } | null;
  /** `disse`: a pessoa respondeu; senão, é a conta que olha o que ele vende. */
  alimento: { vende: boolean; disse: boolean };
  /** Nula para quem não vende alimento. */
  regraDaLicenca: string | null;
  /** O que o recado "Pedir outra hora" leva. */
  outraHora: { combinado: string; proposta: string } | null;
  ficha: { versao: number; criterio: string | null };
  contato: { versao: string; nome: string | null; email: string | null; telefone: string | null };
  /** Por onde o pedido vai hoje, ou o que falta para ir. */
  recebePor: { quem: string; onde: string } | null;
  semCanal: string[];
  /** O último recado de cada tipo, com o que ele respondeu. */
  recados: { licenca: EnvioNaTela | null; hora: EnvioNaTela | null };
  acoes: Acao[];
};

export type ParaAGaveta = {
  u: Pick<AuthUser, 'categoria' | 'permissoes'>;
  /** As lojas à vista. */
  lojas: readonly Loja[];
  hoje: string;
  /** O estado da loja: a regra da licença de São Paulo tem data. */
  uf: string | null;
  diferencas: FornecedorNaGaveta['diferencas'];
  recebe: Pick<FornecedorNaGaveta, 'recebePor' | 'semCanal'>;
  recados: FornecedorNaGaveta['recados'];
};

export function naGaveta(v: Vista, o: ParaAGaveta): FornecedorNaGaveta {
  const { f } = v;
  const { fuso } = o.lojas[0];
  const l = f.licenca;
  return {
    ...naLista(v, fuso),
    topo: topoDoFornecedor({ situacao: v.situacoes[0], medidas: v.medidas, erradas: v.erradas, de: v.de, licenca: v.licenca, novo: !v.entregou }),
    entregas: {
      itens: [...v.medidas].reverse().map((e) => ({ ...entregaPorExtenso(e), loja: o.lojas.length > 1 ? (o.lojas.find((x) => x.id === e.lojaId)?.nome ?? null) : null })),
      frase: v.medidas.length ? COMO_CONTO(f.entrega) : semMedida({ entregou: v.entregou, entrega: f.entrega }),
    },
    diferencas: o.diferencas,
    licencaGuardada: l
      ? {
          id: l.id, numero: l.numero, validade: l.validade, vale: l.validade ? diaComAno(l.validade) : 'Sem prazo escrito', foto: l.fotoRef,
          guardou: `${l.quem ? `${l.quem}, em` : 'Em'} ${diaBr(agoraNaLoja(fuso, new Date(l.em)).dia)}`,
        }
      : null,
    alimento: { vende: v.alimento, disse: f.alimento !== null },
    regraDaLicenca: v.alimento ? REGRA_DA_LICENCA(o.uf, o.hoje) : null,
    outraHora: f.entrega?.entregaAs ? { combinado: combinado(f.entrega), proposta: umaHoraAntes(f.entrega.entregaAs) } : null,
    ficha: { versao: f.fichaVersao, criterio: f.criterio },
    contato: { versao: f.versao, nome: f.contato, email: f.email, telefone: f.telefone },
    ...o.recebe,
    recados: o.recados,
    acoes: acoesDoFornecedor(v, o.u),
  };
}

'use client';

import { useEffect, useState } from 'react';
import { ClipboardList, Pencil, Trash2 } from 'lucide-react';
import { TOM_DO_SELO } from '@/lib/diferencas-da-entrega';
import { SITUACOES_NO_CADASTRO, comOCadastro, entregaNaLista, textoDoFornecedor, type FornecedorNaLista, type LinhaDoCadastro, type ListaDeFornecedores } from '@/lib/fornecedores-das-compras';
import { Button } from '@/components/ui/button';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, Situacoes, TituloLista, Vazio, semAcento, texto2, type Acao, type Coluna, type Situacao } from '@/components/ui/lista';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import type { Leitura } from '@/components/relatorios/leitura';
import { GavetaDoFornecedor } from './gaveta-do-fornecedor';

// CADASTROS › FORNECEDORES com as compras ligadas (protótipo `mockups/regem-compras-e-fornecedores.html`, "Fornecedores"; CF-13 a CF-15): os mesmos do
// cadastro, com quem costuma atrasar, quem entrega errado e de quem falta a licença. O cadastro manda em quem aparece; as contas e as frases são do
// servidor, que refaz tudo a cada leitura.

export const ID_DOS_FORNECEDORES = 'fornecedores-titulo';
const SITUACOES: Situacao<LinhaDoCadastro>[] = SITUACOES_NO_CADASTRO.map(({ id, rotulo, tom }) => ({ rotulo, filtro: (l) => !!l.f?.situacoes.includes(id), tom }));
const pedeAlguem = (l: LinhaDoCadastro): boolean => !!l.f && !l.f.situacoes.includes('ok');

/** O que acabou de ser cadastrado aparece antes de a leitura das compras voltar. */
const lido = (l: LinhaDoCadastro, mostrar: (f: FornecedorNaLista) => React.ReactNode): React.ReactNode => (l.f ? mostrar(l.f) : <span className={texto2}>Ainda não li</span>);
const ComApoio = ({ texto, apoio }: { texto: string; apoio: string }) => (
  <>
    <span className="block break-words">{texto}</span>
    {apoio && <span className={`block break-words text-xs ${texto2}`}>{apoio}</span>}
  </>
);
const COLUNAS: Coluna<LinhaDoCadastro>[] = [
  { titulo: 'Fornecedor', celula: (l) => <NomeComApoio nome={l.nome} apoio={l.f?.vende} /> },
  { titulo: 'Entrega', celula: (l) => lido(l, (f) => <ComApoio texto={entregaNaLista(f)} apoio={f.como} />) },
  { titulo: 'Licença sanitária', celula: (l) => lido(l, (f) => <ComApoio texto={f.licenca.nome} apoio={f.licenca.sub} />) },
  {
    titulo: 'Situação',
    celula: (l) => lido(l, (f) => <span className="inline-flex flex-wrap justify-end gap-1 xl:justify-start">{f.selos.map((s) => <Selo key={s.nome} tom={TOM_DO_SELO[s.tom]}>{s.nome}</Selo>)}</span>),
  },
];

export function FornecedoresDasCompras({ leitura, lista, cadastrados, comoRecebe, excluindo, aoEditar, aoExcluir, aoMudarCadastro }: {
  leitura: Leitura<ListaDeFornecedores>;
  /** A última leitura boa. */
  lista: ListaDeFornecedores;
  cadastrados: readonly { id: string; nome: string }[];
  comoRecebe: boolean;
  /** O que está saindo do cadastro agora. */
  excluindo: string | null;
  aoEditar?: (id: string) => void;
  aoExcluir?: (id: string) => void;
  /** Mudou o que o cadastro também mostra: ele relê, e a lista vai junto. */
  aoMudarCadastro: () => void;
}) {
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const [aberto, setAberto] = useState<{ id: string; nome: string } | null>(null);

  // `?fornecedor=<id>` abre direto: é por onde um aviso manda a pessoa.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('fornecedor');
    if (!id) return;
    setAberto({ id, nome: 'Fornecedor' });
    // O endereço já foi atendido: recarregar a página não abre a gaveta de novo.
    window.history.replaceState(null, '', `${window.location.pathname}?secao=fornecedor`);
  }, []);

  const linhas = comOCadastro(lista.itens, cadastrados);
  const b = semAcento(busca);
  const base = linhas.filter((l) => !b || semAcento(textoDoFornecedor(l)).includes(b));
  const naTela = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  const filtrando = !!busca.trim() || sit >= 0;
  const limpar = () => {
    setBusca('');
    setSit(-1);
  };
  const acoes = (l: LinhaDoCadastro): Acao<LinhaDoCadastro>[] => [
    { rotulo: 'Abrir', icone: ClipboardList, aoClicar: (x) => setAberto({ id: x.id, nome: x.nome }), tom: pedeAlguem(l) ? 'primaria' : undefined },
    ...(aoEditar ? [{ rotulo: 'Editar', icone: Pencil, aoClicar: (x: LinhaDoCadastro) => aoEditar(x.id) }] : []),
    ...(aoExcluir ? [{ rotulo: 'Excluir', icone: Trash2, aoClicar: (x: LinhaDoCadastro) => aoExcluir(x.id), tom: 'perigo' as const, ocupada: (x: LinhaDoCadastro) => excluindo === x.id }] : []),
  ];

  return (
    <section className="space-y-3" aria-labelledby={ID_DOS_FORNECEDORES}>
      <TituloLista id={ID_DOS_FORNECEDORES} titulo="Cadastrados" total={linhas.length} mostrando={naTela.length} um="fornecedor" varios="fornecedores" />
      {leitura.falhaAoAtualizar && (
        <Faixa tom="aviso" alerta titulo="Não consegui atualizar as entregas e as licenças." texto={`${leitura.falhaAoAtualizar} Aparecem as da última leitura.`}>
          <Button type="button" variant="outline" size="sm" className="mt-2 bg-card" onClick={leitura.recarregar} disabled={leitura.carregando}>
            {leitura.carregando ? 'Tentando…' : 'Tentar de novo'}
          </Button>
        </Faixa>
      )}
      {lista.faixa && <Faixa tom="marca" titulo={lista.faixa.titulo} texto={lista.faixa.texto} />}
      <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} todas={{ rotulo: 'Todos', filtro: () => true }} />
      <Filtros>
        <FiltroBusca id="fornecedores-busca" valor={busca} aoMudar={setBusca} placeholder="Nome ou o que ele vende" />
      </Filtros>
      {naTela.length === 0 ? (
        <Vazio aoLimpar={limpar} />
      ) : (
        <ListaDados legenda="Os fornecedores da empresa" linhas={naTela} chave={(l) => l.id} nome={(l) => l.nome} colunas={COLUNAS} acoes={acoes} />
      )}
      {filtrando && naTela.length > 0 && (
        <p><Button type="button" variant="outline" size="sm" onClick={limpar}>Limpar filtros</Button></p>
      )}
      {aberto && (
        <GavetaDoFornecedor key={aberto.id} id={aberto.id} nome={aberto.nome} comoRecebe={comoRecebe} voltarPara={ID_DOS_FORNECEDORES} aoFechar={() => setAberto(null)}
          aoMudar={(noCadastro) => (noCadastro ? aoMudarCadastro() : leitura.recarregar())} />
      )}
    </section>
  );
}

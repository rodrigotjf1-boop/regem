'use client';

import { useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { apiContratos } from '@/lib/api-contratos-da-loja';
import type { OpcoesDeVencimentos } from '@/lib/api-vencimentos';
import { comOsFiltros, contratosLigados, TOM_DA_FAIXA, TOM_DO_SELO, type ContratoNaLista, type ListaDosContratos, type SituacaoDoContrato } from '@/lib/contratos-da-loja';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, texto2, TituloLista, type Coluna } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { Linhas, Quadrinho, SemPartir } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { useFocoDeVolta } from '../fiscalizacao/pecas';
import { Carregando, DeAntes, NaoAbriu, useLista } from '../governo/leitura';
import { GavetaDoContrato } from './gaveta-do-contrato';
import { GuardarContrato } from './guardar-contrato';

// VENCIMENTOS › CONTRATOS (protótipo `mockups/regem-caixa-e-contratos.html`, "Contratos"; CX-10 a CX-14; mig 660): o aluguel, o seguro, os serviços, o que é emprestado, a
// marca e a proposta que espera resposta, cada um com a data que ainda dá para decidir. O servidor decide o que cada um vê: ao gerente chegam só a internet, os serviços e o
// que é emprestado da loja dele, e sem valor. Nada aqui assina, renova ou paga.

/** O título da parte: para cá volta o foco quando o que o tinha saiu da tela. */
export const TITULO_DOS_CONTRATOS = 'contratos-titulo';

const COLUNAS: Coluna<ContratoNaLista>[] = [
  { titulo: 'Contrato', celula: (c) => <NomeComApoio nome={c.nome} apoio={c.loja} />, classe: 'min-w-56' },
  { titulo: 'Com quem', celula: (c) => c.comQuem ?? <span className={texto2}>Falta dizer</span> },
  {
    titulo: 'A próxima data',
    celula: (c) => (
      <span className="block min-w-0">
        <SemPartir texto={c.quando} />
        {c.falta && <span className={`block text-xs ${texto2}`}>{c.falta}</span>}
      </span>
    ),
  },
  { titulo: 'Por mês', celula: (c) => (c.porMes ? <span className={/\d/.test(c.porMes) ? 'whitespace-nowrap font-mono' : texto2}>{c.porMes}</span> : <span className={texto2}>Não tem</span>) },
  {
    titulo: 'Situação',
    celula: (c) => (
      <Selo tom={TOM_DO_SELO[c.tom]} quebrar>
        {c.situacaoNome}
      </Selo>
    ),
  },
];
const TOM_DA_SITUACAO: Partial<Record<SituacaoDoContrato, 'aviso' | 'critico'>> = { agora: 'critico', ler: 'aviso', papel: 'aviso' };

export function ContratosDaLoja({ presidente, opcoes, inicial, aoMudarPapel, aoAjustar, aoIrAoAdvogado }: {
  presidente: boolean;
  /** Com o leitor de documentos ligado, é ele que lê o contrato fotografado. */
  opcoes: OpcoesDeVencimentos | null;
  /** O contrato que o endereço pediu para abrir. */
  inicial: string | null;
  /** Um papel mudou: a lista de Vencimentos lê de novo. */
  aoMudarPapel: () => void;
  aoAjustar: () => void;
  /** Onde o contato do advogado se muda, com as caixas do governo ligadas. */
  aoIrAoAdvogado?: () => void;
}) {
  const [vez, setVez] = useState(0);
  const [situacao, setSituacao] = useState<SituacaoDoContrato | null>(null);
  const [busca, setBusca] = useState('');
  const [tipo, setTipo] = useState('');
  const [aberto, setAberto] = useState<string | null>(inicial);
  const [guardando, setGuardando] = useState(false);
  const [vendoEncerrados, setVendoEncerrados] = useState(false);
  const semFiltros = useRef({}).current;
  const { l, carregar } = useLista(() => apiContratos.listar(), semFiltros, vez);
  const d = l.tipo === 'ok' && contratosLigados(l.v) ? l.v : null;
  const vouAgir = useFocoDeVolta(TITULO_DOS_CONTRATOS, l);
  const mudou = () => {
    vouAgir();
    setVez((n) => n + 1);
    aoMudarPapel();
  };
  const limpar = () => {
    setSituacao(null);
    setBusca('');
    setTipo('');
  };
  // Desligada no meio do caminho, ou uma resposta de outro formato: não é lista vazia.
  const falhou = l.tipo === 'erro' || (l.tipo === 'ok' && !d);

  return (
    <div className="space-y-5">
      <h2 id={TITULO_DOS_CONTRATOS} tabIndex={-1} className="sr-only">
        Contratos
      </h2>
      {presidente && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" className={BOTAO_DO_PE} onClick={() => setGuardando(true)}>
            Guardar um contrato
          </Button>
          <Button type="button" variant="outline" onClick={aoAjustar}>
            Ajustes
          </Button>
        </div>
      )}
      {l.tipo === 'lendo' && <Carregando oQue="Carregando os contratos…" />}
      {falhou && <NaoAbriu tentar={carregar}>Não consegui abrir os contratos agora. As datas estão guardadas, e os avisos continuam.</NaoAbriu>}
      {d && (
        <div className="space-y-5">
          {l.tipo === 'ok' && l.velha && <DeAntes tentar={carregar} />}
          {d.contratos.length === 0 ? (
            <EmptyState
              title="Nenhum contrato guardado"
              description={d.presidente ? 'Comece pelo aluguel. É o que mais custa esquecer.' : 'Quando o presidente guardar a internet, um serviço ou algo emprestado da sua loja, aparece aqui.'}
              action={
                d.encerrados > 0 ? (
                  <Button type="button" variant="outline" onClick={() => setVendoEncerrados(true)}>
                    Ver os que acabaram
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <AListaDosContratos
              d={d}
              situacao={situacao}
              busca={busca}
              tipo={tipo}
              aoEscolher={setSituacao}
              aoBuscar={setBusca}
              aoFiltrar={setTipo}
              aoLimpar={limpar}
              aoAbrir={setAberto}
              aoVerEncerrados={() => setVendoEncerrados(true)}
            />
          )}
        </div>
      )}

      {vendoEncerrados && !aberto && (
        <Encerrados
          vez={vez}
          aoAbrir={setAberto}
          aoFechar={() => {
            setVendoEncerrados(false);
            vouAgir();
          }}
        />
      )}
      {aberto && <GavetaDoContrato key={aberto} id={aberto} aoIrAoAdvogado={aoIrAoAdvogado} aoFechar={() => setAberto(null)} aoMudar={mudou} />}
      {guardando && presidente && <GuardarContrato opcoesDosPapeis={opcoes} aoAbrir={setAberto} aoFechar={() => setGuardando(false)} aoMudar={mudou} />}
    </div>
  );
}

function AListaDosContratos({ d, situacao, busca, tipo, aoEscolher, aoBuscar, aoFiltrar, aoLimpar, aoAbrir, aoVerEncerrados }: {
  d: ListaDosContratos;
  situacao: SituacaoDoContrato | null;
  busca: string;
  tipo: string;
  aoEscolher: (s: SituacaoDoContrato | null) => void;
  aoBuscar: (v: string) => void;
  aoFiltrar: (v: string) => void;
  aoLimpar: () => void;
  aoAbrir: (id: string) => void;
  aoVerEncerrados: () => void;
}) {
  const base = comOsFiltros(d.contratos, { busca, tipo });
  const linhas = situacao ? base.filter((c) => c.situacao === situacao) : base;
  // Cada situação conta sobre o que a busca e o tipo deixaram. A que não tem nenhum contrato some, menos a escolhida.
  const situacoes = d.situacoes.filter((s) => s.quantos > 0 || s.valor === situacao);
  return (
    <>
      {d.faixa && (
        <Faixa tom={TOM_DA_FAIXA[d.faixa.tom]} titulo={d.faixa.frase}>
          <span className="block break-words">
            <SemPartir texto={d.faixa.detalhe} />
          </span>
        </Faixa>
      )}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <Quadrinho id="contratos-pede" titulo="O que pede você" vazio={d.pede.length ? null : 'Nada espera você agora.'}>
          <Linhas
            itens={d.pede.map((p, i) => ({
              chave: `${p.contratoId}-${i}`,
              titulo: p.titulo,
              texto: p.detalhe,
              lado: (
                <Button type="button" size="sm" variant={i ? 'outline' : 'default'} aria-label={`Ver o contrato: ${p.titulo}`} onClick={() => aoAbrir(p.contratoId)}>
                  Ver
                </Button>
              ),
            }))}
          />
        </Quadrinho>
        <Quadrinho id="contratos-datas" titulo="As próximas datas" vazio={d.proximas.length ? null : 'Nenhuma data pela frente.'}>
          <Linhas itens={d.proximas.map((p) => ({ chave: p.contratoId, titulo: p.nome, texto: `${p.quando}. ${p.falta}.`, lado: null }))} />
        </Quadrinho>
      </div>

      <section className="space-y-3" aria-labelledby="contratos-lista">
        <TituloLista id="contratos-lista" titulo="Os contratos" total={d.contratos.length} mostrando={linhas.length} um="contrato" varios="contratos">
          {d.encerrados > 0 && (
            <Button type="button" variant="outline" size="sm" onClick={aoVerEncerrados}>
              Ver os que acabaram ({d.encerrados})
            </Button>
          )}
        </TituloLista>
        <SituacoesContadas
          todas={{ rotulo: 'Todos', n: base.length }}
          opcoes={situacoes.map((s) => ({ rotulo: s.nome, n: base.filter((c) => c.situacao === s.valor).length, tom: TOM_DA_SITUACAO[s.valor] }))}
          valor={situacoes.findIndex((s) => s.valor === situacao)}
          aoMudar={(i) => aoEscolher(i < 0 ? null : situacoes[i].valor)}
        />
        <Filtros>
          <FiltroBusca id="contratos-busca" valor={busca} aoMudar={aoBuscar} placeholder="Buscar pelo nome ou com quem é" />
          <FiltroSelect id="contratos-tipo" rotulo="Tipo" todos="Todos os tipos" opcoes={d.tipos.map((t) => ({ v: t.valor, rotulo: t.nome }))} valor={tipo} aoMudar={aoFiltrar} />
        </Filtros>
        {linhas.length === 0 ? (
          <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
            <b className="text-foreground">Nenhum contrato com esse filtro</b>
            Mude a busca, o tipo ou a situação.
            <Button type="button" variant="outline" size="sm" onClick={aoLimpar}>
              Limpar os filtros
            </Button>
          </Card>
        ) : (
          <ListaDados<ContratoNaLista>
            legenda={d.presidente ? 'Os contratos, o seguro e a marca, com a próxima data' : 'Os contratos da sua loja, com a próxima data'}
            linhas={linhas}
            chave={(c) => c.id}
            nome={(c) => `${c.nome}, ${c.loja}`}
            colunas={COLUNAS}
            acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (c) => aoAbrir(c.id), tom: 'primaria' }]}
          />
        )}
      </section>
    </>
  );
}

/** Os contratos que acabaram para a loja: não avisam mais, nem pesam no caixa. */
function Encerrados({ vez, aoAbrir, aoFechar }: { vez: number; aoAbrir: (id: string) => void; aoFechar: () => void }) {
  const semFiltros = useRef({}).current;
  const { l, carregar } = useLista(() => apiContratos.encerrados(), semFiltros, vez);
  return (
    <Gaveta
      titulo="Os que acabaram"
      aoFechar={aoFechar}
      fecharNoFundo
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-3 text-sm">
        <p className={texto2}>Estes contratos não avisam mais, nem entram no caixa. A história de cada um continua aqui.</p>
        {l.tipo === 'lendo' && <Carregando oQue="Carregando os que acabaram…" />}
        {l.tipo === 'erro' && <NaoAbriu tentar={carregar}>Não consegui abrir os que acabaram agora.</NaoAbriu>}
        {l.tipo === 'ok' &&
          (l.v.length ? (
            <Linhas
              itens={l.v.map((c) => ({
                chave: c.id,
                titulo: c.nome,
                texto: [c.tipoNome, c.loja, c.comQuem].filter(Boolean).join(' · '),
                lado: (
                  <Button type="button" size="sm" variant="outline" aria-label={`Abrir: ${c.nome}`} onClick={() => aoAbrir(c.id)}>
                    Abrir
                  </Button>
                ),
              }))}
            />
          ) : (
            <p>Nenhum contrato acabou.</p>
          ))}
      </div>
    </Gaveta>
  );
}

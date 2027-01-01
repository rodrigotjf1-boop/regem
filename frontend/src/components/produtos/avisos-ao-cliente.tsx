'use client';

import { useId, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { CartaoDoPrazo, podeVerPrazos, usePrazosDaEtiqueta } from '@/components/estoque/prazo-da-etiqueta';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, SituacoesContadas, texto2, TituloLista, Vazio } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { rotuloDoAlergeno } from '@/lib/alergenos';
import { apiAlimentos } from '@/lib/api-alimentos';
import {
  casaComABusca,
  DE_ONDE_VEM,
  FILTRO_ALERGENO,
  nomeNaTela,
  oQueAvisa,
  situacaoDoAviso,
  SITUACOES_DOS_AVISOS,
  temAlergeno,
  type AvisosDoCardapio,
  type PratoDosAvisos,
  type SituacaoDoAviso,
} from '@/lib/avisos-ao-cliente';
import { cn } from '@/lib/utils';
import { CartaoDoPacote } from './cartao-do-pacote';
import { GavetaDoPrato } from './gaveta-do-prato';
import { daGestao, MarcasDoPrato } from './pecas-dos-avisos';

// CADASTROS › CARDÁPIO › AVISOS AO CLIENTE (fase S2 da "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`, a
// aba "Cardápio e etiqueta"): o que o cardápio diz de cada prato — os alérgenos, o glúten, a lactose, o álcool e o prato cru —, o que falta
// conferir e, embaixo, o prazo da etiqueta e o pacote da entrega. Nada aqui tira um prato de venda.

const FALHA = 'Não consegui ler os avisos do cardápio agora.';

export function AvisosAoCliente() {
  const base = useId();
  const { l, carregar } = useLeitura(apiAlimentos.avisos, 0, FALHA);
  const comPrazos = podeVerPrazos();
  const comPacote = daGestao();
  const prazos = usePrazosDaEtiqueta(comPrazos);
  const [aberto, setAberto] = useState<string | null>(null);

  const d = l.tipo === 'ok' ? l.v : null;
  const prato = d?.produtos.find((p) => p.id === aberto) ?? null;
  const irPara = (cartao: string) => {
    const el = document.getElementById(`${base}-${cartao}`);
    el?.scrollIntoView({ block: 'start' });
    el?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  };

  return (
    <div className="space-y-4">
      {l.tipo === 'ok' && l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} Mostrando a última leitura.`} tentar={carregar} />
        </Card>
      )}
      {d?.faixa && <DaRegra faixa={d.faixa} />}
      <Lista d={d} aoAbrir={(p) => setAberto(p.id)}>
        {comPrazos && (
          <Button type="button" variant="outline" size="sm" onClick={() => irPara('prazo')}>
            Prazo da etiqueta
          </Button>
        )}
        {comPacote && (
          <Button type="button" variant="outline" size="sm" onClick={() => irPara('pacote')}>
            Pacote da entrega
          </Button>
        )}
      </Lista>
      {l.tipo === 'lendo' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando os pratos
          </p>
          <SkeletonList rows={6} />
        </div>
      )}
      {l.tipo === 'erro' && (
        <Card className="p-4">
          <Falhou msg={l.msg} tentar={carregar} />
        </Card>
      )}
      {(comPrazos || comPacote) && (
        <div className={cn('grid grid-cols-1 items-start gap-4', comPrazos && comPacote && 'xl:grid-cols-2')}>
          {comPrazos && (
            <div id={`${base}-prazo`} className="min-w-0 scroll-mt-4">
              <CartaoDoPrazo leitura={prazos} />
            </div>
          )}
          {comPacote && (
            <div id={`${base}-pacote`} className="min-w-0 scroll-mt-4">
              <CartaoDoPacote />
            </div>
          )}
        </div>
      )}
      {d && prato && <GavetaDoPrato key={prato.id} p={prato} d={d} aoMudar={carregar} aoFechar={() => setAberto(null)} />}
    </div>
  );
}

/** O que a regra do estado pede, com a data e a norma. */
function DaRegra({ faixa }: { faixa: NonNullable<AvisosDoCardapio['faixa']> }) {
  return (
    <Faixa tom={faixa.tom === 'atencao' ? 'aviso' : faixa.tom} titulo={faixa.titulo}>
      {faixa.texto}
      {faixa.fontes.map((f) => (
        <span key={f} className={`mt-1 block text-xs ${texto2}`}>
          {f}
        </span>
      ))}
    </Faixa>
  );
}

function Lista({ d, aoAbrir, children }: { d: AvisosDoCardapio | null; aoAbrir: (p: PratoDosAvisos) => void; children: React.ReactNode }) {
  const id = useId();
  const [busca, setBusca] = useState('');
  const [alergeno, setAlergeno] = useState('');
  const [origem, setOrigem] = useState('');
  // Quem vem de outra tela completar os pratos chega neles: `?aba=avisos&situacao=sem`. Esta parte só é desenhada no navegador.
  const [situacao, setSituacao] = useState<SituacaoDoAviso | ''>(() => {
    const pedida = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('situacao');
    return SITUACOES_DOS_AVISOS.find((s) => s.id === pedida)?.id ?? '';
  });

  const produtos = d?.produtos ?? [];
  const achados = produtos.filter((p) => casaComABusca(p, busca) && (!alergeno || temAlergeno(p, alergeno)) && (!origem || p.origem === origem));
  const linhas = situacao ? achados.filter((p) => p.aviso === situacao) : achados;
  // A situação vazia não aparece, a não ser a que está escolhida.
  const situacoes = SITUACOES_DOS_AVISOS.map((s) => ({ ...s, n: achados.filter((p) => p.aviso === s.id).length })).filter((s) => s.n || s.id === situacao);
  const limpar = () => {
    setBusca('');
    setAlergeno('');
    setOrigem('');
    setSituacao('');
  };
  return (
    <>
      <TituloLista id={id} titulo="Avisos ao cliente" total={produtos.length} mostrando={linhas.length} um="prato" varios="pratos" semLeitura={!d}>
        {children}
      </TituloLista>
      <p className={`text-sm ${texto2}`}>
        O que o cardápio, o papel, os assistentes e o atendente dizem de cada prato. O prato herda dos insumos pela ficha técnica. Sem resposta, ele continua à venda e diz
        &quot;não informado&quot;.
      </p>
      {d && !produtos.length && <Vazio>Nenhum produto no cardápio. Cadastre na aba Produtos: cada um começa como &quot;não informado&quot;.</Vazio>}
      {produtos.length > 0 && (
        <>
          <SituacoesContadas
            todas={{ rotulo: 'Todos', n: achados.length }}
            opcoes={situacoes.map((s) => ({ rotulo: s.nome, n: s.n, tom: s.tom === 'ok' ? undefined : s.tom }))}
            valor={situacoes.findIndex((s) => s.id === situacao)}
            aoMudar={(i) => setSituacao(i < 0 ? '' : situacoes[i].id)}
          />
          <Filtros>
            <FiltroBusca id={`${id}-busca`} valor={busca} aoMudar={setBusca} placeholder="Buscar prato ou alérgeno" />
            <FiltroSelect
              id={`${id}-alergeno`}
              rotulo="Alérgeno"
              todos="Todos"
              opcoes={FILTRO_ALERGENO.map((a) => ({ v: a, rotulo: rotuloDoAlergeno(a) }))}
              valor={alergeno}
              aoMudar={setAlergeno}
            />
            <FiltroSelect
              id={`${id}-origem`}
              rotulo="De onde vem"
              todos="Todos"
              opcoes={Object.entries(DE_ONDE_VEM).map(([v, rotulo]) => ({ v, rotulo }))}
              valor={origem}
              aoMudar={setOrigem}
            />
          </Filtros>
          {linhas.length === 0 ? (
            <Vazio aoLimpar={limpar} />
          ) : (
            <ListaDados
              legenda="O que o cardápio avisa de cada prato"
              linhas={linhas}
              chave={(p) => p.id}
              nome={(p) => p.nome}
              grupoDe={(p) => p.categoria ?? 'Sem categoria'}
              colunas={[
                { titulo: 'Prato', celula: (p) => <NomeComApoio nome={nomeNaTela(p)} apoio={DE_ONDE_VEM[p.origem]} /> },
                {
                  titulo: 'O que avisa',
                  classe: 'min-w-56',
                  inteira: true,
                  celula: (p) => (
                    <span className="block space-y-1 break-words">
                      <span className="block">{oQueAvisa(p)}</span>
                      <MarcasDoPrato p={p} />
                    </span>
                  ),
                },
                {
                  titulo: 'Situação',
                  classe: 'min-w-44',
                  inteira: true,
                  celula: (p) => {
                    const s = situacaoDoAviso(p.aviso);
                    return (
                      <span className="block space-y-1 break-words">
                        <Selo tom={s.tom}>{s.chip}</Selo>
                        {p.falta && <span className={`block text-xs ${texto2}`}>{p.falta}</span>}
                      </span>
                    );
                  },
                },
              ]}
              acoes={(p) => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: () => aoAbrir(p) }]}
            />
          )}
        </>
      )}
    </>
  );
}

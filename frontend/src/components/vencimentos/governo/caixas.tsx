'use client';

import { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { apiGoverno, type Caixa, type CaixaDaLista, type ListaDeCaixas, type SituacaoDaCaixa } from '@/lib/api-governo';
import { SELO_DA_CAIXA, SITUACOES_DAS_CAIXAS, comMaiuscula, noMeio, piorCaso, proximoLembrete, quemE, ultimaOlhada } from '@/lib/governo';
import { Button } from '@/components/ui/button';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, Vazio, texto2, type Coluna } from '@/components/ui/lista';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { GavetaDaCaixa } from './gaveta-da-caixa';
import { Carregando, DeAntes, NaoAbriu, useBusca, useLista } from './leitura';
import { DoisAndares } from './pecas';
import { ParaFazer } from './tarefas';

// AS CAIXAS DO GOVERNO (protótipo `mockups/regem-certidoes-e-caixas.html`, aba "Caixas do governo"; CG-5, CG-6, CG-11 e CG-16): quem olha
// cada uma, a última olhada, o pior caso e o próximo lembrete. ⚠️ Nada aqui abre mensagem do governo: a tela mostra o caminho e anota o
// que a pessoa diz que viu.

const SEM_PROCURACAO = 'Sem a procuração: o Regem não sabe quando chega mensagem na Receita, só lembra de olhar.';

const colunasDe = (hoje: string): Coluna<CaixaDaLista>[] => [
  { titulo: 'Caixa', celula: (c) => <NomeComApoio nome={c.nome} apoio={c.sistema} /> },
  { titulo: 'Situação', celula: (c) => <Selo tom={SELO_DA_CAIXA[c.situacao].tom}>{SELO_DA_CAIXA[c.situacao].rotulo}</Selo> },
  { titulo: 'Última olhada', celula: (c) => <DoisAndares d={ultimaOlhada(c)} /> },
  { titulo: 'Pior caso', celula: (c) => <DoisAndares d={piorCaso(c)} /> },
  { titulo: 'Próximo lembrete', celula: (c) => <DoisAndares d={proximoLembrete(c, hoje)} /> },
];

export function CaixasDoGoverno({ inicial, aoAjustar }: {
  /** A caixa que o endereço pediu para abrir. */
  inicial: Caixa | null;
  aoAjustar: () => void;
}) {
  const [situacao, setSituacao] = useState<SituacaoDaCaixa | null>(null);
  const [quem, setQuem] = useState('');
  const { busca, setBusca, aplicada, limpar: limparBusca } = useBusca();
  const [vez, setVez] = useState(0);
  const [aberta, setAberta] = useState<Caixa | null>(inicial);
  const { l, carregar } = useLista((f) => apiGoverno.caixas(f), { situacao: situacao ?? '', quem, busca: aplicada }, vez);
  const reler = () => setVez((n) => n + 1);
  const limpar = () => {
    setSituacao(null);
    setQuem('');
    limparBusca();
  };
  const dados = l.tipo === 'ok' ? l.v : null;

  return (
    <div className="space-y-4">
      {dados && !dados.procuracao && <p className={`text-sm ${texto2}`}>{SEM_PROCURACAO}</p>}
      {dados?.chegou.map((c) => (
        <Faixa key={c.caixa} tom="critico" titulo={`Chegou mensagem na ${noMeio(c.nome)}`}>
          <span className="block">{c.faixa.texto}</span>
          <Button type="button" size="sm" className="mt-2" onClick={() => setAberta(c.caixa)}>
            Ver o que fazer
          </Button>
        </Faixa>
      ))}
      <ParaFazer
        origem="caixa"
        vez={vez}
        aoAbrir={(t) => t.caixa && setAberta(t.caixa)}
        aoMudar={() => {
          reler();
          // A linha marcada sai do quadro com o botão que tinha o foco.
          document.getElementById('caixas-titulo')?.focus({ preventScroll: true });
        }}
      />
      <TituloLista id="caixas-titulo" titulo="Caixas e consultas" total={dados?.contagens.todos ?? 0} mostrando={dados?.itens.length ?? 0} um="caixa" varios="caixas" semLeitura={!dados}>
        <Button type="button" variant="outline" onClick={aoAjustar}>
          Ajustes
        </Button>
      </TituloLista>
      {l.tipo === 'lendo' && <Carregando oQue="Carregando as caixas…" />}
      {l.tipo === 'erro' && <NaoAbriu tentar={carregar}>Não consegui abrir as caixas agora. Os lembretes de olhar continuam saindo pelo Mister.</NaoAbriu>}
      {l.tipo === 'ok' && l.velha && <DeAntes tentar={carregar} />}
      {dados && (
        <div className="space-y-3">
          <SituacoesContadas
            todas={{ rotulo: 'Todas', n: dados.contagens.todos }}
            opcoes={SITUACOES_DAS_CAIXAS.map((s) => ({ rotulo: s.rotulo, n: dados.contagens[s.id], tom: s.tom }))}
            valor={SITUACOES_DAS_CAIXAS.findIndex((s) => s.id === situacao)}
            aoMudar={(i) => setSituacao(i < 0 ? null : SITUACOES_DAS_CAIXAS[i].id)}
          />
          <Filtros>
            <FiltroBusca id="caixas-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar caixa ou órgão" />
            <FiltroSelect id="caixas-quem" rotulo="Quem olha" todos="Todos" opcoes={quemPodeOlhar(dados)} valor={quem} aoMudar={setQuem} />
          </Filtros>
          {dados.itens.length === 0 ? (
            <Vazio>
              <span className="flex flex-col items-center gap-2">
                <b className="text-foreground">Nenhuma caixa nesta situação</b>
                Mude a situação ou a busca.
                <Button type="button" variant="outline" size="sm" onClick={limpar}>
                  Limpar os filtros
                </Button>
              </span>
            </Vazio>
          ) : (
            <ListaDados<CaixaDaLista>
              legenda="Caixas do governo"
              linhas={dados.itens}
              chave={(c) => c.caixa}
              nome={(c) => c.nome}
              colunas={colunasDe(dados.hoje)}
              acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (c) => setAberta(c.caixa), tom: 'primaria' }]}
            />
          )}
          <p className={`text-sm ${texto2}`}>
            O Regem não entra em nenhuma destas caixas, nem guarda a sua senha do gov.br. O caminho abre no navegador do seu celular ou computador, nunca dentro do Regem.
          </p>
        </div>
      )}
      {aberta && <GavetaDaCaixa key={aberta} caixa={aberta} aoFechar={() => setAberta(null)} aoMudar={reler} aoAjustar={aoAjustar} />}
    </div>
  );
}

/** "Você olha", e o contador e o advogado pelo nome do cadastro. */
const quemPodeOlhar = (d: ListaDeCaixas) => [
  { v: 'presidente', rotulo: 'Você olha' },
  { v: 'contador', rotulo: `${comMaiuscula(quemE('contador', d.contador.nome))} olha` },
  { v: 'advogado', rotulo: `${comMaiuscula(quemE('advogado', d.advogado?.nome ?? null))} olha` },
];

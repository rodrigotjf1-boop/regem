'use client';

import { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { apiGoverno, type PublicacaoDaLista, type SituacaoDaPublicacao } from '@/lib/api-governo';
import { SELO_DA_PUBLICACAO, SITUACOES_DO_DIARIO, avisoDaLeitura, diaBr, faltam, nadaAchado, nomeDaPublicacao } from '@/lib/governo';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, SituacoesContadas, TituloLista, Vazio, texto2, type Coluna } from '@/components/ui/lista';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { GavetaDaPublicacao } from './gaveta-da-publicacao';
import { Carregando, DeAntes, NaoAbriu, useBusca, useLista } from './leitura';
import { DoisAndares } from './pecas';
import { ParaFazer } from './tarefas';

// O DIÁRIO DA JUSTIÇA (protótipo `mockups/regem-certidoes-e-caixas.html`, aba "Diário da Justiça"; CG-9 e CG-10): as publicações com um nome
// da empresa. Nome parecido vira pergunta, nunca alarme. ⚠️ A lista vazia só diz "nada achado" quando o servidor diz que o Diário foi lido
// inteiro; sem isso, a tela diz o que falta.

const MES = '30';
const PERIODOS = [
  { v: MES, rotulo: 'Últimos 30 dias' },
  { v: '7', rotulo: 'Últimos 7 dias' },
];

const colunasDe = (hoje: string): Coluna<PublicacaoDaLista>[] => [
  { titulo: 'Publicação', celula: (p) => <NomeComApoio nome={nomeDaPublicacao(p)} apoio={[p.tribunal, p.orgao].filter(Boolean).join(' · ')} /> },
  { titulo: 'Situação', celula: (p) => <Selo tom={SELO_DA_PUBLICACAO[p.situacao].tom}>{SELO_DA_PUBLICACAO[p.situacao].rotulo}</Selo> },
  {
    titulo: 'Nome achado',
    inteira: true,
    classe: 'max-w-80',
    celula: (p) => (
      <span className="block break-words">
        <b>{p.nomeAchado}</b>
        <span className={`block text-xs ${texto2}`}>{p.porque}</span>
      </span>
    ),
  },
  { titulo: 'Dia', celula: (p) => <DoisAndares d={{ em: diaBr(p.dia), sub: faltam(p.dia, hoje) }} /> },
];

export function DiarioDaJustica({ inicial, aoAjustar, aoVerACaixaDaJustica }: {
  /** A publicação que o endereço pediu para abrir. */
  inicial: string | null;
  aoAjustar: () => void;
  aoVerACaixaDaJustica: () => void;
}) {
  const [situacao, setSituacao] = useState<SituacaoDaPublicacao | null>(null);
  const [dias, setDias] = useState(MES);
  const { busca, setBusca, aplicada, limpar: limparBusca } = useBusca();
  // A página é a dos filtros de agora: mudou um deles, volta à primeira.
  const [folha, setFolha] = useState({ de: '', n: 1 });
  const de = JSON.stringify([situacao, dias, aplicada]);
  const pagina = folha.de === de ? folha.n : 1;
  const [vez, setVez] = useState(0);
  const [aberta, setAberta] = useState<string | null>(inicial);
  const { l, carregar } = useLista((f) => apiGoverno.diario(f), { situacao: situacao ?? '', busca: aplicada, dias, pagina: String(pagina) }, vez);
  const reler = () => setVez((n) => n + 1);
  const limpar = () => {
    setSituacao(null);
    setDias(MES);
    limparBusca();
  };
  const dados = l.tipo === 'ok' ? l.v : null;
  const aviso = dados && avisoDaLeitura(dados.leitura);
  const semFiltro = l.tipo === 'ok' && !l.filtros.situacao && !l.filtros.busca && l.filtros.dias === MES;

  return (
    <div className="space-y-4">
      {dados && !aviso && (
        <p className={`text-sm ${texto2}`} role="status">
          {dados.leitura.frase}
        </p>
      )}
      {dados && aviso && (
        <Faixa tom={aviso.tom} titulo={aviso.titulo}>
          <span className="block">{dados.leitura.frase}</span>
          {dados.leitura.situacao === 'nao_li' && <span className="block">O que saiu depois ainda não foi lido, e isso não quer dizer &quot;nada novo&quot;. O Regem continua tentando sozinho.</span>}
          {aviso.ajustes && (
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={aoAjustar}>
              Abrir os ajustes
            </Button>
          )}
        </Faixa>
      )}
      {dados && (
        <Faixa tom="info" titulo="Um cuidado">
          {dados.cuidado}
        </Faixa>
      )}
      <ParaFazer
        origem="publicacao"
        vez={vez}
        aoAbrir={(t) => setAberta(t.origemId)}
        aoMudar={() => {
          reler();
          document.getElementById('diario-titulo')?.focus({ preventScroll: true });
        }}
      />
      <TituloLista id="diario-titulo" titulo="Publicações" total={dados?.contagens.todos ?? 0} mostrando={dados?.total ?? 0} um="publicação" varios="publicações" semLeitura={!dados}>
        <Button type="button" variant="outline" onClick={aoAjustar}>
          Ajustes
        </Button>
      </TituloLista>
      {l.tipo === 'lendo' && <Carregando oQue="Carregando as publicações…" />}
      {l.tipo === 'erro' && <NaoAbriu tentar={carregar}>Não consegui abrir as publicações agora. A leitura do Diário continua; nada achado aqui não quer dizer nada.</NaoAbriu>}
      {l.tipo === 'ok' && l.velha && <DeAntes tentar={carregar} />}
      {dados && semFiltro && dados.contagens.todos === 0 && (
        <Card className="flex flex-col items-center gap-3 p-8 text-center text-sm">
          {nadaAchado(dados.leitura) ? (
            <>
              <p className="font-display text-base font-bold">Nada achado nos últimos 30 dias</p>
              <p className={texto2}>
                O Diário foi lido até o fim, e nenhuma publicação trouxe os nomes da empresa. Isso não quer dizer que não há processo: a lista varia por tribunal, e a citação chega pela caixa da Justiça.
              </p>
            </>
          ) : (
            <>
              <p className="font-display text-base font-bold">Ainda não há o que mostrar</p>
              <p className={texto2}>O Diário não foi lido por inteiro. Esta lista vazia não quer dizer que nada saiu com o nome da empresa.</p>
            </>
          )}
          <span className="flex flex-wrap justify-center gap-2">
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoVerACaixaDaJustica}>
              Ver a caixa da Justiça
            </Button>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoAjustar}>
              Os nomes procurados
            </Button>
          </span>
        </Card>
      )}
      {dados && !(semFiltro && dados.contagens.todos === 0) && (
        <div className="space-y-3">
          <SituacoesContadas
            todas={{ rotulo: 'Todas', n: dados.contagens.todos }}
            opcoes={SITUACOES_DO_DIARIO.map((s) => ({ rotulo: s.rotulo, n: dados.contagens[s.id], tom: s.tom }))}
            valor={SITUACOES_DO_DIARIO.findIndex((s) => s.id === situacao)}
            aoMudar={(i) => setSituacao(i < 0 ? null : SITUACOES_DO_DIARIO[i].id)}
          />
          <Filtros>
            <FiltroBusca id="diario-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar nome, tribunal ou processo" />
            <FiltroSelect id="diario-periodo" rotulo="Período" opcoes={PERIODOS} valor={dias} aoMudar={setDias} />
          </Filtros>
          {dados.itens.length === 0 ? (
            <Vazio>
              <span className="flex flex-col items-center gap-2">
                <b className="text-foreground">Nenhuma publicação nesta situação</b>
                Mude a situação, a busca ou o período.
                <Button type="button" variant="outline" size="sm" onClick={limpar}>
                  Limpar os filtros
                </Button>
              </span>
            </Vazio>
          ) : (
            <ListaDados<PublicacaoDaLista>
              legenda="Publicações do Diário da Justiça com o nome da empresa"
              linhas={dados.itens}
              chave={(p) => p.id}
              nome={(p) => `a publicação de ${diaBr(p.dia)}, ${p.tribunal}`}
              colunas={colunasDe(dados.hoje)}
              acoes={() => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: (p) => setAberta(p.id), tom: 'primaria' }]}
            />
          )}
          {dados.contagens.a_confirmar > 0 && l.tipo === 'ok' && l.filtros.dias !== MES && (
            <p className={`text-sm ${texto2}`}>A que ainda espera a sua resposta aparece aqui mesmo fora do período.</p>
          )}
          {dados.paginas > 1 && (
            <nav aria-label="Páginas da lista" className="flex flex-wrap items-center gap-3 text-sm">
              <Button type="button" size="sm" variant="outline" disabled={dados.pagina <= 1} onClick={() => setFolha({ de, n: dados.pagina - 1 })}>
                Anterior
              </Button>
              <span role="status">
                Página {dados.pagina} de {dados.paginas}
              </span>
              <Button type="button" size="sm" variant="outline" disabled={dados.pagina >= dados.paginas} onClick={() => setFolha({ de, n: dados.pagina + 1 })}>
                Próxima
              </Button>
            </nav>
          )}
        </div>
      )}
      {aberta && <GavetaDaPublicacao key={aberta} id={aberta} aoFechar={() => setAberta(null)} aoMudar={reler} aoAjustar={aoAjustar} />}
    </div>
  );
}

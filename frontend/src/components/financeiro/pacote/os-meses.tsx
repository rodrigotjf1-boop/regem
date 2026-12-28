'use client';

import { useState } from 'react';
import { Eye, FolderOpen } from 'lucide-react';
import { apiPacote } from '@/lib/api-pacote-contador';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { DO_QUE_CUIDA, MESES, quandoFoi, soOMes, TOM_DA_FAIXA, type FiltroDosMeses, type MesNaLista } from '@/lib/pacote-contador';
import { cn } from '@/lib/utils';
import { Mudancas } from '@/components/pacote-do-escritorio/mudancas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ListaDados, NomeComApoio, Selo, SituacoesContadas, texto2, TituloLista, type Tom } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Falhou, useLeitura } from '../contas/leitura';
import { BOTAO_DO_PE, Faixa, Historico, Secao } from '../contas/pecas';
import { useBaixarOMes } from './baixar';
import { AsFaixas } from './quadros';

// OS MESES MANDADOS (protótipo `mockups/regem-pacote-do-contador.html`, "Recibo e meses"; PC-9 e PC-10), só do presidente: quem abriu, quem confirmou, o que mudou depois, o
// que aconteceu e a cópia do que foi. É a prova de que o pacote chegou.

const TITULO = 'pacote-meses';
const TOM_DO_MES: Record<MesNaLista['situacao'], Tom> = { a_mandar: 'aviso', esperando: 'aviso', recebido: 'ok' };
const [TODOS, ...SITUACOES] = MESES;

function GavetaDoMes({ mes, nome, aoFechar }: { mes: string; nome: string; aoFechar: () => void }) {
  const { l, carregar } = useLeitura(() => apiPacote.porDentro(mes), 0, 'Não consegui abrir este mês agora.');
  const { baixando, baixar } = useBaixarOMes();
  const v = l.tipo === 'ok' ? l.v : null;
  const hoje = hojeNaLoja();
  return (
    <Gaveta
      titulo={nome}
      aoFechar={aoFechar}
      voltarPara={TITULO}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {v?.copia.tem && (
            <Button type="button" className={BOTAO_DO_PE} disabled={baixando} onClick={() => baixar(mes)}>
              {baixando ? 'Montando o arquivo…' : 'Baixar a cópia'}
            </Button>
          )}
        </>
      }
    >
      {l.tipo === 'lendo' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Abrindo o mês…
          </p>
          <SkeletonList rows={4} />
        </div>
      )}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {v && (
        <div className="space-y-4 text-sm">
          <p className={`break-words ${texto2}`}>{v.sub}</p>
          <Faixa tom={TOM_DA_FAIXA[v.topo.tom]} titulo={v.topo.titulo}>
            {v.topo.texto}
          </Faixa>
          <Secao titulo="Quem recebeu">
            <ul className="space-y-3">
              {v.quem.map((q) => (
                <li key={q.id} className="min-w-0 space-y-1 border-b border-border pb-3 last:border-b-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span className="min-w-0 break-words">
                      <b className="font-semibold">{q.nome}</b>, {q.naLista ? DO_QUE_CUIDA[q.cuida] : 'que saiu da lista'}
                    </span>
                    <Selo tom={q.confirmou ? 'ok' : 'aviso'}>{q.confirmou ? 'Confirmou' : 'Falta confirmar'}</Selo>
                  </div>
                  <p className="break-words">{q.frase}</p>
                  {q.dica && <p className={`break-words text-xs ${texto2}`}>{q.dica}</p>}
                  <p className={`break-words text-xs ${texto2}`}>Recebeu {q.recebeu}.</p>
                </li>
              ))}
            </ul>
          </Secao>
          {v.correcoes.length > 0 && (
            <Secao titulo="O que mudou depois">
              {v.correcoes.map((c) => (
                <div key={c.numero} className="min-w-0 space-y-2">
                  <Mudancas linhas={c.linhas} agora="Depois" />
                  <p className={`break-words text-xs ${texto2}`}>{c.frase}</p>
                </div>
              ))}
            </Secao>
          )}
          <Secao titulo="O que foi">
            <p className="break-words">As partes daquele mês, como estavam no dia do envio. A cópia fica guardada e não muda.</p>
            <ul className="list-disc space-y-1 pl-5">
              {v.partes.map((p) => (
                <li key={p.id} className="break-words">
                  <b className="font-semibold">{p.nome}.</b> {p.vai.join('. ')}.
                </li>
              ))}
            </ul>
            {v.copia.semArquivo && <p className={`break-words text-xs ${texto2}`}>{v.copia.semArquivo}</p>}
          </Secao>
          <Secao titulo="O que aconteceu">
            <Historico itens={v.trilha.map((t) => ({ texto: t.frase, quem: null, quando: quandoFoi(t.em, hoje) }))} />
          </Secao>
        </div>
      )}
    </Gaveta>
  );
}

export function OsMeses({ aoVer }: { /** O pacote de um mês que ainda não foi, na primeira parte da tela. */ aoVer: (mes: string) => void }) {
  const [filtro, setFiltro] = useState<FiltroDosMeses>('todos');
  const [aberto, setAberto] = useState<MesNaLista | null>(null);
  // A resposta vem com o filtro que a pediu: a lista de outro filtro nunca passa pela deste (V64).
  const { l, carregar } = useLeitura(async () => ({ filtro, v: await apiPacote.meses(filtro) }), MESES.findIndex((m) => m.filtro === filtro), 'Não consegui ler os meses mandados agora.');
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Lendo os meses…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  const { v } = l.v;
  const deOutro = l.v.filtro !== filtro;
  if (v.vazio) {
    const { mes, titulo, texto } = v.vazio;
    return (
      <EmptyState
        title={titulo}
        description={texto}
        action={
          <Button type="button" className={BOTAO_DO_PE} onClick={() => aoVer(mes)}>
            Ver o pacote do mês
          </Button>
        }
      />
    );
  }
  const hoje = hojeNaLoja();
  const opcoes = SITUACOES.filter((s) => v.contagens[s.filtro] > 0 || s.filtro === filtro);
  return (
    <div className="space-y-4">
      <p className={`break-words text-sm ${texto2}`}>Cada mês mandado, com quem abriu, quem confirmou e o que mudou depois. É a prova de que o pacote chegou.</p>
      {v.faixa && <AsFaixas faixas={[v.faixa]} />}
      <TituloLista id={TITULO} titulo="Meses" total={v.contagens.todos} mostrando={v.meses.length} um="mês" varios="meses" semLeitura={deOutro && !!l.velha} />
      <SituacoesContadas
        todas={{ rotulo: TODOS.rotulo, n: v.contagens.todos }}
        opcoes={opcoes.map((s) => ({ rotulo: s.rotulo, n: v.contagens[s.filtro] }))}
        valor={opcoes.findIndex((s) => s.filtro === filtro)}
        aoMudar={(i) => setFiltro(i < 0 ? 'todos' : opcoes[i].filtro)}
      />
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={deOutro ? l.velha : `${l.velha} O que aparece é da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      {!(deOutro && l.velha) && (
        <div className={cn(deOutro && 'opacity-70')} aria-busy={deOutro}>
          <ListaDados<MesNaLista>
            legenda="Os meses mandados à contabilidade"
            linhas={v.meses}
            chave={(m) => m.mes}
            nome={(m) => m.nome}
            colunas={[
              { titulo: 'Mês', celula: (m) => <NomeComApoio nome={m.nome} /> },
              { titulo: 'Mandado em', celula: (m) => (m.mandadoEm ? quandoFoi(m.mandadoEm, hoje) : <span className={texto2}>Ainda não foi mandado</span>) },
              {
                titulo: 'Recibo',
                inteira: true,
                celula: (m) => (
                  <Selo tom={TOM_DO_MES[m.situacao]} quebrar>
                    {m.rotulo}
                  </Selo>
                ),
              },
              { titulo: 'Mudou depois', celula: (m) => m.mudou ?? <span className={texto2}>Só depois do envio</span> },
            ]}
            acoes={(m) =>
              m.mandadoEm
                ? [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: setAberto, tom: 'primaria' }]
                : [{ rotulo: `Ver ${soOMes(m.nome)}`, icone: Eye, aoClicar: () => aoVer(m.mes), tom: 'primaria' }]
            }
          />
        </div>
      )}
      {aberto && <GavetaDoMes key={aberto.mes} mes={aberto.mes} nome={aberto.nome} aoFechar={() => setAberto(null)} />}
    </div>
  );
}

'use client';

import { useMemo, useState } from 'react';
import { Pencil } from 'lucide-react';
import { apiBebida } from '@/lib/api-bebida';
import { filtrar, FRASE_DA_RESPOSTA, ondeVende, RESPOSTAS, selo, situacaoNaLista, SITUACOES, type BebidaNaTela, type QuadroDaBebida, type RespostaDaBebida, type SituacaoNaLista } from '@/lib/bebida-pela-internet';
import { Quadro } from '@/components/conciliacao/quadro';
import { Escolha } from '@/components/cozinha/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, Selo, SituacoesContadas, texto2, TituloLista, Vazio } from '@/components/ui/lista';
import { useEnvioDaBebida } from './envio-da-bebida';

const ID = 'bebidas-lista';
type DaLista = { q: QuadroDaBebida; aoFeito: (q: QuadroDaBebida) => void; reler: () => void };

export function ListaDasBebidas({ q, aoFeito, reler }: DaLista) {
  const [busca, setBusca] = useState('');
  const [grupo, setGrupo] = useState('');
  const [situacao, setSituacao] = useState<SituacaoNaLista | null>(null);
  const [marcando, setMarcando] = useState<string | null>(null);

  const base = useMemo(() => filtrar(q.bebidas, { busca, grupo }), [q.bebidas, busca, grupo]);
  const linhas = situacao ? base.filter((b) => situacaoNaLista(b, q.como) === situacao) : base;
  const grupos = [...new Set(q.bebidas.map((b) => b.grupo).filter((g): g is string => !!g))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  // A situação sem nenhuma linha some, menos a escolhida: ela continua ali para a pessoa sair dela.
  const situacoes = SITUACOES.map((s) => ({ ...s, n: base.filter((b) => situacaoNaLista(b, q.como) === s.id).length })).filter((s) => s.n || s.id === situacao);
  const aberta = q.bebidas.find((b) => b.id === marcando) ?? null;
  const limpar = () => {
    setBusca('');
    setGrupo('');
    setSituacao(null);
  };

  return (
    <section aria-labelledby={ID} className="space-y-3">
      <TituloLista id={ID} titulo="As bebidas" total={q.bebidas.length} mostrando={linhas.length} um="produto" varios="produtos" />
      {q.bebidas.length === 0 ? (
        <Vazio>Nenhum produto do cardápio parece bebida com álcool. Quando cadastrar um, ele aparece aqui.</Vazio>
      ) : (
        <>
          <SituacoesContadas
            todas={{ rotulo: 'Todas', n: base.length }}
            opcoes={situacoes}
            valor={situacao ? situacoes.findIndex((s) => s.id === situacao) : -1}
            aoMudar={(i) => setSituacao(i < 0 ? null : situacoes[i].id)}
          />
          <Filtros>
            <FiltroBusca id="bebidas-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar bebida" />
            {grupos.length > 1 && <FiltroSelect id="bebidas-grupo" rotulo="Categoria" todos="Todas" opcoes={grupos.map((g) => ({ v: g, rotulo: g }))} valor={grupo} aoMudar={setGrupo} />}
          </Filtros>
          {linhas.length === 0 ? (
            <Card className="flex flex-wrap items-center justify-center gap-3 p-8 text-center text-sm">
              <span>
                <b className="block">Nenhuma bebida com esse filtro</b>
                Mude a busca, a categoria ou a situação.
              </span>
              <Button type="button" variant="outline" size="sm" onClick={limpar}>
                Limpar filtros
              </Button>
            </Card>
          ) : (
            <ListaDados
              legenda="As bebidas, com a marca de álcool e onde estão à venda"
              linhas={linhas}
              chave={(b) => b.id}
              nome={(b) => b.nome}
              colunas={[
                { titulo: 'Bebida', classe: 'min-w-56', celula: (b) => <NomeComApoio nome={b.nome} apoio={b.leva.length ? `Leva ${b.leva.join(', ')}` : (b.grupo ?? undefined)} /> },
                { titulo: 'Onde vende', classe: 'min-w-56', inteira: true, celula: (b) => <span className="break-words">{ondeVende(b)}</span> },
                { titulo: 'Pela internet em 30 dias', classe: 'min-w-28', celula: (b) => <span className="whitespace-nowrap font-mono">{b.vendeu.toLocaleString('pt-BR')}</span> },
                {
                  titulo: 'Situação',
                  classe: 'min-w-44',
                  inteira: true,
                  celula: (b) => {
                    const s = selo(b, q.como);
                    return (
                      <Selo tom={s.tom} quebrar>
                        {s.texto}
                      </Selo>
                    );
                  },
                },
              ]}
              acoes={(b) => (b.podeMarcar ? [{ rotulo: b.resposta ? 'Mudar' : 'Marcar', icone: Pencil, tom: b.situacao === 'falta' ? 'primaria' : undefined, aoClicar: () => setMarcando(b.id) }] : [])}
            />
          )}
        </>
      )}
      {aberta && <Marcar key={aberta.id} b={aberta} aoFeito={aoFeito} reler={reler} aoFechar={() => setMarcando(null)} />}
    </section>
  );
}

function Marcar({ b, aoFeito, reler, aoFechar }: { b: BebidaNaTela; aoFechar: () => void } & Omit<DaLista, 'q'>) {
  // A resposta que a tela mostrava ao abrir: é com ela que o servidor confere se alguém mudou no meio.
  const [visto] = useState(b.resposta);
  const [resposta, setResposta] = useState<RespostaDaBebida | null>(b.resposta);
  const envio = useEnvioDaBebida({ aoFeito, reler });
  const pronto = !!resposta && resposta !== visto;
  const mandar = async () => {
    if (!resposta || !pronto) return;
    if (await envio.mandar(() => apiBebida.marcar(b.id, { resposta, visto }), () => `${b.nome}: ${FRASE_DA_RESPOSTA[resposta]}.`)) aoFechar();
  };
  return (
    <Quadro titulo={b.nome} botao="Guardar" pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={() => void mandar()} voltarPara={ID}>
      <Escolha rotulo="Este produto" opcoes={RESPOSTAS} valor={resposta} aoMudar={setResposta} />
      <p className={`break-words ${texto2}`}>Vale para a empresa inteira, no cardápio de todas as lojas.</p>
    </Quadro>
  );
}

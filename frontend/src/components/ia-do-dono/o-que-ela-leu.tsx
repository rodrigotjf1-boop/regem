'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { handleApiError } from '@/lib/api';
import { apiIaDoDono } from '@/lib/api-ia-do-dono';
import {
  deQuem, donoDela, faltaUmCanal, NOME_DA_IA, NOME_DO_ASSUNTO, quando, resumoDaSemana, SITUACOES_DAS_CONSULTAS, situacaoDaConsulta, topoDaConsulta, type ConsultaNaTela, type ConsultasDaTela, type FiltroDasConsultas,
} from '@/lib/ia-do-dono';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Dica } from '@/components/mister/autorizacoes/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, FiltroSelect, ListaDados, NomeComApoio, Selo, SituacoesContadas, texto2, TituloLista, Vazio } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';

// "O QUE ELA LEU": cada consulta das IAs ligadas, dos últimos 90 dias. A situação, o título e as linhas vêm prontos do servidor, que conta e filtra
// o conjunto inteiro (V39). A pergunta que a pessoa fez à IA não chega ao Regem.

const TITULO = 'consultas-titulo';
const RELER_MS = 60_000;
const NAO_LI = 'Não consegui ler as consultas agora. Elas continuam anotadas.';
type Estado = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'ok'; v: ConsultasDaTela; filtro: FiltroDasConsultas; velha?: string };
const igual = (a: FiltroDasConsultas, b: FiltroDasConsultas) => a.situacao === b.situacao && a.ligacao === b.ligacao && a.busca === b.busca && a.pagina === b.pagina;

export function OQueElaLeu({ hoje, soDesta, aoVerALigacao }: { hoje: string; /** Só as desta ligação: quem veio de "Ver o que ela leu". */ soDesta: string; aoVerALigacao: (id: string) => void }) {
  const [f, setF] = useState<FiltroDasConsultas>({ situacao: '', ligacao: soDesta, busca: '', pagina: 1 });
  const [texto, setTexto] = useState('');
  const [estado, setEstado] = useState<Estado>({ tipo: 'lendo' });
  const [aberta, setAberta] = useState<ConsultaNaTela | null>(null);
  const ler = useRef(soAMaisNova()).current;
  // As IAs da última leitura boa: o filtro continua na tela quando uma leitura falha.
  const [ias, setIas] = useState<ConsultasDaTela['ligacoes']>([]);
  const mudar = (campos: Partial<FiltroDasConsultas>) => setF((a) => ({ ...a, pagina: 1, ...campos }));

  // A busca espera a pessoa parar de digitar: uma leitura, não uma por letra.
  useEffect(() => {
    const t = setTimeout(() => setF((a) => (a.busca === texto.trim() ? a : { ...a, pagina: 1, busca: texto.trim() })), 300);
    return () => clearTimeout(t);
  }, [texto]);
  const carregar = useCallback(
    () =>
      void ler(
        () => apiIaDoDono.consultas(f),
        (v) => {
          setIas(v.ligacoes);
          setEstado({ tipo: 'ok', v, filtro: f });
        },
        // A falha com outro filtro na tela não pode mostrar a lista de antes como se fosse a dele (V64).
        (e) => setEstado((antes) => (antes.tipo === 'ok' && igual(antes.filtro, f) ? { ...antes, velha: handleApiError(e, NAO_LI) } : { tipo: 'erro', msg: handleApiError(e, NAO_LI) })),
      ),
    [ler, f],
  );
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);
  useEffect(() => lerComAbaVisivel(carregar, RELER_MS), [carregar]);

  const limpar = () => {
    setTexto('');
    setF({ situacao: '', ligacao: '', busca: '', pagina: 1 });
  };
  const filtrando = !!(f.situacao || f.ligacao || f.busca);
  const v = estado.tipo === 'ok' ? estado.v : null;
  const lendoOutro = estado.tipo === 'ok' && !igual(estado.filtro, f);
  const todas = v ? SITUACOES_DAS_CONSULTAS.reduce((s, x) => s + v.contagem[x.id], 0) : 0;
  const opcoes = v ? SITUACOES_DAS_CONSULTAS.filter((s) => s.id !== 'falhou' || v.contagem.falhou > 0 || f.situacao === 'falhou') : [];

  if (estado.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Lendo as consultas
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  if (v && !filtrando && !lendoOutro && todas === 0) return <EmptyState title="Nenhuma consulta ainda" description='Pergunte à sua IA: "quanto vendi ontem?".' />;
  return (
    <div className="space-y-5">
      {estado.tipo === 'ok' && estado.velha && (
        <Faixa tom="aviso" titulo={estado.velha}>
          O que está na tela é a leitura de antes.
        </Faixa>
      )}
      {v && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
          <Bloco titulo="Nos últimos 7 dias">
            <p className="text-sm">{resumoDaSemana(v.semana)}</p>
            {v.semana.consultas > 0 && <Barras por={v.semana.por} />}
          </Bloco>
          <Bloco titulo="O que eu não vejo">
            <p className="text-sm">A pergunta fica na sua IA. Aqui aparece só o que ela buscou no Regem.</p>
            <Dica>O que ela leu fica com a empresa da IA, pelas regras dela.</Dica>
          </Bloco>
        </div>
      )}
      <section aria-labelledby={TITULO} className="space-y-3">
        <TituloLista id={TITULO} titulo="As consultas" total={todas} mostrando={v?.total ?? 0} um="consulta" varios="consultas" semLeitura={!v} />
        {v && (
          <SituacoesContadas
            todas={{ rotulo: 'Todas', n: todas }}
            opcoes={opcoes.map((o) => ({ rotulo: o.aba, n: v.contagem[o.id], tom: o.tom === 'critico' || o.tom === 'aviso' ? o.tom : undefined }))}
            valor={opcoes.findIndex((o) => o.id === f.situacao)}
            aoMudar={(i) => mudar({ situacao: i < 0 ? '' : opcoes[i].id })}
          />
        )}
        <Filtros>
          <FiltroBusca id="consultas-busca" valor={texto} aoMudar={setTexto} placeholder="Buscar pelo que ela leu" />
          <FiltroSelect id="consultas-ia" rotulo="IA" todos="Todas as IAs" opcoes={ias.map((l) => ({ v: l.id, rotulo: deQuem(l) }))} valor={f.ligacao} aoMudar={(ligacao) => mudar({ ligacao })} />
        </Filtros>
        {estado.tipo === 'erro' ? (
          <Card className="p-6">
            <Falhou msg={estado.msg} tentar={carregar} />
          </Card>
        ) : estado.v.itens.length === 0 ? (
          <Vazio aoLimpar={limpar} />
        ) : (
          <div className={cn('space-y-3', lendoOutro && 'opacity-70')} aria-busy={lendoOutro}>
            <ListaDados<ConsultaNaTela>
              legenda="As consultas que as IAs ligadas fizeram ao Regem"
              linhas={estado.v.itens}
              chave={(c) => c.id}
              nome={(c) => `${c.titulo}, ${quando(c.em, hoje)}`}
              colunas={[
                { titulo: 'O que ela buscou', classe: 'min-w-52', celula: (c) => <NomeComApoio nome={c.titulo} apoio={NOME_DO_ASSUNTO[c.assunto]} /> },
                {
                  titulo: 'Quem',
                  classe: 'min-w-28',
                  celula: (c) => (
                    <span className="block break-words">
                      {NOME_DA_IA[c.ia]}
                      <span className={`block text-xs ${texto2}`}>{donoDela(c)}</span>
                    </span>
                  ),
                },
                { titulo: 'Quando', classe: 'min-w-36', celula: (c) => quando(c.em, hoje) },
                {
                  titulo: 'Situação',
                  celula: (c) => {
                    const s = situacaoDaConsulta(c.situacao);
                    return (
                      <Selo tom={s.tom} quebrar>
                        {s.chip}
                      </Selo>
                    );
                  },
                },
              ]}
              acoes={() => [{ rotulo: 'Ver', icone: Eye, aoClicar: setAberta }]}
            />
            {estado.v.total > estado.v.porPagina && (
              <nav className="flex flex-wrap items-center justify-between gap-2 text-sm" aria-label="Páginas das consultas">
                <span className={texto2}>
                  Página {estado.v.pagina} de {Math.ceil(estado.v.total / estado.v.porPagina)}
                </span>
                <span className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={estado.v.pagina <= 1} onClick={() => mudar({ pagina: estado.v.pagina - 1 })}>
                    Anterior
                  </Button>
                  <Button type="button" variant="outline" size="sm" disabled={estado.v.pagina * estado.v.porPagina >= estado.v.total} onClick={() => mudar({ pagina: estado.v.pagina + 1 })}>
                    Próxima
                  </Button>
                </span>
              </nav>
            )}
          </div>
        )}
      </section>
      {aberta && <GavetaDaConsulta c={aberta} hoje={hoje} aoFechar={() => setAberta(null)} aoVerALigacao={() => aoVerALigacao(aberta.ligacaoId)} />}
    </div>
  );
}

/** O número vem escrito ao lado: a barra é só desenho. */
function Barras({ por }: { por: ConsultasDaTela['semana']['por'] }) {
  const linhas = [
    { rotulo: 'Respondidas', n: por.ok },
    { rotulo: 'Uma parte de fora', n: por.parte },
    { rotulo: 'Não respondi', n: por.nao },
    ...(por.falhou ? [{ rotulo: 'Não terminaram', n: por.falhou }] : []),
  ];
  const maior = Math.max(1, ...linhas.map((x) => x.n));
  return (
    <ul className="space-y-2">
      {linhas.map((x) => (
        <li key={x.rotulo} className="text-sm">
          <span className="flex flex-wrap justify-between gap-x-3">
            <span className="min-w-0 break-words font-semibold">{x.rotulo}</span>
            <span className="font-mono">{x.n.toLocaleString('pt-BR')}</span>
          </span>
          <span className="mt-1 block h-2 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
            <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.round((x.n / maior) * 100)}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function GavetaDaConsulta({ c, hoje, aoFechar, aoVerALigacao }: { c: ConsultaNaTela; hoje: string; aoFechar: () => void; aoVerALigacao: () => void }) {
  const topo = topoDaConsulta(c);
  const faltam = c.linhas - c.saiu.length;
  return (
    <Gaveta
      titulo={c.titulo}
      aoFechar={aoFechar}
      fecharNoFundo
      voltarPara={TITULO}
      rodape={
        c.naLista ? (
          <Button type="button" className={BOTAO_DO_PE} onClick={aoVerALigacao}>
            Ver a ligação
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-5">
        <p className={`text-sm ${texto2}`}>
          {deQuem(c)}. {quando(c.em, hoje)}.
        </p>
        <Faixa tom={topo.tom} titulo={topo.titulo}>
          {topo.texto}
        </Faixa>
        <Secao titulo="O que saiu">
          {c.saiu.length ? (
            <>
              <ul className="divide-y divide-border">
                {c.saiu.map(([nome, valor], i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2 text-sm first:pt-0 last:pb-0">
                    <span className="min-w-0 flex-1 basis-40 break-words">{nome}</span>
                    <span className="min-w-0 break-words font-semibold">{valor}</span>
                  </li>
                ))}
              </ul>
              {faltam > 0 && <Dica>E mais {faltam.toLocaleString('pt-BR')} {faltam === 1 ? 'linha' : 'linhas'}. Aqui ficam só as primeiras.</Dica>}
            </>
          ) : (
            <p className="text-sm">Nada.</p>
          )}
        </Secao>
        {faltaUmCanal(c) && (
          <Secao titulo="O total completo">
            <p className="text-sm">Com todos os canais, está em Relatórios › Relatórios de vendas.</p>
          </Secao>
        )}
        <Secao titulo="A pergunta">
          <p className="text-sm">Fica na sua IA. Eu só vejo o que ela buscou.</p>
        </Secao>
        {!c.naLista && <Dica>Esta ligação já foi desligada.</Dica>}
      </div>
    </Gaveta>
  );
}

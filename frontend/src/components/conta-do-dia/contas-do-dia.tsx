'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { GavetaDaConvocacao } from '@/components/convocacao/gaveta-da-convocacao';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, Filtros, FiltroSelect, NomeComApoio, Selo, SituacoesContadas, TituloLista, Vazio, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api';
import { apiContaDoDia, type LinhaDaConta, type ListaDeContas, type PeriodoDasContas } from '@/lib/api-conta-do-dia';
import { soAMaisNova, type EstadoDaLeitura } from '@/lib/leitura-mais-nova';
import { FaixaDoVale } from './faixa-do-vale';
import { GavetaDaConta } from './gaveta-da-conta';
import { ROTULO_DA_SITUACAO, SITUACOES_DA_CONTA, tomDaConta } from './situacao';

// PESSOAS › CONTRATAÇÃO › CONTAS DO DIA (frente 3 da contratação, fase 8; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia", seção 1), no modelo das Convocações: o vale a creditar
// antes do turno, o título com a contagem, as situações contadas pelo servidor, a busca, o período no dia da loja (V46) e as
// linhas com "Abrir" — ou "Ver a convocação", enquanto a conta espera o ponto. Só a leitura mais nova pinta a tela (V64); a
// falha guarda a lista do MESMO filtro e avisa, e nunca vira "nenhuma conta" nem conta zero (V37, ERR-1615).

const PERIODOS: { v: PeriodoDasContas; rotulo: string }[] = [
  { v: 'este_mes', rotulo: 'Este mês' },
  { v: 'esta_semana', rotulo: 'Esta semana' },
  { v: 'mes_passado', rotulo: 'Mês passado' },
];

function Linha({ l, aoAbrir, aoVerConvocacao }: { l: LinhaDaConta; aoAbrir: () => void; aoVerConvocacao: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
      <div className="min-w-0 flex-1 basis-64 space-y-1 text-sm">
        <NomeComApoio nome={l.titulo} apoio={l.detalhe} />
        <span className="flex flex-wrap items-center gap-1.5">
          <Selo tom={tomDaConta(l.situacao, l.duvidaAberta)} quebrar>
            {l.rotulo}
          </Selo>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {l.abrir && (
          <Button type="button" variant="outline" size="sm" onClick={aoAbrir} aria-label={`Abrir ${l.titulo}`}>
            Abrir
          </Button>
        )}
        {l.verConvocacao && (
          <Button type="button" variant="outline" size="sm" onClick={aoVerConvocacao} aria-label={`Ver a convocação de ${l.titulo}`}>
            Ver a convocação
          </Button>
        )}
      </div>
    </li>
  );
}

/** `contaInicial`: a conta que abre com a tela ("Ver a conta do dia" nas Convocações, ou `?parte=contas&conta=…`). */
export function ContasDoDia({ contaInicial = null }: { contaInicial?: string | null }) {
  const [situacao, setSituacao] = useState(-1);
  const [periodo, setPeriodo] = useState<PeriodoDasContas>('este_mes');
  const [busca, setBusca] = useState('');
  const [buscaQueVale, setBuscaQueVale] = useState('');
  const [estado, setEstado] = useState<EstadoDaLeitura>('carregando');
  const [lida, setLida] = useState<{ dados: ListaDeContas; contagem: string; filtro: string } | null>(null);
  const [versao, setVersao] = useState(0);
  const [aberta, setAberta] = useState<string | null>(contaInicial);
  const [convocacao, setConvocacao] = useState<string | null>(null);
  const ler = useRef(soAMaisNova()).current;

  // A busca vai ao servidor uma pausa depois da última tecla (sem uma leitura por letra).
  useEffect(() => {
    const t = setTimeout(() => setBuscaQueVale(busca.trim()), 350);
    return () => clearTimeout(t);
  }, [busca]);

  // A contagem ignora a situação escolhida; as linhas, não: cada uma vale só para o filtro que a leu.
  const contagem = `${periodo}|${buscaQueVale}`;
  const filtro = `${contagem}|${situacao}`;

  const carregar = useCallback(() => {
    setEstado('carregando');
    void ler(
      () => apiContaDoDia.lista({ periodo, situacao: SITUACOES_DA_CONTA[situacao], busca: buscaQueVale }),
      (dados) => {
        setLida({ dados, contagem: `${periodo}|${buscaQueVale}`, filtro: `${periodo}|${buscaQueVale}|${situacao}` });
        setEstado('ok');
      },
      (e) => {
        // A recusa (perdeu o acesso, o módulo desligou) não deixa a lista antiga na tela.
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) setLida(null);
        setEstado('erro');
      },
    );
  }, [ler, periodo, situacao, buscaQueVale]);

  useEffect(() => {
    carregar();
  }, [carregar, versao]);

  const mudou = useCallback(() => setVersao((v) => v + 1), []);
  const falhou = estado === 'erro';
  const comContagem = lida && (!falhou || lida.contagem === contagem) ? lida.dados : null;
  const dados = lida && (!falhou || lida.filtro === filtro) ? lida.dados : null;
  const comFiltro = !!buscaQueVale || situacao >= 0;
  const limpar = () => {
    setBusca('');
    setBuscaQueVale('');
    setSituacao(-1);
  };

  return (
    <div className="space-y-4">
      <FaixaDoVale />
      <section className="space-y-3" aria-labelledby="contas-titulo">
        {comContagem ? (
          <>
            <TituloLista
              id="contas-titulo"
              titulo="Contas do dia"
              total={comContagem.total}
              mostrando={estado === 'ok' && dados ? dados.linhas.length : comContagem.total}
              um="conta no período"
              varios="contas no período"
            />
            <SituacoesContadas
              todas={{ rotulo: 'Todas', n: comContagem.total }}
              opcoes={SITUACOES_DA_CONTA.map((s) => ({
                rotulo: comContagem.situacoes.find((x) => x.id === s)?.rotulo ?? ROTULO_DA_SITUACAO[s],
                n: comContagem.contagens[s] ?? 0,
                ...(tomDaConta(s) === 'aviso' ? { tom: 'aviso' as const } : {}),
              }))}
              valor={situacao}
              aoMudar={setSituacao}
            />
          </>
        ) : (
          <h2 id="contas-titulo" tabIndex={-1} className="font-display text-xl font-bold outline-none">
            Contas do dia
          </h2>
        )}
        <Filtros emLinha>
          <FiltroBusca id="conta-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pessoa" />
          <FiltroSelect id="conta-periodo" rotulo="Período" opcoes={PERIODOS} valor={periodo} aoMudar={(v) => setPeriodo(v as PeriodoDasContas)} />
        </Filtros>

        {estado === 'carregando' && !lida && <SkeletonList rows={3} />}
        {falhou && (
          <Card className="flex flex-wrap items-center gap-3 border-l-4 border-l-destructive p-4 text-sm" role="alert">
            <span className="min-w-0 flex-1 basis-60">
              Não deu para ler as contas do dia.{dados ? ' A lista abaixo é a da última leitura.' : ''}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={carregar}>
              Tentar de novo
            </Button>
          </Card>
        )}
        {dados && dados.linhas.length > 0 && (
          <>
            <ul className={`m-0 list-none space-y-2 p-0 ${estado === 'ok' ? '' : 'opacity-60'}`} aria-busy={estado === 'carregando'}>
              {dados.linhas.map((l) => (
                <Linha key={l.convocacaoId} l={l} aoAbrir={() => setAberta(l.convocacaoId)} aoVerConvocacao={() => setConvocacao(l.convocacaoId)} />
              ))}
            </ul>
            {dados.linhas.length >= dados.limite && (
              <p className={`m-0 text-xs ${texto2}`}>Mostrando as {dados.limite} primeiras. Use a busca para achar as outras.</p>
            )}
            <p className={`m-0 text-xs ${texto2}`}>Nada sai por estimativa: sem marcação, não há conta.</p>
          </>
        )}
        {dados && estado === 'ok' && dados.linhas.length === 0 && (comFiltro ? (
          <Vazio aoLimpar={limpar} />
        ) : (
          <Vazio>
            <span>
              <b className="block text-foreground">{dados.vazio.titulo}</b>
              {dados.vazio.texto}
            </span>
          </Vazio>
        ))}
      </section>

      {aberta && <GavetaDaConta key={aberta} id={aberta} aoFechar={() => setAberta(null)} aoMudar={mudou} />}
      {convocacao && (
        <GavetaDaConvocacao
          id={convocacao}
          aoFechar={() => setConvocacao(null)}
          aoMudar={mudou}
          aoVerConta={(id) => {
            setConvocacao(null);
            setAberta(id);
          }}
        />
      )}
    </div>
  );
}

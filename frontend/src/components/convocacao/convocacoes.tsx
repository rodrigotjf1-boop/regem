'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  apiConvocacao,
  type ConvocacaoVista,
  type LinhaDaConvocacao,
  type ListaDeConvocacoes,
  type PeriodoDaLista,
  type SituacaoDaConvocacao,
} from '@/lib/api-convocacao';
import { soAMaisNova, type EstadoDaLeitura } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { FiltroBusca, Filtros, FiltroSelect, NomeComApoio, Selo, SituacoesContadas, TituloLista, Vazio, texto2 } from '@/components/ui/lista';
import { BlocoRepeticao } from './bloco-repeticao';
import { DialogoDesmarcar } from './dialogo-desmarcar';
import { DialogoMotivo } from './dialogo-motivo';
import { GavetaDaConvocacao } from './gaveta-da-convocacao';
import { tomDaSituacao } from './situacao';

// PESSOAS › CONTRATAÇÃO › CONVOCAÇÕES (frente 3 da contratação, fase 7; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Convocação", seção 5, linhas 4005–4127), no modelo do Estoque: o título com a contagem, as situações com a quantidade
// (a contagem vem do servidor e ignora o filtro de situação), a busca pela pessoa ou pela função e o período no SERVIDOR (o
// dia da loja — V46), as linhas com "Ver", "Desmarcar" (só no turno aceito que ainda não começou) e "Registrar o motivo"
// (a mesma pessoa nos mesmos dias), e o bloco "Pede revisão". Só a leitura mais nova pinta a tela (V64); a falha nunca vira
// "nenhuma convocação" (V37).

const SITUACOES: SituacaoDaConvocacao[] = ['esperando', 'aceita', 'nao_aceita', 'sem_resposta', 'desmarcada', 'trabalhada'];
const PERIODOS: { v: PeriodoDaLista; rotulo: string }[] = [
  { v: 'esta_e_proxima', rotulo: 'Esta semana e a próxima' },
  { v: 'este_mes', rotulo: 'Este mês' },
  { v: 'mes_passado', rotulo: 'Mês passado' },
];
const ROTULO_PADRAO: Record<SituacaoDaConvocacao, string> = {
  esperando: 'Esperando resposta',
  aceita: 'Aceitas',
  nao_aceita: 'Não aceitas',
  sem_resposta: 'Sem resposta',
  desmarcada: 'Desmarcadas',
  trabalhada: 'Trabalhadas',
};

function Linha({ l, aoVer, aoDesmarcar, aoMotivo, aoVerConta }: { l: LinhaDaConvocacao; aoVer: () => void; aoDesmarcar: () => void; aoMotivo: () => void; aoVerConta: () => void }) {
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
      <div className="min-w-0 flex-1 basis-64 space-y-1 text-sm">
        <NomeComApoio nome={l.titulo} apoio={l.detalhe} />
        <span className="flex flex-wrap items-center gap-1.5">
          <Selo tom={tomDaSituacao(l.situacao)} quebrar>
            {l.rotulo}
          </Selo>
          {l.pedeMotivo && <Selo tom="aviso">Falta o motivo da repetição</Selo>}
        </span>
        {l.motivoDoEnvio && <span className={`block text-xs ${texto2}`}>{l.motivoDoEnvio}</span>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {l.pedeMotivo && (
          <Button type="button" variant="outline" size="sm" onClick={aoMotivo} aria-label={`Registrar o motivo de ${l.titulo}`}>
            Registrar o motivo
          </Button>
        )}
        {l.podeDesmarcar && (
          <Button type="button" variant="destructive" size="sm" onClick={aoDesmarcar} aria-label={`Desmarcar ${l.titulo}`}>
            Desmarcar
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" onClick={aoVer} aria-label={`Ver ${l.titulo}`} id={`convocacao-ver-${l.id}`}>
          Ver
        </Button>
        {l.verConta && (
          <Button type="button" variant="outline" size="sm" onClick={aoVerConta} aria-label={`Ver a conta do dia de ${l.titulo}`}>
            Ver a conta do dia
          </Button>
        )}
      </div>
    </li>
  );
}

/** Abre o diálogo do desmarcar depois de ler a conta do turno (a conta é do servidor). */
function DesmarcarDaLista({ id, aoFechar, aoMudar, aoVerConta }: { id: string; aoFechar: () => void; aoMudar: () => void; aoVerConta: (convocacaoId: string) => void }) {
  const [c, setC] = useState<ConvocacaoVista | null>(null);
  const ler = useRef(soAMaisNova()).current;
  useEffect(() => {
    ler(
      () => apiConvocacao.ver(id),
      (v) => {
        if (v.desmarcar) setC(v);
        else {
          toast.error('Esta convocação não pode mais ser desmarcada: abra de novo.');
          aoFechar();
          aoMudar();
        }
      },
      (e) => {
        toast.error(e instanceof Error ? e.message : 'Não deu para abrir o desmarcar. Tente de novo.');
        aoFechar();
      },
    );
  }, [ler, id, aoFechar, aoMudar]);
  if (!c) return null;
  return <DialogoDesmarcar convocacao={c} aoFechar={aoFechar} aoDesmarcada={aoMudar} aoVerConta={aoVerConta} />;
}

/** `aoVerConta`: abre a conta do dia daquela convocação, na parte "Contas do dia" (fase 8). */
export function Convocacoes({ aoVerConta }: { aoVerConta: (convocacaoId: string) => void }) {
  const [situacao, setSituacao] = useState(-1);
  const [periodo, setPeriodo] = useState<PeriodoDaLista>('esta_e_proxima');
  const [busca, setBusca] = useState('');
  const [buscaQueVale, setBuscaQueVale] = useState('');
  const [estado, setEstado] = useState<EstadoDaLeitura>('carregando');
  const [dados, setDados] = useState<ListaDeConvocacoes | null>(null);
  const [versao, setVersao] = useState(0);
  const [aberta, setAberta] = useState<string | null>(null);
  const [desmarcar, setDesmarcar] = useState<string | null>(null);
  const [motivo, setMotivo] = useState<LinhaDaConvocacao | null>(null);
  const ler = useRef(soAMaisNova()).current;

  // A busca vai ao servidor uma pausa depois da última tecla (sem uma leitura por letra).
  useEffect(() => {
    const t = setTimeout(() => setBuscaQueVale(busca.trim()), 350);
    return () => clearTimeout(t);
  }, [busca]);

  const carregar = useCallback(() => {
    setEstado('carregando');
    void ler(
      () => apiConvocacao.lista({ periodo, situacao: situacao < 0 ? '' : SITUACOES[situacao], busca: buscaQueVale }),
      (d) => {
        setDados(d);
        setEstado('ok');
      },
      () => setEstado('erro'),
    );
  }, [ler, periodo, situacao, buscaQueVale]);

  useEffect(() => {
    carregar();
  }, [carregar, versao]);

  const mudou = useCallback(() => setVersao((v) => v + 1), []);
  const fecharDesmarcar = useCallback(() => setDesmarcar(null), []);
  const contagens = dados?.contagens;
  const total = dados?.total ?? 0;
  const linhas = dados?.linhas ?? [];
  const comFiltro = !!buscaQueVale || situacao >= 0;
  const limpar = () => {
    setBusca('');
    setBuscaQueVale('');
    setSituacao(-1);
  };

  return (
    <div className="space-y-4">
      <section className="space-y-3" aria-labelledby="convocacoes-titulo">
        <TituloLista
          id="convocacoes-titulo"
          titulo="Convocações"
          total={total}
          mostrando={estado === 'ok' ? linhas.length : total}
          um="convocação no período"
          varios="convocações no período"
        />
        <SituacoesContadas
          todas={{ rotulo: 'Todas', n: total }}
          opcoes={SITUACOES.map((s) => ({
            rotulo: dados?.situacoes.find((x) => x.id === s)?.rotulo ?? ROTULO_PADRAO[s],
            n: contagens?.[s] ?? 0,
            ...(s === 'esperando' ? { tom: 'aviso' as const } : {}),
          }))}
          valor={situacao}
          aoMudar={setSituacao}
        />
        <Filtros emLinha>
          <FiltroBusca id="convocacao-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pessoa" />
          <FiltroSelect id="convocacao-periodo" rotulo="Período" opcoes={PERIODOS} valor={periodo} aoMudar={(v) => setPeriodo(v as PeriodoDaLista)} />
        </Filtros>

        {estado === 'carregando' && !dados && <SkeletonList rows={3} />}
        {estado === 'erro' && (
          <Card className="flex flex-wrap items-center gap-3 border-l-4 border-l-destructive p-4 text-sm" role="alert">
            <span className="min-w-0 flex-1 basis-60">Não deu para ler as convocações.</span>
            <Button type="button" variant="outline" size="sm" onClick={carregar}>
              Tentar de novo
            </Button>
          </Card>
        )}
        {estado !== 'erro' && dados && (
          <>
            {linhas.length > 0 ? (
              <ul className={`m-0 list-none space-y-2 p-0 ${estado === 'carregando' ? 'opacity-60' : ''}`} aria-busy={estado === 'carregando'}>
                {linhas.map((l) => (
                  <Linha key={l.id} l={l} aoVer={() => setAberta(l.id)} aoDesmarcar={() => setDesmarcar(l.id)} aoMotivo={() => setMotivo(l)} aoVerConta={() => aoVerConta(l.id)} />
                ))}
              </ul>
            ) : estado === 'ok' && comFiltro ? (
              <Vazio aoLimpar={limpar} />
            ) : estado === 'ok' ? (
              <Vazio>
                <span>
                  <b className="block text-foreground">{dados.vazio.titulo}</b>
                  {dados.vazio.texto}
                </span>
              </Vazio>
            ) : null}
            {dados.linhas.length >= dados.limite && (
              <p className={`m-0 text-xs ${texto2}`}>Mostrando as {dados.limite} primeiras pela data. Use a busca para achar as outras.</p>
            )}
          </>
        )}
      </section>

      <BlocoRepeticao versao={versao} />

      {aberta && <GavetaDaConvocacao id={aberta} aoFechar={() => setAberta(null)} aoMudar={mudou} aoVerConta={aoVerConta} />}
      {desmarcar && <DesmarcarDaLista id={desmarcar} aoFechar={fecharDesmarcar} aoMudar={mudou} aoVerConta={aoVerConta} />}
      {motivo && (
        <DialogoMotivo
          convocacaoId={motivo.id}
          titulo={motivo.titulo}
          aoFechar={() => setMotivo(null)}
          aoGravado={() => {
            setMotivo(null);
            mudou();
          }}
        />
      )}
    </div>
  );
}

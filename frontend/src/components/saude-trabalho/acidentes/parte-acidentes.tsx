'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAcidentes, type FiltroDosAcidentes } from '@/lib/api-saude-acidentes';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { LIMITES_DO_CASO, SITUACOES_DO_CASO, type CasoNaLista, type ListaDosAcidentes } from '@/lib/saude-acidentes';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { SeloDoPrazo } from '@/components/prazos-pessoas/pecas';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { FiltroBusca, Filtros, FiltroSelect, ListaDados, NomeComApoio, SituacoesContadas, texto2, TituloLista } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dica } from '../pecas';
import { AbrirCaso } from './abrir-caso';
import { TITULO_DOS_ACIDENTES } from './comum';
import { OCaso } from './o-caso';

// PESSOAS › SAÚDE E SEGURANÇA › ACIDENTES (protótipo `mockups/regem-saude-e-seguranca.html`, "Alguém se machucou"; SST-9): os casos, com o que
// falta comunicar no alto, e a ficha de cada um. O gerente vê os da loja dele, se o presidente deixa: quando não, a frase é a do servidor.

type Filtro = Required<FiltroDosAcidentes>;
const SEM_FILTRO: Filtro = { situacao: '', loja: '', busca: '' };
const mesmoFiltro = (a: Filtro, b: Filtro) => a.situacao === b.situacao && a.loja === b.loja && a.busca === b.busca;
const daBusca = (texto: string): string => texto.trim().slice(0, LIMITES_DO_CASO.busca);
/** `filtro`: aquele com que a lista foi LIDA (V64). `fechado`: o presidente deixou os acidentes só com ele, e a frase diz com quem falar. */
type Estado = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'fechado'; msg: string } | { tipo: 'pronto'; d: ListaDosAcidentes; filtro: Filtro; velha?: string };

export function ParteAcidentes({ caso, aoAbrir, aoVerLoja }: { caso: string | null; aoAbrir: (caso: string | null) => void; aoVerLoja: (loja: string) => void }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'lendo' });
  const [f, setF] = useState<Filtro>(SEM_FILTRO);
  const [texto, setTexto] = useState('');
  const [vez, setVez] = useState(0);
  const [lendo, setLendo] = useState(false);
  const [abrindo, setAbrindo] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  // As lojas da última leitura boa: os filtros continuam na tela quando uma leitura falha.
  const base = useRef<ListaDosAcidentes | null>(null);
  const mudar = (campos: Partial<Filtro>) => setF((a) => ({ ...a, ...campos }));

  // A busca espera a pessoa parar de digitar (uma leitura, não uma por letra).
  useEffect(() => {
    const t = setTimeout(() => setF((a) => (a.busca === daBusca(texto) ? a : { ...a, busca: daBusca(texto) })), 300);
    return () => clearTimeout(t);
  }, [texto]);
  // A lista só é lida quando está à vista, e de novo na volta de um caso: o que se fez lá muda o que ela diz.
  const naLista = caso === null;
  useEffect(() => {
    if (!naLista) return;
    setLendo(true);
    void ler(
      () => apiAcidentes.listar(f),
      (d) => {
        base.current = d;
        setEstado({ tipo: 'pronto', d, filtro: f });
      },
      (e) => {
        const msg = handleApiError(e, 'Não consegui carregar os acidentes agora. Nada mudou.');
        if (e instanceof ApiError && e.code === 'ACIDENTES_FECHADOS') return setEstado({ tipo: 'fechado', msg });
        setEstado((antes) => (antes.tipo === 'pronto' && mesmoFiltro(antes.filtro, f) && falhaDePassagem(e) ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
      },
      () => setLendo(false),
    );
    return () => ler.invalidar();
  }, [ler, naLista, f, vez]);
  const recarregar = useCallback(() => setVez((n) => n + 1), []);
  const limpar = () => {
    setTexto('');
    setF(SEM_FILTRO);
  };

  if (caso)
    return (
      <OCaso
        key={caso}
        id={caso}
        aoVoltar={() => {
          aoAbrir(null);
          setTimeout(() => document.getElementById(TITULO_DOS_ACIDENTES)?.focus(), 0);
        }}
        aoVerLoja={aoVerLoja}
      />
    );

  if (estado.tipo === 'fechado') return <EmptyState icon="🔒" title="Os acidentes ficam com o presidente" description={estado.msg} />;
  const d = estado.tipo === 'pronto' ? estado.d : null;
  const conhecida = d ?? base.current;
  const { contagem } = conhecida ?? {};
  const algum = !!contagem && contagem.todos + (contagem.desfeito ?? 0) > 0;
  const filtrando = f.busca !== '' || f.loja !== '' || f.situacao !== '';
  const lojas = conhecida?.lojas ?? [];
  const filtros = conhecida && (algum || filtrando) && (
    <Filtros>
      <FiltroBusca id="acidentes-busca" valor={texto} aoMudar={setTexto} placeholder="Buscar pessoa ou função" />
      {lojas.length > 1 && <FiltroSelect id="acidentes-loja" rotulo="Loja" todos="Todas as lojas" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={f.loja} aoMudar={(loja) => mudar({ loja })} />}
    </Filtros>
  );
  const seMachucou = (
    <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={() => setAbrindo(true)}>
      Alguém se machucou
    </Button>
  );

  let corpo: React.ReactNode;
  if (estado.tipo === 'lendo')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os acidentes…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  else if (estado.tipo === 'erro')
    corpo = (
      <div className="space-y-3">
        {filtros}
        <Card className="p-4">
          <Falhou msg={estado.msg} tentar={recarregar} />
        </Card>
      </div>
    );
  else if (!algum && !filtrando)
    corpo = <EmptyState title="Nenhum acidente anotado" description="Se alguém se machucar em serviço, abra a ficha aqui. Ela fica pronta para o contador comunicar dentro do prazo." />;
  else {
    const { linhas, total } = estado.d;
    const doFiltro = estado.d.contagem;
    // Uma situação sem ninguém some do filtro, menos a que está escolhida.
    const opcoes = SITUACOES_DO_CASO.filter((s) => (doFiltro[s.situacao] ?? 0) > 0 || f.situacao === s.situacao);
    corpo = (
      <div className={cn('space-y-3', lendo && 'opacity-70')} aria-busy={lendo}>
        {estado.velha && (
          <Card className="p-3">
            <Falhou msg={`${estado.velha} A lista é a da leitura de antes.`} tentar={recarregar} />
          </Card>
        )}
        <SituacoesContadas
          todas={{ rotulo: 'Todos', n: doFiltro.todos }}
          opcoes={opcoes.map((s) => ({ rotulo: s.nome, n: doFiltro[s.situacao] ?? 0, tom: s.tom }))}
          valor={opcoes.findIndex((s) => s.situacao === f.situacao)}
          aoMudar={(i) => mudar({ situacao: i < 0 ? '' : opcoes[i].situacao })}
        />
        {filtros}
        {linhas.length === 0 ? (
          <Card className={`flex flex-col items-center gap-2 p-8 text-center text-sm ${texto2}`}>
            <b className="text-foreground">Nenhum acidente com esse filtro</b>
            Mude a busca, a loja ou a situação.
            <Button type="button" variant="outline" size="sm" onClick={limpar}>
              Limpar filtros
            </Button>
          </Card>
        ) : (
          <ListaDados<CasoNaLista>
            legenda="Os acidentes de trabalho, com o que falta em cada um"
            linhas={linhas}
            chave={(l) => l.id}
            nome={(l) => l.nome}
            colunas={[
              { titulo: 'Quem', celula: (l) => <NomeComApoio nome={l.nome} apoio={l.sub} /> },
              { titulo: 'Quando', classe: 'min-w-40', celula: (l) => l.quando },
              {
                titulo: 'Situação',
                classe: 'min-w-52',
                inteira: true,
                celula: (l) => (
                  <span className="block space-y-1">
                    <SeloDoPrazo tom={l.selo.tom}>{l.selo.texto}</SeloDoPrazo>
                    <span className={`block break-words text-xs ${texto2}`}>{l.frase}</span>
                  </span>
                ),
              },
            ]}
            acoes={(l) => [{ rotulo: 'Abrir', icone: FolderOpen, aoClicar: () => aoAbrir(l.id), tom: 'primaria' }]}
          />
        )}
        {total > linhas.length && <Dica>Aqui estão os {linhas.length} mais novos, de {total}. Para achar um antigo, busque pelo nome.</Dica>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className={`max-w-3xl break-words text-sm ${texto2}`}>
        Corte, queimadura, queda ou batida de moto em serviço. Primeiro a pessoa. Depois a ficha, que fica pronta para o contador comunicar dentro do prazo.
      </p>
      <TituloLista id={TITULO_DOS_ACIDENTES} titulo="Acidentes" total={contagem?.todos ?? 0} mostrando={d?.linhas.length ?? 0} um="caso" varios="casos" semLeitura={!d}>
        {conhecida?.podeGravar && seMachucou}
      </TituloLista>
      {corpo}
      {abrindo && (
        <AbrirCaso
          loja={f.loja}
          voltarPara={TITULO_DOS_ACIDENTES}
          aoFechar={() => setAbrindo(false)}
          aoAbrir={(id, r) => {
            setAbrindo(false);
            if (r) toast.success(r.feito, 9000);
            aoAbrir(id);
          }}
        />
      )}
    </div>
  );
}

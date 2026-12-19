'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Partes } from '@/components/ui/partes';
import { Skeleton } from '@/components/ui/skeleton';
import { texto2 } from '@/components/ui/lista';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { apiPontoOficial } from '@/lib/api-ponto-oficial';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { juntarNomes, temListas, type SituacaoDoPonto } from '@/lib/ponto-oficial';
import { toast } from '@/lib/toast';
import { CartaoPontoOficial } from './cartao-ponto-oficial';
import { DesligarSecullum } from './desligar-secullum';
import { LigarSecullum } from './ligar-secullum';
import { NaoGravadasDaLoja } from './nao-gravadas-da-loja';
import { PessoasNaSecullum } from './pessoas-na-secullum';
import { ErroDaLista, PontoDoDia } from './ponto-do-dia';

// O PONTO OFICIAL PELA SECULLUM em Pessoas › Gerenciamento de ponto (fase P1; protótipo `mockups/regem-ponto-secullum.html`,
// aprovado pelo dono em 19/12/2026 com as recomendadas): o cartão "Ponto oficial" no alto (PS-1) e, com a Secullum ligada, as
// partes "Ponto" e "Pessoas na Secullum". Presidente e gerente (o servidor recorta a loja do gerente); só o presidente liga,
// religa e desliga (PS-2). Tudo só na nuvem: no servidor da loja (o build com NEXT_PUBLIC_EDGE=1) as rotas não existem, e a
// tela diz onde ver. A situação se relê a cada minuto com a aba visível (V102); a leitura que chega depois de outra não pinta.

const RELER_MS = 60_000;
type Parte = 'ponto' | 'pessoas';
type Gaveta = 'ligar' | 'religar' | 'continuar' | null;

export function PontoOficial({ ehPresidente, aoMudarSituacao }: { ehPresidente: boolean; aoMudarSituacao?: (s: SituacaoDoPonto | null) => void }) {
  const [situacao, setSituacao] = useState<SituacaoDoPonto | null>(null);
  const [erro, setErro] = useState('');
  const [hoje, setHoje] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const [parte, setParte] = useState<Parte>('ponto');
  const [gaveta, setGaveta] = useState<Gaveta>(null);
  const [desligar, setDesligar] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  const avisar = useRef(aoMudarSituacao);
  avisar.current = aoMudarSituacao;

  const carregar = useCallback(() => {
    setHoje(hojeNaLoja());
    ler(
      () => apiPontoOficial.situacao(),
      (s) => {
        setErro('');
        setSituacao(s);
        avisar.current?.(s);
      },
      (e) => setErro(e instanceof Error ? e.message : 'Não consegui ler o ponto oficial agora.'),
    );
  }, [ler]);

  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    carregar();
  }, [carregar, versao]);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    return lerComAbaVisivel(() => setVersao((v) => v + 1), RELER_MS);
  }, []);

  if (NO_SERVIDOR_DA_LOJA)
    return (
      <Card role="note" className="space-y-1 p-4 text-sm">
        <p className="font-display text-base font-bold">Ponto oficial · Secullum</p>
        <p className={texto2}>O ponto oficial da Secullum aparece no Regem na nuvem: abra esta mesma tela lá. Aqui, no servidor da loja, ele não aparece.</p>
      </Card>
    );

  if (!situacao || !hoje)
    return erro ? (
      <ErroDaLista texto={`Não consegui ler o ponto oficial agora. ${erro}`} aoTentar={carregar} />
    ) : (
      <Card className="space-y-3 p-4" aria-busy="true">
        <p className="sr-only" role="status">
          Carregando o ponto oficial…
        </p>
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-10 w-40" />
      </Card>
    );

  const comListas = temListas(situacao.estado) && situacao.lojas.length > 0;
  const concluir = (mensagem: string) => {
    toast.success(mensagem);
    setGaveta(null);
    setDesligar(false);
    setVersao((v) => v + 1);
  };

  return (
    <div className="space-y-4">
      <CartaoPontoOficial
        situacao={situacao}
        hoje={hoje}
        ehPresidente={ehPresidente}
        aoLigar={() => setGaveta('ligar')}
        aoContinuar={() => setGaveta('continuar')}
        aoReligar={() => setGaveta('religar')}
        aoDesligar={() => setDesligar(true)}
      />
      {erro && <ErroDaLista texto={`Não consegui atualizar o ponto oficial agora (${erro}). O cartão mostra a última leitura.`} aoTentar={carregar} />}
      {(situacao.naoGravadas ?? 0) > 0 && <NaoGravadasDaLoja quantas={situacao.naoGravadas ?? 0} hoje={hoje} versao={versao} />}

      {comListas && (
        <section className="space-y-4" aria-label="Ponto oficial da Secullum">
          <Partes
            rotulo="Partes do ponto oficial"
            ativa={parte}
            aoEscolher={setParte}
            partes={[
              { key: 'ponto', label: 'Ponto' },
              { key: 'pessoas', label: 'Pessoas na Secullum' },
            ]}
          />
          {parte === 'ponto' ? (
            <PontoDoDia
              situacao={situacao}
              hoje={hoje}
              versao={versao}
              ehPresidente={ehPresidente}
              aoReligar={() => setGaveta('religar')}
              aoVerPessoas={() => setParte('pessoas')}
            />
          ) : (
            <PessoasNaSecullum situacao={situacao} hoje={hoje} versao={versao} />
          )}
        </section>
      )}

      {gaveta && (
        <LigarSecullum
          modo={gaveta}
          usuarioAtual={situacao.usuario}
          bancoJaEscolhido={!!situacao.banco}
          aoFechar={() => {
            setGaveta(null);
            setVersao((v) => v + 1);
          }}
          aoConcluir={concluir}
        />
      )}
      {desligar && (
        <DesligarSecullum
          lojas={situacao.lojas.length ? juntarNomes(situacao.lojas.map((l) => l.nome)) : ''}
          aoFechar={() => setDesligar(false)}
          aoConcluir={concluir}
        />
      )}
    </div>
  );
}

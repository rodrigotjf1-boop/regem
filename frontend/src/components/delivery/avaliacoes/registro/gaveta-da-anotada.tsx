'use client';

import { useState } from 'react';
import { BOTAO_DO_PE, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { Faixa } from '@/components/prazos-pessoas/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { CorpoDaGaveta, useGaveta } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { handleApiError } from '@/lib/api';
import { apiRegistro } from '@/lib/api-registro';
import { diaCurto } from '@/lib/prazos-pessoas';
import { quandoChegou, type Anotada, type TelaDoRegistro } from '@/lib/registro-do-mes';
import { toast } from '@/lib/toast';
import { EscreverAReclamacao } from './escrever-a-reclamacao';

// UMA RECLAMAÇÃO QUE A EQUIPE ANOTOU: onde e quando chegou, o que foi feito e quem anotou. Dá para mudar, e para tirar a que entrou por engano.

const CORPO = 'reclamacao-anotada';

export function GavetaDaAnotada({
  id,
  nome,
  t,
  voltarPara,
  aoFechar,
  aoMudar,
}: {
  id: string;
  nome: string;
  t: Pick<TelaDoRegistro, 'hoje' | 'anotaDesde' | 'letras' | 'lojas' | 'todasAsLojas'>;
  voltarPara: string;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const { estado, g: a, carregar, trocar } = useGaveta<Anotada>(() => apiRegistro.anotada(id), 'Não consegui abrir esta reclamação agora.');
  const [aberto, setAberto] = useState<'mudar' | 'tirar' | null>(null);
  const envio = useEnvio();
  const ficou = (nova: Anotada | null, recado?: string) => {
    setAberto(null);
    if (recado) toast.error(recado, 9000);
    if (nova) trocar(nova);
    else carregar();
    aoMudar();
  };
  const tirar = (qual: Anotada) =>
    void envio.mandar(
      { tirar: qual.id, versao: qual.versao },
      () => apiRegistro.tirar(qual.id, qual.versao),
      () => {
        toast.success('Ela saiu da lista do mês.');
        aoMudar();
        aoFechar();
      },
      (e) => {
        const agora = (e.details as { reclamacao?: Anotada } | undefined)?.reclamacao;
        if (!agora?.id && e.status !== 404) return false;
        ficou(agora?.id ? agora : null, handleApiError(e, 'Esta reclamação mudou enquanto você lia.'));
        return true;
      },
    );

  // Uma gaveta por vez: a de mudar entra no lugar desta, e volta para ela.
  if (a && aberto === 'mudar') return <EscreverAReclamacao t={t} a={a} voltarPara={CORPO} aoFechar={() => setAberto(null)} aoGravar={(nova) => ficou(nova)} aoMudar={ficou} />;
  return (
    <Gaveta
      titulo={a?.oQue ?? nome}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>
            Fechar
          </Button>
          {a && (
            <>
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto('tirar')}>
                Tirar da lista
              </Button>
              <Button type="button" className={BOTAO_DO_PE} onClick={() => setAberto('mudar')}>
                Mudar
              </Button>
            </>
          )}
        </>
      }
    >
      <CorpoDaGaveta estado={estado} lendo="Lendo a reclamação" tentar={carregar}>
        {(x) => (
          <div id={CORPO} className="space-y-4 text-sm focus:outline-none" tabIndex={-1} data-foco-inicial>
            <p className={`break-words ${texto2}`}>{[x.lugarNome, t.todasAsLojas && x.loja].filter(Boolean).join(' · ')}</p>
            {x.resolvida ? (
              <Faixa tom="ok" titulo="Resolvida">
                {`Em ${diaCurto(x.resolvida)}.`}
              </Faixa>
            ) : (
              <Faixa tom="warn" titulo="Aberta">
                {x.feito ? 'A loja já respondeu, e falta terminar.' : 'A loja ainda não respondeu.'}
              </Faixa>
            )}
            <Secao titulo="O que aconteceu">
              <Pares>
                <Par rotulo="Onde">{x.lugarNome}</Par>
                <Par rotulo="Quando">{quandoChegou(x)}</Par>
              </Pares>
            </Secao>
            <Secao titulo="O que foi feito">
              <p className="break-words">{x.feito ?? 'Ainda nada. Quando a loja responder, conte aqui.'}</p>
            </Secao>
            <Secao titulo="Quem anotou">
              <Pares>
                <Par rotulo="Anotada">{`${x.por ?? 'A equipe'}, em ${diaCurto(x.anotadaDia)}`}</Par>
                {x.mudadaDia && <Par rotulo="Mudada">{`${x.mudadaPor ?? 'A equipe'}, em ${diaCurto(x.mudadaDia)}`}</Par>}
              </Pares>
            </Secao>
          </div>
        )}
      </CorpoDaGaveta>
      {a && aberto === 'tirar' && (
        <QuadroDoEnvio titulo="Tirar esta reclamação da lista?" confirmar="Tirar da lista" perigo pronto voltarPara={CORPO} envio={envio} aoFechar={() => setAberto(null)} aoEnviar={() => tirar(a)}>
          <div className="space-y-2 focus:outline-none" tabIndex={-1} data-foco-inicial>
            <p className="break-words">
              <b>{a.oQue}</b>, de {diaCurto(a.dia)}.
            </p>
            <p className="break-words">Tire só a que entrou por engano. Ela sai da lista e dos números do mês, e fica guardado quem tirou.</p>
          </div>
        </QuadroDoEnvio>
      )}
    </Gaveta>
  );
}

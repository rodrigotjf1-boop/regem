'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiContrato, type GavetaDoContrato as Dados } from '@/lib/api-contrato';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { GavetaDoContrato, type ErroDaLeitura } from './gaveta-do-contrato';
import { envelopeDaVez, seloDoEnvelope } from './textos-do-contrato';

// O CONTRATO na gaveta da admissão (frente 2 da contratação, mig 584; protótipo `mockups/regem-contratacao-intermitente.html`,
// aba "Contrato e assinatura"). Na linha "Contrato" do "O que falta para trabalhar": a situação do envelope e "Abrir o
// contrato", que abre a gaveta "Contrato e documentos" por cima. A leitura é uma só (a parte em linha e a gaveta usam a
// mesma), só a mais nova vale (V64); depois de cada ação, relê e avisa a gaveta da admissão (`aoMudar`), que relê a lista.
// A gaveta da admissão (B2) só monta este componente com estas propriedades — nunca mude a assinatura sem combinar.

export interface PropsDoContratoDaAdmissao {
  /** A admissão aberta na gaveta. */
  admissaoId: string;
  /** Chamado depois de uma mudança que mexe na lista do que falta (anexou, assinou), para a gaveta reler. */
  aoMudar: () => void;
}

export function ContratoDaAdmissao({ admissaoId, aoMudar }: PropsDoContratoDaAdmissao) {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<ErroDaLeitura>(null);
  const [aberta, setAberta] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  const idDoBotao = `contrato-abrir-${admissaoId}`;

  const carregar = useCallback(() => {
    void ler(
      () => apiContrato.ler(admissaoId),
      (d) => {
        setDados(d);
        setErro(null);
      },
      (e) => {
        // A falta de acesso e a admissão de outra loja não são falha de leitura: a tela diz o porquê (V37).
        const aviso = e instanceof ApiError && (e.status === 403 || e.status === 404);
        setErro({ texto: aviso && e instanceof Error ? e.message : 'Não deu para ler o envelope. Confira a internet e tente de novo.', aviso });
      },
    );
  }, [admissaoId, ler]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const mudou = () => {
    carregar();
    aoMudar();
  };

  const principal = dados ? envelopeDaVez(dados.envelopes, 'admissao') : null;
  const selo = seloDoEnvelope(principal);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {dados ? (
        <Selo tom={selo.tom}>{selo.texto}</Selo>
      ) : erro ? (
        <span role="alert" className="min-w-0 basis-60">
          {erro.texto}
        </span>
      ) : (
        <span className={texto2}>Lendo o envelope…</span>
      )}
      {!dados && erro && !erro.aviso && (
        <Button type="button" variant="outline" size="sm" onClick={carregar}>
          Tentar de novo
        </Button>
      )}
      {(dados || !erro?.aviso) && (
        <Button id={idDoBotao} type="button" variant="outline" size="sm" onClick={() => setAberta(true)} aria-haspopup="dialog">
          Abrir o contrato
        </Button>
      )}
      {aberta && (
        <GavetaDoContrato
          admissaoId={admissaoId}
          dados={dados}
          erro={erro}
          aoTentarDeNovo={carregar}
          aoFechar={() => setAberta(false)}
          aoMudar={mudou}
          voltarPara={idDoBotao}
        />
      )}
    </div>
  );
}

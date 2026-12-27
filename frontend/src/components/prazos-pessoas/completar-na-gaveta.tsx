'use client';

import { useState } from 'react';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import { corpoDaPessoa, type DadosDeTodos, type PessoaNaTela, type Rascunho } from '@/lib/prazos-pessoas';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Secao } from '@/components/financeiro/contas/pecas';
import { SkeletonList } from '@/components/ui/skeleton';
import { CamposDaPessoa } from './dados-que-faltam';
import { doErro, useEnvio } from './use-envio';

// "FALTA O DADO", dentro da gaveta da pessoa: os mesmos campos da tela de todos, só os dela. O "Gravar" fica no pé da gaveta e manda este
// formulário pelo `form`.

export const FORM_DOS_DADOS = 'prazo-dados';

export function CompletarNaGaveta({
  pessoaId,
  aoOcupar,
  aoGravar,
}: {
  pessoaId: string;
  /** Gravando ou não: o pé da gaveta troca o botão. */
  aoOcupar: (sim: boolean) => void;
  /** `falta`: o que ainda falta desta pessoa depois de gravar; nulo, nada. */
  aoGravar: (nome: string, falta: string | null) => void;
}) {
  const leitura = useLeitura<DadosDeTodos>(apiPrazos.dados, 0, 'Não consegui ler os dados desta pessoa agora.');
  const [r, setR] = useState<Rascunho>({});
  const envio = useEnvio();

  if (leitura.l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os dados…
        </p>
        <SkeletonList rows={2} />
      </div>
    );
  if (leitura.l.tipo === 'erro') return <Falhou msg={leitura.l.msg} tentar={leitura.carregar} />;
  const d = leitura.l.v;
  const p = d.pessoas.find((x) => x.id === pessoaId);
  if (!p) return <p className="text-sm">Esta pessoa não está mais na sua equipe.</p>;

  const enviar = async () => {
    const corpo = corpoDaPessoa(p, r);
    if (!corpo) {
      envio.setErro('Preencha pelo menos um dado para gravar.');
      return;
    }
    aoOcupar(true);
    await envio.mandar(
      corpo,
      () => apiPrazos.gravarDados({ pessoas: [corpo] }),
      (novo) => {
        const agora = novo.pessoas.find((x) => x.id === pessoaId);
        leitura.trocar(novo);
        setR({});
        aoGravar(p.nome, agora?.falta.length ? agora.faltaTexto : null);
      },
      (e) => {
        const agora = (doErro<{ pessoas: PessoaNaTela[] }>(e).pessoas ?? []).find((x) => x.id === pessoaId);
        if (e.code !== 'DADOS_MUDARAM' || !agora) return false;
        leitura.trocar({ ...d, pessoas: d.pessoas.map((x) => (x.id === pessoaId ? agora : x)) });
        setR({});
        return false;
      },
    );
    aoOcupar(false);
  };

  return (
    <Secao titulo="O que você sabe">
      <form
        id={FORM_DOS_DADOS}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void enviar();
        }}
      >
        <fieldset disabled={envio.enviando} className="min-w-0">
          <legend className="sr-only">Os dados de {p.nome}</legend>
          <CamposDaPessoa p={p} r={r} hoje={d.hoje} id={FORM_DOS_DADOS} comFerias aoMudar={setR} />
        </fieldset>
      </form>
      {envio.erro && (
        <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 text-sm">
          {envio.erro}
        </p>
      )}
    </Secao>
  );
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { TextoEmPartes } from '@/components/seguranca-alimentos/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialogo } from '@/components/ui/sobreposto';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { ApiError, handleApiError } from '@/lib/api';
import { apiEquipe } from '@/lib/api-seguranca-alimentos';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { LeituraParaMim, ParaMim } from '@/lib/seguranca-alimentos';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { cn } from '@/lib/utils';

// O CURSO E OS PROCEDIMENTOS QUE ESPERAM QUEM ENTROU, EM TAREFAS (protótipo `mockups/regem-seguranca-dos-alimentos.html`, aba "Equipe e
// papéis"): o endereço do curso que a loja mandou e o texto que a pessoa lê e confirma. Quase sempre não há nada, e nada aparece: nem com a
// peça desligada, nem no servidor da loja, nem se a leitura falhar ou vier fora do formato. O bloco mora numa tela de todos e nunca a derruba.

const DE_NOVO_MS = 60_000;
const BLOCO = 'cozinha-para-ler';
const RECADO = `${BLOCO}-recado`;

/** A resposta fora do formato vale como nada esperando. */
function certo(v: unknown): ParaMim {
  const d = v as Partial<ParaMim> | null;
  const leituras = Array.isArray(d?.leituras) ? d.leituras.filter((l) => !!l?.documento && Array.isArray(l.texto)) : [];
  return { curso: d?.curso && typeof d.curso.onde === 'string' ? d.curso : null, leituras };
}

export function CozinhaParaLer() {
  return NO_SERVIDOR_DA_LOJA ? null : <DaPessoa />;
}

function DaPessoa() {
  const [d, setD] = useState<ParaMim | null>(null);
  const [recado, setRecado] = useState('');
  const [lendo, setLendo] = useState<LeituraParaMim | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const irPara = useLevarOFoco();

  const carregar = useCallback(() => void ler(apiEquipe.paraMim, (r) => setD(certo(r)), () => undefined), [ler]);
  useEffect(() => {
    carregar();
    const parar = lerComAbaVisivel(carregar, DE_NOVO_MS);
    return () => {
      parar();
      ler.invalidar();
    };
  }, [carregar, ler]);

  async function confirmar(l: LeituraParaMim) {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    try {
      const r = await apiEquipe.li({ documento: l.documento, versao: l.versao });
      ler.invalidar();
      setD(certo(r));
      setRecado(`${l.nome}: ${r.feito.charAt(0).toLowerCase()}${r.feito.slice(1)}`);
      setLendo(null);
      // O diálogo que fecha devolve o cursor ao bloco; o recado do que aconteceu vem por cima.
      irPara(RECADO);
    } catch (e) {
      // O texto mudou enquanto ela lia, ou não espera mais por ela: a lista de agora diz o que ler.
      if (e instanceof ApiError && (e.code === 'MUDOU' || e.code === 'LEITURA_NAO_ENCONTRADA')) {
        setLendo(null);
        setRecado(handleApiError(e));
        irPara(RECADO);
        return carregar();
      }
      setErro(handleApiError(e, 'Não consegui confirmar agora. Tente de novo.'));
    } finally {
      setEnviando(false);
    }
  }

  // Confirmado o último, o bloco continua até ela sair da página: é nele que está o "confirmado".
  if (!d || (!d.curso && !d.leituras.length && !recado)) return null;
  return (
    <Card id={BLOCO} tabIndex={-1} className="mb-5 space-y-3 p-4 text-sm focus:outline-none" data-cozinha-para-ler>
      <h2 className="font-display text-base font-bold">Da cozinha, para você</h2>
      {recado && (
        <p id={RECADO} tabIndex={-1} role="status" className="break-words rounded-lg bg-ok/10 px-3 py-2 font-semibold focus:outline-none">
          {recado}
        </p>
      )}
      {d.curso && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-border bg-card p-4">
          <span className="min-w-0 flex-1 basis-52">
            <b className="block break-words">Curso de manipulação de alimentos</b>
            <span className="block break-words text-foreground/75">{d.curso.texto}</span>
          </span>
          <a href={d.curso.onde} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ size: 'sm' }), 'h-auto min-h-11 whitespace-normal')}>
            Abrir o curso
          </a>
        </div>
      )}
      {d.leituras.length > 0 && (
        <ul className="grid gap-2">
          {d.leituras.map((l) => (
            <li key={`${l.documento}-${l.versao}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-border bg-card p-4">
              <span className="min-w-0 flex-1 basis-52">
                <b className="block break-words">{l.nome}</b>
                <span className="block break-words text-foreground/75">{l.novo ? `${l.loja}. O texto mudou desde a última vez que você leu.` : l.loja}</span>
              </span>
              <Button type="button" className="h-auto min-h-11 whitespace-normal" aria-label={`Ler: ${l.nome}`} onClick={() => setLendo(l)}>
                Ler
              </Button>
            </li>
          ))}
        </ul>
      )}
      {lendo && (
        <Dialogo
          titulo={lendo.nome}
          largura="lg"
          fecharNoFundo={false}
          voltarPara={BLOCO}
          aoFechar={() => {
            setLendo(null);
            setErro('');
          }}
          rodape={
            <>
              <Button type="button" variant="outline" disabled={enviando} onClick={() => setLendo(null)}>
                Voltar
              </Button>
              <Button type="button" className="h-auto min-h-11 whitespace-normal" disabled={enviando} onClick={() => void confirmar(lendo)}>
                {enviando ? 'Um instante…' : 'Li e entendi'}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <p className="break-words text-sm">{`${lendo.loja}. Se alguma coisa não é assim na loja, não confirme e avise o gerente.`}</p>
            <TextoEmPartes partes={lendo.texto} />
            {erro && (
              <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 text-sm">
                {erro}
              </p>
            )}
          </div>
        </Dialogo>
      )}
    </Card>
  );
}

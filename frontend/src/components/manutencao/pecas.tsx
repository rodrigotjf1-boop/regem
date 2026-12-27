'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import { fotoReduzida } from '@/components/cozinha/foto-do-visor';
import { useEnvio as useEnvioComum } from '@/components/cozinha/pecas';
import type { Leitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError, handleApiError } from '@/lib/api';
import { fotoNaTela } from '@/lib/api-cozinha';
import { semResposta } from '@/lib/fila-do-aparelho';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { LinhaDaFicha } from '@/lib/manutencao';

// AS PEÇAS DA MANUTENÇÃO (protótipo `mockups/regem-manutencao-preventiva.html`): o envio que sabe o que fazer com cada recusa, a foto, as linhas
// da ficha e os estados de carregar. O resto vem das peças comuns das outras telas.

/** O que mudou enquanto a pessoa olhava: o quadro fecha, a tela relê e o aviso diz o que aconteceu. */
const PEDE_RELER: ReadonlySet<string> = new Set([
  'SERVICO_MUDOU',
  'SERVICO_NAO_ENCONTRADO',
  'SERVICO_JA_GRAVADO',
  'FORA_DA_AGENDA',
  'FORA_DE_USO',
  'JA_ANOTADO',
  'ANOTACAO_JA_GRAVADA',
  'JA_DESFEITA',
  'REGISTRO_NAO_ENCONTRADO',
  'APARELHO_MUDOU',
  'APARELHO_NAO_ENCONTRADO',
  'APARELHO_JA_CADASTRADO',
  'JA_ESTA_PARADO',
  'NAO_ESTA_PARADO',
]);
const pedeQueReleia = (e: unknown): boolean => e instanceof ApiError && !!e.code && PEDE_RELER.has(e.code);
/** O envio de todo quadro daqui: o `id` nasce com ele, e repetir não grava duas vezes. */
export const useEnvio = (p: { aoMudar: () => void; aoFechar: () => void }) => useEnvioComum({ ...p, pedeQueReleia });

/** Outra pessoa anota noutro aparelho: a lista aberta se atualiza sozinha. */
export const DE_NOVO_MS = 60_000;
/**
 * Lê ao abrir, quando `vez` muda e, com `aCada`, de tempo em tempo com a aba à vista. Só vale a leitura mais nova (V64). A releitura sem
 * resposta guarda o que já estava na tela, com o aviso (V37); a recusa (a pessoa perdeu o acesso, o item saiu da loja) tira. `aceitar` põe na
 * tela o que uma gravação devolveu, sem ler de novo.
 */
export function useTela<T>(buscar: () => Promise<T>, vez: number, falha: string, aCada = 0) {
  const [l, setL] = useState<Leitura<T>>({ tipo: 'lendo' });
  const ler = useRef(soAMaisNova()).current;
  const como = useRef(buscar);
  como.current = buscar;
  const carregar = useCallback(
    () =>
      void ler(
        () => como.current(),
        (v) => setL({ tipo: 'ok', v }),
        (e) => {
          const msg = handleApiError(e, falha);
          setL((antes) => (antes.tipo === 'ok' && semResposta(e) ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
        },
      ),
    [ler, falha],
  );
  useEffect(() => carregar(), [carregar, vez]);
  useEffect(() => (aCada ? lerComAbaVisivel(carregar, aCada) : undefined), [carregar, aCada]);
  useEffect(() => () => ler.invalidar(), [ler]);
  const aceitar = (v: T) => {
    ler.invalidar();
    setL({ tipo: 'ok', v });
  };
  return { l, carregar, aceitar };
}

/** O que a gaveta de uma manutenção, ou a de um aparelho, recebe de quem a abriu. */
export interface DaGaveta {
  id: string;
  nome: string;
  vez: number;
  aoMudar: () => void;
  aoFechar: () => void;
  /** Para onde vai o foco se o que abriu a gaveta já não está na tela: o título da lista de quem abriu. */
  voltarPara: string;
}
/** O alto da gaveta: recebe o foco quando o botão tocado some com a resposta (parou vira voltou, a proposta aceita sai da tela). */
export const TOPO = 'manutencao-topo';
export function useFocoNoTopo(dados: unknown): void {
  useEffect(() => {
    if (dados && (!document.activeElement || document.activeElement === document.body)) document.getElementById(TOPO)?.focus();
  }, [dados]);
}
export function Alto({ children }: { children: React.ReactNode }) {
  return (
    <p id={TOPO} tabIndex={-1} className={`break-words text-sm outline-none ${texto2}`}>
      {children}
    </p>
  );
}

/** O que ainda está chegando, dito também a quem usa o leitor de tela. */
export function Carregando({ texto, linhas = 4 }: { texto: string; linhas?: number }) {
  return (
    <div aria-busy="true">
      <p className="sr-only" role="status">
        {texto}
      </p>
      <SkeletonList rows={linhas} />
    </div>
  );
}

/** O que impede de guardar, trazido à vista: num formulário comprido, quem tocou no botão do pé pode estar longe daqui. */
export function ErroAVista({ erro }: { erro: string }) {
  const aqui = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (erro) aqui.current?.scrollIntoView({ block: 'nearest' });
  }, [erro]);
  if (!erro) return null;
  return (
    <div ref={aqui}>
      <Faixa tom="critico" aoVivo>
        {erro}
      </Faixa>
    </div>
  );
}

/** O nome de uma linha para quem ouve a tela. Com mais de uma loja, a caixa de gordura de cada uma teria o mesmo nome: a loja vai junto. */
export const nomeDaLinha = (...partes: (string | null)[]): string => partes.filter(Boolean).join(', ');

/** Um cartão com o título dele. */
export function Cartao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <Card role="region" aria-labelledby={id} className="min-w-0 space-y-2 p-4">
      <h2 id={id} className="font-display text-base font-bold">
        {titulo}
      </h2>
      {children}
    </Card>
  );
}

/** A ficha: o que falta aparece como falta. */
export function LinhasDaFicha({ linhas }: { linhas: readonly LinhaDaFicha[] }) {
  return (
    <dl className="divide-y divide-border text-sm">
      {linhas.map((x) => (
        <div key={x.rotulo} className="flex flex-wrap gap-x-3 gap-y-0.5 py-2">
          <dt className={`min-w-0 basis-40 ${texto2}`}>{x.rotulo}</dt>
          <dd className="min-w-0 flex-1 basis-52 break-words">
            {x.falta ? <span className={texto2}>{x.valor}</span> : <b>{x.valor}</b>}
            {x.nota && <span className={`block text-xs ${texto2}`}>{x.nota}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ───────────────────────────────────────────── a foto ─────────────────────────────

const NAO_ABRI = 'Não consegui abrir esta foto. Tire outra, ou siga sem ela.';
interface Foto {
  /** O endereço da foto neste aparelho, para a miniatura. */
  aqui: string;
  indo: boolean;
  erro: string;
}
/**
 * A foto diminuída e mandada. Só a mais nova vale: trocar ou tirar larga a resposta da anterior (V64). `semFoto`: o que a pessoa faz quando a
 * foto não vai; ela nunca impede de anotar nem de cadastrar.
 */
export function useFoto<T>({ mandar, aoChegar, semFoto }: { mandar: (arquivo: File) => Promise<T>; aoChegar: (r: T) => void; semFoto: string }) {
  const [foto, setFoto] = useState<Foto | null>(null);
  const vez = useRef(0);
  const endereco = useRef<string | null>(null);
  const largar = () => {
    if (endereco.current) URL.revokeObjectURL(endereco.current);
    endereco.current = null;
  };
  useEffect(
    () => () => {
      vez.current++;
      largar();
    },
    [],
  );
  return {
    foto,
    tirar() {
      vez.current++;
      largar();
      setFoto(null);
    },
    async escolher(arquivo: File) {
      const minha = ++vez.current;
      largar();
      const aqui = (endereco.current = URL.createObjectURL(arquivo));
      setFoto({ aqui, indo: true, erro: '' });
      const nao = (erro: string) => {
        if (vez.current === minha) setFoto({ aqui, indo: false, erro });
      };
      const menor = await fotoReduzida(arquivo).catch(() => null);
      if (!menor) return nao(NAO_ABRI);
      try {
        const r = await mandar(menor);
        if (vez.current !== minha) return;
        setFoto({ aqui, indo: false, erro: '' });
        aoChegar(r);
      } catch (e) {
        nao(e instanceof ApiError && e.status === 0 ? `Sem conexão: a foto não foi enviada. ${semFoto}` : handleApiError(e, `A foto não foi enviada agora. ${semFoto}`));
      }
    },
  };
}
export type FotoMandada = ReturnType<typeof useFoto<unknown>>;

/** O botão da câmera, a miniatura e o que se sabe da foto. `dito`: a frase de quando ela chegou. */
export function CampoDaFoto({
  f,
  rotulo,
  indo,
  dito,
  dica,
  focoInicial = false,
  aoTirar,
}: {
  f: Pick<FotoMandada, 'foto' | 'tirar' | 'escolher'>;
  rotulo: string;
  indo: string;
  dito: string;
  dica?: string;
  focoInicial?: boolean;
  aoTirar: () => void;
}) {
  const id = useId();
  const { foto } = f;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        {foto && (
          // eslint-disable-next-line @next/next/no-img-element -- endereço local (blob:), que o otimizador do Next não alcança
          <img src={foto.aqui} alt={rotulo} className="h-20 w-20 flex-none rounded-md border border-border object-cover" />
        )}
        <span className="flex flex-wrap gap-2">
          <label
            htmlFor={id}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-input bg-card px-4 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 hover:bg-secondary"
          >
            <Camera className="h-4 w-4 flex-none" aria-hidden="true" />
            {foto ? 'Tirar outra foto' : rotulo}
            <input
              id={id}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              data-foco-inicial={focoInicial || undefined}
              onChange={(e) => {
                const arquivo = e.target.files?.[0];
                e.target.value = '';
                if (arquivo) {
                  aoTirar();
                  void f.escolher(arquivo);
                }
              }}
            />
          </label>
          {foto && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                f.tirar();
                aoTirar();
              }}
            >
              {foto.indo ? 'Seguir sem a foto' : 'Tirar a foto daqui'}
            </Button>
          )}
        </span>
      </div>
      <div className="space-y-2 text-sm" aria-live="polite">
        {!foto && dica && <p className={`break-words ${texto2}`}>{dica}</p>}
        {foto?.indo && <p>{indo}</p>}
        {foto?.erro && <p className="break-words font-semibold">{foto.erro}</p>}
        {foto && !foto.indo && !foto.erro && dito && <p className="break-words font-semibold">{dito}</p>}
      </div>
    </div>
  );
}

/** A foto já guardada, aberta por cima da gaveta. */
export function DialogoDaFoto({ titulo, endereco, aoFechar }: { titulo: string; endereco: string; aoFechar: () => void }) {
  const [falhou, setFalhou] = useState(false);
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      voltarPara={TOPO}
      largura="lg"
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      {falhou ? (
        <Faixa tom="aviso" aoVivo titulo="Não consegui abrir a foto agora">
          Se ela foi tirada na loja sem internet, ainda vai subir.
        </Faixa>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- o endereço é o do armazém de fotos, ou o do servidor da loja
        <img src={fotoNaTela(endereco)} alt={titulo} className="mx-auto max-h-[60dvh] w-auto max-w-full rounded-md" onError={() => setFalhou(true)} />
      )}
    </Dialogo>
  );
}

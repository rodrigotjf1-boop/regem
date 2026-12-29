'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { doErro } from '@/components/prazos-pessoas/use-envio';
import { falhaDePassagem } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { ApiError, handleApiError } from '@/lib/api';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { DESLIGADA, TOM, type FaixaDoServidor, type Loja, type Secao as ParteDoTexto } from '@/lib/seguranca-alimentos';
import { toast } from '@/lib/toast';

// AS PEÇAS DA SEGURANÇA DOS ALIMENTOS (protótipo `mockups/regem-seguranca-dos-alimentos.html`): a leitura de uma loja por vez, a leitura de
// cada gaveta, a faixa que o servidor escreveu, a linha das listas prontas e o PDF que desce. Nenhuma regra aqui.

/** Outra pessoa anota noutro aparelho: a tela se atualiza sozinha. */
const DE_NOVO_MS = 60_000;

/** A peça não existe nesta instalação: o bloco que mora numa tela de todos some. */
export const desligada = (e: unknown): boolean => e instanceof ApiError && e.code === DESLIGADA;

// ───────────────────────────────────────────── uma loja por vez ─────────────────────────────────────────────

export type LeituraDaLoja<T> =
  | { tipo: 'carregando' }
  | { tipo: 'erro'; msg: string }
  /** `loja`: a que foi pedida (vazio = a do alto da tela). `velha`: a releitura falhou, e o que está aqui é da leitura de antes. */
  | { tipo: 'pronto'; dados: T; loja: string; velha?: string };

/** Lê a tela de uma loja, relê a cada minuto com a aba à vista e quando `mudou()` é chamado. */
export function usePorLoja<T extends { lojas: Loja[] }>(buscar: (lojaId: string) => Promise<T>, falha: string, lojaInicial = '') {
  const [estado, setEstado] = useState<LeituraDaLoja<T>>({ tipo: 'carregando' });
  const [lojaId, setLojaId] = useState(lojaInicial);
  /** As lojas da última leitura boa: com uma leitura que falhou, ainda dá para trocar de loja. */
  const [lojas, setLojas] = useState<Loja[]>([]);
  const ler = useRef(soAMaisNova()).current;
  const como = useRef(buscar);
  como.current = buscar;

  const carregar = useCallback(
    () =>
      void ler(
        () => como.current(lojaId),
        (dados) => {
          setLojas(dados.lojas);
          setEstado({ tipo: 'pronto', dados, loja: lojaId });
        },
        (e) => {
          const msg = handleApiError(e, falha);
          // Sem resposta, a tela de antes continua, com o aviso. A recusa ("esta loja não é sua") não deixa nada na tela.
          setEstado((antes) => (antes.tipo === 'pronto' && antes.loja === lojaId && falhaDePassagem(e) ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
        },
      ),
    [ler, lojaId, falha],
  );
  useEffect(() => carregar(), [carregar]);
  useEffect(() => lerComAbaVisivel(carregar, DE_NOVO_MS), [carregar]);
  useEffect(() => () => ler.invalidar(), [ler]);

  /** O que uma gravação já devolveu, sem ler outra vez. */
  const trocar = useCallback(
    (dados: T) => {
      ler.invalidar();
      setEstado({ tipo: 'pronto', dados, loja: lojaId });
    },
    [ler, lojaId],
  );
  function trocarDeLoja(id: string) {
    ler.invalidar();
    setLojaId(id);
    setEstado({ tipo: 'carregando' });
  }
  return { estado, d: estado.tipo === 'pronto' ? estado.dados : null, lojas, lojaId, carregar, trocar, trocarDeLoja };
}

/** Carregando, o erro inteiro ou o aviso de que a leitura de agora falhou. Com a tela pronta e em dia, nada. */
export function AvisoDaLeitura({ estado, lendo, tentar }: { estado: LeituraDaLoja<unknown>; lendo: string; tentar: () => void }) {
  if (estado.tipo === 'carregando')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          {lendo}
        </p>
        <SkeletonList rows={5} />
      </div>
    );
  if (estado.tipo === 'erro') return <Falhou msg={estado.msg} tentar={tentar} />;
  return estado.velha ? <Falhou msg={`${estado.velha} O que está aqui é da leitura de antes.`} tentar={tentar} /> : null;
}

// ───────────────────────────────────────────── a gaveta ─────────────────────────────────────────────

type LeituraDaGaveta<T> = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'fora'; msg: string } | { tipo: 'pronto'; g: T };

export function useGaveta<T>(buscar: () => Promise<T>, falha: string) {
  const [estado, setEstado] = useState<LeituraDaGaveta<T>>({ tipo: 'lendo' });
  const ler = useRef(soAMaisNova()).current;
  const como = useRef(buscar);
  como.current = buscar;
  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'lendo' }));
    void ler(
      () => como.current(),
      (g) => setEstado({ tipo: 'pronto', g }),
      (e) => {
        const msg = handleApiError(e, falha);
        if (e instanceof ApiError && e.status === 404) return setEstado({ tipo: 'fora', msg });
        // A releitura que falhou de passagem não apaga o que já estava na tela.
        setEstado((antes) => (antes.tipo === 'pronto' && falhaDePassagem(e) ? antes : { tipo: 'erro', msg }));
      },
    );
  }, [ler, falha]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);
  const trocar = useCallback(
    (g: T) => {
      ler.invalidar();
      setEstado({ tipo: 'pronto', g });
    },
    [ler],
  );
  return { estado, g: estado.tipo === 'pronto' ? estado.g : null, carregar, trocar };
}

/** O corpo da gaveta enquanto lê ou quando não deu. Pronta, o que a tela desenha. */
export function CorpoDaGaveta<T>({ estado, lendo, tentar, children }: { estado: LeituraDaGaveta<T>; lendo: string; tentar: () => void; children: (g: T) => React.ReactNode }) {
  if (estado.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          {lendo}
        </p>
        <SkeletonList rows={5} />
      </div>
    );
  if (estado.tipo === 'pronto') return <>{children(estado.g)}</>;
  if (estado.tipo === 'erro') return <Falhou msg={estado.msg} tentar={tentar} />;
  return (
    <p role="alert" className="break-words text-sm">
      {estado.msg}
    </p>
  );
}

/**
 * O que se via não vale mais (`MUDOU`, `PESSOA_MUDOU`, `JA_ASSINADO`): o servidor manda o de agora junto do erro. Devolve verdadeiro quando
 * tratou, e o diálogo fecha com o recado; o resto fica escrito no diálogo.
 */
export function tratarOQueMudou<G>(e: ApiError, { trocar, reler, aoFechar }: { trocar: (g: G) => void; reler: () => void; aoFechar: () => void }): boolean {
  const mudou = ['MUDOU', 'PESSOA_MUDOU', 'JA_ASSINADO', 'NAO_ASSINADO'].includes(e.code ?? '');
  if (!mudou && e.status !== 404) return false;
  toast.error(handleApiError(e, 'Isto mudou depois que você abriu. Confira de novo.'), 9000);
  const { gaveta } = doErro<{ gaveta: G }>(e);
  aoFechar();
  if (gaveta) trocar(gaveta);
  else reler();
  return true;
}

// ───────────────────────────────────────────── o que aparece ─────────────────────────────────────────────

export function AFaixa({ faixa }: { faixa: FaixaDoServidor }) {
  return (
    <Faixa tom={TOM[faixa.tom]} titulo={faixa.titulo}>
      {faixa.texto}
    </Faixa>
  );
}

export function Dica({ children }: { children: React.ReactNode }) {
  return <p className={`break-words text-sm ${texto2}`}>{children}</p>;
}
/** De quem (ou do que) é o diálogo, na primeira linha dele: no título, um nome comprido virava quatro linhas no celular. */
export const DeQuem = ({ nome }: { nome: string }) => <p className="break-words font-semibold">{nome}</p>;
/** De onde a regra saiu, com a norma e a página. */
export const Fonte = ({ texto }: { texto: string | null }) => (texto ? <span className={`mt-0.5 block break-words text-xs ${texto2}`}>{texto}</span> : null);

/** Uma linha das caixas ("O que falta", os procedimentos, a pasta): o que é, a frase, e o selo com os botões. */
export function Linha({ titulo, detalhe, children }: { titulo: string; detalhe?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <span className="min-w-0 flex-1 basis-52">
        <b className="block break-words text-sm">{titulo}</b>
        {detalhe && <span className={`block break-words text-sm ${texto2}`}>{detalhe}</span>}
      </span>
      {children && <span className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{children}</span>}
    </li>
  );
}
export const LINHAS = 'divide-y divide-border';
/** O botão de uma linha: pequeno no computador, com altura de dedo no celular. */
export const BOTAO_DA_LINHA = 'h-auto min-h-10 whitespace-normal';

/** O texto de um procedimento, parte por parte. `titulo`: o nível de quem o contém. */
export function TextoEmPartes({ partes }: { partes: readonly ParteDoTexto[] }) {
  return (
    <div className="space-y-3 text-sm">
      {partes.map((p) => (
        <div key={p.titulo}>
          <h4 className="font-semibold">{p.titulo}</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {p.itens.map((i, n) => (
              <li key={`${n}-${i.slice(0, 20)}`} className="break-words">
                {i}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
/** Baixa um PDF que só desce com a sessão. Um por vez, com o recado do erro. */
export function useBaixarPdf(falha: string) {
  const [baixando, setBaixando] = useState(false);
  const baixar = async (buscar: () => Promise<{ blob: Blob; nome: string }>): Promise<void> => {
    if (baixando) return;
    setBaixando(true);
    try {
      const { blob, nome } = await buscar();
      baixarAnexo(blob, nome);
    } catch (e) {
      toast.error(handleApiError(e, falha), 9000);
    } finally {
      setBaixando(false);
    }
  };
  return { baixando, baixar };
}

/** O botão que faz direto, sem diálogo: um toque por vez, e a falha vira recado. */
export function useToque() {
  const ocupado = useRef(false);
  const [parado, setParado] = useState(false);
  /** `mudou`: a recusa que a tela já tratou (mostrou o de agora). */
  const tocar = async <T,>(chamar: () => Promise<T>, feito: (r: T) => void, mudou?: (e: ApiError) => boolean): Promise<void> => {
    if (ocupado.current) return;
    ocupado.current = true;
    setParado(true);
    try {
      feito(await chamar());
    } catch (e) {
      if (!(e instanceof ApiError && mudou?.(e))) toast.error(handleApiError(e, 'A resposta não chegou. Confira na tela antes de tocar de novo.'), 9000);
    } finally {
      ocupado.current = false;
      setParado(false);
    }
  };
  return { parado, tocar };
}

/** `de`: de que linha é o botão, para quem não vê a lista. */
export function BotaoDaLinha({ rotulo, de, ocupado = false, tom = 'outline', aoClicar }: { rotulo: string; de: string; ocupado?: boolean; tom?: 'outline' | 'default'; aoClicar: () => void }) {
  return (
    <Button type="button" size="sm" variant={tom} className={BOTAO_DA_LINHA} disabled={ocupado} aria-label={`${rotulo}: ${de}`} onClick={aoClicar}>
      {rotulo}
    </Button>
  );
}

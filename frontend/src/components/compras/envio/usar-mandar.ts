'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { semResposta } from '@/lib/api-conferencia-fiscal';
import {
  comOEnvio, corpoDoEnvio, depoisDaRecusa, digitouEnviar, enviosDaRecusa, escritosQueValem, TEXTO_MAXIMO,
  type CorpoDoEnvio, type EnvioNaTela, type Mandado, type MensagemNaTela, type PortaDoEnvio, type PreviaDoEnvio, type QuemVai,
} from '@/lib/envio-ao-fornecedor';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { uuid } from '@/lib/uuid';
import { usePin } from '@/components/financeiro/contas/pin';

// O PASSO A PASSO DE MANDAR: ler a prévia, a pessoa conferir e digitar "enviar 4", mandar e saber no que deu. A mesma mensagem nunca sai
// duas vezes: cada toque em "Mandar" tem uma `tentativa`, e enquanto não se sabe se foi repete-se o MESMO corpo, que a porta responde com
// o que a primeira fez. Só uma recusa, ou a resposta de que não saiu, libera um toque novo.

/** A porta ainda está mandando, ou a resposta se perdeu: pergunta de novo a cada 2,5 s, por uns 15 segundos. Depois, a pessoa pergunta. */
const PAUSA_MS = 2_500;
const VEZES = 6;
const pausa = () => new Promise<void>((ok) => setTimeout(ok, PAUSA_MS));

export type Recado = { tom: 'aviso' | 'critico'; titulo: string; texto?: string };
export type Momento = 'lendo' | 'erro' | 'conferir' | 'mandando' | 'duvida' | 'feito';

export function useMandar(pedidos: readonly QuemVai[], aoTerminar: (m: Mandado) => void, daqui: PortaDoEnvio) {
  // O diálogo nasce para estes itens, com esta porta, e morre com eles: a lista de quem abriu pode ser remontada a cada desenho.
  const itens = useRef(pedidos).current;
  const porta = useRef(daqui).current;
  const [momento, setMomento] = useState<Momento>('lendo');
  const [previa, setPrevia] = useState<PreviaDoEnvio | null>(null);
  /** Na cotação, quem não tem por onde receber fica de fora, e os outros vão. */
  const [fora, setFora] = useState<MensagemNaTela[]>([]);
  const [erro, setErro] = useState('');
  const [recado, setRecado] = useState<Recado | null>(null);
  const [escritos, setEscritos] = useState<Record<string, string>>({});
  const [digitou, setDigitou] = useState('');
  const [feito, setFeito] = useState<{ envios: EnvioNaTela[]; avisos: string[]; jaFoi: boolean } | null>(null);
  /** Algo pode ter mudado no servidor: quem abriu relê ao fechar. */
  const mexeu = useRef(false);
  const vivo = useRef(true);
  const guardado = useRef<CorpoDoEnvio | null>(null);
  const daPrevia = useRef<PreviaDoEnvio | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const pin = usePin(porta.pin);

  const lerPrevia = useCallback((r: Recado | null = null) => {
    setMomento('lendo');
    setRecado(r);
    setDigitou('');
    void ler(
      async () => {
        const p = await porta.previa(itens);
        const semCanal = p.mensagens.filter((m) => !m.canal);
        if (!semCanal.length || semCanal.length === p.mensagens.length) return { p, semCanal: [] as MensagemNaTela[] };
        return { p: await porta.previa(itens.filter((i) => !semCanal.some((m) => m.rascunhoId === i.id))), semCanal };
      },
      ({ p, semCanal }) => {
        setEscritos((e) => escritosQueValem(e, daPrevia.current, p));
        daPrevia.current = p;
        setPrevia(p);
        setFora(semCanal);
        setMomento('conferir');
      },
      (e) => {
        setErro(handleApiError(e, 'Não consegui preparar a mensagem agora.'));
        setMomento('erro');
      },
    );
  }, [itens, ler, porta]);
  useEffect(() => {
    vivo.current = true;
    lerPrevia();
    return () => {
      vivo.current = false;
      ler.invalidar();
    };
  }, [lerPrevia, ler]);

  const recusado = (e: unknown) => {
    guardado.current = null;
    if (pin.tratarErro(e)) return setMomento('conferir');
    const recusa = e instanceof ApiError ? e : null;
    const titulo = handleApiError(e, 'Não deu certo agora.');
    switch (depoisDaRecusa(recusa?.status ?? 0, recusa?.code)) {
      case 'ja_foi':
        setFeito({ envios: enviosDaRecusa(recusa?.details), avisos: [], jaFoi: true });
        return setMomento('feito');
      case 'reler':
        return lerPrevia({ tom: 'aviso', titulo });
      default:
        setRecado({ tom: 'critico', titulo, texto: 'Nada foi mandado.' });
        setMomento('conferir');
    }
  };

  const enviar = async (corpo: CorpoDoEnvio, naDuvida: boolean) => {
    setMomento('mandando');
    setRecado(null);
    mexeu.current = true;
    let duvida = naDuvida;
    for (let vez = 1; ; vez++) {
      try {
        const r = await porta.mandar(corpo);
        if (!vivo.current) return;
        if (!r.envios.some((e) => e.situacao === 'mandando')) {
          guardado.current = null;
          if (!r.avisos.length && r.envios.every((e) => e.situacao === 'mandado')) return aoTerminar(r);
          setFeito({ envios: r.envios, avisos: r.avisos, jaFoi: false });
          return setMomento('feito');
        }
      } catch (e) {
        if (!vivo.current) return;
        // O 429 não chegou a mandar nada; mas, depois de uma resposta perdida, a primeira pode ter ido.
        const naoChegou = e instanceof ApiError && e.status === 429;
        if (!semResposta(e) && !(naoChegou && duvida)) return recusado(e);
      }
      duvida = true;
      if (vez >= VEZES) return setMomento('duvida');
      await pausa();
      if (!vivo.current) return;
    }
  };

  const semCanalNenhum = !!previa && previa.mensagens.every((m) => !m.canal);
  /** O cadastro ganhou marcas depois de a gaveta abrir: a escolha é nela. */
  const semMarca = previa?.mensagens.flatMap((m) => m.marcas.map((i) => i.nome)) ?? [];
  const vazio = !!previa && previa.mensagens.some((m) => !(escritos[m.rascunhoId] ?? m.texto).trim());
  const podeMandar =
    momento === 'conferir' && previa?.acao === 'mandar' && !semCanalNenhum && !semMarca.length && !vazio && digitouEnviar(digitou, previa.frase) &&
    (!previa.pin || (pin.completo && !pin.travado));

  return {
    momento, previa, fora, erro, recado, digitou, setDigitou, feito, pin, semCanalNenhum, semMarca, podeMandar, lerPrevia,
    mexeu: () => mexeu.current || semMarca.length > 0,
    textoDe: (m: MensagemNaTela) => escritos[m.rascunhoId] ?? m.texto,
    /** Na caixa que vale para todos, o que ela escreve vai a cada um. */
    escrever: (ids: readonly string[], texto: string) => setEscritos((e) => ({ ...e, ...Object.fromEntries(ids.map((id) => [id, texto.slice(0, TEXTO_MAXIMO)])) })),
    mandar: () => {
      if (!podeMandar || !previa) return;
      const corpo = corpoDoEnvio(previa, { itens, digitou, escritos, tentativa: uuid(), pin: previa.pin ? pin.pin : '' });
      guardado.current = corpo;
      pin.setPin('');
      pin.setAviso('');
      void enviar(corpo, false);
    },
    conferirDeNovo: () => {
      if (guardado.current) void enviar(guardado.current, true);
    },
    /** A pessoa conferiu com o fornecedor, no próprio resultado. */
    trocar: (e: EnvioNaTela) => {
      mexeu.current = true;
      setFeito((f) => f && { ...f, envios: comOEnvio(f.envios, e) });
    },
  };
}
export type Mandando = ReturnType<typeof useMandar>;

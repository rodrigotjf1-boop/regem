'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import type { CampoDoCatalogo, FichaNaTela, LeituraNaTela } from '@/lib/api-leitor';
import { campoDaRecusa, fichaComEdicoes, itensDaFicha, type Edicoes, type ItemDaFicha } from '@/lib/ficha-do-papel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { mensagemDoErro } from '../partes';

// LEITOR DE DOCUMENTOS — a conferência de um papel: o que foi lido, o que a pessoa mudou e a conta que o servidor refaz a cada mudança
// (as datas, o que conferir e o que acontece ao guardar). A conta espera a pessoa parar de digitar, e só a resposta da última pergunta
// entra na tela (V64). Enquanto ela não volta, ou quando o servidor recusa um campo, "Guardar" fica travado: o que se grava é sempre
// o que está na tela.

const ESPERA_MS = 400;
export const FOLGA_RUIM = 'Quantos dias antes: um número de 0 a 365.';

export type InicioDaConferencia = {
  tipo: string;
  catalogo: CampoDoCatalogo[];
  /** A ficha como a leitura a deu (vazia, quando a pessoa preenche à mão). */
  base: FichaNaTela;
  /** O que veio junto da leitura. `null` = a conta ainda não foi feita. */
  leitura: LeituraNaTela | null;
  /** Os campos que já abrem para preencher. */
  abertos: string[];
  /** O que a pessoa já tinha preenchido, quando a página é lida de novo. */
  edicoes?: Edicoes;
  pedir: (ficha: FichaNaTela, folgaDias: number | undefined) => Promise<LeituraNaTela>;
};

export type EstadoDaConta = 'pronta' | 'contando' | 'recusada' | 'sem_resposta';

type Estado = {
  inicio: InicioDaConferencia;
  edicoes: Edicoes;
  abertos: string[];
  /** Quantos dias antes, quando a pessoa escolhe. Em branco = a sugestão. */
  folga: string;
  leitura: LeituraNaTela | null;
  /** O que a pessoa tinha feito quando a última conta voltou. */
  contadas: Edicoes;
  conta: EstadoDaConta;
  recusa: { mensagem: string; chave: string | null } | null;
};

export type Conferencia = Estado & {
  itens: ItemDaFicha[];
  /** A ficha que vai no "Guardar": a lida, com o que a pessoa mudou. */
  ficha: FichaNaTela;
  folgaDias: number | undefined;
  /** A pessoa digitou: o campo fica aberto até ela dizer "Pronto". */
  mudar: (chave: string, textos: Record<string, string>) => void;
  /** Uma das duas leituras serve: preenche e fecha. */
  escolher: (chave: string, textos: Record<string, string>) => void;
  tirar: (chave: string) => void;
  /** Desfaz o que a pessoa fez no campo: volta o que foi lido (ou a pergunta). */
  desfazer: (chave: string) => void;
  abrirCampo: (chave: string) => void;
  fecharCampo: (chave: string) => void;
  mudarFolga: (v: string) => void;
  tentarDeNovo: () => void;
};

const folgaDe = (texto: string): number | undefined | 'ruim' => {
  const t = texto.trim();
  if (!t) return undefined;
  return /^\d{1,3}$/.test(t) && Number(t) <= 365 ? Number(t) : 'ruim';
};

const semA = (edicoes: Edicoes, chave: string): Edicoes => Object.fromEntries(Object.entries(edicoes).filter(([k]) => k !== chave));

export function useConferencia(): { aberta: Conferencia | null; comecar: (i: InicioDaConferencia) => void; encerrar: () => void } {
  const [e, setE] = useState<Estado | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const espera = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const parar = useCallback(() => {
    clearTimeout(espera.current);
    ler.invalidar();
  }, [ler]);
  useEffect(() => parar, [parar]);

  /** Guarda o que mudou e pede a conta de novo. */
  const contar = useCallback(
    (novo: Estado, logo = false) => {
      parar();
      const folgaDias = folgaDe(novo.folga);
      if (folgaDias === 'ruim') {
        setE({ ...novo, conta: 'recusada', recusa: { mensagem: FOLGA_RUIM, chave: null } });
        return;
      }
      const { base, catalogo, pedir } = novo.inicio;
      const ficha = fichaComEdicoes(base, novo.edicoes, catalogo);
      setE({ ...novo, conta: 'contando', recusa: null });
      espera.current = setTimeout(
        () =>
          void ler(
            () => pedir(ficha, folgaDias),
            (leitura) => setE((a) => a && { ...a, leitura, contadas: novo.edicoes, conta: 'pronta', recusa: null }),
            (erro) => {
              const recusou = erro instanceof ApiError && erro.status >= 400 && erro.status < 500 && erro.status !== 429;
              const mensagem = mensagemDoErro(erro, 'Não deu para refazer a conta agora.');
              setE((a) => a && { ...a, conta: recusou ? 'recusada' : 'sem_resposta', recusa: { mensagem, chave: recusou ? campoDaRecusa(mensagem, itensDaFicha(base, a.edicoes, catalogo)) : null } });
            },
          ),
        logo ? 0 : ESPERA_MS,
      );
    },
    [ler, parar],
  );

  const comecar = useCallback(
    (inicio: InicioDaConferencia) => {
      const naFicha = (k: string) => inicio.base.campos.some((c) => c.chave === k) || inicio.base.perguntas.some((p) => p.chave === k);
      const novo: Estado = {
        inicio,
        edicoes: { ...Object.fromEntries(inicio.abertos.filter((k) => !naFicha(k)).map((k) => [k, { textos: {} }])), ...inicio.edicoes },
        abertos: inicio.abertos,
        folga: '',
        leitura: inicio.leitura,
        contadas: {},
        conta: 'pronta',
        recusa: null,
      };
      if (inicio.leitura && !Object.keys(inicio.edicoes ?? {}).length) {
        parar();
        setE(novo);
      } else contar(novo, true);
    },
    [contar, parar],
  );
  const encerrar = useCallback(() => {
    parar();
    setE(null);
  }, [parar]);

  if (!e) return { aberta: null, comecar, encerrar };
  const { base, catalogo } = e.inicio;
  const folga = folgaDe(e.folga);
  const aberta: Conferencia = {
    ...e,
    // O texto do servidor só vale para o que ele já contou: o campo que acabou de mudar mostra o que a pessoa digitou.
    itens: itensDaFicha(base, e.edicoes, catalogo, e.leitura?.ficha).map((i) => (e.contadas[i.chave] === e.edicoes[i.chave] ? i : { ...i, agora: null })),
    ficha: fichaComEdicoes(base, e.edicoes, catalogo),
    folgaDias: folga === 'ruim' ? undefined : folga,
    mudar: (chave, textos) => contar({ ...e, abertos: e.abertos.includes(chave) ? e.abertos : [...e.abertos, chave], edicoes: { ...e.edicoes, [chave]: { textos } } }),
    escolher: (chave, textos) => contar({ ...e, abertos: e.abertos.filter((k) => k !== chave), edicoes: { ...e.edicoes, [chave]: { textos } } }, true),
    tirar: (chave) => {
      // O campo que ninguém leu e a pessoa desiste de preencher some; o lido fica na lista, riscado, e dá para pôr de volta.
      const lido = base.campos.some((c) => c.chave === chave);
      contar({ ...e, abertos: e.abertos.filter((k) => k !== chave), edicoes: lido ? { ...e.edicoes, [chave]: { tirado: true } } : semA(e.edicoes, chave) }, true);
    },
    desfazer: (chave) => contar({ ...e, abertos: e.abertos.filter((k) => k !== chave), edicoes: semA(e.edicoes, chave) }, true),
    // Abrir para mudar não muda nada ainda; o campo novo entra em branco.
    abrirCampo: (chave) =>
      setE((a) => {
        if (!a || a.abertos.includes(chave)) return a;
        const naFicha = base.campos.some((c) => c.chave === chave) || base.perguntas.some((p) => p.chave === chave) || !!a.edicoes[chave];
        return { ...a, abertos: [...a.abertos, chave], edicoes: naFicha ? a.edicoes : { ...a.edicoes, [chave]: { textos: {} } } };
      }),
    fecharCampo: (chave) => setE((a) => a && { ...a, abertos: a.abertos.filter((k) => k !== chave) }),
    mudarFolga: (v) => contar({ ...e, folga: v }),
    tentarDeNovo: () => contar(e, true),
  };
  return { aberta, comecar, encerrar };
}

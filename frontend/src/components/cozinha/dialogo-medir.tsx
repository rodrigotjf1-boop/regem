'use client';

import { useEffect, useRef, useState } from 'react';
import { Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { texto2 } from '@/components/ui/lista';
import { handleApiError } from '@/lib/api';
import { agoraDoServidor, filaDaCozinha } from '@/lib/api-cozinha';
import { aoDigitar, emFrase, foraDaFaixa, lerGrau, noCampo, type AlvoDaMedida, type EquipamentoNaTela, type EsfriamentoNaTela, type Limite, type TipoDeEquipamento } from '@/lib/cozinha';
import { semResposta } from '@/lib/fila-do-aparelho';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { CampoDoVisor, useGrau } from './campo-do-visor';
import { FotoLida, useFotoDoVisor } from './foto-lida';
import { deNovoAs, horaDe } from './hora';
import { Quadro, pedeReler, useAberto, type OndeSeMede } from './pecas';

// ANOTAR A MEDIDA (protótipo `mockups/regem-seguranca-dos-alimentos.html`, o diálogo "Anotar: geladeira dos molhos"): o mesmo quadro na aba
// Cozinha, na gaveta do equipamento, em Tarefas e na comida que está esfriando. Fora da faixa, a medida entra assim mesmo: o que muda é que
// o Regem pede outra. Sem conexão, ela fica guardada neste aparelho com a hora de agora e sobe sozinha.

export interface AlvoDeMedir {
  alvo: AlvoDaMedida;
  id: string;
  nome: string;
  /** Nulos na comida que está esfriando: ela não tem faixa, tem o tempo. */
  tipo: TipoDeEquipamento | null;
  limite: Limite | null;
  pergunta: string;
  exemplo: string;
  linhas: { nome: string; valor: string }[];
  dica: string | null;
}
export const medirEquipamento = (e: EquipamentoNaTela): AlvoDeMedir => ({
  alvo: 'aparelho',
  id: e.id,
  nome: e.nome,
  tipo: e.tipo,
  limite: e.limite,
  pergunta: 'Quanto marca o visor?',
  exemplo: e.exemplo,
  linhas: [{ nome: 'Tem de ficar', valor: e.temDeFicar }],
  dica: null,
});
export const medirOQueEsfria = (x: EsfriamentoNaTela): AlvoDeMedir => ({
  alvo: 'esfriamento',
  id: x.id,
  nome: x.nome,
  tipo: null,
  limite: null,
  pergunta: 'Quanto marca agora?',
  exemplo: '14',
  linhas: x.linhas,
  dica: x.dica,
});

export interface OQueFoiAnotado {
  alvo: AlvoDeMedir;
  guardada: boolean;
  /** Só do equipamento: a tela abre a gaveta dele, com o que conferir. */
  fora: boolean;
}

/** A hora que está escrita no quadro anda enquanto ele está aberto. */
function useHora(fuso: string): string {
  const [hora, setHora] = useState(() => horaDe(agoraDoServidor(), fuso));
  useEffect(() => {
    const t = setInterval(() => setHora(horaDe(agoraDoServidor(), fuso)), 5_000);
    return () => clearInterval(t);
  }, [fuso]);
  return hora;
}

export function DialogoMedir({ alvo, onde, aoFechar, aoAnotar, aoMudar }: { alvo: AlvoDeMedir; onde: OndeSeMede; aoFechar: () => void; aoAnotar: (r: OQueFoiAnotado) => void; aoMudar: () => void }) {
  const hora = useHora(onde.loja.fuso);
  const campo = useGrau(alvo.tipo);
  const escritoAgora = useRef('');
  escritoAgora.current = campo.texto;
  // A foto só preenche o campo que está em branco: o número que a pessoa já escreveu é dela.
  const f = useFotoDoVisor((lido) => {
    if (!escritoAgora.current.trim()) campo.setTexto(noCampo(lido));
  });
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  // O id nasce com o quadro: sem resposta, tentar de novo manda o mesmo, e nada entra duas vezes.
  const id = useRef('');
  id.current ||= uuid();
  const aberto = useAberto();

  const lendo = !!f.foto?.lendo;
  const aviso = campo.valor !== null && alvo.tipo && alvo.limite ? aoDigitar({ tipo: alvo.tipo, limite: alvo.limite }, campo.valor, deNovoAs(onde.deNovoMinutos, onde.loja.fuso)) : null;

  async function anotar() {
    const { valor } = campo;
    if (valor === null || enviando) return;
    setEnviando(true);
    setErro('');
    const fora = !!alvo.tipo && !!alvo.limite && foraDaFaixa(alvo.tipo, alvo.limite, valor);
    try {
      const r = await filaDaCozinha.anotar({
        id: id.current,
        alvo: alvo.alvo,
        alvoId: alvo.id,
        valor: noCampo(valor),
        lido: f.foto?.leitura?.lido ?? null,
        fotoRef: f.foto?.leitura?.fotoRef ?? null,
        confirmado: campo.confirmado,
        porta: 'tela',
        loja: onde.loja,
        quem: onde.eu,
        nome: alvo.nome,
      });
      if (r.guardada)
        toast.info(
          `Guardado neste aparelho, com a hora de agora. Sobe sozinho quando a conexão voltar.${fora ? ` Está fora da faixa: meça de novo às ${deNovoAs(onde.deNovoMinutos, onde.loja.fuso)}.` : ''}`,
          9000,
        );
      else toast.success(r.resposta.texto, 7000);
      aoMudar();
      // Quem fechou o quadro antes da resposta já está noutra coisa: nada se abre na frente dele.
      if (!aberto.current) return;
      aoFechar();
      aoAnotar({ alvo, guardada: r.guardada, fora: alvo.alvo === 'aparelho' && (r.guardada ? fora : r.resposta.fora) });
    } catch (e) {
      if (campo.perguntou(e)) return;
      const motivo = semResposta(e)
        ? 'Sem conexão com o servidor, e este aparelho não conseguiu guardar a medida. Tente de novo: nada entra duas vezes.'
        : handleApiError(e, 'Não consegui anotar agora. Tente de novo.');
      const releia = pedeReler(e);
      if (releia) aoMudar();
      if (aberto.current && !releia) return setErro(motivo);
      toast.error(motivo, 9000);
      if (aberto.current) aoFechar();
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Quadro titulo={`Anotar: ${emFrase(alvo.nome)}`} botao="Anotar" pronto={campo.valor !== null && !lendo} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void anotar()}>
      <Pares>
        {alvo.linhas.map((l) => (
          <Par key={l.nome} rotulo={l.nome}>
            {l.valor}
          </Par>
        ))}
        <Par rotulo="Quem mede">{onde.eu.nome ?? 'Você'}</Par>
        <Par rotulo="Hora">
          <span className="font-mono">{hora}</span>
        </Par>
      </Pares>
      <CampoDoVisor campo={campo} rotulo={alvo.pergunta} exemplo={alvo.exemplo}>
        {aviso && (
          <Faixa tom={aviso.tom} titulo={aviso.titulo}>
            {aviso.texto}
          </Faixa>
        )}
      </CampoDoVisor>
      {alvo.alvo === 'aparelho' && <FotoLida f={f} escrito={lerGrau(campo.texto)} dica="A foto é opcional. Eu leio o número, e você confirma." aoUsar={campo.setTexto} />}
      {alvo.dica && <p className={`break-words ${texto2}`}>{alvo.dica}</p>}
    </Quadro>
  );
}
